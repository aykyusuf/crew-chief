// crew-chief crew-ui: a band above the prompt with what a long session needs at a glance. Part of the mod in
// hooks/register.js (Claude Code 2.1.287+). On by default and quiet (it draws nothing while there is nothing to say);
// /crew-ui off turns it off. It never writes to settings.json (the person's own status line is left alone).
//
// In the terminal, with a status line of the person's own set, the quiet band leaves out the context and the
// limits (that line has them); on the Desktop app, or with `/crew-ui full`, they are shown.
// Quiet mode (the default) shows only what is worth a look (the context is not drawn: a toast says once when it
// passes the compaction size or 70 %); `/crew-ui full` shows everything all the time (on Desktop without the graph):
//   ctx 52% 520k/1M   5h 4% ~4h20m   7d 96% ~5d13h   guard on · 1 held   saver on   [ 1 compact ]
//   deep-reader        sonnet-5.5 ●●○○○ medium ▓▓░░░░ 40%  12k  reading auth
//
// The band is raised on the terminal and the Desktop app only (not VS Code, which keeps the status line of
// hooks/src/agent-row.js). One hook draws the band, so another plugin's band and this one compete; a survey
// always wins (hasSurvey). The layout is pure (hooks/ui-logic.mjs); this file reads the data and draws.
//   - data: $.session.usage (context, windows), the subagents of agent-row.js and progress.js, the guard and
//     the saver, and the compaction threshold of compact-flow.js;
//   - redraw: uiTouch() asks for one after a turn, a measurement or an agent change ($.ui.invalidate folds
//     bursts, ten a second at most);
//   - the compact key shows only when compaction is advised (past the "ask" size). Its hotkey is a digit, the
//     one key a band answers from an empty composer without being focused; so it must not exist all the time,
//     or the first digit someone types would press it. Pressing it asks the usual question (/crew-compact).
// The extras (on by default with the band, `/crew-ui extras off`): plain text added to the engine's own lines,
// which take no colour: the model and effort after the spinner word and before the turn line, a note in the
// footer's mode labels, a limit note after the prompt hint. Nothing is replaced, only added.
// CREW_CHIEF_UI=on|off beats the saved choice. Any failure draws nothing (the engine's own band).
import { rowBandRows, rowRefreshSurfaces, rowSurfaces } from './agent-row.mjs'
import { resolveLang } from './lang.mjs'
import { cfgDeskRaw, cfgDeskRestore, cfgDesktopNote, cfgDesktopReset, cfgGet, cfgSet, cfgState, nowMs, storeDrop } from './config.mjs'
// The settings pane (hooks/src/settings-pane.js, opened by ⚙) and the status line's pure logic (presets, undo, reset).
import { spIsOpen, spNote, spClose, spRefresh, spScopeName, spToggle } from './settings-pane.mjs'
import { LINE_SHOW_KEYS, OPTION_STEPS, moveOrder, normalizeHex, presetValues, resetKeys, undoStack } from './line-editor-logic.mjs'
import { mtModeRefresh, mtOnAppend, mtWhy } from './message-time.mjs'
import { desktopKey, envName, formatSetting } from './config-logic.mjs'
import { t } from './saver-i18n.mjs'
import { compactAskAt, compactBandPress, compactCtxStale, compactKeyDue, runningAgents } from './compact-flow.mjs'
import { guardSummary } from './guard.mjs'
import { agentBar, agentCardText, agentFace, artElapsed, artTokens, CARD_LOOK, cardTint, modelColor, saverBadge, SAVER_LOOK } from './panel-art-logic.mjs'
import { paneCloseText } from './crew-panes.mjs'
import { avBandCompose, avBandDraft, avBandDraftOf, avBandFullView, avBandName, avBandOpenPane, avBandSend, avBandView } from './agent-view.mjs'
import { BAND_EXTRA_MAX, bandExtraRows, fitSections, sendPlan } from './agent-view-logic.mjs'
import { MASCOT_MAX_BYTES, MASCOT_STATES, mascotAdapt, mascotCrop, MASCOT_MODES, mascotDir, mascotHold, mascotInside, mascotPaths, mascotRng, mascotRows } from './mascot-logic.mjs'
import { TM_LOOKS, TM_MODES, TM_SIZES, tmIdleState, tmWorkState } from './terminal-mascot-logic.mjs'
import { tmActivityNow } from './terminal-mascot.mjs'
import { agentTableCells, agentTableWidths, cardBlockRows, tableBlockRows, tableLinesFit, bandBudgetText, bandRows, idRingPush, messageIdMatch, cardBudget, cardGrid, cardRowsFit, cardLine1Cells, cardNeedCells, cardTextRoom, CARD_CELLS, ctxAlert, ctxChip, ctxStaleChip, demoContent, modeLabels, modelChip, COMPACT_ICON, COMPACT_LABEL, PERF_ASK, PERF_READERS_DIR, perfArg, perfChoices, perfIcon, perfInForce, perfParts, perfReaderLive, perfToggle, placeFolder, questionRows, quietFacts, SET_CELL_PX, SET_LOOK, SET_SIZES, setSourceName, setPanelItems, settingsText, SHOW_PARTS, showOf, spinnerWord, statusLineSegments, statusSegments, tailText, windowChip } from './ui-logic.mjs'
// The status line's looks and parts (line.*, show.*).
import { LINE_LOOKS, lineGapOf, SHOW_KEYS } from './ui-logic.mjs'
// Each part's own style, the spacing and the detail (line.part.*, line.gap, line.pad, line.detail).
import { DETAIL_ROWS, DETAIL_WORDS, EDIT_PARTS, LINE_DETAILS, LINE_GAPS, LINE_PADS, PART_STYLES, detailLayout, lineDetailRows, lineDetailText, lineRowsOf, lineSpacing } from './ui-logic.mjs'
import { LIMIT_SIZE_PX, LIMIT_STYLES, limitDraw } from './panel-art-logic.mjs' // the limits' styles and sizes (line.limits.*)
import { CARD_SIZE, DENSITIES, cardColumnWidths, cardSizeFit, cardSizeNeedCells, cardSizeOf, cardSizeWant, tableFit, TABLE_ROWS } from './ui-logic.mjs'
// A part's own colour (line.part.<part>.hue).
import { PART_COLOR_KEY, PART_COLOR_NAMES, PART_PALETTE, parsePartColor, partColorHex } from './ui-logic.mjs'
// The separators (line.sep) and the branch's state style.
import { LINE_SEPS, gitState } from './ui-logic.mjs'

const UI_STORE_KEY = 'crew_ui'
const UI_MODE_KEY = 'crew_ui_mode' // 'quiet' (default) or 'full'
const UI_STYLE_KEY = 'crew_ui_style' // boxed (default), plain (theme colours), color (hex), pills
const UI_STYLES = ['plain', 'color', 'pills', 'boxed']
const UI_WORDS_KEY = 'crew_ui_words' // 'on' or 'off' (default): calm spinner words by model
const UI_NOTICE_KEY = 'crew_ui_notice' // set once the first-run notice was shown
const UI_EXTRAS_KEY = 'crew_ui_extras' // 'on' (default) or 'off': the small touches outside the band
const UI_MAX_LINES = 8 // lines of the band at most; the engine's room (maxRows, half the terminal) is the other limit
const UI_DEFAULT_ROWS = 6 // when the engine does not say
const UI_SURFACES = ['terminal', 'desktop']

// Tones are meanings; these are the theme keys the surfaces know (any other colour string is the surface's
// own business, so only theme keys are used).
const UI_TONES = {
  ok: { color: 'success' },
  warn: { color: 'warning' },
  hot: { color: 'claude' },
  crit: { color: 'error' },
  info: { color: 'suggestion' },
  dim: { dimColor: true },
  opus: { color: 'planMode' },
  sonnet: { color: 'permission' },
  haiku: { color: 'success' },
  fable: { color: 'merged' },
  max: { color: 'planMode' },
  rb0: { color: 'error' },
  rb1: { color: 'claude' },
  rb2: { color: 'warning' },
  rb3: { color: 'success' },
  rb4: { color: 'suggestion' },
  other: {},
}

let uiOn = false
let uiFull = false
let uiExtras = true
let uiStyle = 'boxed'
let uiStatusLine = { at: -Infinity, has: false } // is the person's own status line set (read at most once a minute)
let uiDemo = false // sample content, not saved
let uiWords = false
// The Desktop settings panel's own style, words and extras (crew_ui_style_desktop, crew_ui_words_desktop,
// crew_ui_extras_desktop), or undefined: the Desktop follows the shared value. Only a Desktop drawing reads them
// (uiStyleOf, uiWordsOf, uiExtrasOf), so a panel press never changes the terminal, VS Code or a phone.
const UI_DESK = '_desktop'
let uiStyleDesk
let uiWordsDesk
let uiExtrasDesk
let uiCtxHistory = [] // the context percent after each main turn, for the graph
let uiCtxState = { past: false, high: false } // which context thresholds the last turn was past (for the one toast)
let uiQuestion // { text, answers, resolve }: the one question the band is asking
// The settings live in a side pane (hooks/src/settings-pane.js), opened and closed by the ⚙ at the status line's end;
// the band draws no settings card (the user's decision of 2026-12: one surface).
// The status line's undo (hooks/line-editor-logic.mjs undoStack): one batch per press of the settings pane, the raw
// Desktop copies before it; in memory for the band process's life.
const uiUndo = undoStack()
// What the status line was last drawn from on the Desktop ({ info, show, now }): the settings pane's preview draws it
// with the settings in force, so drawing the pane reads nothing.
let uiLinePreview
// The ⓘ table above the status line (line.detail click): open or not. Closed by ⓘ again and by a question that needs
// the band.
let uiDetailOpen = false
// The widest each picture part of the status line was drawn in this main turn, in cells (limitDraw's minCells): a
// figure that loses a digit (a countdown) does not move the line back and forth; a new main turn starts again.
let uiLineWide = {}
let uiLineSig = '' // the styles and options uiLineWide was kept under: a change (a panel press, a command) starts it again
// The band's room as the engine gave it and as we budgeted it, at the last Desktop drawing, for `/crew-ui why`
// (bandBudgetText): { maxRows, bodyRows, offset, cards, frame, panel, line, status, question, mascot, used }.
let uiBandBudget
// The last press on one of the panel's choices, for `/crew-ui why` ({ item, value, result, source, error }), and
// the short note the panel shows for a press that did not save (an environment variable wins, no store, a throw).
let uiSettingsPressLast
// The status line as last drawn on the Desktop, for /crew-ui why: its parts' names (never their text), the show.*
// values that drawing used, with where each came from, and when. undefined until one is drawn.
let uiLineLast
let uiShowSources = {} // show part -> where its value came from (env | project | saved | default), at the last read
let uiSettingsNote
const UI_ASK_MAX = 4 // answers that fit digit hotkeys
const UI_CARD_FACTS = 4 // facts a question card shows at most (compact-logic.mjs cardFacts cuts them to this too)
let uiMain = { model: undefined, effort: undefined } // the main loop's last request
let uiArtMemo = new Map() // agent id -> what its drawing showed last and when it changed (for the rolling digits)
// The status line at the foot of the band on the Desktop app (ui.statusline): the folder, the git branch and the
// session's model, read on events (session start, a main turn's start and end), never while drawing.
let uiPlace = { folder: '', branch: '', model: undefined, path: '' }

// The seconds on the cards: one redraw a second while a drawing of the band (per surface) showed the card of an
// agent that runs, and none otherwise (collapsed, no card, an agent only waiting on its background work, the band
// off). A tick changes nothing but the time Text: no picture's source or key follows the clock, so no picture is
// loaded again. The ticker stops itself once no drawing has asked for it for a few seconds (a band the engine no
// longer draws), and is armed again by the next drawing when the host dropped it.
const UI_TICK_MS = 1000
const UI_TICK_LOST_MS = 3 * UI_TICK_MS // no tick for this long: the timer is armed again
const UI_TICK_IDLE_MS = 5 * UI_TICK_MS // no drawing asked for this long: the timer stops
let uiTicker // { timer, beat }: the running timer and when it last fired (or started)
let uiTickSeen = -Infinity // when a drawing last asked for the ticks
const uiTickWants = new Map() // surface -> whether its last drawing showed a running agent's card

function uiTickStop() {
  try {
    if (uiTicker && uiTicker.timer) uiTicker.timer.cancel()
  } catch (err) {
    // Already stopped.
  }
  uiTicker = undefined
}

function uiTickReset() {
  uiTickStop()
  uiTickWants.clear()
  uiTickSeen = -Infinity
}

const uiTickWanted = () => [...uiTickWants.values()].some(Boolean)

// Called at the end of every drawing of the band with whether it showed a running agent's card.
async function uiTickWant($, surface, want) {
  uiTickWants.set(String(surface), want === true)
  if (!uiTickWanted()) return uiTickStop()
  let now
  try {
    now = await nowMs($)
  } catch (err) {
    return
  }
  uiTickSeen = now
  if (uiTicker && now - uiTicker.beat < UI_TICK_LOST_MS) return
  uiTickStop()
  const ticker = { timer: undefined, beat: now }
  try {
    ticker.timer = $.clock.every(UI_TICK_MS, async () => {
      if (uiTicker !== ticker) return
      try {
        ticker.beat = await nowMs($)
      } catch (err) {
        // The beat stays; the tick still redraws.
      }
      if (!uiOn || !uiTickWanted() || ticker.beat - uiTickSeen > UI_TICK_IDLE_MS) return uiTickStop()
      uiTouchNow($)
    })
    uiTicker = ticker
  } catch (err) {
    // No timer: the seconds move on the agents' own events.
  }
}

// Whether the band replaces the status line of agent-row.js: only where the band is drawn.
export function uiCovers(surfaces) {
  return uiOn && Array.isArray(surfaces) && surfaces.length > 0 && surfaces.every((s) => UI_SURFACES.includes(s))
}

async function safeStoreGet($, key) {
  try {
    return await $.store.get(key)
  } catch (err) {
    return undefined
  }
}

// The look a drawing on `surface` uses: the Desktop panel's own value on the Desktop when it has one, else the shared.
const uiStyleOf = (surface) => (surface === 'desktop' && uiStyleDesk !== undefined ? uiStyleDesk : uiStyle)
const uiWordsOf = (surface) => (surface === 'desktop' && uiWordsDesk !== undefined ? uiWordsDesk : uiWords)
const uiExtrasOf = (surface) => (surface === 'desktop' && uiExtrasDesk !== undefined ? uiExtrasDesk : uiExtras)
// A Desktop-only on|off: anything else (unset, '' after a reset) follows the shared value.
const uiDeskOnOff = (v) => (v === 'on' ? true : v === 'off' ? false : undefined)

async function uiReadChoice($) {
  const env = String((await $.env.get('CREW_CHIEF_UI')) ?? '').trim().toLowerCase()
  if (env === 'on' || env === 'off') return { on: env === 'on', source: 'CREW_CHIEF_UI' }
  let saved
  try {
    saved = await $.store.get(UI_STORE_KEY)
  } catch (err) {
    saved = undefined
  }
  // On unless the person turned it off: the quiet band draws nothing while there is nothing to say.
  return { on: saved !== 'off', source: saved === undefined ? 'default' : 'saved choice' }
}

// Called after each finished main turn with the usage: one more point for the context graph, and one toast
// the first time the context passes the compaction size or 70 % (again only after it has dropped below, e.g.
// after a compaction). Never from a render. Also reads the status line's folder, branch and model again (a
// checkout or a move between turns); the mod has one turn.complete hook, which calls this.
export async function uiNoteContext($, usage) {
  await uiRefreshPlace($)
  const c = usage?.context
  if (!c || typeof c.tokens !== 'number' || typeof c.window !== 'number' || c.window <= 0) return
  if (compactCtxStale(c.tokens)) return // the size from before a compaction: no point for the graph, no toast
  uiCtxHistory = [...uiCtxHistory, Math.round((c.tokens / c.window) * 100)].slice(-24)
  try {
    if (!uiOn) return
    const chip = ctxChip(c, await compactAskAt($, usage), uiCtxHistory)
    const { state, fire } = ctxAlert(chip, uiCtxState)
    uiCtxState = state
    if (fire) $.ui.toast(t(await resolveLang($), 'ctx_toast', { tokens: chip.tokens, percent: chip.percent }), { timeoutMs: 12000 })
  } catch (err) {
    // The toast is a courtesy.
  }
}

// Called from the mod's turn.step hook with the main loop's request: the model and effort the turn runs on.
export function uiNoteMainStep(e) {
  if (typeof e.model === 'string' && e.model !== '') uiMain = { model: e.model, effort: e.effort }
}

// Reads the folder, branch and model for the status line. Skipped while the band or the line is off, and in a
// session that draws in the terminal only (the line is drawn on the Desktop app).
async function uiRefreshPlace($) {
  try {
    if (!uiOn || (await cfgGet($, 'ui.statusline')) !== 'on') return
    const surfaces = await $.session.surfaces()
    if (Array.isArray(surfaces) && surfaces.length > 0 && !surfaces.includes('desktop')) return
    const cwd = await $.session.cwd()
    const folder = placeFolder(cwd)
    let model
    try {
      model = await $.session.model()
    } catch (err) {
      model = undefined
    }
    let branch = ''
    try {
      const r = await $.process.run(['git', 'symbolic-ref', '--short', 'HEAD'], { timeoutMs: 3000 })
      branch = r.exitCode === 0 ? String(r.stdout ?? '').trim() : ''
    } catch (err) {
      branch = '' // not a repository, a detached head, or no git
    }
    // The branch's state (⇡ ahead ⇣ behind, ● changed or ✓ clean) only for the state style: no extra process otherwise.
    let git
    if (branch !== '' && (await cfgGet($, 'line.part.branch.style', 'desktop')) === 'state') {
      try {
        const r = await $.process.run(['git', 'status', '--porcelain=v2', '--branch'], { timeoutMs: 3000 })
        git = r.exitCode === 0 ? gitState(String(r.stdout ?? '')) : undefined
      } catch (err) {
        git = undefined
      }
    }
    uiPlace = { folder, branch, model: typeof model === 'string' && model !== '' ? model : undefined, path: folder !== '' && typeof cwd === 'string' ? cwd : '', ...(git ? { git } : {}) }
    uiTouch($)
  } catch (err) {
    // The line keeps what it had.
  }
}

// ---- the mascot (mascot.on: off | working | always, default off) ---------------------------------------------
// A small animated mascot at the left of the Desktop status line (or in a row of its own at the band's foot when
// that line is off). working: while the main session works on a turn, its pose following what the turn does (the
// main loop's tool call as hooks/src/terminal-mascot.js records it, subagents on the band; tmWorkState), each pose
// kept at least UI_MASCOT_HOLD_MS so the Svg is not swapped on every call. always: between turns too, greeting and
// walking in turn (tmIdleState, the terminal's rotation). The drawings ship with the plugin (assets/mascot/,
// mascot.dir = bundled) or come from the person's own clone of the unofficial Mascot Studio set. Files are read and
// adapted (hooks/mascot-logic.mjs: sanitised, names prefixed, sized, a still variant) on a main turn's start, or,
// with always, beside the first idle drawing (never awaited by it), and kept per folder and size. One timer
// (UI_MASCOT_BEAT_MS) redraws the band when the pose to show changes, only while the mascot is drawn. Off, no folder,
// no usable file or any failure: nothing is drawn and nothing is said, but for one toast per session when mascot.on
// is set and the folder gives nothing.
const UI_MASCOT_RETRY_MS = 60_000 // a folder that gave nothing is looked at again after this long
const UI_MASCOT_HOLD_MS = 4000 // a working pose is kept at least this long before the next replaces it
const UI_MASCOT_BEAT_MS = 1000 // how often the drawn mascot's pose is looked at again
let uiMascotFiles = { key: '', at: -Infinity, states: new Map(), found: 0 } // state -> { live, still } (adapted)
let uiMascotLoading // { key, promise } of the read running now
let uiMascotTurn // { seed, fluid, state, pose, on, drawn, why } while a main turn runs (state once picked)
let uiMascotHinted = false
// Why the mascot is or is not drawn, as last decided (a short fixed phrase, never prompt text): /crew-ui why prints
// it, and the first main turn with mascot.on that ends without a drawing toasts it once per session.
let uiMascotWhy = 'no turn yet'
let uiMascotOff = true // mascot.on was off at the last main turn's start
let uiMascotTried = false // a main turn with mascot.on has ended this session (the toast is about the first only)
let uiMascotLive // the main turn running now, kept even when its mascot was dropped at the start
let uiMascotLastTurn = '' // how the last main turn with mascot.on ended: 'drawn: <state>' or its reason
let uiMascotMode = 'off' // mascot.on on the Desktop, as last read
let uiMascotIdle // { start } while the idle mascot (always, no turn) is drawn: its rotation starts there
let uiMascotHelpers = 0 // the agents on the band at the last drawing (directing-helpers while there are any)
let uiMascotShown = '' // the state drawn last on the Desktop ('' none): the timer redraws only when it changes
let uiMascotBeat // { timer } while the mascot is drawn

function uiMascotBeatStop() {
  try {
    if (uiMascotBeat && uiMascotBeat.timer) uiMascotBeat.timer.cancel()
  } catch (err) {
    // Already stopped.
  }
  uiMascotBeat = undefined
}

function uiMascotReset() {
  uiMascotBeatStop()
  uiMascotFiles = { key: '', at: -Infinity, states: new Map(), found: 0 }
  uiMascotLoading = undefined
  uiMascotTurn = undefined
  uiMascotHinted = false
  uiMascotWhy = 'no turn yet'
  uiMascotOff = true
  uiMascotTried = false
  uiMascotLive = undefined
  uiMascotLastTurn = ''
  uiMascotMode = 'off'
  uiMascotIdle = undefined
  uiMascotHelpers = 0
  uiMascotShown = ''
}

// A decision for the turn running now (its desktop reason kept apart, for the end-of-turn toast) and for /crew-ui why.
function uiMascotDecide(why, turn, desktop) {
  uiMascotWhy = why
  if (turn && desktop) turn.why = why
}

// The folder mascot.dir names (bundled: the plugin's own assets/mascot) and the size.
async function uiMascotWhere($) {
  const raw = await cfgGet($, 'mascot.dir', 'desktop')
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  const dir = String(raw).trim().toLowerCase() === 'bundled' ? mascotDir(`${$.plugin.root}/assets/mascot`, home) : mascotDir(raw, home)
  return { raw, dir, size: await cfgGet($, 'mascot.size', 'desktop') }
}

// Reads every allowlisted state's file under `dir` (resolved paths only, inside the folder, under the size cap) and
// adapts it. { states, found }: the usable drawings and how many files were there at all.
async function uiMascotLoad($, dir, size) {
  const states = new Map()
  let found = 0
  let realDir
  try {
    const st = await $.fs.stat(dir, { resolve: true })
    realDir = st && st.kind === 'dir' && typeof st.realPath === 'string' ? st.realPath : undefined
  } catch (err) {
    realDir = undefined
  }
  if (realDir === undefined) return { states, found }
  for (const state of MASCOT_STATES) {
    for (const path of mascotPaths(dir, state)) {
      let st
      try {
        st = await $.fs.stat(path, { resolve: true })
      } catch (err) {
        continue // not here: the next place
      }
      if (!st || st.kind !== 'file') continue
      found++
      if (!mascotInside(st.realPath, realDir) || !(st.size <= MASCOT_MAX_BYTES)) break
      let text
      try {
        // The resolved path that was checked, not the spelling that led to it (a link could be swapped between).
        text = await $.fs.read(st.realPath)
      } catch (err) {
        break
      }
      // Cropped to the body band (or the state's taller box) so the body sits level with the status line text;
      // a drawing on another canvas keeps its own viewBox (mascotCrop).
      const crop = (vb) => mascotCrop(state, vb)
      const live = mascotAdapt(text, { state, size, crop })
      const still = live.ok ? mascotAdapt(text, { state, size, still: true, crop }) : live
      if (live.ok && still.ok) states.set(state, { live, still })
      break
    }
  }
  return { states, found }
}

// The files for mascot.dir and mascot.size, read when they are not fresh (one read at a time). { raw, dir, key }:
// uiMascotFiles holds them when its key is `key`.
async function uiMascotFetch($) {
  const { raw, dir, size } = await uiMascotWhere($)
  const key = `${dir ?? ''}|${size}`
  const now = await nowMs($)
  const fresh = uiMascotFiles.key === key && (uiMascotFiles.states.size > 0 || now - uiMascotFiles.at < UI_MASCOT_RETRY_MS)
  if (!fresh) {
    if (dir === undefined) uiMascotFiles = { key, at: now, states: new Map(), found: 0 }
    else {
      if (!uiMascotLoading || uiMascotLoading.key !== key) {
        const loading = {
          key,
          promise: uiMascotLoad($, dir, size)
            .then((r) => {
              // A size change meanwhile (uiMascotReload) has the newer files: this older read is dropped.
              if (uiMascotLoading === loading) uiMascotFiles = { key, at: now, ...r }
            })
            .finally(() => {
              if (uiMascotLoading === loading) uiMascotLoading = undefined
            }),
        }
        uiMascotLoading = loading
      }
      await uiMascotLoading.promise
    }
  }
  return { raw, dir, key }
}

