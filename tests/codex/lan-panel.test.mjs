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
import { setTimeout as sleep } from 'node:timers/promises'

test('Codex MCP and Claude watch exchange LAN messages and remember the selected peer after restart', {timeout:35000}, async t=>{
  const dir=fileURLToPath(new URL('../../codex/', import.meta.url))
  const root=mkdtempSync(join(realpathSync.native(tmpdir()),'crew-panel-lan-'))
  const a=join(root,'first'), b=join(root,'second')
  mkdirSync(a);mkdirSync(b)
  const env={HOME:root,USERPROFILE:root,CREW_BRIDGE_LAN_IPV4:'127.0.0.1'}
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
  const cmd=(...args)=>execFileSync(process.execPath,[join(dir,'bridge.mjs'),...args],{cwd:b,env,encoding:'utf8'}).trim()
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
  const first=await server()
  const own=await first.rpc('lan',{device:'panel'})
  const other=JSON.parse(cmd('lan','monitor'))
  const target=other.candidates.find(c=>c.fingerprint===own.fingerprint)
  assert.ok(target)
  const monitor=start(b,'bridge.mjs','watch')
  const events=createInterface({input:monitor.stdout})[Symbol.asyncIterator]()
  const pc=(await first.rpc('discover')).candidates.find(c=>c.fingerprint===other.fingerprint)
  assert.ok(pc)
  await first.rpc('accept',{key:pc.key})
  cmd('accept',target.key)
  await first.close()
  const reopened=await server()
  assert.equal((await reopened.rpc('status')).peerFingerprint,other.fingerprint)
  const sent=await reopened.rpc('send',{text:'Merhaba'})
  const notice=JSON.parse((await events.next()).value)
  assert.equal(notice.id,sent.id)
  assert(!('text' in notice))
  assert.equal(JSON.parse(cmd('read',sent.id)).text,'Merhaba')
  const reply=cmd('reply',sent.id,'Aldım')
  for(let i=0;i<6;i++){
    const state=await reopened.rpc('sync')
    if(state.messages.some(m=>m.id===reply)) break
    await sleep(600)
  }
  assert.equal((await reopened.rpc('sync')).messages.find(m=>m.id===sent.id).answer,reply)
  assert.equal((await reopened.rpc('disable')).enabled,false)
  assert.equal((await reopened.rpc('status')).transport,null)
  await reopened.close()
})
