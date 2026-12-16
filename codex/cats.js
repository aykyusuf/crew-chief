// Generated from hooks/panel-art-logic.mjs by node tools/build_codex_cats.mjs.

const INK = '#ececf1'

function artPrefix(seed) {
  let h = 2166136261
  for (const ch of String(seed ?? '')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return 'c' + (h >>> 0).toString(36).slice(0, 6)
}

const r2 = (n) => Math.round(n * 100) / 100

// One drawing's motion: keyframes and class rules collected while it is built.
// Keyframes for one there-and-back loop from one way's keyframes: each stop at p% lands at p/2 % and at
// (100 - p/2) %, so the motion runs forward over the first half and back over the second, with the same easing
// per segment. `from`/`to` count as 0%/100%; a stop left out stays implicit (the element's own style).
function mirrorFrames(body) {
  const out = new Map()
  for (const m of String(body).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const raw of m[1].split(',')) {
      const sel = raw.trim()
      const p = sel === 'from' ? 0 : sel === 'to' ? 100 : parseFloat(sel)
      if (!Number.isFinite(p)) continue
      for (const q of new Set([r2(p / 2), r2(100 - p / 2)])) out.set(q, m[2])
    }
  }
  return [...out.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([q, decl]) => `${q}%{${decl}}`)
    .join('')
}

function motion(P, now) {
  const frames = new Map()
  const t = typeof now === 'number' && Number.isFinite(now) ? now : 0
  return {
    frames,
    // `name` keyframes `body`; the element style for it: duration (s), timing, alternate or not, a phase from `now`.
    // A back-and-forth motion is written out as one there-and-back loop (mirrorFrames) instead of relying on
    // `animation-direction: alternate`: on the Desktop app the cat's tail ran one way and snapped back on every
    // swing (seen live 2026-11-15), as if the direction were dropped.
    anim(name, body, dur, { ease = 'ease-in-out', alt = true, origin, box = 'view-box', delayMs } = {}) {
      frames.set(name, alt ? mirrorFrames(body) : body)
      const cycle = dur * 1000 * (alt ? 2 : 1)
      const delay = delayMs !== undefined ? delayMs : -Math.round(t % cycle)
      const parts = [`animation:${P}${name} ${r2(cycle / 1000)}s ${ease} ${delay}ms infinite`]
      if (box) parts.push(`transform-box:${box}`)
      if (origin) parts.push(`transform-origin:${origin}`)
      return `class="${P}a" style="${parts.join(';')}"`
    },
    once(name, body, durMs, agoMs) {
      frames.set(name, body)
      return `class="${P}a" style="animation:${P}${name} ${durMs}ms ease-out ${-Math.max(0, Math.round(agoMs))}ms both"`
    },
  }
}

function styleBlock(P, mo, extra = '') {
  // Nothing moves (a still face): no style at all, so not one animation rule is left for the host to run.
  if (mo.frames.size === 0 && extra === '') return ''
  const kf = [...mo.frames].map(([name, body]) => `@keyframes ${P}${name}{${body}}`).join('')
  return `<style>${extra}${kf}@media (prefers-reduced-motion:reduce){.${P}a{animation:none!important}.${P}m{display:none}}</style>`
}

const STILL = { anim: () => '' }

function marks(xs, ys, step, color, rFull, rRing, sw) {
  return xs.map((x, i) => (i < (step ?? 0) ? `<circle cx="${x}" cy="${ys[i]}" r="${rFull}" fill="${color}"/>` : `<circle cx="${x}" cy="${ys[i]}" r="${rRing}" fill="none" stroke="${color}" stroke-width="${sw}"/>`)).join('')
}

