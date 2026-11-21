// crew-chief compact flow: gets a long conversation compacted at a good moment, with nothing important
// lost, and only after the person says yes. Part of the mod in hooks/register.js (Claude Code 2.1.287+).
//
// How it works (every step below was checked live on Claude Code 2.1.300, see CHANGELOG 0.6.0):
//   1. Past the "arm" size (250k tokens on a 1M window, 60 % of a small one) the next prompt carries a
//      one-time note telling Claude to call the tool crew_compact_checkpoint at the next natural phase
//      boundary (never mid-task). Claude decides when a phase is over.
//   2. The tool only takes note and returns at once (a tool that waited for the person would hold the turn
//      open, overnight if nobody is there). The person is asked after the turn has ended cleanly and the
//      session has stayed quiet for 10 seconds with no subagent running; otherwise at the next clean turn
//      end. If Claude never calls the tool, the same happens once the "ask" size is passed (400k, 85 % of
//      a small window). Nothing is compacted without a yes; an unanswered question counts as "not now".
//   3. On yes, Claude updates STATUS.md / tasks.json / PROGRESS.md (the handoff files, when the project
//      has them). Compaction waits until STATUS.md has changed (the gate) or the person overrides.
//   4. The compaction runs between turns with a detailed brief for the summarizer (compact-logic.mjs).
//      The same brief is added to a /compact the person types and to an automatic compaction.
//   5. After any compaction: the raw summary is saved, the summary is checked for the person's pinned
//      constraints and the open tasks, a toast says what was missing, and the transcript is checked for
//      lost lines. scripts/compact-restore.sh (SessionStart, compact) puts the pinned lines back.
// Environment: CREW_CHIEF_COMPACT=off turns the whole flow off; CREW_CHIEF_COMPACT_FOCUS=off only stops
// the brief being added to compactions; CREW_CHIEF_COMPACT_ARM / CREW_CHIEF_COMPACT_ASK set the sizes
// ("250k", "400k"). Nothing leaves the machine.
import { open } from './coord.mjs'
import { findHandoff } from './handoff.mjs'
import { statsNoteBoundary } from './stats-flow.mjs'
import { resolveLang } from './lang.mjs'
import { cfgGet, cfgState, projectConfig, projectConfigSet } from './config.mjs'
import { askWithDeadline } from './ask.mjs'
import { nightAfterCompaction } from './night.mjs'
import { uiAnswerOpen } from './crew-ui.mjs'
import { t } from './saver-i18n.mjs'
import { tokensLabel } from './saver-logic.mjs'
import {
  backgroundNote,
  backupName,
  backupsToPrune,
  cardFacts,
  checkSummary,
  compactThresholds,
  directCompactRefused,
  openTasks,
  parseStatus,
  pluginDataDir,
  projectDirName,
  withFocus,
} from './compact-logic.mjs'

export const TOOL_NAME = 'crew_compact_checkpoint'
const TOOL_MATCH = /^mcp__.+__crew_compact_checkpoint$/
// Stands in for ck.askTimer while the quiet time is being read.
const PENDING_TIMER = { cancel() {} }
const COMPACT_DELAY_MS = 1200
const RETRY_MS = 3000
const MAX_RETRIES = 3
const SUMMARIES_KEPT = 5
const TRANSCRIPTS_KEPT = 3
const MAX_UPDATE_RETRIES = 2
// A handoff file written up to this long before the approval counts as already updated (Claude had just done it).
const FRESH_BEFORE_MS = 10 * 60_000
const AGENT_WAIT_MS = 5000
const MAX_AGENT_WAITS = 36
// A /compact handed to the engine that never reached the session.compact hook: after this long the
// "already being arranged" guard is let go so the flow is not stuck for the rest of the session.
const PROMPT_WAIT_MS = 10 * 60_000
// After a yes, the request to update the handoff files goes in as a prompt of its own. If no turn has started
// this long after it (the submission was lost: seen live on 2.1.329), the compaction goes on without it.
const UPDATE_WAIT_MS = 2 * 60_000
// `waiting` is a subagent held on background work it owns (a server it started), on a plan's approval or
// on another agent: none of these is work that a compaction would cut in half, and a subagent that left a
// dev server running stays `waiting` for as long as the server lives, so it must never hold a compaction back.
const RUNNING_STATES = ['pending', 'running']

const TOOL_DESCRIPTION =
  'Propose compacting the conversation. Call it once, and only when a note from crew-chief says the context is large AND you have just finished a phase (a task done, tests passing, before an unrelated area). Never call it in the middle of work. It returns at once; the user is asked after your turn ends. Do not wait for an answer and do not call it again. When the user themselves asked for a compaction, call it with user_requested: true, whatever the context size. Never tell the user to run /compact because this tool said "not needed": /crew-compact does the same.'

