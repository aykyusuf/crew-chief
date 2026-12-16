// Run: claude plugin test   (from the plugin directory; no session, sign-in, or network)
import { expect, mock, test } from 'claude-code/testing'

const YES = 'Yes, compact'
const LATER = 'Not now'
const NEVER = "Don't ask again this session"
const ANYWAY = 'Compact anyway'
const RETRY = 'Ask Claude to update first'
const CANCEL = 'Cancel'
const TOOL = 'mcp__crew-chief__crew_compact_checkpoint'
const MARKER = '[crew-chief compaction brief]'

const HEADLESS = 'crew-chief: $.session.compact: not available in a headless (-p / SDK) session yet: compaction here runs inside a turn (a /compact prompt); catch it and carry on'

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

type Opts = {
  env?: Record<string, string>
  answers?: string[] // answers to the questions, in order; the last one repeats
  files?: Record<string, string> // path -> text; a path in this map exists
  mtimes?: Record<string, number>
  lines?: number[] // `wc -l` answers, in order
  noGit?: boolean // `git rev-parse` fails (not a repo)
  heads?: string[] // `git rev-parse HEAD` answers, in order; the last one repeats
  dirty?: number // files `git status --porcelain` lists
  summary?: string
  compactFails?: string[] // rejection reasons of the first compaction calls
  store?: Record<string, unknown>
  rateLimits?: unknown[]
  commandFails?: boolean // the engine refuses the /compact command too
  headless?: boolean // the direct call is refused as a headless (-p / SDK, Desktop) session refuses it
  submitFails?: boolean // the engine refuses the plugin's prompt submission
}

