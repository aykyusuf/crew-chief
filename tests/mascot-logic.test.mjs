import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MASCOT_BAND, MASCOT_CANVAS, MASCOT_CROPS, MASCOT_MAX_BYTES, MASCOT_STATES, mascotAdapt, mascotCrop, mascotDir, mascotHardFrames, mascotInside, mascotPaths, mascotPick, mascotRng, mascotRows, mascotSanitize, mascotSize } from '../hooks/mascot-logic.mjs'

// A drawing shaped like the Studio's files (made up here: none of the real artwork is in this repository): a root
// group scoped by data-state, four frames that take turns, CSS keyframes and the tuning variables.
function sample(state = 'thinking', extra = '', rootAttrs = ` data-state="${state}"`) {
  const frames = [0, 1, 2, 3].map((i) => `<g class="cm-frame cm-frame-${i}"><circle cx="${10 + i * 5}" cy="20" r="6" fill="#d97757"/></g>`).join('')
  const css = `
    .cm-frame { opacity: 0; }
    .cm-frame-0 { opacity: 1; }
    ${[0, 1, 2, 3].map((i) => `.cm-root[data-state="${state}"] .cm-frame-${i} { animation: cm-${state}-${i} calc(3.2s * var(--cm-tempo, 1)) steps(1) var(--cm-repeat, infinite); }`).join('\n')}
    ${[0, 1, 2, 3].map((i) => `@keyframes cm-${state}-${i} { 0% { opacity: ${i === 0 ? 1 : 0}; } 25% { opacity: ${i === 1 ? 1 : 0}; } }`).join('\n')}
    .cm-shadow { fill: url(#cm-grad); }
  `
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Mascot sample -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 48" width="640" height="480">
  <defs><linearGradient id="cm-grad"><stop offset="0" stop-color="#000"/></linearGradient><style><![CDATA[${css}]]></style></defs>
  <g class="cm-root"${rootAttrs}>${frames}<ellipse class="cm-shadow" cx="32" cy="44" rx="20" ry="3"/></g>
  ${extra}
</svg>`
}

test('the sanitiser keeps a realistic drawing', () => {
  const r = mascotSanitize(sample())
  assert.equal(r.ok, true, r.reason)
  assert.match(r.svg, /^<svg /)
  assert.match(r.svg, /cm-frame-3/)
  assert.match(r.svg, /url\(#cm-grad\)/) // a #fragment stays
})

test('the sanitiser removes script, foreignObject, image, on* and external hrefs; drops a use that points outside', () => {
  const bad = `<script>alert(1)</script><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>
    <image href="https://example.com/x.png" width="5" height="5"/><use href="https://example.com/s.svg#a"/><use href="#cm-grad"/>
    <rect width="5" height="5" onclick="evil()" onload="evil()"/><path d="M0 0" xlink:href="http://x"/>`
  const r = mascotSanitize(sample('thinking', bad))
  assert.equal(r.ok, true, r.reason)
  for (const word of ['<script', 'alert', 'foreignObject', '<image', 'example.com', 'onclick', 'onload', 'http://x']) assert.ok(!r.svg.includes(word), word)
  assert.match(r.svg, /<use href="#cm-grad"\/>/)
  // onload on the root too
  const root = mascotSanitize('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" onload="evil()"><rect width="1" height="1"/></svg>')
  assert.equal(root.ok, true)
  assert.ok(!root.svg.includes('onload'))
})

test('the sanitiser removes @import and url() that is not a fragment', () => {
  const css = '<style>@import url("https://evil.example/x.css"); .cm-a { background: url(https://evil.example/i.png); fill: url(#ok); }</style>'
  const r = mascotSanitize(sample('thinking', css))
  assert.equal(r.ok, true, r.reason)
  assert.ok(!r.svg.includes('@import'))
  assert.ok(!r.svg.includes('evil.example'))
  assert.match(r.svg, /url\(#ok\)/)
  const inline = mascotSanitize(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect style="fill:url('https://evil.example/a')" width="1" height="1"/></svg>`)
  assert.equal(inline.ok, true)
  assert.ok(!inline.svg.includes('evil'))
})

