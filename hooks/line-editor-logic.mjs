// The status line's settings (the Status line section of the settings pane `crew-settings`, hooks/src/settings-pane.js,
// and the press path in hooks/src/crew-ui.js): presets, the undo stack, the reset key lists, the order moves and the
// section's view model.
// Pure: no Claude Code API, so tests/line-editor-logic.test.mjs runs it with plain Node.
// Design: docs/research-2026-11-28/status-line-editor-design.md (the user's decisions of 2026-12-02 and the settings
// pane of 2026-12 override it: 8 presets that set every part colour to auto, line.sep, reset and undo, all in the pane).
import { SETTINGS, storeText } from './config-logic.mjs'
import { LIMIT_STYLES } from './panel-art-logic.mjs'
import { EDIT_PARTS, LINE_DETAILS, LINE_LOOKS, LINE_PARTS, LINE_SEPS, PART_COLOR_KEY, PART_STYLES, ctxChip, lineOrder, statusLineSegments, windowChip } from './ui-logic.mjs'

// ---- presets ----------------------------------------------------------------------------------------------------
// A preset writes every key of how the line looks (never what is shown, the order, the detail, the ⚡ or the limits'
// thresholds), so it is a whole, predictable look; every part colour goes back to auto (decision 3).
export const PRESET_KEYS = Object.freeze([
  'line.look',
  'line.sep',
  'line.gap',
  'line.pad',
  'line.limits',
  'line.limits.size',
  'line.limits.windows',
  'line.limits.color',
  'line.limits.cap',
  'line.limits.pace',
  'line.limits.numbers',
  'line.limits.reset',
  'line.limits.mode',
  'line.part.ctx.size',
  'line.part.ctx.numbers',
  'line.part.ctx.color',
  'line.part.ctx.mode',
  'line.part.tokens.size',
  ...Object.keys(PART_STYLES).map((p) => `line.part.${p}.style`),
  ...EDIT_PARTS.map(PART_COLOR_KEY),
])

// Each preset: what differs from the defaults (crew is the line as it ships, so "use Crew" is a soft reset of the look).
const P = (look, styles = {}, extra = {}) => ({ 'line.look': look, ...Object.fromEntries(Object.entries(styles).map(([p, v]) => [p === 'limits' ? 'line.limits' : `line.part.${p}.style`, v])), ...extra })
export const LINE_PRESETS = Object.freeze({
  crew: P('color'),
  calm: P('dots', { model: 'short', effort: 'dots' }),
  rings: P('plain', { limits: 'ring-text', branch: 'icon', ctx: 'ring-text', tokens: 'compact', effort: 'meter' }),
  soft: P('soft', { limits: 'pillbar', branch: 'icon', ctx: 'pillbar', model: 'dot', effort: 'dots' }),
  badges: P('tags', { model: 'short', effort: 'word' }),
  strip: P('blocks', { limits: 'blocks', folder: 'short', branch: 'short', ctx: 'blocks', tokens: 'compact', model: 'short', effort: 'number' }),
  pace: P('accent', { limits: 'pace', branch: 'icon', ctx: 'bar', model: 'short', effort: 'meter' }, { 'line.limits.reset': 'on' }),
  short: P('short'),
})
export const PRESET_IDS = Object.freeze(Object.keys(LINE_PRESETS))

// { key: value } for every PRESET_KEYS key (the defaults where the preset says nothing), or undefined.
export function presetValues(id) {
  const own = LINE_PRESETS[id]
  if (!own) return undefined
  return Object.fromEntries(PRESET_KEYS.map((k) => [k, k in own ? own[k] : SETTINGS[k].def]))
}

// The first preset whose every key matches `values` (the values in force, parsed), else undefined ("Custom").
export function presetInUse(values) {
  const v = values ?? {}
  const same = (k, want) => v[k] !== undefined && storeText(k, v[k]) === storeText(k, want)
  return PRESET_IDS.find((id) => Object.entries(presetValues(id)).every(([k, want]) => same(k, want)))
}

// ---- undo -------------------------------------------------------------------------------------------------------
// An in-memory stack of batches, each a list of { key, before } (before: the raw Desktop copy before the press, or
// undefined when there was none); the last `max` are kept. A preset or a reset is one batch. Never written to disk.
export const UNDO_MAX = 20
export function undoStack(max = UNDO_MAX) {
  const list = []
  return {
    push(batch) {
      if (!Array.isArray(batch) || batch.length === 0) return false
      list.push(batch.map((b) => ({ key: b.key, before: b.before })))
      while (list.length > max) list.shift()
      return true
    },
    pop() {
      return list.pop()
    },
    size() {
      return list.length
    },
    clear() {
      list.length = 0
    },
  }
}

