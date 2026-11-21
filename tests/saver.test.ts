// Run: claude plugin test   (from the plugin directory; no session, sign-in, or network)
import { expect, mock, test } from 'claude-code/testing'

const ON = 'Turn on saver'
const NOT_NOW = 'Not now'
const NEVER = "Don't ask again this session"

// The mod does not wait for the person to answer, so let its pending promises finish.
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

type Window = { kind: string; percentUsed: number; resetsAt?: string }

function usageOf(rateLimits: Window[], extra: Record<string, unknown> = {}) {
  return { startedAt: 0, context: { window: 1_000_000, tokens: 60_000, percent: 6 }, rateLimits, ...extra }
}

// Everything the mod asks Claude Code for, answered from variables the test can change.
type Opts = {
  env?: Record<string, string>
  answer?: string | 'reject'
  refuseCommand?: boolean
  settings?: Record<string, unknown>
  stored?: string
  advisorOff?: boolean // the advisor is not configured: the mod may offer it
  advisorStored?: string
  model?: string
  noAdvisorCommand?: boolean
  advisorRunFails?: boolean
  advisorRunChangesNothing?: boolean
}

function harness(on: any, opts: Opts = {}) {
  const state = {
    usage: usageOf([]),
    answer: opts.answer ?? ON,
    questions: [] as string[],
    toasts: [] as string[],
    efforts: [] as unknown[],
    agentCalls: [] as any[],
    clock: undefined as any,
    storedWrites: [] as unknown[],
    asks: {} as Record<string, unknown>, // the saver question's per-session memory in the plugin store
    sid: 'sess-1',
    advisorWrites: [] as unknown[],
    commandRuns: [] as string[][],
    settings: { ...(opts.advisorOff ? {} : { advisorModel: 'opus' }), ...(opts.settings ?? {}) } as Record<string, unknown>,
  }
  mock.env(on, { CREW_CHIEF_UI: 'off', ...(opts.env ?? {}) })
  state.clock = mock.clock(on, { now: 3_600_000 })
  on('session.usage', () => ({ value: state.usage }))
  on('command.register', () => (opts.refuseCommand ? { deny: 'the name is taken' } : { value: undefined }))
  on('ui.toast', ($: any, e: any) => {
    state.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('settings.read', () => ({ value: state.settings }))
  on('session.id', () => ({ value: state.sid }))
  on('store.keys', () => ({ value: Object.keys(state.asks) }))
  on('store.delete', ($: any, e: any) => {
    delete state.asks[e.key]
    return { value: undefined }
  })
  on('store.get', ($: any, e: any) => ({ value: e.key.startsWith('saver-ask:') ? state.asks[e.key] : e.key === 'advisor' ? opts.advisorStored : opts.stored }))
  on('store.set', ($: any, e: any) => {
    if (e.key.startsWith('saver-ask:')) state.asks[e.key] = e.value
    else if (e.key === 'advisor') state.advisorWrites.push(e.value)
    else state.storedWrites.push(e.value)
    return { value: undefined }
  })
  on('command.list', () => ({ value: opts.noAdvisorCommand ? [{ name: 'saver' }] : [{ name: 'saver' }, { name: 'advisor' }] }))
  on('session.model', () => ({ value: opts.model ?? 'claude-sonnet-5-5' }))
  on('command.run', ($: any, e: any) => {
    state.commandRuns.push([e.command, e.args])
    if (e.command === 'advisor') {
      if (opts.advisorRunFails) return { deny: 'refused' }
      if (!opts.advisorRunChangesNothing) state.settings.advisorModel = e.args
    }
    return { text: '' }
  })
  on('session.start', () => ({ cwd: '/work' }))
  on('session.end', ($: any, e: any) => ({ sessionId: e.sessionId }))
  on('session.measure', ($: any, e: any) => ({ changed: e.changed }))
  on('prompt.submit', ($: any, e: any) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', ($: any, e: any) => {
    if (e.tool === 'Agent') state.agentCalls.push({ ...e })
    if (e.tool !== 'AskUserQuestion') return { result: 'ok' }
    state.questions.push(e.questions[0].question)
    if (state.answer === 'reject') return { deny: 'dismissed' }
    if (state.answer === 'hang') return new Promise(() => {}) // nobody answers
    return { result: { answers: { [e.questions[0].question]: state.answer } } }
  })
  on('turn.step', async function* ($: any, e: any) {
    state.efforts.push(e.effort)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  return state
}

async function measure($: any, state: ReturnType<typeof harness>, rateLimits: Window[], extra: Record<string, unknown> = {}) {
  state.usage = usageOf(rateLimits, extra)
  await $.session.measure({ context: state.usage.context, rateLimits, changed: ['rateLimits'] })
  await settle()
}

async function step($: any, model: string, effort: string | undefined, agentId?: string) {
  const input: Record<string, unknown> = { turnId: 't', index: 0, model, effort, messageCount: 1 }
  if (agentId) input.agentId = agentId
  const stream = $.turn.step(input)
  let piece = await stream.next()
  while (piece.done !== true) piece = await stream.next()
}

const FIVE = (p: number): Window[] => [{ kind: 'five_hour', percentUsed: p, resetsAt: '1970-01-01T05:00:00.000Z' }]

test('the saver starts off: no question below the first threshold, no cap', async ($, on) => {
  const s = harness(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(40))
  await step($, 'claude-opus-5-5', 'high', 'a1')
  expect(s.questions.length).toBe(0)
  expect(s.efforts).toEqual(['high'])
})

test('70 percent asks once; yes caps Opus at medium and Sonnet at high, others untouched', async ($, on) => {
  const s = harness(on, { answer: ON })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  await settle()
  expect(s.questions.length).toBe(1)
  expect(s.questions[0]).toContain('5-hour limit is 72% used')
  expect(s.toasts.some((t) => t.includes('Saver is on'))).toBe(true)

  await step($, 'claude-opus-5-5', 'xhigh', 'a1')
  await step($, 'claude-opus-5-5', 'high', 'a1')
  await step($, 'claude-opus-5-5', 'low', 'a1')
  await step($, 'claude-sonnet-5-5', 'max', 'a2')
  await step($, 'claude-sonnet-5-5', 'high', 'a2')
  await step($, 'claude-haiku-5-5', 'xhigh', 'a3')
  await step($, 'claude-opus-5-5', 'xhigh')
  expect(s.efforts).toEqual(['medium', 'medium', 'low', 'high', 'high', 'xhigh', 'xhigh'])

  await measure($, s, FIVE(85))
  expect(s.questions.length).toBe(1)
})

test('a later threshold asks again after "not now", the same one does not', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(71))
  await measure($, s, FIVE(75))
  expect(s.questions.length).toBe(1)
  await measure($, s, FIVE(83))
  expect(s.questions.length).toBe(2)
  await step($, 'claude-opus-5-5', 'xhigh', 'a1')
  expect(s.efforts).toEqual(['xhigh'])
})

test('crossing two thresholds at once asks only once', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(91))
  await measure($, s, FIVE(92))
  expect(s.questions.length).toBe(1)
})

