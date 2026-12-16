import { setTimeout as sleep } from 'node:timers/promises'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { lanBridge } from './bridge-lan.mjs'

const title = 'Crew Bridge'
const interval = 15_000
const cardLifetime = 24 * 60 * 60 * 1000
const hash = value => createHash('sha256').update(value).digest('hex')
const number = value => Number.isSafeInteger(value) && value > 0
const key = value => typeof value === 'string' && /^[\w-]{59}$/.test(value)
const id = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)
const label = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value)
function check(ok, message) {
  if (!ok) throw new Error(message)
}

function gh(endpoint, { pages = false, method, input } = {}) {
  const args = ['api', '--hostname', 'github.com', endpoint]
  if (pages) args.push('--paginate', '--slurp')
  if (method) args.push('--method', method, '--input', '-')
  return new Promise((resolve, reject) => {
    const child = execFile('gh', args, {
      cwd: homedir(), timeout: 20_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_DEBUG: '' },
    }, (error, stdout) => {
      if (!error) {
        try { return resolve(JSON.parse(stdout)) } catch { /* Unexpected response format. */ }
      }
      reject(new Error('GitHub fallback request failed'))
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(input === undefined ? undefined : JSON.stringify(input))
  })
}

async function list(endpoint) {
  const pages = await gh(endpoint, { pages: true })
  check(Array.isArray(pages) && pages.every(Array.isArray), 'Unexpected GitHub fallback response')
  return pages.flat().filter(row => row && typeof row === 'object')
}

function read(file) {
  try {
    const stat = lstatSync(file)
    check(stat.isFile() && stat.size < 16 * 1024 * 1024, 'Invalid GitHub fallback state')
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

function save(file, value) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
  try { renameSync(tmp, file) } catch (error) { unlinkSync(tmp); throw error }
}

function syncLock(path) {
  const owner = 'owner-' + process.pid + '-' + randomUUID()
  const claim = join(path, owner)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(path, { mode: 0o700 })
      writeFileSync(claim, '', { flag: 'wx', mode: 0o600 })
      const names = readdirSync(path)
      if (names.length === 1 && names[0] === owner) {
        return () => {
          unlinkSync(claim)
          try { rmdirSync(path) } catch (error) { if (error.code !== 'ENOTEMPTY') throw error }
        }
      }
      unlinkSync(claim)
      return
    } catch (error) {
      if (!['EEXIST', 'ENOENT'].includes(error.code)) throw error
    }
    try {
      const names = readdirSync(path)
      if (!names.length) {
        if (Date.now() - lstatSync(path).mtimeMs < 60_000) return
      } else {
        const dead = names.filter(name => {
          const pid = Number(/^owner-(\d+)-[a-f0-9-]{36}$/.exec(name)?.[1])
          if (!number(pid)) return false
          try { process.kill(pid, 0); return false } catch (error) { return error.code === 'ESRCH' }
        })
        if (dead.length !== names.length) return
        // The filenames are unique to their owners. A racing reaper cannot unlink a new claim.
        for (const name of dead) unlinkSync(join(path, name))
      }
      rmdirSync(path)
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
      return
    }
  }
}

function isIssue(row) {
  return number(row?.number) && row.state === 'open' && !Object.hasOwn(row, 'pull_request')
}

async function findIssue(api, requested, marker, requireActive) {
  if (requested) {
    const row = await gh(api + '/issues/' + requested)
    check(isIssue(row) && row.number === requested, 'Expected the configured open GitHub issue')
    return requested
  }
  // List results can lag behind a successful POST. Serialize creation across
  // local sessions and verify recent issue numbers via the individual endpoint.
  const file = join(homedir(), '.crew-chief', 'issues', hash(api.toLowerCase() + marker))
  mkdirSync(join(homedir(), '.crew-chief', 'issues'), { recursive: true, mode: 0o700 })
  let release
  for (let i = 0; i < 60 && !release; i++) {
    requireActive()
    release = syncLock(file + '.lock')
    if (!release) await sleep(200)
  }
  check(release, 'Project issue discovery busy')
  try {
    const known = read(file)
    const matches = row => isIssue(row) && row.title === title && row.body === marker
    if (number(known?.issue) && Date.now() - known.at < 60000) {
      const row = await gh(api + '/issues/' + known.issue)
      if (matches(row) && row.number === known.issue) return known.issue
    }
    const remember = issue => {
      save(file, {issue, at: Date.now()})
      return issue
    }
    const discover = async () => {
      const rows = await list(api + '/issues?state=open&per_page=100')
      return rows.filter(matches).map(row => row.number).sort((a, b) => a - b)[0]
    }
    for (const delay of [0, 1000, 3000]) {
      if (delay) await sleep(delay)
      requireActive()
      const existing = await discover()
      if (existing) return remember(existing)
    }
    requireActive()
    try {
      const opened = await gh(api + '/issues', { method: 'POST', input: { title, body: marker } })
      check(matches(opened), 'Unexpected GitHub issue response')
      remember(opened.number)
      return remember(Math.min((await discover()) ?? opened.number, opened.number))
    } catch (error) {
      const raced = await discover()
      if (raced) return remember(raced)
      throw error
    }
  } finally { release() }
}