// The folder gave nothing usable: one toast per session says where it looked.
async function uiMascotHintFiles($, raw, dir) {
  if (uiMascotHinted) return
  uiMascotHinted = true
  const lang = await resolveLang($)
  $.ui.toast(t(lang, uiMascotFiles.found > 0 ? 'mascot_hint_bad' : 'mascot_hint_none', { dir: dir ?? String(raw), n: uiMascotFiles.found }), { timeoutMs: 12000 })
}

// The working pose of `turn` at `now`, held at least UI_MASCOT_HOLD_MS: { state, at } (not stored), or undefined
// when no drawing is there.
function uiMascotWorkPose(turn, now) {
  if (uiMascotFiles.states.size === 0) return undefined
  const want = tmWorkState(uiMascotFiles, { activity: tmActivityNow(now), helpers: uiMascotHelpers, fluid: turn.fluid })
  return mascotHold(turn.pose, want, now, UI_MASCOT_HOLD_MS)
}

// The idle drawing at `now` (always, between turns): greeting and walking in turn; a folder without them shows the
// first drawing it has.
function uiMascotIdleState(now) {
  if (!uiMascotIdle || uiMascotFiles.states.size === 0) return undefined
  return tmIdleState(uiMascotFiles.states, now - uiMascotIdle.start) ?? uiMascotFiles.states.keys().next().value
}

// A main turn starts: pick this turn's mascot (reading the folder first when needed). Not awaited by the hook.
async function uiMascotTurnStart($) {
  // The turn's token is set before the first await, so a turn that ends at once (uiMascotTurnEnd) clears it.
  const seed = Math.floor(Math.random() * 4294967296) >>> 0
  const turn = { seed, fluid: mascotRng(seed)() < 0.5, state: undefined, pose: undefined, on: false, drawn: false, why: 'turn has no state yet' }
  uiMascotTurn = turn
  uiMascotLive = turn
  uiMascotIdle = undefined
  const drop = () => {
    if (uiMascotTurn === turn) uiMascotTurn = undefined
  }
  try {
    if (!uiOn) {
      uiMascotDecide('band off', turn, true)
      return drop()
    }
    uiMascotMode = await cfgGet($, 'mascot.on', 'desktop')
    if (uiMascotMode === 'off') {
      uiMascotOff = true
      uiMascotDecide('off', turn, true)
      return drop()
    }
    uiMascotOff = false
    turn.on = true
    uiMascotDecide('turn has no state yet', turn, true)
    const surfaces = await $.session.surfaces()
    if (!Array.isArray(surfaces) || !surfaces.includes('desktop')) {
      uiMascotDecide('not desktop', turn, true)
      return drop()
    }
    if (uiMascotTurn !== turn) return
    const { raw, dir, key } = await uiMascotFetch($)
    if (uiMascotFiles.key !== key) return
    if (uiMascotFiles.states.size === 0) {
      uiMascotDecide(`no usable mascot file (${uiMascotFiles.found} found)`, turn, true)
      await uiMascotHintFiles($, raw, dir)
      return
    }
    if (uiMascotTurn !== turn) return // the turn ended while the folder was read
    turn.pose = uiMascotWorkPose(turn, await nowMs($))
    turn.state = turn.pose?.state
    uiMascotDecide(`picked ${turn.state}, waiting for the band to draw`, turn, true)
    uiTouch($)
  } catch (err) {
    uiMascotDecide(`failed while reading the folder (${err && err.name ? err.name : 'error'})`, turn, true)
    drop() // the mascot is decoration: nothing is drawn
  }
}

// The main turn ended (register.js, turn.complete): the working mascot goes (with always the idle one comes at the
// next drawing). The first main turn with mascot.on that ended without a drawing says why, once per session (the
// folder hint above counts as that once).
export function uiMascotTurnEnd($) {
  const turn = uiMascotLive
  uiMascotLive = undefined
  if (turn && turn.on) {
    uiMascotLastTurn = turn.drawn ? `drawn: ${turn.state}` : turn.why
    if (!uiMascotTried) {
      uiMascotTried = true
      if (!turn.drawn && !uiMascotHinted) {
        uiMascotHinted = true
        const why = turn.why
        resolveLang($)
          .then((lang) => $.ui.toast(t(lang, 'mascot_hint_why', { why }), { timeoutMs: 12000 }))
          .catch(() => {})
      }
    }
  }
  if (uiMascotTurn === undefined) return
  uiMascotTurn = undefined
  uiTouch($)
}

// mascot.size changed (the settings panel): the files are adapted again for the new size at once, so the turn
// running now (or the idle mascot) shows it. Nothing read yet and no turn: the next turn's start reads them.
async function uiMascotReload($) {
  try {
    if (uiMascotFiles.key === '' && uiMascotTurn === undefined) return
    const { dir, size } = await uiMascotWhere($)
    const key = `${dir ?? ''}|${size}`
    if (uiMascotFiles.key === key && uiMascotFiles.states.size > 0) return
    const now = await nowMs($)
    uiMascotLoading = undefined // a read for the old size still running must not land after this one
    const r = dir === undefined ? { states: new Map(), found: 0 } : await uiMascotLoad($, dir, size)
    uiMascotFiles = { key, at: now, ...r }
    const mt = uiMascotTurn
    if (mt && uiMascotFiles.states.size > 0 && (!mt.state || !uiMascotFiles.states.has(mt.state))) {
      mt.pose = uiMascotWorkPose({ ...mt, pose: undefined }, now)
      mt.state = mt.pose?.state
    }
    uiTouchNow($)
  } catch (err) {
    // The mascot is decoration: the next turn's start reads the files again.
  }
}

// mascot.on changed (the settings panel): off drops it now; working or always during a main turn starts this turn's
// mascot now; always between turns draws the idle one at the next drawing (which reads the files when needed).
function uiMascotSwitch($, mode) {
  uiMascotMode = mode
  if (mode === 'off') {
    uiMascotTurn = undefined
    uiMascotIdle = undefined
    uiMascotOff = true
    uiMascotWhy = 'off'
    uiTouchNow($)
    return
  }
  uiMascotOff = false
  if (uiMascotLive !== undefined && uiMascotTurn === undefined) uiMascotTurnStart($).catch(() => {})
  else uiTouchNow($)
}

// The timer that redraws the band when the pose to show changes (the idle rotation, a new working pose past its
// hold): one at a time, only while the mascot is drawn on the Desktop; the band off or no pose stops it.
function uiMascotBeatWant($, on) {
  if (!on) return uiMascotBeatStop()
  if (uiMascotBeat) return
  const beat = { timer: undefined }
  try {
    beat.timer = $.clock.every(UI_MASCOT_BEAT_MS, async () => {
      if (uiMascotBeat !== beat) return
      if (!uiOn) return uiMascotBeatStop()
      let now
      try {
        now = await nowMs($)
      } catch (err) {
        return
      }
      if (uiMascotBeat !== beat) return
      const mt = uiMascotTurn
      const want = mt ? (mt.pose ? uiMascotWorkPose(mt, now)?.state : undefined) : uiMascotMode === 'always' ? uiMascotIdleState(now) : undefined
      if (want === undefined) return uiMascotBeatStop()
      if (want !== uiMascotShown) uiTouchNow($)
    })
    uiMascotBeat = beat
  } catch (err) {
    // No timer: the mascot keeps the pose it has until the next drawing.
  }
}

// The Svg for `state`, where the band has room left for it: it never pushes a card, a line or a question out. The
// rows come from the drawn box's height (28 px at the default size for the band crop: 2 rows, 1 beside the status
// line). undefined (and why recorded) when it does not fit.
function uiMascotSvg(Svg, state, rows, used, beside, turn) {
  const f = uiMascotFiles.states.get(state)
  if (!f) return uiMascotDecide(`no file for state ${state}`, turn, true)
  // Performance mode (panel.perf) stills the agent pictures, never the mascot: it keeps moving (user, 2026-11-28).
  // Reduced motion still stops it (a CSS rule inside the drawing). The still variant (f.still) is no longer drawn.
  const p = f.live
  const need = mascotRows(p.height) - (beside ? 1 : 0)
  if (rows - used < need) return uiMascotDecide(`no room: needs ${need} rows, band has ${Math.max(0, rows - used)} free`, turn, true)
  return { Svg, source: p.source, alt: p.alt, width: p.width, height: p.height, live: true, state }
}

// Between turns with mascot.on always (the Desktop only): the idle drawing, the files read beside it when needed
// (never awaited here: the next drawing shows it).
async function uiMascotIdleNow($, e, Svg, rows, used, beside) {
  const mode = await cfgGet($, 'mascot.on', 'desktop')
  uiMascotMode = mode
  const none = (why) => {
    uiMascotIdle = undefined
    uiMascotWhy = why
    return undefined
  }
  if (mode !== 'always') return none(mode === 'off' ? 'off' : 'no turn running')
  if (e.props?.isCollapsed === true) return none('band collapsed')
  if (typeof Svg !== 'function') return none('this surface draws no Svg')
  const { dir, size } = await uiMascotWhere($)
  const key = `${dir ?? ''}|${size}`
  const now = await nowMs($)
  if (uiMascotFiles.key !== key || (uiMascotFiles.states.size === 0 && now - uiMascotFiles.at >= UI_MASCOT_RETRY_MS)) {
    const before = uiMascotFiles
    uiMascotFetch($)
      .then(async (r) => {
        if (uiMascotFiles === before) return
        if (uiMascotFiles.key === r.key && uiMascotFiles.states.size === 0) await uiMascotHintFiles($, r.raw, r.dir)
        uiTouch($)
      })
      .catch(() => {})
    return none('between turns: reading the drawings')
  }
  if (uiMascotFiles.states.size === 0) return none(`no usable mascot file (${uiMascotFiles.found} found)`)
  if (!uiMascotIdle) uiMascotIdle = { start: now }
  const state = uiMascotIdleState(now)
  const svg = uiMascotSvg(Svg, state, rows, used, beside, undefined)
  if (svg) uiMascotWhy = `drawn between turns: ${state}`
  return svg
}

// What the band draws of the mascot now, or undefined. `rows`: the band's room; `used`: the rows drawn without it;
// `beside`: whether it sits beside the status line (whose row is already counted). Each way out records why
// (uiMascotWhy, a string assignment only).
async function uiMascotNow($, e, Svg, rows, used, beside) {
  const mt = uiMascotTurn
  const desk = e.surface === 'desktop'
  if (!mt) {
    // No main turn: with always, the idle mascot (the Desktop only). A turn dropped at its start keeps the reason
    // it was dropped for while it runs.
    if (uiMascotLive === undefined && desk) return uiMascotIdleNow($, e, Svg, rows, used, beside)
    if (uiMascotLive === undefined) uiMascotWhy = uiMascotOff ? 'off' : 'no turn running'
    return undefined
  }
  if (!desk) return uiMascotDecide('not desktop', mt, false)
  uiMascotIdle = undefined
  if (!mt.state) {
    uiMascotWhy = mt.why // why the start has picked nothing yet ('turn has no state yet', or what went wrong)
    return undefined
  }
  if (e.props?.isWorking === false) return uiMascotDecide('band says no turn is working', mt, true)
  if (e.props?.isCollapsed === true) return uiMascotDecide('band collapsed', mt, true)
  if (typeof Svg !== 'function') return uiMascotDecide('this surface draws no Svg', mt, true)
  // The pose follows what the turn does now, each kept at least UI_MASCOT_HOLD_MS.
  const pose = uiMascotWorkPose(mt, await nowMs($))
  if (pose) {
    mt.pose = pose
    mt.state = pose.state
  }
  const svg = uiMascotSvg(Svg, mt.state, rows, used, beside, mt)
  if (!svg) return undefined
  mt.drawn = true
  uiMascotDecide(`drawn: ${mt.state}`, mt, true)
  return svg
}

// ---- /crew-ui probe: what the Desktop app does with pop-ups, the mascot's box, real sizes, message ids, a ring --
// Round 1 (2026-11-28): a class selector, calc() durations, SMIL, @media and an inline style animation moved; a
// [data-state] attribute selector and steps(1, end) opacity frames did not. Round 2 checked hard-jump keyframes on
// the real drawings; mascotAdapt writes that form now. Round 3 (these cells; docs/research-2026-11-28, "Probes"):
// 1-2 an absolute card on the status line, shown on hover (1) or always (2), its lower rows inside the band and the
// rest above it, so a cut at the band's top edge shows (P1); 3-5 the walking mascot in today's viewBox, a shared
// body-band crop and a tight crop, one scale, each in a 1-cell border beside text (P2); 6-7 rulers in boxes of a
// known size in cells and rows (P3); 8-9 a two-ring limit picture as an image and as a frame with a <title> (P6).
// P5 (message ids) is recorded all the time, ids only, and read by /crew-ui why. It runs only after `/crew-ui
// probe`, for UI_PROBE_MS or until `/crew-ui probe off`; off, the band pays one `undefined` check. The markup is
// built once, by the command, never while drawing (a source that changes loads the frame again), and holds no
// clock, no script and no outside reference.
const UI_PROBE_MS = 60_000
const UI_PROBE_KINDS = [
  ['1', 'card on hover (point at ◆1 on the status line)'],
  ['2', 'card always shown (◆2)'],
  ['3', "mascot, today's viewBox"],
  ['4', 'mascot, body-band crop'],
  ['5', 'mascot, tight crop'],
  ['6', '140 px ruler in a 20-cell box'],
  ['7', '60 px ruler beside a 3-row box'],
  ['8', 'limit ring, image'],
  ['9', 'limit ring, frame with a tooltip'],
]
const UI_PROBE_LIST = UI_PROBE_KINDS.map(([n, k]) => `${n} ${k}`).join(', ')
// The line under the cells (it wraps): what to look at, terse, and how to answer.
const UI_PROBE_TEXT = 'probe 3: 1-2 card whole or cut at its top? 3-5 figure level with the text? 6 px where the box ends, 7 px at the box foot; 8 ring, 9 hover tooltip. Say e.g. "1 cut, 2 whole, 4 level, 6 150, 7 60, 9 tip"'
// The walking mascot's three boxes, at one scale (the default 56 px for the 240-unit width): the file's own
// viewBox; the body band every state shares (raster y 84-206 of 240x220, viewBox y = raster y - 40); walking's own
// figure (raster bbox 107x85+64+110, viewBox x = raster x - 20) with a 6-unit margin. Measured with rsvg-convert on
// frame 0 only (research B4): a hop or a step may leave the tight box.
const UI_PROBE_MASCOT_PX = 56
const UI_PROBE_CROPS = [
  { n: 3, prefix: 'cpp3' },
  { n: 4, prefix: 'cpp4', box: [-20, 44, 240, 122] },
  { n: 5, prefix: 'cpp5', box: [38, 64, 119, 97] },
]
const UI_PROBE_RING = '5h 1% · 7d 5%'
// About the columns each group of cells takes (7 px a cell, an estimate P3 measures) and its rows.
const UI_PROBE_GROUPS = [
  { cols: 39, rows: mascotRows(Math.round((UI_PROBE_MASCOT_PX * 220) / 240)) + 2 }, // 3-5 with their borders
  { cols: 32, rows: Math.max(3, mascotRows(60)) }, // 6-7
  { cols: 31, rows: 1 }, // 8-9 and the ring's text
]
let uiProbe // { until, timer, cells: [{ n, source?, width, height, live }], line? } while the probe is on
let uiProbeWhy = '' // why the last drawing left the probe out ('' when it was drawn)

// P5: the newest prompt rows' uuids (session.append) and the requestIds UserMessage drawings carried. Ids only.
const uiIds = { uuids: [], requests: [] }

function uiProbeStop() {
  try {
    if (uiProbe && uiProbe.timer) uiProbe.timer.cancel()
  } catch (err) {
    // Already fired or cancelled.
  }
  uiProbe = undefined
  uiProbeWhy = ''
}

// The root <svg> tag of a drawing with its viewBox, width and height set; nothing inside it is touched.
function uiProbeCrop(source, box, width, height) {
  const end = source.indexOf('>')
  if (!source.startsWith('<svg') || end < 0) return undefined
  let head = source.slice(0, end)
  const set = (k, v) => {
    const re = new RegExp(`\\s${k}="[^"]*"`)
    head = re.test(head) ? head.replace(re, ` ${k}="${v}"`) : `${head} ${k}="${v}"`
  }
  set('viewBox', box.join(' '))
  set('width', String(width))
  set('height', String(height))
  return head + source.slice(end)
}

