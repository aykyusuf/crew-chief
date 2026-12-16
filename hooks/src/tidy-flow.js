// /crew-tidy: what in your context is oversized, repeated, or points at something that is gone.
// Part of the mod in hooks/register.js (Claude Code 2.1.287+).
//
//   /crew-tidy            a report (nothing is changed): the instruction and memory files Claude Code
//                         actually loaded (read from /context), measured against Anthropic's own limits;
//                         paths they mention that no longer exist; lines repeated across files; the
//                         handoff files' size and age; MCP servers and skills by token cost.
//   /crew-tidy archive    moves PROGRESS.md entries older than 60 days to PROGRESS-archive.md, and STATUS.md
//                         Now and Failed attempts lines older than 30 days to STATUS-archive.md (Constraints,
//                         Decisions and Open questions never move). It shows the counts and asks once (no
//                         answer counts as Cancel after the usual deadline); each archive is written and read
//                         back before its source is rewritten; nothing is deleted; a line whose date is
//                         unclear stays.
// Files under ~/.claude (your global ones) are only ever reported. Memory files are never rewritten.
import { nowMs } from './config.mjs'
import { findHandoff } from './handoff.mjs'
import { resolveLang } from './lang.mjs'
import { askWithDeadline } from './ask.mjs'
import { PROGRESS_ARCHIVE_DAYS, splitProgress } from './compact-logic.mjs'
import { t } from './saver-i18n.mjs'
import {
  INSTRUCTION_LINES,
  MCP_NOTABLE_TOKENS,
  MEMORY_BYTES,
  MEMORY_LINES,
  STATUS_ARCHIVE_DAYS,
  STATUS_BYTES,
  countImports,
  extractPathRefs,
  findDuplicateLines,
  findShoutingLines,
  findTemporaryLines,
  isGlobalPath,
  kb,
  measure,
  memoryIndexLinks,
  splitStatus,
  statusArchiveBlock,
  summarizeMcp,
} from './tidy-logic.mjs'

const NAMES_SHOWN = 5

function dirOf(path) {
  const at = path.lastIndexOf('/')
  return at > 0 ? path.slice(0, at) : '/'
}

function baseOf(path) {
  return path.slice(path.lastIndexOf('/') + 1)
}

function shown(list) {
  return list.slice(0, NAMES_SHOWN).join(', ') + (list.length > NAMES_SHOWN ? ', …' : '')
}

// The instruction and memory files this session loaded, with their text. The context breakdown names
// exactly those; without it (an older build) the usual project files are looked at instead.
async function loadedFiles($, breakdown, root, cwd) {
  let paths = (breakdown?.memoryFiles ?? []).map((f) => f.path)
  if (paths.length === 0) {
    paths = [`${root}/CLAUDE.md`, `${root}/CLAUDE.local.md`, `${cwd}/CLAUDE.md`]
    const rules = await safe(() => $.fs.list(`${root}/.claude/rules`), [])
    for (const r of rules) if (r.kind === 'file' && r.name.endsWith('.md')) paths.push(`${root}/.claude/rules/${r.name}`)
  }
  const files = []
  for (const path of [...new Set(paths)]) {
    if (!(await safe(() => $.fs.exists(path), false))) continue
    const text = await safe(() => $.fs.read(path), undefined)
    if (typeof text === 'string') files.push({ path, text })
  }
  return files
}

async function pathExists($, ref, root, cwd) {
  const candidates = ref.startsWith('/') ? [ref] : [`${root}/${ref}`, `${cwd}/${ref}`]
  for (const c of candidates) {
    if (await safe(() => $.fs.exists(c.replace(/\/+$/, '')), false)) return true
  }
  return false
}