test('the sanitiser rejects what looks off', () => {
  const cases = {
    doctype: '<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"></svg>',
    anchor: sample('thinking', '<a href="#x"><rect width="1" height="1"/></a>'),
    iframe: sample('thinking', '<iframe src="x"></iframe>'),
    javascript: sample('thinking', '<rect width="1" height="1" fill="javascript:alert(1)"/>'),
    animatedHref: sample('thinking', '<set attributeName="href" to="javascript:x"/>'),
    unclosed: '<svg xmlns="http://www.w3.org/2000/svg"><g></svg>',
    notSvg: '<html><body></body></html>',
    twoRoots: '<svg xmlns="http://www.w3.org/2000/svg"></svg><svg></svg>',
    unquoted: '<svg xmlns="http://www.w3.org/2000/svg"><rect width=5 /></svg>',
    cssExpression: sample('thinking', '<style>.x{width:expression(alert(1))}</style>'),
    fontFace: sample('thinking', '<style>@font-face{font-family:x;src:local(x)}</style>'),
    empty: '',
  }
  for (const [name, text] of Object.entries(cases)) {
    // An at-rule the adapter does not know is refused there (the sanitiser alone only cleans CSS).
    if (name !== 'fontFace') assert.equal(mascotSanitize(text).ok, false, name)
    assert.equal(mascotAdapt(text, { state: 'thinking' }).ok, false, name)
  }
})

test('a file over 100 KB is refused', () => {
  const big = sample('thinking', `<path d="${'M0 0 '.repeat(Math.ceil(MASCOT_MAX_BYTES / 5))}"/>`)
  assert.equal(mascotSanitize(big).ok, false)
  assert.equal(mascotAdapt(big, { state: 'thinking' }).ok, false)
})

test('only allowlisted working states are adapted', () => {
  for (const state of ['asleep', 'error', 'done', '../thinking', 'thinking.svg']) assert.equal(mascotAdapt(sample(), { state }).ok, false, state)
  assert.deepEqual(mascotPaths('/m', 'asleep'), [])
  assert.deepEqual(mascotPaths('/m', 'thinking'), ['/m/public/mascot/thinking.svg', '/m/thinking.svg'])
  assert.ok(MASCOT_STATES.includes('using-tool-fluid'))
  assert.ok(!MASCOT_STATES.some((s) => /asleep|error|done/.test(s)))
})