const UPDATE_TEXT =
  'Update the handoff files of this project now, for those that exist: STATUS.md (Now, Next, Constraints = every rule the user gave, copied verbatim; keep the lines already there and only add new ones, Decisions, Failed attempts), tasks.json (only status and evidence change), PROGRESS.md (one dated line). If STATUS.md has no Constraints section, do not invent one; say so in your reply. If a Constraint already there looks stale, was contradicted by a later message or has an exception the user gave, do not delete it: name it in your one short line so the user can decide. If the user corrected you in this session on something already listed under Failed attempts or Decisions (the same mistake twice), propose one short rule for Constraints in that line (why, date, model); add it only after a yes. Do not start any new work. Finish with one short line; the conversation is compacted right after your turn ends.'

// A project with no handoff files has nowhere to pin the user's rules. Nobody is asked here (a dialog would
// hold the compaction up while the person may be away): the answer only mentions /crew-chief:crew-handoff.
const SETUP_TEXT =
  'This project has no handoff files (STATUS.md, tasks.json, PROGRESS.md). Do not ask the user about them (no AskUserQuestion, no dialog) and do not create anything; carry on with the compaction exactly as if they had declined. Do not start any new work. Finish with one short line that also mentions, once, that handoff files were not set up and that /crew-chief:crew-handoff sets them up; the conversation is compacted right after your turn ends.'

// The update request names the project's own handoff files (STATUS.md or durum.md, PROGRESS.md or ilerleme.md), with
// their paths, so a project that uses the Turkish names is not sent looking for files it does not have.
async function updateText($) {
  const h = await findHandoff($)
  if (!h) return SETUP_TEXT
  const base = (p) => String(p).split('/').pop()
  const status = h.status ? base(h.status) : 'STATUS.md'
  const tasks = h.tasks ? base(h.tasks) : 'tasks.json'
  const progress = h.progress ? base(h.progress) : 'PROGRESS.md'
  const where = [h.status, h.tasks, h.progress].filter(Boolean).join(', ')
  return UPDATE_TEXT.replaceAll('STATUS.md', status).replaceAll('tasks.json', tasks).replaceAll('PROGRESS.md', progress) + (where ? ` The files: ${where}.` : '')
}

const RESULTS = {
  noted: 'Noted. The user will be asked about compaction after this turn finishes. Do not wait for an answer; carry on and finish the turn normally. Do not call this tool again.',
  notNeeded: 'Not needed yet. Keep working; crew-chief will say when to propose a compaction. If the user themselves asked for a compaction, call this tool again with user_requested: true.',
  busy: 'A compaction is already being arranged. Nothing more to do about it.',
  agents: 'Noted. Subagents are still running, so the user is asked only after they have all finished (a compaction never runs while an agent works). Do not suggest /compact to the user in the meantime and do not call this tool again.',
}

function freshCompact(toolReady = false, directRefused = false) {
  return {
    armed: false,
    nudged: false,
    never: false,
    asking: false,
    askedFallback: false,
    rearmAt: 0,
    plan: null,
    compacting: false,
    toolReady,
    bgTasks: [],
    wantAsk: null, // { phase } once the question is due at a quiet turn end
    askTimer: null, // the one pending grace timer
    activity: 0, // counts main-loop prompts and model requests
    steps: 0, // counts main-loop model requests only (a turn really ran)
    promptPending: false, // a /compact was handed to the engine and has not reached session.compact yet
    directRefused, // $.session.compact was refused in this session: later compactions go straight to /compact
  }
}

let ck = freshCompact()

// The context size the engine reported just before the last compaction, while it still reports that same size
// afterwards. The Desktop app (an SDK session) keeps the old figure until the next model request, the terminal
// counts the new transcript at once; until the figure changes, the band and the flow treat it as unknown.
let ctxStale

// Whether `tokens` is the size from before the last compaction (the engine has not measured again yet). The
// first different figure ends that for good.
export function compactCtxStale(tokens) {
  if (ctxStale === undefined || typeof tokens !== 'number') return false
  if (tokens === ctxStale) return true
  ctxStale = undefined
  return false
}

async function ctxTokensNow($) {
  try {
    const tokens = (await $.session.usage())?.context?.tokens
    return typeof tokens === 'number' ? tokens : undefined
  } catch (err) {
    return undefined
  }
}

// session.start does not fire after /clear, so the tool registered at the start is still there: keep
// toolReady across a reset, and let compactSessionStart (a real start) decide it afresh.
export function resetCompact() {
  cancelAskTimer()
  ck = freshCompact(ck.toolReady, ck.directRefused)
  ctxStale = undefined
  open.compact = false
}

// Each compaction starts a freshCompact cycle: arm again at the arm size, note again, ask again, and no plan
// left over from before it.
function cycleDone() {
  ck.armed = false
  ck.nudged = false
  ck.askedFallback = false
  ck.rearmAt = 0
  ck.plan = null
  ck.wantAsk = null
  cancelAskTimer()
  statsNoteBoundary()
}

function cancelAskTimer() {
  const timer = ck.askTimer
  ck.askTimer = null
  try {
    if (timer) timer.cancel()
  } catch (err) {
    // Already fired.
  }
}

// Called from the mod's main-loop prompt.submit and turn.step hooks: something started after the turn
// ended, so the question waits for the next clean turn end.
// True while a compaction question, plan or compaction is under way (the flow updates the handoff files itself).
export function compactBusy() {
  return Boolean(ck.plan || ck.compacting || ck.asking)
}