function encode(prefix, kind, data) {
  return prefix + Buffer.from(JSON.stringify([kind, data])).toString('base64url') + ' -->'
}

function decode(prefix, body) {
  if (typeof body !== 'string' || body.length > 24_000 || !body.startsWith(prefix) || !body.endsWith(' -->')) return
  const encoded = body.slice(prefix.length, -4)
  if (!/^[\w-]+$/.test(encoded)) return
  try {
    const raw = Buffer.from(encoded, 'base64url')
    if (raw.toString('base64url') !== encoded) return
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length === 2) return parsed
  } catch { /* Ignore comments outside the protocol. */ }
}

function envelope(value) {
  return value && typeof value === 'object' && key(value.from) && key(value.to) && id(value.id) &&
    typeof value.packet === 'string' && value.packet.length > 0 && value.packet.length <= 16_000 &&
    Buffer.from(value.packet, 'base64').toString('base64') === value.packet
}

function packetBody(prefix, { from, to, id, packet }) {
  return encode(prefix, 'packet', { from, to, id, packet })
}

function cardData(value, scope) {
  if (!Array.isArray(value) || value.length !== 2 || !Array.isArray(value[0]) || value[0].length !== 13) return false
  const [[type, device, signing, box, to, time, nonce, response, advertisedScope, session, agent, branch, pins], sig] = value
  return type === 'crew-lan/v2' && label(device) && key(signing) && key(box) && to === null &&
    Number.isSafeInteger(time) && id(nonce) && response === false && advertisedScope === scope &&
    typeof session === 'string' && session.length <= 128 && ['codex', 'claude'].includes(agent) && branch === null &&
    Array.isArray(pins) && pins.length <= 32 && pins.every(key) && typeof sig === 'string' && /^[\w-]{86}$/.test(sig)
}

function cardIdentity(card) {
  const data = card[0].slice()
  data.splice(5, 2) // A fresh timestamp and nonce do not change the advertised identity.
  return hash(JSON.stringify(data))
}

