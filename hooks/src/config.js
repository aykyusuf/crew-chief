// /crew-config: one place to see and change the numbers the mod uses (when the compact flow speaks up, how
// the saver asks, how long a question waits). A value is kept in the plugin's store, so it survives the
// session; the environment variable of the same name, when set, still wins (kept for scripts).
// Nothing is written to settings.json. A project can carry its own values in .claude/crew-chief.json (read below the
// environment); the only thing the mod writes there is the compaction question's "don't ask again" (compact.never).
import { perfFileWrite, perfReaderKnown, perfReaderRefresh } from './crew-ui.mjs'
import { DESKTOP_KEYS, SETTINGS, SETTING_KEYS, checkSettings, desktopKey, envName, formatSetting, parseSetting, resolveSetting, storeText } from './config-logic.mjs'

const storeKey = (key) => 'cfg_' + key.replace(/\./g, '_')
// The Desktop settings panel's own copy of a key (desktopKey): cfg_show_ctx_desktop, cfg_panel_style_desktop. Read
// only for a Desktop drawing (surface 'desktop'); the terminal, VS Code and the phones read the shared key alone.
const deskStoreKey = (key) => storeKey(key) + '_desktop'
const onDesk = (key, surface) => surface === 'desktop' && desktopKey(key)

// ---- the time: every part reads it through nowMs($) -------------------------------------------------------------
// `$.clock.now()` is typed as a number, but one Desktop session was seen where another plugin's clock read came out
// NaN. A NaN makes every `now - at < ms` false (a cache or a confirmation always expired, a deadline never reached)
// and every `at + ms` NaN, and `new Date(NaN).toISOString()` throws. So: the host's reading when it is a finite
// number (unchanged, the usual case); else the module's own Date.now() when that is finite; else the last time
// handed out plus CLOCK_STEP_MS per call. The result never goes backwards when the source changes. The counter
// (no usable time at all) only keeps time moving: it runs faster than real time, since one drawing reads it
// several times, so caches expire early and card seconds run fast (the settings' project-file cache reads clockPeek,
// which never steps the counter),
// but every window still ends after a bounded number of reads and none ends on the very next one. It starts at 0
// after a reload, so a time saved by an earlier run lies ahead of it: the guard leaves such entries out.
const CLOCK_STEP_MS = 1000
let clockLast = 0 // the last time handed out
let clockRaw = { type: 'number', text: '', fallback: false } // what the host said last, for /crew-ui why

export async function nowMs($) {
  let v
  try {
    v = await $.clock.now()
  } catch (err) {
    v = undefined
  }
  if (typeof v === 'number' && Number.isFinite(v)) {
    clockRaw = { type: 'number', text: String(v), fallback: false }
    if (v > clockLast) clockLast = v
    return v
  }
  clockRaw = { type: typeof v, text: String(v), fallback: true }
  let d
  try {
    d = Date.now()
  } catch (err) {
    d = undefined
  }
  clockLast = typeof d === 'number' && Number.isFinite(d) && d > clockLast ? d : clockLast + CLOCK_STEP_MS // strictly increasing, so time never freezes
  return clockLast
}

// The time for a cache's age only (the project file's 5 s cache): the host's reading, else Date.now(), else the last
// time handed out, never a step of the counter. A cache read on every setting read must not spend the counter's
// time: with no usable host clock each nowMs call moves it CLOCK_STEP_MS on, and one Desktop drawing reads dozens of
// settings, which ran a 60 s window (the probe) out within one drawing. A cache may see the same time twice; it
// then stays fresh a little longer, which is harmless.
async function clockPeek($) {
  let v
  try {
    v = await $.clock.now()
  } catch (err) {
    v = undefined
  }
  if (typeof v === 'number' && Number.isFinite(v)) return v
  let d
  try {
    d = Date.now()
  } catch (err) {
    d = undefined
  }
  return typeof d === 'number' && Number.isFinite(d) ? Math.max(d, clockLast) : clockLast
}

// The last reading of the host's clock: its typeof, its text, and whether nowMs used the fallback for it.
export function clockReading() {
  return clockRaw
}