// True when a compaction question is due but waits for a turn to end: Claude called the checkpoint tool, or the
// context passed the ask size. At night the Stop hook blocks every turn end, so the night mod puts up the hold file
// on this, the turn ends, and the usual flow (question auto-answered, handoff update, compaction) can run.
export function compactWanted() {
  if (ck.never || ck.plan || ck.compacting || ck.asking) return false
  if (ck.wantAsk) return true
  return ck.armed && !ck.askedFallback && typeof ck.lastTokens === 'number' && typeof ck.askAt === 'number' && ck.lastTokens >= ck.askAt
}

// Counts prompts and model requests; unchanged between two moments means the session stayed quiet.
export function compactActivity() {
  return ck.activity
}

// `kind` 'step': a main-loop model request, proof that a turn is running.
export function compactNoteActivity(kind) {
  ck.activity += 1
  if (kind === 'step') ck.steps += 1
}

// compact.enabled (/crew-config, or CREW_CHIEF_COMPACT=off in the environment).
async function disabled($) {
  return (await safe(() => cfgGet($, 'compact.enabled'), 'on')) === 'off'
}

async function focusOff($) {
  return (await disabled($)) || (await safe(() => $.env.get('CREW_CHIEF_COMPACT_FOCUS'), undefined)) === 'off'
}

// ---- the project's handoff files ------------------------------------------------------------

async function mtimeOf($, path) {
  if (!path) return undefined
  const stat = await safe(() => $.fs.stat(path), undefined)
  return stat ? stat.mtimeMs : undefined
}

// The gate: a handoff file (STATUS.md, tasks.json or PROGRESS.md) has been written since the person approved, or
// just before it (Claude had already updated them). A project without handoff files has nothing to wait for.
async function gateSatisfied($, plan) {
  const h = await findHandoff($)
  if (!h) return true
  for (const file of [h.status, h.tasks, h.progress]) {
    const changed = await mtimeOf($, file)
    if (changed !== undefined && changed > plan.approvedAt - FRESH_BEFORE_MS) return true
  }
  return false
}

// ---- thresholds and the one-time note -------------------------------------------------------

async function limits($, usage) {
  // The sizes come from /crew-config or the environment. Only a size the person set is passed on, so it wins on a
  // small window too; the defaults scale down there, and compact.armpct / askpct set how far.
  const sized = async (key) => {
    const st = await safe(() => cfgState($, key), undefined)
    return st && st.source !== 'default' ? st.value : undefined
  }
  const arm = await sized('compact.arm')
  const ask = await sized('compact.ask')
  const armPct = await safe(() => cfgGet($, 'compact.armpct'), undefined)
  const askPct = await safe(() => cfgGet($, 'compact.askpct'), undefined)
  return compactThresholds(usage?.context?.window, { arm, ask, armFraction: armPct ? armPct / 100 : undefined, askFraction: askPct ? askPct / 100 : undefined })
}

// Called after every measurement and finished turn. Arms the flow at the arm size; after a "not now"
// it arms again only once the context has grown by another 100k.
export async function compactUpdate($, usage) {
  if (await disabled($)) return
  const tokens = usage?.context?.tokens
  if (typeof tokens !== 'number' || compactCtxStale(tokens) || ck.never || ck.plan || ck.compacting) return
  const lim = await limits($, usage)
  ck.lastTokens = tokens
  ck.askAt = lim.ask
  if (!ck.armed && tokens >= Math.max(lim.arm, ck.rearmAt)) {
    ck.armed = true
    ck.nudged = false
    ck.askedFallback = false
  }
}

// The text added (once per arming) to the next prompt, or undefined.
export async function compactNudge($) {
  if (!ck.armed || ck.nudged || ck.never || ck.plan || ck.compacting || !ck.toolReady) return undefined
  if (await disabled($)) return undefined
  // While a subagent works no compaction is offered, so no note either (a note then made Claude tell the user to
  // run /compact by hand, seen 2026-11-21); it goes out on the first prompt after they have all finished.
  if ((await runningAgents($)) > 0) return undefined
  ck.nudged = true
  const usage = await safe(() => $.session.usage(), undefined)
  const tokens = usage?.context?.tokens
  const name = `mcp__${$.plugin.name}__${TOOL_NAME}`
  return `[crew-chief] The context is about ${tokensLabel(tokens)} tokens; quality and cost both get worse from here. At the next natural phase boundary (a task finished, tests passing, before starting an unrelated area; never in the middle of work) call the tool ${name} once with a one-line phase summary. It returns at once and the user is asked after your turn ends; do not wait for an answer and do not call it again. Do not tell the user to run /compact themselves.`
}

// ---- asking and planning --------------------------------------------------------------------

// ---- what is running right now ---------------------------------------------------------------
// Subagents always end and bring a result back, so a compaction waits for them. A dev server or watcher
// left open in the background never ends and compaction does not touch it, so those only get shown (and
// named to the summarizer), never waited for. The processes come from the Stop event's background_tasks.