// A ruler: ticks every 10 px (long ones every 20), numbers every 20 px across or every 10 px down.
function uiProbeRuler(across) {
  const ink = '#c9d1d9'
  const parts = []
  if (across) {
    for (let x = 0; x <= 140; x += 10) {
      const at = x === 140 ? 139.5 : x + 0.5
      parts.push(`<line x1="${at}" y1="0" x2="${at}" y2="${x % 20 === 0 ? 8 : 4}" stroke="${ink}"/>`)
      if (x % 20 === 0) parts.push(`<text x="${x}" y="17" font-size="7" font-family="monospace" fill="${ink}" text-anchor="${x === 0 ? 'start' : x === 140 ? 'end' : 'middle'}">${x}</text>`)
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 18" width="140" height="18"><rect width="140" height="18" fill="#1f2430"/>${parts.join('')}</svg>`
  }
  for (let y = 0; y <= 60; y += 10) {
    const at = y === 60 ? 59.5 : y + 0.5
    parts.push(`<line x1="0" y1="${at}" x2="${y % 20 === 0 ? 8 : 4}" y2="${at}" stroke="${ink}"/>`)
    if (y > 0) parts.push(`<text x="23" y="${y === 60 ? 59 : y + 3}" font-size="7" font-family="monospace" fill="${ink}" text-anchor="end">${y}</text>`)
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 60" width="24" height="60"><rect width="24" height="60" fill="#1f2430"/>${parts.join('')}</svg>`
}

// Two small rings side by side (5h at 1 %, 7d at 5 %): a track and an arc of pathLength 100 from the top.
function uiProbeRingSvg(title) {
  const ring = (cx, p, color) =>
    `<circle cx="${cx}" cy="9" r="6.5" stroke="#3a3f4b"/><circle cx="${cx}" cy="9" r="6.5" stroke="${color}" pathLength="100" stroke-dasharray="${p} ${100 - p}" stroke-linecap="round" transform="rotate(-90 ${cx} 9)"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 18" width="36" height="18">${title ? `<title>${title}</title>` : ''}<g fill="none" stroke-width="3">${ring(9, 1, '#5fffff')}${ring(27, 5, '#ffd75f')}</g></svg>`
}

// The Svg cells 3 to 9 (1 and 2 are Boxes on the status line). `files`: { walking } the bundled file's text
// (undefined when unreadable: 3 to 5 show n/a).
function uiProbeCells(files = {}) {
  const cells = UI_PROBE_CROPS.map(({ n, prefix, box }) => {
    const m = typeof files.walking === 'string' ? mascotAdapt(files.walking, { state: 'walking', size: UI_PROBE_MASCOT_PX, prefix }) : { ok: false }
    if (!m.ok) return { n }
    if (!box) return { n, source: m.source, width: m.width, height: m.height, live: true }
    const width = Math.max(1, Math.round((box[2] * UI_PROBE_MASCOT_PX) / 240))
    const height = Math.max(1, Math.round((box[3] * UI_PROBE_MASCOT_PX) / 240))
    const source = uiProbeCrop(m.source, box, width, height)
    return source ? { n, source, width, height, live: true } : { n }
  })
  cells.push(
    { n: 6, source: uiProbeRuler(true), width: 140, height: 18, live: false },
    { n: 7, source: uiProbeRuler(false), width: 24, height: 60, live: false },
    { n: 8, source: uiProbeRingSvg(''), width: 36, height: 18, live: false },
    { n: 9, source: uiProbeRingSvg(UI_PROBE_RING), width: 36, height: 18, live: true },
  )
  return cells
}

// HH:MM of a time in ms (local), or '?' for a value that is not a time.
function uiProbeClock(ms) {
  try {
    const d = new Date(ms)
    if (!Number.isFinite(d.getTime())) return '?'
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  } catch (err) {
    return '?'
  }
}

// The rows the cells take at a width: the groups packed into lines as a wrapping row does, each line as tall as
// its tallest group (a gap row between lines), then the text as it wraps.
function uiProbeRows(room) {
  let rows = 0
  let lineCols = -1
  let lineRows = 0
  for (const g of UI_PROBE_GROUPS) {
    if (lineCols >= 0 && lineCols + 2 + g.cols > room) {
      rows += lineRows + 1
      lineCols = -1
      lineRows = 0
    }
    lineCols = lineCols < 0 ? g.cols : lineCols + 2 + g.cols
    lineRows = Math.max(lineRows, g.rows)
  }
  return rows + lineRows + Math.ceil(UI_PROBE_TEXT.length / room)
}

// The probe's cells to draw now, or undefined (off, expired, no Svg, no room). Free while it is off.
// `hasLine`: whether the status line is drawn (cards 1 and 2 sit on it); `above` in the answer: the rows the band
// draws above that line, the probe's included (the cards reach past them).
async function uiProbeNow($, e, Svg, rows, used, columns, hasLine) {
  if (uiProbe === undefined) return undefined
  const p = uiProbe
  const now = await nowMs($)
  if (!(now < p.until)) {
    if (uiProbe === p) uiProbeStop()
    return undefined
  }
  if (e.surface === 'terminal' || typeof Svg !== 'function') {
    uiProbeWhy = 'this surface draws no Svg'
    return undefined
  }
  if (e.props?.isCollapsed === true) {
    uiProbeWhy = 'band collapsed'
    return undefined
  }
  const width = typeof columns === 'number' && Number.isFinite(columns) ? columns : 100
  const room = Math.max(20, width - (uiStyleOf('desktop') === 'boxed' ? 4 : 0))
  const need = uiProbeRows(room)
  if (rows - used < need) {
    uiProbeWhy = `no room: needs ${need} rows, band has ${Math.max(0, rows - used)} free`
    return undefined
  }
  uiProbeWhy = ''
  p.line = hasLine === true
  return { Svg, cells: p.cells, rows: need, line: p.line, above: used - (hasLine ? 1 : 0) + need }
}

async function uiProbeCommand($, word) {
  if (word === 'probe off') {
    const was = uiProbe !== undefined
    uiProbeStop()
    uiTouchNow($)
    return was ? 'crew-ui probe: off.' : 'crew-ui probe: it was not on.'
  }
  const files = {}
  try {
    files.walking = await $.fs.read(`${$.plugin.root}/assets/mascot/walking.svg`)
  } catch (err) {
    files.walking = undefined
  }
  uiProbeStop()
  const now = await nowMs($)
  const probe = { until: now + UI_PROBE_MS, timer: undefined, cells: uiProbeCells(files), line: undefined }
  uiProbe = probe
  try {
    probe.timer = $.clock.after(UI_PROBE_MS, () => {
      if (uiProbe !== probe) return
      uiProbe = undefined
      uiProbeWhy = ''
      uiTouchNow($)
    })
  } catch (err) {
    // No timer: the next drawing after the minute drops it.
  }
  uiTouchNow($)
  const missing = probe.cells.filter((c) => !c.source).map((c) => c.n)
  const na = missing.length === 0 ? '' : ` Cells ${missing.join(', ')} show n/a: the bundled walking mascot could not be read or adapted.`
  const band = uiOn ? '' : ' The band is off, so nothing is drawn: turn it on with /crew-ui on.'
  return `crew-ui probe: on until ${uiProbeClock(probe.until)} (60 seconds, or /crew-ui probe off). On the Desktop app, round 3: ${UI_PROBE_LIST}. Cards 1 and 2 sit on the status line (◆1, ◆2) and reach above the band: say whether each is whole or cut. Then say whether 3, 4 or 5 is level with the text beside it, the ruler reading at the right edge of box 6 and at the foot of box 7, and whether 9 shows a tooltip on hover. Send a prompt, then /crew-ui why shows the message id check. If nothing shows, /crew-ui why says why.${na}${band}`
}

async function uiMainChip($) {
  let model = uiMain.model
  if (!model) {
    try {
      model = await $.session.model()
    } catch (err) {
      model = undefined
    }
  }
  return modelChip(model, uiMain.effort)
}

// Rewrites one prop of the engine's own drawing; the engine keeps drawing everything else.
function uiRewrite(next, e, props) {
  return next({ ...e, props: { ...e.props, ...props } })
}

// The plugin's questions go to the band, as buttons, when it can show them: no dialog opens and nothing holds
// the turn (the deadline of ask.js still applies). `undefined` -> the caller opens the usual dialog. Only the
// plugin's own questions come here; Claude's AskUserQuestion is never touched.
// `look` (optional) dresses a question outside the terminal: { kind: 'card', topic, question, facts: [], note,
// labels, quiet, accent } the question card's parts (a topic, a short line, up to four facts, a note, short
// labels for the answers' buttons, the index of the quiet answer and of the accented one). Without it the card
// shows `text`. The terminal and the dialog always show `text`. The answers, their order, keys and what they
// do never change with it.
export function uiAskStart($, text, answers, look) {
  try {
    if (!uiCovers(rowSurfaces()) || uiQuestion !== undefined) return undefined
    if (!Array.isArray(answers) || answers.length < 1 || answers.length > UI_ASK_MAX) return undefined
    let resolve
    const promise = new Promise((r) => {
      resolve = r
    })
    const question = { text: String(text), answers: [...answers], resolve, look }
    uiQuestion = question
    uiDetailOpen = false // the question needs the band: the ⓘ table closes
    try {
      $.ui.invalidate('ui.render')
    } catch (err) {
      // The band draws on the next event.
    }
    // A question that becomes a chip on the Desktop status line (look.chip) says so in its own toast (where to
    // click), once per question, here and never from a drawing; the digits' toast is for the strip and the card.
    uiChipOnly($, look)
      .then(async (chipOnly) => {
        if (chipOnly) {
          if (typeof look.chip.toast === 'string' && look.chip.toast !== '') $.ui.toast(look.chip.toast, { timeoutMs: 12000 })
          return
        }
        $.ui.toast(t(await resolveLang($), 'band_ask_toast', { keys: answers.map((a, i) => i + 1).join(', ') }), { timeoutMs: 15000 })
      })
      .catch(() => {})
    return {
      promise,
      close() {
        if (uiQuestion === question) {
          uiQuestion = undefined
          uiTouchNow($)
        }
      },
    }
  } catch (err) {
    return undefined
  }
}

// Whether a question with a chip form is shown only as that chip: every surface of the session is the Desktop app
// and its status line (ui.statusline) is drawn there.
async function uiChipOnly($, look) {
  if (!look || !look.chip) return false
  const surfaces = rowSurfaces()
  if (!Array.isArray(surfaces) || !surfaces.includes('desktop') || surfaces.includes('terminal')) return false
  return (await cfgGet($, 'ui.statusline')) === 'on'
}

// Answers the band's open question with `answer`, when it is one of its answers (/crew-compact never). True when
// it did.
export function uiAnswerOpen($, answer) {
  const q = uiQuestion
  if (q === undefined || !q.answers.includes(answer)) return false
  uiQuestion = undefined
  q.resolve(answer)
  uiTouchNow($)
  return true
}

function uiTouchNow($) {
  try {
    $.ui.invalidate('ui.render')
  } catch (err) {
    // Nothing to redraw.
  }
}

// A redraw soon; $.ui.invalidate folds bursts. Free while the band is off.
export function uiTouch($) {
  if (!uiOn) return
  try {
    $.ui.invalidate('ui.render')
  } catch (err) {
    // The band is cosmetic.
  }
}

// The band is on by default, which changes what an updated install shows: say so once, in a toast (never a
// question), and only where the band can be drawn.
async function uiFirstNotice($, choice) {
  try {
    if (!choice.on || choice.source !== 'default') return
    if ((await safeStoreGet($, UI_NOTICE_KEY)) !== undefined) return
    const surfaces = await $.session.surfaces()
    if (!Array.isArray(surfaces) || surfaces.length === 0 || !surfaces.every((s) => UI_SURFACES.includes(s))) return
    await $.store.set(UI_NOTICE_KEY, 'shown')
    const lang = await resolveLang($)
    $.ui.toast(t(lang, 'ui_default_toast'), { timeoutMs: 20000 })
  } catch (err) {
    // The notice is a courtesy.
  }
}

export async function uiSessionStart($) {
  try {
    const choice = await uiReadChoice($)
    uiOn = choice.on
    uiFull = (await safeStoreGet($, UI_MODE_KEY)) === 'full'
    uiExtras = (await safeStoreGet($, UI_EXTRAS_KEY)) !== 'off'
    uiWords = (await safeStoreGet($, UI_WORDS_KEY)) === 'on'
    uiCtxHistory = []
    uiCtxState = { past: false, high: false }
    uiArtMemo = new Map()
    uiTickReset()
    const savedStyle = await safeStoreGet($, UI_STYLE_KEY)
    uiStyle = UI_STYLES.includes(savedStyle) ? savedStyle : 'boxed'
    const deskStyle = await safeStoreGet($, UI_STYLE_KEY + UI_DESK)
    uiStyleDesk = UI_STYLES.includes(deskStyle) ? deskStyle : undefined
    uiWordsDesk = uiDeskOnOff(await safeStoreGet($, UI_WORDS_KEY + UI_DESK))
    uiExtrasDesk = uiDeskOnOff(await safeStoreGet($, UI_EXTRAS_KEY + UI_DESK))
    uiStatusLine = { at: -Infinity, has: false }
    uiPlace = { folder: '', branch: '', model: undefined, path: '' }
    uiMascotReset()
    uiProbeStop()
    uiDetailOpen = false
    uiLineWide = {}
    // Not awaited: the git read must not hold up the session's start.
    uiRefreshPlace($).catch(() => {})
    // Not awaited either: other mods read the shared perf file, the session's start does not wait for it.
    perfFileWrite($, true).catch(() => {})
    perfReaderRefresh($)
      .then((changed) => changed && uiTouchNow($))
      .catch(() => {})
    await uiFirstNotice($, choice)
    await $.command.register({ name: 'crew-ui', description: 'Show or hide the crew-chief band above the prompt', immediate: true, argumentHint: '[on|off|quiet|full|style <name>|panel cat|text|settings|settings reset|demo on|demo off|words on|words off|extras on|extras off|status|why|probe|probe off]' })
  } catch (err) {
    // The name is taken, or an older Claude Code: the band can still be switched with CREW_CHIEF_UI.
  }
  try {
    await $.command.register({ name: 'crew-perf', description: 'Choose what performance mode stills: the agent pictures, the theme, both, or nothing', immediate: true, argumentHint: '[all|agents|theme|off]' })
  } catch (err) {
    // The name is taken, or an older Claude Code: /crew-config set panel.perf and the status line toggle still work.
  }
}

// /crew-perf and the question of the status line toggle: panel.perf as /crew-config saves it, the band redrawn at
// once, one toast saying what is now still. { text, changed }: one short line in the person's language; the
// environment variable, when set, wins and nothing is changed. `surface` 'desktop' (the status line's toggle, the
// settings panel) saves the Desktop's own panel.perf; none (/crew-perf) the shared value.
async function uiPerfSet($, scope, surface) {
  const lang = await resolveLang($)
  const st = await cfgState($, 'panel.perf', surface)
  if (st.source === 'env') return { text: t(lang, 'perf_env', { value: st.value }), changed: false }
  const r = await cfgSet($, 'panel.perf', scope, surface)
  if (!r.ok) return { text: t(lang, 'perf_store'), changed: false }
  await perfFileWrite($)
  uiTouchNow($)
  try {
    $.ui.toast(t(lang, 'perf_toast_' + r.value), { timeoutMs: 4000 })
  } catch (err) {
    // The toast is a courtesy; the drawing and the command's answer say it too.
  }
  return { text: t(lang, 'perf_set_' + r.value), changed: true }
}

// The performance question open now ({ close }), so a second press on the toggle closes it.
let uiPerfAsking

// Asks in the band what performance mode stills: all, agents only, theme only, and off while something is on;
// the choice in force carries a ✓. Never a dialog: when the band cannot ask, { opened: false, text } says how
// to set it by hand. The answer is handled after this returns (a press or a command does not wait on it); no
// answer before the deadline (ask.timeout, as the plugin's other questions) changes nothing.
async function uiPerfAsk($, surface) {
  const lang = await resolveLang($)
  const st = await cfgState($, 'panel.perf', surface)
  if (st.source === 'env') return { opened: false, text: t(lang, 'perf_env', { value: st.value }) }
  const { scopes, current } = perfChoices(st.value, uiPerfReader)
  const answers = scopes.map((sc, i) => t(lang, 'perf_answer_' + sc) + (i === current ? ' ✓' : ''))
  const state = t(lang, 'perf_state_' + st.value)
  const look = { kind: 'card', topic: t(lang, 'perf_topic'), question: t(lang, 'perf_question'), facts: [t(lang, 'perf_fact_now', { state })], note: t(lang, 'perf_note') }
  await rowRefreshSurfaces($)
  const band = uiAskStart($, t(lang, 'perf_ask', { state }), answers, look)
  if (band === undefined) return { opened: false, text: t(lang, 'perf_busy') }
  let ms = 0
  try {
    ms = (await cfgGet($, 'ask.timeout')) * 60_000
  } catch (err) {
    ms = 0 // no deadline then
  }
  let timer
  let ended = false
  const end = (toastKey) => {
    if (ended) return
    ended = true
    try {
      if (timer) timer.cancel()
    } catch (err) {
      // Already fired.
    }
    band.close()
    if (uiPerfAsking === asking) uiPerfAsking = undefined
    if (toastKey) {
      try {
        $.ui.toast(t(lang, toastKey), { timeoutMs: 6000 })
      } catch (err) {
        // Nothing changed either way.
      }
    }
  }
  const asking = { close: () => end('perf_ask_closed') }
  uiPerfAsking = asking
  if (ms > 0) timer = $.clock.after(ms, () => end('perf_ask_expired'))
  band.promise
    .then(async (answer) => {
      if (ended) return
      end()
      const at = answers.indexOf(answer)
      if (at < 0) return
      const r = await uiPerfSet($, scopes[at], surface)
      if (!r.changed) $.ui.toast(r.text, { timeoutMs: 8000 })
    })
    .catch(() => {})
  return { opened: true, text: t(lang, 'perf_asking') }
}

// The shared performance-mode file other mods read (desktop-themes draws its light scenes while it is on):
// ~/.claude/perf-mode.json = {"on": <theme>, "agents": bool, "theme": bool, "at": <iso>}, the scope in force (the
// environment wins); "on" mirrors the theme part, so a reader that knows only "on" stills the theme as asked.
// Written whenever panel.perf changes; at session start (`onlyIfStale`) only when the file says otherwise, a
// missing file counting as off. A failed write never fails the toggle.
export async function perfFileWrite($, onlyIfStale = false) {
  try {
    const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
    if (!home) return false
    const { agents, theme } = perfParts(await cfgGet($, 'panel.perf', 'desktop'))
    const path = `${home}/.claude/perf-mode.json`
    if (onlyIfStale) {
      const exists = await $.fs.exists(path).catch(() => false)
      if (!exists && !agents && !theme) return false
      if (exists) {
        const was = await $.fs.read(path).then((text) => JSON.parse(text), () => undefined)
        if (was && was.on === theme && was.agents === agents && was.theme === theme) return false
      }
    }
    const at = new Date(await nowMs($)).toISOString()
    await $.fs.write(path, JSON.stringify({ on: theme, agents, theme, at }) + '\n')
    return true
  } catch (err) {
    return false
  }
}

// Whether a theme mod reads perf-mode.json (perfReaderLive over ~/.claude/perf-mode.readers/*.json), as last
// read: on session start, a toggle press, /crew-perf and /crew-config, never while drawing.
let uiPerfReader = false
export function perfReaderKnown() {
  return uiPerfReader
}
// Reads the readers' files again; true when the answer changed. Unreadable or missing: no reader.
export async function perfReaderRefresh($) {
  let live = false
  try {
    const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
    if (home) {
      const dir = `${home}/${PERF_READERS_DIR}`
      const entries = await $.fs.list(dir).catch(() => [])
      const names = (Array.isArray(entries) ? entries : []).filter((x) => x && x.kind !== 'dir' && /\.json$/.test(String(x.name))).slice(0, 32)
      const texts = []
      for (const x of names) {
        const text = await $.fs.read(`${dir}/${x.name}`).catch(() => undefined)
        if (typeof text === 'string') texts.push(text)
      }
      live = perfReaderLive(texts, await nowMs($))
    }
  } catch (err) {
    live = false
  }
  const changed = live !== uiPerfReader
  uiPerfReader = live
  return changed
}

// With no theme reader there is nothing to ask: the agents part goes off <-> on directly. { text, changed }.
async function uiPerfFlip($, surface) {
  return uiPerfSet($, perfToggle(await cfgGet($, 'panel.perf', surface)), surface)
}

// A press on the toggle asks what to still (uiPerfAsk); a press while that question is open closes it, nothing
// changed. A toast only when the question could not open (the environment wins, or the band is busy). With no
// theme mod reading perf-mode.json it does not ask: it switches the agents part (uiPerfFlip).
async function uiPerfPress($) {
  try {
    if (uiPerfAsking !== undefined) {
      uiPerfAsking.close()
      return
    }
    await perfReaderRefresh($)
    if (!uiPerfReader) {
      const f = await uiPerfFlip($, 'desktop')
      if (!f.changed) $.ui.toast(f.text, { timeoutMs: 8000 })
      return
    }
    const r = await uiPerfAsk($, 'desktop')
    if (!r.opened) $.ui.toast(r.text, { timeoutMs: 8000 })
  } catch (err) {
    // The toggle is a convenience; /crew-perf still works.
  }
}

// Hex colours for the styles other than `plain` (which keeps to theme keys, the one thing every surface knows).
const UI_HEX = {
  ok: '#4ade80',
  warn: '#facc15',
  hot: '#fb923c',
  crit: '#f87171',
  info: '#7dd3fc',
  dim: '#6b7280',
  opus: '#c084fc',
  sonnet: '#60a5fa',
  haiku: '#34d399',
  fable: '#f472b6',
  max: '#e879f9',
  rb0: '#f87171',
  rb1: '#fb923c',
  rb2: '#facc15',
  rb3: '#4ade80',
  rb4: '#e879f9',
  other: '#d1d5db',
}
const UI_PILL_TEXT = '#0b1020'
const UI_LILAC = '#e08ef0' // a question the band is asking: a band of this colour, and, in the boxed style, its frame
const UI_FAMILIES = ['sonnet', 'opus', 'haiku', 'fable', 'other']

// A status line is chips separated by a gap segment of three spaces; pills turns each chip into one coloured
// block (the tone of its value on a background), the other styles keep the segments as they are.
function uiChips(line) {
  const chips = []
  let cur = []
  for (const s of line) {
    if (s.t === '   ' && s.tone === 'dim') {
      if (cur.length > 0) chips.push(cur)
      cur = []
    } else cur.push(s)
  }
  if (cur.length > 0) chips.push(cur)
  return chips
}

// The rolling digits need what each agent's drawing showed before and when it changed; one entry per agent id,
// removed once the agent leaves the band.
function uiArtPrev(agents, now) {
  const seen = new Set()
  const out = new Map()
  for (const a of agents) {
    if (!a || typeof a.id !== 'string') continue
    seen.add(a.id)
    const tokens = artTokens(a.tokens)
    const time = artElapsed(a.elapsedMs)
    const m = uiArtMemo.get(a.id)
    if (!m) {
      uiArtMemo.set(a.id, { tokens, time, prevTokens: undefined, prevTime: undefined, tokensAt: -Infinity, timeAt: -Infinity })
    } else {
      if (m.tokens !== tokens) Object.assign(m, { prevTokens: m.tokens, tokens, tokensAt: now })
      if (m.time !== time) Object.assign(m, { prevTime: m.time, time, timeAt: now })
    }
    const m2 = uiArtMemo.get(a.id)
    out.set(a.id, { tokens: m2.prevTokens, tokensAt: m2.tokensAt, time: m2.prevTime, timeAt: m2.timeAt })
  }
  for (const id of [...uiArtMemo.keys()]) if (!seen.has(id)) uiArtMemo.delete(id)
  return out
}

// What a card shows (the drawn text and the width measured for the grid both come from here, so they agree):
// until the agent's first request names its model the card shows none (no 'starting', no hollow dots).
function uiCardAgent(agent) {
  return { ...agent, pct: typeof agent.artPct === 'number' ? agent.artPct : agent.pct, stale: agent.artStale === true }
}
function uiCardText(a) {
  const c = agentCardText(a)
  return typeof a.model === 'string' && a.model !== '' ? c : { ...c, model: '', dots: '', effort: '' }
}

// rows: bandRows (hooks/ui-logic.mjs). art: { Svg, style, now, prev } where pictures may be drawn (not the
// terminal, panel.style not text, the surface has Svg), else undefined: then everything is the line of text.
// band: { view, fits, lang, viewing, canInput } where an agent row opens on a click (panel.click, not the
// terminal), else undefined. An Svg takes no press, so a picture row gets a small ▸/▾ button at its end; a row
// of text is itself the button on the terminal, and on the Desktop the line with a small button at its end (textRow).
// perf: { scope, paneOpen } on the Desktop status line, where its end holds ⚙ and the performance mode toggle; else
// undefined (paneOpen: the settings pane is shown, ⚙ is lit).
// mascot: { Svg, source, alt, width, height, live } (uiMascotNow) or undefined.
// probe: { Svg, cells } (uiProbeNow) or undefined: a row of its own above the status line (at the foot without one).
// The status line's segments as elements (the band's foot, and the settings pane's preview: hooks/src/settings-pane.js):
// a function from a segment (statusLineSegments) to its element. style: the band's style (plain draws tones, the
// others hex colours). A part's detail is the ⓘ table's (line.detail click): since 2026-12-03 no hover puts text into
// the line (the user's decision).
// For the editor pane: the band's line data, the picked part (a part given picks it), the undo stack's size.
export function uiLinePreviewInfo() {
  return uiLinePreview
}
// What the settings pane draws that is not a setting: the saver level (the session's), extras on the Desktop (a store
// value of the band's own) and whether a theme mod reads the performance file.
export function uiPaneFacts() {
  return { saver: uiSaverRead(), extras: uiExtrasOf('desktop'), reader: uiPerfReader }
}
export function uiUndoSize() {
  return uiUndo.size()
}

export function uiLineDrawer(Box, Text, Svg, style) {
  const hex = style !== 'plain'
  const look = (tone) => (hex ? { color: UI_HEX[tone] ?? UI_HEX.other } : UI_TONES[tone] ?? {})
  const text = (s) => {
    const props = { ...(typeof s.color === 'string' ? { color: s.color } : look(s.tone)), wrap: 'truncate-end', children: [s.t] }
    if (s.bold) props.weight = 'bold'
    return Text(props)
  }
  // A part of the Desktop status line in its look (line.look, LINE_LOOK in hooks/ui-logic.mjs): a tinted Text
  // (soft, blocks), an outlined rounded Box (pills), a two-tone label|value (tags: nested Text runs, since sibling Texts
  // are separate columns on the Desktop), dim brackets (bracket), a colour bar before it (accent), underlined
  // (underline); the rest plain Text. A limit picture (line.limits) is its own keyed Box of a fixed width: the picture
  // in a frame (its <title> is the Desktop's own tooltip) and the text beside it.
  const inkOf = (s) => (typeof s.color === 'string' ? { color: s.color } : look(s.tone))
  // A part's padding each side (line.pad; 1, the looks' own, when the segment names none).
  const padOf = (s) => ' '.repeat(typeof s.pad === 'number' ? s.pad : 1)
  // A part with a lead of its own colour (the model's dot) or a dim tail (the effort meter's steps not reached): its
  // runs as nested Text (sibling Text are columns on the Desktop), `before` and `after` the air around them. undefined
  // for a part with neither (drawn as it always was).
  const runsOf = (s, ink, before = '', after = '') =>
    s.pre || s.rest
      ? [
          ...(s.pre ? [Text({ color: s.pre.color, children: [before + s.pre.t] })] : []),
          Text({ ...ink, children: [(s.pre ? '' : before) + s.t + (s.rest ? '' : after)] }),
          ...(s.rest ? [Text({ dimColor: true, children: [s.rest + after] })] : []),
        ]
      : undefined
  const plain = (s) => {
    const r = runsOf(s, inkOf(s))
    return r ? Text({ wrap: 'truncate-end', ...(s.bold ? { weight: 'bold' } : {}), children: r }) : text(s)
  }
  const pillBox = (s, children) => Box({ key: 'band-line-' + (s.part ?? 'part'), flexDirection: 'row', alignItems: 'center', flexShrink: 0, borderStyle: 'round', borderColor: s.box, paddingX: typeof s.pad === 'number' ? s.pad : 1, children })
  const lineSegDrawn = (s) => {
    if (s.limit) return limitSeg(s)
    if (typeof s.box === 'string') return pillBox(s, [plain(s)])
    if (typeof s.label === 'string') {
      const p = padOf(s)
      const value = { ...(s.bg ? { backgroundColor: s.bg } : {}), ...(s.bold ? { weight: 'bold' } : {}) }
      const r = runsOf(s, inkOf(s), p, p)
      return Text({
        wrap: 'truncate-end',
        children: [Text({ dimColor: true, ...(s.labelBg ? { backgroundColor: s.labelBg } : {}), children: [p + s.label + p] }), r ? Text({ ...value, children: r }) : Text({ ...inkOf(s), ...value, children: [p + s.t + p] })],
      })
    }
    const mid = (ink, before = '', after = '') => runsOf(s, ink, before, after) ?? [Text({ ...ink, children: [before + s.t + after] })]
    if (s.bracket) return Text({ wrap: 'truncate-end', children: [Text({ dimColor: true, children: ['['] }), ...mid(inkOf(s)), Text({ dimColor: true, children: [']'] })] })
    if (typeof s.mark === 'string') return Text({ wrap: 'truncate-end', children: [Text({ color: s.mark, children: ['▎'] }), ...mid(inkOf(s), ' ')] })
    if (s.underline) {
      const r = runsOf(s, { ...inkOf(s), underline: true })
      return r ? Text({ wrap: 'truncate-end', children: r }) : Text({ ...inkOf(s), underline: true, wrap: 'truncate-end', children: [s.t] })
    }
    if (typeof s.bg === 'string') {
      const p = s.bare ? '' : padOf(s)
      const r = runsOf(s, inkOf(s), p, p)
      return r ? Text({ backgroundColor: s.bg, wrap: 'truncate-end', children: r }) : Text({ ...inkOf(s), backgroundColor: s.bg, wrap: 'truncate-end', children: [p + s.t + p] })
    }
    return plain(s)
  }
  // The model's family icon (line.part.model.style icon, icon-name): its Svg in the part's colour before the text,
  // in a keyed row; where no Svg is drawn the segment's text glyph (s.pre) stands for it.
  const lineSeg = (s) => {
    if (!s.icon || typeof Svg !== 'function' || s.limit) return lineSegDrawn(s)
    const { pre, ...rest } = s
    const pic = Svg({ source: s.icon.source, alt: s.icon.alt, width: s.icon.width, height: s.icon.height })
    // The icon alone: no text, unless the look frames the part (a tint, a badge, a pill, brackets, a bar, a line).
    const framed = typeof rest.bg === 'string' || typeof rest.box === 'string' || typeof rest.label === 'string' || rest.bracket || typeof rest.mark === 'string' || rest.underline
    const textless = rest.t === '' && !rest.rest && !framed
    return Box({ key: 'band-line-icon-' + (s.part ?? 'model'), flexDirection: 'row', alignItems: 'center', columnGap: 'xs', flexShrink: 0, children: textless ? [pic] : [pic, lineSegDrawn(rest)] })
  }
  const limitSeg = (s) => {
    const L = s.limit
    const pic = typeof Svg === 'function'
      ? Box({ key: 'band-limit-pic-' + s.part, flexShrink: 0, children: [Svg({ source: L.svg.source, alt: L.title, width: L.svg.width, height: L.svg.height, isInteractive: true })] })
      : Text({ dimColor: true, children: [L.title] })
    const beside = s.t ? [Text({ ...inkOf(s), wrap: 'truncate-end', children: [s.t] })] : []
    // No fixed width (2026-12-02): the picture keeps its size and the text beside it its natural width. A width in
    // whole cells (8.8 px) was wider than the proportional digits, a wide gap after '74% 16h 20m'; the line may move
    // by a few pixels when a figure changes. L.cells still estimates the width for the drop order (lineCells).
    return Box({ key: 'band-limit-' + s.part, flexDirection: 'row', alignItems: 'center', gap: 1, flexShrink: 0, children: [pic, ...beside] })
  }
  return lineSeg
}

function uiTree($, e, rows, onCompact, style, question, art, band, line, perf, mascot, probe) {
  const { Box, Text, Button, Input, Svg } = $.ui.resolve(e)
  const desk = e.surface !== 'terminal'
  const hex = style !== 'plain'
  const look = (tone) => (hex ? { color: UI_HEX[tone] ?? UI_HEX.other } : UI_TONES[tone] ?? {})
  const text = (s) => {
    const props = { ...(typeof s.color === 'string' ? { color: s.color } : look(s.tone)), wrap: 'truncate-end', children: [s.t] }
    if (s.bold) props.weight = 'bold'
    return Text(props)
  }
  const lineSeg = uiLineDrawer(Box, Text, Svg, style)
  // No clock in the badge either: its source is the same on every drawing (a tick a second must not reload it).
  const badge = (s) => {
    const b = saverBadge(s.badge)
    return art.Svg({ source: b.source, alt: b.alt, width: b.width, height: b.height })
  }
  // '[1] compact' is a button with the shortcut '1'; without the hint (not the terminal) it is just 'compact'.
  const button = (s) => {
    const hint = s.t.startsWith('[1] ')
    return Button({ label: hint ? '1 compact' : 'compact', ...(hint ? { hotkey: '1' } : {}), variant: 'primary', onPress: onCompact })
  }
  const piece = (s) => (s.key === 'compact' ? button(s) : s.badge && art ? badge(s) : text(s))
  const pill = (chip) => {
    const key = chip.find((s) => s.key === 'compact')
    if (key) return button(key)
    const b = chip.find((s) => s.badge)
    if (b && art) return badge(b)
    const value = chip.find((s) => s.tone !== 'dim') ?? chip[0]
    const bg = UI_HEX[value.tone] ?? UI_HEX.other
    return Text({ backgroundColor: bg, color: UI_PILL_TEXT, weight: 'bold', wrap: 'truncate-end', children: [' ' + chip.map((s) => s.t).join('') + ' '] })
  }
  const rowId = (r) => (r.kind === 'agent' && typeof r.agent?.id === 'string' ? r.agent.id : r.kind === 'ended' ? r.id : undefined)
  const isOpen = (id) => band !== undefined && band.view.open.includes(id)
  const arrow = (id) => Text({ ...look('info'), weight: 'bold', children: [isOpen(id) ? '▾ ' : '▸ '] })
  // No hotkey: digits answer the band's questions and the compact key. Focus (ctrl+x tab, Tab) and Enter work.
  // A press opens the agent in the side pane (/crew-agents). The Desktop app draws a plain Button's label as its
  // text, so the label is the short hint itself; the agent's name is in the row beside it.
  const opener = (id, children) =>
    Button({ key: 'open-' + id, plain: true, label: t(band.lang, 'band_open_hint'), onPress: () => avBandOpenPane($, id), children })
  const detailButton = (id) => opener(id, [Text({ ...look('info'), weight: 'bold', children: [t(band.lang, 'band_open_hint')] })])
  // One agent as a card: the character, two lines of Text (name, model, effort and the 'first run' tag where it
  // fits; the bar, the estimate, the step), tokens and time in a fixed column, and the details button. Nothing
  // wraps: every Text but the step sits in a Box that does not shrink; the step alone is cut short. The cells of
  // a row are one width (cardGrid in hooks/ui-logic.mjs), so the figures and the button sit at one x in every
  // card. Only the two small pictures are Svg, and neither holds a clock, so the face's motion runs on (see
  // agentFace in hooks/panel-art-logic.mjs; panel.perf keeps it fully still).
  const cardText = uiCardText
  const cardAgent = uiCardAgent
  const openLabel = band !== undefined ? t(band.lang, 'band_open_hint') : ''
  const fixed = (key, text) => Box({ key, flexShrink: 0, children: [text] })
  // A: the pictures to draw with (the band's art; the settings panel's sample card hands its own).
  const card = (agent, id, grid, A = art) => {
    // A card size (panel.density, A.size): compact and mini are one line (shortCard); the three large sizes are this
    // card, spacious and comfortable with more air (CARD_SIZE in hooks/ui-logic.mjs).
    const S = CARD_SIZE[cardSizeOf(A.size)]
    if (S.parts === 'short') return shortCard(agent, id, grid, A, S)
    const a = cardAgent(agent)
    const c = cardText(a)
    // An agent waiting on its own background work (rowBandRows: bgWait) stands fully still, as in
    // performance mode, for its card alone: it is not finished, only resting.
    // No clock: the face's source is the same on every drawing, so its frame is never loaded again (blank while
    // it loads); the phase is the agent's own (agentFace).
    const face = agentFace(a, { style: A.style, perf: A.perf || a.bgWait === true })
    const bar = agentBar(a)
    const k = id ?? agent.id
    const dim = (t) => Text({ color: CARD_LOOK.mute, children: [t] })
    const line1 = [fixed('name', Text({ color: c.color, weight: 'bold', children: [c.name] }))]
    if (c.model) line1.push(fixed('model', dim(c.model)))
    if (c.dots) line1.push(fixed('dots', Text({ color: c.color, children: [c.dots.replace(/ /g, '')] })))
    if (c.effort) line1.push(fixed('effort', dim(c.effort)))
    // The 'first run' tag: after the effort where the cell has room for it, else left out (the estimate already
    // says 'no estimate').
    // A small calm tag for an agent waiting on its background work, in the same room ('first run' gives way to it).
    const tagFits = cardLine1Cells(c, true) <= cardTextRoom(grid.cell, id !== undefined ? openLabel : '')
    if (a.bgWait === true && a.bgTag && tagFits) line1.push(fixed('bgwait', Text({ color: CARD_LOOK.mute, children: [a.bgTag] })))
    else if (c.fresh && tagFits) line1.push(fixed('fresh', Text({ color: CARD_LOOK.warn, weight: 'bold', children: ['first run'] })))
    // Each picture sits in a Box keyed by the agent (an Svg takes no key): a redraw finds the same element at the
    // same place and the Desktop app keeps the image, so its animation runs on instead of starting over.
    // A moving face is drawn in a frame (isInteractive), not as an image: measured live on 2026-11-15, the app
    // loaded the image again about every 2 s from the band's last drawing, so the motion jumped back. A frame is
    // loaded again only when its markup changes (blank while it loads), so the face's source never changes
    // between drawings of the same agent; a still face stays a plain image.
    const svg = (p, frame = false) => A.Svg({ source: p.source, alt: p.alt, width: p.width, height: p.height, ...(frame ? { isInteractive: true } : {}) })
    const pic = (name, p, frame = false) => Box({ key: name + '-' + k, flexShrink: 0, children: [svg(p, frame)] })
    // The bar is still (nothing in it moves), so a new 5% step may load it again without a visible jump.
    const line2 = [pic('agentbar', bar)]
    line2.push(fixed('pct', Text({ color: c.hasPct ? CARD_LOOK.ink : CARD_LOOK.mute, ...(c.hasPct ? { weight: 'bold' } : {}), children: [c.pct] })))
    // The step: the one piece that gives way, cut short at the card's edge.
    if (c.step) line2.push(Box({ key: 'step', flexShrink: 1, flexGrow: 1, minWidth: 0, children: [Text({ color: CARD_LOOK.mute, wrap: 'truncate-end', children: [c.step] })] }))
    // A fixed width, right-aligned: tokens and time end at the same x in every card, the button after them.
    const figures = Box({ key: 'figs', flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'center', width: CARD_CELLS.figs, flexShrink: 0, children: [fixed('tokens', Text({ color: CARD_LOOK.ink, weight: 'bold', children: [c.tokens || ' '] })), fixed('time', dim(c.time || ' '))] })
    // minWidth 0: a long step is cut short instead of pushing the figures and the button out.
    const lineBox = (children) => Box({ flexDirection: 'row', alignItems: 'center', gap: 1, minWidth: 0, children })
    const children = [
      pic('agentface', face, !(A.perf || a.bgWait === true)),
      Box({ flexDirection: 'column', flexGrow: 1, flexShrink: 1, minWidth: 0, ...(S.lineGap ? { gap: S.lineGap } : {}), children: [lineBox(line1), lineBox(line2)] }),
      figures,
    ]
    if (id !== undefined) children.push(Box({ key: 'open', flexShrink: 0, children: [detailButton(id)] }))
    // A cool tint for cat (cardTint): colours only, the size stays.
    const tint = cardTint(A.style)
    return Box({ key: 'agentrow-' + k, ...cardFrame(tint.border, grid), ...(S.padY ? { paddingY: S.padY } : {}), backgroundColor: tint.bg, children })
  }
  // A compact or mini card (CARD_SIZE): one line of name, dots, a short bar, the estimate and the tokens (no model,
  // effort word, step or time), the button at its end. compact: in the card's frame with a small face (agentFace at
  // S.face px, moving as the large card's does); mini: no frame and no face, one agent a row.
  const shortCard = (agent, id, grid, A, S) => {
    const a = cardAgent(agent)
    const c = cardText(a)
    const k = id ?? agent.id
    const still = A.perf || a.bgWait === true
    const pic = (name, p, frame = false) => Box({ key: name + '-' + k, flexShrink: 0, children: [A.Svg({ source: p.source, alt: p.alt, width: p.width, height: p.height, ...(frame ? { isInteractive: true } : {}) })] })
    // Columns of one width in every card of the drawing (cardColumnWidths, A.cols): the dots, the bar and the figures
    // start at one x in every card and in both columns of the grid, whatever the names' lengths.
    const W = A.cols ?? cardColumnWidths([c.name])
    const col = (key, width, child, right = false) => Box({ key, width, flexShrink: 0, flexDirection: 'row', ...(right ? { justifyContent: 'flex-end' } : {}), children: [child] })
    const line = [col('name', W.name, Text({ color: c.color, weight: 'bold', wrap: 'truncate-end', children: [c.name] }))]
    line.push(col('dots', W.dots, Text({ color: c.color, wrap: 'clip', children: [c.dots ? c.dots.replace(/ /g, '') : ' '] })))
    line.push(pic('agentbar', agentBar(a, S.bar)))
    line.push(col('pct', W.pct, Text({ color: c.hasPct ? CARD_LOOK.ink : CARD_LOOK.mute, ...(c.hasPct ? { weight: 'bold' } : {}), wrap: 'truncate-end', children: [c.hasPct ? c.pct : '–'] }), true)) // 'no estimate' does not fit the cell: a dash
    line.push(col('tokens', W.tokens, Text({ color: CARD_LOOK.ink, weight: 'bold', children: [c.tokens || ' '] }), true))
    const children = []
    if (S.face > 0) children.push(pic('agentface', agentFace(a, { style: A.style, perf: still, size: S.face }), !still))
    children.push(Box({ key: 'line', flexDirection: 'row', alignItems: 'center', gap: 1, flexGrow: 1, flexShrink: 1, minWidth: 0, children: line }))
    if (id !== undefined) children.push(Box({ key: 'open', flexShrink: 0, children: [detailButton(id)] }))
    const tint = cardTint(A.style)
    if (S.frame) return Box({ key: 'agentrow-' + k, ...cardFrame(tint.border, grid), backgroundColor: tint.bg, children })
    return Box({ key: 'agentrow-' + k, flexDirection: 'row', alignItems: 'center', gap: 1, width: 0, minWidth: grid.minWidth, flexGrow: 1, flexShrink: 1, children })
  }
  // The frame every cell of the grid shares (cards and the empty fillers): width 0 and an equal grow, so the
  // cells of a row split it evenly whatever they hold; the same border, padding and least width, so a filler is
  // exactly as wide as a card.
  const cardFrame = (borderColor, grid) => ({ flexDirection: 'row', alignItems: 'center', gap: 1, borderStyle: 'round', borderColor, paddingX: 1, width: 0, minWidth: grid.minWidth, flexGrow: 1, flexShrink: 1 })
  // A row of text that opens its agent, outside the terminal (panel.style text, or a finished agent's line): the
  // Desktop app draws a plain Button's label alone, so the line (name, model, dots, effort, bar, step, time) sits in
  // the row beside the button, cut short at the edge, and the button says the state in its own label.
  const textRow = (id, r) => {
    const label = (isOpen(id) ? '▾ ' : '▸ ') + openLabel
    return Box({
      key: 'agentrow-' + id,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 1,
      minWidth: 0,
      children: [
        Box({ key: 'agentline', flexDirection: 'row', flexGrow: 1, flexShrink: 1, minWidth: 0, children: r.line.map(text) }),
        Box({ key: 'open', flexShrink: 0, children: [Button({ key: 'open-' + id, plain: true, label, onPress: () => avBandOpenPane($, id), children: [Text({ ...look('info'), weight: 'bold', children: [label] })] })] }),
      ],
    })
  }
  // On the Desktop app with panel.style text (no pictures), each running agent is a row of a table: fixed-width
  // cells (agentTableWidths in hooks/ui-logic.mjs, from the agents in view), so every column starts at one x in every
  // row and nothing shifts when an agent's figures grow. Every row has the same cells in the same order, an empty
  // one holding a space: name, the 'first run' tag (only while one in view has it), model, the effort dots, the
  // effort word, the progress (a thin bar and the percent right-aligned, or 'no estimate' in its place), tokens and
  // time right-aligned, the step (the one cell that shrinks, cut short) and the open button where a click opens.
  // Other surfaces (VS Code, the phones) keep the line: the table is wider than a phone.
  const table = !art && e.surface === 'desktop'
  const tableWidths = table ? agentTableWidths(rows.filter((r) => r.kind === 'agent').map((r) => r.agent)) : undefined
  // The progress bar: a thin track (a third of the line's height, in the cards' faint frame colour) with the done
  // part in the model's colour, two Boxes, no picture (panel.style text draws none). Its width is fixed, the done
  // part a whole number of cells (agentTableCells: filled).
  const tableBar = (agent, c, W) => {
    const fill = c.filled > 0 ? [Box({ key: 'bar-done', width: c.filled, height: '100%', backgroundColor: modelColor(agent?.model) })] : []
    return Box({ key: 'bar', width: W.bar, height: 1, flexShrink: 0, flexDirection: 'column', justifyContent: 'center', children: [Box({ key: 'bar-track', width: W.bar, height: '34%', flexDirection: 'row', backgroundColor: CARD_LOOK.border, children: fill })] })
  }
  // cols (optional): the columns the table's size shows (tableSizeFit in hooks/ui-logic.mjs); every one by default.
  // lines 2 (tableFit: even the fewest columns do not fit): each agent in two lines, every column back.
  const tableRow = (agent, id, W, cols, lines = 1) => {
    const has = (col) => !Array.isArray(cols) || cols.includes(col)
    const wrap = lines === 2
    const give = wrap ? { flexShrink: 1, minWidth: 0 } : {}
    const c = agentTableCells(agent)
    const k = id ?? agent?.id ?? c.name
    const cell = (key, width, children, extra = {}) => Box({ key, width, flexShrink: 0, flexDirection: 'row', ...extra, children })
    const words = (tone, s, extra = {}) => Text({ ...look(tone), ...extra, wrap: 'truncate-end', children: [s || ' '] })
    // `mono` is a Text prop: on a Box the engine refuses the whole tree (the band vanished on the Desktop app).
    const right = { justifyContent: 'flex-end' }
    const cells = [cell('name', W.name, [words('info', c.name, { weight: 'bold' })])]
    if (W.tag > 0 && has('tag')) cells.push(cell('tag', W.tag, [words('warn', c.tag)], give))
    if (has('model')) cells.push(cell('model', W.model, [words(c.model ? c.family : 'dim', c.model)], give))
    // The dots are never cut with '…' (their cell holds five dots of about 1.2 cells each: TABLE_CELLS.dots).
    cells.push(cell('dots', W.dots, c.rainbow ? [...c.dots].map((g, i) => Text({ ...look('rb' + i), children: [g] })) : [Text({ ...look(c.tone), wrap: 'clip', children: [c.dots || ' '] })]))
    if (has('effort')) cells.push(cell('effort', W.effort, [words(c.rainbow ? 'max' : 'dim', c.effort, c.rainbow ? { weight: 'bold' } : {})]))
    const split = cells.length // line 1 ends here when the row wraps (TABLE_LINE1)
    cells.push(
      cell(
        'progress',
        W.progress,
        c.pct === undefined ? [words('dim', c.pctText)] : [tableBar(agent, c, W), cell('pct', W.pct, [words('info', c.pctText, { weight: 'bold', mono: true })], right)],
        { alignItems: 'center', gap: 1 },
      ),
    )
    if (has('tokens')) cells.push(cell('tokens', W.tokens, [words('dim', c.tokens, { mono: true })], right))
    if (has('time')) cells.push(cell('time', W.time, [words('dim', c.time, { mono: true })], right))
    if (has('step')) cells.push(Box({ key: 'step', flexDirection: 'row', flexGrow: 1, flexShrink: 1, minWidth: 0, children: [words('dim', c.step)] }))
    if (id !== undefined) {
      const label = (isOpen(id) ? '▾ ' : '▸ ') + openLabel
      cells.push(Box({ key: 'open', flexShrink: 0, children: [Button({ key: 'open-' + id, plain: true, label, onPress: () => avBandOpenPane($, id), children: [Text({ ...look('info'), weight: 'bold', children: [label] })] })] }))
    }
    if (!wrap) return Box({ key: 'agentrow-' + k, flexDirection: 'row', alignItems: 'center', gap: 1, minWidth: 0, children: cells })
    const first = cells.slice(0, split)
    const second = cells.slice(split)
    const lineOf = (key, children) => Box({ key, flexDirection: 'row', alignItems: 'center', gap: 1, minWidth: 0, children })
    return Box({ key: 'agentrow-' + k, flexDirection: 'column', minWidth: 0, children: [lineOf('agentrow-1', first), lineOf('agentrow-2', second)] })
  }
  const row = (r) => {
    if (r.kind === 'more' && desk && typeof r.open === 'string') return moreRow(r)
    const id = band !== undefined ? rowId(r) : undefined
    if (r.kind === 'agent' && art) return card(r.agent, id, grid)
    if (r.kind === 'agent' && table) return tableRow(r.agent, id, tableWidths, r.cols, r.lines)
    if (id !== undefined) return desk ? textRow(id, r) : opener(id, [arrow(id), ...r.line.map(text)])
    if (style === 'pills' && r.kind === 'status') return Box({ flexDirection: 'row', gap: 1, children: uiChips(r.line).map(pill) })
    return Box({ flexDirection: 'row', ...(art ? { alignItems: 'center' } : {}), children: r.line.map(piece) })
  }
  // The last line when the agents do not all fit even at the smallest size: '+N more ›', a plain button that opens
  // the agents pane at the first agent left out (avBandOpenPane; the pane lists them all).
  const moreRow = (r) => {
    const label = r.line.map((x) => x.t).join('')
    return Box({
      key: 'band-more',
      flexDirection: 'row',
      children: [Button({ key: 'band-more-btn', plain: true, label, dimColor: true, hover: { color: '#ffffff' }, onPress: () => avBandOpenPane($, r.open), children: [Text({ color: UI_HEX.dim, children: [label] })] })],
    })
  }
  const answerPress = (q, answer) => () => {
    if (uiQuestion === q) {
      uiQuestion = undefined
      q.resolve(answer)
      uiTouchNow($)
    }
  }
  const askBlock = () => {
    const q = question
    const buttons = q.answers.map((answer, i) =>
      Button({
        key: 'ask-' + (i + 1),
        label: `${i + 1} ${answer}`,
        hotkey: String(i + 1),
        variant: i === 0 ? 'primary' : 'secondary',
        onPress: answerPress(q, answer),
      }),
    )
    return Box({
      flexDirection: 'column',
      children: [Text({ backgroundColor: UI_LILAC, color: UI_PILL_TEXT, weight: 'bold', wrap: 'wrap', children: [' crew-chief asks: ' + q.text + ' '] }), Box({ flexDirection: 'row', gap: 2, children: buttons })],
    })
  }
  // A plugin question outside the terminal: a quiet card in the agent cards' look (a faint frame, a see-through
  // fill), three rows at most so the status line under it stays in view. Row one: a lilac mark, 'crew-chief'
  // muted, the topic in bold, the short question. Row two: the facts as small chips, then what happens next in
  // one muted line, cut short at the edge. Row three: the answers as normal Buttons, the first (the recommended
  // one) primary, the others secondary, the `quiet` one (don't ask again) a dim plain button at the end; the
  // `accent` one's text in the saver's ultra colour. The labels are `labels[i]` or the answers themselves: a
  // desktop draws a Button's label as its text and its hotkey as a small badge. Same answers, keys, hotkeys and
  // order as the terminal's strip; a press answers with the answer, never the label. A question with no card
  // form (look.kind 'card': { topic, question, facts, note, labels, quiet, accent }) shows its plain text.
  const questionCard = () => {
    const q = question
    const c = q.look && q.look.kind === 'card' ? q.look : {}
    const topic = typeof c.topic === 'string' ? c.topic : ''
    const line = typeof c.question === 'string' && c.question !== '' ? c.question : q.text
    const facts = Array.isArray(c.facts) ? c.facts.filter((f) => typeof f === 'string' && f !== '').slice(0, UI_CARD_FACTS) : []
    const note = typeof c.note === 'string' ? c.note : ''
    const labels = Array.isArray(c.labels) ? c.labels : []
    const quiet = Number.isInteger(c.quiet) && c.quiet > 0 ? c.quiet : -1
    const accent = Number.isInteger(c.accent) && c.accent > 0 ? c.accent : -1
    const mute = (s) => Text({ color: CARD_LOOK.mute, children: [s] })
    const fixedText = (key, el) => Box({ key, flexShrink: 0, children: [el] })
    const head = Box({
      key: 'ask-head',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 1,
      minWidth: 0,
      children: [
        fixedText('ask-mark', Text({ color: UI_LILAC, children: ['◆'] })),
        fixedText('ask-from', mute('crew-chief')),
        ...(topic !== '' ? [fixedText('ask-dot', mute('·')), fixedText('ask-topic', Text({ color: CARD_LOOK.ink, weight: 'bold', children: [topic] }))] : []),
        Box({ key: 'ask-line', flexShrink: 1, minWidth: 0, children: [Text({ color: CARD_LOOK.ink, wrap: topic !== '' ? 'truncate-end' : 'wrap', children: [line] })] }),
      ],
    })
    const chips = facts.map((f, i) => fixedText('ask-fact-' + i, Text({ color: CARD_LOOK.mute, backgroundColor: CARD_LOOK.border, children: [' ' + f + ' '] })))
    const info = [...chips, ...(note !== '' ? [Box({ key: 'ask-note', flexShrink: 1, minWidth: 0, children: [Text({ color: CARD_LOOK.mute, wrap: 'truncate-end', children: [note] })] })] : [])]
    const buttons = q.answers.map((answer, i) => {
      const label = typeof labels[i] === 'string' && labels[i] !== '' ? labels[i] : answer
      const base = { key: 'ask-' + (i + 1), label, hotkey: String(i + 1), onPress: answerPress(q, answer) }
      if (i === quiet) return Button({ ...base, plain: true, dimColor: true })
      const tint = i === accent ? { children: [Text({ color: SAVER_LOOK.ultra.text, children: [label] })] } : {}
      return Button({ ...base, variant: i === 0 ? 'primary' : 'secondary', ...tint })
    })
    return Box({
      key: 'ask-card',
      flexDirection: 'column',
      gap: 'xs',
      borderStyle: 'round',
      borderColor: CARD_LOOK.border,
      backgroundColor: CARD_LOOK.bg,
      paddingX: 1,
      children: [
        head,
        ...(info.length > 0 ? [Box({ key: 'ask-facts', flexDirection: 'row', alignItems: 'center', gap: 1, minWidth: 0, children: info })] : []),
        Box({ key: 'ask-answers', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 1, children: buttons }),
      ],
    })
  }
  const ask = () => (desk ? questionCard() : askBlock())
  // Under an open agent: its last steps (or its report), then Full view and the message button, and the field.
  const section = (id) => {
    const fit = band.fits.get(id)
    if (!fit || fit.hidden) return []
    const lang = band.lang
    const entry = band.view.cache.get(id)
    const plan = sendPlan(entry?.done === true, lang)
    const composing = band.view.composing.has(id)
    const out = fit.lines.map((line, i) => Box({ key: 'sec-' + id + '-' + i, flexDirection: 'row', paddingLeft: 2, children: line.map(text) }))
    const write = composing ? t(lang, 'band_cancel') : plan.label
    out.push(
      Box({
        key: 'ctl-' + id,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 1,
        paddingLeft: 2,
        children: [
          Button({ key: 'full-' + id, label: t(lang, 'band_full'), variant: 'secondary', onPress: () => avBandFullView($, id) }),
          // Without a text field on this surface, writing goes through the full view: the prompt's next Enter goes to the agent.
          Button({ key: 'write-' + id, label: write, variant: 'secondary', onPress: () => (band.canInput ? avBandCompose($, id) : avBandFullView($, id)) }),
          Text({ dimColor: true, wrap: 'truncate-end', children: [fit.more > 0 ? t(lang, 'band_more', { n: fit.more }) : t(lang, 'band_view_hint')] }),
        ],
      }),
    )
    if (composing && band.canInput) {
      const draft = avBandDraftOf(id)
      out.push(
        Input({
          key: 'msg-' + id,
          placeholder: t(lang, plan.noteKey, { name: avBandName(id) }),
          submitLabel: plan.confirm ? plan.label : t(lang, 'band_send'),
          autoFocus: true,
          ...(typeof draft === 'string' ? { value: draft } : {}),
          onInput: (value) => avBandDraft(id, value),
          onSubmit: (value) => {
            avBandSend($, id, value)
          },
        }),
      )
    }
    return out
  }
  const back = () =>
    Box({
      key: 'view-back-row',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 1,
      children: [
        Button({ key: 'view-back', label: t(band.lang, 'band_back'), variant: 'primary', onPress: () => avBandFullView($, undefined) }),
        Text({ dimColor: true, wrap: 'truncate-end', children: [t(band.lang, 'band_viewing', { name: avBandName(band.viewing) })] }),
      ],
    })
  const drawn = []
  // Cards that follow each other form a grid: rows of `per` cells, every cell the same width, the last row
  // filled out with empty cells so the columns line up. How many share a row comes from the width the widest
  // card needs (cardGrid), worked out once for every card in the band, so all of them are one width and the
  // buttons sit at one x. Keys are by the group's order among card groups and the row's index, never by what is
  // drawn before them (the status line comes and goes; a key that moved with it made every picture load again).
  const needOf = (r) => cardNeedCells(cardText(cardAgent(r.agent)), band !== undefined && rowId(r) !== undefined ? openLabel : '')
  const gridFor = (list) => cardGrid(art?.columns, list.map(needOf))
  const shown = art ? rows.filter((r) => r.kind === 'agent' && !(band !== undefined && rowId(r) !== undefined && isOpen(rowId(r)))) : []
  // The render lays the cards out once for the band's room (cardBudget) and hands the grid over: the same one
  // that decided how many cards fit, so the rows drawn are the rows budgeted.
  const grid = art?.grid ?? gridFor(shown)
  const per = grid.per
  let cards = []
  let groups = 0
  const flush = () => {
    if (cards.length > 0) {
      const g = groups++
      const lines = []
      for (let i = 0; i < cards.length; i += per) {
        const cells = cards.slice(i, i + per)
        for (let j = cells.length; j < per; j++) cells.push(Box({ key: `agentfill-${g}-${i / per}-${j}`, ...cardFrame('rgba(0,0,0,0)', grid) }))
        lines.push(Box({ key: `agentline-${g}-${i / per}`, flexDirection: 'row', gap: 'md', children: cells }))
      }
      // The xs step between two rows of cards (it was md: five cards cut the status line off, measured 2026-11-30);
      // cardBlockRows in hooks/ui-logic.mjs charges this gap.
      drawn.push(Box({ key: 'agentcards-' + g, flexDirection: 'column', gap: 'xs', children: lines }))
    }
    cards = []
  }
  // The table's agent rows that follow each other: one column with the xs step between rows (tableBlockRows
  // charges it), so the rows do not touch; the status row and '+N more' stay outside it, tight.
  let tableRows = []
  let tables = 0
  const flushTable = () => {
    if (tableRows.length > 0) drawn.push(Box({ key: 'agenttable-' + tables++, flexDirection: 'column', gap: 'xs', children: tableRows }))
    tableRows = []
  }
  for (const r of rows) {
    const id = band !== undefined ? rowId(r) : undefined
    if (r.kind === 'agent' && art && !(id !== undefined && isOpen(id))) {
      cards.push(card(r.agent, id, grid))
      continue
    }
    if (r.kind === 'agent' && table) {
      tableRows.push(row(r))
      if (id !== undefined && isOpen(id)) {
        flushTable()
        drawn.push(...section(id))
      }
      continue
    }
    flushTable()
    flush()
    drawn.push(row(r))
    if (id !== undefined && isOpen(id)) drawn.push(...section(id))
  }
  flushTable()
  flush()
  const top = band !== undefined && band.viewing !== undefined ? [back()] : []
  // Pictures get room between them (the cards sat edge to edge); lines of text stay tight.
  const content = [...top, ...(question ? [ask()] : []), ...drawn]
  const frame = (key, children) => {
    const body = Box({ ...(style !== 'boxed' ? key : {}), flexDirection: 'column', ...(art ? { gap: 'sm' } : {}), children })
    if (style !== 'boxed') return body
    // The terminal's strip asks in lilac, frame and all; on Desktop the question is its own card, the frame stays quiet.
    return Box({ ...key, borderStyle: 'round', borderColor: question && !desk ? UI_LILAC : UI_HEX.dim, paddingX: 1, flexDirection: 'column', children: [body] })
  }
  // The mascot keeps one keyed Box, so the frame (isInteractive, only while it moves) is not loaded again on a redraw.
  const mascotEl = mascot
    ? Box({ key: 'band-mascot', flexShrink: 0, children: [mascot.Svg({ source: mascot.source, alt: mascot.alt, width: mascot.width, height: mascot.height, ...(mascot.live ? { isInteractive: true } : {}) })] })
    : undefined
  // The probe (round 3): cells 3 to 9 in one wrapping row, centred on the text beside them, then the line of text.
  // Each picture sits in a keyed Box of its own (3 to 5 in a 1-cell border, 6 and 7 in shaded boxes of a known size).
  const probeCell = (n) => (probe ? probe.cells.find((c) => c.n === n) : undefined)
  const probeSvg = (n) => {
    const c = probeCell(n)
    return c && c.source
      ? probe.Svg({ source: c.source, alt: 'crew-ui probe ' + n, width: c.width, height: c.height, ...(c.live ? { isInteractive: true } : {}) })
      : Text({ color: UI_HEX.dim, children: ['n/a'] })
  }
  const probeNum = (n) => Text({ color: UI_HEX.info, children: [String(n)] })
  const probeShade = '#30363d'
  const probeEl = probe
    ? Box({
        key: 'band-probe',
        flexDirection: 'column',
        children: [
          Box({
            key: 'band-probe-row',
            flexDirection: 'row',
            flexWrap: 'wrap', // a narrow band puts a group on a second line instead of crowding them
            alignItems: 'center',
            gap: 2,
            children: [
              Box({
                key: 'band-probe-mascots',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 1,
                flexShrink: 0,
                children: [
                  ...[3, 4, 5].flatMap((n) => [probeNum(n), Box({ key: 'band-probe-' + n, borderStyle: 'single', borderColor: UI_HEX.dim, flexShrink: 0, children: [probeSvg(n)] })]),
                  Text({ color: UI_HEX.info, children: ['text'] }),
                ],
              }),
              Box({
                key: 'band-probe-sizes',
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 1,
                flexShrink: 0,
                children: [
                  probeNum(6),
                  Box({ key: 'band-probe-6', width: 20, flexShrink: 0, backgroundColor: probeShade, children: [probeSvg(6)] }),
                  probeNum(7),
                  Box({ key: 'band-probe-7', width: 2, height: 3, flexShrink: 0, backgroundColor: probeShade }),
                  Box({ key: 'band-probe-7-ruler', flexShrink: 0, children: [probeSvg(7)] }),
                ],
              }),
              Box({
                key: 'band-probe-rings',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 1,
                flexShrink: 0,
                children: [probeNum(8), Box({ key: 'band-probe-8', flexShrink: 0, children: [probeSvg(8)] }), probeNum(9), Box({ key: 'band-probe-9', flexShrink: 0, children: [probeSvg(9)] }), Text({ color: UI_HEX.info, children: [UI_PROBE_RING] })],
              }),
            ],
          }),
          Text({ color: UI_HEX.info, wrap: 'wrap', children: [UI_PROBE_TEXT] }), // no key: TextProps has none
        ],
      })
    : undefined
  // Cards 1 and 2: a glyph on the status line in a keyed Box (a hover scope) holding an absolute card whose lower
  // two rows fall inside the band and the rest above its top edge; a number in the card's top row shows a cut there.
  // 1 is revealed by a hover, 2 always shows. At the line's right end, above the empty right of the probe's row
  // (the cells are drawn from the left), each card ending at its glyph so the two never overlap.
  const probeCards =
    probe && probe.line
      ? [1, 2].map((n) =>
          Box({
            key: 'band-probe-' + n,
            flexShrink: 0,
            children: [
              Text({ color: UI_HEX.info, children: ['◆' + n] }),
              Box({
                position: 'absolute',
                bottom: Math.max(1, probe.above - 1),
                right: n === 1 ? 8 : 0,
                width: 10,
                borderStyle: 'round',
                borderColor: UI_HEX.info,
                backgroundColor: '#1f2430',
                paddingX: 1,
                flexDirection: 'column',
                ...(n === 1 ? { display: 'none', hover: { display: 'flex' } } : {}),
                children: [`${n} top`, '·', `${n} end`].map((s) => Text({ color: UI_HEX.info, children: [s] })),
              }),
            ],
          }),
        )
      : []
  if (!Array.isArray(line) || line.length === 0) {
    if (!mascotEl && !probeEl) return frame({}, content)
    // No status line: the mascot (and the probe above it) are small rows of their own at the band's foot.
    return Box({ key: 'band-with-mascot', flexDirection: 'column', gap: 'sm', children: [...(content.length > 0 ? [frame({ key: 'band-body' }, content)] : []), ...(probeEl ? [probeEl] : []), ...(mascotEl ? [Box({ key: 'band-mascot-row', flexDirection: 'row', children: [mascotEl] })] : [])] })
  }
  // The status line is the band's last row, under the frame, right above the prompt; with nothing else to say
  // the band is that line alone (no empty frame). The wrapper and both parts keep their keys from one drawing
  // to the next, so the pictures in the frame stay where they were.
  // Its right end holds the performance mode toggle (Desktop only): the ⚡ dim when off, with a small a or t when
  // only the agents or only the theme stand still, lit and bold for both (perfIcon); the label is the same text. Before it, while compaction is advised and no agent is on the band, the compact key in the
  // same small style (no hotkey: the Desktop band is not focused; the terminal keeps its '1 compact').
  const compactKey = perf && perf.compact
    ? [
        Button({
          key: 'band-compact',
          plain: true,
          label: COMPACT_LABEL,
          hover: { color: '#ffffff' },
          onPress: onCompact,
          children: [Text({ color: UI_HEX.info, children: [COMPACT_ICON] })],
        }),
      ]
    : []
  // On: a filled dot, bright and bold; off: an empty dot, faint (the colour alone did not tell them apart).
  const saverLit = perf ? perf.saver !== 'off' && perf.saver !== undefined : false
  const saverText = perf ? `${saverLit ? '●' : '○'} ${perf.saver === 'ultra' ? 'ultra-saver' : 'saver'}` : ''
  const saverMark = perf && perf.saver
    ? [
        // A plain button: each press steps off -> saver -> ultra-saver -> off. Off it stays, dim, so it can be turned
        // on again from here (as the ⚡ stays dim when off).
        Box({
          key: 'band-saver',
          children: [
            Button({
              key: 'band-saver-btn',
              plain: true,
              label: saverText,
              // No `color`: ButtonProps has none (an unknown prop can make the engine refuse the tree); the Text keeps it.
              ...(saverLit ? {} : { dimColor: true }),
              hover: { color: '#ffffff' },
              onPress: () => {
                void uiSaverPress($).catch(() => {})
              },
              children: [Text({ color: saverLit ? SAVER_ON_HEX : SAVER_OFF_HEX, ...(saverLit ? { weight: 'bold' } : {}), children: [saverText] })],
            }),
          ],
        }),
      ]
    : []
  // A question with a chip form (look.chip), where the status line is drawn: instead of a card, a lit chip before
  // the saver word (a press answers chip.yes) and a small ✕ (answers chip.no). Plain buttons: the Desktop app
  // draws the label as the text, so the label is the visible text. Same answers and the same deadline as the card.
  const chipQ = perf ? perf.ask : undefined
  const chip = chipQ ? chipQ.look.chip : undefined
  const chipText = chip ? String(chip.text) : ''
  // Each in a keyed Box of its own (as the saver word): `hover` follows the nearest keyed Box, so the chip turns
  // white under the pointer, not whenever the pointer is anywhere on the line.
  const askChip = chip
    ? [
        Box({
          key: 'band-compact-ask-box',
          children: [
            Button({
              key: 'band-compact-ask',
              plain: true,
              label: chipText,
              hover: { color: '#ffffff' },
              onPress: answerPress(chipQ, chipQ.answers[chip.yes ?? 0]),
              children: [Text({ color: UI_HEX.warn, weight: 'bold', children: [chipText] })],
            }),
          ],
        }),
        Box({
          key: 'band-compact-no-box',
          children: [
            Button({
              key: 'band-compact-no',
              plain: true,
              label: '✕',
              dimColor: true,
              hover: { color: '#ffffff' },
              onPress: answerPress(chipQ, chipQ.answers[chip.no ?? 1]),
              children: [Text({ color: UI_HEX.dim, children: ['✕'] })],
            }),
          ],
        }),
      ]
    : []
  const mark = perf ? perfIcon(perf.scope) : undefined
  // ⚙ opens the settings pane (a press again closes it): lit while it is open.
  const settings = perf && perf.paneOpen === true
  const gear = perf
    ? [
        Box({
          key: 'band-settings',
          children: [
            Button({
              key: 'band-settings-btn',
              plain: true,
              label: '⚙',
              ...(settings ? {} : { dimColor: true }),
              hover: { color: '#ffffff' },
              onPress: () => uiGearPress($),
              children: [Text({ color: settings ? UI_HEX.info : UI_HEX.dim, ...(settings ? { weight: 'bold' } : {}), children: ['⚙'] })],
            }),
          ],
        }),
      ]
    : []
  // ⓘ (line.detail click) opens the table of every part's detail above the line (a press again closes it):
  // lit while it is open. Before ⚙, as small and dim.
  const tipOpen = perf && perf.tip ? perf.tip.open === true : false
  const tip = perf && perf.tip
    ? [
        Box({
          key: 'band-detail',
          children: [
            Button({
              key: 'band-detail-btn',
              plain: true,
              label: 'ⓘ',
              ...(tipOpen ? {} : { dimColor: true }),
              hover: { color: '#ffffff' },
              onPress: () => uiDetailToggle($),
              children: [Text({ color: tipOpen ? UI_HEX.info : UI_HEX.dim, ...(tipOpen ? { weight: 'bold' } : {}), children: ['ⓘ'] })],
            }),
          ],
        }),
      ]
    : []
  const toggle = perf
    ? [
        ...askChip,
        ...saverMark,
        ...compactKey,
        ...tip,
        ...gear,
        // The ⚡ only with line.perfbutton on (off by default since 2026-12-02: the Saver tab of ⚙ holds the setting).
        ...(perf.button ? [Button({
          key: 'band-perf',
          plain: true,
          label: mark.text,
          ...(mark.lit ? {} : { dimColor: true }),
          hover: { color: '#ffffff' },
          onPress: () => uiPerfPress($),
          children: [Text({ color: mark.lit ? UI_HEX.warn : UI_HEX.dim, ...(mark.bold ? { weight: 'bold' } : {}), children: [mark.text] })],
        })] : []),
      ]
    : []
  // The air between parts (cells): line.gap in the look (lineSpacing), 0 where separators set them apart.
  const lineAir = typeof line.air === 'number' ? line.air : lineGapOf(line)
  const segs = Box({ key: 'band-statusline-text', flexDirection: 'row', alignItems: 'center', flexGrow: 1, flexShrink: 1, ...(lineAir > 0 ? { gap: lineAir } : {}), children: line.map(lineSeg) })
  const foot = Box({ key: 'band-statusline', flexDirection: 'row', alignItems: 'center', gap: 'sm', children: [...(mascotEl ? [mascotEl] : []), segs, ...toggle, ...probeCards] })
  const panel = perf && perf.detailBlock ? [uiDetailBlock(Box, Text, Svg, perf.detailBlock)] : []
  // The table's agent rows and the status line under them are one empty row apart (TABLE_ROWS.lineGap; they touched).
  const tableGap = table && rows.some((r) => r.kind === 'agent') && content.length > 0 ? [Box({ key: 'band-table-gap', height: TABLE_ROWS.lineGap, flexShrink: 0 })] : []
  return Box({ key: 'band-with-line', flexDirection: 'column', ...(art || probeEl || (perf && perf.detailBlock) ? { gap: 'sm' } : {}), children: [...(content.length > 0 ? [frame({ key: 'band-body' }, content)] : []), ...tableGap, ...(probeEl ? [probeEl] : []), ...panel, foot] })
}

// The ⓘ table (line.detail click): a card in the settings panel's manner (rounded, a shade off the band, a
// faint border), left on the status line, one row per part: its name dim in a column, a small bar of the share used
// (the windows and the context; its tooltip says it all), and the detail. Rows are one band row each (DETAIL_ROWS).
function uiDetailBlock(Box, Text, Svg, d) {
  const labelCells = Math.max(0, ...d.rows.map((r) => [...String(r.label)].length)) + 2
  const pics = typeof Svg === 'function' && d.rows.some((r) => r.pic)
  const picCells = pics ? Math.max(...d.rows.map((r) => (r.pic ? Math.ceil(r.pic.width / SET_CELL_PX) : 0))) + 1 : 0
  const row = (r) =>
    Box({
      key: 'band-detail-row-' + r.id,
      flexDirection: 'row',
      alignItems: 'center',
      children: [
        Box({ key: 'band-detail-label-' + r.id, width: labelCells, flexShrink: 0, children: [Text({ dimColor: true, wrap: 'truncate-end', children: [String(r.label) || ' '] })] }),
        ...(pics ? [Box({ key: 'band-detail-pic-' + r.id, width: picCells, flexShrink: 0, children: r.pic ? [Svg({ source: r.pic.source, alt: r.pic.title, width: r.pic.width, height: r.pic.height, isInteractive: true })] : [] })] : []),
        Box({ key: 'band-detail-text-' + r.id, flexShrink: 1, minWidth: 0, children: [Text({ ...(r.tone ? { color: UI_HEX[r.tone] ?? UI_HEX.other } : {}), wrap: 'truncate-end', children: [r.text] })] }),
      ],
    })
  return Box({ key: 'band-detail-panel', flexDirection: 'column', alignSelf: 'flex-start', borderStyle: 'round', borderColor: SET_LOOK.cardBorder, backgroundColor: SET_LOOK.card, paddingX: 1, children: d.rows.map(row) })
}

// Whether the band is asking one of the plugin's questions now (it asks one at a time).
export function uiAsking() {
  return uiQuestion !== undefined
}

export function uiLilac() {
  return UI_LILAC
}

// One segment (hooks/ui-logic.mjs) as a Text in the band's colours; for the panes.
export function uiSegmentText($, e) {
  const { Text } = $.ui.resolve(e)
  const hex = uiStyleOf(e.surface) !== 'plain'
  const look = (tone) => (hex ? { color: UI_HEX[tone] ?? UI_HEX.other } : UI_TONES[tone] ?? {})
  return (s) => {
    const props = { ...look(s.tone), wrap: 'truncate-end', children: [s.t] }
    if (s.bold) props.weight = 'bold'
    return Text(props)
  }
}

// Lines of segments as one column of rows, in the band's colours; for the panes.
export function uiLinesTree($, e, lines) {
  const { Box } = $.ui.resolve(e)
  const text = uiSegmentText($, e)
  return Box({ flexDirection: 'column', children: lines.map((line) => Box({ flexDirection: 'row', children: line.map(text) })) })
}

// Whether the person has a status line of their own (settings.json `statusLine`). It most likely shows the
// context and the limits already, so the band leaves those out of it in the terminal (the Desktop app has no
// such line, and `/crew-ui full` shows everything).
async function uiHasStatusLine($) {
  const now = await nowMs($)
  if (now - uiStatusLine.at < 60_000) return uiStatusLine.has
  let has = false
  try {
    const value = await $.settings.read({ key: 'statusLine' })
    has = value !== undefined && value !== null && typeof value === 'object' && typeof value.command === 'string' && value.command !== ''
  } catch (err) {
    has = false
  }
  uiStatusLine = { at: now, has }
  return has
}

async function uiFacts($, saverOn) {
  const now = await nowMs($)
  const usage = await $.session.usage()
  const askAt = await compactAskAt($, usage)
  const guard = guardSummary()
  const stale = compactCtxStale(usage?.context?.tokens)
  return {
    tokens: stale ? undefined : usage?.context?.tokens,
    ctx: stale ? ctxStaleChip(usage?.context) : ctxChip(usage?.context, askAt, uiCtxHistory),
    five: windowChip(usage?.rateLimits, 'five_hour', now),
    week: windowChip(usage?.rateLimits, 'seven_day', now),
    guard: guard.loaded ? { on: guard.on, held: guard.held } : undefined,
    saver: saverOn,
  }
}

// The saver word's press: register.js steps its state and names the message; the toast and redraw are ours.
async function uiSaverPress($) {
  if (typeof uiSaverCycle !== 'function') return
  const key = uiSaverCycle()
  $.ui.toast(t(await resolveLang($), key), { timeoutMs: 6000 })
  $.ui.invalidate('ui.render')
}

const SAVER_ON_HEX = '#7ee8ff'
const SAVER_OFF_HEX = '#4b5262'

let uiSaverCycle // set by registerUi: steps the saver off -> on -> ultra -> off and returns the message key
let uiSaverSetter // set by registerUi: sets one level (off | saver | ultra), returns the message key or undefined
let uiSaverRead = () => false // set by registerUi: the saver now ('ultra', true or false)

// The parts of the status line a person hid (show.*), read from the settings as `surface` sees them (the Desktop:
// the settings panel's own values first).
async function uiShow($, surface) {
  const values = {}
  const sources = {}
  for (const p of SHOW_KEYS) {
    const st = await cfgState($, 'show.' + p, surface)
    values['show.' + p] = st.value
    sources[p] = st.source
  }
  uiShowSources = sources
  return showOf(values)
}

async function safeStoreSet($, key, value) {
  try {
    await $.store.set(key, value)
    return true
  } catch (err) {
    return false // kept for this session only
  }
}

// The settings with the values in force, by section, for `/crew-ui settings` (the text form; the Desktop's settings
// pane, hooks/src/settings-pane.js, reads the same keys itself). Reads settings, never anything slow: the theme reader
// is the one last read (perfReaderRefresh runs on presses and commands). A value an environment variable sets is
// locked: its choices still show it, with a short note.
// The values are the Desktop's: the pane's own value first, then the shared one. Each row carries where its value
// comes from (`src`: desktop | shared | default | env | project | session) and, for a Desktop value, the shared value
// it overrides (`shared`); a section holding a Desktop value says so in a line of its own (`scope`), and the Saver
// says that it applies to the whole session.
async function uiSettingsSections($, lang) {
  const L = (k) => t(lang, k)
  const ch = (value, label, on) => ({ value, label, on })
  const onOff = (on) => [ch('on', L('set_on'), on), ch('off', L('set_off'), !on)]
  const SRC = { saved: 'shared', default: 'default', env: 'env', project: 'project', desktop: 'desktop' }
  // A setting's source on the Desktop, and the shared value it overrides when it is the pane's own.
  const from = async (key, st) => (st.source === 'desktop' ? { src: 'desktop', shared: formatSetting(key, (await cfgState($, key)).value) } : { src: SRC[st.source] ?? st.source })
  const localFrom = async (storeKey, desk, shared, valid) => (desk !== undefined ? { src: 'desktop', shared } : { src: valid(await safeStoreGet($, storeKey)) ? 'shared' : 'default' })
  const onOffWord = (v) => (v ? 'on' : 'off')
  const isOnOff = (v) => v === 'on' || v === 'off'
  const D = 'desktop'
  const lock = (key, st) => (st.source === 'env' ? { locked: true, note: t(lang, 'set_locked', { name: envName(key), value: String(st.value) }) } : {})
  const s = uiSaverRead()
  const saverNow = s === 'ultra' ? 'ultra' : s ? 'saver' : 'off'
  // Saver: the saver level (it changes the session itself, the subagents' model and effort: one level for every
  // surface) and the performance scope. Which scopes exist comes from perfChoices (agents | off with no theme
  // reader); off is always offered (the question leaves it out while it is in force) and the filled chip is the
  // scope in force.
  const perf = await cfgState($, 'panel.perf', D)
  const { scopes } = perfChoices(perf.value, uiPerfReader)
  const inForce = perfInForce(perf.value, uiPerfReader)
  const saverItems = [
    { id: 'saver', label: '', src: 'session', choices: ['off', 'saver', 'ultra'].map((v) => ch(v, L('set_saver_' + v), v === saverNow)) },
    { id: 'perf', label: L('set_perf'), ...lock('panel.perf', perf), ...(await from('panel.perf', perf)), choices: ['off', 'agents', 'theme', 'all'].filter((v) => v === 'off' || v === inForce || scopes.includes(v)).map((v) => ch(v, L('set_perf_' + v), v === inForce)) },
  ]
  const tabs = [{ id: 'saver', label: L('set_saver'), items: saverItems, scope: L('set_saver_scope') }]
  // Cards: the card size (panel.density: five chips, no `where`, the row would pass the card's width) and the
  // pictures; the sample card is added where the band is drawn. style is in the text form only (/crew-ui style): on
  // an idle band it shows nothing (user, 2026-11-30).
  const density = await cfgState($, 'panel.density', D)
  const pictures = await cfgState($, 'panel.style', D)
  const cardItems = [
    { id: 'density', label: L('set_density'), ...lock('panel.density', density), ...(await from('panel.density', density)), choices: DENSITIES.map((v) => ch(v, L('set_density_' + v), v === density.value)) },
    // The card style (panel.style): cat cards or a table of text; the values stay cat | text.
    { id: 'pictures', label: L('set_pictures'), ...lock('panel.style', pictures), ...(await from('panel.style', pictures)), choices: ['cat', 'text'].map((v) => ch(v, L('set_pic_' + v), v === pictures.value)) },
    { id: 'style', label: L('set_style'), textOnly: true, ...(await localFrom(UI_STYLE_KEY, uiStyleDesk, uiStyle, (v) => UI_STYLES.includes(v))), choices: UI_STYLES.map((v) => ch(v, v, v === uiStyleOf(D))) },
  ]
  tabs.push({ id: 'cards', label: L('set_cards'), items: cardItems })
  // Line: the status line's look (line.look: eleven chips in two rows of one group; its hint says what the one in
  // force changes) and a row of three chips that each step to their next value on a press: the air between parts
  // (line.gap), the padding inside tinted and bordered parts (line.pad) and the detail (line.detail).
  const lineLookSt = await cfgState($, 'line.look', D)
  const shows = []
  for (const p of SHOW_PARTS) shows.push(await cfgState($, 'show.' + p, D))
  // A window's chip is filled only when it shows: show.limits off (kept from before) hides both windows.
  const limitsSt = await cfgState($, 'show.limits', D)
  const limitsOn = limitsSt.value !== 'off'
  const showChip = {}
  for (let i = 0; i < SHOW_PARTS.length; i++) {
    const p = SHOW_PARTS[i]
    const on = shows[i].value !== 'off' && (limitsOn || (p !== 'five' && p !== 'week'))
    showChip[p] = { ...ch(p, L('set_show_' + p), on), group: 'show', dot: on, ...lock('show.' + p, shows[i]), ...(await from('show.' + p, shows[i])) }
  }
  const lookChoices = LINE_LOOKS.map((v) => ch(v, L('set_look_' + v), v === lineLookSt.value))
  const lookHalf = Math.ceil(lookChoices.length / 2)
  const lookFrom = { ...lock('line.look', lineLookSt), ...(await from('line.look', lineLookSt)) }
  const lineOptSt = {}
  for (const k of ['gap', 'pad', 'detail', 'perfbutton']) lineOptSt[k] = await cfgState($, 'line.' + k, D)
  const lineSepSt = await cfgState($, 'line.sep', D)
  const lineOptChip = async (k, label) => ({ value: k, label, on: false, ...(await from('line.' + k, lineOptSt[k])) })
  const lineItems = [
    // In the text form only since the editor pane (2026-12-02): the band's Line tab holds the presets, the part and
    // its styles; the look, the separator and these options are the pane's.
    { id: 'look', group: 'look', label: L('set_lineview'), textOnly: true, ...lookFrom, choices: lookChoices.slice(0, lookHalf) },
    { id: 'look-more', group: 'look', label: '', textOnly: true, ...lookFrom, choices: lookChoices.slice(lookHalf) },
    {
      id: 'lineopt',
      label: L('set_popt_row'),
      textOnly: true,
      choices: [
        await lineOptChip('gap', t(lang, 'set_lineopt_gap', { v: L('set_gap_' + lineOptSt.gap.value) })),
        await lineOptChip('pad', t(lang, 'set_lineopt_pad', { v: String(lineOptSt.pad.value) })),
        await lineOptChip('detail', t(lang, 'set_lineopt_detail', { v: L('set_detail_' + lineOptSt.detail.value) })),
        // The ⚡ at the line's end (line.perfbutton, off by default): the setting itself is the Saver tab's.
        await lineOptChip('perfbutton', t(lang, 'set_lineopt_perfbutton', { v: L('set_' + lineOptSt.perfbutton.value) })),
        { value: 'sep', label: `sep ${lineSepSt.value}`, on: false, ...(await from('line.sep', lineSepSt)) },
      ],
    },
  ]
  // The band's own switches (the guard counter, the saver word at the line's end) sit in the Cards tab's last row.
  cardItems.push({ id: 'band', group: 'show', label: L('set_band_row'), toggle: true, choices: [showChip.guard, showChip.saver] })
  // Every part's style row and its options row (its shown switches, the picture options, its colour).
  const partName = (p) => (p === 'limits' ? L('set_part_limits') : L('set_show_' + p))
  const limSt = await cfgState($, 'line.limits', D)
  const limOpt = {}
  for (const k of UI_LIMIT_KEYS) limOpt[k] = await cfgState($, 'line.limits.' + k, D)
  const partSt = {}
  for (const p of Object.keys(PART_STYLES)) partSt[p] = await cfgState($, `line.part.${p}.style`, D)
  const ctxOpt = {}
  for (const k of UI_CTX_KEYS) ctxOpt[k] = await cfgState($, 'line.part.ctx.' + k, D)
  const tokSize = await cfgState($, 'line.part.tokens.size', D)
  const hueSt = {}
  const hueFrom = {}
  for (const p of EDIT_PARTS) {
    hueSt[p] = await cfgState($, PART_COLOR_KEY(p), D)
    hueFrom[p] = await from(PART_COLOR_KEY(p), hueSt[p])
  }
  const styleLabel = (p, v) => (p === 'limits' || p === 'ctx' || (p === 'tokens' && v !== 'text' && v !== 'compact') ? UI_PIC_LABEL[v] : p === 'tokens' ? (v === 'text' ? '12k' : '12k/1M') : v === 'icon' ? '⎇' : L('set_st_' + v))
  const optChip = async (key, st, label, dot) => ({ value: key, label, on: dot === true, ...(typeof dot === 'boolean' ? { dot } : {}), ...(await from(key, st)) })
  // One part's style row and option row: { style, opts }, with its shown switches first.
  const partRows = async (p) => {
    const list = p === 'limits' ? LIMIT_STYLES : PART_STYLES[p]
    const st = p === 'limits' ? limSt : partSt[p]
    const key = p === 'limits' ? 'line.limits' : `line.part.${p}.style`
    const style = { id: 'pstyle', group: p === 'limits' ? 'limits' : 'style-' + p, label: L('set_pstyle_row'), ...lock(key, st), ...(await from(key, st)), choices: list.map((v) => ch(v, styleLabel(p, v), v === st.value)) }
    const shown = p === 'limits' ? [showChip.five, showChip.week] : [{ ...showChip[p], label: L('set_shown') }]
    let extra = []
    if (p === 'limits') {
      extra = [
        { ...(await optChip('line.limits.size', limOpt.size, `${LIMIT_SIZE_PX[limOpt.size.value] ?? 20}px`)), value: 'size', group: 'limopt' },
        { ...(await optChip('line.limits.mode', limOpt.mode, L('set_lim_' + limOpt.mode.value))), value: 'mode', group: 'limopt' },
        { ...(await optChip('line.limits.numbers', limOpt.numbers, '%', limOpt.numbers.value === 'on')), value: 'numbers', group: 'limopt' },
        { ...(await optChip('line.limits.reset', limOpt.reset, L('set_lim_reset'), limOpt.reset.value === 'on')), value: 'reset', group: 'limopt' },
        { ...(await optChip('line.limits.pace', limOpt.pace, L('set_lim_pace'), limOpt.pace.value === 'on')), value: 'pace', group: 'limopt' },
      ]
    } else if (p === 'ctx') {
      extra = [
        { ...(await optChip('line.part.ctx.size', ctxOpt.size, `${LIMIT_SIZE_PX[ctxOpt.size.value] ?? 20}px`)), value: 'size', group: 'ctxopt' },
        { ...(await optChip('line.part.ctx.mode', ctxOpt.mode, L('set_lim_' + ctxOpt.mode.value))), value: 'mode', group: 'ctxopt' },
        { ...(await optChip('line.part.ctx.numbers', ctxOpt.numbers, '%', ctxOpt.numbers.value === 'on')), value: 'numbers', group: 'ctxopt' },
        { ...(await optChip('line.part.ctx.color', ctxOpt.color, L('set_opt_' + ctxOpt.color.value))), value: 'color', group: 'ctxopt' },
      ]
    } else if (p === 'tokens') extra = [{ ...(await optChip('line.part.tokens.size', tokSize, `${LIMIT_SIZE_PX[tokSize.value] ?? 20}px`)), value: 'size', group: 'tokopt' }]
    if (extra.length > 0) extra[0] = { ...extra[0], sep: true }
    const hueChip = { ...(await optChip(PART_COLOR_KEY(p), hueSt[p], L('set_hue'))), value: 'open', group: 'huemode', sep: true }
    const opts = { id: 'popt', label: L('set_popt_row'), choices: [...shown, ...extra, hueChip] }
    return { style, opts, list, st, shownChips: shown, extra }
  }
  const editor = {}
  for (const p of EDIT_PARTS) editor[p] = await partRows(p)
  // Line: the look, the spacing and every part's style and options, the values by name.
  const lineTab = [
    ...lineItems,
    // The text form: every part's style and options, the values by name.
    ...EDIT_PARTS.flatMap((p) => {
      const r = editor[p]
      const out = [{ ...r.style, id: 'pstyle-' + p, label: `${partName(p)} ${L('set_pstyle_row')}`, textOnly: true, choices: r.list.map((v) => ch(v, v, v === r.st.value)) }]
      out.push({ id: 'popt-' + p, label: `${partName(p)} ${L('set_popt_row')}`, textOnly: true, toggle: true, choices: [...r.shownChips.map((c) => ({ ...c, label: p === 'limits' ? c.label : partName(p) })), ...r.extra.map((c) => ({ ...c, label: `${c.value} ${c.label}${typeof c.dot === 'boolean' ? (c.dot ? ' on' : ' off') : ''}` })), { value: 'hue', label: `colour ${hueSt[p].value}`, on: false, ...hueFrom[p] }] })
      return out
    }),
  ]
  tabs.push({
    id: 'line',
    label: L('set_line_tab'),
    items: lineTab,
    // The other parts' style rows count for the card's width (so ✕ stays put when the part changes).
    // Every row of this section is the text form's: a Desktop value in any of them (or show.limits) says so.
    ...(limitsSt.source === 'desktop' || lineTab.some((it) => it.src === 'desktop' || (Array.isArray(it.choices) && it.choices.some((c) => c.src === 'desktop'))) ? { scope: L('set_desktop_override') } : {}),
  })
  // Messages: extras (what is added under the prompt and next to the spinner) and the message time above each message
  // the person sends (ui.time, hooks/src/message-time.js: Desktop only). words (calm spinner words) is in the text
  // form only (/crew-ui words).
  const timeSt = await cfgState($, 'ui.time', D)
  const messageItems = [
    { id: 'extras', label: L('set_extras'), ...(await localFrom(UI_EXTRAS_KEY, uiExtrasDesk, onOffWord(uiExtras), isOnOff)), choices: onOff(uiExtrasOf(D)) },
    { id: 'time', label: L('set_time'), ...lock('ui.time', timeSt), ...(await from('ui.time', timeSt)), choices: ['off', 'on', 'hover'].map((v) => ch(v, L(v === 'hover' ? 'set_time_hover' : 'set_' + v), v === timeSt.value)) },
    { id: 'words', label: L('set_words'), textOnly: true, ...(await localFrom(UI_WORDS_KEY, uiWordsDesk, onOffWord(uiWords), isOnOff)), choices: onOff(uiWordsOf(D)) },
  ]
  tabs.push({ id: 'messages', label: L('set_messages'), items: messageItems })
  // Mascot: two rows, so the tab (9 rows, 10 with its scope line) leaves the mascot room beside the status line on a
  // 12-row band while the card is open. Row 1: the Desktop mascot (mascot.on: off, working, always; set-mascot-<mode>)
  // and, a cell further on, its size (set-size-<px>, the chips' own group). Row 2: the terminal's mascot
  // (mascot.terminal, set-tmascot-<mode>): the terminal alone reads it, so the press saves the shared value
  // (desktopKey leaves it out) and the row says where it shows.
  const mascotOn = await cfgState($, 'mascot.on', D)
  const sizeSt = await cfgState($, 'mascot.size', D)
  const termSt = await cfgState($, 'mascot.terminal', D)
  const size = sizeSt.value
  const sizes = SET_SIZES.includes(size) ? [...SET_SIZES] : [...SET_SIZES, size].sort((a, b) => a - b)
  const modes = (st) => MASCOT_MODES.map((v) => ch(v, L('set_mmode_' + v), v === st.value))
  const mascotItems = [
    {
      id: 'mascot',
      label: L('set_mascot_desk'),
      ...(lock('mascot.on', mascotOn).locked ? lock('mascot.on', mascotOn) : lock('mascot.size', sizeSt)),
      ...(await from('mascot.on', mascotOn)),
      choices: [...modes(mascotOn).map((c) => ({ ...c, group: 'mascot' })), ...sizes.map((n, i) => ({ ...ch(String(n), String(n), n === size), group: 'size', ...(i === 0 ? { sep: true } : {}) }))],
    },
    { id: 'tmascot', label: L('set_mascot_term'), ...lock('mascot.terminal', termSt), ...(await from('mascot.terminal', termSt)), choices: modes(termSt) },
  ]
  tabs.push({ id: 'mascot', label: L('set_mascot'), items: mascotItems })
  // A tab whose panel rows hold a Desktop value of their own says so (the terminal keeps the shared one).
  for (const tab of tabs) {
    const own = setPanelItems(tab.items).some((it) => it.src === 'desktop' || (Array.isArray(it.choices) && it.choices.some((c) => c.src === 'desktop')))
    if (own && tab.scope === undefined) tab.scope = L('set_desktop_override')
  }
  return tabs
}

// ⚙ on the status line: opens the settings pane where it was left, or closes it when it is shown (the pane's tab ✕
// never reaches the mod, so ⚙ is one of the pane's ways out). The band redraws so ⚙ is lit while the pane is open.
async function uiGearPress($) {
  const r = await spToggle($)
  if (!r.ok) {
    try {
      $.ui.toast(t(await resolveLang($), 'le_open_fail', { reason: r.reason }), { timeoutMs: 6000 })
    } catch (err) {
      // A courtesy: /crew-ui settings still prints every value.
    }
  }
  uiTouchNow($)
}

// ⓘ: opens the table of every part's detail above the line, or closes it. Opening it while a question holds the band
// does nothing (the question needs the room).
function uiDetailToggle($) {
  if (uiDetailOpen) uiDetailOpen = false
  else if (uiQuestion === undefined) uiDetailOpen = true
  uiTouchNow($)
}

// The onPress of a choice: the press is recorded at once (uiSettingsPressLast), the save runs, and whatever
// happens is kept for `/crew-ui why` and the note line; nothing is swallowed silently.
function uiSettingsChoicePress($, item, value) {
  uiSettingsPressLast = { item, value, result: 'pending', source: '', error: '' }
  return uiSettingsPress($, item, value).catch((err) => {
    uiSettingsPressLast = { item, value, result: 'threw', source: '', error: err && err.name ? err.name : 'error' }
    uiSettingsNote = t('en', 'set_failed', { error: uiSettingsPressLast.error })
    uiTouchNow($)
  })
}

// A press on one of the panel's choices: the value is saved as its command saves it and the band redraws. A
// value an environment variable sets is not written (it would change nothing): the note line says which one wins.
// Every outcome lands in uiSettingsPressLast: saved | unchanged | env | store | session | invalid | threw.
async function uiSettingsPress($, item, value) {
  const rec = { item, value, result: 'unchanged', source: '', error: '' }
  uiSettingsPressLast = rec
  uiSettingsNote = undefined
  let lang = 'en'
  try {
    lang = await resolveLang($)
  } catch (err) {
    lang = 'en'
  }
  const note = (text) => {
    uiSettingsNote = text
  }
  const envWins = (key, st) => {
    rec.result = 'env'
    rec.source = `env ${envName(key)}=${String(st.value)}`
    note(t(lang, 'set_env', { name: envName(key), value: String(st.value) }))
  }
  // The panel is the Desktop's: what it saves is the Desktop's own copy (cfg_<key>_desktop, crew_ui_<name>_desktop),
  // never the shared value the terminal reads. The saver alone is one level for the whole session.
  const D = 'desktop'
  // One press is one undo step: the raw Desktop copy of each key before its first write in this press.
  const batch = []
  const remember = async (key) => {
    if (!batch.some((b) => b.key === key)) batch.push({ key, before: await cfgDeskRaw($, key) })
  }
  const cfg = async (key, text) => {
    const st = await cfgState($, key, D)
    if (st.source === 'env') {
      envWins(key, st)
      return { ok: false }
    }
    await remember(key)
    rec.key = 'cfg_' + key.replace(/\./g, '_') + (desktopKey(key) ? UI_DESK : '') // mascot.terminal: the shared value
    const r = await cfgSet($, key, text, D)
    if (!r.ok) {
      rec.result = r.error === 'invalid' ? 'invalid' : 'store'
      rec.error = r.error
      note(r.error === 'invalid' ? t(lang, 'set_failed', { error: `${key} ${text}` }) : t(lang, 'set_store'))
      return r
    }
    rec.result = 'saved'
    rec.source = r.source
    if (r.source === 'env') envWins(key, r)
    return r
  }
  const local = async (storeKey, text) => {
    rec.source = 'desktop'
    rec.key = storeKey
    if (await safeStoreSet($, storeKey, text)) rec.result = 'saved'
    else {
      rec.result = 'session'
      note(t(lang, 'set_session_only'))
    }
  }
  try {
    if (item === 'saver') {
      const key = typeof uiSaverSetter === 'function' ? uiSaverSetter(value) : undefined
      rec.result = key ? 'saved' : 'unchanged'
      rec.source = 'session'
      if (key) $.ui.toast(t(lang, key), { timeoutMs: 6000 })
    } else if (item === 'perf') {
      const st = await cfgState($, 'panel.perf', D)
      if (st.source === 'env') envWins('panel.perf', st)
      else {
        rec.key = 'cfg_panel_perf' + UI_DESK
        const r = await uiPerfSet($, value, D) // its own toast when it changed
        rec.result = r.changed ? 'saved' : 'store'
        rec.source = r.changed ? (await cfgState($, 'panel.perf', D)).source : ''
        if (!r.changed) note(r.text)
      }
    } else if (item === 'style' && UI_STYLES.includes(value)) {
      uiStyleDesk = value
      await local(UI_STYLE_KEY + UI_DESK, value)
    } else if (item === 'words') {
      uiWordsDesk = value === 'on'
      await local(UI_WORDS_KEY + UI_DESK, uiWordsDesk ? 'on' : 'off')
    } else if (item === 'extras') {
      uiExtrasDesk = value === 'on'
      await local(UI_EXTRAS_KEY + UI_DESK, uiExtrasDesk ? 'on' : 'off')
    } else if (item === 'pictures') {
      await cfg('panel.style', value)
    } else if (item === 'hue' && typeof value === 'string' && /^[a-z]+:/.test(value) && EDIT_PARTS.includes(value.split(':')[0])) {
      // A part's colour: the part is in the value (the pane's part page), auto or a palette name or a #rrggbb.
      const [part, hue] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)]
      if (hue === 'auto' || PART_COLOR_NAMES.includes(hue) || /^#[0-9a-f]{6}$/.test(hue)) await cfg(PART_COLOR_KEY(part), hue)
      else rec.result = 'invalid'
    } else if (item === 'density' && DENSITIES.includes(value)) {
      await cfg('panel.density', value)
    } else if (item === 'showset' && /^[a-z]+:(on|off)$/.test(String(value)) && (SHOW_PARTS.includes(String(value).split(':')[0]) || String(value).startsWith('limits:'))) {
      // Show or hide one part (a Show / Hide pair: the value is said, never stepped). The limits are both windows: shown
      // again with both windows on when both were off; hidden by show.limits off (each window keeps its own switch).
      const [part, want] = String(value).split(':')
      if (part === 'limits') {
        if (want === 'on') {
          const five = (await cfgGet($, 'show.five', D)) !== 'off'
          const week = (await cfgGet($, 'show.week', D)) !== 'off'
          await cfg('show.limits', 'on')
          if (!five && !week) {
            await cfg('show.five', 'on')
            await cfg('show.week', 'on')
          }
        } else await cfg('show.limits', 'off')
      } else await cfg('show.' + part, want)
    } else if (item === 'windows' && ['both', 'five', 'week'].includes(value)) {
      // The windows the limits show (show.five, show.week), and the limits shown.
      await cfg('show.five', value === 'week' ? 'off' : 'on')
      await cfg('show.week', value === 'five' ? 'off' : 'on')
      if ((await cfgGet($, 'show.limits', D)) === 'off') await cfg('show.limits', 'on')
    } else if (item === 'statusline' && (value === 'on' || value === 'off')) {
      await cfg('ui.statusline', value)
    } else if (item === 'thr' && /^(warn|crit)=\d+$/.test(String(value))) {
      // A threshold of the limits' level colours: red must stay above amber (checkSettings says the same).
      const [which, n] = String(value).split('=')
      const warn = which === 'warn' ? Number(n) : Number(await cfgGet($, 'line.limits.warn', D))
      const crit = which === 'crit' ? Number(n) : Number(await cfgGet($, 'line.limits.crit', D))
      if (crit <= warn) {
        rec.result = 'invalid'
        note(t(lang, 'st_thr_bad'))
      } else await cfg('line.limits.' + which, n)
    } else if (item === 'mascotdir') {
      // The mascot's drawings: a folder, or empty for the ones that ship with the plugin.
      const text = String(value ?? '').trim()
      const r = await cfg('mascot.dir', text === '' ? 'bundled' : text)
      if (r.ok) await uiMascotReload($)
    } else if (item === 'tmsize' && TM_SIZES.includes(value)) {
      await cfg('mascot.terminal.size', value) // the terminal's own: the shared value
    } else if (item === 'tmlook' && TM_LOOKS.includes(value)) {
      await cfg('mascot.terminal.look', value)
    } else if (item === 'look' && LINE_LOOKS.includes(value)) {
      await cfg('line.look', value)
    } else if (item === 'limits' && LIMIT_STYLES.includes(value)) {
      await cfg('line.limits', value)
    } else if (typeof item === 'string' && item.startsWith('style-') && PART_STYLES[item.slice(6)]?.includes(value)) {
      await cfg(`line.part.${item.slice(6)}.style`, value)
    } else if (item === 'mascot') {
      const r = await cfg('mascot.on', value)
      if (r.ok) uiMascotSwitch($, await cfgGet($, 'mascot.on', 'desktop'))
    } else if (item === 'size') {
      const r = await cfg('mascot.size', value)
      if (r.ok) await uiMascotReload($)
    } else if (item === 'tmascot' && TM_MODES.includes(value)) {
      // The terminal's mascot: the shared value (the terminal reads it at its next drawing).
      await cfg('mascot.terminal', value)
    } else if (item === 'time') {
      const r = await cfg('ui.time', value)
      if (r.ok) await mtModeRefresh($)
    } else if (item === 'pane') {
      // The settings pane's own close (its native close control).
      rec.source = 'panel'
      await spClose($)
      rec.result = 'closed'
    } else if (item === 'preset' && presetValues(value)) {
      // Every look key of the preset, every part colour back to auto: one undo step.
      for (const [key, v] of Object.entries(presetValues(value))) await cfg(key, Array.isArray(v) ? v.join(',') : String(v))
      spNote(t(lang, 'le_did_preset', { name: t(lang, 'preset_' + value) }))
    } else if (item === 'reset' && resetKeys(value).length > 0) {
      // A reset drops the Desktop's own copies (the path /crew-ui settings reset takes): the Desktop then follows the
      // shared value, the default when none was saved. One undo step; a key an environment variable sets stays.
      for (const key of resetKeys(value)) {
        const before = await cfgDeskRaw($, key)
        if (before === undefined) continue
        await remember(key)
        await cfgDeskRestore($, key, undefined)
      }
      rec.result = batch.length > 0 ? 'saved' : 'unchanged'
      rec.source = 'default'
      spNote(t(lang, 'le_did_reset', { what: spScopeName(lang, value) }))
    } else if (item === 'undo') {
      const last = uiUndo.pop()
      if (last) for (const b of [...last].reverse()) await cfgDeskRestore($, b.key, b.before)
      rec.result = last ? 'undone' : 'unchanged'
      rec.source = 'panel'
      spNote(t(lang, last ? 'le_did_undo' : 'le_nothing_undo'))
    } else if (item === 'order' && /^[a-z]+:(up|down)$/.test(String(value)) && EDIT_PARTS.includes(String(value).split(':')[0])) {
      const [part, dir] = String(value).split(':')
      await cfg('line.order', moveOrder(await cfgGet($, 'line.order', D), part, dir).join(','))
    } else if (item === 'sep' && LINE_SEPS.includes(value)) {
      await cfg('line.sep', value)
    } else if (item === 'opt' && typeof value === 'string' && /^line\.[a-z.]+=[a-z0-9]+$/.test(value)) {
      // The pane's option rows: one value of a step list (line.limits.*, line.part.ctx.*, line.part.tokens.size, line.gap,
      // line.pad, line.detail, line.perfbutton).
      const [key, v] = value.split('=')
      const m = /^line\.(limits|part\.ctx|part\.tokens)\.([a-z]+)$/.exec(key)
      const steps = m ? OPTION_STEPS[m[1].replace('part.', '')]?.[m[2]] : UI_LINE_STEPS[key.slice(5)]
      if (Array.isArray(steps) && steps.map(String).includes(v)) await cfg(key, v)
      else rec.result = 'invalid'
    } else if (item === 'hex' && typeof value === 'string' && EDIT_PARTS.includes(value.split(':')[0])) {
      // A part's colour typed as #rrggbb (the part is in the value: part:text).
      const part = value.slice(0, value.indexOf(':'))
      const v = normalizeHex(value.slice(value.indexOf(':') + 1))
      if (v) {
        spNote(undefined, false)
        await cfg(PART_COLOR_KEY(part), v)
      } else {
        spNote(t(lang, 'le_hex_bad'), true)
        rec.result = 'invalid'
      }
    } else {
      rec.result = 'invalid'
    }
  } catch (err) {
    rec.result = 'threw'
    rec.error = err && err.name ? err.name : 'error'
    note(t(lang, 'set_failed', { error: rec.error }))
  }
  // Undo is the status line's: only its keys (line.*, the parts' show.*) make a step; the Cards, Messages and Mascot tabs'
  // presses (card size, pictures, the mascot, the message time) have side effects a raw restore would skip.
  const lineBatch = batch.filter((b) => b.key.startsWith('line.') || LINE_SHOW_KEYS.includes(b.key))
  if (lineBatch.length > 0 && item !== 'undo') uiUndo.push(lineBatch)
  // The branch's state style needs a `git status` read: done now when a press leaves it chosen (else at the next turn).
  if (item === 'style-branch' || item === 'preset' || item === 'reset' || item === 'undo') {
    try {
      if ((await cfgGet($, 'line.part.branch.style', D)) === 'state') await uiRefreshPlace($)
    } catch (err) {
      // Read at the next turn.
    }
  }
  // What did not save is said in the pane's note line too.
  if (uiSettingsNote) spNote(uiSettingsNote)
  try {
    // No redraw of its own: uiTouchNow below is the press's one.
    await spRefresh($, false, false)
  } catch (err) {
    // The pane redraws at its next refresh.
  }
  if (uiSettingsNote) {
    try {
      $.ui.toast(uiSettingsNote, { timeoutMs: 6000 })
    } catch (err) {
      // A courtesy: the note line says it too.
    }
  }
  uiTouchNow($)
}

// `/crew-ui why`'s line for the status line as last drawn (Desktop): the parts it held, the show.* values it was
// drawn with, each with where it came from (desktop panel, shared, default, env, project), and when.
function uiLineLastText() {
  const l = uiLineLast
  if (!l) return 'not drawn yet in this session (Desktop with ui.statusline on)'
  const vals = SHOW_KEYS.map((p) => {
    const src = l.sources[p]
    return `${p}=${l.show[p] === false ? 'off' : 'on'}(${setSourceName(src === 'saved' ? 'shared' : src)})`
  }).join(' ')
  const pad = (n) => String(n).padStart(2, '0')
  let clock = '?'
  try {
    const d = new Date(l.at)
    if (Number.isFinite(d.getTime())) clock = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  } catch (err) {
    clock = '?'
  }
  return `drawn parts [${l.parts.join(', ')}] ; look ${l.look ?? 'color'} ; limits ${l.limits ?? 'text'} ; show values ${vals} ; last drawn at ${clock}`
}

// `/crew-ui why`'s line for the panel's last press.
function uiSettingsPressText() {
  const p = uiSettingsPressLast
  if (!p) return 'none yet'
  const what = `${p.item} ${p.value}`
  const src = p.source === 'saved' ? 'shared' : p.source || 'shared'
  if (p.result === 'saved') return `${what} -> saved ok${p.key ? ' to ' + p.key : ''} (source ${setSourceName(src)})`
  if (p.result === 'env') return `${what} -> not saved: the environment wins (${p.source})`
  if (p.result === 'store') return `${what} -> failed: the plugin store is not available`
  if (p.result === 'session') return `${what} -> this session only: the plugin store is not available`
  if (p.result === 'threw') return `${what} -> failed: ${p.error}`
  return `${what} -> ${p.result}`
}

// /crew-ui why: one fact per line on why the band and the mascot are (not) drawn. Reads only; any fact that cannot
// be read says so on its own line.
async function uiWhyText($, choice) {
  const lines = ['crew-ui why:']
  const fact = async (label, read) => {
    try {
      lines.push(`${label}: ${await read()}`)
    } catch (err) {
      lines.push(`${label}: could not be read (${err && err.name ? err.name : 'error'})`)
    }
  }
  await fact('version', async () => {
    const v = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)).version
    return typeof v === 'string' && v !== '' ? v : 'unknown'
  })
  await fact('surfaces', async () => {
    const s = await $.session.surfaces()
    return Array.isArray(s) && s.length > 0 ? s.join(', ') : 'none'
  })
  lines.push(`band: ${uiOn ? 'on' : 'off'} (${choice.source})`)
  await fact('perf', async () => {
    const st = await cfgState($, 'panel.perf', 'desktop') // as the Desktop reads it (the status line's toggle, perf-mode.json)
    await perfReaderRefresh($)
    const note = !uiPerfReader && (st.value === 'theme' || st.value === 'all') ? `; ${t('en', 'perf_theme_none').replace(/^N/, 'n')}` : ''
    return `scope ${st.value} (${st.source}), in force ${perfInForce(st.value, uiPerfReader)}, theme reader: ${uiPerfReader ? 'yes' : 'no'}${note}`
  })
  await fact('clock', async () => {
    let v
    let threw = false
    try {
      v = await $.clock.now()
    } catch (err) {
      threw = true
    }
    if (threw) return 'the read failed: using the fallback'
    const ok = typeof v === 'number' && Number.isFinite(v)
    return ok ? `${v} (typeof number, finite)` : `${String(v)}: using the fallback (typeof ${typeof v}, not a finite number)`
  })
  lines.push(`panel press: ${uiSettingsPressText()}`)
  lines.push(`pane close: ${paneCloseText()}`)
  lines.push(`band budget: ${bandBudgetText(uiBandBudget)}`)
  lines.push(`status line: ${uiLineLastText()}`)
  // The part switches' values as a Desktop drawing reads them now, each with its source (the terminal reads the shared ones).
  await fact('parts on the Desktop', async () => {
    const out = []
    for (const p of SHOW_KEYS) {
      const st = await cfgState($, 'show.' + p, 'desktop')
      out.push(`${p}=${st.value} (${setSourceName(st.source === 'saved' ? 'shared' : st.source)})`)
    }
    return out.join(', ')
  })
  await fact('mascot.on', async () => String(await cfgGet($, 'mascot.on', 'desktop')))
  await fact('mascot folder', async () => {
    const { raw, dir, size } = await uiMascotWhere($)
    let real = 'missing'
    if (dir !== undefined) {
      try {
        const st = await $.fs.stat(dir, { resolve: true })
        real = st && st.kind === 'dir' && typeof st.realPath === 'string' ? st.realPath : 'not a folder'
      } catch (err) {
        real = 'missing'
      }
    }
    return `${String(raw)} -> ${dir ?? 'no usable path'} (${real}); size ${size}`
  })
  const states = [...uiMascotFiles.states.keys()]
  lines.push(uiMascotFiles.key === '' ? 'mascot files: not read yet (read at a main turn start with mascot.on, or between turns with always)' : `mascot files: ${uiMascotFiles.found} found, ${states.length} usable${states.length > 0 ? ' (' + states.join(', ') + ')' : ''}`)
  lines.push(uiMascotTurn ? `main turn: running, state ${uiMascotTurn.state ?? 'not picked yet'}` : `main turn: ${uiMascotLive ? 'running, mascot dropped at its start' : 'none running'}`)
  lines.push(`mascot last decision: ${uiMascotWhy}`)
  if (uiMascotLastTurn !== '') lines.push(`mascot in the last turn with mascot.on: ${uiMascotLastTurn}`)
  await fact('probe', async () => {
    const p = uiProbe
    if (p === undefined || !(Number.isFinite(p.until) && (await nowMs($)) < p.until)) return 'off'
    const cards = p.line === false && uiProbeWhy === '' ? '; cards 1-2 left out: no status line drawn (Desktop, ui.statusline on)' : ''
    return `on until ${uiProbeClock(p.until)}${uiProbeWhy !== '' ? ` (last drawing left it out: ${uiProbeWhy})` : ''}${cards}\nprobe shows (round 3): ${UI_PROBE_LIST}`
  })
  // P5: ids only. The newest prompt row's uuid and the last requestId a UserMessage drawing carried, first 8 chars.
  const short = (list) => (list.length > 0 ? String(list[list.length - 1]).slice(0, 8) : '-')
  lines.push(`message id: ${messageIdMatch(uiIds.uuids, uiIds.requests)} (last prompt uuid ${short(uiIds.uuids)}, last UserMessage requestId ${short(uiIds.requests)})`)
  await fact('message time', async () => (await mtWhy($)).replace(/^message time: /, ''))
  return lines.join('\n')
}

