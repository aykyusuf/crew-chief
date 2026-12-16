#!/usr/bin/env node
// crew-chief research export: turns a researcher's JSON result (agents/researcher.md, output contract) into a Markdown
// claims table for a project that wants its research as a .md file (docs/...), so such a brief can still go to
// crew-chief:researcher instead of general-purpose. Node 22, no dependencies, no network. The caller (main session)
// runs it; the researcher itself never writes project files.
//
// Usage: node research-export.mjs <result.json> <out.md>
//   result.json  a researcher's file ({ group, question, claims: [...], gaps: [...], stop_reason }); a bare array of
//                claims or {"claims": [...]} works too, as for source-check.mjs. An optional "role" field is shown.
//   out.md       written (its folder is created); an existing file is replaced.
// Output: a header (question, role, group, date: the latest `accessed` of the claims, stop reason), a table
// claim | URL | accessed | verbatim quote (an inference is marked, pipes and line breaks in a cell are escaped), and the
// gaps list. Exit 0, or 2 on bad arguments or an unreadable or malformed input (the reason on stderr).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))

// One table cell: no line breaks, a literal | escaped, backslashes kept.
export function cell(v) {
  return str(v).replace(/\r\n?|\n/g, ' ').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()
}

// A list item: one line.
const line = (v) => str(v).replace(/\r\n?|\n/g, ' ').replace(/\s+/g, ' ').trim()

export function normaliseResult(data) {
  if (Array.isArray(data)) return { claims: data, gaps: [] }
  if (!data || typeof data !== 'object') throw new Error('the result is not a JSON object or array')
  if (data.claims != null && !Array.isArray(data.claims)) throw new Error('"claims" is not a list')
  return {
    ...data,
    claims: (data.claims || []).filter((c) => c && typeof c === 'object'),
    gaps: Array.isArray(data.gaps) ? data.gaps : data.gaps == null ? [] : [data.gaps],
  }
}

export function toMarkdown(data) {
  const r = normaliseResult(data)
  const dates = r.claims.map((c) => str(c.accessed)).filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d)).sort()
  const out = []
  out.push('# Research: ' + (line(r.question) || line(r.group) || 'untitled'))
  out.push('')
  if (line(r.question)) out.push('- Question: ' + line(r.question))
  out.push('- Role: ' + (line(r.role) || 'research'))
  if (line(r.group)) out.push('- Group: ' + line(r.group))
  out.push('- Date: ' + (dates.length ? dates[dates.length - 1] : line(r.date) || 'unknown'))
  if (line(r.stop_reason)) out.push('- Stop reason: ' + line(r.stop_reason))
  out.push('- Claims: ' + r.claims.length + ', gaps: ' + r.gaps.length)
  out.push('')
  out.push('## Claims')
  out.push('')
  if (r.claims.length === 0) {
    out.push('No claims.')
  } else {
    out.push('| Claim | URL | Accessed | Verbatim quote |')
    out.push('| --- | --- | --- | --- |')
    for (const c of r.claims) {
      const id = cell(c.id)
      const claim = (id ? id + ': ' : '') + cell(c.claim) + (c.inference === true ? ' (inference)' : '')
      const quote = cell(c.quote)
      out.push(`| ${claim} | ${cell(c.url)} | ${cell(c.accessed)} | ${quote ? '"' + quote + '"' : ''} |`)
    }
  }
  out.push('')
  out.push('## Gaps')
  out.push('')
  if (r.gaps.length === 0) out.push('None recorded.')
  else for (const g of r.gaps) out.push('- ' + line(g))
  out.push('')
  return out.join('\n')
}

function main(argv) {
  const args = argv.filter((a) => a !== '--')
  if (args.length !== 2 || args.some((a) => a === '-h' || a === '--help')) {
    process.stderr.write('usage: node research-export.mjs <result.json> <out.md>\n')
    return 2
  }
  const [inFile, outFile] = args
  let data
  try {
    data = JSON.parse(readFileSync(inFile, 'utf8'))
  } catch (e) {
    process.stderr.write(`research-export: cannot read ${inFile}: ${e.message}\n`)
    return 2
  }
  let md
  try {
    md = toMarkdown(data)
  } catch (e) {
    process.stderr.write(`research-export: ${inFile}: ${e.message}\n`)
    return 2
  }
  try {
    mkdirSync(dirname(resolve(outFile)), { recursive: true })
    writeFileSync(outFile, md)
  } catch (e) {
    process.stderr.write(`research-export: cannot write ${outFile}: ${e.message}\n`)
    return 2
  }
  process.stdout.write(`research-export: ${normaliseResult(data).claims.length} claims written to ${outFile}\n`)
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))