async function agentCounts($) {
  const list = await safe(() => $.agent.list(), [])
  return {
    running: list.filter((a) => RUNNING_STATES.includes(a.status)).length,
    waiting: list.filter((a) => a.status === 'waiting').length,
  }
}

export async function runningAgents($) {
  return (await agentCounts($)).running
}

async function dirtyFiles($) {
  const r = await safe(() => $.process.run(['git', 'status', '--porcelain']), undefined)
  if (!r || r.exitCode !== 0) return undefined
  return r.stdout.split('\n').filter((line) => line.trim() !== '').length
}

function processNames() {
  return ck.bgTasks.map((task) => task.command || task.description || task.id).filter(Boolean)
}

// With the task id: after a compaction Claude no longer remembers the handles of background tasks it started
// (anthropics/claude-code#29193), so the summary should keep them.
function processHandles() {
  return ck.bgTasks.map((task) => (task.id ? task.id + ': ' : '') + (task.command || task.description || '')).filter(Boolean)
}

// The state in one sentence (the question's plain text: the terminal, the dialog) and as short facts (the
// Desktop card's chips), from one read of the agents, the background processes and git.
async function stateLine($, lang, agents, waiting) {
  const parts = [t(lang, 'ck_state_agents', { n: agents })]
  const facts = []
  if (waiting > 0) {
    parts.push(t(lang, 'ck_state_waiting', { n: waiting }))
    facts.push(t(lang, 'ck_fact_waiting', { n: waiting }))
  }
  const names = processNames()
  if (names.length > 0) {
    parts.push(t(lang, 'ck_state_shells', { n: names.length, list: names.slice(0, 3).map((n) => n.slice(0, 40)).join(', ') }))
    facts.push(t(lang, 'ck_fact_shells', { n: names.length }))
  }
  const dirty = await dirtyFiles($)
  if (dirty !== undefined) {
    parts.push(t(lang, 'ck_state_dirty', { n: dirty }))
    facts.push(t(lang, 'ck_fact_dirty', { n: dirty }))
  }
  facts.push(t(lang, 'ck_fact_agents', { n: agents }))
  return { line: t(lang, 'ck_state', { parts: parts.join(', ') }), facts }
}

async function askAndPlan($, why) {
  if (ck.asking || open.saver || open.reset) return 'busy'
  const { running: agents, waiting } = await agentCounts($)
  if (agents > 0) return 'subagents'
  ck.asking = true
  open.compact = true
  try {
    const lang = await resolveLang($)
    const usage = await safe(() => $.session.usage(), undefined)
    const tokens = usage?.context?.tokens
    const answers = [t(lang, 'ck_yes'), t(lang, 'ck_later'), t(lang, 'ck_never')]
    const phase = why.phase ? t(lang, 'ck_phase', { phase: why.phase }) : ''
    const state = await stateLine($, lang, agents, waiting)
    // On Desktop the question is a card: a topic, one short line, the facts as chips, what happens in one line.
    const card = {
      kind: 'card',
      topic: t(lang, 'ck_topic'),
      question: t(lang, 'ck_question'),
      facts: cardFacts([t(lang, 'ck_fact_ctx', { tokens: tokensLabel(tokens) }), why.phase ? t(lang, 'ck_fact_phase', { phase: why.phase }) : '', ...state.facts]),
      note: t(lang, 'ck_note'),
      quiet: 2, // "don't ask again": a quiet text button at the end
      // Where the Desktop status line is drawn the question is not a card but a small lit chip at the line's end
      // (pressed: answers[0]; its ✕: answers[1]); "don't ask again" is /crew-compact never there.
      chip: { text: typeof tokens === 'number' ? `⇣ compact ${tokensLabel(tokens)}` : '⇣ compact', yes: 0, no: 1, toast: t(lang, 'ck_chip_toast') },
    }
    let answer
    try {
      // Unanswered: "not now", the same as clicking it. At night: yes, nobody is there to ask (hooks/src/night.js).
      answer = await askWithDeadline($, t(lang, 'ck_ask', { tokens: tokensLabel(tokens), phase, state: state.line }), answers, answers[1], card, { answer: answers[0], hold: true })
    } catch (err) {
      return 'unavailable'
    }
    if (answer === answers[0]) {
      ck.plan = { approvedAt: await $.clock.now(), retries: 0 }
      return 'approved'
    }
    if (answer === answers[2]) {
      ck.never = true
      // Kept for this project (.claude/crew-chief.json), not only for this session; /crew-compact undoes it.
      await projectConfigSet($, 'compact.never', true)
      return 'never'
    }
    ck.armed = false
    ck.rearmAt = (typeof tokens === 'number' ? tokens : 0) + (await safe(() => cfgGet($, 'compact.reask'), 100_000))
    return 'declined'
  } finally {
    ck.asking = false
    open.compact = false
  }
}

// Asks Claude, in a new turn, to update the handoff files (the path with no tool call to answer). The yes is
// never left hanging on that prompt: if the submission is refused, or no turn has started UPDATE_WAIT_MS later,
// the compaction goes on without the update.
async function requestStateUpdate($) {
  const plan = ck.plan
  const text = 'crew-chief: the user approved compacting this conversation. ' + (await updateText($))
  if (plan) plan.requestedSteps = ck.steps
  $.prompt.submit({ text }).catch(() => updateLost($, plan))
  if (!plan) return
  $.clock.after(UPDATE_WAIT_MS, () => {
    if (ck.plan === plan && ck.steps === plan.requestedSteps) return updateLost($, plan)
  })
}