function harness(on: any, opts: Opts = {}) {
  const state = {
    tokens: 60_000,
    window: 1_000_000,
    clock: undefined as any,
    questions: [] as string[],
    toasts: [] as string[],
    compactCalls: [] as any[],
    submitted: [] as string[],
    compactRuns: [] as string[], // the args of each /compact the plugin ran
    engineCompacts: false, // headless: the test stands in for the engine running the /compact
    contexts: [] as string[],
    written: [] as string[],
    ran: [] as string[][],
    registered: [] as string[],
    answerAt: 0,
    wcAt: 0,
    headAt: 0,
    gitAsked: 0,
    failuresLeft: [...(opts.compactFails ?? [])],
    agents: [] as string[], // statuses of the session's subagents
    files: { ...(opts.files ?? {}) } as Record<string, string>,
    mtimes: { ...(opts.mtimes ?? {}) } as Record<string, number>,
  }
  const answers = opts.answers ?? [YES]
  mock.env(on, { CREW_CHIEF_UI: 'off', HOME: '/home/me', ...(opts.env ?? {}) })
  state.clock = mock.clock(on, { now: 3_600_000 })
  mock.store(on, opts.store ?? {})
  on('session.usage', () => ({
    value: { startedAt: 3_000_000, context: { window: state.window, tokens: state.tokens, percent: Math.round((state.tokens / state.window) * 100) }, rateLimits: opts.rateLimits ?? [] },
  }))
  mock.session(on)
  on('agent.list', () => ({ value: state.agents.map((status, i) => ({ id: 'a' + i, description: 'x', type: 't', status })) }))
  on('classic.Stop', () => ({}))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.id', () => ({ value: 'sess1' }))
  on('settings.read', () => ({ value: { advisorModel: 'opus' } }))
  on('command.register', () => ({ value: undefined }))
  on('command.list', () => ({ value: [{ name: 'advisor' }] }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('tool.register', ($: any, e: any) => {
    state.registered.push(e.name)
    return { value: undefined }
  })
  on('ui.toast', ($: any, e: any) => {
    state.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('fs.exists', ($: any, e: any) => ({ value: e.path in state.files || e.path === '/home/me/.claude/projects/-work/sess1.jsonl' }))
  on('fs.read', ($: any, e: any) => (e.path in state.files ? { value: state.files[e.path] } : { deny: 'no such file' }))
  on('fs.stat', ($: any, e: any) => (e.path in state.mtimes ? { value: { kind: 'file', size: 1, mtimeMs: state.mtimes[e.path], isLink: false } } : { deny: 'no such file' }))
  on('fs.list', () => ({ value: [] }))
  on('fs.write', ($: any, e: any) => {
    state.written.push(e.path)
    if (typeof e.text === 'string') state.files[e.path] = e.text
    return { value: undefined }
  })
  on('process.run', ($: any, e: any) => {
    state.ran.push(e.argv)
    if (e.argv[0] === 'git' && opts.noGit && e.argv.includes('rev-parse')) {
      state.gitAsked += 1
      return { value: { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository' } }
    }
    if (e.argv[0] === 'git' && opts.heads && e.argv.includes('rev-parse')) {
      if (e.argv.includes('--show-toplevel')) return { value: { exitCode: 0, stdout: '/work\n', stderr: '' } }
      const sha = opts.heads[Math.min(state.headAt, opts.heads.length - 1)]
      state.headAt += 1
      return { value: { exitCode: 0, stdout: sha + '\n', stderr: '' } }
    }
    if (e.argv[0] === 'git') {
      const n = opts.dirty ?? 0
      return { value: { exitCode: 0, stdout: Array.from({ length: n }, (_, i) => ` M file${i}.txt\n`).join(''), stderr: '' } }
    }
    if (e.argv[0] === 'wc') {
      const lines = opts.lines ?? []
      const n = lines[Math.min(state.wcAt, lines.length - 1)] ?? 10
      state.wcAt += 1
      return { value: { exitCode: 0, stdout: `${n} ${e.argv[2]}\n`, stderr: '' } }
    }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('prompt.submit', ($: any, e: any) => {
    if (e.origin && e.origin.kind === 'plugin') {
      state.submitted.push(e.text)
      if (opts.submitFails) throw new Error('refused')
    }
    for (const c of e.context ?? []) state.contexts.push(String(c))
    return { text: e.text }
  })
  on('session.compact', ($: any, e: any) => {
    state.compactCalls.push(e)
    if (opts.headless && !state.engineCompacts) return { skip: HEADLESS } // how a headless session refuses it
    const fail = state.failuresLeft.shift()
    if (fail) throw new Error(fail)
    return { messages: [{ role: 'user', text: opts.summary ?? 'Summary: all good.', toolUses: [] }], tokensBefore: 1, tokensAfter: 1 }
  })
  on('command.run', { command: 'compact' }, ($: any, e: any) => {
    state.compactRuns.push(e.args)
    if (opts.commandFails) throw new Error('refused')
    return { text: '' }
  })
  on('session.start', () => ({ cwd: '/work' }))
  on('session.end', ($: any, e: any) => ({ sessionId: e.sessionId }))
  on('session.measure', ($: any, e: any) => ({ changed: e.changed }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', ($: any, e: any) => {
    if (e.tool !== 'AskUserQuestion') return { result: 'ok' }
    state.questions.push(e.questions[0].question)
    const answer = answers[Math.min(state.answerAt, answers.length - 1)]
    state.answerAt += 1
    if (answer === 'reject') return { deny: 'dismissed' }
    if (answer === 'hang') return new Promise(() => {}) // nobody answers
    return { result: { answers: { [e.questions[0].question]: answer } } }
  })
  on('turn.step', async function* ($: any, e: any) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  return state
}

async function start($: any) {
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  // A compaction needs a conversation to summarize.
  await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: 'hello' }] } })
}

async function setTokens($: any, s: any, tokens: number) {
  s.tokens = tokens
  await $.session.measure({ context: { window: s.window, tokens, percent: 0 }, rateLimits: [], changed: ['context'] })
  await settle()
}

async function finishTurn($: any, s: any) {
  await $.turn.complete({ turnId: 't' + Math.random(), answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer', usage: null })
  await settle()
  await s.clock.advance(0)
  await settle()
}

// The compaction question waits 10 s after a clean turn end.
async function afterGrace(s: any) {
  await s.clock.advance(10_000)
  await settle()
  await s.clock.advance(0)
  await settle()
}

async function askAtTurnEnd($: any, s: any) {
  await finishTurn($, s)
  await afterGrace(s)
}

async function prompt($: any, text = 'go') {
  await $.prompt.submit({ text, origin: { kind: 'composer' } })
}

async function runClock(s: any, ms: number) {
  for (let spent = 0; spent < ms; spent += 250) {
    await s.clock.advance(250)
    await settle()
  }
}

const STATUS = '# P\n\n## Constraints\n- Do not modify `lib/legacy/`\n- "no commits" until told\n\n## Next\n1. AUTH-01\n'
const TASKS = JSON.stringify({ tasks: [{ id: 'AUTH-01', title: 'Login', status: 'in_progress', done_when: 'tests' }] })
const FAITHFUL = 'AUTH-01 in progress. Never touch lib/legacy/. Rule: no commits until told.'
const FILES = { '/work/STATUS.md': STATUS, '/work/tasks.json': TASKS }

// Armed, approved, the turn ends, the compaction runs. For tests that care about what happens after it.
async function compactOnce($: any, s: any) {
  // A fresh measurement arms the flow again after a compaction. It differs from the size before the last
  // compaction: an unchanged figure is the engine's old one (compactCtxStale) and arms nothing.
  await setTokens($, s, Math.max(s.tokens + 1_000, 260_000))
  await $.tool.call({ tool: TOOL, phase: 'p' })
  await askAtTurnEnd($, s)
  if ('/work/STATUS.md' in s.files) s.mtimes['/work/STATUS.md'] = 9_000_000 + s.answerAt
  await finishTurn($, s)
  await runClock(s, 1500)
}

async function approvedPlan($: any, s: any) {
  await setTokens($, s, 260_000)
  const result = await $.tool.call({ tool: TOOL, phase: 'login done' })
  await askAtTurnEnd($, s)
  return result
}

test('the checkpoint tool is registered and a command is added', async ($, on) => {
  const s = harness(on)
  await start($)
  expect(s.registered).toEqual(['crew_compact_checkpoint'])
})

test('no note below the arm size; one note, once, past it', async ($, on) => {
  const s = harness(on)
  await start($)
  await setTokens($, s, 100_000)
  await prompt($, 'go')
  expect(s.contexts.length).toBe(0)
  await setTokens($, s, 260_000)
  await prompt($, 'go on')
  expect(s.contexts.length).toBe(1)
  expect(s.contexts[0]).toContain(TOOL)
  expect(s.contexts[0]).toContain('never in the middle of work')
  await prompt($, 'more')
  expect(s.contexts.length).toBe(1)
})

test('a small window arms at 60 percent', async ($, on) => {
  const s = harness(on)
  s.window = 200_000
  await start($)
  await setTokens($, s, 110_000)
  await prompt($, 'a')
  expect(s.contexts.length).toBe(0)
  await setTokens($, s, 125_000)
  await prompt($, 'b')
  expect(s.contexts.join()).toContain(TOOL)
})

test('the tool says "not needed" when the flow is not armed, and asks nothing', async ($, on) => {
  const s = harness(on)
  await start($)
  await setTokens($, s, 100_000)
  const result = await $.tool.call({ tool: TOOL, phase: 'x' })
  expect(JSON.stringify(result)).toContain('Not needed yet')
  expect(s.questions.length).toBe(0)
})

test('after "not now" the tool still says "not needed", and points at user_requested', async ($, on) => {
  const s = harness(on, { answers: [LATER] })
  await start($)
  await approvedPlan($, s) // the question is asked and declined
  expect(s.questions.length).toBe(1)
  await setTokens($, s, 300_000) // still below the 100k growth that arms it again
  const result = await $.tool.call({ tool: TOOL, phase: 'x' })
  expect(JSON.stringify(result)).toContain('Not needed yet')
  expect(JSON.stringify(result)).toContain('user_requested')
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1) // nothing new was asked
})

test('user_requested beats an earlier "not now": the question comes after the turn', async ($, on) => {
  const s = harness(on, { answers: [LATER, YES], files: FILES, mtimes: { '/work/STATUS.md': 1_000 }, summary: FAITHFUL })
  await start($)
  await approvedPlan($, s)
  expect(s.questions.length).toBe(1)
  await setTokens($, s, 300_000)
  const result = await $.tool.call({ tool: TOOL, phase: 'asked by the user', user_requested: true })
  expect(JSON.stringify(result)).toContain('after this turn finishes')
  expect(s.questions.length).toBe(1) // nothing inside the turn
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(2)
  expect(s.questions[1]).toContain('asked by the user')
  expect(s.submitted.length).toBe(1)
})

test('user_requested also clears "never" and works below the arm size', async ($, on) => {
  const s = harness(on, { answers: [NEVER, YES], files: FILES, mtimes: { '/work/STATUS.md': 1_000 }, summary: FAITHFUL })
  await start($)
  await approvedPlan($, s)
  await setTokens($, s, 100_000)
  const plain = await $.tool.call({ tool: TOOL, phase: 'x' })
  expect(JSON.stringify(plain)).toContain('Not needed yet')
  const result = await $.tool.call({ tool: TOOL, phase: 'y', user_requested: true })
  expect(JSON.stringify(result)).toContain('after this turn finishes')
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(2)
})

test('yes: the tool returns at once, the question comes after the turn, Claude updates the files, then the compaction runs', async ($, on) => {
  const s = harness(on, { answers: [YES], files: FILES, mtimes: { '/work/STATUS.md': 1_000 }, summary: FAITHFUL })
  await start($)
  await setTokens($, s, 260_000)
  const result = await $.tool.call({ tool: TOOL, phase: 'login done' })
  expect(JSON.stringify(result)).toContain('after this turn finishes')
  expect(JSON.stringify(result)).toContain('Do not wait for an answer')
  expect(s.questions.length).toBe(0) // nothing is asked inside the turn
  await finishTurn($, s)
  expect(s.questions.length).toBe(0) // the grace period
  await afterGrace(s)
  expect(s.questions.length).toBe(1)
  expect(s.questions[0]).toContain('260k')
  expect(s.questions[0]).toContain('login done')
  expect(s.submitted.length).toBe(1)
  expect(s.submitted[0]).toContain('approved compacting')
  expect(s.submitted[0]).toContain('STATUS.md')
  expect(s.compactCalls.length).toBe(0)

  // Claude updates STATUS.md during the turn, then the turn ends.
  s.mtimes['/work/STATUS.md'] = 9_000_000
  await finishTurn($, s)
  expect(s.compactCalls.length).toBe(0) // waits a moment so the turn is really over
  await runClock(s, 1500)
  expect(s.compactCalls.length).toBe(1)
  expect(s.compactCalls[0].instructions).toContain(MARKER)
  expect(s.toasts.some((t) => t.startsWith('Compacted. Raw summary saved:'))).toBe(true)
  expect(s.written.some((p) => p.includes('/compact-summaries/compact-'))).toBe(true)
})

test('a yes right after Claude updated the handoff files compacts without another turn', async ($, on) => {
  const s = harness(on, { answers: [YES], files: FILES, mtimes: { '/work/STATUS.md': 3_590_000 }, summary: FAITHFUL })
  await start($)
  await approvedPlan($, s)
  expect(s.submitted.length).toBe(0)
  await runClock(s, 1500)
  expect(s.compactCalls.length).toBe(1)
})

test('the update request never starts a turn: two minutes later the compaction runs anyway', async ($, on) => {
  const s = harness(on, { answers: [YES], files: FILES, mtimes: { '/work/STATUS.md': 1_000 }, summary: FAITHFUL })
  await start($)
  await approvedPlan($, s)
  expect(s.submitted.length).toBe(1)
  await s.clock.advance(60_000)
  await settle()
  expect(s.compactCalls.length).toBe(0)
  await s.clock.advance(61_000)
  await settle()
  await runClock(s, 1500)
  expect(s.toasts.some((t) => t.includes('never got the request'))).toBe(true)
  expect(s.compactCalls.length).toBe(1)
})

test('the update turn runs: the watchdog stays out of it', async ($, on) => {
  const s = harness(on, { answers: [YES, CANCEL], files: FILES, mtimes: { '/work/STATUS.md': 1_000 } })
  await start($)
  await approvedPlan($, s)
  await finishTurn($, s) // the update turn ran, files untouched; the gate question is cancelled
  await s.clock.advance(125_000)
  await settle()
  await runClock(s, 1500)
  expect(s.compactCalls.length).toBe(0)
})

test('a refused update request compacts at once', async ($, on) => {
  const s = harness(on, { answers: [YES], files: FILES, mtimes: { '/work/STATUS.md': 1_000 }, summary: FAITHFUL, submitFails: true })
  await start($)
  await approvedPlan($, s)
  await runClock(s, 1500)
  expect(s.compactCalls.length).toBe(1)
})

test('/crew-compact while the update request is stuck compacts now', async ($, on) => {
  const s = harness(on, { answers: [YES], files: FILES, mtimes: { '/work/STATUS.md': 1_000 }, summary: FAITHFUL })
  await start($)
  await approvedPlan($, s)
  const r = await $.command.run({ command: 'crew-compact', args: '' })
  expect(JSON.stringify(r)).toContain('compacting now')
  await runClock(s, 1500)
  expect(s.compactCalls.length).toBe(1)
})

test('a project with durum.md and ilerleme.md is asked to update those files, not STATUS.md', async ($, on) => {
  const s = harness(on, { answers: [YES], files: { '/work/durum.md': STATUS, '/work/tasks.json': TASKS, '/work/ilerleme.md': '# i\n' }, mtimes: { '/work/durum.md': 1_000 } })
  await start($)
  await approvedPlan($, s)
  expect(s.submitted.length).toBe(1)
  expect(s.submitted[0]).toContain('durum.md')
  expect(s.submitted[0]).toContain('ilerleme.md')
  expect(s.submitted[0]).not.toContain('STATUS.md')
  expect(s.submitted[0]).toContain('/work/durum.md')
})

test('the gate: STATUS.md not updated asks again; "compact anyway" goes on', async ($, on) => {
  const s = harness(on, { answers: [YES, ANYWAY], files: FILES, mtimes: { '/work/STATUS.md': 1_000 } })
  await start($)
  await approvedPlan($, s)
  await finishTurn($, s) // STATUS.md unchanged
  expect(s.questions.length).toBe(2)
  expect(s.questions[1]).toContain('have not changed')
  await runClock(s, 1500)
  expect(s.compactCalls.length).toBe(1)
})

test('the gate: cancel drops the plan; retry asks Claude again in a new turn', async ($, on) => {
  const a = harness(on, { answers: [YES, CANCEL], files: FILES, mtimes: { '/work/STATUS.md': 1_000 } })
  await start($)
  await approvedPlan($, a)
  await finishTurn($, a)
  await runClock(a, 3000)
  expect(a.compactCalls.length).toBe(0)
})

test('the gate: retry submits the update request', async ($, on) => {
  const s = harness(on, { answers: [YES, RETRY], files: FILES, mtimes: { '/work/STATUS.md': 1_000 } })
  await start($)
  await approvedPlan($, s)
  await finishTurn($, s)
  await settle()
  expect(s.submitted.length).toBe(2) // the first came with the yes
  expect(s.submitted[1]).toContain('Update the handoff files')
  expect(s.compactCalls.length).toBe(0)
})

test('a project without handoff files is not asked about them, only told the command, and the compaction does not wait', async ($, on) => {
  const s = harness(on, { answers: [YES] })
  await start($)
  await approvedPlan($, s)
  expect(s.submitted[0]).toContain('no handoff files')
  expect(s.submitted[0]).toContain('/crew-chief:crew-handoff')
  expect(s.submitted[0]).toContain('Do not ask the user')
  expect(s.submitted[0]).toContain('do not create anything')
  expect(s.submitted[0]).toContain('as if they had declined')
  expect(s.submitted[0]).not.toContain('ask the user once')
  expect(s.submitted[0]).not.toMatch(/AskUserQuestion\)/)
  await finishTurn($, s)
  await runClock(s, 1500)
  expect(s.compactCalls.length).toBe(1)
})

test('"don\'t ask again" is kept for the project in .claude/crew-chief.json and read at the next start', async ($, on) => {
  const s = harness(on, { answers: [NEVER] })
  await start($)
  await approvedPlan($, s)
  const path = '/work/.claude/crew-chief.json'
  expect(JSON.parse(s.files[path])['compact.never']).toBe(true)
  // A new session in the same project: never asked, the tool says not needed.
  await start($)
  await setTokens($, s, 450_000)
  const r = await $.tool.call({ tool: TOOL, phase: 'x' })
  expect(JSON.stringify(r)).toContain('Not needed yet')
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1)
})

test('/crew-compact undoes the project\'s "don\'t ask again"; /crew-compact never sets it', async ($, on) => {
  const path = '/work/.claude/crew-chief.json'
  const s = harness(on, { answers: [LATER], files: { [path]: JSON.stringify({ 'compact.never': true, 'compact.ask': '300k' }) } })
  await start($)
  await $.command.run({ command: 'crew-compact', args: '' })
  await runClock(s, 1000)
  const after = JSON.parse(s.files[path])
  expect(after['compact.never']).toBeUndefined()
  expect(after['compact.ask']).toBe('300k') // the other keys stay
  await $.command.run({ command: 'crew-compact', args: 'never' })
  await settle()
  expect(JSON.parse(s.files[path])['compact.never']).toBe(true)
})

test('"not now" arms again only after 100k more tokens', async ($, on) => {
  const s = harness(on, { answers: [LATER] })
  await start($)
  await approvedPlan($, s)
  expect(s.questions.length).toBe(1)
  await setTokens($, s, 300_000)
  await prompt($, 'x')
  expect(s.contexts.length).toBe(0)
  await setTokens($, s, 365_000)
  await prompt($, 'y')
  expect(s.contexts.join()).toContain(TOOL)
})

test('"don\'t ask again" ends it for the session', async ($, on) => {
  const s = harness(on, { answers: [NEVER] })
  await start($)
  await approvedPlan($, s)
  await setTokens($, s, 900_000)
  const again = await $.tool.call({ tool: TOOL, phase: 'z' })
  expect(JSON.stringify(again)).toContain('Not needed yet')
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1)
})

test('a dismissed question is not an error and is not asked again in this cycle', async ($, on) => {
  const s = harness(on, { answers: ['reject'] })
  await start($)
  await approvedPlan($, s)
  expect(s.questions.length).toBe(1)
  expect(s.compactCalls.length).toBe(0)
  await setTokens($, s, 410_000)
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1)
  expect(s.submitted.length).toBe(0)
})

test('a subagent cannot propose a compaction', async ($, on) => {
  const s = harness(on)
  await start($)
  await setTokens($, s, 260_000)
  let outcome = ''
  try {
    outcome = JSON.stringify(await $.tool.call({ tool: TOOL, phase: 'x', agentId: 'sub1' }))
  } catch (err) {
    outcome = String(err)
  }
  expect(outcome).toContain('Only the main conversation')
  expect(s.questions.length).toBe(0)
})

test('fallback: Claude never calls the tool; past 400k the person is asked between turns', async ($, on) => {
  const s = harness(on, { answers: [YES], files: FILES, mtimes: { '/work/STATUS.md': 1_000 } })
  await start($)
  await setTokens($, s, 300_000)
  await finishTurn($, s)
  expect(s.questions.length).toBe(0)
  await setTokens($, s, 410_000)
  await finishTurn($, s)
  expect(s.questions.length).toBe(0) // the grace period
  await afterGrace(s)
  expect(s.questions.length).toBe(1)
  expect(s.submitted.length).toBe(1) // the request to update the handoff files
  expect(s.submitted[0]).toContain('approved compacting')
  expect(s.submitted[0]).toContain('Update the handoff files') // this project has them
  // Claude updates STATUS.md in that turn; the next finished turn starts the compaction. No second question.
  s.mtimes['/work/STATUS.md'] = 9_000_000
  await finishTurn($, s)
  await runClock(s, 1500)
  expect(s.questions.length).toBe(1)
  expect(s.compactCalls.length).toBe(1)
})

test('/crew-compact asks when the turn is over', async ($, on) => {
  const s = harness(on, { answers: [YES] })
  await start($)
  const r = await $.command.run({ command: 'crew-compact', args: '' })
  expect(r.text).toContain('ask when this turn ends')
  await runClock(s, 500)
  expect(s.questions.length).toBe(1)
  expect(s.submitted.length).toBe(1)
})

test('CREW_CHIEF_COMPACT=off: no tool, no note, no flow', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_COMPACT: 'off' } })
  await start($)
  expect(s.registered.length).toBe(0)
  await setTokens($, s, 500_000)
  await prompt($, 'x')
  expect(s.contexts.length).toBe(0)
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(0)
  expect((await $.command.run({ command: 'crew-compact', args: '' })).text).toContain('CREW_CHIEF_COMPACT=off')
})

