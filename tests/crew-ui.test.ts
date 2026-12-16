import { expect, mock, test } from 'claude-code/testing'

// The crew-ui band (hooks/src/crew-ui.js): drawn above the prompt with $.ui.mount, no terminal.

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const NOW = Date.parse('2026-10-28T20:00:00Z')

type Opts = {
  env?: Record<string, string>
  store?: Record<string, unknown>
  tokens?: number
  window?: number
  rateLimits?: unknown[]
  settings?: Record<string, unknown>
  surfaces?: string[]
  cwd?: string
  branch?: string
  clockNaN?: boolean // the host's clock answers NaN (no mocked clock beneath it, so no timer fires either)
}

function harness(on: any, opts: Opts = {}) {
  const state: any = {
    clock: undefined as any,
    agents: [] as { id: string; type: string; status: string; description: string }[],
    usages: [] as unknown[],
    tokens: opts.tokens ?? 100_000,
    window: opts.window ?? 1_000_000,
    toasts: [] as string[],
    submitted: [] as string[],
    opened: [] as any[], // the panes opened ($.ui.open), and the ids closed since
    closed: [] as string[],
    shownPanes: new Set<string>(),
    // The tests written before 2026-12-02 draw the cards at an explicit normal size and with the ⚡ shown
    // (line.perfbutton on); the defaults (auto, ⚡ hidden) have tests of their own that drop these. Those written
    // before 2026-12-03 draw no ⓘ (line.detail off; click, the default since then, has tests of its own).
    stored: { cfg_panel_density: 'normal', cfg_line_perfbutton: 'on', cfg_line_detail: 'off', ...(opts.store ?? {}) } as Record<string, unknown>,
  }
  mock.env(on, { CREW_CHIEF_HANDOFF_OFFER: 'off', CREW_CHIEF_SAVER: 'off', CREW_CHIEF_COMPACT: 'off', CREW_CHIEF_ADVISOR_OFFER: 'off', CREW_CHIEF_GUARD: 'off', CREW_CHIEF_ROW: 'off', CREW_CHIEF_ROW_MOD: 'off', CREW_CHIEF_UI: 'off', ...(opts.env ?? {}) })
  if (opts.clockNaN) on('clock.now', () => ({ value: NaN }))
  else state.clock = mock.clock(on, { now: NOW })
  on('store.get', ($: any, e: any) => ({ value: state.stored[e.key] }))
  on('store.set', ($: any, e: any) => {
    state.stored[e.key] = e.value
    return { value: undefined }
  })
  on('session.usage', () => ({
    value: {
      startedAt: NOW - 1000,
      context: { window: state.window, tokens: state.tokens, percent: Math.round((state.tokens / state.window) * 100) },
      rateLimits: opts.rateLimits ?? [
        { kind: 'five_hour', percentUsed: 4, resetsAt: '2026-10-29T00:20:00Z' },
        { kind: 'seven_day', percentUsed: 96, resetsAt: '2026-11-03T09:00:00Z' },
      ],
    },
  }))
  on('session.measure', ($: any, e: any) => ({ changed: e.changed }))
  on('session.surfaces', () => ({ value: opts.surfaces ?? ['terminal'] }))
  on('agent.list', () => ({ value: state.agents }))
  on('session.cwd', () => ({ value: opts.cwd ?? '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('settings.read', () => ({ value: { advisorModel: 'opus', ...(opts.settings ?? {}) } }))
  on('command.register', () => ({ value: undefined }))
  on('command.list', () => ({ value: [{ name: 'advisor' }] }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('ui.status', () => ({ value: undefined }))
  // What the engine itself draws in the band when no plugin does.
  on('ui.render', ($: any, e: any) => {
    const { Box, Text } = $.ui.resolve(e)
    if (e.component === 'AbovePrompt') return Box({ children: [Text({ children: ['engine band'] })] })
    return Text({ children: ['engine ' + e.component + ' ' + JSON.stringify(e.props)] }) // echoes the props it was given
  })
  on('ui.toast', ($: any, e: any) => {
    state.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  // The panes (the status line editor): what was opened and closed, as the engine lists them.
  on('ui.panes', () => ({ value: [...state.shownPanes].map((id: string) => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true })) }))
  on('ui.open', ($: any, e: any) => {
    state.opened.push(e)
    state.shownPanes.add(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.close', ($: any, e: any) => {
    state.closed.push(e.id)
    state.shownPanes.delete(e.id)
    return { value: undefined }
  })
  on('process.run', ($: any, e: any) => {
    if (Array.isArray(e.argv) && e.argv.includes('symbolic-ref')) return { value: opts.branch ? { exitCode: 0, stdout: opts.branch + '\n', stderr: '' } : { exitCode: 128, stdout: '', stderr: 'not a git repository' } }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('prompt.submit', ($: any, e: any) => {
    state.submitted.push(e.text)
    return { text: e.text }
  })
  on('tool.call', () => ({ result: 'ok' }))
  on('session.start', () => ({ cwd: '/work' }))
  on('session.end', ($: any, e: any) => ({ sessionId: e.sessionId }))
  on('turn.complete', () => ({ text: '' }))
  on('turn.start', ($: any, e: any) => ({ turnId: e.turnId }))
  on('turn.step', async function* ($: any, e: any) {
    const usage = state.usages.shift() ?? null
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage }
  })
  return state
}

async function start($: any) {
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
}

async function step($: any, s: any, agentId: string, model: string, effort: string) {
  s.usages.push({ model, input_tokens: 400, cache_read_input_tokens: 10_000, cache_creation_input_tokens: 2000, output_tokens: 600 })
  const stream = $.turn.step({ turnId: 't-' + agentId, index: 0, model, effort, messageCount: 1, agentId })
  let piece = await stream.next()
  while (piece.done !== true) piece = await stream.next()
}

const PROPS = { hasSurvey: false, isWorking: false, maxRows: 6, bodyColumns: 100, scroll: { offset: 0, bodyRows: 5 }, view: {} }
const mount = ($: any, over: Record<string, unknown> = {}) =>
  $.ui.mount({ plugin: 'crew-chief', surface: 'terminal', component: 'AbovePrompt', props: { ...PROPS, ...over }, viewport: { columns: 105, rows: 40, isFullscreen: false } })

test('CREW_CHIEF_UI=off: nothing of ours is drawn', async ($, on) => {
  harness(on)
  await start($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined()
  await ui.unmount()
})

test('on by default and quiet: a calm session draws nothing, a high week shows, and a toast says so once', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: '' }, tokens: 100_000 }) // no environment choice, no saved choice
  await start($)
  expect(s.toasts.filter((x: string) => x.includes('band above the prompt is on')).length).toBe(1)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: '96%' })).toBeDefined() // the harness week is at 96 %
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined() // quiet: the context is fine
  await ui.unmount()
  await $.session.end({ sessionId: 's1', reason: 'clear' })
  await start($)
  expect(s.toasts.filter((x: string) => x.includes('band above the prompt is on')).length).toBe(1) // not again
})

test('a saved "off" stays off and says nothing; /crew-ui off is saved', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: '' }, store: { crew_ui: 'off' } })
  await start($)
  expect(s.toasts.filter((x: string) => x.includes('band above the prompt is on')).length).toBe(0)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: '96%' })).toBeUndefined()
  await ui.unmount()
})

test('full mode: context, both limit windows and the reset times', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { crew_ui_mode: 'full' }, tokens: 100_000 })
  await start($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '10%' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '4%' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '96%' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /~4h20m/ })).toBeDefined()
  expect(await ui.find({ type: 'Button' })).toBeUndefined() // below the compaction size: no compact key
  await ui.unmount()
})

test('a running subagent gets a line with model, effort meter and tokens', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:deep-reader', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /deep-reader/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Sonnet 5\.5/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /● ● ○ ○ ○/ })).toBeDefined()
  expect(await ui.find({ type: 'Svg' })).toBeUndefined() // the terminal has no pictures
  expect(await ui.find({ type: 'Text', text: /13k/ })).toBeDefined()
  await ui.unmount()
})

test('past the compaction size the compact key appears, pressing it asks the usual question', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 500_000 })
  await start($)
  const ui = await mount($)
  const button = await ui.find({ type: 'Button' })
  expect(button).toBeDefined()
  expect(button?.text).toContain('compact')
  await ui.unmount()
})

test('the compact key is gone while a subagent runs and comes back when it ends', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 500_000 })
  await start($)
  s.agents = [{ id: 'a1', type: 'crew-chief:implementer', status: 'running', description: 'job' }]
  let ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /implementer/ })).toBeDefined() // the band is drawn, with the agent
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
  s.agents = [{ id: 'a1', type: 'crew-chief:implementer', status: 'completed', description: 'job' }]
  ui = await mount($)
  expect(await ui.find({ type: 'Button' })).toBeDefined()
  await ui.unmount()
})

test('the compact key says "1" only in the terminal: elsewhere the shortcut does not work, so it is just "compact"', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 500_000 })
  await start($)
  const term = await mount($)
  expect((await term.find({ type: 'Button' }))?.text).toContain('1 compact')
  await term.unmount()
  const desktop = await $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'AbovePrompt', props: PROPS, viewport: { columns: 105, rows: 40 } })
  const button = await desktop.find({ type: 'Button', key: 'band-compact' }) // on the Desktop status line, beside the toggle
  expect(button?.props?.label).toBe('⇣ ctx')
  expect(button?.props?.hotkey).toBeUndefined()
  expect(button?.text).not.toContain('1')
  await desktop.unmount()
})

test('a survey wins: nothing of ours', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  const ui = await mount($, { hasSurvey: true })
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined()
  await ui.unmount()
})

test('/crew-ui on and off are saved, status says which surfaces draw it', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: '' }, store: { crew_ui: 'off', crew_ui_mode: 'full' } })
  await start($)
  const status = await $.command.run({ command: 'crew-ui', args: 'status' })
  expect(JSON.stringify(status)).toContain('the band is off')
  const turnedOn = await $.command.run({ command: 'crew-ui', args: 'on' })
  expect(JSON.stringify(turnedOn)).toContain('Nothing in settings.json was changed')
  expect(s.stored.crew_ui).toBe('on')
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeDefined()
  await ui.unmount()
  await $.command.run({ command: 'crew-ui', args: 'off' })
  expect(s.stored.crew_ui).toBe('off')
  const ui2 = await mount($)
  expect(await ui2.find({ type: 'Text', text: /ctx/ })).toBeUndefined()
  await ui2.unmount()
})

test('a saved "on" is read at the next session start', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: '' }, store: { crew_ui: 'on', crew_ui_mode: 'full' } })
  await start($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeDefined()
  await ui.unmount()
})

test('CREW_CHIEF_UI=off beats a saved on', async ($, on) => {
  harness(on, { store: { crew_ui: 'on' }, env: { CREW_CHIEF_UI: 'off' } })
  await start($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined()
  await ui.unmount()
})

test('quiet mode (the default): a calm session draws nothing, a high week and a due compaction do', async ($, on) => {
  const calm = harness(on, {
    env: { CREW_CHIEF_UI: 'on' },
    rateLimits: [{ kind: 'five_hour', percentUsed: 4 }, { kind: 'seven_day', percentUsed: 10 }],
    tokens: 100_000,
  })
  await start($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /ctx|5h|7d|guard/ })).toBeUndefined()
  await ui.unmount()
  expect(calm.agents.length).toBe(0)
})

test('quiet mode shows a high window, and a running subagent even when everything else is calm', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, tokens: 100_000 }) // the harness week is at 96 %
  await start($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: '96%' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined() // 10 % context: not shown
  await ui.unmount()
  s.agents.push({ id: 'a1', type: 'Explore', status: 'running', description: 'x' })
  await step($, s, 'a1', 'claude-haiku-5-5', 'low')
  const ui2 = await mount($)
  expect(await ui2.find({ type: 'Text', text: /Explore/ })).toBeDefined()
  await ui2.unmount()
})

test('/crew-ui full and quiet are saved', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, tokens: 100_000 })
  await start($)
  expect(JSON.stringify(await $.command.run({ command: 'crew-ui', args: 'full' }))).toContain('full mode')
  expect(s.stored.crew_ui_mode).toBe('full')
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeDefined()
  await ui.unmount()
  expect(JSON.stringify(await $.command.run({ command: 'crew-ui', args: 'quiet' }))).toContain('quiet mode')
  expect(s.stored.crew_ui_mode).toBe('quiet')
})

const mountOf = ($: any, component: string, props: Record<string, unknown>) =>
  $.ui.mount({ plugin: 'crew-chief', surface: 'terminal', component, props, viewport: { columns: 105, rows: 40, isFullscreen: false } })

async function mainStep($: any, model: string, effort: string) {
  const stream = $.turn.step({ turnId: 't-main', index: 0, model, effort, messageCount: 1 })
  let piece = await stream.next()
  while (piece.done !== true) piece = await stream.next()
}

test('extras: the spinner and the turn line get the model and effort of the main loop', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  await mainStep($, 'claude-sonnet-5-5', 'medium')
  const spinner = await mountOf($, 'Spinner', { word: 'Beaming', message: null, suffix: '…', mode: 'thinking' })
  expect(await spinner.find({ type: 'Text', text: /"suffix":"… sonnet ●●○○○"/ })).toBeDefined()
  await spinner.unmount()
  const turn = await mountOf($, 'TurnDuration', { word: 'Baked', durationMs: 58_000 })
  expect(await turn.find({ type: 'Text', text: /"word":"sonnet ●●○○○ · Baked"/ })).toBeDefined()
  await turn.unmount()
  const open = await mountOf($, 'TurnDuration', { word: 'Baked', durationMs: 58_000, isExpanded: true })
  expect(await open.find({ type: 'Text', text: /"word":"Baked"/ })).toBeDefined() // ctrl+o shows all, untouched
  await open.unmount()
})

test('extras: a limit note after the prompt hint, none while typing; nothing to add leaves the mode line alone', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' } }) // the harness week is at 96 %
  await start($)
  const hint = await mountOf($, 'PromptHint', { isDraft: false, isWorking: false, hint: '? for shortcuts' })
  expect(await hint.find({ type: 'Text', text: /"tail":"7d 96% ~5d13h"/ })).toBeDefined()
  await hint.unmount()
  const draft = await mountOf($, 'PromptHint', { isDraft: true, isWorking: false, hint: '' })
  expect(await draft.find({ type: 'Text', text: /"tail"/ })).toBeUndefined()
  await draft.unmount()
  const mode = await mountOf($, 'SessionMode', { modes: ['bypass permissions on'] })
  expect(await mode.find({ type: 'Text', text: /"modes":\["bypass permissions on"\]/ })).toBeDefined() // saver off, guard idle
  await mode.unmount()
})

test('extras off, and the band off: the engine draws its own', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { crew_ui_extras: 'off' } })
  await start($)
  await mainStep($, 'claude-sonnet-5-5', 'medium')
  const spinner = await mountOf($, 'Spinner', { word: 'Beaming', message: null, suffix: '…', mode: 'thinking' })
  expect(await spinner.find({ type: 'Text', text: /"suffix":"…"/ })).toBeDefined()
  await spinner.unmount()
})

test('/crew-ui extras off and on are saved', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  expect(JSON.stringify(await $.command.run({ command: 'crew-ui', args: 'extras off' }))).toContain('extras off')
  expect(s.stored.crew_ui_extras).toBe('off')
  expect(JSON.stringify(await $.command.run({ command: 'crew-ui', args: 'extras on' }))).toContain('extras on')
  expect(s.stored.crew_ui_extras).toBe('on')
})

test('demo on draws sample content in every style; style and demo commands', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, tokens: 100_000 })
  await start($)
  expect(JSON.stringify(await $.command.run({ command: 'crew-ui', args: 'style' }))).toContain('choose one of plain, color, pills, boxed')
  expect(JSON.stringify(await $.command.run({ command: 'crew-ui', args: 'style neon' }))).toContain('choose one of')
  expect(JSON.stringify(await $.command.run({ command: 'crew-ui', args: 'demo on' }))).toContain('demo on')
  for (const style of ['plain', 'color', 'pills', 'boxed']) {
    expect(JSON.stringify(await $.command.run({ command: 'crew-ui', args: 'style ' + style }))).toContain('style ' + style)
    expect(s.stored.crew_ui_style).toBe(style)
    const ui = await mount($)
    expect(await ui.find({ type: 'Text', text: /deep-reader/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /implementer-hard/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /96%/ })).toBeDefined()
    expect(await ui.find({ type: 'Button' })).toBeDefined() // the compact key of the sample
    await ui.unmount()
  }
  await $.command.run({ command: 'crew-ui', args: 'demo off' })
  const calm = await mount($)
  expect(await calm.find({ type: 'Text', text: /deep-reader/ })).toBeUndefined()
  await calm.unmount()
})

test('a saved style is read at the next session start', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { crew_ui_style: 'pills' }, tokens: 100_000 })
  await start($)
  await $.command.run({ command: 'crew-ui', args: 'demo on' })
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /deep-reader/ })).toBeDefined()
  await ui.unmount()
})

const STATUS_LINE = { statusLine: { type: 'command', command: 'echo hi' } }

test('terminal with a status line of the person\'s own: the quiet band leaves out the limits it shows; the compact key stays', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, settings: STATUS_LINE, tokens: 500_000 }) // week 96 %, context past the compaction size
  await start($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: '96%' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined()
  expect(await ui.find({ type: 'Button' })).toBeDefined()
  await ui.unmount()
})

test('the Desktop app has no such line: everything is shown there, and `full` shows it in the terminal too', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, settings: STATUS_LINE, tokens: 100_000 })
  await start($)
  const desktop = await $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'AbovePrompt', props: PROPS, viewport: { columns: 105, rows: 40 } })
  // On Desktop the windows are in the band's own status line at its foot (ui.statusline), not in the status row.
  expect(await desktop.find({ type: 'Text', text: /^7d: %96 / })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^96%$/ })).toBeUndefined()
  await desktop.unmount()
  await $.command.run({ command: 'crew-ui', args: 'full' })
  const full = await mount($)
  expect(await full.find({ type: 'Text', text: '96%' })).toBeDefined()
  expect(await full.find({ type: 'Text', text: /ctx/ })).toBeDefined()
  await full.unmount()
})

test('a terminal with no status line of its own still gets the quiet alarms', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, tokens: 100_000 })
  await start($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: '96%' })).toBeDefined()
  await ui.unmount()
})

// ---- the plugin's questions in the band ------------------------------------------------------------------

async function askCompact($: any, s: any) {
  await $.command.run({ command: 'crew-compact', args: '' })
  await s.clock.advance(400)
  await settle()
}

test('a plugin question is asked in the band, as buttons; pressing one answers it, no dialog', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 100_000 })
  await start($)
  await askCompact($, s)
  expect(s.toasts.some((x: string) => x.includes('press 1, 2, 3'))).toBe(true)
  const ui = await mount($)
  const asked = await ui.find({ type: 'Text', text: /crew-chief asks: / })
  expect(asked).toBeDefined()
  expect(asked?.props?.backgroundColor).toBe('#e08ef0') // a lilac band, dark text
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.length).toBe(3)
  expect(buttons[0].text).toContain('1 Yes, compact')
  expect(buttons[1].text).toContain('2 Not now')
  expect(s.submitted.length).toBe(0)
  await ui.press({ key: 'ask-1' })
  await settle()
  await ui.unmount()
  expect(s.submitted.length).toBe(1)
  expect(s.submitted[0]).toContain('approved compacting')
  const after = await mount($)
  expect(await after.find({ type: 'Button' })).toBeUndefined() // the question left the band
  await after.unmount()
})

test('Desktop without its status line: the compact question is a quiet card (topic, short line, facts, note, answers); the terminal keeps the strip', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 100_000 })
  await start($)
  await $.command.run({ command: 'crew-config', args: 'set ui.statusline off' }) // with the line it is a chip there
  await askCompact($, s)
  const desk = await mountDesktop($)
  const card = await desk.find({ type: 'Box', key: 'ask-card' })
  expect(card).toBeDefined()
  expect(card?.props?.backgroundColor).not.toBe('#e08ef0') // no loud fill
  expect(await desk.find({ type: 'Text', text: /crew-chief asks: / })).toBeUndefined()
  expect(await desk.find({ type: 'Text', text: 'Time to compact' })).toBeDefined()
  expect(await desk.find({ type: 'Text', text: 'Compact the conversation now?' })).toBeDefined()
  expect(await desk.find({ type: 'Text', text: /^Claude updates STATUS\.md and tasks\.json first/ })).toBeDefined()
  const facts = (await desk.findAll({ type: 'Text' })).filter((x: any) => x.props?.backgroundColor === 'rgba(255,255,255,.13)') // the chips
  expect(facts.length).toBeGreaterThan(0)
  expect(facts.length).toBeLessThanOrEqual(4)
  expect(facts.some((x: any) => /Context 100k/.test(x.text))).toBe(true)
  const buttons = (await desk.findAll({ type: 'Button' })).filter((b: any) => /^ask-\d$/.test(keyOf(b) ?? ''))
  expect(buttons.map((b: any) => b.text)).toEqual(['Yes, compact', 'Not now', "Don't ask again this session"])
  expect(buttons.map((b: any) => b.props.hotkey)).toEqual(['1', '2', '3'])
  expect(buttons[0].props.variant).toBe('primary')
  expect(buttons[1].props.variant).toBe('secondary')
  expect(buttons[2].props.plain).toBe(true) // the quiet one, a text button at the end
  await desk.unmount()
  const term = await mount($)
  const strip = await term.find({ type: 'Text', text: /crew-chief asks: Context is 100k tokens\..*Compact now\?/ })
  expect(strip?.props?.backgroundColor).toBe('#e08ef0')
  const keys = (await term.findAll({ type: 'Button' })).filter((b: any) => /^ask-\d$/.test(keyOf(b) ?? ''))
  expect(keys.map((b: any) => b.text)).toEqual(['1 Yes, compact', '2 Not now', "3 Don't ask again this session"])
  expect(keys.map((b: any) => b.props.hotkey)).toEqual(['1', '2', '3'])
  await term.unmount()
  const again = await mountDesktop($)
  await again.press({ key: 'ask-1' }) // the same answer as the terminal's '1'
  await settle()
  await again.unmount()
  expect(s.submitted.length).toBe(1)
  expect(s.submitted[0]).toContain('approved compacting')
})

test('Desktop without its status line: the quiet "don\'t ask again" in the card answers never, as the terminal\'s 3 does', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 500_000 })
  await start($)
  await $.command.run({ command: 'crew-config', args: 'set ui.statusline off' })
  await askCompact($, s)
  const desk = await mountDesktop($)
  await desk.press({ key: 'ask-3' })
  await settle()
  await desk.unmount()
  s.tokens = 900_000
  const never = await mount($)
  expect(await never.find({ type: 'Button' })).toBeUndefined() // never: no compact key any more
  await never.unmount()
  expect(s.submitted.length).toBe(0)
})

// ---- the compact question as a chip at the Desktop status line's end -------------------------------------

const lineKeys = async (ui: any) => kidsOfLine(await ui.find({ type: 'Box', key: 'band-statusline' })).map(keyOf)

test('Desktop status line: the compact question is a lit chip and a ✕ before the saver word, no card; one toast; the terminal keeps its strip', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 395_000, surfaces: ['desktop'] })
  await start($)
  await askCompact($, s)
  const desk = await mountDesktop($)
  expect(await desk.find({ type: 'Box', key: 'ask-card' })).toBeUndefined()
  expect((await desk.findAll({ type: 'Button' })).filter((b: any) => /^ask-\d$/.test(keyOf(b) ?? '')).length).toBe(0)
  const chip = await desk.find({ type: 'Button', key: 'band-compact-ask' })
  expect(chip?.props?.label).toBe('⇣ compact 395k')
  expect(chip?.props?.plain).toBe(true)
  const lit = await desk.find({ type: 'Text', text: '⇣ compact 395k' })
  expect(lit?.props?.color).toBe('#facc15') // warm and bold
  expect(lit?.props?.weight).toBe('bold')
  const no = await desk.find({ type: 'Button', key: 'band-compact-no' })
  expect(no?.props?.label).toBe('✕')
  expect(no?.props?.dimColor).toBe(true)
  expect(await desk.find({ type: 'Button', key: 'band-compact' })).toBeUndefined() // never both
  const keys = await lineKeys(desk)
  expect(keys.indexOf('band-compact-ask-box')).toBe(1) // right after the line's text
  expect(keys.indexOf('band-compact-no-box')).toBe(2)
  expect(keys.indexOf('band-saver')).toBe(3)
  expect(keys[keys.length - 1]).toBe('band-perf')
  await desk.unmount()
  const again = await mountDesktop($) // a redraw: the same keys, no second toast
  expect(await lineKeys(again)).toEqual(keys)
  await again.unmount()
  expect(s.toasts.filter((x: string) => x.includes('click ⇣ compact')).length).toBe(1)
  expect(s.toasts.some((x: string) => x.includes('press 1, 2, 3'))).toBe(false) // no digits to press on Desktop
  const term = await mount($)
  expect(await term.find({ type: 'Text', text: /crew-chief asks: / })).toBeDefined()
  expect(await term.find({ type: 'Button', key: 'band-compact-ask' })).toBeUndefined()
  await term.unmount()
})

test('Desktop status line: pressing the compact chip is "Yes, compact" (Claude updates the files first) and the chip leaves', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 395_000, surfaces: ['desktop'] })
  await start($)
  await askCompact($, s)
  const desk = await mountDesktop($)
  await desk.press({ key: 'band-compact-ask' })
  await settle()
  await desk.unmount()
  expect(s.submitted.length).toBe(1)
  expect(s.submitted[0]).toContain('approved compacting')
  const after = await mountDesktop($)
  expect(await after.find({ type: 'Button', key: 'band-compact-ask' })).toBeUndefined()
  expect(await after.find({ type: 'Button', key: 'band-compact' })).toBeUndefined() // the plan is under way
  await after.unmount()
})

test('Desktop status line: the chip\'s ✕ is "Not now": nothing submitted, the chip and the compact key stay away until the context grows', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 500_000, surfaces: ['desktop'] })
  await start($)
  await askCompact($, s)
  const desk = await mountDesktop($)
  await desk.press({ key: 'band-compact-no' })
  await settle()
  await desk.unmount()
  expect(s.submitted.length).toBe(0)
  const after = await mountDesktop($)
  expect(await after.find({ type: 'Button', key: 'band-compact-ask' })).toBeUndefined()
  expect(await after.find({ type: 'Button', key: 'band-compact' })).toBeUndefined() // re-armed only 100k later
  await after.unmount()
  s.tokens = 650_000
  const later = await mountDesktop($)
  expect(await later.find({ type: 'Button', key: 'band-compact' })).toBeDefined()
  await later.unmount()
})

