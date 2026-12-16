// Optional signed messages through a user-selected shared folder.
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import {
  closeSync, constants, fstatSync, linkSync, lstatSync, mkdirSync, openSync,
  readdirSync, readSync, realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const cardPrefix = 'crew-bridge-card-v1.'
const messagePrefix = 'crew-bridge-message-v1.'
const fileLimit = 16_000
const week = 7 * 86_400_000
const label = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value)
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)
const validText = value => typeof value === 'string' && value.length <= 2000 &&
  value.trim() && !/[\x00-\x08\x0b-\x1f\x7f]/.test(value)
const publicCode = key => key.export({format:'der',type:'spki'}).toString('base64url')

function check(ok, message) {
  if (!ok) throw new Error(message)
}

function publicKey(code) {
  check(typeof code === 'string' && /^[A-Za-z0-9_-]{59}$/.test(code), 'Invalid device key')
  const key = createPublicKey({key:Buffer.from(code,'base64url'),format:'der',type:'spki'})
  check(key.asymmetricKeyType === 'ed25519' && publicCode(key) === code, 'Invalid device key')
  return key
}

function entry(file) {
  try { return lstatSync(file) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

function read(file) {
  const before = entry(file)
  if (!before) return undefined
  check(before.isFile() && before.size <= fileLimit, 'Invalid bridge file')
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const after = fstatSync(fd)
    check(after.isFile() && after.dev === before.dev && after.ino === before.ino &&
      after.size <= fileLimit, 'Invalid bridge file')
    const buffer = Buffer.alloc(fileLimit + 1)
    let length = 0
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length)
      if (count === 0) break
      length += count
    }
    check(length <= fileLimit, 'Invalid bridge file')
    return JSON.parse(buffer.toString('utf8',0,length))
  } finally {
    closeSync(fd)
  }
}