// The cells the controls at the status line's right end take (saver word, ⚙, the compact key, their gaps), and the
// ⚡ with its gap when line.perfbutton is on (it was in the 26 reserved before 2026-12-02).
const UI_LINE_RESERVE = 22
const UI_PERF_CELLS = 4
// line.limits and its options, as statusLineSegments takes them (the tooltip's words in the person's language).
const UI_LIMIT_KEYS = ['size', 'windows', 'color', 'cap', 'pace', 'numbers', 'reset', 'mode', 'warn', 'crit']
const UI_CTX_KEYS = ['size', 'numbers', 'color', 'mode']
// The values the settings pane's option rows may write to the whole line's keys (line.gap, line.pad, line.detail, line.perfbutton).
const UI_LINE_STEPS = { gap: [...LINE_GAPS], pad: LINE_PADS.map(String), detail: [...LINE_DETAILS], perfbutton: ['off', 'on'] }
// The style chips of a picture (the limits, the context, the tokens' bars): a small glyph each, the same in every
// language (the hint names the style).
const UI_PIC_LABEL = { text: 'Aa', ring: '◯', 'ring-text': '◯%', bar: '▬', pillbar: '━', blocks: '▮▯', battery: '▭', dots: '•••', pace: '▬|', gauge: '◠', hairlines: '═', number: '%' }
async function uiLimitOpts($, surface) {
  const o = { style: await cfgGet($, 'line.limits', surface) }
  for (const k of UI_LIMIT_KEYS) o[k] = await cfgGet($, 'line.limits.' + k, surface)
  if (o.style === 'text') return o
  let lang = 'en'
  try {
    lang = await resolveLang($)
  } catch (err) {
    lang = 'en'
  }
  o.words = { used: t(lang, 'lim_used'), left: t(lang, 'lim_left'), resets: t(lang, 'lim_resets'), none: t(lang, 'lim_none') }
  return o
}

