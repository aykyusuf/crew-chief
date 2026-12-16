// crew-chief agent row: one status line with every running subagent's model, effort and tokens. Part of the
// mod in hooks/register.js (Claude Code 2.1.287+).
//
//   scanner haiku-5.5·low 12.4k | implementer opus-5.5·medium 48.1k
//
// The shell panel row (scripts/subagent-row.sh) only reaches a terminal with jq. This line, drawn with
// $.ui.status, also reaches the Desktop app, VS Code and terminals without jq (Windows). The host puts its
// own mark and the plugin's name before it.
//   - model and effort: from each subagent request (turn.step), as the host reported them (not the saver's cap: the host may ignore it);
//   - tokens: the latest request's input + cache + output (its context size), not a running sum;
//   - names and who still runs: $.agent.list() (pending, running, waiting), minus the agents whose turn
//     ended; the line is cleared when none is left.
// CREW_CHIEF_ROW_MOD=auto (default) draws it when a surface is not the terminal, or when the terminal's
// panel row cannot draw (Windows, or no jq: `jq --version` is run once a session to find out);
// `on` always (with a surface), `off` never. Any failure leaves the line alone and the turn untouched.
import { nowMs } from './config.mjs'
import { resolveLang } from './lang.mjs'
import { t } from './saver-i18n.mjs'
import { uiCovers, uiTouch } from './crew-ui.mjs'
import { progressEstimate, progressInfo, progressPct, progressStats } from './progress.mjs'
import { formatRow, jqMatters, platformFromOs, rowWanted, usageTokens } from './row-logic.mjs'

const ROW_LIVE = ['pending', 'running', 'waiting']
const ROW_RECHECK_MS = 60_000
const ROW_DRAW_DELAY_MS = 50

function freshRow() {
  return {
    agents: new Map(), // agentId -> { model, effort, tokens }
    types: new Set(), // agent types the band has already seen run in this session
    fresh: new Set(), // agents that are the first of their type in this session (the band marks their first run)
    done: new Set(), // agents whose turn ended (the list can still say running for a moment)
    wanted: undefined,
    seen: new Map(), // agentId -> when the band first saw it running (for agents whose first request we missed)
    surfaces: undefined, // as last read, for the band
    checkedAt: undefined,
    hasJq: undefined, // probed once a session (rowJq)
    jqAnswer: undefined, // the promise of that one probe
    shown: false, // this module pinned a line
    lastText: undefined,
    drawPending: false,
  }
}

let rowState = freshRow()

async function rowProbeJq($) {
  try {
    const r = await $.process.run(['jq', '--version'], { timeoutMs: 3000 })
    return r.exitCode === 0
  } catch (err) {
    return false // cannot start: not installed
  }
}

// `jq --version` runs once a session however many places ask (the draw decision, the progress reminder,
// the install hint): they all share this one answer.
function rowJq($) {
  if (!rowState.jqAnswer) {
    rowState.jqAnswer = rowProbeJq($).then((has) => {
      rowState.hasJq = has
      return has
    })
  }
  return rowState.jqAnswer
}

// Without jq the agent panel below the prompt (scripts/subagent-row.sh) stays the host's own: no model, no
// effort. Said once, as a toast, never as a question: the person decides whether they want it.
async function rowJqHint($) {
  try {
    const surfaces = await $.session.surfaces()
    rowState.surfaces = surfaces
    if (!Array.isArray(surfaces) || surfaces.length === 0) return
    if ((await $.env.get('CREW_CHIEF_ROW')) === 'off') return
    if (await $.store.get('jq_hint')) return
    if (await rowJq($)) return
    await $.store.set('jq_hint', 'shown')
    const lang = await resolveLang($)
    const windows = platformFromOs(await $.env.get('OS')) === 'win32'
    const install = windows ? 'winget install jqlang.jq (then open a new terminal)' : 'brew install jq (macOS) or your package manager'
    $.ui.toast(t(lang, 'row_jq_hint', { install }), { timeoutMs: 20000 })
  } catch (err) {
    // A missing hint is no problem.
  }
}

