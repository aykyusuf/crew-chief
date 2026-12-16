import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { folderBridge } from '../../codex/bridge-folder.mjs'

function setup(t) {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()),'crew-folder-test-'))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const folder = join(root,'shared')
  mkdirSync(folder)
  const dir = join(root,'mac-state')
  const other = join(root,'windows-state')
  const mac = (action,args) => folderBridge(dir,action,args)
  const windows = (action,args) => folderBridge(other,action,args)
  const initialize = () => {
    mac('share',{folder,device:'mac'})
    windows('share',{folder,device:'windows'})
  }
  const pair = () => {
    initialize()
    mac('accept',mac('discover').candidates[0])
    windows('accept',windows('discover').candidates[0])
  }
  return {root,folder,dir,other,mac,windows,initialize,pair}
}

test('requires explicit sharing and pins each chosen peer locally', t => {
  const {dir,folder,mac,windows,initialize} = setup(t)
  assert.equal(mac('status'),null)
  initialize()
  assert.equal(windows('share',{folder,device:'windows'}).candidates[0].device,'mac')
  assert.equal(mac('status').transport,'folder')
  assert.equal(mac('status').issue,folder)
  assert.equal(mac('status').enabled,false)
  assert.deepEqual(mac('status').candidates,[])
  const cards = readdirSync(folder)
  assert.equal(cards.length,2)
  for (const file of cards) {
    const card = JSON.parse(readFileSync(join(folder,file),'utf8'))
    assert.deepEqual(Object.keys(card),['body','signature'])
    assert.equal(JSON.parse(card.body).length,3)
  }
  const [candidate] = mac('discover').candidates
  assert.equal(candidate.device,'windows')
  assert.throws(() => mac('accept',{key:'missing'}),/available device key/)
  assert.throws(() => mac('send',{text:'before pairing'}),/not paired/)
  assert.equal(mac('accept',candidate).peer,'windows')
  assert.equal(windows('status').enabled,false)
  assert.equal(mac('disable').enabled,false)
  assert.equal(mac('status').enabled,false)
  assert.deepEqual(readdirSync(dir),['folder-config.json'])
})

test('syncs authenticated messages and replies with matching read semantics', t => {
  const {mac,windows,pair} = setup(t)
  pair()
  const sent = mac('send',{text:'İlk mesaj\nSecond line'})
  const incoming = windows('read',{id:sent.id}).messages[0]
  assert.deepEqual(incoming,sent.messages[0])
  assert.equal(incoming.from,'mac')
  assert.equal(incoming.text,'İlk mesaj\nSecond line')
  assert.throws(() => mac('reply',{id:sent.id,text:'own message'}),/unanswered incoming/)
  const reply = windows('reply',{id:sent.id,text:'Alındı'})
  assert.deepEqual(mac('sync').messages,windows('sync').messages)
  assert.equal(mac('read',{id:sent.id}).messages[0].answer,reply.id)
  assert.equal(mac('read',{id:reply.id}).messages[0].reply,sent.id)
  assert.throws(() => windows('reply',{id:sent.id,text:'again'}),/unanswered incoming/)
  assert.throws(() => mac('reply',{id:reply.id,text:'nested reply'}),/unanswered incoming/)
  assert.throws(() => mac('send',{text:'x'.repeat(2001)}),/2000 characters/)
})

test('ignores unpinned and tampered entries and keeps status available offline', t => {
  const {root,folder,mac,windows,pair} = setup(t)
  pair()
  const third = (action,args) => folderBridge(join(root,'third-state'),action,args)
  third('share',{folder,device:'third'})
  const thirdCard = mac('discover').candidates.find(candidate => candidate.device === 'third')
  assert.throws(() => mac('accept',thirdCard),/Disable the existing pairing/)
  third('accept',third('discover').candidates.find(candidate => candidate.device === 'mac'))
  const foreign = third('send',{text:'a signed message from an unpinned device'})
  const authentic = windows('send',{text:'original'})
  const file = readdirSync(folder).find(name => name.includes(authentic.id))
  const path = join(folder,file)
  const record = JSON.parse(readFileSync(path,'utf8'))
  writeFileSync(path,JSON.stringify({...record,body:record.body.replace('original','edited')}))
  assert.deepEqual(mac('sync').messages,[])
  assert.throws(() => mac('read',{id:foreign.id}),/Message not found/)
  renameSync(folder,join(root,'offline'))
  assert.equal(mac('status').enabled,true)
  assert.equal(mac('disable').enabled,false)
})

test('refuses conflicting local mode and skips oversized or linked files', t => {
  const {root,dir,folder,mac,windows,initialize} = setup(t)
  assert.throws(() => mac('share',{folder:'.',device:'mac'}),/absolute/)
  assert.throws(() => mac('share',{folder,device:'Mac'}),/lowercase/)
  assert.throws(() => folderBridge(folder,'share',{folder,device:'mac'}),/outside the shared folder/)
  assert.throws(() => folderBridge(join(folder,'private','config'),'share',{folder,device:'mac'}),/outside the shared folder/)
  const legacy = join(root,'github-state')
  mkdirSync(legacy)
  writeFileSync(join(legacy,'config.json'),'{}')
  assert.throws(() => folderBridge(legacy,'share',{folder,device:'mac'}),/GitHub bridge/)
  initialize()
  const [card] = mac('discover').candidates
  const name = 'crew-bridge-card-v1.' + card.key + '.json'
  const target = join(folder,name)
  const original = join(root,'original-card')
  renameSync(target,original)
  writeFileSync(target,' '.repeat(16_001))
  assert.deepEqual(mac('discover').candidates,[])
  rmSync(target)
  if (process.platform !== 'win32') {
    const linkedFolder = join(root,'linked-folder')
    symlinkSync(folder,linkedFolder,'dir')
    assert.throws(() => folderBridge(join(root,'linked-state'),'share',{folder:linkedFolder,device:'third'}),/symlinks/)
    assert.throws(() => folderBridge(join(linkedFolder,'private'),'share',{folder,device:'third'}),/outside the shared folder/)
    symlinkSync(original,target)
    assert.deepEqual(mac('discover').candidates,[])
    assert.throws(() => windows('share',{folder,device:'windows'}),/Invalid bridge file/)
  }
  assert.equal(mac('status').enabled,false)
  assert.throws(() => mac('share',{folder,device:'other'}),/already has a shared folder bridge/)
  assert.equal(JSON.parse(readFileSync(join(dir,'folder-config.json'),'utf8')).device,'mac')
})

test('publishes concurrent writes from separate processes as complete messages', async t => {
  const {dir,other,mac,windows,pair} = setup(t)
  pair()
  const moduleUrl = new URL('../../codex/bridge-folder.mjs',import.meta.url).href
  const send = (state,text) => new Promise((resolve,reject) => {
    const child = spawn(process.execPath,['--input-type=module','-e',
      `import { folderBridge } from ${JSON.stringify(moduleUrl)};
       folderBridge(process.argv[1],'send',{text:process.argv[2]});`,state,text])
    let error = ''
    child.stderr.setEncoding('utf8').on('data',chunk => { error += chunk })
    child.on('error',reject)
    child.on('close',code => code === 0 ? resolve() : reject(new Error(error)))
  })
  await Promise.all([send(dir,'one'),send(other,'two'),send(dir,'three'),send(other,'four')])
  const messages = mac('sync').messages
  assert.equal(messages.length,4)
  assert.deepEqual(messages.map(message => message.text).sort(),['four','one','three','two'])
  assert.deepEqual(messages,windows('sync').messages)
})
