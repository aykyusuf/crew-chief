// Role names double as task_name values on hosts without custom TOML agent support.
export const modes = ['quality', 'saver', 'ultra']
export const models = {
  luna: 'gpt-6-luna', sol: 'gpt-6.2-sol', terra: 'gpt-6.1-terra', astra: 'gpt-6.3-astra',
}

export const groups = [
  // role names, quality, saver, ultra
  ['scanner mechanic', 'sol/medium', 'luna/high', 'luna/high'],
  ['deep-reader implementer researcher', 'sol/medium', 'sol/medium', 'sol/medium'],
  ['ui-implementer', 'astra/medium', 'sol/medium', 'sol/medium'],
  ['ui-scout ui-smoke ui-tester browser-researcher', 'terra/medium', 'terra/medium', 'sol/medium'],
  ['implementer-hard planner ui-designer', 'astra/high', 'astra/medium', 'sol/high'],
  ['reviewer security-reviewer verifier critic', 'astra/high', 'sol/high', 'sol/high'],
]
export const roles = groups.flatMap(([names]) => names.split(' '))

export function policy(mode) {
  const index = modes.indexOf(mode) + 1
  if (!index) throw new Error('Unknown routing mode')
  const lines = groups.map(group => {
    const [model, effort] = group[index].split('/')
    return group[0] + ' → ' + models[model] + '/' + effort
  })
  return 'Crew Chief · ' + mode + '. Only when delegation is authorized and useful, use the crew-routing skill. ' +
    'Keep the main model. Prefer a single command over an agent. For independent subtasks choose only available models and efforts. ' +
    lines.join('; ') + '. ' +
    (mode === 'ultra' ? 'Explicitly choose Luna or Sol. Astra requires one-time user approval via “crew astra”.' :
      'Escalate only on evidence. Respect explicit user overrides.')
}

export function guardUltra(input, takeApproval) {
  const model = input?.model
  if (model === models.luna || model === models.sol) return
  if (model === models.astra) {
    if (takeApproval()) return
    return 'Ultra Saver: ask the user to send “crew astra” for one Astra launch. Do not assume approval.'
  }
  return 'Ultra Saver: explicitly choose gpt-6-luna or gpt-6.2-sol. Do not inherit a possibly expensive model.'
}