test('"don\'t ask again" silences the session; a new window is not special', async ($, on) => {
  const s = harness(on, { answer: NEVER })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  await measure($, s, FIVE(95))
  expect(s.questions.length).toBe(1)
})

// A module reload (/reload-plugins) runs session.start again for the same session id: what the person
// answered must survive it. Answered by the dialog here; the band (digit or button) answers the same values.
test('"don\'t ask again" survives a reload of the module in the same session', async ($, on) => {
  const s = harness(on, { answer: NEVER })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  expect(s.questions.length).toBe(1)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(73))
  await measure($, s, FIVE(85))
  await $.turn.complete({ turnId: 't1', answer: 'done', durationMs: 1, isAborted: false, reason: 'answer', usage: null })
  await settle()
  expect(s.questions.length).toBe(1)
})

test('"not now" survives a reload: the same threshold does not ask again, the next one does', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(74))
  expect(s.questions.length).toBe(1)
  await measure($, s, FIVE(81))
  expect(s.questions.length).toBe(2)
})

// The band's question (Desktop card or terminal strip): its short labels answer with the full answer values.
function bandHost(on: any) {
  on('session.surfaces', () => ({ value: ['desktop', 'terminal'] }))
  on('agent.list', () => ({ value: [] }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return Text({ children: ['engine'] })
  })
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
}
const BAND = { hasSurvey: false, isWorking: false, maxRows: 6, bodyColumns: 100, scroll: { offset: 0, bodyRows: 5 }, view: {} }
const mountOn = ($: any, surface: string) => $.ui.mount({ plugin: 'crew-chief', surface, component: 'AbovePrompt', props: BAND, viewport: { columns: 105, rows: 40 } })
const bandAsks = async ($: any, surface: string) => {
  const ui = await mountOn($, surface)
  const found = await ui.find({ type: 'Button', key: 'ask-4' })
  await ui.unmount()
  return found !== undefined
}

for (const [surface, how] of [['desktop', 'the card\'s short "Don\'t ask again"'], ['terminal', 'the strip\'s key 4']]) {
  test(`${how} silences the session, also after a reload`, async ($, on) => {
    const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
    bandHost(on)
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await measure($, s, FIVE(72))
    expect(await bandAsks($, surface)).toBe(true)
    const ui = await mountOn($, surface)
    await ui.press({ key: 'ask-4' })
    await settle()
    await ui.unmount()
    expect(await bandAsks($, surface)).toBe(false)
    expect(Object.values(s.asks).some((v: any) => v.never === true)).toBe(true)
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await measure($, s, FIVE(74))
    await measure($, s, FIVE(92))
    expect(await bandAsks($, surface)).toBe(false)
    expect(s.questions.length).toBe(0)
  })
}

test('the card\'s "Not now" waits for the next threshold, also after a reload', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_UI: 'on' } })
  bandHost(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  const ui = await mountOn($, 'desktop')
  await ui.press({ key: 'ask-3' })
  await settle()
  await ui.unmount()
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(76))
  expect(await bandAsks($, 'desktop')).toBe(false)
  await measure($, s, FIVE(81))
  expect(await bandAsks($, 'desktop')).toBe(true)
})

test('a window whose reset time drifts by seconds is the same window', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, [{ kind: 'five_hour', percentUsed: 72, resetsAt: '1970-01-01T05:00:00.000Z' }])
  await measure($, s, [{ kind: 'five_hour', percentUsed: 72, resetsAt: '1970-01-01T05:00:01.381Z' }])
  await measure($, s, [{ kind: 'five_hour', percentUsed: 73, resetsAt: '1970-01-01T04:59:59.002Z' }])
  expect(s.questions.length).toBe(1)
})

