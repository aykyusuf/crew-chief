// The message time: a small dim HH:MM above each message the person sends, on the Desktop app only (ui.time:
// on | hover | off, on by default; hover shows it only while the pointer is over the message). The terminal and the
// other surfaces draw nothing. The time is taken at `prompt.submit` (nowMs, outside any drawing) and given to the
// message's row when it is drawn (hooks/message-time-logic.mjs says how a row is matched). A message from before
// this process's first prompt (a resumed transcript, the time before the mod loaded) shows no time.
// The drawing never reads the clock or a setting: the mode is read outside it (session start, each prompt, a press
// on the settings panel) and kept here.
import { cfgGet, nowMs } from './config.mjs'
import { mtClock, mtLookup, mtNewState, mtPerson, mtRecord, mtTurnEnd, mtUnrecord, mtUuid, mtWhyText } from './message-time-logic.mjs'

let mtState = mtNewState()
let mtMode = 'on' // the Desktop's ui.time, as last read (mtModeRefresh)

// Reads the Desktop's ui.time again; a change redraws the rows. The value in force.
export async function mtModeRefresh($) {
  let mode = mtMode
  try {
    mode = await cfgGet($, 'ui.time', 'desktop')
  } catch (err) {
    mode = mtMode
  }
  if (mode !== mtMode) {
    mtMode = mode
    try {
      $.ui.invalidate('ui.render')
    } catch (err) {
      // Nothing to redraw.
    }
  }
  return mtMode
}

// `/crew-ui why`'s line: the mode as the Desktop reads it now, and how the recorded times found their rows.
export async function mtWhy($) {
  return mtWhyText(await mtModeRefresh($), mtState)
}

// The time drawn with the row the engine drew (`inner`), passed through as it came. on: a dim line above it.
// hover: the same line, hidden, laid over the row's top right corner and shown while the pointer is on the row
// (a keyed Box is the hover scope; absolute, so nothing moves when it shows).
function mtTree(Box, Text, mode, id, label, inner) {
  const time = Text({ dimColor: true, size: 'footnote', children: [label] })
  if (mode === 'hover') {
    return Box({ key: 'crew-time-' + id, flexDirection: 'column', children: [Box({ position: 'absolute', top: 0, right: 0, display: 'none', hover: { display: 'flex' }, children: [time] }), inner] })
  }
  return Box({ key: 'crew-time-' + id, flexDirection: 'column', children: [time, inner] })
}

// The engine takes one hook per event without a matcher, so hooks/src/register.js calls these from its own
// session.start, prompt.submit and turn.complete hooks, and crew-ui.js from its session.append hook.

// A new session (or /clear, /resume): what was recorded belongs to the old one; rows drawn before the next prompt
// are history and get no time.
export async function mtSessionStart($) {
  mtState = mtNewState()
  await mtModeRefresh($)
}

// The person's own prompt (composer or bridge; not a meta prompt, not a slash command): its time waits for its row.
// Called before next(e), so the row cannot be drawn before the time is there. The entry's seq, or undefined.
export async function mtOnPrompt($, e) {
  try {
    if (!mtPerson(e.origin) || e.isMeta === true || e.command !== undefined) return undefined
    const seq = mtRecord(mtState, await nowMs($), e.text)
    await mtModeRefresh($)
    return seq
  } catch (err) {
    return undefined
  }
}

// What prompt.submit's next(e) resolved to, passed on: a prompt a later hook dropped gets no row, so its time goes.
export function mtPromptDone(seq, result) {
  if (seq !== undefined && result && typeof result === 'object' && result.drop !== undefined) mtUnrecord(mtState, seq)
  return result
}

// The uuid the person's prompt row is stored with: the first way a row is matched (when its requestId is that uuid).
export function mtOnAppend(e) {
  try {
    if (e.agentId === undefined && e.message?.type === 'user' && e.message?.isMeta !== true && (e.door === 'prompt' || e.door === 'queue')) mtUuid(mtState, e.uuid)
  } catch (err) {
    // Matching by text and order still works.
  }
}

// A main turn ended (turn.complete without agentId).
export function mtTurnComplete() {
  mtTurnEnd(mtState)
}

export function registerMessageTime(on) {
  // Wraps the row the engine (or another plugin) drew; any failure, another surface, no time: the row as it came.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const inner = await next(e)
    try {
      if (e.surface !== 'desktop' || inner === null || inner === undefined) return inner
      const ms = mtLookup(mtState, e.requestId, e.props?.origin, e.props?.text)
      if (ms === undefined || mtMode === 'off') return inner
      const label = mtClock(ms)
      if (label === '') return inner
      const { Box, Text } = $.ui.resolve(e)
      return mtTree(Box, Text, mtMode, e.requestId, label, inner)
    } catch (err) {
      return inner
    }
  })
}
