import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentSegments, bandRows, bandLines, bar, cardBudget, cardGrid, cardRowsFit, cardBlockRows, CARD_ROWS, agentTableCells, agentTableWidths, tableBlockRows, tableLinesFit, TABLE_CELLS, TABLE_ROWS, cardLine1Cells, cardNeedCells, cardTextRoom, demoContent, ctxAlert, ctxChip, ctxStaleChip, effortMeter, elapsedLabel, familyOf, lineText, modeLabels, modelChip, questionRows, quietFacts, sparkline, spinnerWord, tailText, statusSegments, tokenLabel, untilLabel, windowChip, bandBudgetText } from '../hooks/ui-logic.mjs'
import { agentCardText } from '../hooks/panel-art-logic.mjs'

test('effortMeter: dots grow with the effort, no effort draws nothing', () => {
  assert.deepEqual(effortMeter('low'), { glyph: '●○○○○', tone: 'ok', label: 'low', rainbow: false })
  assert.equal(effortMeter('medium').glyph, '●●○○○')
  assert.equal(effortMeter('high').glyph, '●●●○○')
  assert.equal(effortMeter('xhigh').glyph, '●●●●○')
  assert.equal(effortMeter('xhigh').tone, 'crit')
  assert.equal(effortMeter('max').glyph, '●●●●●') // max is its own level now
  assert.equal(effortMeter('max').rainbow, true)
  assert.equal(effortMeter('xhigh').rainbow, false)
  assert.equal(effortMeter('MAX').tone, 'max')
  for (const none of [undefined, null, '', 'turbo', 7]) assert.equal(effortMeter(none), undefined, String(none))
})

test('bar fills to the percentage and clamps', () => {
  assert.equal(bar(0), '░░░░░░')
  assert.equal(bar(40), '▓▓░░░░')
  assert.equal(bar(100), '▓▓▓▓▓▓')
  assert.equal(bar(250), '▓▓▓▓▓▓')
  assert.equal(bar(-5), '░░░░░░')
  assert.equal(bar(50, 4), '▓▓░░')
  assert.equal(bar(undefined), '')
  assert.equal(bar(NaN), '')
})

test('familyOf and tokenLabel', () => {
  assert.equal(familyOf('claude-opus-5-5'), 'opus')
  assert.equal(familyOf('claude-haiku-4-5-20251001'), 'haiku')
  assert.equal(familyOf('whatever'), 'other')
  assert.equal(familyOf(undefined), 'other')
  assert.equal(tokenLabel(950), '950')
  assert.equal(tokenLabel(41_234), '41k')
  assert.equal(tokenLabel(1_250_000), '1.2M')
  assert.equal(tokenLabel(0), '')
  assert.equal(tokenLabel('12'), '')
})

test('untilLabel counts to an ISO time', () => {
  const now = Date.parse('2026-10-28T20:00:00Z')
  assert.equal(untilLabel('2026-10-29T00:20:00Z', now), '~4h20m')
  assert.equal(untilLabel('2026-11-03T09:00:00Z', now), '~5d13h')
  assert.equal(untilLabel('2026-10-28T20:09:00Z', now), '~9m')
  assert.equal(untilLabel('2026-10-28T19:00:00Z', now), '') // past
  assert.equal(untilLabel('nonsense', now), '')
  assert.equal(untilLabel(undefined, now), '')
})

test('windowChip: tone by use, undefined without a reading', () => {
  const now = Date.parse('2026-10-28T20:00:00Z')
  const rl = [
    { kind: 'five_hour', percentUsed: 4.4, resetsAt: '2026-10-29T00:20:00Z' },
    { kind: 'seven_day', percentUsed: 96, resetsAt: '2026-11-03T09:00:00Z' },
  ]
  assert.deepEqual(windowChip(rl, 'five_hour', now), { label: '5h', percent: 4, tone: 'ok', reset: '~4h20m', at: Date.parse(rl[0].resetsAt), elapsed: 0.13 }) // 40 of 300 minutes gone, in hundredths
  assert.equal(windowChip(rl, 'seven_day', now).tone, 'crit')
  assert.equal(windowChip([{ kind: 'five_hour', percentUsed: 75 }], 'five_hour', now).tone, 'warn')
  assert.equal(windowChip([], 'five_hour', now), undefined)
  assert.equal(windowChip(undefined, 'five_hour', now), undefined)
  assert.equal(windowChip([{ kind: 'five_hour' }], 'five_hour', now), undefined)
})

test('ctxChip: percent, labels, tone and the compaction threshold', () => {
  assert.deepEqual(ctxChip({ tokens: 520_000, window: 1_000_000 }, 400_000), { percent: 52, tokens: '520k', window: '1M', tone: 'warn', past: true, spark: '' })
  assert.equal(ctxChip({ tokens: 100_000, window: 1_000_000 }, 400_000).past, false)
  assert.equal(ctxChip({ tokens: 800_000, window: 1_000_000 }).tone, 'crit')
  assert.equal(ctxChip({ tokens: 100_000, window: 1_000_000 }).past, false)
  assert.equal(ctxChip({ tokens: undefined, window: 1_000_000 }), undefined)
  assert.equal(ctxChip({ tokens: 1, window: 0 }), undefined)
  assert.equal(ctxChip(undefined), undefined)
})

test('statusSegments puts the chips on one line, the compact key last', () => {
  const now = Date.parse('2026-10-28T20:00:00Z')
  const line = statusSegments({
    ctx: ctxChip({ tokens: 520_000, window: 1_000_000 }, 400_000),
    five: windowChip([{ kind: 'five_hour', percentUsed: 4, resetsAt: '2026-10-29T00:20:00Z' }], 'five_hour', now),
    week: windowChip([{ kind: 'seven_day', percentUsed: 96, resetsAt: '2026-11-03T09:00:00Z' }], 'seven_day', now),
    guard: { on: true, held: 1 },
    saver: true,
    compactKey: true,
  })
  assert.equal(lineText(line), 'ctx 52% 520k/1M   5h 4% ~4h20m   7d 96% ~5d13h   guard on · 1 held   saver on   [1] compact')
  assert.deepEqual(line.find((s) => s.t === '96%'), { t: '96%', tone: 'crit', bold: true })
  assert.equal(line.at(-1).bold, true)
  assert.equal(line.at(-1).key, 'compact') // the drawing part turns this one into a button
})

test('statusSegments: the compact key names its shortcut only when asked to', () => {
  assert.equal(lineText(statusSegments({ compactKey: true })), '[1] compact')
  assert.equal(lineText(statusSegments({ compactKey: true }, true)), '[1] compact')
  const plain = statusSegments({ compactKey: true }, false)
  assert.equal(lineText(plain), 'compact')
  assert.equal(plain[0].key, 'compact') // still the button
})

test('statusSegments leaves out what is unknown', () => {
  assert.deepEqual(statusSegments({}), [])
  assert.equal(lineText(statusSegments({ guard: { on: false } })), 'guard off')
  assert.equal(lineText(statusSegments({ guard: { on: true, held: 0 } })), 'guard on')
})

test('agentSegments: name, model, effort meter, bar, tokens, step', () => {
  const line = agentSegments({ name: 'deep-reader', model: 'claude-sonnet-5-5', effort: 'medium', tokens: 12_400, pct: 40, step: 'reading auth' })
  assert.equal(lineText(line), 'deep-reader        Sonnet 5.5 ● ● ○ ○ ○ Medium ▓▓░░░░ 40%  12k  reading auth')
  assert.equal(line[2].tone, 'sonnet')
})

test('agentSegments drops the plugin prefix of the name', () => {
  assert.ok(lineText(agentSegments({ name: 'crew-chief:scanner', model: 'claude-haiku-5-5' })).startsWith('scanner '))
})

test('agentSegments with nothing known yet, and a step cut to the room left', () => {
  assert.equal(lineText(agentSegments({ name: 'Explore' })), 'Explore            starting')
  const line = agentSegments({ name: 'scanner', model: 'claude-haiku-5-5', effort: 'low', step: 'x'.repeat(200) }, 60)
  assert.ok(lineText(line).length <= 60, lineText(line))
  assert.ok(lineText(line).endsWith('…'))
  assert.equal(lineText(agentSegments({ name: 'a', model: 'claude-haiku-5-5', step: 'abc' }, 20)).includes('abc'), false) // no room
})

test('bandLines: status first, then agents, the rest as "+N more"; nothing known -> no lines', () => {
  const status = [{ t: 'ctx 5%', tone: 'ok' }]
  const agents = [1, 2, 3, 4, 5].map((n) => ({ name: 'a' + n, model: 'claude-haiku-5-5' }))
  const lines = bandLines({ status, agents, maxLines: 4 })
  assert.equal(lines.length, 4)
  assert.equal(lineText(lines[0]), 'ctx 5%')
  assert.equal(lineText(lines.at(-1)), '+3 more agents')
  assert.equal(bandLines({ status, agents: agents.slice(0, 3), maxLines: 4 }).length, 4)
  assert.deepEqual(bandLines({ status: [], agents: [] }), [])
  assert.equal(bandLines({ status: [], agents: agents.slice(0, 2) }).length, 2)
  assert.equal(bandLines({ status, agents, maxLines: 1 }).length, 1)
})

test('quietFacts keeps only what is worth a look', () => {
  const now = Date.parse('2026-10-28T20:00:00Z')
  const calm = {
    ctx: ctxChip({ tokens: 100_000, window: 1_000_000 }, 400_000),
    five: windowChip([{ kind: 'five_hour', percentUsed: 4 }], 'five_hour', now),
    week: windowChip([{ kind: 'seven_day', percentUsed: 10 }], 'seven_day', now),
    guard: { on: true, held: 0 },
    saver: true,
    compactKey: false,
  }
  assert.equal(lineText(statusSegments(quietFacts(calm))), '') // nothing to say
  const busy = {
    ...calm,
    ctx: ctxChip({ tokens: 750_000, window: 1_000_000 }, 400_000),
    week: windowChip([{ kind: 'seven_day', percentUsed: 96 }], 'seven_day', now),
    guard: { on: true, held: 2 },
    compactKey: true,
  }
  assert.equal(lineText(statusSegments(quietFacts(busy))), '7d 96%   guard on · 2 held   saver on   [1] compact') // no ctx in quiet mode, however full
  assert.equal(quietFacts({ ctx: ctxChip({ tokens: 450_000, window: 1_000_000 }, 400_000) }).ctx, undefined)
  assert.equal(quietFacts({ saver: true }).saver, false) // the saver only matters next to a high window
})

test('modelChip: family and effort meter for the plain-text spots', () => {
  assert.equal(modelChip('claude-sonnet-5-5', 'medium'), 'sonnet ●●○○○')
  assert.equal(modelChip('claude-opus-5-5', 'xhigh'), 'opus ●●●●○')
  assert.equal(modelChip('claude-opus-5-5', 'max'), 'opus ●●●●●')
  assert.equal(modelChip('claude-haiku-5-5', undefined), 'haiku') // no effort parameter
  assert.equal(modelChip('claude-someday-7', 'low'), 'someday-7 ●○○○○')
  assert.equal(modelChip(undefined, 'low'), '')
})