// Every class token, keyframes name, animation reference and data-state value of the adapted markup.
function names(source) {
  const out = []
  for (const m of source.matchAll(/class="([^"]*)"/g)) out.push(...m[1].split(/\s+/).filter(Boolean))
  for (const m of source.matchAll(/data-state="([^"]*)"/g)) out.push(m[1])
  for (const m of source.matchAll(/@keyframes\s+([\w-]+)/g)) out.push(m[1])
  for (const m of source.matchAll(/animation(?:-name)?\s*:\s*([\w-]+)/g)) if (m[1] !== 'none') out.push(m[1])
  const css = [...source.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n')
  for (const m of css.matchAll(/\.([A-Za-z_-][\w-]*)\s*[{,.\s[]/g)) out.push(m[1])
  return out
}

test('adapting prefixes every class, keyframes name and data-state, and replaces the variables', () => {
  const r = mascotAdapt(sample(), { state: 'thinking', size: 56, prefix: 'mtest' })
  assert.equal(r.ok, true, r.reason)
  const found = names(r.source)
  assert.ok(found.length > 10)
  for (const n of found) assert.ok(n.startsWith('mtest-'), n)
  assert.ok(!/var\(--cm-tempo/.test(r.source))
  assert.ok(!/var\(--cm-repeat/.test(r.source))
  assert.match(r.source, /calc\(3\.2s \* 1\)/)
  // The Desktop-compatible form (default): no data-state scope in the selectors, linear hard jumps for steps(1).
  assert.match(r.source, /linear infinite/)
  assert.match(r.source, /\.mtest-cm-root \.mtest-cm-frame-0 \{/)
  assert.match(r.source, /class="mtest-cm-root" data-state="mtest-thinking"/) // the attribute stays, harmless
  // compat: false keeps the original shape.
  const old = mascotAdapt(sample(), { state: 'thinking', size: 56, prefix: 'mtest', compat: false })
  assert.match(old.source, /steps\(1\) infinite/)
  assert.match(old.source, /\.mtest-cm-root\[data-state="mtest-thinking"\] \.mtest-cm-frame-0/)
  assert.match(r.source, /animation: mtest-cm-thinking-0 /)
  assert.match(r.source, /@keyframes mtest-cm-thinking-0/)
  assert.match(r.source, /prefers-reduced-motion: reduce/)
  assert.ok(r.source.length <= 131072)
  // Two states never share a name.
  const a = mascotAdapt(sample('thinking'), { state: 'thinking' })
  const b = mascotAdapt(sample('reading'), { state: 'reading' })
  const pa = names(a.source)[0].split('-')[0]
  const pb = names(b.source)[0].split('-')[0]
  assert.notEqual(pa, pb)
})

test('a root without data-state gets the one its selectors name', () => {
  const r = mascotAdapt(sample('thinking', '', ''), { state: 'thinking-fluid', prefix: 'mtest' })
  assert.equal(r.ok, true, r.reason)
  assert.match(r.source, /class="mtest-cm-root" data-state="mtest-thinking"/)
})

test('size: set from the setting, the viewBox aspect kept; the setting is clamped to 32-96', () => {
  const r = mascotAdapt(sample(), { state: 'thinking', size: 56 })
  assert.equal(r.width, 56)
  assert.equal(r.height, 42) // 64x48
  assert.match(r.source, /width="56" height="42"/)
  assert.ok(!/width="640"/.test(r.source))
  assert.equal(mascotSize('10'), 32)
  assert.equal(mascotSize('500'), 96)
  assert.equal(mascotSize('64px'), 64)
  assert.equal(mascotSize('big'), undefined)
  assert.equal(mascotSize(''), undefined)
  assert.equal(mascotRows(56), 3)
  assert.equal(mascotRows(32), 2)
})

test('crop: the rectangle becomes the root viewBox, the width stays the size and the height follows it', () => {
  const r = mascotAdapt(sample(), { state: 'thinking', size: 56, crop: [-20, 44, 240, 122] })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.width, 56)
  assert.equal(r.height, 28) // round(56 * 122 / 240)
  assert.match(r.source, /viewBox="-20 44 240 122"/)
  assert.equal((r.source.match(/viewBox=/g) ?? []).length, 1)
  assert.match(r.source, /width="56" height="28"/)
  assert.equal(mascotAdapt(sample(), { state: 'thinking', size: 96, crop: [-20, 44, 240, 122] }).height, 49) // scales with the size
  const still = mascotAdapt(sample(), { state: 'thinking', size: 56, still: true, crop: [-20, 44, 240, 122] })
  assert.match(still.source, /viewBox="-20 44 240 122"/)
  // A function gets the file's own viewBox and may decline.
  let seen
  const f = mascotAdapt(sample(), { state: 'thinking', crop: (vb) => ((seen = vb), undefined) })
  assert.deepEqual(seen, [0, 0, 64, 48])
  assert.match(f.source, /viewBox="0 0 64 48"/)
  // No crop, or one that is not a usable rectangle: exactly what no crop gives.
  const plain = mascotAdapt(sample(), { state: 'thinking', size: 56, prefix: 'mtest' })
  for (const crop of [undefined, null, [0, 0, 0, 10], [1, 2, 3], ['a', 0, 1, 1], 'x', [0, 0, -5, 5]]) {
    assert.equal(mascotAdapt(sample(), { state: 'thinking', size: 56, prefix: 'mtest', crop }).source, plain.source, String(crop))
  }
  assert.match(plain.source, /viewBox="0 0 64 48"/)
  assert.equal(plain.height, 42)
})

test('mascotCrop: the body band on the shared canvas, taller boxes for the states with props, none on another canvas', () => {
  assert.deepEqual(MASCOT_BAND, [-20, 44, 240, 122])
  assert.deepEqual(mascotCrop('walking', MASCOT_CANVAS.slice()), MASCOT_BAND)
  assert.deepEqual(mascotCrop('greeting-fluid', [-20, -40, 240, 220]), MASCOT_BAND)
  assert.equal(mascotCrop('walking', [0, 0, 64, 48]), undefined)
  assert.equal(mascotCrop('walking', undefined), undefined)
  for (const [state, box] of Object.entries(MASCOT_CROPS)) {
    assert.ok(MASCOT_STATES.includes(state), state)
    assert.deepEqual(mascotCrop(state, MASCOT_CANVAS.slice()), box)
    // One scale, one x: only the height differs; the centre stays the band's, so the body is level in every state.
    assert.equal(box[0], MASCOT_BAND[0], state)
    assert.equal(box[2], MASCOT_BAND[2], state)
    assert.equal(box[1] + box[3] / 2, MASCOT_BAND[1] + MASCOT_BAND[3] / 2, state)
    assert.ok(box[3] > MASCOT_BAND[3], state)
  }
  // Rows beside the status line: the 28 px band box needs 2 rows (1 more than the line), not the 51 px box's 3.
  assert.equal(mascotRows(28), 2)
  assert.equal(mascotRows(51), 3)
})

test('the still variant has no animation and shows frame 0', () => {
  const r = mascotAdapt(sample(), { state: 'thinking', still: true, prefix: 'mtest' })
  assert.equal(r.ok, true, r.reason)
  assert.ok(!/@keyframes/.test(r.source))
  assert.ok(!/animation\s*:\s*mtest/.test(r.source))
  assert.match(r.source, /\*\{animation:none!important\}/)
  assert.match(r.source, /\.mtest-cm-frame-3\{opacity:0!important\}/)
  assert.match(r.source, /\.mtest-cm-frame-0\{opacity:1!important\}$|\.mtest-cm-frame-0\{opacity:1!important\}<\/style>/)
})

test('SMIL animation is dropped live and still (CSS cannot stop it), the drawing stays', () => {
  const smil = '<rect width="2" height="2"><animate attributeName="x" from="0" to="5" dur="1s" repeatCount="indefinite"/><animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="2s"/></rect><circle r="1"><set attributeName="r" to="2" begin="1s"/><animateMotion dur="3s"><mpath href="#p"/></animateMotion></circle><path id="p" d="M0 0"/>'
  for (const still of [false, true]) {
    const r = mascotAdapt(sample('thinking', smil), { state: 'thinking', still, prefix: 'mtest' })
    assert.equal(r.ok, true, r.reason)
    assert.ok(!/<(animate|animateTransform|animateMotion|set|mpath)\b/i.test(r.source), r.source)
    assert.match(r.source, /<rect width="2" height="2"/)
    assert.match(r.source, /<circle r="1"/)
  }
})

test('the pick is stable per seed and uses only allowlisted states that exist', () => {
  const avail = ['thinking', 'reading', 'asleep', 'error', 'walking-fluid', 'nope']
  const one = mascotPick(avail, mascotRng(42))
  assert.equal(mascotPick(avail, mascotRng(42)), one)
  const seen = new Set()
  for (let seed = 0; seed < 200; seed++) seen.add(mascotPick(avail, mascotRng(seed)))
  assert.deepEqual([...seen].sort(), ['reading', 'thinking', 'walking-fluid'])
  assert.equal(mascotPick([], mascotRng(1)), undefined)
  assert.equal(mascotPick(['asleep'], () => 0.5), undefined)
  assert.equal(mascotPick(['thinking'], () => 0.999), 'thinking')
})

test('the folder setting and the inside check', () => {
  assert.equal(mascotDir('~/src/mascot-studio/', '/Users/me'), '/Users/me/src/mascot-studio')
  assert.equal(mascotDir('relative/path', '/h'), undefined)
  assert.equal(mascotDir('', '/h'), undefined)
  assert.equal(mascotDir('/a\nb', '/h'), undefined)
  assert.ok(mascotInside('/m/public/mascot/thinking.svg', '/m'))
  assert.ok(!mascotInside('/etc/passwd', '/m'))
  assert.ok(!mascotInside('/mx/thinking.svg', '/m'))
})

// Ways past checks that read the raw text (pre-commit review, 2026-11-26): each must be refused, none may come back
// with the address in it.
test('the sanitiser refuses character references, image-set, cross-fade, CSS escapes and namespace aliases', () => {
  const wrap = (inner, attrs = '') => `<svg xmlns="http://www.w3.org/2000/svg"${attrs} viewBox="0 0 1 1">${inner}</svg>`
  const cases = {
    refInAttr: wrap('<rect width="1" height="1" fill="url&#40;https://evil.example/x&#41;"/>'),
    refInStyle: wrap('<style>rect{fill:url&#40;https://evil.example/x&#41;}</style>'),
    refImport: wrap('<style>&#64;import "https://evil.example/a.css";</style>'),
    refAnimatedHref: wrap('<rect width="1" height="1"><animate attributeName="&#104;ref" to="java&#115;cript:alert(1)"/></rect>'),
    refAnimatedOn: wrap('<rect width="1" height="1"><set attributeName="&#111;nclick" to="alert(1)"/></rect>'),
    imageSetAttr: wrap('<rect width="1" height="1" style="fill:image-set(&quot;https://evil.example/i.png&quot; 1x)"/>'),
    imageSetStyle: wrap('<style>rect{background:-webkit-image-set("https://evil.example/i.png" 1x)}</style>'),
    crossFade: wrap('<style>rect{background:cross-fade("https://evil.example/a.png", "b.png", 50%)}</style>'),
    escapeInFill: wrap('<rect width="1" height="1" fill="u\\72 l(https://evil.example/x)"/>'),
    xlinkAlias: wrap('<use x:href="https://evil.example/a.svg#a"/>', ' xmlns:x="http://www.w3.org/1999/xlink"'),
    otherNamespace: wrap('<rect width="1" height="1"/>', ' xmlns:x="http://evil.example/ns"'),
    wrongDefault: '<svg xmlns="http://evil.example/ns" viewBox="0 0 1 1"></svg>',
    prefixedAttr: wrap('<rect width="1" height="1" foo:bar="1"/>'),
  }
  for (const [name, text] of Object.entries(cases)) {
    const r = mascotSanitize(text)
    assert.equal(r.ok, false, name)
    assert.equal(mascotAdapt(text, { state: 'thinking' }).ok, false, name)
  }
})

test('safe real-world shapes still pass: named entities, xlink, xml:space, quoted fragment references', () => {
  const text = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10" xml:space="preserve">
    <defs><linearGradient id="g"><stop offset="0" stop-color="#000"/></linearGradient><clipPath id="c"><rect width="5" height="5"/></clipPath></defs>
    <style>.a{fill:url('#g')}.b{clip-path:url("#c")}</style>
    <rect class="a" width="1" height="1" fill="url('#g')" style="clip-path:url( '#c' )"/>
    <use xlink:href="#g"/><text x="1" y="1">a &amp; b &lt; c</text></svg>`
  const r = mascotSanitize(text)
  assert.equal(r.ok, true, r.reason)
  assert.match(r.svg, /fill="url\('#g'\)"/)
  assert.match(r.svg, /clip-path:url\( '#c' \)/)
  assert.match(r.svg, /\.a\{fill:url\('#g'\)\}\.b\{clip-path:url\("#c"\)\}/)
  assert.match(r.svg, /xlink:href="#g"/)
  assert.ok(!/none/.test(r.svg))
  assert.equal(mascotAdapt(text, { state: 'thinking' }).ok, true)
  assert.equal(mascotAdapt(sample(), { state: 'thinking' }).ok, true)
})

// The artwork that ships in assets/mascot/: every file there must pass the same checks as a person's own folder,
// or the default (mascot.dir = bundled) would draw nothing.
test('every bundled mascot file is small enough and passes the sanitiser, live and still', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs')
  const dir = new URL('../assets/mascot/', import.meta.url)
  const files = readdirSync(dir).filter((f) => f.endsWith('.svg'))
  assert.ok(files.length >= 10, 'bundled poses are there')
  for (const f of files) {
    const state = f.replace(/\.svg$/, '')
    assert.ok(MASCOT_STATES.includes(state), `${f} is an allowlisted state`)
    assert.ok(statSync(new URL(f, dir)).size <= MASCOT_MAX_BYTES, `${f} is under the size cap`)
    const text = readFileSync(new URL(f, dir), 'utf8')
    assert.equal(mascotAdapt(text, { state, size: 56 }).ok, true, `${f} live`)
    assert.equal(mascotAdapt(text, { state, size: 56, still: true }).ok, true, `${f} still`)
  }
})

// ---- the Desktop-compatible form ------------------------------------------------------------------------------------
const styleOf = (source) => [...source.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n')

test('compat (default): no [data-state in a selector, no steps(, the frame classes kept; every bundled file converts', async () => {
  const { readFileSync, readdirSync } = await import('node:fs')
  const dir = new URL('../assets/mascot/', import.meta.url)
  const files = readdirSync(dir).filter((f) => f.endsWith('.svg'))
  assert.equal(files.length, 18)
  for (const f of files) {
    const state = f.replace(/\.svg$/, '')
    const text = readFileSync(new URL(f, dir), 'utf8')
    const r = mascotAdapt(text, { state })
    assert.equal(r.ok, true, f)
    assert.deepEqual(r.compatSkipped, [], f)
    const css = styleOf(r.source)
    assert.ok(!/\[data-state/.test(css), f)
    assert.ok(!/steps\(|step-end/.test(r.source), f)
    assert.match(css, /-cm-frame-0\b/, f)
    assert.match(css, /linear infinite both/, f)
    const old = mascotAdapt(text, { state, compat: false })
    assert.match(styleOf(old.source), /\[data-state="/, f)
    assert.match(old.source, /steps\(1, end\)/, f)
    // The still variant is the old one with only the data-state scope taken out of its selectors (so it also holds
    // on the Desktop app); the reduced-motion rule is unchanged.
    const stillNew = mascotAdapt(text, { state, still: true }).source
    const stillOld = mascotAdapt(text, { state, still: true, compat: false }).source
    assert.equal(stillNew, stillOld.replace(/\[data-state="[\w-]+"\]/g, (m, at) => (stillOld.lastIndexOf('<style', at) > stillOld.lastIndexOf('</style>', at) ? '' : m)), f)
    assert.match(r.source, /@media \(prefers-reduced-motion: reduce\)\{\*\{animation:none!important\}/, f)
  }
})

test('compat: a sample with steps(1, end), step-end and a non-step animation converts only the step ones', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>
    .cm-root[data-state="walking"] .a { animation: k1 1s steps(1, end) infinite both; }
    .cm-root[data-state="walking"] .b { animation: k2 2s step-end infinite; }
    .c { animation: k3 1s ease-in-out infinite alternate; }
    @keyframes k1 { from { opacity: 1; } 50% { opacity: 0; } to { opacity: 0; } }
    @keyframes k2 { 0%, 50% { opacity: 0; } 75.5% { opacity: 1; } }
    @keyframes k3 { from { opacity: 1; } to { opacity: 0; } }
  </style><g class="cm-root" data-state="walking"><rect class="a" width="1" height="1"/><rect class="b" width="1" height="1"/><rect class="c" width="1" height="1"/></g></svg>`
  const r = mascotAdapt(svg, { state: 'walking', prefix: 'mt' })
  assert.equal(r.ok, true, r.reason)
  const css = styleOf(r.source)
  assert.match(css, /\.mt-cm-root \.mt-a \{ animation: mt-k1 1s linear infinite both; \}/)
  assert.match(css, /\.mt-cm-root \.mt-b \{ animation: mt-k2 2s linear infinite; \}/)
  assert.match(css, /\.mt-c \{ animation: mt-k3 1s ease-in-out infinite alternate; \}/)
  assert.match(css, /@keyframes mt-k1 \{0%\{ opacity: 1; \}49\.999%\{ opacity: 1; \}50%\{ opacity: 0; \}99\.999%\{ opacity: 0; \}100%\{ opacity: 0; \}\}/)
  assert.match(css, /@keyframes mt-k3 \{ from \{ opacity: 1; \} to \{ opacity: 0; \} \}/)
  assert.deepEqual(r.compatSkipped, [])
})

test('mascotHardFrames: comma lists, from/to, decimals, a repeated offset (the later wins), and what it refuses', () => {
  assert.equal(mascotHardFrames(' from { opacity: 1 } to { opacity: 0 } '), '0%{ opacity: 1 }99.999%{ opacity: 1 }100%{ opacity: 0 }')
  assert.equal(mascotHardFrames('0%, 50% { opacity: 0; } 75.5% { opacity: 1; }'), '0%{ opacity: 0; }49.999%{ opacity: 0; }50%{ opacity: 0; }75.499%{ opacity: 0; }75.5%{ opacity: 1; }99.999%{ opacity: 1; }')
  assert.equal(mascotHardFrames('0%{opacity:1}8.333333%{opacity:0}'), '0%{opacity:1}8.332333%{opacity:1}8.333333%{opacity:0}99.999%{opacity:0}')
  assert.equal(mascotHardFrames('0%{opacity:1}50%{opacity:0}100%{opacity:1}100%{opacity:0.5}'), '0%{opacity:1}49.999%{opacity:1}50%{opacity:0}99.999%{opacity:0}100%{opacity:0.5}')
  // Stops closer than 0.001 %: the hold sits half-way.
  assert.equal(mascotHardFrames('0%{opacity:1}0.0005%{opacity:0}100%{opacity:0}'), '0%{opacity:1}0.00025%{opacity:1}0.0005%{opacity:0}99.999%{opacity:0}100%{opacity:0}')
  // Refused (undefined): no 0 %, different properties per stop, a timing inside a stop, a bad offset, no stops, junk.
  assert.equal(mascotHardFrames('50%{opacity:1}100%{opacity:0}'), undefined)
  assert.equal(mascotHardFrames('0%{opacity:1}50%{transform:none}'), undefined)
  assert.equal(mascotHardFrames('0%{opacity:1;animation-timing-function:ease}100%{opacity:0}'), undefined)
  assert.equal(mascotHardFrames('0%{opacity:1}150%{opacity:0}'), undefined)
  assert.equal(mascotHardFrames(''), undefined)
  assert.equal(mascotHardFrames('0%{opacity:1'), undefined)
})

test('compat: a keyframes block it cannot read keeps its steps() and is named in compatSkipped', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>.a { animation: k1 1s steps(1, end) infinite; } @keyframes k1 { 50% { opacity: 0; } 100% { opacity: 1; } }</style><rect class="a" width="1" height="1"/></svg>`
  const r = mascotAdapt(svg, { state: 'walking', prefix: 'mt' })
  assert.equal(r.ok, true, r.reason)
  assert.deepEqual(r.compatSkipped, ['k1'])
  assert.match(r.source, /mt-k1 1s steps\(1, end\) infinite/)
  assert.match(r.source, /@keyframes mt-k1 \{ 50% \{ opacity: 0; \} 100% \{ opacity: 1; \} \}/)
})

test('mascotMode and mascot.on: off | working | always, the old `on` reads as working (what it did), default off', async () => {
  const { mascotMode, MASCOT_MODES } = await import('../hooks/mascot-logic.mjs')
  const { parseSetting, resolveSetting, storeText, desktopKey } = await import('../hooks/config-logic.mjs')
  assert.deepEqual(MASCOT_MODES, ['off', 'working', 'always'])
  for (const v of MASCOT_MODES) assert.equal(mascotMode(v), v)
  for (const v of ['on', ' ON ', 'true', 'yes']) assert.equal(mascotMode(v), 'working', v)
  for (const v of ['false', 'no']) assert.equal(mascotMode(v), 'off', v)
  for (const v of ['', 'sometimes', undefined, null, '1']) assert.equal(mascotMode(v), undefined, String(v))
  assert.deepEqual(parseSetting('mascot.on', 'always'), { ok: true, value: 'always' })
  assert.deepEqual(parseSetting('mascot.on', 'on'), { ok: true, value: 'working' })
  assert.equal(parseSetting('mascot.on', 'idle').ok, false)
  assert.equal(storeText('mascot.on', parseSetting('mascot.on', 'on').value), 'working')
  assert.deepEqual(resolveSetting('mascot.on', undefined, undefined, undefined, undefined), { value: 'off', source: 'default' })
  // A value saved before (shared or the Desktop panel's own copy) keeps today's behaviour.
  assert.deepEqual(resolveSetting('mascot.on', undefined, 'on', undefined, undefined), { value: 'working', source: 'saved' })
  assert.deepEqual(resolveSetting('mascot.on', undefined, undefined, undefined, 'on'), { value: 'working', source: 'desktop' })
  assert.deepEqual(resolveSetting('mascot.on', undefined, 'off', undefined, 'always'), { value: 'always', source: 'desktop' })
  // The Desktop mascot's keys are the panel's own; the terminal mascot's is the shared one (only the terminal reads it).
  for (const k of ['mascot.on', 'mascot.size', 'mascot.dir']) assert.equal(desktopKey(k), true, k)
  assert.equal(desktopKey('mascot.terminal'), false)
  assert.deepEqual(resolveSetting('mascot.terminal', undefined, 'working', undefined, 'always'), { value: 'working', source: 'saved' })
})

test('mascotHold: a pose is kept at least holdMs before the next replaces it', async () => {
  const { mascotHold } = await import('../hooks/mascot-logic.mjs')
  assert.deepEqual(mascotHold(undefined, 'thinking', 100, 4000), { state: 'thinking', at: 100 })
  const p = { state: 'thinking', at: 100 }
  assert.equal(mascotHold(p, 'thinking', 9000, 4000), p) // the same pose: kept, its start too
  assert.equal(mascotHold(p, 'reading', 3000, 4000), p) // too soon
  assert.deepEqual(mascotHold(p, 'reading', 4100, 4000), { state: 'reading', at: 4100 })
  assert.equal(mascotHold(p, undefined, 9000, 4000), p)
  assert.deepEqual(mascotHold(p, 'reading', 50, 4000), { state: 'reading', at: 50 }) // a clock that went back
  assert.deepEqual(mascotHold({ state: undefined, at: 0 }, 'writing', 1, 4000), { state: 'writing', at: 1 })
})
