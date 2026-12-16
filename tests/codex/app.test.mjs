import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { realpathSync, mkdirSync, mkdtempSync, readFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { modes, models, policy } from '../../codex/routing.mjs'

const cwd = fileURLToPath(new URL('../../codex/', import.meta.url))
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(),'crew-codex-'))
  t.after(() => rmSync(home,{recursive:true,force:true}))
  function run(file,input) {
    return spawnSync(process.execPath,[file],{cwd,env:{HOME:home,USERPROFILE:home},input,encoding:'utf8'})
  }
  function hook(id,event,fields={},status=0) {
    const r = run('hook.mjs',JSON.stringify({session_id:id,turn_id:'one',hook_event_name:event,...fields}))
    assert.equal(r.status,status,r.stderr)
    return r.stdout
  }
  function request(method,params) {
    const r = run('server.mjs',JSON.stringify({id:1,jsonrpc:'2.0',method,params})+'\n')
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  const call = (name,args) => request('tools/call',{name,arguments:args}).result
  const prompt = (id,prompt) => hook(id,'UserPromptSubmit',{prompt})
  const code = id => prompt(id,'crew kod').match(/[0-9A-F]{10}/)[0]
  const pair = id => call('crew_connect',{code:code(id)})._meta.crew
  return {hook,request,call,prompt,code,pair,home}
}

test('native package is separate, has only intended hooks and one table for 17 roles', () => {
  const read = file => readFileSync(join(cwd,file),'utf8')
  const manifest = JSON.parse(read('.codex-plugin/plugin.json'))
  const {hooks} = JSON.parse(read(manifest.hooks))
  assert.deepEqual(Object.keys(hooks).sort(),['PostModelRequest','PostToolUse','PreToolUse','SessionStart','SubagentStart','SubagentStop','UserPromptSubmit'])
  assert.equal(JSON.parse(read(manifest.mcpServers)).mcpServers['crew-chief'].cwd,'./')
  const skill = read('skills/crew-routing/SKILL.md')
  const roles = readdirSync(join(cwd,'../agents')).filter(p=>p.endsWith('.md')).map(p=>p.slice(0,-3))
  for(const [index,mode] of modes.entries()) {
    for(const role of roles) {
      const find = list => list.find(row=>row.split(/[^\w-]+/).includes(role))
      const row = find(skill.split('\n').filter(line=>line.startsWith('|')))
      const [model,effort] = row.split('|')[index+2].trim().split('/')
      assert.ok(find(policy(mode).split('; ')).includes(models[model]+'/'+effort),role)
    }
  }
})

test('a command is the entire user message, quality is the per-chat default', t => {
  const {prompt,pair,hook} = fixture(t)
  assert.match(prompt('a','crew status'),/quality/)
  assert.match(prompt('a','crew saver'),/saver/)
  assert.match(prompt('a','quoted: crew ultra'),/saver/)
  assert.match(prompt('a','crew ultra\nmore text'),/saver/)
  assert.equal(pair('a').mode,'saver')
  assert.equal(pair('b').mode,'quality')
  assert.match(prompt('a','crew kalite'),/quality/)
  assert.equal(hook('a','SessionStart',{source:'compact'}),'')
})

test('ultra rejects implicit or costly models and needs one approval for this chat and turn', t => {
  const {hook,prompt} = fixture(t)
  const spawn = (model,status,id='a',turn_id='one') => hook(id,'PreToolUse',{turn_id,tool_name:'spawn_agent',tool_input:{model}},status)
  prompt('a','crew ultra')
  prompt('b','crew ultra')
  spawn(models.luna,0)
  spawn(models.sol,0)
  for (const model of [undefined,models.astra,models.terra,'gpt-6.2-astra','unknown']) spawn(model,2)
  prompt('a','crew astra')
  spawn(models.astra,2,'b')
  spawn(models.astra,0)
  spawn(models.astra,2)
  prompt('a','crew astra')
  spawn(models.astra,2,'a','two')
  prompt('a','crew astra')
  prompt('a','crew saver')
  prompt('a','crew ultra')
  spawn(models.astra,2)
  hook('a','PreToolUse',{tool_name:'Bash',tool_input:{}})
})

test('entrypoint and HTML resolve over stdio, UI-only data stays in tool metadata', t => {
  const {request,call} = fixture(t)
  const tools = request('tools/list').result.tools
  const panel = tools.find(t=>t.name==='crew_panel')
  assert.equal(panel._meta['openai/ui'].entrypoints[0].type,'thread')
  for(const tool of tools.filter(t=>t!==panel)) assert.deepEqual(tool._meta.ui.visibility,['app'])
  const resource = request('resources/read',{uri:panel._meta.ui.resourceUri}).result.contents[0]
  assert.equal(resource._meta['openai/ui'].preferredDisplayMode,'fullscreen')
  assert.equal(resource.mimeType,'text/html;profile=mcp-app')
  assert.match(resource.text,/ui\/initialize/)
  assert.ok(request('resources/read',{uri:'file:///etc/passwd'}).error)
  assert.ok(call('crew_mode',{mode:'ultra'}).isError)
  assert.ok(call('crew_connect',{code:'../../FILE'}).isError)
})

