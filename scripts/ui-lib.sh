#!/bin/sh
# crew-chief shared helpers for the UI policy (data/ui-policy.json): skill-hint.sh, subagent-start.sh and
# ui-brief-check.sh source this. Sourced, never run. Every function needs jq; callers check for it first.

# ui_policy <plugin root>: the policy as one JSON line, the shipped file with the user's
# ~/.claude/crew-chief-ui.json merged on top (objects key by key, lists and strings replaced).
# The user file is only read. Prints nothing and returns 1 when the shipped file is missing.
# In the user's "platforms" only ids of letters, digits, . _ - are kept, and a value that is not an object is dropped
# where the shipped file has an object, so a malformed entry (null, a string) cannot wipe a shipped platform.
ui_policy() {
  json_policy_merge "$1/data/ui-policy.json" "${HOME:-/nonexistent}/.claude/crew-chief-ui.json" platforms
}

# json_policy_merge <shipped file> <user file> <registry key>: the shipped JSON with the user's file merged on top
# (objects key by key, lists and strings replaced), as one line. In the user's <registry key> object only ids of
# letters, digits, . _ - are kept, and a value that is not an object is dropped where the shipped file has an object.
# Prints nothing and returns 1 when the shipped file is missing. Shared by ui_policy and stack_registry.
json_policy_merge() {
  [ -f "$1" ] || return 1
  if [ -f "$2" ] && jq -e 'type == "object"' "$2" >/dev/null 2>&1; then
    jq -c -s --arg k "$3" '.[0] as $b
      | (.[1] | if (.[$k] | type) == "object"
          then .[$k] |= with_entries(select(.key | test("^[A-Za-z0-9._-]+$")) | select(.value != null)
            | select((($b[$k][.key] | type) != "object") or ((.value | type) == "object")))
          elif has($k) then del(.[$k]) else . end) as $u
      | $b * $u' "$1" "$2" 2>/dev/null && return 0
  fi
  jq -c . "$1" 2>/dev/null
}