test('Desktop status line: an unanswered chip expires to "Not now" at the usual deadline and leaves the line', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 395_000, surfaces: ['desktop'] })
  await start($)
  await askCompact($, s)
  const desk = await mountDesktop($)
  expect(await desk.find({ type: 'Button', key: 'band-compact-ask' })).toBeDefined()
  await desk.unmount()
  await s.clock.advance(21 * 60_000)
  await settle()
  const after = await mountDesktop($)
  expect(await after.find({ type: 'Button', key: 'band-compact-ask' })).toBeUndefined()
  await after.unmount()
  expect(s.submitted.length).toBe(0)
  expect(s.toasts.some((x: string) => x.includes('Not now'))).toBe(true)
})

test('/crew-compact never answers an open chip with "don\'t ask again": the chip leaves and the compact key does not come back', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 500_000, surfaces: ['desktop'] })
  await start($)
  await askCompact($, s)
  const r = await $.command.run({ command: 'crew-compact', args: 'never' })
  expect(JSON.stringify(r)).toContain('will not ask about compacting again')
  await settle()
  s.tokens = 900_000
  const desk = await mountDesktop($)
  expect(await desk.find({ type: 'Button', key: 'band-compact-ask' })).toBeUndefined()
  expect(await desk.find({ type: 'Button', key: 'band-compact' })).toBeUndefined()
  await desk.unmount()
  expect(s.submitted.length).toBe(0)
})

test('"Not now" in the band is a plain no: nothing is submitted', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 100_000 })
  await start($)
  await askCompact($, s)
  const ui = await mount($)
  await ui.press({ key: 'ask-2' })
  await settle()
  await ui.unmount()
  expect(s.submitted.length).toBe(0)
})

test('an unanswered band question expires to its safe default and leaves the band', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 100_000 })
  await start($)
  await askCompact($, s)
  await s.clock.advance(21 * 60_000)
  await settle()
  const ui = await mount($)
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
  expect(s.submitted.length).toBe(0)
  expect(s.toasts.some((x: string) => x.includes('Not now'))).toBe(true)
})

test('the band question is only asked where the band is drawn: not with the band off', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_COMPACT: 'on' }, tokens: 100_000 }) // band off
  await start($)
  await askCompact($, s)
  expect(s.toasts.some((x: string) => x.includes('asks above the prompt'))).toBe(false)
})

test('words on: the spinner word follows the model, only when the engine uses a word (no message)', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { crew_ui_words: 'on' } })
  await start($)
  await mainStep($, 'claude-opus-5-5', 'high')
  const spinner = await mountOf($, 'Spinner', { word: 'Beaming', message: null, suffix: '…', mode: 'thinking' })
  expect(await spinner.find({ type: 'Text', text: /"word":"Pondering"/ })).toBeDefined()
  await spinner.unmount()
  const overridden = await mountOf($, 'Spinner', { word: 'Beaming', message: 'Compacting', suffix: '…', mode: 'thinking' })
  expect(await overridden.find({ type: 'Text', text: /"word":"Beaming"/ })).toBeDefined() // a state's message is left alone
  await overridden.unmount()
})

test('words off by default, and the command saves the choice', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  await mainStep($, 'claude-opus-5-5', 'high')
  const spinner = await mountOf($, 'Spinner', { word: 'Beaming', message: null, suffix: '…', mode: 'thinking' })
  expect(await spinner.find({ type: 'Text', text: /"word":"Beaming"/ })).toBeDefined()
  await spinner.unmount()
  expect(JSON.stringify(await $.command.run({ command: 'crew-ui', args: 'words on' }))).toContain('words on')
  expect(s.stored.crew_ui_words).toBe('on')
})

test('"Not now" takes the compact key away until the context has grown another 100k, "never" for good', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 500_000 })
  await start($)
  const before = await mount($)
  expect(await before.find({ type: 'Button' })).toBeDefined() // due: the key shows
  await before.unmount()
  await $.command.run({ command: 'crew-compact', args: '' })
  await s.clock.advance(400)
  await settle()
  const asking = await mount($)
  await asking.press({ key: 'ask-2' }) // not now
  await settle()
  await asking.unmount()
  const after = await mount($)
  expect(await after.find({ type: 'Button' })).toBeUndefined() // the key does not stay
  await after.unmount()
  s.tokens = 640_000 // another 100k on top
  const later = await mount($)
  expect(await later.find({ type: 'Button' })).toBeDefined()
  await later.unmount()
  await $.command.run({ command: 'crew-compact', args: '' })
  await s.clock.advance(400)
  await settle()
  const again = await mount($)
  await again.press({ key: 'ask-3' }) // never
  await settle()
  await again.unmount()
  s.tokens = 900_000
  const never = await mount($)
  expect(await never.find({ type: 'Button' })).toBeUndefined()
  await never.unmount()
})

test('an agent the band never saw start says "starting" for a few seconds, then just its name, calls and time', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:implementer-hard', status: 'running', description: 'x' })
  const young = await mount($)
  expect(await young.find({ type: 'Text', text: /starting/ })).toBeDefined()
  await young.unmount()
  await s.clock.advance(20_000)
  const old = await mount($)
  expect(await old.find({ type: 'Text', text: /implementer-hard/ })).toBeDefined()
  expect(await old.find({ type: 'Text', text: /starting/ })).toBeUndefined()
  expect(await old.find({ type: 'Text', text: /20s/ })).toBeDefined()
  await old.unmount()
})

test('without a reported percentage the agent line shows its time, never a call count', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'Explore', status: 'running', description: 'x' })
  await step($, s, 'a1', 'claude-haiku-5-5', 'low')
  for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'Read', file_path: '/work/a', agentId: 'a1' })
  await s.clock.advance(45_000)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /calls/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /45s/ })).toBeDefined()
  await ui.unmount()
})

test('every running agent is drawn while there is room, not just the first two', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  for (let i = 1; i <= 5; i++) s.agents.push({ id: 'a' + i, type: 'worker-' + i, status: 'running', description: 'x' })
  const ui = await mount($, { maxRows: 10 }) // room for the frame and eight lines
  for (let i = 1; i <= 5; i++) expect(await ui.find({ type: 'Text', text: new RegExp('worker-' + i) })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /more agents/ })).toBeUndefined()
  await ui.unmount()
})

test('when the engine gives little room the rest becomes "+N more agents"', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  for (let i = 1; i <= 5; i++) s.agents.push({ id: 'a' + i, type: 'worker-' + i, status: 'running', description: 'x' })
  const ui = await mount($, { maxRows: 5 }) // the frame takes two, three lines are left: the status line, one agent, the rest
  expect(await ui.find({ type: 'Text', text: /worker-1/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /worker-5/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /\+4 more agents/ })).toBeDefined()
  await ui.unmount()
})

// ---- the busy note and the overlap note -----------------------------------------------------------

test('the band says so when more subagents run than agents.warn allows, and /crew-config moves the line', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  s.agents = Array.from({ length: 6 }, (_, i) => ({ id: 'a' + i, type: 'crew-chief:implementer', status: 'running', description: 'job ' + i }))
  await start($)
  let ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /6 agents running/ })).toBeDefined()
  await ui.unmount()
  await $.command.run({ command: 'crew-config', args: 'set agents.warn 8' })
  ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /agents running/ })).toBeUndefined()
  await ui.unmount()
})

test('a second writer whose brief names the same file gets a note with its result; disjoint files and an idle list get none', async ($, on) => {
  const s = harness(on)
  await start($)
  s.agents = [{ id: 'a1', type: 'crew-chief:implementer', status: 'running', description: 'first' }]
  const first = await $.tool.call({ tool: 'Agent', subagent_type: 'crew-chief:implementer', prompt: 'Change `hooks/src/guard.js` only.', description: 'a' })
  expect(JSON.stringify(first)).not.toContain('same file')
  const clash = await $.tool.call({ tool: 'Agent', subagent_type: 'crew-chief:implementer-hard', prompt: 'Also rework hooks/src/guard.js and its test.', description: 'b' })
  expect(JSON.stringify(clash)).toContain('same file(s)')
  const apart = await $.tool.call({ tool: 'Agent', subagent_type: 'crew-chief:mechanic', prompt: 'Rename in docs/readme.md', description: 'c' })
  expect(JSON.stringify(apart)).not.toContain('same file')
  s.agents = []
  const later = await $.tool.call({ tool: 'Agent', subagent_type: 'crew-chief:implementer', prompt: 'Touch hooks/src/guard.js again', description: 'd' })
  expect(JSON.stringify(later)).not.toContain('same file') // nothing was running: the earlier brief is forgotten
  const reader = await $.tool.call({ tool: 'Agent', subagent_type: 'crew-chief:deep-reader', prompt: 'Read hooks/src/guard.js', description: 'e' })
  expect(JSON.stringify(reader)).not.toContain('same file')
})

test('the first run of an agent type in a session says so; the second run of the same type does not', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { crew_ui_mode: 'full' } })
  await start($)
  s.agents = [{ id: 'p1', type: 'crew-chief:planner', status: 'running', description: 'plan' }]
  let ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /first run/ })).toBeDefined()
  await ui.unmount()
  s.agents = [{ id: 'p1', type: 'crew-chief:planner', status: 'completed', description: 'plan' }, { id: 'p2', type: 'crew-chief:planner', status: 'running', description: 'plan again' }]
  ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /first run/ })).toBeUndefined()
  await ui.unmount()
})

test('the context is not drawn in quiet mode; one toast says so when it passes the compaction size, and again only after a drop', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, tokens: 100_000 })
  await start($)
  const done = () => $.turn.complete({ turnId: 'main', answer: 'ok', durationMs: 5, isAborted: false, reason: 'answer' })
  const ctxToasts = () => s.toasts.filter((x: string) => x.includes('Context at')).length
  await done()
  expect(ctxToasts()).toBe(0)
  s.tokens = 450_000
  await done()
  await done()
  expect(ctxToasts()).toBe(1) // once, not on every turn
  expect(s.toasts.find((x: string) => x.includes('Context at'))).toContain('450k (45%)')
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined() // nothing drawn, however full
  await ui.unmount()
  s.tokens = 750_000 // 70 % newly crossed
  await done()
  expect(ctxToasts()).toBe(2)
  s.tokens = 50_000 // compacted
  await done()
  s.tokens = 450_000
  await done()
  expect(ctxToasts()).toBe(3)
})

test('full mode on the Desktop app draws the context as figures, without the block graph', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { crew_ui_mode: 'full' }, tokens: 100_000 })
  await start($)
  for (let i = 0; i < 4; i++) await $.turn.complete({ turnId: 'main', answer: 'ok', durationMs: 5, isAborted: false, reason: 'answer' })
  const desktop = await $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'AbovePrompt', props: PROPS, viewport: { columns: 105, rows: 40 } })
  expect(await desktop.find({ type: 'Text', text: /10%/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /[▁▂▃▄▅▆▇█]/ })).toBeUndefined()
  await desktop.unmount()
  const terminal = await mount($)
  expect(await terminal.find({ type: 'Text', text: /[▁▂▃▄▅▆▇█]/ })).toBeDefined()
  await terminal.unmount()
})

// ---- pictures outside the terminal (panel.style) ------------------------------------------------------------

const mountDesktop = ($: any, over: Record<string, unknown> = {}) => $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'AbovePrompt', props: { ...PROPS, ...over }, viewport: { columns: 105, rows: 40 } })

test('on Desktop a running subagent is a picture (the cat by default), in the terminal the line', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:deep-reader', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'high')
  const desk = await mountDesktop($, { maxRows: 12 })
  // The card is Text around two small pictures: the character and the bar.
  const svgs = await desk.findAll({ type: 'Svg' })
  expect(svgs.length).toBe(2)
  const face = svgs.find((x: any) => x.props.alt === 'deep-reader')
  expect(face?.props?.source).not.toContain('#ffcf3d') // no yellow capsule any more
  expect(face?.props?.source).toContain('#f8f2e7') // the cat's cream fur
  expect(face?.props?.source).toContain('#7ab8ff') // in Sonnet's colour
  expect(face?.props?.source.length).toBeLessThan(131072)
  expect(svgs.find((x: any) => x.props.alt === 'no estimate')).toBeDefined() // the bar
  expect(await desk.find({ type: 'Text', text: /^deep-reader$/ })).toBeDefined()
  expect(await desk.find({ type: 'Text', text: /^Sonnet 5\.5$/ })).toBeDefined()
  expect(await desk.find({ type: 'Text', text: /^●●●○○$/ })).toBeDefined()
  expect(await desk.find({ type: 'Text', text: /^High$/ })).toBeDefined()
  // A later drawing is byte for byte the same: no clock in the face, so the frame it is drawn in (isInteractive)
  // is not loaded again (blank while it loads).
  await s.clock.advance(7000)
  const again = await mountDesktop($, { maxRows: 12 })
  const later = (await again.findAll({ type: 'Svg' })).map((x: any) => x.props.source)
  expect(later).toEqual(svgs.map((x: any) => x.props.source))
  expect((await again.findAll({ type: 'Svg' })).find((x: any) => x.props.alt === 'deep-reader')?.props?.isInteractive).toBe(true)
  await again.unmount()
  await desk.unmount()
  const term = await mount($)
  expect(await term.find({ type: 'Svg' })).toBeUndefined()
  expect(await term.find({ type: 'Text', text: /deep-reader/ })).toBeDefined()
  await term.unmount()
})

test('the face moves fully by default; panel.perf on keeps it fully still, the same source on a later drawing', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:implementer', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  const faceOf = async () => {
    const desk = await mountDesktop($)
    const face = (await desk.findAll({ type: 'Svg' })).find((x: any) => x.props.alt === 'implementer')
    await desk.unmount()
    return face?.props?.source as string
  }
  const frames = (src: string) => {
    const P = /\.(c\w+?)a\{animation:none/.exec(src)![1]
    return [...src.matchAll(/@keyframes (\w+)\{/g)].map((m) => m[1].slice(P.length))
  }
  const moving = await faceOf()
  expect(frames(moving)).toContain('ham') // the hammer swings
  expect(frames(moving)).toContain('tail') // the cat's tail (the default pictures)
  const r = await $.command.run({ command: 'crew-config', args: 'set panel.perf on' })
  expect(JSON.stringify(r)).toContain('panel.perf = all')
  const still = await faceOf()
  expect(still).not.toMatch(/@keyframes|animation/) // fully still, not even a blink
  await s.clock.advance(7000)
  expect(await faceOf()).toBe(still)
})

test('an agent whose turn ended while it waits on its background work keeps a calm card; resuming runs it again; a real end drops it', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:implementer', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  const end = () => $.turn.complete({ turnId: 't-a1', agentId: 'a1', answer: 'waiting on the build', durationMs: 5, isAborted: false, reason: 'answer' })
  const look = async () => {
    const desk = await mountDesktop($, { maxRows: 12 })
    const face = (await desk.findAll({ type: 'Svg' })).find((x: any) => x.props.alt === 'implementer')?.props?.source as string | undefined
    const waitText = await desk.find({ type: 'Text', text: /^waiting on background work$/ })
    const tag = await desk.find({ type: 'Text', text: /^waiting$/ })
    const time = await desk.find({ type: 'Text', text: /^\d+[smh]/ })
    await desk.unmount()
    return { face, waitText, tag, time: time?.text }
  }
  const frames = (src: string) => {
    const P = /\.(c\w+?)a\{animation:none/.exec(src)![1]
    return [...src.matchAll(/@keyframes (\w+)\{/g)].map((m) => m[1].slice(P.length))
  }
  const running = await look()
  expect(running.waitText).toBeUndefined()
  expect(frames(running.face!)).toContain('ham') // moving
  // Its turn ends with a background shell still going: the list says waiting.
  s.agents[0].status = 'waiting'
  await end()
  await s.clock.advance(65_000)
  const waiting = await look()
  expect(waiting.face).toBeDefined() // the card stays
  expect(waiting.waitText).toBeDefined()
  expect(waiting.tag).toBeDefined()
  expect(waiting.face!).not.toMatch(/@keyframes|animation/) // fully still, panel.perf off
  expect(waiting.time).toMatch(/^1m/) // the time counts on past the turn's end
  // The background work is done: it runs another turn, the normal card again.
  s.agents[0].status = 'running'
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  const resumed = await look()
  expect(resumed.waitText).toBeUndefined()
  expect(resumed.tag).toBeUndefined()
  expect(frames(resumed.face!)).toContain('ham')
  // It really ends: no background work left, the list says completed, the card leaves.
  s.agents[0].status = 'completed'
  await end()
  expect((await look()).face).toBeUndefined()
})

test('a turn ended with the list still saying running (no background work): the card leaves as before', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:implementer', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  await $.turn.complete({ turnId: 't-a1', agentId: 'a1', answer: 'done', durationMs: 5, isAborted: false, reason: 'answer' })
  const desk = await mountDesktop($)
  expect((await desk.findAll({ type: 'Svg' })).find((x: any) => x.props.alt === 'implementer')).toBeUndefined()
  expect(await desk.find({ type: 'Text', text: /waiting on background work/ })).toBeUndefined()
  await desk.unmount()
})

// Every Svg of a drawing by where a redraw finds it (each ancestor's key, else its place among its siblings),
// with its source: the same address and the same source mean the Desktop app keeps the image and its animation.
const kidsOf = (el: any): any[] => (Array.isArray(el?.props?.children) ? el.props.children : Array.isArray(el?.children) ? el.children : [])
// The place of the keyed Box among its siblings (how many rows the band draws above it).
function placeOf(tree: any, key: string): number {
  const kids = kidsOf(tree)
  const i = kids.findIndex((c: any) => c?.props?.key === key || c?.key === key)
  if (i >= 0) return i
  for (const c of kids) {
    const j = placeOf(c, key)
    if (j >= 0) return j
  }
  return -1
}
function pictures(tree: any): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (el: any, path: string, i: number) => {
    if (!el || typeof el !== 'object') return
    const here = path + '/' + el.type + ':' + (el.props?.key ?? '#' + i)
    if (el.type === 'Svg') out.set(here, el.props.source)
    kidsOf(el).forEach((c: any, j: number) => walk(c, here, j))
  }
  walk(tree, '', 0)
  return out
}

test('consecutive band drawings keep each picture at the same keyed place with the same source', async ($, on) => {
  // Limits far off and a small context: no status line at first, so the cards are the band's first row.
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, rateLimits: [{ kind: 'five_hour', percentUsed: 4, resetsAt: '2026-10-29T00:20:00Z' }] })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:deep-reader', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  // Room for every card (six agents in three rows): this test is about places and sources, not the budget.
  const draw = async () => {
    const ui = await mountDesktop($, { maxRows: 30 })
    const tree = await ui.drawn()
    await ui.unmount()
    return tree
  }
  // Same place, same drawing, byte for byte: nothing in a picture follows the clock.
  const mine = (m: Map<string, string>) => new Map([...m].filter(([k]) => k.includes('-a1/')))
  const quiet = await draw()
  expect(placeOf(quiet, 'agentcards-0')).toBe(0) // no status line yet: the cards are the first row
  const first = mine(pictures(quiet))
  expect(first.size).toBe(2) // the character and the bar, each in a Box keyed by the agent
  expect([...first.keys()].every((k) => /Box:agentface-a1\/Svg|Box:agentbar-a1\/Svg/.test(k))).toBe(true)
  // A redraw on the clock alone, then one after an agent event (more tokens).
  await s.clock.advance(2000)
  expect(mine(pictures(await draw()))).toEqual(first)
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  await s.clock.advance(2000)
  expect(mine(pictures(await draw()))).toEqual(first)
  // More agents: the grid grows and a status line appears (past agents.warn), a1's pictures stay where they were.
  for (const id of ['a2', 'a3', 'a4', 'a5', 'a6']) {
    s.agents.push({ id, type: 'crew-chief:scanner', status: 'running', description: 'a task' })
    await step($, s, id, 'claude-haiku-5-5', 'low')
  }
  await s.clock.advance(2000)
  const busy = (await draw()) as any
  expect(placeOf(busy, 'agentcards-0')).toBe(1) // the status line (six agents, past agents.warn) now sits above
  expect(mine(pictures(busy))).toEqual(first)
})

test('a new estimate redraws the still bar at its keyed place; no sheen or moving part lies over it', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:deep-reader', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  const draw = async () => {
    const ui = await mountDesktop($)
    const tree = await ui.drawn()
    await ui.unmount()
    return tree
  }
  const barOf = (m: Map<string, string>) => [...m].find(([k]) => k.endsWith('Box:agentbar-a1/Svg:#0'))?.[1]
  await $.tool.call({ tool: 'Bash', command: ": 'crew-progress 41 | reading | '", agentId: 'a1' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  const at41 = pictures(await draw())
  await $.tool.call({ tool: 'Bash', command: ": 'crew-progress 58 | writing | '", agentId: 'a1' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  await s.clock.advance(1000)
  const at58 = pictures(await draw())
  expect(barOf(at41)).toBeDefined()
  expect(barOf(at58)).toBeDefined()
  expect(barOf(at58)).not.toBe(barOf(at41)) // the fill moved a step
  for (const m of [at41, at58]) {
    expect([...m.keys()].some((k) => k.includes('agentsheen'))).toBe(false)
    expect(barOf(m)).not.toMatch(/@keyframes|animation/)
  }
})

const typeOf =(el: any) => el?.type ?? el?.props?.type

test('agent cards sit in a grid sized by what a card needs: five agents at 145 columns in rows of 2, 2 and 1', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  const crew: [string, string, string][] = [
    ['scanner', 'claude-haiku-5-5', 'low'],
    ['deep-reader', 'claude-sonnet-5-5', 'medium'],
    ['implementer', 'claude-sonnet-5-5', 'medium'],
    ['mechanic', 'claude-haiku-5-5', 'low'],
    ['reviewer', 'claude-opus-5-5', 'high'],
  ]
  for (const [i, [type, model, effort]] of crew.entries()) {
    s.agents.push({ id: 'a' + (i + 1), type: 'crew-chief:' + type, status: 'running', description: 'a task' })
    await step($, s, 'a' + (i + 1), model, effort)
  }
  // Room for three rows of cards (the budget is tested on its own below).
  const desk = await $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'AbovePrompt', props: { ...PROPS, bodyColumns: 145, maxRows: 30 }, viewport: { columns: 150, rows: 40 } })
  const rows = (await Promise.all([0, 1, 2, 3].map((r) => desk.find({ type: 'Box', key: `agentline-0-${r}` })))) as any[]
  expect(rows[3]).toBeUndefined()
  expect(rows.slice(0, 3).map((r) => kidsOf(r).length)).toEqual([2, 2, 2])
  const cells = rows.slice(0, 3).flatMap(kidsOf) as any[]
  expect(cells.map((c) => c.props.key)).toEqual(['agentrow-a1', 'agentrow-a2', 'agentrow-a3', 'agentrow-a4', 'agentrow-a5', 'agentfill-0-2-1'])
  // One frame for every cell: the same basis, grow, least width, border and padding, so all six are one width.
  const frame = (c: any) => [c.props.width, c.props.flexGrow, c.props.flexShrink, c.props.minWidth, c.props.borderStyle, c.props.paddingX].join()
  expect(new Set(cells.map(frame)).size).toBe(1)
  // Nothing in a card wraps: every Text but the step sits in a Box that does not shrink, the step alone is cut
  // short, and no line of the card wraps its pieces.
  const walk = (el: any, inFixed: boolean, out: { fixed: boolean; el: any }[]) => {
    if (typeOf(el) === 'Text') return void out.push({ fixed: inFixed, el })
    if (typeOf(el) === 'Box' && el.props?.flexWrap !== undefined) out.push({ fixed: false, el: { props: { wrap: 'flexWrap' } } })
    const fixedHere = typeOf(el) === 'Box' ? el.props?.flexShrink === 0 || (inFixed && el.props?.flexShrink === undefined) : inFixed
    for (const k of kidsOf(el)) if (k && typeof k === 'object') walk(k, fixedHere, out)
  }
  for (const c of cells.slice(0, 5)) {
    const texts: { fixed: boolean; el: any }[] = []
    walk(c, false, texts)
    expect(texts.length).toBeGreaterThan(4)
    for (const { fixed, el } of texts) {
      if (el.props?.wrap === 'truncate-end') continue // the step, the one that shrinks
      expect(el.props?.wrap).toBeUndefined()
      expect(fixed).toBe(true)
    }
  }
  await desk.unmount()
})

test('one agent alone in a wide band is not stretched across it: an empty cell keeps it at half', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:implementer', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  const desk = await $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'AbovePrompt', props: { ...PROPS, bodyColumns: 145 }, viewport: { columns: 150, rows: 40 } })
  const line = await desk.find({ type: 'Box', key: 'agentline-0-0' })
  expect(kidsOf(line).map((c: any) => c.props.key)).toEqual(['agentrow-a1', 'agentfill-0-0-1'])
  await desk.unmount()
  const narrow = await mountDesktop($) // 100 columns: a card to a row, no empty cell
  expect(kidsOf(await narrow.find({ type: 'Box', key: 'agentline-0-0' })).map((c: any) => c.props.key)).toEqual(['agentrow-a1'])
  await narrow.unmount()
})

test('panel.style cat draws the kitten', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_PANEL_STYLE: 'cat' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:scanner', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-haiku-5-5', 'low')
  const cat = await mountDesktop($)
  expect((await cat.find({ type: 'Svg' }))?.props?.source).toContain('#f8f2e7') // cream body
  // The real card takes cat's cool tint (colours only).
  expect((await cat.find({ type: 'Box', key: 'agentrow-a1' }))?.props?.borderColor).toBe('rgba(110,168,255,.30)')
  expect((await cat.find({ type: 'Box', key: 'agentrow-a1' }))?.props?.backgroundColor).toBe('rgba(110,168,255,.05)')
  await cat.unmount()
})

