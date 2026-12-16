import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { TM_DEFAULT_COLOR, TM_GATES, TM_IDLE_POSE_MS, TM_IDLE_STATES, TM_MIN_COLUMNS, TM_MIN_ROWS, TM_QUADS, TM_TICK_FLOOR_MS, tmActivity, tmBase64, tmCell, tmCells, tmDecide, tmFrame, tmIdlePose, tmMode, tmParse, tmPick, tmQuadCell, tmQuadCells, tmSize, tmSized, tmTick, tmToolState, tmWorkState, TM_IMAGE_BOX, TM_LOOKS, tmImageParse, tmImageSized, tmImageTerminal, tmLook, tmPngOk, tmUseImage } from '../hooks/terminal-mascot-logic.mjs'
import { DESKTOP_KEYS, desktopKey, parseSetting, resolveSetting } from '../hooks/config-logic.mjs'
import { mascotRng } from '../hooks/mascot-logic.mjs'
import { imageViolations, rasterViolations } from './helpers/prop-check.mjs'

const DATA = readFileSync(new URL('../data/terminal-mascot.json', import.meta.url), 'utf8')
const words = (b64) => [...new Uint32Array(new Uint8Array(Buffer.from(b64, 'base64')).buffer)]

test('tmBase64: the same as Buffer for every length and byte', () => {
  const rand = mascotRng(7)
  for (let n = 0; n < 64; n++) {
    const bytes = Uint8Array.from({ length: n }, () => Math.floor(rand() * 256))
    assert.equal(tmBase64(bytes), Buffer.from(bytes).toString('base64'), `length ${n}`)
  }
})

test('tmCell: half blocks, the empty pixel in the terminal colour (transparent)', () => {
  assert.deepEqual(tmCell(undefined, undefined), [0x20, TM_DEFAULT_COLOR, TM_DEFAULT_COLOR])
  assert.deepEqual(tmCell(0xdd775b, undefined), [0x2580, 0xdd775b, TM_DEFAULT_COLOR])
  assert.deepEqual(tmCell(undefined, 0xdd775b), [0x2584, 0xdd775b, TM_DEFAULT_COLOR])
  assert.deepEqual(tmCell(0xdd775b, 0x000000), [0x2580, 0xdd775b, 0x000000])
})

test('tmCells: two pixel rows a cell row, little-endian triplets', () => {
  // 2 x 2 pixels -> 2 x 1 cells: left column top colour 0 over colour 1, right column empty over colour 0.
  const cells = tmCells('0.10', 2, 1, [0x112233, 0x445566])
  assert.deepEqual(words(cells), [0x2580, 0x112233, 0x445566, 0x2584, 0x112233, TM_DEFAULT_COLOR])
})

test('the data file: every bundled drawing, 4 rows of 12 cells, the drawings\' own colours, every frame valid RasterProps', () => {
  const data = tmParse(DATA)
  assert.ok(data)
  const svgs = readdirSync(new URL('../assets/mascot/', import.meta.url)).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)).sort()
  assert.deepEqual([...data.states.keys()].sort(), svgs)
  assert.equal(svgs.length, 18)
  assert.equal(data.rows, 4)
  assert.equal(data.columns, 12)
  const raw = JSON.parse(DATA)
  assert.ok(raw.palette.includes('#DD775B') && raw.palette.includes('#000000'), 'the body colour and the ink of the drawings')
  for (const [name, s] of data.states) {
    for (const cells of s.cells) assert.deepEqual(rasterViolations({ key: 'm', columns: data.columns, rows: data.rows, cells }), [], name)
    // Something is drawn in every frame, and the background around the figure stays the terminal's own.
    for (const cells of s.cells) {
      const w = words(cells)
      assert.ok(w.some((x, i) => i % 3 === 0 && x !== 0x20), name)
      assert.ok(w.some((x, i) => i % 3 === 0 && x === 0x20 && w[i + 1] === TM_DEFAULT_COLOR && w[i + 2] === TM_DEFAULT_COLOR), name)
    }
  }
  // The poses move: most states have more than one frame.
  assert.ok([...data.states.values()].filter((s) => s.cells.length > 1).length >= 16)
})

