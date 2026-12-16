// Prop validation for drawn trees: every prop an element carries must be one the engine's types define for that
// element kind. The engine refuses a whole tree for one unknown prop on the Desktop app (a Box given the Text-only
// `mono` made the band vanish), while the test engine draws it anyway, so the engine tests walk their trees with
// propViolations. The allowed names come from .claude-plugin/types/claude-code/index.d.ts (parseElementProps); the
// engine tests cannot read files, so tests/engine-props.test.mjs (node) writes them to tests/helpers/engine-props.mjs
// and fails when that file no longer matches the types. No imports here: the engine tests load this file too.

// The element kinds the mod draws and the type each one's props are (the hover types: the nested `hover` prop).
export const ELEMENT_TYPES = { Box: 'BoxProps', Text: 'TextProps', Button: 'ButtonProps', Svg: 'SvgProps', Input: 'InputProps', Select: 'SelectProps', Raster: 'RasterProps', Image: 'ImageProps' }
export const HOVER_TYPES = { Box: 'BoxHoverProps', Text: 'TextHoverProps', Button: 'TextHoverProps' }

// The member names of `export type <name> = { ... }` in the declaration text (top level of the body only, comments
// left out). Throws when the type is missing or is more than one plain object type (an intersection after it), so a
// change in the types is seen, never half read.
export function typeMembers(dts, name) {
  const src = String(dts)
  const head = new RegExp(`export type ${name}\\s*=\\s*\\{`)
  const m = head.exec(src)
  if (!m) throw new Error(`${name}: not found in the types`)
  let i = m.index + m[0].length
  let depth = 1
  let body = ''
  while (i < src.length && depth > 0) {
    const c = src[i]
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      i = end < 0 ? src.length : end + 2
      continue
    }
    if (c === '/' && src[i + 1] === '/') {
      const end = src.indexOf('\n', i)
      i = end < 0 ? src.length : end
      continue
    }
    if (c === "'" || c === '"' || c === '`') {
      const end = src.indexOf(c, i + 1)
      body += depth === 1 ? 'S' : ''
      i = end < 0 ? src.length : end + 1
      continue
    }
    if (c === '{' || c === '(' || c === '[' || c === '<') depth++
    else if (c === '}' || c === ')' || c === ']' || (c === '>' && src[i - 1] !== '=')) depth--
    if (depth === 1 || (depth === 0 && c === '}')) body += depth === 1 && c !== '{' && c !== '(' && c !== '[' && c !== '<' ? c : '\n'
    i++
  }
  const after = src.slice(i, i + 40).trimStart()
  if (!after.startsWith(';')) throw new Error(`${name}: the body is followed by "${after.slice(0, 12)}", not read`)
  const names = new Set()
  for (const piece of body.split(/[;\n]/)) {
    const k = /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\??\s*:/.exec(piece)
    if (k) names.add(k[1])
  }
  return [...names].sort()
}

// { Box: [...], Text: [...], ..., hover: { Box: [...], Text: [...], Button: [...] } }: the props each element kind
// takes, `children` included (ElementChildren, beside every element's own props).
export function parseElementProps(dts) {
  const out = {}
  // Raster, Image and Select are leaves (no children); every other element takes children.
  for (const [kind, type] of Object.entries(ELEMENT_TYPES)) out[kind] = [...new Set([...typeMembers(dts, type), ...(kind === 'Raster' || kind === 'Image' || kind === 'Select' ? [] : ['children'])])].sort()
  out.hover = {}
  for (const [kind, type] of Object.entries(HOVER_TYPES)) out.hover[kind] = typeMembers(dts, type)
  return out
}

const kidsOf = (el) => (Array.isArray(el?.props?.children) ? el.props.children : Array.isArray(el?.children) ? el.children : el?.props?.children !== undefined ? [el.props.children] : [])