export async function githubSync(dir, { repo, scope, device, issue, force, active }) {
  check(typeof repo === 'string' && /^[a-z0-9-]{1,39}\/[a-z0-9_.-]{1,100}$/i.test(repo) &&
    !['.', '..'].includes(repo.split('/')[1]) && label(device) && typeof scope === 'string' && /^[a-f0-9]{64}$/.test(scope) &&
    (issue == null || issue === 0 || number(issue)) && typeof active === 'function', 'Invalid GitHub fallback configuration')
  const requested = issue || null
  const scopeHash = hash(scope)
  const location = hash(JSON.stringify([repo.toLowerCase(), scope, device, requested]))
  const path = join(dir, 'github-' + location + '.json')
  const previous = read(path)
  const idle = { issue: previous?.issue ?? requested }
  if (!active() || (!force && Date.now() - (previous?.checked ?? 0) < interval)) return idle
  const release = syncLock(join(dir, 'github-' + location + '.lock'))
  if (!release) return idle
  const requireActive = () => check(active(), 'GitHub fallback is disabled')
  try {
    const cached = read(path)
    if (!force && Date.now() - (cached?.checked ?? 0) < interval) return { issue: cached.issue }
    requireActive()
    const own = await lanBridge(dir, 'status')
    check(own?.device === device && own.scope === scope && key(own.key), 'LAN fallback identity changed')
    const api = 'repos/' + repo
    const remote = await gh(api)
    check(remote?.private === true && typeof remote.full_name === 'string' && remote.full_name.toLowerCase() === repo.toLowerCase(), 'Expected the configured private GitHub repository')
    requireActive()
    issue = await findIssue(api, requested, '<!-- crew-bridge-scope/v1:' + scopeHash + ' -->', requireActive)
    const state = cached?.issue === issue && cached.key === own.key ? cached : { issue, key: own.key }
    const endpoint = api + '/issues/' + issue + '/comments'
    const prefix = '<!-- crew-bridge/v1:' + scopeHash + ':'
    const rows = await list(endpoint + '?per_page=100')
    const existing = new Set(rows.map(row => row.body))
    const incoming = rows.map(row => [row.body, decode(prefix, row.body)]).filter(([, item]) => item)
    const seen = new Map(Object.entries(state.seen ?? {}).filter(([, at]) => Date.now() - at < 8 * cardLifetime))
    const awaiting = state.awaiting ?? {}
    const persist = () => {
      requireActive()
      save(path, { ...state, seen: Object.fromEntries(seen), awaiting })
    }
    const post = async body => {
      if (existing.has(body)) return
      requireActive()
      const reply = await gh(endpoint, { method: 'POST', input: { body } })
      check(reply?.body === body, 'Unexpected GitHub comment response')
      existing.add(body)
    }

    const known = new Map(own.peers.map(peer => [peer.key, peer.lastSeen]))
    for (const [, [kind, data]] of incoming) {
      if (kind !== 'card' || !cardData(data, scope) || data[0][2] === own.key) continue
      const peer = data[0][2]
      const issued = data[0][5]
      if ((known.get(peer) ?? 0) >= issued) continue
      requireActive()
      try {
        const panel = await lanBridge(dir, 'import', { card: data, pin: false })
        const accepted = panel.peers.find(row => row.key === peer)
        if (accepted) known.set(peer, accepted.lastSeen)
      } catch { /* Invalid or stale card. */ }
    }
    const card = await lanBridge(dir, 'card', { public: true })
    check(cardData(card, scope) && card[0][1] === device && card[0][2] === own.key && card[0][9] === own.session, 'Invalid public GitHub fallback card')
    const identity = cardIdentity(card)
    const registered = incoming.some(([body, [kind, data]]) => kind === 'card' && body === state.card?.body &&
      cardData(data, scope) && cardIdentity(data) === identity && Date.now() - data[0][5] < cardLifetime)
    if (!registered) {
      // Save the exact signed body before delivery so a response lost after posting can be retried safely.
      if (state.card?.identity !== identity || Date.now() - state.card.at >= cardLifetime) {
        state.card = { identity, at: Date.now(), body: encode(prefix, 'card', card) }
        persist()
      }
      await post(state.card.body)
    }

    for (const [digest, body] of Object.entries(awaiting)) {
      await post(body)
      seen.set(digest, Date.now())
      delete awaiting[digest]
      persist()
    }
    for (const [body, [kind, data]] of incoming) {
      if (kind !== 'packet' || !envelope(data) || data.to !== own.key || body !== packetBody(prefix, data)) continue
      const digest = hash(body)
      if (seen.has(digest)) continue
      requireActive()
      let ack
      try { ack = await lanBridge(dir, 'receive', data) } catch { continue }
      if (ack) {
        check(envelope(ack) && ack.from === own.key && ack.to === data.from && ack.id === data.id, 'Invalid LAN fallback acknowledgement')
        awaiting[digest] = packetBody(prefix, ack)
        persist()
        await post(awaiting[digest])
        delete awaiting[digest]
      }
      seen.set(digest, Date.now())
    }

    for (const data of await lanBridge(dir, 'outbox')) {
      check(envelope(data) && data.from === own.key, 'Invalid LAN fallback packet')
      const latest = await lanBridge(dir, 'status')
      check(latest?.key === own.key, 'LAN fallback identity changed')
      if (latest.peers.some(peer => peer.key === data.to && peer.online)) continue
      // Reconstruct a fixed wire shape so unexpected local fields never reach GitHub.
      await post(packetBody(prefix, data))
    }
    state.checked = Date.now()
    persist()
    return { issue }
  } finally {
    release()
  }
}
