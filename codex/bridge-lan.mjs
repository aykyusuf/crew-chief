// Only signed device cards use multicast. Content travels over unicast after mutual pinning.
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey,
  diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, randomUUID, sign, verify } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const group = '239.255.42.73', port = 45973
const week = 7 * 86400000
const label = s => typeof s === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(s)
const uuid = s => typeof s === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s)
const text = s => typeof s === 'string' && s.length <= 2000 && s.trim() && !/[\x00-\x08\x0b-\x1f\x7f\ud800-\udfff]/u.test(s)
const encode = value => Buffer.from(JSON.stringify(value))
const code = key => key.export({format:'der',type:'spki'}).toString('base64url')
const fingerprint = key => createHash('sha256').update(key).digest('hex').slice(0,16)
function check(ok, reason = 'Invalid LAN bridge data') {
  if (!ok) throw new Error(reason)
}

function read(file) {
  try {
    const stat = lstatSync(file)
    check(stat.isFile() && stat.size <= 65536)
    return JSON.parse(readFileSync(file,'utf8'))
  } catch (error) { if (error.code !== 'ENOENT') throw error }
}
function save(file, value, replace = false) {
  const temp = file + '.' + randomUUID() + '.tmp'
  writeFileSync(temp,encode(value),{flag:'wx',mode:0o600})
  try {
    if (replace) renameSync(temp,file)
    else linkSync(temp,file)
  } catch (error) { if (replace || error.code !== 'EEXIST') throw error }
  finally { rmSync(temp,{force:true}) }
}

function publicKey(raw, type) {
  check(typeof raw === 'string' && /^[\w-]{59}$/.test(raw))
  const key = createPublicKey({key:Buffer.from(raw,'base64url'),type:'spki',format:'der'})
  check(key.asymmetricKeyType === type && code(key) === raw)
  return key
}
function sameSession(own,args) {
  return own.scope === args.scope && own.device === args.device &&
    (!own.scope || (own.session === args.session && own.agent === args.agent))
}
function setup(dir, args) {
  const {device,scope,session,agent,branch} = args
  const profile = scope === undefined ? {} : {scope,session,agent,branch}
  if ('scope' in profile) validateProfile(profile)
  check(label(device),'Expected a lowercase device label')
  check(!['config.json','folder-config.json'].some(name => existsSync(join(dir,name))),
    'Project already has another bridge')
  mkdirSync(dir,{recursive:true,mode:0o700})
  const path = join(dir,'lan-config.json')
  const config = read(path)
  if (config) {
    check(sameSession(config,args),
      'This project already has a LAN bridge')
    if (scope && config.branch !== branch) save(path,{...config,branch},true)
    return
  }
  const secret = type => generateKeyPairSync(type).privateKey.export({type:'pkcs8',format:'pem'})
  save(path,{device,...profile,signing:secret('ed25519'),exchange:secret('x25519')})
}
function load(dir) {
  const config = read(join(dir,'lan-config.json'))
  if (!config) return
  const {device,signing,exchange} = config
  const secret = createPrivateKey(signing), dh = createPrivateKey(exchange)
  check(label(device) && secret.asymmetricKeyType === 'ed25519' && dh.asymmetricKeyType === 'x25519')
  const key = code(createPublicKey(secret))
  const state = join(dir,'lan-' + key)
  const own = {device,key,box:code(createPublicKey(dh)),secret,dh,state}
  if ('scope' in config) {
    const {scope,session,agent,branch} = config
    validateProfile(config)
    Object.assign(own,{scope,session,agent,branch})
  }
  mkdirSync(state,{recursive:true,mode:0o700})
  return own
}
function keys(own, peer) {
  check(label(peer.device) && peer.device !== own.device && peer.key !== own.key)
  const verifyKey = publicKey(peer.key,'ed25519')
  const shared = diffieHellman({privateKey:own.dh,publicKey:publicKey(peer.box,'x25519')})
  const context = encode([own.key,peer.key].sort())
  const salt = own.scope ? 'crew-lan/v2/' + own.scope : 'crew-lan/v1'
  const aes = hkdfSync('sha256',shared,salt,context,32)
  return {...peer,aes,verifyKey}
}
function pairing(own) {
  const peer = read(join(own.state,'peer.json'))
  return peer && keys(own,peer)
}
function signed(own, data) {
  return [data,sign(null,encode(data),own.secret).toString('base64url')]
}
function authentic([data,sig], key) {
  return typeof sig === 'string' && /^[\w-]{86}$/.test(sig) &&
    verify(null,encode(data),key,Buffer.from(sig,'base64url'))
}