test('the compaction this plugin starts carries the brief (its own hook is skipped for it)', async ($, on) => {
  const s = harness(on)
  await start($)
  await compactOnce($, s)
  expect(s.compactCalls.length).toBe(1)
  expect(s.compactCalls[0].instructions.startsWith(MARKER)).toBe(true)
  expect(s.compactCalls[0].instructions.split(MARKER).length).toBe(2)
})

test('CREW_CHIEF_COMPACT_FOCUS=off: the flow still runs but sends no brief', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_COMPACT_FOCUS: 'off' } })
  await start($)
  await compactOnce($, s)
  expect(s.compactCalls.length).toBe(1)
  expect(s.compactCalls[0].instructions).toBe(undefined)
})

test('the summary check names what was lost', async ($, on) => {
  const s = harness(on, { files: FILES, summary: 'Working on the login screen.' })
  await start($)
  await compactOnce($, s)
  expect(s.toasts.some((t) => t.startsWith('2 ') && t.includes('missing from the summary'))).toBe(true)
})

test('a summary that kept everything is a plain success with the backup path', async ($, on) => {
  const s = harness(on, { files: FILES, summary: FAITHFUL })
  await start($)
  await compactOnce($, s)
  expect(s.toasts.some((t) => t.startsWith('Compacted. Raw summary saved:'))).toBe(true)
  expect(s.toasts.some((t) => t.includes('missing'))).toBe(false)
})