function atomicWrite(dir, name, data, exclusive = false) {
  const target = join(dir,name)
  const temp = join(dir,'.crew-bridge-' + randomUUID() + '.tmp')
  const fd = openSync(temp,'wx',0o600)
  try {
    try { writeFileSync(fd,JSON.stringify(data)) }
    finally { closeSync(fd) }
    if (exclusive) {
      try { linkSync(temp,target) }
      catch (error) { if (error.code !== 'EEXIST') throw error }
    } else {
      const current = entry(target)
      check(!current || current.isFile(), 'Invalid bridge file')
      renameSync(temp,target)
    }
  } finally {
    try { unlinkSync(temp) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}

function sharedFolder(folder) {
  check(typeof folder === 'string' && isAbsolute(folder), 'Expected an absolute shared folder path')
  const actual = realpathSync.native(folder)
  const requested = resolve(folder)
  const same = process.platform === 'win32' ? actual.toLowerCase() === requested.toLowerCase() : actual === requested
  check(same && lstatSync(requested).isDirectory(), 'Expected a shared directory without symlinks')
  return actual
}

function localPath(path) {
  try { return realpathSync.native(path) }
  catch (error) {
    const parent = dirname(path)
    if (error.code !== 'ENOENT' || parent === path || entry(path)) throw error
    return join(localPath(parent),basename(path))
  }
}

function signed(fields, key) {
  const body = JSON.stringify(fields)
  return {body,signature:sign(null,Buffer.from(body),key).toString('base64url')}
}

function openSigned(record, decode) {
  if (!record || typeof record.body !== 'string' || typeof record.signature !== 'string' ||
      !/^[A-Za-z0-9_-]{86}$/.test(record.signature)) return
  const signature = Buffer.from(record.signature,'base64url')
  if (signature.toString('base64url') !== record.signature) return
  const [key,result] = decode(JSON.parse(record.body)) ?? []
  if (key && verify(null,Buffer.from(record.body),key,signature)) return result
}

function records(folder, prefix, decode) {
  const result = []
  for (const name of readdirSync(folder)) {
    if (!name.startsWith(prefix) || !name.endsWith('.json')) continue
    try {
      const record = openSigned(read(join(folder,name)), fields => decode(name,fields))
      if (record) result.push(record)
    } catch { /* An incomplete or invalid shared entry has no effect. */ }
  }
  return result
}

function candidates(config) {
  const {folder,device,key} = config
  return records(folder,cardPrefix,(name,fields) => {
    if (!Array.isArray(fields) || fields.length !== 3) return
    const [kind,otherDevice,otherKey] = fields
    if (kind !== 'crew-folder-card-v1' || !label(otherDevice) || otherDevice === device ||
        otherKey === key || name !== cardPrefix + otherKey + '.json') return
    return [publicKey(otherKey),{device:otherDevice,key:otherKey}]
  }).sort((a,b) => a.device.localeCompare(b.device) || a.key.localeCompare(b.key))
}

function history(config, peer) {
  const ownKey = publicKey(config.key)
  const peerKey = publicKey(peer.key)
  const now = Date.now()
  const ordered = records(config.folder,messagePrefix,(name,fields) => {
    if (!Array.isArray(fields) || fields.length !== 8) return
    const [kind,sender,recipient,id,from,time,reply,text] = fields
    if (kind !== 'crew-folder-message-v1' || !uuid(id) || name !== messagePrefix + id + '.json' ||
        !Number.isSafeInteger(time) || time > now + 300_000 || time < now - week ||
        (reply !== null && !uuid(reply)) || !validText(text)) return
    const outbound = sender === config.key && recipient === peer.key && from === config.device
    const inbound = sender === peer.key && recipient === config.key && from === peer.device
    if (outbound || inbound) return [outbound ? ownKey : peerKey,{id,from,time,text,reply,answer:null}]
  }).sort((a,b) => a.time - b.time || a.id.localeCompare(b.id))
  const byId = new Map(ordered.filter(message => !message.reply).map(message => [message.id,message]))
  for (const message of ordered) {
    if (!message.reply) continue
    const parent = byId.get(message.reply)
    if (!parent || parent.from === message.from || parent.reply || parent.answer) continue
    parent.answer = message.id
    byId.set(message.id,message)
  }
  return new Map(ordered.filter(message => byId.has(message.id)).map(message => [message.id,message]))
}

function loadConfig(dir) {
  const config = read(join(dir,'folder-config.json'))
  if (config === undefined) return
  check(config && label(config.device) && typeof config.folder === 'string' && isAbsolute(config.folder),
    'Invalid folder bridge configuration')
  publicKey(config.key)
  return config
}

function privateKey(config) {
  const key = createPrivateKey(config.secret)
  check(key.asymmetricKeyType === 'ed25519' && publicCode(createPublicKey(key)) === config.key,
    'Device key mismatch')
  return key
}

function share(dir, args) {
  check(label(args.device), 'Expected a lowercase device label')
  check(!entry(join(dir,'config.json')), 'This project already has a GitHub bridge')
  const folder = sharedFolder(args.folder)
  const state = relative(folder,localPath(resolve(dir)))
  check(state === '..' || state.startsWith('..' + sep) || isAbsolute(state),
    'Private bridge configuration must be outside the shared folder')
  let config = loadConfig(dir)
  if (!config) {
    const {privateKey:key} = generateKeyPairSync('ed25519')
    mkdirSync(dir,{recursive:true,mode:0o700})
    atomicWrite(dir,'folder-config.json',{
      folder, device:args.device, key:publicCode(createPublicKey(key)),
      secret:key.export({format:'pem',type:'pkcs8'}),
    },true)
    config = loadConfig(dir)
  }
  check(config.folder === folder && config.device === args.device, 'This project already has a shared folder bridge')
  const card = signed(['crew-folder-card-v1',config.device,config.key],privateKey(config))
  atomicWrite(folder,cardPrefix + config.key + '.json',card)
  return config
}

function loadPeer(dir, config) {
  const peer = read(join(dir,'folder-peer.json'))
  if (peer === undefined) return
  check(peer && label(peer.device) && peer.device !== config.device && peer.key !== config.key,
    'Invalid folder bridge pairing')
  publicKey(peer.key)
  return peer
}

export function folderBridge(dir, action, args = {}) {
  const config = action === 'share' ? share(dir,args) : loadConfig(dir)
  if (!config) return null
  const peerPath = join(dir,'folder-peer.json')
  if (action === 'disable') {
    try { unlinkSync(peerPath) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  let peer = loadPeer(dir,config)
  const panel = {
    enabled:Boolean(peer), device:config.device, peer:peer?.device ?? null, repo:'Paylaşılan klasör',
    issue:config.folder, transport:'folder', messages:[], candidates:[],
  }
  if (action === 'status' || action === 'disable') return panel
  if (action === 'share') return {...panel,candidates:candidates(config)}
  const writing = action === 'send' || action === 'reply'
  check(writing || ['discover','accept','sync','read'].includes(action),'Unknown bridge action')
  sharedFolder(config.folder)
  if (action === 'discover') return {...panel,candidates:candidates(config)}
  if (action === 'accept') {
    const candidate = candidates(config).find(candidate => candidate.key === args.key)
    check(candidate,'Expected an available device key')
    if (!peer) {
      atomicWrite(dir,'folder-peer.json',candidate,true)
      peer = loadPeer(dir,config)
    }
    check(peer?.key === candidate.key && peer.device === candidate.device,'Disable the existing pairing first')
    return {...panel,enabled:true,peer:peer.device}
  }
  check(peer,'Bridge is not paired')
  if (action === 'read' || action === 'reply') check(uuid(args.id),'Invalid message ID')
  if (writing) check(validText(args.text),'Expected a message of 1–2000 characters')
  const messages = history(config,peer)
  if (action === 'sync') return {...panel,messages:[...messages.values()].slice(-100)}
  const parent = messages.get(args.id)
  if (action === 'read') {
    check(parent,'Message not found')
    return {...panel,messages:[parent]}
  }
  if (action === 'reply') check(parent && parent.from === peer.device && !parent.reply && !parent.answer,
    'Expected an unanswered incoming message')
  const current = loadPeer(dir,config)
  check(current?.key === peer.key && current.device === peer.device,'Pairing changed')
  const id = randomUUID()
  const fields = ['crew-folder-message-v1',config.key,peer.key,id,config.device,Date.now(),
    action === 'reply' ? args.id : null,args.text]
  atomicWrite(config.folder,messagePrefix + id + '.json',signed(fields,privateKey(config)))
  const updated = history(config,peer)
  check(updated.has(id),'Check sync before retrying this post')
  return {...panel,id,messages:[...updated.values()].slice(-100)}
}