test('tmParse: anything off draws nothing', () => {
  const good = JSON.parse(DATA)
  const bad = (f) => {
    const d = structuredClone(good)
    f(d)
    return tmParse(JSON.stringify(d))
  }
  assert.equal(tmParse('not json'), undefined)
  assert.equal(bad((d) => (d.version = 1)), undefined)
  assert.equal(bad((d) => (d.states.thinking.tickMs = TM_TICK_FLOOR_MS - 1)), undefined)
  assert.equal(bad((d) => delete d.states.thinking.tickMs), undefined)
  assert.equal(bad((d) => (d.columns = 600)), undefined)
  assert.equal(bad((d) => (d.palette[0] = 'red')), undefined)
  assert.equal(bad((d) => (d.states.thinking.frames[0] = d.states.thinking.frames[0].slice(1))), undefined)
  assert.equal(bad((d) => (d.states.thinking.frames[0] = 'z'.repeat(96))), undefined)
  assert.equal(bad((d) => d.states.thinking.ticks.push(99)), undefined)
  // A state outside the allowlist is left out, the rest stays.
  const extra = bad((d) => (d.states.asleep = structuredClone(d.states.thinking)))
  assert.ok(extra && !extra.states.has('asleep') && extra.states.has('thinking'))
})

test('tmFrame and tmPick: the cycle repeats from the turn\'s start; a pick is one of the states', () => {
  const s = { ticks: [0, 0, 1, 2], tickMs: 250 }
  assert.deepEqual([0, 249, 250, 500, 750, 1000, 1250, -5, NaN].map((t) => tmFrame(s, t)), [0, 0, 0, 1, 2, 0, 0, 0, 0])
  // Each state at its own tick.
  assert.deepEqual([0, 99, 100, 200, 300].map((t) => tmFrame({ ticks: [0, 1, 2], tickMs: 100 }, t)), [0, 0, 1, 2, 0])
  const data = tmParse(DATA)
  assert.ok(data.states.has(tmPick(data, mascotRng(1))))
  assert.equal(tmPick(undefined), undefined)
})

test('tmDecide: the terminal alone, with Raster, the mode working or always, the band on and room; never the Desktop', () => {
  const data = { columns: 12, rows: 4 }
  const props = { hasSurvey: false, isWorking: true, isCollapsed: false, bodyColumns: 100, maxRows: 10 }
  const all = { surface: 'terminal', hasRaster: true, setting: 'working', size: 'large', bandOn: true, asking: false, props, data }
  assert.deepEqual(tmDecide(all), { show: true, phase: 'work' })
  assert.deepEqual(tmDecide({ ...all, setting: 'always' }), { show: true, phase: 'work' })
  // The Desktop (and every surface but the terminal) never, even if its table had a Raster.
  for (const setting of ['working', 'always']) {
    for (const surface of ['desktop', 'mobile', 'vscode', undefined]) assert.equal(tmDecide({ ...all, setting, surface }).show, false, String(surface))
    assert.equal(tmDecide({ ...all, setting, hasRaster: false }).show, false)
  }
  for (const setting of ['off', undefined, 'bogus']) assert.equal(tmDecide({ ...all, setting }).why, 'off')
  assert.equal(tmDecide({ ...all, bandOn: false }).why, 'band off')
  assert.equal(tmDecide({ ...all, asking: true }).show, false)
  // No turn: hidden under working, the idle phase under always (and under the old `on`).
  const idle = { ...all, props: { ...props, isWorking: false } }
  assert.equal(tmDecide(idle).why, 'no turn is working')
  assert.deepEqual(tmDecide({ ...idle, setting: 'always' }), { show: true, phase: 'idle' })
  assert.deepEqual(tmDecide({ ...idle, setting: 'on' }), { show: true, phase: 'idle' })
  // Collapsed, a survey, a question, a small terminal: hidden in both phases.
  for (const base of [all, { ...idle, setting: 'always' }]) {
    assert.equal(tmDecide({ ...base, props: { ...base.props, isCollapsed: true } }).show, false)
    assert.equal(tmDecide({ ...base, props: { ...base.props, hasSurvey: true } }).show, false)
    assert.equal(tmDecide({ ...base, asking: true }).show, false)
    assert.equal(tmDecide({ ...base, data: undefined }).why, 'no frames')
    assert.equal(tmDecide({ ...base, props: { ...base.props, bodyColumns: TM_MIN_COLUMNS } }).show, true)
    assert.equal(tmDecide({ ...base, props: { ...base.props, bodyColumns: TM_MIN_COLUMNS - 1 } }).why, 'terminal too small')
    assert.equal(tmDecide({ ...base, props: { ...base.props, maxRows: TM_MIN_ROWS } }).show, true)
    assert.equal(tmDecide({ ...base, props: { ...base.props, maxRows: TM_MIN_ROWS - 1 } }).why, 'terminal too small')
  }
})