test('transcript lines lost in a compaction are noticed, and the next compaction copies first', async ($, on) => {
  const s = harness(on, { lines: [100, 60, 80, 90] })
  await start($)
  await compactOnce($, s)
  expect(s.toasts.some((t) => t.includes('lost lines'))).toBe(true)
  expect(s.ran.some((argv) => argv[0] === 'cp')).toBe(false)
  await compactOnce($, s)
  expect(s.ran.some((argv) => argv[0] === 'cp' && argv.includes('/home/me/.claude/projects/-work/sess1.jsonl'))).toBe(true)
})

test('transcript lines kept: nothing is copied and no warning', async ($, on) => {
  const s = harness(on, { lines: [100, 130, 140, 150] })
  await start($)
  await compactOnce($, s)
  await compactOnce($, s)
  expect(s.ran.some((argv) => argv[0] === 'cp')).toBe(false)
  expect(s.toasts.some((t) => t.includes('lost lines'))).toBe(false)
})

test('a compaction refused while a turn runs is retried after a moment', async ($, on) => {
  const s = harness(on, { answers: [YES], compactFails: ['a turn is still running'] })
  await start($)
  await approvedPlan($, s)
  await finishTurn($, s)
  await runClock(s, 1500)
  expect(s.compactCalls.length).toBe(1)
  await runClock(s, 3500)
  expect(s.compactCalls.length).toBe(2)
  expect(s.toasts.some((t) => t.startsWith('Compacted.'))).toBe(true)
})

test('a compaction that keeps failing says so once and stops', async ($, on) => {
  const s = harness(on, { answers: [YES], compactFails: ['boom', 'boom', 'boom', 'boom'] })
  await start($)
  await approvedPlan($, s)
  await finishTurn($, s)
  await runClock(s, 12_000)
  expect(s.toasts.filter((t) => t.startsWith('Compaction did not run:')).length).toBe(1)
  expect(s.compactCalls.length).toBe(4)
})

test('Turkish session: the question and the toast speak Turkish', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_LANG: 'tr' }, answers: ['Evet, compact et'] })
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'giriş bitti' })
  await askAtTurnEnd($, s)
  expect(s.questions[0]).toContain('Bağlam 260k token')
  expect(s.questions[0]).toContain('giriş bitti')
})

test('each compaction starts a fresh cycle: the note and the question come back at the next 250k', async ($, on) => {
  const s = harness(on)
  await start($)
  await setTokens($, s, 260_000)
  await prompt($, 'first note')
  expect(s.contexts.length).toBe(1)
  await compactOnce($, s)
  expect(s.compactCalls.length).toBe(1)
  await setTokens($, s, 30_000)
  await prompt($, 'after the compaction')
  expect(s.contexts.length).toBe(1) // small context: no new note
  expect(JSON.stringify(await $.tool.call({ tool: TOOL, phase: 'x' }))).toContain('Not needed yet')
  expect(s.questions.length).toBe(1)
  await setTokens($, s, 270_000)
  await prompt($, 'much later')
  expect(s.contexts.length).toBe(2)
  await compactOnce($, s)
  expect(s.compactCalls.length).toBe(2)
})

test('Cancel at the gate is not asked again at the very next turn end', async ($, on) => {
  const s = harness(on, { answers: [YES, CANCEL], files: FILES, mtimes: { '/work/STATUS.md': 1_000 } })
  await start($)
  await setTokens($, s, 410_000)
  await askAtTurnEnd($, s) // the fallback question: yes
  await finishTurn($, s) // STATUS.md unchanged: the gate question: cancel
  expect(s.questions.length).toBe(2)
  await askAtTurnEnd($, s)
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(2)
  expect(s.compactCalls.length).toBe(0)
})

