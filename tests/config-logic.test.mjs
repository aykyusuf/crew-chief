import test from 'node:test'
import assert from 'node:assert/strict'
import { DESKTOP_KEYS, SETTING_KEYS, SETTINGS, checkSettings, desktopKey, formatSetting, parseSetting, resolveSetting, storeText } from '../hooks/config-logic.mjs'
import { compactThresholds } from '../hooks/compact-logic.mjs'

test('every setting has a default that its own parser accepts back', () => {
  for (const key of SETTING_KEYS) {
    const def = SETTINGS[key]
    const again = parseSetting(key, storeText(key, def.def))
    assert.equal(again.ok, true, key)
    assert.deepEqual(again.value, def.def, key)
  }
})

test('parse: tokens, on/off, lists, minutes and whole numbers', () => {
  assert.deepEqual(parseSetting('compact.arm', '300k'), { ok: true, value: 300_000 })
  assert.deepEqual(parseSetting('compact.ask', '1m'), { ok: true, value: 1_000_000 })
  assert.equal(parseSetting('compact.arm', '5').ok, false) // below 10k: a typo
  assert.deepEqual(parseSetting('compact.fallback', 'OFF'), { ok: true, value: 'off' })
  assert.equal(parseSetting('compact.fallback', 'maybe').ok, false)
  assert.deepEqual(parseSetting('saver.five', '80, 95'), { ok: true, value: [80, 95] })
  assert.equal(parseSetting('saver.five', '80,abc').ok, false) // refused, not silently shortened
  assert.equal(parseSetting('saver.five', '101').ok, false)
  assert.deepEqual(parseSetting('ask.timeout', 'off'), { ok: true, value: 0 })
  assert.deepEqual(parseSetting('ask.timeout', '90'), { ok: true, value: 30 }) // clamped like the env variable always was
  assert.equal(parseSetting('ask.timeout', '2.5').ok, false)
  assert.deepEqual(parseSetting('compact.quiet', '30'), { ok: true, value: 30 })
  assert.equal(parseSetting('compact.quiet', '0').ok, false)
  assert.equal(parseSetting('nope', '1').error, 'unknown')
  assert.equal(parseSetting('compact.arm', '').error, 'empty')
})

test('resolve: environment, then saved, then default; a bad value is skipped at its level', () => {
  assert.deepEqual(resolveSetting('compact.arm', '300k', '200k'), { value: 300_000, source: 'env' })
  assert.deepEqual(resolveSetting('compact.arm', undefined, '200k'), { value: 200_000, source: 'saved' })
  assert.deepEqual(resolveSetting('compact.arm', 'junk', '200k'), { value: 200_000, source: 'saved' })
  assert.deepEqual(resolveSetting('compact.arm', 'junk', 'junk'), { value: 250_000, source: 'default' })
  assert.deepEqual(resolveSetting('compact.arm', undefined, ''), { value: 250_000, source: 'default' }) // reset stores ''
  assert.deepEqual(resolveSetting('saver.ask', 'off', undefined), { value: 'off', source: 'env' })
})

test('format reads back what a person typed', () => {
  assert.equal(formatSetting('compact.arm', 300_000), '300k')
  assert.equal(formatSetting('compact.ask', 1_000_000), '1m')
  assert.equal(formatSetting('ask.timeout', 0), 'off')
  assert.equal(formatSetting('saver.five', [70, 80]), '70,80')
})

test('checkSettings warns when asking is not above arming', () => {
  const ok = Object.fromEntries(SETTING_KEYS.map((k) => [k, SETTINGS[k].def]))
  assert.deepEqual(checkSettings(ok), [])
  assert.equal(checkSettings({ ...ok, 'compact.ask': 200_000 }).length, 1)
})

test('percent settings scale the sizes on a small window, and the defaults are unchanged', () => {
  assert.deepEqual(compactThresholds(200_000), { arm: 120_000, ask: 170_000 })
  assert.deepEqual(compactThresholds(200_000, { armFraction: 0.4, askFraction: 0.5 }), { arm: 80_000, ask: 100_000 })
  assert.deepEqual(compactThresholds(1_000_000, { arm: 300_000, ask: 500_000, armFraction: 0.4 }), { arm: 300_000, ask: 500_000 })
  // A size the person set wins on a small window; the percent only scales the defaults.
  assert.deepEqual(compactThresholds(200_000, { arm: 150_000 }), { arm: 150_000, ask: 170_000 })
  assert.deepEqual(compactThresholds(200_000, { arm: 150_000, ask: 190_000 }), { arm: 150_000, ask: 190_000 })
})