test('panel.style text (the way out) draws no picture at all', async ($, on) => {
  const t = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_PANEL_STYLE: 'text' } })
  await start($)
  t.agents.push({ id: 'a2', type: 'crew-chief:scanner', status: 'running', description: 'a task' })
  await step($, t, 'a2', 'claude-haiku-5-5', 'low')
  const plain = await mountDesktop($)
  expect(await plain.find({ type: 'Svg' })).toBeUndefined()
  expect(await plain.find({ type: 'Text', text: /Haiku 5\.5/ })).toBeDefined()
  // The Desktop draws a plain Button's label alone: the line (name, model) is in the row beside the button, not in it.
  const textsIn = (el: any): string[] => (typeof el === 'string' ? [el] : kidsOfLine(el).flatMap(textsIn))
  const findIn = (el: any, key: string): any => (keyOf(el) === key ? el : kidsOfLine(el).map((k: any) => findIn(k, key)).find(Boolean))
  const row = await plain.find({ type: 'Box', key: 'agentrow-a2' })
  const button = findIn(row, 'open-a2')
  expect(button).toBeDefined()
  expect(textsIn(row).join('')).toMatch(/scanner.*Haiku 5\.5/)
  expect(textsIn(button).join('')).not.toMatch(/scanner|Haiku/)
  expect(button.props?.label).toMatch(/^▸ /)
  await plain.unmount()
})

test('panel.style text on Desktop: a table, every row the same cells at the same widths, a gap between rows', async ($, on) => {
  const t = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_PANEL_STYLE: 'text' } })
  await start($)
  t.agents.push({ id: 'a1', type: 'crew-chief:scanner', status: 'running', description: 'a task' })
  await step($, t, 'a1', 'claude-haiku-5-5', 'low')
  t.agents.push({ id: 'a2', type: 'crew-chief:deep-reader', status: 'running', description: 'a task' })
  await step($, t, 'a2', 'claude-opus-5-5', 'max')
  await $.tool.call({ tool: 'Bash', command: ": 'crew-progress 41 | reading | '", agentId: 'a2' })
  const ui = await mountDesktop($, { maxRows: 12, bodyColumns: 120 })
  expect(await ui.find({ type: 'Svg' })).toBeUndefined() // no picture, the bar too is two Boxes
  const table = await ui.find({ type: 'Box', key: 'agenttable-0' })
  expect(table?.props?.gap).toBe('xs') // the rows do not touch
  const rows = kidsOfLine(table)
  expect(rows.map(keyOf)).toEqual(['agentrow-a1', 'agentrow-a2'])
  // The same cells in the same order, each a fixed width that does not shrink; only the step grows and shrinks.
  const textsIn = (el: any): string[] => (typeof el === 'string' ? [el] : kidsOfLine(el).flatMap(textsIn))
  const findIn = (el: any, key: string): any => (keyOf(el) === key ? el : kidsOfLine(el).map((k: any) => findIn(k, key)).find(Boolean))
  const cells = (row: any) => kidsOfLine(row).map((c: any) => ({ key: keyOf(c), width: c.props?.width, shrink: c.props?.flexShrink }))
  const [one, two] = rows.map(cells)
  expect(one).toEqual(two)
  // Both run their type for the first time here: the tag column is there, in its own fixed cell.
  expect(one.map((c: any) => c.key)).toEqual(['name', 'tag', 'model', 'dots', 'effort', 'progress', 'tokens', 'time', 'step', 'open'])
  expect(one.find((c: any) => c.key === 'tag').width).toBe(9)
  expect(textsIn(findIn(rows[0], 'tag')).join('')).toBe('first run')
  for (const c of one.filter((c: any) => !['step', 'open'].includes(c.key))) {
    expect(typeof c.width).toBe('number')
    expect(c.shrink).toBe(0)
  }
  expect(one.find((c: any) => c.key === 'name').width).toBe(11) // 'deep-reader', the longest name in view
  // The progress cell: a thin bar (a track and the done part in the model's colour) and the percent right-aligned,
  // or 'no estimate' in the same cell.
  const p1 = findIn(rows[0], 'progress')
  const p2 = findIn(rows[1], 'progress')
  expect(textsIn(p1).join('')).toBe('no estimate')
  expect(findIn(p2, 'bar-track')?.props?.height).toBe('34%')
  expect(findIn(p2, 'bar-done')?.props?.width).toBe(4) // 41% of 10 cells
  expect(findIn(p2, 'bar-done')?.props?.backgroundColor).toBe('#ff9a5a') // Opus
  const pct = findIn(p2, 'pct')
  expect(pct?.props?.justifyContent).toBe('flex-end')
  expect(pct?.props?.width).toBe(4)
  expect(textsIn(pct).join('')).toBe('41%')
  expect(findIn(rows[0], 'tokens')?.props?.justifyContent).toBe('flex-end')
  expect(findIn(rows[0], 'time')?.props?.justifyContent).toBe('flex-end')
  // No block-character bar in the table.
  expect(textsIn(table).join('')).not.toMatch(/[▓▒░]/)
  await ui.unmount()
  // The terminal keeps its plain line.
  const term = await $.ui.mount({ plugin: 'crew-chief', surface: 'terminal', component: 'AbovePrompt', props: PROPS, viewport: { columns: 105, rows: 40 } })
  expect(await term.find({ type: 'Box', key: 'agenttable-0' })).toBeUndefined()
  await term.unmount()
})

test('budget probe: /crew-ui why prints the room the engine gave the last Desktop band and what our budget charged', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'] })
  await start($)
  const ask = async () => String((await $.command.run({ command: 'crew-ui', args: 'why' }))?.text ?? '')
  expect(await ask()).toContain('\nband budget: not drawn yet in this session (Desktop band)\n')
  expect(await ask()).toContain('\npane close: none heard yet ; agents pane: ')
  s.agents.push({ id: 'a1', type: 'crew-chief:scanner', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-haiku-5-5', 'low')
  const ui = await mountDesktop($, { maxRows: 15, scroll: { offset: 2, bodyRows: 14 } })
  expect(await ui.find({ type: 'Box', key: 'agentrow-a1' })).toBeDefined()
  // Cat (the default pictures): the real card takes the cool tint.
  expect((await ui.find({ type: 'Box', key: 'agentrow-a1' }))?.props?.borderColor).toBe('rgba(110,168,255,.30)')
  await ui.unmount()
  expect(await ask()).toMatch(/\nband budget: maxRows 15; scroll bodyRows 14 offset 2; ours: cards 3.05 \(1 card rows\) frame 2 panel 0 line 1 status \d question 0 mascot 0; counted used \d+; card size normal \(chosen normal, fits\)\n/)
  // A prop the engine left out reads n/a, never 0.
  const bare = await mountDesktop($, { maxRows: 15, scroll: undefined })
  await bare.unmount()
  expect(await ask()).toContain('band budget: maxRows 15; scroll bodyRows n/a offset n/a; ')
})

test('/crew-ui panel saves the style as /crew-config does, and refuses an unknown one', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  const r = await $.command.run({ command: 'crew-ui', args: 'panel cat' })
  expect(r.text).toContain('panel cat')
  expect(s.stored.cfg_panel_style).toBe('cat')
  const bad = await $.command.run({ command: 'crew-ui', args: 'panel robot' })
  expect(bad.text).toContain('choose cat')
  expect(bad.text).not.toContain('capsule')
  expect(s.stored.cfg_panel_style).toBe('cat')
})

test('/crew-ui panel capsule: the capsule is gone, it says so and sets cat; a saved capsule draws the cat', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { cfg_panel_style: 'capsule' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:scanner', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-haiku-5-5', 'low')
  const ui = await mountDesktop($)
  const face = (await ui.findAll({ type: 'Svg' })).find((x: any) => x.props.alt === 'scanner')
  expect(face?.props?.source).toContain('#f8f2e7') // the saved capsule draws the cat
  expect((await ui.find({ type: 'Box', key: 'agentrow-a1' }))?.props?.borderColor).toBe('rgba(110,168,255,.30)')
  await ui.unmount()
  const r = await $.command.run({ command: 'crew-ui', args: 'panel capsule' })
  expect(r.text).toContain('the capsule pictures are gone')
  expect(r.text).toContain('panel cat')
  expect(s.stored.cfg_panel_style).toBe('cat')
})

test('Desktop cards: the xs step between two rows of cards (the status line stays in view)', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  for (const id of ['a1', 'a2', 'a3', 'a4', 'a5']) {
    s.agents.push({ id, type: 'crew-chief:scanner', status: 'running', description: 'a task' })
    await step($, s, id, 'claude-haiku-5-5', 'low')
  }
  const ui = await mountDesktop($, { maxRows: 12 })
  expect((await ui.find({ type: 'Box', key: 'agentcards-0' }))?.props?.gap).toBe('xs')
  // The measured case (2026-11-30: 4 cards and '+1 more' at maxRows 12): normal cards do not all fit, so the band
  // steps down and draws all five, none hidden. At about 100 columns a compact card is as wide as a normal one (one a
  // row), so five compact rows do not fit either: mini.
  const drawn = (await ui.findAll({ type: 'Box' })).filter((b: any) => /^agentrow-/.test(keyOf(b) ?? ''))
  expect(drawn.length).toBe(5)
  expect(await ui.find({ type: 'Text', text: /^\+\d+ more/ })).toBeUndefined()
  await ui.unmount()
  const told = String((await $.command.run({ command: 'crew-ui', args: 'why' }))?.text ?? '')
  // maxRows 12: the rows the cards and their gaps are charged at the size in use (CARD_SIZE in ui-logic.mjs: mini
  // 1.1 a row), and the used total never above maxRows.
  const m = /band budget: maxRows 12; .*ours: cards ([\d.]+) \((\d+) card rows\).*counted used (\d+); card size mini \(chosen normal, stepped down\)/.exec(told)
  expect(m).toBeTruthy()
  const k = Number(m![2])
  expect(k).toBe(5)
  expect(Number(m![1])).toBe(Math.round((k * 1.1 + (k - 1) * 0.25) * 100) / 100)
  expect(Number(m![3])).toBeLessThanOrEqual(12)
})

// The saver's word at the end of the Desktop status line, beside the ⚡.
const saverWord = async (ui: any) => {
  const foot = await ui.find({ type: 'Box', key: 'band-statusline' })
  const k = kidsOfLine(foot).find((x: any) => keyOf(x) === 'band-saver')
  const textOf = (el: any): string => (typeof el === 'string' ? el : kidsOfLine(el).map(textOf).join(''))
  return k ? textOf(k) : undefined
}

test('the saver is a short word at the end of the Desktop status line (no row of its own) and the words in the terminal', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { crew_ui_mode: 'full' } })
  await start($)
  await $.command.run({ command: 'saver', args: 'on' })
  const desk = await mountDesktop($)
  expect(await desk.find({ type: 'Svg', alt: 'saver on' })).toBeUndefined()
  expect(await saverWord(desk)).toBe('● saver')
  await desk.unmount()
  // From ultra, /saver on steps down to the normal saver.
  await $.command.run({ command: 'saver', args: 'ultra' })
  const ultraDesk = await mountDesktop($)
  expect(await saverWord(ultraDesk)).toBe('● ultra-saver')
  await ultraDesk.unmount()
  const down = await $.command.run({ command: 'saver', args: 'on' })
  expect(JSON.stringify(down)).toContain('ultra-saver off')
  const downDesk = await mountDesktop($)
  expect(await saverWord(downDesk)).toBe('● saver')
  await downDesk.unmount()
  const term = await mount($)
  expect(await term.find({ type: 'Text', text: /saver on/ })).toBeDefined()
  await term.unmount()
})

test('the saver word on the Desktop line is a button: off (dim) -> saver -> ultra-saver -> off', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  const word = async () => {
    const d = await mountDesktop($)
    const w = await saverWord(d)
    await d.unmount()
    return w
  }
  const press = async () => {
    const d = await mountDesktop($)
    await d.press({ key: 'band-saver-btn' })
    await settle()
    await d.unmount()
  }
  expect(await word()).toBe('○ saver') // off, drawn dim
  await press()
  expect(JSON.stringify(await $.command.run({ command: 'saver', args: 'status' }))).toMatch(/saver (is )?on|ON/i)
  await press()
  expect(await word()).toBe('● ultra-saver')
  await press()
  expect(await word()).toBe('○ saver')
  expect(s.toasts.length).toBeGreaterThanOrEqual(3)
})

const SAVER_HIT = [{ kind: 'five_hour', percentUsed: 82, resetsAt: '2026-10-28T21:40:00Z' }]
async function askSaver($: any) {
  await $.session.measure({ context: { window: 1_000_000, tokens: 100_000, percent: 10 }, rateLimits: SAVER_HIT, changed: ['rateLimits'] })
  await settle()
}

test('the saver question on Desktop is the quiet card: topic, two chips, one note, four plain buttons; the terminal keeps its strip', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_SAVER: 'on' }, rateLimits: SAVER_HIT })
  await start($)
  await askSaver($)
  const desk = await mountDesktop($)
  expect(await desk.find({ type: 'Box', key: 'ask-card' })).toBeDefined()
  expect(await desk.find({ type: 'Text', text: /crew-chief asks: / })).toBeUndefined()
  expect(await desk.find({ type: 'Text', text: 'Token saver' })).toBeDefined()
  expect(await desk.find({ type: 'Text', text: 'Turn on the saver for this session?' })).toBeDefined()
  const chips = (await desk.findAll({ type: 'Text' })).filter((x: any) => x.props?.backgroundColor === 'rgba(255,255,255,.13)')
  expect(chips.map((x: any) => x.text.trim())[0]).toBe('5-hour 82%')
  expect(chips.length).toBeLessThanOrEqual(2)
  expect(chips.some((x: any) => /^ Resets in /.test(x.text))).toBe(true)
  expect(await desk.find({ type: 'Text', text: /^Saver: Opus agents medium.*Ultra: agents skip Opus$/ })).toBeDefined()
  expect(await desk.find({ type: 'Svg', alt: /leaf|shield|^82%/ })).toBeUndefined() // no icons, no meter
  expect(await desk.find({ type: 'Text', text: ' ULTRA ' })).toBeUndefined()
  const buttons = (await desk.findAll({ type: 'Button' })).filter((b: any) => /^ask-\d$/.test(keyOf(b) ?? ''))
  expect(buttons.map((b: any) => b.props.label)).toEqual(['Turn on saver', 'Ultra', 'Not now', "Don't ask again"])
  expect(buttons.map((b: any) => b.props.hotkey)).toEqual(['1', '2', '3', '4'])
  expect(buttons[0].props.variant).toBe('primary')
  expect(buttons[1].props.variant).toBe('secondary')
  expect(buttons[3].props.plain).toBe(true)
  await desk.unmount()
  const term = await mount($)
  expect(await term.find({ type: 'Svg' })).toBeUndefined()
  const strip = await term.find({ type: 'Text', text: /crew-chief asks: Your 5-hour limit is 82% used\..*Turn on the token saver for this session\?/ })
  expect(strip?.props?.backgroundColor).toBe('#e08ef0') // the lilac strip, as before
  const keys = (await term.findAll({ type: 'Button' })).filter((b: any) => /^ask-\d$/.test(keyOf(b) ?? ''))
  expect(keys.map((b: any) => b.text)).toEqual(['1 Turn on saver', '2 Ultra-saver', '3 Not now', "4 Don't ask again this session"])
  await term.unmount()
  const again = await mountDesktop($)
  await again.press({ key: 'ask-2' }) // the short 'Ultra' answers the same as the terminal's 2
  await settle()
  await again.unmount()
  const after = await mountDesktop($)
  expect(await saverWord(after)).toBe('● ultra-saver')
  await after.unmount()
})

test('Desktop: a question and five agents in a small band: the question\'s rows come first, the cards give way, the status line stays', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_SAVER: 'on' }, surfaces: ['desktop'], rateLimits: SAVER_HIT })
  await start($)
  for (let i = 1; i <= 5; i++) {
    s.agents.push({ id: 'a' + i, type: 'crew-chief:scanner', status: 'running', description: 'a task' })
    await step($, s, 'a' + i, 'claude-haiku-5-5', 'low')
  }
  await askSaver($)
  // maxRows 12: the frame (2), the status line (1), the status row (1) and the question card (6: its frame, head,
  // facts, answers and the gap after it) leave 2 rows, too few for a row of cards: no card is forced in to push
  // the question out of view; all five agents are the '+5 more' chip.
  const draw = async (maxRows: number) => {
    const desk = await $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'AbovePrompt', props: { ...PROPS, maxRows }, viewport: { columns: 105, rows: 40 } })
    const ask = await desk.find({ type: 'Box', key: 'ask-card' })
    const cards = (await desk.findAll({ type: 'Box' })).filter((b: any) => /^agentrow-/.test(keyOf(b) ?? ''))
    // '+N more ›' (the line a press opens the pane with) where it has a row; else the small chip in the status row.
    const more = await desk.find({ type: 'Text', text: new RegExp(`^\\+${5 - cards.length} more( ›)?$`) })
    const kids = kidsOfLine(await desk.find({ type: 'Box', key: 'band-with-line' }))
    await desk.unmount()
    return { ask: ask !== undefined, cards: cards.length, more: more !== undefined, last: keyOf(kids[kids.length - 1]) }
  }
  expect(await draw(12)).toEqual({ ask: true, cards: 0, more: true, last: 'band-statusline' })
  // More room: the cards step down until all five fit under the question (mini at the least), none hidden, the
  // status line still last.
  const roomy = await draw(16)
  expect(roomy.ask).toBe(true)
  expect(roomy.cards).toBe(5)
  expect(roomy.last).toBe('band-statusline')
})

test('Desktop: seven agents in a small band keep one layout on every drawing: the cards step down to mini, the rows past the room are one "+N more ›" line, the status line last', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'] })
  await start($)
  for (let i = 1; i <= 7; i++) {
    s.agents.push({ id: 'a' + i, type: 'crew-chief:scanner', status: 'running', description: 'a task' })
    await step($, s, 'a' + i, 'claude-haiku-5-5', 'low')
  }
  // maxRows 14: the frame (2), the status line (1) and the busy row (1 and its gap) leave about 9 rows: seven normal
  // or compact cards do not fit, nor seven mini lines (7 x 1.1 and the gaps): five mini lines and '+2 more ›'.
  const draw = async () => {
    const ui = await $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'AbovePrompt', props: { ...PROPS, maxRows: 14, bodyColumns: 145 }, viewport: { columns: 150, rows: 40 } })
    const busy = await ui.find({ type: 'Text', text: /7 agents running/ })
    const lines = (await Promise.all([0, 1, 2, 3, 4, 5, 6].map((r) => ui.find({ type: 'Box', key: `agentline-0-${r}` })))) as any[]
    const kids = kidsOfLine(await ui.find({ type: 'Box', key: 'band-with-line' }))
    const body = kidsOfLine(kidsOfLine(await ui.find({ type: 'Box', key: 'band-body' }))[0])
    const cells = lines.filter(Boolean).flatMap(kidsOf).map((c: any) => keyOf(c))
    const more = await ui.find({ type: 'Button', key: 'band-more-btn' })
    const faces = (await ui.findAll({ type: 'Svg' })).filter((x: any) => x.props.isInteractive === true).map((x: any) => x.props.source)
    const framed = (await ui.findAll({ type: 'Box' })).filter((b: any) => /^agentrow-/.test(keyOf(b) ?? '') && b.props?.borderStyle !== undefined).length
    await ui.unmount()
    return { busy: busy !== undefined, rows: lines.filter(Boolean).length, cells, last: keyOf(kids[kids.length - 1]), lastInBody: keyOf(body[body.length - 1]), moreText: more?.props?.label, faces, framed }
  }
  const first = await draw()
  expect(first.busy).toBe(true)
  expect(first.last).toBe('band-statusline')
  expect(first.rows).toBe(5) // mini: one agent a line
  expect(first.cells).toEqual(['agentrow-a1', 'agentrow-a2', 'agentrow-a3', 'agentrow-a4', 'agentrow-a5'])
  expect(first.framed).toBe(0) // mini: no frame
  expect(first.faces.length).toBe(0) // mini: no face
  expect(first.moreText).toBe('+2 more ›')
  expect(first.lastInBody).toBe('band-more') // the last line of the body, right above the status line
  const told = String((await $.command.run({ command: 'crew-ui', args: 'why' }))?.text ?? '')
  expect(told).toContain("card size mini (chosen normal, mini, cut, 2 in '+N more')")
  // Two more drawings, the clock moving on as the agents' events redraw the band: the same layout.
  for (const ms of [2500, 5000]) {
    await s.clock.advance(ms)
    expect(await draw()).toEqual(first)
  }
})

test('Desktop card sizes: spacious, comfortable and normal show the same parts with less air; compact a 24 px face and one line; mini one line, no frame, no face', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:deep-reader', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'high')
  const look = async (size: string) => {
    await $.command.run({ command: 'crew-config', args: 'set panel.density ' + size })
    const ui = await mountDesktop($, { maxRows: 30 })
    const card = await ui.find({ type: 'Box', key: 'agentrow-a1' })
    const svgs = await ui.findAll({ type: 'Svg' })
    const face = svgs.find((x: any) => x.props.alt === 'deep-reader')
    const bar = svgs.find((x: any) => x.props.alt === 'no estimate')
    const out = {
      border: card?.props?.borderStyle,
      padY: card?.props?.paddingY,
      face: face ? [face.props.width, face.props.isInteractive === true] : undefined,
      bar: bar?.props?.width,
      model: (await ui.find({ type: 'Text', text: /^Sonnet 5\.5$/ })) !== undefined,
      dots: (await ui.find({ type: 'Text', text: /^●●●○○$/ })) !== undefined,
      effort: (await ui.find({ type: 'Text', text: /^High$/ })) !== undefined,
      figs: (await ui.find({ type: 'Box', key: 'figs' })) !== undefined,
      open: (await ui.find({ type: 'Box', key: 'open' })) !== undefined,
      last: keyOf(kidsOfLine(await ui.find({ type: 'Box', key: 'band-with-line' })).slice(-1)[0]),
    }
    await ui.unmount()
    return out
  }
  const large = { border: 'round', face: [40, true], bar: 132, model: true, dots: true, effort: true, figs: true, open: true, last: 'band-statusline' }
  expect(await look('spacious')).toEqual({ ...large, padY: 'sm' })
  expect(await look('comfortable')).toEqual({ ...large, padY: 'xs' })
  expect(await look('normal')).toEqual({ ...large, padY: undefined })
  // compact keeps the small moving face and the dots; the model, the effort word, the step and the time go.
  expect(await look('compact')).toEqual({ border: 'round', padY: undefined, face: [24, true], bar: 64, model: false, dots: true, effort: false, figs: false, open: true, last: 'band-statusline' })
  expect(await look('mini')).toEqual({ border: undefined, padY: undefined, face: undefined, bar: 48, model: false, dots: true, effort: false, figs: false, open: true, last: 'band-statusline' })
  // The terminal never reads it: the line as before.
  const term = await mount($)
  expect(await term.find({ type: 'Svg' })).toBeUndefined()
  expect(await term.find({ type: 'Text', text: /deep-reader/ })).toBeDefined()
  await term.unmount()
})

test('Desktop card sizes step down when the chosen one does not fit (never above it), and the why line says so', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_PANEL_DENSITY: 'spacious' } })
  await start($)
  for (const id of ['a1', 'a2', 'a3']) {
    s.agents.push({ id, type: 'crew-chief:scanner', status: 'running', description: 'a task' })
    await step($, s, id, 'claude-haiku-5-5', 'low')
  }
  const sizeAt = async (maxRows: number) => {
    const ui = await mountDesktop($, { maxRows })
    const cards = (await ui.findAll({ type: 'Box' })).filter((b: any) => /^agentrow-/.test(keyOf(b) ?? '')).length
    const last = keyOf(kidsOfLine(await ui.find({ type: 'Box', key: 'band-with-line' })).slice(-1)[0])
    await ui.unmount()
    const told = String((await $.command.run({ command: 'crew-ui', args: 'why' }))?.text ?? '')
    return { size: /card size (\w+) \(chosen (\w+)/.exec(told)?.slice(1, 3), cards, last }
  }
  expect(await sizeAt(40)).toEqual({ size: ['spacious', 'spacious'], cards: 3, last: 'band-statusline' })
  const small = await sizeAt(9)
  expect(small.size?.[1]).toBe('spacious')
  expect(small.size?.[0]).not.toBe('spacious')
  expect(small.cards).toBe(3) // none hidden: a smaller size fits them all
  expect(small.last).toBe('band-statusline')
})

// Every element's place (type and key, or its index) down to it, and every picture's props by that place.
function shape(tree: any): { boxes: string[]; svgs: Record<string, unknown> } {
  const boxes: string[] = []
  const svgs: Record<string, unknown> = {}
  const walk = (el: any, path: string, i: number) => {
    if (!el || typeof el !== 'object') return
    const here = path + '/' + el.type + ':' + (el.props?.key ?? '#' + i)
    if (el.type === 'Box') boxes.push(here)
    if (el.type === 'Svg') svgs[here] = JSON.parse(JSON.stringify(el.props))
    kidsOf(el).forEach((c: any, j: number) => walk(c, here, j))
  }
  walk(tree, '', 0)
  return { boxes, svgs }
}
const cardTime = async (ui: any) => {
  const box = await ui.find({ type: 'Box', key: 'time' })
  return box ? kidsOf(box).map((x: any) => kidsOf(x).join('')).join('') : undefined
}

test('Desktop: a running agent\'s seconds tick once a second; a tick changes only the time, no picture, prop or key', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { crew_ui_mode: 'full' }, surfaces: ['desktop'] })
  await start($)
  await $.command.run({ command: 'saver', args: 'on' }) // the saver badge too: no picture of the band may follow the clock
  s.agents.push({ id: 'a1', type: 'crew-chief:deep-reader', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  await s.clock.advance(4000)
  const desk = await mountDesktop($, { maxRows: 30 })
  const at = async () => ({ ...shape(await desk.drawn()), time: await cardTime(desk) })
  const t0 = await at()
  expect(Object.keys(t0.svgs).some((k) => /agentface-a1\/Svg/.test(k))).toBe(true)
  expect(Object.keys(t0.svgs).some((k) => /agentbar-a1\/Svg/.test(k))).toBe(true)
  // Nothing happens but the clock: the ticker alone redraws, and only the time moves.
  await s.clock.advance(1000)
  const t1 = await at()
  expect(t1.time).not.toBe(t0.time)
  expect(t1.svgs).toEqual(t0.svgs)
  expect(t1.boxes).toEqual(t0.boxes)
  await s.clock.advance(1000)
  const t2 = await at()
  expect(new Set([t0.time, t1.time, t2.time]).size).toBe(3)
  expect(t2.svgs).toEqual(t0.svgs)
  expect(t2.boxes).toEqual(t0.boxes)
  await desk.unmount()
})

