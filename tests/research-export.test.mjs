// Run: node --test tests/research-export.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { cell, toMarkdown } from '../scripts/research-export.mjs'

const CLI = new URL('../scripts/research-export.mjs', import.meta.url).pathname
const FIXTURE = new URL('./fixtures/research-result.json', import.meta.url).pathname
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' })

test('the CLI writes the header, the claims table and the gaps of a researcher result', () => {
  const dir = mkdtempSync(join(tmpdir(), 'research-export-'))
  try {
    const out = join(dir, 'docs', 'research', 'draco.md')
    const r = run(FIXTURE, out)
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /2 claims written/)
    const md = readFileSync(out, 'utf8')
    const lines = md.split('\n')
    assert.equal(lines[0], '# Research: Which glTF loaders in three.js support Draco compression?')
    assert.ok(lines.includes('- Role: research'))
    assert.ok(lines.includes('- Group: g1'))
    assert.ok(lines.includes('- Date: 2026-12-01'), 'the latest accessed date')
    assert.ok(lines.includes('- Stop reason: answered'))
    assert.ok(lines.includes('| Claim | URL | Accessed | Verbatim quote |'))
    assert.ok(lines.includes('| g1-1: GLTFLoader decodes Draco-compressed meshes through DRACOLoader. | https://threejs.org/docs/#examples/en/loaders/GLTFLoader | 2026-11-30 | "A DRACOLoader instance to decode compressed mesh data." |'))
    assert.ok(lines.includes('| g1-2: The decoder files must be served \\| hosted separately. (inference) | https://example.org/draco | 2026-12-01 | "The decoder path must point to the folder \\| that holds the files." |'), 'pipes escaped, line break folded, inference marked')
    const gaps = lines.indexOf('## Gaps')
    assert.ok(gaps > 0)
    assert.equal(lines[gaps + 2], '- searched for KTX2 plus Draco together, found nothing')
    // every table row has exactly four cells (unescaped pipes)
    for (const l of lines.filter((x) => x.startsWith('| '))) assert.equal(l.split(/(?<!\\)\|/).length, 6, l)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a bare claims array, a role field and empty lists are handled', () => {
  const md = toMarkdown([{ claim: 'x', url: 'https://a.b', accessed: '2026-01-02', quote: 'q' }])
  assert.match(md, /- Role: research/)
  assert.match(md, /\| x \| https:\/\/a\.b \| 2026-01-02 \| "q" \|/)
  assert.match(md, /## Gaps\n\nNone recorded\./)
  const md2 = toMarkdown({ question: 'Q', role: 'counter-evidence', claims: [], gaps: [] })
  assert.match(md2, /- Role: counter-evidence/)
  assert.match(md2, /No claims\./)
  assert.match(md2, /- Date: unknown/)
  assert.equal(cell('a|b\nc'), 'a\\|b c')
})

test('bad arguments or input exit 2 and write nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'research-export-'))
  try {
    assert.equal(run().status, 2)
    assert.equal(run(FIXTURE).status, 2)
    const bad = join(dir, 'bad.json')
    writeFileSync(bad, '{not json')
    const out = join(dir, 'out.md')
    let r = run(bad, out)
    assert.equal(r.status, 2)
    assert.match(r.stderr, /cannot read/)
    writeFileSync(bad, JSON.stringify({ claims: 'nope' }))
    r = run(bad, out)
    assert.equal(r.status, 2)
    assert.ok(!existsSync(out))
    assert.equal(run(join(dir, 'missing.json'), out).status, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
