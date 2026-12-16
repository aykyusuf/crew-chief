// The optional mascot in the Desktop band (hooks/src/crew-ui.js, `mascot.on`): pure functions, no Claude Code API,
// so tests/mascot-logic.test.mjs can run them with plain Node.
//
// The artwork ships in assets/mascot/ (mascot.dir = bundled) or is read from a folder the person sets (`mascot.dir`,
// a clone of the unofficial Mascot Studio project); either way every file is treated as untrusted input:
//   - only allowlisted working states are read (never asleep, error or done), at <dir>/public/mascot/<state>.svg
//     or <dir>/<state>.svg, and only under that folder (crew-ui.js checks the resolved path);
//   - mascotSanitize keeps a small set of SVG elements, drops script, foreignObject, image, a <use> that points
//     outside the file, every on* attribute, every href that is not a #fragment, @import and url(...) that is not a
//     #fragment; anything else that looks off (a DOCTYPE, an element it does not know, a tag it cannot read,
//     javascript:) rejects the whole file;
//   - mascotAdapt makes the names its own (every class, keyframes name and the data-state scope get a prefix),
//     replaces the Studio's tuning variables with their defaults, sets the size, and writes the still variant
//     (performance mode) and the reduced-motion rule.
import { artPrefix } from './panel-art-logic.mjs'

export const MASCOT_BASE_STATES = ['thinking', 'reading', 'writing', 'using-tool', 'running-commands', 'testing', 'searching', 'walking', 'directing-helpers', 'greeting']
export const MASCOT_STATES = [...MASCOT_BASE_STATES, ...MASCOT_BASE_STATES.map((s) => s + '-fluid')]
export const MASCOT_SIZE = { def: 56, min: 32, max: 96 }
export const MASCOT_MAX_BYTES = 100 * 1024 // a file on disk
export const MASCOT_SOURCE_MAX = 131072 // an Svg's source, as the host caps it
// One band row is about this many CSS pixels on the Desktop app (a card row with its 48 px face counts as three
// rows in the band's budget, UI_CARD_ROW_ROWS in crew-ui.js); used only to decide whether the mascot fits.
export const MASCOT_ROW_PX = 20

// The size setting: a whole number of pixels, clamped to 32-96; anything else -> undefined.
export function mascotSize(value) {
  const w = String(value ?? '').trim().toLowerCase().replace(/\s*px$/, '')
  if (!/^\d{1,4}$/.test(w)) return undefined
  return Math.min(MASCOT_SIZE.max, Math.max(MASCOT_SIZE.min, Number(w)))
}

// When the Desktop mascot shows (mascot.on): off, working (while Claude works on a main turn) or always (between
// turns too, greeting and walking in turn). `on` (and true/yes), the value before `always` existed, reads as working,
// which is what it did then; false/no read as off. Anything else -> undefined.
export const MASCOT_MODES = ['off', 'working', 'always']
export function mascotMode(text) {
  const w = String(text ?? '').trim().toLowerCase()
  if (MASCOT_MODES.includes(w)) return w
  if (w === 'on' || w === 'true' || w === 'yes') return 'working'
  if (w === 'false' || w === 'no') return 'off'
  return undefined
}

// A pose kept at least `holdMs` before the next one replaces it (the Desktop Svg is not swapped on every tool call):
// `prev` { state, at } or undefined, `want` the state asked for now. Returns the { state, at } to draw.
export function mascotHold(prev, want, now, holdMs) {
  if (want === undefined) return prev
  if (!prev || prev.state === undefined) return { state: want, at: now }
  if (prev.state === want) return prev
  return now - prev.at >= holdMs || !(now >= prev.at) ? { state: want, at: now } : prev
}