test('panel.perf: a scope, off by default; off|agents|theme|all round-trip, on is all, the environment wins with the same values', () => {
  assert.equal(SETTINGS['panel.perf'].def, 'off')
  assert.equal(SETTINGS['panel.perf'].env, 'CREW_CHIEF_PANEL_PERF')
  for (const v of ['off', 'agents', 'theme', 'all']) {
    const parsed = parseSetting('panel.perf', v)
    assert.equal(parsed.ok, true)
    assert.equal(formatSetting('panel.perf', parsed.value), v)
    assert.equal(resolveSetting('panel.perf', undefined, storeText('panel.perf', parsed.value)).value, v)
  }
  assert.equal(parseSetting('panel.perf', 'on').value, 'all') // the old on|off still read
  assert.equal(parseSetting('panel.perf', 'OFF').value, 'off')
  assert.equal(resolveSetting('panel.perf', undefined, 'on').value, 'all') // a value saved before the scope
  assert.equal(parseSetting('panel.perf', 'fast').ok, false)
  assert.deepEqual(resolveSetting('panel.perf', undefined, undefined), { value: 'off', source: 'default' })
  assert.deepEqual(resolveSetting('panel.perf', 'on', 'off'), { value: 'all', source: 'env' })
  assert.deepEqual(resolveSetting('panel.perf', 'theme', 'agents'), { value: 'theme', source: 'env' })
  assert.deepEqual(resolveSetting('panel.perf', 'bogus', 'agents'), { value: 'agents', source: 'saved' })
})

test('resolveSetting: the project file sits between the environment and the saved value', () => {
  assert.deepEqual(resolveSetting('compact.ask', undefined, '500k', '300k'), { value: 300_000, source: 'project' })
  assert.deepEqual(resolveSetting('compact.ask', '450k', '500k', '300k'), { value: 450_000, source: 'env' })
  assert.deepEqual(resolveSetting('compact.ask', undefined, '500k', 'nonsense'), { value: 500_000, source: 'saved' })
  assert.equal(resolveSetting('compact.ask', undefined, undefined, undefined).source, 'default')
})

test('mascot.dir: bundled is the default, any case or spacing; a folder stays a folder; anything else is refused', () => {
  assert.equal(SETTINGS['mascot.dir'].def, 'bundled')
  assert.deepEqual(parseSetting('mascot.dir', ' BUNDLED '), { ok: true, value: 'bundled' })
  assert.deepEqual(parseSetting('mascot.dir', '~/mascot-studio'), { ok: true, value: '~/mascot-studio' })
  assert.deepEqual(parseSetting('mascot.dir', '/opt/art'), { ok: true, value: '/opt/art' })
  assert.equal(parseSetting('mascot.dir', 'relative/path').ok, false)
  assert.equal(parseSetting('mascot.dir', '').ok, false)
})

// The capsule pictures are gone (2026-12-01): cat is the default, and a capsule saved or set in the environment
// before then keeps working as cat.
test('panel.style: cat or text, cat by default; an old capsule parses as cat wherever it is set', () => {
  assert.equal(SETTINGS['panel.style'].def, 'cat')
  assert.deepEqual(parseSetting('panel.style', 'cat'), { ok: true, value: 'cat' })
  assert.deepEqual(parseSetting('panel.style', ' Text '), { ok: true, value: 'text' })
  assert.deepEqual(parseSetting('panel.style', 'capsule'), { ok: true, value: 'cat' })
  assert.deepEqual(parseSetting('panel.style', 'robot'), { ok: false, error: 'invalid' })
  assert.deepEqual(resolveSetting('panel.style', 'CAPSULE', undefined), { value: 'cat', source: 'env' })
  assert.deepEqual(resolveSetting('panel.style', undefined, 'capsule'), { value: 'cat', source: 'saved' })
  assert.deepEqual(resolveSetting('panel.style', undefined, undefined, 'capsule'), { value: 'cat', source: 'project' })
  assert.deepEqual(resolveSetting('panel.style', undefined, undefined), { value: 'cat', source: 'default' })
  assert.doesNotMatch(SETTINGS['panel.style'].what, /capsule/)
})