test('an interrupted turn does not start the compaction; a finished one does', async ($, on) => {
  const s = harness(on, { answers: [YES], files: FILES, mtimes: { '/work/STATUS.md': 1_000 } })
  await start($)
  await approvedPlan($, s)
  s.mtimes['/work/STATUS.md'] = 9_000_000
  await $.turn.complete({ turnId: 'x', answer: '', durationMs: 1, isAborted: true, reason: 'aborted', usage: null })
  await settle()
  await runClock(s, 2000)
  expect(s.compactCalls.length).toBe(0)
  expect(s.questions.length).toBe(1)
  await finishTurn($, s)
  await runClock(s, 1500)
  expect(s.compactCalls.length).toBe(1)
})

test('fallback path without handoff files: the update request only names the setup command', async ($, on) => {
  const s = harness(on, { answers: [YES] })
  await start($)
  await setTokens($, s, 410_000)
  await askAtTurnEnd($, s)
  expect(s.submitted.length).toBe(1)
  expect(s.submitted[0]).toContain('no handoff files')
  expect(s.submitted[0]).toContain('crew-chief:crew-handoff')
})

test('files that exist keep the plain update request', async ($, on) => {
  const s = harness(on, { answers: [YES], files: FILES, mtimes: { '/work/STATUS.md': 1_000 } })
  await start($)
  await approvedPlan($, s)
  expect(s.submitted[0]).toContain('Update the handoff files')
  expect(s.submitted[0]).not.toContain('no handoff files')
})

const STOP = (tasks: unknown[]) => ({ session_id: 's', transcript_path: '/t', cwd: '/work', hook_event_name: 'Stop', stop_hook_active: false, background_tasks: tasks })

test('the question shows what is running and what is uncommitted', async ($, on) => {
  const s = harness(on, { answers: [LATER], dirty: 3 })
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'login done' })
  await askAtTurnEnd($, s)
  expect(s.questions[0]).toContain('subagents running: 0')
  expect(s.questions[0]).toContain('uncommitted files: 3')
})

test('subagents running when the grace ends: nobody is asked until a later clean turn end', async ($, on) => {
  const s = harness(on)
  s.agents = ['running']
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'x' })
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(0)
  s.agents = ['completed', 'idle']
  await afterGrace(s)
  expect(s.questions.length).toBe(0) // no timer left: it waits for a turn end
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1)
  expect(s.submitted[0]).toContain('approved compacting')
})

test('the fallback question waits for subagents and comes at the next finished turn', async ($, on) => {
  const s = harness(on, { answers: [LATER] })
  s.agents = ['running']
  await start($)
  await setTokens($, s, 410_000)
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(0)
  s.agents = []
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1)
})

test('only a turn that ended with an answer is a phase boundary', async ($, on) => {
  const s = harness(on, { answers: [LATER] })
  await start($)
  await setTokens($, s, 410_000)
  for (const reason of ['error', 'aborted', 'refusal']) {
    await $.turn.complete({ turnId: 'x' + reason, answer: '', durationMs: 1, isAborted: reason === 'aborted', reason, usage: null, ...(reason === 'refusal' ? { refusal: { category: null, explanation: null } } : {}) })
    await settle()
  }
  await afterGrace(s)
  expect(s.questions.length).toBe(0)
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1)
})

test('an approved compaction waits for subagents that started in the meantime', async ($, on) => {
  const s = harness(on, { answers: [YES] })
  await start($)
  await approvedPlan($, s)
  s.agents = ['running']
  await finishTurn($, s)
  await runClock(s, 20_000)
  expect(s.compactCalls.length).toBe(0)
  s.agents = []
  await runClock(s, 6000)
  expect(s.compactCalls.length).toBe(1)
})

test('subagents that never finish: it says so after a while and gives up', async ($, on) => {
  const s = harness(on, { answers: [YES] })
  await start($)
  await approvedPlan($, s)
  s.agents = ['running']
  await finishTurn($, s)
  await s.clock.advance(200_000) // one jump: the waiting is timers, not real time
  await settle()
  expect(s.compactCalls.length).toBe(0)
  expect(s.toasts.some((t) => t.startsWith('Compaction did not run:') && t.includes('still running'))).toBe(true)
})

test('a dev server left open is shown, never waited for, and named to the summarizer', async ($, on) => {
  const s = harness(on, { answers: [YES] })
  await start($)
  await $.classic.Stop(STOP([
    { id: 'b1', type: 'shell', status: 'running', description: 'backend', command: 'uvicorn app:app --port 8000' },
    { id: 'b2', type: 'shell', status: 'running', description: 'frontend', command: 'npm run dev' },
    { id: 'g1', type: 'agent', status: 'running', description: 'an agent', agent_type: 'implementer' },
  ]))
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'p' })
  await askAtTurnEnd($, s)
  expect(s.questions[0]).toContain('background processes: 2 (uvicorn app:app --port 8000, npm run dev)')
  await finishTurn($, s)
  await runClock(s, 1500)
  expect(s.compactCalls.length).toBe(1) // the servers did not hold it back
  expect(s.compactCalls[0].instructions).toContain('Background processes running right now')
  expect(s.compactCalls[0].instructions).toContain('b1: uvicorn app:app --port 8000') // with the task id
})

test('no background processes: nothing extra in the brief', async ($, on) => {
  const s = harness(on)
  await start($)
  await compactOnce($, s)
  expect(s.compactCalls[0].instructions).not.toContain('Background processes')
})

test('/crew-compact while subagents run says to ask again later', async ($, on) => {
  const s = harness(on)
  s.agents = ['pending']
  await start($)
  await $.command.run({ command: 'crew-compact', args: '' })
  await runClock(s, 500)
  expect(s.questions.length).toBe(0)
  expect(s.toasts.some((t) => t.includes('Subagents are still running'))).toBe(true)
})

test('a subagent waiting on a server it started does not hold anything back, and is shown', async ($, on) => {
  const s = harness(on, { answers: [YES] })
  s.agents = ['waiting', 'idle', 'completed']
  await start($)
  await approvedPlan($, s)
  expect(s.questions.length).toBe(1)
  expect(s.questions[0]).toContain('subagents running: 0')
  expect(s.questions[0]).toContain('waiting on background work or approval: 1')
  await finishTurn($, s)
  await runClock(s, 1500)
  expect(s.compactCalls.length).toBe(1)
})

test('a prompt during the grace period holds the question until the next clean turn end', async ($, on) => {
  const s = harness(on, { answers: [LATER] })
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'p' })
  await finishTurn($, s)
  await prompt($, 'one more thing')
  await afterGrace(s)
  expect(s.questions.length).toBe(0)
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1)
})

test('a main-loop model request during the grace period holds the question too', async ($, on) => {
  const s = harness(on, { answers: [LATER] })
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'p' })
  await finishTurn($, s)
  const gen = $.turn.step({ turnId: 'n', index: 0, model: 'claude-sonnet-5-5', messages: [] })
  for await (const _ of gen) {
    // drain
  }
  await afterGrace(s)
  expect(s.questions.length).toBe(0)
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1)
})

test('two turn ends close together give one question', async ($, on) => {
  const s = harness(on, { answers: [LATER] })
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'p' })
  await finishTurn($, s)
  await finishTurn($, s)
  await afterGrace(s)
  await afterGrace(s)
  expect(s.questions.length).toBe(1)
})

