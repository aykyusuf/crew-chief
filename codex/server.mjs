import {automatic,follow} from './bridge-auto.mjs'
const watches=new Map()
async function resume(thread,project) {
  const prior=watches.get(thread)
  if(prior?.project===project && prior?.watch?.active())return
  prior?.watch?.stop()
  watches.delete(thread)
  if(!project||closing)return
  const slot={project}
  watches.set(thread,slot)
  slot.watch=await follow(project,'codex',thread)
  if(closing||watches.get(thread)!==slot)slot.watch?.stop()
}
// Local stdio MCP server. Account limits are read by Codex on panel request.
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { connect, current, fromTicket } from './state.mjs'
import { modes, groups } from './routing.mjs'
import { readLimits } from './limits.mjs'

const uri = 'ui://crew-chief/panel-v4.html'
const file = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const panel = file('./panel.html')
  .replace('/* routes */', () => JSON.stringify(groups))
  .replace('/* styles */', () => file('./panel.css'))
  .replace('/* cats */', () => file('./cats.js'))
  .replace('/* script */', () => file('./panel.js'))
const mimeType = 'text/html;profile=mcp-app'
const appOnly = { ui: { visibility: ['app'] }, 'openai/widgetAccessible': true }
const schema = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false })
const ticket = { type: 'string', pattern: '^[a-f0-9]{96}$' }
const tools = [
  {
    name: 'crew_panel', title: 'Crew Chief', description: 'Open Crew Chief for this Codex chat. The app connects automatically. Takes no arguments.',
    inputSchema: schema({}), annotations: { readOnlyHint: true },
    _meta: {
      ui: { resourceUri: uri },
      'openai/ui': { entrypoints: [{ type: 'thread' }] },
      'openai/outputTemplate': uri,
    },
  },
  {
    name: 'crew_current', description: 'Connect to the Codex-provided current thread only.',
    inputSchema: schema({}), annotations: { readOnlyHint:true }, _meta: appOnly,
  },
  {
    name: 'crew_connect', description: 'Pair this panel with a chat.',
    inputSchema: schema({ code: { type: 'string', pattern: '^[A-F0-9]{10}$' } }), _meta: appOnly,
  },
  {
    name: 'crew_snapshot', description: 'Read paired chat activity.',
    inputSchema: schema({ ticket }), annotations: { readOnlyHint: true }, _meta: appOnly,
  },
  {
    name: 'crew_bridge', description: 'Read or update signed messages for the current project. Device setup and messages use local network, shared folder or private GitHub issue.',
    inputSchema: schema({ ticket, action:{ type:'string', enum:['status','sync','send','reply','lan','disable','share','join','discover','accept','autoStart','autoStop','autoSync','autoAccept','autoSend','autoReply'] },
      github:{type:'boolean'},folder:{type:'string',maxLength:4096},device:{type:'string',maxLength:32},repo:{type:'string',maxLength:140},
      issue:{type:'integer',minimum:0},key:{type:'string',maxLength:128},
      text:{ type:'string', minLength:1, maxLength:2000 }, id:{ type:'string', format:'uuid' } }, ['ticket','action']),
    _meta: appOnly,
  },
  {
    name: 'crew_limits', description: 'Read Codex account usage windows for the paired panel.',
    inputSchema: schema({ ticket, refresh:{ type:'boolean' } }), annotations: { readOnlyHint:true }, _meta: appOnly,
  },
  {
    name: 'crew_mode', description: 'Change routing for one paired chat.',
    inputSchema: schema({ ticket, mode: { type: 'string', enum: modes } }), _meta: appOnly,
  },
  {
    name: 'crew_display', description: 'Set shared display preferences.',
    inputSchema: schema({ ticket, dense:{ type:'boolean' }, completed:{ type:'boolean' },
      theme:{ type:'string',enum:['iris','lilac','peach','tide','graphite'] },
      appearance:{ type:'string',enum:['auto','light','dark'] },
      cats:{ type:'boolean' }, motion:{ type:'boolean' }, autoOpen:{ type:'boolean' } }, ['ticket']), _meta: appOnly,
  },
]
const descriptor = { uri, name: 'Crew Chief', mimeType }

