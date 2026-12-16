import { expect, mock, test } from 'claude-code/testing'
import { imageViolations, propViolations, rasterViolations } from './helpers/prop-check.mjs'
import { ENGINE_PROPS } from './helpers/engine-props.mjs'
import { TM_IDLE_POSE_MS, tmImageParse, tmParse } from '../hooks/terminal-mascot-logic.mjs'

// The mascot in the terminal (mascot.terminal, hooks/src/terminal-mascot.js): a Raster beside the band while a turn
// works, moved by $.ui.blit; never on the Desktop (which has no Raster: one there would refuse the whole band).

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const NOW = Date.parse('2026-12-02T20:00:00Z')

// A small data file in the shape tools/build_terminal_mascot.py writes (12 x 8 pixels; an orange body, a black pixel that moves): the first frames take turns
// in the old tests; each pose of POSES has two frames of its own (one pixel moves), so a blit's cells
// tell which pose it is.
const W = 12
const frameA = '.'.repeat(W * 2) + ('..' + '0'.repeat(8) + '..').repeat(4) + ('..' + '1'.repeat(8) + '..').repeat(2)
const POSES = ['thinking', 'reading', 'writing', 'testing', 'running-commands', 'using-tool', 'directing-helpers', 'greeting', 'walking']
// Pose frame n: one pixel in the top row (n < 12) or the bottom row (n >= 12) of empty rows around the body, so every
// frame is a picture of its own at both sizes (a quadrant cell's quarter is two pixels tall: rows 0 and 1 would fold).
const frameOf = (n: number) => {
  const px = '.'.repeat(W * 8).split('')
  for (let y = 2; y < 6; y++) for (let x = 2; x < 10; x++) px[y * W + x] = '0'
  px[n < W ? n : 7 * W + (n - W)] = '1'
  return px.join('')
}
const STATES: Record<string, unknown> = {}
// Every pose steps every 250 ms but greeting, every 500 ms (each plays at its own speed, working or idle).
POSES.forEach((name, j) => (STATES[name] = { frames: [frameOf(2 * j), frameOf(2 * j + 1)], ticks: [0, 1], tickMs: name === 'greeting' ? 500 : 250 }))
STATES.thinking = { frames: [frameA, frameOf(23)], ticks: [0, 1], tickMs: 250 }
const DATA = JSON.stringify({ version: 2, columns: W, rows: 4, palette: ['#DD775B', '#000000'], states: STATES })
const PARSED: any = tmParse(DATA)
// The pose a blit (or a Raster) shows, by its cells (either size).
const poseOf = (cells: string) => [...PARSED.states, ...PARSED.small.states].find(([, s]: any) => s.cells.includes(cells))?.[0]

// The pictures file in the shape the build step writes (data/terminal-mascot-image.json): every pose of DATA with
// two frames, each a PNG signature, the IHDR of a 1 x 1 picture (the engine refuses a PNG without one) and two bytes
// naming the pose and the frame, at the same speeds.
const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes))
const IHDR = [0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 3, 0, 0, 0, 0, 0, 0, 0]
const pngOf = (j: number, f: number) => b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...IHDR, j, f])
const IMG_STATES: Record<string, unknown> = {}
Object.keys(STATES).forEach((name, j) => (IMG_STATES[name] = { frames: [pngOf(j, 0), pngOf(j, 1)], ticks: [0, 1], tickMs: (STATES[name] as any).tickMs }))
const IMG_DATA = JSON.stringify({ version: 1, width: 144, height: 96, states: IMG_STATES })
const IMG: any = tmImageParse(IMG_DATA)
const poseOfImage = (png: string) => [...IMG.states].find(([, s]: any) => s.sources.some((x: any) => x.png === png))?.[0]

