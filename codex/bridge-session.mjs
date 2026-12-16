import {readFileSync} from 'node:fs'
import {startup} from './bridge-auto.mjs'
try {
  const {cwd,session_id,agent_id}=JSON.parse(readFileSync(0,'utf8'))
  const hint=!agent_id&&session_id&&startup(cwd,'claude',session_id)
  if(hint)console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'SessionStart',additionalContext:
    hint}}))
} catch { /* optional hint */ }
