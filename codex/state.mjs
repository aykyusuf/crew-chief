import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { modes, roles } from './routing.mjs'

// MCP stdio and command hooks have different env allowlists. HOME is shared.
// Use separate files so worker completion cannot overwrite a concurrent mode change.
const root = join(homedir(), '.crew-chief-codex')
const settings = join(root, 'settings.json')
const digest = value => createHash('sha256').update(value).digest('hex')
const random = () => randomBytes(16).toString('hex')
const ageLimit = 5 * 60_000
const safe = s => typeof s === 'string' && /^[a-z0-9_.:-]{1,80}$/i.test(s) ? s : null
const defaults = { dense:false, completed:true, theme:'iris', appearance:'auto', cats:true, motion:true, autoOpen:true }
function display(p = {}) {
  const merged = { ...defaults, ...p }
  if (!['iris','lilac','tide','peach','graphite'].includes(merged.theme) ||
      !['auto','dark','light'].includes(merged.appearance) ||
      !['dense','completed','cats','motion','autoOpen'].every(k => typeof merged[k] === 'boolean')) {
    throw new Error('Invalid preferences')
  }
  return Object.fromEntries(Object.keys(defaults).map(key => [key, merged[key]]))
}
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0
const zero = () => ({ input:0, cached:0, output:0, reasoning:0, total:0, requests:0, failed:0, measured:0 })
function addStats(stats, delta) {
  for (const key of Object.keys(zero())) stats[key] += count(delta[key])
}

function read(path, fallback) {
  try { return JSON.parse(readFileSync(path, 'utf8')) }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e }
}

function write(path, value) {
  const tmp = path + '.' + random()
  try {
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
    renameSync(tmp, path)
  } finally { rmSync(tmp, { force: true }) }
}

// rename is the claim step: concurrent spawns cannot both consume one grant.
function consume(path) {
  const claim = path + '.' + random()
  try { renameSync(path, claim) }
  catch (e) { if (e.code === 'ENOENT') return null; throw e }
  try { return read(claim) }
  finally { rmSync(claim, { force: true }) }
}

export function session(id) {
  if (typeof id !== 'string' || !id) throw new Error('Missing session')
  return new Chat(digest(id))
}

