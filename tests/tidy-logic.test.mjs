// Run: node --test tests/tidy-logic.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractPathRefs, findDuplicateLines, isGlobalPath, kb, measure, memoryIndexLinks, summarizeMcp } from '../hooks/tidy-logic.mjs'

test('measure counts lines and bytes (multi-byte characters count as bytes)', () => {
  assert.deepEqual(measure(''), { lines: 0, bytes: 0 })
  assert.deepEqual(measure('a\nb\n'), { lines: 2, bytes: 4 })
  assert.equal(measure('ı').bytes, 2)
})

test('memoryIndexLinks: relative .md targets only, once each', () => {
  const text = [
    '- [User](user.md) — who',
    '- [Feedback](feedback_testing.md) — why',
    '- [Again](user.md) — dup',
    '- [Site](https://example.com/x.md) — url',
    '- [Abs](/etc/x.md) — absolute',
    '- [Anchor](notes.md#part) — anchor',
  ].join('\n')
  assert.deepEqual(memoryIndexLinks(text), ['user.md', 'feedback_testing.md', 'notes.md'])
})

test('extractPathRefs: real-looking paths in backticks, nothing from fences, urls, globs or placeholders', () => {
  const text = [
    'Edit `lib/legacy/auth.dart` and `README.md`, not `src/**/*.ts`.',
    'See `https://example.com/a/b`, `<path>/x.md`, `$HOME/x.md`, `v1.2.3`, `npm test`, `~/notes/x.md`.',
    '```',
    'cat `fenced/path.txt`',
    '```',
    'Also `scripts/` and `../docs/guide.md`.',
  ].join('\n')
  assert.deepEqual(extractPathRefs(text), ['lib/legacy/auth.dart', 'README.md', 'scripts/', '../docs/guide.md'])
})

test('findDuplicateLines: repeats across files, ignoring short lines, headings and tables', () => {
  const files = [
    { path: 'a.md', text: '# Title\n- Always answer in Turkish unless asked otherwise\nshort\n| a | b |\n' },
    { path: 'b.md', text: '# Title\nAlways answer in Turkish unless asked otherwise\nshort\n| a | b |\n' },
    { path: 'c.md', text: 'unique line that is long enough to count here\n' },
  ]
  const dupes = findDuplicateLines(files)
  assert.equal(dupes.length, 1)
  assert.equal(dupes[0].line, 'Always answer in Turkish unless asked otherwise')
  assert.deepEqual(dupes[0].where, ['a.md', 'b.md'])
})

test('summarizeMcp groups by server and sorts by tokens', () => {
  const rows = summarizeMcp([
    { name: 'a', serverName: 'github', tokens: 1200, isLoaded: true },
    { name: 'b', serverName: 'github', tokens: 800, isLoaded: false },
    { name: 'c', serverName: 'figma', tokens: 5000, isLoaded: true },
  ])
  assert.deepEqual(rows, [
    { server: 'figma', count: 1, tokens: 5000, loaded: 1 },
    { server: 'github', count: 2, tokens: 2000, loaded: 1 },
  ])
  assert.deepEqual(summarizeMcp(undefined), [])
})

test('isGlobalPath: files under ~/.claude are global, project memory is not', () => {
  assert.equal(isGlobalPath('/Users/me/.claude/CLAUDE.md', '/Users/me'), true)
  assert.equal(isGlobalPath('/Users/me/.claude/RTK.md', '/Users/me'), true)
  assert.equal(isGlobalPath('/Users/me/.claude/projects/-x/memory/MEMORY.md', '/Users/me'), false)
  assert.equal(isGlobalPath('/work/CLAUDE.md', '/Users/me'), false)
  assert.equal(isGlobalPath('/Users/me/.claude/CLAUDE.md', ''), false)
})

test('kb formats one decimal', () => {
  assert.equal(kb(2048), '2.0')
  assert.equal(kb(25 * 1024), '25.0')
})

import { countImports, findShoutingLines, findTemporaryLines } from '../hooks/tidy-logic.mjs'