test('tailText: the most pressing window, else a loud context, else nothing', () => {
  const now = Date.parse('2026-10-28T20:00:00Z')
  const week = windowChip([{ kind: 'seven_day', percentUsed: 96, resetsAt: '2026-11-03T09:00:00Z' }], 'seven_day', now)
  const five = windowChip([{ kind: 'five_hour', percentUsed: 75 }], 'five_hour', now)
  assert.equal(tailText({ week, five }), '7d 96% ~5d13h')
  assert.equal(tailText({ five }), '5h 75%')
  assert.equal(tailText({ ctx: ctxChip({ tokens: 450_000, window: 1_000_000 }, 400_000) }), 'ctx 45%')
  assert.equal(tailText({ ctx: ctxChip({ tokens: 100_000, window: 1_000_000 }, 400_000) }), '')
  assert.equal(tailText({}), '')
})

test('modeLabels: the saver while on, the guard once it stopped something', () => {
  assert.deepEqual(modeLabels({ saver: true, guard: { on: true, held: 2 } }), ['crew-chief: saver on · guard 2 held'])
  assert.deepEqual(modeLabels({ saver: true }), ['crew-chief: saver on'])
  assert.deepEqual(modeLabels({ guard: { on: true, held: 0 } }), [])
  assert.deepEqual(modeLabels({}), [])
})

test('the bar of an agent line is two segments: filled in colour, empty dim', () => {
  const line = agentSegments({ name: 'a', model: 'claude-haiku-5-5', pct: 50 })
  const i = line.findIndex((s) => s.t === '▓▓▓')
  assert.equal(line[i].tone, 'ok')
  assert.equal(line[i + 1].t, '░░░')
  assert.equal(line[i + 1].tone, 'dim')
  assert.equal(lineText(agentSegments({ name: 'a', model: 'claude-haiku-5-5', pct: 100 })).includes('▓▓▓▓▓▓ 100%'), true)
})

test('demoContent has every part of the band', () => {
  const d = demoContent(Date.parse('2026-10-28T20:00:00Z'))
  assert.equal(d.agents.length, 4) // fresh, stale and no estimate, plus a type and model the art does not know
  assert.equal(d.facts.week.percent, 96)
  assert.equal(d.facts.compactKey, true)
  const lines = bandLines({ status: statusSegments(d.facts), agents: d.agents, maxLines: 5 })
  assert.equal(lines.length, 5)
  assert.ok(lineText(lines[0]).includes('[1] compact'))
})

test('sparkline: one block per value, the last 12, nothing under 3 values', () => {
  assert.equal(sparkline([0, 12, 25, 50, 75, 100]), '▁▁▃▅▇█')
  assert.equal(sparkline([10, 20]), '')
  assert.equal(sparkline(undefined), '')
  assert.equal(sparkline([5, 'x', NaN, 10, 15]), '▁▁▂') // not numbers are dropped
  assert.equal(sparkline(Array.from({ length: 30 }, (_, i) => i * 3)).length, 12)
  assert.equal(sparkline([-50, 500, 50]), '▁█▅') // clamped
})

test('the context chip carries its graph, and the status line shows it', () => {
  const chip = ctxChip({ tokens: 520_000, window: 1_000_000 }, 400_000, [10, 20, 30, 40, 52])
  assert.equal(chip.spark, '▁▂▃▄▅')
  assert.equal(lineText(statusSegments({ ctx: chip })), 'ctx ▁▂▃▄▅ 52% 520k/1M')
  assert.equal(ctxChip({ tokens: 1, window: 2 }, undefined, [1]).spark, '')
})

test('spinnerWord by model family', () => {
  assert.equal(spinnerWord('claude-opus-5-5'), 'Pondering')
  assert.equal(spinnerWord('claude-sonnet-5-5'), 'Working')
  assert.equal(spinnerWord('claude-haiku-5-5'), 'Skimming')
  assert.equal(spinnerWord('mystery'), undefined)
})

test('an agent on max effort draws five dots in five colours, then the word in its own tone', () => {
  const line = agentSegments({ name: 'implementer-hard', model: 'claude-opus-5-5', effort: 'max' })
  assert.deepEqual(line.filter((s) => s.t === '●').map((s) => s.tone), ['rb0', 'rb1', 'rb2', 'rb3', 'rb4'])
  assert.equal(lineText(line), 'implementer-hard   Opus 5.5 ● ● ● ● ● Max')
  assert.equal(line.at(-1).tone, 'max')
  assert.equal(agentSegments({ name: 'a', model: 'claude-opus-5-5', effort: 'xhigh' }).filter((s) => s.tone.startsWith('rb')).length, 0)
})

test('elapsedLabel: seconds, minutes, hours; nothing under a second or for a non-number', () => {
  assert.equal(elapsedLabel(38_000), '38s')
  assert.equal(elapsedLabel(252_000), '4m12s')
  assert.equal(elapsedLabel(3_900_000), '1h05m')
  assert.equal(elapsedLabel(400), '')
  assert.equal(elapsedLabel(undefined), '')
  assert.equal(elapsedLabel(NaN), '')
})

test('an agent whose model never reached us draws no model or effort, not a "starting" that stays', () => {
  const line = agentSegments({ name: 'implementer-hard', unknown: true, calls: 34, elapsedMs: 252_000 })
  assert.equal(lineText(line), 'implementer-hard     4m12s')
  assert.ok(!lineText(line).includes('starting'))
  assert.ok(lineText(agentSegments({ name: 'Explore' })).includes('starting')) // a young agent still says so
})

test('tempo: only the time, never a call count', () => {
  const none = lineText(agentSegments({ name: 'a', model: 'claude-haiku-5-5', calls: 12, elapsedMs: 75_000 }))
  assert.ok(none.endsWith('Haiku 5.5  1m15s'), none)
  const reported = lineText(agentSegments({ name: 'a', model: 'claude-haiku-5-5', calls: 12, pct: 40, elapsedMs: 75_000 }))
  assert.ok(reported.includes('40%') && reported.endsWith('1m15s') && !reported.includes('calls'), reported)
})

test('max effort: five rainbow dots apart and the word Max', () => {
  const line = agentSegments({ name: 'r', model: 'claude-opus-5-5', effort: 'max' })
  assert.ok(lineText(line).includes('Opus 5.5 ● ● ● ● ● Max'), lineText(line))
})

test('bandRows says which line is which', () => {
  const rows = bandRows({ status: [{ t: 'guard on', tone: 'ok' }], agents: [{ name: 'a' }, { name: 'b' }, { name: 'c' }], maxLines: 3 })
  assert.deepEqual(rows.map((r) => r.kind), ['status', 'agent', 'more'])
  assert.equal(rows[1].agent.name, 'a')
})

test('busy note: shown in quiet mode, with the count; ultra-saver stays visible in quiet mode', () => {
  const facts = { ctx: undefined, five: undefined, week: undefined, saver: 'ultra', busy: 6 }
  const q = quietFacts(facts)
  assert.equal(q.busy, 6)
  assert.equal(q.saver, 'ultra')
  const text = statusSegments(q).map((s) => s.t).join('')
  assert.ok(text.includes('6 agents running') && text.includes('ultra-saver on'))
  assert.equal(quietFacts({ saver: true }).saver, false)
})

test('a first run of an agent type is marked, a later one is not', () => {
  const text = (a) => agentSegments(a, 100).map((s) => s.t).join('')
  assert.ok(text({ name: 'crew-chief:planner', model: 'claude-opus-5-5', effort: 'high', fresh: true }).includes('first run'))
  assert.ok(!text({ name: 'crew-chief:planner', model: 'claude-opus-5-5', effort: 'high' }).includes('first run'))
})

test('ctxAlert: one toast per crossing, again only after dropping below', () => {
  const chip = (tokens) => ctxChip({ tokens, window: 1_000_000 }, 400_000)
  let r = ctxAlert(chip(100_000), undefined)
  assert.equal(r.fire, false)
  r = ctxAlert(chip(450_000), r.state) // past the compaction size, under 70 %
  assert.equal(r.fire, true)
  r = ctxAlert(chip(500_000), r.state) // still past: quiet
  assert.equal(r.fire, false)
  r = ctxAlert(chip(750_000), r.state) // 70 % newly crossed: one more
  assert.equal(r.fire, true)
  assert.equal(ctxAlert(chip(800_000), r.state).fire, false)
  r = ctxAlert(chip(50_000), r.state) // compacted
  assert.equal(r.fire, false)
  assert.equal(ctxAlert(chip(450_000), r.state).fire, true)
  assert.equal(ctxAlert(undefined, r.state).fire, false)
})

import { placeFolder, statusLineSegments, STATUS_LINE_SEP } from '../hooks/ui-logic.mjs'

test('statusLineSegments: the Desktop status line, in order, with what is missing left out', () => {
  const now = Date.parse('2026-11-15T12:00:00Z')
  const week = windowChip([{ kind: 'seven_day', percentUsed: 47.4, resetsAt: '2026-11-19T04:00:00Z' }], 'seven_day', now)
  const line = statusLineSegments({ folder: 'shop', branch: 'main', week, ctx: { percent: 12 }, tokens: 116_900, model: 'claude-haiku-5-5', effort: 'medium' })
  assert.equal(lineText(line), 'shop   |   main   |   7d: %47 ~3d 16h   |   ctx:12%   |   116k   |   Haiku 5.5 ●●○○○ Medium')
  assert.deepEqual(line.filter((s) => s.t === STATUS_LINE_SEP).map((s) => s.tone), ['dim', 'dim', 'dim', 'dim', 'dim'])
  assert.equal(line[0].color, '#ff3030')
  assert.equal(line[2].color, '#2ecc40')
  assert.equal(line[line.length - 1].color, '#ff5fff')
  const five = windowChip([{ kind: 'five_hour', percentUsed: 4, resetsAt: '2026-11-15T16:20:00Z' }], 'five_hour', now)
  assert.equal(lineText(statusLineSegments({ five, tokens: 1_240_000 })), '5h: %4 ~4h 20m   |   1.2M')
  assert.deepEqual(statusLineSegments({}), [])
})

test('placeFolder: the last part of the path, never a spare folder of the Desktop app', () => {
  assert.equal(placeFolder('/Users/me/projects/shop'), 'shop')
  assert.equal(placeFolder('/Users/me/projects/shop/'), 'shop')
  assert.equal(placeFolder('/Users/me/.claude/spares/spare-hYNb89'), '')
  assert.equal(placeFolder(undefined), '')
})

// ---- agent cards: the width one needs and the grid ----------------------------------------------------------

const crewCard = (name, model, effort) => agentCardText({ name: 'crew-chief:' + name, model, effort })
const CREW = [
  crewCard('scanner', 'claude-haiku-5-5', 'low'),
  crewCard('deep-reader', 'claude-sonnet-5-5', 'medium'),
  crewCard('implementer', 'claude-sonnet-5-5', 'medium'),
  crewCard('mechanic', 'claude-haiku-5-5', 'low'),
  crewCard('reviewer', 'claude-opus-5-5', 'high'),
]