test('another session id starts with a clean slate', async ($, on) => {
  const s = harness(on, { answer: NEVER })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  s.sid = 'sess-2'
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  expect(s.questions.length).toBe(2)
})

test('the weekly window has its own thresholds', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, [{ kind: 'seven_day', percentUsed: 52, resetsAt: '1970-01-07T00:00:00.000Z' }])
  expect(s.questions.length).toBe(1)
  expect(s.questions[0]).toContain('weekly limit is 52% used')
  await measure($, s, [{ kind: 'seven_day', percentUsed: 76, resetsAt: '1970-01-07T00:00:00.000Z' }])
  expect(s.questions.length).toBe(2)
})

test('a reset window (new resetsAt) asks again', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  await measure($, s, [{ kind: 'five_hour', percentUsed: 72, resetsAt: '1970-01-01T10:00:00.000Z' }])
  expect(s.questions.length).toBe(2)
})

test('an unanswered saver question counts as "not now" after 20 minutes, and the next threshold asks again', async ($, on) => {
  const s = harness(on, { answer: 'hang' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  expect(s.questions.length).toBe(1)
  await s.clock.advance(19 * 60_000)
  await settle()
  expect(s.toasts.some((t) => t.startsWith('No answer'))).toBe(false)
  await s.clock.advance(60_000)
  await settle()
  expect(s.toasts).toContain('No answer for 20 min: treated as "Not now".')
  await step($, 'claude-opus-5-5', 'xhigh', 'a1')
  expect(s.efforts).toEqual(['xhigh']) // the saver stayed off
  s.answer = ON
  await measure($, s, FIVE(82))
  expect(s.questions.length).toBe(2) // the lock was released
})

test('a dismissed question is not an error and leaves the saver off', async ($, on) => {
  const s = harness(on, { answer: 'reject' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  expect(s.questions.length).toBe(1)
  await step($, 'claude-opus-5-5', 'xhigh', 'a1')
  expect(s.efforts).toEqual(['xhigh'])
})

test('/clear or a new session turns the saver off again', async ($, on) => {
  const s = harness(on, { answer: ON })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  await settle()
  await step($, 'claude-opus-5-5', 'xhigh', 'a1')
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { sessionId: 's1' } })
  s.sid = 'sess-after-clear' // /clear starts a new session id
  await step($, 'claude-opus-5-5', 'xhigh', 'a1')
  expect(s.efforts).toEqual(['medium', 'xhigh'])
  await measure($, s, FIVE(72))
  await settle()
  expect(s.questions.length).toBe(2)
})

test('CREW_CHIEF_SAVER=off: no questions and no toasts', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_SAVER: 'off' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(95), { context: { window: 1_000_000, tokens: 400_000, percent: 40 } })
  expect(s.questions.length).toBe(0)
  expect(s.toasts.length).toBe(0)
})

test('thresholds can be set from the environment', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW, env: { CREW_CHIEF_SAVER_FIVE_HOUR: '10, 20', CREW_CHIEF_SAVER_SEVEN_DAY: 'junk' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(12))
  expect(s.questions.length).toBe(1)
  await measure($, s, FIVE(21))
  expect(s.questions.length).toBe(2)
  await measure($, s, [{ kind: 'seven_day', percentUsed: 49, resetsAt: '1970-01-07T00:00:00.000Z' }])
  expect(s.questions.length).toBe(2)
  await measure($, s, [{ kind: 'seven_day', percentUsed: 51, resetsAt: '1970-01-07T00:00:00.000Z' }])
  expect(s.questions.length).toBe(3)
})

test('no plan data (API key): nothing to ask, the mod stays quiet', async ($, on) => {
  const s = harness(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, [])
  expect(s.questions.length).toBe(0)
  const status = await $.command.run({ command: 'saver', args: 'status' })
  expect(status.text).toContain('no plan limit data')
})

test('a question that arrives mid-turn waits for the turn to finish', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.prompt.submit({ text: 'do something', origin: { kind: 'composer' } })
  await measure($, s, FIVE(72))
  expect(s.questions.length).toBe(0)
  await $.turn.complete({ turnId: 't1', answer: 'done', durationMs: 1, isAborted: false, reason: 'answer', usage: null })
  await settle()
  expect(s.questions.length).toBe(1)
})

test('a subagent turn ending does not trigger the question', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.prompt.submit({ text: 'go', origin: { kind: 'composer' } })
  await measure($, s, FIVE(72))
  await $.turn.complete({ turnId: 'sub', agentId: 'a1', answer: 'x', durationMs: 1, isAborted: false, reason: 'answer', usage: null })
  expect(s.questions.length).toBe(0)
})

