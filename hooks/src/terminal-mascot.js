// The mascot in the terminal (mascot.terminal: off | working | always, default off): the mascot's pose as a small
// Raster at the left of the crew-chief band, of quadrant blocks 6 cells wide and 2 rows tall (mascot.terminal.size
// small, the default) or of half blocks 12 cells by 4 rows (large). While a turn works the pose follows what the turn
// does now (the main loop's tool call, subagents running); with `always`, between turns greeting and walking take
// turns. Each pose plays at its drawing's own speed (its tickMs), working or idle. The frames are read from
// data/terminal-mascot.json (tools/build_terminal_mascot.py writes them from assets/mascot/*.svg, the drawings the
// Desktop band uses); the pure parts are in hooks/terminal-mascot-logic.mjs.
//
// Image mode (mascot.terminal.look: auto, image, blocks): where the terminal draws pictures (kitty, Ghostty, iTerm2
// 3.5+, fullscreen layout; tmUseImage, told by the environment: the engine has no flag for it) the mascot is an
// `Image` of the same box of cells, the real drawing at its own resolution, every step of its animation
// (data/terminal-mascot-image.json, written by the same build step); a blit swaps its PNG. Everywhere else, and
// whenever that file cannot be read, the block Raster as before. Should an Image blit be refused because the terminal
// draws its alt text, the session goes back to the blocks at the next drawing.
//
// Its own AbovePrompt hook, registered before crew-ui.js's (register.js), so it is the outer one: it takes what the
// band draws (next) and puts the mascot beside it, or alone when the band has nothing to say. Raster exists on the
// terminal alone; the Desktop and every other surface get what the band draws untouched (tmDecide: the surface must
// be the terminal and its elements must have Raster). The animation repaints the mounted Raster with $.ui.blit on one
// $.clock timer at a time (its period the pose's tick, tmTick: set again when the pose changes to one of another
// speed), never redrawing the band; the timer stops when a blit is
// refused (the Raster is gone), a drawing leaves the mascot out, or the phase changes (the next drawing starts the
// new one).
import { cfgGet, nowMs } from './config.mjs'
import { runningAgents } from './compact-flow.mjs'
import { uiAsking, uiCovers } from './crew-ui.mjs'
import { TM_GAP, TM_IMAGE_ALT, TM_KEY, tmActivity, tmDecide, tmFrame, tmIdlePose, tmImageParse, tmImageSized, tmImageTerminal, tmMode, tmParse, tmSize, tmSized, tmTick, tmUseImage, tmWorkState } from './terminal-mascot-logic.mjs'
import { mascotRng } from './mascot-logic.mjs'

const TM_RETRY_MS = 60_000 // a data file that could not be read is tried again after this long
const TM_LINGER_MS = 1500 // a finished tool call's pose stays this long (no flicker to thinking between calls)
const TM_HELPERS_MS = 2000 // how often the running subagents are counted while a turn works
const TM_RECHECK_MS = 2000 // how often a running timer reads mascot.terminal again (turned off: it stops)
let tmData = { at: -Infinity, value: undefined } // the parsed frames (tmParse, both sizes: tmSized), or undefined
let tmImgData = { at: -Infinity, value: undefined } // the parsed pictures (tmImageParse), or undefined
let tmImgRefused = false // an Image blit was refused for drawing its alt text: blocks for the rest of the session
// The phase drawn: { kind: 'work' | 'idle', start, fluid, state, stateAt }. A new object each time the kind changes.
let tmPhase
let tmAnim // { timer, requestId, phase, last } while the mascot moves: the one timer
let tmCalls = [] // the main loop's tool calls running now, oldest first: { tool, command }
let tmLast // the last one that ended: { tool, command, at }
let tmHelpers = { n: 0, at: -Infinity, busy: false } // running subagents, as last counted

function tmStop() {
  try {
    if (tmAnim && tmAnim.timer) tmAnim.timer.cancel()
  } catch (err) {
    // Already stopped.
  }
  tmAnim = undefined
}

// From the mod's one tool.call hook (register.js): a main-loop call starts (returns its token) and ends.
export function tmToolStart(e) {
  if (!e || e.agentId !== undefined || typeof e.tool !== 'string') return undefined
  const call = { tool: e.tool, command: e.tool === 'Bash' && typeof e.command === 'string' ? e.command.slice(0, 500) : '' }
  tmCalls.push(call)
  if (tmCalls.length > 32) tmCalls.shift()
  return call
}

export function tmToolEnd(call, now) {
  if (!call) return
  const i = tmCalls.indexOf(call)
  if (i >= 0) tmCalls.splice(i, 1)
  tmLast = { ...call, at: now }
}