test('tmMode and the setting: off | working | always, the old on reads as always, default off', () => {
  assert.deepEqual(['off', 'working', 'always', ' Always ', 'on', 'true', 'yes', 'false', 'no', 'maybe', '', undefined].map(tmMode), ['off', 'working', 'always', 'always', 'always', 'always', 'always', 'off', 'off', undefined, undefined, undefined])
  assert.deepEqual(parseSetting('mascot.terminal', 'working'), { ok: true, value: 'working' })
  assert.equal(parseSetting('mascot.terminal', 'sometimes').ok, false)
  assert.deepEqual(resolveSetting('mascot.terminal', undefined, undefined, undefined, undefined), { value: 'off', source: 'default' })
  // A value saved before `always` existed.
  assert.deepEqual(resolveSetting('mascot.terminal', undefined, 'on', undefined, undefined), { value: 'always', source: 'saved' })
})

test('each pose plays at its drawing\'s own speed: its tick from the SVG\'s own steps, a cycle as long as the drawing\'s, 80 ms at least', () => {
  const data = tmParse(DATA)
  for (const [name, s] of data.states) {
    const svg = readFileSync(new URL(`../assets/mascot/${name}.svg`, import.meta.url), 'utf8')
    const native = Number(/animation:\s*[\w-]+\s+calc\(([\d.]+)s/.exec(svg)[1]) * 1000
    const cycle = s.ticks.length * s.tickMs
    assert.ok(s.tickMs >= TM_TICK_FLOOR_MS && s.tickMs <= 2000, name)
    assert.equal(tmTick(s), s.tickMs, name)
    // A pose whose steps are all longer than the floor plays its cycle in the drawing's own time (within 5 %); one
    // with shorter steps (walking) cannot go faster than a step a tick, never slower than that.
    if (s.tickMs > TM_TICK_FLOOR_MS) assert.ok(Math.abs(cycle - native) <= 0.05 * native, `${name}: ${cycle} ms, the drawing ${native} ms`)
    else assert.ok(cycle >= 0.95 * native && cycle <= native + s.ticks.length * TM_TICK_FLOOR_MS, `${name}: ${cycle} ms, the drawing ${native} ms`)
  }
  // Values from the drawings: thinking steps every 800 ms, greeting 200, walking (17 ms steps) at the floor.
  assert.equal(data.states.get('thinking').tickMs, 800)
  assert.equal(data.states.get('greeting').tickMs, 200)
  assert.equal(data.states.get('walking').tickMs, TM_TICK_FLOOR_MS)
  // The small size plays the same ticks.
  for (const [name, s] of data.small.states) assert.equal(s.tickMs, data.states.get(name).tickMs, name)
  assert.equal(tmTick({ tickMs: 10 }), TM_TICK_FLOOR_MS)
  assert.equal(tmTick(undefined), 2000)
})

test('tmIdlePose: greeting and walking take turns every few seconds, plain then -fluid, each at its own speed (no idle slowdown)', () => {
  const data = tmParse(DATA)
  const order = [0, 1, 2, 3, 4, 5].map((i) => tmIdlePose(data, i * TM_IDLE_POSE_MS + 10).state)
  assert.deepEqual(order, ['greeting', 'walking', 'greeting-fluid', 'walking-fluid', 'greeting', 'walking'])
  assert.ok(TM_IDLE_POSE_MS >= 3000 && TM_IDLE_POSE_MS <= 10000)
  // Never a working pose while idle.
  for (let t = 0; t < 4 * TM_IDLE_POSE_MS; t += 500) assert.ok(TM_IDLE_STATES.includes(tmIdlePose(data, t).state))
  // The frame moves at the drawing's own tick (greeting: 200 ms), as while working.
  const s = data.states.get('greeting')
  for (let k = 0; k < 20; k++) assert.equal(tmIdlePose(data, k * s.tickMs + s.tickMs - 1).frame, s.ticks[k % s.ticks.length])
  const w = data.states.get('walking')
  for (let k = 0; k < 20; k++) assert.equal(tmIdlePose(data, TM_IDLE_POSE_MS + k * w.tickMs + 1).frame, w.ticks[k % w.ticks.length])
  // Data with no idle drawing: no pose; with only one: that one.
  assert.equal(tmIdlePose({ states: new Map([['thinking', s]]) }, 0), undefined)
  assert.equal(tmIdlePose({ states: new Map([['walking', s]]) }, 3 * TM_IDLE_POSE_MS).state, 'walking')
})

test('tmToolState and tmWorkState: the pose from what the turn does now; subagents -> directing-helpers; thinking otherwise', () => {
  assert.equal(tmToolState(undefined), 'thinking')
  assert.equal(tmToolState('Read'), 'reading')
  assert.equal(tmToolState('WebFetch'), 'reading')
  assert.equal(tmToolState('Grep'), 'searching')
  assert.equal(tmToolState('Edit'), 'writing')
  assert.equal(tmToolState('Write'), 'writing')
  assert.equal(tmToolState('Agent'), 'directing-helpers')
  assert.equal(tmToolState('mcp__github__get_issue'), 'using-tool')
  assert.equal(tmToolState('Bash', 'ls -la'), 'running-commands')
  assert.equal(tmToolState('Bash', 'git status'), 'running-commands')
  for (const cmd of ['npm test', 'npm run test -- --watch', 'pytest -q', 'node --test tests/a.test.mjs', 'go test ./...', 'cargo test', 'claude plugin test', 'python3 tests/test_guard.py', 'cd x && npx vitest run'])
    assert.equal(tmToolState('Bash', cmd), 'testing', cmd)
  for (const cmd of ['cat latest.txt', 'git commit -m "add tests"', 'ls tests/'])
    assert.equal(tmToolState('Bash', cmd), 'running-commands', cmd)
  const data = tmParse(DATA)
  const w = (o) => tmWorkState(data, o)
  assert.equal(w({}), 'thinking')
  assert.equal(w({ fluid: true }), 'thinking-fluid')
  assert.equal(w({ activity: { tool: 'Read' } }), 'reading')
  assert.equal(w({ activity: { tool: 'Glob' } }), 'reading') // no searching drawing in the bundle: reading stands in
  assert.equal(w({ activity: { tool: 'Edit' }, fluid: true }), 'writing-fluid')
  assert.equal(w({ activity: { tool: 'Bash', command: 'npm test' } }), 'testing')
  assert.equal(w({ activity: { tool: 'Bash', command: 'make' } }), 'running-commands')
  assert.equal(w({ activity: { tool: 'TodoWrite' } }), 'using-tool')
  assert.equal(w({ activity: { tool: 'Read' }, helpers: 2 }), 'directing-helpers')
  // A pose missing from the data falls back to thinking; nothing at all -> undefined.
  const only = { states: new Map([['thinking', data.states.get('thinking')]]) }
  assert.equal(tmWorkState(only, { activity: { tool: 'Edit' }, fluid: true }), 'thinking')
  assert.equal(tmWorkState(undefined, {}), undefined)
})

test('tmActivity: the latest running call, else the last one for a moment after it ended, else nothing', () => {
  const a = { tool: 'Read' }
  const b = { tool: 'Edit' }
  assert.equal(tmActivity([a, b], undefined, 0, 1500), b)
  const last = { tool: 'Bash', command: 'ls', at: 1000 }
  assert.equal(tmActivity([], last, 2000, 1500), last)
  assert.equal(tmActivity([], last, 2600, 1500), undefined)
  assert.equal(tmActivity([], undefined, 0, 1500), undefined)
})

test('tmIdleState: the idle rotation for a Map or a list of names (the Desktop mascot uses it too)', async () => {
  const { tmIdleState } = await import('../hooks/terminal-mascot-logic.mjs')
  const all = ['thinking', ...TM_IDLE_STATES]
  assert.equal(tmIdleState(all, 0), TM_IDLE_STATES[0])
  assert.equal(tmIdleState(all, TM_IDLE_POSE_MS), TM_IDLE_STATES[1])
  assert.equal(tmIdleState(new Map(all.map((s) => [s, {}])), TM_IDLE_POSE_MS * TM_IDLE_STATES.length), TM_IDLE_STATES[0]) // round again
  assert.equal(tmIdleState(['walking', 'thinking'], 0), 'walking') // only those there
  assert.equal(tmIdleState(['walking', 'greeting'], TM_IDLE_POSE_MS), 'walking')
  assert.equal(tmIdleState(['thinking'], 0), undefined)
  assert.equal(tmIdleState(undefined, 0), undefined)
  assert.equal(tmIdleState(all, NaN), TM_IDLE_STATES[0])
})

// ---- the small size: quadrant blocks ----------------------------------------------------------------------------------
const O = 0xdd775b // the body
const K = 0x000000 // ink
const T = undefined // transparent
const q1 = (a, b, c, d) => tmQuadCell([[a], [b], [c], [d]])

test('tmQuadCell: all 16 patterns of one colour on transparent, the glyph of each mask, the background the terminal\'s', () => {
  const glyphs = [...' ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█'].map((c) => c.codePointAt(0))
  assert.deepEqual(TM_QUADS, glyphs)
  for (let m = 0; m < 16; m++) {
    const at = (k) => ((m >> k) & 1 ? O : T)
    const cell = q1(at(0), at(1), at(2), at(3))
    if (m === 0) assert.deepEqual(cell, [0x20, TM_DEFAULT_COLOR, TM_DEFAULT_COLOR])
    else assert.deepEqual(cell, [glyphs[m], O, TM_DEFAULT_COLOR], `mask ${m}`)
    // Each is a valid Raster cell.
    const b64 = Buffer.from(new Uint8Array(Uint32Array.of(...cell).buffer)).toString('base64')
    assert.deepEqual(rasterViolations({ key: 'q', columns: 1, rows: 1, cells: b64 }), [], `mask ${m}`)
  }
})

test('tmQuadCell: two colours, the darker in front; the eye kept beside the body; transparency kept over colour; the nearest pair of three', () => {
  // Ink and body: the ink is the foreground, the body the background.
  assert.deepEqual(q1(K, O, O, O), [0x2598, K, O])
  assert.deepEqual(q1(O, O, O, K), [0x2597, K, O])
  // A quarter is a column of two pixels: an eye pixel over a body pixel is drawn as the eye (the darker wins the tie).
  assert.deepEqual(tmQuadCell([[K, O], [O, O], [O, O], [O, O]]), [0x2598, K, O])
  // The body beside a hole in one quarter: filled in the body's colour (the head's top edge stays drawn).
  assert.deepEqual(tmQuadCell([[T, O], [T, O], [O, O], [O, O]]), [0x2588, O, TM_DEFAULT_COLOR])
  // Three colours: transparent, body and a second light colour: the silhouette stays exact, the light colour takes
  // the body's.
  const Y = 0xd9a441
  assert.deepEqual(q1(T, O, Y, O), [0x259f, O, TM_DEFAULT_COLOR])
  // An eye at the edge of the head (walking): the eye is kept even though one quarter of outline is filled.
  assert.deepEqual(tmQuadCell([[O, K], [T, T], [O, O], [O, O]]), [0x2598, K, O])
})

test('tmQuadCells: 2 x 4 pixels a cell, row-major, an odd edge padded with transparent', () => {
  // 4 x 4 pixels -> 2 x 1 cells (rows = 2 half-block rows): left cell orange over the top half, right cell empty.
  const cells = tmQuadCells('00..' + '00..' + '....' + '....', 4, 2, [O])
  assert.deepEqual(words(cells), [0x2580, O, TM_DEFAULT_COLOR, 0x20, TM_DEFAULT_COLOR, TM_DEFAULT_COLOR])
  // 3 pixels wide: the second cell's right column is past the edge.
  assert.deepEqual(words(tmQuadCells('000000000000', 3, 2, [O])), [0x2588, O, TM_DEFAULT_COLOR, 0x258c, O, TM_DEFAULT_COLOR])
})

test('the small size: every pose 6 x 2 valid cells, its eyes kept, and the poses move (consecutive frames differ)', () => {
  const data = tmParse(DATA)
  const small = tmSized(data, 'small')
  assert.equal(tmSized(data, 'large'), data)
  assert.equal(small.columns, 6)
  assert.equal(small.rows, 2)
  assert.deepEqual([...small.states.keys()], [...data.states.keys()])
  const raw = JSON.parse(DATA)
  for (const [name, s] of small.states) {
    assert.equal(s.cells.length, data.states.get(name).cells.length)
    for (const cells of s.cells) {
      assert.deepEqual(rasterViolations({ key: 'm', columns: 6, rows: 2, cells }), [], name)
      const w = words(cells)
      for (let i = 0; i < w.length; i += 3) assert.ok(TM_QUADS.includes(w[i]), `${name}: ${w[i].toString(16)}`)
    }
    // Every ink pixel of the frame (the eyes, the props' lines) is still ink in its quarter.
    raw.states[name].frames.forEach((f, k) => {
      const w = words(s.cells[k])
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 12; x++) {
          if (raw.palette[Number.parseInt(f[y * 12 + x], 36)] !== '#000000' || f[y * 12 + x] === '.') continue
          const i = ((y >> 2) * 6 + (x >> 1)) * 3
          const bit = 1 << (((y >> 1) & 1) * 2 + (x & 1))
          const lit = (TM_QUADS.indexOf(w[i]) & bit) !== 0
          assert.equal(lit ? w[i + 1] : w[i + 2], K, `${name} frame ${k}: ink at ${x},${y}`)
        }
      }
    })
    // It moves: at least two different pictures over its cycle.
    assert.ok(new Set(s.ticks.map((i) => s.cells[i])).size >= 2, name)
  }
  // The plain poses (the idle ones and every working one) change picture at every step of their cycle.
  for (const name of ['greeting', 'walking', 'thinking', 'reading', 'running-commands', 'testing', 'directing-helpers', 'greeting-fluid', 'walking-fluid']) {
    const s = small.states.get(name)
    for (let k = 0; k < s.ticks.length; k++) {
      const a = s.ticks[k]
      const b = s.ticks[(k + 1) % s.ticks.length]
      if (a !== b) assert.notEqual(s.cells[a], s.cells[b], `${name}: step ${k}`)
    }
  }
})