// A mod must spell environment variable names as literals in $.env.get, so each one is written out.
async function envRaw($, key) {
  try {
    switch (key) {
      case 'compact.enabled':
        return await $.env.get('CREW_CHIEF_COMPACT')
      case 'compact.arm':
        return await $.env.get('CREW_CHIEF_COMPACT_ARM')
      case 'compact.ask':
        return await $.env.get('CREW_CHIEF_COMPACT_ASK')
      case 'saver.ask':
        return await $.env.get('CREW_CHIEF_SAVER')
      case 'saver.five':
        return await $.env.get('CREW_CHIEF_SAVER_FIVE_HOUR')
      case 'saver.seven':
        return await $.env.get('CREW_CHIEF_SAVER_SEVEN_DAY')
      case 'ask.timeout':
        return await $.env.get('CREW_CHIEF_ASK_TIMEOUT_MIN')
      case 'night.ask':
        return await $.env.get('CREW_CHIEF_NIGHT_ASK_MIN')
      case 'handoff.mode':
        return await $.env.get('CREW_CHIEF_HANDOFF')
      case 'notify.agent':
        return await $.env.get('CREW_CHIEF_NOTIFY_AGENT')
      case 'notify.native':
        return await $.env.get('CREW_CHIEF_NOTIFY_NATIVE')
      case 'notify.min':
        return await $.env.get('CREW_CHIEF_NOTIFY_MIN')
      case 'panel.style':
        return await $.env.get('CREW_CHIEF_PANEL_STYLE')
      case 'panel.click':
        return await $.env.get('CREW_CHIEF_PANEL_CLICK')
      case 'panel.perf':
        return await $.env.get('CREW_CHIEF_PANEL_PERF')
      case 'panel.density':
        return await $.env.get('CREW_CHIEF_PANEL_DENSITY')
      case 'ui.statusline':
        return await $.env.get('CREW_CHIEF_UI_STATUSLINE')
      default:
        return undefined
    }
  } catch (err) {
    return undefined
  }
}

async function storedRaw($, key, desk = false) {
  try {
    return await $.store.get(desk ? deskStoreKey(key) : storeKey(key))
  } catch (err) {
    return undefined
  }
}

// Removes one store key (the store's delete, else an empty value, which every level reads as unset). true when done.
export async function storeDrop($, key) {
  try {
    await $.store.delete(key)
    return true
  } catch (err) {
    try {
      await $.store.set(key, '')
      return true
    } catch (err2) {
      return false
    }
  }
}

// /crew-ui settings reset: every value the Desktop settings panel saved for the Desktop alone is removed, so the
// Desktop follows the shared values again. The keys that held one ({ dropped: [...], ok }).
export async function cfgDesktopReset($) {
  const dropped = []
  let ok = true
  for (const key of DESKTOP_KEYS) {
    const raw = await storedRaw($, key, true)
    if (raw === undefined || raw === null || raw === '') continue
    if (await storeDrop($, deskStoreKey(key))) dropped.push(key)
    else ok = false
  }
  return { dropped, ok }
}

// The settings pane's undo and reset (hooks/src/settings-pane.js, hooks/src/crew-ui.js): the raw Desktop copy of a key (undefined when
// there is none), and putting one back as it was (a value written again, or no copy at all). true when done.
export async function cfgDeskRaw($, key) {
  if (!desktopKey(key)) return undefined
  const raw = await storedRaw($, key, true)
  return raw === undefined || raw === null || raw === '' ? undefined : String(raw)
}

export async function cfgDeskRestore($, key, raw) {
  if (!desktopKey(key)) return false
  if (raw === undefined) return storeDrop($, deskStoreKey(key))
  try {
    await $.store.set(deskStoreKey(key), String(raw))
    return true
  } catch (err) {
    return false
  }
}

// ---- the project file: <project root>/.claude/crew-chief.json -----------------------------------------------------
// Per-project values (flat keys: { "compact.ask": "300k", "compact.never": true }). Read for every setting below the
// environment and above /crew-config's saved value; written only for the compaction "don't ask again" answer.
const PROJECT_TTL_MS = 5000
let projectCache = { at: -Infinity, root: undefined, data: undefined }

