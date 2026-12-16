#!/bin/sh
# crew-chief UserPromptSubmit hook: when the prompt is about a kind of work that has a known good
# skill, and that skill is installed, remind Claude to load it first.
#
# Why: Claude picks skills from one-line descriptions that get cut when many are installed, so a
# matching skill is sometimes never loaded. This adds a one-line hint to the prompt (hook output
# "additionalContext"); it is advice, not enforcement.
#
# Rules:
#   - a category in data/skill-catalog.json matches when one of its keywords is a whole word in the prompt
#     (a keyword ending in * matches as a word prefix, so arayüz* also matches arayüzü); the first
#     installed skill from its "prefer" list is hinted
#   - at most two hints per prompt, and each category once per session (marker in ${CLAUDE_PLUGIN_DATA})
#   - the brief offer (catalog category "kickoff", offer crew-chief:crew-brief) has no keywords: on the first 3
#     prompts of a session a short note asks Claude to judge itself whether the request starts a new project or a
#     large feature and, if so, to ask with AskUserQuestion before starting. No note in the home directory, without
#     a data folder, while this session's night runs, or once the offer was shown in this session
#     (offers/<session8>/brief.seen, written by offer-seen.sh). With BRIEF.md or docs/briefs/ the note offers a
#     feature brief only. A user catalog entry {"id": "kickoff", "disabled": true} turns it off.
#   - a prompt that names a UI file (index.html, *.tsx, *.vue, *.css, ...; scripts/ui-lib.sh ui_names_file) counts as ui-build
#   - a category with "uiPolicy": true (ui-build, ui-redesign) gives the UI rules of data/ui-policy.json (route to
#     crew-chief:ui-implementer, profile, reference step, brief contents) instead of the one-line skill hint
#   - nothing for slash commands, an empty prompt, turns the harness makes itself ([SYSTEM NOTIFICATION..., <task-notification>,
#     <system-reminder>), or when no preferred skill is installed
#   - your own categories go in ~/.claude/crew-chief-skills.json ({"categories": [...]}, same shape as
#     the catalog; the same id replaces the shipped one, "disabled": true removes it)
#   - CREW_CHIEF_SKILL_HINTS=off turns it off
# Needs jq; without it this does nothing. Never blocks, prints only the hook JSON.

input=$(cat)
[ "${CREW_CHIEF_SKILL_HINTS:-on}" = "off" ] && exit 0
command -v jq >/dev/null 2>&1 || exit 0

here=$(dirname "$0")
root="${CLAUDE_PLUGIN_ROOT:-$here/..}"
catalog="$root/data/skill-catalog.json"
[ -f "$catalog" ] || exit 0
. "$here/skill-lib.sh"

prompt=$(printf '%s' "$input" | jq -r '.prompt // empty' 2>/dev/null)
case "$prompt" in ''|/*) exit 0 ;; esac
# Turns the harness makes itself (background task notices, system notifications) are not the user's prompts: no hint,
# no brief note, and no once-per-session record or counter for them.
case "$(printf '%s' "$prompt" | sed -e '1,/[^[:space:]]/{/^[[:space:]]*$/d;}' -e '1s/^[[:space:]]*//')" in
  '[SYSTEM NOTIFICATION'*|'<task-notification'*|'<system-reminder'*|'<cross-session-message'*|'[Cross-session'*) exit 0 ;;
esac
# A message from another session (its text quotes that session's work, not this user's request) is not a prompt either.
case "$prompt" in *'<task-notification>'*|*'<cross-session-message'*) exit 0 ;; esac
session=$(printf '%s' "$input" | jq -r '.session_id // empty' 2>/dev/null)
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty' 2>/dev/null)
[ -n "$cwd" ] || cwd=$(pwd)

user="${HOME:-/nonexistent}/.claude/crew-chief-skills.json"
if [ -f "$user" ] && jq -e '.categories | type == "array"' "$user" >/dev/null 2>&1; then
  cats=$(jq -c -s '(.[0].categories + .[1].categories)' "$user" "$catalog" 2>/dev/null)
else
  cats=$(jq -c '.categories' "$catalog" 2>/dev/null)
fi
[ -n "$cats" ] || exit 0

marker=""
done_ids='[]'
if [ -n "$session" ] && [ -n "${CLAUDE_PLUGIN_DATA:-}" ]; then
  case "$session" in *[!A-Za-z0-9_-]*) session="" ;; esac
  if [ -n "$session" ]; then
    marker="$CLAUDE_PLUGIN_DATA/skill-hints/$session"
    [ -f "$marker" ] && done_ids=$(jq -R -s -c 'split("\n") | map(select(. != ""))' "$marker" 2>/dev/null)
    [ -n "$done_ids" ] || done_ids='[]'
  fi
fi