// Hold only explicitly enabled LAN listeners while this MCP server runs.
const listeners = new Map()
let closing=false
function stopListener(project) {
  const listener=listeners.get(project)
  listeners.delete(project)
  listener?.then(close=>close?.(),()=>{})
}
async function call(name, args, threadId) {
  try {
    if (name === 'crew_panel') return { content: [{ type: 'text', text: 'Crew Chief' }] }
    let data
    if (name === 'crew_current') {
      data=current(threadId)
      if(data?.ticket) await resume(threadId,fromTicket(data.ticket,threadId).project).catch(()=>{})
    }
    else if (name === 'crew_connect') data = connect(args.code)
    else {
      const chat = fromTicket(args.ticket, threadId)
      if (name === 'crew_bridge') {
        const { action, text, id } = args
        if (typeof threadId !== 'string' || current(threadId)?.ticket?.slice(0,64) !== chat.key ||
            !['status','sync','send','reply','lan','disable','share','join','discover','accept','autoStart','autoStop','autoSync','autoAccept','autoSend','autoReply'].includes(action) ||
            Object.keys(args).some(k => !['ticket','action','id','text','folder','device','repo','issue','key','github'].includes(k))) throw new Error('Invalid scope')
        if (['send','reply'].includes(action) && (typeof text !== 'string' || !text.trim() || text.length > 2000)) throw new Error('Invalid message')
        if (action === 'reply' && (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))) throw new Error('Invalid reply')
        const project = chat.project
        if (!project && action !== 'status') throw new Error('Unknown project')
        if(action.startsWith('auto')){
          if(Object.keys(args).some(k=>!['action','ticket','github','key','text','id'].includes(k)))throw Error('Invalid argument')
          const auto=await automatic(project,'codex',threadId,action,args)
          await resume(threadId,auto.started?project:null)
          if(auto.started) auto.offline=!watches.get(threadId)?.watch?.listening()
          return { content:[], _meta:{crew:{auto}} }
        }
        const { bridge, openLan } = await import('./bridge.mjs')
        if (action==='disable' && (await bridge('status',{},project)).transport!=='lan') throw new Error('Not LAN')
        const data = project ? await bridge(action, args, project) : { enabled:false, messages:[] }
        if(action==='status'){
          data.auto=await automatic(project,'codex',threadId)
          await resume(threadId,data.auto.started?project:null)
          if(data.auto.started) data.auto.offline=!watches.get(threadId)?.watch?.listening()
        }
        if (data.transport==='lan' && action!=='disable' && !closing) {
          if (!listeners.has(project)) listeners.set(project, openLan(project))
          try { await listeners.get(project) }
          catch { stopListener(project); data.offline=true }
        } else stopListener(project)
        return { content:[], _meta:{ crew:data } }
      }
      if (name === 'crew_limits') {
        const limits = await readLimits(args.refresh === true)
        return { content:[], _meta:{ crew:limits } }
      }
      if (name === 'crew_mode') chat.setMode(args.mode)
      else if (name === 'crew_display') chat.preferences(args)
      else if (name !== 'crew_snapshot') throw new Error('Invalid operation')
      data = chat.snapshot()
    }
    // Only the UI needs the ticket and session data. Keep them out of model-visible content.
    return { content: [], _meta: { crew: data } }
  } catch {
    return { isError: true, content: [{ type: 'text', text: 'Invalid request or expired connection.' }] }
  }
}

function handle(method, params) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(params.protocolVersion)
          ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'crew-chief', version: '0.4.1' },
      }
    case 'ping': return {}
    case 'tools/list': return { tools }
    case 'tools/call': return call(params.name, params.arguments || {}, params._meta?.threadId)
    case 'resources/list': return { resources: [descriptor] }
    case 'resources/templates/list': return { resourceTemplates: [] }
    case 'resources/read':
      if (params.uri !== uri) throw new Error('Unknown resource')
      return { contents: [{ ...descriptor, text: panel,
        _meta: { 'openai/ui': { availableDisplayModes:['fullscreen','inline'], preferredDisplayMode:'fullscreen' } }
      }] }
    default: return null
  }
}

async function respond(line) {
  let msg
  try {
    msg = JSON.parse(line)
    if (msg.id == null) return
    const result = await handle(msg.method, msg.params || {})
    const reply = result === null ? { error: { code: -32601, message: 'Unknown method' } } : { result }
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...reply }))
  } catch {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg?.id ?? null,
      error: { code: msg ? -32602 : -32700, message: 'Invalid request' } }))
  }
}
createInterface({ input: process.stdin }).on('line', respond).on('close',()=>{
  closing=true
  for(const slot of watches.values())slot.watch?.stop()
  watches.clear()
  for (const project of listeners.keys()) stopListener(project)
})
