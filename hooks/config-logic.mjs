// The settings a person can change with /crew-config (hooks/src/config.js). Pure functions, no Claude
// Code API, so tests/config-logic.test.mjs can run them with plain Node.
//
// Where a value comes from, strongest first: the environment variable (kept for scripts and for people who
// already use them), the project file, on the Desktop app the settings panel's own value (desktopKey), the value
// saved with /crew-config, the default.A value that does not parse is ignored
// at its level and the next level is used, so a typo can never switch a feature off or make it noisy.
import { FIVE_HOUR_DEFAULT, SEVEN_DAY_DEFAULT, parseThresholds } from './saver-logic.mjs'
import { DEFAULTS as HANDOFF_DEFAULTS, MODES as HANDOFF_MODES } from './handoff-nudge-logic.mjs'
import { ARM_FRACTION, ARM_TOKENS, ASK_FRACTION, ASK_TOKENS } from './compact-logic.mjs'
import { ASK_TIMEOUT_MAX_MIN } from './ask-logic.mjs'
import { MASCOT_SIZE, mascotMode, mascotSize } from './mascot-logic.mjs'
import { tmLook, tmMode, tmSize } from './terminal-mascot-logic.mjs'
import { DENSITIES, EDIT_PARTS, LINE_DETAILS, LINE_GAPS, LINE_LOOKS, LINE_PARTS, LINE_SEPS, PART_COLOR_KEY, PART_COLOR_NAMES, PART_STYLES, lineOrder, parsePartColor } from './ui-logic.mjs'
import { LIMIT_LEVELS, LIMIT_STYLES } from './panel-art-logic.mjs'

const MIN_TOKENS = 10_000

// "250k" -> 250000, "1m" -> 1000000, "300000" -> 300000, anything else -> undefined.
function tokens(text) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([km]?)\s*$/i.exec(String(text))
  if (!m) return undefined
  const n = Number(m[1]) * (m[2].toLowerCase() === 'm' ? 1_000_000 : m[2].toLowerCase() === 'k' ? 1_000 : 1)
  return Number.isFinite(n) && n >= MIN_TOKENS ? Math.round(n) : undefined
}

function onOff(text) {
  const w = String(text).trim().toLowerCase()
  if (w === 'on' || w === 'true' || w === 'yes') return 'on'
  if (w === 'off' || w === 'false' || w === 'no') return 'off'
  return undefined
}

// Performance mode's scope: what stands still. on|true|yes is everything (as panel.perf on always was).
function perfScope(text) {
  const w = String(text).trim().toLowerCase()
  if (w === 'all' || w === 'agents' || w === 'theme' || w === 'off') return w
  if (w === 'on' || w === 'true' || w === 'yes') return 'all'
  if (w === 'false' || w === 'no') return 'off'
  return undefined
}

function whole(min, max) {
  return (text) => {
    const w = String(text).trim()
    if (!/^\d+$/.test(w)) return undefined
    const n = Number(w)
    return n >= min && n <= max ? n : undefined
  }
}

function list(text) {
  // parseThresholds falls back silently; here a bad list must be refused, so check it by hand.
  const parts = String(text)
    .split(',')
    .map((p) => p.trim())
  if (parts.length === 0 || parts.some((p) => !/^\d{1,3}$/.test(p))) return undefined
  const found = parseThresholds(String(text), [])
  return found.length === parts.length ? found : undefined
}

function choice(list) {
  return (text) => {
    const w = String(text).trim().toLowerCase()
    return list.includes(w) ? w : undefined
  }
}

// panel.style: cat or text. The capsule pictures are gone (2026-12-01): a value saved or set in the environment
// before then still parses, as cat.
// line.look: one of LINE_LOOKS; `chips`, the bordered look's name before 2026-12, reads as `pills`.
function lineLook(text) {
  const w = String(text).trim().toLowerCase()
  return w === 'chips' ? 'pills' : choice(LINE_LOOKS)(w)
}

// line.detail: off or click. hover and both (the in-place hover text, gone since 2026-12-03 by the user's decision)
// read as click, so a value saved before keeps its ⓘ table and never falls through to another level.
function lineDetail(text) {
  const w = String(text).trim().toLowerCase()
  return w === 'hover' || w === 'both' ? 'click' : choice(LINE_DETAILS)(w)
}

function panelStyle(text) {
  const w = String(text).trim().toLowerCase()
  return w === 'capsule' ? 'cat' : choice(['cat', 'text'])(w)
}