# The brief offer note (see the header). The model judges the request; there is no keyword list.
proj=$(git -C "$cwd" rev-parse --show-toplevel 2>/dev/null) || proj="$cwd"
briefnote=""
if [ -n "$session" ] && [ -n "${CLAUDE_PLUGIN_DATA:-}" ] && [ "$proj" != "${HOME:-/nonexistent}" ] \
   && [ "$(printf '%s' "$cats" | jq -r 'unique_by(.id) | any(.[]; .id == "kickoff" and .offer != null and ((.disabled // false) | not))' 2>/dev/null)" = "true" ]; then
  odir="$CLAUDE_PLUGIN_DATA/offers/$(printf '%s' "$session" | cut -c1-8)"
  mkdir -p "$odir" 2>/dev/null
  n=$(cat "$odir/prompts" 2>/dev/null)
  case "$n" in ''|*[!0-9]*) n=0 ;; esac
  n=$((n + 1))
  printf '%s\n' "$n" > "$odir/prompts" 2>/dev/null
  touch "$odir" 2>/dev/null  # the 14-day prune below goes by the folder's mtime: keep an active session's folder
  night=""
  if [ -f "$CLAUDE_PLUGIN_DATA/night/$session" ]; then
    nd=$(head -n 1 "$CLAUDE_PLUGIN_DATA/night/$session" 2>/dev/null)
    case "$(jq -r '.status // empty' "$nd/state.json" 2>/dev/null)" in opening|armed|wrapup) night=1 ;; esac
  fi
  if [ "$n" -le 3 ] && [ -z "$night" ] && [ ! -e "$odir/brief.seen" ]; then
    what="whether this request starts a NEW project or a LARGE new feature (new screens or modules, several files, a new capability)"
    if [ -e "$proj/BRIEF.md" ] || [ -n "$(ls -A "$proj/docs/briefs" 2>/dev/null)" ]; then
      what="whether this request is clearly a LARGE new feature (new screens or modules, several files, a new capability); this project already has a brief, so offer only a feature brief (docs/briefs/<slug>.md)"
    fi
    briefnote="<crew-chief-brief-offer>
Judge yourself, in any language, $what. If it is, BEFORE starting ask with AskUserQuestion whether to write a brief first with the crew-chief:crew-brief skill (name crew-brief in the question): two options, yes (brief first) and no (start now), each with a one-sentence consequence; if you ask an AskUserQuestion anyway, add it there as one more question. Run the skill only on yes. For a small change, a fix, an edit or a question, say nothing about it. Do NOT ask, just do the work, when the request describes a long autonomous or unattended job (overnight, all night, until done, in the background, a loop, every N minutes, a schedule, \"I am leaving\", \"I am going to sleep\") or the run is non-interactive.
</crew-chief-brief-offer>"
    # Safety net when the dialog is not seen by the PostToolUse hook: an answer that names crew-brief also counts.
    printf '%s\n\n' 'crew-brief' > "$odir/pending-brief" 2>/dev/null
  fi
fi
# Offer folders of sessions idle for 14 days go, also when the kickoff offer is off (other hooks write there too).
if [ -n "${CLAUDE_PLUGIN_DATA:-}" ] && [ -d "$CLAUDE_PLUGIN_DATA/offers" ]; then
  find "$CLAUDE_PLUGIN_DATA/offers" -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} + 2>/dev/null
fi

installed=$(installed_skills "$cwd" | sort -u | jq -R -s -c 'split("\n") | map(select(. != ""))' 2>/dev/null)
[ -n "$installed" ] || installed='[]'

# A prompt that names a UI file (index.html, App.tsx, ...) counts as UI work too (ui-build), even with no UI word in it.
. "$here/ui-lib.sh"
fileui=false
ui_names_file "$prompt" && fileui=true

out=$(printf '%s' "$prompt" | jq -R -s -c --argjson fileui "$fileui" --argjson cats "$cats" --argjson have "$installed" --argjson done "$done_ids" "$_UI_KW_DEFS"'
  (lower) as $p
  | [ $cats | unique_by(.id)[]
      | select((.disabled // false) | not)
      | select(.offer == null)
      | select(.id as $i | ($done | index($i)) | not)
      | select(hit($p) or ($fileui and .id == "ui-build"))
      | . as $c
      | (if $c.uiPolicy == true then "crew-chief:frontend-design" else ([ $c.prefer[]? | select(. as $s | $have | index($s)) ] | first) end) as $skill
      | select($skill != null)
      | {id: $c.id, label: ($c.label // $c.id), skill: $skill, ui: ($c.uiPolicy == true)} ]
  # The UI categories (one UI text) do not count toward the two skill hints, so the UI rules always survive.
  | [.[] | select(.ui)] + ([.[] | select(.ui | not)][0:2])
  | if length == 0 then empty else . end' 2>/dev/null)
[ -n "$out" ] || out='[]'

if [ -n "$marker" ] && [ "$out" != '[]' ]; then
  mkdir -p "${marker%/*}" 2>/dev/null
  printf '%s' "$out" | jq -r '.[].id' >> "$marker" 2>/dev/null
  find "${marker%/*}" -type f -mtime +14 -delete 2>/dev/null
fi
[ "$out" != '[]' ] || [ -n "$briefnote" ] || exit 0

# A UI category (uiPolicy) gets the UI rules from data/ui-policy.json instead of the one-line skill hint;
# when the policy cannot be read it falls back to that line.
uitext=""
if printf '%s' "$out" | jq -e 'any(.[]; .ui)' >/dev/null 2>&1; then
  pol=$(ui_policy "$root")
  [ -n "$pol" ] && uitext=$(ui_main_text "$cwd" "$pol")
fi

# The brief note goes after the skill hint and the UI rules (the UI rules' first line must stay first).
printf '%s' "$out" | jq -c --arg uitext "$uitext" --arg brief "$briefnote" '
  def isui: .ui and $uitext != "";
  def line: "This looks like " + .label + " work: load the " + .skill + " skill (Skill tool) before you start, unless it clearly does not apply.";
  ([ .[] | select(isui | not) | line ] + (if any(.[]; isui) then [$uitext] else [] end)) as $lines
  | {hookSpecificOutput: {hookEventName: "UserPromptSubmit",
    additionalContext: ([
      (if length > 0 then "<crew-chief-skill-hint>\n"
        + ($lines | join("\n"))
        + (if any(.[]; isui | not) then "\nWhen you hand part of it to a subagent, name the skill in the brief." else "" end)
        + "\n</crew-chief-skill-hint>" else empty end),
      (if $brief != "" then $brief else empty end)] | join("\n"))}}' 2>/dev/null
exit 0