test('cardGrid: five agents at 145 columns go two to a row (2, 2, 1); wide bands take three, narrow ones one', () => {
  const needs = CREW.map((c) => cardNeedCells(c, 'details ›'))
  const g = cardGrid(145, needs)
  assert.equal(g.per, 2)
  assert.ok(g.cell >= g.need && g.minWidth <= g.cell)
  assert.equal(cardGrid(230, needs).per, 3) // 3 and 2
  const narrow = cardGrid(60, needs)
  assert.equal(narrow.per, 1)
  assert.ok(narrow.minWidth <= 60)
})

test('cardGrid: the longest line 1 (implementer-hard, Sonnet, Medium, details ›) still fits two to a row at 145', () => {
  const need = cardNeedCells(crewCard('implementer-hard', 'claude-sonnet-5-5', 'medium'), 'details ›')
  assert.equal(cardGrid(145, [need, need, need]).per, 2)
})

test('cardGrid: a lone card is not stretched past 1.5x its need (an empty cell takes the rest); balanced rows', () => {
  const need = cardNeedCells(CREW[2], 'details ›')
  assert.equal(cardGrid(145, [need]).per, 2)
  assert.equal(cardGrid(100, [need]).per, 1) // under 1.5x: the card takes the row
  assert.equal(cardGrid(230, [need, need, need, need, need]).per, 3)
})

test('the first-run tag is drawn only where line 1 has room for it', () => {
  const c = crewCard('implementer-hard', 'claude-sonnet-5-5', 'medium')
  assert.ok(cardLine1Cells(c, true) > cardLine1Cells(c))
  assert.ok(cardLine1Cells(c, true) > cardTextRoom(71.5, 'details ›'))
  assert.ok(cardLine1Cells(crewCard('scanner', 'claude-haiku-5-5', 'low'), true) <= cardTextRoom(71.5, 'details ›'))
})

test('cardRowsFit: whole rows of cards (3.05 rows, an xs gap of 0.25 between two) in what is left less half a row', () => {
  // The Desktop measure (2026-11-30): maxRows 12 with the status line, no status row: five cards in 3 rows fit.
  assert.equal(cardRowsFit({ maxRows: 12, line: 1 }), 3) // 10.5 left: 3.05 * 3 + 0.25 * 2 = 9.65
  assert.equal(cardRowsFit({ maxRows: 12, line: 1, status: 1 }), 2) // 9.5 left: 9.65 is over, 2 rows (6.35)
  assert.equal(cardRowsFit({ maxRows: 14, frame: 2, line: 1, status: 1 }), 2)
  assert.equal(cardRowsFit({ maxRows: 15, frame: 2, line: 1, status: 1 }), 3) // 10.5 left
  assert.equal(cardRowsFit({ maxRows: 6, frame: 2, line: 1, status: 1, question: 4 }), 1) // never none by default
  assert.equal(cardRowsFit({ maxRows: 6, frame: 2, line: 1, status: 1, question: 4 }, 0), 0) // a question first: none
  assert.equal(cardRowsFit({}), 1)
})

test('cardBlockRows: rows and the gaps between them; the fit never charges more than maxRows', () => {
  assert.equal(cardBlockRows(0), 0)
  assert.equal(cardBlockRows(1), CARD_ROWS.row)
  assert.equal(Math.round(cardBlockRows(3) * 100) / 100, 9.65)
  assert.equal(cardBlockRows(-1), 0)
  // The measured card row (57 px of a 18.75 px row) and the xs gap (4 px) are charged no lower than they are.
  assert.ok(CARD_ROWS.row >= 57 / 18.75 && CARD_ROWS.gap >= 4 / 18.75 && CARD_ROWS.margin === 0.5)
  for (let maxRows = 4; maxRows <= 30; maxRows++) {
    for (const status of [0, 1]) {
      const room = { maxRows, line: 1, status }
      const k = cardRowsFit(room, 0)
      const other = 1 + status
      assert.ok(cardBlockRows(k) + other + CARD_ROWS.margin <= maxRows + 1e-9, `maxRows ${maxRows}: ${k} rows fit`)
      assert.ok(cardBlockRows(k + 1) + other + CARD_ROWS.margin > maxRows, `maxRows ${maxRows}: ${k + 1} rows would not`)
    }
  }
})

// The Desktop table (panel.style text): fixed-width columns, the same cells in every row.
test('agentTableWidths: the name column fits the longest name in view (capped), the rest fixed', () => {
  const W = agentTableWidths([{ name: 'crew-chief:scanner' }, { name: 'deep-reader' }])
  assert.equal(W.name, 11) // 'deep-reader'
  assert.equal(W.tag, 0) // no first run in view: no tag column
  assert.deepEqual([W.model, W.dots, W.effort, W.bar, W.pct, W.tokens, W.time], [10, 7, 7, 10, 4, 5, 5])
  assert.equal(W.progress, W.bar + 1 + W.pct)
  assert.equal(agentTableWidths([{ name: 'x'.repeat(40) }]).name, TABLE_CELLS.nameMax)
  assert.equal(agentTableWidths([{ name: 'a' }]).name, TABLE_CELLS.nameMin)
  assert.equal(agentTableWidths([]).name, TABLE_CELLS.nameMin)
  assert.equal(agentTableWidths([{ name: 'a' }, { name: 'b', fresh: true }]).tag, TABLE_CELLS.tag)
  // Tokens, time, the percent and the step never change a width: the columns do not jump while agents run.
  const few = { name: 'scanner', tokens: 900, elapsedMs: 5_000, pct: 3, step: 'a' }
  const more = { ...few, tokens: 1_250_000, elapsedMs: 3_900_000, pct: 100, step: 'b'.repeat(90) }
  assert.deepEqual(agentTableWidths([few]), agentTableWidths([more]))
})

test('agentTableCells: every cell present for every agent; the figures fit their fixed columns', () => {
  const W = TABLE_CELLS
  const rows = [
    { name: 'scanner', model: 'claude-haiku-5-5', effort: 'low', tokens: 9_300, elapsedMs: 26_000, pct: 10, fresh: true, step: 'grep routes' },
    { name: 'implementer-hard', model: 'claude-opus-5-5', effort: 'max', tokens: 212_000, elapsedMs: 252_000, pct: 100 },
    { name: 'Explore', unknown: true, tokens: 1_250_000, elapsedMs: 3_900_000 },
    { name: 'a' },
  ].map(agentTableCells)
  const keys = Object.keys(rows[0]).sort()
  for (const c of rows) {
    assert.deepEqual(Object.keys(c).sort(), keys, 'the same cells in every row')
    assert.ok(c.model.length <= W.model, c.model)
    assert.ok(c.effort.length <= W.effort, c.effort)
    assert.ok(c.tokens.length <= W.tokens, c.tokens)
    assert.ok(c.time.length <= W.time, c.time)
    assert.ok(c.pct === undefined ? c.pctText === 'no estimate' : c.pctText.length <= W.pct, c.pctText)
    assert.ok(c.pctText.length <= W.bar + 1 + W.pct, 'no estimate fits the progress cell')
    assert.ok(c.filled >= 0 && c.filled <= W.bar)
  }
  assert.equal(rows[0].tag, 'first run')
  assert.equal(rows[1].tag, '')
  assert.equal(rows[0].pctText, '10%')
  assert.equal(rows[0].filled, 1)
  assert.equal(rows[1].filled, W.bar)
  assert.equal(rows[0].model, 'Haiku 5.5')
  assert.equal(rows[0].dots, '●○○○○')
  assert.equal(rows[1].rainbow, true)
  assert.equal(rows[2].model, '') // the model never reached us: an empty cell, not a missing one
  assert.equal(rows[2].effort, '')
  assert.equal(rows[3].pctText, 'no estimate')
})

test('tableBlockRows and tableLinesFit: the xs gaps between agent rows are charged', () => {
  assert.equal(tableBlockRows(0), 0)
  assert.equal(tableBlockRows(1), 1)
  assert.equal(tableBlockRows(5), 5 + 4 * TABLE_ROWS.gap)
  for (let lines = 1; lines <= 20; lines++) {
    const n = tableLinesFit(lines)
    assert.ok(n >= 1)
    if (lines > 1) assert.ok(tableBlockRows(n) <= lines + 1e-9, `${n} lines in ${lines}`)
    assert.ok(tableBlockRows(n + 1) > lines, `${n + 1} lines would not fit ${lines}`)
  }
  assert.equal(tableLinesFit(11), 9)
})

test('questionRows: the Desktop card counts its frame, head, facts and wrapped answers; the strip its wrapped text', () => {
  const look = { kind: 'card', topic: 'Token saver', question: 'Turn on?', facts: ['5-hour 82%'], note: 'a note', labels: ['Turn on saver', 'Ultra', 'Not now', "Don't ask again"] }
  const q = { text: 'Your 5-hour limit is 82% used. Turn on the token saver?', answers: ['a', 'b', 'c', 'd'], look }
  assert.equal(questionRows(q, true, 100), 6) // frame 2, head, facts, one row of answers, the gap after it
  assert.ok(questionRows(q, true, 40) > 6) // the answers wrap in a narrow band
  assert.equal(questionRows({ ...q, look: { ...look, facts: [], note: '' } }, true, 100), 5)
  assert.equal(questionRows(q, false, 100), 2)
  assert.ok(questionRows({ ...q, text: 'x'.repeat(300) }, false, 100) >= 4)
  assert.equal(questionRows(undefined, true, 100), 0)
})

test('cardBudget: every cell that fits holds a card; the agents past them are only counted (a chip outside the cards)', () => {
  const needs = (n) => Array.from({ length: n }, () => 60)
  const all = cardBudget(145, needs(4), 2)
  assert.deepEqual([all.cells, all.shown, all.more, all.rows], [4, 4, 0, 4])
  for (const [n, rows] of [[7, 2], [7, 1], [9, 3], [12, 2]]) {
    const b = cardBudget(145, needs(n), rows, 6)
    const drawnRows = Math.ceil(b.shown / b.grid.per)
    assert.ok(drawnRows <= rows, `${n} agents in ${rows} rows: ${drawnRows} drawn`)
    assert.ok(b.cells <= 6)
    assert.equal(b.shown + b.more, n)
    assert.ok(b.more > 0 && b.shown === b.cells, 'no cell is given to the chip')
    assert.equal(b.rows, b.shown)
    assert.deepEqual(cardBudget(145, needs(n), rows, 6), b, 'the same agents and room, the same layout')
  }
  // Five agents, four cells (two rows of two): four cards and one more, not three and '+2'.
  const four = cardBudget(145, needs(5), 2, 4)
  assert.deepEqual([four.shown, four.more], [4, 1])
  // One card to a row (a narrow band): every cell is a card.
  const narrow = cardBudget(60, needs(5), 2, 6)
  assert.equal(narrow.grid.per, 1)
  assert.deepEqual([narrow.shown, narrow.more, narrow.rows], [2, 3, 2])
  // No room at all (a question took it): no card, every agent counted.
  assert.deepEqual([cardBudget(145, needs(3), 0).shown, cardBudget(145, needs(3), 0).more], [0, 3])
})

test('statusSegments: the agents past the cards come first in the row, as a small chip', () => {
  assert.equal(lineText(statusSegments({ more: '+1 more', busy: 5 })), '+1 more   5 agents running · more than you can follow')
  assert.equal(quietFacts({ more: '+2 more' }).more, '+2 more')
})