// The cells ⓘ takes at the line's end (the button and its gap).
const UI_TIP_CELLS = 3
// The words of the detail (hover and the ⓘ table) in the person's language.
const uiDetailWords = (lang) => Object.fromEntries(Object.keys(DETAIL_WORDS).map((k) => [k, k === 'none' ? t(lang, 'lim_none') : t(lang, 'det_' + k)]))
// Each part's own style and options, the spacing and the detail, as statusLineSegments takes them (line.part.*,
// line.gap, line.pad, line.detail), the Desktop panel's own values first.
async function uiLineOpts($, surface) {
  const parts = {}
  for (const p of Object.keys(PART_STYLES)) parts[p] = { style: await cfgGet($, `line.part.${p}.style`, surface) }
  for (const k of ['size', 'numbers', 'color', 'mode']) parts.ctx[k] = await cfgGet($, 'line.part.ctx.' + k, surface)
  parts.tokens.size = await cfgGet($, 'line.part.tokens.size', surface)
  // Each part's own colour (line.part.<part>.hue; the limits have no style key of their own here).
  for (const p of EDIT_PARTS) parts[p] = { ...(parts[p] ?? {}), hue: await cfgGet($, PART_COLOR_KEY(p), surface) }
  let lang = 'en'
  try {
    lang = await resolveLang($)
  } catch (err) {
    lang = 'en'
  }
  return { parts, gap: await cfgGet($, 'line.gap', surface), pad: await cfgGet($, 'line.pad', surface), sep: await cfgGet($, 'line.sep', surface), detail: await cfgGet($, 'line.detail', surface), words: uiDetailWords(lang), lang }
}
// The ⓘ table's rows (lineDetailRows) with a small bar of the share used where there is one: the windows at the
// limits' levels (line.limits.warn and .crit), the context at its own; the bar's tooltip is the row's text.
function uiDetailRows(info, show, words, now, limits) {
  return lineDetailRows(info, show, words, now).map((r) => {
    if (typeof r.pct !== 'number') return r
    const ctx = r.id === 'ctx'
    const d = limitDraw('bar', ctx ? { label: 'ctx', percent: r.pct } : r.win, { size: 'small', numbers: 'off', label: r.label, title: `${r.label}: ${r.text}`, warn: ctx ? 70 : limits?.warn, crit: ctx ? 90 : limits?.crit })
    return { ...r, pic: { source: d.svg.source, width: d.svg.width, height: d.svg.height, title: d.title } }
  })
}

