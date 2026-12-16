#!/bin/sh
# crew-chief PreToolUse hook (matcher Agent): a UI task must go to crew-chief:ui-implementer, and its brief must
# name the UI profile (see data/ui-policy.json). A call that is a UI task and either goes to another writing agent
# (implementer, implementer-hard, mechanic, general-purpose, or no type) or does not mention the profile is
# denied ONCE (exit 2, the reason on stderr goes to the model). The denied call is remembered (cksum of
# subagent_type + description + cwd in ${CLAUDE_PLUGIN_DATA}/ui-gate, four hours), so the same call sent again passes
# even when the brief is reworded.
#
# For a writing agent a UI task is a brief about building or restyling an interface (ui-lib.sh ui_gate_is_ui, policy
# "uiGate"): it names a UI file (Hero.tsx, index.html, a Dart, Swift or Kotlin view file) or has a work verb near a UI
# noun (build the settings page, landing sayfası yap). A brief whose named files are all non-UI files in folders
# (scripts/, data/, tests/, docs/) passes even with framework words (Vue, Tailwind, React Native); a brief that names no
# file falls back to the UI keywords (the catalog categories marked "uiPolicy", Turkish too, SwiftUI). Read-only agents
# (scanner, deep-reader, reviewer, planner, ui-smoke, ui-tester, Explore), crew-chief:ui-designer (the read-only
# designer is the agent a big UI job starts with, so it is always allowed), crew-chief:ui-scout (the reference
# scout writes no code and runs before the first screen, so it is always allowed), crew-chief:browser-researcher (web
# research in a browser, no code) and
# agents this plugin does not know pass untouched.
#
# For ui-implementer and ui-designer it also leaves the brief's keys (the briefTriggered skill names, the platform and
# profile it names; never its text) in ${CLAUDE_PLUGIN_DATA}/ui-brief/<session>-<agent> for subagent-start.sh, whose
# input has no brief; parallel calls of one type merge their keys and count their starts. That part runs with the gate off too.
#
# CREW_CHIEF_UI_GATE=off turns it off. Needs jq and ${CLAUDE_PLUGIN_DATA}; without them, or when the input
# cannot be parsed, it lets the call through. It never blocks by accident.

input=$(cat)
command -v jq >/dev/null 2>&1 || exit 0
[ -n "${CLAUDE_PLUGIN_DATA:-}" ] || exit 0
printf '%s' "$input" | jq -e 'type == "object"' >/dev/null 2>&1 || exit 0

here=$(dirname "$0")
root="${CLAUDE_PLUGIN_ROOT:-$here/..}"
. "$here/ui-lib.sh"

atype=$(printf '%s' "$input" | jq -r '.tool_input.subagent_type // empty' 2>/dev/null)
prompt=$(printf '%s' "$input" | jq -r '.tool_input.prompt // empty' 2>/dev/null)
desc=$(printf '%s' "$input" | jq -r '.tool_input.description // empty' 2>/dev/null)
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty' 2>/dev/null)
[ -n "$cwd" ] || cwd=$(pwd)

# For ui-implementer and ui-designer, leave the brief's keys (matched words as fixed skill, platform and profile names,
# never the brief's text) for subagent-start.sh, which cannot see the brief. Also with the gate off.
bf=$(ui_brief_file "$CLAUDE_PLUGIN_DATA" "$(printf '%s' "$input" | jq -r '.session_id // empty' 2>/dev/null)" "$atype") && {
  bpol=$(ui_policy "$root")
  if [ -n "$bpol" ] && mkdir -p "${bf%/*}" 2>/dev/null; then
    # Parallel calls of the same agent type share the file: a fresh one (ten minutes) gets the new keys merged in (union)
    # and its count of pending starts raised, so every start of that batch gets the union.
    bkeys=$(ui_brief_keys "$root" "$desc
$prompt" "$bpol")
    bn=1
    rm -f "$bf.prev" 2>/dev/null
    if [ -f "$bf" ] && [ -n "$(find "$bf" -mmin -10 2>/dev/null)" ]; then
      cp -f "$bf" "$bf.prev" 2>/dev/null
      bn=$(sed -n 's/^starts \([0-9][0-9]*\)$/\1/p' "$bf" 2>/dev/null | head -n 1)
      case "$bn" in ''|*[!0-9]*) bn=0 ;; esac
      bn=$((bn + 1))
      bkeys="$bkeys
$(grep -E '^(skill|platform|profile) [A-Za-z0-9:._-]+$|^redesign$' "$bf" 2>/dev/null)"
    fi
    { printf '%s\n' "$bkeys" | grep -v '^$' | sort -u; printf 'starts %s\n' "$bn"; } > "$bf.tmp" 2>/dev/null && mv -f "$bf.tmp" "$bf" 2>/dev/null
    find "${bf%/*}" -type f -mmin +240 -delete 2>/dev/null
  fi
}

[ "${CREW_CHIEF_UI_GATE:-on}" = "off" ] && exit 0
[ -f "$here/gate-log.sh" ] && . "$here/gate-log.sh" || gate_log() { :; }
[ -n "$prompt" ] || exit 0

