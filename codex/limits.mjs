// Only the Codex client handles authentication. Don't read credentials or
// forward the account response (which can include identifiers and offers).
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'

export function windows(result, now = Date.now()) {
  const buckets = result?.rateLimitsByLimitId || {}
  const main = buckets.codex ?? result?.rateLimits
  const values = []
  const add = (bucket, name) => {
    for (const key of ['primary', 'secondary']) {
      const w = bucket?.[key]
      if (!Number.isFinite(w?.usedPercent) || w.usedPercent < 0) continue
      const minutes = Number.isSafeInteger(w.windowDurationMins) && w.windowDurationMins > 0 ? w.windowDurationMins : null
      const reset = Number.isFinite(w.resetsAt) && w.resetsAt > 0 ? w.resetsAt * 1000 : null
      values.push({ name, key, minutes, remaining: Math.max(0, 100-w.usedPercent), reset })
    }
  }
  if (main) add(main, 'Codex')
  for (const [id, bucket] of Object.entries(buckets)) {
    if (id === 'codex' || id === main?.limitId || !bucket) continue
    add(bucket, String(bucket.limitName || id).slice(0, 60))
  }
  return { updated: now, windows: values }
}

function query() {
  return new Promise((resolve, reject) => {
    const child = spawn('codex', ['app-server','--disable','plugins'], {
      cwd: homedir(), stdio: ['pipe','pipe','ignore'], windowsHide: true,
    })
    const lines = createInterface({ input: child.stdout })
    let done = false
    function finish(result) {
      if (done) return
      done = true
      clearTimeout(timeout)
      lines.close()
      child.stdin.end()
      child.kill()
      if (result) resolve(windows(result))
      else reject(new Error('No usage response'))
    }
    const timeout = setTimeout(() => finish(), 5800)
    child.once('error', () => finish())
    child.once('exit', () => finish())
    child.stdin.on('error', () => finish())
    const send = message => child.stdin.write(JSON.stringify(message) + '\n')
    lines.on('line', line => {
      let message
      try { message = JSON.parse(line) } catch { return }
      if (message.id === 1 && message.result) {
        send({ method:'initialized', params:{} })
        send({ id:2, method:'account/rateLimits/read', params:{ excludeResetCreditDetails:true } })
      } else if (message.id === 2) finish(message.result)
      else if (message.id === 1 && message.error) finish()
    })
    send({ id:1, method:'initialize', params:{ clientInfo:{ name:'crew_panel', version:'0.4.1' } } })
  })
}

// One in-flight request, shared among views of the same local server.
export function makeReader(fetch = query, clock = Date.now) {
  let current, pending, lastAttempt = -Infinity
  return async function read(refresh = false) {
    if (pending) return pending
    const age = clock() - lastAttempt
    if (age >= 0 && age < (refresh ? 15000 : 120000)) return current
    lastAttempt = clock()
    pending = fetch().then(data => {
      current = { ...data, unavailable:false }
    }, () => {
      current = { ...current, unavailable:true }
    }).finally(() => { pending = undefined }).then(() => current)
    return pending
  }
}
export const readLimits = makeReader()
