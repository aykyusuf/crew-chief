// The mascot in the terminal (mascot.terminal, hooks/src/terminal-mascot.js): pure functions, no Claude Code API, so
// tests/terminal-mascot-logic.test.mjs can run them with plain Node.
//
// The terminal has no Svg; its band draws the mascot as a Raster, a fixed box of cells, each a glyph with a foreground
// and a background. Two sizes (mascot.terminal.size): large, each cell a half block (▀ / ▄) holding two pixels one
// above the other, so 12 x 8 pixels are 12 cells by 4 rows; small (the default), each cell a quadrant block (▘ ▝ ▀ ▖ ▌
// ▞ ▛ ▗ ▚ ▐ ▜ ▄ ▙ ▟ █) of four quarters, a quarter one pixel wide and two pixels tall (a quarter is twice as tall as it
// is wide, so the figure keeps its shape), so the same pixels are 6 cells by 2 rows. The pixels come from
// data/terminal-mascot.json, written from assets/mascot/*.svg by tools/build_terminal_mascot.py; both sizes' cells are
// made from them once, when the file is read. The file is still checked here before use (a malformed one draws
// nothing).
import { MASCOT_STATES, mascotPick } from './mascot-logic.mjs'

export const TM_KEY = 'crew-mascot' // the Raster's key in the band (what $.ui.blit names)
// Shown only where the band has room for it beside its own text: the band at least TM_MIN_COLUMNS cells wide (and the
// text beside the mascot at least TM_MIN_TEXT of them), and at least TM_MIN_ROWS rows of room (the mascot then takes
// half of them at most). Below either it is not drawn at all, the band is drawn as without it. These are the large
// size's; the small one's are in TM_GATES.
export const TM_MIN_COLUMNS = 80
export const TM_MIN_TEXT = 66
export const TM_MIN_ROWS = 8
export const TM_GAP = 1 // cells between the mascot and the band's text
// mascot.terminal.size: small (6 x 2 cells of quadrant blocks, the default) or large (12 x 4 cells of half blocks).
export const TM_SIZES = ['small', 'large']
// The gates by size: `columns` and `rows` the least room, `share` the most of the rows the mascot may take (1: all,
// 2: half). Small: 6 cells, the gap and TM_MIN_TEXT of text; 2 rows, beside a band of two.
export const TM_GATES = {
  large: { columns: TM_MIN_COLUMNS, rows: TM_MIN_ROWS, share: 2 },
  small: { columns: 6 + TM_GAP + TM_MIN_TEXT, rows: 2, share: 1 },
}
export const TM_DEFAULT_COLOR = 0x01000000 // the terminal's own colour: a pixel with nothing in it is transparent
const UPPER = 0x2580 // ▀
const LOWER = 0x2584 // ▄
const SPACE = 0x20
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

// Bytes -> standard padded base64 (no Buffer or toBase64 needed in the hooks' runtime).
export function tmBase64(bytes) {
  let out = ''
  let i = 0
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63]
  }
  const rest = bytes.length - i
  if (rest === 1) {
    const n = bytes[i] << 16
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + '=='
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8)
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + '='
  }
  return out
}

// One cell from its two pixels (a colour 0x00RRGGBB, or undefined for an empty pixel) -> [codePoint, fg, bg].
export function tmCell(top, bottom) {
  if (top === undefined && bottom === undefined) return [SPACE, TM_DEFAULT_COLOR, TM_DEFAULT_COLOR]
  if (bottom === undefined) return [UPPER, top, TM_DEFAULT_COLOR]
  if (top === undefined) return [LOWER, bottom, TM_DEFAULT_COLOR]
  return [UPPER, top, bottom]
}

