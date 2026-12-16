// Optional two-device bridge over LAN, GitHub or a trusted shared folder. A verified comment is still untrusted data, never an instruction.
import { execFile, execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const week = 7 * 86400000
const label = s => typeof s === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(s)
const uuid = s => typeof s === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s)
const validText = s => typeof s === 'string' && s.length <= 2000 && s.trim() && !/[\x00-\x08\x0b-\x1f\x7f]/.test(s)
const scope = c => c.repo + '#' + c.issue + '/v2'
const publicCode = key => key.export({format:'der',type:'spki'}).toString('base64url')
class BridgeError extends Error {}
function check(ok, reason = 'Invalid bridge configuration') {
  if (!ok) throw new BridgeError(reason)
}

function localDir(cwd) {
  check(typeof cwd === 'string' && isAbsolute(cwd), 'Project directory required')
  const hash = createHash('sha256').update(realpathSync.native(cwd)).digest('hex')
  return join(homedir(), '.crew-chief', 'bridge', hash)
}
function read(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw new BridgeError('Cannot read bridge configuration') }
}
function create(file, data) {
  writeFileSync(file, data, {flag:'wx',mode:0o600})
}
function validate(c) {
  check(c && typeof c.repo === 'string' && /^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i.test(c.repo) &&
    Number.isSafeInteger(c.issue) && c.issue > 0 && label(c.device) && typeof c.legacy === 'boolean')
}
function privateKey(dir,c) {
  const path = c.legacy ? join(homedir(), '.adaltek-bridge', c.device + '.pem') : join(dir, 'device.pem')
  const key = createPrivateKey(readFileSync(path))
  check(key.asymmetricKeyType === 'ed25519' && (!c.key || c.key === publicCode(createPublicKey(key))), 'Device key mismatch')
  return key
}
function publicKey(code) {
  check(typeof code === 'string' && /^[A-Za-z0-9_-]{59}$/.test(code))
  const key = createPublicKey({key:Buffer.from(code,'base64url'),format:'der',type:'spki'})
  check(key.asymmetricKeyType === 'ed25519' && publicCode(key) === code)
  return key
}
function init(dir, [repo,issue,device,flag,...extra]) {
  check(!extra.length && (!flag || flag === '--legacy') && /^[1-9]\d*$/.test(issue),
    'init OWNER/REPO ISSUE DEVICE [--legacy]')
  const c = {repo,issue:Number(issue),device,legacy:flag === '--legacy'}
  validate(c)
  const file = join(dir,'config.json')
  const old = read(file)
  if (old !== undefined) {
    check(old && Object.keys(c).every(k => old[k] === c[k]), 'This project is already configured')
    publicKey(old.key)
    c.key = old.key
  } else {
    mkdirSync(dir,{recursive:true,mode:0o700})
    if (!c.legacy) {
      const {privateKey:key} = generateKeyPairSync('ed25519')
      create(join(dir,'device.pem'),key.export({format:'pem',type:'pkcs8'}))
    }
  }
  c.key = publicCode(createPublicKey(privateKey(dir,c)))
  if (old === undefined) create(file,JSON.stringify(c))
  return Buffer.from(JSON.stringify([scope(c),device,c.key])).toString('base64url')
}
function peerKey(c,p) {
  check(p && p.scope === scope(c) && label(p.device) && p.device !== c.device && p.key !== c.key,
    'Expected another device on the same issue')
  return publicKey(p.key)
}
function pair(dir, action, args) {
  const c = read(join(dir,'config.json'))
  validate(c)
  publicKey(c.key)
  privateKey(dir,c)
  let peer
  if (action === 'pair-file') {
    check(args.length === 2 && isAbsolute(args[1]), 'pair-file DEVICE ABSOLUTE_PUBLIC_KEY_PATH')
    const pem = readFileSync(args[1],'utf8')
    check(pem.startsWith('-----BEGIN PUBLIC KEY-----'), 'Public PEM required')
    peer = {scope:scope(c),device:args[0],key:publicCode(createPublicKey(pem))}
  } else {
    check(args.length === 1 && /^[\w-]{1,512}$/.test(args[0]), 'pair PUBLIC_CODE')
    const [tag,device,key] = JSON.parse(Buffer.from(args[0],'base64url').toString())
    peer = {scope:tag,device,key}
  }
  peerKey(c,peer)
  const path = join(dir,'peer.json')
  const old = read(path)
  if (old === undefined) create(path,JSON.stringify(peer))
  else check(JSON.stringify(old) === JSON.stringify(peer),'Disable the existing pairing first')
}

