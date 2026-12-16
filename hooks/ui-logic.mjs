// Pure helpers for the crew-ui band (hooks/src/crew-ui.js). Never sees `$`.
//
// The band is a few lines drawn above the prompt. Everything here returns plain data: a line is an array of
// segments `{ t: text, tone, bold? }`, where `tone` is a meaning (ok, warn, hot, crit, dim, info, opus, ...)
// and the drawing part maps it to a colour. That keeps the layout testable without a terminal.
//
//   ctx 52% 520k/1M   5h 4% ~4h20m   7d 96% ~6d13h   guard on · 1 held   [1] compact
//   deep-reader  Sonnet 5.5 ● ● ○ ○ ○ Medium ▓▓▓░░░ 40%  12k  reading auth
import { BAR_WIDTH, effortWord, FACE_SIZE, LIMIT_SIZE_PX, LIMIT_STYLES, LIMIT_WORDS, limitDraw, limitLevel, limitTitle, modelColor, modelLabel } from './panel-art-logic.mjs'

const EFFORT_STEP = { low: 1, medium: 2, high: 3, xhigh: 4, max: 5 }
const EFFORT_TONE = ['dim', 'ok', 'warn', 'hot', 'crit', 'max']
const RAINBOW = ['rb0', 'rb1', 'rb2', 'rb3', 'rb4'] // the five dots of max, red to magenta

// ●○○○○ low, ●●○○○ medium, ●●●○○ high, ●●●●○ xhigh, ●●●●● max (a rainbow where colour is drawn). Full-height
// glyphs so they sit on the text line.
// No effort (a model without the parameter) -> undefined: nothing is drawn.
export function effortMeter(effort) {
  const step = EFFORT_STEP[String(effort ?? '').toLowerCase()]
  if (step === undefined) return undefined
  return { glyph: '●'.repeat(step) + '○'.repeat(5 - step), tone: EFFORT_TONE[step], label: String(effort).toLowerCase(), rainbow: step === 5 }
}

// pct 0..100 -> '▓▓▓░░░' of `width` cells; a number that is not a number draws nothing.
export function bar(pct, width = 6) {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return ''
  const filled = Math.max(0, Math.min(width, Math.round((Math.max(0, Math.min(100, pct)) / 100) * width)))
  return '▓'.repeat(filled) + '░'.repeat(width - filled)
}

export function familyOf(model) {
  const m = String(model ?? '').toLowerCase()
  for (const f of ['opus', 'sonnet', 'haiku', 'fable']) if (m.includes(f)) return f
  return 'other'
}

// 950 -> '950', 41234 -> '41k', 1_250_000 -> '1.2M'.
export function tokenLabel(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return ''
  if (n >= 1_000_000) return Math.floor(n / 100_000) / 10 + 'M'
  if (n >= 1000) return Math.round(n / 1000) + 'k'
  return String(Math.floor(n))
}

// 'in 4h20m' style, from an ISO timestamp and `now` in ms; past or unreadable -> ''.
export function untilLabel(iso, now) {
  const at = Date.parse(iso)
  if (!Number.isFinite(at) || typeof now !== 'number') return ''
  const s = Math.floor((at - now) / 1000)
  if (s <= 0) return ''
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `~${d}d${h}h`
  if (h > 0) return `~${h}h${String(m).padStart(2, '0')}m`
  return `~${m}m`
}

const toneFor = (pct, warnAt, critAt) => (pct >= critAt ? 'crit' : pct >= warnAt ? 'warn' : 'ok')

// One rate-limit window: { label: '5h', percent: 4, tone, reset: '~4h20m' }, or undefined without a reading.
export function windowChip(rateLimits, kind, now) {
  const w = (Array.isArray(rateLimits) ? rateLimits : []).find((r) => r && r.kind === kind)
  if (!w || typeof w.percentUsed !== 'number') return undefined
  const percent = Math.round(w.percentUsed)
  const chip = { label: kind === 'five_hour' ? '5h' : kind === 'seven_day' ? '7d' : kind, percent, tone: toneFor(percent, 70, 90), reset: untilLabel(w.resetsAt, now) }
  // `elapsed`: the share of the window gone by (0..1), from its reset time and its length; only with both known.
  const len = WINDOW_MS[kind]
  const at = Date.parse(w.resetsAt)
  if (Number.isFinite(at)) chip.at = at // the reset's own time (ms), for the detail block's clock time
  if (len && Number.isFinite(at) && typeof now === 'number') chip.elapsed = Math.round(Math.max(0, Math.min(1, 1 - (at - now) / len)) * 100) / 100 // a hundredth: the picture (a frame) is drawn anew at most every 3 min (5h)
  return chip
}
const WINDOW_MS = { five_hour: 5 * 3600_000, seven_day: 7 * 86400_000 }

const SPARK = '▁▂▃▄▅▆▇█'

// 0..100 values -> one block per value ('▁▂▃▅▇'), the last `width` of them; fewer than 3 values -> ''.
export function sparkline(values, width = 12) {
  const list = (Array.isArray(values) ? values : []).filter((v) => typeof v === 'number' && Number.isFinite(v)).slice(-width)
  if (list.length < 3) return ''
  return list.map((v) => SPARK[Math.max(0, Math.min(SPARK.length - 1, Math.floor((Math.max(0, Math.min(100, v)) / 100) * SPARK.length)))]).join('')
}

// The context: { percent, tokens: '520k', window: '1M', tone, past, spark } where `past` says the compaction
// threshold (`askAt` tokens) has been reached and `spark` is the graph of `history` (percent per turn), or ''.
export function ctxChip(context, askAt, history) {
  if (!context || typeof context.tokens !== 'number' || typeof context.window !== 'number' || context.window <= 0) return undefined
  const percent = Math.round((context.tokens / context.window) * 100)
  return { percent, tokens: tokenLabel(context.tokens), window: tokenLabel(context.window), tone: toneFor(percent, 50, 75), past: typeof askAt === 'number' && context.tokens >= askAt, spark: sparkline(history) }
}

// The context right after a compaction while the engine still reports the size from before it (the Desktop app
// measures again only at the next model request): no percent and no size, just '—' so an old figure never shows.
export function ctxStaleChip(context) {
  const window = context && typeof context.window === 'number' && context.window > 0 ? tokenLabel(context.window) : undefined
  return { stale: true, percent: undefined, tokens: '—', window, tone: 'dim', past: false, spark: undefined }
}

// One toast per crossing instead of a chip that stays: `prev` is { past, high } from the last turn, `chip` the
// ctxChip now. Returns the new state and whether to say something (a threshold was newly crossed; falling below
// one, as after a compaction, re-arms it).
export function ctxAlert(chip, prev) {
  const was = prev ?? { past: false, high: false }
  if (!chip || chip.stale) return { state: { past: false, high: false }, fire: false }
  const state = { past: chip.past === true, high: chip.percent >= 70 }
  return { state, fire: (state.past && !was.past) || (state.high && !was.high) }
}

// The Spinner word for a model family: a fixed, calm word instead of the engine's random one (opt-in).
export function spinnerWord(model) {
  const family = familyOf(model)
  return { opus: 'Pondering', sonnet: 'Working', haiku: 'Skimming', fable: 'Dreaming' }[family]
}

// 'sonnet ●●○○○': the model family and the effort meter, for the plain-text spots (the turn line, the spinner)
// that cannot take colour. No model known -> ''.
export function modelChip(model, effort) {
  const family = familyOf(model)
  if (family === 'other' && !model) return ''
  const meter = effortMeter(effort)
  return (family === 'other' ? String(model).replace(/^claude-/, '').slice(0, 14) : family) + (meter ? ' ' + meter.glyph : '')
}

// The one thing worth saying after the prompt's hint line: the most pressing window or the context, else ''.
export function tailText(facts) {
  const loud = [facts.five, facts.week].filter((w) => w && w.percent >= 70).sort((a, b) => b.percent - a.percent)[0]
  if (loud) return `${loud.label} ${loud.percent}%${loud.reset ? ' ' + loud.reset : ''}`
  if (facts.ctx && (facts.ctx.past || facts.ctx.percent >= 70)) return `ctx ${facts.ctx.percent}%`
  return ''
}

// The status line's parts a person may hide (show.* in hooks/config-logic.mjs). A hidden part is text only: the
// guard still stops what it stops and says so in its own notices, the saver still saves.
// SHOW_PARTS: one switch each in the settings panel (Parts tab, in this order); SHOW_KEYS adds show.limits, kept
// from before the windows had a switch each: off, it hides both (five and week come out off).
export const SHOW_PARTS = ['folder', 'branch', 'five', 'week', 'ctx', 'tokens', 'model', 'effort', 'guard', 'saver']
export const SHOW_KEYS = [...SHOW_PARTS, 'limits']
export const SHOW_ALL = Object.freeze(Object.fromEntries(SHOW_KEYS.map((p) => [p, true])))
// { folder, branch, five, week, ctx, tokens, model, effort, guard, saver, limits } from the settings' values
// ('on'|'off'); anything but 'off' shows. show.limits off makes five and week off too.
export function showOf(values) {
  const v = values ?? {}
  const out = Object.fromEntries(SHOW_KEYS.map((p) => [p, v['show.' + p] !== 'off']))
  if (!out.limits) out.five = out.week = false
  return out
}
const shown = (show, part) => !show || show[part] !== false

// What to add to the footer's mode labels: the saver while it is on, the guard once it has stopped something.
// `show` (showOf): a hidden saver or guard leaves its label out.
export function modeLabels(facts, show) {
  const parts = []
  if (facts.saver && shown(show, 'saver')) parts.push(facts.saver === 'ultra' ? 'ultra-saver on' : 'saver on')
  if (facts.guard && facts.guard.held > 0 && shown(show, 'guard')) parts.push(`guard ${facts.guard.held} held`)
  return parts.length > 0 ? ['crew-chief: ' + parts.join(' · ')] : []
}

const seg = (t, tone, bold) => (bold ? { t, tone, bold: true } : { t, tone })

// Quiet mode: only what is worth a look. The windows from 70 %, the guard once it has stopped
// something, the saver while a window is high, the compact key when compaction is due. Everything fine -> the
// band has nothing to say (and, with no agent running, is not drawn at all).
export function quietFacts(facts) {
  const loud = (w) => (w && w.percent >= 70 ? w : undefined)
  const five = loud(facts.five)
  const week = loud(facts.week)
  return {
    ctx: undefined, // the context is said once, in a toast (ctxAlert), not drawn all the time
    five,
    week,
    guard: facts.guard && facts.guard.held > 0 ? facts.guard : undefined,
    saver: facts.saver === 'ultra' || (facts.saver && (five || week)) ? facts.saver : false,
    compactKey: facts.compactKey,
    busy: facts.busy,
    more: facts.more,
  }
}

// The status line of the band: context, windows, guard, saver, and the compact key when it applies.
// facts: { ctx, five, week, guard: { on, held } | undefined, saver: boolean, compactKey: boolean, more: string }
// `more`: the agents past the cards' room ('+2 more', said in the person's language by the caller), first in the row.
// keyHint: whether the compact key names its shortcut ('[1] compact'); the shortcut only works while the band has
// focus, so outside the terminal (Desktop, VS Code, mobile) the caller leaves it out.
// show (showOf, optional): the parts a person hid are left out (the context, the windows, the guard, the saver).
export function statusSegments(facts, keyHint = true, show) {
  const out = []
  const gap = () => out.length > 0 && out.push(seg('   ', 'dim'))
  if (typeof facts.more === 'string' && facts.more !== '') out.push(seg(facts.more, 'info', true))
  if (facts.ctx && shown(show, 'ctx')) {
    gap()
    out.push(seg('ctx ', 'dim'))
    if (facts.ctx.stale) out.push(seg('—', 'dim'))
    else {
      if (facts.ctx.spark) out.push(seg(facts.ctx.spark + ' ', facts.ctx.tone))
      out.push(seg(`${facts.ctx.percent}%`, facts.ctx.tone, true))
      if (shown(show, 'tokens')) out.push(seg(` ${facts.ctx.tokens}/${facts.ctx.window}`, 'dim'))
    }
  }
  for (const [w, part] of [[facts.five, 'five'], [facts.week, 'week']]) {
    if (!w || !shown(show, 'limits') || !shown(show, part)) continue
    gap()
    out.push(seg(`${w.label} `, 'dim'), seg(`${w.percent}%`, w.tone, true))
    if (w.reset) out.push(seg(` ${w.reset}`, 'dim'))
  }
  if (facts.guard && shown(show, 'guard')) {
    gap()
    out.push(seg('guard ', 'dim'), facts.guard.on ? seg('on', 'ok') : seg('off', 'crit'))
    if (facts.guard.on && facts.guard.held > 0) out.push(seg(` · ${facts.guard.held} held`, 'warn'))
  }
  if (facts.saver && shown(show, 'saver')) {
    gap()
    // `badge`: outside the terminal the band draws it as a small picture (a leaf, or the shield of ultra).
    out.push({ ...seg(facts.saver === 'ultra' ? 'ultra-saver on' : 'saver on', 'info'), badge: facts.saver === 'ultra' ? 'ultra' : 'save' })
  }
  if (typeof facts.busy === 'number') {
    gap()
    out.push(seg(`${facts.busy} agents running`, 'warn'), seg(' · more than you can follow', 'dim'))
  }
  if (facts.compactKey) {
    gap()
    out.push({ ...seg(keyHint ? '[1] compact' : 'compact', 'info', true), key: 'compact' })
  }
  return out
}