// Like CREW_CHIEF_ASK_TIMEOUT_MIN always was: "off" or "0" is no deadline, a whole number is clamped to the maximum.
function minutes(text) {
  const w = String(text).trim().toLowerCase()
  if (w === 'off' || w === '0') return 0
  if (!/^\d+$/.test(w)) return undefined
  return Math.min(Number(w), ASK_TIMEOUT_MAX_MIN)
}

// A folder, or the word `bundled` for the drawings that ship inside the plugin (assets/mascot/).
function folderOrBundled(text) {
  const w = String(text).trim()
  return w.toLowerCase() === 'bundled' ? 'bundled' : folder(w)
}

// A folder: an absolute path or one under ~ (no control characters); '' and anything else -> undefined, so a reset
// (stored as '') falls back to the default.
function folder(text) {
  const w = String(text).trim()
  if (w === '' || w.length > 1024 || /[\u0000-\u001f\u007f]/.test(w)) return undefined
  return w.startsWith('/') || w === '~' || w.startsWith('~/') ? w : undefined
}

// key -> { parse, def, env, group, what }. `env` is the variable that overrides the key (and the way the
// value must be spelled there: the environment reads it with the same parser).
export const SETTINGS = {
  'compact.enabled': { group: 'compact', parse: onOff, def: 'on', env: 'CREW_CHIEF_COMPACT', what: 'the whole compact flow (on|off)' },
  'compact.arm': { group: 'compact', parse: tokens, def: ARM_TOKENS, env: 'CREW_CHIEF_COMPACT_ARM', what: 'context size at which Claude is told to propose a compaction at the next phase boundary (for example 300k)' },
  'compact.ask': { group: 'compact', parse: tokens, def: ASK_TOKENS, env: 'CREW_CHIEF_COMPACT_ASK', what: 'context size at which crew-chief asks by itself when Claude never proposed one (for example 500k)' },
  'compact.fallback': { group: 'compact', parse: onOff, def: 'on', what: 'whether crew-chief may ask by itself past compact.ask (off: only when Claude proposes it, or you type /crew-compact)' },
  'compact.reask': { group: 'compact', parse: tokens, def: 100_000, what: 'after "not now", how much the context must grow before the next proposal (for example 150k)' },
  'compact.quiet': { group: 'compact', parse: whole(1, 600), def: 10, what: 'seconds the session must stay quiet after a turn before the question opens' },
  'compact.armpct': { group: 'compact', parse: whole(10, 95), def: Math.round(ARM_FRACTION * 100), what: 'on a small context window, the percent of it that arms the flow (used only while you have not set compact.arm yourself)' },
  'compact.askpct': { group: 'compact', parse: whole(10, 99), def: Math.round(ASK_FRACTION * 100), what: 'on a small context window, the percent of it that asks by itself (used only while you have not set compact.ask yourself)' },
  'saver.ask': { group: 'saver', parse: onOff, def: 'on', env: 'CREW_CHIEF_SAVER', what: 'whether the saver asks at the limit thresholds (on|off; /saver still works)' },
  'saver.five': { group: 'saver', parse: list, def: FIVE_HOUR_DEFAULT, env: 'CREW_CHIEF_SAVER_FIVE_HOUR', what: '5-hour limit percents that raise the saver question (for example 80,95)' },
  'saver.seven': { group: 'saver', parse: list, def: SEVEN_DAY_DEFAULT, env: 'CREW_CHIEF_SAVER_SEVEN_DAY', what: 'weekly limit percents that raise the saver question' },
  'ask.timeout': { group: 'ask', parse: minutes, def: 20, env: 'CREW_CHIEF_ASK_TIMEOUT_MIN', what: `minutes before an unanswered question takes its safe answer (1-${ASK_TIMEOUT_MAX_MIN}, or off)` },
  'night.ask': { group: 'night', parse: whole(1, 120), def: 20, env: 'CREW_CHIEF_NIGHT_ASK_MIN', what: 'in a night\'s opening phase only, minutes before a question Claude asked and nobody answered is closed as NO_ANSWER and parked (1-120)' },
  'handoff.mode': { group: 'handoff', parse: choice(HANDOFF_MODES), def: HANDOFF_DEFAULTS.mode, env: 'CREW_CHIEF_HANDOFF', what: 'keeping STATUS.md / tasks.json / PROGRESS.md current: off, nudge (reminders to Claude) or turn (also one extra turn asking for the update when reminders went unanswered)' },
  'handoff.files': { group: 'handoff', parse: whole(2, 100), def: HANDOFF_DEFAULTS.files, what: 'distinct project files edited since the handoff files were last written before Claude is reminded' },
  'handoff.minutes': { group: 'handoff', parse: whole(5, 600), def: HANDOFF_DEFAULTS.minutes, what: 'minutes of editing after which a third of that many files is enough to remind' },
  'handoff.max': { group: 'handoff', parse: whole(1, 50), def: HANDOFF_DEFAULTS.max, what: 'most reminders per session (rule, decision, commit and limit reminders are counted apart)' },
  'agents.warn': { group: 'band', parse: whole(2, 50), def: 5, what: 'the band notes the cost of watching when more than this many subagents run at once' },
  'panel.style': { group: 'band', parse: panelStyle, def: 'cat', env: 'CREW_CHIEF_PANEL_STYLE', what: 'how the band draws a running subagent outside the terminal: cat (a card with a blue point kitten) or text (a table of aligned columns, no pictures); the terminal always gets the line' },
  'panel.click': { group: 'band', parse: onOff, def: 'on', env: 'CREW_CHIEF_PANEL_CLICK', what: 'outside the terminal, a click on a subagent row of the band opens what it is doing under it, with Full view and a message field (on|off; /crew-agents works either way)' },
  'panel.perf': { group: 'band', parse: perfScope, def: 'off', env: 'CREW_CHIEF_PANEL_PERF', what: 'performance mode, what stands still: agents (the agent pictures outside the terminal), theme (the desktop theme, through ~/.claude/perf-mode.json), all (both) or off (off|agents|theme|all; on means all; the progress bar is still either way)' },
  // Outside the terminal, how much each subagent card shows (the Desktop settings panel's 'card size' row). The band
  // uses a smaller size by itself when the cards of this one do not fit its room (cardSizeFit in hooks/ui-logic.mjs).
  // auto (the default since 2026-12-02): the size from the agents' count (1-3 comfortable, 4-5 normal, 6-8 compact,
  // 9+ mini; autoCardSize in hooks/ui-logic.mjs), then the same step-down for room.
  'panel.density': { group: 'band', parse: choice(DENSITIES), def: 'auto', env: 'CREW_CHIEF_PANEL_DENSITY', what: 'outside the terminal, how much each subagent card shows: auto (by the number of agents: 1-3 comfortable, 4-5 normal, 6-8 compact, 9 or more mini), spacious, comfortable, normal, compact (a small face, one line) or mini (one line of text per agent); a smaller size is used by itself when the cards do not fit the band (the terminal always gets the line; the text table ignores it)' },
  'ui.statusline': { group: 'band', parse: onOff, def: 'on', env: 'CREW_CHIEF_UI_STATUSLINE', what: 'on the Desktop app, the band ends with one status line right above the prompt: folder, git branch, limit windows, context, tokens, model and effort (on|off)' },
  'ui.time': { group: 'band', parse: choice(['off', 'on', 'hover']), def: 'on', what: 'on the Desktop app, the time (HH:MM) you sent each message, small and dim above it: on, hover (only while the pointer is over the message) or off; messages from before the mod loaded show none, and the separate time plugin (time@claude-function-hooks) should stay off or each message gets two (off|on|hover)' },
  // What the band's status line and chips show (the settings panel's "show" switches). Off hides the text only:
  // the guard still stops what it stops, the saver still saves, the context is still watched.
  'show.guard': { group: 'band', parse: onOff, def: 'on', what: 'the guard chip ("guard on · 2 held") in the band and the "guard 2 held" note in the mode line (on|off; off hides the counter only, never a guard stop)' },
  'show.ctx': { group: 'band', parse: onOff, def: 'on', what: 'the context percent in the band and its status line (ctx:12%) (on|off; the context toast still comes; show.tokens is the token count)' },
  'show.limits': { group: 'band', parse: onOff, def: 'on', what: 'the 5-hour and weekly limit texts in the band and its status line (on|off; off hides both, whatever show.five and show.week say)' },
  'show.saver': { group: 'band', parse: onOff, def: 'on', what: 'the saver chip in the band, the saver word on the Desktop status line and the saver note in the mode line (on|off; the saver itself keeps working)' },
  // The other parts of the Desktop status line, one switch each (the settings panel's Parts tab), its look (the Line tab) and its order.
  'show.folder': { group: 'band', parse: onOff, def: 'on', what: 'the folder name on the Desktop status line (on|off)' },
  'show.branch': { group: 'band', parse: onOff, def: 'on', what: 'the git branch on the Desktop status line (on|off)' },
  'show.five': { group: 'band', parse: onOff, def: 'on', what: 'the 5-hour limit in the band and its status line (on|off)' },
  'show.week': { group: 'band', parse: onOff, def: 'on', what: 'the weekly limit in the band and its status line (on|off)' },
  'show.tokens': { group: 'band', parse: onOff, def: 'on', what: 'the context token count in the band and its status line (116k) (on|off)' },
  'show.model': { group: 'band', parse: onOff, def: 'on', what: 'the model name on the Desktop status line (on|off)' },
  'show.effort': { group: 'band', parse: onOff, def: 'on', what: 'the effort dots and word on the Desktop status line (on|off)' },
  'line.look': { group: 'band', parse: lineLook, def: 'color', what: 'how the Desktop status line looks: color (each part in its own colour), plain (one calm text colour), soft (each part on a faint tint of its colour), short (5h 4% · 7d 47% · ctx 12% · Haiku ●●○○○: no folder, tokens, reset times or effort word), dots (minimal, only the levels coloured), tags (label|value badges), bracket ([work] [main] segments), blocks (one flat strip with thin dividers), accent (a short colour bar before each part), underline (each part underlined in its colour) or pills (outlined rounded pills; takes two rows; `chips` is read as pills)' },
  'line.order': { group: 'band', parse: lineOrder, def: [...LINE_PARTS], what: `the order of the Desktop status line's parts, a comma list of ${LINE_PARTS.join(',')} (unknown names are ignored, the parts left out follow in this order; the short look keeps its own)` },
  // How the Desktop status line draws the 5-hour and weekly windows (the settings panel's Limits tab): as words (text)
  // or small pictures with the full text in their tooltip; the line.limits.* keys shape the pictures.
  'line.limits': { group: 'band', parse: choice(LIMIT_STYLES), def: 'text', what: `how the Desktop status line shows the 5-hour and weekly limits: text (the words, as before) or a small picture each with the full text on hover: ring, ring-text (with the percent), bar, pillbar (a thin pill), blocks (ten segments), battery, dots (five), pace (a bar with a mark at the time gone by), gauge (a half ring), hairlines (two thin stacked lines, both windows in one) or number (the percent by a coloured dot) (${LIMIT_STYLES.join('|')})` },
  'line.limits.size': { group: 'band', parse: choice(['small', 'medium', 'large']), def: 'medium', what: 'the limit pictures\' height: small (16 px), medium (20 px) or large (24 px; the line then takes two band rows)' },
  'line.limits.windows': { group: 'band', parse: choice(['both', '5h', '7d']), def: 'both', what: 'which windows the limit pictures show: both, 5h or 7d (show.five and show.week still hide one)' },
  'line.limits.color': { group: 'band', parse: choice(['threshold', 'fixed']), def: 'threshold', what: 'the colour of the limit pictures: threshold (green, then amber from line.limits.warn, red from line.limits.crit) or fixed (each window its own colour: 5h yellow, 7d cyan)' },
  'line.limits.cap': { group: 'band', parse: choice(['round', 'flat']), def: 'round', what: 'the ends of a ring, bar or gauge: round or flat' },
  'line.limits.pace': { group: 'band', parse: onOff, def: 'off', what: 'a small mark on each limit picture at the share of the window gone by, so being ahead of an even pace shows (on|off; the pace style always has it)' },
  'line.limits.numbers': { group: 'band', parse: onOff, def: 'on', what: 'the percent beside each limit picture (on|off; ring never has it, ring-text and number always do)' },
  'line.limits.reset': { group: 'band', parse: onOff, def: 'off', what: 'the time left to the reset beside each limit picture, 2h 41m (on|off; ring never has it)' },
  'line.limits.mode': { group: 'band', parse: choice(['used', 'left']), def: 'used', what: 'what the limit pictures and their percent show: used (the share used) or left (the share left); the colour always follows the share used' },
  'line.limits.warn': { group: 'band', parse: whole(1, 99), def: LIMIT_LEVELS.warn, what: 'the percent used from which a limit picture turns amber (1-99)' },
  'line.limits.crit': { group: 'band', parse: whole(1, 100), def: LIMIT_LEVELS.crit, what: 'the percent used from which a limit picture turns red (1-100; kept above line.limits.warn)' },
  // Each part of the Desktop status line in a style of its own (the settings panel's Parts tab: the part editor); the
  // limits keep line.limits.*. The overall look (line.look) frames them; the short look ignores these.
  'line.part.folder.style': { group: 'band', parse: choice(PART_STYLES.folder), def: 'text', what: 'the folder on the Desktop status line: text, tag (a dir|name badge), pill (a rounded border; the line takes two rows) or short (cut at 10 characters) or avatar (a small square of a colour taken from the name, its initial on it, the name beside)' },
  'line.part.branch.style': { group: 'band', parse: choice(PART_STYLES.branch), def: 'text', what: 'the git branch on the Desktop status line: text, tag, pill, short (the last part after /, cut at 16), icon (⎇ before it) or state (the name, then ⇡ ahead ⇣ behind and ● changed or ✓ clean, from git status)' },
  'line.part.ctx.style': { group: 'band', parse: choice(PART_STYLES.ctx), def: 'text', what: `the context on the Desktop status line: text (ctx:12%) or a small picture with the figures on hover: ${PART_STYLES.ctx.slice(1).join(', ')} (amber from 70 %, red from 90 % used)` },
  'line.part.ctx.size': { group: 'band', parse: choice(['small', 'medium', 'large']), def: 'medium', what: 'the context picture\'s height: small (16 px), medium (20 px) or large (24 px; the line then takes two band rows)' },
  'line.part.ctx.numbers': { group: 'band', parse: onOff, def: 'on', what: 'the percent beside the context picture (on|off; ring never has it, ring-text and number always do)' },
  'line.part.ctx.color': { group: 'band', parse: choice(['threshold', 'fixed']), def: 'threshold', what: 'the colour of the context picture: threshold (green, amber from 70 %, red from 90 %) or fixed (the context\'s orange)' },
  'line.part.ctx.mode': { group: 'band', parse: choice(['used', 'left']), def: 'used', what: 'what the context picture and its percent show: used or left; the colour always follows the share used' },
  'line.part.tokens.style': { group: 'band', parse: choice(PART_STYLES.tokens), def: 'text', what: 'the token count on the Desktop status line: text (116k), compact (116k/1M), or bar, pillbar, blocks (a picture of the share of the window used, the count beside it); without a known window size it stays text' },
  'line.part.tokens.size': { group: 'band', parse: choice(['small', 'medium', 'large']), def: 'medium', what: 'the token picture\'s height: small, medium or large (two band rows)' },
  'line.part.model.style': { group: 'band', parse: choice(PART_STYLES.model), def: 'text', what: 'the model on the Desktop status line: text (Haiku 5.5), short (Haiku), dot (a dot, then Haiku), tag, icon (the family\'s small icon alone: opus a diamond, sonnet a triangle, haiku a leaf, fable a star) or icon-name (the icon, then Haiku 5.5); the dot and the icon take the model\'s colour (line.part.model.hue; auto is the family\'s own)' },
  'line.part.effort.style': { group: 'band', parse: choice(PART_STYLES.effort), def: 'both', what: 'the effort on the Desktop status line: both (●●○○○ Medium), dots, word, meter (▁▂▃▄▅, the steps reached lit) or number (2/5)' },
  // A colour of each part's own (the part editor's colour row, /crew-ui color): auto, a palette name or #rrggbb.
  ...Object.fromEntries(EDIT_PARTS.map((p) => [PART_COLOR_KEY(p), { group: 'band', parse: parsePartColor, def: 'auto', what: `the colour of the ${p === 'limits' ? '5-hour and weekly limits' : p} on the Desktop status line: auto (its own colour), ${PART_COLOR_NAMES.join(', ')} or a #rrggbb hex; in every look and style (a limit or context picture keeps its level colours unless its colour mode is fixed)` }])),
  'line.perfbutton': { group: 'band', parse: onOff, def: 'off', what: 'the ⚡ performance button at the end of the Desktop status line (on|off; performance mode itself is in the ⚙ panel\'s Saver tab and /crew-perf)' },
  'line.gap': { group: 'band', parse: choice(LINE_GAPS), def: 'normal', what: 'the air between the parts of the Desktop status line: tight, normal (each look\'s own) or loose; a look with separators keeps them and changes the spaces around them' },
  'line.sep': { group: 'band', parse: choice(LINE_SEPS), def: 'auto', what: 'the mark between the parts of the Desktop status line: auto (each look\'s own: `|`, `·`, `│` or air), space (air only), dot (·), rule (│), chevron (›), slash (/) or diamond (◆); line.gap sets the air around it' },
  'line.pad': { group: 'band', parse: whole(0, 2), def: 1, what: 'the cells of padding each side inside a tinted or bordered part of the Desktop status line (soft, tags, blocks, pills, and a part in the tag or pill style): 0, 1 (the default) or 2' },
  'line.detail': { group: 'band', parse: lineDetail, def: 'click', what: 'the detail of the Desktop status line\'s parts: click (an ⓘ at the line\'s end opens a small table of every part above the line) or off; pictures keep their tooltip either way (hover and both, the old in-place hover text, read as click)' },
  'mascot.on': { group: 'mascot', parse: mascotMode, def: 'off', what: 'on the Desktop app, a small animated mascot in the band: `working` while Claude works on a turn, its pose following what the turn does (kept a few seconds before it changes); `always` also between turns, greeting and walking in turn; `off` never. Drawn from the artwork that ships with the plugin, or from your own clone of the unofficial Mascot Studio set (mascot.dir) (off|working|always; `on` reads as working); the ⚙ panel\'s Mascot tab sets it' },
  'mascot.dir': { group: 'mascot', parse: folderOrBundled, def: 'bundled', what: 'where the drawings come from: `bundled` (the artwork that ships with the plugin, the default) or the folder of your own clone of https://github.com/Harriszed/mascot-studio (its public/mascot/*.svg are read; a folder of the .svg files works too), an absolute path or ~/...' },
  'mascot.size': { group: 'mascot', parse: mascotSize, def: MASCOT_SIZE.def, what: `the mascot's width in pixels (${MASCOT_SIZE.min}-${MASCOT_SIZE.max}; a number outside is clamped)` },
  'mascot.terminal': { group: 'mascot', parse: tmMode, def: 'off', what: 'in the terminal, the mascot as small pixel art at the left of the band (mascot.terminal.size: 6 cells by 2 rows, or 12 by 4): `working` while Claude works on a turn, its pose following what the turn does (reading, writing, running commands, testing, using a tool, directing helpers while subagents run, thinking otherwise); `always` also between turns, greeting and walking in turn; each pose at its drawing\'s own speed; `off` never. Only when the band has room for it, and never while it asks a question (off|working|always; `on` reads as always; the frames ship with the plugin, mascot.dir and mascot.size are for the Desktop)' },
  'mascot.terminal.size': { group: 'mascot', parse: tmSize, def: 'small', what: 'the terminal mascot\'s size: small (6 cells wide, 2 rows of quadrant blocks; shown when the band is at least 73 cells wide with 2 rows of room) or large (12 cells wide, 4 rows of half blocks; at least 80 cells wide with 8 rows of room) (small|large)' },
  'mascot.terminal.look': { group: 'mascot', parse: tmLook, def: 'auto', what: 'how the terminal mascot is drawn: auto (the real drawings as pictures, every step of their animation, in a terminal that draws pictures: kitty, Ghostty, iTerm2 3.5 or later, under the fullscreen layout; block pixel art elsewhere), image (pictures also where the terminal is not known, e.g. over ssh; never in tmux, Warp, Terminal.app or VS Code) or blocks (always block pixel art); the same box of cells as mascot.terminal.size (auto|image|blocks)' },
  'notify.agent': { group: 'notify', parse: onOff, def: 'on', env: 'CREW_CHIEF_NOTIFY_AGENT', what: 'a toast when a subagent finishes: name, time, tokens, tool calls (on|off)' },
  'notify.native': { group: 'notify', parse: onOff, def: 'on', env: 'CREW_CHIEF_NOTIFY_NATIVE', what: 'the same as a system notification, through your own notification channel (on|off; skipped quietly where none can be raised)' },
  'notify.min': { group: 'notify', parse: whole(0, 3600), def: 10, env: 'CREW_CHIEF_NOTIFY_MIN', what: 'seconds a subagent must have run before its end is announced (0-3600; an error is always announced)' },
}