test('/clear during the grace period: no question', async ($, on) => {
  const s = harness(on, { answers: [YES] })
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'p' })
  await finishTurn($, s)
  await $.session.end({ reason: 'clear', sessionId: 'sess1', resume: { sessionId: 'sess1' } })
  await afterGrace(s)
  expect(s.questions.length).toBe(0)
  expect(s.submitted.length).toBe(0)
})

test('an unanswered compaction question counts as "not now" after 20 minutes and frees the flow', async ($, on) => {
  const s = harness(on, { answers: ['hang'] })
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'p' })
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1)
  expect((await $.command.run({ command: 'crew-compact', args: '' })).text).toContain('already being arranged')
  await s.clock.advance(20 * 60_000)
  await settle()
  expect(s.toasts).toContain('No answer for 20 min: treated as "Not now".')
  expect(s.submitted.length).toBe(0)
  expect(s.compactCalls.length).toBe(0)
  // "not now": armed again only after 100k more tokens, and nothing is locked
  await setTokens($, s, 300_000)
  await prompt($, 'x')
  expect(s.contexts.length).toBe(0)
  expect((await $.command.run({ command: 'crew-compact', args: '' })).text).toContain('ask when this turn ends')
})

test('an unanswered gate question counts as "cancel" after 20 minutes', async ($, on) => {
  const s = harness(on, { answers: [YES, 'hang'], files: FILES, mtimes: { '/work/STATUS.md': 1_000 } })
  await start($)
  await approvedPlan($, s)
  const done = $.turn.complete({ turnId: 'g', answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer', usage: null })
  await settle()
  expect(s.questions.length).toBe(2)
  await s.clock.advance(20 * 60_000)
  await settle()
  await done
  expect(s.toasts).toContain('No answer for 20 min: treated as "Cancel".')
  await runClock(s, 3000)
  expect(s.compactCalls.length).toBe(0)
})

test('CREW_CHIEF_ASK_TIMEOUT_MIN=off: an unanswered question stays open', async ($, on) => {
  const s = harness(on, { answers: ['hang'], env: { CREW_CHIEF_ASK_TIMEOUT_MIN: 'off' } })
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'p' })
  await askAtTurnEnd($, s)
  await s.clock.advance(60 * 60_000)
  await settle()
  expect(s.toasts.some((t) => t.startsWith('No answer'))).toBe(false)
  expect((await $.command.run({ command: 'crew-compact', args: '' })).text).toContain('already being arranged')
})

test('CREW_CHIEF_ASK_TIMEOUT_MIN=1: the deadline is one minute', async ($, on) => {
  const s = harness(on, { answers: ['hang'], env: { CREW_CHIEF_ASK_TIMEOUT_MIN: '1' } })
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'p' })
  await askAtTurnEnd($, s)
  await s.clock.advance(60_000)
  await settle()
  expect(s.toasts).toContain('No answer for 1 min: treated as "Not now".')
})

test('an AskUserQuestion that Claude raises itself is never given a deadline', async ($, on) => {
  const s = harness(on, { answers: ['hang'] })
  await start($)
  let settled = false
  $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Which database?', header: 'DB', options: [{ label: 'A', description: '' }, { label: 'B', description: '' }], multiSelect: false }] }).then(
    () => (settled = true),
    () => (settled = true),
  )
  await settle()
  await s.clock.advance(60 * 60_000)
  await settle()
  expect(settled).toBe(false)
  expect(s.toasts.some((t) => t.startsWith('No answer'))).toBe(false)
})

test('the gate: after "ask Claude first" and a turn that left the files alone, the compaction goes on instead of asking again', async ($, on) => {
  const s = harness(on, { answers: [YES, RETRY], files: FILES, mtimes: { '/work/STATUS.md': 1_000 } })
  await start($)
  await approvedPlan($, s)
  await finishTurn($, s) // unchanged -> asks (2nd question), the answer is RETRY
  await settle()
  expect(s.submitted.length).toBe(2)
  expect(s.questions.length).toBe(2)
  await finishTurn($, s) // Claude found them current and wrote nothing
  await runClock(s, 1500)
  expect(s.questions.length).toBe(2) // no third question
  expect(s.compactCalls.length).toBe(1)
})

test('the gate: any handoff file written after the approval, or just before it, counts as updated', async ($, on) => {
  const files = { ...FILES, '/work/PROGRESS.md': '# progress' }
  // tasks.json written during the turn, STATUS.md untouched
  const a = harness(on, { answers: [YES], files, mtimes: { '/work/STATUS.md': 1_000 } })
  await start($)
  await approvedPlan($, a)
  a.mtimes['/work/tasks.json'] = 9_000_000
  await finishTurn($, a)
  await runClock(a, 1500)
  expect(a.questions.length).toBe(1)
  expect(a.compactCalls.length).toBe(1)
})

test('the gate: STATUS.md written minutes before the approval (Claude had just updated it) does not ask', async ($, on) => {
  const s = harness(on, { answers: [YES], files: FILES, mtimes: { '/work/STATUS.md': 3_600_000 - 120_000 } })
  await start($)
  await approvedPlan($, s)
  await finishTurn($, s)
  await runClock(s, 1500)
  expect(s.questions.length).toBe(1)
  expect(s.compactCalls.length).toBe(1)
})

// ---- /crew-config: the numbers are the person's ----------------------------------------------

test('crew-config: a saved arm size moves the note, and the command saves, shows and resets it', async ($, on) => {
  const s = harness(on)
  await start($)
  await setTokens($, s, 130_000)
  await prompt($, 'a')
  expect(s.contexts.length).toBe(0) // the default arm size is 250k
  const set = await $.command.run({ command: 'crew-config', args: 'set compact.arm 120k' })
  expect(set.text).toContain('compact.arm = 120k, saved')
  await setTokens($, s, 131_000)
  await prompt($, 'b')
  expect(s.contexts.length).toBe(1)
  expect(s.contexts[0]).toContain(TOOL)
  const list = await $.command.run({ command: 'crew-config', args: '' })
  expect(list.text).toContain('compact.arm = 120k [saved]')
  expect(list.text).toContain('compact.quiet = 10 s')
  const reset = await $.command.run({ command: 'crew-config', args: 'reset compact.arm' })
  expect(reset.text).toContain('back to the default')
  expect((await $.command.run({ command: 'crew-config', args: '' })).text).toContain('compact.arm = 250k')
})

test('crew-config: a bad value or a bad name is refused and saves nothing', async ($, on) => {
  const s = harness(on)
  await start($)
  expect((await $.command.run({ command: 'crew-config', args: 'set compact.arm banana' })).text).toContain('not valid')
  expect((await $.command.run({ command: 'crew-config', args: 'set nope 1' })).text).toContain('not a setting')
  expect((await $.command.run({ command: 'crew-config', args: 'set saver.five 80,abc' })).text).toContain('not valid')
  expect((await $.command.run({ command: 'crew-config', args: '' })).text).toContain('compact.arm = 250k')
})

test('crew-config: the environment variable still wins over a saved value, and the command says so', async ($, on) => {
  const s = harness(on, { env: { CREW_CHIEF_COMPACT_ARM: '300k' } })
  await start($)
  const set = await $.command.run({ command: 'crew-config', args: 'set compact.arm 120k' })
  expect(set.text).toContain('CREW_CHIEF_COMPACT_ARM is set in the environment and still wins (300k)')
  await setTokens($, s, 200_000)
  await prompt($, 'a')
  expect(s.contexts.length).toBe(0)
})