// ---- reset ------------------------------------------------------------------------------------------------------
// The keys a part's Reset puts back: its style, its colour and its options (never what is shown or the order).
export const PART_KEYS = Object.freeze({
  folder: Object.freeze(['line.part.folder.style', PART_COLOR_KEY('folder')]),
  branch: Object.freeze(['line.part.branch.style', PART_COLOR_KEY('branch')]),
  limits: Object.freeze(['line.limits', ...['size', 'windows', 'color', 'cap', 'pace', 'numbers', 'reset', 'mode', 'warn', 'crit'].map((k) => 'line.limits.' + k), PART_COLOR_KEY('limits')]),
  ctx: Object.freeze(['line.part.ctx.style', 'line.part.ctx.size', 'line.part.ctx.numbers', 'line.part.ctx.color', 'line.part.ctx.mode', PART_COLOR_KEY('ctx')]),
  tokens: Object.freeze(['line.part.tokens.style', 'line.part.tokens.size', PART_COLOR_KEY('tokens')]),
  model: Object.freeze(['line.part.model.style', PART_COLOR_KEY('model')]),
  effort: Object.freeze(['line.part.effort.style', PART_COLOR_KEY('effort')]),
})
export const LINE_KEYS = Object.freeze(['line.look', 'line.sep', 'line.gap', 'line.pad', 'line.detail', 'line.perfbutton'])
// The show.* keys of the line's parts (never show.guard or show.saver: band chips, not parts of the line).
export const LINE_SHOW_KEYS = Object.freeze(['folder', 'branch', 'limits', 'five', 'week', 'ctx', 'tokens', 'model', 'effort'].map((p) => 'show.' + p))
// scope: a part (EDIT_PARTS), 'parts' (every part and line.order), 'line' (the whole line's options) or 'all' (all of
// it and what is shown; never ui.statusline). [] for anything else.
export function resetKeys(scope) {
  if (PART_KEYS[scope]) return [...PART_KEYS[scope]]
  const parts = [...EDIT_PARTS.flatMap((p) => PART_KEYS[p]), 'line.order']
  if (scope === 'parts') return parts
  if (scope === 'line') return [...LINE_KEYS]
  if (scope === 'all') return [...parts, ...LINE_KEYS, ...LINE_SHOW_KEYS]
  return []
}

// ---- order ------------------------------------------------------------------------------------------------------
// line.order with an editor part moved one place up or down among the editor's parts; the editor's one "limits" is
// five and week together (their own order kept). The full 8-name list, or the order unchanged at an end.
export function moveOrder(order, part, dir) {
  const list = lineOrder((Array.isArray(order) ? order : LINE_PARTS).join(',')) ?? [...LINE_PARTS]
  const groups = []
  for (const name of list) {
    const g = name === 'five' || name === 'week' ? 'limits' : name
    const last = groups[groups.length - 1]
    if (last && last.id === g && g === 'limits') last.names.push(name)
    else if (g === 'limits' && groups.some((x) => x.id === 'limits')) groups.find((x) => x.id === 'limits').names.push(name)
    else groups.push({ id: g, names: [name] })
  }
  const at = groups.findIndex((g) => g.id === part)
  const to = at + (dir === 'up' ? -1 : 1)
  if (at < 0 || to < 0 || to >= groups.length) return list
  ;[groups[at], groups[to]] = [groups[to], groups[at]]
  return groups.flatMap((g) => g.names)
}

// The editor's parts in line.order (limits where the first of five and week is).
export function editorOrder(order) {
  const list = lineOrder((Array.isArray(order) ? order : LINE_PARTS).join(',')) ?? [...LINE_PARTS]
  const out = []
  for (const name of list) {
    const g = name === 'five' || name === 'week' ? 'limits' : name
    if (!out.includes(g)) out.push(g)
  }
  return out
}

// ---- styles ------------------------------------------------------------------------------------------------------
// A picture style as a small glyph (the limits, the context, the tokens' bars), for a line written as text.
export const PIC_LABEL = Object.freeze({ text: 'Aa', ring: '◯', 'ring-text': '◯%', bar: '▬', pillbar: '━', blocks: '▮▯', battery: '▭', dots: '•••', pace: '▬|', gauge: '◠', hairlines: '═', number: '%' })
export const partStyles = (part) => (part === 'limits' ? LIMIT_STYLES : PART_STYLES[part] ?? [])
export const partStyleKey = (part) => (part === 'limits' ? 'line.limits' : `line.part.${part}.style`)
// A style's name in plain words for the settings pane (never the raw id): the part's own name of it (le_st_<part>_<id>:
// the model's short is "family only", the folder's "cut") where it has one, else the style's (le_st_<id>).
export function styleName(part, id, L) {
  for (const k of [`le_st_${part}_${id}`, `le_st_${id}`]) {
    const w = L(k)
    if (typeof w === 'string' && w !== k) return w
  }
  return String(id)
}