test('Desktop: no tick while the band is collapsed or no agent runs', async ($, on) => {
  // Every drawing of the band reads the agent list: counted here, it says whether the band was drawn again.
  let calls = 0
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'] })
  const list: any[] = []
  Object.defineProperty(s, 'agents', {
    get: () => {
      calls++
      return list
    },
  })
  await start($)
  list.push({ id: 'a1', type: 'crew-chief:deep-reader', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  await s.clock.advance(4000)
  calls = 0
  const folded = await mountDesktop($, { maxRows: 30, isCollapsed: true })
  expect(calls).toBeGreaterThan(0) // the counter sees the drawings
  const before = await cardTime(folded)
  calls = 0
  await s.clock.advance(3000)
  expect(await cardTime(folded)).toBe(before) // not drawn again: the seconds stand still while nothing shows them
  expect(calls).toBe(0)
  await folded.unmount()
  // The agent ends: the last drawing has no card, and the ticker stops.
  const open = await mountDesktop($, { maxRows: 30 })
  list.length = 0
  calls = 0
  await s.clock.advance(1000) // one tick draws the band without the card
  expect(calls).toBeGreaterThan(0)
  calls = 0
  await s.clock.advance(5000)
  expect(calls).toBe(0)
  await open.unmount()
})

// ---- the status line at the foot of the band on the Desktop app (ui.statusline) ------------------------------

const kidsOfLine = (el: any): any[] => (Array.isArray(el?.props?.children) ? el.props.children : Array.isArray(el?.children) ? el.children : [])
const keyOf = (el: any) => el?.props?.key ?? el?.key
// The text the line shows (a part's hover detail, drawn `display: 'none'` until the pointer is on it, left out).
const visText = (el: any): string => (typeof el === 'string' ? el : el?.props?.display === 'none' ? '' : kidsOfLine(el).map(visText).join(''))
const lineTexts = async (ui: any) => {
  const foot = await ui.find({ type: 'Box', key: 'band-statusline-text' })
  return foot ? kidsOfLine(foot).map(visText).join('') : undefined
}

test('Desktop: the status line is the band\'s last element, under the agent cards, with folder, branch, windows, context, tokens, model and effort', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], cwd: '/Users/me/projects/shop', branch: 'feature/cart' })
  await start($)
  await step($, s, undefined as any, 'claude-haiku-5-5', 'medium') // the main loop's request: model and effort
  s.agents.push({ id: 'a1', type: 'crew-chief:deep-reader', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'high')
  const desk = await mountDesktop($)
  const kids = kidsOfLine(await desk.find({ type: 'Box', key: 'band-with-line' }))
  expect(keyOf(kids[kids.length - 1])).toBe('band-statusline')
  expect(kids.length).toBe(2) // the framed band (the cards), then the line
  expect(await desk.find({ type: 'Box', key: 'agentcards-0' })).toBeDefined()
  expect(await lineTexts(desk)).toBe('shop   |   feature/cart   |   5h: %4 ~4h 20m   |   7d: %96 ~5d 13h   |   ctx:10%   |   100k   |   Haiku 5.5 ●●○○○ Medium')
  expect((await desk.find({ type: 'Text', text: 'shop' }))?.props?.color).toBe('#ff3030')
  expect((await desk.find({ type: 'Text', text: 'feature/cart' }))?.props?.color).toBe('#2ecc40')
  // Not twice: the status row does not show the context or the windows again.
  expect(await desk.find({ type: 'Text', text: /^96%$/ })).toBeUndefined()
  await desk.unmount()
})

test('Desktop with no agent and nothing to say: the band is the status line alone', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], branch: 'main', rateLimits: [{ kind: 'seven_day', percentUsed: 47, resetsAt: '2026-11-01T12:00:00Z' }] })
  await start($)
  const desk = await mountDesktop($)
  const ours = await desk.find({ type: 'Box', key: 'band-with-line' })
  expect(kidsOfLine(ours).map(keyOf)).toEqual(['band-statusline']) // no empty frame above it
  expect(await lineTexts(desk)).toBe('work   |   main   |   7d: %47 ~3d 16h   |   ctx:10%   |   100k   |   Sonnet 5.5')
  await desk.unmount()
})

test('ui.statusline off: no line, and with nothing else to say nothing of ours is drawn', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], branch: 'main', rateLimits: [] })
  await start($)
  const r = await $.command.run({ command: 'crew-config', args: 'set ui.statusline off' })
  expect(JSON.stringify(r)).toContain('ui.statusline = off')
  const desk = await mountDesktop($)
  expect(await desk.find({ type: 'Box', key: 'band-statusline' })).toBeUndefined()
  expect(await desk.find({ type: 'Box', key: 'band-with-line' })).toBeUndefined()
  expect(await desk.find({ type: 'Text', text: /^ctx:/ })).toBeUndefined()
  await desk.unmount()
})

test('the terminal never gets the status line', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['terminal', 'desktop'], branch: 'main' })
  await start($)
  const term = await mount($)
  expect(await term.find({ type: 'Box', key: 'band-statusline' })).toBeUndefined()
  expect(await term.find({ type: 'Text', text: /^ctx:/ })).toBeUndefined()
  expect(await term.find({ type: 'Text', text: 'main' })).toBeUndefined()
  await term.unmount()
})

test('a spare folder of the Desktop app is never named; the next main turn reads the folder again', async ($, on) => {
  const opts: Opts = { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], branch: 'main', rateLimits: [], cwd: '/Users/me/.claude/spares/spare-ab12' }
  harness(on, opts)
  await start($)
  const desk = await mountDesktop($)
  expect(await lineTexts(desk)).toBe('main   |   ctx:10%   |   100k   |   Sonnet 5.5')
  await desk.unmount()
  opts.cwd = '/Users/me/projects/shop'
  await $.turn.start({ turnId: 'main-2', text: 'hi' })
  const again = await mountDesktop($)
  expect(await lineTexts(again)).toBe('shop   |   main   |   ctx:10%   |   100k   |   Sonnet 5.5')
  await again.unmount()
})

// ---- performance mode in one action: /crew-perf and the toggle at the end of the Desktop status line ---------

const implementerFace = async ($: any) => {
  const desk = await mountDesktop($)
  const face = (await desk.findAll({ type: 'Svg' })).find((x: any) => x.props.alt === 'implementer')
  await desk.unmount()
  return face?.props?.source as string
}
const keyframes = (src: string) => {
  const P = /\.(c\w+?)a\{animation:none/.exec(src)![1]
  return [...src.matchAll(/@keyframes (\w+)\{/g)].map((m) => m[1].slice(P.length))
}
const perfButton = async (ui: any) => {
  const foot = await ui.find({ type: 'Box', key: 'band-statusline' })
  return kidsOfLine(foot).find((k: any) => keyOf(k) === 'band-perf')
}

// A theme mod that reads perf-mode.json announces itself in ~/.claude/perf-mode.readers/<name>.json; without one
// the ⚡ only stills the agents. Adds the file to `files` and lists the folder from it; `read` also serves the reads.
const readerAt = (daysAgo: number) => new Date(NOW - daysAgo * 86_400_000).toISOString()
function withReader(on: any, files: Record<string, string> = {}, opts: { home?: string; at?: string; read?: boolean; text?: string } = {}) {
  const dir = `${opts.home ?? '/home/t'}/.claude/perf-mode.readers`
  files[`${dir}/a-theme.json`] = opts.text ?? JSON.stringify({ name: 'a-theme', theme: true, at: opts.at ?? readerAt(1) })
  on('fs.list', ($: any, e: any) => ({ value: Object.keys(files).filter((k) => k.startsWith(e.path + '/')).map((k) => ({ name: k.slice(e.path.length + 1), kind: 'file', size: 1, mtimeMs: 0, isLink: false })) }))
  if (opts.read !== false) on('fs.read', ($: any, e: any) => (e.path in files ? { value: files[e.path] } : { deny: 'ENOENT: no such file' }))
  return files
}

const perfToasts = (s: any) => s.toasts.filter((x: string) => /^Performan/.test(x))
const askButtons = async (ui: any) => (await ui.findAll({ type: 'Button' })).filter((b: any) => /^ask-\d$/.test(keyOf(b) ?? ''))

test('/crew-perf all|agents|theme|off sets panel.perf directly, on is all, it is saved as /crew-config saves it, and it answers in the person\'s language', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'tr', HOME: '/home/t' }, surfaces: ['desktop'] })
  withReader(on)
  await start($)
  const said: Record<string, string> = {
    all: 'Performans modu hepsi için açık: ajanlar ve tema duruyor.',
    agents: 'Performans modu sadece ajanlar için açık: ajanlar duruyor, tema hareketli.',
    theme: 'Performans modu sadece tema için açık: tema duruyor, ajanlar hareketli.',
    off: 'Performans modu kapalı: ajanlar ve tema hareketli.',
  }
  for (const scope of ['agents', 'theme', 'all', 'off']) {
    const r = await $.command.run({ command: 'crew-perf', args: scope })
    expect(JSON.stringify(r)).toContain(said[scope])
    expect(s.stored.cfg_panel_perf).toBe(scope)
  }
  await $.command.run({ command: 'crew-perf', args: 'on' })
  expect(s.stored.cfg_panel_perf).toBe('all')
  expect(JSON.stringify(await $.command.run({ command: 'crew-config', args: '' }))).toContain('panel.perf = all [saved]')
  const bad = await $.command.run({ command: 'crew-perf', args: 'maybe' })
  expect(JSON.stringify(bad)).toContain('/crew-perf all | agents | theme | off')
  expect(s.stored.cfg_panel_perf).toBe('all')
  expect(perfToasts(s)).toEqual([
    'Performans modu — ajanlar duruyor, tema hareketli',
    'Performans modu — tema duruyor, ajanlar hareketli',
    'Performans modu — ajanlar ve tema duruyor',
    'Performans modu kapalı — ajanlar ve tema hareketli',
    'Performans modu — ajanlar ve tema duruyor',
  ]) // one toast a change, saying what is now still; a refused change only answers
})

test('/crew-perf answers in English by default', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en' } })
  await start($)
  expect(JSON.stringify(await $.command.run({ command: 'crew-perf', args: 'agents' }))).toContain('Performance mode on for the agents only')
  expect(JSON.stringify(await $.command.run({ command: 'crew-perf', args: 'off' }))).toContain('Performance mode off')
})

test('/crew-perf with no argument asks the same question in the band; its answer sets the scope', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'tr', HOME: '/home/t' }, surfaces: ['desktop'], branch: 'main' })
  withReader(on)
  await start($)
  const r = await $.command.run({ command: 'crew-perf', args: '' })
  expect(JSON.stringify(r)).toContain("neyin duracağını prompt'un üstünden seç")
  expect(s.stored.cfg_panel_perf).toBeUndefined() // nothing changes until it is answered
  const desk = await mountDesktop($)
  expect(await desk.find({ type: 'Box', key: 'ask-card' })).toBeDefined()
  expect((await askButtons(desk)).map((b: any) => b.text)).toEqual(['Hepsi (ajanlar + tema)', 'Sadece ajanlar', 'Sadece tema']) // no Kapat while off
  await desk.press({ key: 'ask-3' })
  await settle()
  await desk.unmount()
  expect(s.stored.cfg_panel_perf).toBe('theme')
  expect(perfToasts(s)).toEqual(['Performans modu — tema duruyor, ajanlar hareketli'])
})

test('/crew-perf, /crew-config and session start write ~/.claude/perf-mode.json for other mods, and a failed write never fails the toggle', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en', HOME: '/home/t' } })
  const writes: Array<{ path: string; text: string }> = []
  let fail = false
  on('fs.write', ($: any, e: any) => {
    if (fail) return { deny: 'EACCES: permission denied' }
    writes.push({ path: e.path, text: e.text })
    return { value: undefined }
  })
  const file = '/home/t/.claude/perf-mode.json'
  const last = () => {
    const mine = writes.filter((w) => w.path === file)
    return JSON.parse(mine[mine.length - 1].text)
  }
  on('fs.exists', ($: any, e: any) => ({ value: writes.some((w) => w.path === e.path) }))
  const readers = withReader(on, {}, { read: false })
  on('fs.read', ($: any, e: any) => {
    if (e.path in readers) return { value: readers[e.path] }
    const mine = writes.filter((w) => w.path === e.path)
    return mine.length > 0 ? { value: mine[mine.length - 1].text } : { deny: 'ENOENT: no such file' }
  })
  await start($)
  await settle()
  expect(writes).toEqual([]) // no file and the mode off: a missing file already reads as off
  await $.command.run({ command: 'crew-perf', args: 'on' })
  expect(last()).toMatchObject({ on: true, agents: true, theme: true })
  expect(last().at).toMatch(/^\d{4}-\d\d-\d\dT/)
  await $.command.run({ command: 'crew-perf', args: 'agents' })
  expect(last()).toMatchObject({ on: false, agents: true, theme: false }) // "on" mirrors the theme part
  await $.command.run({ command: 'crew-perf', args: 'theme' })
  expect(last()).toMatchObject({ on: true, agents: false, theme: true })
  await $.command.run({ command: 'crew-config', args: 'set panel.perf off' })
  expect(last()).toMatchObject({ on: false, agents: false, theme: false })
  await $.command.run({ command: 'crew-config', args: 'set panel.perf on' })
  expect(last()).toMatchObject({ on: true, agents: true, theme: true })
  await $.command.run({ command: 'crew-config', args: 'reset panel.perf' })
  expect(last()).toMatchObject({ on: false, agents: false, theme: false })
  fail = true
  const r = await $.command.run({ command: 'crew-perf', args: 'all' })
  expect(JSON.stringify(r)).toContain('Performance mode on for everything')
  expect(s.stored.cfg_panel_perf).toBe('all')
})

test('session start writes ~/.claude/perf-mode.json only when it says otherwise than panel.perf', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on', HOME: '/home/t' }, store: { cfg_panel_perf: 'on' } })
  const file = '/home/t/.claude/perf-mode.json'
  const files: Record<string, string> = { [file]: '{"on":false,"at":"2026-11-01T00:00:00.000Z"}' }
  const writes: string[] = []
  on('fs.exists', ($: any, e: any) => ({ value: e.path in files }))
  on('fs.read', ($: any, e: any) => (e.path in files ? { value: files[e.path] } : { deny: 'ENOENT: no such file' }))
  on('fs.write', ($: any, e: any) => {
    writes.push(e.path)
    files[e.path] = e.text
    return { value: undefined }
  })
  await start($)
  await settle()
  expect(writes).toEqual([file])
  expect(JSON.parse(files[file])).toMatchObject({ on: true, agents: true, theme: true })
})

test('Desktop: a press on the ⚡ asks what to still (no change until answered); each answer sets the scope, and the face and perf-mode.json follow', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en', HOME: '/home/t' }, surfaces: ['desktop'], branch: 'main' })
  const files: Record<string, string> = {}
  on('fs.exists', ($: any, e: any) => ({ value: e.path in files }))
  on('fs.read', ($: any, e: any) => (e.path in files ? { value: files[e.path] } : { deny: 'ENOENT: no such file' }))
  on('fs.write', ($: any, e: any) => {
    files[e.path] = e.text
    return { value: undefined }
  })
  const file = () => JSON.parse(files['/home/t/.claude/perf-mode.json'])
  withReader(on, files, { read: false })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:implementer', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  expect(keyframes(await implementerFace($))).toContain('ham')
  const desk = await mountDesktop($)
  const off = await perfButton(desk)
  expect(off?.props?.dimColor).toBe(true) // dim when off
  const foot = kidsOfLine(await desk.find({ type: 'Box', key: 'band-statusline' }))
  expect(keyOf(foot[foot.length - 1])).toBe('band-perf') // at the line's right end
  await desk.press({ key: 'band-perf' })
  await settle()
  await desk.unmount()
  expect(s.stored.cfg_panel_perf_desktop).toBeUndefined() // a question, not a toggle
  // [answer index, the buttons shown, the scope, the face still, the file]
  const steps: Array<[number, string[], string, boolean, object, string]> = [
    [2, ['All (agents + theme)', 'Agents only', 'Theme only'], 'agents', true, { on: false, agents: true, theme: false }, '⚡a'],
    [3, ['All (agents + theme)', 'Agents only ✓', 'Theme only', 'Turn off'], 'theme', false, { on: true, agents: false, theme: true }, '⚡t'],
    [1, ['All (agents + theme)', 'Agents only', 'Theme only ✓', 'Turn off'], 'all', true, { on: true, agents: true, theme: true }, '⚡'],
    [4, ['All (agents + theme) ✓', 'Agents only', 'Theme only', 'Turn off'], 'off', false, { on: false, agents: false, theme: false }, '⚡'],
  ]
  for (const [i, [answer, shown, scope, still, written, icon]] of steps.entries()) {
    if (i > 0) {
      const ui = await mountDesktop($)
      await ui.press({ key: 'band-perf' })
      await settle()
      await ui.unmount()
    }
    const asking = await mountDesktop($)
    expect(await asking.find({ type: 'Box', key: 'ask-card' })).toBeDefined()
    expect((await askButtons(asking)).map((b: any) => b.text)).toEqual(shown)
    await asking.press({ key: 'ask-' + answer })
    await settle()
    await asking.unmount()
    expect(s.stored.cfg_panel_perf_desktop).toBe(scope)
    expect(s.stored.cfg_panel_perf).toBeUndefined() // the ⚡ is a Desktop press: the terminal's shared value is left alone
    const face = await implementerFace($)
    if (still) expect(face).not.toMatch(/@keyframes|animation/)
    else expect(keyframes(face)).toContain('ham')
    expect(file()).toMatchObject(written)
    const lit = await mountDesktop($)
    const btn = await perfButton(lit)
    expect(btn?.props?.label).toBe(icon)
    expect(btn?.props?.dimColor).toBe(scope === 'off' ? true : undefined)
    expect(kidsOfLine(btn)[0]?.props?.weight).toBe(scope === 'all' ? 'bold' : undefined)
    expect(await lit.find({ type: 'Box', key: 'ask-card' })).toBeUndefined()
    await lit.unmount()
  }
  expect(perfToasts(s)).toEqual([
    'Performance mode — agents still, theme moves',
    'Performance mode — theme still, agents move',
    'Performance mode — agents and theme still',
    'Performance mode off — agents and theme move',
  ]) // one toast an answer
})

test('the perf question: no answer by the deadline, or a second ⚡ press, closes it and changes nothing', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en', HOME: '/home/t' }, surfaces: ['desktop'], branch: 'main', store: { cfg_panel_perf: 'agents' } })
  withReader(on)
  await start($)
  let desk = await mountDesktop($)
  await desk.press({ key: 'band-perf' })
  await settle()
  await desk.unmount()
  desk = await mountDesktop($)
  expect(await desk.find({ type: 'Box', key: 'ask-card' })).toBeDefined()
  await desk.unmount()
  await s.clock.advance(20 * 60_000 + 1000)
  await settle()
  desk = await mountDesktop($)
  expect(await desk.find({ type: 'Box', key: 'ask-card' })).toBeUndefined()
  await desk.unmount()
  expect(s.stored.cfg_panel_perf).toBe('agents')
  expect(s.toasts).toContain('Performance mode question unanswered: nothing was changed.')
  expect(s.toasts.some((x: string) => /treated as/.test(x))).toBe(false) // no answer was picked for it
  // A second press while it is open: closed, nothing changed.
  desk = await mountDesktop($)
  await desk.press({ key: 'band-perf' })
  await settle()
  await desk.unmount()
  desk = await mountDesktop($)
  expect(await desk.find({ type: 'Box', key: 'ask-card' })).toBeDefined()
  await desk.press({ key: 'band-perf' })
  await settle()
  await desk.unmount()
  desk = await mountDesktop($)
  expect(await desk.find({ type: 'Box', key: 'ask-card' })).toBeUndefined()
  await desk.unmount()
  expect(s.stored.cfg_panel_perf).toBe('agents')
  expect(s.toasts).toContain('Performance mode question closed: nothing was changed.')
  expect(perfToasts(s).filter((x: string) => x.startsWith('Performance mode —') || x.startsWith('Performance mode off'))).toEqual([])
})

test('the toggle draws the ⚡ alone: its label names it, no "perf" word is drawn', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], branch: 'main' })
  await start($)
  const desk = await mountDesktop($)
  const btn = await desk.find({ type: 'Button', key: 'band-perf' })
  expect(btn?.text).toBe('⚡')
  expect(btn?.props?.label).toBe('⚡')
  expect(await desk.find({ type: 'Text', text: /perf/ })).toBeUndefined()
  await desk.unmount()
})

test('Desktop: the compact key sits at the status line\'s end beside the ⚡, small, not in the frame; gone while an agent is on the band', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_COMPACT: 'on' }, surfaces: ['desktop'], branch: 'main', tokens: 500_000 })
  await start($)
  let desk = await mountDesktop($)
  const foot = kidsOfLine(await desk.find({ type: 'Box', key: 'band-statusline' })).map(keyOf)
  expect(foot.slice(-3)).toEqual(['band-compact', 'band-settings', 'band-perf'])
  const key = await desk.find({ type: 'Button', key: 'band-compact' })
  expect(key?.props?.plain).toBe(true)
  expect(key?.props?.variant).toBeUndefined()
  expect(key?.text).toBe('⇣ ctx')
  expect((await desk.findAll({ type: 'Button' })).filter((b: any) => keyOf(b) !== 'band-perf' && keyOf(b) !== 'band-saver-btn' && keyOf(b) !== 'band-settings-btn').map(keyOf)).toEqual(['band-compact']) // only once
  await desk.unmount()
  for (const status of ['pending', 'running', 'waiting']) {
    s.agents = [{ id: 'a1', type: 'crew-chief:implementer', status, description: 'job' }]
    desk = await mountDesktop($)
    expect(await desk.find({ type: 'Button', key: 'band-compact' })).toBeUndefined()
    await desk.unmount()
  }
  s.agents = [{ id: 'a1', type: 'crew-chief:implementer', status: 'completed', description: 'job' }]
  desk = await mountDesktop($)
  expect(await desk.find({ type: 'Button', key: 'band-compact' })).toBeDefined()
  await desk.unmount()
})

test('a card shows no model until the agent\'s first request names it, then the model and its effort', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'] })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:implementer', status: 'running', description: 'a task' })
  let desk = await mountDesktop($, { maxRows: 12 })
  expect(await desk.find({ type: 'Text', text: /implementer/ })).toBeDefined()
  expect(await desk.find({ type: 'Text', text: 'starting' })).toBeUndefined()
  expect(await desk.find({ type: 'Text', text: /Haiku/ })).toBeUndefined() // (the status line holds the main loop's Sonnet)
  await desk.unmount()
  await step($, s, 'a1', 'claude-haiku-4-5', 'medium')
  desk = await mountDesktop($, { maxRows: 12 })
  expect(await desk.find({ type: 'Text', text: 'Haiku 4.5' })).toBeDefined()
  expect(await desk.find({ type: 'Text', text: 'Medium' })).toBeDefined()
  await desk.unmount()
})

test('CREW_CHIEF_PANEL_PERF set: /crew-perf and the toggle say the environment wins, ask nothing and change nothing', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_PANEL_PERF: 'theme', CREW_CHIEF_LANG: 'en', HOME: '/home/t' }, surfaces: ['desktop'], branch: 'main' })
  withReader(on)
  await start($)
  for (const args of ['off', '']) {
    const r = await $.command.run({ command: 'crew-perf', args })
    expect(JSON.stringify(r)).toContain('CREW_CHIEF_PANEL_PERF=theme is set in the environment and wins')
  }
  expect(s.stored.cfg_panel_perf).toBeUndefined()
  const desk = await mountDesktop($, { maxRows: 12 })
  expect((await perfButton(desk))?.props?.label).toBe('⚡t') // the environment's scope is shown
  expect(await desk.find({ type: 'Box', key: 'ask-card' })).toBeUndefined()
  await desk.press({ key: 'band-perf' })
  await settle()
  await desk.unmount()
  const after = await mountDesktop($, { maxRows: 12 })
  expect(await after.find({ type: 'Box', key: 'ask-card' })).toBeUndefined()
  await after.unmount()
  expect(s.stored.cfg_panel_perf).toBeUndefined()
  expect(s.toasts.some((x: string) => x.includes('CREW_CHIEF_PANEL_PERF=theme is set in the environment and wins'))).toBe(true)
})

for (const [value, still] of [['agents', true], ['theme', false], ['on', true]] as const) {
  test(`CREW_CHIEF_PANEL_PERF=${value} ${still ? 'stills' : 'leaves moving'} the faces`, async ($, on) => {
    const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_PANEL_PERF: value, HOME: '/home/t' }, surfaces: ['desktop'], branch: 'main' })
    withReader(on)
    await start($)
    s.agents.push({ id: 'a1', type: 'crew-chief:implementer', status: 'running', description: 'a task' })
    await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
    const face = await implementerFace($)
    if (still) expect(face).not.toMatch(/@keyframes|animation/)
    else expect(keyframes(face)).toContain('ham')
  })
}

test('no theme mod reads perf-mode.json: the ⚡ switches the agents off <-> on without a question', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en', HOME: '/home/t' }, surfaces: ['desktop'], branch: 'main' })
  await start($)
  for (const [scope, icon] of [['agents', '⚡a'], ['off', '⚡']]) {
    const desk = await mountDesktop($)
    await desk.press({ key: 'band-perf' })
    await settle()
    await desk.unmount()
    expect(s.stored.cfg_panel_perf_desktop).toBe(scope)
    const after = await mountDesktop($)
    expect(await after.find({ type: 'Box', key: 'ask-card' })).toBeUndefined() // no question
    expect((await perfButton(after))?.props?.label).toBe(icon)
    await after.unmount()
  }
  expect(perfToasts(s)).toEqual(['Performance mode — agents still, theme moves', 'Performance mode off — agents and theme move'])
})