// What the main loop does now (tmActivity over the calls this hook records), for the Desktop mascot's working pose
// (hooks/src/crew-ui.js): { tool, command } or undefined (thinking).
export function tmActivityNow(now) {
  return tmActivity(tmCalls, tmLast, now, TM_LINGER_MS)
}

async function tmLoad($, now) {
  if (tmData.value !== undefined || now - tmData.at < TM_RETRY_MS) return tmData.value
  let value
  try {
    value = tmParse(await $.fs.read(`${$.plugin.root}/data/terminal-mascot.json`))
  } catch (err) {
    value = undefined
  }
  tmData = { at: now, value }
  return value
}

// The pictures, read only when a drawing would show them.
async function tmLoadImage($, now) {
  if (tmImgData.value !== undefined || now - tmImgData.at < TM_RETRY_MS) return tmImgData.value
  let value
  try {
    value = tmImageParse(await $.fs.read(`${$.plugin.root}/data/terminal-mascot-image.json`))
  } catch (err) {
    value = undefined
  }
  tmImgData = { at: now, value }
  return value
}

// Whether this terminal drawing shows the pictures (tmUseImage): the look setting, the Image element, the
// fullscreen layout and the terminal the session started in (its environment).
async function tmWantImage($, e, Image) {
  const look = await cfgGet($, 'mascot.terminal.look', 'terminal')
  const base = { look, fullscreen: e.viewport?.isFullscreen, hasImage: typeof Image === 'function', refused: tmImgRefused }
  // Nothing in the environment can make it true: not read.
  if (!tmUseImage({ ...base, terminal: 'yes' })) return false
  const get = async (read) => {
    try {
      return await read()
    } catch (err) {
      return undefined
    }
  }
  const terminal = tmImageTerminal({
    termProgram: await get(() => $.env.get('TERM_PROGRAM')),
    termVersion: await get(() => $.env.get('TERM_PROGRAM_VERSION')),
    term: await get(() => $.env.get('TERM')),
    kitty: await get(() => $.env.get('KITTY_WINDOW_ID')),
    tmux: await get(() => $.env.get('TMUX')),
  })
  return tmUseImage({ ...base, terminal })
}

// One frame of a pose as the drawn element or a blit names it: an Image's `source`, a Raster's `cells`.
const tmFrameProps = (data, pose) => {
  const s = data.states.get(pose.state)
  return data.image ? { source: s.sources[pose.frame] } : { cells: s.cells[pose.frame] }
}

// Counts the running subagents again when the last count is old; one count at a time.
async function tmCountHelpers($, now) {
  if (tmHelpers.busy || now - tmHelpers.at < TM_HELPERS_MS) return
  tmHelpers.busy = true
  try {
    tmHelpers.n = await runningAgents($)
  } catch (err) {
    tmHelpers.n = 0
  } finally {
    tmHelpers.at = now
    tmHelpers.busy = false
  }
}

// The pose of `phase` at `now`: { state, frame }. While working the state follows the activity, and its frame cycle
// starts when the state changed.
function tmPose(data, phase, now) {
  if (phase.kind === 'idle') return tmIdlePose(data, now - phase.start)
  const state = tmWorkState(data, { activity: tmActivity(tmCalls, tmLast, now, TM_LINGER_MS), helpers: tmHelpers.n, fluid: phase.fluid })
  if (state === undefined) return undefined
  if (state !== phase.state) {
    phase.state = state
    phase.stateAt = now
  }
  return { state, frame: tmFrame(data.states.get(state), now - phase.stateAt) }
}

const poseKey = (p) => `${p.state}:${p.frame}`