// The signature binds both public keys, label and selected recipient. Never trust a name alone.
function card(own, peer, response) {
  return signed(own,['crew-lan/v1',own.device,own.key,own.box,peer?.key ?? null,
    Date.now(),randomUUID(),response])
}
function candidate(own, packet) {
  const [[version,device,key,box,to,time,nonce,response]] = packet
  check(version === 'crew-lan/v1' && label(device) && device !== own.device &&
    key !== own.key && (to === null || to === own.key) && Number.isSafeInteger(time) &&
    Math.abs(Date.now()-time) < 120000 && uuid(nonce) && typeof response === 'boolean')
  check(authentic(packet,publicKey(key,'ed25519')))
  publicKey(box,'x25519')
  return {device,key,box}
}
function recent(own, incoming) {
  const path = join(own.state,'cards.json')
  const valid = new Map()
  for (const packet of [...(read(path) ?? []),...(incoming ? [incoming] : [])]) {
    try { valid.set(candidate(own,packet).key,packet) } catch { /* expired */ }
  }
  const cards = [...valid.values()].slice(-32)
  if (incoming) save(path,cards,true)
  return cards.map(packet => candidate(own,packet))
}

function seal(own, peer, data) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm',peer.aes,iv)
  const clear = encode(signed(own,['crew-lan-data/v1',own.key,peer.key,data]))
  return Buffer.concat([iv,cipher.update(clear),cipher.final(),cipher.getAuthTag()])
}
function open(own, peer, bytes, outbound = false) {
  const decipher = createDecipheriv('aes-256-gcm',peer.aes,bytes.subarray(0,12))
  decipher.setAuthTag(bytes.subarray(-16))
  const clear = Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()])
  const packet = JSON.parse(clear)
  const [[version,from,to,data]] = packet
  check(version === 'crew-lan-data/v1' && from === (outbound ? own.key : peer.key) &&
    to === (outbound ? peer.key : own.key) && authentic(packet,outbound ? createPublicKey(own.secret) : peer.verifyKey))
  check(uuid(data.id))
  if (data.ack === true) return {ack:true,id:data.id}
  check(Number.isSafeInteger(data.time) && data.time > Date.now()-week && data.time <= Date.now()+300000 &&
    text(data.text) && (data.reply === null || uuid(data.reply)))
  return {id:data.id,time:data.time,text:data.text,reply:data.reply,from:outbound ? own.device : peer.device,answer:null}
}

const pathFor = (own,id) => join(own.state,id + '.msg')
function store(own, id, bytes, outbound) {
  save(pathFor(own,id),{outbound,packet:bytes.toString('base64')})
}
function history(own,peer,queueOnly = false) {
  const ordered = [], pending = []
  for (const name of readdirSync(own.state)) {
    if (!name.endsWith('.msg') || !uuid(name.slice(0,-4))) continue
    try {
      const file = join(own.state,name)
      const {outbound,packet} = read(file)
      const queued = outbound && !existsSync(file + '.ack')
      // Presence broadcasts poll outstanding deliveries frequently. Never
      // decrypt the whole conversation just to re-send an unacknowledged item.
      if (queueOnly && !queued) continue
      const bytes = Buffer.from(packet,'base64')
      const msg = open(own,peer,bytes,outbound)
      check(!msg.ack && name === msg.id + '.msg')
      if (!queueOnly) ordered.push(msg)
      if (queued) pending.push(queueOnly ? envelope(own,peer,msg.id,bytes) : bytes)
    } catch { /* Expired or corrupt records do not enter the conversation. */ }
  }
  ordered.sort((a,b) => a.time-b.time || a.id.localeCompare(b.id))
  const byId = new Map(ordered.filter(m => !m.reply).map(m => [m.id,m]))
  for (const m of ordered) {
    const parent = byId.get(m.reply)
    if (!parent || parent.reply || parent.from === m.from || parent.answer) continue
    parent.answer = m.id
    byId.set(m.id,m)
  }
  return {pending,byId,messages:ordered.filter(m => byId.has(m.id)).slice(-100)}
}