test('no theme mod reads perf-mode.json: /crew-perf theme|all is refused, on means the agents, no argument switches them', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en', HOME: '/home/t' }, surfaces: ['desktop'], branch: 'main' })
  await start($)
  for (const args of ['theme', 'all']) {
    const r = await $.command.run({ command: 'crew-perf', args })
    expect(JSON.stringify(r)).toContain('No theme mod reads ~/.claude/perf-mode.json here')
    expect(JSON.stringify(r)).toContain('docs/guide/performance.md')
    expect(s.stored.cfg_panel_perf).toBeUndefined()
  }
  expect(perfToasts(s)).toEqual([])
  await $.command.run({ command: 'crew-perf', args: 'on' })
  expect(s.stored.cfg_panel_perf).toBe('agents')
  await $.command.run({ command: 'crew-perf', args: '' })
  expect(s.stored.cfg_panel_perf).toBe('off')
  const desk = await mountDesktop($)
  expect(await desk.find({ type: 'Box', key: 'ask-card' })).toBeUndefined()
  await desk.unmount()
})

test('a fresh reader file brings the question back; a stale (20 days) or invalid one counts as none', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en', HOME: '/home/t' }, surfaces: ['desktop'], branch: 'main' })
  const files = withReader(on, {}, { at: readerAt(20) })
  files['/home/t/.claude/perf-mode.readers/broken.json'] = '{not json'
  files['/home/t/.claude/perf-mode.readers/no-theme.json'] = JSON.stringify({ name: 'x', theme: false, at: readerAt(0) })
  await start($)
  let desk = await mountDesktop($)
  await desk.press({ key: 'band-perf' })
  await settle()
  await desk.unmount()
  expect(s.stored.cfg_panel_perf_desktop).toBe('agents') // stale: toggled, not asked
  expect(JSON.stringify(await $.command.run({ command: 'crew-perf', args: 'theme' }))).toContain('No theme mod reads')
  files['/home/t/.claude/perf-mode.readers/a-theme.json'] = JSON.stringify({ name: 'a-theme', theme: true, at: readerAt(2) })
  desk = await mountDesktop($)
  await desk.press({ key: 'band-perf' })
  await settle()
  await desk.unmount()
  desk = await mountDesktop($)
  expect(await desk.find({ type: 'Box', key: 'ask-card' })).toBeDefined() // fresh: asked
  expect((await askButtons(desk)).map((b: any) => b.text)).toEqual(['All (agents + theme)', 'Agents only ✓', 'Theme only', 'Turn off'])
  await desk.unmount()
  expect(s.stored.cfg_panel_perf_desktop).toBe('agents')
  expect(s.stored.cfg_panel_perf).toBeUndefined()
  expect(JSON.stringify(await $.command.run({ command: 'crew-perf', args: 'theme' }))).toContain('Performance mode on for the theme only')
  expect(s.stored.cfg_panel_perf).toBe('theme')
})

test('no theme mod reads perf-mode.json: a saved theme or all works as agents, drawn and reported so', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en', HOME: '/home/t' }, surfaces: ['desktop'], branch: 'main', store: { cfg_panel_perf: 'theme' } })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:implementer', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  expect(await implementerFace($)).not.toMatch(/@keyframes|animation/) // the agents stand still
  const desk = await mountDesktop($)
  expect((await perfButton(desk))?.props?.label).toBe('⚡a')
  await desk.unmount()
  expect(JSON.stringify(await $.command.run({ command: 'crew-config', args: '' }))).toContain('panel.perf = theme [saved] (works as agents: no theme mod reads ~/.claude/perf-mode.json')
  expect(JSON.stringify(await $.command.run({ command: 'crew-config', args: 'set panel.perf all' }))).toContain('It works as agents')
})

test('the terminal has no performance mode toggle', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_UI_STATUSLINE: 'on' }, surfaces: ['terminal', 'desktop'], branch: 'main' })
  await start($)
  s.agents.push({ id: 'a1', type: 'crew-chief:implementer', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'medium')
  const term = await mount($)
  expect(await term.find({ type: 'Button', key: 'band-perf' })).toBeUndefined()
  expect(await term.find({ type: 'Text', text: /perf/ })).toBeUndefined()
  await term.unmount()
})

// ---- the mascot (mascot.on) ----------------------------------------------------------------------------------------
// A made-up drawing in the shape of the Studio's files (no real artwork in this repository): frames that take turns.
function mascotSample(state: string) {
  const frames = [0, 1].map((i) => `<g class="cm-frame cm-frame-${i}"><circle cx="${10 + i * 5}" cy="20" r="6" fill="#d97757"/></g>`).join('')
  const css = `.cm-frame{opacity:0}.cm-frame-0{opacity:1}.cm-root[data-state="${state}"] .cm-frame-1{animation:cm-${state}-1 calc(2s * var(--cm-tempo, 1)) steps(1) var(--cm-repeat, infinite)}@keyframes cm-${state}-1{0%{opacity:0}50%{opacity:1}}`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 48"><style>${css}</style><g class="cm-root" data-state="${state}">${frames}</g></svg>`
}

// A folder in the mocked file system: `files` maps paths to their text; `dirs` are the folders that exist; `links`
// maps a path to where it really leads (a symbolic link). Every read is noted in `reads`.
function withMascotFiles(on: any, files: Record<string, string>, dirs: string[], links: Record<string, string> = {}) {
  const reads: string[] = []
  on('fs.stat', ($: any, e: any) => {
    const target = links[e.path] ?? e.path
    const real = e.resolve ? { realPath: target } : {}
    if (dirs.includes(target)) return { value: { kind: 'dir', size: 1, mtimeMs: 0, isLink: target !== e.path, ...real } }
    if (target in files) return { value: { kind: 'file', size: files[target].length, mtimeMs: 0, isLink: target !== e.path, ...real } }
    return { deny: 'ENOENT: no such file' }
  })
  on('fs.read', ($: any, e: any) => {
    reads.push(e.path)
    return e.path in files ? { value: files[e.path] } : { deny: 'ENOENT: no such file' }
  })
  return reads
}

const deskMount = ($: any, over: Record<string, unknown> = {}) =>
  $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'AbovePrompt', props: { ...PROPS, isWorking: true, ...over }, viewport: { columns: 105, rows: 40 } })
const mascots = async (ui: any) => (await ui.findAll({ type: 'Svg' })).filter((x: any) => /Claude mascot/.test(String(x.props?.alt)))
const mainTurn = async ($: any, n: number) => {
  await $.turn.start({ turnId: 'main-' + n, text: 'hi' })
  await settle()
}
const mainDone = ($: any, n: number) => $.turn.complete({ turnId: 'main-' + n, answer: 'ok', durationMs: 5, isAborted: false, reason: 'answer' })

test('mascot: off by default, nothing is drawn during a turn and nothing is read', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_dir: '/clone' } })
  const files = { '/clone/public/mascot/thinking.svg': mascotSample('thinking') }
  withMascotFiles(on, files, ['/clone'])
  await start($)
  await mainTurn($, 1)
  const ui = await deskMount($)
  expect((await mascots(ui)).length).toBe(0)
  await ui.unmount()
  expect(s.toasts.filter((x: string) => x.includes('mascot')).length).toBe(0)
})

test('mascot: on with a folder, one Svg during a main turn (the same on every redraw), none after it, none in the terminal', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_on: 'on', cfg_mascot_dir: '/clone' } })
  withMascotFiles(on, { '/clone/public/mascot/thinking.svg': mascotSample('thinking'), '/clone/asleep.svg': mascotSample('asleep') }, ['/clone'])
  await start($)
  await mainTurn($, 1)
  let ui = await deskMount($)
  const shown = await mascots(ui)
  expect(shown.length).toBe(1)
  expect(shown[0].props.alt).toBe('Claude mascot: thinking') // the one allowlisted state there (asleep never is)
  expect(shown[0].props.isInteractive).toBe(true)
  expect(shown[0].props.width).toBe(56)
  expect(String(shown[0].props.source)).not.toContain('var(--cm-')
  expect(await ui.find({ type: 'Box', key: 'band-mascot' })).toBeDefined()
  const source = shown[0].props.source
  await ui.unmount()
  ui = await deskMount($)
  expect((await mascots(ui))[0]?.props?.source).toBe(source)
  await ui.unmount()
  const term = await mount($, { isWorking: true })
  expect(await term.find({ type: 'Svg' })).toBeUndefined()
  await term.unmount()
  await mainDone($, 1)
  ui = await deskMount($) // the host may still say working for a moment: the turn's end is what counts
  expect((await mascots(ui)).length).toBe(0)
  await ui.unmount()
})

for (const scope of ['agents', 'theme', 'all']) {
  test(`mascot: performance mode (${scope}) does not still it, the moving frame is drawn`, async ($, on) => {
    harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_on: 'on', cfg_mascot_dir: '/clone', cfg_panel_perf: scope } })
    withMascotFiles(on, { '/clone/thinking.svg': mascotSample('thinking') }, ['/clone'])
    await start($)
    await mainTurn($, 1)
    const ui = await deskMount($)
    const shown = await mascots(ui)
    expect(shown.length).toBe(1)
    expect(shown[0].props.isInteractive).toBe(true)
    expect(String(shown[0].props.source)).toContain('@keyframes')
    await ui.unmount()
  })
}

test('mascot: an unusable folder draws nothing and says so once per session', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_on: 'on', cfg_mascot_dir: '/clone' } })
  withMascotFiles(on, { '/clone/thinking.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><a href="https://x"/></svg>' }, ['/clone'])
  await start($)
  await mainTurn($, 1)
  let ui = await deskMount($)
  expect((await mascots(ui)).length).toBe(0)
  await ui.unmount()
  await mainDone($, 1)
  await mainTurn($, 2)
  ui = await deskMount($)
  expect((await mascots(ui)).length).toBe(0)
  await ui.unmount()
  const hints = s.toasts.filter((x: string) => x.includes('mascot SVG'))
  expect(hints.length).toBe(1)
  expect(hints[0]).toContain('none passed the safety check')
})

test('mascot: the default (bundled, any case) reads the plugin\'s own assets/mascot folder', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_on: 'on', cfg_mascot_dir: ' Bundled ' } })
  const asked: string[] = []
  on('fs.stat', ($: any, e: any) => {
    asked.push(e.path)
    if (e.path.endsWith('/assets/mascot')) return { value: { kind: 'dir', size: 1, mtimeMs: 0, isLink: false, ...(e.resolve ? { realPath: e.path } : {}) } }
    if (e.path.endsWith('/assets/mascot/thinking.svg')) return { value: { kind: 'file', size: 100, mtimeMs: 0, isLink: false, ...(e.resolve ? { realPath: e.path } : {}) } }
    return { deny: 'ENOENT: no such file' }
  })
  on('fs.read', ($: any, e: any) => (e.path.endsWith('/assets/mascot/thinking.svg') ? { value: mascotSample('thinking') } : { deny: 'ENOENT: no such file' }))
  await start($)
  await mainTurn($, 1)
  const ui = await deskMount($)
  expect((await mascots(ui)).length).toBe(1)
  await ui.unmount()
  expect(asked.some((p) => p.endsWith('/assets/mascot'))).toBe(true)
})

test('mascot: a missing folder draws nothing and hints once, with where to get the drawings', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_on: 'on', cfg_mascot_dir: '/nowhere' } })
  withMascotFiles(on, {}, [])
  await start($)
  await mainTurn($, 1)
  await mainDone($, 1)
  await mainTurn($, 2)
  const ui = await deskMount($)
  expect((await mascots(ui)).length).toBe(0)
  await ui.unmount()
  const hints = s.toasts.filter((x: string) => x.includes('mascot'))
  expect(hints.length).toBe(1)
  expect(hints[0]).toContain('github.com/Harriszed/mascot-studio')
})

test('mascot: a file that is a link out of the folder is refused and never read; a link inside is read at its real place', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_on: 'on', cfg_mascot_dir: '/clone' } })
  const files = { '/secret/thinking.svg': mascotSample('thinking'), '/clone/art/reading.svg': mascotSample('reading') }
  const reads = withMascotFiles(on, files, ['/clone'], { '/clone/public/mascot/thinking.svg': '/secret/thinking.svg', '/clone/reading.svg': '/clone/art/reading.svg' })
  await start($)
  await mainTurn($, 1)
  const ui = await deskMount($)
  const shown = await mascots(ui)
  expect(shown.length).toBe(1)
  expect(shown[0].props.alt).toBe('Claude mascot: reading') // the link out (thinking) is not among them
  await ui.unmount()
  expect(reads.includes('/secret/thinking.svg')).toBe(false)
  expect(reads.includes('/clone/public/mascot/thinking.svg')).toBe(false)
  expect(reads).toContain('/clone/art/reading.svg') // the resolved path that was checked, not the link's spelling
  expect(s.toasts.filter((x: string) => x.includes('mascot')).length).toBe(0)
})

// ---- /crew-ui why, and the clock that does not answer a number ------------------------------------------------------
const why = async ($: any) => String((await $.command.run({ command: 'crew-ui', args: 'why' }))?.text ?? '')

test('/crew-ui why: mascot off, no turn: one fact per line, the clock read as a number', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'] })
  await start($)
  const text = await why($)
  expect(text).toContain('\nsurfaces: desktop\n')
  expect(text).toContain('\nband: on (CREW_CHIEF_UI)\n')
  expect(text).toContain(`\nclock: ${NOW} (typeof number, finite)\n`)
  expect(text).toContain('\nmascot.on: off\n')
  expect(text).toContain('\nmascot files: not read yet')
  expect(text).toContain('\nmain turn: none running\n')
  expect(text).toContain('\nmascot last decision: no turn yet')
  expect(text).toMatch(/^version: /m)
  await mainTurn($, 1)
  expect(await why($)).toContain('\nmascot last decision: off')
})

test('/crew-ui why: mascot on and drawn, then no turn after it ends', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_on: 'on', cfg_mascot_dir: '/clone' } })
  withMascotFiles(on, { '/clone/thinking.svg': mascotSample('thinking') }, ['/clone'])
  await start($)
  await mainTurn($, 1)
  const ui = await deskMount($)
  expect((await mascots(ui)).length).toBe(1)
  await ui.unmount()
  let text = await why($)
  expect(text).toContain('\nmascot.on: working\n') // a saved `on` reads as working (what it did before always)
  expect(text).toContain('\nmascot folder: /clone -> /clone (/clone); size ')
  expect(text).toContain('\nmascot files: 1 found, 1 usable (thinking)\n')
  expect(text).toContain('\nmain turn: running, state thinking\n')
  expect(text).toContain('\nmascot last decision: drawn: thinking')
  await mainDone($, 1)
  const after = await deskMount($)
  await after.unmount()
  text = await why($)
  expect(text).toContain('\nmascot last decision: no turn running')
  expect(text).toContain('\nmascot in the last turn with mascot.on: drawn: thinking')
  await settle()
  expect(s.toasts.filter((x: string) => x.includes('mascot')).length).toBe(0) // drawn: nothing to say
})

test('mascot on but no room: why says so, and one toast per session names the reason', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_on: 'on', cfg_mascot_dir: '/clone' } })
  withMascotFiles(on, { '/clone/thinking.svg': mascotSample('thinking') }, ['/clone'])
  await start($)
  await mainTurn($, 1)
  let ui = await deskMount($, { maxRows: 1 })
  expect((await mascots(ui)).length).toBe(0)
  await ui.unmount()
  expect(await why($)).toMatch(/\nmascot last decision: no room: needs \d+ rows, band has \d+ free/)
  await mainDone($, 1)
  await settle()
  let hints = s.toasts.filter((x: string) => x.includes('mascot was not drawn'))
  expect(hints.length).toBe(1)
  expect(hints[0]).toMatch(/\(no room: needs \d+ rows, band has \d+ free\)/)
  expect(hints[0]).toContain('/crew-ui why')
  // The next turn also has no room: no second toast this session.
  await mainTurn($, 2)
  ui = await deskMount($, { maxRows: 1 })
  await ui.unmount()
  await mainDone($, 2)
  await settle()
  hints = s.toasts.filter((x: string) => x.includes('mascot'))
  expect(hints.length).toBe(1)
})

test('a clock that answers NaN: the fallback is used and said, the mascot is still drawn, the band still works', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_on: 'on', cfg_mascot_dir: '/clone', crew_ui_mode: 'full' }, clockNaN: true })
  withMascotFiles(on, { '/clone/thinking.svg': mascotSample('thinking') }, ['/clone'])
  await start($)
  const text = await why($)
  expect(text).toContain('using the fallback')
  await mainTurn($, 1)
  let ui = await deskMount($)
  expect((await mascots(ui)).length).toBe(1)
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeDefined() // the band itself is drawn as usual (full mode)
  await ui.unmount()
  ui = await deskMount($)
  expect((await mascots(ui)).length).toBe(1)
  await ui.unmount()
  await mainDone($, 1)
  await settle()
  expect(await why($)).toContain('\nmascot in the last turn with mascot.on: drawn: thinking')
  expect(s.toasts.filter((x: string) => x.includes('mascot')).length).toBe(0)
})

test('perf with no theme reader: /crew-ui why and /crew-perf theme|all say that theme does nothing here', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en', HOME: '/home/t' }, surfaces: ['desktop'], store: { cfg_panel_perf: 'theme' } })
  await start($)
  const NOTE = "no theme mod reads ~/.claude/perf-mode.json, so 'theme' does nothing here; the agent pictures part still applies"
  let text = await why($)
  expect(text).toContain(`\nperf: scope theme (saved), in force agents, theme reader: no; ${NOTE}`)
  for (const args of ['theme', 'all']) {
    const r = String((await $.command.run({ command: 'crew-perf', args }))?.text ?? '')
    expect(r).toContain('No theme mod reads ~/.claude/perf-mode.json, so ' + "'theme' does nothing here; the agent pictures part still applies.")
  }
  expect(s.stored.cfg_panel_perf).toBe('theme') // nothing was changed
  await $.command.run({ command: 'crew-perf', args: 'agents' })
  text = await why($)
  expect(text).toContain('\nperf: scope agents (saved), in force agents, theme reader: no\n')
})

test('perf with a theme reader: why says yes and carries no note', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en', HOME: '/home/t' }, surfaces: ['desktop'], store: { cfg_panel_perf: 'theme' } })
  withReader(on, {}, { at: readerAt(1) })
  await start($)
  expect(await why($)).toContain('\nperf: scope theme (saved), in force theme, theme reader: yes\n')
})

// ---- /crew-ui probe, round 3: cards on the status line (1-2), mascot boxes (3-5), rulers (6-7), rings (8-9) ------
const probes = async (ui: any) => (await ui.findAll({ type: 'Svg' })).filter((x: any) => /^crew-ui probe \d+$/.test(String(x.props?.alt)))
const probeCmd = async ($: any, args = 'probe') => String((await $.command.run({ command: 'crew-ui', args }))?.text ?? '')
const withWalking = (on: any) =>
  on('fs.read', ($: any, e: any) => {
    const m = /\/assets\/mascot\/(walking|thinking)\.svg$/.exec(e.path)
    return m ? { value: mascotSample(m[1]) } : { deny: 'ENOENT: no such file' }
  })
const kidsOfProbe = (el: any): any[] => (Array.isArray(el?.props?.children) ? el.props.children : Array.isArray(el?.children) ? el.children : [])
// The absolute card inside a glyph's keyed Box on the status line.
const probeCard = (box: any) => kidsOfProbe(box).find((c: any) => c?.props?.position === 'absolute')

test('probe: off by default, nothing is drawn and why says off', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'] })
  withWalking(on)
  await start($)
  const ui = await deskMount($, { isWorking: false, maxRows: 12 })
  expect((await probes(ui)).length).toBe(0)
  expect(await ui.find({ type: 'Box', key: 'band-probe' })).toBeUndefined()
  expect(await ui.find({ type: 'Box', key: 'band-probe-1' })).toBeUndefined()
  await ui.unmount()
  const text = await why($)
  expect(text).toContain('\nprobe: off')
  expect(text).toContain('\nmessage id: not seen yet (last prompt uuid -, last UserMessage requestId -)')
})

test('probe: /crew-ui probe draws round 3 (cards 1-2 on the status line, Svgs 3-9), no turn needed, then /crew-ui probe off', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'] })
  withWalking(on)
  await start($)
  const reply = await probeCmd($)
  expect(reply).toMatch(/^crew-ui probe: on until \d\d:\d\d /)
  expect(reply).toContain('round 3: 1 card on hover')
  expect(reply).not.toContain('n/a')
  let ui = await deskMount($, { isWorking: false, maxRows: 12 })
  const shown = await probes(ui)
  expect(shown.map((x: any) => x.props.alt)).toEqual([3, 4, 5, 6, 7, 8, 9].map((n) => 'crew-ui probe ' + n))
  expect(shown.map((x: any) => x.props.isInteractive === true)).toEqual([true, true, true, false, false, false, true])
  expect(new Set(shown.map((x: any) => x.props.source)).size).toBe(7)
  for (const x of shown) expect(String(x.props.source)).not.toMatch(/<script|href=|url\(/i)
  for (let n = 1; n <= 9; n++) expect(await ui.find({ type: 'Box', key: 'band-probe-' + n })).toBeDefined()
  const src = shown.map((x: any) => String(x.props.source))
  // 3-5: one walking drawing, three boxes at one scale; only the root tag changes, each with a prefix of its own.
  expect(src[0]).toMatch(/^<svg[^>]* viewBox="0 0 64 48"[^>]* width="56" height="42"/)
  expect(src[1]).toMatch(/^<svg[^>]* viewBox="-20 44 240 122"[^>]* width="56" height="28"/)
  expect(src[2]).toMatch(/^<svg[^>]* viewBox="38 64 119 97"[^>]* width="28" height="23"/)
  expect([shown[0].props.width, shown[0].props.height, shown[1].props.width, shown[1].props.height, shown[2].props.width, shown[2].props.height]).toEqual([56, 42, 56, 28, 28, 23])
  for (const [i, p] of [[0, 'cpp3'], [1, 'cpp4'], [2, 'cpp5']] as const) expect(src[i]).toContain(`class="${p}-cm-root"`)
  expect(src[1]).toContain('<circle cx="10" cy="20" r="6"') // what is inside the root tag is untouched
  for (const n of [3, 4, 5]) expect((await ui.find({ type: 'Box', key: 'band-probe-' + n }))?.props?.borderStyle).toBe('single')
  // 6-7: rulers in boxes of a known size.
  expect([shown[3].props.width, shown[3].props.height, shown[4].props.width, shown[4].props.height]).toEqual([140, 18, 24, 60])
  expect(src[3]).toContain('>140</text>')
  expect((src[3].match(/<line /g) ?? []).length).toBe(15) // a tick every 10 px, 0 to 140
  expect(src[4]).toContain('>60</text>')
  expect((await ui.find({ type: 'Box', key: 'band-probe-6' }))?.props?.width).toBe(20)
  expect((await ui.find({ type: 'Box', key: 'band-probe-7' }))?.props?.height).toBe(3)
  // 8-9: two rings, 5h at 1 % and 7d at 5 %; only 9 carries a title.
  for (const s of [src[5], src[6]]) {
    expect(s).toContain('stroke-dasharray="1 99"')
    expect(s).toContain('stroke-dasharray="5 95"')
  }
  expect(src[5]).not.toContain('<title>')
  expect(src[6]).toContain('<title>5h 1% · 7d 5%</title>')
  expect(await ui.find({ type: 'Text', text: '5h 1% · 7d 5%' })).toBeDefined()
  // 1-2: a glyph in a keyed Box on the status line, an absolute card above it reaching past the band's rows.
  const foot = await ui.find({ type: 'Box', key: 'band-statusline' })
  const keys = kidsOfProbe(foot).map((c: any) => c?.props?.key ?? c?.key)
  expect(keys.indexOf('band-probe-1')).toBeGreaterThan(keys.indexOf('band-perf')) // the line's right end
  expect(keys.indexOf('band-probe-2')).toBe(keys.indexOf('band-probe-1') + 1)
  expect(keys.indexOf('band-probe-2')).toBe(keys.length - 1)
  const card1 = probeCard(await ui.find({ type: 'Box', key: 'band-probe-1' }))
  const card2 = probeCard(await ui.find({ type: 'Box', key: 'band-probe-2' }))
  expect(card1?.props?.display).toBe('none')
  expect(card2?.props?.display).toBeUndefined() // (a found tree leaves `hover` out, here and on every Button)
  expect(card1.props.bottom).toBeGreaterThan(4) // above the probe's own rows, not on top of them
  expect(card2.props.bottom).toBe(card1.props.bottom)
  expect(await ui.find({ type: 'Text', text: '◆1' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '2 top' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^probe 3: 1-2 card whole or cut at its top\?.*9 tip"$/ })).toBeDefined()
  const first = src
  await ui.unmount()
  ui = await deskMount($, { isWorking: true, maxRows: 12 })
  expect((await probes(ui)).map((x: any) => x.props.source)).toEqual(first) // the same markup on every drawing
  await ui.unmount()
  const text = await why($)
  expect(text).toMatch(/\nprobe: on until \d\d:\d\d\nprobe shows \(round 3\): 1 card on hover .*9 limit ring, frame with a tooltip\n/)
  expect(await probeCmd($, 'probe off')).toBe('crew-ui probe: off.')
  ui = await deskMount($, { isWorking: false, maxRows: 12 })
  expect((await probes(ui)).length).toBe(0)
  expect(await ui.find({ type: 'Box', key: 'band-probe-1' })).toBeUndefined()
  await ui.unmount()
  expect(await why($)).toContain('\nprobe: off')
})

test('probe: without the status line it draws 3-9 and no cards, and why says so', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_UI_STATUSLINE: 'off' }, surfaces: ['desktop'] })
  withWalking(on)
  await start($)
  await probeCmd($)
  const ui = await deskMount($, { isWorking: false, maxRows: 14 }) // the limits now take a status row of their own
  expect((await probes(ui)).length).toBe(7)
  expect(await ui.find({ type: 'Box', key: 'band-probe-1' })).toBeUndefined()
  expect(await ui.find({ type: 'Box', key: 'band-probe-2' })).toBeUndefined()
  await ui.unmount()
  expect(await why($)).toMatch(/\nprobe: on until \d\d:\d\d; cards 1-2 left out: no status line drawn/)
})