test('crew-config: compact.quiet sets how long the session must stay quiet before the question', async ($, on) => {
  const s = harness(on, { store: { cfg_compact_quiet: '30' } })
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'p' })
  await finishTurn($, s)
  await afterGrace(s) // 10 s: the default would ask now
  expect(s.questions.length).toBe(0)
  await s.clock.advance(20_000)
  await settle()
  await s.clock.advance(0)
  await settle()
  expect(s.questions.length).toBe(1)
})

test('crew-config: compact.fallback off means no question unless Claude proposes one', async ($, on) => {
  const s = harness(on, { store: { cfg_compact_fallback: 'off' } })
  await start($)
  await setTokens($, s, 410_000) // past the ask size, Claude never called the tool
  await finishTurn($, s)
  await afterGrace(s)
  expect(s.questions.length).toBe(0)
})

test('crew-config: without it, the question does come past the ask size', async ($, on) => {
  const s = harness(on)
  await start($)
  await setTokens($, s, 410_000)
  await finishTurn($, s)
  await afterGrace(s)
  expect(s.questions.length).toBe(1)
})

test('crew-config: compact.reask sets how far the context must grow after "not now"', async ($, on) => {
  const s = harness(on, { answers: [LATER], store: { cfg_compact_reask: '20k' } })
  await start($)
  await setTokens($, s, 260_000)
  await $.tool.call({ tool: TOOL, phase: 'p' })
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1)
  await setTokens($, s, 275_000) // +15k: not yet
  await prompt($, 'a')
  const before = s.contexts.length
  await setTokens($, s, 285_000) // +25k: armed again
  await prompt($, 'b')
  expect(s.contexts.length).toBe(before + 1)
})

test('crew-config: a size you set wins on a small window; the percent only scales the defaults', async ($, on) => {
  const s = harness(on, { store: { cfg_compact_arm: '150k', cfg_compact_ask: '190k' } })
  s.window = 200_000
  await start($)
  await setTokens($, s, 130_000) // the default 60 % (120k) would have armed here
  await prompt($, 'a')
  expect(s.contexts.length).toBe(0)
  await setTokens($, s, 155_000)
  await prompt($, 'b')
  expect(s.contexts.length).toBe(1)
})

// ---- the handoff reminder ------------------------------------------------------------------------

const edit = ($: any, path: string, extra: Record<string, unknown> = {}) => $.tool.call({ tool: 'Edit', file_path: path, ...extra })
const said = (r: any, text: string) => JSON.stringify(r).includes(text)

test('handoff: enough edited files put a reminder on the result of an Edit call, once, and not for the handoff files', async ($, on) => {
  const s = harness(on, { files: FILES, mtimes: { '/work/STATUS.md': 1000, '/work/tasks.json': 1000 } })
  await start($)
  for (let i = 0; i < 5; i++) expect(said(await edit($, `/work/src/f${i}.js`), 'Handoff check')).toBe(false)
  const sixth = await edit($, '/work/src/f5.js')
  expect(said(sixth, 'Handoff check: 6 files')).toBe(true)
  expect(said(await edit($, '/work/src/f6.js'), 'Handoff check')).toBe(false) // spaced out
  expect(said(await edit($, '/work/STATUS.md'), 'Handoff check')).toBe(false)
  expect(s.questions.length).toBe(0) // a reminder is never a question
})

test('handoff: writing the handoff files (even from a shell) restarts the count', async ($, on) => {
  const s = harness(on, { files: FILES, mtimes: { '/work/STATUS.md': 1000, '/work/tasks.json': 1000 } })
  await start($)
  for (let i = 0; i < 5; i++) await edit($, `/work/src/f${i}.js`)
  s.mtimes['/work/STATUS.md'] = 5000 // changed by a Bash command, not by an Edit call
  expect(said(await edit($, '/work/src/f5.js'), 'Handoff check')).toBe(false)
  for (let i = 6; i < 11; i++) expect(said(await edit($, `/work/src/f${i}.js`), 'Handoff check')).toBe(false)
  expect(said(await edit($, '/work/src/f11.js'), 'Handoff check: 6 files')).toBe(true)
})

test('handoff: generated files, other folders and subagent edits are counted right; a subagent call never gets the note', async ($, on) => {
  const s = harness(on, { files: FILES, mtimes: { '/work/STATUS.md': 1000 } })
  await start($)
  for (let i = 0; i < 8; i++) await edit($, `/work/node_modules/p/f${i}.js`)
  for (let i = 0; i < 8; i++) await edit($, `/elsewhere/f${i}.js`)
  expect(said(await edit($, '/work/src/ok.js'), 'Handoff check')).toBe(false) // none of the above counted
  for (let i = 0; i < 4; i++) await edit($, `/work/src/s${i}.js`, { agentId: 'sub1' }) // counted, never reminded
  expect(said(await edit($, '/work/src/s4.js', { agentId: 'sub1' }), 'Handoff check')).toBe(false)
  expect(said(await edit($, '/work/src/m.js'), 'Handoff check: 7 files')).toBe(true) // the main session's next call carries it
  void s
})

test('handoff: a project without handoff files, mode off and the environment switch say nothing', async ($, on) => {
  harness(on)
  await start($)
  for (let i = 0; i < 8; i++) expect(said(await edit($, `/work/src/f${i}.js`), 'Handoff check')).toBe(false)
})

test('handoff: mode off by /crew-config or CREW_CHIEF_HANDOFF=off', async ($, on) => {
  harness(on, { files: FILES, mtimes: { '/work/STATUS.md': 1000 }, env: { CREW_CHIEF_HANDOFF: 'off' } })
  await start($)
  for (let i = 0; i < 8; i++) expect(said(await edit($, `/work/src/f${i}.js`), 'Handoff check')).toBe(false)
})

test('handoff: a commit, an answered question and a rule in the prompt each get one reminder', async ($, on) => {
  const s = harness(on, { files: FILES, mtimes: { '/work/STATUS.md': 1000 }, answers: ['Option A'] })
  await start($)
  expect(said(await $.tool.call({ tool: 'Bash', command: 'git commit -m "x"' }), 'A commit was made')).toBe(true)
  expect(said(await $.tool.call({ tool: 'Bash', command: 'git status' }), 'A commit was made')).toBe(false)
  const asked = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Which one?', header: 'x', options: [{ label: 'Option A' }, { label: 'Option B' }] }] })
  expect(said(asked, 'which is a decision') || said(asked, 'a decision')).toBe(true)
  await prompt($, 'Never touch lib/legacy from now on')
  await prompt($, 'fix the login bug')
  expect(s.contexts.filter((c: string) => c.includes('may state a lasting rule')).length).toBe(1)
})

test('handoff: the commit note needs a command that commits and a HEAD that moved', async ($, on) => {
  harness(on, { files: FILES, mtimes: { '/work/STATUS.md': 1000 }, heads: ['aaa', 'aaa', 'bbb', 'bbb', 'bbb'] })
  await start($)
  await prompt($, 'fix the login bug') // the baseline is taken here: aaa
  const note = 'A commit was made'
  expect(said(await $.tool.call({ tool: 'Bash', command: 'echo "git commit -m x"' }), note)).toBe(false) // text only, no git call
  expect(said(await $.tool.call({ tool: 'Bash', command: 'cd /tmp/t && git commit -m x' }), note)).toBe(false) // a temp repo: HEAD still aaa
  expect(said(await $.tool.call({ tool: 'Bash', command: 'git commit -m "x"' }), note)).toBe(true) // HEAD is bbb now
  expect(said(await $.tool.call({ tool: 'Bash', command: 'git commit --amend --no-edit' }), note)).toBe(false) // same sha
})

