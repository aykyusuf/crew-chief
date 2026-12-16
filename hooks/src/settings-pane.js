// The settings pane (`crew-settings`): every crew-chief Desktop setting in one side pane, opened and closed by the
// band's ⚙ (the in-band settings card is gone: one surface, the user's decision of 2026-12). Design:
// the spec of 2026-12 (settings-design/spec.md, the user's approval): a header (title, Undo, the native close), a row of
// five section Buttons (the one shown is primary), then the one section shown: Saver, Cards, Status line (with its part
// pages and its line layout page), Messages, Mascot.
// Every setting is one row: a bold label and one dim line saying the value in force (and where it applies), the control
// on the right: a Select for three choices or more, two Buttons (the one in force primary) for two, an Input for free
// text. Only native controls press, so no Box around a control has a fill, a border or a hover (the user's report:
// only the label of a tinted chip pressed). A setting an environment variable or the look locks shows its value as dim
// text with the reason, never a control that presses and does nothing.
// Every press goes through the band's press path (uiSettingsChoicePress in hooks/src/crew-ui.js): the Desktop's own
// copy of a key is written (`_desktop`) where desktopKey says so, the terminal mascot's keys stay shared, and one
// press of the status line's keys is one undo step. A section or page change is the pane's alone (spGo): no store read,
// one redraw. The pane's tab ✕ never reaches the mod (measured), so "is it open" is asked of the engine ($.ui.panes).
// Drawing reads nothing: the pane draws from spState, filled by spRefresh on open and after every press; the tree is
// kept while nothing it is drawn from changed (the band's redraws ask the pane again).
import { cfgDeskRaw, cfgState } from './config.mjs'
import { EDITOR_KEYS, PRESET_IDS, editorLineOpts, editorSample, lineEditorView, partSample, partStyles, styleName } from './line-editor-logic.mjs'
import { envName } from './config-logic.mjs'
import { resolveLang } from './lang.mjs'
import { t } from './saver-i18n.mjs'
import { DENSITIES, EDIT_PARTS, LINE_GAPS, LINE_LOOKS, LINE_PADS, LINE_PARTS, LINE_SEPS, PART_COLOR_KEY, PART_COLOR_NAMES, SET_LOOK, SET_SIZES, lineRowsOf, lineSpacing, modelIcon, partColorHex, perfChoices, perfInForce, statusLineSegments } from './ui-logic.mjs'
import { MASCOT_MODES } from './mascot-logic.mjs'
import { TM_LOOKS, TM_MODES, TM_SIZES } from './terminal-mascot-logic.mjs'
import { uiLineDrawer, uiLinePreviewInfo, uiPaneFacts, uiSettingsChoicePress, uiUndoSize } from './crew-ui.mjs'

export const SP_PANE_ID = 'crew-settings'
export const SP_SECTIONS = Object.freeze(['saver', 'cards', 'line', 'messages', 'mascot'])
// The pages of the Status line section: its main page, the line layout page and one page per part.
export const SP_LINE_PAGES = Object.freeze(['main', 'layout', ...EDIT_PARTS.map((p) => 'part:' + p)])
// Every key the pane reads (the status line's, the cards', the band chips', the messages' and the mascot's).
const SP_KEYS = [
  ...new Set([
    ...EDITOR_KEYS,
    'line.order',
    ...LINE_PARTS.map((p) => 'show.' + p),
    'show.limits',
    'show.guard',
    'show.saver',
    'line.limits.warn',
    'line.limits.crit',
    'ui.statusline',
    'ui.time',
    'panel.perf',
    'panel.density',
    'panel.style',
    'mascot.on',
    'mascot.size',
    'mascot.dir',
    'mascot.terminal',
    'mascot.terminal.size',
    'mascot.terminal.look',
  ]),
]
// The thresholds a Select offers (line.limits.warn and .crit), the value in force added when off the grid.
const SP_WARN_STEPS = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]
const SP_CRIT_STEPS = [60, 65, 70, 75, 80, 85, 90, 95, 100]
// The limits' round or flat ends only change these styles.
const SP_CAP_STYLES = ['ring', 'bar', 'gauge', 'pillbar']

const SP_EMPTY = () => ({ open: false, snap: undefined, lang: 'en', note: undefined, hexBad: false })
let spState = SP_EMPTY()
// Where the pane is (the section and, in the Status line section, the page): kept for the session, so ⚙ opens the
// pane where it was left.
let spWhere = { section: 'saver', page: 'main' }
// The last tree and what it was drawn from: the same inputs give the same tree, unbuilt.
let spMemo = { sig: undefined, tree: undefined }

