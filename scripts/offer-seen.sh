#!/bin/sh
# crew-chief "offer shown" recorder. An offer is recorded only after the user could see it, never when it is injected.
#
#   offer-seen.sh ask    PostToolUse hook (matcher AskUserQuestion): when the question or its options name the brief offer
#                        (crew-brief, or "brief first"), write $CLAUDE_PLUGIN_DATA/offers/<session8>/brief.seen. A yes and a no both
#                        mean it was shown, so the brief note (skill-hint.sh) is not added again in this session.
#   offer-seen.sh stop   Stop hook: for each pending file of this session (offers/<session8>/pending-<kind>, written by
#                        the hook that injected the offer: line 1 a fixed token Claude was told to write, line 2 the record
#                        line), when the token is in last_assistant_message, write the record and remove the pending file.
#                        Kinds and their records: brief -> brief.seen; night.<name> -> night-reports-shown.tsv;
#                        handoff-check -> handoff-checks.tsv. The record file comes from the kind, never from the file.
#
# Per-session files only (no shared file is read and rewritten). Prints nothing and always exits 0: any output or exit 2
# from a Stop hook would keep the turn going. Needs jq; without it this does nothing.

exec >/dev/null 2>&1
mode=${1:-}
input=$(cat)
[ -n "${CLAUDE_PLUGIN_DATA:-}" ] || exit 0
sid=$(printf '%s' "$input" | grep -oE '"session_id"[[:space:]]*:[[:space:]]*"[A-Za-z0-9_-]+"' | head -n 1 | sed -E 's/.*"([A-Za-z0-9_-]+)"$/\1/')
case "$sid" in ''|*[!A-Za-z0-9_-]*) exit 0 ;; esac
sid8=$(printf '%s' "$sid" | cut -c1-8)
dir="$CLAUDE_PLUGIN_DATA/offers/$sid8"

case "$mode" in
  ask)
    command -v jq >/dev/null 2>&1 || exit 0
    [ "$(printf '%s' "$input" | jq -r '.tool_name // empty' 2>/dev/null)" = "AskUserQuestion" ] || exit 0
    text=$(printf '%s' "$input" | jq -r '[.tool_input // {} | .. | strings] | join("\n")' 2>/dev/null)
    # Only the brief offer itself: crew-brief, or "brief first" (not any question that says "brief", e.g. "Brief summary?").
    printf '%s' "$text" | grep -qiE 'crew-brief|brief first' || exit 0
    mkdir -p "$dir" && : > "$dir/brief.seen"
    rm -f "$dir/pending-brief"
    ;;
  stop)
    set -- "$dir"/pending-*
    [ -e "$1" ] || exit 0
    command -v jq >/dev/null 2>&1 || exit 0
    [ "$(printf '%s' "$input" | jq -r 'if .stop_hook_active == true then "true" else "false" end' 2>/dev/null)" = "false" ] || exit 0
    msg=$(printf '%s' "$input" | jq -r '.last_assistant_message // empty | strings' 2>/dev/null)
    [ -n "$msg" ] || exit 0
    for f in "$dir"/pending-*; do
      [ -f "$f" ] || continue
      token=$(sed -n 1p "$f" 2>/dev/null)
      line=$(sed -n 2p "$f" 2>/dev/null)
      [ -n "$token" ] || continue
      printf '%s' "$msg" | grep -qiF -- "$token" || continue
      case "${f##*/pending-}" in
        brief) : > "$dir/brief.seen" ;;
        night.*) [ -n "$line" ] && printf '%s\n' "$line" >> "$CLAUDE_PLUGIN_DATA/night-reports-shown.tsv" ;;
        handoff-check) [ -n "$line" ] && printf '%s\n' "$line" >> "$CLAUDE_PLUGIN_DATA/handoff-checks.tsv" ;;
        *) continue ;;
      esac
      rm -f "$f"
    done
    ;;
esac
exit 0