test('mascot.terminal.size: small (the default) or large, shared by every surface (never a Desktop panel copy)', () => {
  assert.deepEqual(['small', 'large', ' Large ', 'medium', '', undefined].map(tmSize), ['small', 'large', 'large', undefined, undefined, undefined])
  assert.deepEqual(resolveSetting('mascot.terminal.size', undefined, undefined, undefined, undefined), { value: 'small', source: 'default' })
  assert.deepEqual(parseSetting('mascot.terminal.size', 'large'), { ok: true, value: 'large' })
  assert.equal(parseSetting('mascot.terminal.size', 'huge').ok, false)
  assert.equal(desktopKey('mascot.terminal.size'), false)
  assert.ok(!DESKTOP_KEYS.includes('mascot.terminal.size'))
  // A Desktop panel value is never read for it.
  assert.deepEqual(resolveSetting('mascot.terminal.size', undefined, 'large', undefined, 'small'), { value: 'large', source: 'saved' })
})

test('tmDecide at the small size (the default): 73 cells and 2 rows are enough', () => {
  const props = { hasSurvey: false, isWorking: true, isCollapsed: false, bodyColumns: 73, maxRows: 2 }
  const base = { surface: 'terminal', hasRaster: true, setting: 'always', bandOn: true, asking: false, props, data: { columns: 6, rows: 2 } }
  assert.equal(TM_GATES.small.columns, 73)
  assert.deepEqual(tmDecide(base), { show: true, phase: 'work' })
  assert.deepEqual(tmDecide({ ...base, size: 'small' }), { show: true, phase: 'work' })
  assert.equal(tmDecide({ ...base, props: { ...props, bodyColumns: 72 } }).why, 'terminal too small')
  assert.equal(tmDecide({ ...base, props: { ...props, maxRows: 1 } }).why, 'terminal too small')
  // The band's text keeps TM_MIN_TEXT cells beside it.
  assert.equal(73 - 6 - 1, 66)
  // The large size keeps its own gates.
  assert.equal(tmDecide({ ...base, size: 'large', data: { columns: 12, rows: 4 } }).why, 'terminal too small')
})

