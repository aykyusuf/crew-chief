// Pure helpers for /crew-tidy (hooks/tidy-flow.mjs): what in the context is oversized, repeated, or
// points at something that is gone. No Claude Code API in here, so tests/tidy-logic.test.mjs runs them.
// Everything here only measures; deciding what to cut stays with the person.

// Anthropic's guidance (checked 2026-10): a CLAUDE.md under about 200 lines; auto memory loads the
// first 200 lines or 25 KB of MEMORY.md and drops the rest without a word.
export const INSTRUCTION_LINES = 200
export const MEMORY_LINES = 200
export const MEMORY_BYTES = 25 * 1024
// STATUS.md is read at every session start, so it pays for itself every time.
export const STATUS_BYTES = 6 * 1024
export const MCP_NOTABLE_TOKENS = 2000
export const DUPLICATE_MIN_CHARS = 30

export function measure(text) {
  const s = String(text)
  const lines = s === '' ? 0 : s.replace(/\n$/, '').split('\n').length
  return { lines, bytes: new TextEncoder().encode(s).length }
}

// auto memory's index is a list of "- [Title](file.md) — hook" lines; the files they name.
export function memoryIndexLinks(text) {
  const out = []
  for (const m of String(text).matchAll(/\]\(([^)\s#]+\.md)(?:#[^)\s]*)?\)/g)) {
    if (!/^[a-z][a-z0-9+.-]*:/i.test(m[1]) && !m[1].startsWith('/')) out.push(m[1])
  }
  return [...new Set(out)]
}

const FILE_EXT = /\.(md|json|ya?ml|toml|lock|txt|sh|py|rb|go|rs|java|kt|swift|dart|js|jsx|mjs|cjs|ts|tsx|css|scss|html|sql|env|cfg|ini|gradle|plist)$/i

// Paths written in `backticks` outside fenced blocks: the ones a reader could check against the
// project folder. URLs, globs, placeholders, version-like words and home-relative paths are skipped,
// so a finding is a real reference that leads nowhere, not a guess.
export function extractPathRefs(text) {
  const out = []
  let fenced = false
  for (const line of String(text).split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    for (const m of line.matchAll(/`([^`\s]{3,200})`/g)) {
      const raw = m[1].replace(/[.,;:]+$/, '')
      if (/[*?<>{}$|\\=()[\]"'!@#%^&+~]/.test(raw)) continue
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) continue
      const looksLikePath = raw.includes('/') ? /^[\w.-]+(\/[\w.-]+)*\/$|^[\w.-]+(\/[\w.-]+)+$|^\.{0,2}\/[\w./-]+$/.test(raw) : FILE_EXT.test(raw)
      if (!looksLikePath) continue
      if (/^\d+(\.\d+)*$/.test(raw)) continue
      out.push(raw)
    }
  }
  return [...new Set(out)]
}

// Lines (long enough to mean something) that appear more than once in the files given together,
// keyed by their trimmed text. Headings, tables, fences and list-only markers are not repeats.
export function findDuplicateLines(files) {
  const seen = new Map()
  for (const file of files) {
    for (const raw of String(file.text).split(/\r?\n/)) {
      const line = raw.trim().replace(/^[-*]\s+/, '')
      if (line.length < DUPLICATE_MIN_CHARS) continue
      if (/^(#|\||```|~~~|<!--|---)/.test(line)) continue
      const entry = seen.get(line) ?? { line, where: [] }
      entry.where.push(file.path)
      seen.set(line, entry)
    }
  }
  return [...seen.values()].filter((e) => e.where.length > 1)
}

// MCP tools grouped by server: how many tools, how many tokens, how many are loaded now.
export function summarizeMcp(tools) {
  const by = new Map()
  for (const tool of tools ?? []) {
    const row = by.get(tool.serverName) ?? { server: tool.serverName, count: 0, tokens: 0, loaded: 0 }
    row.count += 1
    row.tokens += Number(tool.tokens) || 0
    if (tool.isLoaded) row.loaded += 1
    by.set(tool.serverName, row)
  }
  return [...by.values()].sort((a, b) => b.tokens - a.tokens)
}

// Whether a path is one of the person's global files (outside any project): reported, never changed.
export function isGlobalPath(path, home) {
  return typeof home === 'string' && home !== '' && String(path).startsWith(home + '/.claude/') && !String(path).includes('/.claude/projects/')
}

export function kb(bytes) {
  return (bytes / 1024).toFixed(1)
}

// ---- habits the instruction files tend to keep (checked outside code fences only) ------------------

function proseLines(text) {
  const out = []
  let fenced = false
  for (const line of String(text).split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced
      continue
    }
    if (!fenced && !/^\s*#{1,6}\s/.test(line)) out.push(line.trim())
  }
  return out.filter((l) => l !== '')
}