import { PERF_ASK, PERF_READER_DAYS, perfArg, perfChoices, perfIcon, perfInForce, perfParts, perfReaderLive, perfToggle } from '../hooks/ui-logic.mjs'

test('perfArg: no argument asks, a scope or on sets it, anything else is refused', () => {
  assert.equal(perfArg(''), PERF_ASK)
  assert.equal(perfArg(undefined), PERF_ASK)
  for (const v of ['all', 'agents', 'theme', 'off']) assert.equal(perfArg(' ' + v.toUpperCase() + ' '), v)
  assert.equal(perfArg('on'), 'all')
  assert.equal(perfArg('toggle'), undefined)
  assert.equal(perfArg('maybe'), undefined)
})

test('perfParts: agents and theme stilled by their scope and by all', () => {
  assert.deepEqual(perfParts('off'), { agents: false, theme: false })
  assert.deepEqual(perfParts('agents'), { agents: true, theme: false })
  assert.deepEqual(perfParts('theme'), { agents: false, theme: true })
  assert.deepEqual(perfParts('all'), { agents: true, theme: true })
})

test('perfChoices: all, agents, theme, and off only while something is on; the current one marked by index', () => {
  assert.deepEqual(perfChoices('off'), { scopes: ['all', 'agents', 'theme'], current: -1 })
  assert.deepEqual(perfChoices('agents'), { scopes: ['all', 'agents', 'theme', 'off'], current: 1 })
  assert.deepEqual(perfChoices('theme'), { scopes: ['all', 'agents', 'theme', 'off'], current: 2 })
  assert.deepEqual(perfChoices('all'), { scopes: ['all', 'agents', 'theme', 'off'], current: 0 })
  assert.deepEqual(perfChoices('all', true), { scopes: ['all', 'agents', 'theme', 'off'], current: 0 }) // a reader: as before
})

test('perfChoices with no theme reader: agents and off only, the scope in force marked', () => {
  assert.deepEqual(perfChoices('off', false), { scopes: ['agents', 'off'], current: 1 })
  assert.deepEqual(perfChoices('agents', false), { scopes: ['agents', 'off'], current: 0 })
  assert.deepEqual(perfChoices('theme', false), { scopes: ['agents', 'off'], current: 0 })
  assert.deepEqual(perfChoices('all', false), { scopes: ['agents', 'off'], current: 0 })
})

test('perfIcon: dim ⚡ off, ⚡a agents only, ⚡t theme only, bold ⚡ for all', () => {
  assert.deepEqual(perfIcon('off'), { text: '⚡', lit: false, bold: false })
  assert.deepEqual(perfIcon('agents'), { text: '⚡a', lit: true, bold: false })
  assert.deepEqual(perfIcon('theme'), { text: '⚡t', lit: true, bold: false })
  assert.deepEqual(perfIcon('all'), { text: '⚡', lit: true, bold: true })
})

test('perfReaderLive: a theme reader counts while its at is at most 14 days old; invalid, stale or theme-less files do not', () => {
  const now = Date.parse('2026-11-16T12:00:00Z')
  const file = (o) => JSON.stringify(o)
  const ago = (d) => new Date(now - d * 86_400_000).toISOString()
  assert.equal(PERF_READER_DAYS, 14)
  assert.equal(perfReaderLive([], now), false)
  assert.equal(perfReaderLive(undefined, now), false)
  assert.equal(perfReaderLive([file({ name: 't', theme: true, at: ago(1) })], now), true)
  assert.equal(perfReaderLive([file({ name: 't', theme: true, at: ago(14) })], now), true)
  assert.equal(perfReaderLive([file({ name: 't', theme: true, at: ago(20) })], now), false)
  assert.equal(perfReaderLive([file({ name: 't', theme: true, at: ago(-3) })], now), false) // far in the future
  assert.equal(perfReaderLive([file({ name: 't', theme: false, at: ago(1) })], now), false)
  assert.equal(perfReaderLive([file({ name: 't', theme: 'yes', at: ago(1) })], now), false)
  assert.equal(perfReaderLive([file({ name: 't', theme: true, at: 'soon' })], now), false)
  assert.equal(perfReaderLive([file({ name: 't', theme: true })], now), false)
  assert.equal(perfReaderLive(['{broken', 'null', '7'], now), false)
  assert.equal(perfReaderLive(['{broken', file({ name: 't', theme: true, at: ago(2) })], now), true) // one good file is enough
})

test('perfInForce and perfToggle: with no theme reader theme and all work as agents, the toggle goes off <-> agents', () => {
  for (const sc of ['off', 'agents', 'theme', 'all']) assert.equal(perfInForce(sc, true), sc)
  assert.equal(perfInForce('off', false), 'off')
  assert.equal(perfInForce('agents', false), 'agents')
  assert.equal(perfInForce('theme', false), 'agents')
  assert.equal(perfInForce('all', false), 'agents')
  assert.equal(perfToggle('off'), 'agents')
  for (const sc of ['agents', 'theme', 'all']) assert.equal(perfToggle(sc), 'off')
})

test('ctxStaleChip: after a compaction the old size shows as a dash, never as a percent', () => {
  const chip = ctxStaleChip({ tokens: 768_000, window: 1_000_000 })
  assert.equal(chip.stale, true)
  assert.equal(chip.percent, undefined)
  assert.equal(chip.past, false)
  assert.deepEqual(ctxAlert(chip, { past: true, high: true }), { state: { past: false, high: false }, fire: false })
  const band = statusSegments({ ctx: chip }).map((s) => s.text ?? s.t ?? '').join('')
  assert.ok(band.includes('—') && !band.includes('%'), band)
  const line = statusLineSegments({ ctx: chip, tokens: undefined }).map((p) => p.t).join(' ')
  assert.ok(line.includes('ctx:—') && !line.includes('%'), line)
})

import { idRingPush, messageIdMatch } from '../hooks/ui-logic.mjs'

test('probe P5: idRingPush keeps a short list of ids, newest last, an id seen again moved to the end', () => {
  const list = []
  for (const id of ['a', 'b', 'c']) idRingPush(list, id, 3)
  assert.deepEqual(list, ['a', 'b', 'c'])
  idRingPush(list, 'a', 3)
  assert.deepEqual(list, ['b', 'c', 'a'])
  idRingPush(list, 'd', 3)
  assert.deepEqual(list, ['c', 'a', 'd'])
  idRingPush(list, 'd', 3)
  for (const bad of ['', undefined, null, 7]) idRingPush(list, bad, 3)
  assert.deepEqual(list, ['c', 'a', 'd'])
  assert.equal(idRingPush(undefined, 'x'), undefined)
})

test('probe P5: messageIdMatch says whether the uuids and the requestIds seen share an id', () => {
  assert.equal(messageIdMatch([], []), 'not seen yet')
  assert.equal(messageIdMatch(['u1'], []), 'not seen yet')
  assert.equal(messageIdMatch([], ['u1']), 'not seen yet')
  assert.equal(messageIdMatch(['u1'], ['r1']), 'differ')
  assert.equal(messageIdMatch(['u0', 'u1'], ['u1', 'old']), 'requestId == uuid') // an older message drawn after it
  assert.equal(messageIdMatch(['u1', 'u2'], ['u1']), 'requestId == uuid') // the newest row is not drawn yet
  assert.equal(messageIdMatch(undefined, undefined), 'not seen yet')
})

// ---- the settings panel's switches and layout ----
import { modeLabels as modeLabelsS, SET_LOOK, setPanelItems, settingsText, SET_SIZES, showOf, SHOW_ALL, statusLineSegments as lineSegs, statusSegments as statusSegs } from '../hooks/ui-logic.mjs'

const FACTS = { ctx: { percent: 52, tokens: '520k', window: '1M', tone: 'ok' }, five: { label: '5h', percent: 80, tone: 'warn', reset: '~1h' }, week: { label: '7d', percent: 20, tone: 'ok' }, guard: { on: true, held: 2 }, saver: true }
const textOf = (segs) => segs.map((s) => s.t).join('')

test('showOf: every part shows unless its setting says off', () => {
  assert.deepEqual(showOf({}), SHOW_ALL)
  assert.deepEqual(showOf({ 'show.guard': 'off', 'show.ctx': 'on' }), { ...SHOW_ALL, guard: false })
  // show.limits (kept from before the windows had a switch each) off hides both windows.
  assert.deepEqual(showOf({ 'show.limits': 'off' }), { ...SHOW_ALL, limits: false, five: false, week: false })
  assert.deepEqual(showOf({ 'show.week': 'off' }), { ...SHOW_ALL, week: false })
})

test('statusSegments: the windows and the token count have switches of their own', () => {
  const noWeek = textOf(statusSegs(FACTS, false, { ...SHOW_ALL, week: false }))
  assert.match(noWeek, /5h 80%/)
  assert.doesNotMatch(noWeek, /7d/)
  const noTokens = textOf(statusSegs(FACTS, false, { ...SHOW_ALL, tokens: false }))
  assert.match(noTokens, /ctx 52%/)
  assert.doesNotMatch(noTokens, /520k/)
})

test('statusSegments: each switch hides its own chip only; no show argument shows everything', () => {
  const all = textOf(statusSegs(FACTS, false))
  assert.match(all, /ctx 52%/)
  assert.match(all, /guard on · 2 held/)
  assert.equal(textOf(statusSegs(FACTS, false, SHOW_ALL)), all)
  const noGuard = textOf(statusSegs(FACTS, false, { ...SHOW_ALL, guard: false }))
  assert.doesNotMatch(noGuard, /guard/)
  assert.match(noGuard, /ctx 52%/)
  assert.doesNotMatch(textOf(statusSegs(FACTS, false, { ...SHOW_ALL, ctx: false })), /ctx/)
  const noLimits = textOf(statusSegs(FACTS, false, { ...SHOW_ALL, limits: false }))
  assert.doesNotMatch(noLimits, /5h|7d/)
  assert.doesNotMatch(textOf(statusSegs(FACTS, false, { ...SHOW_ALL, saver: false })), /saver/)
})

test('modeLabels: the guard counter and the saver note follow their switches', () => {
  assert.deepEqual(modeLabelsS(FACTS), ['crew-chief: saver on · guard 2 held'])
  assert.deepEqual(modeLabelsS(FACTS, { ...SHOW_ALL, guard: false }), ['crew-chief: saver on'])
  assert.deepEqual(modeLabelsS(FACTS, { ...SHOW_ALL, guard: false, saver: false }), [])
})