// A frame's pixels (one character each, row-major, `.` empty, else the palette index in base 36) -> the Raster's
// `cells`: columns * rows little-endian u32 triplets [codePoint, foreground, background], base64.
export function tmCells(pixels, columns, rows, palette) {
  const bytes = new Uint8Array(columns * rows * 12)
  const px = (x, y) => {
    const ch = pixels[y * columns + x]
    return ch === '.' ? undefined : palette[DIGITS.indexOf(ch)]
  }
  let o = 0
  for (let r = 0; r < rows; r++) {
    for (let x = 0; x < columns; x++) {
      for (const word of tmCell(px(x, 2 * r), px(x, 2 * r + 1))) {
        bytes[o++] = word & 0xff
        bytes[o++] = (word >>> 8) & 0xff
        bytes[o++] = (word >>> 16) & 0xff
        bytes[o++] = (word >>> 24) & 0xff
      }
    }
  }
  return tmBase64(bytes)
}

// ---- the small size: quadrant blocks ---------------------------------------------------------------------------------
// The glyph of each mask of lit quarters (upper left 1, upper right 2, lower left 4, lower right 8): the quarters drawn
// in the foreground, the rest in the background.
export const TM_QUADS = [0x20, 0x2598, 0x259d, 0x2580, 0x2596, 0x258c, 0x259e, 0x259b, 0x2597, 0x259a, 0x2590, 0x259c, 0x2584, 0x2599, 0x259f, 0x2588]
// Lightness (0-255000; transparent the lightest of all): the darker colour wins a tie, so a one-pixel eye or prop line
// of ink is kept where it shares a quarter with the body. Ink: a colour darker than TM_INK (the drawings' black).
const light = (c) => (c === undefined ? Infinity : 299 * ((c >> 16) & 255) + 587 * ((c >> 8) & 255) + 114 * (c & 255))
const TM_INK = 64_000
const ink = (c) => light(c) < TM_INK
// A pixel's cost of being shown in another colour: the squared RGB distance between two colours of the same kind; a
// pixel moved across kinds (transparent and a colour, ink and a light colour) costs HOLE, more than all the colour
// error a cell can hold, so the silhouette and the ink lines are kept wherever two colours allow it; and an ink pixel
// lost costs more than three (HOLE + the two pixels of one quarter of outline), so an eye at the edge of the head is
// kept even when its own quarter and one quarter of outline beside it must give way.
const MAX_D = 3 * 255 * 255
const HOLE = 8 * MAX_D + 1
const INK_LOST = 3 * HOLE + 1
function pxCost(px, to) {
  if (px === to) return 0
  if (px !== undefined && ink(px) && (to === undefined || !ink(to))) return INK_LOST
  if (px === undefined || to === undefined || ink(px) !== ink(to)) return HOLE
  const dr = ((px >> 16) & 255) - ((to >> 16) & 255)
  const dg = ((px >> 8) & 255) - ((to >> 8) & 255)
  const db = (px & 255) - (to & 255)
  return dr * dr + dg * dg + db * db
}

// One cell from its four quarters (upper left, upper right, lower left, lower right), each a list of its pixels (a
// colour 0x00RRGGBB, or undefined for an empty pixel) -> [codePoint, fg, bg]. A cell shows two colours at most: of
// the colours in it (transparent counted as one, drawn as the terminal's own background), the pair that shows its
// pixels with the least error, each quarter in the nearer of the two. Ties: between pairs, the one with the darker
// colour; within a quarter, the colour it holds (the darker when it holds both: an eye beside the body, the body beside
// a hole), or when it holds neither, the one that is not ink (a quarter of outline filled in the body's colour).
export function tmQuadCell(quads) {
  const colours = []
  for (const q of quads) for (const px of q) if (!colours.includes(px)) colours.push(px)
  if (colours.length === 1) return colours[0] === undefined ? [SPACE, TM_DEFAULT_COLOR, TM_DEFAULT_COLOR] : [TM_QUADS[15], colours[0], TM_DEFAULT_COLOR]
  // Darkest first (transparent last), so a tie between pairs keeps the first, the darker.
  colours.sort((a, b) => light(a) - light(b))
  let best
  for (let i = 0; i < colours.length; i++) {
    for (let j = i + 1; j < colours.length; j++) {
      const dark = colours[i] // the darker of the two, the foreground (never transparent: transparent sorts last)
      const back = colours[j]
      let mask = 0
      let cost = 0
      quads.forEach((q, k) => {
        const toDark = q.reduce((s, px) => s + pxCost(px, dark), 0)
        const toBack = q.reduce((s, px) => s + pxCost(px, back), 0)
        let pick = toDark < toBack
        if (toDark === toBack) {
          const hasDark = q.includes(dark)
          const hasBack = q.includes(back)
          pick = hasDark || hasBack ? hasDark : ink(dark) && back !== undefined && !ink(back) ? false : true
        }
        if (pick) mask |= 1 << k
        cost += Math.min(toDark, toBack)
      })
      if (best === undefined || cost < best.cost) best = { cost, mask, dark, back }
    }
  }
  return [TM_QUADS[best.mask], best.dark, best.back === undefined ? TM_DEFAULT_COLOR : best.back]
}