export function registerUi(on, saverOn, saverCycle, saverSet) {
  uiSaverCycle = saverCycle
  uiSaverSetter = saverSet
  uiSaverRead = saverOn
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    let tick = false // whether this drawing shows a running agent's card (the seconds tick while one does)
    try {
      if (!uiOn || e.props?.hasSurvey === true) return next(e)
      // The look: the Desktop panel's own style on the Desktop when it saved one, else the shared one.
      const bandStyle = uiStyleOf(e.surface)
      const question = uiQuestion
      const demo = uiDemo ? demoContent(await nowMs($)) : undefined
      const facts = demo ? demo.facts : await uiFacts($, saverOn())
      if (!demo) facts.compactKey = facts.ctx?.past === true && question === undefined && compactKeyDue(facts.tokens)
      const columns = typeof e.props?.bodyColumns === 'number' ? e.props.bodyColumns : 100
      // The room the engine gives the band, less the frame (boxed: two rows) and a question (the strip and its
      // buttons, or the Desktop card): the question's rows are taken first, measured from what it draws.
      const rows = typeof e.props?.maxRows === 'number' ? e.props.maxRows : UI_DEFAULT_ROWS
      if (!demo && !uiFull && e.surface === 'terminal' && (await uiHasStatusLine($))) {
        // The compact key was decided above from the context; only the figures the status line has are left out.
        facts.ctx = undefined
        facts.five = undefined
        facts.week = undefined
      }
      // On the Desktop app the band ends with the status line (ui.statusline): it takes the context and the
      // windows, so the status row leaves them out instead of showing them twice.
      let line
      let lineLook = 'color'
      let lineLimits // line.limits and its options (uiLimitOpts), on the Desktop
      let lineH = 1 // the band rows the status line takes (lineRowsOf)
      let lineInfo // what the line was built from, and its words (the ⓘ table reads them)
      let lineOpt
      let perf
      // The parts a person hid (show.*, the settings panel): text only, everything behind them keeps working.
      const show = await uiShow($, e.surface)
      if (e.surface === 'desktop' && (await cfgGet($, 'ui.statusline')) === 'on') {
        perf = { scope: perfInForce(await cfgGet($, 'panel.perf', e.surface), uiPerfReader), button: (await cfgGet($, 'line.perfbutton', e.surface)) === 'on', paneOpen: await spIsOpen($) }
        const info = { folder: uiPlace.folder, branch: uiPlace.branch, path: uiPlace.path, ...(uiPlace.git ? { git: uiPlace.git } : {}), five: facts.five, week: facts.week, ctx: facts.ctx, tokens: facts.tokens, model: uiMain.model ?? uiPlace.model, effort: uiMain.effort }
        uiLinePreview = { info, show, now: await nowMs($) }
        // The line's look and part order (line.look, line.order): the Desktop panel's own values first.
        lineLook = await cfgGet($, 'line.look', e.surface)
        lineLimits = await uiLimitOpts($, e.surface)
        // Each part's own style, the spacing and the detail (line.part.*, line.gap, line.pad, line.detail).
        lineOpt = await uiLineOpts($, e.surface)
        const tipOn = lineOpt.detail === 'click'
        const sig = JSON.stringify([lineLook, lineLimits?.style, lineLimits?.size, lineLimits?.numbers, lineLimits?.reset, lineLimits?.mode, lineLimits?.windows, lineOpt.parts])
        if (sig !== uiLineSig) {
          uiLineSig = sig
          uiLineWide = {}
        }
        // The cells the line may take: the band's width less the controls at its right end (the saver word, ⓘ, ⚙,
        // ⚡, the compact key) and the gaps between them, generously; a look past it gives parts up (LINE_DROP).
        line = statusLineSegments(info, show, { look: lineLook, order: await cfgGet($, 'line.order', e.surface), limits: lineLimits, parts: lineOpt.parts, gap: lineOpt.gap, pad: lineOpt.pad, sep: lineOpt.sep, words: lineOpt.words, minCells: uiLineWide, room: columns - UI_LINE_RESERVE - (perf.button ? UI_PERF_CELLS : 0) - (tipOn ? UI_TIP_CELLS : 0) })
        // The widest each picture was drawn in this turn: it never narrows again before the next main turn.
        for (const sg of line) if (sg.limit && typeof sg.part === 'string') uiLineWide[sg.part] = Math.max(uiLineWide[sg.part] ?? 0, sg.limit.cells)
        // A line emptied by the switches alone (or with the settings pane open) stays, with its ⚙, so they can be undone.
        if (line.length === 0 && (perf.paneOpen || statusLineSegments(info).length > 0)) line = [{ t: ' ', tone: 'dim' }]
        line.air = lineSpacing(lineLook, lineOpt.gap, lineOpt.sep).gap
        lineH = lineRowsOf(line)
        lineInfo = info
        perf.tip = tipOn ? { open: uiDetailOpen } : undefined
        if (!tipOn) uiDetailOpen = false
        facts.ctx = undefined
        facts.five = undefined
        facts.week = undefined
      }
      // The sparkline of blocks is large outside the terminal (Desktop): there the context is the figures only.
      if (e.surface !== 'terminal' && facts.ctx?.spark) facts.ctx = { ...facts.ctx, spark: '' }
      const agents = demo ? demo.agents : await rowBandRows($)
      // Past agents.warn running at once, say so: attention, not tokens, is what runs out first.
      const warnAt = await cfgGet($, 'agents.warn')
      facts.busy = Array.isArray(agents) && agents.length > warnAt ? agents.length : undefined
      // No compact key while a subagent is on the band or runs (pending, running, or waiting: the band draws all
      // three, the running count alone missed the last): pressing it could only say "wait"; it comes back after.
      if (!demo && facts.compactKey && ((Array.isArray(agents) && agents.length > 0) || (await runningAgents($)) > 0)) facts.compactKey = false
      // With the Desktop status line the key sits at its end, beside the performance toggle, not in the frame.
      // The saver too: a short word at the line's end instead of a row of its own above it (user, 2026-11-16).
      if (perf && line && line.length > 0) {
        perf.compact = facts.compactKey === true
        facts.compactKey = false
        perf.saver = show.saver ? facts.saver || 'off' : undefined
        facts.saver = undefined
      }
      // A question with a chip form is the chip at the status line's end there, not a card in the band; `shownQ`
      // is the question the band itself draws (as a strip or a card).
      let shownQ = question
      if (perf && line && line.length > 0 && question && question.look && question.look.chip) {
        perf.ask = question
        shownQ = undefined
      }
      const qRows = shownQ ? questionRows(shownQ, e.surface !== 'terminal', columns - (bandStyle === 'boxed' ? 4 : 0)) : 0
      if (uiDetailOpen && question !== undefined) uiDetailOpen = false
      // The ⓘ table, above the line: its rows are taken before the cards'.
      if (uiDetailOpen && perf && perf.tip && line && line.length > 0 && lineInfo) {
        const lang = lineOpt.lang
        const bodyAnyway = (Array.isArray(agents) && agents.length > 0) || statusSegments(uiFull || demo ? facts : quietFacts(facts), e.surface === 'terminal', show).length > 0
        const room = rows - lineH - (bodyAnyway ? 1 + (bandStyle === 'boxed' ? 2 : 0) : 0)
        const all = uiDetailRows(lineInfo, show, lineOpt.words, await nowMs($), lineLimits)
        const laid = detailLayout(all.length > 0 ? all : [{ id: 'none', label: '', text: t(lang, 'det_none') }], Math.max(1, room))
        if (laid.rows.length > 0) perf.detailBlock = { rows: laid.rows, height: laid.height }
      }
      const sRows = perf && perf.detailBlock ? perf.detailBlock.height : 0
      const maxLines = Math.max(1, Math.min(UI_MAX_LINES, rows - (bandStyle === 'boxed' ? 2 : 0) - qRows - sRows))
      // Cards sit two or three to a row outside the terminal, so more agents fit than lines of text would.
      const panel = await cfgGet($, 'panel.style', e.surface)
      const cardsDrawn = e.surface !== 'terminal' && panel !== 'text' && typeof $.ui.resolve(e).Svg === 'function'
      // The Desktop table (panel.style text): its columns (or two lines an agent) from the band's width alone
      // (tableFit), decided before the rows are cut, and one empty row between it and the status line.
      const tableDrawn = e.surface === 'desktop' && !cardsDrawn
      let tableFitted
      if (tableDrawn && Array.isArray(agents) && agents.length > 0) {
        const clickTable = !demo && (await cfgGet($, 'panel.click')) === 'on'
        const label = clickTable ? '▸ ' + t(avBandView().lang, 'band_open_hint') : ''
        tableFitted = tableFit(agentTableWidths(agents), columns - (bandStyle === 'boxed' ? 4 : 0), label)
      }
      const tableGapRows = tableFitted && line && line.length > 0 ? TABLE_ROWS.lineGap : 0
      const lines = line && line.length > 0 ? Math.max(1, maxLines - lineH - tableGapRows) : maxLines
      const statusFacts = uiFull || demo ? facts : quietFacts(facts)
      let status = statusSegments(statusFacts, e.surface === 'terminal', show)
      // Outside the terminal the cards are laid out once per drawing for the room the engine gives (maxRows): the
      // frame, the status line, the status row and a question first, then whole rows of cards (cardBlockRows:
      // the rows a block of card rows and its xs gaps take). Every cell holds a card; the agents past them are a
      // small '+N more' chip at the start of the status
      // row (which it brings when there was none), never a card's cell. With a question shown the cards may get no
      // row at all: the question is never cut off. It depends on nothing but the agents, that room and what is
      // drawn around the cards, so the same agents get the same layout on every drawing, and the status line at
      // the band's foot is never pushed out of view by a half-cut row of cards.
      // The Desktop table (panel.style text) has the xs step between agent rows: fewer lines fit (tableLinesFit).
      let cap = tableDrawn ? tableLinesFit(lines, TABLE_ROWS.gap, tableFitted?.lines ?? 1) : lines
      let cardLayout
      let sizeFit // cardSizeFit's answer while cards are drawn (the size in use)
      let cardAgents = agents
      let cardCols // the one-line cards' column widths (cardColumnWidths), one set for the drawing
      let sizeAuto // panel.density auto: { size, count } (the count's pick, before the step-down)
      if (cardsDrawn && Array.isArray(agents) && agents.length > 0) {
        const clickOn = !demo && (await cfgGet($, 'panel.click')) === 'on'
        const openLabel = clickOn ? t(avBandView().lang, 'band_open_hint') : ''
        // The card size (panel.density): the chosen one, or the next smaller one whose cards all fit the room
        // (cardSizeFit); only at mini are the rows cut, the last line then '+N more ›' (a press opens the pane).
        // auto: the size from the agents' count (cardSizeWant), then the same step-down for room.
        const density = await cfgGet($, 'panel.density', e.surface)
        const want = cardSizeWant(density, agents.length)
        if (density === 'auto') sizeAuto = { size: want, count: agents.length }
        cardCols = cardColumnWidths(agents.map((a) => uiCardText(uiCardAgent(a)).name))
        const needsBy = (s) => agents.map((a) => cardSizeNeedCells(uiCardText(uiCardAgent(a)), clickOn && typeof a?.id === 'string' ? openLabel : '', s, cardCols))
        const room = (statusRows) => ({ maxRows: rows, frame: bandStyle === 'boxed' ? 2 : 0, line: line && line.length > 0 ? lineH : 0, status: statusRows, question: qRows + sRows })
        sizeFit = cardSizeFit({ want, columns, needsBy, room: room(status.length > 0 ? 1 : 0) })
        // No room even for the '+N more ›' line (a question or the panel took it): the small chip in the status
        // row says it, as before (it brings a status row where there was none: laid out again for that row).
        if (sizeFit.more > 0 && !sizeFit.moreRow && status.length === 0) sizeFit = cardSizeFit({ want, columns, needsBy, room: room(1) })
        cardLayout = sizeFit.layout
        if (sizeFit.more > 0 && !sizeFit.moreRow) status = statusSegments({ ...statusFacts, more: t(await resolveLang($), 'band_more_agents', { n: sizeFit.more }) }, e.surface === 'terminal', show)
        cardAgents = agents.slice(0, cardLayout.shown)
        cap = (status.length > 0 ? 1 : 0) + cardLayout.rows
      }
      const bandList = bandRows({ status, agents: cardAgents, maxLines: cap, width: columns })
      // The cards' '+N more ›' line (mini did not fit them all) and the table's '+N more' line: a press opens the
      // agents pane at the first agent left out. The table's size hides columns, never rows (tableSizeFit).
      if (sizeFit && sizeFit.moreRow && sizeFit.more > 0) bandList.push({ kind: 'more', line: [{ t: t(await resolveLang($), 'band_more_agents', { n: sizeFit.more }), tone: 'dim' }] })
      if (e.surface !== 'terminal' && Array.isArray(agents)) {
        const moreAt = bandList.findIndex((r) => r.kind === 'more')
        if (moreAt >= 0) {
          const seen = bandList.filter((r) => r.kind === 'agent').length
          const hidden = agents[seen]
          if (typeof hidden?.id === 'string') bandList[moreAt] = { kind: 'more', line: [{ t: t(await resolveLang($), 'band_more_open', { n: agents.length - seen }), tone: 'dim' }], open: hidden.id }
        }
      }
      if (tableFitted) {
        for (const r of bandList.filter((x) => x.kind === 'agent')) {
          r.cols = tableFitted.cols
          r.lines = tableFitted.lines
        }
      }
      // A click on an agent row opens what it does under it (not the terminal; panel.click). What is drawn was
      // read by hooks/src/agent-view.js on an event or a press; nothing is read here.
      let band
      if (!demo && e.surface !== 'terminal' && (await cfgGet($, 'panel.click')) === 'on') {
        const view = avBandView()
        const viewing = typeof e.props?.view?.agentId === 'string' && e.props.view.agentId !== '' ? e.props.view.agentId : undefined
        const live = new Set(bandList.filter((r) => r.kind === 'agent').map((r) => r.agent?.id))
        // An open agent that has finished leaves the live rows: it keeps a line of its own while it is open.
        const before = bandList.length
        for (const id of view.open) {
          const c = view.cache.get(id)
          if (!live.has(id) && c && Array.isArray(c.rowLine)) bandList.push({ kind: 'ended', id, line: c.rowLine })
        }
        const shown = new Set(bandList.map((r) => (r.kind === 'agent' ? r.agent?.id : r.kind === 'ended' ? r.id : undefined)))
        // A mobile app may get an empty Box for an Input it did not declare, and a hook cannot tell: the field is
        // drawn on the Desktop app only; elsewhere Write opens the full view.
        const canInput = e.surface === 'desktop' && typeof $.ui.resolve(e).Input === 'function'
        const specs = view.open
          .filter((id) => shown.has(id))
          .map((id) => {
            const sec = view.cache.get(id)?.section ?? { lines: [[{ t: t(view.lang, 'band_reading'), tone: 'dim' }]], keep: 'head' }
            return { id, lines: sec.lines, keep: sec.keep, fixed: 1 + (canInput && view.composing.has(id) ? 1 : 0) }
          })
        const used = bandList.length + (bandStyle === 'boxed' ? 2 : 0) + qRows + sRows + (viewing ? 1 : 0)
        // The finished agents' own lines count toward the 12 rows the open agents may add in all.
        const fits = new Map(fitSections(specs, bandExtraRows(rows, used, Math.max(0, BAND_EXTRA_MAX - (bandList.length - before)))).map((f) => [f.id, f]))
        band = { view, fits, lang: view.lang, viewing, canInput }
      }
      // Pictures outside the terminal (panel.style cat), where the surface draws Svg.
      const { Svg } = $.ui.resolve(e)
      // The mascot (mascot.on) during a main turn, only in the rows the band has left: what the band draws without
      // it is counted first (the text rows, the card rows, the open agents' sections, a question, the frame, the line).
      let mascot
      let probe
      const usedRows = () => {
        const hasLine = Array.isArray(line) && line.length > 0
        const cardRowCount = cardLayout ? Math.ceil(cardLayout.shown / Math.max(1, cardLayout.grid?.per ?? 1)) : 0
        const textRows = bandList.filter((r) => !(cardsDrawn && r.kind === 'agent')).length
        const sectionRows = band ? [...band.fits.values()].reduce((n, f) => n + (f.hidden ? 0 : (Array.isArray(f.lines) ? f.lines.length : 0) + 1), 0) : 0
        // The table's gaps: between agent rows that follow each other (an open agent's section splits them).
        const agentTexts = tableDrawn ? bandList.filter((r) => r.kind === 'agent').length : 0
        // (and each agent's second line when the table wraps), and the empty row above the status line.
        const tableGaps = tableBlockRows(agentTexts, TABLE_ROWS.gap, tableFitted?.lines ?? 1) - agentTexts + (agentTexts > 0 ? tableGapRows : 0)
        const body = textRows + cardBlockRows(cardRowCount, CARD_SIZE[sizeFit?.size ?? 'normal'].rows) + tableGaps + sectionRows + qRows + (band?.viewing !== undefined ? 1 : 0)
        return Math.ceil(body + (body > 0 && bandStyle === 'boxed' ? 2 : 0) + (hasLine ? lineH : 0) + sRows - 1e-9)
      }
      // The probe (/crew-ui probe), whether a turn runs or not, in the rows the band has left; its own try, so a
      // failure leaves it out, never the band. Off, this is one undefined check.
      if (uiProbe !== undefined) {
        try {
          probe = await uiProbeNow($, e, Svg, rows, usedRows(), columns, Array.isArray(line) && line.length > 0)
        } catch (err) {
          uiProbeWhy = `failed while drawing (${err && err.name ? err.name : 'error'})`
          probe = undefined
        }
      }
      // Its own try: a failure here leaves the mascot out, never the band. With no turn running it is the idle mascot
      // (mascot.on always), drawn beside the status line, or alone when nothing else is drawn.
      try {
        const hasLine = Array.isArray(line) && line.length > 0
        uiMascotHelpers = demo || !Array.isArray(agents) ? 0 : agents.length
        mascot = await uiMascotNow($, e, Svg, rows, usedRows() + (probe ? probe.rows : 0), hasLine)
      } catch (err) {
        uiMascotWhy = `failed while drawing (${err && err.name ? err.name : 'error'})`
        mascot = undefined // the mascot alone is left out; the band is drawn as usual
      }
      if (e.surface === 'desktop') {
        uiMascotShown = mascot ? mascot.state : ''
        uiMascotBeatWant($, mascot !== undefined)
      }
      if (bandList.length === 0 && shownQ === undefined && band?.viewing === undefined && !(line && line.length > 0) && mascot === undefined && probe === undefined) return next(e)
      let art
      if (cardsDrawn) {
        const now = await nowMs($)
        // panel.perf agents or all: the characters stand fully still.
        const perf = perfParts(perfInForce(await cfgGet($, 'panel.perf', e.surface), uiPerfReader)).agents
        art = { Svg, style: panel, perf, now, prev: uiArtPrev(Array.isArray(agents) ? agents : [], now), columns, grid: cardLayout?.grid, size: sizeFit?.size, cols: cardCols }
      }
      const tree = uiTree($, e, bandList, () => compactBandPress($), bandStyle, shownQ, art, band, line, perf, mascot, probe)
      // For /crew-ui why: what this drawing's status line holds (part names only) and the show.* values it used.
      if (perf && Array.isArray(line) && line.length > 0) {
        try {
          uiLineLast = { parts: line.map((s) => s.part).filter((x) => typeof x === 'string'), look: lineLook, limits: lineLimits?.style, show: { ...show }, sources: { ...uiShowSources }, at: await nowMs($) }
        } catch (err) {
          // Only a note for /crew-ui why.
        }
      }
      // For /crew-ui why (the budget probe): the room the engine gave this Desktop drawing (maxRows, its scroll window)
      // beside what our budget charged each piece. Figures only; a prop the engine left out stays undefined (n/a).
      if (e.surface === 'desktop') {
        try {
          const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
          const hasLine = Array.isArray(line) && line.length > 0
          const k = cardLayout ? Math.ceil(cardLayout.shown / Math.max(1, cardLayout.grid?.per ?? 1)) : 0
          uiBandBudget = {
            maxRows: num(e.props?.maxRows),
            bodyRows: num(e.props?.scroll?.bodyRows),
            offset: num(e.props?.scroll?.offset),
            cardRows: k,
            cards: Math.round(cardBlockRows(k, CARD_SIZE[sizeFit?.size ?? 'normal'].rows) * 100) / 100, // as cardSizeFit charges them (the xs gaps between rows included)
            frame: bandStyle === 'boxed' ? 2 : 0,
            panel: sRows,
            line: hasLine ? lineH : 0,
            status: status.length > 0 ? 1 : 0,
            question: qRows,
            mascot: mascot ? Math.max(0, mascotRows(mascot.height) - (hasLine ? 1 : 0)) : 0,
            used: usedRows() + (probe ? probe.rows : 0),
            // The card size in use and why (chosen in the panel vs used here): cardSizeText.
            ...(sizeFit ? { size: sizeFit.size, chosen: sizeFit.chosen, sizeWhy: sizeFit.more > 0 ? `${sizeFit.why}, ${sizeFit.more} in '+N more'` : sizeFit.why, ...(sizeAuto ? { auto: sizeAuto } : {}) } : {}),
            ...(tableFitted ? { size: 'table', chosen: tableFitted.lines === 2 ? 'two lines' : 'one line', sizeWhy: tableFitted.why, gap: tableGapRows } : {}),
          }
        } catch (err) {
          // Only a note for /crew-ui why.
        }
      }
      // A running agent's card on screen (not collapsed, not the sample content): its seconds tick.
      tick = art !== undefined && !demo && e.props?.isCollapsed !== true && bandList.some((r) => r.kind === 'agent' && r.agent?.bgWait !== true)
      return tree
    } catch (err) {
      tick = false
      return next(e)
    } finally {
      await uiTickWant($, e.surface, tick)
    }
  })

  // Probe P5 (read by /crew-ui why): the uuid of each prompt row the person sends on main, and the requestId each
  // UserMessage drawing carries, ids only, in short lists. Both hooks relay `next(e)` unchanged and do nothing else,
  // so another plugin wrapping the same event or drawing sees what it would without them.
  on('session.append', ($, e, next) => {
    try {
      if (e.agentId === undefined && e.message?.type === 'user' && e.message?.isMeta !== true && (e.door === 'prompt' || e.door === 'queue')) idRingPush(uiIds.uuids, e.uuid, 8)
    } catch (err) {
      // Only a note for /crew-ui why.
    }
    mtOnAppend(e) // the message time's match by id (message-time.js)
    return next(e)
  })
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => {
    try {
      idRingPush(uiIds.requests, e.requestId, 16)
    } catch (err) {
      // Only a note for /crew-ui why.
    }
    return next(e)
  })

  // The status line's folder, branch and model: read again at a main turn's start while the folder is not known
  // yet (the first read can fall in the Desktop app's spare folder); after every main turn see uiNoteContext.
  on('turn.start', async ($, e, next) => {
    // Not awaited: the mascot's files are read beside the turn, never in its way.
    if (e.agentId === undefined) uiMascotTurnStart($).catch(() => {})
    if (e.agentId === undefined) uiLineWide = {}
    if (e.agentId === undefined && uiPlace.folder === '') await uiRefreshPlace($)
    return next(e)
  })

  // The small touches: plain text added to the engine's own drawing (no colour there). Each leaves the
  // drawing alone when it has nothing to add, and any failure draws the engine's own.
  on('ui.render', { component: 'Spinner' }, async ($, e, next) => {
    try {
      if (!uiOn || !uiExtrasOf(e.surface) || typeof e.props?.suffix !== 'string') return next(e)
      const chip = await uiMainChip($)
      const word = uiWordsOf(e.surface) && e.props.message === null ? spinnerWord(uiMain.model) : undefined
      if (chip === '' && word === undefined) return next(e)
      return uiRewrite(next, e, { ...(word !== undefined ? { word } : {}), suffix: chip === '' ? e.props.suffix : e.props.suffix + ' ' + chip })
    } catch (err) {
      return next(e)
    }
  })

  on('ui.render', { component: 'TurnDuration' }, async ($, e, next) => {
    try {
      if (!uiOn || !uiExtrasOf(e.surface) || e.props?.isExpanded === true || typeof e.props?.word !== 'string') return next(e)
      const chip = await uiMainChip($)
      return chip === '' ? next(e) : uiRewrite(next, e, { word: chip + ' · ' + e.props.word })
    } catch (err) {
      return next(e)
    }
  })

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    try {
      if (!uiOn || !uiExtrasOf(e.surface) || !Array.isArray(e.props?.modes)) return next(e)
      const labels = modeLabels(await uiFacts($, saverOn()), await uiShow($, e.surface))
      return labels.length === 0 ? next(e) : uiRewrite(next, e, { modes: [...e.props.modes, ...labels] })
    } catch (err) {
      return next(e)
    }
  })

  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    try {
      if (!uiOn || !uiExtrasOf(e.surface) || e.props?.isDraft === true) return next(e)
      const tail = tailText(await uiFacts($, saverOn()))
      return tail === '' ? next(e) : uiRewrite(next, e, { tail })
    } catch (err) {
      return next(e)
    }
  })

  on('command.run', { command: 'crew-perf' }, async ($, e) => {
    let scope = perfArg(e.args)
    if (scope === undefined) return { text: t(await resolveLang($), 'perf_bad') }
    await perfReaderRefresh($)
    // No theme mod reads perf-mode.json: no question, on means the agents, the theme cannot be stilled.
    if (!uiPerfReader) {
      if (scope === PERF_ASK) return { text: (await uiPerfFlip($)).text }
      if (String(e.args ?? '').trim().toLowerCase() === 'on') scope = 'agents'
      else if (scope === 'theme' || scope === 'all') {
        const lang = await resolveLang($)
        return { text: t(lang, 'perf_no_reader') + ' ' + t(lang, 'perf_theme_none') }
      }
    }
    if (scope === PERF_ASK) return { text: (await uiPerfAsk($)).text }
    return { text: (await uiPerfSet($, scope)).text }
  })

  on('command.run', { command: 'crew-ui' }, async ($, e) => {
    const word = String(e.args || '').trim().toLowerCase()
    const choice = await uiReadChoice($)
    // A command saves the shared value (every surface); the Desktop keeps a value the panel saved for it alone.
    const deskNote = (name, v) => (v === undefined ? '' : ` The Desktop settings panel keeps its own ${name} (${v}), which wins there; /crew-ui settings reset makes the Desktop follow the shared values again.`)
    if (word === 'on' || word === 'off') {
      try {
        await $.store.set(UI_STORE_KEY, word)
      } catch (err) {
        // Kept for this session only.
      }
      const envWins = choice.source === 'CREW_CHIEF_UI'
      uiOn = envWins ? choice.on : word === 'on'
      try {
        $.ui.invalidate('ui.render')
      } catch (err) {
        // Nothing to redraw.
      }
      if (envWins && choice.on !== (word === 'on')) {
        return { text: `crew-ui: CREW_CHIEF_UI=${choice.on ? 'on' : 'off'} is set in the environment and wins; your choice (${word}) is saved for when it is unset.` }
      }
      return { text: word === 'on' ? 'crew-ui: the band is on (terminal and Desktop app; VS Code keeps its status line). Turn it off with /crew-ui off. Nothing in settings.json was changed.' : 'crew-ui: the band is off.' }
    }
    if (word === 'words on' || word === 'words off') {
      uiWords = word === 'words on'
      try {
        await $.store.set(UI_WORDS_KEY, uiWords ? 'on' : 'off')
      } catch (err) {
        // Kept for this session only.
      }
      return { text: (uiWords ? 'crew-ui: words on: the spinner says Pondering (Opus), Working (Sonnet), Skimming (Haiku) instead of the engine\'s random word.' : 'crew-ui: words off: the engine picks the spinner word.') + deskNote('words', uiWordsDesk === undefined ? undefined : uiWordsDesk ? 'on' : 'off') }
    }
    if (word.startsWith('style')) {
      const name = word.slice(5).trim()
      if (!UI_STYLES.includes(name)) return { text: `crew-ui: style is ${uiStyle}; choose one of ${UI_STYLES.join(', ')} (plain: theme colours; color: hex colours; pills: coloured blocks for the status line; boxed: a rounded frame). Try /crew-ui demo on first.` }
      uiStyle = name
      try {
        await $.store.set(UI_STYLE_KEY, name)
      } catch (err) {
        // Kept for this session only.
      }
      try {
        $.ui.invalidate('ui.render')
      } catch (err) {
        // Nothing to redraw.
      }
      return { text: `crew-ui: style ${name}.${deskNote('style', uiStyleDesk)}` }
    }
    if (word === 'panel' || word.startsWith('panel ')) {
      const asked = word.slice(5).trim()
      const now = await cfgGet($, 'panel.style')
      // The capsule pictures are gone (2026-12-01): asking for them sets cat and says so.
      const gone = asked === 'capsule'
      const name = gone ? 'cat' : asked
      if (!['cat', 'text'].includes(name)) return { text: `crew-ui: panel is ${now}; choose cat (cards with a blue point kitten) or text (a table of aligned columns, no pictures). Outside the terminal each running subagent is drawn that way; the terminal always gets the line. Same as /crew-config set panel.style <name>.` }
      const r = await cfgSet($, 'panel.style', name)
      if (!r.ok) return { text: 'crew-ui: the plugin store is not available here, so the panel style cannot be saved (set CREW_CHIEF_PANEL_STYLE instead).' }
      try {
        $.ui.invalidate('ui.render')
      } catch (err) {
        // Nothing to redraw.
      }
      const lead = gone ? 'crew-ui: the capsule pictures are gone; ' : 'crew-ui: '
      if (r.source === 'env') return { text: `${lead}panel ${name} is saved, but CREW_CHIEF_PANEL_STYLE=${r.value} is set in the environment and wins.` }
      return { text: `${lead}panel ${name}${name === 'text' ? ': outside the terminal each running subagent is a row of a table of aligned columns, no pictures.' : ': outside the terminal each running subagent is drawn as a card with a blue point kitten.'} The terminal keeps the line.${await cfgDesktopNote($, 'panel.style')}` }
    }
    if (word === 'demo on' || word === 'demo off') {
      uiDemo = word === 'demo on'
      try {
        $.ui.invalidate('ui.render')
      } catch (err) {
        // Nothing to redraw.
      }
      return { text: uiDemo ? 'crew-ui: demo on: the band shows sample content (three agents, limits, guard, the compact key) so styles can be judged. /crew-ui demo off to stop; /crew-ui style plain|color|pills|boxed to change the look.' : 'crew-ui: demo off.' }
    }
    if (word === 'extras on' || word === 'extras off') {
      uiExtras = word === 'extras on'
      try {
        await $.store.set(UI_EXTRAS_KEY, uiExtras ? 'on' : 'off')
      } catch (err) {
        // Kept for this session only.
      }
      try {
        $.ui.invalidate('ui.render')
      } catch (err) {
        // Nothing to redraw.
      }
      return { text: (uiExtras ? 'crew-ui: extras on: the model and effort next to the spinner and the turn line, crew-chief notes in the mode line, a limit note after the prompt hint.' : 'crew-ui: extras off: only the band is drawn.') + deskNote('extras', uiExtrasDesk === undefined ? undefined : uiExtrasDesk ? 'on' : 'off') }
    }
    if (word === 'full' || word === 'quiet') {
      uiFull = word === 'full'
      try {
        await $.store.set(UI_MODE_KEY, word)
      } catch (err) {
        // Kept for this session only.
      }
      try {
        $.ui.invalidate('ui.render')
      } catch (err) {
        // Nothing to redraw.
      }
      return { text: uiFull ? 'crew-ui: full mode: the context, both limit windows and the guard are always shown.' : 'crew-ui: quiet mode: the band shows only what is worth a look (a running subagent, a limit or the context from 70 %, something the guard stopped, a compaction due).' }
    }
    if (word === 'settings reset') {
      // The way back from the Desktop panel: its own values go, and the Desktop follows the shared ones again.
      const r = await cfgDesktopReset($)
      const dropped = [...r.dropped]
      let ok = r.ok
      for (const [key, name] of [[UI_STYLE_KEY, 'style'], [UI_WORDS_KEY, 'words'], [UI_EXTRAS_KEY, 'extras']]) {
        const raw = await safeStoreGet($, key + UI_DESK)
        if (raw === undefined || raw === null || raw === '') continue
        if (await storeDrop($, key + UI_DESK)) dropped.push(name)
        else ok = false
      }
      uiStyleDesk = undefined
      uiWordsDesk = undefined
      uiExtrasDesk = undefined
      if (dropped.includes('panel.perf')) await perfFileWrite($)
      if (dropped.includes('mascot.on')) uiMascotSwitch($, await cfgGet($, 'mascot.on', 'desktop'))
      else if (dropped.includes('mascot.size') || dropped.includes('mascot.dir')) await uiMascotReload($)
      uiTouchNow($)
      const fail = ok ? '' : ' Some could not be removed: the plugin store is not available here.'
      if (dropped.length === 0) return { text: `crew-ui: settings reset: the Desktop panel had no values of its own; the Desktop already follows the shared values.${fail}` }
      return { text: `crew-ui: settings reset: the Desktop panel's own values are removed (${dropped.join(', ')}); the Desktop follows the shared values again, as the terminal does.${fail}` }
    }
    if (word === 'settings') {
      // The terminal has no panel: the same choices and values as text, and the commands that change them.
      const lang = await resolveLang($)
      await perfReaderRefresh($)
      const how = 'Each value is the one the Desktop uses, with where it comes from: desktop panel (saved by the ⚙ panel, the Desktop alone), shared (saved by a command: the terminal, VS Code and the phones read only these), default. Change the shared ones: /saver off|on|ultra (the whole session) · /crew-perf off|agents|theme|all · /crew-ui style <name> · /crew-ui words on|off · /crew-ui extras on|off · /crew-ui panel cat|text · /crew-config set show.<part> on|off (folder, branch, five, week, ctx, tokens, model, effort, guard, saver; show.limits both windows) · /crew-config set line.look color|plain|soft|short|dots|tags|bracket|blocks|accent|underline|pills · /crew-config set line.order folder,branch,five,week,ctx,tokens,model,effort · /crew-config set line.limits text|ring|ring-text|bar|pillbar|blocks|battery|dots|pace|gauge|hairlines|number · /crew-config set line.limits.<size|windows|color|cap|pace|numbers|reset|mode|warn|crit> <value> · /crew-config set line.part.<folder|branch|ctx|tokens|model|effort>.style <style> · /crew-config set line.part.ctx.<size|numbers|color|mode> <value> · /crew-config set line.part.tokens.size <size> · /crew-config set line.gap tight|normal|loose · /crew-config set line.sep auto|space|dot|rule|chevron|slash|diamond · /crew-config set line.pad 0|1|2 · /crew-config set line.detail off|click · /crew-config set mascot.on off|working|always · /crew-config set mascot.size <px> · /crew-config set mascot.terminal off|working|always (the mascot in the terminal; the panel Mascot tab writes this shared value). A command applies on the Desktop too unless the panel keeps its own value; /crew-ui settings reset removes those. On the Desktop app the ⚙ at the end of the status line opens these as buttons.'
      return { text: `crew-ui settings:\n${settingsText(await uiSettingsSections($, lang))}\n${how}` }
    }
    if (word === 'detail') {
      // The ⓘ table as text (the terminal has no status line of ours): every part's detail, as the Desktop reads it.
      const o = await uiLineOpts($, 'desktop')
      const facts = await uiFacts($, saverOn())
      const info = { folder: uiPlace.folder, branch: uiPlace.branch, path: uiPlace.path, five: facts.five, week: facts.week, ctx: facts.ctx, tokens: facts.tokens, model: uiMain.model ?? uiPlace.model, effort: uiMain.effort }
      const rows = lineDetailRows(info, await uiShow($, 'desktop'), o.words, await nowMs($))
      return { text: `crew-ui detail:\n${rows.length > 0 ? lineDetailText(rows) : t(o.lang, 'det_none')}` }
    }
    if (word === 'color' || word.startsWith('color ') || word === 'colour' || word.startsWith('colour ')) {
      // A part's own colour (line.part.<part>.hue): the shared value, as /crew-config sets it.
      const [, part, value] = word.split(/\s+/)
      const shownAs = (v) => (partColorHex(v) ? `${v}${v.startsWith('#') ? '' : ' (' + partColorHex(v) + ')'}` : 'auto (its own colour)')
      const how = `/crew-ui color <part> <name|#rrggbb|auto>: parts ${EDIT_PARTS.join(', ')}; names ${PART_COLOR_NAMES.join(', ')}.`
      if (!part) {
        const all = []
        for (const p of EDIT_PARTS) all.push(`${p} ${shownAs(await cfgGet($, PART_COLOR_KEY(p), 'desktop'))}`)
        return { text: `crew-ui color (the Desktop status line): ${all.join(', ')}. ${how}` }
      }
      if (!EDIT_PARTS.includes(part)) return { text: `crew-ui: there is no part ${part}. ${how}` }
      if (value === undefined) return { text: `crew-ui color: ${part} is ${shownAs(await cfgGet($, PART_COLOR_KEY(part), 'desktop'))}. ${how}` }
      const v = parsePartColor(value)
      if (v === undefined) return { text: `crew-ui: ${value} is not a colour: give a name (${PART_COLOR_NAMES.join(', ')}), auto, or a hex of six digits like #3b82f6.` }
      const r = await cfgSet($, PART_COLOR_KEY(part), v)
      if (!r.ok) return { text: 'crew-ui: the plugin store is not available here, so the colour cannot be saved.' }
      try {
        $.ui.invalidate('ui.render')
      } catch (err) {
        // Nothing to redraw.
      }
      return { text: `crew-ui color: ${part} is ${shownAs(await cfgGet($, PART_COLOR_KEY(part), 'desktop'))} on the Desktop status line.${await cfgDesktopNote($, PART_COLOR_KEY(part))}` }
    }
    if (word === 'why') return { text: await uiWhyText($, choice) }
    if (word === 'probe' || word === 'probe on' || word === 'probe off') return { text: await uiProbeCommand($, word) }
    const surfaces = await $.session.surfaces()
    return {
      text: `crew-ui: the band is ${uiOn ? 'on' : 'off'} (${choice.source}), ${uiFull ? 'full' : 'quiet'} mode. Surfaces here: ${Array.isArray(surfaces) && surfaces.length > 0 ? surfaces.join(', ') : 'none'}; the band is drawn on ${UI_SURFACES.join(' and ')}. /crew-ui on | off | quiet | full | style <name> | panel cat|text | color [<part> <name|#rrggbb|auto>] | settings | settings reset | detail | demo on | words on | extras on | extras off | why | probe | probe off.`,
    }
  })
}