test('statusLineSegments: hidden limits and context leave the folder, branch and model', () => {
  const info = { folder: 'work', branch: 'main', five: FACTS.five, week: FACTS.week, ctx: FACTS.ctx, tokens: 116_000, model: 'claude-sonnet-5-5', effort: 'medium' }
  const all = textOf(lineSegs(info))
  assert.match(all, /5h: %80/)
  assert.match(all, /ctx:52%/)
  assert.match(all, /116k/)
  const hidden = textOf(lineSegs(info, { ...SHOW_ALL, limits: false, ctx: false, tokens: false }))
  assert.doesNotMatch(hidden, /5h|7d|ctx|116k/)
  assert.match(hidden, /work/)
  assert.match(hidden, /main/)
  assert.match(hidden, /Sonnet/)
  // Each part names itself (for /crew-ui why); the separators do not.
  const names = (segs) => segs.map((x) => x.part).filter(Boolean)
  assert.deepEqual(names(lineSegs(info)), ['folder', 'branch', 'five', 'week', 'ctx', 'tokens', 'model'])
  assert.deepEqual(names(lineSegs(info, { ...SHOW_ALL, limits: false, ctx: false, tokens: false })), ['folder', 'branch', 'model'])
  // ctx alone hides the percent only now: the token count has its own switch.
  assert.deepEqual(names(lineSegs(info, { ...SHOW_ALL, ctx: false })), ['folder', 'branch', 'five', 'week', 'tokens', 'model'])
  assert.ok(lineSegs(info).filter((x) => x.tone === 'dim').every((x) => x.part === undefined))
})

// The panel's sections as crew-ui.js builds them (English labels, the defaults): six tabs of at most three rows.
const ch = (value, on) => ({ value, label: value, on })
const PARTS_A = ['folder', 'branch', '5h', '7d', 'ctx']
const PARTS_B = ['tokens', 'model', 'effort', 'guard', 'saver']
const SECTIONS = [
  {
    id: 'saver',
    label: 'Saver',
    items: [
      { id: 'saver', label: '', cell: 'level', choices: [ch('off', true), ch('saver'), ch('ultra')] },
      { id: 'perf', label: 'Performance', cell: 'stills', choices: [ch('off', true), ch('agents')] },
    ],
    hint: 'Performance mode off.',
  },
  {
    id: 'cards',
    label: 'Cards',
    items: [
      { id: 'density', label: 'card size', choices: ['spacious', 'comfortable', 'normal', 'compact', 'mini'].map((v) => ch(v, v === 'normal')) },
      { id: 'pictures', label: 'pictures', where: 'on agent cards while agents run', choices: [ch('cat', true), ch('text')] },
      { id: 'style', label: 'style', textOnly: true, choices: [ch('plain'), ch('color'), ch('pills'), ch('boxed', true)] },
    ],
  },
  {
    id: 'line',
    label: 'Line',
    items: [
      { id: 'look', group: 'look', label: 'line', choices: ['color', 'plain', 'soft', 'short', 'dots', 'tags'].map((v) => ch(v, v === 'color')) },
      { id: 'look-more', group: 'look', label: '', cell: ' ', choices: ['bracket', 'blocks', 'accent', 'underline', 'pills'].map((v) => ch(v)) },
    ],
    hint: 'line: each part of the status line in its own colour',
  },
  {
    id: 'parts',
    label: 'Parts',
    items: [
      { id: 'show', group: 'show', label: 'show', toggle: true, choices: PARTS_A.map((v) => ch(v, true)) },
      { id: 'show-more', group: 'show', label: '', cell: ' ', toggle: true, choices: PARTS_B.map((v) => ch(v, true)) },
    ],
    hint: 'Filled = shown.',
  },
  {
    id: 'limits',
    label: 'Limits',
    items: [
      { id: 'limits', group: 'limits', label: 'style', choices: ['text', 'ring', 'ring+%', 'bar', 'pill', 'blocks'].map((v) => ch(v, v === 'text')) },
      { id: 'limits-more', group: 'limits', label: '', cell: ' ', choices: ['battery', 'dots', 'pace', 'gauge', 'lines', 'number'].map((v) => ch(v)) },
      { id: 'limopt', label: 'options', choices: [ch('20px'), ch('5h+7d'), ch('used'), { ...ch('%', true), dot: true }, { ...ch('reset'), dot: false }, { ...ch('pace'), dot: false }] },
    ],
    hint: 'limits: as words',
  },
  {
    id: 'messages',
    label: 'Messages',
    items: [
      { id: 'extras', label: 'extras', where: 'under the prompt and next to the spinner', choices: [ch('on', true), ch('off')] },
      { id: 'time', label: 'message time', choices: [ch('off'), ch('on', true), ch('hover')] },
      { id: 'words', label: 'words', textOnly: true, choices: [ch('on'), ch('off', true)] },
    ],
  },
  {
    id: 'mascot',
    label: 'Mascot',
    items: [
      { id: 'mascot', label: 'desktop', choices: [{ ...ch('Off', true), group: 'mascot' }, { ...ch('Working'), group: 'mascot' }, { ...ch('Always'), group: 'mascot' }, ...SET_SIZES.map((n, i) => ({ ...ch(String(n), n === 56), group: 'size', ...(i === 0 ? { sep: true } : {}) }))] },
      { id: 'tmascot', label: 'terminal', where: 'shows in the terminal', choices: [ch('Off', true), ch('Working'), ch('Always')] },
    ],
    hint: 'desktop: no mascot by the status line',
  },
]

test('settingsText: the same sections as text, the value in force in brackets', () => {
  const text = settingsText(SECTIONS)
  assert.match(text, /^Saver: \[off\] \| saver \| ultra; Performance \[off\] \| agents$/m)
  assert.match(text, /^Cards: card size spacious \| comfortable \| \[normal\] \| compact \| mini; pictures \[cat\] \| text; style plain \| color \| pills \| \[boxed\]$/m)
  assert.match(text, /^Line: line \[color\] \| plain \| soft \| short \| dots \| tags; bracket \| blocks \| accent \| underline \| pills$/m)
  assert.match(text, /^Parts: show \[folder\] \| \[branch\] \| \[5h\] \| \[7d\] \| \[ctx\]; \[tokens\] \| \[model\] \| \[effort\] \| \[guard\] \| \[saver\]$/m)
  assert.match(text, /^Limits: style \[text\] \| ring \| ring\+% \| bar \| pill \| blocks; battery \| dots \| pace \| gauge \| lines \| number; options 20px \| 5h\+7d \| used \| \[%\] \| reset \| pace$/m)
  assert.match(text, /^Messages: extras \[on\] \| off; message time off \| \[on\] \| hover; words on \| \[off\]$/m)
  assert.match(text, /^Mascot: desktop \[Off\] \| Working \| Always \| 40 \| \[56\] \| 72; terminal \[Off\] \| Working \| Always$/m)
})

test('bandBudgetText: the engine\'s room beside our charges; a missing figure reads n/a, never 0', () => {
  assert.equal(bandBudgetText(undefined), 'not drawn yet in this session (Desktop band)')
  const b = { maxRows: 15, bodyRows: 14, offset: 2, cardRows: 3, cards: 11, frame: 2, panel: 0, line: 1, status: 1, question: 0, mascot: 0, used: 15 }
  assert.equal(bandBudgetText(b), 'maxRows 15; scroll bodyRows 14 offset 2; ours: cards 11 (3 card rows) frame 2 panel 0 line 1 status 1 question 0 mascot 0; counted used 15')
  const bare = bandBudgetText({ ...b, bodyRows: undefined, offset: Number.NaN, cardRows: 0, cards: 0 })
  assert.ok(bare.startsWith('maxRows 15; scroll bodyRows n/a offset n/a; ours: cards 0 frame 2 panel 0 line 1 '), bare)
})

// ---- the status line's looks, parts and order (line.look, show.*, line.order) ----
import { LINE_DROP, LINE_LOOKS, LINE_PARTS, LINE_ROWS, lineCells, lineGapOf, lineOrder, lineRows, lineRowsOf, textCells } from '../hooks/ui-logic.mjs'

const LINE_INFO = { folder: 'shop', branch: 'main', five: { label: '5h', percent: 4, reset: '~4h20m' }, week: { label: '7d', percent: 47, reset: '~3d16h' }, ctx: { percent: 12 }, tokens: 116_900, model: 'claude-haiku-5-5', effort: 'medium' }
const partsOf = (segs) => segs.map((x) => x.part).filter(Boolean)

test('statusLineSegments looks: color is the line as before, every other look its own structure and a real gap', () => {
  assert.deepEqual([...LINE_LOOKS], ['color', 'plain', 'soft', 'short', 'dots', 'tags', 'bracket', 'blocks', 'accent', 'underline', 'pills'])
  const color = lineSegs(LINE_INFO, undefined, { look: 'color' })
  assert.deepEqual(color, lineSegs(LINE_INFO))
  assert.equal(textOf(color), 'shop   |   main   |   5h: %4 ~4h 20m   |   7d: %47 ~3d 16h   |   ctx:12%   |   116k   |   Haiku 5.5 ●●○○○ Medium')
  // color is never fitted (the line as it always was): a room changes nothing.
  assert.deepEqual(lineSegs(LINE_INFO, undefined, { look: 'color', room: 20 }), color)
  assert.equal(lineGapOf(color), 0)
  const plain = lineSegs(LINE_INFO, undefined, { look: 'plain' })
  assert.equal(textOf(plain), textOf(color))
  assert.ok(plain.filter((x) => x.part).every((x) => x.color === 'text'))
  assert.ok(plain.filter((x) => !x.part).every((x) => x.tone === 'dim'))
  const soft = lineSegs(LINE_INFO, undefined, { look: 'soft' })
  assert.equal(soft.find((x) => x.part === 'folder').bg, 'rgba(255,48,48,0.2)')
  assert.equal(soft.find((x) => x.part === 'folder').color, '#ff3030')
  assert.ok(soft.every((x) => x.part && /^rgba\(\d+,\d+,\d+,0\.2\)$/.test(x.bg))) // no separators: the row's gap
  assert.equal(lineGapOf(soft), 1)
  assert.equal(textOf(lineSegs(LINE_INFO, undefined, { look: 'short' })), '5h 4% · 7d 47% · ctx 12% · Haiku ●●○○○')
  // short keeps its own order and still leaves out what a person hid.
  assert.equal(textOf(lineSegs(LINE_INFO, { ...SHOW_ALL, week: false, effort: false }, { look: 'short', order: ['model', 'ctx'] })), '5h 4% · ctx 12% · Haiku')
  assert.deepEqual(lineSegs(LINE_INFO, undefined, { look: 'nope' }), color) // an unknown look: color
  // dots: theme text, dots between, the windows and the context in their level's tone (never colour alone: the number).
  const dots = lineSegs(LINE_INFO, undefined, { look: 'dots' })
  assert.equal(textOf(dots), 'shop · main · 5h: %4 ~4h 20m · 7d: %47 ~3d 16h · ctx:12% · 116k · Haiku 5.5 ●●○○○ Medium')
  assert.deepEqual(['folder', 'five', 'week', 'ctx'].map((p) => dots.find((x) => x.part === p).tone), ['other', 'ok', 'ok', 'ok'])
  assert.equal(lineSegs({ ...LINE_INFO, week: { label: '7d', percent: 85 } }, undefined, { look: 'dots' }).find((x) => x.part === 'week').tone, 'crit')
  // tags: a label and a value, two tints.
  const tags = lineSegs(LINE_INFO, undefined, { look: 'tags' })
  assert.deepEqual(tags.map((x) => [x.label, x.t]).slice(0, 3), [['dir', 'shop'], ['git', 'main'], ['5h', '4% ~4h 20m']])
  assert.ok(tags.every((x) => x.part && x.labelBg && /0\.16\)$/.test(x.bg)))
  assert.equal(lineGapOf(tags), 1)
  const bracket = lineSegs(LINE_INFO, undefined, { look: 'bracket' })
  assert.ok(bracket.every((x) => x.part && x.bracket === true))
  assert.equal(lineGapOf(bracket), 1)
  // blocks: one strip, the dividers on the same grey as the parts.
  const blocks = lineSegs(LINE_INFO, undefined, { look: 'blocks' })
  assert.ok(blocks.every((x) => x.bg === 'rgba(127,127,127,0.16)'))
  assert.ok(blocks.filter((x) => !x.part).every((x) => x.t === '│' && x.bare))
  assert.equal(lineGapOf(blocks), 0)
  const accent = lineSegs(LINE_INFO, undefined, { look: 'accent' })
  assert.equal(accent.find((x) => x.part === 'branch').mark, '#2ecc40')
  assert.equal(lineGapOf(accent), 2)
  const under = lineSegs(LINE_INFO, undefined, { look: 'underline' })
  assert.ok(under.every((x) => x.underline === true))
  assert.equal(lineGapOf(under), 2)
  // pills: a 1 px border at 40 % of the part's colour, no fill, a cell apart; the old name chips reads as pills.
  const pills = lineSegs(LINE_INFO, undefined, { look: 'pills' })
  assert.equal(pills.find((x) => x.part === 'branch').box, 'rgba(46,204,64,0.4)')
  assert.ok(pills.every((x) => x.part && typeof x.box === 'string' && x.bg === undefined))
  assert.deepEqual(lineSegs(LINE_INFO, undefined, { look: 'chips' }), pills)
  assert.equal(lineGapOf(pills), 1)
})