// The Desktop settings panel's own values (user, 2026-12-01): read on a Desktop drawing only, below the environment
// and the project file, above the shared value.
test('desktopKey: the panel keys (panel.style, panel.perf, show.*, mascot.*) and nothing session-wide', () => {
  for (const key of ['panel.style', 'panel.perf', 'show.guard', 'show.ctx', 'show.limits', 'show.saver', 'mascot.on', 'mascot.size', 'mascot.dir']) assert.equal(desktopKey(key), true, key)
  for (const key of ['show.folder', 'show.branch', 'show.five', 'show.week', 'show.tokens', 'show.model', 'show.effort', 'line.look', 'line.order']) assert.equal(desktopKey(key), true, key)
  for (const key of ['saver.ask', 'saver.five', 'compact.ask', 'panel.click', 'ui.statusline', 'notify.agent']) assert.equal(desktopKey(key), false, key)
  assert.deepEqual(DESKTOP_KEYS, SETTING_KEYS.filter(desktopKey))
})

test('resolveSetting with a Desktop value: env > project > desktop > saved > default; a bad or reset one is skipped', () => {
  assert.deepEqual(resolveSetting('show.ctx', undefined, 'on', undefined, 'off'), { value: 'off', source: 'desktop' })
  assert.deepEqual(resolveSetting('show.ctx', undefined, 'on', 'on', 'off'), { value: 'on', source: 'project' })
  assert.deepEqual(resolveSetting('panel.style', 'cat', undefined, undefined, 'text'), { value: 'cat', source: 'env' })
  assert.deepEqual(resolveSetting('show.ctx', undefined, 'off', undefined, ''), { value: 'off', source: 'saved' }) // reset leaves ''
  assert.deepEqual(resolveSetting('show.ctx', undefined, undefined, undefined, 'junk'), { value: 'on', source: 'default' })
  assert.deepEqual(resolveSetting('mascot.size', undefined, '40', undefined, '72'), { value: 72, source: 'desktop' })
  // A key that is not the panel's never takes a Desktop value, whatever is passed.
  assert.deepEqual(resolveSetting('saver.ask', undefined, 'on', undefined, 'off'), { value: 'on', source: 'saved' })
  // No Desktop value given (the terminal, VS Code, a phone): exactly as before.
  assert.deepEqual(resolveSetting('show.ctx', undefined, 'off', undefined), { value: 'off', source: 'saved' })
})

test('line.look and line.order: the status line\'s look and part order, Desktop only, no environment variable', () => {
  assert.deepEqual(parseSetting('line.look', ' Chips '), { ok: true, value: 'pills' }) // the old name of the bordered look
  for (const look of ['dots', 'tags', 'bracket', 'blocks', 'accent', 'underline', 'pills']) assert.deepEqual(parseSetting('line.look', look), { ok: true, value: look })
  assert.equal(parseSetting('line.look', 'neon').ok, false)
  assert.equal(SETTINGS['line.look'].def, 'color')
  assert.deepEqual(parseSetting('line.order', 'ctx, model, bogus'), { ok: true, value: ['ctx', 'model', 'folder', 'branch', 'five', 'week', 'tokens', 'effort'] })
  assert.equal(parseSetting('line.order', 'bogus').ok, false)
  assert.equal(formatSetting('line.order', SETTINGS['line.order'].def), 'folder,branch,five,week,ctx,tokens,model,effort')
  assert.deepEqual(resolveSetting('line.order', undefined, storeText('line.order', ['tokens']), undefined), { value: ['tokens', 'folder', 'branch', 'five', 'week', 'ctx', 'model', 'effort'], source: 'saved' })
  for (const key of ['line.look', 'line.order', 'show.folder', 'show.tokens', 'show.effort']) assert.equal(SETTINGS[key].env, undefined, key)
  for (const p of ['folder', 'branch', 'five', 'week', 'tokens', 'model', 'effort']) assert.deepEqual(parseSetting('show.' + p, 'off'), { ok: true, value: 'off' })
})

