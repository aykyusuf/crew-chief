// The message time's pure parts (hooks/message-time-logic.mjs): the HH:MM text, the text hash, and how a recorded
// time finds its row (id, then text, then order), the caps, and that a lookup reads no clock.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MT_CAP, MT_PENDING_MAX, mtClock, mtHash, mtLookup, mtNewState, mtPerson, mtRecord, mtTurnEnd, mtUnrecord, mtUuid, mtWhyText } from '../hooks/message-time-logic.mjs'

const at = (h, m) => new Date(2026, 9, 28, h, m, 41).getTime() // local time, so the test holds in any time zone
const ME = { kind: 'composer' }

test('mtClock: local HH:MM, 24 h, two digits each; nothing for a time that is not usable', () => {
  assert.equal(mtClock(at(9, 5)), '09:05')
  assert.equal(mtClock(at(0, 0)), '00:00')
  assert.equal(mtClock(at(23, 59)), '23:59')
  for (const bad of [NaN, Infinity, undefined, null, '1', 5000]) assert.equal(mtClock(bad), '', String(bad))
})

test('mtHash: 8 hex digits, the same for the same text (ends and CRLF aside), different for another', () => {
  assert.match(mtHash('hello'), /^[0-9a-f]{8}$/)
  assert.equal(mtHash('hello'), mtHash('  hello\n'))
  assert.equal(mtHash('a\r\nb'), mtHash('a\nb'))
  assert.notEqual(mtHash('hello'), mtHash('hellO'))
  assert.equal(mtHash(undefined), mtHash(''))
})

test('mtPerson: the composer and the bridge only', () => {
  assert.equal(mtPerson({ kind: 'composer' }), true)
  assert.equal(mtPerson({ kind: 'bridge' }), true)
  for (const o of [{ kind: 'task-notification' }, { kind: 'peer' }, { kind: 'unclassified' }, undefined]) assert.equal(mtPerson(o), false)
})

test('matched by id: the row whose requestId is the stored uuid, whatever its text', () => {
  const st = mtNewState()
  mtRecord(st, at(10, 1), 'first')
  mtUuid(st, 'uuid-1')
  assert.equal(mtLookup(st, 'uuid-1', ME, 'rewritten by another hook'), at(10, 1))
  assert.equal(mtLookup(st, 'uuid-1', ME, 'anything'), at(10, 1)) // kept under its id
  assert.deepEqual(st.counts, { recorded: 1, id: 1, text: 0, order: 0, unmatched: 0 })
})

test('matched by text when the id differs: the waiting time with the same text, not the oldest', () => {
  const st = mtNewState()
  mtRecord(st, at(10, 1), 'one')
  mtRecord(st, at(10, 2), 'two')
  mtUuid(st, 'u1')
  mtUuid(st, 'u2')
  assert.equal(mtLookup(st, 'r2', ME, 'two'), at(10, 2))
  assert.equal(st.counts.text, 1)
  assert.equal(st.counts.unmatched, 1) // 'one' was passed over: rows come in order
  assert.equal(st.pending.length, 0)
})

test('matched by order: a text no waiting time has goes to the oldest waiting time', () => {
  const st = mtNewState()
  mtRecord(st, at(11, 0), 'pasted [a]')
  mtRecord(st, at(11, 1), 'next')
  assert.equal(mtLookup(st, 'r1', ME, 'pasted [a] with the paste expanded'), at(11, 0))
  assert.equal(st.counts.order, 1)
  assert.equal(mtLookup(st, 'r2', ME, 'next'), at(11, 1))
  assert.equal(st.counts.text, 1)
})

test('redrawn under a new id: the text table carries the time; two equal texts are not guessed', () => {
  const st = mtNewState()
  mtRecord(st, at(12, 0), 'go on')
  assert.equal(mtLookup(st, 'a', ME, 'go on'), at(12, 0))
  assert.equal(mtLookup(st, 'a2', ME, 'go on'), at(12, 0)) // the same row, a new id
  mtRecord(st, at(12, 5), 'go on')
  assert.equal(mtLookup(st, 'b', ME, 'go on'), at(12, 5)) // the second "go on" takes its own waiting time
  assert.equal(mtLookup(st, 'c', ME, 'go on'), undefined) // two times for that text, no id: none
})