// ---- samples ----------------------------------------------------------------------------------------------------
// The design's sample data (§10): where the band has no reading yet, and for the samples beside each choice.
export function editorSample(now = 0) {
  const rl = [
    { kind: 'five_hour', percentUsed: 34, resetsAt: new Date(now + (2 * 3600 + 41 * 60) * 1000).toISOString() },
    { kind: 'seven_day', percentUsed: 74, resetsAt: new Date(now + (16 * 3600 + 20 * 60) * 1000).toISOString() },
  ]
  return { folder: 'crew-chief', branch: 'main', five: windowChip(rl, 'five_hour', now), week: windowChip(rl, 'seven_day', now), ctx: ctxChip({ tokens: 118_000, window: 1_000_000 }), tokens: 118_000, model: 'claude-haiku-5-5', effort: 'low' }
}

// The values in force as statusLineSegments takes them (the pane's preview and the style samples).
export function editorLineOpts(v, room) {
  const parts = {}
  for (const p of ['folder', 'branch', 'ctx', 'tokens', 'model', 'effort']) parts[p] = { style: v[`line.part.${p}.style`] }
  for (const k of ['size', 'numbers', 'color', 'mode']) parts.ctx[k] = v['line.part.ctx.' + k]
  parts.tokens.size = v['line.part.tokens.size']
  for (const p of EDIT_PARTS) parts[p] = { ...(parts[p] ?? {}), hue: v[`line.part.${p}.hue`] }
  const limits = { style: v['line.limits'] }
  for (const k of ['size', 'windows', 'color', 'cap', 'pace', 'numbers', 'reset', 'mode', 'warn', 'crit']) limits[k] = v['line.limits.' + k]
  return { look: v['line.look'], order: v['line.order'], limits, parts, gap: v['line.gap'], pad: v['line.pad'], sep: v['line.sep'], ...(room ? { room } : {}) }
}

// A line as plain text (a style's sample in the pane's dim description line): a tag's label before its
// value, brackets, the accent's bar, a pill in ( ), a picture as its glyph and its figure, the separators as they are.
// gap: the cells of air between two parts that no separator sets apart (lineSpacing's gap).
export function lineText(line, gap = 0) {
  const list = Array.isArray(line) ? line : []
  return list
    .map((s, n) => {
      const air = n > 0 && s.part && list[n - 1].part && gap > 0 ? ' '.repeat(gap) : ''
      return air + segText(s)
    })
    .join('')
}
function segText(s) {
  if (s.limit) return ((PIC_LABEL[s.limit.style] ?? '') + ' ' + (s.t ?? '')).trim()
  const body = (s.pre ? s.pre.t : '') + s.t + (s.rest ?? '')
  if (typeof s.label === 'string') return s.label + ' ' + body
  if (s.bracket) return '[' + body + ']'
  if (typeof s.mark === 'string') return '▎' + body
  if (typeof s.box === 'string') return '(' + body + ')'
  return body
}

// What a part looks like in one of its styles, as text: the part alone (the others hidden), in the color look.
const SAMPLE_SHOW = (part) => Object.fromEntries([...LINE_PARTS, 'limits'].map((p) => [p, part === 'limits' ? p === 'limits' || p === 'five' || p === 'week' : p === part]))
export function partSample(part, style, values, info) {
  const v = { ...(values ?? {}), 'line.look': 'color', 'line.sep': 'auto', 'line.gap': 'normal', [partStyleKey(part)]: style }
  return lineText(statusLineSegments(info ?? editorSample(), SAMPLE_SHOW(part), editorLineOpts(v)))
}
// Whether line.pad changes anything in the line as set now: only a tinted, tagged or bordered part has padding (soft,
// tags, blocks, pills, a part in the tag or pill style). Read from the line itself, so it holds whatever lineBuild does.
export function padApplies(values, info) {
  const i = info ?? editorSample()
  const at = (pad) => JSON.stringify(statusLineSegments(i, undefined, editorLineOpts({ ...(values ?? {}), 'line.pad': pad })))
  return at(0) !== at(2)
}

// '#3B82F6' -> '#3b82f6', '#abc' -> '#aabbcc', a palette name or auto as it is; anything else undefined.
export function normalizeHex(text) {
  const w = String(text ?? '').trim().toLowerCase()
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(w)
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
  const long = /^#?([0-9a-f]{6})$/.exec(w)
  return long ? '#' + long[1] : undefined
}

