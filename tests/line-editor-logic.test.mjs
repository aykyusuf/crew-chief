import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS, desktopKey, parseSetting, storeText } from '../hooks/config-logic.mjs'
import { EDITOR_KEYS, LINE_PRESETS, PRESET_IDS, PRESET_KEYS, editorOrder, lineEditorView, moveOrder, normalizeHex, partOptions, presetInUse, presetValues, resetKeys, undoStack } from '../hooks/line-editor-logic.mjs'
import { EDIT_PARTS, LINE_PARTS, PART_COLOR_KEY, folderAvatar, gitState, gitStateText, lineCells, lineSpacing, statusLineSegments } from '../hooks/ui-logic.mjs'
import { t } from '../hooks/saver-i18n.mjs'

const defaults = () => Object.fromEntries(Object.entries(SETTINGS).map(([k, d]) => [k, d.def]))

test('presets: eight, every value parses with its setting, crew is the defaults, every part colour auto', () => {
  assert.equal(PRESET_IDS.length, 8)
  assert.deepEqual(PRESET_IDS, ['crew', 'calm', 'rings', 'soft', 'badges', 'strip', 'pace', 'short'])
  for (const id of PRESET_IDS) {
    const v = presetValues(id)
    assert.deepEqual(Object.keys(v), [...PRESET_KEYS])
    for (const [k, value] of Object.entries(v)) {
      const r = parseSetting(k, storeText(k, value))
      assert.ok(r.ok, `${id}: ${k}=${value}`)
      assert.equal(storeText(k, r.value), storeText(k, value))
    }
    for (const p of EDIT_PARTS) assert.equal(v[PART_COLOR_KEY(p)], 'auto', `${id}: ${p} colour`)
    // Never what is shown, the order, the detail, the ⚡ or the thresholds.
    for (const k of Object.keys(v)) assert.ok(!k.startsWith('show.') && !['line.order', 'line.detail', 'line.perfbutton', 'line.limits.warn', 'line.limits.crit'].includes(k), k)
    // A preset writes Desktop keys only.
    for (const k of Object.keys(v)) assert.ok(desktopKey(k), k)
  }
  for (const [k, value] of Object.entries(presetValues('crew'))) assert.equal(storeText(k, value), storeText(k, SETTINGS[k].def), k)
  assert.equal(presetValues('nope'), undefined)
})


test('presetInUse: the defaults are Crew; each preset applied is itself; a colour of its own is Custom', () => {
  assert.equal(presetInUse(defaults()), 'crew')
  for (const id of PRESET_IDS) assert.equal(presetInUse({ ...defaults(), ...presetValues(id) }), id)
  assert.equal(presetInUse({ ...defaults(), 'line.part.folder.hue': 'blue' }), undefined)
  // line.pad is a number when parsed: 1 and '1' are the same value.
  assert.equal(presetInUse({ ...defaults(), 'line.pad': 1 }), 'crew')
  // What is shown never changes which preset is in use.
  assert.equal(presetInUse({ ...defaults(), 'show.folder': 'off', 'line.order': ['model', ...LINE_PARTS.filter((p) => p !== 'model')] }), 'crew')
})

test('undoStack: batches, last out first, at most 20 kept, an empty batch is not a step', () => {
  const u = undoStack()
  assert.equal(u.push([]), false)
  for (let i = 0; i < 25; i++) u.push([{ key: 'line.look', before: String(i) }])
  assert.equal(u.size(), 20)
  assert.deepEqual(u.pop(), [{ key: 'line.look', before: '24' }])
  assert.equal(u.size(), 19)
  const small = undoStack(2)
  small.push([{ key: 'a', before: undefined }, { key: 'b', before: 'x' }])
  assert.deepEqual(small.pop(), [{ key: 'a', before: undefined }, { key: 'b', before: 'x' }])
  assert.equal(small.pop(), undefined)
})

test('resetKeys: a part keeps what is shown and the order; everything never touches ui.statusline or the band chips', () => {
  assert.deepEqual(resetKeys('model'), ['line.part.model.style', 'line.part.model.hue'])
  assert.ok(resetKeys('limits').includes('line.limits') && resetKeys('limits').includes('line.limits.warn'))
  assert.ok(!resetKeys('limits').some((k) => k.startsWith('show.')))
  assert.ok(resetKeys('parts').includes('line.order'))
  assert.deepEqual(resetKeys('line'), ['line.look', 'line.sep', 'line.gap', 'line.pad', 'line.detail', 'line.perfbutton'])
  const all = resetKeys('all')
  assert.ok(all.includes('show.five') && all.includes('show.limits') && !all.includes('ui.statusline') && !all.includes('show.guard') && !all.includes('show.saver'))
  for (const k of all) assert.ok(SETTINGS[k] && desktopKey(k), k)
  assert.deepEqual(resetKeys('nope'), [])
  for (const k of EDITOR_KEYS) assert.ok(SETTINGS[k], k)
})