async function projectPath($) {
  try {
    const root = await $.session.root()
    return typeof root === 'string' && root !== '' ? `${root.replace(/\/+$/, '')}/.claude/crew-chief.json` : undefined
  } catch (err) {
    return undefined
  }
}

export async function projectConfig($) {
  const now = await clockPeek($)
  const path = await projectPath($)
  if (projectCache.root === path && now - projectCache.at < PROJECT_TTL_MS) return projectCache.data
  let data = {}
  if (path) {
    try {
      if (await $.fs.exists(path)) {
        const parsed = JSON.parse(await $.fs.read(path))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed
      }
    } catch (err) {
      data = {}
    }
  }
  projectCache = { at: now, root: path, data }
  return data
}

// Sets (or, with undefined, removes) one key in the project file, keeping the rest. true when written.
export async function projectConfigSet($, key, value) {
  const path = await projectPath($)
  if (!path) return false
  try {
    projectCache.at = -Infinity
    const data = { ...(await projectConfig($)) }
    if (value === undefined) delete data[key]
    else data[key] = value
    await $.fs.write(path, JSON.stringify(data, null, 2) + '\n')
    projectCache = { at: -Infinity, root: undefined, data: undefined }
    return true
  } catch (err) {
    return false
  }
}

// The value in force and where it came from: { value, source: 'env' | 'project' | 'desktop' | 'saved' | 'default' }.
// `surface`: the surface being drawn (e.surface). Only 'desktop' reads the settings panel's own value (desktopKey);
// any other surface, or none (a command, an event), reads the shared value exactly as before.
export async function cfgState($, key, surface) {
  const project = await projectConfig($)
  const desk = onDesk(key, surface) ? await storedRaw($, key, true) : undefined
  return resolveSetting(key, await envRaw($, key), await storedRaw($, key), project ? project[key] : undefined, desk)
}

export async function cfgGet($, key, surface) {
  return (await cfgState($, key, surface)).value
}

// Saves one value as /crew-config set does (for the short forms other commands offer, such as /crew-ui panel).
// `surface` 'desktop' (the Desktop settings panel, its status line toggle) saves the Desktop's own copy of a
// desktopKey; anything else the shared value. { ok: true, value, source } with the value in force afterwards on
// that surface, or { ok: false, error: 'invalid' | 'store' }.
export async function cfgSet($, key, text, surface) {
  const parsed = parseSetting(key, text)
  if (!parsed.ok) return { ok: false, error: 'invalid' }
  try {
    await $.store.set(onDesk(key, surface) ? deskStoreKey(key) : storeKey(key), storeText(key, parsed.value))
  } catch (err) {
    return { ok: false, error: 'store' }
  }
  const st = await cfgState($, key, surface)
  return { ok: true, value: st.value, source: st.source }
}

// The note a shared value's command adds when the Desktop panel keeps a value of its own for that key ('' when not):
// the command still saved the shared value, which the Desktop does not use until /crew-ui settings reset.
export async function cfgDesktopNote($, key) {
  if (!desktopKey(key)) return ''
  const st = await cfgState($, key, 'desktop')
  return st.source === 'desktop' ? ` The Desktop settings panel keeps its own ${key} (${formatSetting(key, st.value)}), which wins there; /crew-ui settings reset makes the Desktop follow the shared values again.` : ''
}

async function allValues($) {
  const out = {}
  for (const key of SETTING_KEYS) out[key] = (await cfgState($, key)).value
  return out
}

// panel.perf theme|all with no theme mod reading ~/.claude/perf-mode.json (perfReaderKnown): it works as agents.
function perfNote(key, value) {
  if (key !== 'panel.perf' || perfReaderKnown() || (value !== 'theme' && value !== 'all')) return ''
  return ' (works as agents: no theme mod reads ~/.claude/perf-mode.json, see docs/guide/performance.md)'
}