test('shouting: ALL-CAPS orders and old "think harder" habits, not code or headings', () => {
  const text = '# IMPORTANT heading\nNEVER edit the generated client.\nPlease think harder about edge cases.\n```\nALWAYS inside code\n```\nUse the formatter before committing.'
  assert.deepEqual(findShoutingLines(text), ['NEVER edit the generated client.', 'Please think harder about edge cases.'])
  assert.deepEqual(findShoutingLines('Run `npm test` before a commit.'), [])
})

test('temporary: deadlines and passing facts in a file that loads every session', () => {
  assert.deepEqual(findTemporaryLines('Release freeze until we ship, deadline Friday.\nUse tabs.'), ['Release freeze until we ship, deadline Friday.'])
  assert.deepEqual(findTemporaryLines('Use tabs.\n```\ntemporary\n```'), [])
})

test('imports: @path lines count, e-mail addresses and code do not', () => {
  assert.equal(countImports('See @docs/style.md and\n@README.md\nmail me at a@b.com\n```\n@code/x.md\n```'), 2)
  assert.equal(countImports('no imports here'), 0)
})

import { STATUS_ARCHIVE_DAYS, splitStatus, statusArchiveBlock, statusLineDate } from '../hooks/tidy-logic.mjs'

const TODAY = Date.UTC(2026, 11, 2) // 2026-12-02

test('statusLineDate: a leading date or an (added ...) note; the newer wins; impossible dates do not count', () => {
  assert.equal(statusLineDate('- 2026-11-21: did a thing'), Date.UTC(2026, 10, 21))
  assert.equal(statusLineDate('- 2026-12-02 (evening): committed'), Date.UTC(2026, 11, 2))
  assert.equal(statusLineDate('- 2026-11-21 NIGHT-30 spike 0 (claude -p):'), Date.UTC(2026, 10, 21))
  assert.equal(statusLineDate('2026-11-21: no bullet'), Date.UTC(2026, 10, 21))
  assert.equal(statusLineDate('1. **2026-10-01** numbered and bold'), Date.UTC(2026, 9, 1))
  assert.equal(statusLineDate('- a rule (added 2026-10-05, Opus 5.5)'), Date.UTC(2026, 9, 5))
  assert.equal(statusLineDate('- 2026-09-01: old, re-checked (added 2026-11-30, x)'), Date.UTC(2026, 10, 30))
  assert.equal(statusLineDate('- see Decisions 2026-01-01 for why'), undefined) // a date in the middle is not the line's date
  assert.equal(statusLineDate('- 2026-02-30: no such day'), undefined)
  assert.equal(statusLineDate('- 2026-11-213 not a date'), undefined)
  assert.equal(statusLineDate('- no date at all'), undefined)
})

const STATUS = [
  '# P: status',
  '',
  'Last updated: 2026-01-01. This file describes the present.',
  '',
  '## Now',
  '- 2026-12-01: fresh work',
  '- 2026-10-01: old work',
  '  (a) a detail line that belongs to it',
  '  (b) another one',
  '- undated line stays',
  '- 2026-11-02: exactly 30 days old stays',
  '- 2026-11-01: 31 days old moves',
  '',
  '```',
  '- 2026-01-01: inside a fence with no entry above stays',
  '```',
  '',
  '## Constraints (rules the user set)',
  '- 2026-01-01, user: "never push" (a dated rule)',
  '- do not touch X (added 2025-05-05, Opus)',
  '',
  '## Next',
  '1. 2026-01-01: an old next step stays',
  '',
  '## Open questions',
  '- 2026-01-01: old question stays',
  '',
  '## Failed attempts and lessons',
  '- 2026-11-26: recent failure stays',
  '- 2026-07-01: old failure moves',
  '- A failure with no date stays',
  '',
  '## Decisions and assumptions',
  '| Topic | Decision |',
  '|---|---|',
  '| 2026-01-01: old | stays |',
  '- 2026-01-01: an old decision stays',
  '',
].join('\n')