// Every prop in a drawn tree that its element kind does not take, as 'Box band-statusline: mono' lines ([] when
// none). An element kind outside `allowed` is reported too (`Kind: not an element the check knows`), and a `hover`
// prop's own keys are checked against the kind's hover type. `tree`: what ui.drawn() returns (or an element list).
export function propViolations(tree, allowed) {
  const out = []
  const walk = (el) => {
    if (Array.isArray(el)) return el.forEach(walk)
    if (!el || typeof el !== 'object') return
    out.push(...elementViolations(el.type ?? el.props?.type, el.props, allowed))
    kidsOf(el).forEach(walk)
  }
  walk(tree)
  return out
}

// One element as the mod built it: `kind` (Box, Text, ...) and the props it passed to the constructor.
export function elementViolations(kind, props, allowed) {
  const p = props && typeof props === 'object' ? props : {}
  const where = `${kind}${typeof p.key === 'string' ? ' ' + p.key : ''}`
  const names = allowed[kind]
  if (!Array.isArray(names)) return [`${where}: not an element the check knows`]
  const out = Object.keys(p).filter((k) => !names.includes(k)).map((k) => `${where}: ${k}`)
  if (kind === 'Raster') out.push(...rasterViolations(p).map((x) => `${where}: ${x}`))
  if (kind === 'Image') out.push(...imageViolations(p).map((x) => `${where}: ${x}`))
  const hoverNames = allowed.hover?.[kind]
  if (p.hover && typeof p.hover === 'object' && Array.isArray(hoverNames)) for (const k of Object.keys(p.hover)) if (!hoverNames.includes(k)) out.push(`${where}: hover.${k}`)
  return out
}

// The engine tests' second view: the props as the mod passed them to the constructors, before the test engine's
// surface table drops what it does not draw (it drops a Button's `color` silently, so a drawn tree cannot show it).
// recorder.wrap(table) gives a table whose constructors note each call; recorder.violations() checks those calls
// since the last reset (unique lines, in order).
export function propRecorder(allowed) {
  let calls = []
  return {
    wrap(table) {
      const out = {}
      for (const k of Object.keys(table)) out[k] = (props) => (calls.push({ kind: k, props }), table[k](props))
      return out
    },
    reset() {
      calls = []
    },
    count: () => calls.length,
    violations: () => [...new Set(calls.flatMap((c) => elementViolations(c.kind, c.props, allowed)))],
  }
}

// The values of a Raster's props, as RasterProps (index.d.ts) states them: `key` a string, `columns` 1-512, `rows`
// 1-256, `cells` standard padded base64 of columns * rows little-endian u32 triplets [codePoint, foreground,
// background], a code point printable and of width one in the BMP (a space, blocks, box drawing, braille, or any
// other character outside the control and wide ranges checked here), a colour 0x00RRGGBB or 0x01000000 (the
// terminal's own). A Raster's cells that break these make the engine refuse the whole tree.
export function rasterViolations(p) {
  const out = []
  if (typeof p.key !== 'string' || p.key === '') out.push('key is not a string')
  const whole = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi
  if (!whole(p.columns, 1, 512)) out.push('columns out of 1-512')
  if (!whole(p.rows, 1, 256)) out.push('rows out of 1-256')
  if (typeof p.cells !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(p.cells)) {
    out.push('cells is not padded base64')
    return out
  }
  const bytes = Uint8Array.from(atob(p.cells), (c) => c.charCodeAt(0))
  if (whole(p.columns, 1, 512) && whole(p.rows, 1, 256) && bytes.length !== p.columns * p.rows * 12) {
    out.push(`cells hold ${bytes.length} bytes, not columns * rows * 12 (${p.columns * p.rows * 12})`)
    return out
  }
  const view = new DataView(bytes.buffer)
  for (let i = 0; i + 12 <= bytes.length; i += 12) {
    const cp = view.getUint32(i, true)
    const cell = i / 12
    const wide = (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6)
    if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0) || cp > 0xffff || (cp >= 0xd800 && cp <= 0xdfff) || wide) out.push(`cell ${cell}: code point ${cp.toString(16)} is not printable width-1 BMP`)
    for (const [k, at] of [['foreground', 4], ['background', 8]]) {
      const c = view.getUint32(i + at, true)
      if (c > 0xffffff && c !== 0x01000000) out.push(`cell ${cell}: ${k} ${c.toString(16)} is not 0x00RRGGBB or 0x01000000`)
    }
    if (out.length > 8) break
  }
  return out
}