export const SETTING_KEYS = Object.keys(SETTINGS)

// "300k" for 300000, "on", "70,80,90", "off" for 0 minutes.
export function formatSetting(key, value) {
  const def = SETTINGS[key]
  if (!def) return String(value)
  if (key === 'ask.timeout') return value === 0 ? 'off' : `${value} min`
  if (key === 'night.ask') return `${value} min`
  if (key === 'compact.quiet' || key === 'notify.min') return `${value} s`
  if (key === 'mascot.size') return `${value} px`
  if (key.endsWith('pct')) return `${value} %`
  if (Array.isArray(value)) return value.join(',')
  if (typeof value === 'number' && value >= 1000) return value % 1_000_000 === 0 ? `${value / 1_000_000}m` : value % 1000 === 0 ? `${value / 1000}k` : String(value)
  return String(value)
}

// For the value kept in the store: a string that parseSetting reads back.
export function storeText(key, value) {
  if (Array.isArray(value)) return value.join(',')
  return String(value)
}

export function parseSetting(key, text) {
  const def = SETTINGS[key]
  if (!def) return { ok: false, error: 'unknown' }
  if (text === undefined || text === null || String(text).trim() === '') return { ok: false, error: 'empty' }
  const value = def.parse(text)
  return value === undefined ? { ok: false, error: 'invalid' } : { ok: true, value }
}