# jq definitions for the platform registry (policy "platforms"), put in front of the jq programs below.
# platent: the entry of an id, with the entry it "extends" merged under it ({} when there is none or it is not an object).
# platkind: web, native or unknown ("unknown", an id without a label, or no entry). A native entry's missing texts come
# from mobile-generic (natf).
_UI_PLAT_DEFS='
  def platent($pol; $id): (($pol.platforms // {}) | if type == "object" then . else {} end) as $pl
    | ($pl[$id] // {}) as $e0 | (if ($e0 | type) == "object" then $e0 else {} end) as $e
    | if ($e.extends | type) == "string" and $e.extends != $id and (($pl[$e.extends] // null) | type) == "object"
      then $pl[$e.extends] * $e else $e end;
  def platkind($pol; $id): if $id == "unknown" then "unknown"
    else platent($pol; $id) | if (.label | type) != "string" then "unknown" elif .kind == "web" then "web" else "native" end end;
  def natf($pol; $id; $f): (platent($pol; $id)[$f]) // (platent($pol; "mobile-generic")[$f]);
  # mob: the shared native texts (policy "mobile") with the entry'"'"'s own "mobile" object merged on top, so a platform
  # that is not a phone (swiftui-macos) can replace the phone items; an empty list there removes them.
  def mob($pol; $id): ((($pol.mobile // {}) | objects) // {}) * ((platent($pol; $id).mobile | objects) // {});
  def strs: if type == "array" then map(strings) elif type == "string" then [.] else [] end;
'

# ui_platform_order <policy json>: the registry's platform ids (entries with a label, "unknown" left out) by
# detect.priority (lower first; 50 when unset), then id.
ui_platform_order() {
  printf '%s' "$1" | jq -r '[(.platforms // {}) | if type == "object" then to_entries[] else empty end
    | select(.key | test("^[A-Za-z0-9._-]+$")) | select(.key != "unknown" and (.key | startswith("_") | not))
    | select((.value | type) == "object" and (.value.label | type) == "string")
    | {id: .key, p: ((.value.detect | if type == "object" then (.priority | numbers) else null end) // 50)}]
    | sort_by(.p, .id)[] | .id' 2>/dev/null
}

# ui_platform_kind <policy json> <platform id>: web, native or unknown (see platkind).
ui_platform_kind() {
  printf '%s' "$1" | jq -r --arg id "$2" "$_UI_PLAT_DEFS"' platkind(.; $id)' 2>/dev/null
}

# ui_platform_label <policy json> <platform id>: the entry's label, else the id.
ui_platform_label() {
  printf '%s' "$1" | jq -r --arg id "$2" "$_UI_PLAT_DEFS"' platent(.; $id) | (.label | strings) // $id' 2>/dev/null
}

# _ui_rules <policy json>: the registry's detect rules as tab-separated lines, by priority then id; per platform first
# its "any" lines (id, any, file, grep), then its "source" line (id, src, name, grep, depth, max), then its
# "none" lines (id, none, file, grep: a hit vetoes the platform), then its "contradicts" lines (id, not, other id). A platform without a usable "any" entry has no lines. Files and names must
# be relative globs without .. (letters, digits, . _ * ? - and / inside).
_ui_rules() {
  printf '%s' "$1" | jq -r '
    def okfile: type == "string" and test("^[A-Za-z0-9._*?-][A-Za-z0-9._*?/-]*$") and (test("\\.\\.") | not);
    def flat: gsub("[\t\n\r]"; " ");
    def clamp($lo; $hi; $d): (numbers // $d) | if . > $hi then $hi elif . < $lo then $lo else floor end | tostring;
    [(.platforms // {}) | if type == "object" then to_entries[] else empty end
      | select(.key | test("^[A-Za-z0-9._-]+$")) | select(.key != "unknown" and (.key | startswith("_") | not))
      | select((.value | type) == "object" and (.value.label | type) == "string" and (.value.detect | type) == "object")
      | {id: .key, d: .value.detect, p: ((.value.detect.priority | numbers) // 50)}]
    | sort_by(.p, .id)[]
    | .id as $id | .d as $d
    | [($d.any | if type == "array" then .[] else empty end) | select(type == "object" and (.file | okfile))
        | [$id, "any", .file, ((.grep | strings | flat) // "")]] as $any
    | select($any | length > 0)
    | ($any[]),
      (($d.source // null) | select(type == "object" and (.name | okfile) and ((.name | test("/")) | not) and (.grep | type) == "string")
        | [$id, "src", .name, (.grep | flat), (.depth | clamp(1; 8; 6)), (.max | clamp(1; 1000; 300))]),
      (($d.none // []) | if type == "array" then .[] else empty end | select(type == "object" and (.file | okfile))
        | [$id, "none", .file, ((.grep | strings | flat) // "")]),
      (($d.contradicts // []) | if type == "array" then .[] else empty end | strings | select(test("^[A-Za-z0-9._-]+$")) | [$id, "not", .])
    | join("\t")' 2>/dev/null
}

# _ui_file_hit <dir> <glob> [regex]: succeeds when a file matching the glob exists in the folder (and, with a regex, a
# regular file among them has it in its first 256 KB). A bad regex is a miss, never an error; an expanded path with a ..
# component is skipped.
_ui_file_hit() {
  for _f in "$1"/$2; do
    # A glob such as .? can expand to ..: never leave the folder.
    case "/$_f/" in (*/../*) continue ;; esac
    [ -e "$_f" ] || continue
    [ -z "$3" ] && return 0
    [ -f "$_f" ] && head -c 262144 "$_f" 2>/dev/null | grep -Eq -e "$3" 2>/dev/null && return 0
  done
  return 1
}

# _ui_src_hit <dir> <name glob> <regex> <depth> <max>: succeeds when one of the first <max> files named like the glob,
# up to <depth> levels down (hidden, build and dependency folders skipped, symlinks not followed), has the regex.
_ui_src_hit() {
  find "$1" -mindepth 1 -maxdepth "$4" \( -name '.*' -o -name node_modules -o -name Pods -o -name build -o -name DerivedData -o -name Carthage \) -prune \
    -o -type f -name "$2" -print 2>/dev/null | head -n "$5" | tr '\n' '\000' \
    | xargs -0 grep -l -m 1 -E -e "$3" 2>/dev/null | head -n 1 | grep -q .
}

# ui_roots <dir>: the directory and its git root (when different), one per line.
ui_roots() {
  printf '%s\n' "$1"
  _top=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) || _top=""
  [ -n "$_top" ] && [ "$_top" != "$1" ] && printf '%s\n' "$_top"
  return 0
}

# ui_profile_path <dir> <policy json>: the project's profile file, when there is one.
ui_profile_path() {
  _rel=$(printf '%s' "$2" | jq -r '.profileFile // ".crew-chief/ui-profile.json"' 2>/dev/null)
  [ -n "$_rel" ] || _rel=".crew-chief/ui-profile.json"
  ui_roots "$1" | while IFS= read -r _d; do
    if [ -f "$_d/$_rel" ]; then printf '%s\n' "$_d/$_rel"; break; fi
  done
}

# ui_profile_text <profile file> <policy json> [platform]: the profile in four short lines, with the policy's
# defaults for fields the file leaves out and the extra skills the profile adds. The profile's skills line is shown only
# on a platform that names the profile's skills (web and what extends it), and the real-3D web rule is left out on a
# native platform (kind native in the registry).
ui_profile_text() {
  jq -r --argjson pol "$2" --arg plat "${3:-web}" "$_UI_PLAT_DEFS"'
    (platent($pol; $plat).profileSkills == true) as $webskills
    | (platkind($pol; $plat) == "native") as $native
    | ($pol.aliases // {}) as $al
    | def canon: . as $x | if ($x | type) == "string" then ($al[$x] // $x) else $x end;
    # the policy entry for a canonical id, with a user override filed under an old name merged on top
    def defs($c): reduce (($al | to_entries | map(select(.value == $c) | .key))[] | $pol.profiles[.] // empty) as $o ($pol.profiles[$c] // {}; . * $o);
    ((.profile // "") | canon) as $p
    | defs($p) as $d
    | ("Profile: " + (if $p == "" then "(unnamed)" else $p end)
        + " | motion " + ((.motion // $d.motion // "?") | tostring)
        + " | perf budget: " + (.perfBudget // $d.perfBudget // "none set")),
      (if $webskills then "Extra skills for this profile: " + (($d.skills // []) | if length == 0 then "none" else join(", ") end) else empty end),
      (if ($d.rule // "") != "" and ($native | not) then "Profile rule: " + $d.rule else empty end),
      (if ((.notes // "") | tostring) != "" then "Notes: " + (.notes | tostring) else empty end),
      ("Reference images: " + ((.refs // []) | if length == 0 then "none recorded" else join(", ") end)),
      (if ((.pages // {}) | type == "object" and length > 0)
        then "Page overrides (a file or route that matches a key uses these instead of the default above; keys are paths or globs): "
          + ([.pages | to_entries[] | .key + " -> " + ([(if .value.profile then "profile " + (.value.profile | canon | tostring) else empty end),
              (if .value.motion != null then "motion " + (.value.motion | tostring) else empty end),
              (if .value.perfBudget then "perf budget: " + (.value.perfBudget | tostring) else empty end),
              (if .value.notes then "notes: " + (.value.notes | tostring) else empty end)] | join(", "))] | join("; "))
          + ". " + ($pol.profileDocs.rule // "")
        else empty end)' "$1" 2>/dev/null
}

# ui_profile_options <policy json>: the three profile choices for the profile question, on one line:
# "<id> = "<English label>" / "<Turkish label>" ("<English cost>" / "<Turkish cost>")" (the label is the option text,
# the cost line its description, shown in the user's language).
ui_profile_options() {
  printf '%s' "$1" | jq -r '[.profiles | to_entries[] | .key + " = \"" + (.value.label.en // .key) + "\" / \"" + (.value.label.tr // .key) + "\""
    + (if (.value.cost.en | type) == "string" then " (\"" + .value.cost.en + "\" / \"" + (.value.cost.tr // .value.cost.en) + "\")" else "" end)] | join("; ")' 2>/dev/null
}

# ui_ask_text <policy json> [short]: the questions before UI work, from the policy's "questions" (the one place that
# text lives): the intake for a big job, then the profile question with {profiles} and {refs} filled in. With "short",
# the one-line form for the write gate ({file} = the profile file).
ui_ask_text() {
  if [ "${2:-}" = short ]; then
    printf '%s' "$1" | jq -r '(.profileFile // ".crew-chief/ui-profile.json") as $f | (.questions.short // "") | gsub("\\{file\\}"; $f)' 2>/dev/null
    return 0
  fi
  _opts=$(ui_profile_options "$1")
  printf '%s' "$1" | jq -r --arg opts "$_opts" '
    ([(.reference.choices // [])[] | "\"" + .label.en + "\" / \"" + .label.tr + "\""] | join("; ")) as $refs
    | [(.questions.intake // empty), ((.questions.profile // "") | gsub("\\{profiles\\}"; $opts) | gsub("\\{refs\\}"; $refs))]
    | map(select(. != "")) | join(" ")' 2>/dev/null
}

# ui_main_text <dir> <policy json>: what the main session is told on a UI prompt. Short on purpose, one hard first
# step first; the ban list, polish checklist, motion bands, self-check and scout rules reach the agents through
# scripts/subagent-start.sh, not through this text.
ui_main_text() {
  _pf=$(ui_profile_path "$1" "$2")
  _pfrel=$(printf '%s' "$2" | jq -r '.profileFile // ".crew-chief/ui-profile.json"' 2>/dev/null)
  _models=$(ui_models_short "$2")
  if [ -n "$_pf" ]; then
    printf '%s\n' "UI task. STOP before reading or writing project files (BRIEF.md, DESIGN.md and the README may be read first): $_pf exists, so use it (page overrides win) and do not ask the profile or motion again; ask the reference question (AskUserQuestion) only if it records no refs."
    ui_profile_text "$_pf" "$2" | sed 's/^/  /'
    _intake=$(printf '%s' "$2" | jq -r '.questions.intake // empty' 2>/dev/null)
    [ -n "$_intake" ] && printf '%s\n' "$_intake"
  else
    printf '%s\n' "UI task. STOP before reading or writing project files (BRIEF.md, DESIGN.md and the README may be read first). $(ui_ask_text "$2") Write the answers to $_pfrel as {profile (the id), motion, perfBudget, notes, refs[]}."
  fi
  printf '%s\n' "Then hand ALL UI code (components, styles, pages, screens, Flutter widgets, SwiftUI views) to crew-chief:ui-implementer (or crew-chief:ui-designer first for 3+ screens, a new site or a redesign); never write UI files yourself, never use implementer or mechanic for UI."
  [ -n "$_models" ] && printf '%s\n' "$_models"
  _base=$(printf '%s' "$2" | jq -r '(.base // []) | join(" and ")' 2>/dev/null)
  printf '%s\n' "The brief names: the effective profile and motion band (the pages entry for that page) and the reference paths. The UI agents have $_base preloaded; the platform and profile skills are added automatically when the agent starts, so the brief names only unusual extras (a reference site's skill, reanimate). A UI brief without the profile is denied once."
  # A native platform (registry kind native) gets one more line; web and unknown projects get the text above unchanged.
  _plat=$(ui_platform "$1" "" "$2")
  if [ "$(ui_platform_kind "$2" "$_plat")" = native ]; then
    printf '%s\n' "Platform: $(ui_platform_label "$2" "$_plat"). The UI agents get its own polish checklist, visual check and motion rules at start (no CSS checklist, no browser screenshot), so the brief does not repeat web rules."
  fi
}

# ui_models_short <policy json>: one compact line of the "models" rules that carry a "short" label, plus the never list.
ui_models_short() {
  printf '%s' "$1" | jq -r '
    select(.models != null) | .models as $m
    | "Pass `model` and `effort` on every UI Agent call: "
      + ([$m.rules | to_entries[] | select(.key | startswith("_") | not) | .value | select(.short != null) | .short + " " + .model + "/" + .effort] | join("; "))
      + ". Never: " + ($m.never | join("; ")) + "."
      + (if ($m.saver | type) == "string" then " " + $m.saver else "" end)' 2>/dev/null
}

# ui_motion_text <policy json> [platform]: the motion bands. On a native platform the bands are the native wording
# (the entry's bands, else mobile.bands), with the native every-band line, the platform's reduce-motion rule and the
# duration hint; elsewhere the web text.
ui_motion_text() {
  printf '%s' "$1" | jq -r --arg plat "${2:-web}" "$_UI_PLAT_DEFS"'
    . as $pol
    | select(.motionBands != null)
    | if platkind($pol; $plat) == "native" then
        platent($pol; $plat) as $e
        | .motionBands
        | "Motion bands for " + $e.label + " (what the profile'"'"'s motion value allows; each band is a ceiling and a menu): "
          + ([(($e.bands // mob($pol; $plat).bands // .bands) | if type == "array" then .[] else empty end) | select(type == "object") | (.range | tostring) + " = " + (.delivers | tostring)] | join("; ")) + ". "
          + (.everyNative // .every) + " "
          + (((natf($pol; $plat; "reduceMotion") | strings) // "") | if . == "" then "" else "Reduce motion on " + $e.label + ": " + . + ". " end)
          + (((mob($pol; $plat).durations // "") | strings) // "" | if . == "" then "" else . + " " end)
          + .rule
      else .motionBands
        | "Motion bands (what the profile'"'"'s motion value allows; each band is a ceiling and a menu): "
          + ([.bands[] | .range + " = " + .delivers] | join("; ")) + ". "
          + .every + " " + .rule end' 2>/dev/null
}

# _ui_platforms_in <dir> <rules>: the platforms whose markers are in this folder itself, in detection order (the
# registry's detect rules, see _ui_rules: one "any" hit, and the "source" rule too when the platform has one); then
# every platform found drops the ones it "contradicts" (expo drops react-native and web, react-native and capacitor
# drop web, kmp drops android), except the ids in <keep> (a brief's override words, see platforms.web.overrideWords).
_ui_platforms_in() {
  _t=$(printf '\t')
  # A "none" hit vetoes a platform, except one the brief keeps (its override words).
  _keep=" $(printf '%s ' $3)"
  _hits=$({ printf '%s\n' "$2"; printf '__end%send\n' "$_t"; } | {
    _cur=""; _any=""; _src=""; _ok=""; _bad=""
    while IFS="$_t" read -r _id _k _a _b _c _e; do
      if [ "$_id" != "$_cur" ]; then
        [ -n "$_cur" ] && [ -n "$_any" ] && { [ -z "$_src" ] || [ -n "$_ok" ]; } && [ -z "$_bad" ] && printf '%s\n' "$_cur"
        _cur=$_id; _any=""; _src=""; _ok=""; _bad=""
      fi
      case "$_k" in
        (any) [ -z "$_any" ] && _ui_file_hit "$1" "$_a" "$_b" && _any=1 ;;
        (src) _src=1; [ -n "$_any" ] && _ui_src_hit "$1" "$_a" "$_b" "$_c" "$_e" && _ok=1 ;;
        (none) case "$_keep" in (*" $_id "*) ;; (*) [ -z "$_bad" ] && _ui_file_hit "$1" "$_a" "$_b" && _bad=1 ;; esac ;;
      esac
    done; })
  [ -n "$_hits" ] || return 0
  _drop=$(printf '%s\n' "$2" | awk -F '\t' -v h=" $(printf '%s' "$_hits" | tr '\n' ' ') " '$2 == "not" && index(h, " " $1 " ") { print $3 }')
  printf '%s\n' "$_hits" | while IFS= read -r _h; do
    printf '%s\n' "$_drop" | grep -qxF -e "$_h" && ! printf '%s\n' $3 | grep -qxF -e "$_h" || printf '%s\n' "$_h"
  done
  return 0
}

# _ui_platforms_below <dir> <rules>: the platforms of its subfolders one level down (a monorepo app folder; hidden and
# dependency folders skipped, first 50), unordered, one per line, each once.
_ui_platforms_below() {
  for _c in "$1"/*/; do
    case "${_c%/}" in (*/node_modules|*/Pods|*/build|*/dist|*/vendor|*/DerivedData) continue ;; esac
    [ -d "$_c" ] && printf '%s\n' "${_c%/}"
  done | head -n 50 | while IFS= read -r _c; do _ui_platforms_in "$_c" "$2" "$3"; done | awk '!s[$0]++'
}

# ui_platforms <dir> [brief platforms] [policy json]: the platforms of the nearest level that has any, in detection order
# (the registry's detect.priority): the folder, else the same for its git root. A level's own markers come first; a
# platform the brief names that they lack is added when a subfolder one level down has it. A level with no markers of
# its own uses its subfolders: one platform there is taken, several are ambiguous (a folder of unrelated projects) and
# give nothing unless the brief names one of them. Prints nothing when none is found. Without a policy argument it
# reads the policy of ${CLAUDE_PLUGIN_ROOT}. [keep]: ids a contradicting marker must not drop (the brief's overrides).
ui_platforms() {
  _pol=${3:-}
  [ -n "$_pol" ] || _pol=$(ui_policy "${CLAUDE_PLUGIN_ROOT:-/nonexistent}")
  _rules=$(_ui_rules "$_pol")
  [ -n "$_rules" ] || return 0
  _order=$(ui_platform_order "$_pol")
  ui_roots "$1" | while IFS= read -r _r; do
    _hits=$(_ui_platforms_in "$_r" "$_rules" "$4")
    _need=""
    for _p in $2; do printf '%s\n' "$_hits" | grep -qx "$_p" || _need="$_need $_p"; done
    if [ -z "$_hits" ] || [ -n "$_need" ]; then
      _below=$(_ui_platforms_below "$_r" "$_rules" "$4")
      _named=""
      for _p in $_need; do printf '%s\n' "$_below" | grep -qx "$_p" && _named="$_named
$_p"; done
      if [ -n "$_hits" ]; then
        _hits="$_hits$_named"
      elif [ -n "$_named" ]; then
        _hits=$_named
      elif [ "$(printf '%s' "$_below" | grep -c .)" -eq 1 ]; then
        _hits=$_below
      elif [ -n "$_below" ]; then
        break
      fi
    fi
    if [ -n "$_hits" ]; then
      for _p in $_order; do printf '%s\n' "$_hits" | grep -qx "$_p" && printf '%s\n' "$_p"; done
      break
    fi
  done
}

# ui_has_markers <dir> <policy json>: succeeds when the folder, a subfolder one level down, or the same for the git
# root has any platform marker (even several, which ui_platform reports as unknown).
ui_has_markers() {
  _rules=$(_ui_rules "$2")
  [ -n "$_rules" ] || return 1
  ui_roots "$1" | while IFS= read -r _r; do
    [ -n "$(_ui_platforms_in "$_r" "$_rules")$(_ui_platforms_below "$_r" "$_rules")" ] && { echo yes; break; }
  done | grep -q yes
}

# ui_platform <dir> [brief platforms] [policy json]: a registry platform id (flutter, swiftui, web, android, expo...) or
# unknown. Of the platforms the brief names (its explicit framework words, see platforms.briefWords) that the project
# has, the first by detect.priority wins; otherwise the detection order.
ui_platform() {
  _pol=${3:-}
  [ -n "$_pol" ] || _pol=$(ui_policy "${CLAUDE_PLUGIN_ROOT:-/nonexistent}")
  # "<id>:override" (the brief has one of that platform's overrideWords): that id wins and no marker drops it.
  _ovr=$(printf '%s\n' $2 | sed -n 's/:override$//p')
  _plain=$(printf '%s\n' $2 | grep -v ':' )
  _all=$(ui_platforms "$1" "$_plain" "$_pol" "$_ovr")
  [ -n "$_all" ] || { echo unknown; return 0; }
  for _p in $_ovr $(ui_platform_order "$_pol"); do
    printf '%s\n' $_ovr $_plain | grep -qx "$_p" && printf '%s\n' "$_all" | grep -qx "$_p" && { printf '%s\n' "$_p"; return 0; }
  done
  printf '%s\n' "$_all" | head -n 1
}

# ui_skill_note <plugin root> <policy json> <platform> <designer|implementer> <brief keys> <profile id> <installed json>:
# the start note's skill lines for ui-designer and ui-implementer (policy "platforms" and "briefTriggered"). Only the
# two base skills are preloaded; this names what to load. Prints only policy and catalog text, never the brief.
ui_skill_note() {
  _cat="$1/data/skill-catalog.json"
  [ -f "$_cat" ] || _cat=/dev/null
  printf '%s' "$5" | jq -R -s -r --argjson pol "$2" --arg plat "$3" --arg who "$4" --arg prof "$6" --argjson have "${7:-[]}" --slurpfile c "$_cat" "$_UI_PLAT_DEFS"'
    (split("\n") | map(select(. != ""))) as $keys
    | platent($pol; $plat) as $p
    | platkind($pol; $plat) as $kind
    | ($pol.base // []) as $base
    | ($keys | map(select(startswith("skill ")) | ltrimstr("skill "))
        | map(select(. as $s | ($pol.briefTriggered // {}) | has($s)) | select(startswith("_") | not))) as $brief
    | ("Skills: " + ($base | join(" and ")) + " are preloaded. Platform: " + ($p.label // $plat) + ".") as $head
    | " Begin your work with one line listing the skills you have (preloaded and loaded) and say if a named one is missing." as $tail
    | def load($l): if ($l | length) > 0
        then " Load now with the Skill tool: " + ($l | join(", ")) + " (plus any skill the brief names); no other skills."
        else " No other skill to load: work with the preloaded ones, plus any skill the brief names." end;
    if $p.profileSkills == true then
      ((if $p.profileSkills then ($pol.profiles[$prof].skills // []) else [] end)
        + ($p.byProfile[$prof] // [])
        + $brief
        + (if ($keys | index("redesign")) then ($p.redesign // []) else [] end)) as $l
      | ($l | reduce .[] as $s ([]; if index($s) then . else . + [$s] end)
          | map(select(. as $s | ($base | index($s)) | not))
          | map(select(. as $s | $who == "designer" or ((($p.designerOnly // []) | index($s)) | not)))) as $l
      | $head + load($l) + $tail
    elif $kind == "native" then
      # Named only when installed: the catalog category'"'"'s prefer list plus skills.load. None installed: one line with the
      # recommendation (skills.recommend, else the catalog'"'"'s first) and its install command, for the user.
      ((($c[0].categories // []) | map(select(.id == ($p.catalog // ""))) | first) // {}) as $cat
      | (($cat.prefer // [] | strs) + ($p.skills.load? // [] | strs) | reduce .[] as $s ([]; if index($s) then . else . + [$s] end)) as $cand
      | ([$cand[] | select(. as $s | $have | index($s))]) as $l
      | ([(($p.skills.recommend? // null) // ($cat.recommend // [])[0:1]) | if type == "array" then .[] else empty end
          | select(type == "object" and (.name | type) == "string" and (.install | type) == "string")]) as $rec
      | $head + load($l)
        + (if ($l | length) == 0 and ($rec | length) > 0
           then " No " + ($p.label // $plat) + " skill is installed. Recommended: "
             + ([$rec[] | .name + ", from " + (.source // "?" | tostring) + "; the user can install it with `" + .install + "`"] | join("; or "))
             + ". Do not install it yourself; mention it in your report."
           else "" end)
        + $tail + "\n" + ((natf($pol; $plat; "motion") | strings) // "")
    else $head + load([]) + $tail end' 2>/dev/null
}

# ui_brief_file <data dir> <session id> <agent type>: where ui-brief-check.sh leaves the brief keys of the last
# ui-implementer or ui-designer call for subagent-start.sh (the SubagentStart input has no prompt). Fails on an
# unusable session id or agent type.
ui_brief_file() {
  [ -n "$1" ] && [ -n "$2" ] || return 1
  case "$2" in *[!A-Za-z0-9_-]*) return 1 ;; esac
  case "$3" in
    ui-implementer|crew-chief:ui-implementer) printf '%s\n' "$1/ui-brief/$2-implementer" ;;
    ui-designer|crew-chief:ui-designer) printf '%s\n' "$1/ui-brief/$2-designer" ;;
    *) return 1 ;;
  esac
}

# ui_brief_keys <plugin root> <brief> <policy json>: what the brief asks for, as fixed keys only (never its text), one per
# line: "skill <name>" for each briefTriggered skill whose words it has, "redesign" when it has a ui-redesign word of the
# catalog, "platform <id>" for each platform it names (platforms.briefWords), and "profile <id>" when it names exactly
# one profile (an old alias counts as its new id).
ui_brief_keys() {
  _cat="$1/data/skill-catalog.json"
  [ -f "$_cat" ] || _cat=/dev/null
  printf '%s' "$2" | jq -R -s -r --argjson pol "$3" --slurpfile c "$_cat" '
    def esc: gsub("(?<c>[.*+?^$(){}|\\[\\]\\\\])"; "\\" + .c);
    def lower: gsub("Ç"; "ç") | gsub("Ğ"; "ğ") | gsub("İ"; "i") | gsub("Ö"; "ö") | gsub("Ş"; "ş") | gsub("Ü"; "ü") | ascii_downcase;
    def hit($p; $words): any($words[]?; (. | lower) as $w
      | select(($w | rtrimstr("*")) != "")
      | ($p | test("(?<![[:alnum:]])" + ($w | rtrimstr("*") | esc) + (if ($w | endswith("*")) then "" else "(?![[:alnum:]])" end))));
    # Words the plugin itself puts in a brief do not count: the profile labels, perf budgets and rules, "motion 3",
    # and negated forms (no animation, without motion, animasyonsuz, hareketsiz, geçişsiz).
    ([($pol.profiles // {})[] | (.label.en?, .label.tr?, .cost.en?, .cost.tr?, .perfBudget?, .rule?) | strings | lower | esc | select(. != "")]) as $own
    | (lower) as $p0
    | (reduce $own[] as $s ($p0; gsub($s; " "))
       | gsub("(motion|hareket)[[:space:]]*(band|level|value|bandı|seviyesi|seviye)?[[:space:]]*[:=]?[[:space:]]*[0-9]+"; " ")
       | gsub("(?<![[:alnum:]])(no|without|not|any)[[:space:]]+(an?[[:space:]]+)?(animations?|motion|transitions?)(?![[:alnum:]])"; " ")
       | gsub("(animasyonsuz|hareketsiz|geçişsiz|gecissiz)"; " ")) as $p
    | ($pol.aliases // {}) as $al
    | ([($pol.briefTriggered // {}) | to_entries[] | select(.key | startswith("_") | not) | select(hit($p; .value)) | "skill " + .key]
      + (if any(($c[0].categories // [])[]; .id == "ui-redesign" and hit($p; .keywords)) then ["redesign"] else [] end)
      + [($pol.platforms.briefWords // {}) | to_entries[] | select(.key | startswith("_") | not) | select(hit($p; .value)) | "platform " + .key]
      + [($pol.platforms // {}) | to_entries[] | select(.key | test("^[A-Za-z0-9._-]+$")) | select((.value | type) == "object")
          | select(((.value.overrideWords // []) | type) == "array" and hit($p; .value.overrideWords)) | "platform " + .key + ":override"]
      + ([(($pol.profiles // {}) | keys[]), ($al | keys[])] | map(select(. as $id | hit($p; [$id]))) | map($al[.] // .) | unique
          | if length == 1 then ["profile " + .[0]] else [] end))[]' 2>/dev/null
}

# ui_selfcheck_text <policy json> [platform]: ui-implementer's mandatory visual check. Web (and unknown): the browser
# self-check (selfCheck, with ui-shot.mjs). A native platform: its own check methods (the entry's check, else
# mobile-generic's) plus the shared mobile.check steps, with the "visual check NOT run" rule.
ui_selfcheck_text() {
  printf '%s' "$1" | jq -r --arg plat "${2:-web}" "$_UI_PLAT_DEFS"'
    . as $pol
    | select(.selfCheck != null)
    | if platkind($pol; $plat) == "native" then
        (mob($pol; $plat) as $m | ($m.checkSetup // [] | strs) + (natf($pol; $plat; "check") | strs) + ($m.check // [] | strs)) as $steps
        | "Visual check on " + platent($pol; $plat).label + " before you report done (mandatory; this platform'"'"'s check replaces the web screenshot script): "
          + ($steps | to_entries | map((.key + 1 | tostring) + ") " + .value) | join(" "))
          + " " + ((mob($pol; $plat).report // "") | strings) + " " + (.selfCheck.ignore // "")
      else .selfCheck
        | "Visual self-check before you report done (mandatory): " + (.steps | to_entries | map((.key + 1 | tostring) + ") " + .value) | join(" ")) + " " + .report + " " + .ignore end' 2>/dev/null
}

# ui_rules_text <policy json> [platform]: the ban list, the logo rule and the polish checklist, as text for an agent.
# A native platform gets its own checklist (the entry's polish, the shared mobile.polish and its reduce-motion rule)
# instead of the web one; a web platform with polishExtra (capacitor) gets those items after the web ones.
ui_rules_text() {
  printf '%s' "$1" | jq -r --arg plat "${2:-web}" "$_UI_PLAT_DEFS"'
    . as $pol | platent($pol; $plat) as $e | (platkind($pol; $plat) == "native") as $nat
    | mob($pol; $plat) as $m
    | "Default look to avoid (" +((if $nat then $m.bannedDefaults else null end // .bannedDefaults) | join("; ")) + "). "
      + (if $nat then $m.bannedNote else null end // .bannedNote),
    .logos,
    (if platkind($pol; $plat) == "native" then
       "Polish checklist for " + $e.label + " (native: the web CSS checklist does not apply here):",
       (((natf($pol; $plat; "polish") | strs) + (mob($pol; $plat).polish // [] | strs)
         + ((natf($pol; $plat; "reduceMotion") | strings) // "" | if . == "" then [] else ["honour the system reduce-motion setting: " + .] end))
        | map("- " + .) | join("\n"))
     else
       "Polish checklist (" + .polishChecklist.credit + "):",
       ((.polishChecklist.items + ($e.polishExtra // [] | strs)) | map("- " + .) | join("\n"))
     end)' 2>/dev/null
}

# ui_names_file <text>: succeeds when the text names a UI file (.tsx .jsx .vue .svelte .css .scss .html, a Dart
# file with widget/screen words). skill-hint.sh and ui_is_task share it, so the hint and the Agent gate agree.
# A reference to a crew-chief:ui-* agent is not a UI word.
ui_names_file() {
  _t=$(printf '%s' "$1" | sed -E 's#(crew-chief:)?ui-(smoke|tester|implementer|designer|scout)##g')
  printf '%s' "$_t" | grep -Eiq '\.(tsx|jsx|vue|svelte|css|scss|html)([^A-Za-z0-9]|$)' && return 0
  printf '%s' "$_t" | grep -Eiq '\.dart([^A-Za-z0-9]|$)' && printf '%s' "$_t" | grep -Eiq 'widget|screen|page|layout|theme|button|ekran' && return 0
  return 1
}

# ui_file_path_is_ui <path>: succeeds when the path's extension is a UI file one (.tsx .jsx .vue .svelte .css .scss
# .html .dart). Dart is only a candidate: the Write gate then looks at the content (ui_dart_is_widget).
ui_file_path_is_ui() {
  printf '%s' "$1" | grep -Eiq '\.(tsx|jsx|vue|svelte|css|scss|html|dart)$'
}

# ui_dart_is_widget <text>: succeeds when Dart source looks like a Flutter widget or screen.
ui_dart_is_widget() {
  printf '%s' "$1" | grep -Eq 'package:flutter/(material|widgets|cupertino)|extends[[:space:]]+(StatelessWidget|StatefulWidget|State<|ConsumerWidget|ConsumerStatefulWidget|HookWidget)'
}

# ui_says_no_code <text>: succeeds when the brief says no code or source is written (Turkish or English).
ui_says_no_code() {
  printf '%s' "$1" | grep -Eiq '(^|[^[:alnum:]])(kod(u)?[[:space:]]+(yazma|yazmay|değiştirme|değiştirmey|değil|yazılmayacak)|kaynak([[:space:]]+kod(u)?)?[[:space:]]+(değiştirme|yazma|değiştirmey|dokunma)|(do[[:space:]]+not|don.t|never|without)[[:space:]]+(write|writing|modify|modifying|change|changing|edit|editing|touch|touching)[[:space:]]+(any[[:space:]]+|the[[:space:]]+)?(code|source)|no[[:space:]]+(code|source[[:space:]]+(code[[:space:]]+)?(change|edit|modif))|(research|docs|documentation|planning)[ -]only|araştırma)'
}

# ui_is_docs_only_brief <text>: succeeds when the brief says no code or source is written (Turkish or English) AND every
# file it names is a .md file under a docs/, reports/ or crew-chief-reports/ folder, with at least one such file. Any
# other named file (code, UI, config, a .md elsewhere) or no named file at all makes it fail, so the UI words decide.
ui_is_docs_only_brief() {
  ui_says_no_code "$1" || return 1
  _files=$(printf '%s' "$1" | grep -Eio '[[:alnum:]_./~-]+\.(md|mdx|json|ya?ml|toml|txt|csv|xml|ini|tsx|jsx|vue|svelte|css|scss|html|dart|swift|ts|js|mjs|py|sh|kt|java|go|rs|rb)')
  [ -n "$_files" ] || return 1
  for _f in $_files; do
    case "$_f" in
      *.md|*.MD) printf '%s' "$_f" | grep -Eiq '(^|/)(docs|reports|crew-chief-reports)/' || return 1 ;;
      *) return 1 ;;
    esac
  done
  return 0
}

# ui_is_task <plugin root> <text> [policy json]: succeeds when the text is a UI task: it names UI files (see
# ui_names_file), SwiftUI, or has one of the UI keywords of the catalog categories marked "uiPolicy". A reference to a
# crew-chief:ui-* agent is not a UI word. A research or planning brief that says no code is written and names only docs
# or .md files as its output is not a UI task (ui_is_docs_only_brief).
ui_is_task() {
  _text=$(printf '%s' "$2" | sed -E 's#(crew-chief:)?ui-(smoke|tester|implementer|designer|scout)##g')
  ui_is_docs_only_brief "$_text" && return 1
  ui_names_file "$_text" && return 0
  printf '%s' "$_text" | grep -Eiq '(^|[^A-Za-z0-9])swiftui' && return 0
  [ -f "$1/data/skill-catalog.json" ] || return 1
  printf '%s' "$_text" | jq -R -s -e --slurpfile c "$1/data/skill-catalog.json" "$_UI_KW_DEFS"'
    (lower) as $p | any($c[0].categories[] | select(.uiPolicy == true); hit($p))' >/dev/null 2>&1
}

# jq definitions for a catalog category's keyword match, put in front of a jq program (ui_is_task and skill-hint.sh, so
# the hint and the Agent gate agree). hit($p): $p (already lower-cased) has one of the category's "keywords" as a whole
# word (a trailing * matches a word prefix), or one of its "nearKeywords" groups: a word of "words" with a word of
# "near" within three words, either order. A nearKeywords word alone (ön yüz, the front face of a charm) is not a hit.
_UI_KW_DEFS='
  def esc: gsub("(?<c>[.*+?^$(){}|\\[\\]\\\\])"; "\\" + .c);
  def lower: gsub("Ç"; "ç") | gsub("Ğ"; "ğ") | gsub("İ"; "i") | gsub("Ö"; "ö") | gsub("Ş"; "ş") | gsub("Ü"; "ü") | ascii_downcase;
  def kwalt($l): [$l[]? | strings | lower | select((rtrimstr("*")) != "")
    | (rtrimstr("*") | esc | gsub(" "; "[[:space:]]+")) + (if endswith("*") then "[[:alnum:]]*" else "" end)] | join("|");
  def nearhit($p0): any(.nearKeywords[]? | objects; kwalt(.words) as $a | kwalt(.near) as $b | kwalt(.notWords) as $x
    # notWords (ön yüzey, the front surface) are taken out first, so the prefix of words cannot match them
    | (if $x == "" then $p0 else ($p0 | gsub("(?<![[:alnum:]])(" + $x + ")"; " ")) end) as $p
    | $a != "" and $b != ""
    and ($p | test("(?<![[:alnum:]])(" + $a + ")(?![[:alnum:]])([^[:alnum:]]+[[:alnum:]]+){0,3}?[^[:alnum:]]+(" + $b + ")(?![[:alnum:]])")
      or test("(?<![[:alnum:]])(" + $b + ")(?![[:alnum:]])([^[:alnum:]]+[[:alnum:]]+){0,3}?[^[:alnum:]]+(" + $a + ")(?![[:alnum:]])")));
  def hit($p): any(.keywords[]?; . as $k | ($k | lower) as $w
      | select(($w | rtrimstr("*")) != "")
      | ($p | test("(?<![[:alnum:]])" + ($w | rtrimstr("*") | esc) + (if ($w | endswith("*")) then "" else "(?![[:alnum:]])" end))))
    or nearhit($p);
'

# ui_gate_is_ui <plugin root> <text> <policy json>: the Agent gate's stricter test for a brief to a writing agent (policy
# "uiGate", whose comment gives the order of the rules): succeeds only when the brief is about building or restyling an
# interface. Not UI: a docs-only brief (ui_is_docs_only_brief). UI: a named UI file (by extension, a UI folder in the
# path, or a Dart, Swift or Kotlin path with a view word). UI: a work verb near a UI noun (not inside a file path, not
# "screen size", "page count" and the like). Not UI: every named file is non-UI (a non-UI folder such as scripts/,
# data/, tests/, api/, docs/ in its path, a .md .txt .json .csv .yml .toml .lock file in any folder, or a root .md file
# in a brief that does not say no code). Otherwise ui_is_task decides, on the text without file
# paths (and without framework names when files are named).
ui_gate_is_ui() {
  _gt=$(printf '%s' "$2" | sed -E 's#(crew-chief:)?ui-(smoke|tester|implementer|designer|scout)##g')
  ui_is_docs_only_brief "$_gt" && return 1
  _gnc=false
  ui_says_no_code "$_gt" && _gnc=true
  _gv=$(printf '%s' "$_gt" | jq -R -s -r --argjson pol "$3" --argjson nocode "$_gnc" '
    def esc: gsub("(?<c>[.*+?^$(){}|\\[\\]\\\\])"; "\\" + .c);
    def lower: gsub("Ç"; "ç") | gsub("Ğ"; "ğ") | gsub("İ"; "i") | gsub("Ö"; "ö") | gsub("Ş"; "ş") | gsub("Ü"; "ü") | ascii_downcase;
    def alt($l): [$l[]? | strings | lower | select((rtrimstr("*")) != "")
      | (rtrimstr("*") | esc | gsub(" "; "[[:space:]]+")) + (if endswith("*") then "[[:alnum:]]*" else "" end)] | join("|");
    def words($l): "(?<![[:alnum:]_])(" + alt($l) + ")(?![[:alnum:]_])";
    def lst($l): [$l[]? | strings | lower];
    ($pol.uiGate // {}) as $g
    | . as $orig
    | lower as $p
    | lst($g.uiFolders // []) as $uidirs | lst($g.nonUiFolders // []) as $nodirs
    | (alt($g.viewStems // [])) as $stems
    | "[[:alnum:]_./~*-]*[[:alnum:]_-]\\.(?:tsx|jsx|vue|svelte|css|scss|html|dart|swift|kt|md|mdx|json|ya?ml|toml|txt|csv|xml|ini|ts|js|mjs|cjs|py|sh|java|go|rs|rb|sql|gradle|kts|lock|php|cs)(?![[:alnum:]])" as $fre
    # The file paths in their original case (a camelCase hump in a Swift or Kotlin name is a word boundary).
    | [$orig | scan("(?i)" + $fre) | select(lower | test("^(next|node|vue|nuxt|three|react|express|d3|chart|alpine|ember|solid|svelte)\\.js$") | not)] as $files
    | def dirs: lower | split("/") | .[:-1] | map(select(. != "" and . != "." and . != "~"));
      def stem: split("/") | last | sub("\\.[^.]*$"; "");
      # A Dart, Swift or Kotlin file is a view when its name ENDS in a view word at a word boundary (start, _ . -, or a
      # camelCase hump): SettingsView.swift, onboarding_screen.dart; not ReviewRepository.kt, pager.dart, UserViewModel.swift.
      def viewname: $stems != "" and (stem | test("(^|[_.-]|(?<=[[:lower:][:digit:]])(?=[[:upper:]]))(?i:" + $stems + ")s?$"))
        and (stem | test("(?i)(view_?model|_vm)$") | not);
      def uifile: (lower | test("\\.(tsx|jsx|vue|svelte|css|scss|html)$"))
        or (dirs | any(.[]; . as $d | $uidirs | index($d)))
        or ((lower | test("\\.(dart|swift|kt)$")) and viewname);
      # A notes or data file (.md .mdx .txt .json .csv .yml .yaml .toml .lock) in any folder is non-UI (uifile, checked
      # first, already caught one under a uiFolders folder); at the root only a .md file is, and not in a no-code brief.
      def nonui: (dirs | any(.[]; . as $d | $nodirs | index($d)))
        or ((dirs | length) > 0 and (lower | test("\\.(mdx?|txt|json|csv|ya?ml|toml|lock)$")))
        or (($nocode | not) and (lower | test("\\.mdx?$")) and (dirs | length) == 0);
      def testfile: (dirs | any(.[]; . == "test" or . == "tests" or . == "__tests__" or . == "spec"))
        or (split("/") | last | lower | test("(_test|\\.test|_spec|\\.spec)\\.[a-z]+$|^test_"));
      ($p | gsub($fre; " ")) as $p1
      # Browser context: the brief names files, every one is non-UI, and it uses a browser tool (Chrome, a tab, a
      # screenshot, the search box, a mcp__claude-in-chrome__ tool): a research or verification brief that reads pages.
      # There the browser words are dropped, and a weak verb (add, update, ekle) counts with a web-page noun (page, sayfa)
      # only before it ("add a settings page"), not after it ("open the page and add the result to docs/x.json").
      | (($files | length) > 0 and all($files[]; nonui)
          and ($p1 | test("mcp__claude-in-chrome__") or (($g.browserWords // []) != [] and test(words($g.browserWords))))) as $browser
      # A view in a backend file (Django views.py, a .sql file) or a database view is not a screen.
      | ((($files | length) > 0 and all($files[]; lower | test("\\.(py|rb|php|go|java|cs|sql)$")))
          or (($g.viewNotWith // []) != [] and ($p1 | test(words($g.viewNotWith))))) as $dbview
      | ($p1
          | if $browser then gsub("mcp__claude-in-chrome__[[:alnum:]_]*"; " ")
              | if ($g.browserWords // []) != [] then gsub(words($g.browserWords); " ") else . end else . end
          | if ($g.nounNever // []) != [] then gsub(words($g.nounNever); " ") else . end
          | if $dbview and ($g.viewNouns // []) != [] then gsub(words($g.viewNouns); " ") else . end
          | if ($g.nounNotAfter // []) != [] then gsub(words($g.nounNotAfter) + "[[:space:]]+" + words($g.uiNouns + $g.softNouns); " ") else . end
          | if ($g.nounNotBefore // []) != [] then gsub(words($g.uiNouns + $g.softNouns) + "[[:space:]]+" + words($g.nounNotBefore); " ") else . end) as $clean
      | def near($v; $n): $v != "" and $n != ""
          and ($clean | test("(?<![[:alnum:]_])(" + $v + ")(?![[:alnum:]_])([^[:alnum:]]+[[:alnum:]]+){0,3}?[^[:alnum:]_]+(" + $n + ")(?![[:alnum:]_])")
            or test("(?<![[:alnum:]_])(" + $n + ")(?![[:alnum:]_])([^[:alnum:]]+[[:alnum:]]+){0,3}?[^[:alnum:]_]+(" + $v + ")(?![[:alnum:]_])"));
        def before($v; $n): $v != "" and $n != ""
          and ($clean | test("(?<![[:alnum:]_])(" + $v + ")(?![[:alnum:]_])([^[:alnum:]]+[[:alnum:]]+){0,3}?[^[:alnum:]_]+(" + $n + ")(?![[:alnum:]_])"));
        def objfirst($v; $n): $v != "" and $n != ""
          and ($clean | test("(?<![[:alnum:]_])(" + $n + ")(?![[:alnum:]_])([^[:alnum:]]+[[:alnum:]]+){0,1}?[^[:alnum:]_]+(" + $v + ")(?![[:alnum:]_])"));
        def minus($a; $b): [($a // [])[] | select(. as $x | ($b // []) | index($x) | not)];
        # The verb rule. In browser context a weak verb counts with a web-page noun only in its object position: an
        # English one before the noun (within three words), a Turkish one right after it (at most one word between).
        def worknear: if $browser then
            (($g.browserWeakVerbs // []) + ($g.browserWeakVerbsObjectFirst // [])) as $weak
            | near(alt(minus($g.workVerbs; $weak)); alt($g.uiNouns // []))
            or near(alt($g.workVerbs // []); alt(minus($g.uiNouns; $g.browserPageNouns)))
            or before(alt($g.browserWeakVerbs // []); alt($g.browserPageNouns // []))
            or objfirst(alt($g.browserWeakVerbsObjectFirst // []); alt($g.browserPageNouns // []))
          else near(alt($g.workVerbs // []); alt($g.uiNouns // [])) end;
      if any($files[]; uifile) then "ui"
      elif ($g.noUi // []) != [] and ($clean | test(words($g.noUi))) then "no"
      elif ($files | length) > 0 and all($files[]; nonui or testfile) and any($files[]; testfile) then "no"
      elif worknear or near(alt($g.styleVerbs // []); alt($g.softNouns // [])) then "ui"
      elif ($files | length) > 0 and all($files[]; nonui) then "no"
      elif ($files | length) == 0 then "keywords\n" + $clean
      else "keywords\n" + (if ($g.weakWords // []) != [] then $clean | gsub(words($g.weakWords); " ") else $clean end) end' 2>/dev/null)
  case "$_gv" in
    ui) return 0 ;;
    no) return 1 ;;
    keywords*) ui_is_task "$1" "$(printf '%s' "$_gv" | sed '1d')" ;;
    *) ui_is_task "$1" "$_gt" ;;
  esac
}