test('the age toast comes once; the old 150k context toast is gone (the compact flow replaced it)', async ($, on) => {
  const s = harness(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  const big = { context: { window: 1_000_000, tokens: 160_000, percent: 16 } }
  await measure($, s, [], big)
  await measure($, s, [], big)
  expect(s.toasts.filter((t) => t.includes('160k')).length).toBe(0)
  await measure($, s, [], { startedAt: -8 * 3_600_000 })
  await measure($, s, [], { startedAt: -9 * 3_600_000 })
  expect(s.toasts.filter((t) => t.includes('opened')).length).toBe(1)
})

test('/saver on, off, status, and a bad word', async ($, on) => {
  const s = harness(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  expect((await $.command.run({ command: 'saver', args: '' })).text).toContain('saver off')
  expect((await $.command.run({ command: 'saver', args: 'on' })).text).toContain('saver on')
  await step($, 'claude-opus-5-5', 'max', 'a1')
  expect(s.efforts).toEqual(['medium'])
  expect((await $.command.run({ command: 'saver', args: 'status' })).text).toContain('saver ON')
  expect((await $.command.run({ command: 'saver', args: 'off' })).text).toContain('saver off')
  await step($, 'claude-opus-5-5', 'max', 'a1')
  expect(s.efforts).toEqual(['medium', 'max'])
  expect((await $.command.run({ command: 'saver', args: 'maybe' })).text).toContain('usage:')
})

test('a main-thread model request counts as a running turn even without a prompt', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await step($, 'claude-opus-5-5', 'high')
  await measure($, s, FIVE(72))
  expect(s.questions.length).toBe(0)
  await $.turn.complete({ turnId: 't1', answer: 'done', durationMs: 1, isAborted: false, reason: 'answer', usage: null })
  await settle()
  expect(s.questions.length).toBe(1)
})

test('a lost turn.complete cannot block the question forever', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.prompt.submit({ text: 'go', origin: { kind: 'composer' } })
  await step($, 'claude-opus-5-5', 'high')
  await s.clock.advance(11 * 60 * 1000)
  await measure($, s, FIVE(72))
  expect(s.questions.length).toBe(1)
})

test('when /saver is taken by another command, ours stays out of its way', async ($, on) => {
  const s = harness(on, { refuseCommand: true })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  let seen = ''
  try {
    seen = JSON.stringify(await $.command.run({ command: 'saver', args: 'on' }))
  } catch (error: any) {
    seen = String(error.message)
  }
  expect(seen).not.toContain('saver on for this session')
  await measure($, s, FIVE(72))
  expect(s.questions.length).toBe(1)
})

test('CREW_CHIEF_SAVER=off keeps the cap toast quiet even after /saver on', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_SAVER: 'off' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(95))
  await $.command.run({ command: 'saver', args: 'on' })
  await step($, 'claude-opus-5-5', 'xhigh', 'a1')
  expect(s.efforts).toEqual(['medium'])
  expect(s.toasts.length).toBe(0)
})

// ---- language -------------------------------------------------------------------------------

const TR_ON = 'Tasarruf modunu aç'
const TR_NOT_NOW = 'Şimdi değil'