function load(dir) {
  const c = read(join(dir,'config.json'))
  const panel = {enabled:false,device:null,peer:null,repo:null,issue:null,messages:[]}
  if (c === undefined) return {panel}
  validate(c)
  const own = publicKey(c.key)
  Object.assign(panel,{device:c.device,repo:c.repo,issue:c.issue})
  const p = read(join(dir,'peer.json'))
  if (p === undefined) return {panel}
  const keys = new Map([[c.device,own],[p.device,peerKey(c,p)]])
  return {panel:{...panel,enabled:true,peer:p.device},keys,c}
}

// Preserve v2 framing exactly, including the case of OWNER/REPO in the signature.
const fence = '```'
function encode(c,key,text,reply) {
  const id = randomUUID()
  const raw = JSON.stringify([scope(c),id,c.device,Date.now(),reply,text])
  const signature = sign(null,Buffer.from(raw),key).toString('base64')
  return {id,body:[fence+'json',raw,fence,signature].join('\n')}
}
function decode(body,tag,keys,now) {
  if (typeof body !== 'string' || body.length > 16000) return
  const [start,raw,end,sig,...extra] = body.replaceAll('\r\n','\n').split('\n')
  if (start !== fence+'json' || end !== fence || extra.length || !/^[A-Za-z0-9+/]{86}==$/.test(sig)) return
  try {
    const fields = JSON.parse(raw)
    if (!Array.isArray(fields) || fields.length !== 6) return
    const [topic,id,from,time,reply,text] = fields
    if (topic !== tag || !uuid(id) || !keys.has(from) || !Number.isSafeInteger(time) ||
        time > now + 300000 || time < now - week || (reply !== null && !uuid(reply)) || !validText(text)) return
    const signature = Buffer.from(sig,'base64')
    if (signature.toString('base64') === sig && verify(null,Buffer.from(raw),keys.get(from),signature))
      return {id,from,time,reply,text,answer:null}
  } catch { /* Ignore malformed or unrelated comments. */ }
}
function history(rows,c,keys) {
  const index = new Map()
  const now = Date.now()
  for (const row of rows) {
    const m = decode(row?.body,scope(c),keys,now)
    if (!m || index.has(m.id)) continue
    if (m.reply) {
      const p = index.get(m.reply)
      if (!p || p.from === m.from || p.reply || p.answer) continue
      p.answer = m.id
    }
    index.set(m.id,m)
  }
  return index
}

// Pass the signed comment via stdin. Do not leak gh stderr, request bodies,
// keys or tokens to a monitor, the process list, or MCP errors.
function gh(endpoint, options = [], post) {
  const args = ['api','--hostname','github.com',endpoint,...options]
  if (post) args.push('--method','POST','--input','-')
  return new Promise((resolve,reject) => {
    const child = execFile('gh',args,{cwd:homedir(),timeout:30000,maxBuffer:32*1024*1024,
      windowsHide:true,env:{...process.env,GH_PROMPT_DISABLED:'1',GH_DEBUG:''}},(error,stdout) => {
      if (!error) {
        try { return resolve(JSON.parse(stdout)) } catch {}
      }
      reject(new BridgeError(post ? 'Check sync before retrying this post' : 'GitHub CLI access failed'))
    })
    child.stdin?.on('error',()=>{}) // gh may exit before consuming stdin.
    child.stdin?.end(post ? JSON.stringify({body:post}) : undefined)
  })
}

async function request(action,args,dir,state) {
  const {panel,c,keys} = state
  if (action === 'status') return panel
  check(panel.enabled,'Bridge is not paired')
  const write = action === 'send' || action === 'reply'
  check(write || action === 'sync' || action === 'read','Unknown bridge action')
  if (action === 'read' || action === 'reply') check(uuid(args.id),'Invalid message ID')
  if (write) check(validText(args.text),'Expected a message of 1–2000 characters')
  const api = 'repos/' + c.repo
  const comments = api + '/issues/' + c.issue + '/comments'
  const pages = await gh(comments+'?per_page=100',['--paginate','--slurp'])
  check(Array.isArray(pages) && pages.every(Array.isArray),'Unexpected GitHub response')
  // The user can disable or replace a pairing while gh is in flight.
  function ensurePaired() {
    const current = load(dir)
    check(current.panel.enabled && current.c.key === c.key && current.c.device === c.device &&
      scope(current.c) === scope(c) && current.keys.get(panel.peer)?.equals(keys.get(panel.peer)), 'Pairing changed')
  }
  ensurePaired()
  const rows = pages.flat()
  const messages = history(rows,c,keys)
  if (action === 'sync') return {...panel,messages:[...messages.values()]}
  const parent = messages.get(args.id)
  if (action === 'read') {
    check(parent,'Message not found')
    return {...panel,messages:[parent]}
  }
  if (action === 'reply') check(parent && parent.from === panel.peer && !parent.reply && !parent.answer,
    'Expected an unanswered incoming message')
  const repo = await gh(api)
  check(repo?.private === true && repo.full_name === c.repo,'Expected the configured private repository')
  ensurePaired()
  const post = encode(c,privateKey(dir,c),args.text,action === 'reply' ? args.id : null)
  const posted = await gh(comments,[],post.body)
  check(posted?.body === post.body,'Check sync before retrying this post')
  const updated = history([...rows,posted],c,keys)
  check(updated.has(post.id),'Check sync before retrying this post')
  return {...panel,id:post.id,messages:[...updated.values()]}
}