test('moveOrder: the limits move as one (five and week together), the ends stay', () => {
  assert.deepEqual(moveOrder(LINE_PARTS, 'limits', 'up'), ['folder', 'five', 'week', 'branch', 'ctx', 'tokens', 'model', 'effort'])
  assert.deepEqual(moveOrder(LINE_PARTS, 'branch', 'down'), ['folder', 'five', 'week', 'branch', 'ctx', 'tokens', 'model', 'effort'])
  assert.deepEqual(moveOrder(LINE_PARTS, 'folder', 'up'), [...LINE_PARTS])
  assert.deepEqual(moveOrder(LINE_PARTS, 'effort', 'down'), [...LINE_PARTS])
  assert.deepEqual(moveOrder(['week', 'folder', 'five'], 'folder', 'up'), ['folder', 'week', 'five', 'branch', 'ctx', 'tokens', 'model', 'effort'])
  assert.deepEqual(editorOrder(LINE_PARTS), ['folder', 'branch', 'limits', 'ctx', 'tokens', 'model', 'effort'])
})

test('lineEditorView: the short look locks the styles, ring locks the percent, pace the pace mark, a text style has no options', () => {
  const d = defaults()
  const v = lineEditorView(d, { sel: 'limits', desk: new Set() })
  assert.equal(v.preset, 'crew')
  assert.deepEqual(v.parts.map((p) => p.part), ['folder', 'branch', 'limits', 'ctx', 'tokens', 'model', 'effort'])
  assert.deepEqual(v.detail.options, []) // text: no picture, no options
  assert.equal(v.detail.canReset, false)
  assert.equal(lineEditorView({ ...d, 'line.look': 'short' }, { sel: 'model' }).detail.locked, 'le_lock_short')
  const ring = partOptions('limits', { ...d, 'line.limits': 'ring' })
  assert.deepEqual(ring.filter((o) => o.locked).map((o) => [o.id, o.why]), [['numbers', 'le_lock_ring'], ['reset', 'le_lock_ring']])
  assert.ok(ring.some((o) => o.id === 'windows')) // only the pictures read line.limits.windows
  assert.deepEqual(partOptions('limits', { ...d, 'line.limits': 'pace' }).find((o) => o.id === 'pace'), { id: 'pace', key: 'line.limits.pace', value: 'off', steps: ['off', 'on'], on: true, locked: true, why: 'le_lock_pace' })
  assert.deepEqual(partOptions('tokens', { ...d, 'line.part.tokens.style': 'compact' }), [])
  assert.deepEqual(partOptions('tokens', { ...d, 'line.part.tokens.style': 'bar' }).map((o) => o.id), ['size'])
  assert.equal(lineEditorView({ ...d, 'show.limits': 'off' }, { sel: 'limits' }).detail.shown, false)
  assert.equal(lineEditorView(d, { sel: 'model', desk: new Set(['line.part.model.hue']) }).detail.canReset, true)
  assert.equal(lineEditorView(d, { desk: new Set(['line.sep']) }).canResetLine, true)
})

test('normalizeHex: #rgb and #rrggbb in any case, lower-cased; anything else refused', () => {
  assert.equal(normalizeHex('#3B82F6'), '#3b82f6')
  assert.equal(normalizeHex('#ABC'), '#aabbcc')
  assert.equal(normalizeHex('3b82f6'), '#3b82f6')
  assert.equal(normalizeHex('#12345'), undefined)
  assert.equal(normalizeHex('blue'), undefined)
})