test('probe: it expires by itself after a minute, and never draws in the terminal', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop', 'terminal'] })
  withWalking(on)
  await start($)
  await probeCmd($)
  const term = await mount($, { isWorking: false })
  expect(await term.find({ type: 'Svg' })).toBeUndefined()
  expect(await term.find({ type: 'Box', key: 'band-probe-1' })).toBeUndefined()
  await term.unmount()
  let ui = await deskMount($, { maxRows: 12 })
  expect((await probes(ui)).length).toBe(7)
  await ui.unmount()
  await s.clock.advance(61_000)
  ui = await deskMount($, { maxRows: 12 })
  expect((await probes(ui)).length).toBe(0)
  expect(await ui.find({ type: 'Box', key: 'band-probe-2' })).toBeUndefined()
  await ui.unmount()
  expect(await why($)).toContain('\nprobe: off')
})

test('probe: an unreadable mascot file leaves cells 3 to 5 as n/a; a clock that answers NaN breaks nothing', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], clockNaN: true })
  on('fs.read', () => ({ deny: 'ENOENT: no such file' }))
  await start($)
  const reply = await probeCmd($)
  expect(reply).toContain('Cells 3, 4, 5 show n/a')
  const ui = await deskMount($, { maxRows: 12 })
  expect((await probes(ui)).map((x: any) => x.props.alt)).toEqual([6, 7, 8, 9].map((n) => 'crew-ui probe ' + n))
  expect(await ui.find({ type: 'Text', text: 'n/a' })).toBeDefined()
  await ui.unmount()
  expect(await why($)).toMatch(/\nprobe: on until (\d\d:\d\d|\?)/)
})

test('probe: a band with no room for it draws no probe, and why says so', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'] })
  withWalking(on)
  await start($)
  await probeCmd($)
  const ui = await deskMount($, { maxRows: 4 })
  expect((await probes(ui)).length).toBe(0)
  expect(await ui.find({ type: 'Box', key: 'band-probe-1' })).toBeUndefined()
  await ui.unmount()
  expect(await why($)).toMatch(/\nprobe: on until \d\d:\d\d \(last drawing left it out: no room: needs \d+ rows, band has \d+ free\)/)
})

test('probe P5: why compares the newest prompt row uuid with the requestIds UserMessage drawings carried; both hooks pass through', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'] })
  await start($)
  const row = (uuid: string, over: Record<string, unknown> = {}) => ({ message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'secret prompt text' }] }, door: 'prompt', origin: { kind: 'composer' }, uuid, ...over })
  const r = await $.session.append(row('aaaaaaaa-1111') as any)
  expect(r.uuid).toBe('aaaaaaaa-1111') // relayed unchanged
  expect(await why($)).toContain('\nmessage id: not seen yet (last prompt uuid aaaaaaaa, last UserMessage requestId -)')
  const user = (requestId: string) => $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'UserMessage', requestId, props: { text: 'secret prompt text', origin: { kind: 'composer' }, isExpanded: false } } as any)
  let ui = await user('bbbbbbbb-2222')
  expect(await ui.find({ type: 'Text', text: /^engine UserMessage / })).toBeDefined() // the engine's own drawing, as it was
  await ui.unmount()
  expect(await why($)).toContain('\nmessage id: differ (last prompt uuid aaaaaaaa, last UserMessage requestId bbbbbbbb)')
  ui = await user('aaaaaaaa-1111')
  await ui.unmount()
  ui = await user('bbbbbbbb-2222') // an older message drawn again after it: still a match by membership
  await ui.unmount()
  let text = await why($)
  expect(text).toContain('\nmessage id: requestId == uuid (last prompt uuid aaaaaaaa, last UserMessage requestId bbbbbbbb)')
  expect(text).not.toContain('secret')
  // A subagent's row, a meta row, a tool result and a slash command's line are not the person's prompt: not kept.
  await $.session.append(row('cccccccc-3333', { agentId: 'a1' }) as any)
  await $.session.append(row('dddddddd-4444', { message: { type: 'user', role: 'user', isMeta: true, content: [{ type: 'text', text: 'x' }] } }) as any)
  await $.session.append(row('eeeeeeee-5555', { door: 'tool-result' }) as any)
  await $.session.append(row('ffffffff-6666', { door: 'command' }) as any)
  text = await why($)
  expect(text).toContain('message id: requestId == uuid (last prompt uuid aaaaaaaa,')
  // A newer prompt not drawn yet (why runs right after it) still matches by the ids the two lists share.
  await $.session.append(row('99999999-7777') as any)
  expect(await why($)).toContain('\nmessage id: requestId == uuid (last prompt uuid 99999999,')
})

// ---- the settings pane (⚙ at the end of the Desktop status line opens it; hooks/src/settings-pane.js) -------------
const tallDesk = ($: any) => mountDesktop($, { maxRows: 12 })
const pressOn = async ($: any, key: string, mountIt: ($: any) => Promise<any> = tallDesk) => {
  const d = await mountIt($)
  await d.press({ key })
  await settle()
  await d.unmount()
}
// The pane, mounted as the Desktop app would (560 px: 63 cells).
const mountSettings = ($: any, columns = 63, surface = 'desktop') =>
  $.ui.mount({ plugin: 'crew-chief', surface, component: 'Pane', requestId: 'crew-settings', props: { title: 'crew-chief settings', isFocused: true, bodyColumns: columns, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} }, viewport: { columns: 120, rows: 60, isFullscreen: false } })
async function spPress($: any, key: string) {
  const d = await mountSettings($)
  await d.press({ key })
  await settle()
  await d.unmount()
}
async function spSelect($: any, key: string, value: string) {
  const d = await mountSettings($)
  await d.select({ key, value })
  await settle()
  await d.unmount()
}
async function spInput($: any, key: string, text: string) {
  const d = await mountSettings($)
  await d.input({ key, text })
  await settle()
  await d.unmount()
}
// ⚙ on the band opens the pane; twice, it is read again (closed and opened where it was).
const openSettings = ($: any) => pressOn($, 'band-settings-btn')
const spReopen = async ($: any) => {
  await pressOn($, 'band-settings-btn')
  await pressOn($, 'band-settings-btn')
}
// A section, and in the Status line section a page (main, layout, part:<part>), as a person reaches it.
async function spGoTo($: any, section: string, page = 'main') {
  await spPress($, 'st-sec-' + section)
  if (section !== 'line') return
  await spPress($, 'st-sec-line') // the Status line button on its own section: its main page
  if (page === 'layout') await spPress($, 'st-edit-line')
  else if (page.startsWith('part:')) await spPress($, 'st-edit-' + page.slice(5))
}
const SP_PAGES = ['saver', 'cards', 'line:main', 'line:layout', ...['folder', 'branch', 'limits', 'ctx', 'tokens', 'model', 'effort'].map((p) => 'line:part:' + p), 'messages', 'mascot']
const spGoPage = (($: any, id: string) => (id.startsWith('line:') ? spGoTo($, 'line', id.slice(5)) : spGoTo($, id)))
// A drawn tree's elements, each with its ancestors.
const SP_ELEMENTS = ['Box', 'Text', 'Button', 'Select', 'Input', 'Svg', 'Link']
function spWalk(tree: any, fn: (el: any, up: any[]) => void, up: any[] = []) {
  if (Array.isArray(tree)) return tree.forEach((x) => spWalk(x, fn, up))
  if (!tree || typeof tree !== 'object') return
  fn(tree, up)
  const kids = Array.isArray(tree?.props?.children) ? tree.props.children : tree?.props?.children !== undefined ? [tree.props.children] : Array.isArray(tree?.children) ? tree.children : []
  spWalk(kids, fn, [...up, tree])
}
const spType = (el: any) => el?.type ?? el?.props?.type
// How many elements a page draws, and what breaks the press-area rule: a Box with a fill, a border or a hover that
// holds a Button, a Select or an Input; a Button label padded with spaces or carrying a state glyph.
async function spAudit(ui: any) {
  let count = 0
  const bad: string[] = []
  spWalk(await ui.drawn(), (el, up) => {
    const type = spType(el)
    if (SP_ELEMENTS.includes(type)) count++
    if (type === 'Button' || type === 'Select' || type === 'Input') {
      for (const a of up) {
        const p = a?.props ?? {}
        if (spType(a) === 'Box' && (p.backgroundColor !== undefined || p.borderStyle !== undefined || p.hover !== undefined)) bad.push(`${type} ${el.props?.key} inside Box ${p.key}`)
      }
    }
    if (type === 'Button') {
      const label = String(el.props?.label ?? '')
      if (/^\s|\s$/.test(label) || /[◉○☑☐✓]/.test(label)) bad.push(`Button ${el.props?.key} label "${label}"`)
      if (el.props?.plain) bad.push(`Button ${el.props?.key} is plain`)
    }
  })
  return { count, bad }
}

test('settings: the switches hide the limits, the context and the saver word on the line, and the mode labels', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { crew_ui_mode: 'full', cfg_show_limits: 'off', cfg_show_ctx: 'off', cfg_show_saver: 'off' } })
  await start($)
  await $.command.run({ command: 'saver', args: 'on' })
  const ui = await mountDesktop($)
  const textOf = (el: any): string => (typeof el === 'string' ? el : kidsOfLine(el).map(textOf).join(''))
  const line = textOf(await ui.find({ type: 'Box', key: 'band-statusline-text' }))
  expect(line).not.toMatch(/5h|7d|ctx/)
  expect(await saverWord(ui)).toBeUndefined()
  expect(await ui.find({ key: 'band-settings-btn' })).toBeDefined()
  await ui.unmount()
  const mode = await mountOf($, 'SessionMode', { modes: ['bypass permissions on'] })
  expect(await mode.find({ type: 'Text', text: /saver on/ })).toBeUndefined()
  await mode.unmount()
})

test('mascot: always draws the idle mascot between turns beside the status line (greeting, then walking), no turn and no agents; a turn takes its working pose', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_on_desktop: 'always', cfg_mascot_dir: '/clone' } })
  // On the bundled drawings' canvas, so they are cropped to the body band as the real ones are (28 px tall at 56 px:
  // one row beside the status line).
  const real = (state: string) => mascotSample(state).replace('viewBox="0 0 64 48"', 'viewBox="-20 -40 240 220"')
  withMascotFiles(on, { '/clone/greeting.svg': real('greeting'), '/clone/walking.svg': real('walking'), '/clone/thinking.svg': real('thinking') }, ['/clone'])
  const check = propCheck(on)
  await start($)
  // The first idle drawing reads the files beside it (never awaited), then redraws.
  let ui = await deskMount($, { isWorking: false })
  await ui.unmount()
  await settle()
  check.reset()
  ui = await deskMount($, { isWorking: false })
  expect(await check.bad(ui)).toEqual([]) // every prop of the band with the idle mascot is one the engine knows
  let shown = await mascots(ui)
  expect(shown.length).toBe(1)
  expect(shown[0].props.alt).toBe('Claude mascot: greeting')
  expect(shown[0].props.isInteractive).toBe(true)
  // Beside the status line, the band's only content with no turn and no agents.
  expect((await lineKeys(ui)).slice(0, 2)).toEqual(['band-mascot', 'band-statusline-text'])
  await ui.unmount()
  expect(await why($)).toContain('\nmascot last decision: drawn between turns: greeting')
  // With the settings pane open on its Mascot section (the person picks Always and looks at once) the band keeps the
  // mascot beside the status line: the pane takes no band rows.
  const twelve = ($: any) => deskMount($, { isWorking: false, maxRows: 12 })
  await pressOn($, 'band-settings-btn', twelve)
  await spGoTo($, 'mascot')
  await spSelect($, 'st-sel-mascot', 'always')
  expect(s.stored.cfg_mascot_on_desktop).toBe('always')
  ui = await twelve($)
  const atTwelve = await mascots(ui)
  expect(atTwelve.length).toBe(1)
  expect((await lineKeys(ui))[0]).toBe('band-mascot')
  await ui.unmount()
  await spPress($, 'st-close')
  // Six seconds on: walking (the terminal's rotation).
  await s.clock.advance(6500)
  await settle()
  ui = await deskMount($, { isWorking: false })
  expect((await mascots(ui))[0]?.props?.alt).toBe('Claude mascot: walking')
  await ui.unmount()
  // A main turn: the working pose (no tool call yet: thinking); its end brings the idle one back, greeting first.
  await mainTurn($, 1)
  ui = await deskMount($)
  expect((await mascots(ui))[0]?.props?.alt).toBe('Claude mascot: thinking')
  await ui.unmount()
  await mainDone($, 1)
  ui = await deskMount($, { isWorking: false })
  expect((await mascots(ui))[0]?.props?.alt).toBe('Claude mascot: greeting')
  await ui.unmount()
  // The terminal never gets the Desktop's Svg.
  const term = await mount($, { isWorking: false })
  expect(await term.find({ type: 'Svg' })).toBeUndefined()
  await term.unmount()
})

test('mascot: working (and a saved `on`) draws nothing between turns', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'], store: { cfg_mascot_on: 'on', cfg_mascot_dir: '/clone' } })
  withMascotFiles(on, { '/clone/greeting.svg': mascotSample('greeting') }, ['/clone'])
  await start($)
  for (let i = 0; i < 2; i++) {
    const ui = await deskMount($, { isWorking: false })
    expect((await mascots(ui)).length).toBe(0)
    await ui.unmount()
    await settle()
  }
  expect(await why($)).toContain('\nmascot last decision: no turn running')
})

test('/crew-ui settings prints the same choices and values as text (the terminal has no panel)', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { cfg_show_guard: 'off' } })
  await start($)
  const r = JSON.stringify(await $.command.run({ command: 'crew-ui', args: 'settings' }))
  expect(r).toContain('Saver: [off] | saver | ultra')
  expect(r).toContain('style plain | color | pills | [boxed]')
  expect(r).toContain('Line: line [color] | plain | soft | short | dots | tags (default); bracket | blocks | accent | underline | pills (default)')
  expect(r).toContain('band guard | [saver] (guard: shared, saver: default)')
  expect(r).toContain('more gap normal | pad 1 | detail off | ⚡ on | sep auto')
  // Every part's style and options, whichever part the panel's editor shows (in the Line tab since 2026-12-02).
  expect(r).toContain('folder style [text] | tag | pill | short | avatar (default); folder more [folder] | colour auto (folder: default, colour auto: default); branch style [text] | tag | pill | short | icon | state (default)')
  expect(r).not.toContain('Parts:')
  expect(r).toContain('limits style [text] | ring | ring-text | bar | pillbar | blocks | battery | dots | pace | gauge | hairlines | number (default); limits more [5h] | [7d] | size 20px | mode used | [numbers % on] | reset reset off | pace pace off')
  expect(r).toContain('ctx style [text] | ring | ring-text | bar | pillbar | blocks | battery | dots | gauge | number (default)')
  expect(r).toContain('effort style [both] | dots | word | meter | number (default)')
  expect(r).not.toContain('Limits:')
  expect(r).toContain('Mascot: desktop [Off] | Working | Always | 40 | [56] | 72 (default); terminal [Off] | Working | Always (default)')
  expect(r).toContain('Messages: extras [on] | off')
  const term = await mount($)
  expect(await term.find({ key: 'band-settings-btn' })).toBeUndefined()
  await term.unmount()
})

// ---- the Desktop settings panel keeps its own values (user, 2026-12-01: "session desktop ile bu cli şeyleri karışıyor") ----
const deskMountOf = ($: any, component: string, props: Record<string, unknown>) =>
  $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component, props, viewport: { columns: 105, rows: 40 } })
const roundFrame = async (ui: any) => (await ui.findAll({ type: 'Box' })).some((b: any) => b?.props?.borderStyle === 'round')
const withDelete = (on: any, s: any) =>
  on('store.delete', ($: any, e: any) => {
    delete s.stored[e.key]
    return { value: undefined }
  })

test('desktop split: a style the panel saved for the Desktop never reaches the terminal, which keeps its boxed frame', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { crew_ui_style_desktop: 'pills' }, tokens: 100_000 })
  await start($)
  await $.command.run({ command: 'crew-ui', args: 'demo on' })
  const term = await mount($)
  expect(await term.find({ type: 'Text', text: /deep-reader/ })).toBeDefined()
  expect(await roundFrame(term)).toBe(true) // boxed, the default: the rounded frame around the agent rows
  await term.unmount()
  const r = String((await $.command.run({ command: 'crew-ui', args: 'settings' }))?.text ?? '')
  expect(r).toContain('style plain | color | [pills] | boxed (desktop panel; shared: boxed)')
  expect(r).toContain('words on | [off] (default)')
  // A command saves the shared value and says the Desktop keeps its own.
  expect(String((await $.command.run({ command: 'crew-ui', args: 'style plain' }))?.text)).toContain('The Desktop settings panel keeps its own style (pills)')
})

test('desktop split: precedence on the Desktop is env, project, desktop panel, shared, default; the terminal skips the panel', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_PANEL_STYLE: 'cat' }, store: { crew_ui_mode: 'full', cfg_show_limits: 'off', cfg_show_limits_desktop: 'on', cfg_panel_style_desktop: 'text' }, tokens: 100_000 })
  await start($)
  // show.limits: shared off, the Desktop's own on.
  const desk = await tallDesk($)
  expect(await lineTexts(desk)).toMatch(/7d/)
  await desk.unmount()
  const term = await mount($)
  expect(await term.find({ type: 'Text', text: /7d/ })).toBeUndefined()
  await term.unmount()
  // panel.style: the environment beats the Desktop's own value.
  const text = String((await $.command.run({ command: 'crew-ui', args: 'settings' }))?.text ?? '')
  expect(text).toContain('Card style locked: CREW_CHIEF_PANEL_STYLE=cat (env)')
  // A shared command still saves, and says the Desktop keeps its own.
  const r = String((await $.command.run({ command: 'crew-config', args: 'set show.limits off' }))?.text ?? '')
  expect(r).toContain('The Desktop settings panel keeps its own show.limits (on)')
  expect(s.stored.cfg_show_limits).toBe('off')
  expect(String((await $.command.run({ command: 'crew-config', args: '' }))?.text)).toContain('show.limits = off [saved] [Desktop panel: on]')
})

test('desktop split: /crew-ui settings reset removes the Desktop values; the Desktop follows the shared ones again', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en' }, store: { crew_ui_mode: 'full', cfg_show_limits_desktop: 'off', crew_ui_extras_desktop: 'off', crew_ui_style_desktop: 'pills', crew_ui_style: 'boxed' }, tokens: 100_000 })
  withDelete(on, s)
  await start($)
  let desk = await mountDesktop($, { maxRows: 14 })
  expect(await lineTexts(desk)).not.toMatch(/7d/)
  await desk.unmount()
  const r = String((await $.command.run({ command: 'crew-ui', args: 'settings reset' }))?.text ?? '')
  expect(r).toContain("the Desktop panel's own values are removed (show.limits, style, extras)")
  for (const key of ['cfg_show_limits_desktop', 'crew_ui_extras_desktop', 'crew_ui_style_desktop']) expect(key in s.stored).toBe(false)
  expect(s.stored.crew_ui_style).toBe('boxed') // the shared values are untouched
  desk = await tallDesk($)
  expect(await lineTexts(desk)).toMatch(/7d/)
  await desk.unmount()
  expect(String((await $.command.run({ command: 'crew-ui', args: 'settings reset' }))?.text)).toContain('had no values of its own')
})

// ---- the message time above the person's messages (ui.time, hooks/src/message-time.js) ---------------------------
const hhmm = (ms: number) => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const userRow = ($: any, requestId: string, text: string, over: Record<string, unknown> = {}) =>
  $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'UserMessage', requestId, props: { text, origin: { kind: 'composer' }, isExpanded: true }, ...over } as any)
const timeText = (ui: any) => ui.find({ type: 'Text', text: hhmm(NOW) })
const sent = ($: any, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' } })

test('message time: a prompt sent, its row drawn on the Desktop shows HH:MM above the row the engine drew', async ($, on) => {
  harness(on, { surfaces: ['desktop'] })
  await start($)
  await sent($, 'hello there')
  const ui = await userRow($, 'r-1', 'hello there')
  const wrap = await ui.find({ type: 'Box', key: 'crew-time-r-1' })
  expect(wrap?.props?.flexDirection).toBe('column')
  const time = await timeText(ui)
  expect(time).toBeDefined()
  expect(time?.props?.dimColor).toBe(true)
  expect(time?.props?.size).toBe('footnote')
  expect(await ui.find({ type: 'Text', text: /^engine UserMessage / })).toBeDefined() // the row itself, unchanged
  await ui.unmount()
  const again = await userRow($, 'r-1', 'hello there') // drawn again: the same time
  expect(await timeText(again)).toBeDefined()
  await again.unmount()
  expect(await why($)).toContain('\nmessage time: mode on; recorded 1; matched by id 0 / text 1 / order 0; unmatched 0')
})

test('message time: off draws nothing; the terminal draws nothing', async ($, on) => {
  harness(on, { surfaces: ['desktop'] })
  await start($)
  await sent($, 'one')
  const term = await $.ui.mount({ plugin: 'crew-chief', surface: 'terminal', component: 'UserMessage', requestId: 't-1', props: { text: 'one', origin: { kind: 'composer' }, isExpanded: true } } as any)
  expect(await timeText(term)).toBeUndefined()
  expect(await term.find({ type: 'Box', key: 'crew-time-t-1' })).toBeUndefined()
  expect(await term.find({ type: 'Text', text: /^engine UserMessage / })).toBeDefined()
  await term.unmount()
  await $.command.run({ command: 'crew-config', args: 'set ui.time off' })
  await sent($, 'two')
  const ui = await userRow($, 'r-2', 'two')
  expect(await timeText(ui)).toBeUndefined()
  expect(await ui.find({ type: 'Box', key: 'crew-time-r-2' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^engine UserMessage / })).toBeDefined()
  await ui.unmount()
  expect(await why($)).toContain('\nmessage time: mode off;')
})

test('message time: hover keeps the time hidden in an absolute box shown on hover, inside a keyed hover scope', async ($, on) => {
  harness(on, { surfaces: ['desktop'], store: { cfg_ui_time_desktop: 'hover' } })
  await start($)
  await sent($, 'hover me')
  const ui = await userRow($, 'r-h', 'hover me')
  const scope = await ui.find({ type: 'Box', key: 'crew-time-r-h' })
  expect(scope).toBeDefined()
  const hidden = (await ui.findAll({ type: 'Box' })).find((b: any) => b?.props?.display === 'none')
  // A found tree leaves `hover` out (see the probe tests); display none with position absolute is what it reveals.
  expect(hidden?.props).toMatchObject({ position: 'absolute', top: 0, right: 0, display: 'none' })
  expect(await timeText(ui)).toBeDefined()
  await ui.unmount()
})

test('message time: a row from before the first prompt, or of another origin, shows nothing', async ($, on) => {
  harness(on, { surfaces: ['desktop'] })
  await start($)
  const old = await userRow($, 'old-1', 'from an earlier session')
  expect(await timeText(old)).toBeUndefined()
  await old.unmount()
  await sent($, 'now')
  const note = await userRow($, 'n-1', 'a task finished', { props: { text: 'a task finished', origin: { kind: 'task-notification' }, isExpanded: true } })
  expect(await timeText(note)).toBeUndefined()
  await note.unmount()
  const oldAgain = await userRow($, 'old-1', 'from an earlier session') // still none, though a time waits
  expect(await timeText(oldAgain)).toBeUndefined()
  await oldAgain.unmount()
  const mine = await userRow($, 'r-now', 'now')
  expect(await timeText(mine)).toBeDefined()
  await mine.unmount()
})

test('message time: matched by text when the row id differs from the stored uuid, and by id when it does not', async ($, on) => {
  harness(on, { surfaces: ['desktop'] })
  await start($)
  const row = (uuid: string, text: string) => ({ message: { type: 'user', role: 'user', content: [{ type: 'text', text }] }, door: 'prompt', origin: { kind: 'composer' }, uuid })
  await sent($, 'first prompt')
  await $.session.append(row('uuid-a', 'first prompt') as any)
  let ui = await userRow($, 'other-id', 'first prompt')
  expect(await timeText(ui)).toBeDefined()
  await ui.unmount()
  await sent($, 'second prompt')
  await $.session.append(row('uuid-b', 'second prompt') as any)
  ui = await userRow($, 'uuid-b', 'shown differently by another hook')
  expect(await timeText(ui)).toBeDefined()
  await ui.unmount()
  const text = await why($)
  expect(text).toContain('message time: mode on; recorded 2; matched by id 1 / text 1 / order 0; unmatched 0')
  expect(text).not.toContain('first prompt')
})

// ---- every prop a tree carries is one its element takes (tests/helpers/prop-check.mjs) -----------------------------
// The Desktop app refuses a whole tree for one prop its element does not take (a Box given `mono` made the band vanish),
// and the test engine draws it anyway: the main trees are checked against the names the engine's types define, both
// as drawn and as the mod passed them to the constructors (the test engine drops a Button's unknown props silently).
import { propRecorder, propViolations } from './helpers/prop-check.mjs'
import { ENGINE_PROPS } from './helpers/engine-props.mjs'
function propCheck(on: any) {
  const rec = propRecorder(ENGINE_PROPS)
  on('ui.resolve', async ($: any, e: any, next: any) => rec.wrap(await next(e)))
  // A fresh drawing's violations: the drawn tree's and the constructor calls' since the last check.
  const bad = async (ui: any) => {
    const out = [...new Set([...propViolations(await ui.drawn(), ENGINE_PROPS), ...rec.violations()])]
    expect(rec.count()).toBeGreaterThan(0) // the constructors were seen
    rec.reset()
    return out
  }
  return { bad, reset: () => rec.reset(), wrap: (table: any) => rec.wrap(table) }
}

test('prop check: a Box given a Text-only prop and a Button given a colour are reported', async ($, on) => {
  const check = propCheck(on)
  on('ui.render', { component: 'AbovePrompt' }, ($: any, e: any) => {
    const { Box, Text, Button } = check.wrap($.ui.resolve(e))
    // Exercise the recorder without mounting an invalid tree on engines that reject it.
    Box({ key: 'bad', mono: true, children: [Button({ key: 'b', plain: true, label: 'x', color: '#fff', onPress: () => {}, children: [Text({ children: ['x'] })] })] })
    return Box({ children: [Text({ children: ['ok'] })] })
  })
  const ui = await $.ui.mount({ plugin: 'crew-chief', surface: 'desktop', component: 'AbovePrompt', props: { ...PROPS }, viewport: { columns: 105, rows: 40 } })
  expect((await check.bad(ui)).sort()).toEqual(['Box bad: mono', 'Button b: color'])
})

// Three tests, each short enough for the 5 s limit on a busy machine.
test('prop check: the band with agent cards and with the text table', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_SAVER: 'on' } })
  const check = propCheck(on)
  await start($)
  const found: Record<string, string[]> = {}
  const look = async (name: string, over: Record<string, unknown> = { maxRows: 12 }) => {
    check.reset()
    const ui = await mountDesktop($, over)
    found[name] = await check.bad(ui)
    await ui.unmount()
  }
  s.agents.push({ id: 'a1', type: 'crew-chief:deep-reader', status: 'running', description: 'a task' })
  await step($, s, 'a1', 'claude-sonnet-5-5', 'high')
  await look('cards')
  await $.command.run({ command: 'crew-config', args: 'set panel.style text' })
  await look('table')
  expect(found).toEqual({ cards: [], table: [] })
})