test('splitStatus: old Now and Failed attempts entries move with their detail lines; everything else stays', () => {
  const r = splitStatus(STATUS, TODAY)
  assert.equal(STATUS_ARCHIVE_DAYS, 30)
  assert.equal(r.count, 3)
  assert.deepEqual(r.bySection, { now: 2, failed: 1 })
  assert.deepEqual(r.archived, [
    { heading: 'Now', lines: ['- 2026-10-01: old work', '  (a) a detail line that belongs to it', '  (b) another one', '- 2026-11-01: 31 days old moves'] },
    { heading: 'Failed attempts and lessons', lines: ['- 2026-07-01: old failure moves'] },
  ])
  for (const gone of ['old work', 'a detail line', '31 days old moves', 'old failure moves']) assert.ok(!r.keep.includes(gone), gone)
  for (const kept of ['fresh work', 'undated line stays', 'exactly 30 days old stays', 'inside a fence with no entry above stays', 'recent failure stays', 'A failure with no date stays']) {
    assert.ok(r.keep.includes(kept), kept)
  }
  // Nothing else changed: the kept text plus the moved lines is the original, line for line, in order.
  const moved = new Set(r.archived.flatMap((a) => a.lines))
  assert.deepEqual(r.keep.split('\n'), STATUS.split('\n').filter((l) => !moved.has(l)))
})

test('splitStatus: Constraints never move, dated or not, in English or Turkish, whatever the heading says', () => {
  const old = '- 2020-01-01: an ancient rule\n- keep it (added 2020-01-01, x)\n  - 2020-01-01 indented under it\n'
  for (const heading of ['## Constraints', '## Constraints (rules the user set)', '## Kısıtlar', '## Kisitlamalar', '### Now: constraints that still hold', '## Failed attempts (constraints learned)']) {
    const text = `# S\n\n${heading}\n${old}\n## Decisions\n- 2020-01-01: d\n\n## Açık sorular\n- 2020-01-01: q\n`
    const r = splitStatus(text, TODAY)
    assert.equal(r.count, 0, heading)
    assert.equal(r.keep, text, heading)
  }
})

test('splitStatus: Turkish section names, CRLF kept, nothing old gives the text back unchanged', () => {
  const tr = '## Şu an\r\n- 2026-01-01: eski iş\r\n- 2026-12-01: yeni iş\r\n\r\n## Başarısız denemeler\r\n- 2026-02-02: eski deneme\r\n'
  const r = splitStatus(tr, TODAY)
  assert.equal(r.count, 2)
  assert.equal(r.keep, '## Şu an\r\n- 2026-12-01: yeni iş\r\n\r\n## Başarısız denemeler\r\n')
  const fresh = '## Now\n- 2026-12-01: new\n'
  assert.deepEqual(splitStatus(fresh, TODAY), { count: 0, keep: fresh, archived: [], bySection: { now: 0, failed: 0 } })
  assert.equal(splitStatus('', TODAY).count, 0)
})

test('splitStatus: a fenced block under an old entry moves with it; a heading inside a fence is not a section', () => {
  const text = '## Now\n- 2026-01-01: old with code\n```\n## Constraints\n```\n- 2026-12-01: new\n'
  const r = splitStatus(text, TODAY)
  assert.deepEqual(r.archived, [{ heading: 'Now', lines: ['- 2026-01-01: old with code', '```', '## Constraints', '```'] }])
  assert.equal(r.keep, '## Now\n- 2026-12-01: new\n')
})

test('statusArchiveBlock: a dated heading and each section under its own title', () => {
  const block = statusArchiveBlock([{ heading: 'Now', lines: ['- 2026-01-01: a'] }, { heading: 'Failed attempts', lines: ['- 2026-01-02: b'] }], TODAY)
  assert.equal(block, '## 2026-12-02: moved from STATUS.md (older than 30 days)\n\n### Now\n- 2026-01-01: a\n\n### Failed attempts\n- 2026-01-02: b\n')
})
