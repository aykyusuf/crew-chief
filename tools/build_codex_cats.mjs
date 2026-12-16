// Copy only the repository's blue-point cat primitives. No Claude APIs or external mascot files.
import { readFileSync, writeFileSync } from 'node:fs'
const target = new URL('../codex/cats.js', import.meta.url)
const source = readFileSync(new URL('../hooks/panel-art-logic.mjs', import.meta.url), 'utf8')
function section(start, end) {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  if (from < 0 || to < 0) throw new Error('Panel art source changed at ' + start)
  return source.slice(from,to).trim().replace(/^export /gm,'')
}
const parts = [
  '// Generated from hooks/panel-art-logic.mjs by node tools/build_codex_cats.mjs.',
  section('const INK =', 'const MUTE ='),
  section('export function artPrefix', '// ---- the characters'),
  section('const STILL =', '// The character'),
  section('function marks(', '// ---- the text'),
]
const output = parts.join('\n\n')+'\n'
if (process.argv.includes('--check')) {
  if (readFileSync(target,'utf8') !== output) throw new Error('Rebuild codex/cats.js')
} else writeFileSync(target,output)
