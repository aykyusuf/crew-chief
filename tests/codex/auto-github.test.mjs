import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { githubSync } from '../../codex/bridge-github.mjs'
import { lanBridge } from '../../codex/bridge-lan.mjs'

const noWindows = { skip: process.platform === 'win32' && 'Fake gh uses a POSIX executable' }
const repo = 'Owner/Example'
const scope = 'c'.repeat(64)
const digest = createHash('sha256').update(scope).digest('hex')
const marker = `<!-- crew-bridge-scope/v1:${digest} -->`
const prefix = `<!-- crew-bridge/v1:${digest}:`
const parse = body => JSON.parse(Buffer.from(body.slice(prefix.length, -4), 'base64url'))
const wire = (kind, data) => prefix + Buffer.from(JSON.stringify([kind, data])).toString('base64url') + ' -->'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'crew-github-auto-'))
  const environment = { HOME: home, USERPROFILE: home, PATH: home }
  const previous = Object.fromEntries(Object.keys(environment).map(k => [k, process.env[k]]))
  Object.assign(process.env, environment)
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(home, { recursive: true, force: true })
  })
  const file = join(home, 'data.json')
  const read = () => JSON.parse(readFileSync(file, 'utf8'))
  const write = data => writeFileSync(file, JSON.stringify(data))
  const change = callback => { const data = read(); callback(data); write(data) }
  const calls = () => readFileSync(join(home, 'calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const rows = issue => read().comments[issue] ?? []
  write({ private: true, full_name: repo, issues: [{ number: 35, title: 'Crew Bridge', state: 'open' }], comments: {} })
  writeFileSync(join(home, 'gh'), `#!${process.execPath}
const assert = require('node:assert/strict')
const fs = require('node:fs')
const args = process.argv.slice(2)
assert.deepEqual(args.slice(0, 3), ['api','--hostname','github.com'])
assert.equal(process.env.GH_PROMPT_DISABLED, '1')
fs.appendFileSync('calls', JSON.stringify(args) + '\\n')
const data = JSON.parse(fs.readFileSync('data.json', 'utf8'))
const save = () => fs.writeFileSync('data.json', JSON.stringify(data))
const endpoint = args[3]
const path = 'repos/${repo}'
const post = args.includes('POST')
const payload = post ? JSON.parse(fs.readFileSync(0, 'utf8')) : null
if (post) assert.deepEqual(args.slice(4), ['--method','POST','--input','-'])
const reply = value => console.log(JSON.stringify(value))
if (endpoint === path) reply({ private: data.private, full_name: data.full_name })
else if (endpoint === path + '/issues' && post) {
  const number = Math.max(...data.issues.map(i => i.number)) + 1
  const issue = { number, state: 'open', ...payload }
  data.issues.push(issue)
  save()
  reply(issue)
} else if (endpoint === path + '/issues?state=open&per_page=100') {
  assert.deepEqual(args.slice(4), ['--paginate','--slurp'])
  if (data.stale > 0) { data.stale--; save(); reply([[]]) }
  else reply([data.issues.slice(-1), data.issues.slice(0, -1)])
} else {
  const match = /^repos\\/Owner\\/Example\\/issues\\/(\\d+)(\\/comments)?(?:\\?per_page=100)?$/.exec(endpoint)
  assert(match)
  const [, id, comments] = match
  if (!comments) reply(data.issues.find(i => i.number === Number(id)))
  else if (post) {
    (data.comments[id] ??= []).push(payload)
    const fail = data.failOnce
    delete data.failOnce
    save()
    if (fail) { console.error('private CLI details'); process.exit(1) }
    reply(payload)
  } else {
    assert.deepEqual(args.slice(4), ['--paginate','--slurp'])
    const rows = data.comments[id] ?? []
    reply([rows.slice(0,1),rows.slice(1)])
  }
}
`, { mode: 0o700 })
  const profile = async (device, projectScope = scope) => {
    const dir = join(home, device)
    mkdirSync(dir)
    const state = await lanBridge(dir, 'lan', {
      localOnly: true, device, scope: projectScope, session: 'session-' + device, agent: 'codex', branch: 'private/branch',
    })
    return { dir, device, key: state.key, scope: projectScope }
  }
  const sync = (profile, options = {}) => githubSync(profile.dir, {
    repo, device: profile.device, scope: profile.scope, force: true, active: () => true, ...options,
  })
  const action = (profile, kind, options = {}) => lanBridge(profile.dir, kind, { localOnly: true, ...options })
  return { profile, sync, action, calls, rows, read, change }
}

test('private issue selection and explicit markerless compatibility', noWindows, async t => {
  const f = fixture(t)
  const a = await f.profile('mac')
  assert.deepEqual(await f.sync(a, { active: () => false }), { issue: null })
  f.change(data => { data.private = false })
  await assert.rejects(f.sync(a), /private GitHub repository/)
  assert.equal(f.calls().length, 1)
  f.change(data => {
    data.private = true
    data.full_name = 'Owner/Other'
  })
  await assert.rejects(f.sync(a), /private GitHub repository/)
  f.change(data => {
    data.full_name = repo
    data.issues.push(
      { number: 36, state: 'open', title: 'Crew Bridge', body: marker, pull_request: {} },
      { number: 37, state: 'closed', title: 'Crew Bridge', body: marker },
      { number: 38, state: 'open', title: 'Crew Bridge', body: marker + 'x' },
    )
  })
  await assert.rejects(f.sync(a, { issue: 36 }), /open GitHub issue/)
  await assert.rejects(f.sync(a, { issue: 37 }), /open GitHub issue/)
  assert.deepEqual(await f.sync(a, { issue: 35 }), { issue: 35 })
  assert.deepEqual(await f.sync(a), { issue: 39 })
  assert.deepEqual(f.read().issues.at(-1), { number: 39, state: 'open', title: 'Crew Bridge', body: marker })
  f.change(data => { data.issues.push({ number: 40, state: 'open', title: 'Crew Bridge', body: marker }) })
  const b = await f.profile('win')
  assert.deepEqual(await f.sync(b), { issue: 39 })
  assert.equal(f.rows(35).length, 1)
  assert.equal(f.rows(39).length, 2)
  assert.equal(f.rows(40).length, 0)
})

test('signed cards, mutual approval, LAN priority, encrypted packets and durable ACK dedup', noWindows, async t => {
  const f = fixture(t)
  const a = await f.profile('mac')
  const b = await f.profile('win')
  const outsider = await f.profile('other', 'd'.repeat(64))
  const [, card] = await Promise.all([f.sync(a, { issue: 35 }), f.action(outsider, 'card', { public: true })])
  const signed = parse(f.rows(35)[0].body)[1]
  assert.equal(signed[0][11], null)
  const forged = structuredClone(signed)
  forged[0][1] = 'forged'
  f.change(data => { data.comments[35].push({ body: wire('card', card) }, { body: wire('card', forged) }) })
  await f.sync(b, { issue: 35 })
  const status = await f.action(b, 'status')
  assert.deepEqual(status.peers.map(peer => [peer.device, peer.pinned]), [['mac', false]])
  await f.sync(a, { issue: 35 })
  await f.action(a, 'accept', { key: b.key })
  await f.action(b, 'accept', { key: a.key })
  await f.sync(a, { issue: 35 })
  await f.sync(b, { issue: 35 })
  await f.sync(a, { issue: 35 })
  assert.equal((await f.action(a, 'status')).peers[0].paired, true)
  const calls = f.calls().length
  await f.sync(a, { issue: 35, force: false })
  assert.equal(f.calls().length, calls)

  const secret = 'Local plaintext $ secret / local/path'
  await f.action(a, 'send', { key: b.key, text: secret })
  const recordFile = join(a.dir, 'lan-' + a.key, b.key + '.card')
  const record = JSON.parse(readFileSync(recordFile, 'utf8'))
  record.lan = await f.action(b, 'card')
  writeFileSync(recordFile, JSON.stringify(record))
  await f.sync(a, { issue: 35 })
  assert.equal(f.rows(35).filter(row => parse(row.body)[0] === 'packet').length, 0)
  delete record.lan
  writeFileSync(recordFile, JSON.stringify(record))
  await f.sync(a, { issue: 35 })
  await f.sync(a, { issue: 35 })
  assert.equal(f.rows(35).filter(row => parse(row.body)[0] === 'packet').length, 1)

  f.change(data => { data.failOnce = true })
  await assert.rejects(f.sync(b, { issue: 35 }), /^Error: GitHub fallback request failed$/)
  await f.sync(b, { issue: 35 })
  await f.sync(b, { issue: 35 })
  await f.sync(a, { issue: 35 })
  assert.equal(f.rows(35).filter(row => parse(row.body)[0] === 'packet').length, 2)
  assert.deepEqual((await f.action(b, 'status')).messages.map(message => message.text), [secret])
  assert.equal((await f.action(a, 'status')).pending, 0)
  const payloads = f.rows(35).map(row => JSON.stringify(parse(row.body))).join('\n')
  assert(!payloads.includes(secret) && !payloads.includes('private/branch'))
  assert(!JSON.stringify(f.calls()).includes(secret))
})

test('concurrent local refresh has one writer and revoked opt-in prevents posting', noWindows, async t => {
  const f = fixture(t)
  const a = await f.profile('mac')
  const script = `
    import { githubSync } from ${JSON.stringify(new URL('../../codex/bridge-github.mjs', import.meta.url).href)}
    const { dir, ...options } = JSON.parse(process.argv[1])
    await githubSync(dir, { ...options, active: () => true })
  `
  const args = ['--input-type=module', '-e', script, JSON.stringify({ ...a, repo, issue: 35, force: true })]
  await Promise.all([promisify(execFile)(process.execPath, args), promisify(execFile)(process.execPath, args)])
  assert.equal(f.rows(35).length, 1)
  const b = await f.profile('win')
  let checks = 0
  await assert.rejects(f.sync(b, { issue: 35, active: () => ++checks <= 3 }), /disabled/)
  assert.equal(f.rows(35).length, 1)
  await f.sync(b, { issue: 35 })
  assert.equal(f.rows(35).length, 2)
})

test('stale issue lists do not cause duplicate creation across sessions', noWindows, async t => {
  const f = fixture(t)
  const a = await f.profile('first')
  const b = await f.profile('second')
  f.change(data => {data.stale = 10})
  assert.equal((await f.sync(a)).issue, 36)
  assert.equal((await f.sync(b)).issue, 36)
  assert.equal(f.read().issues.length, 2)
  assert.equal(f.rows(36).length, 2)
})
test('another machine can find a recently created issue after stale list responses', noWindows, async t => {
  const f = fixture(t)
  const a = await f.profile('third')
  f.change(data => {
    data.stale = 2
    data.issues.push({number: 36, state:'open', title:'Crew Bridge', body:marker})
  })
  assert.equal((await f.sync(a)).issue, 36)
  assert.equal(f.read().issues.length, 2)
})
