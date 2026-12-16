import { readFileSync } from 'node:fs'
import { guardUltra, policy } from './routing.mjs'
import { session } from './state.mjs'

const aliases = new Map([
  ['kalite', 'quality'], ['quality', 'quality'], ['saver', 'saver'],
  ['ultra', 'ultra'], ['ultra saver', 'ultra'],
])
const routingHint = {
  quality: 'Sol for routine work, Astra for difficult work or important reviews, Terra for screens.',
  saver: 'Luna/high for narrow tasks, Sol for routine work, Terra for screens, Astra for hard tasks.',
  ultra: 'Require explicit Luna or Sol. Ask for “crew astra” before one Astra launch.',
}

function prompt(chat, event) {
  const cmd = /^crew +(kalite|quality|saver|ultra(?: saver)?|panel|kod|status|durum|astra)$/i
    .exec(event.prompt?.trim())?.[1].toLowerCase()
  if (cmd === 'panel') return 'Open crew_panel once with no arguments. It connects to this thread automatically when supported. If prompted for a code, the user can send “crew kod”.'
  if (cmd === 'kod') {
    const code = chat.pair()
    return 'Show this one-use Crew Chief panel pairing code to the user: ' + code +
      '. Valid for five minutes. The user enters it in the panel. Do not send it to a tool.'
  }
  if (cmd === 'astra') {
    return chat.approve(event.turn_id) ?
      'User approved one GPT-6.3 Astra launch in this turn for the pending task only. Continue it if known.' :
      'No Astra approval was recorded. This command is for Ultra Saver only.'
  }
  if (aliases.has(cmd)) chat.setMode(aliases.get(cmd))
  if (cmd) return 'Report the current Crew Chief mode briefly. ' + policy(chat.mode)
  // Every user turn can follow a panel change. No compact hook or history replay.
  const mode = chat.mode
  return 'Crew Chief mode: ' + mode + '. Apply crew-routing to independent tasks. ' +
    'Keep quick or coupled work inline. Preserve the main model. Subagents: ' + routingHint[mode]
}

let event
try {
  event = JSON.parse(readFileSync(0, 'utf8'))
  const chat = session(event.session_id)
  if (!event.agent_id && ['SessionStart','UserPromptSubmit'].includes(event.hook_event_name)) {
    chat.bindProject(event.cwd)
  }
  switch (event.hook_event_name) {
    case 'SessionStart':
      if(!event.agent_id&&event.cwd){
        try {
          const {startup}=await import('./bridge-auto.mjs')
          const hint=startup(event.cwd,'codex',event.session_id)
          if(hint)console.log(hint)
        } catch {}
      }
      if (!event.agent_id && ['startup','fork'].includes(event.source)) chat.start()
      break
    case 'UserPromptSubmit': {
      const open = !event.agent_id && chat.firstPrompt()
      const manual = /^crew +(panel|kod)$/i.test(event.prompt?.trim())
      const hint = open && !manual
        ? 'First message only: the user enabled automatic Crew Chief. If available and allowed, call crew_panel once with no arguments, then continue the user task. Do not repeat on later turns, announce pairing or ask for a code. '
        : ''
      console.log(hint + prompt(chat, event))
      break
    }
    case 'PreToolUse':
      if (!['spawn_agent', 'Agent'].includes(event.tool_name)) break
      if (chat.mode === 'ultra') {
        const reason = guardUltra(event.tool_input, () => chat.takeApproval(event.turn_id))
        if (reason) {
          console.error(reason)
          process.exitCode = 2
        }
      }
      break
    case 'SubagentStart':
    case 'SubagentStop':
      chat.record(event)
      break
    case 'PostModelRequest':
      chat.usage(event)
      break
    case 'PostToolUse':
      chat.launch(event)
      break
  }
} catch {
  // A broken preference file must not silently bypass an active cost limit.
  console.error('Crew Chief could not read the session. Check ~/.crew-chief-codex and the hook input.')
  process.exitCode = event?.hook_event_name === 'PreToolUse' ? 2 : 1
}