async function buildTidyReport($) {
  const lang = await resolveLang($)
  const home = await safe(() => $.env.get('HOME'), '')
  const cwd = (await safe(() => $.session.cwd(), '')) || ''
  const root = (await safe(() => $.session.root(), cwd)) || cwd
  const now = await nowMs($)
  const usage = await safe(() => $.session.usage({ breakdown: 'summary' }), undefined)
  const breakdown = usage?.context?.breakdown
  const findings = []
  const globals = []

  const files = await loadedFiles($, breakdown, root, cwd)
  for (const file of files) {
    const global = isGlobalPath(file.path, home)
    if (global) globals.push(file.path)
    const size = measure(file.text)
    const memoryIndex = baseOf(file.path) === 'MEMORY.md'
    if (memoryIndex) {
      if (size.lines > MEMORY_LINES || size.bytes > MEMORY_BYTES) {
        findings.push(t(lang, 'tidy_memory_long', { path: file.path, lines: size.lines, kb: kb(size.bytes) }))
      }
      const gone = []
      for (const link of memoryIndexLinks(file.text)) {
        if (!(await safe(() => $.fs.exists(`${dirOf(file.path)}/${link}`), false))) gone.push(link)
      }
      if (gone.length > 0) findings.push(t(lang, 'tidy_memory_missing', { path: file.path, n: gone.length, list: shown(gone) }))
      continue
    }
    if (size.lines > INSTRUCTION_LINES) {
      findings.push(t(lang, 'tidy_file_long', { path: file.path, lines: size.lines }))
    }
    const shouting = findShoutingLines(file.text)
    if (shouting.length > 0) findings.push(t(lang, 'tidy_shouting', { path: file.path, n: shouting.length, sample: shouting[0].slice(0, 70) }))
    const temporary = findTemporaryLines(file.text)
    if (temporary.length > 0) findings.push(t(lang, 'tidy_temporary', { path: file.path, n: temporary.length, sample: temporary[0].slice(0, 70) }))
    const imports = countImports(file.text)
    if (imports > 0) findings.push(t(lang, 'tidy_imports', { path: file.path, n: imports }))
    const missing = []
    for (const ref of extractPathRefs(file.text)) {
      if (!(await pathExists($, ref, root, cwd))) missing.push(ref)
    }
    if (missing.length > 0) findings.push(t(lang, 'tidy_paths_missing', { path: file.path, n: missing.length, list: shown(missing) }))
  }

  const dupes = findDuplicateLines(files.filter((f) => baseOf(f.path) !== 'MEMORY.md'))
  if (dupes.length > 0) findings.push(t(lang, 'tidy_dupes', { n: dupes.length, sample: dupes[0].line.slice(0, 80) }))

  const handoff = await findHandoff($)
  if (handoff?.status) {
    const text = await safe(() => $.fs.read(handoff.status), '')
    const size = measure(text)
    if (size.bytes > STATUS_BYTES) findings.push(t(lang, 'tidy_status_big', { path: handoff.status, kb: kb(size.bytes) }))
  }
  if (handoff?.progress) {
    const text = await safe(() => $.fs.read(handoff.progress), '')
    const old = splitProgress(text, now, PROGRESS_ARCHIVE_DAYS).count
    if (old > 0) findings.push(t(lang, 'tidy_progress_old', { path: handoff.progress, n: old, days: PROGRESS_ARCHIVE_DAYS }))
  }

  const mcp = summarizeMcp(breakdown?.mcpTools).filter((r) => r.tokens >= MCP_NOTABLE_TOKENS)
  for (const row of mcp) findings.push(t(lang, 'tidy_mcp', { server: row.server, count: row.count, tokens: row.tokens, loaded: row.loaded }))

  const out = [t(lang, 'tidy_head')]
  out.push(...(findings.length > 0 ? findings.map((f) => '- ' + f) : [t(lang, 'tidy_none')]))
  if (breakdown) {
    const top = (breakdown.categories ?? [])
      .filter((c) => c.tokens > 0 && !/free|buffer/i.test(c.name))
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, NAMES_SHOWN)
      .map((c) => `${c.name} ${c.tokens}`)
    if (top.length > 0) out.push(t(lang, 'tidy_categories', { list: top.join(' · ') }))
    if (breakdown.skills) out.push(t(lang, 'tidy_skills', { n: breakdown.skills.totalSkills, tokens: breakdown.skills.tokens }))
  }
  if (globals.length > 0) out.push(t(lang, 'tidy_global', { list: shown(globals) }))
  return out.join('\n')
}

// Writes `block` to the end of `archive`, reads it back, and only then rewrites `source` with `keep` (restoring the
// original when it does not read back). Throws on any failure; the moved text is then in both files or in neither.
async function moveToArchive($, source, original, archive, header, block, keep) {
  const current = await $.fs.read(source)
  if (current !== original) return false
  const existing = (await $.fs.exists(archive)) ? await $.fs.read(archive) : ''
  const next = (existing === '' ? header : existing.replace(/\n*$/, '\n\n')) + block
  await $.fs.write(archive, next)
  const back = await $.fs.read(archive)
  if (!back.includes(block.trim())) throw new Error(`${baseOf(archive)} did not read back as written`)
  await $.fs.write(source, keep)
  const kept = await $.fs.read(source)
  if (kept.trim() !== keep.trim()) {
    await $.fs.write(source, original)
    throw new Error(`${baseOf(source)} did not read back as written; it was restored`)
  }
  return true
}