// The user's rule: every in-band settings tab fits the measured room of 11 rows, in English and in Turkish.
test('line.sep: auto is each look\'s own (as before); the others put their mark between parts in every look', () => {
  for (const look of ['color', 'dots', 'soft', 'blocks']) for (const gap of ['tight', 'normal', 'loose']) assert.deepEqual(lineSpacing(look, gap, 'auto'), lineSpacing(look, gap))
  assert.deepEqual(lineSpacing('color', 'normal', 'chevron'), { sep: ' › ', gap: 0, own: true })
  assert.deepEqual(lineSpacing('soft', 'loose', 'dot'), { sep: '  ·  ', gap: 0, own: true })
  assert.deepEqual(lineSpacing('soft', 'tight', 'space'), { sep: ' ', gap: 0, own: true })
  const info = { folder: 'work', branch: 'main', five: { label: '5h', percent: 34, reset: '~2h41m' }, ctx: { percent: 12, tokens: '118k', window: '1M' }, model: 'claude-haiku-5-5', effort: 'low' }
  const plain = statusLineSegments(info, undefined, {})
  assert.deepEqual(statusLineSegments(info, undefined, { sep: 'auto' }), plain)
  const slash = statusLineSegments(info, undefined, { look: 'soft', sep: 'slash' })
  assert.deepEqual(slash.filter((s) => !s.part).map((s) => s.t), [' / ', ' / ', ' / ', ' / '])
  assert.ok(slash.filter((s) => !s.part).every((s) => s.bare === true && s.tone === 'dim'))
  // The separators count in the line's cells.
  assert.equal(lineCells(slash, 'soft', { gap: 0, pad: 1 }) - lineCells(slash.filter((s) => s.part), 'soft', { gap: 0, pad: 1 }), 12)
})

test('the folder avatar and the branch state: pictures and words, never colour alone', () => {
  const a = folderAvatar('crew-chief')
  assert.equal(a.width, 16)
  assert.match(a.source, /<title>crew-chief<\/title>/)
  assert.match(a.source, />C<\/text>/)
  assert.equal(folderAvatar('crew-chief').source, a.source) // the same name, the same colour
  assert.match(folderAvatar('<x>').source, /<title>&lt;x&gt;<\/title>/)
  assert.deepEqual(gitState('# branch.oid abc\n# branch.head main\n# branch.ab +2 -1\n1 .M N... 100644 100644 100644 a b f.js\n'), { ahead: 2, behind: 1, dirty: true })
  assert.deepEqual(gitState('# branch.head main\n'), { ahead: 0, behind: 0, dirty: false })
  assert.equal(gitState(''), undefined)
  assert.equal(gitStateText({ ahead: 2, behind: 1, dirty: true }), ' ⇡2 ⇣1 ●')
  assert.equal(gitStateText({ ahead: 0, behind: 0, dirty: false }), ' ✓')
  assert.equal(gitStateText(undefined), '')
  const info = { folder: 'crew-chief', path: '/Users/ana/crew-chief', branch: 'main', git: { ahead: 0, behind: 0, dirty: true }, model: 'claude-haiku-5-5' }
  const line = statusLineSegments(info, undefined, { parts: { folder: { style: 'avatar' }, branch: { style: 'state' } } })
  const folder = line.find((s) => s.part === 'folder')
  assert.equal(folder.limit.style, 'avatar')
  assert.equal(folder.limit.title, '~/crew-chief')
  assert.equal(folder.t, 'crew-chief')
  assert.equal(line.find((s) => s.part === 'branch').rest, ' ●')
  // The text styles stay as they were: no state, no picture.
  assert.equal(statusLineSegments(info).find((s) => s.part === 'branch').rest, undefined)
})

// ---- the editor pane redone (the user's decisions of 2026-12-03) ----
import { editorLineOpts, editorSample, lineText, padApplies, partSample, styleName } from '../hooks/line-editor-logic.mjs'
// The core parts (folder, branch, the context) in a look, as text, the air between parts included.
const lineSample = (values, over) => {
  const i = editorSample()
  const v = { ...values, ...over }
  return lineText(segs({ folder: i.folder, branch: i.branch, ctx: i.ctx }, undefined, editorLineOpts(v)), lineSpacing(v['line.look'], v['line.gap'], v['line.sep']).gap ?? 0)
}
import { LIMIT_STYLES as LIM } from '../hooks/panel-art-logic.mjs'
import { MODEL_GLYPH, PART_STYLES as PS, modelIcon, statusLineSegments as segs } from '../hooks/ui-logic.mjs'
import { t as tr } from '../hooks/saver-i18n.mjs'

test('every style of every part has a name in words in English and Turkish, never the raw id', () => {
  for (const lang of ['en', 'tr']) {
    const L = (k) => tr(lang, k)
    for (const [part, list] of [...Object.entries(PS), ['limits', LIM]]) {
      for (const id of list) {
        const name = styleName(part, id, L)
        assert.notEqual(name, id, `${lang} ${part} ${id}`)
        assert.ok(!/^le_st_/.test(name), `${lang} ${part} ${id}: ${name}`)
      }
    }
  }
  const L = (k) => tr('tr', k)
  assert.equal(styleName('model', 'short', L), 'Yalnız aile')
  assert.equal(styleName('folder', 'short', L), '10 harfe kısalt')
  assert.equal(styleName('ctx', 'gauge', L), 'Yarım halka kadran')
})