const ipv4 = address => address.split('.').reduce((n,part) => (n<<8) | Number(part),0)
function interfaces(scoped) {
  const selected = process.env.CREW_BRIDGE_LAN_IPV4
  const available = Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4')
  const result = available.filter(i =>
    (selected ? i.address === selected : !i.internal) &&
    /^(?:10|127|172\.(?:1[6-9]|2\d|3[01])|192\.168|169\.254)\./.test(i.address))
  return scoped && !selected && !result.length ? available.filter(i => i.address === '127.0.0.1') : result
}
async function bind(socket, address, port) {
  return new Promise((resolve,reject) => {
    socket.once('error',reject)
    socket.bind(port,address,() => {
      socket.off('error',reject)
      socket.on('error',() => {}) // interface may disappear while the watcher is running
      resolve()
    })
  })
}

async function listen(dir, own, allowed) {
  const receiver = createSocket({type:'udp4',reuseAddr:true})
  const sockets = [receiver], links = []
  let timer, retry, closed = false
  function close() {
    if (closed) return
    closed = true
    clearInterval(timer)
    clearTimeout(retry)
    for (const s of sockets) try { s.close() } catch { /* already closed */ }
  }
  const active = () => {
    if (closed) return false
    const config = read(join(dir,'lan-config.json'))
    if ((allowed && !allowed()) || config?.signing !== own.secret.export({type:'pkcs8',format:'pem'})) {
      close()
      return false
    }
    if (own.scope) own.branch = config.branch
    return true
  }
  const send = (socket,bytes,dest) => socket.send(bytes,dest.port,dest.address,() => {})
  const seen = new Set()
  const flushed = new Map()
  let lastFlush = 0, budget = 128
  function receive(bytes, source) {
    if (bytes.length > (own.scope ? 18000 : 12000) || budget <= 0) return
    const link = links.find(i => ((ipv4(i.address)^ipv4(source.address)) & ipv4(i.netmask)) === 0)
    if (!link) return
    budget--
    try {
      if (!active()) return
      const respond = packet => send(link.socket,packet,source)
      if (own.scope) {
        const packet = JSON.parse(bytes)
        if (Array.isArray(packet)) {
          const nonce = packet[0][6]
          if (seen.has(nonce) || bytes.length > 4096) return
          const peer = remember(own,packet,true)
          seen.add(nonce)
          if (!packet[0][7]) respond(encode(projectCard(own,peer.key)))
          if (peer.paired && Date.now() - (flushed.get(peer.key) ?? 0) >= 250) {
            flushed.set(peer.key,Date.now())
            for (const envelope of outbox(own,[peer]).slice(0,32)) respond(encode(envelope))
          }
        } else {
          const ack = receiveEnvelope(own,packet)
          if (ack) respond(encode(ack))
        }
        return
      }
      const peer = pairing(own)
      if (bytes.length <= 1024 && bytes.toString('utf8',0,15).startsWith('[["crew-lan/v1"')) {
        const packet = JSON.parse(bytes)
        const remote = candidate(own,packet)
        const [,,,,to,,nonce,response] = packet[0]
        if (seen.has(nonce)) return
        seen.add(nonce)
        if (!peer) recent(own,packet)
        else if (remote.key !== peer.key || remote.device !== peer.device || remote.box !== peer.box) return
        if (!response) respond(encode(card(own,peer,true)))
        if (peer && to === own.key && Date.now()-lastFlush >= 250) {
          lastFlush = Date.now()
          for (const data of history(own,peer).pending.slice(0,32)) respond(data)
        }
      } else if (peer) {
        const data = open(own,peer,bytes)
        if (data.ack) {
          const file = pathFor(own,data.id)
          if (read(file)?.outbound) save(file+'.ack',true)
        } else {
          store(own,data.id,bytes,false)
          respond(seal(own,peer,{ack:true,id:data.id}))
        }
      }
    } catch { /* Ignore invalid, stale, unrelated or unauthenticated datagrams. */ }
  }
  function advertise() {
    if (!active()) return
    budget = 128
    seen.clear()
    const packet = encode(own.scope ? projectCard(own) : card(own,pairing(own),false))
    for (const link of links) send(link.socket,packet,{address:group,port})
  }
  try {
    await bind(receiver,'0.0.0.0',port)
    receiver.on('message',receive)
    for (const iface of interfaces(own.scope)) {
      const socket = createSocket('udp4')
      sockets.push(socket)
      try {
        await bind(socket,iface.address,0)
        socket.setMulticastInterface(iface.address)
        socket.setMulticastTTL(1)
        socket.setTTL(1)
        receiver.addMembership(group,iface.address)
        socket.on('message',receive)
        links.push({...iface,socket})
      } catch { /* Not all private interfaces support multicast. */ }
    }
    check(links.length,'No multicast-capable LAN interface')
    advertise()
    // Retry with a fresh signed card if the first multicast was lost.
    if (own.scope) retry = setTimeout(() => {
      try { advertise() } catch { close() }
    }, 450)
    timer = setInterval(() => {
      try { advertise() } catch { close() }
    },5000)
    return close
  } catch (error) { close(); throw error }
}