test('handoff: no git repo is remembered: git is not asked again, the commit note still comes by the command text', async ($, on) => {
  const s = harness(on, { files: FILES, mtimes: { '/work/STATUS.md': 1000 }, noGit: true })
  await start($)
  for (let i = 0; i < 5; i++) await edit($, `/work/src/g${i}.js`)
  await prompt($, 'fix the login bug')
  expect(s.gitAsked).toBe(1)
  expect(said(await $.tool.call({ tool: 'Bash', command: 'git commit -m "x"' }), 'A commit was made')).toBe(true)
  expect(s.gitAsked).toBe(1)
})

test('handoff: a sha moved by someone else is taken quietly every 10th plain Bash call, so a failed commit stays silent', async ($, on) => {
  const s = harness(on, { files: FILES, mtimes: { '/work/STATUS.md': 1000 }, heads: ['aaa', 'bbb'] })
  await start($)
  await prompt($, 'fix the login bug') // baseline aaa
  for (let i = 0; i < 9; i++) await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(s.headAt).toBe(1) // nine plain calls asked nothing
  await $.tool.call({ tool: 'Bash', command: 'ls' }) // the tenth takes bbb
  expect(s.headAt).toBe(2)
  expect(said(await $.tool.call({ tool: 'Bash', command: 'git commit -m "x"' }), 'A commit was made')).toBe(false) // bbb again: failed commit
})

test('handoff: a subagent commit with no note still moves the baseline, so a failed main commit stays silent', async ($, on) => {
  harness(on, { files: FILES, mtimes: { '/work/STATUS.md': 1000 }, heads: ['aaa', 'bbb'] })
  await start($)
  await prompt($, 'fix the login bug') // baseline aaa
  const note = 'A commit was made'
  expect(said(await $.tool.call({ tool: 'Bash', command: 'git commit -m "sub"', agentId: 'sub1' }), note)).toBe(false) // a subagent: no note, takes bbb
  expect(said(await $.tool.call({ tool: 'Bash', command: 'git commit -m "x"' }), note)).toBe(false) // bbb again: failed commit
})

test('handoff: a nearly used limit gets a reminder once', async ($, on) => {
  const s = harness(on, { files: FILES, mtimes: { '/work/STATUS.md': 1000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 93, resetsAt: '2026-11-10T20:00:00Z' }] })
  await start($)
  await prompt($, 'go')
  await prompt($, 'go on')
  expect(s.contexts.filter((c: string) => c.includes('usage limit is nearly used')).length).toBe(1)
})

test('handoff: mode turn asks for the update in a turn of its own after unanswered reminders, once', async ($, on) => {
  const s = harness(on, { files: FILES, mtimes: { '/work/STATUS.md': 1000 }, env: { CREW_CHIEF_HANDOFF: 'turn' } })
  await start($)
  await $.command.run({ command: 'crew-config', args: 'set handoff.files 3' })
  for (let i = 0; i < 3; i++) await edit($, `/work/src/a${i}.js`) // the third one carries the first reminder
  for (let i = 0; i < 4; i++) await edit($, `/work/src/b${i}.js`)
  expect(s.submitted.length).toBe(0)
  await finishTurn($, s)
  await s.clock.advance(8_000)
  await settle()
  expect(s.submitted.filter((t: string) => t.includes('handoff files were not updated')).length).toBe(1)
  await finishTurn($, s)
  await s.clock.advance(8_000)
  await settle()
  expect(s.submitted.filter((t: string) => t.includes('handoff files were not updated')).length).toBe(1) // once per stretch
})


test('headless session: the refused compaction runs once as the /compact command with the brief', async ($, on) => {
  const s = harness(on, { answers: [YES], headless: true })
  await start($)
  await approvedPlan($, s)
  await finishTurn($, s)
  await runClock(s, 12_000)
  expect(s.compactCalls.length).toBe(1) // no retries of the direct call
  expect(s.compactRuns.length).toBe(1)
  expect(s.compactRuns[0]).toContain(MARKER)
  expect(s.toasts.filter((t) => t.startsWith('Compaction started.')).length).toBe(1)
  expect(s.toasts.some((t) => t.startsWith('Compaction did not run'))).toBe(false)
})

test('a working direct compaction runs no /compact command', async ($, on) => {
  const s = harness(on, { answers: [YES] })
  await start($)
  await approvedPlan($, s)
  await finishTurn($, s)
  await runClock(s, 12_000)
  expect(s.compactCalls.length).toBe(1)
  expect(s.compactRuns.length).toBe(0)
  expect(s.toasts.some((t) => t.startsWith('Compacted.'))).toBe(true)
})

test('while the /compact is pending a second approval does nothing; the compaction lets the guard go', async ($, on) => {
  const s = harness(on, { answers: [YES], headless: true })
  await start($)
  await approvedPlan($, s)
  await finishTurn($, s)
  await runClock(s, 1500)
  expect(s.compactRuns.length).toBe(1)
  expect((await $.command.run({ command: 'crew-compact', args: '' })).text).toContain('already')
  expect(JSON.stringify(await $.tool.call({ tool: TOOL, phase: 'again', user_requested: true }))).toContain('already being arranged')
  await askAtTurnEnd($, s)
  await runClock(s, 12_000)
  expect(s.compactRuns.length).toBe(1)
  expect(s.questions.length).toBe(1)
  // The engine runs the /compact: it reaches the session.compact hook.
  s.engineCompacts = true
  await $.session.compact({})
  await settle()
  expect((await $.command.run({ command: 'crew-compact', args: '' })).text).not.toContain('already')
})

test('direct call and /compact command both refused: one toast, the guard is let go', async ($, on) => {
  const s = harness(on, { answers: [YES], headless: true, commandFails: true })
  await start($)
  await approvedPlan($, s)
  await finishTurn($, s)
  await runClock(s, 12_000)
  expect(s.compactRuns.length).toBe(1)
  const failures = s.toasts.filter((t) => t.startsWith('Compaction did not run'))
  expect(failures.length).toBe(1)
  expect(s.toasts.some((t) => t.startsWith('Compaction started.'))).toBe(false)
  expect((await $.command.run({ command: 'crew-compact', args: '' })).text).not.toContain('already')
})

// While a subagent works no compaction is offered, so Claude is not told about the context either: the note
// made Claude tell the user to run /compact by hand while an agent was still building (seen 2026-11-21).
test('no context note while a subagent runs; it comes on the first prompt after they have finished', async ($, on) => {
  const s = harness(on)
  s.agents = ['running']
  await start($)
  await setTokens($, s, 260_000)
  await prompt($)
  expect(s.contexts.some((c: string) => c.includes('The context is about'))).toBe(false)
  s.agents = ['completed']
  await prompt($)
  const notes = s.contexts.filter((c: string) => c.includes('The context is about'))
  expect(notes.length).toBe(1)
  expect(notes[0]).toContain('Do not tell the user to run /compact themselves')
})

test('the checkpoint tool called while a subagent runs says the question waits and not to suggest /compact', async ($, on) => {
  const s = harness(on)
  s.agents = ['running']
  await start($)
  await setTokens($, s, 260_000)
  const r = await $.tool.call({ tool: TOOL, phase: 'x' })
  expect(String(r.result)).toContain('Do not suggest /compact')
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(0)
  s.agents = []
  await askAtTurnEnd($, s)
  expect(s.questions.length).toBe(1)
})