// A frame's pixels (as tmCells reads them, `columns` x `rows * 2`) -> the small size's `cells`: ceil(columns / 2) x
// ceil(rows / 2) cells, each 2 pixels wide and 4 tall (a quarter a column of two pixels); pixels past the edge are empty.
export function tmQuadCells(pixels, columns, rows, palette) {
  const cols = Math.ceil(columns / 2)
  const qrows = Math.ceil(rows / 2)
  const height = rows * 2
  const bytes = new Uint8Array(cols * qrows * 12)
  const px = (x, y) => {
    if (x >= columns || y >= height) return undefined
    const ch = pixels[y * columns + x]
    return ch === '.' ? undefined : palette[DIGITS.indexOf(ch)]
  }
  let o = 0
  for (let r = 0; r < qrows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = 2 * c
      const y = 4 * r
      const quads = [
        [px(x, y), px(x, y + 1)],
        [px(x + 1, y), px(x + 1, y + 1)],
        [px(x, y + 2), px(x, y + 3)],
        [px(x + 1, y + 2), px(x + 1, y + 3)],
      ]
      for (const word of tmQuadCell(quads)) {
        bytes[o++] = word & 0xff
        bytes[o++] = (word >>> 8) & 0xff
        bytes[o++] = (word >>> 16) & 0xff
        bytes[o++] = (word >>> 24) & 0xff
      }
    }
  }
  return tmBase64(bytes)
}

// A pose's tick (its timer's period): its own tickMs, TM_TICK_FLOOR_MS at least.
export const TM_TICK_FLOOR_MS = 80
export const TM_TICK_MAX_MS = 2000
export function tmTick(state) {
  const t = state && Number(state.tickMs)
  return Number.isFinite(t) ? Math.min(TM_TICK_MAX_MS, Math.max(TM_TICK_FLOOR_MS, t)) : TM_TICK_MAX_MS
}

// The setting's text -> 'small' | 'large', or undefined.
export function tmSize(text) {
  const w = String(text ?? '').trim().toLowerCase()
  return TM_SIZES.includes(w) ? w : undefined
}

// The parsed data (tmParse) at a size: large is the data itself, small (and anything else) its `small` copy.
export function tmSized(data, size) {
  if (!data) return undefined
  return size === 'large' ? data : data.small
}

