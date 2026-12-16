#!/bin/bash
# crew-chief browser preflight: the shell half of "is a browser connected before browser-researcher starts".
# Only the main session can call mcp__claude-in-chrome__list_connected_browsers, so this script never decides whether
# the extension is connected; it lists the Chrome profiles that have the Claude in Chrome extension, opens one, and
# remembers the one that connected. The crew-research skill (step 7d) drives it. macOS only; elsewhere every verb
# prints {"supported":false,...} and exits 0, so the skill falls back to asking the user to open Chrome.
#
#   browser-preflight.sh candidates        JSON: {supported, chrome_running, ask, remembered, candidates:[{dir,name,remembered}]}
#                                          (profiles in Local State's info_cache whose <dir>/Extensions/<EXT_ID> exists;
#                                          the remembered profile first, then Local State's last_used, then the rest)
#   browser-preflight.sh open <dir>        open -na "Google Chrome" --args --profile-directory=<dir>
#   browser-preflight.sh remember <dir>    store <dir> as the last profile that connected
#   browser-preflight.sh set-ask on|off    on (default): the skill asks which profile to open; off: it tries them in order
#
# <dir> must be exactly "Default" or "Profile <1-3 digits>", a key of Local State's profile.info_cache, and have the
# extension (a candidate), and it is passed as one argument. Nothing else from the input reaches a command line; the app name is a constant.
# Why -n: per man open, --args reach the app's main(), which runs only at launch, so without -n a running Chrome is
# only activated (inferred, not tested). With -n a second Chrome process starts, hands its command line to the running
# browser and exits; the running browser opens a window in that profile (tested on macOS with Chrome running: one
# browser process before and after, and that profile's session file was written right after).
#
# State: ${CLAUDE_PLUGIN_DATA}/browser-preflight/state.json, {"last": "<dir>", "ask": "on|off"}. It is kept here and
# not in the mod's settings because scripts cannot read those (only the mod reads its store). Needs jq; fails closed.
# Tests only: CREW_CHIEF_CHROME_ROOT replaces the Chrome user data folder that is READ (Local State and Extensions);
# it cannot change what is launched (the app name is fixed and <dir> passes the strict pattern). `open`, `pgrep` and
# `uname` come from PATH, which the tests use for fakes; whoever controls PATH can already run anything.
set -euo pipefail

EXT_ID=fcoeoabgfenejglbffodgkkbkcdhcgfn # Claude in Chrome (Chrome Web Store id; the only origin of Claude Code's native host)
APP="Google Chrome"

out() { printf '%s\n' "$1"; }
fail() { jq -cn --arg e "$1" '{ok: false, error: $e}' 2>/dev/null || printf '{"ok":false,"error":"%s"}\n' "jq is required"; exit 1; }

verb=${1:-}
if [ "$(uname -s 2>/dev/null || true)" != Darwin ]; then
  out '{"supported":false,"ok":false,"reason":"browser preflight supports only macOS: ask the user to open Chrome with the Claude in Chrome extension"}'
  exit 0
fi
command -v jq >/dev/null 2>&1 || fail "jq is required"

root=${CREW_CHIEF_CHROME_ROOT:-"$HOME/Library/Application Support/Google/Chrome"}
local_state="$root/Local State"
state_dir=${CLAUDE_PLUGIN_DATA:+"$CLAUDE_PLUGIN_DATA/browser-preflight"}
state_file=${state_dir:+"$state_dir/state.json"}

state_get() { # <field> <default>
  local v=""
  if [ -n "$state_file" ] && [ -f "$state_file" ]; then v=$(jq -r --arg k "$1" '.[$k] // empty | strings' "$state_file" 2>/dev/null || true); fi
  printf '%s' "${v:-$2}"
}