// Decided at session start and again at most every ROW_RECHECK_MS (a Desktop or VS Code client can attach).
async function rowCheckWanted($, force) {
  let now
  try {
    now = await nowMs($)
  } catch (err) {
    return false
  }
  if (!force && rowState.checkedAt !== undefined && now - rowState.checkedAt < ROW_RECHECK_MS) return rowState.wanted === true
  let wanted = false
  try {
    const mode = await $.env.get('CREW_CHIEF_ROW_MOD')
    const surfaces = await $.session.surfaces()
    // The band's questions read these too; keep them as fresh as the row's own check (a client may connect later).
    if (Array.isArray(surfaces) && surfaces.length > 0) rowState.surfaces = surfaces
    const platform = platformFromOs(await $.env.get('OS'))
    let hasJq = rowState.hasJq
    if (hasJq === undefined && jqMatters({ mode, surfaces, platform })) hasJq = await rowJq($)
    wanted = rowWanted({ mode, surfaces, platform, hasJq })
  } catch (err) {
    wanted = false
  }
  rowState.wanted = wanted
  rowState.checkedAt = now
  return wanted
}

function rowClear($) {
  if (!rowState.shown) return
  rowState.shown = false
  rowState.lastText = undefined
  try {
    $.ui.status(undefined)
  } catch (err) {
    // Nothing to clear then.
  }
}

// An agent whose turn has ended (turn.complete with its agentId) while the list still says `waiting` is waiting
// on background work it owns (a Bash run_in_background, a Monitor, ...): AgentStatus in the host types says
// `waiting` is "on background work it owns", and it resumes under the same id when that work is done. It is not
// finished, so the band keeps its card (calm) and the pane keeps it under running. A turn ended while the list
// says `running` is the list lagging behind the end (hidden as before); `completed`/`failed`/`killed` ended.
// Assumption: in a background subagent `waiting` may also mean an Agent call it waits on; that is work it owns
// too, so it is shown the same way.
function rowBgWaiting(a) {
  return a.status === 'waiting' && rowState.done.has(a.id)
}

function rowAgentName(a) {
  if (typeof a.teammateId === 'string' && a.teammateId !== '') return a.teammateId.replace(/@.*$/, '')
  return a.type || a.description || 'agent'
}

async function rowDraw($) {
  try {
    if (!(await rowCheckWanted($, false))) {
      rowClear($)
      return
    }
    // The band (hooks/src/crew-ui.js) says the same where it is drawn: no second line then.
    if (uiCovers(rowState.surfaces)) {
      rowClear($)
      return
    }
    let list
    try {
      list = await $.agent.list()
    } catch (err) {
      list = []
    }
    const rows = []
    for (const a of Array.isArray(list) ? list : []) {
      if (!a || !ROW_LIVE.includes(a.status) || rowState.done.has(a.id)) continue
      const info = rowState.agents.get(a.id) ?? {}
      rows.push({ name: rowAgentName(a), model: info.model, effort: info.effort, tokens: info.tokens, pct: await progressPct($, a.id) })
    }
    const text = formatRow(rows)
    if (text === undefined) {
      rowClear($)
      return
    }
    if (text === rowState.lastText && rowState.shown) return
    $.ui.status(text)
    rowState.shown = true
    rowState.lastText = text
    $.ui.log('crew-chief: agent row = ' + text, { to: 'debug' })
  } catch (err) {
    // A missing line is better than a broken turn.
  }
}

// The surfaces as last read (for the band's questions).
export function rowSurfaces() {
  return rowState.surfaces
}