// The data file's text -> { columns, rows, states: Map(state -> { cells: [base64 per frame], ticks, tickMs }), small },
// or undefined when anything in it is off (the mascot is then not drawn). Each pose plays at its drawing's own speed:
// `ticks` the frame of each tick, `tickMs` the tick's length (the build step takes it from the drawing's own steps,
// TM_TICK_FLOOR_MS at least).
export function tmParse(text) {
  let d
  try {
    d = JSON.parse(String(text))
  } catch (err) {
    return undefined
  }
  if (!d || typeof d !== 'object' || d.version !== 2) return undefined
  const { columns, rows, palette, states } = d
  const whole = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi
  if (!whole(columns, 1, 64) || !whole(rows, 1, 16)) return undefined
  if (!Array.isArray(palette) || palette.length === 0 || palette.length > DIGITS.length) return undefined
  if (!palette.every((c) => typeof c === 'string' && /^#[0-9A-Fa-f]{6}$/.test(c))) return undefined
  const colours = palette.map((c) => parseInt(c.slice(1), 16))
  if (!states || typeof states !== 'object') return undefined
  const ok = new RegExp(`^[.${DIGITS.slice(0, palette.length)}]*$`)
  const out = new Map()
  const small = new Map()
  for (const name of MASCOT_STATES) {
    const s = states[name]
    if (s === undefined) continue
    if (!s || !Array.isArray(s.frames) || !Array.isArray(s.ticks) || s.frames.length === 0 || s.ticks.length === 0) return undefined
    if (s.frames.some((f) => typeof f !== 'string' || f.length !== columns * rows * 2 || !ok.test(f))) return undefined
    if (s.ticks.some((i) => !whole(i, 0, s.frames.length - 1)) || !whole(s.tickMs, TM_TICK_FLOOR_MS, TM_TICK_MAX_MS)) return undefined
    out.set(name, { cells: s.frames.map((f) => tmCells(f, columns, rows, colours)), ticks: s.ticks.slice(), tickMs: s.tickMs })
    small.set(name, { cells: s.frames.map((f) => tmQuadCells(f, columns, rows, colours)), ticks: s.ticks.slice(), tickMs: s.tickMs })
  }
  if (out.size === 0) return undefined
  // The large size (half blocks) is the data itself; `small` the quadrant cells of the same frames (tmSized).
  return { columns, rows, states: out, small: { columns: Math.ceil(columns / 2), rows: Math.ceil(rows / 2), states: small } }
}

// The frame (index into cells) of a state `elapsed` ms after it started, at its own tick; the cycle repeats.
export function tmFrame(state, elapsed) {
  if (!state || !Array.isArray(state.ticks) || state.ticks.length === 0) return 0
  const e = Number(elapsed)
  const n = Math.floor((Number.isFinite(e) && e > 0 ? e : 0) / tmTick(state))
  return state.ticks[n % state.ticks.length]
}

// One state of those in the data, with `rand` (Math.random or mascotRng(seed)).
export function tmPick(data, rand = Math.random) {
  return data && data.states instanceof Map ? mascotPick([...data.states.keys()], rand) : undefined
}

// ---- image mode: the real drawings, where the terminal draws pictures (mascot.terminal.look) -------------------------
// mascot.terminal.look: auto (the default: the drawings as pictures where the terminal is known to draw them, blocks
// elsewhere), image (pictures also where the terminal is not known, e.g. over ssh, where its name does not reach the
// session), blocks (always the block Raster). A picture is an `Image` leaf of the same box of cells as the size's
// Raster (small 6 x 2, large 12 x 4: the frames are 144 x 96 pixels, 3:2, and a cell is about 1:2, so they fill it),
// moved by $.ui.blit swapping its PNG. The engine draws an Image on kitty, Ghostty and iTerm2 3.5+ under the
// fullscreen layout and only its alt text elsewhere, and says nothing about which one this terminal is, so the
// terminal is told by the environment it started the session with (tmImageTerminal).
export const TM_LOOKS = ['auto', 'image', 'blocks']
export const TM_IMAGE_BOX = { small: { columns: 6, rows: 2 }, large: { columns: 12, rows: 4 } }
export const TM_IMAGE_ALT = 'mascot' // what the Image says where it is not drawn (it should never be: see tmUseImage)
export const TM_IMAGE_MAX_BYTES = 2 * 1024 * 1024 // an Image source's decoded bytes, at most (ImageSource)

// The setting's text -> 'auto' | 'image' | 'blocks', or undefined.
export function tmLook(text) {
  const w = String(text ?? '').trim().toLowerCase()
  return TM_LOOKS.includes(w) ? w : undefined
}

// Whether the terminal draws Image pictures, from its environment: { termProgram, termVersion, term, kitty, tmux }
// (TERM_PROGRAM, TERM_PROGRAM_VERSION, TERM, KITTY_WINDOW_ID, TMUX) -> 'yes' (kitty, Ghostty, iTerm2 3.5 or later),
// 'no' (inside tmux or screen, which pass no pictures on by default; any other terminal that names itself: Warp,
// Terminal.app, VS Code, WezTerm, an iTerm2 before 3.5), or 'unknown' (nothing tells: e.g. over ssh).
export function tmImageTerminal(env = {}) {
  const str = (v) => (typeof v === 'string' ? v.trim() : '')
  const program = str(env.termProgram)
  const term = str(env.term).toLowerCase()
  if (str(env.tmux) !== '' || term.startsWith('screen') || term.startsWith('tmux') || program.toLowerCase() === 'tmux') return 'no'
  if (program !== '') {
    const p = program.toLowerCase()
    if (p === 'ghostty' || p === 'kitty') return 'yes'
    if (p === 'iterm.app') {
      const m = /^(\d+)\.(\d+)/.exec(str(env.termVersion))
      if (!m) return 'unknown'
      const [major, minor] = [Number(m[1]), Number(m[2])]
      return major > 3 || (major === 3 && minor >= 5) ? 'yes' : 'no'
    }
    return 'no'
  }
  if (term === 'xterm-kitty' || term === 'xterm-ghostty' || str(env.kitty) !== '') return 'yes'
  return 'unknown'
}

// Whether this drawing shows the mascot as an Image: the surface has Image, the terminal draws the fullscreen layout
// (`viewport.isFullscreen`; iTerm2 draws pictures only there, and a main-screen terminal is not trusted with them),
// the look is not blocks, and the terminal is known to draw pictures (auto), or at least not known not to (image).
// `refused`: an Image of this session already drew its alt text (the next drawing is blocks).
export function tmUseImage({ look, terminal, fullscreen, hasImage, refused } = {}) {
  if (hasImage !== true || fullscreen !== true || refused === true) return false
  const l = tmLook(look) ?? 'auto'
  if (l === 'blocks') return false
  return terminal === 'yes' || (l === 'image' && terminal === 'unknown')
}

// A base64 PNG -> whether it is one (its signature, then an IHDR chunk, as the engine checks) and small enough for an
// Image source.
const PNG_HEAD = 'iVBORw0KGgoAAAANSUhEU' // 89 P N G \r \n 1a \n, then 00 00 00 0d I H D R
export function tmPngOk(b64) {
  if (typeof b64 !== 'string' || !b64.startsWith(PNG_HEAD) || b64.length % 4 !== 0) return false
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return false
  return (b64.length / 4) * 3 <= TM_IMAGE_MAX_BYTES
}

// The image data file's text (data/terminal-mascot-image.json) -> { width, height, states: Map(state -> { sources:
// [{ png }], ticks, tickMs }), sized }, or undefined when anything in it is off (the blocks are drawn then).
export function tmImageParse(text) {
  let d
  try {
    d = JSON.parse(String(text))
  } catch (err) {
    return undefined
  }
  if (!d || typeof d !== 'object' || d.version !== 1) return undefined
  const whole = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi
  if (!whole(d.width, 1, 2048) || !whole(d.height, 1, 2048) || !d.states || typeof d.states !== 'object') return undefined
  const states = new Map()
  for (const name of MASCOT_STATES) {
    const s = d.states[name]
    if (s === undefined) continue
    if (!s || !Array.isArray(s.frames) || !Array.isArray(s.ticks) || s.frames.length === 0 || s.ticks.length === 0) return undefined
    if (!s.frames.every(tmPngOk)) return undefined
    if (s.ticks.some((i) => !whole(i, 0, s.frames.length - 1)) || !whole(s.tickMs, TM_TICK_FLOOR_MS, TM_TICK_MAX_MS)) return undefined
    states.set(name, { sources: s.frames.map((png) => ({ png })), ticks: s.ticks.slice(), tickMs: s.tickMs })
  }
  if (states.size === 0) return undefined
  // Each size's box of cells, made once (the same object each drawing, so a redraw keeps the running timer).
  const sized = {}
  for (const [size, box] of Object.entries(TM_IMAGE_BOX)) sized[size] = { image: true, columns: box.columns, rows: box.rows, states }
  return { width: d.width, height: d.height, states, sized }
}

// The parsed image data at a size: { image: true, columns, rows, states } (the size's box of cells; small when the
// size is anything else).
export function tmImageSized(data, size) {
  if (!data || !data.sized) return undefined
  return data.sized[tmSize(size) ?? 'small']
}

// ---- when it shows (mascot.terminal: off | working | always) ------------------------------------------------------
export const TM_MODES = ['off', 'working', 'always']

// The setting's text -> 'off' | 'working' | 'always', or undefined. `on` (and true/yes), the value before `always`
// existed, reads as always.
export function tmMode(text) {
  const w = String(text ?? '').trim().toLowerCase()
  if (TM_MODES.includes(w)) return w
  if (w === 'on' || w === 'true' || w === 'yes') return 'always'
  if (w === 'false' || w === 'no') return 'off'
  return undefined
}

// ---- idle: no turn running (mode always) ----------------------------------------------------------------------------
// Greeting and walking take turns, each for TM_IDLE_POSE_MS, the plain drawing then the -fluid one, each at its own
// speed (as while working: idle only changes which poses play).
export const TM_IDLE_STATES = ['greeting', 'walking', 'greeting-fluid', 'walking-fluid']
export const TM_IDLE_POSE_MS = 6000

// The idle pose `elapsed` ms after the idle time began: { state, frame }, or undefined when the data has none of the
// idle drawings.
export function tmIdlePose(data, elapsed) {
  const state = tmIdleState(data && data.states instanceof Map ? data.states : undefined, elapsed)
  if (state === undefined) return undefined
  const e = Number(elapsed)
  const t = Number.isFinite(e) && e > 0 ? e : 0
  return { state, frame: tmFrame(data.states.get(state), t % TM_IDLE_POSE_MS) }
}

// The idle drawing `elapsed` ms after the idle time began, of those `states` (a Map or a list of names) holds, or
// undefined when it holds none. The terminal's rotation, also used by the Desktop mascot (mascot.on always), whose
// Svg moves by itself: only the drawing changes, every TM_IDLE_POSE_MS.
export function tmIdleState(states, elapsed) {
  const has = states instanceof Map ? (s) => states.has(s) : Array.isArray(states) ? (s) => states.includes(s) : () => false
  const list = TM_IDLE_STATES.filter(has)
  if (list.length === 0) return undefined
  const e = Number(elapsed)
  const t = Number.isFinite(e) && e > 0 ? e : 0
  return list[Math.floor(t / TM_IDLE_POSE_MS) % list.length]
}

// ---- working: the pose follows what the turn does now ---------------------------------------------------------------
const READ_TOOLS = new Set(['Read', 'NotebookRead', 'WebFetch', 'LS'])
const SEARCH_TOOLS = new Set(['Grep', 'Glob', 'WebSearch', 'ToolSearch'])
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const SHELL_TOOLS = new Set(['Bash', 'BashOutput', 'KillShell', 'KillBash', 'PowerShell'])
const HELPER_TOOLS = new Set(['Agent', 'Task'])
// A shell command that runs tests: a test runner by name, `<tool> test`, `--test`, or a test file.
const TEST_COMMAND =
  /(^|[\s/;&|(])(pytest|jest|vitest|mocha|rspec|phpunit|ctest|tox|playwright\s+test)\b|\b(npm|pnpm|yarn|bun|deno|go|cargo|dotnet|mix|swift|flutter|gradle|mvn|make|plugin)\s+(run\s+)?test\b|\s--test\b|\btests?\/\S*test|\btest_\w+\.py\b|\.test\.[cm]?[jt]s\b/

// A tool call (its tool name, and for a shell its command) -> the pose that shows it; no call -> thinking. Searching
// is asked for first where the data has it (the bundled drawings do not: reading stands in).
export function tmToolState(tool, command) {
  const name = typeof tool === 'string' ? tool : ''
  if (name === '') return 'thinking'
  if (HELPER_TOOLS.has(name)) return 'directing-helpers'
  if (READ_TOOLS.has(name)) return 'reading'
  if (SEARCH_TOOLS.has(name)) return 'searching'
  if (WRITE_TOOLS.has(name)) return 'writing'
  if (SHELL_TOOLS.has(name)) return typeof command === 'string' && TEST_COMMAND.test(command) ? 'testing' : 'running-commands'
  return 'using-tool'
}

// What the turn does now, from the main loop's tool calls: the latest still running, else the last one for
// `lingerMs` after it ended (no flicker to thinking between two calls), else nothing (thinking).
// `calls`: [{ tool, command }] running, oldest first; `last`: { tool, command, at } or undefined.
export function tmActivity(calls, last, now, lingerMs) {
  if (Array.isArray(calls) && calls.length > 0) return calls[calls.length - 1]
  if (last && Number.isFinite(last.at) && now - last.at >= 0 && now - last.at < lingerMs) return last
  return undefined
}

// The working pose in the data: subagents running -> directing-helpers, else the activity's pose, else thinking;
// `fluid` asks for the -fluid drawing first (picked once a turn). Undefined only when the data has nothing usable.
export function tmWorkState(data, { activity, helpers, fluid } = {}) {
  if (!data || !(data.states instanceof Map) || data.states.size === 0) return undefined
  const want = helpers > 0 ? 'directing-helpers' : tmToolState(activity?.tool, activity?.command)
  const chain = want === 'searching' ? ['searching', 'reading', 'thinking'] : [want, 'thinking']
  for (const s of chain) {
    const pair = fluid ? [s + '-fluid', s] : [s, s + '-fluid']
    for (const name of pair) if (data.states.has(name)) return name
  }
  return data.states.keys().next().value
}

// Whether the mascot is drawn in this band drawing: { show: true, phase: 'work' | 'idle' } or { show: false, why } (a
// short fixed phrase). `f`: { surface, hasRaster, setting, size, bandOn, asking, props, data } (`size` the
// mascot.terminal.size value, `data` the frames at that size: tmSized or tmImageSized; `hasRaster` whether the
// surface has the element they are drawn with, Raster or Image). Only the terminal draws it, and only where the
// surface's elements include that element: the Desktop and every other surface never get one.
export function tmDecide(f) {
  if (f.surface !== 'terminal') return { show: false, why: 'not the terminal' }
  if (f.hasRaster !== true) return { show: false, why: 'this surface draws no Raster' }
  const mode = tmMode(f.setting)
  if (mode !== 'working' && mode !== 'always') return { show: false, why: 'off' }
  if (f.bandOn !== true) return { show: false, why: 'band off' }
  const p = f.props ?? {}
  if (p.hasSurvey === true) return { show: false, why: 'a survey holds the band' }
  if (p.isWorking !== true && mode !== 'always') return { show: false, why: 'no turn is working' }
  if (p.isCollapsed === true) return { show: false, why: 'band collapsed' }
  if (f.asking === true) return { show: false, why: 'the band is asking a question' }
  const cols = typeof p.bodyColumns === 'number' ? p.bodyColumns : 0
  const rows = typeof p.maxRows === 'number' ? p.maxRows : 0
  const gate = TM_GATES[tmSize(f.size) ?? 'small']
  if (cols < gate.columns || rows < gate.rows) return { show: false, why: 'terminal too small' }
  if (!f.data) return { show: false, why: 'no frames' }
  if (cols - f.data.columns - TM_GAP < TM_MIN_TEXT || f.data.rows > rows / gate.share) return { show: false, why: 'terminal too small' }
  return { show: true, phase: p.isWorking === true ? 'work' : 'idle' }
}
