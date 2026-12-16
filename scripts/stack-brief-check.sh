#!/bin/sh
# crew-chief PreToolUse hook (matcher Agent): for the agents that get the stack note (implementer, implementer-hard,
# reviewer, security-reviewer, planner, verifier, deep-reader; with or without the crew-chief: prefix) it leaves the
# stack ids the brief names (data/stacks.json briefWords; fixed ids only, never the brief's text) in
# ${CLAUDE_PLUGIN_DATA}/stack-brief/<session>-<agent> for subagent-start.sh, whose input has no brief. They are used
# only when the project files show no stack (an empty folder for a new project). Parallel calls of one type merge
# their ids and count their starts; the file is good for ten minutes and each start uses it once.
#
# Never blocks and prints nothing: needs jq and ${CLAUDE_PLUGIN_DATA}; without them, or when the input cannot be
# parsed, it does nothing.

input=$(cat)
command -v jq >/dev/null 2>&1 || exit 0
[ -n "${CLAUDE_PLUGIN_DATA:-}" ] || exit 0
printf '%s' "$input" | jq -e 'type == "object"' >/dev/null 2>&1 || exit 0

here=$(dirname "$0")
root="${CLAUDE_PLUGIN_ROOT:-$here/..}"
[ -f "$here/stack-lib.sh" ] || exit 0
. "$here/ui-lib.sh"
. "$here/stack-lib.sh"

atype=$(printf '%s' "$input" | jq -r '.tool_input.subagent_type // empty' 2>/dev/null)
bf=$(stack_brief_file "$CLAUDE_PLUGIN_DATA" "$(printf '%s' "$input" | jq -r '.session_id // empty' 2>/dev/null)" "$atype") || exit 0
reg=$(stack_registry "$root")
[ -n "$reg" ] || exit 0
mkdir -p "${bf%/*}" 2>/dev/null || exit 0

ids=$(stack_brief_ids "$(printf '%s' "$input" | jq -r '(.tool_input.description // "") + "\n" + (.tool_input.prompt // "")' 2>/dev/null)" "$reg")
bn=1
if [ -f "$bf" ] && [ -n "$(find "$bf" -mmin -10 2>/dev/null)" ]; then
  # A fresh file from a parallel call of the same type: merge the ids (union) and raise the count of pending starts,
  # so every start of that batch gets the union.
  bn=$(sed -n 's/^starts \([0-9][0-9]*\)$/\1/p' "$bf" 2>/dev/null | head -n 1)
  case "$bn" in ''|*[!0-9]*) bn=0 ;; esac
  bn=$((bn + 1))
  ids="$ids
$(sed -n 's/^stack \([A-Za-z0-9._-][A-Za-z0-9._-]*\)$/\1/p' "$bf" 2>/dev/null)"
elif [ -z "$ids" ]; then
  # Nothing named and nothing pending: no file.
  rm -f "$bf" 2>/dev/null
  exit 0
fi
{ printf '%s\n' "$ids" | grep -E '^[A-Za-z0-9._-]+$' | sort -u | sed 's/^/stack /'; printf 'starts %s\n' "$bn"; } > "$bf.tmp" 2>/dev/null && mv -f "$bf.tmp" "$bf" 2>/dev/null
find "${bf%/*}" -type f -mmin +240 -delete 2>/dev/null
exit 0