test('prop check: the question card and the lit saver word', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_SAVER: 'on' } })
  const check = propCheck(on)
  await start($)
  const found: Record<string, string[]> = {}
  const look = async (name: string, over: Record<string, unknown> = { maxRows: 12 }) => {
    check.reset()
    const ui = await mountDesktop($, over)
    found[name] = await check.bad(ui)
    await ui.unmount()
  }
  await askSaver($)
  await look('question')
  const q = await mountDesktop($, { maxRows: 12 })
  expect(await q.find({ type: 'Box', key: 'ask-card' })).toBeDefined()
  await q.press({ key: 'band-saver-btn' }) // the saver word lit
  await settle()
  await q.unmount()
  await look('saver lit')
  expect(found).toEqual({ question: [], 'saver lit': [] })
})

test('status line looks: every look draws with known props, its own structure and a real gap; color as before; pills charged two rows', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, tokens: 100_000 })
  const check = propCheck(on)
  await start($)
  await mainStep($, 'claude-haiku-5-5', 'medium')
  const found: Record<string, string[]> = {}
  const LOOKS = ['color', 'plain', 'soft', 'short', 'dots', 'tags', 'bracket', 'blocks', 'accent', 'underline', 'pills']
  const texts = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((x: any) => ({ text: x.text, props: x.props }))
  for (const look of LOOKS) {
    await $.command.run({ command: 'crew-config', args: 'set line.look ' + look })
    check.reset()
    const ui = await mountDesktop($, { maxRows: 12 })
    found[look] = await check.bad(ui)
    const text = await lineTexts(ui)
    const all = await texts(ui)
    const gap = (await ui.find({ type: 'Box', key: 'band-statusline-text' }))?.props?.gap
    const has = (t: string, pred: (p: any) => boolean = () => true) => all.some((x: any) => x.text === t && pred(x.props))
    if (look === 'color') {
      expect(text).toMatch(/^5h: %4 ~4h 20m   \|   7d: %96 ~5d 13h   \|   ctx:10%   \|   100k   \|   Haiku 5\.5 ●●○○○ Medium$/)
      expect(gap).toBeUndefined() // the separators set the parts apart, as before
    }
    if (look === 'short') expect(text).toMatch(/^5h 4% · 7d 96% · ctx 10% · Haiku ●●○○○$/)
    if (look === 'soft') {
      expect((await ui.find({ type: 'Text', text: / ctx:10% / }))?.props?.backgroundColor).toBe('rgba(255,135,0,0.2)')
      expect(gap).toBe(1) // a cell of air between the tints: never glued
    }
    if (look === 'dots') expect(text).toContain(' · ctx:10% · ')
    if (look === 'tags') {
      expect(has(' ctx ', (p) => p.backgroundColor === 'rgba(127,127,127,0.22)' && p.dimColor === true)).toBe(true)
      expect(has(' 10% ', (p) => p.backgroundColor === 'rgba(255,135,0,0.16)')).toBe(true)
      expect(gap).toBe(1)
    }
    if (look === 'bracket') {
      expect(has('[', (p) => p.dimColor === true) && has('ctx:10%', (p) => p.color === '#ff8700')).toBe(true)
      expect(gap).toBe(1)
    }
    if (look === 'blocks') {
      expect(has('│', (p) => p.backgroundColor === 'rgba(127,127,127,0.16)')).toBe(true)
      expect(gap).toBeUndefined() // one strip
    }
    if (look === 'accent') {
      expect(has('▎', (p) => p.color === '#ff8700')).toBe(true)
      expect(gap).toBe(2)
    }
    if (look === 'underline') {
      expect(has('ctx:10%', (p) => p.underline === true && p.color === '#ff8700')).toBe(true)
      expect(gap).toBe(2)
    }
    if (look === 'pills') {
      const box = (await ui.find({ type: 'Box', key: 'band-line-ctx' }))?.props
      expect([box?.borderStyle, box?.borderColor, box?.paddingX, box?.backgroundColor]).toEqual(['round', 'rgba(255,135,0,0.4)', 1, undefined])
      expect(gap).toBe(1)
    } else expect(await ui.find({ type: 'Box', key: 'band-line-ctx' })).toBeUndefined()
    await ui.unmount()
    expect(await why($)).toMatch(new RegExp(`\\nband budget: .* line ${look === 'pills' ? 2 : 1} `))
    expect(await why($)).toContain(`; look ${look} ; limits text ;`)
  }
  expect(found).toEqual(Object.fromEntries(LOOKS.map((l) => [l, []])))
  // The old name of the bordered look reads as pills.
  expect(String((await $.command.run({ command: 'crew-config', args: 'set line.look chips' }))?.text ?? '')).toContain('line.look = pills')
  // The order (text only), and the panel's Line tab press, which saves the Desktop's own copy.
  await $.command.run({ command: 'crew-config', args: 'set line.look color' })
  const r = String((await $.command.run({ command: 'crew-config', args: 'set line.order model, ctx' }))?.text ?? '')
  expect(r).toContain('line.order = model,ctx,folder,branch,five,week,tokens,effort, saved')
  let ui = await mountDesktop($, { maxRows: 12 })
  expect(await lineTexts(ui)).toMatch(/^Haiku 5\.5   \|   ctx:10%/)
  await ui.unmount()
  await openSettings($)
  await spGoTo($, 'line')
  await spSelect($, 'st-sel-look', 'short')
  expect([s.stored.cfg_line_look_desktop, s.stored.cfg_line_look]).toEqual(['short', 'color'])
  await spSelect($, 'st-sel-look', 'pills')
  expect([s.stored.cfg_line_look_desktop, s.stored.cfg_line_look]).toEqual(['pills', 'color'])
  await spSelect($, 'st-sel-look', 'short')
  const ed = await mountSettings($)
  expect((await ed.find({ key: 'st-sel-look' }))?.props?.value).toBe('short')
  await ed.unmount()
  ui = await mountDesktop($, { maxRows: 12 })
  expect(await lineTexts(ui)).toMatch(/^5h 4% · 7d 96%/)
  await ui.unmount()
})

test('status line limits: every style draws each window as a framed Svg with its <title> tooltip, a fixed width, known props; the panel writes the Desktop keys', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en' }, tokens: 100_000 })
  const check = propCheck(on)
  await start($)
  await mainStep($, 'claude-haiku-5-5', 'medium')
  const found: Record<string, string[]> = {}
  const STYLES = ['ring', 'ring-text', 'bar', 'pillbar', 'blocks', 'battery', 'dots', 'pace', 'gauge', 'hairlines', 'number']
  for (const style of STYLES) {
    await $.command.run({ command: 'crew-config', args: 'set line.limits ' + style })
    check.reset()
    const ui = await mountDesktop($, { maxRows: 12 })
    found[style] = await check.bad(ui)
    const part = style === 'hairlines' ? 'limits' : 'five'
    const box = (await ui.find({ type: 'Box', key: 'band-limit-' + part }))?.props
    expect(box?.width).toBeUndefined() // no box of whole cells: the text beside keeps its natural width (2026-12-02)
    expect(box?.flexShrink).toBe(0)
    const svg = (await ui.findAll({ type: 'Svg' })).find((x: any) => /<title>5h: 4% used/.test(x.props?.source ?? ''))?.props
    expect(svg?.isInteractive).toBe(true) // a frame: its <title> is the Desktop's own tooltip
    expect(svg?.alt).toMatch(/^5h: 4% used/)
    expect(String(svg?.source)).toMatch(/^<svg [^>]*><title>/)
    // The words of the windows are gone from the line (the pictures carry them).
    expect(await lineTexts(ui)).not.toMatch(/5h: %4/)
    if (style === 'ring') expect(await ui.find({ type: 'Text', text: '4%' })).toBeUndefined()
    if (style === 'ring-text') expect((await ui.find({ type: 'Text', text: '4%' }))?.props?.color).toBeDefined()
    await ui.unmount()
    expect(await why($)).toContain(`; limits ${style} ;`)
    expect(await why($)).toMatch(/\nband budget: .* line 1 /)
  }
  expect(found).toEqual(Object.fromEntries(STYLES.map((x) => [x, []])))
  // A large picture (24 px) takes two band rows.
  await $.command.run({ command: 'crew-config', args: 'set line.limits.size large' })
  let ui = await mountDesktop($, { maxRows: 12 })
  await ui.unmount()
  expect(await why($)).toMatch(/\nband budget: .* line 2 /)
  await $.command.run({ command: 'crew-config', args: 'set line.limits text' })
  await $.command.run({ command: 'crew-config', args: 'set line.limits.size medium' })
  // The pane's Limits page: a style pick and an option press write the Desktop's own keys, never the shared ones.
  await openSettings($)
  await spGoTo($, 'line', 'part:limits')
  await spSelect($, 'st-sel-style-limits', 'bar')
  await spSelect($, 'st-sel-line.limits.size', 'large')
  await spPress($, 'set-opt-line.limits.pace-on')
  check.reset()
  const pane = await mountSettings($, 62) // another width: the pane builds its tree again (the constructors are seen)
  expect(await check.bad(pane)).toEqual([])
  await pane.unmount()
  // line.limits.windows is not in the pane (its Windows row writes show.five and show.week): the command sets it.
  await $.command.run({ command: 'crew-config', args: 'set line.limits.windows 5h' })
  expect([s.stored.cfg_line_limits_desktop, s.stored.cfg_line_limits]).toEqual(['bar', 'text'])
  expect([s.stored.cfg_line_limits_size_desktop, s.stored.cfg_line_limits_size]).toEqual(['large', 'medium'])
  expect([s.stored.cfg_line_limits_pace_desktop, s.stored.cfg_line_limits_pace]).toEqual(['on', undefined])
  expect(s.stored.cfg_line_limits_windows).toBe('5h')
  for (const [key, value, cfg, want] of [['st-sel-style-limits', 'gauge', 'cfg_line_limits', 'gauge'], ['set-opt-line.limits.mode-left', '', 'cfg_line_limits_mode', 'left'], ['set-opt-line.limits.numbers-off', '', 'cfg_line_limits_numbers', 'off'], ['set-opt-line.limits.reset-on', '', 'cfg_line_limits_reset', 'on']] as const) {
    if (key.startsWith('st-sel-')) await spSelect($, key, value)
    else await spPress($, key)
    expect([s.stored[cfg + '_desktop'], s.stored[cfg]]).toEqual([want, cfg === 'cfg_line_limits' ? 'text' : undefined])
  }
  await spSelect($, 'st-sel-style-limits', 'bar')
  ui = await mountDesktop($, { maxRows: 12 })
  expect(await ui.find({ type: 'Box', key: 'band-limit-week' })).toBeUndefined() // windows 5h
  expect(await ui.find({ type: 'Box', key: 'band-limit-five' })).toBeDefined()
  await ui.unmount()
})

test('part styles: each part draws its own style with known props; the short look ignores them; color with defaults as before', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en' }, surfaces: ['desktop'], branch: 'feature/cart', tokens: 100_000 })
  const check = propCheck(on)
  await start($)
  await mainStep($, 'claude-haiku-5-5', 'medium')
  const set = (args: string) => $.command.run({ command: 'crew-config', args: 'set ' + args })
  await set('line.detail off')
  let ui = await mountDesktop($, { maxRows: 12 })
  const before = await lineTexts(ui)
  expect(before).toMatch(/   \|   ctx:10%   \|   100k   \|   Haiku 5\.5 ●●○○○ Medium$/)
  await ui.unmount()
  const found: Record<string, string[]> = {}
  for (const [args, want] of [
    ['line.part.branch.style icon', /⎇ feature\/cart/],
    ['line.part.model.style short', /\| {3}Haiku ●●○○○ Medium$/],
    ['line.part.model.style dot', /\| {3}● Haiku ●●○○○ Medium$/],
    ['line.part.effort.style meter', /Haiku ▁▂▃▄▅$/],
    ['line.part.effort.style number', /Haiku 2\/5$/],
    ['line.part.effort.style word', /Haiku Medium$/],
    ['line.part.tokens.style compact', /100k\/1M/],
  ] as const) {
    await set(args)
    check.reset()
    ui = await mountDesktop($, { maxRows: 12 })
    found[args] = await check.bad(ui)
    expect(await lineTexts(ui)).toMatch(want)
    await ui.unmount()
  }
  // The meter's steps not reached are dim, the model's dot is in the family's colour.
  await set('line.part.effort.style meter')
  ui = await mountDesktop($, { maxRows: 12 })
  expect((await ui.findAll({ type: 'Text' })).some((x: any) => String(x.text).startsWith('▃▄▅') && x.props?.dimColor === true)).toBe(true)
  expect((await ui.findAll({ type: 'Text' })).some((x: any) => String(x.text).startsWith('●') && x.props?.color === '#5fe0b0')).toBe(true)
  await ui.unmount()
  // A picture of the context and of the tokens: a framed Svg with its own tooltip, the text beside it.
  await set('line.part.ctx.style ring-text')
  await set('line.part.tokens.style bar')
  check.reset()
  ui = await mountDesktop($, { maxRows: 12, bodyColumns: 160 })
  found.pictures = await check.bad(ui)
  const svgs = (await ui.findAll({ type: 'Svg' })).map((x: any) => String(x.props?.alt))
  expect(svgs).toContain('context: 10% used · 100k tokens')
  expect(svgs).toContain('tokens: 100k of 1M')
  expect((await ui.find({ type: 'Box', key: 'band-limit-ctx' }))?.props?.width).toBeUndefined() // the text beside at its own width (2026-12-02)
  await ui.unmount()
  // A pill part takes two band rows; a tag part its badge.
  await set('line.part.folder.style pill')
  await set('line.part.model.style tag')
  check.reset()
  ui = await mountDesktop($, { maxRows: 12, bodyColumns: 200 }) // wide: a fitted line would give the folder up
  found.frames = await check.bad(ui)
  expect((await ui.find({ type: 'Box', key: 'band-line-folder' }))?.props?.borderStyle).toBe('round')
  expect((await ui.findAll({ type: 'Text' })).some((x: any) => x.text === ' model ' && x.props?.dimColor === true)).toBe(true)
  await ui.unmount()
  expect(await why($)).toMatch(/\nband budget: .* line 2 /)
  // The short look keeps its one form whatever the parts say.
  await set('line.look short')
  ui = await mountDesktop($, { maxRows: 12 })
  expect(await lineTexts(ui)).toMatch(/^5h 4% · 7d 96% · ctx 10% · Haiku ●●○○○$/)
  await ui.unmount()
  expect(found).toEqual({ 'line.part.branch.style icon': [], 'line.part.model.style short': [], 'line.part.model.style dot': [], 'line.part.effort.style meter': [], 'line.part.effort.style number': [], 'line.part.effort.style word': [], 'line.part.tokens.style compact': [], pictures: [], frames: [] })
})

test('line.gap and line.pad: the separators of the color look tighten and widen; a gap look moves its gap; pads change the tint', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, tokens: 100_000 })
  await start($)
  await mainStep($, 'claude-haiku-5-5', 'medium')
  const set = (args: string) => $.command.run({ command: 'crew-config', args: 'set ' + args })
  await set('line.detail off')
  await set('line.gap tight')
  let ui = await mountDesktop($, { maxRows: 12 })
  expect(await lineTexts(ui)).toMatch(/^5h: %4 ~4h 20m \| 7d: %96 ~5d 13h \| ctx:10% \| 100k \| Haiku 5\.5 ●●○○○ Medium$/)
  await ui.unmount()
  await set('line.look soft')
  await set('line.gap loose')
  await set('line.pad 2')
  ui = await mountDesktop($, { maxRows: 12 })
  expect((await ui.find({ type: 'Box', key: 'band-statusline-text' }))?.props?.gap).toBe(2)
  expect(await ui.find({ type: 'Text', text: '  ctx:10%  ' })).toBeDefined()
  await ui.unmount()
})

test('detail: no hover text in the line any more (the user\'s decision of 2026-12-03); click is the default; a saved hover or both reads as click', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en' }, store: { cfg_line_detail: undefined }, tokens: 100_000 })
  const check = propCheck(on)
  await start($)
  await mainStep($, 'claude-haiku-5-5', 'medium')
  const ui = await mountDesktop($, { maxRows: 12 })
  expect(await check.bad(ui)).toEqual([])
  expect(await ui.find({ type: 'Box', key: 'band-hover-ctx' })).toBeUndefined() // no hover scope, no hidden text
  expect(await ui.find({ type: 'Text', text: ' · context 10% used · 100k of 1M' })).toBeUndefined()
  expect(await ui.find({ key: 'band-detail-btn' })).toBeDefined() // the default: the ⓘ table on a click
  expect(await lineTexts(ui)).toMatch(/^5h: %4 ~4h 20m   \|   7d: %96 ~5d 13h   \|   ctx:10%   \|   100k   \|   Haiku 5\.5 ●●○○○ Medium/)
  await ui.unmount()
  for (const old of ['hover', 'both']) {
    s.stored.cfg_line_detail = old
    const was = await mountDesktop($, { maxRows: 12 })
    expect([old, await was.find({ type: 'Box', key: 'band-hover-ctx' })]).toEqual([old, undefined])
    expect([old, !!(await was.find({ key: 'band-detail-btn' }))]).toEqual([old, true])
    await was.unmount()
  }
  await $.command.run({ command: 'crew-config', args: 'set line.detail off' })
  const off = await mountDesktop($, { maxRows: 12 })
  expect(await off.find({ key: 'band-detail-btn' })).toBeUndefined()
  expect(await lineTexts(off)).toMatch(/^5h: %4 ~4h 20m   \|   7d: %96 ~5d 13h   \|   ctx:10%   \|   100k   \|   Haiku 5\.5 ●●○○○ Medium$/)
  await off.unmount()
  // The pane offers off and the click table only.
  await openSettings($)
  await spGoTo($, 'line', 'layout')
  const ed = await mountSettings($)
  const keys = (await ed.findAll({ type: 'Button' })).map(keyOf).filter((k: any) => /^set-detail-/.test(k ?? ''))
  expect(keys).toEqual(['set-detail-off', 'set-detail-click'])
  await ed.unmount()
})

test('detail click: ⓘ opens the table above the line, ⚙ opens the settings pane beside it, a question closes it; /crew-ui detail prints it', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en', CREW_CHIEF_COMPACT: 'on' }, surfaces: ['desktop'], tokens: 100_000 })
  await start($)
  await mainStep($, 'claude-haiku-5-5', 'medium')
  await $.command.run({ command: 'crew-config', args: 'set line.detail click' })
  let ui = await mountDesktop($, { maxRows: 12 })
  const keys = await lineKeys(ui)
  expect(keys.indexOf('band-detail')).toBe(keys.indexOf('band-settings') - 1) // before ⚙
  expect(await ui.find({ type: 'Box', key: 'band-hover-ctx' })).toBeUndefined() // click alone: no hover detail
  await ui.press({ key: 'band-detail-btn' })
  await settle()
  const rows = kidsOf(await ui.find({ type: 'Box', key: 'band-detail-panel' })).map(keyOf)
  expect(rows.slice(0, 4)).toEqual(['band-detail-row-five', 'band-detail-row-week', 'band-detail-row-ctx', 'band-detail-row-model'])
  expect(await ui.find({ type: 'Text', text: /^4% used · 96% left · resets in 4h 20m \(at \d\d:\d\d\)$/ })).toBeDefined()
  expect((await ui.findAll({ type: 'Svg' })).some((x: any) => /^5h: 4% used/.test(String(x.props?.alt)))).toBe(true)
  const root = kidsOf(await ui.find({ type: 'Box', key: 'band-with-line' })).map(keyOf)
  expect(root.slice(-2)).toEqual(['band-detail-panel', 'band-statusline'])
  await ui.press({ key: 'band-settings-btn' }) // the settings are a side pane: the table stays above the line
  await settle()
  expect(['after the gear', !!(await ui.find({ type: 'Box', key: 'band-detail-panel' }))]).toEqual(['after the gear', true])
  expect(s.shownPanes.has('crew-settings')).toBe(true)
  await ui.unmount()
  await askCompact($, s) // a question needs the band: the table closes
  ui = await mountDesktop($, { maxRows: 12 })
  expect(['after a question', !!(await ui.find({ type: 'Box', key: 'band-detail-panel' }))]).toEqual(['after a question', false])
  await ui.unmount()
  const text = String((await $.command.run({ command: 'crew-ui', args: 'detail' }))?.text ?? '')
  expect(text).toMatch(/^crew-ui detail:\n5h +[░▓]+ 4% used · 96% left/)
  expect(text).toMatch(/\nmodel +Haiku 5\.5 · claude-haiku-5-5 · effort Medium/)
})

// ---- 2026-12-02: the table's columns, the auto card size, the one-line card columns, the ⚡ setting, part colours ----

const agentsOn = async ($: any, s: any, list: [string, string, string, string][]) => {
  for (const [id, type, model, effort] of list) {
    s.agents.push({ id, type, status: 'running', description: 'a task' })
    await step($, s, id, model, effort)
  }
}
const textIn = (el: any): string => (typeof el === 'string' ? el : kidsOfLine(el).map(textIn).join(''))

test('the Desktop table at maxRows 12: every column at 120 cells, fewer at 80 (step, time, effort word first), two lines an agent at 50; the dots never cut; one row above the status line', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_PANEL_STYLE: 'text' } })
  await start($)
  await agentsOn($, s, [['a1', 'crew-chief:scanner', 'claude-haiku-5-5', 'max'], ['a2', 'crew-chief:deep-reader', 'claude-opus-5-5', 'medium']])
  const colsAt = async (bodyColumns: number) => {
    const ui = await mountDesktop($, { maxRows: 12, bodyColumns })
    const row = await ui.find({ type: 'Box', key: 'agentrow-a1' })
    const wrapped = kidsOfLine(row).map(keyOf)
    const cells = (wrapped[0] === 'agentrow-1' ? kidsOfLine(row).flatMap(kidsOfLine) : kidsOfLine(row)).map(keyOf)
    const dots = await ui.find({ type: 'Box', key: 'dots' })
    const gap = (await ui.find({ type: 'Box', key: 'band-table-gap' }))?.props?.height
    const out = { wrapped: wrapped[0] === 'agentrow-1', cells, dotsWidth: dots?.props?.width, dotsText: textIn(dots), gap }
    await ui.unmount()
    return out
  }
  const all = ['name', 'tag', 'model', 'dots', 'effort', 'progress', 'tokens', 'time', 'step', 'open']
  const wide = await colsAt(120)
  expect(wide).toEqual({ wrapped: false, cells: all, dotsWidth: 7, dotsText: '●●●●●', gap: 1 })
  const mid = await colsAt(80)
  expect(mid.cells).toEqual(['name', 'tag', 'model', 'dots', 'progress', 'tokens', 'open'])
  expect(mid.dotsText).not.toContain('…')
  const narrow = await colsAt(50)
  expect(narrow.wrapped).toBe(true)
  expect(narrow.cells).toEqual(all)
  // The budget: the gap row is charged and said.
  expect(await why($)).toMatch(/table gap 1; counted used \d+; card size table \(chosen two lines, two lines an agent\)/)
})

test('auto card size (the default): 2 agents comfortable, 6 compact, 12 mini; a saved size is kept', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { cfg_panel_density: undefined } })
  await start($)
  const sizeNow = async () => {
    const ui = await mountDesktop($, { maxRows: 60, bodyColumns: 145 })
    const card = await ui.find({ type: 'Box', key: 'agentrow-a1' })
    const out = { border: card?.props?.borderStyle, padY: card?.props?.paddingY, line: kidsOfLine(card).map(keyOf).includes('line') }
    await ui.unmount()
    return out
  }
  const ids = Array.from({ length: 12 }, (_, i) => 'a' + (i + 1))
  await agentsOn($, s, ids.slice(0, 2).map((id) => [id, 'crew-chief:scanner', 'claude-haiku-5-5', 'low'] as [string, string, string, string]))
  expect(await sizeNow()).toEqual({ border: 'round', padY: 'xs', line: false }) // comfortable
  expect(await why($)).toContain('card size comfortable (chosen auto -> comfortable (2 agents), fits)')
  await agentsOn($, s, ids.slice(2, 6).map((id) => [id, 'crew-chief:scanner', 'claude-haiku-5-5', 'low'] as [string, string, string, string]))
  expect(await sizeNow()).toEqual({ border: 'round', padY: undefined, line: true }) // compact
  await agentsOn($, s, ids.slice(6).map((id) => [id, 'crew-chief:scanner', 'claude-haiku-5-5', 'low'] as [string, string, string, string]))
  expect(await sizeNow()).toEqual({ border: undefined, padY: undefined, line: true }) // mini
  await $.command.run({ command: 'crew-config', args: 'set panel.density spacious' })
  const ui = await mountDesktop($, { maxRows: 60, bodyColumns: 145 })
  expect(await why($)).toContain('chosen spacious')
  await ui.unmount()
})