// The settings the Desktop app's settings panel writes for the Desktop alone (a `_desktop` copy in the store, see
// hooks/src/config.js): the band's look (panel.style, panel.perf), the status line's parts (show.*), its look and
// order (line.*), the Desktop mascot (mascot.* but mascot.terminal) and the message time (ui.time). A panel press never reaches the terminal, VS Code or a phone: they read the shared value only.
// mascot.terminal is read by the terminal alone, so the panel's Mascot tab writes its shared value (no Desktop copy).
export function desktopKey(key) {
  if (key === 'mascot.terminal.size' || key === 'mascot.terminal.look') return false // the terminal's own: shared, never a Desktop panel copy
  if (key === 'panel.density') return true
  if (key === 'mascot.terminal') return false
  return key === 'panel.style' || key === 'panel.perf' || key.startsWith('show.') || key.startsWith('mascot.') || key.startsWith('line.') || key === 'ui.time'
}

export const DESKTOP_KEYS = Object.keys(SETTINGS).filter(desktopKey)

// One key: the value in force and where it came from. A bad value at a level is skipped.
// Order: the environment, then the project's .claude/crew-chief.json, then (a Desktop drawing only: the caller
// passes deskRaw) the value the Desktop settings panel saved, then the value saved with /crew-config (shared by
// every surface), then the default. Sources: env | project | desktop | saved | default.
export function resolveSetting(key, envRaw, storedRaw, projectRaw, deskRaw) {
  const def = SETTINGS[key]
  if (!def) return undefined
  const fromEnv = envRaw === undefined || envRaw === null ? undefined : def.parse(envRaw)
  if (fromEnv !== undefined) return { value: fromEnv, source: 'env' }
  const fromProject = projectRaw === undefined || projectRaw === null ? undefined : def.parse(String(projectRaw))
  if (fromProject !== undefined) return { value: fromProject, source: 'project' }
  const fromDesk = deskRaw === undefined || deskRaw === null || !desktopKey(key) ? undefined : def.parse(String(deskRaw))
  if (fromDesk !== undefined) return { value: fromDesk, source: 'desktop' }
  const fromStore = storedRaw === undefined || storedRaw === null ? undefined : def.parse(storedRaw)
  if (fromStore !== undefined) return { value: fromStore, source: 'saved' }
  return { value: def.def, source: 'default' }
}

// Two orderings that must hold whatever the person typed: asking by itself comes later than arming.
// Returns a list of plain-language problems for the settings as a whole ("" when fine).
export function checkSettings(values) {
  const problems = []
  if (values['compact.ask'] <= values['compact.arm']) {
    problems.push('compact.ask is not above compact.arm: it will be raised to 1.25 times compact.arm')
  }
  if (values['line.limits.crit'] !== undefined && values['line.limits.crit'] <= values['line.limits.warn']) {
    problems.push('line.limits.crit is not above line.limits.warn: red starts where amber does')
  }
  if (values['compact.askpct'] <= values['compact.armpct']) {
    problems.push('compact.askpct is not above compact.armpct: it will be raised to 1.25 times compact.armpct')
  }
  return problems
}

// The env spelling a person can use instead of /crew-config, or '' when the key has none.
export function envName(key) {
  return SETTINGS[key]?.env ?? ''
}