test('statusLineSegments fit: a look too wide drops tokens, effort word, effort, folder, branch, resets, model version in turn; never the windows or the context', () => {
  const at = (look, room) => lineSegs(LINE_INFO, undefined, { look, room })
  const full = at('plain', 500)
  assert.ok(Math.abs(lineCells(full, 'plain') - textCells(textOf(full))) < 1e-9)
  const steps = []
  for (let room = lineCells(full, 'plain'); room > 10; room--) {
    const t = textOf(at('plain', room))
    if (steps[steps.length - 1] !== t) steps.push(t)
    assert.ok(lineCells(at('plain', room), 'plain') <= room || /^5h: %4   \|   7d: %47   \|   ctx:12%   \|   Haiku$/.test(t), `room ${room}: ${t}`)
  }
  assert.deepEqual(steps, [
    'shop   |   main   |   5h: %4 ~4h 20m   |   7d: %47 ~3d 16h   |   ctx:12%   |   116k   |   Haiku 5.5 ●●○○○ Medium',
    'shop   |   main   |   5h: %4 ~4h 20m   |   7d: %47 ~3d 16h   |   ctx:12%   |   Haiku 5.5 ●●○○○ Medium',
    'shop   |   main   |   5h: %4 ~4h 20m   |   7d: %47 ~3d 16h   |   ctx:12%   |   Haiku 5.5 ●●○○○',
    'shop   |   main   |   5h: %4 ~4h 20m   |   7d: %47 ~3d 16h   |   ctx:12%   |   Haiku 5.5',
    'main   |   5h: %4 ~4h 20m   |   7d: %47 ~3d 16h   |   ctx:12%   |   Haiku 5.5',
    '5h: %4 ~4h 20m   |   7d: %47 ~3d 16h   |   ctx:12%   |   Haiku 5.5',
    '5h: %4   |   7d: %47   |   ctx:12%   |   Haiku 5.5',
    '5h: %4   |   7d: %47   |   ctx:12%   |   Haiku',
  ])
  // A look's own order: tags and pills give the folder up before the effort.
  assert.deepEqual(partsOf(at('pills', lineCells(at('pills', 500), 'pills') - 10)), ['branch', 'five', 'week', 'ctx', 'model'])
  assert.deepEqual([...LINE_DROP], ['tokens', 'effort-word', 'effort', 'folder', 'branch', 'resets', 'model-version'])
  // The padding and the gaps are counted: pills cost more than plain text for the same parts.
  assert.ok(lineCells(at('pills', 500), 'pills') > lineCells(at('plain', 500), 'plain') - 6 * 7 + 7 * 3)
})

test('statusLineSegments limits: the windows as small pictures with their tooltip, a fixed width, windows and show.* respected', () => {
  const five = { label: '5h', percent: 34, reset: '~2h41m', elapsed: 0.46 }
  const info = { ...LINE_INFO, five, week: undefined }
  const ring = lineSegs(info, undefined, { look: 'color', limits: { style: 'ring', size: 'medium' } })
  const r5 = ring.find((x) => x.part === 'five')
  assert.equal(r5.limit.title, '5h: 34% used · resets in 2h 41m')
  assert.equal(r5.t, '') // ring: no text on the line
  assert.match(r5.limit.svg.source, /^<svg [^>]*width="20" height="20"[^>]*><title>5h: 34% used · resets in 2h 41m<\/title>/)
  // A window with no reading (the Ultra plan has no 5-hour window) is not drawn at all: no empty track, no dash.
  assert.equal(ring.find((x) => x.part === 'week'), undefined)
  assert.equal(lineSegs(info, undefined, { limits: { style: 'bar' } }).find((x) => x.part === 'week'), undefined)
  // Only the window that has a reading is drawn, and when neither has one there is nothing of the limits on the line.
  const none = lineSegs({ ...LINE_INFO, five: undefined, week: undefined }, undefined, { limits: { style: 'ring' } })
  assert.equal(none.find((x) => x.part === 'five' || x.part === 'week' || x.part === 'limits'), undefined)
  // ring-text: the percent beside it in its level's tone; the width does not change with the number.
  const rt = (p) => lineSegs({ ...info, five: { ...five, percent: p } }, undefined, { limits: { style: 'ring-text' } }).find((x) => x.part === 'five')
  assert.deepEqual([rt(4).t, rt(4).tone, rt(55).tone, rt(85).tone], ['4%', 'ok', 'warn', 'crit'])
  // The width is the text it holds now (no worst case): 100% takes two cells more than 4%; minCells keeps a wider one.
  assert.equal(rt(100).limit.cells - rt(4).limit.cells, 2)
  const held = lineSegs({ ...info, five: { ...five, percent: 4 } }, undefined, { limits: { style: 'ring-text' }, minCells: { five: rt(100).limit.cells } }).find((x) => x.part === 'five')
  assert.equal(held.limit.cells, rt(100).limit.cells)
  // windows 7d leaves the 5h out; show.five off hides it whatever the style.
  assert.equal(lineSegs(info, undefined, { limits: { style: 'bar', windows: '7d' } }).find((x) => x.part === 'five'), undefined)
  assert.equal(lineSegs(info, { ...SHOW_ALL, five: false }, { limits: { style: 'bar' } }).find((x) => x.part === 'five'), undefined)
  // hairlines: both windows in one picture (part `limits`); a window with no reading is left out of it.
  const hair = lineSegs({ ...LINE_INFO, five, week: undefined }, undefined, { limits: { style: 'hairlines' } }).find((x) => x.part === 'limits')
  assert.equal(hair.limit.title, '5h: 34% used · resets in 2h 41m')
  assert.equal(hair.t, '34%')
  const both = lineSegs({ ...LINE_INFO, five }, undefined, { limits: { style: 'hairlines' } }).find((x) => x.part === 'limits')
  assert.equal(both.limit.title, '5h: 34% used · resets in 2h 41m | 7d: 47% used · resets in 3d 16h')
  assert.equal(both.t, '34% 47%')
  // A fit never drops a picture: the line gives up everything else first.
  const tight = lineSegs({ ...LINE_INFO, five }, undefined, { look: 'color', limits: { style: 'ring' }, room: 10 })
  assert.deepEqual(partsOf(tight), ['five', 'week', 'ctx', 'model'])
  // text (the default) is the words, as before.
  assert.deepEqual(lineSegs(LINE_INFO, undefined, { limits: { style: 'text' } }), lineSegs(LINE_INFO))
})

test('statusLineSegments parts: every part has its own switch; the effort joins its model when it follows it', () => {
  assert.deepEqual(partsOf(lineSegs(LINE_INFO)), ['folder', 'branch', 'five', 'week', 'ctx', 'tokens', 'model'])
  for (const p of ['folder', 'branch', 'five', 'week', 'ctx', 'tokens']) assert.ok(!partsOf(lineSegs(LINE_INFO, { ...SHOW_ALL, [p]: false })).includes(p), p)
  assert.equal(textOf(lineSegs(LINE_INFO, { ...SHOW_ALL, model: false })).split('   |   ').pop(), '●●○○○ Medium')
  assert.equal(textOf(lineSegs(LINE_INFO, { ...SHOW_ALL, effort: false })).split('   |   ').pop(), 'Haiku 5.5')
  assert.deepEqual(partsOf(lineSegs(LINE_INFO, { ...SHOW_ALL, model: false })).slice(-1), ['effort'])
})

test('lineOrder and line.order: unknown names left out, the rest appended in the default order; short ignores it', () => {
  assert.deepEqual([...LINE_PARTS], ['folder', 'branch', 'five', 'week', 'ctx', 'tokens', 'model', 'effort'])
  assert.deepEqual(lineOrder(' Model, ctx ,nope,ctx'), ['model', 'ctx', 'folder', 'branch', 'five', 'week', 'tokens', 'effort'])
  assert.equal(lineOrder('nope, other'), undefined)
  assert.equal(lineOrder(''), undefined)
  const ordered = lineSegs(LINE_INFO, undefined, { order: lineOrder('model,ctx') })
  assert.deepEqual(partsOf(ordered), ['model', 'ctx', 'folder', 'branch', 'five', 'week', 'tokens', 'effort'])
  assert.equal(ordered[0].t, 'Haiku 5.5') // the effort no longer follows its model: a part of its own
  assert.deepEqual(partsOf(lineSegs(LINE_INFO, undefined, { order: lineOrder('effort,model') })), ['effort', 'model', 'folder', 'branch', 'five', 'week', 'ctx', 'tokens'])
})

test('lineRows: the pills look and a large limit picture take two band rows, every other look one', () => {
  assert.equal(lineRows('pills'), LINE_ROWS.pills)
  assert.equal(LINE_ROWS.pills, 2)
  for (const look of LINE_LOOKS.filter((l) => l !== 'pills').concat([undefined])) assert.equal(lineRows(look), 1, look)
  assert.equal(lineRows('color', { style: 'ring', size: 'large' }), 2) // 24 px, past a 20 px row
  assert.equal(lineRows('color', { style: 'ring', size: 'medium' }), 1)
  assert.equal(lineRows('color', { style: 'text', size: 'large' }), 1) // the words: no picture
  // The card budget charged two rows for the line: one card row fewer where the room was tight.
  assert.equal(cardRowsFit({ maxRows: 12, line: lineRows('color') }), 3)
  assert.equal(cardRowsFit({ maxRows: 12, line: lineRows('pills') }), 2)
})