function clip(text, n) {
  const s = String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/ {2,}/g, ' ').trim()
  return n > 0 && s.length > n ? s.slice(0, Math.max(0, n - 1)) + '…' : s
}

// One subagent: name, model family+version, effort meter, progress bar, tokens, current step.
// agent: { name, model, effort, tokens, pct, step }
// 4m12s, 38s, 1h05m: how long something has run.
export function elapsedLabel(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 1000) return ''
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m${String(s % 60).padStart(2, '0')}s` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

export function agentSegments(agent, width = 100) {
  const out = [seg(clip(String(agent.name ?? 'agent').replace(/^.*:/, ''), 18).padEnd(18), 'info', true), seg(' ', 'dim')]
  if (agent.fresh) out.push(seg('first run ', 'warn'))
  // `unknown`: the agent has run a while and its model never reached us (it started before the mod loaded), so
  // no model or effort is drawn rather than a "starting" that stays.
  if (!agent.unknown) {
    // 'Sonnet 5.5 ● ● ○ ○ ○ Medium': the full model name, the five effort dots apart, the effort word.
    out.push(seg(modelLabel(agent.model), familyOf(agent.model)))
    const meter = effortMeter(agent.effort)
    if (meter && meter.rainbow) out.push(seg(' ', 'dim'), ...RAINBOW.flatMap((tone, i) => (i === 0 ? [seg('●', tone)] : [seg(' ', 'dim'), seg('●', tone)])), seg(' ', 'dim'), seg(effortWord(agent.effort), 'max', true))
    else if (meter) out.push(seg(' ' + meter.glyph.split('').join(' ') + ' ', meter.tone), seg(effortWord(agent.effort), 'dim'))
  }
  if (typeof agent.pct === 'number') {
    const b = bar(agent.pct)
    const filled = b.indexOf('░') === -1 ? b.length : b.indexOf('░')
    out.push(seg(' ', 'dim'), seg(b.slice(0, filled), 'ok'), seg(b.slice(filled), 'dim'), seg(` ${Math.round(agent.pct)}%`, 'info', true))
  }
  const tok = tokenLabel(agent.tokens)
  if (tok) out.push(seg('  ' + tok, 'dim'))
  // What is known for sure is how long an agent has run (its tool call count is not shown).
  const elapsed = elapsedLabel(agent.elapsedMs)
  if (elapsed) out.push(seg('  ' + elapsed, 'dim'))
  const used = out.reduce((n, s) => n + s.t.length, 0)
  const room = width - used - 2
  if (agent.step && room >= 8) out.push(seg('  ' + clip(agent.step, room), 'dim'))
  return out
}

// All lines of the band, at most `maxLines`: the status line first, then one line per agent; agents that do
// not fit become "+N more". No facts and no agents -> [] (the band draws nothing).
export function bandLines({ status, agents, maxLines = 4, width = 100 }) {
  return bandRows({ status, agents, maxLines, width }).map((r) => r.line)
}

// The same lines, each with what it is: { kind: 'status' | 'agent' | 'more', line, agent? }. The band draws an
// agent's line as a picture where it can (hooks/panel-art-logic.mjs) and as the line of segments elsewhere.
export function bandRows({ status, agents, maxLines = 4, width = 100 }) {
  const rows = []
  if (status.length > 0) rows.push({ kind: 'status', line: status })
  const room = Math.max(0, maxLines - rows.length)
  const list = Array.isArray(agents) ? agents : []
  const shown = list.length > room ? Math.max(0, room - 1) : list.length
  for (const a of list.slice(0, shown)) rows.push({ kind: 'agent', agent: a, line: agentSegments(a, width) })
  if (list.length > shown && room > 0) rows.push({ kind: 'more', line: [seg(`+${list.length - shown} more agents`, 'dim')] })
  return rows
}

// Sample content for `/crew-ui demo on`: every part of the band at once, so a style can be judged without
// waiting for a busy session.
export function demoContent(now) {
  const rl = [
    { kind: 'five_hour', percentUsed: 41, resetsAt: new Date(now + (3 * 3600 + 5 * 60) * 1000).toISOString() },
    { kind: 'seven_day', percentUsed: 96, resetsAt: new Date(now + (5 * 86400 + 13 * 3600) * 1000).toISOString() },
  ]
  return {
    facts: {
      ctx: ctxChip({ tokens: 520_000, window: 1_000_000 }, 400_000),
      five: windowChip(rl, 'five_hour', now),
      week: windowChip(rl, 'seven_day', now),
      guard: { on: true, held: 2 },
      saver: true,
      compactKey: true,
    },
    agents: [
      // Every look of a row at once: a fresh estimate, a stale one (`artPct` with `artStale`), none, an agent type
      // and a model the art does not know.
      { id: 'demo-1', name: 'deep-reader', model: 'claude-sonnet-5-5', effort: 'medium', tokens: 48_100, pct: 40, artPct: 40, elapsedMs: 130_000, step: 'reading auth module' },
      { id: 'demo-2', name: 'implementer-hard', model: 'claude-opus-5-5', effort: 'high', tokens: 212_000, artPct: 62, artStale: true, elapsedMs: 252_000, step: 'running the test suite' },
      { id: 'demo-3', name: 'scanner', model: 'claude-haiku-5-5', effort: 'low', tokens: 9_300, pct: 90, artPct: 90, step: 'grep routes' },
      { id: 'demo-4', name: 'Explore', model: 'claude-fable-5-2', effort: 'max', tokens: 31_000, elapsedMs: 41_000 },
    ],
  }
}

export const lineText = (line) => line.map((s) => s.t).join('')

// ---- the status line at the foot of the band (Desktop app, ui.statusline) ---------------------------------
//   work   |   main   |   5h: %4 ~4h 20m   |   7d: %47 ~3d 16h   |   ctx:12%   |   116k   |   Haiku 5.5 ●●○○○ Medium
// Segments carry a hex `color` of their own (the colours of the line people already know); the separators are dim.

export const STATUS_LINE_SEP = '   |   '
const STATUS_LINE_HEX = { folder: '#ff3030', branch: '#2ecc40', five: '#ffd75f', week: '#5fffff', ctx: '#ff8700', model: '#ff5fff' }
// The Desktop app warms a session up in ~/.claude/spares/spare-XXXX before it moves into the project: that
// folder is never named.
const SPARE_DIR = /\/\.claude\/spares\//

// The folder to name for a working directory: its last part, '' for a spare one or none.
export function placeFolder(cwd) {
  const s = typeof cwd === 'string' ? cwd : ''
  if (s === '' || SPARE_DIR.test(s)) return ''
  return s.split('/').filter(Boolean).pop() ?? ''
}

// 116k, 1.2M, 950 (rounded down, as the line always showed it).
function lineTokens(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return ''
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  return n >= 1000 ? `${Math.floor(n / 1000)}k` : String(Math.floor(n))
}

// '~3d16h' -> '~3d 16h', '~4h20m' -> '~4h 20m', '~12m' stays.
const spacedReset = (reset) => String(reset ?? '').replace(/^(~\d+[dh])(\d)/, '$1 $2')

// The status line's looks (line.look, chosen in the settings panel's Line tab). Each is one entry of LINE_LOOK: how
// its parts are set apart (`sep`, a dim text between them, or `gap`, cells of air in the row), the cells each part
// adds around its text (`pad`: padding, a border, brackets, a mark), the band rows it takes (`rows`) and what it gives
// up first when the line is too wide (`drop`, see LINE_DROP). Colours: the parts' own colours (STATUS_LINE_HEX, the
// line people know), the theme's text colour (`text`, follows a dark or light theme), or the level of a window or the
// context (ok, warn, crit tones, which follow the theme too); fills are a low alpha over the band, never solid.
//   color      each part in its own colour, `   |   ` between (the default, as it always was)
//   plain      one calm theme text colour, dim separators
//   soft       each part on a faint tint (20 %) of its colour, a cell of air inside and one between
//   short      5h 4% · 7d 47% · ctx 12% · Haiku ●●○○○: fewer parts, shorter words, its own order
//   dots       minimal: theme text, ` · ` between, only the windows and the context coloured by their level
//   tags       label|value badges (shields.io): a dim label on a grey tint, the value on a tint of its colour
//   bracket    [work] [main] [5h: %4]: Starship's bracketed segments, brackets dim, plain characters only
//   blocks     one flat strip (VS Code, tmux): theme text on a faint grey, thin │ dividers, levels coloured
//   accent     a short bar of the part's colour (▎) before theme text, two cells apart
//   underline  each part in its colour, underlined, two cells apart
//   pills      outlined pills: a rounded 1 px border at 40 % of the part's colour, no fill, a cell apart; two rows
export const LINE_LOOKS = Object.freeze(['color', 'plain', 'soft', 'short', 'dots', 'tags', 'bracket', 'blocks', 'accent', 'underline', 'pills'])
// The order a line too wide gives things up in: the token count, the effort word, the effort dots, the folder, the
// branch, the reset times, the model's version. The windows and the context (and the limit pictures) are never
// dropped: past the last step the line is cut at its end, as before.
export const LINE_DROP = Object.freeze(['tokens', 'effort-word', 'effort', 'folder', 'branch', 'resets', 'model-version'])
export const LINE_LOOK = Object.freeze({
  color: { sep: STATUS_LINE_SEP, gap: 0, pad: 0, rows: 1, drop: LINE_DROP },
  plain: { sep: STATUS_LINE_SEP, gap: 0, pad: 0, rows: 1, drop: LINE_DROP },
  soft: { gap: 1, pad: 2, rows: 1, drop: LINE_DROP },
  short: { sep: ' · ', gap: 0, pad: 0, rows: 1, drop: ['model-version'] },
  dots: { sep: ' · ', gap: 0, pad: 0, rows: 1, drop: LINE_DROP },
  tags: { gap: 1, pad: 4, rows: 1, drop: ['tokens', 'folder', 'effort-word', 'effort', 'branch', 'resets', 'model-version'] },
  bracket: { gap: 1, pad: 2, rows: 1, drop: LINE_DROP },
  blocks: { sep: '│', gap: 0, pad: 2, rows: 1, drop: LINE_DROP },
  accent: { gap: 2, pad: 2, rows: 1, drop: LINE_DROP },
  underline: { gap: 2, pad: 0, rows: 1, drop: LINE_DROP },
  pills: { gap: 1, pad: 3, rows: 2, drop: ['tokens', 'folder', 'effort-word', 'effort', 'branch', 'resets', 'model-version'] },
})
// The parts line.order may name, in the default order.
export const LINE_PARTS = Object.freeze(['folder', 'branch', 'five', 'week', 'ctx', 'tokens', 'model', 'effort'])
// The band rows the status line takes: a pills line is boxes with a border (about 22 px: a 20 px row and the border),
// two rows; so is a line holding a limit picture taller than a row (24 px, `large`). Everything else one row.
export const LINE_ROWS = Object.freeze({ pills: 2, other: 1, tallPx: 20 })
export function lineRows(look, limits) {
  if (look === 'pills') return LINE_ROWS.pills
  const style = limits?.style
  if (style && style !== 'text' && LIMIT_STYLES.includes(style) && (LIMIT_SIZE_PX[limits.size] ?? LIMIT_SIZE_PX.medium) > LINE_ROWS.tallPx) return LINE_ROWS.pills
  return LINE_ROWS.other
}
// The same, read from a line as built (statusLineSegments): two rows when a part has a border (the pills look, or a
// part in the pill style) or a picture taller than a row (a limit, context or token picture at `large`), else one.
export function lineRowsOf(line) {
  const list = Array.isArray(line) ? line : []
  if (list.some((s) => typeof s.box === 'string')) return LINE_ROWS.pills
  if (list.some((s) => s.limit && s.limit.svg && s.limit.svg.height > LINE_ROWS.tallPx)) return LINE_ROWS.pills
  return LINE_ROWS.other
}

// ---- each part's own style (line.part.<part>.style, the settings panel's Parts tab) ------------------------------
// line.look sets the frame of every part (separators, padding, tint); a part's style sets what is inside it. The
// limits keep their own keys (line.limits.*). The short look ignores these (it stays one fixed form).
//   folder  text | tag (a dir|value badge) | pill (a rounded border) | short (cut at 10 characters) | avatar (a 16 px
//           rounded square of a colour taken from the name, its initial on it: folderAvatar; the name beside it)
//   branch  text | tag | pill | short (the last part after '/', cut at 16) | icon (⎇ before it) | state (the name,
//           then dim ⇡ ahead ⇣ behind and ● changed or ✓ clean, from `git status --porcelain=v2 --branch`: gitState)
//   ctx     text (ctx:12%) or a picture of the limit styles (ring ... number, no pace or hairlines), its tooltip the
//           figures; levels at CTX_LEVELS (70 and 90 % used, as the line always coloured the context)
//   tokens  text (116k) | compact (116k/1M, the window known) | bar | pillbar | blocks (a picture of the share used,
//           the count beside it; text when the window is not known)
//   model   text (Haiku 5.5) | short (Haiku) | dot (a dot and Haiku) | tag | icon (the family's small icon alone) |
//           icon-name (the icon, then Haiku 5.5); the dot and the icon take the part's colour (auto: the family's)
//   effort  both (●●○○○ Medium, as before) | dots | word | meter (▁▂ lit, ▃▄▅ dim) | number (2/5)
export const PART_STYLES = Object.freeze({
  folder: Object.freeze(['text', 'tag', 'pill', 'short', 'avatar']),
  branch: Object.freeze(['text', 'tag', 'pill', 'short', 'icon', 'state']),
  ctx: Object.freeze(['text', 'ring', 'ring-text', 'bar', 'pillbar', 'blocks', 'battery', 'dots', 'gauge', 'number']),
  tokens: Object.freeze(['text', 'compact', 'bar', 'pillbar', 'blocks']),
  model: Object.freeze(['text', 'short', 'dot', 'tag', 'icon', 'icon-name']),
  effort: Object.freeze(['both', 'dots', 'word', 'meter', 'number']),
})
export const PART_STYLE_DEFAULT = Object.freeze({ folder: 'text', branch: 'text', ctx: 'text', tokens: 'text', model: 'text', effort: 'both' })
// The parts the panel's part editor selects among, in its order (limits: both windows, line.limits.*).
export const EDIT_PARTS = Object.freeze(['folder', 'branch', 'limits', 'ctx', 'tokens', 'model', 'effort'])
export const CTX_LEVELS = Object.freeze({ warn: 70, crit: 90 })
// A part's own colour (line.part.<part>.hue, the part editor's colour row and /crew-ui color): auto (the part's
// colour as before), one of these names, or a #rrggbb hex (the command only). Each is picked to read on the dark
// (#1e1b1a) and the light (#ffffff) band: contrast dark / light, WCAG ratio: red 4.55/3.76, orange 4.81/3.56, amber
// 5.37/3.19, yellow 5.83/2.94, lime 5.54/3.09, green 5.19/3.30, teal 4.57/3.74, cyan 4.65/3.68, blue 4.65/3.68,
// indigo 3.83/4.47, violet 4.04/4.23, pink 4.85/3.53, grey 5.02/3.41; white 17.12/1.00 (for the dark theme only).
export const PART_PALETTE = Object.freeze({
  red: '#ef4444', orange: '#ea580c', amber: '#d97706', yellow: '#ca8a04', lime: '#65a30d', green: '#16a34a', teal: '#0d9488',
  cyan: '#0891b2', blue: '#3b82f6', indigo: '#6366f1', violet: '#8b5cf6', pink: '#ec4899', grey: '#8b8b8b', white: '#ffffff',
})
export const PART_COLOR_NAMES = Object.freeze(Object.keys(PART_PALETTE))
// The key of a part's colour: one constant, so the family's name is one line (line.part.ctx.color was taken: it is the
// context picture's threshold|fixed mode).
export const PART_COLOR_KEY = (part) => `line.part.${part}.hue`
// 'auto', a palette name or a lower-case '#rrggbb'; anything else -> undefined (refused).
export function parsePartColor(text) {
  const w = String(text ?? '').trim().toLowerCase()
  if (w === 'auto' || PART_COLOR_NAMES.includes(w)) return w
  if (w === 'gray') return 'grey'
  return /^#[0-9a-f]{6}$/.test(w) ? w : undefined
}
// The hex a part's colour draws with, or undefined for auto (the part's own).
export function partColorHex(v) {
  if (typeof v !== 'string' || v === 'auto') return undefined
  return PART_PALETTE[v] ?? (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined)
}
export const BRANCH_ICON = '⎇'

// The model's family icon (line.part.model.style icon and icon-name): a small Svg glyph per family, in the part's
// colour (auto: the family's own, modelColor), and a text glyph of the same shape where no Svg is drawn (the
// terminal, a surface without the element): opus a diamond, sonnet a triangle, haiku a leaf, fable a four-point star,
// any other a ring. Standard characters only (no private-use font glyph).
export const MODEL_GLYPH = Object.freeze({ opus: '◆', sonnet: '▲', haiku: '❦', fable: '✦', other: '◎' })
const MODEL_ICON_PATH = Object.freeze({
  opus: '<path d="M7 1 L13 7 L7 13 L1 7 Z"/>',
  sonnet: '<path d="M7 1.5 L13 12.5 L1 12.5 Z"/>',
  haiku: '<path d="M2 12 C2 6 6 2 12 2 C12 8 8 12 2 12 Z"/><path d="M2.5 11.5 L8 6" stroke="#ffffff" stroke-opacity="0.55" stroke-width="1.1" fill="none"/>',
  fable: '<path d="M7 0.5 L8.6 5.4 L13.5 7 L8.6 8.6 L7 13.5 L5.4 8.6 L0.5 7 L5.4 5.4 Z"/>',
  other: '<circle cx="7" cy="7" r="5" fill="none" stroke-width="2.4"/>',
})
export function modelIcon(family, color) {
  const f = MODEL_ICON_PATH[family] ? family : 'other'
  const c = /^#[0-9a-f]{6}$/i.test(String(color ?? '')) ? String(color).toLowerCase() : '#8b8b8b'
  const name = f === 'other' ? 'model' : f[0].toUpperCase() + f.slice(1)
  return { source: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14" fill="${c}" stroke="${c}"><title>${name}</title>${MODEL_ICON_PATH[f]}</svg>`, width: 14, height: 14, glyph: MODEL_GLYPH[f], alt: name }
}