async function updateLost($, plan) {
  if (!plan || ck.plan !== plan || ck.asking || ck.compacting) return
  $.ui.toast(t(await resolveLang($), 'toast_compact_update_lost'), { timeoutMs: 12000 })
  scheduleCompaction($)
}

// Right after a yes. Handoff files Claude wrote in the last few minutes already pass the gate (advancePlan
// would let the compaction through after the update turn anyway), so the compaction goes on without one more
// turn. Otherwise Claude is asked to update them first. A project with no handoff files still gets that turn:
// its answer names /crew-chief:crew-handoff.
async function afterApproval($) {
  const plan = ck.plan
  if (!plan) return
  if ((await findHandoff($)) && (await gateSatisfied($, plan))) {
    if (ck.plan === plan) scheduleCompaction($)
    return
  }
  requestStateUpdate($)
}

// After a clean turn end: wait compact.quiet seconds, then ask if nothing started meanwhile. At most one timer.
async function scheduleAsk($) {
  if (ck.askTimer) return
  ck.askTimer = PENDING_TIMER // a second call during the read below must not start a second timer
  const cycle = ck
  const seen = ck.activity
  const graceMs = (await safe(() => cfgGet($, 'compact.quiet'), 10)) * 1000
  if (cycle !== ck || ck.askTimer !== PENDING_TIMER) return // /clear, /resume, a new session or a cancel since
  ck.askTimer = $.clock.after(graceMs, () => {
    if (cycle !== ck) return // /clear, /resume or a new session since
    ck.askTimer = null
    return askAfterGrace($, seen)
  })
}

async function askAfterGrace($, seen) {
  const why = ck.wantAsk
  if (!why) return
  if (!ck.armed || ck.never || ck.plan || ck.compacting || (await disabled($))) {
    ck.wantAsk = null
    return
  }
  if (ck.activity !== seen) return // a new turn started: ask at its end instead
  const outcome = await askAndPlan($, why)
  // 'busy' (another question is open) and 'subagents' keep the request for the next clean turn end.
  if (outcome === 'busy' || outcome === 'subagents') return
  ck.wantAsk = null
  if (outcome === 'approved') await afterApproval($)
  // Dismissed, or nobody can be asked: the 400k fallback does not ask again in this cycle either.
  else if (outcome === 'unavailable') ck.askedFallback = true
}

async function advancePlan($) {
  const plan = ck.plan
  if (!plan || ck.asking || open.saver || open.reset) return
  if (await gateSatisfied($, plan)) {
    scheduleCompaction($)
    return
  }
  // Claude was already asked to update and its turn is over with the files untouched: it found them current.
  // Asking the same question again only loops, so the compaction goes on.
  if (plan.retries > 0) {
    scheduleCompaction($)
    return
  }
  const lang = await resolveLang($)
  const answers = [t(lang, 'ck_gate_anyway'), t(lang, 'ck_gate_retry'), t(lang, 'ck_gate_cancel')]
  ck.asking = true
  open.compact = true
  let answer
  try {
    // Unanswered: "cancel", the same as clicking it. At night: compact anyway (the update turn already ran).
    answer = await askWithDeadline($, t(lang, 'ck_gate_ask'), answers, answers[2], undefined, { answer: answers[0], hold: true })
  } catch (err) {
    answer = answers[2]
  } finally {
    ck.asking = false
    open.compact = false
  }
  if (answer === answers[0]) {
    scheduleCompaction($)
  } else if (answer === answers[1] && plan.retries < MAX_UPDATE_RETRIES) {
    plan.retries += 1
    requestStateUpdate($)
  } else {
    const usage = await safe(() => $.session.usage(), undefined)
    const tokens = usage?.context?.tokens
    ck.plan = null
    ck.armed = false
    ck.rearmAt = (typeof tokens === 'number' ? tokens : 0) + (await safe(() => cfgGet($, 'compact.reask'), 100_000))
  }
}

// The question the person asked for (/crew-compact, or the band's compact key): clears "never", asks when the
// loop is free (a command or a key must not hold the turn while the person answers).
function compactAskLater($) {
  if (ck.never) projectConfigSet($, 'compact.never', undefined).catch(() => false)
  ck.never = false
  $.clock.after(300, async () => {
    const outcome = await askAndPlan($, {})
    if (outcome === 'approved') await afterApproval($)
    else if (outcome === 'subagents') $.ui.toast(t(await resolveLang($), 'ck_wait_agents'), { timeoutMs: 10000 })
  })
}

// For the band: the token count at which compaction is advised (the "ask" size), or undefined.
export async function compactAskAt($, usage) {
  try {
    if (await disabled($)) return undefined
    return (await limits($, usage)).ask
  } catch (err) {
    return undefined
  }
}

