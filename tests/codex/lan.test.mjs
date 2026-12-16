import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { lanBridge, lanListen } from '../../codex/bridge-lan.mjs'

// No test traffic should leave this machine, even if the developer has a live LAN bridge.
process.env.CREW_BRIDGE_LAN_IPV4 = '127.0.0.1'
const url = new URL('../../codex/bridge-lan.mjs',import.meta.url).href
const json = path => JSON.parse(readFileSync(path,'utf8'))
const state = dir => join(dir,readdirSync(dir).find(name => name.startsWith('lan-') && !name.endsWith('.json')))
function setup(t) {
  const root = mkdtempSync(join(tmpdir(),'crew-lan-'))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const a = join(root,'a'), b = join(root,'b')
  const mac = (action,args) => lanBridge(a,action,args)
  const win = (action,args) => lanBridge(b,action,args)
  return {a,b,mac,win}
}

async function watch(t, dir) {
  const child = spawn(process.execPath,['--input-type=module','-e',
    `import { lanListen } from ${JSON.stringify(url)}
     const close = await lanListen(process.argv[1])
     process.once('disconnect',close)
     process.send('ready')`,dir],{stdio:['ignore','ignore','inherit','ipc']})
  t.after(() => { if (child.connected) child.disconnect() })
  const ready = await Promise.race([once(child,'message'),once(child,'exit')])
  assert.equal(ready[0],'ready')
  return async () => {
    child.disconnect()
    await once(child,'exit')
  }
}

test('LAN requires explicit opt-in and an isolated project',async t => {
  const {a,mac} = setup(t)
  assert.equal(await mac('status'),null)
  assert.equal(await mac('discover'),null)
  ;(await lanListen(a))()
  await assert.rejects(mac('lan',{device:'Mac'}),/lowercase/)
  mkdirSync(a)
  writeFileSync(join(a,'folder-config.json'),'{}')
  await assert.rejects(mac('lan',{device:'mac'}),/another bridge/)
})

test('separate process discovery, mutual pinning, offline queue, encrypted posts and replies', {timeout:25000},async t => {
  const {a,b,mac,win} = setup(t)
  const first = await mac('lan',{device:'mac'})
  assert.equal(first.offline,false)
  const stop = await watch(t,a)
  const second = await win('lan',{device:'win'})
  const remote = second.candidates.find(c => c.fingerprint === first.fingerprint)
  assert.equal(remote.device,'mac')
  assert.equal((await mac('status')).enabled,false)
  assert.deepEqual((await mac('status')).candidates,[])
  await assert.rejects(mac('send',{text:'before approval'}),/not paired/)

  const path = join(state(b),'cards.json')
  const cards = json(path)
  writeFileSync(path,JSON.stringify(cards).replace('"mac"','"edited"'))
  await assert.rejects(win('accept',remote),/recently discovered/)
  writeFileSync(path,JSON.stringify(cards))
  assert.equal((await win('accept',remote)).peerFingerprint,first.fingerprint)
  const message = 'Yalnızca seçilen cihaza\n🔒'
  const sent = await win('send',{text:message})
  assert.equal(sent.pending,1)
  assert.equal(readdirSync(state(a)).some(f => f.endsWith('.msg')),false)
  await stop()

  const peer = (await mac('discover')).candidates.find(c => c.fingerprint === second.fingerprint)
  assert.equal((await mac('accept',peer)).peer,'win')
  const offline = await mac('send',{text:'queued while offline'})
  assert.equal(offline.pending,1)
  await assert.rejects(mac('reply',{id:offline.id,text:'own'}),/unanswered incoming/)
  await assert.rejects(mac('send',{text:'x'.repeat(2001)}),/2000 characters/)

  const close = await watch(t,b)
  const both = await mac('sync')
  assert.equal(both.pending,0)
  assert.equal(both.messages.length,2)
  assert.equal((await mac('read',{id:sent.id})).messages[0].text,message)
  assert.equal((await win('read',{id:offline.id})).messages[0].text,'queued while offline')
  const answer = await mac('reply',{id:sent.id,text:'Aldım'})
  assert.equal((await win('read',{id:sent.id})).messages[0].answer,answer.id)
  await assert.rejects(mac('reply',{id:sent.id,text:'again'}),/unanswered incoming/)
  await close()

  const file = join(state(a),sent.id + '.msg')
  const data = json(file)
  const encrypted = Buffer.from(data.packet,'base64')
  assert.equal(encrypted.includes(message),false)
  encrypted[20] ^= 1
  writeFileSync(file,JSON.stringify({...data,packet:encrypted.toString('base64')}))
  await assert.rejects(mac('read',{id:sent.id}),/Message not found/)
  const archive = state(a)
  const disabled = await mac('disable')
  assert.equal(disabled.transport,null)
  assert.equal(await mac('status'),null)
  assert.ok(readdirSync(archive).some(name => name.startsWith('disabled-')))
  assert.ok(readdirSync(archive).includes(offline.id + '.msg'))
})