state_set() { # <field> <value>
  [ -n "$state_dir" ] || fail "CLAUDE_PLUGIN_DATA is not set: run it as CLAUDE_PLUGIN_DATA=<plugin data folder> browser-preflight.sh ..."
  mkdir -p "$state_dir" || fail "cannot create $state_dir"
  local cur='{}' tmp="$state_file.$$"
  if [ -f "$state_file" ] && jq -e 'type == "object"' "$state_file" >/dev/null 2>&1; then cur=$(cat "$state_file"); fi
  printf '%s' "$cur" | jq -c --arg k "$1" --arg v "$2" '.[$k] = $v' > "$tmp" && mv "$tmp" "$state_file" || { rm -f "$tmp"; fail "cannot write $state_file"; }
}

# valid_dir <dir>: the strict pattern and a key of info_cache. [[ =~ ]] anchors at the very end, so "Default\n" fails.
valid_dir() {
  [[ $1 =~ ^(Default|Profile\ [0-9]{1,3})$ ]] || fail "not a Chrome profile folder name (Default or Profile <n>)"
  [ -f "$local_state" ] || fail "Chrome's Local State was not found: is Chrome installed?"
  jq -e --arg d "$1" '.profile.info_cache | type == "object" and has($d)' "$local_state" >/dev/null 2>&1 || fail "no such Chrome profile in Local State"
  [ -d "$root/$1/Extensions/$EXT_ID" ] || fail "Claude in Chrome is not installed in this profile"
}

case "$verb" in
  candidates)
    [ $# -eq 1 ] || fail "usage: browser-preflight.sh candidates"
    running=false
    if pgrep -xq "$APP" 2>/dev/null; then running=true; fi
    remembered=$(state_get last "")
    ask=$(state_get ask on)
    case "$ask" in on|off) ;; *) ask=on ;; esac
    if [ ! -f "$local_state" ]; then
      jq -cn --argjson r "$running" --arg a "$ask" '{supported: true, chrome_running: $r, ask: $a, remembered: "", candidates: [], reason: "Chrome Local State not found"}'
      exit 0
    fi
    with_ext=()
    while IFS= read -r d; do
      [[ $d =~ ^(Default|Profile\ [0-9]{1,3})$ ]] || continue
      if [ -d "$root/$d/Extensions/$EXT_ID" ]; then with_ext+=("$d"); fi
    done < <(jq -r '.profile.info_cache // {} | objects | keys_unsorted[]' "$local_state" 2>/dev/null || true)
    jq -c --argjson r "$running" --arg a "$ask" --arg rem "$remembered" --args '
      (.profile.info_cache // {}) as $c | (.profile.last_used // "") as $lu
      | [$ARGS.positional[] | {dir: ., name: ($c[.].name // . | tostring), remembered: (. == $rem)}] as $l
      | {supported: true, chrome_running: $r, ask: $a,
         remembered: (if any($l[]; .remembered) then $rem else "" end),
         candidates: ([$l[] | select(.remembered)] + [$l[] | select(.remembered | not) | select(.dir == $lu)]
                      + [$l[] | select(.remembered | not) | select(.dir != $lu)])}' \
      ${with_ext[@]+"${with_ext[@]}"} < "$local_state" || fail "Chrome's Local State could not be read"
    ;;
  open)
    [ $# -eq 2 ] || fail "usage: browser-preflight.sh open <profile dir>"
    valid_dir "$2"
    open -na "$APP" --args "--profile-directory=$2" || fail "open could not start Google Chrome"
    jq -cn --arg d "$2" '{ok: true, opened: $d}'
    ;;
  remember)
    [ $# -eq 2 ] || fail "usage: browser-preflight.sh remember <profile dir>"
    valid_dir "$2"
    state_set last "$2"
    jq -cn --arg d "$2" '{ok: true, remembered: $d}'
    ;;
  set-ask)
    [ $# -eq 2 ] || fail "usage: browser-preflight.sh set-ask on|off"
    case "$2" in on|off) ;; *) fail "set-ask takes on or off" ;; esac
    state_set ask "$2"
    jq -cn --arg a "$2" '{ok: true, ask: $a}'
    ;;
  *) fail "usage: browser-preflight.sh candidates | open <dir> | remember <dir> | set-ask on|off" ;;
esac