// A new session: nothing kept.
export function spReset() {
  spState = SP_EMPTY()
  spWhere = { section: 'saver', page: 'main' }
  spMemo = { sig: undefined, tree: undefined }
}
// The pane is gone (its close, ⚙, /crew-panel close, or the engine's close): its values go, the place stays.
export function spClosed() {
  spState = SP_EMPTY()
  spMemo = { sig: undefined, tree: undefined }
}

// The note line: what the last press did (hexBad: the hex field's own message).
export function spNote(text, bad) {
  spState.note = typeof text === 'string' && text !== '' ? text : undefined
  if (bad !== undefined) spState.hexBad = bad === true
}

// { section, page } shown now.
export function spWhereNow() {
  return { ...spWhere }
}
// A section or page change: the pane's own (no setting, no store read), one redraw.
export function spGo($, section, page = 'main') {
  spWhere = { section: SP_SECTIONS.includes(section) ? section : 'saver', page: SP_LINE_PAGES.includes(page) ? page : 'main' }
  spState.note = undefined
  spState.hexBad = false
  try {
    $.ui.invalidate('ui.render')
  } catch (err) {
    // Drawn at the next redraw.
  }
}

// Whether the engine shows the pane now (the tab's ✕ never tells the mod, so a flag alone would go stale).
export async function spIsOpen($) {
  try {
    const list = await $.ui.panes()
    return (Array.isArray(list) ? list : []).some((p) => p && p.id === SP_PANE_ID && p.isShown !== false)
  } catch (err) {
    return false
  }
}

// Reads every value the pane draws (the Desktop's: its own copy first), which keys hold a Desktop copy (what a reset
// drops) and which an environment variable sets. redraw false: the caller redraws (a press ends with the band's own
// invalidate, so one press is one redraw).
export async function spRefresh($, force = false, redraw = true) {
  if (!spState.open && !force) return
  const values = {}
  const desk = new Set()
  const env = {}
  for (const k of SP_KEYS) {
    try {
      const st = await cfgState($, k, 'desktop')
      values[k] = st.value
      if (st.source === 'env') env[k] = true
      if ((await cfgDeskRaw($, k)) !== undefined) desk.add(k)
    } catch (err) {
      // That key draws as its default.
    }
  }
  try {
    spState.lang = await resolveLang($)
  } catch (err) {
    spState.lang = 'en'
  }
  spState.snap = { values, desk, env, facts: uiPaneFacts() }
  if (!redraw) return
  try {
    $.ui.invalidate('ui.render')
  } catch (err) {
    // Drawn at the next redraw.
  }
}

// Opens the pane where it was left. { ok } or { ok: false, reason }.
export async function spOpen($) {
  spState.open = true
  await spRefresh($, true, false)
  let opened
  try {
    opened = await $.ui.open({ id: SP_PANE_ID, title: t(spState.lang, 'st_title'), focus: true, closeOnEscape: true })
  } catch (err) {
    spClosed()
    return { ok: false, reason: String(err && err.message ? err.message : err).slice(0, 120) }
  }
  if (opened && opened.isPlaced === false) {
    spClosed()
    return { ok: false, reason: String(opened.reason ?? 'no room') }
  }
  try {
    $.ui.invalidate('ui.render')
  } catch (err) {
    // Drawn at the next redraw.
  }
  return { ok: true }
}

// Closes the pane. The mod's own $.ui.close does not reach the mod's own ui.close hook, so the state goes here.
export async function spClose($) {
  try {
    await $.ui.close({ id: SP_PANE_ID })
  } catch (err) {
    // Not open, or refused: the state goes either way.
  }
  spClosed()
}

// ⚙: opens the pane, or closes it when the engine shows it.
export async function spToggle($) {
  if (await spIsOpen($)) {
    await spClose($)
    return { ok: true, closed: true }
  }
  return spOpen($)
}

// The words of a reset's scope for the note line.
export function spScopeName(lang, scope) {
  if (scope === 'line') return t(lang, 'le_reset_line')
  if (scope === 'all') return t(lang, 'st_reset_line_all')
  return spPartName(lang, scope)
}
function spPartName(lang, p) {
  if (p === 'limits') return t(lang, 'st_part_limits')
  if (p === 'ctx') return t(lang, 'st_part_ctx')
  return spCap(lang, t(lang, 'set_show_' + p))
}
// A lowercase label's first letter in capitals, as the language writes it (Turkish i -> İ).
function spCap(lang, text) {
  const w = String(text ?? '')
  if (w === '') return w
  const first = [...w][0]
  return (lang === 'tr' ? first.toLocaleUpperCase('tr') : first.toUpperCase()) + w.slice(first.length)
}
// A hint without its "where: " lead ("desktop: ", "line: "): the section says where.
function spBare(text) {
  return String(text ?? '').replace(/^[^:]{1,16}: /, '')
}