// One question for both files: old PROGRESS.md entries and old STATUS.md Now / Failed attempts lines (Constraints,
// Decisions and Open questions never move). Unanswered, the question counts as Cancel after the usual deadline.
async function archiveHandoff($) {
  const lang = await resolveLang($)
  const handoff = await findHandoff($)
  if (!handoff?.status && !handoff?.progress) return t(lang, 'tidy_archive_nofile')
  const now = await nowMs($)
  const jobs = []
  if (handoff.progress) {
    const original = await safe(() => $.fs.read(handoff.progress), undefined)
    if (typeof original !== 'string') return t(lang, 'tidy_archive_failed', { reason: handoff.progress })
    const split = splitProgress(original, now, PROGRESS_ARCHIVE_DAYS)
    if (split.count > 0) {
      const source = handoff.progress
      jobs.push({
        kind: 'progress',
        source,
        original,
        count: split.count,
        archive: source.replace(/\.md$/i, '') + '-archive.md',
        header: `# Archived from ${baseOf(source)}\n\nMoved by crew-chief when older than ${PROGRESS_ARCHIVE_DAYS} days. Nothing was deleted.\n\n`,
        block: split.archived,
        keep: split.keep,
      })
    }
  }
  if (handoff.status) {
    const original = await safe(() => $.fs.read(handoff.status), undefined)
    const split = typeof original === 'string' ? splitStatus(original, now, STATUS_ARCHIVE_DAYS) : undefined
    if (split && split.count > 0) {
      const source = handoff.status
      jobs.push({
        kind: 'status',
        source,
        original,
        count: split.count,
        archive: source.replace(/\.md$/i, '') + '-archive.md',
        header: `# Archived from ${baseOf(source)}\n\nOld Now and Failed attempts lines, moved by crew-chief when older than ${STATUS_ARCHIVE_DAYS} days. Constraints are never moved. Nothing was deleted.\n\n`,
        block: statusArchiveBlock(split.archived, now, baseOf(source), STATUS_ARCHIVE_DAYS),
        keep: split.keep,
      })
    }
  }
  if (jobs.length === 0) {
    return handoff.progress
      ? t(lang, 'tidy_archive_none', { days: PROGRESS_ARCHIVE_DAYS, sdays: STATUS_ARCHIVE_DAYS })
      : t(lang, 'tidy_archive_nofile') + ' ' + t(lang, 'tidy_archive_status_none', { days: STATUS_ARCHIVE_DAYS })
  }
  const progress = jobs.find((j) => j.kind === 'progress')
  const status = jobs.find((j) => j.kind === 'status')
  const pv = progress ? { n: progress.count, days: PROGRESS_ARCHIVE_DAYS, path: baseOf(progress.source), archive: baseOf(progress.archive) } : {}
  const sv = status ? { sn: status.count, sdays: STATUS_ARCHIVE_DAYS, spath: baseOf(status.source), sarchive: baseOf(status.archive) } : {}
  const key = progress && status ? 'tidy_archive_ask_both' : progress ? 'tidy_archive_ask' : 'tidy_archive_ask_status'
  const yes = t(lang, 'tidy_archive_yes')
  const answers = [yes, t(lang, 'tidy_archive_no')]
  let answer
  try {
    answer = await askWithDeadline($, t(lang, key, { ...pv, ...sv }), answers, answers[1])
  } catch (err) {
    return t(lang, 'tidy_archive_cancelled')
  }
  if (answer !== yes) return t(lang, 'tidy_archive_cancelled')

  // Each file may have changed while the question was open (another session, an editor): it is looked at again,
  // and a changed file is left alone. Each file is moved on its own; one failing does not undo the other.
  const out = []
  for (const job of jobs) {
    let moved
    try {
      moved = await moveToArchive($, job.source, job.original, job.archive, job.header, job.block, job.keep)
    } catch (err) {
      out.push(t(lang, 'tidy_archive_failed', { reason: String(err && err.message ? err.message : err).slice(0, 160) }))
      continue
    }
    if (!moved) out.push(t(lang, 'tidy_archive_changed', { path: baseOf(job.source) }))
    else out.push(t(lang, job.kind === 'status' ? 'tidy_archive_status_done' : 'tidy_archive_done', { n: job.count, archive: job.archive }))
  }
  return out.join('\n')
}

export async function tidySessionStart($) {
  try {
    await $.command.register({
      name: 'crew-tidy',
      description: t(await resolveLang($), 'tidy_description'),
      argumentHint: '[archive]',
    })
  } catch (err) {
    // The name is taken: everything else still works.
  }
}

export function registerTidy(on) {
  on('command.run', { command: 'crew-tidy' }, async ($, e) => {
    const word = String(e.args || '').trim().toLowerCase()
    if (word === 'archive' || word === 'arşiv' || word === 'arsiv') return { text: await archiveHandoff($) }
    return { text: await buildTidyReport($) }
  })
}