// The canvas the bundled drawings (and the Mascot Studio set) are drawn on: the root viewBox of every file.
export const MASCOT_CANVAS = [-20, -40, 240, 220]
// The figure sits low on that canvas (its body at y 70-156), so the whole canvas drawn beside the status line puts
// the body below the text. The band: a crop around the body every state shares, full width, centred at y 105; probe
// round 3 (cell 4, 2026-11-28) showed it level with the text. At 56 px wide it is 28 px high.
export const MASCOT_BAND = [-20, 44, 240, 122]
// The states whose artwork leaves the band (a bubble, a prop, helpers above the head; testing-fluid also 4 units
// below it) get a taller crop with the same x, width and centre, so the body stays level and the scale is one; the
// rest use the band. Each holds the file's painted pixels over its whole animation (every keyframe step and 60
// even samples, headless Chrome, union box, 2 units of margin; 2026-11-29), except directing-helpers-fluid (it reaches
// y -35: a box that holds it would be 66 px high, so its top is cut at y 10, to keep the box near the old height).
export const MASCOT_CROPS = {
  thinking: [-20, 28, 240, 154],
  'thinking-fluid': [-20, 18, 240, 174],
  'using-tool': [-20, 26, 240, 158],
  'using-tool-fluid': [-20, 8, 240, 194],
  testing: [-20, 8, 240, 194],
  'testing-fluid': [-20, 8, 240, 194],
  'running-commands-fluid': [-20, 3, 240, 204],
  'directing-helpers-fluid': [-20, 10, 240, 190], // the helpers at the very top are cut (their top reaches y -35); a taller box would be taller than the old one
}

// The crop for one state's file whose own viewBox is `vb` ([x, y, w, h]): the state's box when the file is drawn on
// MASCOT_CANVAS, else undefined (a drawing on another canvas keeps its own viewBox).
export function mascotCrop(state, vb) {
  if (!Array.isArray(vb) || vb.length !== 4 || vb.some((n, i) => n !== MASCOT_CANVAS[i])) return undefined
  return MASCOT_CROPS[state] ?? MASCOT_BAND
}

// The rows of the band a mascot box this many px high takes (at least one).
export function mascotRows(size) {
  const n = Number(size)
  return Math.max(1, Math.ceil((Number.isFinite(n) ? n : MASCOT_SIZE.def) / MASCOT_ROW_PX))
}

// The folder setting as typed -> an absolute path without trailing slashes (`~` is the home folder), or undefined.
export function mascotDir(raw, home) {
  let d = String(raw ?? '').trim()
  if (d === '' || /[\u0000-\u001f\u007f]/.test(d)) return undefined
  if (d === '~' || d.startsWith('~/')) {
    if (typeof home !== 'string' || home === '') return undefined
    d = home.replace(/\/+$/, '') + d.slice(1)
  }
  if (!d.startsWith('/')) return undefined
  d = d.replace(/\/+$/, '')
  return d === '' ? undefined : d
}

// Where one state's file may be: the clone's public/mascot/ folder first, then the folder itself.
export function mascotPaths(dir, state) {
  if (!MASCOT_STATES.includes(state)) return []
  return [`${dir}/public/mascot/${state}.svg`, `${dir}/${state}.svg`]
}

// Whether a resolved file path lies under the resolved folder.
export function mascotInside(file, dir) {
  if (typeof file !== 'string' || typeof dir !== 'string' || dir === '') return false
  const root = dir.replace(/\/+$/, '') + '/'
  return file.startsWith(root) && !file.slice(root.length).split('/').includes('..')
}