function harness(on: any, store: Record<string, unknown> = {}, opts: { emptyBand?: boolean; env?: Record<string, string>; noImageFile?: boolean; imageData?: string } = {}) {
  const state: any = { stored: { ...store }, blits: [] as any[], reads: [] as string[], mounted: true, agents: [] as any[], gate: undefined, imageDeny: undefined }
  mock.env(on, { CREW_CHIEF_HANDOFF_OFFER: 'off', CREW_CHIEF_SAVER: 'off', CREW_CHIEF_COMPACT: 'off', CREW_CHIEF_ADVISOR_OFFER: 'off', CREW_CHIEF_GUARD: 'off', CREW_CHIEF_ROW: 'off', CREW_CHIEF_ROW_MOD: 'off', CREW_CHIEF_UI: 'on', ...(opts.env ?? {}) })
  state.clock = mock.clock(on, { now: NOW })
  on('store.get', ($: any, e: any) => ({ value: state.stored[e.key] }))
  on('store.set', ($: any, e: any) => {
    state.stored[e.key] = e.value
    return { value: undefined }
  })
  on('session.usage', () => ({ value: { startedAt: NOW - 1000, context: { window: 1_000_000, tokens: 100_000, percent: 10 }, rateLimits: [] } }))
  on('session.measure', ($: any, e: any) => ({ changed: e.changed }))
  on('session.surfaces', () => ({ value: ['terminal', 'desktop'] }))
  on('agent.list', () => ({ value: state.agents }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('settings.read', () => ({ value: { advisorModel: 'opus' } }))
  on('command.register', () => ({ value: undefined }))
  on('command.list', () => ({ value: [] }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.render', ($: any, e: any) => {
    const { Box, Text } = $.ui.resolve(e)
    // The engine's own band under ours: a line of text, or (emptyBand) nothing to show.
    if (e.component === 'AbovePrompt') return opts.emptyBand ? Box({ children: [] }) : Box({ children: [Text({ children: ['engine band'] })] })
    return Text({ children: ['engine ' + e.component] })
  })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  on('fs.read', ($: any, e: any) => {
    state.reads.push(e.path)
    if (String(e.path).endsWith('/data/terminal-mascot.json')) return { value: DATA }
    if (String(e.path).endsWith('/data/terminal-mascot-image.json') && !opts.noImageFile) return { value: opts.imageData ?? IMG_DATA }
    return { deny: 'ENOENT: no such file' }
  })
  // The surface's side of a blit: taken while our Raster is mounted, refused once it is not (as the engine does).
  on('ui.blit', ($: any, e: any) => {
    state.blits.push(e)
    if (e.source && state.imageDeny) return { value: { deny: state.imageDeny } }
    return { value: state.mounted ? {} : { deny: 'not mounted' } }
  })
  // A call waits on `gate` while one is set: it is still running.
  on('tool.call', async () => {
    if (state.gate) await state.gate
    return { result: 'ok' }
  })
  on('session.start', () => ({ cwd: '/work' }))
  on('session.end', ($: any, e: any) => ({ sessionId: e.sessionId }))
  on('turn.complete', () => ({ text: '' }))
  on('turn.start', ($: any, e: any) => ({ turnId: e.turnId }))
  return state
}

async function start($: any) {
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
}

const PROPS = { hasSurvey: false, isWorking: true, isCollapsed: false, maxRows: 12, bodyColumns: 100, scroll: { offset: 0, bodyRows: 11 }, view: {} }
const mountOn = ($: any, surface: string, over: Record<string, unknown> = {}, fullscreen = false) =>
  $.ui.mount({ plugin: 'crew-chief', surface, component: 'AbovePrompt', props: { ...PROPS, ...over }, viewport: { columns: 105, rows: 40, isFullscreen: fullscreen } })
const tick = async (s: any, ms: number, step = 250) => {
  for (let t = 0; t < ms; t += step) {
    await s.clock.advance(step)
    await settle()
  }
}
const mineFrom = (s: any, from: number) => s.blits.slice(from).filter((b: any) => b.key === 'crew-mascot')
const rasters = async (ui: any) => await ui.findAll({ type: 'Raster' })
const hasRaster = (tree: unknown) => JSON.stringify(tree).includes('"Raster"')

test('terminal mascot: off by default, no Raster and the data file is not read', async ($, on) => {
  const s = harness(on)
  await start($)
  const ui = await mountOn($, 'terminal')
  expect((await rasters(ui)).length).toBe(0)
  expect(s.reads.filter((p: string) => p.includes('terminal-mascot')).length).toBe(0)
  await ui.unmount()
})

test('terminal mascot: on (the old value, read as always), one valid Raster beside the band during a turn in the terminal, small by default (6 x 2 quadrant cells); the Desktop and the other surfaces never get one', async ($, on) => {
  harness(on, { cfg_mascot_terminal: 'on' })
  await start($)
  const ui = await mountOn($, 'terminal')
  const found = await rasters(ui)
  expect(found.length).toBe(1)
  expect(found[0].key).toBe('crew-mascot')
  expect(found[0].props.columns).toBe(6)
  expect(found[0].props.rows).toBe(2)
  expect(found[0].props.cells).toBe(PARSED.small.states.get('thinking').cells[0])
  expect(rasterViolations(found[0].props)).toEqual([])
  const drawn = await ui.drawn()
  // `engine`: what the band hands on unchanged (the engine's own drawing, here the harness's), not ours to check.
  expect(propViolations(drawn, ENGINE_PROPS).filter((x: string) => !x.startsWith('engine:'))).toEqual([])
  expect(await ui.find({ type: 'Box', key: 'band-tm-body' })).toBeDefined() // the band is still drawn beside it
  await ui.unmount()
  for (const surface of ['desktop', 'vscode', 'mobile']) {
    const other = await mountOn($, surface)
    expect(hasRaster(await other.drawn())).toBe(false)
    expect(await other.find({ type: 'Box', key: 'band-tm' })).toBeUndefined()
    await other.unmount()
  }
})

test('terminal mascot: working, not drawn when no turn works, the band is collapsed, or the terminal is small (small: under 73 cells or 2 rows)', async ($, on) => {
  harness(on, { cfg_mascot_terminal: 'working' })
  await start($)
  for (const over of [{ isWorking: false }, { isCollapsed: true }, { bodyColumns: 72 }, { maxRows: 1 }, { hasSurvey: true }]) {
    const ui = await mountOn($, 'terminal', over)
    expect((await rasters(ui)).length).toBe(0)
    await ui.unmount()
  }
  const ok = await mountOn($, 'terminal', { bodyColumns: 73, maxRows: 2 })
  expect((await rasters(ok)).length).toBe(1)
  await ok.unmount()
})

test('terminal mascot: large, today\'s 12 x 4 half blocks byte for byte, its own gates (80 cells, 8 rows), moved by blits of its size', async ($, on) => {
  const s = harness(on, { cfg_mascot_terminal: 'working', cfg_mascot_terminal_size: 'large' })
  await start($)
  for (const over of [{ bodyColumns: 79 }, { maxRows: 7 }]) {
    const ui = await mountOn($, 'terminal', over)
    expect((await rasters(ui)).length).toBe(0)
    await ui.unmount()
  }
  const ui = await mountOn($, 'terminal', { bodyColumns: 80, maxRows: 8 })
  const found = await rasters(ui)
  expect(found.length).toBe(1)
  expect(found[0].props.columns).toBe(12)
  expect(found[0].props.rows).toBe(4)
  expect(found[0].props.cells).toBe(PARSED.states.get('thinking').cells[0])
  expect(rasterViolations(found[0].props)).toEqual([])
  await tick(s, 1000)
  const mine = mineFrom(s, 0)
  expect(mine.length).toBeGreaterThanOrEqual(3)
  for (const b of mine) {
    expect(b.columns).toBe(12)
    expect(b.rows).toBe(4)
    expect(PARSED.states.get('thinking').cells.includes(b.cells)).toBe(true)
  }
  await ui.unmount()
})

test('terminal mascot: moves by $.ui.blit at 4 frames a second, only when the frame changes; stops once the mascot is gone', async ($, on) => {
  const s = harness(on, { cfg_mascot_terminal: 'working' })
  await start($)
  const ui = await mountOn($, 'terminal')
  const first = (await rasters(ui))[0].props.cells
  for (let i = 0; i < 4; i++) {
    await s.clock.advance(250)
    await settle()
  }
  const mine = s.blits.filter((b: any) => b.key === 'crew-mascot')
  expect(mine.length).toBeGreaterThanOrEqual(3)
  expect(mine.length).toBeLessThanOrEqual(4)
  for (const b of mine) expect(rasterViolations({ key: b.key, columns: 6, rows: 2, cells: b.cells })).toEqual([])
  expect(mine.some((b: any) => b.cells !== first)).toBe(true)
  expect(new Set(mine.map((b: any) => b.requestId)).size).toBe(1)
  // The turn ends: the next drawing leaves it out and nothing is repainted after.
  await ui.unmount()
  s.mounted = false
  const idle = await mountOn($, 'terminal', { isWorking: false })
  expect((await rasters(idle)).length).toBe(0)
  const n = s.blits.length
  for (let i = 0; i < 8; i++) {
    await s.clock.advance(250)
    await settle()
  }
  expect(s.blits.length).toBe(n)
  await idle.unmount()
})

test('terminal mascot: beside the real band (the demo content), whose content stays inside it; every prop valid', async ($, on) => {
  harness(on, { cfg_mascot_terminal: 'on' })
  await start($)
  await $.command.run({ command: 'crew-ui', args: 'demo on' })
  const ui = await mountOn($, 'terminal')
  expect((await rasters(ui)).length).toBe(1)
  const body = await ui.find({ type: 'Box', key: 'band-tm-body' })
  expect(body).toBeDefined()
  const drawn = await ui.drawn()
  // crew-ui's own band (its demo agents, its status row) is inside the body box beside the mascot.
  expect(JSON.stringify(body)).toContain('deep-reader')
  expect(JSON.stringify(body)).toContain('ctx ')
  expect(propViolations(drawn, ENGINE_PROPS)).toEqual([])
  await ui.unmount()
  await $.command.run({ command: 'crew-ui', args: 'demo off' })
})


test('terminal mascot: always, between turns greeting and walking take turns, each at its own speed (no idle slowdown); drawn alone when the band has nothing else', async ($, on) => {
  const s = harness(on, { cfg_mascot_terminal: 'always' }, { emptyBand: true })
  await start($)
  const ui = await mountOn($, 'terminal', { isWorking: false })
  const found = await rasters(ui)
  expect(found.length).toBe(1)
  expect(poseOf(found[0].props.cells)).toBe('greeting')
  expect(rasterViolations(found[0].props)).toEqual([])
  // `engine`: what the band hands on (here an empty Box under crew-ui's quiet band), not ours to check.
  expect(propViolations(await ui.drawn(), ENGINE_PROPS).filter((x: string) => !x.startsWith('engine:'))).toEqual([])
  expect(await ui.find({ type: 'Text' })).toBeUndefined() // nothing but the mascot shows
  // 4 seconds in quarter steps: greeting's own 500 ms step, so about 8 blits (the old idle rate made 4 at most).
  await tick(s, 4000)
  const first = mineFrom(s, 0)
  expect(first.length).toBeGreaterThanOrEqual(7)
  expect(first.length).toBeLessThanOrEqual(8)
  // Then walking, and never a working pose.
  await tick(s, 2 * TM_IDLE_POSE_MS, 1000)
  const all = mineFrom(s, 0).map((b: any) => poseOf(b.cells))
  expect(all.includes('walking')).toBe(true)
  expect(all.every((p: string) => p === 'greeting' || p === 'walking')).toBe(true)
  await ui.unmount()
})

test('terminal mascot: always, the idle mascot beside the band when the band draws something', async ($, on) => {
  harness(on, { cfg_mascot_terminal: 'always' })
  await start($)
  const ui = await mountOn($, 'terminal', { isWorking: false })
  expect((await rasters(ui)).length).toBe(1)
  // The band's own drawing (here the engine's, handed on as a reference) stays beside it.
  expect(JSON.stringify(await ui.find({ type: 'Box', key: 'band-tm-body' }))).toContain('"type":"engine"')
  await ui.unmount()
})

test('terminal mascot: working, the pose follows the call running now, directing-helpers while subagents run, thinking otherwise', async ($, on) => {
  const s = harness(on, { cfg_mascot_terminal: 'working' })
  await start($)
  const ui = await mountOn($, 'terminal')
  expect(poseOf((await rasters(ui))[0].props.cells)).toBe('thinking')
  const poseNow = async () => {
    const from = s.blits.length
    await tick(s, 750)
    const m = mineFrom(s, from)
    return m.length > 0 ? poseOf(m[m.length - 1].cells) : undefined
  }
  let open: () => void = () => {}
  s.gate = new Promise<void>((resolve) => (open = resolve))
  const edit = $.tool.call({ tool: 'Edit', file_path: '/work/a.txt', old_string: 'a', new_string: 'b' })
  expect(await poseNow()).toBe('writing')
  open()
  s.gate = undefined
  await edit
  await tick(s, 2000) // past the moment a finished call's pose stays
  expect(await poseNow()).toBe('thinking')
  s.gate = new Promise<void>((resolve) => (open = resolve))
  const test1 = $.tool.call({ tool: 'Bash', command: 'npm test' })
  expect(await poseNow()).toBe('testing')
  open()
  s.gate = undefined
  await test1
  await tick(s, 2000)
  s.agents = [{ id: 'a1', description: 'x', type: 't', status: 'running' }]
  await tick(s, 2500)
  expect(await poseNow()).toBe('directing-helpers')
  s.agents = []
  await tick(s, 2500)
  expect(await poseNow()).toBe('thinking')
  // A subagent's own tool call does not move the main mascot.
  s.gate = new Promise<void>((resolve) => (open = resolve))
  const sub = $.tool.call({ tool: 'Read', file_path: '/work/a.txt', agentId: 'a1' })
  expect(await poseNow()).not.toBe('reading')
  open()
  s.gate = undefined
  await sub
  await ui.unmount()
})

test('terminal mascot: one timer at a time, at the pose\'s own tick (it swaps with the pose); off and hidden stop it', async ($, on) => {
  const s = harness(on, { cfg_mascot_terminal: 'always' })
  await start($)
  const work = await mountOn($, 'terminal')
  let from = s.blits.length
  await tick(s, 2000)
  const fast = mineFrom(s, from).length
  expect(fast).toBeGreaterThanOrEqual(7) // 4 a second
  await work.unmount()
  s.mounted = false
  // The turn ends: the idle drawing (greeting, a 500 ms step) swaps the timer for one at that tick (the old one
  // stops, no second timer: two would blit twice as often).
  s.mounted = true
  const idle = await mountOn($, 'terminal', { isWorking: false })
  from = s.blits.length
  await tick(s, 4000)
  const slow = mineFrom(s, from)
  expect(slow.length).toBeLessThanOrEqual(8)
  expect(slow.length).toBeGreaterThanOrEqual(7)
  // Then walking (a 250 ms step): the same timer set again at that tick, 4 blits a second.
  await tick(s, TM_IDLE_POSE_MS - 4000, 250)
  from = s.blits.length
  await tick(s, 2000)
  const walk = mineFrom(s, from)
  expect(walk.every((b: any) => poseOf(b.cells) === 'walking')).toBe(true)
  expect(walk.length).toBeGreaterThanOrEqual(7)
  expect(walk.length).toBeLessThanOrEqual(8)
  expect(new Set(slow.map((b: any) => b.requestId)).size).toBe(1)
  await idle.unmount()
  // Hidden (a small terminal): nothing is repainted.
  const small = await mountOn($, 'terminal', { isWorking: false, bodyColumns: 60 })
  expect((await rasters(small)).length).toBe(0)
  from = s.blits.length
  await tick(s, 3000)
  expect(s.blits.length).toBe(from)
  await small.unmount()
  // Off: no Raster, no timer.
  await $.command.run({ command: 'crew-config', args: 'set mascot.terminal off' })
  const off = await mountOn($, 'terminal', { isWorking: false })
  expect((await rasters(off)).length).toBe(0)
  from = s.blits.length
  await tick(s, 3000)
  expect(s.blits.length).toBe(from)
  await off.unmount()
})

test('terminal mascot: always on the Desktop and the other surfaces never draws a Raster, working or idle', async ($, on) => {
  harness(on, { cfg_mascot_terminal: 'always' })
  await start($)
  for (const surface of ['desktop', 'vscode', 'mobile']) {
    for (const isWorking of [true, false]) {
      const other = await mountOn($, surface, { isWorking })
      expect(hasRaster(await other.drawn())).toBe(false)
      expect(await other.find({ type: 'Box', key: 'band-tm' })).toBeUndefined()
      await other.unmount()
    }
  }
})

test('terminal mascot: turning it off stops a running timer without a new drawing', async ($, on) => {
  const s = harness(on, { cfg_mascot_terminal: 'always' })
  await start($)
  const ui = await mountOn($, 'terminal', { isWorking: false })
  await tick(s, 3000)
  expect(mineFrom(s, 0).length).toBeGreaterThanOrEqual(2)
  await $.command.run({ command: 'crew-config', args: 'set mascot.terminal off' })
  await tick(s, 3000) // at most one tick before the setting is read again
  const from = s.blits.length
  await tick(s, 4000)
  expect(s.blits.length).toBe(from)
  await ui.unmount()
})

// ---- image mode (mascot.terminal.look): the real drawings as an Image where the terminal draws pictures ----------
const images = async (ui: any) => await ui.findAll({ type: 'Image' })
const hasImage = (tree: unknown) => JSON.stringify(tree).includes('"Image"')
const GHOSTTY = { TERM_PROGRAM: 'ghostty', TERM: 'xterm-ghostty' }
const imageReads = (s: any) => s.reads.filter((p: string) => p.endsWith('/terminal-mascot-image.json')).length

test('terminal mascot image: auto in Ghostty under the fullscreen layout, one valid Image (6 x 2, the same box) instead of the Raster, moved by blits of its PNG', async ($, on) => {
  const s = harness(on, { cfg_mascot_terminal: 'working' }, { env: GHOSTTY })
  await start($)
  const ui = await mountOn($, 'terminal', {}, true)
  expect((await rasters(ui)).length).toBe(0)
  const found = await images(ui)
  expect(found.length).toBe(1)
  expect(found[0].key).toBe('crew-mascot')
  expect([found[0].props.columns, found[0].props.rows]).toEqual([6, 2])
  expect(found[0].props.source).toEqual(IMG.states.get('thinking').sources[0])
  expect(imageViolations(found[0].props)).toEqual([])
  expect(propViolations(await ui.drawn(), ENGINE_PROPS).filter((x: string) => !x.startsWith('engine:'))).toEqual([])
  expect(await ui.find({ type: 'Box', key: 'band-tm-body' })).toBeDefined()
  await tick(s, 1000)
  const mine = mineFrom(s, 0)
  expect(mine.length).toBeGreaterThanOrEqual(3)
  expect(mine.length).toBeLessThanOrEqual(4)
  for (const b of mine) {
    expect(b.cells).toBeUndefined()
    expect([b.columns, b.rows]).toEqual([6, 2])
    expect(imageViolations({ key: b.key, columns: b.columns, rows: b.rows, alt: 'x', source: b.source })).toEqual([])
    expect(poseOfImage(b.source.png)).toBe('thinking')
  }
  expect(new Set(mine.map((b: any) => b.source.png)).size).toBe(2)
  await ui.unmount()
})

test('terminal mascot image: large is a 12 x 4 Image; kitty (TERM or KITTY_WINDOW_ID) and iTerm2 3.5 or later draw it too', async ($, on) => {
  harness(on, { cfg_mascot_terminal: 'working', cfg_mascot_terminal_size: 'large' }, { env: { TERM_PROGRAM: 'iTerm.app', TERM_PROGRAM_VERSION: '3.5.0beta3' } })
  await start($)
  const ui = await mountOn($, 'terminal', { bodyColumns: 80, maxRows: 8 }, true)
  const found = await images(ui)
  expect(found.length).toBe(1)
  expect([found[0].props.columns, found[0].props.rows]).toEqual([12, 4])
  expect(imageViolations(found[0].props)).toEqual([])
  await ui.unmount()
})

test('terminal mascot image: kitty by KITTY_WINDOW_ID alone', async ($, on) => {
  harness(on, { cfg_mascot_terminal: 'working' }, { env: { KITTY_WINDOW_ID: '1', TERM: 'xterm-256color' } })
  await start($)
  const ui = await mountOn($, 'terminal', {}, true)
  expect((await images(ui)).length).toBe(1)
  await ui.unmount()
})

for (const [why, env, fullscreen] of [
  ['no terminal named', {}, true],
  ['Warp', { TERM_PROGRAM: 'WarpTerminal' }, true],
  ['Terminal.app', { TERM_PROGRAM: 'Apple_Terminal' }, true],
  ['VS Code', { TERM_PROGRAM: 'vscode' }, true],
  ['iTerm2 3.4', { TERM_PROGRAM: 'iTerm.app', TERM_PROGRAM_VERSION: '3.4.23' }, true],
  ['Ghostty inside tmux', { ...GHOSTTY, TMUX: '/tmp/tmux-501/default,1,0' }, true],
  ['Ghostty on the main screen', GHOSTTY, false],
] as const) {
  test(`terminal mascot image: auto falls back to the block Raster: ${why}; the pictures are not read`, async ($, on) => {
    const s = harness(on, { cfg_mascot_terminal: 'working' }, { env: env as Record<string, string> })
    await start($)
    const ui = await mountOn($, 'terminal', {}, fullscreen as boolean)
    expect(hasImage(await ui.drawn())).toBe(false)
    const found = await rasters(ui)
    expect(found.length).toBe(1)
    expect(rasterViolations(found[0].props)).toEqual([])
    expect(imageReads(s)).toBe(0)
    await ui.unmount()
  })
}

test('terminal mascot image: look image draws it where no terminal is named (ssh), never in Warp; look blocks never; no pictures file, the blocks', async ($, on) => {
  const s = harness(on, { cfg_mascot_terminal: 'working', cfg_mascot_terminal_look: 'image' })
  await start($)
  let ui = await mountOn($, 'terminal', {}, true)
  expect((await images(ui)).length).toBe(1)
  await ui.unmount()
  await $.command.run({ command: 'crew-config', args: 'set mascot.terminal.look blocks' })
  ui = await mountOn($, 'terminal', {}, true)
  expect((await images(ui)).length).toBe(0)
  expect((await rasters(ui)).length).toBe(1)
  await ui.unmount()
  expect(s.stored.cfg_mascot_terminal_look).toBe('blocks')
  expect(s.stored.cfg_mascot_terminal_look_desktop).toBeUndefined()
})

test('terminal mascot image: look image in Warp is the blocks', async ($, on) => {
  harness(on, { cfg_mascot_terminal: 'working', cfg_mascot_terminal_look: 'image' }, { env: { TERM_PROGRAM: 'WarpTerminal' } })
  await start($)
  const ui = await mountOn($, 'terminal', {}, true)
  expect((await images(ui)).length).toBe(0)
  expect((await rasters(ui)).length).toBe(1)
  await ui.unmount()
})

test('terminal mascot image: the pictures file cannot be read, the blocks', async ($, on) => {
  const s = harness(on, { cfg_mascot_terminal: 'working' }, { env: GHOSTTY, noImageFile: true })
  await start($)
  const ui = await mountOn($, 'terminal', {}, true)
  expect((await images(ui)).length).toBe(0)
  expect((await rasters(ui)).length).toBe(1)
  expect(imageReads(s)).toBe(1)
  await ui.unmount()
})

test('terminal mascot image: a blit refused because the terminal draws the alt text, the band drawn again with the blocks, for the rest of the session', async ($, on) => {
  const s = harness(on, { cfg_mascot_terminal: 'working' }, { env: GHOSTTY })
  await start($)
  const ui = await mountOn($, 'terminal', {}, true)
  expect((await images(ui)).length).toBe(1)
  s.imageDeny = 'an Image drawing its alt there'
  await tick(s, 1000)
  // The band is drawn again at once (ui.invalidate): the blocks, moved by blits of cells; no picture is sent again.
  expect((await images(ui)).length).toBe(0)
  expect((await rasters(ui)).length).toBe(1)
  const n = s.blits.length
  await tick(s, 1000)
  const after = s.blits.slice(n)
  expect(after.length).toBeGreaterThanOrEqual(3)
  expect(after.every((b: any) => b.source === undefined && typeof b.cells === 'string')).toBe(true)
  await ui.unmount()
  const again = await mountOn($, 'terminal', {}, true)
  expect((await images(again)).length).toBe(0)
  expect((await rasters(again)).length).toBe(1)
  await again.unmount()
})

test('terminal mascot image: the Desktop and the other surfaces never get an Image or a Raster, look image, fullscreen, working or idle', async ($, on) => {
  harness(on, { cfg_mascot_terminal: 'always', cfg_mascot_terminal_look: 'image' }, { env: GHOSTTY })
  await start($)
  for (const surface of ['desktop', 'vscode', 'mobile']) {
    for (const isWorking of [true, false]) {
      const other = await mountOn($, surface, { isWorking }, true)
      const tree = await other.drawn()
      expect(hasImage(tree)).toBe(false)
      expect(hasRaster(tree)).toBe(false)
      expect(await other.find({ type: 'Box', key: 'band-tm' })).toBeUndefined()
      await other.unmount()
    }
  }
})

// Two real frames of data/terminal-mascot-image.json (thinking, 144 x 96, 8-bit indexed with a transparent index 0, as
// tools/build_terminal_mascot.py writes them): the engine checks a PNG it is handed, and the synthetic ones above are
// not what the build step writes.
const REAL = ['iVBORw0KGgoAAAANSUhEUgAAAJAAAABgCAMAAADFCguTAAAAG1BMVEUAAAAAAAAaTIEzf7c6q3y5QjbZpEHdd1v//fUJbFstAAAAAXRSTlMAQObYZgAAAG9JREFUeNrt1zEOgDAIQFE6ef8bd9QNTaUm+P5IQnhb0wipuKMiICCgS+PswcVkCwgICAioM8jjCgQEBAR0/2odKBUCAQEBAQEBAQF9HBBQe5A/IhAQEBAQ0O9ByXB1CQgICAgICAgICAhoC0jSG01mlMQFbLmsGQAAAABJRU5ErkJggg==', 'iVBORw0KGgoAAAANSUhEUgAAAJAAAABgCAMAAADFCguTAAAAG1BMVEUAAAAAAAAaTIEzf7c6q3y5QjbZpEHdd1v//fUJbFstAAAAAXRSTlMAQObYZgAAAHFJREFUeNrt1rEOABAMQMGa/P8fG40IGpF7o0R6E42QLlfvBgQEFKW3MGf6FhAQEBDQfyCfKxAQEBDQ/FQgICCgvOcQCAgICCh3LVzfWYGAvgMlMoGAgICAgIDeBA0Ody8BAQEBAQEBAQEBAaWAJJ2oAWQpwhRl9EJJAAAAAElFTkSuQmCC']

test('terminal mascot image: the build step\'s real PNGs pass the engine\'s check of the tree, and are blitted', async ($, on) => {
  const real = JSON.stringify({ version: 1, width: 144, height: 96, states: { thinking: { frames: REAL, ticks: [0, 1], tickMs: 250 } } })
  const s = harness(on, { cfg_mascot_terminal: 'working' }, { env: GHOSTTY, imageData: real })
  await start($)
  const ui = await mountOn($, 'terminal', {}, true)
  const found = await images(ui)
  expect(found.length).toBe(1)
  expect(found[0].props.source).toEqual({ png: REAL[0] })
  expect(imageViolations(found[0].props)).toEqual([])
  await tick(s, 1000)
  const mine = mineFrom(s, 0)
  expect(mine.length).toBeGreaterThanOrEqual(3)
  expect(mine.some((b: any) => b.source.png === REAL[1])).toBe(true)
  // Drawn again on the second frame (the engine checks the tree again): still the Image.
  await ui.unmount()
  const again = await mountOn($, 'terminal', {}, true)
  expect((await images(again)).length).toBe(1)
  await again.unmount()
})