// For the band: whether the compact key should show. Not while a question, a plan or a compaction is under way,
// not after "don't ask again", and not after "not now" until the context has grown by another 100k (the flow
// re-arms then), so a "not now" is not answered by a button that stays.
export function compactKeyDue(tokens) {
  if (typeof tokens !== 'number') return false
  return !ck.never && !ck.plan && !ck.compacting && !ck.asking && tokens >= ck.rearmAt
}

// The band's compact key. Does nothing while a question or compaction is already under way.
export function compactBandPress($) {
  if (ck.plan || ck.compacting || ck.asking) return
  compactAskLater($)
}

// Called after each finished main turn.
// `reason` is how the turn ended. Only a turn that ended with an answer counts as a phase boundary: after an
// interrupt (Esc) the update may be half done, and after an error or a refusal nothing was finished.
export async function compactTurnComplete($, usage, reason) {
  ck.steps += 1 // a turn ran (the update request's watchdog only waits for one)
  if (await disabled($)) return
  await compactUpdate($, usage)
  const clean = reason === undefined || reason === 'answer'
  if (ck.plan) {
    if (clean) await advancePlan($)
    return
  }
  if (!clean) return
  const tokens = usage?.context?.tokens
  if (compactCtxStale(tokens)) return
  if (!ck.armed || ck.never || ck.compacting || ck.asking) return
  if (!ck.wantAsk && !ck.askedFallback && typeof tokens === 'number' && tokens >= (await limits($, usage)).ask && (await safe(() => cfgGet($, 'compact.fallback'), 'on')) === 'on') {
    // Claude never called the tool: ask anyway, once per cycle.
    ck.askedFallback = true
    ck.wantAsk = {}
  }
  if (ck.wantAsk) scheduleAsk($) // the hook never waits for the person
}

// ---- running the compaction -----------------------------------------------------------------

function scheduleCompaction($) {
  ck.plan = null
  ck.compacting = true
  $.clock.after(COMPACT_DELAY_MS, () => runCompaction($, 0))
}

async function runCompaction($, attempt, waited = 0) {
  let retry = false
  let args = {}
  // Subagents started since the approval would lose their place in a summary: wait until they are done.
  if ((await runningAgents($)) > 0) {
    if (waited < MAX_AGENT_WAITS) {
      $.clock.after(AGENT_WAIT_MS, () => runCompaction($, attempt, waited + 1))
    } else {
      ck.compacting = false
      await failed($, t(await resolveLang($), 'ck_agents_still'))
    }
    return
  }
  try {
    const before = await transcriptLines($)
    await copyTranscriptIfNeeded($)
    args = (await focusOff($)) ? {} : { instructions: withFocus('', backgroundNote(processHandles())) }
    if (ck.directRefused) {
      await compactViaCommand($, args)
      return
    }
    const tokensBefore = await ctxTokensNow($)
    const result = await $.session.compact(args)
    if (result && result.skip && directCompactRefused(String(result.skip))) {
      ck.directRefused = true
      await compactViaCommand($, args)
    } else if (result && result.skip) {
      await failed($, String(result.skip))
    } else if (result && result.messages) {
      ctxStale = tokensBefore
      cycleDone()
      await afterCompaction($, result, before)
    }
  } catch (err) {
    const message = String(err && err.message ? err.message : err)
    // Mostly "a turn is running" (compaction waits for a gap between turns). A headless session (-p, the SDK,
    // the Desktop app) never takes the direct call: there the same compaction runs as the /compact command.
    if (directCompactRefused(message)) {
      ck.directRefused = true
      await compactViaCommand($, args)
    } else if (attempt < MAX_RETRIES) {
      retry = true
      $.clock.after(RETRY_MS, () => runCompaction($, attempt + 1))
    } else {
      await failed($, message)
    }
  } finally {
    if (!retry && !ck.promptPending) ck.compacting = false
  }
}

// The compaction as the /compact command with the same brief as its arguments, as if the person typed it. The
// engine queues it until the session is idle, so it never cuts into a turn. ($.prompt.submit refuses a text that
// starts with "/" and points at $.command.run.) ck.compacting stays set ("already being arranged") until the
// session.compact hook sees the compaction, the command is refused, or PROMPT_WAIT_MS passes.
async function compactViaCommand($, args) {
  const cycle = ck
  ck.compacting = true
  ck.promptPending = true
  let refused
  try {
    await $.command.run({ command: 'compact', args: args.instructions || '' })
  } catch (err) {
    refused = String(err && err.message ? err.message : err) || 'refused'
  }
  const lang = await resolveLang($)
  if (refused !== undefined) {
    if (cycle === ck) {
      ck.promptPending = false
      ck.compacting = false
    }
    $.ui.toast(t(lang, 'toast_compact_prompt_failed', { reason: refused.slice(0, 160) }), { timeoutMs: 12000 })
    return
  }
  // Already cleared when the compaction ran before the submission resolved: its own toast says so.
  if (cycle !== ck || !ck.promptPending) return
  $.ui.toast(t(lang, 'toast_compact_started'), { timeoutMs: 8000 })
  $.clock.after(PROMPT_WAIT_MS, () => {
    if (cycle !== ck || !ck.promptPending) return
    ck.promptPending = false
    ck.compacting = false
  })
}

