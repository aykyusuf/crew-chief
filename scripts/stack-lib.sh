#!/bin/sh
# crew-chief stack note helpers (data/stacks.json): subagent-start.sh and stack-brief-check.sh source this after
# ui-lib.sh (it reuses its policy merge and its file matcher). Sourced, never run. Every function needs jq; callers
# check for it first. Variables are prefixed _st_ so they do not clash with ui-lib.sh's globals.

# stack_registry <plugin root>: data/stacks.json with the user's ~/.claude/crew-chief-stacks.json merged on top (the
# same merge as ui_policy: objects key by key, malformed "stacks" entries dropped), as one JSON line.
stack_registry() {
  json_policy_merge "$1/data/stacks.json" "${HOME:-/nonexistent}/.claude/crew-chief-stacks.json" stacks
}

# stack_role <agent type>: the agent type without the crew-chief: prefix when it is one of the seven non-UI agents that
# get a stack note; fails otherwise.
stack_role() {
  case "$1" in
    implementer|implementer-hard|reviewer|security-reviewer|planner|verifier|deep-reader) printf '%s\n' "$1" ;;
    crew-chief:implementer|crew-chief:implementer-hard|crew-chief:reviewer|crew-chief:security-reviewer|crew-chief:planner|crew-chief:verifier|crew-chief:deep-reader)
      printf '%s\n' "${1#crew-chief:}" ;;
    *) return 1 ;;
  esac
}

# stack_brief_file <data dir> <session id> <agent type>: where stack-brief-check.sh leaves the stack ids a brief names,
# for subagent-start.sh (whose input has no brief). Fails on an unusable session id or another agent type.
stack_brief_file() {
  [ -n "$1" ] && [ -n "$2" ] || return 1
  case "$2" in *[!A-Za-z0-9_-]*) return 1 ;; esac
  _st_r=$(stack_role "$3") || return 1
  printf '%s\n' "$1/stack-brief/$2-$_st_r"
}