export async function lanListen(dir,allowed) {
  const own = load(dir)
  return own ? listen(dir,own,allowed) : () => {}
}

export async function lanBridge(dir, action, args = {}) {
  if (action === 'lan') setup(dir,args)
  const own = load(dir)
  if (!own) return null
  if (action === 'lan') check(sameSession(own,args),'This project already has a LAN bridge')
  if (action === 'disable') {
    renameSync(join(dir,'lan-config.json'),join(own.state,'disabled-' + Date.now() + '.json'))
    return {transport:null,device:null,enabled:false,peer:null,messages:[],candidates:[]}
  }
  if (own.scope) return projectBridge(dir,own,action,args)
  let peer = pairing(own)
  const panel = () => ({
    transport:'lan',repo:'Yerel ağ',issue:'LAN',device:own.device,fingerprint:fingerprint(own.key),
    enabled:Boolean(peer),peer:peer?.device ?? null,peerFingerprint:peer ? fingerprint(peer.key) : null,
    messages:[],candidates:[],
  })
  if (action === 'status') return panel()
  if (action === 'accept') {
    const selected = recent(own).find(c => c.key === args.key)
    check(selected,'Expected a recently discovered device key')
    keys(own,selected)
    save(join(own.state,'peer.json'),selected)
    peer = pairing(own)
    check(peer.key === selected.key && peer.box === selected.box,'Disable the existing pairing first')
    return panel()
  }
  const discovery = action === 'lan' || action === 'discover'
  const writing = action === 'send' || action === 'reply'
  check(discovery || writing || ['sync','read'].includes(action),'Unknown bridge action')
  check(discovery || peer,'Bridge is not paired')
  if (writing) check(text(args.text),'Expected a message of 1–2000 characters')
  if (action === 'reply' || action === 'read') check(uuid(args.id),'Invalid message ID')
  let id
  if (action === 'read' || action === 'reply') {
    const parent = history(own,peer).byId.get(args.id)
    check(parent,'Message not found')
    if (action === 'read') return {...panel(),messages:[parent]}
    check(parent.from === peer.device && !parent.reply && !parent.answer,'Expected an unanswered incoming message')
  }
  if (writing) {
    id = randomUUID()
    const data = {id,time:Date.now(),reply:action === 'reply' ? args.id : null,text:args.text}
    store(own,id,seal(own,peer,data),true)
  }
  let offline = false
  try {
    const close = await listen(dir,own)
    try { await sleep(discovery ? 1400 : 400) } finally { close() }
  } catch { offline = true }
  check(load(dir)?.key === own.key,'Pairing changed')
  if (discovery) {
    const candidates = recent(own).map(({device,key}) => ({device,key,fingerprint:fingerprint(key)}))
    return {...panel(),offline,candidates}
  }
  const {messages,pending} = history(own,peer)
  return {...panel(),offline,id,messages,pending:pending.length}
}

// v2 sessions opt in explicitly. Scope separates discovery and key derivation,
// never grants trust. A signature proves control of the advertised key only.
const maxPins = 32
const fresh = 20000
const field = (s,max) => typeof s === 'string' && s.length <= max &&
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(s)
const keyShape = key => typeof key === 'string' && /^[\w-]{59}$/.test(key)
function validateProfile({scope,session,agent,branch}) {
  check(typeof scope === 'string' && /^[a-f0-9]{64}$/.test(scope) &&
    field(session,128) && session.trim() && ['codex','claude'].includes(agent) && field(branch,256),
    'Invalid LAN session')
}
const pinPath = (own,key) => join(own.state,key + '.pin')
const cardPath = (own,key) => join(own.state,key + '.card')
const pinnedKeys = own => readdirSync(own.state).filter(n => n.endsWith('.pin')).map(n => n.slice(0,-4)).filter(keyShape).sort()
function projectCard(own,to = null,redact = false) {
  return signed(own,['crew-lan/v2',own.device,own.key,own.box,to,Date.now(),randomUUID(),!!to,
    own.scope,own.session,own.agent,redact ? null : own.branch,pinnedKeys(own)])
}