async function say($: any, text: string, kind = 'composer') {
  await $.prompt.submit({ text, origin: { kind } })
  await $.turn.complete({ turnId: 't' + text.length, answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer', usage: null })
  await settle()
}

test('Turkish prompts get a Turkish question, Turkish answers, and Turkish toasts', async ($, on) => {
  const s = harness(on, { answer: TR_ON })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await say($, 'tamam yaz bakalım')
  await say($, 'bunu düzelt lütfen')
  await measure($, s, FIVE(72))
  await settle()
  expect(s.questions.length).toBe(1)
  expect(s.questions[0]).toContain('5 saatlik limitin %72 dolu.')
  expect(s.questions[0]).toContain('sonra sıfırlanır')
  expect(s.toasts.some((t) => t.includes('Tasarruf modu bu session için açık'))).toBe(true)
  await step($, 'claude-opus-5-5', 'xhigh', 'a1')
  expect(s.efforts).toEqual(['medium'])
  expect(s.toasts.some((t) => t.includes('Tasarruf: Opus alt ajanı effort xhigh -> medium'))).toBe(true)
  expect(s.storedWrites).toEqual(['tr'])
})

test('the Turkish "don\'t ask again" answer works', async ($, on) => {
  const s = harness(on, { answer: "Bu session'da bir daha sorma" })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await say($, 'tamam yaz bakalım')
  await say($, 'bunu düzelt lütfen')
  await measure($, s, FIVE(72))
  await measure($, s, FIVE(95))
  await settle()
  expect(s.questions.length).toBe(1)
})

test('the remembered language is used before any prompt is typed', async ($, on) => {
  const s = harness(on, { answer: TR_NOT_NOW, stored: 'tr' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  expect(s.questions[0]).toContain('limitin %72 dolu')
  expect(s.storedWrites).toEqual([])
})

test('English prompts win over a remembered Turkish, and the change is remembered', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW, stored: 'tr' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await say($, 'please fix the failing test')
  await say($, 'can you add this to the README')
  await measure($, s, FIVE(72))
  expect(s.questions[0]).toContain('Your 5-hour limit is 72% used')
  expect(s.storedWrites).toEqual(['en'])
})

test('one English prompt does not flip a Turkish session (majority of the last five)', async ($, on) => {
  const s = harness(on, { answer: TR_NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await say($, 'tamam yaz bakalım')
  await say($, 'bunu düzelt lütfen')
  await say($, 'please fix the failing test')
  await measure($, s, FIVE(72))
  expect(s.questions[0]).toContain('limitin %72 dolu')
})

test('CREW_CHIEF_LANG beats the prompts', async ($, on) => {
  const forced = harness(on, { answer: NOT_NOW, env: { CREW_CHIEF_LANG: 'en' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await say($, 'tamam yaz bakalım')
  await say($, 'bunu düzelt lütfen')
  await measure($, forced, FIVE(72))
  expect(forced.questions[0]).toContain('Your 5-hour limit is 72% used')
})

test('the Claude Code language setting selects Turkish with no prompts at all', async ($, on) => {
  const s = harness(on, { answer: TR_NOT_NOW, settings: { language: 'turkish' }, env: { LANG: 'en_US.UTF-8' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  expect(s.questions[0]).toContain('limitin %72 dolu')
})

test('a Turkish locale is the last resort; another language setting is ignored', async ($, on) => {
  const s = harness(on, { answer: TR_NOT_NOW, settings: { language: 'japanese' }, env: { LANG: 'tr_TR.UTF-8' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  expect(s.questions[0]).toContain('limitin %72 dolu')
})

test('/saver speaks Turkish when the session does', async ($, on) => {
  const s = harness(on, { settings: { language: 'turkish' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  s.usage = usageOf([{ kind: 'five_hour', percentUsed: 30, resetsAt: '1970-01-01T05:00:00.000Z' }])
  const status = (await $.command.run({ command: 'saver', args: 'status' })).text
  expect(status).toContain('tasarruf modu kapalı')
  expect(status).toContain('5 saatlik %30')
  expect(status).toContain('sa')
  expect((await $.command.run({ command: 'saver', args: 'on' })).text).toContain('tasarruf modu bu session için açık')
  expect((await $.command.run({ command: 'saver', args: 'status' })).text).toContain('tasarruf modu AÇIK')
  expect((await $.command.run({ command: 'saver', args: 'huh' })).text).toContain('kullanım:')
})

test('a prompt that is a slash command or code never changes the language', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await say($, '/crew-chief:crew-mode auto')
  await say($, 'git status')
  await measure($, s, FIVE(72))
  expect(s.questions[0]).toContain('Your 5-hour limit is 72% used')
  expect(s.storedWrites).toEqual([])
})

test('the language setting beats the locale; the setting loses to CREW_CHIEF_LANG', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW, settings: { language: 'english' }, env: { LANG: 'tr_TR.UTF-8' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  expect(s.questions[0]).toContain('Your 5-hour limit is 72% used')
})

test('only what the person types votes on the language, not notifications or other sessions', async ($, on) => {
  const s = harness(on, { answer: TR_NOT_NOW, stored: 'tr' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  for (const kind of ['task-notification', 'peer', 'scheduled-trigger', 'sdk', 'plugin']) {
    await say($, 'please fix the failing test and add this to the README', kind)
    await say($, 'can you run the build now and tell me what it said', kind)
  }
  await measure($, s, FIVE(72))
  expect(s.questions[0]).toContain('limitin %72 dolu')
  expect(s.storedWrites).toEqual([])
})

test('a prompt from the Remote Control bridge counts like a typed one', async ($, on) => {
  const s = harness(on, { answer: TR_NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await say($, 'tamam yaz bakalım', 'bridge')
  await say($, 'bunu düzelt lütfen', 'bridge')
  await measure($, s, FIVE(72))
  expect(s.questions[0]).toContain('limitin %72 dolu')
})

test('a prompt with a Turkish name or French text does not turn the session Turkish', async ($, on) => {
  const s = harness(on, { answer: NOT_NOW })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await say($, 'Ping Ayşe about it')
  await say($, 'Je ne sais pas, ne touche pas')
  await measure($, s, FIVE(72))
  expect(s.questions[0]).toContain('Your 5-hour limit is 72% used')
  expect(s.storedWrites).toEqual([])
})

// ---- advisor offer --------------------------------------------------------------------------

const ADV_ON = 'Turn it on'
const ADV_LATER = 'Remind me in a week'
const ADV_NEVER = "Don't ask again"
const WEEK = 604_800_000

async function pump($: any, s: any, ms = 3000) {
  for (let spent = 0; spent < ms; spent += 250) {
    await s.clock.advance(250)
    await settle()
  }
}

async function offerSession($: any, on: any, opts: Opts) {
  const s = harness(on, { advisorOff: true, ...opts })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await say($, 'please fix the failing test')
  await settle()
  return s
}

test('advisor off, Sonnet main: offered once after the first finished turn; yes runs /advisor opus', async ($, on) => {
  const s = await offerSession($, on, { answer: ADV_ON })
  expect(s.questions.length).toBe(1)
  expect(s.questions[0]).toContain('The advisor is off. Turned on, Sonnet asks Opus for advice')
  expect(s.questions[0]).toContain('/advisor off switches it off again')
  await pump($, s)
  expect(s.commandRuns).toEqual([['advisor', 'opus']])
  expect(s.advisorWrites).toEqual(['answered'])
  expect(s.toasts.some((t) => t.includes('Advisor set to Opus'))).toBe(true)
  await say($, 'can you add this to the README')
  expect(s.questions.length).toBe(1)
})

test('the advisor offer comes after a finished turn, not at startup', async ($, on) => {
  const s = harness(on, { advisorOff: true, answer: ADV_NEVER })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(10))
  expect(s.questions.length).toBe(0)
})

test('not offered when the advisor is already set', async ($, on) => {
  const s = await offerSession($, on, { advisorOff: false, answer: ADV_ON })
  expect(s.questions.length).toBe(0)
})

for (const env of [
  { CLAUDE_CODE_USE_BEDROCK: '1' },
  { CLAUDE_CODE_USE_VERTEX: 'true' },
  { CLAUDE_CODE_USE_FOUNDRY: '1' },
  { CLAUDE_CODE_USE_ANTHROPIC_AWS: '1' },
  { CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD: '1' },
  { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1' },
  { CREW_CHIEF_ADVISOR_OFFER: 'off' },
]) {
  test(`advisor not offered with ${JSON.stringify(env)}`, async ($, on) => {
    const s = await offerSession($, on, { env, answer: ADV_ON })
    expect(s.questions.length).toBe(0)
  })
}

test('a cloud flag set to 0 does not block the offer', async ($, on) => {
  const s = await offerSession($, on, { env: { CLAUDE_CODE_USE_BEDROCK: '0' }, answer: ADV_NEVER })
  expect(s.questions.length).toBe(1)
})

test('not offered when this Claude Code has no /advisor', async ($, on) => {
  expect((await offerSession($, on, { noAdvisorCommand: true })).questions.length).toBe(0)
})

test('not offered when the main model is unknown', async ($, on) => {
  expect((await offerSession($, on, { model: 'some-other-model' })).questions.length).toBe(0)
})

test('Haiku main is offered the usual advisor', async ($, on) => {
  const s = await offerSession($, on, { model: 'claude-haiku-5-5', answer: ADV_NEVER })
  expect(s.questions[0]).toContain('Turned on, Haiku asks Opus')
})

test('Opus main is offered a second opinion, and gets the Opus advisor', async ($, on) => {
  const s = await offerSession($, on, { model: 'claude-opus-5-5', answer: ADV_ON })
  expect(s.questions[0]).toContain('a second Opus reviews Opus')
  await pump($, s)
  expect(s.commandRuns).toEqual([['advisor', 'opus']])
})

test('Fable main is offered a second opinion with the Fable advisor', async ($, on) => {
  const s = await offerSession($, on, { model: 'claude-fable-5-1', answer: ADV_ON })
  expect(s.questions[0]).toContain('a second Fable reviews Fable')
  await pump($, s)
  expect(s.commandRuns).toEqual([['advisor', 'fable']])
})

test('"remind me in a week" pauses the offer for exactly a week', async ($, on) => {
  const s = await offerSession($, on, { answer: ADV_LATER })
  expect(s.advisorWrites).toEqual(['later:' + (3_600_000 + WEEK)])
  expect(s.commandRuns).toEqual([])
})

test('an unanswered advisor offer counts as "remind me in a week" after 20 minutes, never as "never"', async ($, on) => {
  const s = await offerSession($, on, { answer: 'hang' })
  expect(s.questions.length).toBe(1)
  expect(s.advisorWrites).toEqual([])
  await s.clock.advance(20 * 60_000)
  await settle()
  expect(s.advisorWrites).toEqual(['later:' + (3_600_000 + WEEK)])
  expect(s.commandRuns).toEqual([])
  expect(s.toasts).toContain('No answer for 20 min: treated as "Remind me in a week".')
})

test('"don\'t ask again" is remembered and nothing is run', async ($, on) => {
  const s = await offerSession($, on, { answer: ADV_NEVER })
  expect(s.advisorWrites).toEqual(['never'])
  expect(s.commandRuns).toEqual([])
})

for (const [stored, expected] of [
  ['never', 0],
  ['answered', 0],
  ['later:' + (3_600_000 + 1000), 0],
  ['later:' + (3_600_000 - 1), 1],
  ['later:junk', 1],
] as [string, number][]) {
  test(`stored advisor answer ${stored}: ${expected ? 'offered' : 'not offered'}`, async ($, on) => {
    const s = await offerSession($, on, { advisorStored: stored, answer: ADV_NEVER })
    expect(s.questions.length).toBe(expected)
  })
}

test('a dismissed offer leaves no trace, so it can come back next session', async ($, on) => {
  const s = await offerSession($, on, { answer: 'reject' })
  expect(s.questions.length).toBe(1)
  expect(s.advisorWrites).toEqual([])
  expect(s.commandRuns).toEqual([])
})

test('if /advisor is refused, the person is told to run it, and the offer does not repeat', async ($, on) => {
  const s = await offerSession($, on, { answer: ADV_ON, advisorRunFails: true })
  await pump($, s)
  expect(s.toasts.some((t) => t.includes('Run /advisor yourself to see why'))).toBe(true)
  expect(s.advisorWrites).toEqual(['never'])
})

test('if /advisor succeeds but the setting never appears, the same failure path runs after a few looks', async ($, on) => {
  const s = await offerSession($, on, { answer: ADV_ON, advisorRunChangesNothing: true })
  await pump($, s, 4000)
  expect(s.commandRuns).toEqual([['advisor', 'opus']])
  expect(s.toasts.some((t) => t.includes('Run /advisor yourself to see why'))).toBe(true)
  expect(s.toasts.some((t) => t.includes('Advisor set to'))).toBe(false)
  expect(s.advisorWrites).toEqual(['never'])
})

test('an interrupted turn does not trigger the offer; the next finished one does', async ($, on) => {
  const s = harness(on, { advisorOff: true, answer: ADV_NEVER })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.prompt.submit({ text: 'go', origin: { kind: 'composer' } })
  await $.turn.complete({ turnId: 't1', answer: '', durationMs: 1, isAborted: true, reason: 'aborted', usage: null })
  await settle()
  expect(s.questions.length).toBe(0)
  await say($, 'please fix the failing test')
  expect(s.questions.length).toBe(1)
})

test('the advisor offer waits while a saver question is open, then comes on the next turn', async ($, on) => {
  const s = harness(on, { advisorOff: true, answer: 'something else' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.prompt.submit({ text: 'go', origin: { kind: 'composer' } })
  s.usage = usageOf(FIVE(72))
  await $.session.measure({ context: s.usage.context, rateLimits: FIVE(72), changed: ['rateLimits'] })
  await $.turn.complete({ turnId: 't1', answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer', usage: null })
  await settle()
  expect(s.questions.length).toBe(1)
  expect(s.questions[0]).toContain('5-hour limit is 72% used')
  await say($, 'please fix the failing test')
  expect(s.questions.length).toBe(2)
  expect(s.questions[1]).toContain('The advisor is off')
})

test('a new session offers again unless an answer was remembered', async ($, on) => {
  const s = await offerSession($, on, { answer: 'reject' })
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { sessionId: 's1' } })
  await say($, 'please fix the failing test')
  await settle()
  expect(s.questions.length).toBe(2)
})

test('the advisor offer speaks Turkish when the session does', async ($, on) => {
  const s = harness(on, { advisorOff: true, answer: 'Bir daha sorma', settings: { language: 'turkish' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await say($, 'tamam yaz bakalım')
  await settle()
  expect(s.questions[0]).toContain('Advisor kapalı. Açıkken Sonnet, zor anlarda')
  expect(s.questions[0]).toContain('Opus modeline danışır')
  expect(s.advisorWrites).toEqual(['never'])
})

// ---- ultra-saver -----------------------------------------------------------------------------------

const ULTRA = 'Ultra-saver'
const OPUS_YES = 'Yes, Opus for this call'
const agent = ($: any, input: Record<string, unknown>) => $.tool.call({ tool: 'Agent', prompt: 'x', description: 'x', ...input })

test('/saver ultra: heavy agents run on Sonnet at high, Sonnet is capped, Haiku is left alone, one toast', async ($, on) => {
  const s = harness(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  const r = await $.command.run({ command: 'saver', args: 'ultra' })
  expect(r.text).toContain('ultra-saver on')
  expect((await $.command.run({ command: 'saver', args: 'status' })).text).toContain('saver ON · ultra')
  await agent($, { subagent_type: 'crew-chief:implementer-hard' })
  await agent($, { subagent_type: 'crew-chief:implementer', effort: 'max' })
  await agent($, { subagent_type: 'crew-chief:scanner', effort: 'low' })
  await agent($, { subagent_type: 'fork', model: 'opus' })
  expect(s.agentCalls.map((c: any) => [c.model, c.effort])).toEqual([['sonnet', 'high'], [undefined, 'high'], [undefined, 'low'], ['opus', 'medium']]) // a fork keeps its model; the saver still caps an Opus effort
  expect(s.toasts.filter((x) => x.includes('Ultra-saver: crew-chief:implementer-hard runs on Sonnet at high')).length).toBe(1)
})

test('/saver ultra off keeps the normal saver; /saver off clears both; a new session starts without ultra', async ($, on) => {
  const s = harness(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.command.run({ command: 'saver', args: 'ultra' })
  await $.command.run({ command: 'saver', args: 'ultra off' })
  await agent($, { subagent_type: 'crew-chief:implementer-hard', effort: 'xhigh' })
  expect(s.agentCalls[0].model).toBeUndefined() // not rewritten at the call; the saver caps the effort
  expect(s.agentCalls[0].effort).toBe('medium')
  await $.command.run({ command: 'saver', args: 'ultra' })
  await $.command.run({ command: 'saver', args: 'off' })
  await agent($, { subagent_type: 'crew-chief:implementer-hard' })
  expect(s.agentCalls[1].model).toBeUndefined()
  await $.command.run({ command: 'saver', args: 'ultra' })
  await $.session.end({ sessionId: 's1', reason: 'clear' })
  s.sid = 'sess-after-clear' // /clear starts a new session id
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await agent($, { subagent_type: 'crew-chief:implementer-hard' })
  expect(s.agentCalls[2].model).toBeUndefined()
})

test('ultra: a risky review asks; yes goes through as asked, no runs it on Sonnet at high', async ($, on) => {
  const s = harness(on, { answer: OPUS_YES })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.command.run({ command: 'saver', args: 'ultra' })
  await agent($, { subagent_type: 'crew-chief:reviewer', effort: 'xhigh' })
  expect(s.questions.length).toBe(1)
  expect(s.questions[0]).toContain('asks for the strongest model')
  expect(s.agentCalls[0].model).toBeUndefined()
  expect(s.agentCalls[0].effort).toBe('xhigh')
  s.answer = 'No, Sonnet at high'
  await agent($, { subagent_type: 'crew-chief:reviewer', effort: 'xhigh' })
  expect(s.agentCalls[1].model).toBe('sonnet')
  expect(s.agentCalls[1].effort).toBe('high')
})

test('ultra: an unanswered Opus question is a no after the deadline', async ($, on) => {
  const s = harness(on, { answer: 'hang' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.command.run({ command: 'saver', args: 'ultra' })
  const call = agent($, { subagent_type: 'crew-chief:reviewer', effort: 'xhigh' })
  await settle()
  await s.clock.advance(20 * 60_000 + 1000)
  await settle()
  await call
  expect(s.agentCalls[0].model).toBe('sonnet')
})

test('/saver ultra opus on lifts the model limit for the session; off puts it back', async ($, on) => {
  const s = harness(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.command.run({ command: 'saver', args: 'ultra' })
  await $.command.run({ command: 'saver', args: 'ultra opus on' })
  await agent($, { subagent_type: 'crew-chief:implementer-hard' })
  expect(s.agentCalls[0].model).toBeUndefined()
  await $.command.run({ command: 'saver', args: 'ultra opus off' })
  await agent($, { subagent_type: 'crew-chief:implementer-hard' })
  expect(s.agentCalls[1].model).toBe('sonnet')
})

test('the limit question offers Ultra-saver; choosing it turns it on, and an unanswered question does not', async ($, on) => {
  const s = harness(on, { answer: ULTRA })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, s, FIVE(72))
  expect(s.questions.length).toBe(1)
  expect(s.toasts.some((t) => t.includes('Ultra-saver is on'))).toBe(true)
  await agent($, { subagent_type: 'crew-chief:implementer-hard' })
  expect(s.agentCalls[0].model).toBe('sonnet')

})

test('an unanswered limit question never turns Ultra-saver on', async ($, on) => {
  const h = harness(on, { answer: 'hang' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await measure($, h, FIVE(72))
  await h.clock.advance(20 * 60_000 + 1000)
  await settle()
  await agent($, { subagent_type: 'crew-chief:implementer-hard' })
  expect(h.agentCalls[0].model).toBeUndefined()
})

test('CREW_CHIEF_ULTRA=on starts the session in ultra-saver', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_ULTRA: 'on' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await agent($, { subagent_type: 'crew-chief:implementer-hard' })
  expect(s.agentCalls[0].model).toBe('sonnet')
})

test('ultra speaks Turkish when the session does', async ($, on) => {
  harness(on, { env: { CREW_CHIEF_LANG: 'tr' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  expect((await $.command.run({ command: 'saver', args: 'ultra' })).text).toContain('ultra tasarruf bu session için açık')
})

test('ultra: an approved Opus review keeps its effort at the step too, a non-ultra saver still caps it', async ($, on) => {
  const s = harness(on, { answer: OPUS_YES })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.command.run({ command: 'saver', args: 'ultra' })
  await agent($, { subagent_type: 'crew-chief:reviewer', effort: 'xhigh' })
  await step($, 'claude-opus-5-5', 'xhigh', 'a1')
  expect(s.efforts).toEqual(['xhigh'])
  await $.command.run({ command: 'saver', args: 'ultra off' })
  await step($, 'claude-opus-5-5', 'xhigh', 'a1')
  expect(s.efforts).toEqual(['xhigh', 'medium'])
})

// ---- the saver's mode survives a module reload (seen 2026-11-21: the mod restarted mid-session, its flag
// went back to off, and Opus agents ran at high under a saver the person had turned on) -----------------

test('a module reload in the same session keeps the saver on: an Opus agent call is still capped at medium', async ($, on) => {
  const s = harness(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.command.run({ command: 'saver', args: 'on' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' }) // the reload: fresh flags, same session id
  await agent($, { subagent_type: 'crew-chief:ui-implementer', model: 'opus', effort: 'high' })
  await agent($, { subagent_type: 'crew-chief:implementer-hard' })
  expect(s.agentCalls.map((c: any) => [c.model, c.effort])).toEqual([['opus', 'medium'], [undefined, 'medium']])
  expect((await $.command.run({ command: 'saver', args: 'status' })).text).toContain('saver ON')
})

test('a reload keeps ultra and its standing Opus yes; /saver off is kept too', async ($, on) => {
  const s = harness(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.command.run({ command: 'saver', args: 'ultra' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await agent($, { subagent_type: 'crew-chief:implementer-hard' })
  expect(s.agentCalls.map((c: any) => [c.model, c.effort])).toEqual([['sonnet', 'high']])
  await $.command.run({ command: 'saver', args: 'off' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await agent($, { subagent_type: 'crew-chief:ui-implementer', model: 'opus', effort: 'high' })
  expect(s.agentCalls[1].effort).toBe('high')
})

test('the stored mode belongs to its session: another session id starts with the saver off', async ($, on) => {
  const s = harness(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.command.run({ command: 'saver', args: 'on' })
  s.sid = 'sess-2'
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await agent($, { subagent_type: 'crew-chief:ui-implementer', model: 'opus', effort: 'high' })
  expect(s.agentCalls[0].effort).toBe('high')
})

test('after a reload a running subagent\'s steps are capped again before any new Agent call', async ($, on) => {
  const s = harness(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.command.run({ command: 'saver', args: 'on' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await step($, 'claude-opus-5-5', 'high', 'a1')
  expect(s.efforts).toEqual(['medium'])
})