// The folder's avatar (line.part.folder.style avatar): a 16 px rounded square of a colour taken from the name (a hash
// to a hue, at a lightness white reads on, in both themes), the name's first letter or digit on it in white. Its
// <title> is the name. { source, width, height }.
export function folderAvatar(name) {
  const n = String(name ?? '')
  let h = 0
  for (const ch of n) h = (h * 31 + ch.codePointAt(0)) >>> 0
  const initial = ([...n].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? '?').toUpperCase()
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const body = `<rect width="16" height="16" rx="4" fill="hsl(${h % 360},55%,42%)"/><text x="8" y="12" font-family="system-ui,sans-serif" font-size="10" font-weight="700" text-anchor="middle" fill="#ffffff">${esc(initial)}</text>`
  return { source: `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><title>${esc(n)}</title>${body}</svg>`, width: 16, height: 16 }
}

// The branch's state from `git status --porcelain=v2 --branch`: { ahead, behind, dirty } (ahead and behind 0 without
// an upstream), or undefined for no output.
export function gitState(stdout) {
  const text = typeof stdout === 'string' ? stdout : ''
  if (text.trim() === '') return undefined
  let ahead = 0
  let behind = 0
  let dirty = false
  for (const line of text.split('\n')) {
    const ab = /^# branch\.ab \+(\d+) -(\d+)/.exec(line)
    if (ab) {
      ahead = Number(ab[1])
      behind = Number(ab[2])
    } else if (line !== '' && !line.startsWith('#')) dirty = true
  }
  return { ahead, behind, dirty }
}

// The dim text after the branch in the state style: ' ⇡2 ⇣1 ●' (changes), ' ✓' (clean, in step), '' when not known.
// The glyph says it, not the colour alone.
export function gitStateText(git) {
  if (!git || typeof git !== 'object') return ''
  const marks = []
  if (git.ahead > 0) marks.push('⇡' + git.ahead)
  if (git.behind > 0) marks.push('⇣' + git.behind)
  marks.push(git.dirty ? '●' : '✓')
  return ' ' + marks.join(' ')
}
const EFFORT_METER = '▁▂▃▄▅'
// line.gap: the air between parts. normal is each look's own; tight takes air away and loose adds some. A look with a
// separator keeps its mark and changes the spaces around it (color and plain `   |   `: ` | ` tight, `    |    `
// loose; dots and short ` · `: `·` and `  ·  `; blocks `│`: the same tight, ` │ ` loose); a look of gaps changes
// the gap by a cell (soft, tags, bracket, pills 1: 0 and 2; accent and underline 2: 1 and 3).
export const LINE_GAPS = Object.freeze(['tight', 'normal', 'loose'])
// line.pad: the cells of padding each side inside a tinted or bordered part (soft, tags, blocks, pills, and a part in
// the tag or pill style); 1 is the looks' own.
export const LINE_PADS = Object.freeze([0, 1, 2])
// line.detail: the detail of the parts on a press of ⓘ at the line's end (a small table above the line), or off (a
// picture keeps its tooltip either way). The user's decision of 2026-12-03: hover no longer puts text into the line;
// a value saved before (hover, both) reads as click (config-logic.mjs lineDetail).
export const LINE_DETAILS = Object.freeze(['off', 'click'])
// line.sep: the mark between the parts. auto (the default) is each look's own (LINE_LOOK: `   |   `, ` · `, `│`, or air
// alone), exactly as before the setting existed. The others put that mark between the parts in every look, a cell of
// air each side (line.gap: none tight, two loose; space is air alone: 1, 2 or 3 cells). Standard characters only, no
// private-use (Nerd Font) glyph; a separator is decorative, dim, and drawn only between two drawn parts.
export const LINE_SEPS = Object.freeze(['auto', 'space', 'dot', 'rule', 'chevron', 'slash', 'diamond'])
export const SEP_MARK = Object.freeze({ space: '', dot: '·', rule: '│', chevron: '›', slash: '/', diamond: '◆' })
export const DETAIL_MAX = 40 // the widest detail a text part shows in place on hover, in cells (past it: the ⓘ table)

export function lineSpacing(look, gap, sep) {
  const L = LINE_LOOK[look] ?? LINE_LOOK.color
  const g = gap === 'tight' ? -1 : gap === 'loose' ? 1 : 0
  if (typeof sep === 'string' && sep !== 'auto' && SEP_MARK[sep] !== undefined) {
    const mark = SEP_MARK[sep]
    if (mark === '') return { sep: ' '.repeat(2 + g), gap: 0, own: true }
    const s = ' '.repeat(1 + g)
    return { sep: s + mark + s, gap: 0, own: true }
  }
  if (g === 0) return { sep: L.sep, gap: L.gap }
  if (L.sep) {
    const mark = L.sep.trim()
    const pad = L.sep.length - L.sep.trimStart().length
    const s = ' '.repeat(g < 0 ? (pad > 1 ? 1 : 0) : pad + 1)
    return { sep: s + mark + s, gap: 0 }
  }
  return { gap: Math.max(0, L.gap + g) }
}