function verifyCard(own,packet) {
  check(Array.isArray(packet) && packet.length === 2 && Array.isArray(packet[0]) && packet[0].length === 13)
  const [[version,device,key,box,to,time,nonce,response,scope,session,agent,branch,pins]] = packet
  check(version === 'crew-lan/v2' && scope === own.scope && label(device) && device !== own.device &&
    key !== own.key && (to === null || to === own.key) && response === !!to && uuid(nonce) &&
    Number.isSafeInteger(time) && Array.isArray(pins) && pins.length <= maxPins && pins.every(keyShape))
  validateProfile({scope,session,agent,branch:branch === null ? '' : branch})
  check(authentic(packet,publicKey(key,'ed25519')))
  publicKey(box,'x25519')
  return {device,key,box,session,agent,branch,lastSeen:time,approved:pins.includes(own.key)}
}
function peerAt(own,key) {
  check(keyShape(key),'Invalid peer key')
  const record = read(cardPath(own,key))
  if (!record) return
  const peer = verifyCard(own,record.card)
  check(peer.key === key)
  const pin = read(pinPath(own,key))
  if (pin) check(pin.key === key && pin.box === peer.box && pin.device === peer.device &&
    pin.agent === peer.agent && pin.session === peer.session)
  else if (peer.lastSeen < Date.now()-week) return
  const lan = record.lan && verifyCard(own,record.lan)
  const online = !!lan && lan.key === key && Math.abs(Date.now()-lan.lastSeen) < fresh
  return {...peer,branch:peer.branch ?? lan?.branch ?? null,fingerprint:fingerprint(key),
    pinned:!!pin,paired:!!pin && peer.approved,online}
}
function projectPeers(own) {
  const peers = []
  for (const name of readdirSync(own.state)) {
    if (!name.endsWith('.card')) continue
    try {
      const peer = peerAt(own,name.slice(0,-5))
      if (peer) peers.push(peer)
    } catch { /* An invalid card cannot displace an unrelated session. */ }
  }
  return peers.sort((a,b) => b.lastSeen-a.lastSeen || a.key.localeCompare(b.key))
}
function remember(own,packet,lan = false) {
  const peer = verifyCard(own,packet)
  const age = Date.now()-peer.lastSeen
  check(age >= -fresh && age < (lan ? fresh : week) && (lan ? peer.branch !== null : packet[0][4] === null),'Stale LAN session')
  const path = cardPath(own,peer.key)
  const previous = read(path)
  if (previous) {
    const old = verifyCard(own,previous.card)
    check(old.key === peer.key && old.box === peer.box && old.device === peer.device &&
      old.session === peer.session && old.agent === peer.agent,'Session identity changed')
  } else {
    // Bound storage for unapproved announcements, keeping all trusted identities.
    const files = readdirSync(own.state).filter(n => n.endsWith('.card'))
    if (files.length >= 96) {
      const spare = files.filter(n => !existsSync(pinPath(own,n.slice(0,-5))))
        .sort((a,b) => read(join(own.state,a)).card[0][5]-read(join(own.state,b)).card[0][5])[0]
      check(spare)
      rmSync(join(own.state,spare),{force:true})
    }
  }
  const record = previous ?? {}
  const newer = !record.card || record.card[0][5] < peer.lastSeen ||
    (record.card[0][5] === peer.lastSeen && record.card[1] !== packet[1])
  const live = lan && (!record.lan || record.lan[0][5] <= peer.lastSeen)
  if (newer) record.card = packet
  if (live) record.lan = packet
  if (newer || live) save(path,record,true)
  return peerAt(own,peer.key)
}
function pin(own,key) {
  const peer = peerAt(own,key)
  check(peer,'Expected a discovered session')
  if (peer.pinned) return
  const pins = pinnedKeys(own)
  check(pins.length < maxPins,'Too many paired sessions')
  check(!pins.some(k => peerAt(own,k)?.device === peer.device),'Device label already paired')
  keys(own,peer)
  const {device,box,session,agent} = peer
  save(pinPath(own,key),{key,device,box,session,agent})
}

