import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtempSync, realpathSync, mkdirSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'

test('Automatic MCP binds to host origin and restores only the consenting thread', {timeout:35000}, async t=>{
  const dir=fileURLToPath(new URL('../../codex/', import.meta.url))
  const root=mkdtempSync(join(realpathSync.native(tmpdir()),'crew-panel-lan-'))
  const a=join(root,'first'), b=join(root,'second')
  mkdirSync(a);mkdirSync(b)
  const env={PATH:process.env.PATH,HOME:root,USERPROFILE:root,CREW_BRIDGE_LAN_IPV4:'127.0.0.1'}
  const id=randomUUID()
  const children=new Set()
  t.after(async()=>{
    for(const child of children) if(child.exitCode===null && !child.killed) {
      const done=once(child,'close')
      child.kill()
      await done
    }
    rmSync(root,{recursive:true,force:true})
  })
  const cmd=(...args)=>execFileSync(process.execPath,[join(dir,'bridge-auto.mjs'),...args],{cwd:b,env:{...env,CREW_BRIDGE_AGENT:'claude',CREW_BRIDGE_SESSION:'other'},encoding:'utf8'}).trim()
  function start(cwd,name,...args){
    const child=spawn(process.execPath,[join(dir,name),...args],{cwd,env,stdio:['pipe','pipe','inherit']})
    children.add(child)
    child.once('close',()=>children.delete(child))
    return child
  }
  execFileSync(process.execPath,[join(dir,'hook.mjs')],{cwd:a,env,input:JSON.stringify({cwd:a,session_id:id,hook_event_name:'UserPromptSubmit',prompt:'test'})})
  let serial=0
  async function server(){
    const proc=start(dir,'server.mjs')
    const output=createInterface({input:proc.stdout})[Symbol.asyncIterator]()
    async function call(name,args){
      proc.stdin.write(JSON.stringify({id:++serial,method:'tools/call',params:{name,arguments:args,_meta:{threadId:id}}})+'\n')
      const r=JSON.parse((await output.next()).value)
      assert.equal(r.id,serial)
      assert(!r.result.isError,JSON.stringify(r))
      return r.result._meta.crew
    }
    const {ticket}=await call('crew_current',{})
    return {rpc:(action,args={})=>call('crew_bridge',{ticket,action,...args}),async close(){
      const end=once(proc,'exit');proc.stdin.end();assert.equal((await end)[0],0)
    }}
  }
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,env})
  for(const cwd of [a,b]){
    git(cwd,'init','-q','-b',cwd===a?'dev':'qa')
    git(cwd,'remote','add','origin',cwd===a?'git@github.com:Org/Work.git':'https://github.com/org/work')
  }
  const first=await server()
  assert.equal((await first.rpc('status')).auto.started,false)
  const own=(await first.rpc('autoStart')).auto
  assert.equal(own.offline,false)
  assert.equal(own.project,'github.com/org/work')
  const context=session_id=>JSON.parse(execFileSync(process.execPath,[join(dir,'bridge-session.mjs')],{
    cwd:b,env,input:JSON.stringify({session_id,cwd:b}),encoding:'utf8'
  })).hookSpecificOutput.additionalContext
  assert.match(context('other'),/after consent/)
  env.CLAUDE_CODE_SESSION_ID='other'
  const monitor=start(b,'bridge.mjs','monitor')
  const events=createInterface({input:monitor.stdout})[Symbol.asyncIterator]()
  const other=JSON.parse(cmd('start'))
  assert.match(context('other'),/is enabled/)
  assert.match(context('separate'),/after consent/)
  const pc=JSON.parse(cmd('sync')).peers.find(p=>p.key===own.key)
  assert.equal(pc.branch,'dev')
  cmd('accept',pc.key)
  await first.rpc('autoAccept',{key:other.key})
  assert(JSON.parse(cmd('sync')).peers.find(p=>p.key===own.key).paired)
  await first.close()
  git(a,'symbolic-ref','HEAD','refs/heads/reopened')
  const next=await server()
  const state=(await next.rpc('status')).auto
  assert.equal(state.key,own.key)
  assert.equal(state.branch,'reopened')
  assert(state.peers.find(p=>p.key===other.key).paired)
  cmd('send',own.key,'query')
  const incoming=(await next.rpc('autoSync')).auto.messages.find(m=>m.text==='query')
  assert.equal(incoming.peerKey,other.key)
  const reply=await next.rpc('autoReply',{key:other.key,id:incoming.id,text:'answer'})
  assert(JSON.parse(cmd('sync')).messages.some(m=>m.reply===incoming.id&&m.text==='answer'))
  const event=JSON.parse((await events.next()).value)
  assert.deepEqual(event,{bridge:'reply',id:reply.auto.id,time:event.time,mode:'auto'})
  git(b,'remote','set-url','origin','https://github.com/different/work')
  assert.equal(JSON.parse(cmd('status')).started,false)
  assert.deepEqual(JSON.parse(cmd('start')).peers,[])
  assert.equal((await next.rpc('autoStop')).auto.started,false)
  await next.close()
  // Missing interface must be visible even after a panel refresh.
  env.CREW_BRIDGE_LAN_IPV4='192.0.2.1'
  const unavailable=await server()
  assert.equal((await unavailable.rpc('autoStart')).auto.offline,true)
  assert.equal((await unavailable.rpc('status')).auto.offline,true)
  await unavailable.rpc('autoStop')
  await unavailable.close()
})
