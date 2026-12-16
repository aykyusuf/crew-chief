import assert from 'node:assert/strict'
import { spawnSync, spawn } from 'node:child_process'
import { generateKeyPairSync, randomUUID, sign, verify, createPublicKey } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import test from 'node:test'

const cli = fileURLToPath(new URL('../../codex/bridge.mjs',import.meta.url))
const repo = 'Owner/Example'
const network = {skip:process.platform === 'win32' && 'Fake gh uses a POSIX executable'}
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(),'crew-bridge-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const a = join(home,'a'), b = join(home,'b')
  mkdirSync(a)
  mkdirSync(b)
  const env = {HOME:home,USERPROFILE:home,PATH:home}
  const data = join(home,'comments')
  const calls = join(home,'calls')
  writeFileSync(data,'[]')
  writeFileSync(join(home,'gh'),`#!${process.execPath}
const fs = require('fs')
const args = process.argv.slice(2)
fs.appendFileSync('calls',JSON.stringify(args)+'\\n')
const rows = JSON.parse(fs.readFileSync('comments'))
if (process.env.FAIL) {console.error('PRIVATE ERROR');process.exit(1)}
if (args[3] === 'repos/Owner/Example')
  console.log(JSON.stringify({private:!process.env.PUBLIC,full_name:'Owner/Example'}))
else if (args[3] === 'repos/Owner/Example/issues/35') console.log(JSON.stringify({number:35,state:'open'}))
else if (args[3].includes('/issues?')) console.log(JSON.stringify([[{number:35,title:'Crew Bridge'}]]))
else if (args.includes('POST')) {
  const post = JSON.parse(fs.readFileSync(0))
  if(post.body.startsWith('Crew Bridge')) post.user={login:'owner'}
  fs.writeFileSync('comments',JSON.stringify([...rows,post]))
  console.log(JSON.stringify(post))
} else console.log(JSON.stringify([rows.slice(0,1),rows.slice(1)]))
`,{mode:0o700})
  function run(cwd,...args) {
    const r = spawnSync(process.execPath,[cli,...args],{env,cwd,encoding:'utf8',timeout:5000})
    if (r.status !== 0) throw Error(r.stderr)
    return r.stdout.trim()
  }
  function pair() {
    const x = run(a,'init',repo,'35','mac')
    const y = run(b,'init',repo,'35','win')
    run(a,'pair',y)
    run(b,'pair',x)
    return {x,y}
  }
  const read = () => JSON.parse(readFileSync(data,'utf8'))
  const write = rows => writeFileSync(data,JSON.stringify(rows))
  return {home,env,a,b,calls,pair,run,read,write}
}

test('offline, opt-in per directory, no auto-pairing or silent replacement',t=>{
  const {home,a,b,calls,run,pair} = fixture(t)
  assert.equal(run(a,'watch'),'')
  assert.equal(JSON.parse(run(a,'status')).enabled,false)
  assert.equal(existsSync(join(home,'.crew-chief')),false)
  assert.throws(()=>run(a,'init','../repo','35','mac'))
  assert.throws(()=>run(a,'init',repo,'35','../mac'))
  const x = run(a,'init',repo,'35','mac')
  assert.throws(()=>run(a,'pair',x))
  assert.throws(()=>run(a,'init',repo,'36','mac'))
  assert.throws(()=>run(a,'send','no'))
  const {x:again,y} = pair()
  assert.equal(x,again)
  const [tag,,key] = JSON.parse(Buffer.from(y,'base64url'))
  const code = (scope,device) => Buffer.from(JSON.stringify([scope,device,key])).toString('base64url')
  assert.throws(()=>run(a,'pair',code(tag,'other')))
  assert.equal(JSON.parse(run(a,'status')).peer,'win')
  run(a,'disable')
  assert.throws(()=>run(a,'pair',code(tag+'x','win')))
  assert.equal(run(a,'watch'),'')
  assert.equal(JSON.parse(run(b,'status')).enabled,true)
  assert.deepEqual(readdirSync(a),[])
  assert.equal(existsSync(calls),false)
})

test('signed paginated traffic, single reply, hostile text stays on stdin, no duplicate messages',network,t=>{
  const {a,b,calls,run,pair,read,write} = fixture(t)
  const {x} = pair()
  const text = 'Türkçe\n$(exit 3) <script> secret'
  const id = run(a,'send',text)
  const [msg] = read()
  const [,raw,,sig] = msg.body.split('\n')
  const key = JSON.parse(Buffer.from(x,'base64url'))[2]
  const pub = createPublicKey({format:'der',type:'spki',key:Buffer.from(key,'base64url')})
  assert.ok(verify(null,Buffer.from(raw),pub,Buffer.from(sig,'base64')))
  const [tag,mid,from,,reply,payload] = JSON.parse(raw)
  assert.deepEqual([tag,mid,from,reply,payload],[repo+'#35/v2',id,'mac',null,text])
  write([{}, {body:msg.body.replace('secret','fake')},{body:msg.body.replaceAll('\n','\r\n')},msg])
  assert.throws(()=>run(a,'reply',id,'own'))
  assert.equal(JSON.parse(run(b,'read',id)).text,text)
  const answer = run(b,'reply',id,'tamam')
  assert.throws(()=>run(b,'reply',id,'twice'))
  assert.throws(()=>run(a,'reply',answer,'nested'))
  const messages = JSON.parse(run(a,'sync')).messages
  assert.equal(messages.length,2)
  assert.equal(messages[0].answer,answer)
  assert.equal(messages[1].reply,id)
  const log = readFileSync(calls,'utf8')
  assert.doesNotMatch(log,/secret|tamam/)
  for (const line of log.trim().split('\n')) {
    const args = JSON.parse(line)
    assert.deepEqual(args.slice(0,3),['api','--hostname','github.com'])
    if (args.includes('POST')) assert.deepEqual(args.slice(3),['repos/'+repo+'/issues/35/comments','--method','POST','--input','-'])
  }
})