async function failed($, reason) {
  const lang = await resolveLang($)
  $.ui.toast(t(lang, 'toast_compact_failed', { reason: reason.slice(0, 160) }), { timeoutMs: 12000 })
}

// ---- after a compaction ---------------------------------------------------------------------

async function dataDir($) {
  const fromEnv = await safe(() => $.env.get('CLAUDE_PLUGIN_DATA'), undefined)
  if (fromEnv) return fromEnv
  const home = await safe(() => $.env.get('HOME'), undefined)
  const derived = pluginDataDir($.plugin.root, home)
  if (derived) return derived
  const tmp = (await safe(() => $.env.get('TMPDIR'), undefined)) || '/tmp'
  return `${tmp.replace(/\/+$/, '')}/crew-chief-compact`
}

async function prune($, dir, prefix, keep) {
  const entries = await safe(() => $.fs.list(dir), [])
  for (const name of backupsToPrune(entries.map((e) => e.name), prefix, keep)) {
    await safe(() => $.process.run(['rm', '-f', `${dir}/${name}`]), undefined)
  }
}

async function backupSummary($, summary) {
  const dir = `${await dataDir($)}/compact-summaries`
  const path = `${dir}/${backupName('compact', await $.clock.now())}`
  await $.fs.write(path, summary + '\n')
  await safe(() => $.process.run(['chmod', '600', path]), undefined)
  await prune($, dir, 'compact', SUMMARIES_KEPT)
  return path
}

async function transcriptPath($) {
  const home = await safe(() => $.env.get('HOME'), undefined)
  const cwd = await safe(() => $.session.cwd(), undefined)
  const id = await safe(() => $.session.id(), undefined)
  if (!home || !cwd || !id) return undefined
  const path = `${home}/.claude/projects/${projectDirName(cwd)}/${id}.jsonl`
  return (await safe(() => $.fs.exists(path), false)) ? path : undefined
}

async function transcriptLines($) {
  const path = await transcriptPath($)
  if (!path) return undefined
  const r = await safe(() => $.process.run(['wc', '-l', path]), undefined)
  const n = r && r.exitCode === 0 ? Number(r.stdout.trim().split(/\s+/)[0]) : NaN
  return Number.isFinite(n) ? n : undefined
}

// Claude Code appends to the transcript across a compaction, so the lines from before it stay
// searchable (checked live on 2.1.300). If that ever stops being true the first compaction shows it,
// and every later one copies the file first.
async function copyTranscriptIfNeeded($) {
  const kept = await safe(() => $.store.get('transcript_kept'), undefined)
  if (kept !== 'false') return
  const path = await transcriptPath($)
  if (!path) return
  const dir = `${await dataDir($)}/transcripts`
  const copy = `${dir}/${backupName('session', await $.clock.now(), 'jsonl')}`
  await safe(async () => {
    await $.process.run(['mkdir', '-p', dir])
    await $.process.run(['cp', '-p', path, copy])
    await $.process.run(['chmod', '600', copy])
    await prune($, dir, 'session', TRANSCRIPTS_KEPT)
  }, undefined)
}

async function verifyTranscript($, before) {
  if (before === undefined) return
  const after = await transcriptLines($)
  if (after === undefined) return
  const lost = after < before
  await safe(() => $.store.set('transcript_kept', lost ? 'false' : 'true'), undefined)
  if (lost) {
    const lang = await resolveLang($)
    $.ui.toast(t(lang, 'toast_transcript_lost'), { timeoutMs: 12000 })
  }
}

// What the person's files say should survive, checked against the summary Claude Code wrote.
async function pinnedItems($) {
  const h = await findHandoff($)
  if (!h) return { constraints: [], tasks: [] }
  const status = h.status ? await safe(() => $.fs.read(h.status), '') : ''
  const tasks = h.tasks ? await safe(() => $.fs.read(h.tasks), '') : ''
  return { constraints: parseStatus(typeof status === 'string' ? status : '').constraints, tasks: openTasks(typeof tasks === 'string' ? tasks : '') }
}

async function afterCompaction($, result, linesBefore) {
  try {
    const lang = await resolveLang($)
    const summary = result.messages.map((m) => m.text).join('\n')
    const path = await safe(() => backupSummary($, summary), undefined)
    const found = checkSummary(summary, await pinnedItems($))
    const missing = found.missingConstraints.length + found.missingTasks.length
    if (missing > 0) $.ui.toast(t(lang, 'toast_compact_missing', { n: missing }), { timeoutMs: 15000 })
    else $.ui.toast(path ? t(lang, 'toast_compact_done', { path }) : t(lang, 'toast_compact_done_plain'), { timeoutMs: 10000 })
    await verifyTranscript($, linesBefore)
  } catch (err) {
    // The compaction itself succeeded; the extras are best effort.
  }
  await safe(() => nightAfterCompaction($), undefined)
}

// ---- registration ---------------------------------------------------------------------------