// A small seeded generator (mulberry32): the same seed gives the same numbers in [0, 1).
export function mascotRng(seed) {
  let a = Number(seed) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// One state from those that exist (allowlisted only), with `rand` (Math.random or mascotRng(seed)); undefined
// when none is usable.
export function mascotPick(available, rand = Math.random) {
  const list = MASCOT_STATES.filter((s) => Array.isArray(available) && available.includes(s))
  if (list.length === 0) return undefined
  const r = Number(rand())
  const i = Math.floor((Number.isFinite(r) && r >= 0 && r < 1 ? r : 0) * list.length)
  return list[Math.min(list.length - 1, i)]
}

function utf8Length(text) {
  let n = 0
  for (const ch of text) {
    const c = ch.codePointAt(0)
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4
  }
  return n
}

// ---- the sanitiser ------------------------------------------------------------------------------------------------
// Elements kept (lower case). Anything else rejects the file, except the ones dropped below.
const KEEP = new Set(
  [
    'svg', 'g', 'defs', 'symbol', 'use', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan',
    'style', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'marker', 'filter',
    'fegaussianblur', 'feoffset', 'feblend', 'fecolormatrix', 'fecomposite', 'feflood', 'femerge', 'femergenode',
    'femorphology', 'feturbulence', 'fedisplacementmap', 'fedropshadow', 'fecomponenttransfer', 'fefunca', 'fefuncr',
    'fefuncg', 'fefuncb', 'animate', 'animatetransform', 'animatemotion', 'mpath', 'set',
  ],
)
// Removed with everything inside them: what the brief names, and harmless editor extras.
const DROP = new Set(['script', 'foreignobject', 'image', 'metadata', 'title', 'desc'])
// SMIL animation: kept by the sanitiser (an animated href or on* still refuses the file), dropped when adapted.
const SMIL = new Set(['animate', 'animatetransform', 'animatemotion', 'set', 'mpath'])
const isEditorNs = (name) => /^(sodipodi|inkscape|sketch|serif|figma):/i.test(name)

const START = /<([A-Za-z][\w:.-]*)((?:\s+[A-Za-z_:][\w:.-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y
const END = /<\/([A-Za-z][\w:.-]*)\s*>/y
const ATTR = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/g

class Reject extends Error {}
const no = (why) => {
  throw new Reject(why)
}

// url(...) that is not a #fragment (quoted or not) becomes `none`; @import goes. Things CSS should never hold here
// reject the file: other ways to load (image-set, cross-fade, element()), script, and any backslash (a CSS escape
// could spell any of them). Run on every <style> and on EVERY attribute value: fill, stroke, filter, clip-path, mask,
// marker-* and cursor are read as CSS too.
function cleanCss(css) {
  if (/expression\s*\(|javascript:|vbscript:|-moz-binding|behavior\s*:|image-set|cross-fade|element\s*\(|\\/i.test(css)) no('css')
  return css
    .replace(/@import[^;]*;?/gi, '')
    .replace(/url\((?!\s*['"]?\s*#)[^)]*\)/gi, 'none')
}

function tokenize(text) {
  const tokens = []
  let i = 0
  while (i < text.length) {
    const lt = text.indexOf('<', i)
    if (lt < 0) {
      tokens.push({ type: 'text', text: text.slice(i) })
      break
    }
    if (lt > i) tokens.push({ type: 'text', text: text.slice(i, lt) })
    START.lastIndex = lt
    END.lastIndex = lt
    const s = START.exec(text)
    if (s) {
      const attrs = []
      for (const m of s[2].matchAll(ATTR)) attrs.push([m[1], m[2] ?? m[3] ?? ''])
      tokens.push({ type: 'open', name: s[1], attrs, self: s[3] === '/' })
      i = START.lastIndex
      continue
    }
    const e = END.exec(text)
    if (e) {
      tokens.push({ type: 'close', name: e[1] })
      i = END.lastIndex
      continue
    }
    no('tag')
  }
  return tokens
}

const escAttr = (v) => String(v).replace(/&(?![a-zA-Z]+;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

// Untrusted SVG text -> a tree of { name, attrs: [[k, v]], children } and text nodes, cleaned; throws Reject.
function parseClean(text) {
  if (typeof text !== 'string' || text.length === 0) no('empty')
  if (utf8Length(text) > MASCOT_MAX_BYTES) no('size')
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(text)) no('doctype')
  let s = text.replace(/^﻿/, '').replace(/<\?xml[^?]*\?>/i, '').replace(/<!--[\s\S]*?-->/g, '')
  if (/<!--|<\?|<!(?!\[CDATA\[)/.test(s)) no('markup')
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, body) => {
    if (/[<&]/.test(body)) no('cdata')
    return body
  })
  if (/<!\[CDATA\[/.test(s)) no('cdata')
  // A character reference could spell anything past the checks below (url&#40;, &#64;import, &#104;ref): only the
  // five named XML entities are allowed.
  if (/&(?!(?:amp|lt|gt|quot|apos);)/.test(s)) no('entity')
  const tokens = tokenize(s.trim())
  const root = { name: '#root', attrs: [], children: [] }
  const stack = [root]
  let dropDepth = 0
  for (const tk of tokens) {
    const top = stack[stack.length - 1]
    if (tk.type === 'text') {
      if (dropDepth > 0) continue
      if (top === root) {
        if (tk.text.trim() !== '') no('text outside svg')
        continue
      }
      top.children.push({ text: tk.text })
      continue
    }
    const lower = tk.name.toLowerCase()
    if (tk.type === 'close') {
      if (dropDepth > 0) {
        if (top.drop && top.name === tk.name) {
          stack.pop()
          dropDepth--
        } else if (top.name === tk.name) stack.pop()
        else no('nesting')
        continue
      }
      if (top === root || top.name !== tk.name) no('nesting')
      stack.pop()
      continue
    }
    // An opening tag.
    if (dropDepth > 0) {
      if (!tk.self) stack.push({ name: tk.name, attrs: [], children: [], drop: false })
      continue
    }
    if (top === root && (lower !== 'svg' || root.children.length > 0)) no('root')
    const href = tk.attrs.find(([k]) => /^(xlink:)?href$/i.test(k))
    const external = href !== undefined && !String(href[1]).trim().startsWith('#')
    const dropIt = DROP.has(lower) || isEditorNs(tk.name) || (lower === 'use' && external)
    if (dropIt) {
      if (!tk.self) {
        stack.push({ name: tk.name, attrs: [], children: [], drop: true })
        dropDepth++
      }
      continue
    }
    if (!KEEP.has(lower)) no('element ' + lower)
    const attrs = []
    for (const [k, v] of tk.attrs) {
      const kl = k.toLowerCase()
      if (/^on/.test(kl)) continue
      if (isEditorNs(k) || /^xmlns:(sodipodi|inkscape|sketch|serif|figma)$/i.test(k)) continue
      // Namespaces: only the SVG default and xlink, so no alias can stand for xlink (x:href).
      if (kl === 'xmlns' || kl === 'xmlns:xlink') {
        if (v.trim() !== (kl === 'xmlns' ? 'http://www.w3.org/2000/svg' : 'http://www.w3.org/1999/xlink')) no('namespace ' + kl)
        attrs.push([k, v.trim()])
        continue
      }
      if (k.includes(':') && kl !== 'xlink:href' && !kl.startsWith('xml:')) no('prefixed attribute ' + kl)
      if (/^(xlink:)?href$/.test(kl)) {
        if (!String(v).trim().startsWith('#')) continue
      }
      if (/data:/i.test(v)) no('attribute ' + kl)
      if ((lower === 'animate' || lower === 'set' || lower === 'animatetransform' || lower === 'animatemotion') && kl === 'attributename' && /href|^on/i.test(v)) no('animated href')
      attrs.push([k, cleanCss(v)])
    }
    const node = { name: tk.name, attrs, children: [] }
    top.children.push(node)
    if (!tk.self) stack.push(node)
  }
  if (stack.length !== 1) no('unclosed')
  const svg = root.children[0]
  if (!svg || svg.name.toLowerCase() !== 'svg') no('root')
  // The CSS of every <style>, cleaned.
  walk(svg, (n) => {
    if (n.name.toLowerCase() === 'style') n.children = n.children.map((c) => (c.text !== undefined ? { text: cleanCss(c.text) } : no('style child')))
  })
  return svg
}

function walk(node, fn) {
  if (node.text !== undefined) return
  fn(node)
  for (const c of node.children) walk(c, fn)
}

function serialize(node) {
  if (node.text !== undefined) return node.text
  const attrs = node.attrs.map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('')
  if (node.children.length === 0 && node.name.toLowerCase() !== 'style') return `<${node.name}${attrs}/>`
  return `<${node.name}${attrs}>${node.children.map(serialize).join('')}</${node.name}>`
}

// Untrusted SVG text -> { ok: true, svg } (the cleaned markup) or { ok: false, reason }.
export function mascotSanitize(text) {
  try {
    return { ok: true, svg: serialize(parseClean(text)) }
  } catch (err) {
    if (err instanceof Reject) return { ok: false, reason: err.message }
    return { ok: false, reason: 'unreadable' }
  }
}

// ---- the adapter --------------------------------------------------------------------------------------------------
// The Studio's tuning variables take their defaults: the tempo 1, the repeat infinite.
function fixVars(css) {
  return css.replace(/var\(\s*--cm-tempo\s*,\s*1\s*\)/g, '1').replace(/var\(\s*--cm-repeat\s*,\s*infinite\s*\)/g, 'infinite')
}

const KF = /@(-webkit-)?keyframes\s+([A-Za-z_-][\w-]*)/g

// ---- the Desktop-compatible form (compat, the default) -------------------------------------------------------------
// Measured with /crew-ui probe on the Desktop app (2026-11-28): a rule scoped by an attribute selector on data-state
// and a steps(1, end) timing never animate there, while class selectors, linear/ease timings, calc() durations and
// @media do. So, by default:
//   - a [data-state...] part of a selector is removed (each drawing is its own isolated SVG document, the root keeps
//     the attribute); only when the file scopes on one state at most, else the selectors are left as they were;
//   - an animation whose timing is steps(1) / steps(1, end) / steps(1, jump-end) / step-end becomes `linear`, and its
//     keyframes get hard jumps: before every next stop, a stop 0.001 % earlier repeats the previous one, so each value
//     holds until the next stop as steps(1, end) does. The last interval holds its value to 99.999 %; 100 % is left
//     to the element's own value when the file did not write it (as the browser does). A keyframes block it cannot
//     read for certain (no 0 % stop, stops that set different properties, a timing inside a stop, a name used with
//     another timing too, the longhand animation-timing-function anywhere) keeps its original form, and is named
//     in `compatSkipped`.
const STEP1 = /steps\(\s*1\s*(?:,\s*(?:end|jump-end)\s*)?\)|\bstep-end\b/i
const ANIM_DECL = /((?:^|[;{\s])(?:-webkit-)?animation\s*:\s*)([^;}]*)/gi

// Splits at the commas outside parentheses.
function splitTop(text) {
  const out = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '(') depth++
    else if (c === ')') depth = Math.max(0, depth - 1)
    else if (c === ',' && depth === 0) {
      out.push(text.slice(start, i))
      start = i + 1
    }
  }
  out.push(text.slice(start))
  return out
}

const pctText = (x) => `${Number(x.toFixed(6))}%`

// A keyframes body with hard jumps in place of steps(1, end) (see above), or undefined when it cannot be read for
// certain.
export function mascotHardFrames(body) {
  try {
    const stops = []
    const re = /\s*([^{}]+?)\s*\{([^{}]*)\}/y
    let i = 0
    const text = String(body)
    while (i < text.length) {
      if (/^\s*$/.test(text.slice(i))) break
      re.lastIndex = i
      const m = re.exec(text)
      if (!m) return undefined
      i = re.lastIndex
      const decls = m[2]
      const props = decls
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const k = d.indexOf(':')
          return k > 0 ? d.slice(0, k).trim().toLowerCase() : ''
        })
      if (props.some((k) => k === '' || k.startsWith('animation'))) return undefined
      for (const sel of m[1].split(',')) {
        const t = sel.trim().toLowerCase()
        const at = t === 'from' ? 0 : t === 'to' ? 100 : /^\d+(\.\d+)?%$/.test(t) ? Number(t.slice(0, -1)) : NaN
        if (!(at >= 0 && at <= 100)) return undefined
        stops.push({ at, decls, props: [...new Set(props)].sort().join(',') })
      }
    }
    if (stops.length === 0) return undefined
    stops.sort((a, b) => a.at - b.at)
    if (stops[0].at !== 0) return undefined
    // The same offset twice: the later one wins (CSS keeps the last), when it sets the same properties.
    for (let k = stops.length - 1; k > 0; k--) {
      if (stops[k].at !== stops[k - 1].at) continue
      if (stops[k].props !== stops[k - 1].props) return undefined
      stops.splice(k - 1, 1)
    }
    if (stops.some((st) => st.props !== stops[0].props)) return undefined
    const parts = []
    for (let k = 0; k < stops.length; k++) {
      const cur = stops[k]
      parts.push(`${pctText(cur.at)}{${cur.decls}}`)
      const next = k + 1 < stops.length ? stops[k + 1].at : 100
      if (next <= cur.at) continue
      const hold = next - Math.min(0.001, (next - cur.at) / 2)
      if (hold > cur.at) parts.push(`${pctText(hold)}{${cur.decls}}`)
    }
    return parts.join('')
  } catch (err) {
    return undefined
  }
}

// What the compat form changes in one file: { strip, convert: Map(name -> hard body), skipped: [names] }.
function compatPlan(cssTexts, names, scopes) {
  const plan = { strip: scopes.size <= 1, convert: new Map(), skipped: [] }
  const all = cssTexts.join('\n')
  const bodies = new Map()
  const dup = new Set()
  for (const m of all.matchAll(/@(?:-webkit-)?keyframes\s+([A-Za-z_-][\w-]*)\s*\{/g)) {
    let depth = 1
    let j = m.index + m[0].length
    while (j < all.length && depth > 0) {
      if (all[j] === '{') depth++
      else if (all[j] === '}') depth--
      j++
    }
    if (bodies.has(m[1])) dup.add(m[1])
    bodies.set(m[1], all.slice(m.index + m[0].length, j - 1))
  }
  const use = new Map() // name -> { step, other }
  for (const m of all.replace(/@(?:-webkit-)?keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').matchAll(ANIM_DECL)) {
    for (const item of splitTop(m[2])) {
      const name = item.trim().split(/\s+/).find((tok) => names.includes(tok))
      if (!name) continue
      const u = use.get(name) ?? { step: 0, other: 0 }
      if (STEP1.test(item)) u.step++
      else u.other++
      use.set(name, u)
    }
  }
  const longhand = /animation-timing-function\s*:/i.test(all)
  for (const [name, u] of use) {
    if (u.step === 0) continue
    const hard = !longhand && u.other === 0 && !dup.has(name) && bodies.has(name) ? mascotHardFrames(fixVars(bodies.get(name))) : undefined
    if (hard === undefined) plan.skipped.push(name)
    else plan.convert.set(name, hard)
  }
  return plan
}

// One CSS text with the names made unique: class selectors and data-state values in selectors get `P`, keyframes
// names (where defined and where used) too. `still`: no keyframes and no animation at all. Throws Reject on an
// at-rule it does not know or braces that do not balance.
function cssRewrite(css, P, names, still, plan) {
  let out = ''
  let i = 0
  const decl = (body) => {
    let b = fixVars(body)
    if (still) b = b.replace(/(^|[;{\s])(-webkit-)?animation(-[a-z-]+)?\s*:[^;}]*;?/gi, '$1')
    else if (plan && plan.convert.size > 0) {
      b = b.replace(ANIM_DECL, (_, head, val) =>
        head +
        splitTop(val)
          .map((item) => (item.trim().split(/\s+/).some((tok) => plan.convert.has(tok)) ? item.replace(STEP1, 'linear') : item))
          .join(','),
      )
    }
    for (const n of names) b = b.replace(new RegExp(`(^|[^\\w-])${n.replace(/[-]/g, '\\-')}(?![\\w-])`, 'g'), `$1${P}${n}`)
    return b
  }
  const selector = (sel) =>
    plan && plan.strip
      ? sel.replace(/\.([A-Za-z_-][\w-]*)/g, `.${P}$1`).replace(/\[\s*data-state\s*(\^|\$|\*|~|\|)?=\s*(["']?)([\w-]+)\2\s*\]/g, '')
      : sel.replace(/\.([A-Za-z_-][\w-]*)/g, `.${P}$1`).replace(/\[\s*data-state\s*(\^|\$|\*|~|\|)?=\s*(["']?)([\w-]+)\2\s*\]/g, (_, op, q, v) => `[data-state${op ?? ''}="${P}${v}"]`)
  while (i < css.length) {
    const open = css.indexOf('{', i)
    if (open < 0) {
      if (css.slice(i).includes('}')) no('css braces')
      out += css.slice(i)
      break
    }
    const prelude = css.slice(i, open)
    if (prelude.includes('}')) no('css braces')
    let depth = 1
    let j = open + 1
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth++
      else if (css[j] === '}') depth--
      j++
    }
    if (depth > 0) no('css braces')
    const body = css.slice(open + 1, j - 1)
    const p = prelude.replace(/@charset[^;]*;/i, '').trim()
    if (p.includes(';')) no('css statement')
    if (/^@(-webkit-)?keyframes\b/i.test(p)) {
      if (!still) {
        const name = (p.match(/keyframes\s+([A-Za-z_-][\w-]*)/i) || [])[1]
        const hard = plan && name !== undefined ? plan.convert.get(name) : undefined
        out += prelude.replace(/(keyframes\s+)([A-Za-z_-][\w-]*)/, `$1${P}$2`) + '{' + (hard !== undefined ? hard : cssRewriteFrames(body)) + '}'
      }
    } else if (/^@(media|supports)\b/i.test(p)) {
      out += prelude + '{' + cssRewrite(body, P, names, still, plan) + '}'
    } else if (p.startsWith('@')) {
      no('at-rule')
    } else {
      out += selector(prelude) + '{' + decl(body) + '}'
    }
    i = j
  }
  return out
}

function cssRewriteFrames(body) {
  return fixVars(body)
}

// The cleaned markup's frames: class names like cm-frame-0, cm-frame-1 (unprefixed), for the still rules.
function frameClasses(svg) {
  const set = new Set()
  walk(svg, (n) => {
    const c = n.attrs.find(([k]) => k === 'class')
    if (c) for (const tok of String(c[1]).split(/\s+/)) if (/^cm-frame-\d+$/.test(tok)) set.add(tok)
  })
  return [...set].sort()
}

// A crop as given -> [x, y, w, h] of finite numbers with w, h > 0, or undefined (anything else: no crop).
function cropBox(c) {
  if (!Array.isArray(c) || c.length !== 4) return undefined
  const n = c.map(Number)
  return n.every(Number.isFinite) && n[2] > 0 && n[3] > 0 ? n : undefined
}

// Untrusted SVG text for one state -> { ok: true, source, width, height, alt } or { ok: false, reason }.
// opts: { state, size, still, prefix, crop }; `still` draws frame 0 with nothing moving (performance mode); `crop`
// replaces the root viewBox (see below; crew-ui.js passes mascotCrop).
export function mascotAdapt(text, opts = {}) {
  try {
    const state = String(opts.state ?? '')
    if (!MASCOT_STATES.includes(state)) no('state')
    const size = mascotSize(opts.size) ?? MASCOT_SIZE.def
    const still = opts.still === true
    const P = (typeof opts.prefix === 'string' && /^[a-z][a-z0-9]{1,15}$/.test(opts.prefix) ? opts.prefix : mascotPrefix(state)) + '-'
    const svg = parseClean(text)
    // SMIL (animate, set, ...) is dropped in every mode: CSS cannot stop it, so neither the still variant nor the
    // reduced-motion rule could; the drawings move by CSS only.
    walk(svg, (n) => {
      n.children = n.children.filter((c) => c.text !== undefined || !SMIL.has(c.name.toLowerCase()))
    })
    // Keyframes names defined anywhere in the file.
    const names = new Set()
    walk(svg, (n) => {
      if (n.name.toLowerCase() === 'style') for (const c of n.children) for (const m of String(c.text).matchAll(KF)) names.add(m[2])
    })
    const list = [...names].sort((a, b) => b.length - a.length)
    // The data-state values the selectors scope on; a root that lacks the attribute gets the one they name.
    const scopes = new Set()
    walk(svg, (n) => {
      if (n.name.toLowerCase() === 'style') for (const c of n.children) for (const m of String(c.text).matchAll(/\[\s*data-state\s*[\^$*~|]?=\s*["']?([\w-]+)/g)) scopes.add(m[1])
    })
    // The Desktop-compatible form (default; compat: false keeps the original CSS shape).
    let plan
    if (opts.compat !== false) {
      const texts = []
      walk(svg, (n) => {
        if (n.name.toLowerCase() === 'style') for (const c of n.children) texts.push(String(c.text))
      })
      plan = compatPlan(texts, list, scopes)
    }
    const frames = frameClasses(svg)
    let hasCmRoot = false
    walk(svg, (n) => {
      for (const a of n.attrs) {
        if (a[0] === 'class') {
          const toks = String(a[1]).split(/\s+/).filter(Boolean)
          if (toks.includes('cm-root')) {
            hasCmRoot = true
            if (!n.attrs.some(([k]) => k === 'data-state')) n.attrs.push(['data-state', scopes.size === 1 ? [...scopes][0] : state])
          }
          a[1] = toks.map((t) => P + t).join(' ')
        }
      }
    })
    walk(svg, (n) => {
      for (const a of n.attrs) if (a[0] === 'data-state') a[1] = P + String(a[1]).trim()
      if (n.name.toLowerCase() === 'style') n.children = n.children.map((c) => ({ text: cssRewrite(c.text, P, list, still, plan) }))
      for (const a of n.attrs) if (a[0].toLowerCase() === 'style') a[1] = fixVars(a[1])
    })
    if (!hasCmRoot && scopes.size > 0) {
      // The selectors scope on a root the file does not mark: the root <svg> carries the state.
      if (!svg.attrs.some(([k]) => k === 'data-state')) svg.attrs.push(['data-state', P + [...scopes][0]])
    }
    // Frame 0 alone shows whenever nothing may move (still, or reduced motion).
    const hideRules = frames.map((f) => `.${P}${f}{opacity:0!important}`).join('') + (frames.includes('cm-frame-0') ? `.${P}cm-frame-0{opacity:1!important}` : '')
    const extra = still ? `*{animation:none!important}${hideRules}` : `@media (prefers-reduced-motion: reduce){*{animation:none!important}${hideRules}}`
    svg.children.push({ name: 'style', attrs: [], children: [{ text: extra }] })
    // The size, keeping the drawing's own aspect (or the crop's).
    const vb = svg.attrs.find(([k]) => k === 'viewBox')
    let own
    if (vb) {
      const nums = String(vb[1]).trim().split(/[\s,]+/).map(Number)
      if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) own = nums
    }
    const fromVb = own !== undefined
    if (!fromVb) {
      const num = (k) => parseFloat(String(svg.attrs.find(([a]) => a === k)?.[1] ?? ''))
      const ow = num('width')
      const oh = num('height')
      if (!(ow > 0 && oh > 0)) no('no size')
      own = [0, 0, ow, oh]
    }
    // opts.crop: a viewBox rectangle [x, y, w, h] (or a function of the file's own one that returns it or
    // undefined) written as the root viewBox; the width stays `size` and the height follows the crop, one scale.
    const crop = cropBox(typeof opts.crop === 'function' ? opts.crop(own.slice()) : opts.crop)
    const box = crop ?? own
    const w = box[2]
    const h = box[3]
    if (crop) svg.attrs = svg.attrs.filter(([k]) => k !== 'viewBox')
    if (crop || !fromVb) svg.attrs.push(['viewBox', box.join(' ')])
    const width = size
    const height = Math.max(1, Math.round((size * h) / w))
    svg.attrs = svg.attrs.filter(([k]) => k !== 'width' && k !== 'height')
    svg.attrs.push(['width', String(width)], ['height', String(height)])
    if (!svg.attrs.some(([k]) => k === 'xmlns')) svg.attrs.unshift(['xmlns', 'http://www.w3.org/2000/svg'])
    const source = serialize(svg)
    if (source.length > MASCOT_SOURCE_MAX) no('too large after adapting')
    return { ok: true, source, width, height, alt: `Claude mascot: ${state.replace(/-fluid$/, '').replace(/-/g, ' ')}`, compatSkipped: plan ? plan.skipped : [] }
  } catch (err) {
    if (err instanceof Reject) return { ok: false, reason: err.message }
    return { ok: false, reason: 'unreadable' }
  }
}

// The prefix of one state's drawing: short, starts with a letter, differs between states.
export function mascotPrefix(state) {
  return 'm' + artPrefix('mascot:' + String(state)).slice(1)
}