// Reads the surfaces again when the start-up read gave none (it ran before the host knew them, or failed):
// without it, the band never takes a question and every one opens the old dialog for the whole session.
export async function rowRefreshSurfaces($) {
  if (Array.isArray(rowState.surfaces) && rowState.surfaces.length > 0) return
  try {
    const surfaces = await $.session.surfaces()
    if (Array.isArray(surfaces) && surfaces.length > 0) rowState.surfaces = surfaces
  } catch (err) {
    // The dialog is the fallback.
  }
}

// The live subagents for the band: name, model, effort, tokens and the fresh progress report.
export async function rowBandRows($) {
  let list
  try {
    list = await $.agent.list()
  } catch (err) {
    list = []
  }
  const rows = []
  const now = await nowMs($)
  let lang // read once, only when an agent waits on its background work
  for (const a of Array.isArray(list) ? list : []) {
    if (!a || !ROW_LIVE.includes(a.status)) continue
    const bgWait = rowBgWaiting(a)
    if (rowState.done.has(a.id) && !bgWait) continue
    const info = rowState.agents.get(a.id) ?? {}
    const prog = await progressInfo($, a.id)
    if (!rowState.seen.has(a.id)) {
      rowState.seen.set(a.id, now)
      // The first run of a type in this session is a probation run: watch it before trusting it unattended.
      if (typeof a.type === 'string' && a.type !== '' && !rowState.types.has(a.type)) rowState.fresh.add(a.id)
      if (typeof a.type === 'string') rowState.types.add(a.type)
    }
    const since = info.startMs ?? rowState.seen.get(a.id)
    const est = await progressEstimate($, a.id)
    rows.push({
      id: a.id,
      name: rowAgentName(a),
      model: info.model,
      effort: info.effort,
      tokens: info.tokens,
      pct: prog?.pct,
      // The drawings outside the terminal also show a stale estimate, faded and marked old.
      artPct: est?.pct,
      artStale: est?.stale === true,
      step: bgWait ? t(lang ?? (lang = await resolveLang($)), 'row_bg_waiting') : prog?.step,
      bgWait: bgWait || undefined,
      bgTag: bgWait ? t(lang ?? (lang = await resolveLang($)), 'row_bg_tag') : undefined,
      calls: progressStats(a.id)?.calls,
      fresh: rowState.fresh.has(a.id),
      elapsedMs: now - since,
      // No request of this agent ever reached the mod and it has run a while (it started before the mod loaded).
      unknown: info.model === undefined && now - since >= 15_000,
    })
  }
  return rows
}

// Every subagent of this session for the timeline pane: when it started, when it ended, its model, effort and
// tokens, and whether it still runs or waits. Newest last, at most `max`.
export async function rowTimeline($, max = 10) {
  let list
  try {
    list = await $.agent.list()
  } catch (err) {
    list = []
  }
  const live = new Map((Array.isArray(list) ? list : []).filter((a) => a && typeof a.id === 'string').map((a) => [a.id, a]))
  const rows = []
  for (const [id, info] of rowState.agents) {
    if (typeof info.startMs !== 'number') continue
    const a = live.get(id)
    if (a) info.name = rowAgentName(a)
    const bgWait = a !== undefined && rowBgWaiting(a)
    const done = !bgWait && (info.endMs !== undefined || rowState.done.has(id))
    const prog = done ? undefined : await progressInfo($, id)
    rows.push({
      id,
      name: info.name ?? 'agent',
      model: info.model,
      effort: info.effort,
      tokens: info.tokens,
      status: done ? 'done' : bgWait ? 'background' : a && a.status === 'waiting' ? 'waiting' : 'running',
      failed: (a && (a.status === 'failed' || a.status === 'killed')) || undefined,
      startMs: info.startMs,
      endMs: done ? info.endMs ?? info.startMs : undefined,
      pct: prog?.pct,
      step: prog?.step,
    })
  }
  rows.sort((x, y) => x.startMs - y.startMs)
  return rows.slice(-max)
}