export class Chat {
  constructor(key) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid chat')
    this.key = key
    this.dir = join(root, key)
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    this.file = name => join(this.dir, name + '.json')
  }
  // Bind Bridge to the host hook's project, never to the MCP process or a form field.
  bindProject(cwd) {
    const path = typeof cwd === 'string' && isAbsolute(cwd) ? cwd : null
    if (read(this.file('project'), null) !== path) write(this.file('project'), path)
  }
  get project() { return read(this.file('project'), null) }
  get mode() {
    const mode = read(this.file('mode'), 'quality')
    if (!modes.includes(mode)) throw new Error('Invalid saved mode')
    return mode
  }
  setMode(mode) {
    if (!modes.includes(mode)) throw new Error('Unknown mode')
    rmSync(this.file('approval'), { force: true })
    write(this.file('mode'), mode)
  }
  approve(turn) {
    if (this.mode !== 'ultra' || !turn) return false
    write(this.file('approval'), { turn, until: Date.now() + ageLimit })
    return true
  }
  takeApproval(turn) {
    const grant = consume(this.file('approval'))
    return grant && turn && grant.turn === turn && Date.now() < grant.until
  }
  start() {
    write(this.file('new-thread'), true)
  }
  firstPrompt() {
    // Exclusive creation prevents duplicate deliveries, including a replayed startup.
    try {
      writeFileSync(this.file('scope'), JSON.stringify(random()), { mode:0o600, flag:'wx' })
    } catch (e) {
      if (e.code === 'EEXIST') return false
      throw e
    }
    return !!consume(this.file('new-thread')) && display(read(settings, defaults)).autoOpen
  }
  pair() {
    const code = randomBytes(5).toString('hex').toUpperCase()
    const path = this.file('pair')
    const previous = read(path)
    if (previous) rmSync(join(root, 'code-' + digest(previous)), { force: true })
    const hash = digest(code)
    write(path, hash)
    write(join(root, 'code-' + digest(hash)), { key: this.key, until: Date.now() + ageLimit })
    return code
  }
  record(event) {
    if (!event.agent_id) return
    const path = this.file('agent-' + digest(event.agent_id))
    const prev = read(path, {})
    const start = event.hook_event_name === 'SubagentStart'
    const effort = safe(event.reasoning_effort) || safe(event.model_reasoning_effort)
    write(path, {
      role: safe(event.agent_type) || prev.role || 'agent',
      model: safe(event.model) || prev.model || null,
      effort: effort || (start ? null : prev.effort) || null,
      started: start ? Date.now() : prev.started || null,
      stopped: start ? null : Date.now(),
    })
  }
  launch(event) {
    if (!['spawn_agent','Agent'].includes(event.tool_name)) return
    let result = event.tool_response
    if (typeof result === 'string') {
      try { result = JSON.parse(result) } catch { return }
    }
    const id = result?.agent_id ?? result?.agentId
    if (typeof id !== 'string' || !id) return
    const input = event.tool_input || {}
    // Join by exact agent id only. Never save the task, nickname or tool result.
    const label = /^\[crew:([a-z-]+)\]/.exec(input.message)?.[1] || input.task_name
    write(this.file('launch-' + digest(id)), {
      role: roles.includes(label) ? label : null,
      requestedEffort: safe(input.reasoning_effort), requestedModel: safe(input.model),
    })
  }
  usage(event) {
    // Separate counters per worker, so simultaneous agents don't contend with
    // one another or overwrite lifecycle events. Cached/reasoning are subsets.
    const id = event.agent_id ? digest(event.agent_id) : 'main'
    const path = this.file('usage-' + id)
    const totals = read(path, zero())
    const u = event.token_usage
    const input = count(u?.input_tokens)
    const output = count(u?.output_tokens)
    const total = count(u?.total_tokens) || input + output
    addStats(totals, { input, output, total, requests:1, measured:Number(total > 0),
      failed:Number(event.status === 'failed'), cached:count(u?.cached_input_tokens),
      reasoning:count(u?.reasoning_output_tokens) })
    totals.last = Date.now()
    totals.model = safe(event.model) || totals.model || null
    write(path, totals)
  }
  preferences(prefs) {
    write(settings, display({ ...read(settings, defaults), ...prefs }))
  }
  snapshot() {
    const prefs = display(read(settings, defaults))
    const records = new Map()
    const totals = zero()
    for (const file of readdirSync(this.dir)) {
      const match = /^(agent|launch|usage)-(main|[a-f0-9]{64})\.json$/.exec(file)
      if (!match) continue
      const [, kind, id] = match
      const record = records.get(id) || {}
      record[kind] = read(join(this.dir, file))
      if (kind === 'usage') addStats(totals, record.usage)
      records.set(id, record)
    }
    const agents = []
    for (const [id, {agent,launch,usage}] of records) {
      if (!agent) continue
      agents.push({ ...agent, id:id.slice(0,16), role:launch?.role || agent.role,
        model:usage?.model || agent.model, requestedModel:launch?.requestedModel,
        requestedEffort:launch?.requestedEffort, usage })
    }
    agents.sort((a,b) => Number(!!a.stopped)-Number(!!b.stopped) || (b.stopped || b.started)-(a.stopped || a.started))
    const active = agents.filter(a => !a.stopped).length
    return { chat:this.key.slice(0,6), mode:this.mode, prefs, totals, active, completed:agents.length-active,
      agents:agents.filter(a => !a.stopped || prefs.completed).slice(0,50) }
  }
}

// A host-scoped ticket is usable only with the same Codex-supplied threadId.
// No path, timestamp, active-window heuristic or tool argument selects the chat.
export function current(threadId) {
  if (typeof threadId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(threadId)) return null
  const chat = session(threadId)
  const scope = read(chat.file('scope'))
  if (!scope) return null
  return { ticket:chat.key + scope, ...chat.snapshot() }
}

// Manual fallback for clients without thread metadata.
export function connect(code) {
  if (!/^[\dA-F]{10}$/.test(code)) throw new Error('Invalid code')
  const hash = digest(code)
  const pair = consume(join(root, 'code-' + digest(hash)))
  if (!pair || Date.now() >= pair.until) throw new Error('Code expired')
  const chat = new Chat(pair.key)
  if (read(chat.file('pair')) !== hash) throw new Error('Code replaced')
  const ticket = chat.key + random()
  write(chat.file('panel'), { hash: digest(ticket), until: Date.now() + 12 * 3600_000 })
  return { ticket, ...chat.snapshot() }
}

export function fromTicket(ticket, threadId) {
  if (typeof ticket !== 'string' || !/^[a-f0-9]{96}$/.test(ticket)) throw new Error('Invalid ticket')
  const chat = new Chat(ticket.slice(0, 64))
  if (typeof threadId === 'string' && digest(threadId) === chat.key &&
      read(chat.file('scope')) === ticket.slice(64)) return chat
  const token = read(chat.file('panel'))
  if (!token || token.hash !== digest(ticket) || token.until <= Date.now()) throw new Error('Reconnect panel')
  return chat
}