// ---- the editor's view model ------------------------------------------------------------------------------------
// The options of a part, each { id (the press's value), key, value, steps (the values a press steps through), on (a
// switch's state), locked, why (the reason of a lock: a translator key) }. Options that do not apply to the style are
// left out; those the style fixes stay, locked, with the reason.
export const OPTION_STEPS = Object.freeze({
  limits: Object.freeze({ size: ['small', 'medium', 'large'], windows: ['both', '5h', '7d'], color: ['threshold', 'fixed'], mode: ['used', 'left'], numbers: ['on', 'off'], reset: ['off', 'on'], pace: ['off', 'on'], cap: ['round', 'flat'] }),
  ctx: Object.freeze({ size: ['small', 'medium', 'large'], color: ['threshold', 'fixed'], mode: ['used', 'left'], numbers: ['on', 'off'] }),
  tokens: Object.freeze({ size: ['small', 'medium', 'large'] }),
})
const SWITCHES = new Set(['numbers', 'reset', 'pace'])
export function partOptions(part, values) {
  const v = values ?? {}
  const steps = OPTION_STEPS[part]
  if (!steps) return []
  const style = v[partStyleKey(part)]
  const pic = style !== undefined && style !== 'text' && (part !== 'tokens' || ['bar', 'pillbar', 'blocks'].includes(style))
  if (!pic) return []
  const base = part === 'limits' ? 'line.limits.' : `line.part.${part}.`
  return Object.keys(steps).map((id) => {
    const key = base + id
    const value = v[key] ?? SETTINGS[key]?.def
    const o = { id, key, value: String(value), steps: steps[id], ...(SWITCHES.has(id) ? { on: value === 'on' } : {}) }
    if (id === 'numbers' && style === 'ring') return { ...o, on: false, locked: true, why: 'le_lock_ring' }
    if (id === 'numbers' && (style === 'ring-text' || style === 'number')) return { ...o, on: true, locked: true, why: 'le_lock_numbers' }
    if (id === 'reset' && style === 'ring') return { ...o, on: false, locked: true, why: 'le_lock_ring' }
    if (id === 'pace' && style === 'pace') return { ...o, on: true, locked: true, why: 'le_lock_pace' }
    return o
  })
}

// The whole editor from the values in force (parsed, as the Desktop sees them): { preset (in use, or undefined),
// parts: [{ part, shown, style, picked }] in line order, detail: { part, styles, style, hue, options, locked (the
// short look), canReset }, line: { look, sep, gap, pad, detail, perfbutton }, canResetLine, canResetAll }.
// sel: the picked part; desk: the keys holding a Desktop copy (what a reset would drop).
export function lineEditorView(values, { sel, desk } = {}) {
  const v = values ?? {}
  const has = (keys) => keys.some((k) => desk instanceof Set && desk.has(k))
  const part = EDIT_PARTS.includes(sel) ? sel : 'limits'
  const shownOf = (p) => (p === 'limits' ? v['show.limits'] !== 'off' && (v['show.five'] !== 'off' || v['show.week'] !== 'off') : v['show.' + p] !== 'off')
  const short = v['line.look'] === 'short'
  const parts = editorOrder(v['line.order']).filter((p) => EDIT_PARTS.includes(p)).map((p) => ({ part: p, shown: shownOf(p), style: String(v[partStyleKey(p)] ?? ''), picked: p === part }))
  return {
    preset: presetInUse(v),
    parts,
    detail: {
      part,
      shown: shownOf(part),
      styles: [...partStyles(part)],
      style: String(v[partStyleKey(part)] ?? ''),
      hue: String(v[PART_COLOR_KEY(part)] ?? 'auto'),
      options: partOptions(part, v),
      locked: short ? 'le_lock_short' : undefined,
      canReset: has(PART_KEYS[part]),
    },
    line: { look: v['line.look'], sep: v['line.sep'], gap: v['line.gap'], pad: v['line.pad'], detail: v['line.detail'] === 'off' ? 'off' : 'click', perfbutton: v['line.perfbutton'] },
    padApplies: padApplies(v),
    details: [...LINE_DETAILS],
    looks: [...LINE_LOOKS],
    seps: [...LINE_SEPS],
    canResetLine: has(LINE_KEYS),
    canResetAll: has(resetKeys('all')),
  }
}

// Every key the editor reads (the view model's inputs).
export const EDITOR_KEYS = Object.freeze([...new Set([...resetKeys('all'), ...PRESET_KEYS])])