const partStyleOf = (opts, part) => {
  const s = opts?.parts?.[part]?.style
  return PART_STYLES[part].includes(s) ? s : PART_STYLE_DEFAULT[part]
}
const clipEnd = (s, n) => ([...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s)
const SOFT_ALPHA = 0.2
const TAG_ALPHA = 0.16
const PILL_ALPHA = 0.4
const LINE_NEUTRAL = 'rgb(127,127,127)' // a part with no colour of its own (tokens)
const LINE_GREY = 'rgba(127,127,127,0.16)' // the blocks strip and a tag's label: a grey that reads on both themes
const LINE_LABEL_GREY = 'rgba(127,127,127,0.22)'
const tintOf = (color, alpha) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(color ?? ''))
  if (m) return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${alpha})`
  return `rgba(127,127,127,${alpha})`
}
// The tags look's labels.
const TAG_LABEL = { folder: 'dir', branch: 'git', five: '5h', week: '7d', ctx: 'ctx', tokens: 'tok', model: 'model' }

// line.order: a comma list of LINE_PARTS ('folder,branch,five,...'). Unknown names are left out, a name given twice
// counts once, the parts not named follow in the default order. No known name at all -> undefined (not valid).
export function lineOrder(text) {
  const named = String(text ?? '')
    .split(',')
    .map((w) => w.trim().toLowerCase())
    .filter((w) => LINE_PARTS.includes(w))
  if (named.length === 0) return undefined
  const seen = [...new Set(named)]
  return [...seen, ...LINE_PARTS.filter((p) => !seen.includes(p))]
}

// The cells a status line takes in its look: each segment's text (or a limit picture's fixed cells), the look's
// padding around each part, and the air between parts.
// sp (optional): { gap, pad } (lineSpacing's gap, line.pad), the look's own by default. A part's padding is read from
// its segment: a tag 4 pads (label and value), a pill 2 pads and its border, a tint 2 pads, brackets and a mark 2.
export function lineCells(line, look, sp) {
  const L = LINE_LOOK[look] ?? LINE_LOOK.color
  const gap = typeof sp?.gap === 'number' ? sp.gap : L.gap
  const pad = LINE_PADS.includes(sp?.pad) ? sp.pad : 1
  const list = Array.isArray(line) ? line : []
  const parts = list.filter((s) => s.part)
  const text = list.reduce((n, s) => n + (s.limit ? s.limit.cells : textCells((s.label ?? '') + (s.pre ? s.pre.t : '') + s.t + (s.rest ?? ''))), 0)
  const frame = parts.filter((s) => !s.limit).reduce((n, s) => n + segPad(s, pad), 0)
  return text + frame + Math.max(0, parts.length - 1) * gap
}
const segPad = (s, pad) => {
  const p = typeof s.pad === 'number' ? s.pad : pad
  if (typeof s.label === 'string') return 4 * p
  if (typeof s.box === 'string') return 2 * p + 1
  if (typeof s.bg === 'string') return 2 * p
  return s.bracket || typeof s.mark === 'string' ? 2 : 0
}

// The air (cells) a line's look keeps between its parts, read from its segments: 2 for accent and underline, 1 for
// the tinted, outlined, tagged and bracketed parts (soft, pills, tags, bracket), 0 where separators set them apart
// (color, plain, short, dots, and blocks, one strip with its dividers).
export function lineGapOf(line) {
  const list = Array.isArray(line) ? line : []
  if (list.some((s) => s.bare || (s.part === undefined && typeof s.t === 'string' && s.t.trim() !== ''))) return 0
  const parts = list.filter((s) => s.part && !s.limit)
  if (parts.some((s) => typeof s.mark === 'string' || s.underline)) return LINE_LOOK.accent.gap
  if (parts.some((s) => typeof s.bg === 'string' || typeof s.box === 'string' || typeof s.label === 'string' || s.bracket)) return 1
  return list.some((s) => s.limit) && !list.some((s) => s.part === undefined) && list.length > 1 ? 1 : 0
}

const LEVEL_TONE = { ok: 'ok', warn: 'warn', crit: 'crit', dim: 'dim' }

// info: { folder, branch, five, week (windowChip), ctx (ctxChip), tokens (number), model, effort }; what is
// missing is left out. Nothing at all -> []. `show` (showOf, optional): the parts a person hid are left out (show.ctx
// the percent, show.tokens the token count, show.model the model name, show.effort the dots and the effort word).
// Each part carries its name (`part`: folder, branch, five, week, ctx, tokens, model, effort) for /crew-ui why; the
// separators have none. The model and its effort right after it are one part (`model`), as the line always showed
// them. `opts`: { look (LINE_LOOKS, default color), order (lineOrder's list, default LINE_PARTS), limits, room };
// short keeps its own order and words.
// limits: { style (LIMIT_STYLES; text, the default, is the words), size, windows (both|5h|7d), color, cap, pace,
// numbers, reset, mode, warn, crit, words }: in a picture style the windows are drawn small (a part `limits` for a
// style drawing both at once), each carrying `limit` (limitDraw's answer: its Svg, tooltip, text beside, fixed cells).
// room: the cells the line may take; past it the look's `drop` steps are taken one by one (LINE_DROP) until it fits.
// The color look with the windows as words is never fitted (the line as it always was, cut at its end).
// A segment may carry: color (a hex or the theme's `text`) or tone, bold, bg (a tint behind the text, padded a cell
// each side), box (a pills border colour), label and labelBg (tags), bracket (bracket), mark (accent: the bar's
// colour), underline, limit.
const PICTURE_PART = (style) => style !== 'text' && LIMIT_STYLES.includes(style)

export function statusLineSegments(info, show, opts) {
  const look = LINE_LOOKS.includes(opts?.look) ? opts.look : opts?.look === 'chips' ? 'pills' : 'color'
  const lim = opts?.limits && LIMIT_STYLES.includes(opts.limits.style) && opts.limits.style !== 'text' ? opts.limits : undefined
  const room = typeof opts?.room === 'number' && Number.isFinite(opts.room) && opts.room > 0 ? opts.room : undefined
  const sp = { gap: lineSpacing(look, opts?.gap, opts?.sep).gap, pad: LINE_PADS.includes(opts?.pad) ? opts.pad : 1 }
  // A part in its own style (a picture, a tag, a pill) is fitted like a look's: the color look's words alone are not.
  // A part drawn as a picture, a tag or a pill is fitted as a look's parts are; word styles keep the color look's rule.
  const styled = look !== 'short' && (['ctx', 'tokens'].some((p) => PICTURE_PART(partStyleOf(opts, p))) || ['folder', 'branch', 'model'].some((p) => ['tag', 'pill'].includes(partStyleOf(opts, p))) || partStyleOf(opts, 'folder') === 'avatar')
  const build = (cut) => lineBuild(info, show, opts, look, lim, cut)
  let line = build(new Set())
  if (room === undefined || (look === 'color' && !lim && !styled && opts?.gap !== 'loose')) return line
  const cut = new Set()
  for (const step of LINE_LOOK[look].drop) {
    if (lineCells(line, look, sp) <= room) break
    cut.add(step)
    line = build(cut)
  }
  return line
}


function lineBuild(info, show, opts, look, lim, cut) {
  const i = info ?? {}
  const short = look === 'short'
  const order = short ? LINE_PARTS : Array.isArray(opts?.order) ? lineOrder(opts.order.join(',')) ?? LINE_PARTS : LINE_PARTS
  const meter = effortMeter(i.effort)
  const tags = look === 'tags'
  const style = (part) => (short ? PART_STYLE_DEFAULT[part] : partStyleOf(opts, part))
  const own = (part) => opts?.parts?.[part] ?? {}
  const least = (part) => opts?.minCells?.[part]
  // A part's own colour (line.part.<part>.hue): it replaces the part's colour in every look and style.
  const hue = (part) => (short ? undefined : partColorHex(own(part).hue))
  const hueOf = (part) => (hue(part) ? { hue: hue(part) } : {})
  const frameOf = (s) => (s === 'tag' || s === 'pill' ? { frame: s } : {})
  const piece = {}
  if (!short && i.folder && shown(show, 'folder') && !cut.has('folder')) {
    const s = style('folder')
    const color = hue('folder') ?? STATUS_LINE_HEX.folder
    if (s === 'avatar') {
      // The avatar is drawn as a limit picture is (a keyed Box: the picture, the name beside it, its tooltip the path).
      const name = String(i.folder)
      const svg = folderAvatar(name)
      piece.folder = { t: name, tone: 'other', color, limit: { style: 'avatar', svg, title: i.path ? homePath(i.path) : name, num: name, cells: Math.ceil(svg.width / 7) + 1 + textCells(name) } }
    } else piece.folder = { t: s === 'short' ? clipEnd(String(i.folder), 10) : String(i.folder), color, ...hueOf('folder'), ...frameOf(s) }
  }
  if (!short && i.branch && shown(show, 'branch') && !cut.has('branch')) {
    const s = style('branch')
    const b = String(i.branch)
    const state = s === 'state' ? gitStateText(i.git) : ''
    piece.branch = { t: s === 'short' ? clipEnd(b.split('/').pop() || b, 16) : s === 'icon' ? `${BRANCH_ICON} ${b}` : b, color: hue('branch') ?? STATUS_LINE_HEX.branch, ...hueOf('branch'), ...frameOf(s), ...(state ? { rest: state } : {}) }
  }
  const wins = [[i.five, 'five'], [i.week, 'week']].filter(([, part]) => shown(show, 'limits') && shown(show, part))
  if (lim) {
    // The windows as pictures: line.limits.windows narrows them further (show.* hides one whatever it says).
    // A window with no reading is not drawn at all (the Ultra plan has no 5-hour window: no empty track, no dash).
    const want = wins.filter(([w, part]) => w && typeof w.percent === 'number' && lim.windows !== (part === 'five' ? '7d' : '5h'))
    const o = { size: lim.size, color: lim.color, cap: lim.cap, pace: lim.pace, numbers: lim.numbers, reset: cut.has('resets') ? 'off' : lim.reset, mode: lim.mode, warn: lim.warn, crit: lim.crit, words: lim.words }
    // A colour of the limits' own is the fixed colour (line.limits.color fixed); threshold keeps the level colours.
    const limHue = hue('limits')
    const draw = (st, w, extra) => {
      const d = limitDraw(st, w, { ...o, ...extra, ...(limHue ? { fixed: Array.isArray(extra.fixed) ? extra.fixed.map(() => limHue) : limHue } : {}) })
      return { t: d.num, tone: d.num === '–' ? 'dim' : lim.color === 'fixed' ? 'other' : LEVEL_TONE[d.level], limit: d }
    }
    if (lim.style === 'hairlines' && want.length > 0) piece.five = { ...draw('hairlines', want.map(([w, part]) => [part === 'five' ? '5h' : '7d', w]), { fixed: want.map(([, part]) => STATUS_LINE_HEX[part]), minCells: least('limits') }), as: 'limits' }
    else for (const [w, part] of want) piece[part] = draw(lim.style, w, { label: part === 'five' ? '5h' : '7d', fixed: STATUS_LINE_HEX[part], minCells: least(part) })
  } else {
    for (const [w, part] of wins) {
      if (!w || typeof w.percent !== 'number') continue
      const reset = cut.has('resets') ? '' : spacedReset(w.reset)
      const level = look === 'dots' || look === 'blocks' ? limitLevel(w.percent, opts?.limits?.warn, opts?.limits?.crit) : undefined
      piece[part] = {
        t: short ? `${w.label} ${w.percent}%` : tags ? `${w.percent}%${reset ? ' ' + reset : ''}` : `${w.label}: %${w.percent}${reset ? ' ' + reset : ''}`,
        color: hue('limits') ?? STATUS_LINE_HEX[part],
        ...hueOf('limits'),
        ...(level ? { level } : {}),
      }
    }
  }
  const W = { ...DETAIL_WORDS, ...(opts?.words ?? {}) }
  const ctxPct = i.ctx && !i.ctx.stale && typeof i.ctx.percent === 'number' ? i.ctx.percent : undefined
  const ctxWin = i.ctx && !i.ctx.stale && typeof i.ctx.window === 'string' && i.ctx.window !== '' ? i.ctx.window : undefined
  // A picture of a share used (the context, the tokens): one window of the limit drawings with no reset time, at the
  // context's own levels, with a tooltip and a text beside of its own.
  const share = (st, pct, label, extra) => {
    const d = limitDraw(st, { label, percent: pct }, { warn: CTX_LEVELS.warn, crit: CTX_LEVELS.crit, label, fixed: STATUS_LINE_HEX.ctx, ...extra, ...(extra.hue ? { fixed: extra.hue } : {}) })
    return { t: d.num, tone: d.num === '–' ? 'dim' : extra.color === 'fixed' ? 'other' : LEVEL_TONE[d.level], limit: d }
  }
  const cs = style('ctx')
  if (shown(show, 'ctx') && i.ctx && i.ctx.stale) piece.ctx = { t: short ? 'ctx —' : tags ? '—' : 'ctx:—', color: hue('ctx') ?? STATUS_LINE_HEX.ctx, ...hueOf('ctx') }
  else if (shown(show, 'ctx') && ctxPct !== undefined && PICTURE_PART(cs)) {
    const c = own('ctx')
    const tok = typeof i.ctx.tokens === 'string' && i.ctx.tokens !== '' ? ` · ${i.ctx.tokens} ${W.tokens}` : ''
    piece.ctx = share(cs, ctxPct, 'ctx', { size: c.size, color: c.color, numbers: c.numbers, mode: c.mode, title: `${W.context}: ${c.mode === 'left' ? 100 - ctxPct : ctxPct}% ${c.mode === 'left' ? W.left : W.used}${tok}`, minCells: least('ctx'), hue: hue('ctx') })
  } else if (shown(show, 'ctx') && ctxPct !== undefined) piece.ctx = { t: short ? `ctx ${ctxPct}%` : tags ? `${ctxPct}%` : `ctx:${ctxPct}%`, color: hue('ctx') ?? STATUS_LINE_HEX.ctx, ...hueOf('ctx'), level: ctxPct >= CTX_LEVELS.crit ? 'crit' : ctxPct >= CTX_LEVELS.warn ? 'warn' : 'ok' }
  const tok = !short && shown(show, 'tokens') && !cut.has('tokens') ? lineTokens(i.tokens) : ''
  if (tok) {
    const s = style('tokens')
    const th = hue('tokens')
    const tc = th ? { color: th, hue: th } : {}
    if (s === 'compact' && ctxWin) piece.tokens = { t: `${tok}/${ctxWin}`, ...tc }
    else if (PICTURE_PART(s) && ctxWin && ctxPct !== undefined) piece.tokens = share(s, ctxPct, 'tok', { size: own('tokens').size, numbers: 'on', num: tok, title: `${W.tokens}: ${tok} ${W.of} ${ctxWin}`, minCells: least('tokens'), ...(th ? { color: 'fixed', hue: th } : {}) })
    else piece.tokens = { t: tok, ...tc }
  }
  const fam = familyOf(i.model)
  const family = fam === 'other' ? modelLabel(i.model) : fam[0].toUpperCase() + fam.slice(1)
  const ms = style('model')
  const modelText = !i.model || !shown(show, 'model') ? '' : short || cut.has('model-version') || ms === 'short' || ms === 'dot' ? family : modelLabel(i.model)
  // The dot and the icon take the part's colour (line.part.model.hue), auto the family's own.
  const markColor = hue('model') ?? modelColor(i.model)
  if (modelText && !short && (ms === 'icon' || ms === 'icon-name')) {
    const icon = modelIcon(fam, markColor)
    piece.model = { t: ms === 'icon' ? '' : modelText, color: hue('model') ?? STATUS_LINE_HEX.model, ...hueOf('model'), pre: { t: icon.glyph + (ms === 'icon' ? '' : ' '), color: markColor }, icon: { ...icon, family: fam, color: markColor } }
  } else if (modelText) piece.model = { t: modelText, color: hue('model') ?? STATUS_LINE_HEX.model, ...hueOf('model'), ...(ms === 'dot' && !short ? { pre: { t: '● ', color: markColor } } : {}), ...frameOf(ms) }
  if (meter && shown(show, 'effort') && !cut.has('effort')) {
    const es = short ? 'dots' : style('effort')
    const step = meter.glyph.split('●').length - 1
    const word = effortWord(i.effort)
    const eh = { color: hue('effort') ?? STATUS_LINE_HEX.model, ...hueOf('effort') }
    if (es === 'meter') piece.effort = { t: EFFORT_METER.slice(0, step), rest: EFFORT_METER.slice(step), ...eh }
    else piece.effort = { t: es === 'dots' || (es === 'both' && cut.has('effort-word')) ? meter.glyph : es === 'word' ? word : es === 'number' ? `${step}/5` : `${meter.glyph} ${word}`, ...eh }
  }
  const parts = []
  for (const name of order) {
    const p = piece[name]
    if (!p) continue
    const last = parts[parts.length - 1]
    // The effort right after its model joins it: 'Haiku 5.5 ●●○○○ Medium', one part (a meter's dim rest with it),
    // unless one of them has a colour of its own that the other does not share (then each keeps its own).
    if (name === 'effort' && last && last.part === 'model' && last.hue === p.hue) {
      last.t = last.t === '' ? (last.pre ? ' ' : '') + p.t : last.t + ' ' + p.t
      if (p.rest) last.rest = p.rest
    } else parts.push({ ...p, part: p.as ?? name })
  }
  const L = LINE_LOOK[look]
  const spacing = lineSpacing(look, opts?.gap, opts?.sep)
  const sep = spacing.sep
  const pad = LINE_PADS.includes(opts?.pad) ? opts.pad : 1
  const out = []
  for (const p of parts) {
    // A separator of line.sep's own is `bare` (the air is in its text: the parts get no gap of the look's).
    if (out.length > 0 && sep) out.push(look === 'blocks' ? { t: sep, tone: 'dim', bg: LINE_GREY, bare: true } : spacing.own ? { t: sep, tone: 'dim', bare: true } : { t: sep, tone: 'dim' })
    if (p.limit) {
      out.push({ t: p.t, tone: p.tone, part: p.part, limit: p.limit, ...(p.limit.style === 'avatar' && p.color ? { color: p.color } : {}) })
      continue
    }
    const seg = { t: p.t, tone: 'other', part: p.part }
    const own = p.color
    const levelTone = p.level ? LEVEL_TONE[p.level] : undefined
    if (look === 'color' || look === 'short' || look === 'soft' || look === 'bracket' || look === 'underline' || look === 'pills') {
      if (own) seg.color = own
    } else if ((look === 'dots' || look === 'blocks') && levelTone) {
      seg.tone = levelTone
    } else seg.color = 'text'
    // A colour of the part's own wins in every look (the dots and blocks looks keep a level's colour).
    if (p.hue && !((look === 'dots' || look === 'blocks') && levelTone)) seg.color = p.hue
    // A part in the tag or pill style takes that frame in place of the look's.
    const tag = p.frame === 'tag' || (!p.frame && look === 'tags')
    if (p.frame === 'pill' || (!p.frame && look === 'pills')) seg.box = tintOf(own ?? LINE_NEUTRAL, PILL_ALPHA)
    else if (tag) {
      seg.label = TAG_LABEL[p.part] ?? p.part
      seg.labelBg = LINE_LABEL_GREY
      seg.bg = tintOf(own ?? LINE_NEUTRAL, TAG_ALPHA)
      seg.bold = true
    } else if (!p.frame) {
      if (look === 'soft') seg.bg = tintOf(own ?? LINE_NEUTRAL, SOFT_ALPHA)
      if (look === 'blocks') seg.bg = LINE_GREY
      if (look === 'bracket') seg.bracket = true
      if (look === 'accent') seg.mark = own ?? LINE_NEUTRAL
      if (look === 'underline') seg.underline = true
    }
    if (p.pre) seg.pre = p.pre
    if (p.icon) seg.icon = p.icon
    if (p.rest) seg.rest = p.rest
    if (pad !== 1 && (typeof seg.bg === 'string' || typeof seg.box === 'string' || typeof seg.label === 'string')) seg.pad = pad
    out.push(seg)
  }
  return out
}

// ---- the detail of each part: on hover in place, and the ⓘ table above the line (line.detail) -------------------
// The words in the person's language (crew-ui passes them); English by default.
export const DETAIL_WORDS = Object.freeze({ used: 'used', left: 'left', resets: 'resets in', at: 'at', of: 'of', tokens: 'tokens', context: 'context', effort: 'effort', branch: 'branch', folder: 'folder', model: 'model', none: LIMIT_WORDS.none })

// A path under a home folder as ~/...: '/Users/ana/work/shop' -> '~/work/shop'.
export function homePath(p) {
  return String(p ?? '').replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~')
}

const segText = (s) => (s.pre ? s.pre.t : '') + s.t + (s.rest ?? '')

// The in-place hover text of each text part of a built line ({ part: text }): what the part says in full. Only where
// it says more than the part (a picture has its tooltip instead) and is at most DETAIL_MAX cells, so a hover never
// pushes the line far. info as statusLineSegments takes it, with `path` (the working folder) for the folder.
export function lineDetails(info, line, words) {
  const i = info ?? {}
  const W = { ...DETAIL_WORDS, ...(words ?? {}) }
  const out = {}
  for (const s of Array.isArray(line) ? line : []) {
    if (typeof s.part !== 'string' || s.limit) continue
    let d
    if (s.part === 'five' || s.part === 'week') d = i[s.part] ? limitTitle(i[s.part], i[s.part].label ?? '', { used: W.used, left: W.left, resets: W.resets, none: W.none }) : undefined
    else if (s.part === 'ctx' && i.ctx && !i.ctx.stale && typeof i.ctx.percent === 'number') d = `${W.context} ${i.ctx.percent}% ${W.used}${i.ctx.tokens && i.ctx.window ? ` · ${i.ctx.tokens} ${W.of} ${i.ctx.window}` : ''}`
    else if (s.part === 'tokens') {
      const tok = lineTokens(i.tokens)
      d = tok ? `${tok} ${W.tokens}${i.ctx && i.ctx.window && typeof i.ctx.percent === 'number' ? ` ${W.of} ${i.ctx.window} (${i.ctx.percent}%)` : ''}` : undefined
    } else if (s.part === 'model' && i.model) d = `${i.model}${effortMeter(i.effort) ? ` · ${W.effort} ${effortWord(i.effort)}` : ''}`
    else if (s.part === 'effort' && effortMeter(i.effort)) d = `${W.effort} ${effortWord(i.effort)}`
    else if (s.part === 'branch' && i.branch) d = `${W.branch} ${i.branch}`
    else if (s.part === 'folder' && i.folder) d = i.path ? homePath(i.path) : String(i.folder)
    if (d && d !== segText(s) && textCells(d) <= DETAIL_MAX) out[s.part] = d
  }
  return out
}

// The local clock time of a reset: '17:40', or '05.12 17:40' when it is more than a day away.
export function resetClock(at, now) {
  if (typeof at !== 'number' || !Number.isFinite(at)) return ''
  const d = new Date(at)
  const two = (n) => String(n).padStart(2, '0')
  const hm = `${two(d.getHours())}:${two(d.getMinutes())}`
  return typeof now === 'number' && at - now > 86_400_000 ? `${two(d.getDate())}.${two(d.getMonth() + 1)} ${hm}` : hm
}

// The ⓘ table: one row per part, { id, label, pct (a bar's share used, or undefined), win (the window, for its
// picture), text }: each window with the percent used and left, the time to its reset and its clock time; the
// context with its tokens; the model with its id and effort; the folder (its path) and the branch. Parts hidden with
// show.* are left out here too.
export function lineDetailRows(info, show, words, now) {
  const i = info ?? {}
  const W = { ...DETAIL_WORDS, ...(words ?? {}) }
  const rows = []
  for (const [w, part] of [[i.five, 'five'], [i.week, 'week']]) {
    if (!shown(show, 'limits') || !shown(show, part) || !w) continue
    if (typeof w.percent !== 'number') {
      rows.push({ id: part, label: w.label ?? part, text: W.none })
      continue
    }
    const reset = String(w.reset ?? '').replace(/^~/, '').replace(/^(\d+[dh])(\d)/, '$1 $2')
    const clock = resetClock(w.at, now)
    rows.push({ id: part, label: w.label, pct: w.percent, win: w, text: `${w.percent}% ${W.used} · ${Math.max(0, 100 - w.percent)}% ${W.left}${reset ? ` · ${W.resets} ${reset}` : ''}${clock ? ` (${W.at} ${clock})` : ''}` })
  }
  if (shown(show, 'ctx') && i.ctx) {
    if (i.ctx.stale || typeof i.ctx.percent !== 'number') rows.push({ id: 'ctx', label: 'ctx', text: '—' })
    else rows.push({ id: 'ctx', label: 'ctx', pct: i.ctx.percent, text: `${i.ctx.percent}% ${W.used}${i.ctx.tokens && i.ctx.window ? ` · ${i.ctx.tokens} ${W.of} ${i.ctx.window} ${W.tokens}` : lineTokens(i.tokens) ? ` · ${lineTokens(i.tokens)} ${W.tokens}` : ''}` })
  }
  if (i.model && shown(show, 'model')) rows.push({ id: 'model', label: W.model, text: `${modelLabel(i.model)} · ${i.model}${effortMeter(i.effort) ? ` · ${W.effort} ${effortWord(i.effort)}` : ''}` })
  const place = [i.folder && shown(show, 'folder') ? (i.path ? homePath(i.path) : String(i.folder)) : '', i.branch && shown(show, 'branch') ? `${W.branch} ${i.branch}` : ''].filter(Boolean)
  if (place.length > 0) rows.push({ id: 'place', label: W.folder, text: place.join(' · ') })
  return rows
}

// The same table as text (`/crew-ui detail`, the terminal): a label column, a bar of ten cells, the words.
export function lineDetailText(rows) {
  const list = Array.isArray(rows) ? rows : []
  const w = Math.max(0, ...list.map((r) => [...String(r.label)].length))
  return list.map((r) => `${String(r.label).padEnd(w)}  ${typeof r.pct === 'number' ? bar(r.pct, 10) + ' ' : ''}${r.text}`).join('\n')
}

// The band rows the ⓘ table takes on the Desktop: its rounded card's border (about a row, top and bottom) and a row
// per part (a 16 px bar fits a row). Short of room the last rows go; with no row left it is not drawn.
export const DETAIL_ROWS = Object.freeze({ frame: 1, row: 1 })
export function detailLayout(rows, room) {
  const list = Array.isArray(rows) ? rows : []
  const r = typeof room === 'number' && Number.isFinite(room) ? Math.floor(room) : Infinity
  const n = Math.max(0, Math.min(list.length, Math.floor((r - DETAIL_ROWS.frame) / DETAIL_ROWS.row)))
  return { rows: list.slice(0, n), height: n > 0 ? Math.ceil(DETAIL_ROWS.frame + n * DETAIL_ROWS.row) : 0 }
}

// ---- agent cards on Desktop: the width one needs, and how many share a row ---------------------------------
//
// Measured in cells, generously: a Desktop cell is a little wider than an average letter of the proportional
// font, so one cell per letter leaves room; the dots are wider than letters, and a picture of N px takes N/7
// cells. A card is: frame (border and padding) | face | two lines of text | tokens/time column | the button,
// one gap between each. Line 1: name, model, dots, effort word (and the 'first run' tag where it fits). Line 2:
// the bar, the estimate (sized at 'no estimate' always) and a short piece of the step, the one thing that shrinks.
// The row count depends only on what stays put while an agent runs (name, model, effort, the button's label),
// never on tokens, time, the step or the tag, so cards do not jump between rows (a jump remounts the pictures).
export const CARD_CELLS = { frame: 4, gap: 1, rowGap: 2, figs: 7, pct: 11, stepMin: 6, tag: 9, dot: 1.4, pxPerCell: 7, maxPerRow: 4, stretch: 1.5 }

export function textCells(s) {
  let n = 0
  for (const ch of String(s ?? '')) n += ch === '●' || ch === '○' ? CARD_CELLS.dot : 1
  return n
}

// Parts laid out in a row with one gap between those that are drawn.
const inRow = (parts) => {
  const drawn = parts.filter((p) => p > 0)
  return drawn.reduce((a, b) => a + b, 0) + CARD_CELLS.gap * Math.max(0, drawn.length - 1)
}
const pxCells = (px) => Math.ceil(px / CARD_CELLS.pxPerCell)

// c: agentCardText's answer. tag: with the 'first run' tag after the name.
export function cardLine1Cells(c, tag = false) {
  const dots = c && c.dots ? String(c.dots).replace(/ /g, '') : ''
  return inRow([textCells(c?.name), textCells(c?.model), textCells(dots), textCells(c?.effort), tag ? CARD_CELLS.tag : 0])
}

export function cardLine2Cells() {
  return inRow([pxCells(BAR_WIDTH), CARD_CELLS.pct, CARD_CELLS.stepMin])
}

// Everything in a card but its two lines of text.
const cardChrome = (buttonLabel) => CARD_CELLS.frame + inRow([pxCells(FACE_SIZE), 1, CARD_CELLS.figs, textCells(buttonLabel)]) - 1

// The cells one card needs for all of its text on one line each (the step at its shortest).
export function cardNeedCells(c, buttonLabel = '') {
  return cardChrome(buttonLabel) + Math.max(cardLine1Cells(c), cardLine2Cells())
}

// The room the two lines get in a cell `cell` wide (for the tag: drawn only where it fits).
export function cardTextRoom(cell, buttonLabel = '') {
  return cell - cardChrome(buttonLabel)
}

// How the cards share the band: `fit` is how many of the widest card fit side by side (one to maxPerRow); the
// rows are balanced (5 in rows of 3 -> 3 and 2); a row of fewer cards than `per` is filled out with empty cells.
// Empty cells are added beyond the balanced count only where a card would otherwise stretch past `stretch`
// times its need (one agent alone in a wide band takes half of it, not all). per: cells in a row; cell: the
// width of one; minWidth: the narrowest a card may be drawn (never wider than the band).
// count (optional): the cells to lay out when not one per need (a '+N more' cell, or fewer cards than needs).
// fit: how many of the widest card fit side by side.
// maxPer (optional): the most cards a row takes (a card size's own, CARD_SIZE; CARD_CELLS.maxPerRow by default).
export function cardGrid(columns, needs, count, maxPer = CARD_CELLS.maxPerRow) {
  const cols = typeof columns === 'number' && columns > 0 ? columns : 100
  const list = Array.isArray(needs) ? needs.filter((n) => typeof n === 'number' && n > 0) : []
  const need = list.length > 0 ? Math.max(...list) : 1
  const gap = CARD_CELLS.rowGap
  const fit = Math.max(1, Math.min(maxPer, Math.floor((cols + gap) / (need + gap))))
  const cellAt = (p) => (cols - gap * (p - 1)) / p
  const n = Number.isInteger(count) && count >= 0 ? count : list.length
  let per = n === 0 ? fit : Math.ceil(n / Math.ceil(n / fit))
  while (per < fit && cellAt(per) > need * CARD_CELLS.stretch) per++
  const cell = cellAt(per)
  return { per, fit, cell, need, minWidth: Math.max(1, Math.floor(Math.min(need, cell))) }
}

// What a block of agent card rows costs in the band's rows (Desktop), from a measure on the Desktop app
// (2026-11-30, /crew-ui why and a screenshot): maxRows 12 was a band of about 225 px, so a row is about 18.75 px;
// one card row was 57 px tall (about 3.04 rows) and the gap between two card rows is the `xs` step (about 4 px,
// 0.21 rows). Charged a little high on purpose (row 3.05, gap 0.25), and the fit keeps half a row free (margin)
// for what is drawn but not charged (the `sm` gap above the status line).
export const CARD_ROWS = { row: 3.05, gap: 0.25, margin: 0.5 }

// The rows `k` card rows take, the gaps between them included (a fraction; 0 for none).
export function cardBlockRows(k, b = CARD_ROWS) {
  const n = Number.isInteger(k) && k > 0 ? k : 0
  return n > 0 ? n * b.row + (n - 1) * b.gap : 0
}

// The rows of agent cards the band has room for (Desktop): the most whole card rows whose block (cardBlockRows)
// fits in what maxRows leaves after the frame, the status line, the status row, a question and the margin.
// At least `min` rows (1 by default; 0 while a question is shown: its rows come first, the cards get what is
// left). room: { maxRows, frame, line, status, question } in rows.
export function cardRowsFit({ maxRows, frame = 0, line = 0, status = 0, question = 0 } = {}, min = 1, b = CARD_ROWS) {
  const rows = typeof maxRows === 'number' && Number.isFinite(maxRows) ? maxRows : 0
  const left = rows - frame - line - status - question - b.margin
  let k = 0
  while (k < 100 && cardBlockRows(k + 1, b) <= left + 1e-9) k++
  return Math.max(min, k)
}

// ---- the agent table on Desktop (panel.style text) ---------------------------------------------------------
//
// Each running agent is one row of fixed-width cells, so every column starts at one x in every row:
//   name [first run] | model | ●●○○○ | effort | ▬▬▬──── pct | tokens | time | step (flexible) | ▸ open
// Widths in cells (a Desktop cell is about 8.8 px). Only the name column depends on the agents in view (their
// longest name, capped) and the tag column on whether one of them runs a type for the first time; neither
// changes while an agent runs, so the columns do not jump when tokens or time grow (those are fixed and capped).
// 'no estimate' takes the progress cell's place, never a column of its own. The terminal keeps its plain line
// (agentSegments).
// dots: five dots of about 1.2 cells each (the Desktop's ● is wider than a cell) and the effort word its own 7 cells
// ('medium', 'xhigh'), so neither is ever cut with '…' (user, 2026-12-02).
export const TABLE_CELLS = { nameMin: 6, nameMax: 18, tag: 9, model: 10, dots: 7, effort: 7, bar: 10, pct: 4, tokens: 5, time: 5, gap: 1 }
// The rows between two agent rows: the `xs` step (about 4 px of a 18.75 px row), charged a little high. lineGap: the
// one empty row between the table and the status line under it (they touched, user 2026-12-02).
export const TABLE_ROWS = { gap: 0.25, lineGap: 1 }

const agentName = (a) => String(a?.name ?? 'agent').replace(/^.*:/, '')

// The column widths for the agents in view: { name, tag, model, dots, effort, bar, pct, progress, tokens, time }.
export function agentTableWidths(agents) {
  const list = Array.isArray(agents) ? agents.filter((a) => a && typeof a === 'object') : []
  const C = TABLE_CELLS
  const longest = list.reduce((n, a) => Math.max(n, textCells(clip(agentName(a), C.nameMax))), 0)
  return {
    name: Math.max(C.nameMin, Math.min(C.nameMax, Math.ceil(longest))),
    tag: list.some((a) => a.fresh === true) ? C.tag : 0,
    model: C.model,
    dots: C.dots,
    effort: C.effort,
    bar: C.bar,
    pct: C.pct,
    progress: C.bar + C.gap + C.pct,
    tokens: C.tokens,
    time: C.time,
  }
}

// What one agent's row says, cell by cell (crew-ui.js lays it out): { name, tag, model, family, dots, tone,
// rainbow, effort, pct (0..100 or undefined), pctText, tokens, time, step, filled (bar cells done of TABLE_CELLS.bar) }.
// An agent whose model never reached us (`unknown`) has empty model and effort cells, never fewer cells.
export function agentTableCells(agent) {
  const a = agent ?? {}
  const meter = a.unknown ? undefined : effortMeter(a.effort)
  const pct = typeof a.pct === 'number' && Number.isFinite(a.pct) ? Math.max(0, Math.min(100, Math.round(a.pct))) : undefined
  return {
    name: clip(agentName(a), TABLE_CELLS.nameMax),
    tag: a.fresh === true ? 'first run' : '',
    model: a.unknown ? '' : modelLabel(a.model),
    family: familyOf(a.model),
    dots: meter ? meter.glyph : '',
    tone: meter ? meter.tone : 'dim',
    rainbow: meter ? meter.rainbow === true : false,
    effort: meter ? effortWord(a.effort) : '',
    pct,
    pctText: pct === undefined ? 'no estimate' : `${pct}%`,
    filled: pct === undefined ? 0 : Math.round((pct * TABLE_CELLS.bar) / 100),
    tokens: tokenLabel(a.tokens),
    time: elapsedLabel(a.elapsedMs),
    step: a.step ? clip(a.step, 80) : '',
  }
}

// The rows `n` agent rows of the table take, the xs gaps between them included (a fraction; 0 for none).
// per: the lines one agent takes (1, or 2 when the table wraps each agent into two lines: tableFit).
export function tableBlockRows(n, gap = TABLE_ROWS.gap, per = 1) {
  const k = Number.isInteger(n) && n > 0 ? n : 0
  const p = per === 2 ? 2 : 1
  return k > 0 ? k * p + (k - 1) * gap : 0
}

// How many band lines (the status row, the agent rows, '+N more') fit in `lines` rows once the gaps between
// agent rows are charged (each line charged a gap, which is a little high): at least one.
// per 2 (the two-line table): each line is charged as an agent's two lines (a little high for the status row).
export function tableLinesFit(lines, gap = TABLE_ROWS.gap, per = 1) {
  const n = typeof lines === 'number' && Number.isFinite(lines) ? lines : 0
  const p = per === 2 ? 2 : 1
  return Math.max(1, Math.floor((n + gap) / (p + gap) + 1e-9))
}

// `/crew-ui why`'s budget line (the probe that tells whether the Desktop's room is maxRows rows or the engine counts
// cells and scrolls): the room the engine gave the last Desktop drawing (maxRows, scroll.bodyRows, scroll.offset)
// and what our budget charged each piece, in rows. A figure the engine left out reads n/a, never 0. b: the record
// crew-ui.js keeps ({ maxRows, bodyRows, offset, cardRows, cards, frame, panel, line, status, question, mascot,
// used }), or undefined before one is drawn.
export function bandBudgetText(b) {
  if (!b || typeof b !== 'object') return 'not drawn yet in this session (Desktop band)'
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : 'n/a')
  const cardRows = typeof b.cardRows === 'number' && b.cardRows > 0 ? ` (${b.cardRows} card rows)` : ''
  return (
    `maxRows ${n(b.maxRows)}; scroll bodyRows ${n(b.bodyRows)} offset ${n(b.offset)}; ` +
    `ours: cards ${n(b.cards)}${cardRows} frame ${n(b.frame)} panel ${n(b.panel)} line ${n(b.line)} ` +
    `status ${n(b.status)} question ${n(b.question)} mascot ${n(b.mascot)}${typeof b.gap === 'number' ? ` table gap ${b.gap}` : ''}; counted used ${n(b.used)}` +
    (typeof b.size === 'string' ? `; ${cardSizeText(b)}` : '')
  )
}

// The rows a plugin question takes in the band, so the cards are budgeted around it (it is never cut off).
// q: { text, answers, look } as uiAskStart keeps it. desk: the Desktop card (a frame, the head, the facts, the
// answers, which wrap); else the terminal's strip (the text, which wraps, and one row of buttons). columns: the
// band's width inside its own frame. Generous: a row too many costs a card row, a row too few cuts the question.
export function questionRows(q, desk, columns) {
  if (!q) return 0
  const cols = Math.max(10, typeof columns === 'number' && columns > 0 ? columns : 100)
  const lines = (n, room) => Math.max(1, Math.ceil(n / Math.max(1, room)))
  const answers = Array.isArray(q.answers) ? q.answers : []
  if (!desk) return lines(String(q.text ?? '').length + 20, cols) + 1
  const c = q.look && q.look.kind === 'card' ? q.look : {}
  const inner = cols - 4 // the card's border and padding
  const topic = typeof c.topic === 'string' ? c.topic : ''
  const line = typeof c.question === 'string' && c.question !== '' ? c.question : String(q.text ?? '')
  const head = topic !== '' ? 1 : lines(line.length + 16, inner)
  const facts = (Array.isArray(c.facts) && c.facts.some((f) => typeof f === 'string' && f !== '')) || (typeof c.note === 'string' && c.note !== '') ? 1 : 0
  const labels = Array.isArray(c.labels) ? c.labels : []
  let rows = 1
  let used = 0
  answers.forEach((a, i) => {
    const w = textCells(typeof labels[i] === 'string' && labels[i] !== '' ? labels[i] : a) + 6 // its padding and hotkey badge
    if (used > 0 && used + 1 + w > inner) {
      rows++
      used = 0
    }
    used += (used > 0 ? 1 : 0) + w
  })
  // The frame's two rows, and one for the gap between the card and what follows it.
  return 2 + head + facts + rows + 1
}

// Which of `needs` (one per agent, in order) the band draws as cards in `cardRows` rows of the grid, `max`
// cards at most: { grid, cells, shown, more, rows }. Every cell that fits holds a card (no row of cards is ever
// cut in half); the agents past them (`more`) are said by a small '+N more' chip in the status row, never in a
// card's cell. The grid is laid out for `cells` cells: drawn with it, the cards take at most `cardRows` rows.
// cardRows 0 (a question took the room): no card at all, every agent is in `more`. rows: the band rows the
// cards take after the status row (for bandRows). Pure: the same agents and room give the same layout.
export function cardBudget(columns, needs, cardRows, max = 6, maxPer = CARD_CELLS.maxPerRow) {
  const list = Array.isArray(needs) ? needs : []
  const n = list.length
  const asked = Number(cardRows)
  const rows = Number.isFinite(asked) ? Math.max(0, Math.floor(asked)) : 1
  const top = Math.max(1, Math.floor(Number(max) || 1))
  const all = cardGrid(columns, list, undefined, maxPer)
  if (rows === 0 || n === 0) return { grid: all, cells: 0, shown: 0, more: n, rows: 0 }
  if (n <= top && Math.ceil(n / all.per) <= rows) return { grid: all, cells: n, shown: n, more: 0, rows: n }
  const cells = Math.min(top, all.fit * rows, n)
  const grid = cardGrid(columns, list, cells, maxPer)
  return { grid, cells, shown: cells, more: n - cells, rows: cells }
}

// ---- agent card sizes (panel.density) and the automatic step-down ------------------------------------------
//
// Five sizes, largest first. normal is the card as it was (face 40 px, two lines, the tokens/time column). The two
// larger ones show the same things with more air (the user may review this: they differ only by air, so stepping
// among the top three never changes the face's size, which would reload its frame). compact: a 24 px face and one
// line (name, dots, a short bar, the estimate, tokens; no model, effort word, step or time). mini: no frame, no
// face, one line of text per agent (one agent a row).
// Row costs in band rows (Desktop, 2x screenshots; one band row about 18.75 px: maxRows 12 was about 225 css px;
// a text line about 20 px). A framed card is its round border and the Desktop's own air inside it (about 17 px:
// normal measured 57 px = two text lines 40 px + 17) plus its content and its paddingY:
//   spacious    2 lines 40 + a gap xs 4 + paddingY sm 2x8 + 17 = 77 px = 4.11 rows -> charged 4.2
//   comfortable 2 lines 40 + paddingY xs 2x4 + 17            = 65 px = 3.47 rows -> charged 3.55
//   normal      measured 57 px                                = 3.04 rows -> charged 3.05 (CARD_ROWS)
//   compact     the 24 px face (22 px tall) beside one line 20 + 17 = 39 px = 2.08 rows -> charged 2.15
//   mini        one line of text, no frame                   = 20 px = 1.07 rows -> charged 1.1
// Two card rows are the xs step apart (about 4 px, charged 0.25); margin: the sm gap above the status line.
// lineGap / padY: Space values for the engine's Box (gap, paddingY); 0: none.
export const CARD_SIZES = Object.freeze(['spacious', 'comfortable', 'normal', 'compact', 'mini'])
export const CARD_SIZE = Object.freeze({
  spacious: Object.freeze({ face: 40, bar: 132, lines: 2, frame: true, padY: 'sm', lineGap: 'xs', parts: 'all', rows: Object.freeze({ row: 4.2, gap: 0.25, margin: 0.5 }), perRow: 4, max: 6 }),
  comfortable: Object.freeze({ face: 40, bar: 132, lines: 2, frame: true, padY: 'xs', lineGap: 0, parts: 'all', rows: Object.freeze({ row: 3.55, gap: 0.25, margin: 0.5 }), perRow: 4, max: 6 }),
  normal: Object.freeze({ face: 40, bar: 132, lines: 2, frame: true, padY: 0, lineGap: 0, parts: 'all', rows: CARD_ROWS, perRow: 4, max: 6 }),
  compact: Object.freeze({ face: 24, bar: 64, lines: 1, frame: true, padY: 0, lineGap: 0, parts: 'short', rows: Object.freeze({ row: 2.15, gap: 0.25, margin: 0.5 }), perRow: 4, max: Infinity }),
  mini: Object.freeze({ face: 0, bar: 48, lines: 1, frame: false, padY: 0, lineGap: 0, parts: 'short', rows: Object.freeze({ row: 1.1, gap: 0.25, margin: 0.5 }), perRow: 1, max: Infinity }),
})
// The '+N more ›' line under the mini rows (a row of text and the body's sm gap above it, about 8 px).
export const CARD_MORE_ROWS = 1.5
// The body's sm gap under the status row (about 8 px), charged with that row when the size is chosen.
export const CARD_STATUS_GAP = 0.45

export function cardSizeOf(size) {
  return CARD_SIZES.includes(size) ? size : 'normal'
}

// panel.density auto (the default since 2026-12-02): the size from the agents' count alone, before the room's
// step-down (cardSizeFit takes it as the chosen size, so the size drawn is the smaller of this and what fits): 1 to 3
// agents comfortable, 4 and 5 normal, 6 to 8 compact, 9 or more mini. A pure function of the count, so tokens and time
// never change it; one agent more or less may.
export const CARD_AUTO = Object.freeze([Object.freeze([3, 'comfortable']), Object.freeze([5, 'normal']), Object.freeze([8, 'compact']), Object.freeze([Infinity, 'mini'])])
export const DENSITIES = Object.freeze(['auto', ...CARD_SIZES])
export function autoCardSize(count) {
  const n = Number.isInteger(count) && count > 0 ? count : 1
  return CARD_AUTO.find(([most]) => n <= most)[1]
}
// The size a density asks for with `count` agents: auto's pick, else the saved size (cardSizeOf).
export function cardSizeWant(density, count) {
  return density === 'auto' ? autoCardSize(count) : cardSizeOf(density)
}

// The one-line cards (compact, mini) as columns: every card of a drawing has the name in a cell as wide as the longest
// name in view (capped, a longer one cut), then the dots, the bar, the percent and the tokens in cells of one width,
// so in every card (and both columns of the grid) the dots, the bar and the figures start at the same x. From the
// names alone: the widths change when the set of agents does, never while one runs.
// dots: five dots of about 1.4 cells each in the Desktop's proportional font, with room (7 cut the fifth dot, user 2026-12-14).
export const CARD_COLS = Object.freeze({ nameMin: 4, nameMax: 18, dots: 9, pct: 5, tokens: 5 })
export function cardColumnWidths(names) {
  const list = (Array.isArray(names) ? names : []).map((x) => String(x ?? ''))
  const C = CARD_COLS
  const longest = list.reduce((n, x) => Math.max(n, textCells(clip(x, C.nameMax))), 0)
  return { name: Math.max(C.nameMin, Math.min(C.nameMax, Math.ceil(longest))), dots: C.dots, pct: C.pct, tokens: C.tokens }
}

// The cells one card of `size` needs (one line each, the step at its shortest). The three large sizes need what
// normal needs (cardNeedCells); compact: its frame, the small face and one line; mini: the line alone.
const CARD_TOKENS_CELLS = 6
// cols (optional): cardColumnWidths of the cards in view; the one-line sizes then need those columns.
export function cardSizeNeedCells(c, buttonLabel = '', size = 'normal', cols) {
  const S = CARD_SIZE[cardSizeOf(size)]
  if (S.parts === 'all') return cardNeedCells(c, buttonLabel)
  const dots = c && c.dots ? String(c.dots).replace(/ /g, '') : ''
  const line = cols
    ? inRow([cols.name, cols.dots, pxCells(S.bar), cols.pct, cols.tokens, textCells(buttonLabel)])
    : inRow([textCells(c?.name), textCells(dots), pxCells(S.bar), CARD_CELLS.pct, CARD_TOKENS_CELLS, textCells(buttonLabel)])
  return S.frame ? CARD_CELLS.frame + inRow([pxCells(S.face), line]) : line
}

// The rows the band leaves the cards: maxRows less the frame, the status line, the status row (and the sm gap under
// it), a question or the settings panel. room: as cardRowsFit takes it.
function cardRoomLeft({ maxRows, frame = 0, line = 0, status = 0, question = 0 } = {}) {
  const rows = typeof maxRows === 'number' && Number.isFinite(maxRows) ? maxRows : 0
  return rows - frame - line - status * (1 + CARD_STATUS_GAP) - question
}

// Which card size the band draws: the chosen one (`want`, panel.density) when all the agents fit the band's room in
// it, else the next smaller one that does, down to mini; never a size above the chosen one. Only when mini does
// not fit either are its rows cut and the last line becomes '+N more ›' (moreRow; the agents past the shown ones
// are `more`). With no room even for that line (a question or the settings panel took it): moreRow false, the
// caller says '+N more' where it can. Pure: it depends on the agents' count, their needs (name, model, effort, the
// button's label: what stays put while they run) and the room, never on tokens, time or the step, so the same
// agents in the same room always get the same size (no flapping; one agent finishing changes the count).
// needsBy: (size) => the needs, one per agent (cardSizeNeedCells), or { [size]: needs }. room: { maxRows, frame,
// line, status, question }. { chosen, size, layout (cardBudget), more, moreRow, rows (the rows charged for the
// cards and the more line), why ('fits' | 'stepped down' | 'mini, cut' | 'no agents') }.
export function cardSizeFit({ want, columns, needsBy, room } = {}) {
  const chosen = cardSizeOf(want)
  const needsOf = (s) => {
    const v = typeof needsBy === 'function' ? needsBy(s) : needsBy && needsBy[s]
    return Array.isArray(v) ? v : []
  }
  const n = needsOf(chosen).length
  if (n === 0) return { chosen, size: chosen, layout: cardBudget(columns, [], 0), more: 0, moreRow: false, rows: 0, why: 'no agents' }
  const left = cardRoomLeft(room)
  const from = CARD_SIZES.indexOf(chosen)
  for (let i = from; i < CARD_SIZES.length; i++) {
    const s = CARD_SIZES[i]
    const S = CARD_SIZE[s]
    let k = 0
    while (k < n && cardBlockRows(k + 1, S.rows) <= left - S.rows.margin + 1e-9) k++
    const layout = cardBudget(columns, needsOf(s), k, S.max, S.perRow)
    if (k > 0 && layout.more === 0) {
      const used = Math.ceil(layout.shown / Math.max(1, layout.grid.per))
      return { chosen, size: s, layout, more: 0, moreRow: false, rows: cardBlockRows(used, S.rows), why: i === from ? 'fits' : 'stepped down' }
    }
  }
  const M = CARD_SIZE.mini
  const moreRow = left - M.rows.margin + 1e-9 >= CARD_MORE_ROWS
  let k = 0
  while (moreRow && k < n - 1 && cardBlockRows(k + 1, M.rows) + CARD_MORE_ROWS <= left - M.rows.margin + 1e-9) k++
  const layout = cardBudget(columns, needsOf('mini'), k, M.max, M.perRow)
  return { chosen, size: 'mini', layout, more: layout.more, moreRow, rows: cardBlockRows(layout.shown, M.rows) + (moreRow ? CARD_MORE_ROWS : 0), why: 'mini, cut' }
}

// The table (panel.style text): its columns come from the band's width alone, never from panel.density or what an
// agent says now (an empty step must not cost a column). Every column is shown when a row of them fits; else they are
// given up in TABLE_DROP's order (the step first, then the time, the effort word, the model, the 'first run' tag) until
// one fits; when even the rest does not fit, each agent takes two lines (line 1: name, tag, model, dots, effort word;
// line 2: the progress, tokens, time, step) with every column back. The step takes what is left of the row.
export const TABLE_COLS = Object.freeze(['name', 'tag', 'model', 'dots', 'effort', 'progress', 'tokens', 'time', 'step'])
export const TABLE_DROP = Object.freeze(['step', 'time', 'effort', 'model', 'tag'])
export const TABLE_LINE1 = Object.freeze(['name', 'tag', 'model', 'dots', 'effort'])

// The cells a one-line table row of `cols` needs: its fixed columns one gap apart, the step at its shortest, the button.
export function tableRowCells(widths, cols = TABLE_COLS, buttonLabel = '') {
  const W = widths ?? {}
  const list = (Array.isArray(cols) ? cols : TABLE_COLS).filter((c) => c !== 'tag' || W.tag > 0)
  const parts = list.map((c) => (c === 'step' ? CARD_CELLS.stepMin : typeof W[c] === 'number' ? W[c] : 0))
  return inRow([...parts, textCells(buttonLabel)])
}

// { cols (the columns drawn, in order), lines (1, or 2 when wrapped), dropped, why }.
export function tableFit(widths, columns, buttonLabel = '') {
  const room = typeof columns === 'number' && columns > 0 ? columns : 100
  let cols = [...TABLE_COLS]
  const dropped = []
  if (tableRowCells(widths, cols, buttonLabel) <= room) return { cols, lines: 1, dropped, why: 'all columns' }
  for (const d of TABLE_DROP) {
    cols = cols.filter((c) => c !== d)
    dropped.push(d)
    if (tableRowCells(widths, cols, buttonLabel) <= room) return { cols, lines: 1, dropped, why: 'dropped ' + dropped.join(', ') }
  }
  return { cols: [...TABLE_COLS], lines: 2, dropped: [], why: 'two lines an agent' }
}

// `/crew-ui why`'s words for the size in use: "card size compact (chosen normal, stepped down)".
export function cardSizeText(b) {
  if (!b || typeof b.size !== 'string') return ''
  const auto = b.auto && typeof b.auto.size === 'string' ? `auto -> ${b.auto.size} (${b.auto.count} agent${b.auto.count === 1 ? '' : 's'})` : undefined
  return `card size ${b.size} (chosen ${auto ?? b.chosen ?? b.size}${typeof b.sizeWhy === 'string' && b.sizeWhy !== '' ? ', ' + b.sizeWhy : ''})`
}

// ---- performance mode (/crew-perf, the toggle at the end of the Desktop status line) -------------------------
//
// panel.perf is a scope: off, agents (the agent pictures stand still), theme (the desktop theme stands still,
// through ~/.claude/perf-mode.json) or all (both). /crew-perf <args>: '' asks which one (PERF_ASK); a scope, or
// on (all), sets it; undefined for anything else, so a typo never switches it.
export const PERF_SCOPES = ['all', 'agents', 'theme', 'off']
export const PERF_ASK = 'ask'
export function perfArg(args) {
  const w = String(args ?? '').trim().toLowerCase()
  if (w === '') return PERF_ASK
  if (w === 'on') return 'all'
  return PERF_SCOPES.includes(w) ? w : undefined
}

// What a scope stills: { agents, theme }.
export function perfParts(scope) {
  return { agents: scope === 'agents' || scope === 'all', theme: scope === 'theme' || scope === 'all' }
}

// The question's choices, in order: all, agents, theme, and off only while something is on. `current` is the
// index of the scope in force (-1 when off). With no theme reader (`reader` false) theme and all would do nothing
// more than agents, so only agents and off are offered, `current` marking the scope in force (perfInForce).
export function perfChoices(scope, reader = true) {
  if (!reader) {
    const scopes = ['agents', 'off']
    return { scopes, current: scopes.indexOf(perfInForce(scope, false)) }
  }
  const scopes = scope === 'agents' || scope === 'theme' || scope === 'all' ? [...PERF_SCOPES] : PERF_SCOPES.slice(0, 3)
  return { scopes, current: scopes.indexOf(scope) }
}

// The theme part works only when a theme mod reads ~/.claude/perf-mode.json. Such a mod says so by writing
// ~/.claude/perf-mode.readers/<name>.json = {"name", "theme": true, "at": <iso>} at its session start. A reader
// counts while its "at" is at most PERF_READER_DAYS old (a day ahead allowed for clock drift); a file that is
// not JSON, lacks theme:true or a valid "at" does not count. `texts` are the files' contents.
export const PERF_READERS_DIR = '.claude/perf-mode.readers'
export const PERF_READER_DAYS = 14
export function perfReaderLive(texts, nowMs) {
  const day = 86_400_000
  for (const text of texts ?? []) {
    let r
    try {
      r = JSON.parse(String(text))
    } catch (err) {
      continue
    }
    if (r === null || typeof r !== 'object' || r.theme !== true || typeof r.at !== 'string') continue
    const at = Date.parse(r.at)
    if (!Number.isFinite(at)) continue
    const age = nowMs - at
    if (age <= PERF_READER_DAYS * day && age >= -day) return true
  }
  return false
}

// The scope in force: with no theme reader the theme cannot be stilled, so theme or all works as agents.
export function perfInForce(scope, reader) {
  if (reader) return scope
  return scope === 'agents' || scope === 'theme' || scope === 'all' ? 'agents' : 'off'
}

// With no theme reader the toggle does not ask: it switches the agents part, off <-> agents.
export function perfToggle(scope) {
  return perfInForce(scope, false) === 'off' ? 'agents' : 'off'
}

// The toggle draws the glyph alone: dim when off, a small a / t after it for agents or theme alone, lit for all.
export const PERF_ICON = '⚡'
// The Desktop app draws a plain Button's label as its text (seen live 2026-11-15), so the label is the glyph itself.
export const PERF_LABEL = PERF_ICON
export function perfIcon(scope) {
  if (scope === 'agents') return { text: PERF_ICON + 'a', lit: true, bold: false }
  if (scope === 'theme') return { text: PERF_ICON + 't', lit: true, bold: false }
  if (scope === 'all') return { text: PERF_ICON, lit: true, bold: true }
  return { text: PERF_ICON, lit: false, bold: false }
}

// The compact key on the Desktop status line, beside the toggle and in its style: a glyph alone would not say
// what it does, so a down arrow (shrink) and the word the line already uses for the context. The label is the
// same text; the terminal keeps its own '[1] compact' key with the shortcut.
export const COMPACT_ICON = '⇣ ctx'
export const COMPACT_LABEL = COMPACT_ICON

// ---- /crew-ui probe round 3, P5: is a UserMessage's requestId the stored row's uuid? ---------------------------
// Ids only, never a message's text. A short list, newest last; an id seen again moves to the end.
export function idRingPush(list, id, max = 16) {
  if (!Array.isArray(list) || typeof id !== 'string' || id === '') return list
  const at = list.indexOf(id)
  if (at === list.length - 1 && at >= 0) return list
  if (at >= 0) list.splice(at, 1)
  list.push(id)
  if (list.length > max) list.splice(0, list.length - max)
  return list
}

// Whether the prompt rows' uuids and the requestIds the UserMessage drawings carried share one id: by overlap, not
// last against last (older messages are drawn again on a scroll or a repaint, and the newest row may not be drawn
// yet when /crew-ui why runs). Both seen and no id in common -> 'differ'.
export function messageIdMatch(uuids, requestIds) {
  if (!Array.isArray(uuids) || uuids.length === 0 || !Array.isArray(requestIds) || requestIds.length === 0) return 'not seen yet'
  return uuids.some((id) => requestIds.includes(id)) ? 'requestId == uuid' : 'differ'
}

// ---- the settings panel (Desktop: ⚙ at the status line's end opens it above that line) ---------------------
// The settings: since 2026-12 one side pane (hooks/src/settings-pane.js) opened by ⚙, and `/crew-ui settings` as
// text. What is left here: the mascot sizes the pane offers, the band cell's width, the colours of the pane's preview
// card and the ⓘ table, and the text form.
export const SET_SIZES = Object.freeze([40, 56, 72]) // the mascot sizes offered (a custom mascot.size is shown too)
export const SET_CELL_PX = 8.8 // one band cell on the Desktop, in px

// The colours of a card (the pane's preview, the ⓘ table): a low alpha over whatever the band is, never a solid block.
export const SET_LOOK = Object.freeze({
  card: 'rgba(127,127,127,0.08)', // a shade off the band, on a dark or a light theme
  cardBorder: 'rgba(127,127,127,0.28)',
})

// The rows of a section that say where its values come from: a row with `textOnly` is one the old card left out
// (kept for the section's Desktop-override line, so the text form reads as before).
export function setPanelItems(items) {
  return (Array.isArray(items) ? items : []).filter((it) => it && it.textOnly !== true)
}

// Where a settings value comes from, in words: desktop (the Desktop settings panel's own value), shared (saved by a
// command, every surface reads it), default, env, project (.claude/crew-chief.json), session (the saver's level).
const SET_SOURCES = { desktop: 'desktop panel', shared: 'shared', saved: 'shared', default: 'default', env: 'env', project: 'project', session: 'session-wide' }
export function setSourceName(src) {
  return SET_SOURCES[src] ?? String(src ?? '')
}

// "(desktop panel; shared: boxed)", "(shared)", "(default)": a row's (or a toggle's) source, '' when it has none.
function setSourceText(src, shared) {
  if (typeof src !== 'string' || src === '') return ''
  return src === 'desktop' && shared !== undefined ? `desktop panel; shared: ${shared}` : setSourceName(src)
}

// The panel as plain text, one section a line, for `/crew-ui settings` (the terminal has no panel): the same
// sections and values the Desktop panel draws, each value followed by where it comes from (`src`, see
// setSourceName; a toggle row lists its parts' sources), and the tab's `scope` line in brackets.
export function settingsText(sections) {
  const srcOf = (item) => {
    if (item.toggle && Array.isArray(item.choices) && item.choices.some((c) => c.src)) return ` (${item.choices.map((c) => `${c.label}: ${setSourceText(c.src, c.shared)}`).join(', ')})`
    const text = setSourceText(item.src, item.shared)
    return text === '' ? '' : ` (${text})`
  }
  return (Array.isArray(sections) ? sections : [])
    .map((s) => `${s.label}: ` + s.items.filter((item) => item.panelOnly !== true).map((item) => (item.label ? item.label + ' ' : '') + (item.note ? item.note : item.choices.map((c) => (c.on ? `[${c.label}]` : c.label)).join(' | ')) + srcOf(item)).join('; ') + (typeof s.scope === 'string' && s.scope !== '' ? ` [${s.scope}]` : ''))
    .join('\n')
}