test('a style sample is the part alone in that style, as text a Button can hold', () => {
  assert.equal(partSample('model', 'text', {}), 'Haiku 5.5')
  assert.equal(partSample('model', 'short', {}), 'Haiku')
  assert.equal(partSample('model', 'icon', {}), MODEL_GLYPH.haiku)
  assert.equal(partSample('model', 'icon-name', {}), MODEL_GLYPH.haiku + ' Haiku 5.5')
  assert.equal(partSample('tokens', 'compact', {}), '118k/1M')
  assert.match(partSample('ctx', 'gauge', {}), /^◠ 12%$/)
})

test('line.pad applies only where a part is tinted, a badge or a pill; line.gap always changes the sample', () => {
  assert.equal(padApplies({ 'line.look': 'color' }), false)
  for (const look of ['plain', 'short', 'dots', 'bracket', 'accent', 'underline']) assert.equal(padApplies({ 'line.look': look }), false, look)
  for (const look of ['soft', 'tags', 'blocks', 'pills']) assert.equal(padApplies({ 'line.look': look }), true, look)
  assert.equal(padApplies({ 'line.look': 'color', 'line.part.folder.style': 'tag' }), true)
  assert.equal(padApplies({ 'line.look': 'color', 'line.part.branch.style': 'pill' }), true)
  for (const look of ['color', 'soft', 'accent']) {
    const s = ['tight', 'normal', 'loose'].map((g) => lineSample({ 'line.look': look }, { 'line.gap': g }))
    assert.equal(new Set(s).size, 3, look + ': ' + s.join(' / '))
  }
})

test('line.detail: off or click (the default); a saved hover or both reads as click', () => {
  assert.equal(SETTINGS['line.detail'].def, 'click')
  for (const [w, want] of [['off', 'off'], ['click', 'click'], ['hover', 'click'], ['both', 'click'], ['HOVER', 'click']]) assert.deepEqual(parseSetting('line.detail', w), { ok: true, value: want })
  assert.equal(parseSetting('line.detail', 'popup').ok, false)
})

test('the model icon: an Svg per family in the part colour (auto: the family colour), a text glyph beside it for the terminal; the dot follows the colour too', () => {
  const fams = ['opus', 'sonnet', 'haiku', 'fable', 'other']
  const sources = new Set(fams.map((f) => modelIcon(f, '#3b82f6').source))
  assert.equal(sources.size, 5)
  for (const f of fams) {
    const i = modelIcon(f, '#3B82F6')
    assert.match(i.source, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="14" height="14" viewBox="0 0 14 14" fill="#3b82f6"/)
    assert.ok(i.source.length < 131072)
    assert.ok(!/<script|on[a-z]+=/i.test(i.source))
    assert.deepEqual([i.width, i.height, typeof i.alt, i.glyph], [14, 14, 'string', MODEL_GLYPH[f]])
  }
  assert.equal(modelIcon('nope', 'red').source.includes('fill="#8b8b8b"'), true) // not a hex: a neutral grey
  const info = { model: 'claude-opus-5-5', effort: 'low' }
  const opts = (style, hue) => ({ parts: { model: { style, ...(hue ? { hue } : {}) }, effort: {} } })
  const [auto] = segs(info, undefined, opts('icon-name'))
  assert.equal(auto.icon.family, 'opus')
  assert.equal(auto.pre.t, '◆ ')
  assert.match(auto.t, /^Opus 5\.5 /)
  const [blue] = segs(info, undefined, opts('icon', 'blue'))
  assert.deepEqual([blue.icon.color, blue.pre.color, blue.t], ['#3b82f6', '#3b82f6', '']) // the icon alone (the effort, of another colour, is a part of its own)
  const [both] = segs(info, undefined, { parts: { model: { style: 'icon', hue: 'blue' }, effort: { hue: 'blue' } } })
  assert.equal(both.t, ' ●○○○○ Low') // one colour: the effort joins the icon after a space
  assert.notEqual(auto.icon.color, '#3b82f6')
  const [dot] = segs(info, undefined, opts('dot', 'pink'))
  assert.deepEqual([dot.pre.t, dot.pre.color], ['● ', '#ec4899'])
  // The default (text) draws as before: no icon, no lead.
  const [plain] = segs(info, undefined, opts('text'))
  assert.deepEqual([plain.icon, plain.pre], [undefined, undefined])
})