// ---- agent card sizes (panel.density) and the automatic step-down ----
import { CARD_MORE_ROWS, CARD_SIZE, CARD_SIZES, cardBlockRows as sizeBlockRows, cardSizeFit, cardSizeNeedCells, cardSizeText, tableRowCells, tableFit, TABLE_COLS, TABLE_DROP, autoCardSize, cardSizeWant, cardColumnWidths, CARD_COLS, DENSITIES, agentTableWidths as sizeTableWidths, bandBudgetText as sizeBudgetText } from '../hooks/ui-logic.mjs'

const SIZE_CARD = { name: 'deep-reader', model: 'Sonnet 5.5', dots: '●●●○○', effort: 'medium' }
const needsFor = (n, label = 'inspect') => (s) => Array.from({ length: n }, () => cardSizeNeedCells(SIZE_CARD, label, s))
const roomFor = (maxRows, extra = {}) => ({ maxRows, frame: 2, line: 1, status: 1, question: 0, ...extra })
const rank = (s) => CARD_SIZES.indexOf(s)

test('card sizes: five, largest first; row costs from the Desktop measure (normal 3.05), each smaller size cheaper', () => {
  assert.deepEqual(CARD_SIZES, ['spacious', 'comfortable', 'normal', 'compact', 'mini'])
  assert.deepEqual(CARD_SIZES.map((s) => CARD_SIZE[s].rows.row), [4.2, 3.55, 3.05, 2.15, 1.1])
  for (let i = 1; i < CARD_SIZES.length; i++) assert.ok(CARD_SIZE[CARD_SIZES[i]].rows.row < CARD_SIZE[CARD_SIZES[i - 1]].rows.row)
  // The three large sizes share the face (no reload among them); compact has the 24 px face, mini none and no frame.
  assert.deepEqual(CARD_SIZES.map((s) => CARD_SIZE[s].face), [40, 40, 40, 24, 0])
  assert.deepEqual(CARD_SIZES.map((s) => CARD_SIZE[s].frame), [true, true, true, true, false])
  assert.equal(CARD_SIZE.mini.perRow, 1) // one agent a line
  assert.equal(sizeBlockRows(3, CARD_SIZE.compact.rows), 3 * 2.15 + 2 * 0.25)
  // Widths: the large sizes need what normal needs; mini needs less than compact.
  assert.equal(cardSizeNeedCells(SIZE_CARD, 'x', 'spacious'), cardSizeNeedCells(SIZE_CARD, 'x', 'normal'))
  assert.ok(cardSizeNeedCells(SIZE_CARD, 'x', 'mini') < cardSizeNeedCells(SIZE_CARD, 'x', 'compact'))
})

test('card size fit: the measured case (maxRows 12, a status row, five agents): normal steps down and shows all five', () => {
  const f = cardSizeFit({ want: 'normal', columns: 132, needsBy: needsFor(5), room: { maxRows: 12, frame: 0, line: 1, status: 1, question: 0 } })
  assert.equal(f.chosen, 'normal')
  assert.notEqual(f.size, 'normal')
  assert.equal(f.layout.shown, 5)
  assert.equal(f.more, 0)
  assert.equal(f.why, 'stepped down')
  // Room enough: the chosen size itself.
  const roomy = cardSizeFit({ want: 'normal', columns: 132, needsBy: needsFor(5), room: roomFor(30) })
  assert.deepEqual([roomy.size, roomy.why, roomy.more], ['normal', 'fits', 0])
})

test('card size fit over maxRows 4..30, 1..12 agents, every chosen size: never above the chosen one, monotonic, within the room, the same every time', () => {
  for (const want of CARD_SIZES) {
    for (const columns of [100, 132, 200]) {
      for (const status of [0, 1]) {
        for (let maxRows = 4; maxRows <= 30; maxRows++) {
          let prev
          for (let n = 1; n <= 12; n++) {
            const room = roomFor(maxRows, { status })
            const f = cardSizeFit({ want, columns, needsBy: needsFor(n), room })
            const again = cardSizeFit({ want, columns, needsBy: needsFor(n), room })
            assert.deepEqual(again, f) // pure: same agents, same room, same answer (no flapping)
            assert.ok(rank(f.size) >= rank(want), `${want} n${n} r${maxRows}: ${f.size} above the chosen`)
            assert.equal(f.layout.shown + f.more, n)
            if (f.more > 0) assert.equal(f.size, 'mini') // rows are cut only at mini
            // More agents never get a larger size.
            if (prev) assert.ok(rank(f.size) >= rank(prev.size), `${want} r${maxRows}: ${n} agents ${f.size} after ${prev.size}`)
            // What is charged fits the room left (when there is room for anything at all).
            const left = maxRows - room.frame - room.line - status * 1.45 - CARD_SIZE[f.size].rows.margin
            if (f.layout.shown > 0 || f.moreRow) assert.ok(f.rows <= left + 1e-9, `${want} n${n} r${maxRows}: ${f.rows} > ${left}`)
            if (f.moreRow) assert.ok(f.more > 0)
            prev = f
          }
        }
        // More rows never get a smaller size.
        for (let n = 1; n <= 12; n++) {
          let prev
          for (let maxRows = 4; maxRows <= 30; maxRows++) {
            const f = cardSizeFit({ want, columns, needsBy: needsFor(n), room: roomFor(maxRows, { status }) })
            if (prev) assert.ok(rank(f.size) <= rank(prev.size), `${want} n${n}: ${maxRows} rows ${f.size} after ${prev.size}`)
            if (prev) assert.ok(f.layout.shown >= prev.layout.shown)
            prev = f
          }
        }
      }
    }
  }
})

test('card size fit: mini cut gives a "+N more" line only where it has a row; a question can take every row', () => {
  const cut = cardSizeFit({ want: 'normal', columns: 132, needsBy: needsFor(12), room: roomFor(10) })
  assert.equal(cut.size, 'mini')
  assert.equal(cut.why, 'mini, cut')
  assert.equal(cut.moreRow, true)
  assert.ok(cut.more >= 2)
  assert.equal(cut.rows, sizeBlockRows(cut.layout.shown, CARD_SIZE.mini.rows) + CARD_MORE_ROWS)
  const none = cardSizeFit({ want: 'normal', columns: 132, needsBy: needsFor(5), room: roomFor(12, { question: 8 }) })
  assert.deepEqual([none.size, none.layout.shown, none.more, none.moreRow], ['mini', 0, 5, false])
  const empty = cardSizeFit({ want: 'compact', columns: 132, needsBy: needsFor(0), room: roomFor(12) })
  assert.deepEqual([empty.size, empty.more, empty.why], ['compact', 0, 'no agents'])
  // An unknown choice reads as normal; the needs may be given per size as an object too.
  const odd = cardSizeFit({ want: 'huge', columns: 132, needsBy: { normal: needsFor(1)('normal') }, room: roomFor(30) })
  assert.deepEqual([odd.chosen, odd.size], ['normal', 'normal'])
})

test('card size fit: only the count and the room decide; tokens, time and the step are not inputs', () => {
  const busy = { ...SIZE_CARD, tokens: '212k', time: '4m', step: 'running the whole test suite again' }
  for (const s of CARD_SIZES) assert.equal(cardSizeNeedCells(busy, 'x', s), cardSizeNeedCells(SIZE_CARD, 'x', s))
})

test('the table: every column when the width allows, then step, time, effort word, model, tag given up, then two lines an agent', () => {
  assert.deepEqual([...TABLE_DROP], ['step', 'time', 'effort', 'model', 'tag'])
  const agents = [{ name: 'crew-chief:implementer-hard', model: 'claude-opus-5-5', effort: 'high', fresh: true }, { name: 'scanner', model: 'claude-haiku-5-5', effort: 'low' }]
  const W = sizeTableWidths(agents)
  const all = tableRowCells(W, TABLE_COLS, '▸ inspect')
  // 120 columns (the screenshot's band of about 1000 px is about 113): every column, the step taking the rest.
  assert.deepEqual(tableFit(W, 120, '▸ inspect'), { cols: [...TABLE_COLS], lines: 1, dropped: [], why: 'all columns' })
  assert.deepEqual(tableFit(W, all, '▸ inspect').cols, [...TABLE_COLS])
  // 80: the step, the time and the effort word are given up, in that order; the model, the tag and the dots stay.
  const at80 = tableFit(W, 80, '▸ inspect')
  assert.deepEqual(at80.cols, ['name', 'tag', 'model', 'dots', 'progress', 'tokens'])
  assert.equal(at80.lines, 1)
  assert.ok(tableRowCells(W, at80.cols, '▸ inspect') <= 80)
  // Each step of the drop order is taken only when the row before it does not fit.
  for (let room = all; room > 0; room--) {
    const f = tableFit(W, room, '▸ inspect')
    if (f.lines === 1) assert.deepEqual(f.dropped, TABLE_DROP.slice(0, f.dropped.length), `room ${room}`)
  }
  // 50: even name, dots, progress and tokens do not fit: two lines an agent, every column back.
  assert.deepEqual(tableFit(W, 50, '▸ inspect'), { cols: [...TABLE_COLS], lines: 2, dropped: [], why: 'two lines an agent' })
  // The agents' state is no input: an empty step and no figures give the same columns (only the widths and the room).
  const quiet = sizeTableWidths(agents.map((a) => ({ ...a, step: '', tokens: 0, elapsedMs: 0 })))
  for (const room of [120, 80, 50]) assert.deepEqual(tableFit(quiet, room, '▸ inspect'), tableFit(W, room, '▸ inspect'))
})

test('the table: the effort dots cell holds five dots of about 1.2 cells and the word its own 7 cells', () => {
  const W = sizeTableWidths([{ name: 'a', effort: 'max' }])
  assert.ok(W.dots >= Math.ceil(5 * 1.2), `dots ${W.dots}`)
  assert.ok(W.effort >= 7, `effort ${W.effort}`)
})

test('auto card size: from the agent count alone (1-3 comfortable, 4-5 normal, 6-8 compact, 9+ mini)', () => {
  assert.equal(DENSITIES[0], 'auto')
  const want = ['comfortable', 'comfortable', 'comfortable', 'normal', 'normal', 'compact', 'compact', 'compact', 'mini', 'mini', 'mini', 'mini']
  for (let n = 1; n <= 12; n++) assert.equal(autoCardSize(n), want[n - 1], `${n} agents`)
  assert.equal(cardSizeWant('auto', 2), 'comfortable')
  assert.equal(cardSizeWant('spacious', 12), 'spacious') // a saved size is kept whatever the count
  assert.equal(cardSizeWant('normal', 1), 'normal')
  // Then the room's step-down: the size drawn is the smaller of the count's pick and what fits.
  const needsBy = (n) => () => Array.from({ length: n }, () => 40)
  for (const maxRows of [6, 12, 20]) {
    for (let n = 1; n <= 12; n++) {
      const fit = cardSizeFit({ want: cardSizeWant('auto', n), columns: 120, needsBy: needsBy(n), room: { maxRows, line: 1, status: 1 } })
      assert.ok(CARD_SIZES.indexOf(fit.size) >= CARD_SIZES.indexOf(autoCardSize(n)), `${n} agents at ${maxRows} rows: ${fit.size}`)
    }
  }
})