// The pane, from spState only; the tree of the last draw when nothing it reads changed.
export function spTree($, e) {
  const cols = typeof e.props?.bodyColumns === 'number' && e.props.bodyColumns > 0 ? e.props.bodyColumns : 63
  const live = uiLinePreviewInfo()
  const sig = [spState.snap, spWhere.section, spWhere.page, spState.lang, spState.note, spState.hexBad, uiUndoSize(), cols, live ? JSON.stringify([live.info, live.show]) : '', e.surface]
  if (spMemo.tree && spMemo.sig && sig.every((x, i) => x === spMemo.sig[i])) return spMemo.tree
  const tree = spBuild($, e, cols, live)
  spMemo = { sig, tree }
  return tree
}

function spBuild($, e, cols, live) {
  const { Box, Text, Button, Select, Input, Svg } = $.ui.resolve(e)
  const lang = spState.lang
  const L = (k, vars) => t(lang, k, vars)
  const cap = (s) => spCap(lang, s)
  const snap = spState.snap
  const press = (group, value) => () => uiSettingsChoicePress($, group, value)
  const go = (section, page) => () => spGo($, section, page)
  const dim = (s, extra = {}) => Text({ dimColor: true, size: 'footnote', wrap: 'wrap', ...extra, children: [String(s)] })
  const heading = (s) => Text({ size: 'heading', weight: 'bold', wrap: 'wrap', children: [s] })
  const group = (s) => Text({ weight: 'semibold', wrap: 'wrap', children: [s] })
  // One setting: the label and its one dim line on the left (they give way first), the controls on the right. Under
  // about 420 px the row wraps and the controls go under the text (the text keeps 22 cells).
  const row = (key, name, say, controls, { muted = false } = {}) =>
    Box({
      key,
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 'sm',
      children: [
        Box({ key: key + '-text', flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 22, children: [Text({ weight: 'semibold', wrap: 'wrap', ...(muted ? { dimColor: true } : {}), children: [name] }), dim(say)] }),
        ...controls,
      ],
    })
  // Two choices: two native Buttons, the one in force primary.
  const pair = (key, items, current, onPick) => items.map((it) => Button({ key: `${key}-${it.value}`, label: it.label, variant: String(current) === String(it.value) ? 'primary' : 'secondary', onPress: onPick(it.value) }))
  // A list that may hold two choices or more (the performance scopes, by the theme reader): Buttons for two, else a Select.
  const choose = (name, items, current, onPick) => (items.length <= 2 ? pair('set-' + name, items, current, onPick) : [select('st-sel-' + name, items, current, onPick)])
  // Three or more: a native Select whose value is always one of its options (the value in force added when off the list).
  const select = (key, items, current, onPick) => {
    const options = items.map((it) => ({ value: String(it.value), label: it.label }))
    const value = String(current)
    if (!options.some((o) => o.value === value)) options.push({ value, label: value })
    return Select({ key, options, value, onSelect: (v) => onPick(v)() })
  }
  // A value an environment variable sets: the value as dim text, the reason in the description.
  const envLock = (key, shown) => (snap?.env?.[key] ? { control: [dim(shown)], say: cap(L('set_env', { name: envName(key), value: String(snap.values[key]) })) } : undefined)

  const sectionLabel = { saver: L('set_saver'), cards: L('st_sec_cards'), line: L('le_title'), messages: L('st_sec_messages'), mascot: L('set_mascot') }
  const header = Box({
    key: 'st-header',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 'sm',
    children: [
      Box({ key: 'st-title', flexGrow: 1, flexShrink: 1, minWidth: 0, children: [Text({ size: 'heading', weight: 'bold', wrap: 'truncate-end', children: [L('st_title')] })] }),
      Button({ key: 'st-undo', label: L('le_undo'), variant: 'secondary', onPress: press('undo', 'last') }),
      Button({ key: 'st-close', label: L('le_close'), role: 'dismiss', onPress: () => uiSettingsChoicePress($, 'pane', 'close') }),
    ],
  })
  const section = spWhere.section
  const nav = Box({
    key: 'st-nav',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 'xs',
    children: SP_SECTIONS.map((id) => Button({ key: 'st-sec-' + id, label: sectionLabel[id], ...(id === section ? { variant: 'primary' } : {}), onPress: go(id, id === 'line' && section === 'line' ? 'main' : spWhere.page) })),
  })
  const note = Text({ dimColor: true, italic: true, size: 'footnote', wrap: 'wrap', children: [spState.note ?? L('le_saved')] })
  const more = dim(L('st_more'))
  const pane = (kids) => Box({ key: 'st-pane', flexDirection: 'column', gap: 'md', children: [header, nav, ...kids, note, more] })
  if (!snap) return pane([])
  const v = snap.values
  const facts = snap.facts ?? {}

  // ---- Saver -------------------------------------------------------------------------------------------------------
  if (section === 'saver') {
    const level = facts.saver === 'ultra' ? 'ultra' : facts.saver ? 'saver' : 'off'
    const perfNow = perfInForce(v['panel.perf'], facts.reader === true)
    const { scopes } = perfChoices(v['panel.perf'], facts.reader === true)
    const perfLock = envLock('panel.perf', cap(L('set_perf_' + perfNow)))
    return pane([
      heading(L('set_saver')),
      dim(L('set_saver_scope')),
      row('st-row-saver', L('st_saver_level'), L('set_hint_saver_' + level), [select('st-sel-saver', ['off', 'saver', 'ultra'].map((x) => ({ value: x, label: cap(L('set_saver_' + x)) })), level, (x) => press('saver', x))]),
      row(
        'st-row-perf',
        L('st_perf_mode'),
        perfLock ? perfLock.say : L('perf_set_' + perfNow) + ' ' + L('st_perf_bolt'),
        perfLock ? perfLock.control : choose('perf', ['off', 'agents', 'theme', 'all'].filter((x) => x === 'off' || x === perfNow || scopes.includes(x)).map((x) => ({ value: x, label: cap(L('set_perf_' + x)) })), perfNow, (x) => press('perf', x)),
      ),
    ])
  }

  // ---- Cards ---------------------------------------------------------------------------------------------------------
  const showPair = (p) => pair('set-show-' + p, [{ value: 'on', label: L('st_show') }, { value: 'off', label: L('st_hide') }], v['show.' + p] === 'off' ? 'off' : 'on', (x) => press('showset', `${p}:${x}`))
  const lockedOr = (key, shown, control) => envLock(key, shown)?.control ?? control
  // The description of a row whose value an environment variable may set: the reason when it does.
  const sayOr = (key, say) => envLock(key, '')?.say ?? say
  if (section === 'cards') {
    const density = String(v['panel.density'] ?? 'auto')
    const pics = String(v['panel.style'] ?? 'cat')
    const dLock = envLock('panel.density', cap(L('set_density_' + density)))
    return pane([
      heading(L('st_sec_cards')),
      dim(L('st_desk_only')),
      row('st-row-density', cap(L('set_density')), dLock ? dLock.say : density === 'auto' ? cap(L('set_hint_density')) : L('st_density_fixed', { size: cap(L('set_density_' + density)) }), dLock ? dLock.control : [select('st-sel-density', DENSITIES.map((x) => ({ value: x, label: cap(L('set_density_' + x)) })), density, (x) => press('density', x))]),
      row('st-row-pictures', L('set_pictures'), sayOr('panel.style', cap(spBare(L('set_hint_pictures_' + pics)))), lockedOr('panel.style', L('set_pic_' + pics), pair('set-pictures', ['cat', 'text'].map((x) => ({ value: x, label: L('set_pic_' + x) })), pics, (x) => press('pictures', x)))),
      group(L('st_band_chips')),
      row('st-row-guard', L('st_guard'), L('st_guard_say'), lockedOr('show.guard', v['show.guard'] === 'off' ? L('st_hide') : L('st_show'), showPair('guard'))),
      row('st-row-saverword', L('st_saver_word'), L('st_saver_word_say'), lockedOr('show.saver', v['show.saver'] === 'off' ? L('st_hide') : L('st_show'), showPair('saver'))),
      dim(L('st_chips_moved')),
    ])
  }

  // ---- Messages ------------------------------------------------------------------------------------------------------
  if (section === 'messages') {
    const extras = facts.extras === false ? 'off' : 'on'
    const time = String(v['ui.time'] ?? 'on')
    const timeName = (x) => (x === 'hover' ? L('st_time_hover') : cap(L('set_' + x)))
    const tLock = envLock('ui.time', timeName(time))
    return pane([
      heading(L('st_sec_messages')),
      dim(L('st_desk_only')),
      row('st-row-extras', cap(L('set_extras')), cap(spBare(L('set_hint_extras_' + extras))), pair('set-extras', ['on', 'off'].map((x) => ({ value: x, label: cap(L('set_' + x)) })), extras, (x) => press('extras', x))),
      row('st-row-time', cap(L('set_time')), tLock ? tLock.say : cap(spBare(L('set_hint_time_' + time))), tLock ? tLock.control : [select('st-sel-time', ['off', 'on', 'hover'].map((x) => ({ value: x, label: timeName(x) })), time, (x) => press('time', x))]),
    ])
  }

  // ---- Mascot --------------------------------------------------------------------------------------------------------
  if (section === 'mascot') {
    const mode = String(v['mascot.on'] ?? 'off')
    const size = Number(v['mascot.size'] ?? 56)
    const dir = String(v['mascot.dir'] ?? 'bundled')
    const tMode = String(v['mascot.terminal'] ?? 'off')
    const tSize = String(v['mascot.terminal.size'] ?? 'small')
    const tLook = String(v['mascot.terminal.look'] ?? 'auto')
    const sizeName = (n) => (SET_SIZES.includes(n) ? L('st_size_' + n) : L('st_px', { n: String(n) }))
    const modeLock = envLock('mascot.on', L('set_mmode_' + mode))
    return pane([
      heading(L('set_mascot')),
      Box({ key: 'st-desk-head', flexDirection: 'column', children: [group(L('st_on_desktop')), dim(L('st_desk_only'))] }),
      row('st-row-mascot', L('st_mascot_show'), modeLock ? modeLock.say : cap(spBare(L('set_hint_mascot_' + mode))), modeLock ? modeLock.control : [select('st-sel-mascot', MASCOT_MODES.map((x) => ({ value: x, label: L('set_mmode_' + x) })), mode, (x) => press('mascot', x))]),
      row('st-row-size', cap(L('set_size')), cap(spBare(L('set_hint_size', { n: String(size) }))), lockedOr('mascot.size', sizeName(size), [select('st-sel-size', SET_SIZES.map((n) => ({ value: String(n), label: sizeName(n) })).concat(SET_SIZES.includes(size) ? [] : [{ value: String(size), label: sizeName(size) }]), String(size), (x) => press('size', x))])),
      row('st-row-dir', L('st_mascot_dir'), L('st_mascot_dir_say'), lockedOr('mascot.dir', dir, [Input({ key: 'st-mascot-dir', placeholder: L('st_mascot_dir_ph'), ...(dir !== 'bundled' ? { value: dir } : {}), onSubmit: (text) => press('mascotdir', String(text ?? ''))() })])),
      Box({ key: 'st-term-head', flexDirection: 'column', children: [group(L('st_in_terminal')), dim(L('st_term_shared'))] }),
      row('st-row-tmascot', L('st_mascot_show'), cap(spBare(L('set_hint_tmascot_' + tMode))), lockedOr('mascot.terminal', L('set_mmode_' + tMode), [select('st-sel-tmascot', TM_MODES.map((x) => ({ value: x, label: L('set_mmode_' + x) })), tMode, (x) => press('tmascot', x))])),
      row('st-row-tmsize', cap(L('set_size')), L('st_tm_size_say_' + tSize), lockedOr('mascot.terminal.size', L('st_tm_size_' + tSize), pair('set-tmsize', TM_SIZES.map((x) => ({ value: x, label: L('st_tm_size_' + x) })), tSize, (x) => press('tmsize', x)))),
      row('st-row-tmlook', L('st_tm_look'), L('st_tm_look_say_' + tLook), lockedOr('mascot.terminal.look', L('st_tm_look_' + tLook), [select('st-sel-tmlook', TM_LOOKS.map((x) => ({ value: x, label: L('st_tm_look_' + x) })), tLook, (x) => press('tmlook', x))])),
    ])
  }

  // ---- Status line ---------------------------------------------------------------------------------------------------
  const page = spWhere.page
  const view = lineEditorView(v, { sel: page.startsWith('part:') ? page.slice(5) : undefined, desk: snap.desk })
  // The terminal draws no Svg: the pictures fall back to their text (the model's icon to its glyph).
  const svg = e.surface === 'terminal' ? undefined : Svg
  const draw = uiLineDrawer(Box, Text, svg, 'color')
  const spacing = lineSpacing(v['line.look'], v['line.gap'], v['line.sep'])
  // The preview: the band's last line data, or the sample where a window or the context has no reading yet. A bordered
  // card with no control inside.
  const now = live?.now ?? 0
  const sample = !live || !live.info || (!live.info.five && !live.info.week && !live.info.ctx)
  const info = sample ? editorSample(now) : live.info
  const line = statusLineSegments(info, live?.show, editorLineOpts(v, Math.max(20, cols - 4)))
  const preview = Box({
    key: 'st-preview',
    flexDirection: 'column',
    gap: 'xs',
    borderStyle: 'round',
    borderColor: SET_LOOK.cardBorder,
    backgroundColor: SET_LOOK.card,
    paddingX: 1,
    children: [
      Box({ key: 'st-preview-line', flexDirection: 'row', alignItems: 'center', flexShrink: 1, minWidth: 0, ...(spacing.gap > 0 ? { gap: spacing.gap } : {}), children: line.map(draw) }),
      dim(L(sample ? 'le_caption_sample' : 'le_caption_live', { n: String(lineRowsOf(line)) }), { wrap: 'truncate-end' }),
    ],
  })
  // A sub page's title row: ‹ Back at its start (far from Undo), then the page's name.
  const backRow = (title) => Box({ key: 'st-back-row', flexDirection: 'row', alignItems: 'center', gap: 'sm', children:[Button({ key: 'st-back', label: L('le_back'), onPress: go('line', 'main') }), Text({ size: 'heading', weight: 'bold', wrap: 'truncate-end', children: [title] })] })
  const resetBtn = (scope, label, can) => (can ? Button({ key: 'set-reset-' + scope, label, variant: 'secondary', onPress: press('reset', scope) }) : dim(L('st_at_default')))
  const hueName = (p, hue) => (hue === 'auto' ? L(p === 'limits' || p === 'ctx' ? 'st_colour_level' : 'st_colour_auto') : PART_COLOR_NAMES.includes(hue) ? L('st_hue_' + hue) : hue)
  const windowsNow = v['show.five'] !== 'off' && v['show.week'] !== 'off' ? 'both' : v['show.five'] !== 'off' ? 'five' : v['show.week'] !== 'off' ? 'week' : 'both'

  // ---- the line layout page ----
  if (page === 'layout') {
    const padLock = view.padApplies ? undefined : 'le_pad_lock'
    const pad = String(v['line.pad'] ?? 1)
    const detail = view.line.detail
    const perfBtn = v['line.perfbutton'] === 'on' ? 'on' : 'off'
    return pane([
      backRow(L('st_layout')),
      preview,
      row('st-row-sep', L('le_sep'), L('le_sep_say'), lockedOr('line.sep', L('le_sep_name_' + v['line.sep']), [select('st-sel-sep', LINE_SEPS.map((x) => ({ value: x, label: L('le_sep_name_' + x) })), v['line.sep'] ?? 'auto', (x) => press('sep', x))])),
      row('st-row-gap', L('le_gap'), L('st_gap_say'), lockedOr('line.gap', cap(L('set_gap_' + v['line.gap'])), [select('st-sel-gap', LINE_GAPS.map((x) => ({ value: x, label: cap(L('set_gap_' + x)) })), v['line.gap'] ?? 'normal', (x) => press('opt', 'line.gap=' + x))])),
      row('st-row-pad', L('le_pad'), padLock ? L(padLock) : L('st_pad_say'), padLock ? [dim(cap(L('le_pad_' + pad)))] : lockedOr('line.pad', cap(L('le_pad_' + pad)), [select('st-sel-pad', LINE_PADS.map((x) => ({ value: String(x), label: cap(L('le_pad_' + x)) })), pad, (x) => press('opt', 'line.pad=' + x))])),
      row('st-row-detail', L('st_detail'), L('st_detail_say'), lockedOr('line.detail', detail === 'off' ? cap(L('set_off')) : L('st_detail_click'), pair('set-detail', [{ value: 'off', label: cap(L('set_off')) }, { value: 'click', label: L('st_detail_click') }], detail, (x) => press('opt', 'line.detail=' + x)))),
      row('st-row-perfbutton', L('le_perf'), L('st_perfbtn_say'), lockedOr('line.perfbutton', cap(L('set_' + perfBtn)), pair('set-perfbutton', ['off', 'on'].map((x) => ({ value: x, label: cap(L('set_' + x)) })), perfBtn, (x) => press('opt', 'line.perfbutton=' + x)))),
      resetBtn('line', L('le_reset_line'), view.canResetLine),
    ])
  }

  // ---- a part's page ----
  if (page.startsWith('part:')) {
    const d = view.detail
    const p = d.part
    const styleGroup = p === 'limits' ? 'limits' : 'style-' + p
    const styleKey = p === 'limits' ? 'line.limits' : `line.part.${p}.style`
    const info0 = editorSample(now)
    const showKey = p === 'limits' ? 'limits' : p
    const shownNow = d.shown ? 'on' : 'off'
    const kids = [backRow(spPartName(lang, p)), dim(L('st_part_say')), preview]
    kids.push(row('st-row-inline', L('st_in_line'), L('st_in_line_say'), lockedOr('show.' + showKey, shownNow === 'on' ? L('st_show') : L('st_hide'), pair('set-show-' + showKey, [{ value: 'on', label: L('st_show') }, { value: 'off', label: L('st_hide') }], shownNow, (x) => press('showset', `${showKey}:${x}`)))))
    const styleSay = d.locked ? L(d.locked) : L('st_sample', { sample: partSample(p, d.style, v, info0) })
    kids.push(row('st-row-style', L('le_style'), styleSay, d.locked ? [dim(styleName(p, d.style, L))] : lockedOr(styleKey, styleName(p, d.style, L), [select('st-sel-style-' + p, partStyles(p).map((x) => ({ value: x, label: styleName(p, x, L) })), d.style, (x) => press(styleGroup, x))])))
    if (p === 'model') {
      const icons = svg
        ? ['opus', 'sonnet', 'haiku', 'fable'].map((f) => {
            const ic = modelIcon(f, { opus: '#e8923a', sonnet: '#6aa7ff', haiku: '#e879b8', fable: '#c9b37e' }[f])
            return Svg({ source: ic.source, alt: ic.alt, width: ic.width, height: ic.height })
          })
        : [dim(['opus', 'sonnet', 'haiku', 'fable'].map((f) => modelIcon(f).glyph).join(' '))]
      kids.push(row('st-row-icons', L('st_family_icons'), L('st_family_say'), [Box({ key: 'st-icons', flexDirection: 'row', alignItems: 'center', gap: 'sm', flexShrink: 0, children: icons })]))
    }
    if (p === 'limits') {
      kids.push(row('st-row-windows', L('st_windows'), L('st_windows_say'), [select('st-sel-windows', ['both', 'five', 'week'].map((x) => ({ value: x, label: L('st_win_' + x) })), windowsNow, (x) => press('windows', x))]))
    }
    const hueKey = PART_COLOR_KEY(p)
    const hue = d.hue
    const hueOptions = [{ value: 'auto', label: L('le_hue_auto') }, ...PART_COLOR_NAMES.map((x) => ({ value: x, label: L('st_hue_' + x) })), ...(/^#/.test(hue) ? [{ value: hue, label: L('st_hue_custom', { hex: hue }) }] : [])]
    kids.push(row('st-row-hue', L('le_colour'), p === 'limits' || p === 'ctx' ? L('le_colour_level') : L('st_colour_say'), lockedOr(hueKey, hueName(p, hue), [select('st-sel-hue-' + p, hueOptions, hue, (x) => press('hue', `${p}:${x}`))])))
    const hex = partColorHex(hue)
    const swatch = hex && svg ? [Svg({ source: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><title>${hue}</title><rect width="14" height="14" rx="3" fill="${hex}"/></svg>`, alt: hue, width: 14, height: 14 })] : []
    if (!snap.env[hueKey]) kids.push(row('st-row-hex', L('st_hex'), spState.hexBad ? L('le_hex_bad') : L('st_hex_say'), [Input({ key: 'st-hex-' + p, placeholder: '#rrggbb', ...(/^#/.test(hue) ? { value: hue } : {}), onSubmit: (text) => press('hex', `${p}:${String(text ?? '')}`)() }), ...swatch]))
    // The options of a picture style: two choices as Buttons, three as a Select, a switch the style fixes as text.
    const optName = (o, val) => (o.id === 'size' || o.id === 'cap' ? cap(L('le_val_' + val)) : o.id === 'color' ? cap(L('set_opt_' + val)) : o.id === 'mode' ? cap(L('set_lim_' + val)) : cap(L('set_' + val)))
    const opts = d.options.filter((o) => o.id !== 'windows' && (o.id !== 'cap' || SP_CAP_STYLES.includes(d.style)))
    for (const o of opts) {
      const name = cap(L('le_opt_' + o.id))
      const say = o.locked ? L(o.why) : L('st_opt_say_' + o.id)
      let control
      if (o.locked) control = [dim(L(o.on ? 'st_always_on' : 'st_never'))]
      else if (o.steps.length === 2) control = pair(`set-opt-${o.key}`, o.steps.map((x) => ({ value: x, label: optName(o, x) })), o.value, (x) => press('opt', `${o.key}=${x}`))
      else control = [select('st-sel-' + o.key, o.steps.map((x) => ({ value: x, label: optName(o, x) })), o.value, (x) => press('opt', `${o.key}=${x}`))]
      kids.push(row('st-row-opt-' + o.id, name, say, lockedOr(o.key, optName(o, o.value), control)))
      // The thresholds, after the colour measure when it is the level colours (the limits only).
      if (p === 'limits' && o.id === 'color' && o.value === 'threshold') {
        const warn = Number(v['line.limits.warn'])
        const crit = Number(v['line.limits.crit'])
        const thr = (key, steps, now) => [select('st-sel-' + key, [...new Set([...steps, now])].filter(Number.isFinite).sort((a, b) => a - b).map((n) => ({ value: String(n), label: '%' + n })), String(now), (x) => press('thr', `${key.slice(12)}=${x}`))]
        kids.push(row('st-row-warn', L('st_warn'), L('st_thr_say'), lockedOr('line.limits.warn', '%' + warn, thr('line.limits.warn', SP_WARN_STEPS, warn))))
        kids.push(row('st-row-crit', L('st_crit'), L('st_thr_say'), lockedOr('line.limits.crit', '%' + crit, thr('line.limits.crit', SP_CRIT_STEPS, crit))))
      }
    }
    // The place on the line: n of total, a move each way; at an end, that move is a dim word.
    const order = view.parts.map((x) => x.part)
    const at = order.indexOf(p)
    const move = (dir) =>
      dir === 'up'
        ? at <= 0
          ? dim(L('st_at_left'))
          : Button({ key: `set-order-${p}-up`, label: L('le_move_left'), variant: 'secondary', onPress: press('order', p + ':up') })
        : at >= order.length - 1
          ? dim(L('st_at_right'))
          : Button({ key: `set-order-${p}-down`, label: L('le_move_right'), variant: 'secondary', onPress: press('order', p + ':down') })
    kids.push(row('st-row-order', L('le_order'), L('st_order_at', { n: String(at + 1), total: String(order.length) }), lockedOr('line.order', String(at + 1), [move('up'), move('down')])))
    kids.push(resetBtn(p, L('le_reset_this'), d.canReset))
    return pane(kids)
  }

  // ---- the Status line's main page ----
  const lineOn = v['ui.statusline'] === 'off' ? 'off' : 'on'
  const presetNow = view.preset ?? 'custom'
  const look = String(v['line.look'] ?? 'color')
  const presetItems = [...PRESET_IDS.map((x) => ({ value: x, label: L('preset_' + x) })), ...(view.preset === undefined ? [{ value: 'custom', label: L('le_custom') }] : [])]
  const partRow = (pp) => {
    const p = pp.part
    const say = pp.shown ? `${styleName(p, pp.style, L)} · ${p === 'limits' ? L('st_win_' + windowsNow) : hueName(p, String(v[PART_COLOR_KEY(p)] ?? 'auto'))}` : cap(L('le_hidden'))
    const showKey = p === 'limits' ? 'limits' : p
    return Box({
      key: 'st-part-' + p,
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 'sm',
      children: [
        Box({ key: 'st-part-' + p + '-text', flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 16, children: [Text({ weight: 'semibold', wrap: 'wrap', ...(pp.shown ? {} : { dimColor: true }), children: [spPartName(lang, p)] }), dim(say)] }),
        ...lockedOr('show.' + showKey, pp.shown ? L('st_show') : L('st_hide'), pair('set-show-' + showKey, [{ value: 'on', label: L('st_show') }, { value: 'off', label: L('st_hide') }], pp.shown ? 'on' : 'off', (x) => press('showset', `${showKey}:${x}`))),
        Button({ key: 'st-edit-' + p, label: L('st_edit'), variant: 'secondary', onPress: go('line', 'part:' + p) }),
      ],
    })
  }
  const layoutSay = [
    `${L('le_sep')}: ${L('le_sep_name_' + (v['line.sep'] ?? 'auto'))}`,
    `${L('le_gap')}: ${L('set_gap_' + (v['line.gap'] ?? 'normal'))}`,
    `${L('le_pad')}: ${L('le_pad_' + (v['line.pad'] ?? 1))}`,
    `ⓘ: ${view.line.detail === 'off' ? L('set_off') : L('st_detail_click')}`,
    `⚡: ${L('set_' + (v['line.perfbutton'] === 'on' ? 'on' : 'off'))}`,
  ].join(' · ')
  return pane([
    heading(L('le_title')),
    dim(L('st_desk_only')),
    row('st-row-statusline', L('st_line_on'), sayOr('ui.statusline', L('st_line_say') + (lineOn === 'off' ? ' ' + L('st_line_off') : '')), lockedOr('ui.statusline', cap(L('set_' + lineOn)), pair('set-statusline', ['on', 'off'].map((x) => ({ value: x, label: cap(L('set_' + x)) })), lineOn, (x) => press('statusline', x)))),
    preview,
    group(L('le_look')),
    row('st-row-preset', L('le_preset_row'), view.preset === undefined ? L('st_preset_custom') : L('preset_say_' + view.preset), [select('st-sel-preset', presetItems, presetNow, (x) => (x === 'custom' ? () => undefined : press('preset', x)))]),
    row('st-row-look', L('st_look'), cap(spBare(L('set_hint_look_' + look))), lockedOr('line.look', cap(L('set_look_' + look)), [select('st-sel-look', LINE_LOOKS.map((x) => ({ value: x, label: cap(L('set_look_' + x)) })), look, (x) => press('look', x))])),
    Box({ key: 'st-parts-head', flexDirection: 'column', children: [group(L('le_parts')), dim(L('st_parts_say'))] }),
    ...view.parts.map(partRow),
    row('st-row-layout', L('st_layout'), layoutSay, [Button({ key: 'st-edit-line', label: L('st_edit'), variant: 'secondary', onPress: go('line', 'layout') })]),
    Box({ key: 'st-resets', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 'sm', children: [resetBtn('line', L('le_reset_line'), view.canResetLine), resetBtn('all', L('st_reset_line_all'), view.canResetAll)] }),
  ])
}