async function listText($) {
  await perfReaderRefresh($).catch(() => false)
  const lines = ['crew-config: the numbers crew-chief uses. Change one with /crew-config set <name> <value>, put one back with /crew-config reset <name> (or all).', '']
  let group = ''
  for (const key of SETTING_KEYS) {
    const def = SETTINGS[key]
    if (def.group !== group) {
      group = def.group
      lines.push(group + ':')
    }
    const st = await cfgState($, key)
    const mark = st.source === 'default' ? '' : st.source === 'env' ? ` [${envName(key)} in the environment wins]` : st.source === 'project' ? ' [this project: .claude/crew-chief.json]' : ' [saved]'
    const desk = desktopKey(key) ? await cfgState($, key, 'desktop') : undefined
    const deskMark = desk && desk.source === 'desktop' ? ` [Desktop panel: ${formatSetting(key, desk.value)}]` : ''
    lines.push(`  ${key} = ${formatSetting(key, st.value)}${mark}${deskMark}${perfNote(key, st.value)}  ${def.what}`)
  }
  const problems = checkSettings(await allValues($))
  if (problems.length > 0) lines.push('', 'Note: ' + problems.join('; ') + '.')
  return lines.join('\n')
}

export async function configSessionStart($) {
  try {
    await $.command.register({ name: 'crew-config', description: 'Show or change crew-chief\'s thresholds (compact, saver, question deadline)', immediate: true, argumentHint: '[set <name> <value> | reset <name>|all]' })
  } catch (err) {
    // The name is taken, or an older Claude Code: the environment variables still work.
  }
}

export function registerConfig(on) {
  on('command.run', { command: 'crew-config' }, async ($, e) => {
    const words = String(e.args || '').trim().split(/\s+/).filter(Boolean)
    const verb = (words[0] || '').toLowerCase()
    if (verb === '' || verb === 'status' || verb === 'list' || verb === 'show') return { text: await listText($) }
    if (verb === 'reset') {
      const target = (words[1] || '').toLowerCase()
      const keys = target === 'all' ? SETTING_KEYS : SETTING_KEYS.includes(target) ? [target] : []
      if (keys.length === 0) return { text: 'crew-config: reset <name> or reset all. Names: ' + SETTING_KEYS.join(', ') + '.' }
      for (const key of keys) {
        try {
          await $.store.set(storeKey(key), '')
        } catch (err) {
          return { text: 'crew-config: the plugin store is not available here, so nothing can be saved or reset (the environment variables still work).' }
        }
      }
      if (keys.includes('panel.perf')) await perfFileWrite($)
      return { text: `crew-config: ${target === 'all' ? 'every value is' : target + ' is'} back to the default${target === 'all' ? '' : ' (' + formatSetting(target, SETTINGS[target].def) + ')'}.` }
    }
    const rest = verb === 'set' ? words.slice(1) : words
    const key = (rest[0] || '').toLowerCase()
    if (!SETTING_KEYS.includes(key)) return { text: `crew-config: "${rest[0] ?? ''}" is not a setting. Names: ${SETTING_KEYS.join(', ')}. /crew-config shows them with what they do.` }
    const raw = rest.slice(1).join(' ')
    const parsed = parseSetting(key, raw)
    if (!parsed.ok) return { text: `crew-config: "${raw}" is not valid for ${key}: ${SETTINGS[key].what}.` }
    try {
      await $.store.set(storeKey(key), storeText(key, parsed.value))
    } catch (err) {
      return { text: 'crew-config: the plugin store is not available here, so the value cannot be saved (use the environment variable instead).' }
    }
    if (key === 'panel.perf') {
      await perfFileWrite($)
      await perfReaderRefresh($).catch(() => false)
    }
    const st = await cfgState($, key)
    const envNote = (st.source === 'env' ? ` ${envName(key)} is set in the environment and still wins (${formatSetting(key, st.value)}).` : '') + perfNote(key, st.value).replace(/^ \((.*)\)$/, ' It $1.')
    const problems = checkSettings(await allValues($))
    return { text: `crew-config: ${key} = ${formatSetting(key, parsed.value)}, saved.${envNote}${await cfgDesktopNote($, key)}${problems.length > 0 ? ' Note: ' + problems.join('; ') + '.' : ''}` }
  })
}