# _st_rules <registry json> <ui policy json>: the registry flattened into the UI matcher's rule lines (see _ui_rules in
# ui-lib.sh). A sub-stack becomes "<stack>.<sub>" with its parent's priority. detectFrom pulls the "any" and "source"
# rules of the named UI platforms, so their regexes live in one place.
_st_rules() {
  _st_ui=${2:-}
  printf '%s' "$_st_ui" | jq -e 'type == "object"' >/dev/null 2>&1 || _st_ui='{}'
  _st_flat=$(printf '%s' "$1" | jq -c --argjson ui "$_st_ui" '
    def okent: type == "object" and (.label | type) == "string";
    (($ui.platforms // {}) | if type == "object" then . else {} end) as $up
    | {platforms: ([(.stacks // {}) | if type == "object" then to_entries[] else empty end
        | select(.key | test("^[A-Za-z0-9_-]+$")) | select(.value | okent)
        | .key as $id | .value as $s
        | (($s.detect | objects) // {}) as $d
        | [($s.detectFrom | if type == "string" then [.] elif type == "array" then . else [] end)[] | strings
            | ($up[.] | objects | .detect | objects) // empty] as $from
        | ([$from[] | (.any | arrays // [])[]] + (($d.any | arrays) // [])) as $any
        | ([$from[] | .source | objects] | first) as $src
        | ({priority: (($d.priority | numbers) // 50), any: $any, contradicts: (($d.contradicts | arrays) // [])}
            + (if $src then {source: $src} else {} end)) as $det
        | {key: $id, value: {label: $s.label, detect: $det}},
          (($s.subs | objects) // {} | to_entries[] | select(.key | test("^[A-Za-z0-9_-]+$")) | select(.value | okent)
            | .value as $sub
            | {key: ($id + "." + .key), value: {label: $sub.label, detect: {priority: $det.priority,
                any: (if ($sub.any | type) == "array" then $sub.any
                      elif ($sub.grep | type) == "string" then [$any[] | objects | {file: .file, grep: $sub.grep}]
                      else [] end)}}})
      ] | from_entries)}' 2>/dev/null) || return 0
  [ -n "$_st_flat" ] && _ui_rules "$_st_flat"
}

# stack_dirs <dir> <registry json>: the folders to look at, one per line: the folder itself, its standard app folders
# (scan.standard), the children of the group folders (scan.groups: apps/*, packages/*, services/*), then every other
# immediate child. Hidden folders, symlinks and scan.skip names are left out; at most scan.maxDirs folders in all.
stack_dirs() {
  _st_max=$(printf '%s' "$2" | jq -r '(.scan.maxDirs | numbers | floor) // 60' 2>/dev/null)
  case "$_st_max" in ''|*[!0-9]*) _st_max=60 ;; esac
  _st_skip=" $(printf '%s' "$2" | jq -r '(.scan.skip // []) | if type == "array" then map(strings) else [] end | join(" ")' 2>/dev/null) "
  {
    printf '%s\n' "$1"
    printf '%s' "$2" | jq -r '(.scan.standard // []) | if type == "array" then .[] else empty end | strings | select(test("^[A-Za-z0-9_-][A-Za-z0-9._-]*$"))' 2>/dev/null \
      | while IFS= read -r _st_n; do [ -d "$1/$_st_n" ] && [ ! -L "$1/$_st_n" ] && printf '%s\n' "$1/$_st_n"; done
    printf '%s' "$2" | jq -r '(.scan.groups // []) | if type == "array" then .[] else empty end | strings | select(test("^[A-Za-z0-9_-][A-Za-z0-9._-]*$"))' 2>/dev/null \
      | while IFS= read -r _st_n; do
          [ -d "$1/$_st_n" ] && [ ! -L "$1/$_st_n" ] || continue
          for _st_c in "$1/$_st_n"/*/; do _st_c=${_st_c%/}; [ -d "$_st_c" ] && [ ! -L "$_st_c" ] && printf '%s\n' "$_st_c"; done
        done
    for _st_c in "$1"/*/; do _st_c=${_st_c%/}; [ -d "$_st_c" ] && [ ! -L "$_st_c" ] && printf '%s\n' "$_st_c"; done
  } | awk -v skip="$_st_skip" -v top="$1" '
      { n = $0; sub(/.*\//, "", n) }
      $0 != top && (substr(n, 1, 1) == "." || index(skip, " " n " ")) { next }
      !seen[$0]++' | head -n "$_st_max"
}

# _st_src_scan <dir> <regex> <depth> <max files> <name glob>...: succeeds when one of the first <max files> source files
# (by the name globs, up to <depth> levels down, under 256 KB, hidden, skipped, test, fixture and docs folders pruned,
# symlinks not followed) has the regex. A bad regex is a miss.
_st_src_scan() {
  _st_dir=$1; _st_re=$2; _st_dep=$3; _st_mx=$4
  shift 4
  [ "$#" -gt 0 ] || return 1
  _st_first=1
  for _st_g in "$@"; do
    if [ -n "$_st_first" ]; then set -- "$@" -name "$_st_g"; _st_first=""; else set -- "$@" -o -name "$_st_g"; fi
    shift
  done
  find "$_st_dir" -mindepth 1 -maxdepth "$_st_dep" \( -name '.*' -o -name node_modules -o -name vendor -o -name build -o -name dist \
      -o -name .dart_tool -o -name Pods -o -name venv -o -name __pycache__ -o -name target -o -name DerivedData \
      -o -name test -o -name tests -o -name __tests__ -o -name spec -o -name fixtures -o -name docs -o -name examples \) -prune \
    -o -type f -size -256k \( "$@" \) -print 2>/dev/null | head -n "$_st_mx" | tr '\n' '\000' \
    | xargs -0 grep -l -m 1 -E -e "$_st_re" 2>/dev/null | head -n 1 | grep -q .
}

# _st_rules_in <dir> <rule lines>: the rule lines that can hit in this folder, in their order: an "any" line is kept only
# when the first part of its glob (before any /) matches a name in the folder; other lines are always kept. Saves the
# shell glob of every rule in every folder (two forks instead of a few hundred function calls). The answer is kept per
# distinct glob part, and a part without * or ? is looked up by exact name, so only the wildcard parts scan the names
# (a large flat folder would otherwise test every name against every rule line).
_st_rules_in() {
  ls -A "$1" 2>/dev/null | _st_r=$2 awk -F '\t' '
    function g2re(g,   i, c, r) {
      r = "^"
      for (i = 1; i <= length(g); i++) {
        c = substr(g, i, 1)
        if (c == "*") r = r ".*"; else if (c == "?") r = r "."; else if (c ~ /[A-Za-z0-9_]/) r = r c; else r = r "[" c "]"
      }
      return r "$"
    }
    { names[$0] = 1 }
    END {
      n = split(ENVIRON["_st_r"], lines, "\n")
      for (i = 1; i <= n; i++) {
        if (lines[i] == "") continue
        split(lines[i], f, "\t")
        if (f[2] != "any") { print lines[i]; continue }
        g = f[3]; sub(/\/.*/, "", g)
        if (!(g in hit)) {
          if (g !~ /[*?]/) hit[g] = (g in names)
          else { r = g2re(g); hit[g] = 0; for (x in names) if (x ~ r) { hit[g] = 1; break } }
        }
        if (hit[g]) print lines[i]
      }
    }'
}

# stack_detect <dir> <registry json> <ui policy json>: the stack ids found, by detect.priority (lower first), one per
# line; a sub-stack as "<stack>.<sub>", only with its parent. A stack with a sourceScan that no file rule found is then
# looked for in the source files of <dir>.
stack_detect() {
  _st_rl=$(_st_rules "$2" "$3")
  [ -n "$_st_rl" ] || return 0
  # android/, ios/, macos/, windows/ and linux/ inside a Flutter or React Native project are that project's own native
  # shell (Gradle, Xcode, the desktop runners' CMake and C++), not a second stack.
  _st_hits=$(stack_dirs "$1" "$2" | while IFS= read -r _st_d; do
    _st_o=$(_ui_platforms_in "$_st_d" "$(_st_rules_in "$_st_d" "$_st_rl")" "")
    if [ -n "$_st_o" ] && [ "$_st_d" != "$1" ]; then
      case "${_st_d##*/}" in
        (android|ios|macos|windows|linux)
          _ui_platforms_in "${_st_d%/*}" "$(_st_rules_in "${_st_d%/*}" "$_st_rl")" "" | grep -qxE 'flutter-dart|react-native-expo' \
            && _st_o=$(printf '%s\n' "$_st_o" | grep -vxE 'kotlin-android|swift-ios|cpp|java|kotlin-server') ;;
      esac
    fi
    [ -n "$_st_o" ] && printf '%s\n' "$_st_o"
  done | awk '!s[$0]++')
  _st_tab=$(printf '\t')
  _st_scans=$(printf '%s' "$2" | jq -r '
    def clamp($lo; $hi; $d): (numbers // $d) | if . > $hi then $hi elif . < $lo then $lo else floor end | tostring;
    (.stacks // {}) | if type == "object" then to_entries[] else empty end
    | select(.key | test("^[A-Za-z0-9_-]+$")) | select((.value | type) == "object" and (.value.label | type) == "string")
    | select((.value.sourceScan | type) == "object" and (.value.sourceScan.grep | type) == "string")
    | .key as $id | .value.sourceScan as $s
    | [($s.names // []) | if type == "array" then .[] else empty end | strings | select(test("^[A-Za-z0-9._*?-]+$"))] as $n
    | select($n | length > 0)
    | [$id, ($s.grep | gsub("[\t\n\r]"; " ")), ($s.depth | clamp(1; 6; 4)), ($s.maxFiles | clamp(1; 1000; 300)), ($n | join(" "))] | join("\t")' 2>/dev/null)
  if [ -n "$_st_scans" ]; then
    _st_more=$(printf '%s\n' "$_st_scans" | while IFS="$_st_tab" read -r _st_id _st_re _st_dep _st_mx _st_names; do
      printf '%s\n' "$_st_hits" | grep -qxF -e "$_st_id" && continue
      # The name list holds only glob characters checked above, so splitting it on spaces is safe; set -f stops expansion.
      set -f
      # shellcheck disable=SC2086
      _st_src_scan "$1" "$_st_re" "$_st_dep" "$_st_mx" $_st_names && printf '%s\n' "$_st_id"
      set +f
    done)
    [ -n "$_st_more" ] && _st_hits="$_st_hits
$_st_more"
  fi
  [ -n "$_st_hits" ] || return 0
  # In registry order; a sub-stack only with its parent. One awk instead of a grep per id. Plain Java is dropped
  # project-wide when Spring Boot or Kotlin/JVM is found (a multi-module build has plain modules next to the Spring one).
  printf '%s\n' "$_st_rl" | cut -f1 | _st_h=$_st_hits awk '
    BEGIN { n = split(ENVIRON["_st_h"], h, "\n"); for (i = 1; i <= n; i++) hit[h[i]] = 1
            if (("java-spring" in hit) || ("kotlin-server" in hit)) delete hit["java"] }
    !s[$0]++ && ($0 in hit) { p = $0; sub(/\..*/, "", p); if (p in hit) print }'
}

# stack_brief_ids <brief> <registry json>: the stack ids whose briefWords the brief has (a sub-stack's words give the
# sub id and its parent), one per line, sorted. Only fixed ids, never the brief's text.
stack_brief_ids() {
  printf '%s' "$1" | jq -R -s -r --argjson reg "$2" '
    def esc: gsub("(?<c>[.*+?^$(){}|\\[\\]\\\\])"; "\\" + .c);
    def lower: gsub("Ç"; "ç") | gsub("Ğ"; "ğ") | gsub("İ"; "i") | gsub("Ö"; "ö") | gsub("Ş"; "ş") | gsub("Ü"; "ü") | ascii_downcase;
    def hit($p; $words): any(($words | if type == "array" then .[] else empty end) | strings; (. | lower) as $w
      | select(($w | rtrimstr("*")) != "")
      | ($p | test("(?<![[:alnum:]])" + ($w | rtrimstr("*") | esc) + (if ($w | endswith("*")) then "" else "(?![[:alnum:]])" end))));
    lower as $p
    | [($reg.stacks // {}) | if type == "object" then to_entries[] else empty end
        | select(.key | test("^[A-Za-z0-9_-]+$")) | select((.value | type) == "object" and (.value.label | type) == "string")
        | .key as $id
        | (if hit($p; .value.briefWords) then $id else empty end),
          ((.value.subs | objects) // {} | to_entries[] | select(.key | test("^[A-Za-z0-9_-]+$"))
            | select((.value | type) == "object" and (.value.label | type) == "string") | select(hit($p; .value.briefWords))
            | $id, ($id + "." + .key))]
    | unique[]' 2>/dev/null
}

# stack_note <plugin root> <registry json> <role> <ids, one per line> <files|brief|none> <installed skills json> [line]:
# the "crew-chief stack note" block for one role (roles.<role> picks the note lists). Notes come for at most caps.stacks
# stacks by priority (rolePriority.<role> can move stacks for one role) and the whole block stays within caps.chars; what is left out is named in one line. Then the
# installed catalog skills of every stack found (also one whose notes were left out), or one line with what the user can install. [line] is added as is.
# Note strings that start with TODO-content are placeholders and are skipped. Prints nothing for an unknown role.
stack_note() {
  _st_cat="$1/data/skill-catalog.json"
  [ -f "$_st_cat" ] || _st_cat=/dev/null
  printf '%s' "$4" | jq -R -s -r --argjson reg "$2" --arg role "$3" --arg src "$5" --argjson have "${6:-[]}" --arg extra "${7:-}" --slurpfile c "$_st_cat" '
    def strs: if type == "array" then map(strings) elif type == "string" then [.] else [] end;
    def real: map(select(startswith("TODO-content") | not) | select(test("^[[:space:]]*$") | not));
    def uniq: reduce .[] as $x ([]; if index([$x]) then . else . + [$x] end);
    (split("\n") | map(select(. != ""))) as $ids
    | (($reg.roles // {})[$role] | strs) as $lists
    | select((($reg.roles // {}) | has($role)))
    | (($reg.caps.stacks | numbers) // 5) as $maxs | (($reg.caps.chars | numbers) // 2200) as $maxc
    | (($reg.stacks // {}) | if type == "object" then . else {} end) as $S
    | ((($reg.rolePriority // {})[$role] | objects) // {}) as $rp
    | [$ids[] | select(contains(".") | not) | select(($S[.] | type) == "object" and ($S[.].label | type) == "string")] as $par
    | def subs($p): [$ids[] | select(startswith($p + ".")) | ltrimstr($p + ".") | select((($S[$p].subs // {})[.] | type) == "object")];
      def sube($p; $s): $S[$p].subs[$s];
      def lbl($p): $S[$p].label + (subs($p) | map(sube($p; .).label | strings) | if length > 0 then " (" + join(", ") + ")" else "" end);
      def bullets($n): [$lists[] as $l | (($n | objects | .[$l]) // [] | strs | real)[]];
      def section($p): ($S[$p].notes | objects // {}) as $n
        | ((($n.all // "") | strs | real) | join(" ")) as $all
        | (bullets($n) | map("  - " + .)) as $own
        | ([subs($p)[] as $s | (sube($p; $s).notes | objects // {}) as $sn | (sube($p; $s).label) as $sl
            | ((($sn.all // "") | strs | real) + bullets($sn))[] | "  - " + $sl + ": " + .]) as $sub
        | if $all == "" and ($own | length) == 0 and ($sub | length) == 0 then null
          else (["- " + lbl($p) + (if $all == "" then "" else ": " + $all end)] + $own + $sub | join("\n")) end;
      def catids($p): [($S[$p].catalog | strings), (subs($p)[] as $s | sube($p; $s).catalog | strings)];
      def skills($ps): ([$ps[] | catids(.)[]] | uniq) as $cids
        | [$cids[] as $id | (($c[0].categories // []) | map(select(.id == $id)) | first) // empty] as $cats
        | ([$cats[] | (.prefer // [] | strs)[] | select(. as $s | $have | index([$s]))] | uniq) as $inst
        | ([$cats[] | select(([(.prefer // [] | strs)[] | select(. as $s | $have | index([$s]))] | length) == 0)
            | ((.recommend // []) | if type == "array" then .[0:1][] else empty end | objects | .name | strings)] | uniq) as $rec
        # The roles that write (roles.<role> has "write") load them now; the read-only roles only get the names.
        | [(if ($inst | length) == 0 then empty
            elif ($lists | index("write")) then "Load now with the Skill tool: " + ($inst | join(", ")) + "."
            else "Available if relevant to the task (load one with the Skill tool only when the task needs it): " + ($inst | join(", ")) + "." end),
           (if ($rec | length) > 0 then "recommended, user can install: " + ($rec | join("; ")) else empty end)];
    def prio($p): ($S[$p].detect | objects | .priority | numbers) // 50;
    (if $src == "none" or ($par | length) == 0 then
       "crew-chief stack note: no known stack found in the project files. Identify the stack yourself from the files you read, say which in your report, and do not assume skills you have not seen."
     elif $src == "brief" then
       "crew-chief stack note: the folder has no stack files yet; the brief names " + ($par | map(lbl(.)) | join(", ")) + ". Check this against the files you create or read and say in your report if it differs."
     else "crew-chief stack note: this project uses " + ($par | map(lbl(.)) | join(", ")) + " (found in its files)."
       # Only side stacks (priority 40 and up: CI, databases, infra, money): the language is still unknown.
       + (if all($par[]; prio(.) >= 40) then " Identify the language yourself from the files you read and say so in your report." else "" end) end) as $head
    # Notes in this role order: rolePriority.<role>.<id> replaces the stack priority (ties keep the registry order).
    | [$par[] | {p: ., s: section(.)} | select(.s != null)] as $secs0
    | ($secs0 | to_entries | sort_by([(($rp[.value.p] | numbers) // prio(.value.p)), prio(.value.p), .key]) | map(.value)) as $secs
    | ($secs[0:$maxs]) as $cand
    | ([$extra | select(. != "")]) as $tail
    | def fits($k): ([$head] + [$cand[0:$k][] | .s] + skills($par)
          + (if ($secs | length) > $k then ["Notes left out (limit: " + ($maxs | tostring) + " stacks, " + ($maxc | tostring) + " characters; the last in this role'"'"'s order go first): " + ($secs[$k:] | map($S[.p].label) | join(", ")) + "."] else [] end)
          + $tail | join("\n"));
    ([range($cand | length; -1; -1) | select((fits(.) | length) <= $maxc)] | first // 0) as $k
    | fits($k) | .[0:$maxc]' 2>/dev/null
}

# stack_start_note <plugin root> <dir> <agent type> <hook input json>: the whole stack block for subagent-start.sh, or
# nothing for another agent type or a missing registry. Uses (and consumes, once per start) the ids stack-brief-check.sh
# left for this session and role; they count only when the project files show no stack.
stack_start_note() {
  _st_role=$(stack_role "$3") || return 0
  _st_reg=$(stack_registry "$1")
  [ -n "$_st_reg" ] || return 0
  _st_bids=""
  _st_bf=$(stack_brief_file "${CLAUDE_PLUGIN_DATA:-}" "$(printf '%s' "$4" | jq -r '.session_id // empty' 2>/dev/null)" "$3") && {
    _st_bn=0
    if [ -f "$_st_bf" ] && [ -n "$(find "$_st_bf" -mmin -10 2>/dev/null)" ]; then
      _st_bids=$(sed -n 's/^stack \([A-Za-z0-9._-][A-Za-z0-9._-]*\)$/\1/p' "$_st_bf" 2>/dev/null)
      _st_bn=$(sed -n 's/^starts \([0-9][0-9]*\)$/\1/p' "$_st_bf" 2>/dev/null | head -n 1)
      case "$_st_bn" in ''|*[!0-9]*) _st_bn=1 ;; esac
    fi
    if [ "$_st_bn" -gt 1 ]; then
      { printf '%s\n' "$_st_bids" | grep -v '^$' | sed 's/^/stack /'; printf 'starts %s\n' "$((_st_bn - 1))"; } > "$_st_bf.tmp" 2>/dev/null && mv -f "$_st_bf.tmp" "$_st_bf" 2>/dev/null
    else
      rm -f "$_st_bf" 2>/dev/null
    fi
  }
  _st_ids=$(stack_detect "$2" "$_st_reg" "$(ui_policy "$1")")
  _st_src=files
  if [ -z "$_st_ids" ]; then
    _st_src=none
    if [ -n "$_st_bids" ]; then
      # Keep the registry's order (priority) for the brief's ids too.
      _st_ids=$(_st_rules "$_st_reg" "$(ui_policy "$1")" | cut -f1 | awk '!s[$0]++' | while IFS= read -r _st_id; do
        printf '%s\n' "$_st_bids" | grep -qxF -e "$_st_id" && printf '%s\n' "$_st_id"
      done)
      [ -n "$_st_ids" ] && _st_src=brief
    fi
  fi
  . "$(dirname "$0")/skill-lib.sh"
  _st_have=$(installed_skills "$2" | sort -u | jq -R -s -c 'split("\n") | map(select(. != ""))' 2>/dev/null)
  _st_extra=""
  if [ "$_st_role" = security-reviewer ] && printf '%s\n' "$_st_have" | grep -q '"security-audit"' \
    && ! sed -n '/^---$/,/^---$/p' "$1/agents/security-reviewer.md" 2>/dev/null | grep -Eq '^[[:space:]]*-[[:space:]]*(crew-chief:)?security-audit[[:space:]]*$'; then
    _st_extra="For a large or risky change load crew-chief:security-audit (you hold it already)."
  fi
  stack_note "$1" "$_st_reg" "$_st_role" "$_st_ids" "$_st_src" "${_st_have:-[]}" "$_st_extra"
}