// ---- image mode (mascot.terminal.look) ------------------------------------------------------------------------------
const IMG_TEXT = readFileSync(new URL('../data/terminal-mascot-image.json', import.meta.url), 'utf8')

test('mascot.terminal.look: auto (the default), image or blocks, shared by every surface (never a Desktop panel copy)', () => {
  assert.deepEqual(TM_LOOKS, ['auto', 'image', 'blocks'])
  assert.equal(tmLook(' Image '), 'image')
  assert.equal(tmLook('pictures'), undefined)
  assert.deepEqual(resolveSetting('mascot.terminal.look', undefined, undefined, undefined, undefined), { value: 'auto', source: 'default' })
  assert.deepEqual(parseSetting('mascot.terminal.look', 'blocks'), { ok: true, value: 'blocks' })
  assert.equal(parseSetting('mascot.terminal.look', 'sixel').ok, false)
  assert.equal(desktopKey('mascot.terminal.look'), false)
  assert.ok(!DESKTOP_KEYS.includes('mascot.terminal.look'))
})

test('tmImageTerminal: kitty, Ghostty and iTerm2 3.5+ draw pictures; tmux, screen and every other named terminal do not; nothing named is unknown', () => {
  const yes = [
    { termProgram: 'ghostty' },
    { term: 'xterm-ghostty' },
    { term: 'xterm-kitty' },
    { kitty: '3', term: 'xterm-256color' },
    { termProgram: 'kitty' },
    { termProgram: 'iTerm.app', termVersion: '3.5.0' },
    { termProgram: 'iTerm.app', termVersion: '3.5.0beta3' },
    { termProgram: 'iTerm.app', termVersion: '3.10.1' },
    { termProgram: 'iTerm.app', termVersion: '4.0' },
  ]
  for (const env of yes) assert.equal(tmImageTerminal(env), 'yes', JSON.stringify(env))
  const no = [
    { termProgram: 'WarpTerminal' },
    { termProgram: 'Apple_Terminal' },
    { termProgram: 'vscode', term: 'xterm-kitty' },
    { termProgram: 'WezTerm' },
    { termProgram: 'iTerm.app', termVersion: '3.4.23' },
    { termProgram: 'tmux', kitty: '1' },
    { termProgram: 'ghostty', tmux: '/tmp/tmux-501/default,1,0' },
    { term: 'screen-256color' },
    { term: 'tmux-256color', kitty: '1' },
  ]
  for (const env of no) assert.equal(tmImageTerminal(env), 'no', JSON.stringify(env))
  assert.equal(tmImageTerminal({}), 'unknown')
  assert.equal(tmImageTerminal({ term: 'xterm-256color' }), 'unknown')
  assert.equal(tmImageTerminal({ termProgram: 'iTerm.app' }), 'unknown')
})