test('one-line cards: the column widths come from the names in view (capped), the rest fixed', () => {
  assert.deepEqual(cardColumnWidths(['scanner', 'mechanic', 'deep-reader', 'implementer', 'verifier']), { name: 11, dots: CARD_COLS.dots, pct: 5, tokens: 5 })
  assert.equal(cardColumnWidths(['x'.repeat(40)]).name, CARD_COLS.nameMax)
  assert.equal(cardColumnWidths([]).name, CARD_COLS.nameMin)
  // With the widths, every card needs the same cells whatever its own name.
  const cols = cardColumnWidths(['scanner', 'implementer'])
  for (const s of ['compact', 'mini']) assert.equal(cardSizeNeedCells({ ...SIZE_CARD, name: 'scanner' }, 'x', s, cols), cardSizeNeedCells({ ...SIZE_CARD, name: 'implementer' }, 'x', s, cols))
})

test('/crew-ui why: the band budget line ends with the card size in use and the chosen one, only when recorded', () => {
  const b = { maxRows: 12, bodyRows: 12, offset: 0, cardRows: 3, cards: 6.95, frame: 0, panel: 0, line: 1, status: 1, question: 0, mascot: 0, used: 11 }
  assert.ok(!sizeBudgetText(b).includes('card size'))
  assert.match(sizeBudgetText({ ...b, size: 'compact', chosen: 'normal', sizeWhy: 'stepped down' }), /; card size compact \(chosen normal, stepped down\)$/)
  assert.equal(cardSizeText(undefined), '')
  assert.match(sizeBudgetText({ ...b, size: 'comfortable', chosen: 'comfortable', sizeWhy: 'fits', auto: { size: 'comfortable', count: 3 } }), /card size comfortable \(chosen auto -> comfortable \(3 agents\), fits\)$/)
  assert.match(sizeBudgetText({ ...b, gap: 1 }), / table gap 1; counted used/)
})

test('tableBlockRows with two lines an agent, and the lines that fit', () => {
  assert.equal(tableBlockRows(3, 0.25, 2), 6 + 2 * 0.25)
  assert.equal(tableLinesFit(11, 0.25, 2), 5)
})

test('a part colour: names, auto and #rrggbb are taken; it replaces the part colour in every look', async () => {
  const { parsePartColor, partColorHex, PART_PALETTE, PART_COLOR_NAMES, statusLineSegments } = await import('../hooks/ui-logic.mjs')
  assert.equal(PART_COLOR_NAMES.length, 14)
  assert.equal(parsePartColor('Blue'), 'blue')
  assert.equal(parsePartColor('#A1B2C3'), '#a1b2c3')
  assert.equal(parsePartColor('#abc'), undefined)
  assert.equal(parsePartColor('magenta'), undefined)
  assert.equal(partColorHex('auto'), undefined)
  assert.equal(partColorHex('blue'), PART_PALETTE.blue)
  const info = { folder: 'work', branch: 'main', model: 'claude-haiku-5-5', effort: 'medium', tokens: 116000, five: { label: '5h', percent: 4 }, ctx: { percent: 12 } }
  for (const look of ['color', 'plain', 'soft', 'tags', 'accent', 'underline', 'pills']) {
    const line = statusLineSegments(info, undefined, { look, parts: { folder: { hue: 'pink' }, tokens: { hue: '#123456' } } })
    assert.equal(line.find((s) => s.part === 'folder').color, PART_PALETTE.pink, look)
    assert.equal(line.find((s) => s.part === 'tokens').color, '#123456', look)
  }
  // An effort colour of its own keeps the effort apart from the model.
  const apart = statusLineSegments(info, undefined, { parts: { effort: { hue: 'red' } } })
  assert.equal(apart.find((s) => s.part === 'effort').color, PART_PALETTE.red)
  // A limit picture: threshold keeps the level colours, fixed takes the part colour.
  const pic = (color) => statusLineSegments(info, undefined, { limits: { style: 'bar', color }, parts: { limits: { hue: 'violet' } } }).find((s) => s.part === 'five').limit.svg.source
  assert.ok(pic('fixed').includes(PART_PALETTE.violet))
  assert.ok(!pic('threshold').includes(PART_PALETTE.violet))
})

test('part styles: defaults draw the line as before; each part its own style; the short look ignores them', async () => {
  const { PART_STYLES, PART_STYLE_DEFAULT, lineSpacing, lineDetails, lineDetailRows, lineDetailText, detailLayout, homePath, resetClock } = await import('../hooks/ui-logic.mjs')
  const info = { ...LINE_INFO, ctx: { percent: 12, tokens: '116k', window: '1M' }, path: '/Users/ana/work/shop', branch: 'feature/cart' }
  const parts = (p, style, extra = {}) => ({ parts: { [p]: { style, ...extra } } })
  const text = (o) => textOf(lineSegs(info, undefined, o))
  // Defaults: the parts' own defaults change nothing.
  assert.deepEqual(lineSegs(info, undefined, { parts: Object.fromEntries(Object.entries(PART_STYLE_DEFAULT).map(([p, s]) => [p, { style: s }])) }), lineSegs(info))
  assert.match(text(parts('folder', 'short')), /^shop {3}\|/)
  assert.match(text({ parts: { folder: { style: 'short' } } }), /^shop/)
  assert.match(textOf(lineSegs({ ...info, folder: 'a-very-long-folder' }, undefined, parts('folder', 'short'))), /^a-very-lo… {3}\|/)
  assert.match(text(parts('branch', 'short')), /\| {3}cart {3}\|/)
  assert.match(text(parts('branch', 'icon')), /\| {3}⎇ feature\/cart {3}\|/)
  assert.match(text(parts('tokens', 'compact')), /\| {3}116k\/1M {3}\|/)
  assert.match(text(parts('model', 'short')), /Haiku ●●○○○ Medium$/)
  assert.match(text(parts('effort', 'number')), /Haiku 5\.5 2\/5$/)
  assert.match(text(parts('effort', 'word')), /Haiku 5\.5 Medium$/)
  const meter = lineSegs(info, undefined, parts('effort', 'meter')).find((x) => x.part === 'model')
  assert.deepEqual([meter.t, meter.rest], ['Haiku 5.5 ▁▂', '▃▄▅'])
  const dot = lineSegs(info, undefined, parts('model', 'dot')).find((x) => x.part === 'model')
  assert.deepEqual([dot.pre, dot.t], [{ t: '● ', color: '#5fe0b0' }, 'Haiku ●●○○○ Medium'])
  const tag = lineSegs(info, undefined, parts('folder', 'tag')).find((x) => x.part === 'folder')
  assert.deepEqual([tag.label, tag.bold, typeof tag.bg], ['dir', true, 'string'])
  const pill = lineSegs(info, undefined, parts('branch', 'pill'))
  assert.equal(typeof pill.find((x) => x.part === 'branch').box, 'string')
  assert.equal(lineRowsOf(pill), 2)
  assert.equal(lineRowsOf(lineSegs(info)), 1)
  // ctx as a picture: one window of the limit drawings, its own tooltip and levels (amber from 70 %).
  for (const style of PART_STYLES.ctx.slice(1)) {
    const c = lineSegs(info, undefined, parts('ctx', style)).find((x) => x.part === 'ctx')
    assert.equal(c.limit.title, 'context: 12% used · 116k tokens', style)
    assert.equal(c.limit.level, 'ok')
  }
  assert.equal(lineSegs({ ...info, ctx: { ...info.ctx, percent: 75 } }, undefined, parts('ctx', 'bar')).find((x) => x.part === 'ctx').tone, 'warn')
  const tb = lineSegs(info, undefined, parts('tokens', 'bar')).find((x) => x.part === 'tokens')
  assert.deepEqual([tb.t, tb.limit.title], ['116k', 'tokens: 116k of 1M'])
  // Without a known window the token count stays text.
  assert.equal(lineSegs(LINE_INFO, undefined, parts('tokens', 'bar')).find((x) => x.part === 'tokens').t, '116k')
  // The short look keeps its one form.
  assert.deepEqual(lineSegs(info, undefined, { look: 'short', parts: { model: { style: 'tag' }, effort: { style: 'meter' }, ctx: { style: 'ring' } } }), lineSegs(info, undefined, { look: 'short' }))
  // line.gap: separators tighten and widen around their mark; a look of gaps moves its gap; normal is the look's own.
  assert.deepEqual([lineSpacing('color', 'tight').sep, lineSpacing('color', 'normal').sep, lineSpacing('color', 'loose').sep], [' | ', '   |   ', '    |    '])
  assert.deepEqual([lineSpacing('dots', 'tight').sep, lineSpacing('dots', 'loose').sep], ['·', '  ·  '])
  assert.deepEqual([lineSpacing('soft', 'tight').gap, lineSpacing('soft').gap, lineSpacing('soft', 'loose').gap, lineSpacing('accent', 'tight').gap], [0, 1, 2, 1])
  assert.match(text({ gap: 'tight' }), /^shop \| feature\/cart \| 5h: %4/)
  // line.pad: the cells a tinted part takes, and the segment says so (1, the default, is left out).
  const soft = (pad) => lineSegs(info, undefined, { look: 'soft', pad })
  assert.equal(soft(1).find((x) => x.part === 'ctx').pad, undefined)
  assert.equal(soft(2).find((x) => x.part === 'ctx').pad, 2)
  assert.equal(lineCells(soft(2), 'soft', { pad: 2 }) - lineCells(soft(1), 'soft', { pad: 1 }), 2 * soft(1).filter((x) => x.part).length)
  assert.equal(lineCells(soft(1), 'soft', { gap: 2 }) - lineCells(soft(1), 'soft'), soft(1).filter((x) => x.part).length - 1)
  // The hover details: only where they say more, at most DETAIL_MAX cells.
  const d = lineDetails(info, lineSegs(info), {})
  assert.deepEqual(d, { folder: '~/work/shop', branch: 'branch feature/cart', five: '5h: 4% used · resets in 4h 20m', week: '7d: 47% used · resets in 3d 16h', ctx: 'context 12% used · 116k of 1M', tokens: '116k tokens of 1M (12%)', model: 'claude-haiku-5-5 · effort Medium' })
  assert.deepEqual(lineDetails({ ...info, path: '/srv/' + 'x'.repeat(50) }, lineSegs(info), {}).folder, undefined)
  assert.equal(homePath('/home/ana'), '~')
  // The ⓘ table and its text form.
  const at = Date.parse('2026-12-02T15:40:00')
  const rows = lineDetailRows({ ...info, five: { ...info.five, at } }, undefined, {}, at - 3600_000)
  assert.deepEqual(rows.map((r) => r.id), ['five', 'week', 'ctx', 'model', 'place'])
  assert.equal(rows[0].text, '4% used · 96% left · resets in 4h 20m (at 15:40)')
  assert.equal(resetClock(at + 3 * 86_400_000, at), '05.12 15:40')
  assert.equal(rows[4].text, '~/work/shop · branch feature/cart')
  assert.match(lineDetailText(rows), /^5h {6}░{10} 4% used/)
  assert.deepEqual([detailLayout(rows, 11).height, detailLayout(rows, 4).rows.length, detailLayout(rows, 1).height], [6, 3, 0])
})