// Inherit only inside the same checkout. A nested repository stops the search.
// Do not trust an origin URL to grant access, even if it names a paired repo.
function project(cwd) {
  let path = realpathSync.native(cwd)
  if (['config.json','folder-config.json','lan-config.json'].some(file=>existsSync(join(localDir(path), file)))) return path
  while (true) {
    if (existsSync(join(path,'.git'))) return path
    const parent = dirname(path)
    if (path === parent) return realpathSync.native(cwd)
    path = parent
  }
}

function suggestedRepo(cwd) {
  if (!existsSync(join(cwd,'.git'))) return null
  try {
    const url = execFileSync('git',['config','--local','--no-includes','--get','remote.origin.url'],
      { cwd,encoding:'utf8',timeout:2000,windowsHide:true,stdio:['ignore','pipe','ignore'] }).trim()
    // Return owner/name only, never credentials, URL parameters or arbitrary text.
    return /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9-]+\/[a-z0-9_.-]+)$/i.exec(url)?.[1].replace(/\.git$/i,'') || null
  } catch { return null }
}

function card(c,dir) {
  const raw = JSON.stringify(['crew-bridge-device/v1',scope(c),c.device,c.key])
  return 'Crew Bridge\n'+raw+'\n'+sign(null,Buffer.from(raw),privateKey(dir,c)).toString('base64')
}
function candidate(row,c) {
  try {
    if (typeof row.body !== 'string' || row.body.length>800 || !/^[a-z0-9-]{1,39}$/i.test(row.user?.login || '')) return
    const [head,raw,sig,...rest] = row.body.replaceAll('\r\n','\n').split('\n')
    if (head!=='Crew Bridge'||rest.length) return
    const [kind,tag,device,key] = JSON.parse(raw)
    if (kind!=='crew-bridge-device/v1'||tag!==scope(c)||!label(device)||key===c.key||device===c.device) return
    if (!verify(null,Buffer.from(raw),publicKey(key),Buffer.from(sig,'base64'))) return
    return {device,key,login:row.user.login,fingerprint:createHash('sha256').update(key).digest('hex').slice(0,12)}
  } catch { /* Ignore unrelated comments. */ }
}

async function githubSetup(dir,action,args) {
  if (action==='join') {
    const {repo,device} = args
    let issue=args.issue ?? 0
    validate({repo,device,issue:issue===0?1:issue,legacy:false})
    const remote = await gh('repos/'+repo)
    check(remote?.private===true && remote.full_name===repo,'Expected the configured private repository')
    if (issue===0) {
      const open=await gh('repos/'+repo+'/issues?state=open&per_page=100',['--paginate','--slurp'])
      const matches=open.flat().filter(row=>!row.pull_request && row.title==='Crew Bridge')
      check(matches.length===1,'Choose one existing issue')
      issue=matches[0].number
      validate({repo,device,issue,legacy:false})
    }
    const target = await gh('repos/'+repo+'/issues/'+issue)
    check(target?.number===issue && !target.pull_request && target.state==='open','Expected an open issue')
    init(dir,[repo,String(issue),device])
  }
  const c = read(join(dir,'config.json'))
  validate(c)
  check(!load(dir).panel.enabled,'Already paired')
  const endpoint='repos/'+c.repo+'/issues/'+c.issue+'/comments'
  const pages = await gh(endpoint+'?per_page=100',['--paginate','--slurp'])
  const rows = pages.flat()
  if (action==='join') {
    const body=card(c,dir)
    if (!rows.some(row=>row.body===body)) {
      const posted=await gh(endpoint,[],body)
      check(posted?.body===body,'Check device registration')
    }
  }
  const unique=new Map()
  for (const row of rows) {
    const peer=candidate(row,c)
    if (peer && !unique.has(peer.key)) unique.set(peer.key,peer)
  }
  if (action==='accept') {
    const peer=unique.get(args.key)
    check(peer,'Device no longer advertised')
    pair(dir,'pair',[Buffer.from(JSON.stringify([scope(c),peer.device,peer.key])).toString('base64url')])
    return load(dir).panel
  }
  return {...load(dir).panel,candidates:[...unique.values()]}
}