// The timer that moves the mascot drawn under `requestId`: one at a time, at the pose's own tick, a blit only when the
// pose or its frame changes. A redraw of the band in the same phase at the same size keeps the timer (and the cycle).
function tmAnimate($, requestId, phase, data, pose) {
  if (tmAnim && tmAnim.requestId === requestId && tmAnim.phase === phase && tmAnim.data === data) {
    tmAnim.last = poseKey(pose)
    return
  }
  tmStop()
  const anim = { timer: undefined, period: 0, requestId, phase, data, last: poseKey(pose), checkedAt: -Infinity }
  // (Re)starts the one timer at `ms`: the old one of this animation is cancelled first.
  const arm = (ms) => {
    try {
      if (anim.timer) anim.timer.cancel()
    } catch (err) {
      // Already stopped.
    }
    anim.period = ms
    anim.timer = $.clock.every(ms, step)
  }
  async function step() {
    if (tmAnim !== anim) return
    if (tmPhase !== phase) return tmStop()
    let now
    try {
      now = await nowMs($)
    } catch (err) {
      return
    }
    // The setting changed without a new drawing of the band: off (or working, between turns) stops the timer.
    if (now - anim.checkedAt >= TM_RECHECK_MS) {
      anim.checkedAt = now
      let mode
      try {
        mode = tmMode(await cfgGet($, 'mascot.terminal', 'terminal'))
      } catch (err) {
        mode = undefined
      }
      if (tmAnim !== anim) return
      if (mode !== 'always' && !(mode === 'working' && phase.kind === 'work')) return tmStop()
    }
    if (phase.kind === 'work') await tmCountHelpers($, now)
    if (tmAnim !== anim) return
    const pose = tmPose(data, phase, now)
    if (!pose) return
    // A pose of another speed: the timer is set again at its tick.
    const tick = tmTick(data.states.get(pose.state))
    if (tick !== anim.period) {
      try {
        arm(tick)
      } catch (err) {
        return tmStop()
      }
    }
    if (poseKey(pose) === anim.last) return
    anim.last = poseKey(pose)
    // Not awaited: a blit resolves once its cells are a painted frame, and the timer's next tick must not wait for
    // that (a later blit folds over one not yet shown). A refusal (the Raster is gone, another size) stops it.
    const stopOnDeny = () => {
      if (tmAnim === anim) tmStop()
    }
    try {
      Promise.resolve($.ui.blit({ requestId, key: TM_KEY, ...tmFrameProps(data, pose), columns: data.columns, rows: data.rows }))
        .then((r) => {
          if (!r || r.deny === undefined) return
          // The terminal draws the Image's alt text, not the picture: blocks from the next drawing on.
          if (data.image && /\balt\b/i.test(String(r.deny))) {
            tmImgRefused = true
            try {
              $.ui.invalidate('ui.render')
            } catch (err) {
              // The next drawing comes anyway.
            }
          }
          stopOnDeny()
        })
        .catch(stopOnDeny)
    } catch (err) {
      stopOnDeny()
    }
  }
  try {
    arm(tmTick(data.states.get(pose.state)))
    tmAnim = anim
  } catch (err) {
    // No timer: the mascot stands still in this frame.
  }
}

export function registerTerminalMascot(on) {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const inner = await next(e)
    try {
      // Before anything else: off the terminal nothing below runs, and nothing of this hook is in the tree.
      if (e.surface !== 'terminal') return inner
      const { Box, Raster, Image } = $.ui.resolve(e)
      const now = await nowMs($)
      const f = {
        surface: e.surface,
        hasRaster: typeof Raster === 'function' && typeof Box === 'function',
        setting: await cfgGet($, 'mascot.terminal', 'terminal'),
        size: tmSize(await cfgGet($, 'mascot.terminal.size', 'terminal')) ?? 'small',
        bandOn: uiCovers(['terminal']),
        asking: uiAsking(),
        props: e.props,
      }
      if (e.props?.isWorking !== true) {
        // No turn: what the last one did is over.
        tmCalls = []
        tmLast = undefined
        tmHelpers = { n: 0, at: -Infinity, busy: false }
      }
      let d = tmDecide({ ...f, data: { columns: 0, rows: 0 } })
      let data
      if (d.show) {
        // The pictures where this terminal draws them and the file reads; the blocks otherwise.
        if (typeof Box === 'function' && (await tmWantImage($, e, Image))) data = tmImageSized(await tmLoadImage($, now), f.size)
        if (data) d = tmDecide({ ...f, hasRaster: true, data })
        else d = tmDecide({ ...f, data: (data = tmSized(await tmLoad($, now), f.size)) })
      }
      if (!d.show) {
        tmStop()
        tmPhase = undefined
        return inner
      }
      if (!tmPhase || tmPhase.kind !== d.phase) tmPhase = { kind: d.phase, start: now, fluid: mascotRng(now)() < 0.5, state: undefined, stateAt: now }
      if (d.phase === 'work') await tmCountHelpers($, now)
      const pose = tmPose(data, tmPhase, now)
      if (!pose) {
        tmStop()
        return inner
      }
      const frame = tmFrameProps(data, pose)
      const mascot = data.image
        ? Image({ key: TM_KEY, source: frame.source, columns: data.columns, rows: data.rows, alt: TM_IMAGE_ALT })
        : Raster({ key: TM_KEY, columns: data.columns, rows: data.rows, cells: frame.cells })
      const kids = [Box({ key: 'band-tm-mascot', flexShrink: 0, children: [mascot] })]
      if (inner !== undefined && inner !== null) kids.push(Box({ key: 'band-tm-body', flexGrow: 1, flexShrink: 1, flexDirection: 'column', children: [inner] }))
      const tree = Box({ key: 'band-tm', flexDirection: 'row', columnGap: TM_GAP, children: kids })
      if (typeof e.requestId === 'string' && e.requestId !== '') tmAnimate($, e.requestId, tmPhase, data, pose)
      return tree
    } catch (err) {
      tmStop()
      return inner // the mascot alone is left out; the band is drawn as usual
    }
  })
}