// Called from the mod's session.start hook (a module may register each event only once).
export async function compactSessionStart($) {
  resetCompact()
  ck.toolReady = false
  ck.directRefused = false
  if (await disabled($)) return
  // "Don't ask again" given in an earlier session of this project.
  if ((await safe(() => projectConfig($), {}))?.['compact.never'] === true) ck.never = true
  try {
    await $.tool.register({
      name: TOOL_NAME,
      description: TOOL_DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          phase: { type: 'string', description: 'One line: the phase that was just finished.' },
          next: { type: 'string', description: 'One line: what comes next.' },
          user_requested: { type: 'boolean', description: 'true only when the user asked for a compaction in this conversation (for example "compact now"); it then works even after an earlier "not now".' },
        },
      },
      isDeferred: false,
    })
    ck.toolReady = true
  } catch (err) {
    // An older Claude Code, or the name is taken: the fallback question still works.
  }
  try {
    await $.command.register({
      name: 'crew-compact',
      description: t(await resolveLang($), 'cmd_compact_description'),
      argumentHint: '[never]',
    })
  } catch (err) {
    // The name is taken: the tool and the fallback question still work.
  }
}

const clip = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, 200) : '')

export function registerCompact(on) {
  // The Stop event carries the session's background tasks; the processes among them are remembered for the
  // question and for the summarizer. (Settings-hook events do not reach a mod where an organization manages
  // Claude Code; the list then stays empty and only subagents are waited for.)
  on('classic.Stop', async ($, e, next) => {
    const tasks = Array.isArray(e.background_tasks) ? e.background_tasks : []
    ck.bgTasks = tasks.filter((task) => task && typeof task.command === 'string' && task.command !== '' && !task.agent_type)
    return next(e)
  })

  on('tool.call', { tool: TOOL_MATCH }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: 'Only the main conversation can propose a compaction.' }
    // The user asked for it in their own words ("compact now"): that beats an earlier "not now" or "never",
    // the same as the /crew-compact command (which also clears `never`).
    const requested = e.user_requested === true
    if (!requested && (!ck.armed || ck.never)) return { result: RESULTS.notNeeded }
    if (ck.plan || ck.compacting || ck.asking) return { result: RESULTS.busy }
    if (requested) {
      ck.never = false
      ck.armed = true
    }
    // The question waits for the end of this turn (compactTurnComplete): a tool that waited for the
    // person would hold the turn open.
    ck.wantAsk = { phase: clip(e.phase) }
    if (!requested && (await runningAgents($)) > 0) return { result: RESULTS.agents }
    return { result: RESULTS.noted }
  })

  // Every compaction a person, the engine or another plugin starts passes here. (One this plugin starts
  // does not: the call "runs through every hook but the calling one", so runCompaction passes the brief
  // itself.)
  on('session.compact', async ($, e, next) => {
    // The /compact compactViaCommand ran has arrived: the guard is let go whatever the outcome.
    if (e.agentId === undefined && e.trigger !== 'precompute' && ck.promptPending) {
      ck.promptPending = false
      ck.compacting = false
    }
    const main = e.agentId === undefined && e.trigger !== 'precompute'
    const tokensBefore = main ? await ctxTokensNow($) : undefined
    if (e.agentId !== undefined || (await focusOff($))) {
      const plain = await next(e)
      if (main && plain && plain.messages) ctxStale = tokensBefore
      return plain
    }
    const before = e.trigger === 'precompute' ? undefined : await transcriptLines($)
    if (e.trigger !== 'precompute') await copyTranscriptIfNeeded($)
    // The engine always sends the transcript with the event; a call without it is passed on without one.
    const input = e.messages === undefined ? (({ messages, ...rest }) => rest)(e) : e
    const result = await next({ ...input, instructions: withFocus(e.instructions, backgroundNote(processHandles())) })
    if (e.trigger !== 'precompute' && result && result.messages) {
      ctxStale = tokensBefore
      cycleDone()
      await afterCompaction($, result, before)
    }
    return result
  })

  on('command.run', { command: 'crew-compact' }, async ($, e) => {
    const lang = await resolveLang($)
    if (await disabled($)) return { text: t(lang, 'cmd_compact_off') }
    // `never`: the question's third answer, also where it is a chip with no room for it. An open question is
    // answered with it, so the chip leaves at once.
    if (String(e?.args || '').trim().toLowerCase() === 'never') {
      ck.never = true
      await projectConfigSet($, 'compact.never', true)
      cancelAskTimer()
      ck.wantAsk = null
      uiAnswerOpen($, t(lang, 'ck_never'))
      return { text: t(lang, 'cmd_compact_never') }
    }
    // A yes is waiting on the update turn and no turn has started since it was asked for: the person asking
    // again means now.
    if (ck.plan && !ck.compacting && !ck.asking && ck.plan.requestedSteps !== undefined && ck.steps === ck.plan.requestedSteps) {
      scheduleCompaction($)
      return { text: t(lang, 'cmd_compact_now') }
    }
    if (ck.plan || ck.compacting || ck.asking) return { text: t(lang, 'cmd_compact_busy') }
    compactAskLater($)
    return { text: t(lang, 'cmd_compact_ok') }
  })
}