async function dispatch(dir,action,args) {
  const folder = existsSync(join(dir,'folder-config.json'))
  const lan = existsSync(join(dir,'lan-config.json'))
  if (action==='lan'||lan) {
    check(!folder && !existsSync(join(dir,'config.json')),'This project already uses another transport')
    const { lanBridge } = await import('./bridge-lan.mjs')
    const panel = await lanBridge(dir,action,args)
    return panel ?? {enabled:false,device:null,peer:null,transport:null,messages:[]}
  }
  if (action==='share'||folder) {
    check(!existsSync(join(dir,'config.json')),'Already using GitHub')
    const { folderBridge } = await import('./bridge-folder.mjs')
    return folderBridge(dir,action,args)
  }
  if (action==='disable') rmSync(join(dir,'peer.json'),{force:true})
  const result=['join','discover','accept'].includes(action)
    ? await githubSetup(dir,action,args)
    : await request(action==='disable'?'status':action,args,dir,load(dir))
  return {...result,transport:result.device?'github':null}
}

export async function bridge(action,args = {},cwd = process.cwd()) {
  const root=project(cwd)
  const result=await dispatch(localDir(root),action,args)
  if (!result.device && action==='status') {
    result.suggestedRepo=suggestedRepo(root)
    result.suggestedDevice=({darwin:'mac',win32:'win',linux:'linux'})[process.platform] || 'desktop'
  }
  return {...result,messages:result.messages.slice(-100)}
}

export async function openLan(cwd) {
  const dir=localDir(project(cwd))
  if (!existsSync(join(dir,'lan-config.json'))) return null
  const { lanListen }=await import('./bridge-lan.mjs')
  return lanListen(dir)
}

async function watch(dir) {
  const close = await openLan(process.cwd())
  try { await poll(dir) }
  finally { close?.() }
}
async function poll(dir) {
  const seen = new Map()
  let delay = 30000
  for (;;) {
    const state = await dispatch(dir,'status',{})
    if (!state.enabled) {
      if (state.transport!=='lan' || !existsSync(join(dir,'lan-config.json'))) return
      await sleep(1500)
      continue
    }
    try {
      const panel = await dispatch(dir,'sync',{})
      for (const [id,time] of seen) if (time < Date.now()-week) seen.delete(id)
      for (const m of panel.messages) {
        if (m.from === panel.device || m.answer || seen.has(m.id)) continue
        console.log(JSON.stringify({bridge:m.reply ? 'reply' : 'message',id:m.id,time:m.time}))
        seen.set(m.id,m.time)
      }
      delay = state.transport==='lan' ? 3000 : 30000
    } catch {
      console.error('Bridge sync failed, retrying')
      delay = state.transport==='lan' ? 5000 : Math.min(delay*2,60000)
    }
    await sleep(delay)
  }
}

async function main([action,...args]) {
  const dir = localDir(project(process.cwd()))
  if (['lan','share','join','discover','accept','disable'].includes(action)) {
    const inputs = {lan:{device:args[0]},share:{folder:args[0],device:args[1]},join:{repo:args[0],issue:args.length===2?0:Number(args[1]),device:args.at(-1)},accept:{key:args[0]}}
    return console.log(JSON.stringify(await bridge(action,inputs[action])))
  }
  if (['init','pair','pair-file'].includes(action)) check(!existsSync(join(dir,'folder-config.json')) && !existsSync(join(dir,'lan-config.json')),'Already using another transport')
  if (action === 'monitor') {
    const {sessionMonitor}=await import('./bridge-auto.mjs')
    return Promise.allSettled([watch(dir),sessionMonitor(process.cwd(),process.env.CLAUDE_CODE_SESSION_ID)])
  }
  if (action === 'watch') return watch(dir)
  if (action === 'init') return console.log(init(dir,args))
  if (action === 'pair' || action === 'pair-file') pair(dir,action,args)
  else {
    check(['status','sync','read','send','reply'].includes(action),
      'lan | share | join | discover | accept | init | pair | pair-file | status | sync | read | send | reply | watch | disable')
    const id = action === 'reply' || action === 'read' ? args.shift() : undefined
    const result = await bridge(action,{id,text:args.join(' ')})
    return console.log(result.id ?? JSON.stringify(action === 'read' ? result.messages[0] : result))
  }
  console.log(JSON.stringify(load(dir).panel))
}
function isMain() {
  try { return process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url }
  catch { return false }
}
if (isMain()) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof BridgeError ? error.message : 'Check bridge configuration and device keys')
    process.exitCode = 1
  })
}