// What the mod knows of one subagent, for the notice when it ends (hooks/src/agent-view.js): its name as
// $.agent.list gave it (undefined for an id no list named, such as the engine's own forks), whether it is a
// teammate, its latest request's tokens and when its first request went out.
export function rowAgentFacts(agentId) {
  const info = rowState.agents.get(agentId)
  if (!info) return undefined
  return { name: info.name, teammate: info.teammate === true, tokens: info.tokens, startMs: info.startMs }
}

// At most one redraw waits at a time; several requests in a burst draw once.
function rowSchedule($) {
  if (rowState.drawPending) return
  rowState.drawPending = true
  try {
    $.clock.after(ROW_DRAW_DELAY_MS, () => {
      rowState.drawPending = false
      rowDraw($)
    })
  } catch (err) {
    rowState.drawPending = false
  }
}

// Skip the timer while the line is known to be unwanted (rechecked every ROW_RECHECK_MS).
async function rowMaybeSchedule($) {
  if (rowState.wanted === false && !rowState.shown && rowState.checkedAt !== undefined) {
    const now = await nowMs($)
    if (now - rowState.checkedAt < ROW_RECHECK_MS) return
  }
  rowSchedule($)
}

// Called by the turn.step hook in register.js with the request as the host handed it over (before the saver's cap).
export async function rowStepStart($, request) {
  try {
    if (request.agentId === undefined) return
    const prev = rowState.agents.get(request.agentId) ?? {}
    // The name is learned while the agent is in the list (once, at its first request), so the timeline can still
    // name it after it has ended and left the list.
    let name = prev.name
    let teammate = prev.teammate
    if (name === undefined && prev.startMs === undefined) {
      try {
        const list = await $.agent.list()
        const found = (Array.isArray(list) ? list : []).find((a) => a && a.id === request.agentId)
        if (found) {
          name = rowAgentName(found)
          teammate = typeof found.teammateId === 'string' && found.teammateId !== ''
        }
      } catch (err) {
        // The name stays unknown; the timeline says "agent".
      }
    }
    // endMs cleared: an agent that resumes (after its background work, or a message) runs again.
    rowState.agents.set(request.agentId, { ...prev, name, teammate, model: request.model, effort: request.effort, startMs: prev.startMs ?? (await nowMs($)), endMs: undefined })
    rowState.done.delete(request.agentId)
    uiTouch($)
    await rowMaybeSchedule($)
  } catch (err) {
    // Never in the way of a request.
  }
}

// ...and with its result: the tokens of the agent's latest request.
export async function rowStepEnd($, request, result) {
  try {
    if (request.agentId === undefined) return
    const tokens = usageTokens(result?.usage)
    if (tokens === undefined) return
    const prev = rowState.agents.get(request.agentId) ?? {}
    rowState.agents.set(request.agentId, { ...prev, tokens })
    uiTouch($)
    await rowMaybeSchedule($)
  } catch (err) {
    // Never in the way of a request.
  }
}

// The host takes one hook per event from a module (no second unmatched session.start, session.end or
// turn.complete), so register.js calls these from its own hooks.
export function rowSessionStart($) {
  rowClear($) // a line left from before /clear or /resume
  rowState = freshRow()
  // Not awaited: `jq --version` must not hold the session's start.
  rowCheckWanted($, true).catch(() => {})
  rowJqHint($).catch(() => {})
}

export function rowSessionEnd($) {
  rowClear($)
  rowState = freshRow()
}

// A subagent's turn ended: off the line now, even if the list still says running. The main turn's end
// is a second chance to clear a line that nothing else redraws.
export async function rowTurnComplete($, e) {
  try {
    if (e.agentId !== undefined) {
      rowState.done.add(e.agentId)
      const info = rowState.agents.get(e.agentId)
      if (info && info.endMs === undefined) rowState.agents.set(e.agentId, { ...info, endMs: await nowMs($) })
    }
    uiTouch($)
    if (rowState.shown || e.agentId !== undefined) await rowMaybeSchedule($)
  } catch (err) {
    // The turn ends either way.
  }
}