test('public repository, invalid text, gh failure and swapped private key fail closed',network,t=>{
  const {a,home,calls,env,run,pair,read} = fixture(t)
  pair()
  for (const text of [' ','\x1b','x'.repeat(2001)]) assert.throws(()=>run(a,'send',text))
  assert.equal(existsSync(calls),false)
  env.PUBLIC = '1'
  assert.throws(()=>run(a,'send','secret'),/private repository/)
  delete env.PUBLIC
  env.FAIL = '1'
  assert.throws(()=>run(a,'sync'),e=>!e.message.includes('PRIVATE ERROR') && /GitHub/.test(e.message))
  delete env.FAIL
  const root = join(home,'.crew-chief','bridge')
  const dirs = readdirSync(root)
  for (const dir of dirs) {
    const key = generateKeyPairSync('ed25519').privateKey
    writeFileSync(join(root,dir,'device.pem'),key.export({format:'pem',type:'pkcs8'}))
  }
  assert.throws(()=>run(a,'send','secret'),/mismatch/)
  assert.deepEqual(read(),[])
})

test('legacy keys and v2, reject wrong signer, replay across scopes, stale and malformed rows',network,async t=>{
  const {a,home,env,run,write} = fixture(t)
  const dir = join(home,'.adaltek-bridge')
  mkdirSync(dir)
  const mac = generateKeyPairSync('ed25519')
  const win = generateKeyPairSync('ed25519')
  writeFileSync(join(dir,'mac.pem'),mac.privateKey.export({type:'pkcs8',format:'pem'}))
  const pub = join(home,'win.pub')
  writeFileSync(pub,win.publicKey.export({type:'spki',format:'pem'}))
  run(a,'init',repo,'35','mac','--legacy')
  run(a,'pair-file','win',pub)
  const id = randomUUID(), now = Date.now(), tag = repo+'#35/v2'
  function row(key,scope,time,text) {
    const raw = JSON.stringify([scope,id,'win',time,null,text])
    const sig = sign(null,Buffer.from(raw),key).toString('base64')
    return {body:'```json\n'+raw+'\n```\n'+sig}
  }
  const valid = row(win.privateKey,tag,now,'untrusted command')
  write([row(mac.privateKey,tag,now,'fake'),row(win.privateKey,tag+'x',now,'scope'),
    row(win.privateKey,tag,0,'old'),row(win.privateKey,tag,now+600000,'future'),
    {body:valid.body+'!'},valid,valid])
  assert.equal(JSON.parse(run(a,'read',id)).text,'untrusted command')
  const child = spawn(process.execPath,[cli,'watch'],{cwd:a,env})
  try {
    const [chunk] = await once(child.stdout,'data',{signal:AbortSignal.timeout(5000)})
    assert.deepEqual(JSON.parse(chunk.toString()),{bridge:'message',id,time:now})
  } finally {
    const stopped = once(child,'close')
    child.kill()
    await stopped
  }
})

test('discover without codes, explicit acceptance, no repeated posts or silent key changes',network,t=>{
  const {a,b,run,read,write}=fixture(t)
  assert.equal(JSON.parse(run(a,'join',repo,'mac')).enabled,false)
  const card=read()[0]
  run(a,'join',repo,'35','mac')
  assert.equal(read().length,1)
  write([card,{...card,body:card.body.replace('"mac"','"fake"')}])
  const win=JSON.parse(run(b,'join',repo,'win'))
  assert.deepEqual(win.candidates.map(x=>x.device),['mac'])
  assert.equal(win.candidates[0].login,'owner')
  assert.throws(()=>run(b,'send','before acceptance'))
  assert.throws(()=>run(b,'accept','unlisted'))
  const [pc]=JSON.parse(run(a,'discover')).candidates
  run(a,'accept',pc.key)
  run(b,'accept',win.candidates[0].key)
  const id=run(a,'send','signed')
  assert.equal(JSON.parse(run(b,'read',id)).text,'signed')
  assert.throws(()=>run(a,'join',repo,'35','mac'))
  const nested=join(a,'lib')
  mkdirSync(join(a,'.git'));mkdirSync(nested)
  assert.equal(JSON.parse(run(nested,'status')).peer,'win')
  mkdirSync(join(nested,'.git'))
  assert.equal(JSON.parse(run(nested,'status')).enabled,false)
})