test('one-use pairing, ticket rotation, independent modes and shared preferences', t => {
  const {code,pair,call,prompt} = fixture(t)
  const stale = code('a')
  const fresh = code('a')
  assert.ok(call('crew_connect',{code:stale}).isError)
  const login = call('crew_connect',{code:fresh})
  assert.deepEqual(login.content,[])
  const {ticket} = login._meta.crew
  assert.ok(call('crew_connect',{code:fresh}).isError)
  assert.ok(call('crew_mode',{ticket,mode:'oops'}).isError)
  assert.equal(call('crew_mode',{ticket,mode:'ultra'})._meta.crew.mode,'ultra')
  assert.match(prompt('a','hello'),/ultra/)
  call('crew_display',{ticket,dense:true,completed:false})
  const second = pair('b')
  assert.equal(second.mode,'quality')
  assert.deepEqual(second.prefs,{dense:true,completed:false,appearance:'auto',theme:'iris',cats:true,motion:true,autoOpen:true})
  assert.equal(pair('a').mode,'ultra')
  assert.ok(call('crew_snapshot',{ticket}).isError)
})

test('only observed activity is shown, no transcripts or prompts are written', t => {
  const {hook,call,pair,home} = fixture(t)
  const agent = {agent_id:'worker',agent_type:'scanner',model:models.luna,last_assistant_message:'PRIVATE_TEXT'}
  hook('a','SubagentStart',agent)
  const {agents,ticket} = pair('a')
  assert.equal(agents[0].effort,null)
  assert.equal(agents[0].stopped,null)
  assert.deepEqual(pair('b').agents,[])
  hook('a','SubagentStop',agent)
  assert.ok(call('crew_snapshot',{ticket})._meta.crew.agents[0].stopped)
  assert.deepEqual(call('crew_display',{ticket,dense:false,completed:false})._meta.crew.agents,[])
  assert.deepEqual(readdirSync(home),['.crew-chief-codex'])
  for(const name of readdirSync(home,{recursive:true}).filter(n=>n.endsWith('.json')))
    assert.ok(!readFileSync(join(home,name),'utf8').includes('PRIVATE_TEXT'))
})
test('agent role and request metadata join by id, usage counts do not double-count subsets', t => {
  const {hook,pair,home} = fixture(t)
  const worker = {agent_id:'child',agent_type:'default',model:models.sol}
  hook('a','SubagentStart',worker)
  hook('a','PostToolUse',{tool_name:'spawn_agent',
    tool_input:{message:'[crew:scanner] PRIVATE_TASK',model:models.luna,reasoning_effort:'high'},
    tool_response:JSON.stringify({agent_id:'child',nickname:'PRIVATE_TASK'})})
  hook('a','PostModelRequest',{...worker,status:'completed',
    token_usage:{input_tokens:150,cached_input_tokens:50,output_tokens:72,reasoning_output_tokens:20,total_tokens:222}})
  hook('a','PostModelRequest',{token_usage:{input_tokens:10,output_tokens:5}})
  hook('a','PostModelRequest',{status:'failed',error:'PRIVATE_TASK',token_usage:null})
  hook('a','SubagentStop',worker)
  const result=pair('a')
  assert.equal(result.completed,1)
  assert.equal(result.active,0)
  const [a]=result.agents
  assert.equal(a.role,'scanner')
  assert.equal(a.model,models.sol)
  assert.equal(a.requestedModel,models.luna)
  assert.equal(a.requestedEffort,'high')
  assert.equal(a.effort,null)
  assert.equal(a.usage.total,222)
  assert.deepEqual(result.totals,{input:160,cached:50,output:77,reasoning:20,total:237,measured:2,requests:3,failed:1})
  assert.equal(pair('other').totals.total,0)
  for(const name of readdirSync(home,{recursive:true}).filter(n=>n.endsWith('.json')))
    assert.ok(!readFileSync(join(home,name),'utf8').includes('PRIVATE_TASK'))
})

test('theme changes are shared, partial and validated, limits require a live ticket', t => {
  const {pair,call} = fixture(t)
  const {ticket}=pair('first')
  for (const update of [{theme:'lilac'},{motion:false,dense:true},{appearance:'dark',cats:false}])
    assert.ok(call('crew_display',{ticket,...update})._meta.crew)
  for (const bad of [{theme:'blue'},{cats:1},{appearance:'system'}])
    assert.ok(call('crew_display',{ticket,...bad}).isError)
  assert.deepEqual(pair('second').prefs,{theme:'lilac',motion:false,cats:false,appearance:'dark',dense:true,completed:true,autoOpen:true})
  assert.ok(call('crew_limits',{ticket:'invalid',refresh:true}).isError)
  pair('first')
  assert.ok(call('crew_limits',{ticket,refresh:true}).isError)
})
test('open hint is only issued once to a fresh root thread, respecting the global opt-out', t => {
  const {hook,prompt,call,pair} = fixture(t)
  const start = (id,source='startup',extra={}) => hook(id,'SessionStart',{source,...extra})
  for (const source of ['startup','fork']) {
    start(source,source)
    assert.match(prompt(source,'hello'),/call crew_panel once/)
    start(source,source)
    assert.doesNotMatch(prompt(source,'next'),/crew_panel/)
  }
  for (const source of ['resume','clear','compact']) {
    start(source,source)
    assert.doesNotMatch(prompt(source,'hello'),/crew_panel/)
  }
  start('sub','startup',{agent_id:'worker'})
  assert.doesNotMatch(prompt('sub','hello'),/crew_panel/)
  start('manual')
  assert.equal(prompt('manual','crew panel').match(/crew_panel/g).length,1)
  assert.doesNotMatch(prompt('manual','more'),/crew_panel/)
  start('firstMode')
  assert.match(prompt('firstMode','crew saver'),/crew_panel.*saver/)
  const {ticket}=pair('manual')
  call('crew_display',{ticket,autoOpen:false})
  start('off')
  assert.doesNotMatch(prompt('off','hello'),/crew_panel/)
  assert.match(prompt('off','crew panel'),/crew_panel/)
})