test('compact and mini cards: every card has the name, dots, percent and tokens cells of one width, whatever its name', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  await agentsOn($, s, [
    ['a1', 'crew-chief:scanner', 'claude-haiku-5-5', 'low'],
    ['a2', 'crew-chief:mechanic', 'claude-sonnet-5-5', 'medium'],
    ['a3', 'crew-chief:deep-reader', 'claude-opus-5-5', 'high'],
    ['a4', 'crew-chief:implementer', 'claude-sonnet-5-5', 'max'],
    ['a5', 'crew-chief:verifier', 'claude-haiku-5-5', 'low'],
  ])
  for (const size of ['compact', 'mini']) {
    await $.command.run({ command: 'crew-config', args: 'set panel.density ' + size })
    const ui = await mountDesktop($, { maxRows: 40, bodyColumns: 145 })
    for (const key of ['name', 'dots', 'pct', 'tokens']) {
      const widths = (await ui.findAll({ type: 'Box', key })).map((b: any) => b.props?.width)
      expect([size, key, widths.length]).toEqual([size, key, 5])
      expect([size, key, new Set(widths).size]).toEqual([size, key, 1])
    }
    expect((await ui.find({ type: 'Box', key: 'name' }))?.props?.width).toBe(11) // 'implementer', 'deep-reader'
    expect((await ui.find({ type: 'Box', key: 'dots' }))?.props?.width).toBe(9)
    // In every card the cells come in one order, so with one name width the dots start at one x.
    const orders = new Set((await ui.findAll({ type: 'Box', key: 'line' })).map((l: any) => kidsOfLine(l).map((k: any) => String(keyOf(k)).replace(/-a\d+$/, '')).join(',')))
    expect([size, orders.size]).toEqual([size, 1])
    await ui.unmount()
  }
})

test('the ⚡ is gone from the status line by default; line.perfbutton on brings it back', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { cfg_line_perfbutton: undefined }, surfaces: ['desktop'] })
  await start($)
  let ui = await mountDesktop($, { maxRows: 12 })
  expect(await ui.find({ type: 'Button', key: 'band-settings-btn' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'band-perf' })).toBeUndefined()
  await ui.unmount()
  await $.command.run({ command: 'crew-config', args: 'set line.perfbutton on' })
  ui = await mountDesktop($, { maxRows: 12 })
  expect(await ui.find({ type: 'Button', key: 'band-perf' })).toBeDefined()
  await ui.unmount()
})

test('/crew-ui color: a part takes a palette colour or a #rrggbb; a bad one is refused; the list names every part', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, surfaces: ['desktop'] })
  await start($)
  const say = async (args: string) => String((await $.command.run({ command: 'crew-ui', args }))?.text ?? '')
  expect(await say('color folder pink')).toContain('folder is pink (#ec4899)')
  expect(await say('color model #12AB34')).toContain('model is #12ab34')
  expect(await say('color model #12AB3')).toContain('is not a colour')
  expect(await say('color nose red')).toContain('there is no part nose')
  const list = await say('color')
  for (const p of ['folder pink', 'branch auto', 'limits auto', 'ctx auto', 'tokens auto', 'model #12ab34', 'effort auto']) expect(list).toContain(p)
  const ui = await mountDesktop($, { maxRows: 12 })
  const colours = (await ui.findAll({ type: 'Text' })).map((x: any) => x.props?.color)
  expect(colours).toContain('#ec4899')
  expect(colours).toContain('#12ab34')
  await ui.unmount()
})

// ---- the settings pane: one surface for every Desktop setting (the user's approved design of 2026-12) ------------
test('settings pane: ⚙ opens it and closes it again; the band draws no settings card; its native close closes it', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  let ui = await tallDesk($)
  const keys = await lineKeys(ui)
  expect(keys.indexOf('band-settings')).toBe(keys.length - 2) // right before the ⚡
  await ui.press({ key: 'band-settings-btn' })
  await settle()
  expect(s.opened.map((o: any) => [o.id, o.title, o.focus, o.closeOnEscape])).toEqual([['crew-settings', 'crew-chief settings', true, true]])
  // Nothing of the settings in the band, open or not: no card, no tab, no chip.
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/"(set-|st-)[a-z]|band-settings-panel/)
  await ui.unmount()
  ui = await tallDesk($)
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/"(set-|st-)[a-z]|band-settings-panel/)
  await ui.unmount()
  await pressOn($, 'band-settings-btn') // ⚙ again: closed
  expect(s.closed).toEqual(['crew-settings'])
  await openSettings($)
  const pane = await mountSettings($)
  const close = await pane.find({ key: 'st-close' })
  expect([close?.props?.role, close?.props?.label]).toEqual(['dismiss', 'Close'])
  await pane.press({ key: 'st-close' })
  await settle()
  await pane.unmount()
  expect(s.closed).toEqual(['crew-settings', 'crew-settings'])
  // /crew-ui settings keeps its text form.
  expect(String((await $.command.run({ command: 'crew-ui', args: 'settings' }))?.text ?? '')).toMatch(/^crew-ui settings:\nSaver: /)
})

test('settings pane: a header, five section buttons (the one shown primary), one section at a time, the place kept after a close', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  await openSettings($)
  let pane = await mountSettings($)
  expect((await pane.find({ type: 'Text', text: 'crew-chief settings' }))?.props?.size).toBe('heading')
  expect((await pane.find({ key: 'st-undo' }))?.props?.variant).toBe('secondary')
  const nav = (await pane.findAll({ type: 'Button' })).filter((b: any) => /^st-sec-/.test(keyOf(b) ?? ''))
  expect(nav.map((b: any) => [keyOf(b), b.props?.label, b.props?.variant])).toEqual([
    ['st-sec-saver', 'Saver', 'primary'],
    ['st-sec-cards', 'Cards', undefined],
    ['st-sec-line', 'Status line', undefined],
    ['st-sec-messages', 'Messages', undefined],
    ['st-sec-mascot', 'Mascot', undefined],
  ])
  expect((await pane.find({ type: 'Box', key: 'st-nav' }))?.props?.flexWrap).toBe('wrap')
  expect(await pane.find({ key: 'st-sel-saver' })).toBeDefined()
  expect(await pane.find({ key: 'st-sel-density' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: 'Applies to the whole session, terminal included.' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'Other settings: the /crew-config command' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'Changes save at once.' })).toBeDefined()
  await pane.press({ key: 'st-sec-cards' })
  await settle()
  expect((await pane.find({ key: 'st-sec-cards' }))?.props?.variant).toBe('primary')
  expect(await pane.find({ key: 'st-sel-density' })).toBeDefined()
  expect(await pane.find({ key: 'st-sel-saver' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: 'Settings on this page are for the Desktop only.' })).toBeDefined()
  // show.ctx and show.limits are in one place only: the Status line's parts.
  expect(await pane.find({ key: 'set-show-ctx-on' })).toBeUndefined()
  await pane.unmount()
  // The Status line: the main page, a part's page and back.
  await spGoTo($, 'line', 'part:model')
  pane = await mountSettings($)
  expect(await pane.find({ key: 'st-back' })).toBeDefined()
  expect(await pane.find({ key: 'st-row-icons' })).toBeDefined()
  expect((await pane.findAll({ type: 'Svg' })).map((x: any) => x.props?.alt).slice(-4)).toEqual(['Opus', 'Sonnet', 'Haiku', 'Fable'])
  expect(await pane.find({ key: 'st-part-folder' })).toBeUndefined() // one page at a time
  await pane.press({ key: 'st-back' })
  await settle()
  expect(await pane.find({ key: 'st-part-folder' })).toBeDefined()
  expect(await pane.find({ key: 'st-back' })).toBeUndefined()
  await pane.press({ key: 'st-edit-model' })
  await settle()
  await pane.unmount()
  // Closed and opened again by ⚙: where it was left.
  await pressOn($, 'band-settings-btn')
  await openSettings($)
  pane = await mountSettings($)
  expect([!!(await pane.find({ key: 'st-row-icons' })), (await pane.find({ key: 'st-sec-line' }))?.props?.variant]).toEqual([true, 'primary'])
  await pane.unmount()
})

// [section, page, how, key, value, store key, value wanted]: every row writes the Desktop's own copy where desktopKey
// says so (the shared value stays as it was), the terminal's mascot keys and ui.statusline the shared value.
type SpCase = [string, string, 'press' | 'select' | 'input', string, string, string, string]
async function spCases($: any, s: any, cases: SpCase[]) {
  const seen: string[] = []
  for (const [section, page, how, key, value, store, want] of cases) {
    const shared = store.replace(/_desktop$/, '')
    const before = s.stored[shared]
    await spGoTo($, section, page)
    if (how === 'press') await spPress($, key)
    else if (how === 'select') await spSelect($, key, value)
    else await spInput($, key, value)
    const got = String(s.stored[store])
    if (got !== want || (store !== shared && s.stored[shared] !== before)) seen.push(`${key}=${value}: ${store}=${got} shared=${s.stored[shared]} (was ${before})`)
  }
  return seen
}

test('settings pane: every press and pick in Saver, Cards, Messages and Mascot writes its Desktop copy; the terminal mascot keys stay shared', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  await openSettings($)
  const seen = await spCases($, s, [
    ['saver', 'main', 'press', 'set-perf-agents', '', 'cfg_panel_perf_desktop', 'agents'], // no theme reader: off or agents, two Buttons
    ['cards', 'main', 'select', 'st-sel-density', 'compact', 'cfg_panel_density_desktop', 'compact'],
    ['cards', 'main', 'press', 'set-pictures-text', '', 'cfg_panel_style_desktop', 'text'],
    ['cards', 'main', 'press', 'set-show-guard-off', '', 'cfg_show_guard_desktop', 'off'],
    ['cards', 'main', 'press', 'set-show-saver-off', '', 'cfg_show_saver_desktop', 'off'],
    ['messages', 'main', 'press', 'set-extras-off', '', 'crew_ui_extras_desktop', 'off'],
    ['messages', 'main', 'select', 'st-sel-time', 'hover', 'cfg_ui_time_desktop', 'hover'],
    ['mascot', 'main', 'select', 'st-sel-mascot', 'working', 'cfg_mascot_on_desktop', 'working'],
    ['mascot', 'main', 'select', 'st-sel-size', '72', 'cfg_mascot_size_desktop', '72'],
    ['mascot', 'main', 'input', 'st-mascot-dir', '~/mascots', 'cfg_mascot_dir_desktop', '~/mascots'],
    ['mascot', 'main', 'select', 'st-sel-tmascot', 'always', 'cfg_mascot_terminal', 'always'],
    ['mascot', 'main', 'press', 'set-tmsize-large', '', 'cfg_mascot_terminal_size', 'large'],
    ['mascot', 'main', 'select', 'st-sel-tmlook', 'blocks', 'cfg_mascot_terminal_look', 'blocks'],
  ])
  expect(seen).toEqual([])
  for (const k of ['cfg_mascot_terminal_desktop', 'cfg_mascot_terminal_size_desktop', 'cfg_mascot_terminal_look_desktop']) expect([k, s.stored[k]]).toEqual([k, undefined])
  // An empty folder is the bundled drawings again.
  await spInput($, 'st-mascot-dir', '')
  expect(s.stored.cfg_mascot_dir_desktop).toBe('bundled')
  // The saver level is the session's, one for every surface: no Desktop copy.
  await spGoTo($, 'saver')
  await spSelect($, 'st-sel-saver', 'saver')
  const pane = await mountSettings($)
  expect((await pane.find({ key: 'st-sel-saver' }))?.props?.value).toBe('saver')
  expect(await pane.find({ type: 'Text', text: /^Saver: Opus subagents at medium/ })).toBeDefined()
  expect((await pane.find({ key: 'set-perf-agents' }))?.props?.variant).toBe('primary')
  await pane.unmount()
  expect(Object.keys(s.stored).filter((k) => /saver.*_desktop$/.test(k) && k !== 'cfg_show_saver_desktop')).toEqual([])
})

test('settings pane: every press and pick of the Status line writes its Desktop copy (ui.statusline the shared value)', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  await openSettings($)
  const seen = await spCases($, s, [
    ['line', 'main', 'select', 'st-sel-look', 'tags', 'cfg_line_look_desktop', 'tags'],
    ['line', 'main', 'press', 'set-show-tokens-off', '', 'cfg_show_tokens_desktop', 'off'],
    ['line', 'main', 'press', 'set-show-limits-off', '', 'cfg_show_limits_desktop', 'off'],
    ['line', 'layout', 'select', 'st-sel-sep', 'chevron', 'cfg_line_sep_desktop', 'chevron'],
    ['line', 'layout', 'select', 'st-sel-gap', 'loose', 'cfg_line_gap_desktop', 'loose'],
    ['line', 'layout', 'press', 'set-detail-click', '', 'cfg_line_detail_desktop', 'click'],
    ['line', 'layout', 'press', 'set-perfbutton-off', '', 'cfg_line_perfbutton_desktop', 'off'],
    ['line', 'part:model', 'select', 'st-sel-style-model', 'icon-name', 'cfg_line_part_model_style_desktop', 'icon-name'],
    ['line', 'part:model', 'select', 'st-sel-hue-model', 'blue', 'cfg_line_part_model_hue_desktop', 'blue'],
    ['line', 'part:model', 'input', 'st-hex-model', '#3B82F6', 'cfg_line_part_model_hue_desktop', '#3b82f6'],
    ['line', 'part:model', 'press', 'set-order-model-up', '', 'cfg_line_order_desktop', 'folder,branch,five,week,ctx,model,tokens,effort'],
    ['line', 'part:limits', 'press', 'set-show-limits-on', '', 'cfg_show_limits_desktop', 'on'],
    ['line', 'part:limits', 'select', 'st-sel-windows', 'five', 'cfg_show_week_desktop', 'off'],
    ['line', 'part:limits', 'select', 'st-sel-style-limits', 'bar', 'cfg_line_limits_desktop', 'bar'],
    ['line', 'part:limits', 'select', 'st-sel-line.limits.size', 'large', 'cfg_line_limits_size_desktop', 'large'],
    ['line', 'part:limits', 'press', 'set-opt-line.limits.pace-on', '', 'cfg_line_limits_pace_desktop', 'on'],
    ['line', 'part:limits', 'select', 'st-sel-line.limits.warn', '60', 'cfg_line_limits_warn_desktop', '60'],
    ['line', 'part:ctx', 'select', 'st-sel-style-ctx', 'ring', 'cfg_line_part_ctx_style_desktop', 'ring'],
    ['line', 'part:ctx', 'press', 'set-opt-line.part.ctx.color-fixed', '', 'cfg_line_part_ctx_color_desktop', 'fixed'],
    ['line', 'main', 'press', 'set-statusline-off', '', 'cfg_ui_statusline', 'off'],
  ])
  expect(seen).toEqual([])
  expect(s.stored.cfg_ui_statusline_desktop).toBeUndefined()
  // A colour typed wrong says how, in the hex row, and saves nothing.
  await spGoTo($, 'line', 'part:folder')
  await spInput($, 'st-hex-folder', 'blue-ish')
  const pane = await mountSettings($)
  expect(await pane.find({ type: 'Text', text: 'Use #rrggbb, for example #3b82f6' })).toBeDefined()
  await pane.unmount()
  expect(s.stored.cfg_line_part_folder_hue_desktop).toBeUndefined()
})

test('settings pane: no control inside a Box with a fill, border or hover; plain labels; every page under 150 elements at 45, 59 and 80 cells, with known props', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  const check = propCheck(on)
  await start($)
  // The worst case: the limits and the context as pictures with the level colours (thresholds shown).
  await $.command.run({ command: 'crew-config', args: 'set line.limits bar' })
  await $.command.run({ command: 'crew-config', args: 'set line.part.ctx.style ring' })
  await mainStep($, 'claude-haiku-5-5', 'medium')
  await openSettings($)
  const counts: Record<string, number[]> = {}
  const bad: string[] = []
  for (const id of SP_PAGES) {
    await spGoPage($, id)
    counts[id] = []
    for (const cols of [45, 59, 80]) {
      check.reset()
      const pane = await mountSettings($, cols)
      const a = await spAudit(pane)
      counts[id].push(a.count)
      bad.push(...a.bad.map((x) => `${id}@${cols}: ${x}`))
      bad.push(...(await check.bad(pane)).map((x: string) => `${id}@${cols}: ${x}`))
      if (a.count >= 150) bad.push(`${id}@${cols}: ${a.count} elements`)
      await pane.unmount()
    }
  }
  expect(bad).toEqual([])
  expect(counts['line:part:limits'][0]).toBeGreaterThan(counts['line:part:folder'][0]) // the thresholds and options are there
  console.log('settings pane elements per page (45 / 59 / 80 cells): ' + Object.entries(counts).map(([k, v]) => `${k} ${v.join('/')}`).join(', '))
})

test('settings pane: two choices are two Buttons with one primary, three or more a Select holding the value in force', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  await start($)
  // The worst case: picture styles with their options and the level colours' thresholds.
  await $.command.run({ command: 'crew-config', args: 'set line.limits bar' })
  await $.command.run({ command: 'crew-config', args: 'set line.part.ctx.style ring' })
  await openSettings($)
  const seen: string[] = []
  for (const id of SP_PAGES) {
    await spGoPage($, id)
    const pane = await mountSettings($)
    for (const sel of await pane.findAll({ type: 'Select' })) {
      const opts = (sel.props?.options ?? []).map((o: any) => o.value)
      if (opts.length < 3 && keyOf(sel) !== 'st-sel-preset') seen.push(`${id} ${keyOf(sel)}: ${opts.length} options`)
      if (!opts.includes(sel.props?.value)) seen.push(`${id} ${keyOf(sel)}: value ${sel.props?.value} not an option`)
      if (new Set(opts).size !== opts.length) seen.push(`${id} ${keyOf(sel)}: options repeat`)
    }
    // A pair: set-<name>-<value> Buttons, exactly one primary.
    const groups: Record<string, any[]> = {}
    for (const b of await pane.findAll({ type: 'Button' })) {
      const k = String(keyOf(b) ?? '')
      if (!/^set-/.test(k) || /^set-(reset|order)-/.test(k)) continue
      const base = k.replace(/-[^-]+$/, '')
      ;(groups[base] = groups[base] ?? []).push(b)
    }
    for (const [base, list] of Object.entries(groups)) {
      const primary = list.filter((b) => b.props?.variant === 'primary').length
      if (list.length !== 2 || primary !== 1) seen.push(`${id} ${base}: ${list.length} buttons, ${primary} primary`)
    }
    await pane.unmount()
  }
  expect(seen).toEqual([])
})

test('settings pane in Turkish: words on every page, never a raw id or a message key', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'tr' } })
  await start($)
  // The worst case: picture styles with their options and the level colours' thresholds.
  await $.command.run({ command: 'crew-config', args: 'set line.limits bar' })
  await $.command.run({ command: 'crew-config', args: 'set line.part.ctx.style ring' })
  await openSettings($)
  const RAW = /^(text|tag|pill|short|avatar|icon|state|ring|ring-text|bar|pillbar|blocks|battery|dots|pace|gauge|hairlines|number|compact|dot|both|word|meter|icon-name|hover|click|threshold|fixed|used|left|auto|on|off|small|medium|large|round|flat)$/
  const seen: string[] = []
  for (const id of SP_PAGES) {
    await spGoPage($, id)
    const pane = await mountSettings($, 59)
    const words: string[] = []
    for (const b of await pane.findAll({ type: 'Button' })) words.push(String(b.props?.label ?? ''))
    for (const sel of await pane.findAll({ type: 'Select' })) for (const o of sel.props?.options ?? []) words.push(String(o.label ?? o.value))
    for (const tx of await pane.findAll({ type: 'Text' })) words.push(String(tx.text ?? ''))
    for (const w of words) if (RAW.test(w.trim()) || /\b(st|le|set|preset)_[a-z]/.test(w)) seen.push(`${id}: ${w}`)
    await pane.unmount()
  }
  expect(seen).toEqual([])
  await spGoTo($, 'line', 'part:model')
  const pane = await mountSettings($)
  for (const text of ['crew-chief ayarları', 'Bu parçanın satırdaki stili, rengi ve yeri.', 'Satırda', 'Aile simgeleri', 'Renk', 'Hex kodu', 'Satırdaki yeri']) expect([text, !!(await pane.find({ type: 'Text', text }))]).toEqual([text, true])
  expect((await pane.findAll({ type: 'Button' })).map((b: any) => b.props?.label).filter((l: string) => /Geri|Göster|Gizle|Sola|Sağa|sıfırla|Kartlar/.test(l))).toEqual(['Geri al', 'Kartlar', '‹ Geri', 'Göster', 'Gizle', '← Sola al', 'Sağa al →'])
  expect((await pane.find({ key: 'st-sel-hue-model' }))?.props?.options?.slice(0, 3).map((o: any) => o.label)).toEqual(['Oto (kendi rengi)', 'Kırmızı', 'Turuncu'])
  await pane.unmount()
})

test('settings pane: a preset is one undo step, a reset says when there is nothing to reset, Undo with nothing says so', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en' }, store: { cfg_line_part_model_hue_desktop: 'red' } })
  withDelete(on, s) // a dropped Desktop copy is deleted, as the real store does
  await start($)
  await openSettings($)
  await spGoTo($, 'line')
  let pane = await mountSettings($)
  expect((await pane.find({ key: 'st-sel-preset' }))?.props?.value).toBe('custom') // a colour of its own: Custom
  expect(['check 1', !!(await pane.find({ key: 'set-reset-all' }))]).toEqual(['check 1', true])
  expect(await pane.find({ key: 'set-reset-line' })).toBeUndefined() // the whole line's options are at their default
  expect(['check 2', !!(await pane.find({ type: 'Text', text: 'At the default' }))]).toEqual(['check 2', true])
  await pane.select({ key: 'st-sel-preset', value: 'custom' }) // picking Custom changes nothing
  await settle()
  expect(s.stored.cfg_line_look_desktop).toBeUndefined()
  await pane.unmount()
  await spSelect($, 'st-sel-preset', 'rings')
  expect([s.stored.cfg_line_look_desktop, s.stored.cfg_line_limits_desktop, s.stored.cfg_line_part_model_hue_desktop]).toEqual(['plain', 'ring-text', 'auto'])
  pane = await mountSettings($)
  expect((await pane.find({ key: 'st-sel-preset' }))?.props?.value).toBe('rings')
  expect(['check 3', !!(await pane.find({ type: 'Text', text: 'Applied “Rings”. Undo puts it back.' }))]).toEqual(['check 3', true])
  await pane.press({ key: 'st-undo' })
  await settle()
  // Undo drops the copies the preset made and puts the colour back.
  expect([s.stored.cfg_line_look_desktop, s.stored.cfg_line_limits_desktop, s.stored.cfg_line_part_model_hue_desktop]).toEqual([undefined, undefined, 'red'])
  await pane.press({ key: 'st-undo' })
  await settle()
  expect(['check 4', !!(await pane.find({ type: 'Text', text: 'Nothing to undo.' }))]).toEqual(['check 4', true])
  await pane.unmount()
  // A part's reset: one undo step.
  await spGoTo($, 'line', 'part:model')
  await spPress($, 'set-reset-model')
  expect(s.stored.cfg_line_part_model_hue_desktop).toBeUndefined()
  pane = await mountSettings($)
  expect(await pane.find({ key: 'set-reset-model' })).toBeUndefined()
  await pane.unmount()
  await spPress($, 'st-undo')
  expect(s.stored.cfg_line_part_model_hue_desktop).toBe('red')
  // Red must stay above amber: a pick that breaks it saves nothing and says why.
  await $.command.run({ command: 'crew-config', args: 'set line.limits bar' })
  await spReopen($)
  await spGoTo($, 'line', 'part:limits')
  await spSelect($, 'st-sel-line.limits.warn', '90') // red starts at 80
  expect(s.stored.cfg_line_limits_warn_desktop).toBeUndefined()
  pane = await mountSettings($)
  expect(['check 5', !!(await pane.find({ type: 'Text', text: 'Red must start above amber: nothing was saved.' }))]).toEqual(['check 5', true])
  await pane.unmount()
})

test('settings pane: a locked setting shows its value and the reason, never a control (an environment variable, the padding, a ring)', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on', CREW_CHIEF_LANG: 'en', CREW_CHIEF_PANEL_PERF: 'all', CREW_CHIEF_UI_STATUSLINE: 'on', CREW_CHIEF_PANEL_STYLE: 'cat' } })
  await start($)
  await openSettings($)
  let pane = await mountSettings($)
  expect(await pane.find({ key: 'st-sel-perf' })).toBeUndefined()
  expect(await pane.find({ key: 'set-perf-off' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: 'Set by CREW_CHIEF_PANEL_PERF: all' })).toBeDefined()
  await pane.press({ key: 'st-sec-cards' })
  await settle()
  expect(await pane.find({ key: 'set-pictures-cat' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: 'Set by CREW_CHIEF_PANEL_STYLE: cat' })).toBeDefined()
  await pane.press({ key: 'st-sec-line' })
  await settle()
  expect(await pane.find({ key: 'set-statusline-on' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: 'Set by CREW_CHIEF_UI_STATUSLINE: on' })).toBeDefined()
  await pane.unmount()
  // The padding does nothing in the color look: its value and why, no Select.
  await spGoTo($, 'line', 'layout')
  pane = await mountSettings($)
  expect(await pane.find({ key: 'st-sel-pad' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: /^No effect in this look/ })).toBeDefined()
  await pane.unmount()
  // A command changes a value while the pane is open: the pane reads it again when it opens (a page change reads nothing).
  await $.command.run({ command: 'crew-config', args: 'set line.look soft' })
  await spReopen($)
  pane = await mountSettings($)
  expect(await pane.find({ key: 'st-sel-pad' })).toBeDefined()
  await pane.unmount()
  // A ring never shows the percent: a dim word, no buttons.
  await $.command.run({ command: 'crew-config', args: 'set line.limits ring' })
  await spReopen($)
  await spGoTo($, 'line', 'part:limits')
  pane = await mountSettings($)
  expect(await pane.find({ key: 'set-opt-line.limits.numbers-on' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: 'ring never shows the percent or the reset time' })).toBeDefined()
  await pane.unmount()
})

test('settings pane on the terminal: no Svg; the model icon is its text glyph', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_UI: 'on' }, store: { cfg_line_part_model_style_desktop: 'icon-name' } })
  await start($)
  await mainStep($, 'claude-haiku-5-5', 'medium') // the live line then has a model
  await openSettings($)
  await spGoTo($, 'line', 'part:model')
  const term = await mountSettings($, 63, 'terminal')
  expect(await term.findAll({ type: 'Svg' })).toEqual([])
  expect(await term.find({ type: 'Text', text: /^❦ $/ })).toBeDefined() // the preview's model: its glyph run before Haiku 5.5
  await term.unmount()
  const desk = await mountSettings($)
  expect((await desk.findAll({ type: 'Svg' })).length).toBeGreaterThan(0) // the Desktop draws the family icons
  await desk.unmount()
})