test('tmUseImage: the Image only on the fullscreen layout of a surface that has it; auto on a known terminal, image also on an unknown one, blocks never', () => {
  const base = { hasImage: true, fullscreen: true, terminal: 'yes' }
  assert.equal(tmUseImage({ ...base, look: 'auto' }), true)
  assert.equal(tmUseImage({ ...base, look: undefined }), true) // unset reads as auto
  assert.equal(tmUseImage({ ...base, look: 'blocks' }), false)
  assert.equal(tmUseImage({ ...base, look: 'auto', terminal: 'unknown' }), false)
  assert.equal(tmUseImage({ ...base, look: 'image', terminal: 'unknown' }), true)
  assert.equal(tmUseImage({ ...base, look: 'image', terminal: 'no' }), false)
  assert.equal(tmUseImage({ ...base, look: 'auto', fullscreen: false }), false)
  assert.equal(tmUseImage({ ...base, look: 'image', fullscreen: undefined }), false)
  assert.equal(tmUseImage({ ...base, look: 'auto', hasImage: false }), false)
  assert.equal(tmUseImage({ ...base, look: 'auto', refused: true }), false)
})

test('the pictures file: every pose of the block file, 144 x 96 PNGs (3:2, the size\'s box of 1:2 cells), each a valid Image source; under 150 KB in all', () => {
  const img = tmImageParse(IMG_TEXT)
  const blocks = tmParse(DATA)
  assert.ok(img)
  assert.deepEqual([img.width, img.height], [144, 96])
  assert.deepEqual([...img.states.keys()].sort(), [...blocks.states.keys()].sort())
  assert.ok(IMG_TEXT.length < 150_000, `${IMG_TEXT.length} bytes`)
  for (const size of ['small', 'large']) {
    const d = tmImageSized(img, size)
    assert.deepEqual([d.columns, d.rows], [TM_IMAGE_BOX[size].columns, TM_IMAGE_BOX[size].rows])
    assert.deepEqual([d.columns, d.rows], [tmSized(blocks, size).columns, tmSized(blocks, size).rows]) // the same box as the blocks
    assert.equal(tmImageSized(img, size), d) // made once: a redraw keeps the timer
    assert.equal(d.image, true)
  }
  assert.equal(tmImageSized(img, 'huge'), tmImageSized(img, 'small'))
  for (const [name, s] of img.states) {
    assert.ok(s.ticks.every((i) => i >= 0 && i < s.sources.length), name)
    assert.ok(s.tickMs >= TM_TICK_FLOOR_MS, name)
    for (const source of s.sources) {
      assert.deepEqual(imageViolations({ key: 'crew-mascot', columns: 6, rows: 2, alt: 'mascot', source }), [], name)
      const head = Buffer.from(source.png, 'base64')
      assert.deepEqual([head.readUInt32BE(16), head.readUInt32BE(20), head[24], head[25]], [144, 96, 8, 3], name) // 8-bit indexed
    }
  }
  // More steps of the motion than the 12 x 8 frames keep (where those merge steps that look the same once shrunk).
  const steps = (d) => [...d.states.values()].reduce((n, s) => n + (s.sources ?? s.cells).length, 0)
  assert.ok(steps(img) > steps(blocks), `${steps(img)} pictures, ${steps(blocks)} block frames`)
})

test('tmImageParse: a malformed file or frame is refused (the blocks are drawn then)', () => {
  const good = JSON.parse(IMG_TEXT)
  const bad = (f) => {
    const d = structuredClone(good)
    f(d)
    return tmImageParse(JSON.stringify(d))
  }
  assert.ok(tmImageParse(IMG_TEXT))
  assert.equal(tmImageParse('{'), undefined)
  assert.equal(bad((d) => (d.version = 2)), undefined)
  assert.equal(bad((d) => (d.width = 0)), undefined)
  assert.equal(bad((d) => (d.states.thinking.frames[0] = 'R0lGODlh')), undefined)
  assert.equal(bad((d) => (d.states.thinking.ticks = [99])), undefined)
  assert.equal(bad((d) => (d.states.thinking.tickMs = 5)), undefined)
  assert.equal(bad((d) => (d.states = {})), undefined)
  assert.equal(tmPngOk('iVBORw0KGgo' + 'A'.repeat(9)), false) // a signature without an IHDR
  assert.equal(tmPngOk(good.states.thinking.frames[0]), true)
})