test('only host thread metadata can scope automatic access, and every read or write rechecks it',t=>{
  const {request,prompt}=fixture(t)
  const first='12345678-1111-7111-8111-000000000001'
  const second='12345678-1111-7111-8111-000000000002'
  const rpc=(threadId,name,args={})=>request('tools/call',{name,arguments:args,_meta:{threadId}}).result
  assert.equal(rpc(first,'crew_current')._meta.crew,null)
  prompt(first,'crew saver')
  prompt(second,'hello')
  assert.equal(rpc(undefined,'crew_current',{threadId:first})._meta.crew,null)
  const view=rpc(first,'crew_current')
  assert.deepEqual(view.content,[])
  assert.equal(view._meta.crew.mode,'saver')
  const {ticket}=view._meta.crew
  for (const name of ['crew_snapshot','crew_limits','crew_display','crew_mode']) {
    for(const id of [undefined,second]) assert.ok(rpc(id,name,{ticket,mode:'ultra',dense:true}).isError)
  }
  assert.equal(rpc(first,'crew_snapshot',{ticket})._meta.crew.mode,'saver')
  assert.equal(rpc(second,'crew_current')._meta.crew.mode,'quality')
})

test('Bridge is opt-in, rejects foreign tickets, missing metadata and scope overrides', t => {
  const {request,hook,home,pair} = fixture(t)
  const a='12345678-1111-7111-8111-000000000001'
  const b='12345678-1111-7111-8111-000000000002'
  for (const id of [a,b]) hook(id,'UserPromptSubmit',{prompt:'hello',cwd:home})
  const call=(threadId,name,args={})=>request('tools/call',{name,arguments:args,_meta:{threadId}}).result
  const {ticket}=call(a,'crew_current')._meta.crew
  const status={ticket,action:'status'}
  const result=call(a,'crew_bridge',status)
  assert.equal(result._meta.crew.enabled,false)
  assert.deepEqual(result.content,[])
  for (const args of [{cwd:home},{action:'init'},{action:'send',text:' '},{action:'reply',text:'hi',id:'bad'}])
    assert.ok(call(a,'crew_bridge',{...status,...args}).isError)
  for (const t of [b,undefined]) assert.ok(call(t,'crew_bridge',status).isError)
  const manual=pair(a)
  assert.ok(call(b,'crew_bridge',{ticket:manual.ticket,action:'status'}).isError)
})

test('two project panels discover each other and reconnect from subdirectories without codes', t => {
  const {request,hook,home}=fixture(t)
  const a='12345678-1111-7111-8111-000000000001'
  const b='12345678-1111-7111-8111-000000000002'
  const root=realpathSync(home)
  const folder=join(root,'local share')
  mkdirSync(folder)
  const tool=(threadId,name,args={})=>request('tools/call',{name,arguments:args,_meta:{threadId}}).result
  function open(id,device){
    const cwd=join(root,device)
    mkdirSync(join(cwd,'.git'),{recursive:true})
    mkdirSync(join(cwd,'sub'))
    hook(id,'UserPromptSubmit',{prompt:'hi',cwd})
    const {ticket}=tool(id,'crew_current')._meta.crew
    const call=(action,args={})=>{
      const result=tool(id,'crew_bridge',{ticket,action,...args})
      assert.ok(!result.isError,action)
      return result._meta.crew
    }
    assert.equal(call('share',{folder,device}).enabled,false)
    return call
  }
  const left=open(a,'left'), right=open(b,'right')
  const [first]=right('discover').candidates
  const [second]=left('discover').candidates
  assert.equal(first.device,'left')
  assert.equal(second.device,'right')
  right('accept',{key:first.key})
  left('accept',{key:second.key})
  hook(a,'UserPromptSubmit',{prompt:'again',cwd:join(root,'left','sub')})
  assert.equal(left('status').peer,'right')
  const msg=left('send',{text:'Merhaba'})
  assert.equal(right('sync').messages[0].text,'Merhaba')
  const answer=right('reply',{id:msg.id,text:'Aldım'})
  assert.equal(left('sync').messages[0].answer,answer.id)
})
