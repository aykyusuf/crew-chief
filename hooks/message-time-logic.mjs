// The message time above each of the person's messages on the Desktop app (setting ui.time: off | on | hover).
// Pure functions, no Claude Code API and no clock: hooks/src/message-time.js hands them the time it read at
// `prompt.submit`, and the drawing of a UserMessage row only looks a time up here, it never makes one.
//
// Why matching is needed: a UserMessage row carries no timestamp, and its requestId is "the message id for a
// message" but was seen to differ from the uuid the prompt row was stored with (probe P5). So a time recorded at
// `prompt.submit` waits in `pending` until a row claims it, first by id (the row's requestId equals the uuid the
// stored row got), then by a hash of its text (no text is kept), then by order (the oldest waiting time goes to the
// next unseen row of the person's). A row once given a time keeps it under its id; `byText` keeps it under the
// text's hash too, so a row drawn again under a new id finds it. A row first drawn before this process's first
// prompt (a resumed transcript, the session before the mod loaded) is marked as having none and never gets one.

export const MT_MODES = Object.freeze(['off', 'on', 'hover'])
export const MT_CAP = 500 // entries kept in byId, byText and noneText each; the oldest goes first
export const MT_PENDING_MAX = 8 // times waiting for their row; past it the oldest is dropped as unmatched
const MT_SANE_MS = Date.UTC(2000, 0, 1) // below it a time is the clock fallback's counter, not a wall time

// The person's own messages: typed at the composer, or sent through the Remote Control bridge.
export function mtPerson(origin) {
  return !!origin && (origin.kind === 'composer' || origin.kind === 'bridge')
}

// FNV-1a, 32 bits, of the text with its ends trimmed and CRLF as LF, as 8 hex digits. Only this is kept.
export function mtHash(text) {
  const s = String(text ?? '').replace(/\r\n/g, '\n').trim()
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

// "09:05": the local hours and minutes, 24 h, of an epoch ms; '' when it is no usable time.
export function mtClock(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < MT_SANE_MS) return ''
  const d = new Date(ms)
  const h = d.getHours()
  const m = d.getMinutes()
  if (!Number.isFinite(h) || !Number.isFinite(m)) return ''
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function mtNewState() {
  return {
    byId: new Map(), // requestId -> ms, or 'none' (a row that never gets a time)
    byText: new Map(), // text hash -> [ms, ...] the times rows with this text were given
    noneText: new Map(), // text hash -> true: a person's row marked 'none', so its redraws stay without a time
    pending: [], // [{ ms, hash, uuid, seq, turns }] recorded at prompt.submit, oldest first
    seq: 0,
    firstSubmit: false,
    counts: { recorded: 0, id: 0, text: 0, order: 0, unmatched: 0 },
  }
}

function capSet(map, key, value) {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  while (map.size > MT_CAP) map.delete(map.keys().next().value)
}

// A prompt of the person's was submitted at `ms`: its time waits for its row. The entry's seq (for mtUnrecord).
export function mtRecord(st, ms, text) {
  st.seq += 1
  st.pending.push({ ms, hash: mtHash(text), uuid: undefined, seq: st.seq, turns: 0 })
  st.firstSubmit = true
  st.counts.recorded += 1
  while (st.pending.length > MT_PENDING_MAX) {
    st.pending.shift()
    st.counts.unmatched += 1
  }
  return st.seq
}

// The prompt was dropped by a hook after it was recorded: no row will come for it.
export function mtUnrecord(st, seq) {
  const i = st.pending.findIndex((p) => p.seq === seq)
  if (i < 0) return
  st.pending.splice(i, 1)
  st.counts.recorded -= 1
}

// The person's prompt row was stored with this uuid: the oldest waiting time without one takes it.
export function mtUuid(st, uuid) {
  if (typeof uuid !== 'string' || uuid === '') return
  const p = st.pending.find((x) => x.uuid === undefined)
  if (p) p.uuid = uuid
}

// A main turn ended: a time still waiting after the end of the turn after the one it was sent in is dropped
// (its row never came, or came with nothing to match it), so it cannot go to a later row by order.
export function mtTurnEnd(st) {
  const keep = []
  for (const p of st.pending) {
    if (p.turns >= 1) st.counts.unmatched += 1
    else keep.push({ ...p, turns: p.turns + 1 })
  }
  st.pending = keep
}

// The waiting time at index i goes to row `id` (whose text hashes to `hash`); those older than it are passed over.
function bind(st, i, id, hash, by) {
  const p = st.pending[i]
  st.counts.unmatched += i
  st.pending = st.pending.slice(i + 1)
  capSet(st.byId, id, p.ms)
  const list = st.byText.get(hash) ?? []
  capSet(st.byText, hash, [...list, p.ms].slice(-MT_PENDING_MAX))
  st.counts[by] += 1
  return p.ms
}

// The time for a UserMessage row being drawn: its ms, or undefined (draw none). Reads no clock.
// id: e.requestId; origin: e.props.origin; text: e.props.text (hashed only when the id is not known yet).
// Two rows with the same text and no id to tell them apart: a row drawn again under a new id takes the text's
// time only when one time is known for that text; with several it gets none (a wrong time is worse than none).
export function mtLookup(st, id, origin, text) {
  if (typeof id !== 'string' || id === '') return undefined
  const known = st.byId.get(id)
  if (typeof known === 'number') return known
  if (known === 'none') return undefined
  const i = st.pending.findIndex((p) => p.uuid === id)
  const person = mtPerson(origin)
  const hash = person || i >= 0 ? mtHash(text) : ''
  if (i >= 0) return bind(st, i, id, hash, 'id')
  if (person) {
    const j = st.pending.findIndex((p) => p.hash === hash)
    if (j >= 0) return bind(st, j, id, hash, 'text')
    const times = st.byText.get(hash)
    if (times && times.length === 1) {
      capSet(st.byId, id, times[0])
      return times[0]
    }
    if (!st.noneText.has(hash) && (!times || times.length === 0) && st.firstSubmit && st.pending.length > 0) return bind(st, 0, id, hash, 'order')
    if (!times || times.length === 0) capSet(st.noneText, hash, true)
  }
  capSet(st.byId, id, 'none')
  return undefined
}

// `/crew-ui why`'s line. unmatched: times dropped without a row taking them (passed over, too many waiting, or
// still waiting a turn after their own).
export function mtWhyText(mode, st) {
  const c = st.counts
  return `message time: mode ${mode}; recorded ${c.recorded}; matched by id ${c.id} / text ${c.text} / order ${c.order}; unmatched ${c.unmatched}`
}