const B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024

// An Image's props as ImageProps states them: columns and rows 1-255, alt a string (required, may be a space), key
// a non-empty string when given, and a source of one of ImageSource's shapes: `{ png }` (padded base64 of a PNG,
// its signature first) or `{ rgba, width, height }` (width * height * 4 bytes, each side 1-2048), at most 2 MiB
// decoded; `{ file, format }` and `{ shm, format, width, height }` by their fields.
export function imageViolations(p) {
  const out = []
  const whole = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi
  if (p.key !== undefined && (typeof p.key !== 'string' || p.key === '')) out.push('key is not a string')
  if (!whole(p.columns, 1, 255)) out.push('columns out of 1-255')
  if (!whole(p.rows, 1, 255)) out.push('rows out of 1-255')
  if (typeof p.alt !== 'string' || p.alt === '') out.push('alt is required')
  out.push(...imageSourceViolations(p.source))
  return out
}

export function imageSourceViolations(src) {
  const whole = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi
  if (!src || typeof src !== 'object') return ['source is not an object']
  const keys = Object.keys(src).sort().join(',')
  const decoded = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  if (keys === 'png') {
    if (typeof src.png !== 'string' || !B64.test(src.png) || src.png === '') return ['source.png is not padded base64']
    const bytes = decoded(src.png)
    const out = []
    if (bytes.length > IMAGE_MAX_BYTES) out.push(`source holds ${bytes.length} bytes, over 2 MiB`)
    // The signature, then the IHDR chunk (13 bytes, a width and a height above 0): the engine refuses a PNG without it.
    const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]
    if (!head.slice(0, 8).every((b, i) => bytes[i] === b)) out.push('source.png is not a PNG')
    else if (bytes.length < 33 || !head.every((b, i) => bytes[i] === b)) out.push('source.png has no IHDR after its signature')
    else {
      const view = new DataView(bytes.buffer)
      if (view.getUint32(16) === 0 || view.getUint32(20) === 0) out.push('source.png is 0 pixels wide or high')
    }
    return out
  }
  if (keys === 'height,rgba,width') {
    const out = []
    if (!whole(src.width, 1, 2048) || !whole(src.height, 1, 2048)) out.push('source width or height out of 1-2048')
    if (typeof src.rgba !== 'string' || !B64.test(src.rgba)) return [...out, 'source.rgba is not padded base64']
    const n = decoded(src.rgba).length
    if (n > IMAGE_MAX_BYTES) out.push(`source holds ${n} bytes, over 2 MiB`)
    if (out.length === 0 && n !== src.width * src.height * 4) out.push(`source holds ${n} bytes, not width * height * 4`)
    return out
  }
  if (keys === 'file,format' || keys === 'file,format,generation') return typeof src.file === 'string' && src.file.startsWith('/') && src.format === 'png' ? [] : ['source file is not an absolute png path']
  if (keys === 'file,format,height,width' || keys === 'file,format,generation,height,width' || keys === 'format,height,shm,width' || keys === 'format,generation,height,shm,width') {
    const name = src.file ?? src.shm
    const ok = typeof name === 'string' && name.startsWith('/') && (src.format === 'rgba' || src.format === 'rgb') && whole(src.width, 1, 4096) && whole(src.height, 1, 4096)
    return ok ? [] : ['source file or shm is not a name, a format and a size']
  }
  return [`source is not an ImageSource (${keys})`]
}