// Keep histories and acknowledgements separated by peer, including across
// transports. A valid ACK from one peer can never clear another peer's queue.
function conversation(own,peer) {
  check(peer?.pinned,'Bridge is not paired with this session')
  const state = join(own.state,peer.key)
  mkdirSync(state,{recursive:true,mode:0o700})
  return [{...own,state},keys(own,peer)]
}
const envelope = (own,peer,id,bytes) => ({from:own.key,to:peer.key,id,packet:bytes.toString('base64')})
function receiveEnvelope(own,{from,to,id,packet}) {
  check(to === own.key && uuid(id) && typeof packet === 'string' && packet.length <= 16000)
  const [local,remote] = conversation(own,peerAt(own,from))
  const bytes = Buffer.from(packet,'base64')
  check(bytes.toString('base64') === packet)
  const data = open(local,remote,bytes)
  check(data.id === id)
  const file = pathFor(local,id)
  if (data.ack) {
    check(read(file)?.outbound,'Unknown acknowledgement')
    save(file+'.ack',true)
    return null
  }
  store(local,id,bytes,false)
  const stored = read(file)
  check(!stored.outbound && stored.packet === packet,'Message ID collision')
  return envelope(local,remote,id,seal(local,remote,{ack:true,id}))
}
function outbox(own,peers) {
  return peers.filter(p => p.paired).flatMap(peer => {
    const [local,remote] = conversation(own,peer)
    return history(local,remote,true).pending
  })
}
function projectHistory(own,peers) {
  let pending = 0
  const messages = []
  for (const peer of peers.filter(p => p.pinned)) {
    const [local,remote] = conversation(own,peer)
    const records = history(local,remote)
    pending += records.pending.length
    for (const m of records.byId.values()) {
      const outgoing = m.from === own.device
      messages.push({...m,peerKey:peer.key,to:outgoing ? peer.device : own.device,
        pending:outgoing && !existsSync(pathFor(local,m.id)+'.ack')})
    }
  }
  messages.sort((a,b) => a.time-b.time || a.id.localeCompare(b.id))
  return {messages,pending}
}
async function projectBridge(dir,own,action,args) {
  if (args.active) check(args.active(),'Bridge is disabled')
  if (action === 'card') return projectCard(own,null,args.public === true)
  if (action === 'receive') return receiveEnvelope(own,args)
  if (action === 'outbox') return outbox(own,projectPeers(own))
  if (action === 'import') {
    const peer = remember(own,args.card)
    if (args.pin === true) pin(own,peer.key)
  } else if (action === 'accept') pin(own,args.key)
  else check(['lan','status','sync','discover','send','reply','read'].includes(action),'Unknown bridge action')

  let id, offline = false, selected
  if (action === 'read' || action === 'reply') {
    check(uuid(args.id),'Invalid message ID')
    const matches = projectHistory(own,projectPeers(own)).messages.filter(m =>
      m.id === args.id && (!args.key || m.peerKey === args.key))
    check(matches.length === 1,'Message not found or ambiguous')
    selected = matches[0]
    if (action === 'reply') check(selected.from !== own.device && !selected.reply && !selected.answer,
      'Expected an unanswered incoming message')
  }
  if (action === 'send' || action === 'reply') {
    check(text(args.text),'Expected a message of 1–2000 characters')
    const [local,remote] = conversation(own,peerAt(own,selected?.peerKey ?? args.key))
    id = randomUUID()
    const data = {id,time:Date.now(),reply:selected?.id ?? null,text:args.text}
    store(local,id,seal(local,remote,data),true)
  }
  if (!args.localOnly && ['lan','sync','discover','send','reply'].includes(action)) {
    try {
      const close = await listen(dir,own,args.active)
      try { await sleep(action === 'discover' ? 1400 : 950) } finally { close() }
    } catch { offline = true }
    check(load(dir)?.key === own.key,'Pairing changed')
  }
  const {device,key,scope,session,agent,branch} = own
  const peers = projectPeers(own)
  const {messages,pending} = projectHistory(own,peers)
  return {transport:'lan',enabled:true,device,key,scope,session,agent,branch,fingerprint:fingerprint(key),
    peers,candidates:peers.filter(p => !p.pinned),id,offline,pending,
    messages:action === 'read' ? [selected] : messages.slice(-100)}
}