// A round green badge with a white tick, centred at (x, y).
function checkBadge(x, y) {
  return `<circle cx="${x}" cy="${y}" r="2.3" fill="#34c759" stroke="#1e7a36" stroke-width=".5"/><path d="M${r2(x - 1.1)} ${r2(y + 0.1)}l.8.9 1.5-1.8" stroke="#fff" stroke-width=".7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
}

// mo and k: the newer kinds' hats may move (the researcher's tassel, the smoke puff); the motion is the
// character's own, so in performance mode it is the still one.
function catAccessory(kind, mo = STILL, k = 1) {
  switch (kind) {
    case 'security-reviewer':
      // Narrow dark pill glasses with one soft green glint (the coat is drawn on the body).
      return '<g stroke="#5b6170" stroke-width=".6" fill="#0b0d10" fill-opacity=".93"><rect x="5.9" y="18.9" width="8.6" height="4.6" rx="2.3"/><rect x="15.5" y="18.9" width="8.6" height="4.6" rx="2.3"/></g><path d="M14.5 20q.5-.7 1 0M5.9 20.2L3.4 19.4M24.1 20.2L26.6 19.4" stroke="#5b6170" stroke-width=".7" fill="none" stroke-linecap="round"/><path d="M7.6 22.4L9.6 19.6M17.2 22.4L19.2 19.6" stroke="#7fb896" stroke-width=".7"/>'
    case 'ui-designer':
      return '<g transform="rotate(-12 15 9)"><ellipse cx="14" cy="9.4" rx="8.8" ry="3.3" fill="#c8304f" stroke="#7a1a2e" stroke-width=".7"/><path d="M8 9.6q6 1.6 12.4-.2" stroke="#e0566f" stroke-width=".6" fill="none" opacity=".7"/><path d="M14.4 6.2l.3-2" stroke="#7a1a2e" stroke-width="1.1" stroke-linecap="round"/></g>'
    case 'ui-implementer':
      return '<path d="M7.5 11.6Q7.5 4.6 15 4.6Q22.5 4.6 22.5 11.6Z" fill="#f7f5ee" stroke="#a39c86" stroke-width=".6"/><rect x="7.5" y="9.4" width="15" height="2" fill="#ff7a45"/><path d="M15 11.4H24.6Q25 12.6 23.8 12.8H15Z" fill="#e7e2d4" stroke="#a39c86" stroke-width=".5"/><circle cx="11.6" cy="7.4" r=".9" fill="#2f6fde"/><circle cx="17.8" cy="6.6" r=".75" fill="#e0569b"/>'
    case 'ui-scout':
      return '<ellipse cx="15" cy="10.6" rx="10.6" ry="2.2" fill="#c9a86a" stroke="#7e6534" stroke-width=".6"/><path d="M9.6 10.4Q9.4 4 15 4Q20.6 4 20.4 10.4Z" fill="#d6b77a" stroke="#7e6534" stroke-width=".6"/><rect x="9.6" y="8.2" width="10.8" height="1.6" fill="#5a4424"/>'
    case 'critic':
      // A top hat and a gold monocle on the right eye.
      return '<g transform="rotate(8 15 9)"><ellipse cx="15" cy="10.4" rx="7.6" ry="1.8" fill="#1f1c24" stroke="#4a4552" stroke-width=".6"/><rect x="10.4" y="2.4" width="9.2" height="8" rx=".8" fill="#1f1c24" stroke="#4a4552" stroke-width=".6"/><rect x="10.4" y="7.6" width="9.2" height="1.6" fill="#8c2f45"/></g><circle cx="19.8" cy="21" r="4.4" fill="#e8f4ff" fill-opacity=".12" stroke="#e5b53a" stroke-width=".9"/><path d="M23.4 23.6q1.8 2.4.6 5" stroke="#e5b53a" stroke-width=".6" fill="none"/>'
    case 'researcher':
      // A mortarboard whose tassel swings.
      return `<path d="M10.6 9.6V6.8H19.4V9.6Q15 11 10.6 9.6Z" fill="#1e2230"/><path d="M4.6 6L15 2.6L25.4 6L15 9.2Z" fill="#2b3145" stroke="#4d5672" stroke-width=".6" stroke-linejoin="round"/><path d="M15 5.9L23.6 6.6" stroke="#ffc400" stroke-width=".8"/><circle cx="15" cy="5.9" r=".8" fill="#ffc400"/><g ${mo.anim('tas', 'from{transform:rotate(-12deg)}to{transform:rotate(12deg)}', 1.8 * k, { origin: '23.6px 6.6px' })}><path d="M23.6 6.6V11.2" stroke="#ffc400" stroke-width=".8"/><ellipse cx="23.6" cy="12" rx=".9" ry="1.3" fill="#ffc400"/></g>`
    case 'ui-smoke':
      // A small smoke cloud over the head, drifting up.
      return `<g ${mo.anim('puff', 'from{transform:translateY(1px);opacity:.55}to{transform:translateY(-2px);opacity:1}', 1.6 * k)}><g fill="#d8dce4"><circle cx="19.4" cy="6.4" r="2.2"/><circle cx="22" cy="5.4" r="2.6"/><circle cx="24.6" cy="6.6" r="2"/><circle cx="22" cy="7.6" r="2"/><circle cx="26.8" cy="2.8" r="1"/></g><g fill="#fff" opacity=".7"><circle cx="21.2" cy="4.6" r="1"/><circle cx="18.8" cy="5.8" r=".7"/></g></g>`
    case 'scanner':
      return '<line x1="15" y1="10" x2="15" y2="5.5" stroke="#c9d0e4" stroke-width="1"/><path d="M11 2.5Q15 8 19 2.5Z" fill="#e6ebf7" stroke="#9aa3c4" stroke-width=".6"/>'
    case 'deep-reader':
      return '<g fill="#fff" fill-opacity=".08" stroke="#d9b45a" stroke-width=".9"><circle cx="10.2" cy="21" r="4.5"/><circle cx="19.8" cy="21" r="4.5"/></g><path d="M14.6 20.6q.4-.6.8 0" stroke="#d9b45a" stroke-width=".9" fill="none"/>'
    case 'implementer':
      return '<path d="M7.5 11Q7.5 4 15 4Q22.5 4 22.5 11Z" fill="#ffcc33"/><rect x="6" y="10.2" width="18" height="2.6" rx="1.3" fill="#e6a800"/><rect x="14" y="4.3" width="2" height="6.5" fill="#e6a800"/>'
    case 'implementer-hard':
      return '<path d="M7.5 11.5Q7.5 4.5 15 4.5Q22.5 4.5 22.5 11.5Z" fill="#9aa3c4" stroke="#5d6688" stroke-width=".7"/><path d="M13 5L15 2L17 5Z" fill="#e0503f"/><rect x="6.5" y="10.4" width="17" height="2" rx="1" fill="#5d6688"/>'
    case 'reviewer':
      return '<circle cx="19.8" cy="21" r="4.5" fill="#fff" fill-opacity=".08" stroke="#d9b45a" stroke-width=".9"/><path d="M24.2 22.4q2.2 3 .4 5.6" stroke="#d9b45a" stroke-width=".55" fill="none" stroke-dasharray=".9 .7"/><rect x="11" y="3.4" width="8" height="6.4" rx=".8" fill="#23263a"/><rect x="11" y="6.6" width="8" height="1.3" fill="#ff5a7a"/><rect x="8.6" y="9.4" width="12.8" height="1.8" rx=".9" fill="#23263a"/>'
    case 'planner':
      return '<ellipse cx="13.5" cy="9.6" rx="8" ry="2.8" fill="#3b4f7d"/><path d="M7 9.2Q13 4.6 20.5 8.8" fill="#3b4f7d"/><circle cx="13" cy="5.8" r="1" fill="#5a71a8"/>'
    case 'mechanic':
      return '<path d="M4.5 13.4Q15 10 25.5 13.4" stroke="#5b4a3f" stroke-width="1.6" fill="none"/><g stroke="#5b4a3f" stroke-width=".9" fill="#7fd6ff"><circle cx="11.4" cy="12" r="2.5"/><circle cx="18.6" cy="12" r="2.5"/></g><path d="M10.5 11.1l1-.5M17.7 11.1l1-.5" stroke="#fff" stroke-width=".55" stroke-linecap="round"/>'
    case 'ui-tester':
      return '<path d="M3.6 19Q3.6 6.8 15 6.8Q26.4 6.8 26.4 19" stroke="#2b2f45" stroke-width="1.8" fill="none"/><rect x="1.6" y="15.5" width="4.2" height="8" rx="2.1" fill="#ff6fa0"/><rect x="24.2" y="15.5" width="4.2" height="8" rx="2.1" fill="#ff6fa0"/>'
    case 'generic':
      return '<circle cx="21.5" cy="9.6" r="1.6" fill="#f7b6c7"/><circle cx="23.4" cy="8.4" r="1.1" fill="#f7b6c7"/>'
    default:
      return ''
  }
}

function cat(kind, C, step, mo, k, eyesAttr) {
  const P = '#8592ad'
  return (
    `<g ${mo.anim('tail', 'from{transform:rotate(-12deg)}to{transform:rotate(10deg)}', 1.5 * k, { origin: '9px 39px' })}><path d="M9.5 39.5C3 40 1 33 3.6 28.5" stroke="${P}" stroke-width="3.4" fill="none" stroke-linecap="round"/><path d="M3.2 31C2.9 30 3.1 29.2 3.6 28.5" stroke="#6f7c98" stroke-width="3.4" fill="none" stroke-linecap="round"/></g>` +
    (kind === 'security-reviewer'
      ? // A long charcoal coat over a dark green shirt, two green buttons; a lighter rim keeps it on a dark band.
        '<ellipse cx="15" cy="34.8" rx="9.3" ry="7.3" fill="#2c3039" stroke="#545b6b" stroke-width=".6"/><path d="M11.6 28.6H18.4L15 35.6Z" fill="#163a25"/><path d="M11.6 28.6L14.6 37M18.4 28.6L15.4 37" stroke="#545b6b" stroke-width=".7"/><g fill="#39ff7a"><circle cx="15" cy="38.4" r=".7"/><circle cx="15" cy="40.4" r=".7"/></g>'
      : '<ellipse cx="15" cy="34.8" rx="9.3" ry="7.3" fill="#f8f2e7"/><ellipse cx="15" cy="34" rx="4.8" ry="4.8" fill="#fffaf3"/>') +
    `<ellipse cx="11.3" cy="41" rx="2.9" ry="1.9" fill="${P}"/><ellipse cx="18.7" cy="41" rx="2.9" ry="1.9" fill="${P}"/>` +
    `<g ${mo.anim('head', 'from{transform:rotate(-3deg)}to{transform:rotate(3deg)}', 3.4 * k, { origin: '15px 29px' })}>` +
    `<path d="M4.9 15L5.6 5L12.8 10.2ZM25.1 15L24.4 5L17.2 10.2Z" fill="${P}" stroke="${P}" stroke-width="1.8" stroke-linejoin="round"/><path d="M6.7 12.2L7.1 7.4L10.6 10.3ZM23.3 12.2L22.9 7.4L19.4 10.3Z" fill="#f7b6c7"/>` +
    `<ellipse cx="15" cy="19.8" rx="12.3" ry="10.2" fill="#f8f2e7"/><ellipse cx="15" cy="23" rx="8.4" ry="6" fill="${P}" opacity=".2"/><ellipse cx="15" cy="23.8" rx="6" ry="4.6" fill="${P}" opacity=".26"/><ellipse cx="15" cy="24.8" rx="3.4" ry="2.8" fill="${P}" opacity=".32"/>` +
    `<ellipse cx="13.9" cy="26.3" rx="1.6" ry="1.2" fill="#fbf6ee"/><ellipse cx="16.1" cy="26.3" rx="1.6" ry="1.2" fill="#fbf6ee"/><ellipse cx="6.9" cy="25.2" rx="2.1" ry="1.25" fill="#f7a1b8" opacity=".6"/><ellipse cx="23.1" cy="25.2" rx="2.1" ry="1.25" fill="#f7a1b8" opacity=".6"/>` +
    `<g ${eyesAttr ?? mo.anim('bl', '0%,93%,100%{transform:none}96%{transform:scaleY(.1)}', 6.4, { alt: false, box: 'fill-box', origin: '50% 50%' })}>` +
    `<circle cx="10.2" cy="21" r="3.7" fill="#5fa8e8" stroke="#3e5579" stroke-width=".45"/><ellipse cx="10.45" cy="21.3" rx="2.05" ry="2.55" fill="#1c2740"/><circle cx="9.05" cy="19.6" r="1.25" fill="#fff"/><circle cx="11.4" cy="22.7" r=".6" fill="#fff" opacity=".85"/>` +
    `<circle cx="19.8" cy="21" r="3.7" fill="#5fa8e8" stroke="#3e5579" stroke-width=".45"/><ellipse cx="20.05" cy="21.3" rx="2.05" ry="2.55" fill="#1c2740"/><circle cx="18.65" cy="19.6" r="1.25" fill="#fff"/><circle cx="21" cy="22.7" r=".6" fill="#fff" opacity=".85"/></g>` +
    `<path d="M14.4 24.9h1.2l-.6.7z" fill="#f29ab0" stroke="#f29ab0" stroke-width=".6" stroke-linejoin="round"/><path d="M13.8 26.1q.6.65 1.2 0q.6.65 1.2 0" stroke="#55607c" stroke-width=".5" fill="none" stroke-linecap="round"/>` +
    `<path d="M5.6 24l-3.8-.6M5.6 25.5l-3.8.5M24.4 24l3.8-.6M24.4 25.5l3.8.5" stroke="#fff" stroke-width=".4" opacity=".5" stroke-linecap="round"/>` +
    catAccessory(kind, mo, k) +
    `</g>` +
    `<path d="M8.5 28.8Q15 31.8 21.5 28.8" stroke="#2a3150" stroke-width="2.3" fill="none" stroke-linecap="round"/>` +
    marks([9.8, 12.4, 15, 17.6, 20.2], [29.04, 29.76, 30, 29.76, 29.04], step, C, 0.95, 0.7, 0.5) +
    `<circle cx="15" cy="32.5" r="1.5" fill="${C}"/><circle cx="14.5" cy="32" r=".45" fill="#fff" opacity=".8"/>` +
    (kind === 'verifier' ? checkBadge(21.2, 33) : '')
  )
}

function tool(kind, C, mo, k) {
  switch (kind) {
    case 'scanner':
      return `<circle cx="38.5" cy="22" r="8.5" fill="#0f1c24" stroke="${C}" stroke-width="1.2"/><circle cx="38.5" cy="22" r="4.5" fill="none" stroke="${C}" stroke-width=".6" opacity=".45"/><g ${mo.anim('spin', 'to{transform:rotate(360deg)}', 2.4 * k, { alt: false, ease: 'linear', origin: '38.5px 22px' })}><path d="M38.5 22L38.5 13.5A8.5 8.5 0 0 1 45.86 17.75Z" fill="${C}" opacity=".35"/><line x1="38.5" y1="22" x2="38.5" y2="13.5" stroke="${C}" stroke-width="1.2"/></g><circle ${mo.anim('pul', 'to{opacity:.2}', 1.6 * k)} cx="42" cy="19" r="1.1" fill="#fff"/>`
    case 'deep-reader':
      return `<path d="M29 34L38 32L38 18L29 20ZM38 32L47 34L47 20L38 18Z" fill="#f4ecd8" stroke="${C}" stroke-width=".8" stroke-linejoin="round"/><path d="M31 23L36 21.9M31 26L36 24.9M31 29L35 28.1M40 21.9L45 23M40 24.9L45 26M40 27.9L45 29" stroke="#8b8fa8" stroke-width=".6"/><g ${mo.anim('read', 'from{transform:translateY(0)}to{transform:translateY(7px)}', 1.8 * k)}><path d="M39.6 21.5L45.4 22.8" stroke="${C}" stroke-width="1.6" opacity=".6" stroke-linecap="round"/></g>`
    case 'implementer':
      return `<rect x="33" y="36" width="14" height="5" rx="1" fill="#c77b58"/><path d="M40 36v5" stroke="#0d0f1a" stroke-width=".6"/><rect x="39.4" y="32" width="1.2" height="4" fill="#aab3cc"/><g ${mo.anim('ham', 'from{transform:rotate(-22deg)}to{transform:rotate(4deg)}', 0.9 * k, { origin: '30px 26px' })}><rect x="30" y="25" width="11" height="2" rx="1" fill="#b58a55"/><rect x="38" y="21" width="4.5" height="10" rx="1" fill="#c9d0e4"/></g><circle ${mo.anim('spark', 'to{opacity:0}', 0.45 * k)} cx="40" cy="31.4" r="1.3" fill="#ffd27a"/>`
    case 'implementer-hard':
      return `<g ${mo.anim('spin', 'to{transform:rotate(360deg)}', 3 * k, { alt: false, ease: 'linear', origin: '37px 20px' })}><circle cx="37" cy="20" r="6.5" fill="none" stroke="${C}" stroke-width="3.2" stroke-dasharray="2.6 2.5"/><circle cx="37" cy="20" r="4.6" fill="#12172b" stroke="${C}" stroke-width="1.2"/><circle cx="37" cy="20" r="1.4" fill="${C}"/></g><g ${mo.anim('rev', 'to{transform:rotate(-360deg)}', 2 * k, { alt: false, ease: 'linear', origin: '42.5px 31.5px' })}><circle cx="42.5" cy="31.5" r="4.2" fill="none" stroke="#c9d0e4" stroke-width="2.6" stroke-dasharray="2 1.95"/><circle cx="42.5" cy="31.5" r="2.6" fill="#12172b" stroke="#c9d0e4" stroke-width=".9"/></g>`
    case 'reviewer':
      return `<rect x="30" y="9" width="13" height="27" rx="2" fill="#eef1fa" stroke="${C}" stroke-width=".8"/><rect x="34" y="7.5" width="5" height="3" rx="1" fill="#9aa3c4"/><path d="M31.8 15.5l1.2 1.2l2.2-2.4M31.8 22.5l1.2 1.2l2.2-2.4M31.8 29.5l1.2 1.2l2.2-2.4" stroke="${C}" stroke-width="1.1" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M37 15.6H41M37 22.6H41M37 29.6H40" stroke="#9aa3c4" stroke-width=".8"/><g ${mo.anim('lens', 'from{transform:translateY(-2px)}to{transform:translateY(13px)}', 2.6 * k)}><circle cx="42" cy="16" r="3.6" fill="#fff" fill-opacity=".18" stroke="${INK}" stroke-width="1.3"/><line x1="44.6" y1="18.6" x2="47" y2="21.4" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/></g>`
    case 'planner':
      return `<rect x="29" y="8" width="18" height="28" rx="2" fill="#0f2a4d" stroke="#4f8fd6" stroke-width=".8"/><path d="M35 8V36M41 8V36M29 15H47M29 22H47M29 29H47" stroke="#4f8fd6" stroke-width=".4" opacity=".45"/><path d="M32 31V22L38 16L44 22V31Z" fill="none" stroke="${C}" stroke-width="1" stroke-linejoin="round" opacity=".55"/><g ${mo.anim('pen', 'from{transform:translateX(0)}to{transform:translateX(12px)}', 2.2 * k)}><path d="M31.6 24.8l1.6.9-4 7-1.6-.9z" fill="#ffd23f"/><path d="M27.6 31.8l-.3 1.9 1.9-1z" fill="#f2c79a"/></g><rect x="32" y="33" width="12" height="1.2" rx=".6" fill="${C}"/>`
    case 'mechanic':
      return `<polygon points="39,18 42.5,20 42.5,24 39,26 35.5,24 35.5,20" fill="#8a93b8" stroke="#5d6688" stroke-width=".7"/><circle cx="39" cy="22" r="1.4" fill="#3a4466"/><g ${mo.anim('wr', 'from{transform:rotate(-16deg)}to{transform:rotate(16deg)}', 1.3 * k, { origin: '39px 22px' })}><path d="M39 15.6A6.4 6.4 0 1 0 39 28.4A6.4 6.4 0 1 0 39 15.6ZM39 17.6A4.4 4.4 0 1 1 39 26.4A4.4 4.4 0 1 1 39 17.6Z" fill="#c9d0e4" fill-rule="evenodd"/><rect x="37.7" y="27.5" width="2.6" height="12" rx="1.3" fill="#c9d0e4"/></g>`
    case 'ui-tester':
      return `<rect x="29.5" y="8" width="17.5" height="26" rx="2" fill="#12172b" stroke="${C}" stroke-width=".8"/><path d="M29.5 10a2 2 0 0 1 2-2h13.5a2 2 0 0 1 2 2v2h-17.5Z" fill="${C}" opacity=".3"/><rect x="32" y="15" width="12.5" height="5" rx="1.2" fill="none" stroke="${C}" stroke-width=".8"/><rect x="32" y="23" width="12.5" height="5" rx="1.2" fill="none" stroke="${C}" stroke-width=".8"/><g ${mo.anim('cur', 'from{transform:translate(0,0)}to{transform:translate(6px,-8px)}', 1.6 * k)}><circle cx="35.5" cy="25.5" r="2.4" fill="none" stroke="${C}" stroke-width=".9"/><path d="M35.5 25.5L35.5 32L37.3 30.5L38.7 33.3L40 32.7L38.6 30L41 30Z" fill="#fff" stroke="#10142a" stroke-width=".4"/></g>`
    case 'security-reviewer':
      // A monitor of green code falling: dashed columns slide one dash period down in a loop, the bezel hides the ends.
      return `<rect x="29" y="9" width="18" height="25" rx="2" fill="#0c1410"/><path ${mo.anim('code', 'from{transform:translateY(0)}to{transform:translateY(3px)}', 1.2 * k, { alt: false, ease: 'linear' })} d="M33 9V30.5M37.5 11V30.5M42 10V30.5" stroke="#39ff7a" stroke-width="1.1" stroke-dasharray="1.6 1.4"/><g fill="#1a1f24"><rect x="29.4" y="9.4" width="17.2" height="3" rx="1.6"/><rect x="29.4" y="29" width="17.2" height="4.6" rx="1.6"/></g><rect x="29" y="9" width="18" height="25" rx="2" fill="none" stroke="${C}" stroke-width=".8"/>`
    case 'ui-designer':
      // A palette; the brush dabs at the colours.
      return `<path d="M31 22c0-6 5-9 10-8.4c5 .6 6.4 4.6 4.6 7.2c-1.2 1.8-3.6.6-4.4 2.4c-.8 1.8 1.6 3.2-.4 4.6c-3 2-9.8.6-9.8-5.8Z" fill="#e9c79a" stroke="#8a6234" stroke-width=".7"/><circle cx="34.5" cy="19.6" r="1.3" fill="#e0262b"/><circle cx="38.4" cy="17.4" r="1.3" fill="#2f6fde"/><circle cx="42.4" cy="17.8" r="1.3" fill="#ffc400"/><circle cx="34.8" cy="24" r="1.3" fill="#34c759"/><circle cx="39.4" cy="23.4" r="1.1" fill="#0c0f1a" opacity=".55"/><g ${mo.anim('dab', 'from{transform:rotate(-14deg)}to{transform:rotate(6deg)}', 1.3 * k, { origin: '46px 34px' })}><path d="M46 34L40.6 22.2" stroke="#b5793e" stroke-width="1.3" stroke-linecap="round"/><path d="M40.6 22.2L39.9 20.7" stroke="#c9d0e4" stroke-width="1.5"/><ellipse cx="39.5" cy="19.6" rx=".9" ry="1.2" fill="#e0569b"/></g>`
    case 'ui-implementer':
      // A screen of blocks; the brush paints the bottom bar as it goes.
      return `<rect x="29" y="9" width="18" height="25" rx="2" fill="#12172b" stroke="${C}" stroke-width=".8"/><rect x="31.5" y="12" width="13" height="3" rx="1" fill="${C}" opacity=".35"/><rect x="31.5" y="17.5" width="6" height="6" rx="1" fill="#ff7a45" opacity=".8"/><rect x="39" y="17.5" width="5.5" height="2" rx="1" fill="#c9d0e4" opacity=".5"/><rect x="31.5" y="26.5" width="13" height="3.4" rx="1.2" fill="#ff7a45" ${mo.anim('paint', 'from{transform:scaleX(.08)}to{transform:scaleX(1)}', 1.8 * k, { box: 'fill-box', origin: '0 50%' })}/><g ${mo.anim('brush', 'from{transform:translateX(0)}to{transform:translateX(12px)}', 1.8 * k)}><path d="M32.6 26L34.8 20.4" stroke="#b5793e" stroke-width="1.1" stroke-linecap="round"/><rect x="31.4" y="25.6" width="2.4" height="2.6" rx=".6" fill="#ff7a45" stroke="#c2502a" stroke-width=".4"/></g>`
    case 'ui-scout':
      // Binoculars sweeping the view; a star blinks where something turned up.
      return `<g transform="matrix(1.3 0 0 1.3 -11.55 -4.5)"><g ${mo.anim('scan', 'from{transform:rotate(-10deg)}to{transform:rotate(10deg)}', 2.4 * k, { origin: '38.5px 30px' })}><g fill="#2c3242" stroke="${C}" stroke-width=".7"><rect x="33.6" y="16" width="4.6" height="9" rx="2"/><rect x="38.8" y="16" width="4.6" height="9" rx="2"/></g><rect x="37.6" y="18.5" width="1.8" height="3" fill="#59607a"/><g fill="#9fd8ff" stroke="#2c3242" stroke-width=".6"><circle cx="35.9" cy="16.6" r="2"/><circle cx="41.1" cy="16.6" r="2"/></g><circle cx="35.3" cy="16" r=".6" fill="#fff"/><circle cx="40.5" cy="16" r=".6" fill="#fff"/></g></g><path ${mo.anim('spot', 'from{opacity:.15}to{opacity:1}', 1.2 * k)} d="M44 7.6l.7 1.7 1.7.7-1.7.7-.7 1.7-.7-1.7-1.7-.7 1.7-.7Z" fill="#ffd27a"/>`
    case 'critic':
      // A score card held up and wagged.
      return `<g ${mo.anim('score', 'from{transform:translateY(2px) rotate(-4deg)}to{transform:translateY(-2px) rotate(4deg)}', 1.6 * k, { origin: '38px 34px' })}><rect x="37.2" y="24" width="1.6" height="12" rx=".8" fill="#b58a55"/><rect x="31" y="9" width="14" height="16" rx="1.6" fill="#fffdf5" stroke="#8c2f45" stroke-width=".8"/><path d="M34.6 12.6H41.4L37 22" stroke="#d7263d" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>`
    case 'researcher':
      // A stack of books and a magnifier moving over them.
      return `<rect x="30" y="30" width="16" height="3.4" rx=".6" fill="#5fafbe" stroke="#2f6f7a" stroke-width=".5"/><rect x="31" y="26.6" width="14" height="3.4" rx=".6" fill="#e98a78" stroke="#9a4a3c" stroke-width=".5"/><rect x="30.6" y="23.2" width="13" height="3.4" rx=".6" fill="#7a8cc9" stroke="#45518a" stroke-width=".5"/><path d="M32 31.7H44M33 28.3H43M32.6 24.9H41.6" stroke="#f6ebd0" stroke-width=".5" opacity=".7"/><g ${mo.anim('mag', 'from{transform:translate(0,0)}to{transform:translate(5px,-3px)}', 2.2 * k)}><circle cx="35" cy="16" r="3.6" fill="#fff" fill-opacity=".18" stroke="${INK}" stroke-width="1.2"/><line x1="37.6" y1="18.6" x2="40" y2="21.4" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/></g>`
    case 'verifier': {
      // A clipboard whose ticks appear one by one, then clear for the next round.
      const tick = (name, y, from) =>
        `<path ${mo.anim(name, `0%,${from}%{opacity:0}${from + 8}%,88%{opacity:1}96%,100%{opacity:0}`, 3.2 * k, { alt: false })} d="M33.4 ${y}l1.1 1.1 2-2.2" stroke="#1fa34a" stroke-width="1.1" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
      return `<rect x="30" y="9" width="15" height="25" rx="2" fill="#6b5538" stroke="#3e3020" stroke-width=".7"/><rect x="32" y="12" width="11" height="20" rx="1" fill="#fafaf6"/><rect x="34.5" y="7.6" width="6" height="3" rx="1" fill="#aeb6c6"/><path d="M38 16.4H41.6M38 22.4H41.6M38 28.4H41" stroke="#8892a6" stroke-width=".8"/>` + tick('ck1', 16.4, 8) + tick('ck2', 22.4, 30) + tick('ck3', 28.4, 52)
    }
    case 'ui-smoke':
      // A flashlight whose beam pulses.
      return `<path ${mo.anim('beam', 'from{opacity:.25}to{opacity:.75}', 1.1 * k)} d="M36 25.4L44.1 17.1L47.3 23.3Z" fill="#fff6c0"/><g transform="rotate(-28 33 27)"><rect x="28.4" y="25.6" width="6.4" height="2.8" rx=".9" fill="#3b7bff" stroke="#1e3f8a" stroke-width=".5"/><rect x="34.4" y="25" width="2" height="4" rx=".6" fill="#c9ced8" stroke="#6b6f7a" stroke-width=".5"/></g>`
    default:
      // An agent type the art does not know: a speech bubble with three calm dots.
      return `<path d="M31 14h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-4 4v-4h-2a2 2 0 0 1-2-2V16a2 2 0 0 1 2-2Z" fill="#12172b" stroke="${C}" stroke-width=".9"/><g ${mo.anim('dots', 'to{opacity:.25}', 1.2 * k)}><circle cx="34" cy="21" r="1.3" fill="${C}"/><circle cx="38" cy="21" r="1.3" fill="${C}"/><circle cx="42" cy="21" r="1.3" fill="${C}"/></g>`
  }
}