test('rows from before the first prompt, and rows of other origins, get none, also later', () => {
  const st = mtNewState()
  assert.equal(mtLookup(st, 'old', ME, 'from yesterday'), undefined)
  mtRecord(st, at(13, 0), 'today')
  assert.equal(mtLookup(st, 'old', ME, 'from yesterday'), undefined) // marked: never gets a time
  assert.equal(mtLookup(st, 'old-redrawn', ME, 'from yesterday'), undefined) // the same old text under a new id
  assert.equal(mtLookup(st, 'n1', { kind: 'task-notification' }, 'a task ended'), undefined)
  assert.equal(st.pending.length, 1) // still waiting for its own row
  assert.equal(mtLookup(st, 'new', ME, 'today'), at(13, 0))
})

test('a person row after the first prompt with nothing waiting gets none', () => {
  const st = mtNewState()
  mtRecord(st, at(13, 0), 'x')
  assert.equal(mtLookup(st, 'r', ME, 'x'), at(13, 0))
  assert.equal(mtLookup(st, 'q', ME, 'something else'), undefined)
  assert.equal(st.byId.get('q'), 'none')
})

test('caps: at most MT_PENDING_MAX times wait, the tables keep MT_CAP entries', () => {
  const st = mtNewState()
  for (let i = 0; i < MT_PENDING_MAX + 3; i++) mtRecord(st, at(14, i), 'p' + i)
  assert.equal(st.pending.length, MT_PENDING_MAX)
  assert.equal(st.counts.unmatched, 3)
  assert.equal(st.counts.recorded, MT_PENDING_MAX + 3)
  const big = mtNewState()
  for (let i = 0; i < MT_CAP + 20; i++) {
    mtRecord(big, at(15, 0), 'm' + i)
    assert.equal(mtLookup(big, 'id' + i, ME, 'm' + i), at(15, 0))
  }
  assert.equal(big.byId.size, MT_CAP)
  assert.equal(big.byText.size, MT_CAP)
  assert.equal(big.byId.has('id0'), false) // the oldest went first
  assert.equal(big.byId.has('id' + (MT_CAP + 19)), true)
})

test('a dropped prompt is taken back; a time still waiting a turn after its own is dropped', () => {
  const st = mtNewState()
  const seq = mtRecord(st, at(16, 0), 'dropped')
  mtUnrecord(st, seq)
  assert.equal(st.pending.length, 0)
  assert.equal(st.counts.recorded, 0)
  mtRecord(st, at(16, 1), 'never drawn')
  mtTurnEnd(st) // its own turn
  assert.equal(st.pending.length, 1)
  mtTurnEnd(st) // the next
  assert.equal(st.pending.length, 0)
  assert.equal(st.counts.unmatched, 1)
})

test('the why line', () => {
  const st = mtNewState()
  mtRecord(st, at(17, 0), 'a')
  mtLookup(st, 'r', ME, 'a')
  assert.equal(mtWhyText('hover', st), 'message time: mode hover; recorded 1; matched by id 0 / text 1 / order 0; unmatched 0')
})

test('no clock: the logic file reads no time (Date.now, new Date() with no argument, performance)', () => {
  const src = readFileSync(new URL('../hooks/message-time-logic.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /Date\.now|new Date\(\)|performance\.now|\$\.clock/)
  const real = Date.now
  Date.now = () => {
    throw new Error('read the clock')
  }
  try {
    const st = mtNewState()
    mtRecord(st, at(18, 0), 'x')
    assert.equal(mtLookup(st, 'r', ME, 'x'), at(18, 0))
    assert.equal(mtClock(at(18, 0)), '18:00')
  } finally {
    Date.now = real
  }
})

test('ui.time: off | on | hover, on by default, a Desktop key (the panel writes its own copy)', async () => {
  const { DESKTOP_KEYS, desktopKey, parseSetting, resolveSetting } = await import('../hooks/config-logic.mjs')
  assert.equal(desktopKey('ui.time'), true)
  assert.ok(DESKTOP_KEYS.includes('ui.time'))
  assert.equal(resolveSetting('ui.time').value, 'on')
  for (const v of ['off', 'on', 'hover', ' HOVER ']) assert.equal(parseSetting('ui.time', v).ok, true, v)
  assert.equal(parseSetting('ui.time', 'always').ok, false)
  assert.equal(resolveSetting('ui.time', undefined, 'off', undefined, 'hover').value, 'hover') // the panel's copy wins on the Desktop
})