const profile = (device,scope = 'a'.repeat(64)) => ({
  device,scope,session:'session-' + device,branch:'test/' + device,
  agent:device === 'mac' ? 'codex' : 'claude',localOnly:true,
})
test('scoped signed sessions, mutual approval, targeted relay queue and encrypted ACK',async t => {
  const {a,b,mac,win} = setup(t)
  const third = (action,args) => lanBridge(join(a,'third'),action,args)
  const other = (action,args) => lanBridge(join(b,'other'),action,args)
  const m = await mac('lan',profile('mac'))
  const w = await win('lan',profile('win'))
  const c = await third('lan',profile('third'))
  await other('lan',profile('other','b'.repeat(64)))
  await assert.rejects(mac('lan',profile('mac','c'.repeat(64))),/already/)
  await assert.rejects(mac('lan',{device:'mac'}),/already/)
  await assert.rejects(mac('import',{card:await other('card'),pin:true}))
  const bad = await win('card')
  bad[0][11] = 'spoof'
  await assert.rejects(mac('import',{card:bad,pin:true}))
  assert.deepEqual((await mac('status')).peers,[])

  const guest = await win('card',{public:true})
  assert.equal(guest[0][11],null)
  const imported = (await mac('import',{card:guest})).peers[0]
  assert.equal(imported.online,false)
  assert.equal(imported.agent,'claude')
  assert.equal(imported.pinned,false)
  assert.equal(imported.paired,false)
  await assert.rejects(mac('send',{key:w.key,text:'unapproved',localOnly:true}),/not paired/)
  await mac('accept',{key:w.key})
  const sent = await mac('send',{key:w.key,text:'private',localOnly:true})
  assert.equal(sent.pending,1)
  assert.deepEqual(await mac('outbox'),[])
  for (const remote of [win,third]) {
    await remote('import',{card:await mac('card'),pin:true})
    await mac('import',{card:await remote('card'),pin:true})
  }
  assert.equal((await mac('status')).peers.filter(p => p.paired).length,2)
  const [packet] = await mac('outbox')
  assert.equal(packet.to,w.key)
  assert.equal(packet.id,sent.id)
  assert.equal(Buffer.from(packet.packet,'base64').includes('private'),false)
  await assert.rejects(third('receive',packet))
  await assert.rejects(third('receive',{...packet,to:c.key}))
  await assert.rejects(win('receive',{...packet,packet:packet.packet.slice(4)}))
  const ack = await win('receive',packet)
  await win('receive',packet)
  assert.equal((await win('status')).messages.length,1)
  await assert.rejects(mac('receive',{...ack,from:c.key}))
  assert.equal((await mac('status')).pending,1)
  assert.equal(await mac('receive',ack),null)
  assert.equal((await mac('status')).pending,0)
  assert.equal((await win('read',{id:sent.id})).messages[0].peerKey,m.key)
  const reply = await win('reply',{id:sent.id,text:'ok',localOnly:true})
  await mac('receive',(await win('outbox'))[0])
  assert.equal((await mac('read',{id:sent.id})).messages[0].answer,reply.id)
  assert.equal((await third('status')).messages.length,0)
})

test('scoped LAN discovery is project-specific and resumes a queued message', {timeout:15000},async t => {
  const {a,b,mac,win} = setup(t)
  const m = await mac('lan',profile('mac'))
  const w = await win('lan',profile('win'))
  const stop = await watch(t,a)
  const remote = (await win('discover')).peers.find(p => p.key === m.key)
  assert.equal(remote.online,true)
  assert.equal(remote.branch,'test/mac')
  assert.equal(remote.session,'session-mac')
  assert.equal(remote.agent,'codex')
  const other = await lanBridge(join(b,'other'),'lan',{...profile('other','b'.repeat(64)),localOnly:false})
  assert.deepEqual(other.peers,[])
  await win('accept',{key:m.key})
  const sent = await win('send',{key:m.key,text:'offline',localOnly:true})
  assert.equal(sent.pending,1)
  await mac('accept',{key:w.key})
  const updated = await mac('lan',{...profile('mac'),branch:'feature/updated'})
  assert.equal(updated.key,m.key)
  const result = await win('sync')
  assert.equal(result.peers.find(p => p.key === m.key).branch,'feature/updated')
  assert.equal(result.pending,0)
  assert.equal((await mac('read',{id:sent.id})).messages[0].text,'offline')
  await stop()
})

test('offline relays cannot forge LAN presence and untrusted cards expire after one week',async t => {
  const {mac,win} = setup(t)
  await mac('lan',profile('mac'))
  const w = await win('lan',profile('win'))
  const card = await win('card',{public:true})
  const now = Date.now()
  const clock = t.mock.method(Date,'now',() => now+6*86400000)
  const result = await mac('import',{card})
  assert.equal(result.peers[0].online,false)
  assert.equal(result.peers[0].lastSeen,card[0][5])
  clock.mock.mockImplementation(() => now+8*86400000)
  await assert.rejects(mac('import',{card}),/Stale/)
  assert.deepEqual((await mac('status')).peers,[])
  await assert.rejects(mac('accept',{key:w.key}),/discovered/)
  await assert.rejects(mac('discover',{active:()=>false}),/disabled/)
})