const SHOUT = /\b(ALWAYS|NEVER|MUST|MUST NOT|CRITICAL|IMPORTANT|ABSOLUTELY|MANDATORY|DO NOT|DON'T|YOU MUST)\b/
const OLD_ORDERS = /\b(think harder|think very hard|think step by step|ultrathink|don'?t be lazy|do not be lazy|take a deep breath)\b/i

// Lines that lean on ALL-CAPS emphasis or on orders older models needed ("think harder", "don't be lazy").
// Current models tend to over-apply them (effort is a setting now); a rule that must always hold belongs in a hook.
export function findShoutingLines(text) {
  return proseLines(text).filter((l) => SHOUT.test(l) || OLD_ORDERS.test(l))
}

const TEMPORARY = /\b(temporary|temporarily|for now|this week|this sprint|next week|tomorrow|until we|deadline|by end of (the )?(day|week|month))\b/i

// Lines that read like a passing fact (a deadline, an unresolved question) in a file that loads every session.
export function findTemporaryLines(text) {
  return proseLines(text).filter((l) => TEMPORARY.test(l))
}

// ---- STATUS.md pruning (/crew-tidy archive) -----------------------------------------------------

export const STATUS_ARCHIVE_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

// Only these two sections ever lose lines. A heading is matched by its start (English or Turkish, the same words the
// compaction check reads); a title that mentions constraints anywhere is never prunable, whatever else it says.
const PRUNABLE = [
  ['now', /^(now|[şs]u an|[şs]imdi)\b/i],
  ['failed', /^(failed|ba[şs]ar[ıi]s[ıi]z)\b/i],
]
const NEVER = /constraint|k[ıi]s[ıi]t/i

function validDay(y, m, d) {
  const ms = Date.UTC(Number(y), Number(m) - 1, Number(d))
  return Number.isFinite(ms) && new Date(ms).getUTCMonth() === Number(m) - 1 && new Date(ms).getUTCDate() === Number(d) ? ms : undefined
}

// The date of a STATUS.md line: a leading date (after an optional list marker or bold: `- 2026-11-21: ...`,
// `- 2026-11-21 (evening): ...`) or an `(added 2026-11-21, ...)` note anywhere on the line. When both are there the
// newer one counts. No date, or an impossible one: undefined (the line stays).
export function statusLineDate(line) {
  const found = []
  const lead = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|__)?(\d{4})-(\d{2})-(\d{2})(?![\d-])/.exec(String(line))
  if (lead) found.push(validDay(lead[1], lead[2], lead[3]))
  for (const m of String(line).matchAll(/\(added\s+(\d{4})-(\d{2})-(\d{2})(?![\d-])/gi)) found.push(validDay(m[1], m[2], m[3]))
  const ok = found.filter((ms) => ms !== undefined)
  return ok.length > 0 ? Math.max(...ok) : undefined
}

// Splits STATUS.md into what stays and what moves: entries of the Now and Failed attempts sections dated more than
// `days` days before `nowMs`. An entry is a line that starts at the left margin plus the indented lines under it.
// Every other section (Constraints, Decisions, Open questions, Next, anything unknown, the text above the first
// heading) is copied unchanged, as are blank lines, undated entries and anything inside a code fence.
// Returns { count, keep, archived: [{ heading, lines }], bySection: { now, failed } }.
export function splitStatus(text, nowMs, days = STATUS_ARCHIVE_DAYS) {
  const src = String(text)
  const eol = src.includes('\r\n') ? '\r\n' : '\n'
  const lines = src.split(/\r?\n/)
  const cutoff = nowMs - days * DAY_MS
  const keep = []
  const archived = []
  const bySection = { now: 0, failed: 0 }
  let section // { kind, heading, moved: [] } while inside a prunable section
  let entry // the lines of the entry being read, with whether it moves
  let fenced = false
  const flush = () => {
    if (entry === undefined) return
    if (entry.move) {
      section.moved.push(...entry.lines)
      bySection[section.kind] += 1
    } else keep.push(...entry.lines)
    entry = undefined
  }
  const close = () => {
    flush()
    if (section !== undefined && section.moved.length > 0) archived.push({ heading: section.heading, lines: section.moved })
    section = undefined
  }
  for (const line of lines) {
    if (!fenced) {
      const heading = /^#{1,6}\s+(.*)$/.exec(line)
      if (heading) {
        close()
        const title = heading[1].trim()
        const hit = NEVER.test(title) ? undefined : PRUNABLE.find(([, re]) => re.test(title))
        if (hit) section = { kind: hit[0], heading: title, moved: [] }
        keep.push(line)
        continue
      }
    }
    const fence = /^\s*(```|~~~)/.test(line)
    if (section === undefined) {
      if (fence) fenced = !fenced
      keep.push(line)
      continue
    }
    if (fenced || fence) {
      // A fenced block belongs to the entry above it (it moves or stays with it); a fence with no entry stays.
      if (fence) fenced = !fenced
      if (entry !== undefined) entry.lines.push(line)
      else keep.push(line)
      continue
    }
    if (line.trim() === '') {
      flush()
      keep.push(line)
      continue
    }
    if (/^\s/.test(line) && entry !== undefined) {
      entry.lines.push(line)
      continue
    }
    flush()
    const ms = statusLineDate(line)
    entry = { lines: [line], move: ms !== undefined && ms < cutoff }
  }
  close()
  return { count: bySection.now + bySection.failed, keep: keep.join(eol), archived, bySection }
}

// The block appended to STATUS-archive.md: a dated heading, then each section's moved lines under its own title.
export function statusArchiveBlock(archived, nowMs, source = 'STATUS.md', days = STATUS_ARCHIVE_DAYS) {
  const day = new Date(nowMs).toISOString().slice(0, 10)
  const out = [`## ${day}: moved from ${source} (older than ${days} days)`, '']
  for (const part of archived) out.push(`### ${part.heading}`, ...part.lines, '')
  return out.join('\n')
}

// `@path/to/file` imports: the imported content is loaded at session start as well.
export function countImports(text) {
  let n = 0
  for (const l of proseLines(text)) {
    for (const m of l.matchAll(/(^|\s)@([\w./~-]+\.\w+|[\w./~-]+\/[\w./~-]+)/g)) if (!/^[\w.-]+@/.test(m[0].trim())) n += 1
  }
  return n
}