case "$atype" in
  ''|implementer|implementer-hard|mechanic|general-purpose|crew-chief:implementer|crew-chief:implementer-hard|crew-chief:mechanic) writer=yes ;;
  ui-implementer|crew-chief:ui-implementer) writer=ui ;;
  ui-designer|crew-chief:ui-designer|ui-scout|crew-chief:ui-scout|browser-researcher|crew-chief:browser-researcher) exit 0 ;;
  *) exit 0 ;;
esac

pol=$(ui_policy "$root") || exit 0
[ -n "$pol" ] || exit 0

# Is it a UI task? Calls to ui-implementer always are. For a writing agent only a brief about building or restyling an
# interface counts (ui_gate_is_ui: a UI file named, or a work verb near a UI noun; a brief whose named files are all
# non-UI files in folders passes even with framework words). Not one: the gate log records a docs-only exemption only
# when the brief has UI words, checked by asking again with a non-docs file name added (x.txt) so the docs-only rule
# cannot apply.
if [ "$writer" != "ui" ]; then
  ui_gate_is_ui "$root" "$desc
$prompt" "$pol" || { ui_is_docs_only_brief "$desc
$prompt" && ui_is_task "$root" "$desc
$prompt
x.txt" && gate_log ui-brief-check exempt "docs-only:${atype:-none}" "$(gate_log_sid "$input")"; exit 0; }
fi

# Does the brief name the profile? "UI profile", the profile file's folder, or a profile id (shipped or the project's own).
pf=$(ui_profile_path "$cwd" "$pol")
named=no
if printf '%s' "$prompt" | grep -Eiq 'ui[ _-]?profile|\.crew-chief/'; then
  named=yes
else
  ids=$(printf '%s' "$pol" | jq -r '(.profiles | keys[]), (.aliases // {} | keys[])' 2>/dev/null)
  [ -n "$pf" ] && ids="$ids
$(jq -r '.profile // empty' "$pf" 2>/dev/null)"
  for id in $ids; do
    [ -n "$id" ] && printf '%s' "$prompt" | grep -qiF -e "$id" && { named=yes; break; }
  done
fi
[ "$writer" = "ui" ] && [ "$named" = "yes" ] && exit 0

# Denied once per agent type + description + cwd (a reworded brief is the same call: the message says to send it again).
dir="$CLAUDE_PLUGIN_DATA/ui-gate"
key=$(printf '%s\n%s\n%s' "$atype" "$desc" "$cwd" | cksum 2>/dev/null | tr ' ' '-')
[ -n "$key" ] || exit 0
if [ -f "$dir/$key" ] && [ -n "$(find "$dir/$key" -mmin -240 2>/dev/null)" ]; then
  gate_log ui-brief-check passed-retry "${atype:-none}" "$(gate_log_sid "$input")"
  exit 0
fi
mkdir -p "$dir" 2>/dev/null || exit 0
: > "$dir/$key" 2>/dev/null || exit 0
find "$dir" -type f -mmin +240 -delete 2>/dev/null

{
  if [ "$writer" = "yes" ]; then
    echo "Held back once by crew-chief: this is a UI task, and UI code goes to crew-chief:ui-implementer (it gets the design skills for the project's platform at start), not to ${atype:-an agent without a type}."
  else
    echo "Held back once by crew-chief: this UI brief does not name the UI profile."
  fi
  # On a native platform (registry kind native) the web profile skills and the web rules are left out and one line names
  # the platform; elsewhere the profile is shown in full, as on the web.
  gplat=$(ui_platform "$cwd" "" "$pol")
  [ "$(ui_platform_kind "$pol" "$gplat")" = native ] || gplat=web
  if [ -n "$pf" ]; then
    echo "The project's profile ($pf):"
    ui_profile_text "$pf" "$pol" "$gplat"
  else
    pfrel=$(printf '%s' "$pol" | jq -r '.profileFile // ".crew-chief/ui-profile.json"' 2>/dev/null)
    echo "There is no UI profile yet: ask the user first. $(ui_ask_text "$pol") Write the answers to ${pfrel:-.crew-chief/ui-profile.json}."
  fi
  [ "$gplat" = web ] || echo "Platform: $(ui_platform_label "$pol" "$gplat"). The agent gets this platform's own polish checklist, visual check and motion bands at start (no CSS checklist, no browser screenshot); the brief does not repeat web rules."
  echo "Re-send the brief to crew-chief:ui-implementer naming the profile and the reference image paths (.crew-chief/refs/); the platform and profile skills are named to the agent at start, so name only unusual extra skills. If the profile file has a pages entry for the page, name that page's effective profile. If you are sure this is not UI work, send the same call again and it passes."
} >&2
gate_log ui-brief-check held "${atype:-none}" "$(gate_log_sid "$input")"
# A held call starts no agent: take back its keys (restore the file as it was before this call).
if [ -n "${bf:-}" ]; then
  if [ -f "$bf.prev" ]; then mv -f "$bf.prev" "$bf" 2>/dev/null; else rm -f "$bf" 2>/dev/null; fi
fi
exit 2