test('panel.density: auto and five sizes, auto by default, the environment can set it, and the Desktop panel keeps its own copy', () => {
  assert.equal(SETTINGS['panel.density'].def, 'auto')
  assert.equal(SETTINGS['panel.density'].group, 'band')
  assert.equal(SETTINGS['panel.density'].env, 'CREW_CHIEF_PANEL_DENSITY')
  for (const v of ['auto', 'spacious', 'comfortable', 'normal', 'compact', 'mini']) {
    const parsed = parseSetting('panel.density', v)
    assert.equal(parsed.ok, true)
    assert.equal(resolveSetting('panel.density', undefined, storeText('panel.density', parsed.value)).value, v)
  }
  assert.equal(parseSetting('panel.density', 'huge').ok, false)
  assert.equal(desktopKey('panel.density'), true)
  assert.ok(DESKTOP_KEYS.includes('panel.density'))
})

test('line.perfbutton (off by default) and each part colour (line.part.<part>.hue) are Desktop keys', () => {
  assert.equal(SETTINGS['line.perfbutton'].def, 'off')
  assert.ok(DESKTOP_KEYS.includes('line.perfbutton'))
  for (const p of ['folder', 'branch', 'limits', 'ctx', 'tokens', 'model', 'effort']) {
    const key = `line.part.${p}.hue`
    assert.equal(SETTINGS[key].def, 'auto')
    assert.ok(DESKTOP_KEYS.includes(key))
    assert.equal(parseSetting(key, 'teal').value, 'teal')
    assert.equal(parseSetting(key, '#0A0B0C').value, '#0a0b0c')
    assert.equal(parseSetting(key, '#0a0b0').ok, false)
  }
  assert.deepEqual(parseSetting('line.part.ctx.color', 'fixed'), { ok: true, value: 'fixed' }) // the context's mode stays
})

test('line.limits and its options: the limits\' style and the pictures\' shape, Desktop only, no environment variable, defaults', () => {
  const defs = { 'line.limits': 'text', 'line.limits.size': 'medium', 'line.limits.windows': 'both', 'line.limits.color': 'threshold', 'line.limits.cap': 'round', 'line.limits.pace': 'off', 'line.limits.numbers': 'on', 'line.limits.reset': 'off', 'line.limits.mode': 'used', 'line.limits.warn': 50, 'line.limits.crit': 80 }
  for (const [key, def] of Object.entries(defs)) {
    assert.equal(SETTINGS[key].def, def, key)
    assert.equal(SETTINGS[key].env, undefined, key)
    assert.equal(desktopKey(key), true, key)
    assert.ok(DESKTOP_KEYS.includes(key), key)
  }
  for (const style of ['text', 'ring', 'ring-text', 'bar', 'pillbar', 'blocks', 'battery', 'dots', 'pace', 'gauge', 'hairlines', 'number']) assert.deepEqual(parseSetting('line.limits', style), { ok: true, value: style })
  assert.equal(parseSetting('line.limits', 'donut').ok, false)
  assert.deepEqual(parseSetting('line.limits.size', ' Large '), { ok: true, value: 'large' })
  assert.deepEqual(parseSetting('line.limits.windows', '7d'), { ok: true, value: '7d' })
  assert.deepEqual(parseSetting('line.limits.mode', 'left'), { ok: true, value: 'left' })
  assert.deepEqual(parseSetting('line.limits.warn', '30'), { ok: true, value: 30 })
  assert.equal(parseSetting('line.limits.warn', '100').ok, false)
  assert.equal(parseSetting('line.limits.cap', 'square').ok, false)
  // A Desktop value wins over the shared one on the Desktop only.
  assert.deepEqual(resolveSetting('line.limits', undefined, 'bar', undefined, 'ring'), { value: 'ring', source: 'desktop' })
  assert.deepEqual(resolveSetting('line.limits', undefined, 'bar', undefined, undefined), { value: 'bar', source: 'saved' })
  // Red must start above amber.
  assert.ok(checkSettings({ 'compact.ask': 2, 'compact.arm': 1, 'compact.askpct': 2, 'compact.armpct': 1, 'line.limits.warn': 80, 'line.limits.crit': 60 }).some((p) => p.startsWith('line.limits.crit')))
})
