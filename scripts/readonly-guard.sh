#!/bin/sh
# crew-chief read-only guard (PreToolUse hook, matcher: Bash|Write|Edit|NotebookEdit|MultiEdit).
#
# Blocks Bash commands that modify files, git state, or installed software when
# they come from one of crew-chief's read-only agents (scanner, deep-reader,
# reviewer, security-reviewer, verifier, researcher, browser-researcher, critic, planner, ui-smoke, ui-designer, ui-scout). Reading, listing, and running tests stay allowed.
# (browser-researcher's browser calls are limited by scripts/browser-guard.sh; here it is a read-only agent like researcher.)
#
# File tools: the only write a read-only agent may make is a Write into the crew-chief
# reports folder, ${TMPDIR:-/tmp}/crew-chief-reports (a long report goes there, a short
# summary goes back to the caller). Any other path, any Edit, a relative path, a dot
# segment, or a symlink out of the folder is blocked.
# The one exception is ui-designer: its design spec is a Write of a .md file under .crew-chief/design/
# in the project (the hook input's cwd or its git root), with the same path checks; it may not write
# to the reports folder, and Edit stays blocked.
# The same goes for ui-scout, with .crew-chief/refs/ and the file types .md .png .jpg .jpeg .webp (its
# REFS.md and screenshots). Its one Bash write is a headless Chrome screenshot into that folder: a single
# simple command with allow-listed flags and an http(s) URL (see scout_chrome); everything else it
# runs is checked like any other read-only agent's commands.
#
# Usage:
#   readonly-guard.sh            plugin hook: acts only when agent_type is
#                                crew-chief:scanner, :deep-reader, :reviewer, :security-reviewer, :ui-smoke, :planner, :ui-designer, or :ui-scout
#   readonly-guard.sh --project  project settings hook (/crew-setup install):
#                                acts when agent_type is scanner, deep-reader, planner,
#                                reviewer, security-reviewer, ui-smoke, ui-designer, or ui-scout
#   readonly-guard.sh --always   acts on every call it receives (for a hook in
#                                an agent's own frontmatter)
#
# Exit 0 = allow, exit 2 = block (Claude Code shows stderr to the agent).
# Reads the hook input with jq when available, otherwise with sed (which turns JSON \n escapes back
# into line breaks, so a second line of a command is still checked). Everything
# runs from this one file.

input=$(cat)

# Print a top-level string field of the hook input ("agent_type") or the
# command of a Bash call ("tool_input.command").
field() {
  if command -v jq >/dev/null 2>&1; then
    printf '%s' "$input" | jq -r ".$1 // empty" 2>/dev/null
    return
  fi
  name=${1##*.}
  # JSON escapes are decoded in one pass: an escaped backslash is parked in a placeholder first, so a
  # literal backslash followed by n in the command is not mistaken for a line break.
  park=$(printf '\001')
  printf '%s' "$input" | tr '\n' ' ' |
    sed -nE 's/.*"'"$name"'"[[:space:]]*:[[:space:]]*"(([^"\\]|\\.)*)".*/\1/p' |
    sed -e "s/\\\\\\\\/$park/g" -e 's/\\n/\
/g' -e 's/\\t/	/g' -e 's/\\"/"/g' -e "s/$park/\\\\/g"
}

case "$1" in
  --always) ;;
  --project)
    case "$(field agent_type)" in
      scanner|deep-reader|reviewer|security-reviewer|verifier|researcher|browser-researcher|critic|ui-smoke|planner|ui-designer|ui-scout) ;;
      *) exit 0 ;;
    esac ;;
  *)
    case "$(field agent_type)" in
      crew-chief:scanner|crew-chief:deep-reader|crew-chief:reviewer|crew-chief:security-reviewer|crew-chief:verifier|crew-chief:researcher|crew-chief:browser-researcher|crew-chief:critic|crew-chief:ui-smoke|crew-chief:planner|crew-chief:ui-designer|crew-chief:ui-scout) ;;
      *) exit 0 ;;
    esac ;;
esac

tool=$(field tool_name)
agent=$(field agent_type)
agent=${agent#crew-chief:}

# A Write to the reports folder is the one file write a read-only agent may do.
file_write() {
  rd=$(printf '%s' "${TMPDIR:-/tmp}" | tr -s '/')
  rd="${rd%/}/crew-chief-reports"
  deny() {
    echo "Blocked by crew-chief: this agent is read-only ($1). It may write reports only under $rd." >&2
    exit 2
  }
  [ "$tool" = "Write" ] || deny "only Write into the reports folder is allowed"
  target=$(field tool_input.file_path)
  target=$(printf '%s' "$target" | tr -s '/')   # TMPDIR often ends in a slash, so paths may hold //
  case "$target" in /*) ;; *) deny "the path must be absolute" ;; esac
  case "$target" in */../*|*/..|*/./*|*/.) deny "no dot segments in the path" ;; esac
  [ -L "$rd" ] && deny "the reports folder is a symlink"
  mkdir -p "$rd" 2>/dev/null && chmod 700 "$rd" 2>/dev/null
  [ -d "$rd" ] && [ -O "$rd" ] || deny "the reports folder is not owned by you"
  phys=$(cd "$rd" 2>/dev/null && pwd -P) || deny "the reports folder is unavailable"
  case "$target" in "$rd"/*|"$phys"/*) ;; *) deny "outside the reports folder" ;; esac
  [ -L "$target" ] && deny "the target is a symlink"
  anc=$(dirname "$target")
  while [ ! -d "$anc" ]; do
    [ -L "$anc" ] && deny "a path component is a dangling symlink"
    anc=$(dirname "$anc")
  done
  real=$(cd "$anc" 2>/dev/null && pwd -P) || deny "the folder is unavailable"
  case "$real" in "$phys"|"$phys"/*) ;; *) deny "the path resolves outside the reports folder" ;; esac
  exit 0
}

# ui-designer's design spec: Write of <project>/.crew-chief/design/<name>.md and nothing else. The project is the
# hook input's cwd (CLAUDE_PROJECT_DIR when there is none) or its git root. The nearest existing folder of the
# target is resolved physically (so a symlinked .crew-chief or design folder that leads out is caught) and
# the rest of the path, which has no dot segments, must stay under .crew-chief/design.
# in_project_folder <absolute path> <folder under the project>: succeeds when the path stays under
# <project>/<folder>/. The project is the hook input's cwd (CLAUDE_PROJECT_DIR when there is none) or its git
# root. The nearest existing folder of the target is resolved physically (so a symlinked .crew-chief or
# subfolder that leads out is caught) and the rest of the path, which has no dot segments, must stay under
# the folder. On failure it sets scope_why.
in_project_folder() {
  scope_why=""
  _t=$1
  _sub=$2
  case "$_t" in /*) ;; *) scope_why="the path must be absolute"; return 1 ;; esac
  case "$_t" in */../*|*/..|*/./*|*/.) scope_why="no dot segments in the path"; return 1 ;; esac
  [ -L "$_t" ] && { scope_why="the target is a symlink"; return 1; }
  proj=$(field cwd)
  [ -n "$proj" ] || proj=${CLAUDE_PROJECT_DIR:-}
  [ -n "$proj" ] && [ -d "$proj" ] || { scope_why="the project folder is unknown"; return 1; }
  roots=$(cd "$proj" 2>/dev/null && pwd -P)
  top=$(git -C "$proj" rev-parse --show-toplevel 2>/dev/null) && roots="$roots
$(cd "$top" 2>/dev/null && pwd -P)"
  anc=$(dirname "$_t")
  rest=${_t#"$anc"}
  while [ ! -d "$anc" ]; do
    [ -L "$anc" ] && { scope_why="a path component is a dangling symlink"; return 1; }
    next=$(dirname "$anc")
    rest=${_t#"$next"}
    anc=$next
  done
  real=$(cd "$anc" 2>/dev/null && pwd -P) || { scope_why="the folder is unavailable"; return 1; }
  resolved="$real$rest"
  oldifs=$IFS
  IFS='
'
  for r in $roots; do
    case "$resolved" in "$r/$_sub"/?*) IFS=$oldifs; return 0 ;; esac
  done
  IFS=$oldifs
  scope_why="outside $_sub/"
  return 1
}

# A read-only agent with one folder it may write: ui-designer its design spec, ui-scout its reference notes
# and screenshots. $1 = folder under the project, $2 = allowed extensions (space separated), $3 = what it writes.
scoped_write() {
  deny() {
    echo "Blocked by crew-chief: this agent is read-only ($1). It may write only $3 (a $2 file) under $4/ in the project." >&2
    exit 2
  }
  _sub=$1
  _exts=$2
  _what=$3
  denyw() { deny "$1" "$_exts" "$_what" "$_sub"; }
  [ "$tool" = "Write" ] || denyw "only Write of $_what is allowed"
  target=$(field tool_input.file_path)
  target=$(printf '%s' "$target" | tr -s '/')
  lc=$(printf '%s' "$target" | tr 'A-Z' 'a-z')
  okext=no
  for e in $_exts; do
    case "$lc" in *."$e") okext=yes ;; esac
  done
  [ "$okext" = yes ] || denyw "the file type must be one of: $_exts"
  in_project_folder "$target" "$_sub" || denyw "$scope_why"
  exit 0
}

# ui-scout's one Bash write: a headless Chrome screenshot into <project>/.crew-chief/refs/. Only called for
# ui-scout with a command that starts with a Chrome or Chromium binary; everything else it runs goes through
# the normal read-only checks below. The command must be that one simple command: no pipes, redirects,
# command substitution, backslashes or several lines, only allow-listed flags, http(s) URLs, exactly one
# --screenshot=<path> into refs, and a throwaway --user-data-dir under the temp folder (without it Chrome
# would hand the page to the user's running browser).
scout_chrome() {
  cdeny() {
    echo "Blocked by crew-chief: ui-scout may run only one simple headless Chrome command ($1): --headless[=new] --user-data-dir=<temp folder>/<name> --screenshot=<project>/.crew-chief/refs/<name>.png, optional --window-size=W,H --hide-scrollbars --disable-gpu --use-angle=swiftshader --enable-unsafe-swiftshader --use-gl=angle --virtual-time-budget=N --force-device-scale-factor=N, then an http(s) URL; no pipes, redirects or other flags." >&2
    exit 2
  }
  c=$1
  case "$c" in *"$nl"*|*';'*|*'&'*|*'|'*|*'<'*|*'>'*|*'`'*|*'$'*|*'\'*|*'('*|*')'*) cdeny "no shell operators, substitution or newlines" ;; esac
  n=$(printf '%s' "$c" | grep -o -e '--screenshot' | wc -l | tr -d ' ')
  [ "$n" = 1 ] || cdeny "exactly one --screenshot"
  shot=$(printf '%s' "$c" | sed -nE 's/.*--screenshot=("([^"]*)"|'"'"'([^'"'"']*)'"'"'|([^[:space:]"'"'"']*)).*/\2\3\4/p')
  [ -n "$shot" ] || cdeny "--screenshot=<path> is missing a path"
  c=$(printf '%s' "$c" | sed -E 's/--screenshot=("[^"]*"|'"'"'[^'"'"']*'"'"'|[^[:space:]]*)//')
  shot=$(printf '%s' "$shot" | tr -s '/')
  lc=$(printf '%s' "$shot" | tr 'A-Z' 'a-z')
  case "$lc" in *.png|*.jpg|*.jpeg|*.webp) ;; *) cdeny "the screenshot must be a .png, .jpg or .webp file" ;; esac
  in_project_folder "$shot" ".crew-chief/refs" || cdeny "screenshot: $scope_why"
  headless=no
  udd=no
  urls=0
  set -f
  for tok in $c; do
    case "$tok" in
      --headless|--headless=new|--headless=old) headless=yes ;;
      --user-data-dir=/*)
        d=$(printf '%s' "${tok#--user-data-dir=}" | tr -s '/')
        case "$d" in */../*|*/..|*/./*|*/.) cdeny "no dot segments in --user-data-dir" ;; esac
        tmp=$(printf '%s' "${TMPDIR:-/tmp}" | tr -s '/')
        tmp=${tmp%/}
        case "$d" in "$tmp"/?*|/tmp/?*|/private/tmp/?*|/var/folders/?*) udd=yes ;; *) cdeny "--user-data-dir must be under the temp folder" ;; esac ;;
      --hide-scrollbars|--disable-gpu|--no-sandbox|--no-first-run|--disable-extensions|--no-default-browser-check|--run-all-compositor-stages-before-draw|--use-angle=swiftshader|--enable-unsafe-swiftshader|--use-gl=angle) ;;
      --window-size=[0-9]*,[0-9]*|--virtual-time-budget=[0-9]*|--force-device-scale-factor=[0-9]*|--timeout=[0-9]*) ;;
      http://[A-Za-z0-9]*|https://[A-Za-z0-9]*|\"http://[A-Za-z0-9]*|\"https://[A-Za-z0-9]*|"'http://"[A-Za-z0-9]*|"'https://"[A-Za-z0-9]*) urls=$((urls + 1)) ;;
      *) cdeny "flag or argument not allowed: $tok" ;;
    esac
  done
  set +f
  [ "$headless" = yes ] || cdeny "--headless is required"
  [ "$udd" = yes ] || cdeny "--user-data-dir is required"
  [ "$urls" = 1 ] || cdeny "exactly one http(s) URL is required"
  exit 0
}

# ui-scout's other Bash write: this plugin's own scripts/ui-shot.mjs (real mobile emulation over the DevTools
# protocol; plain headless Chrome cannot lay a page out below ~500 px). Exactly
#   node <this plugin>/scripts/ui-shot.mjs <http(s) url> <project>/.crew-chief/refs <slug> [--webgl] [--wait=N]
# with the script path matching this plugin's own copy, no shell operators, and the out dir inside refs.
# in_reports_folder <dir>: the dir is the crew-chief reports folder or inside it (physically, no symlinks out).
in_reports_folder() {
  scope_why=""
  _rd=$(printf '%s' "${TMPDIR:-/tmp}" | tr -s '/')
  _rd="${_rd%/}/crew-chief-reports"
  case "$1" in /*) ;; *) scope_why="the path must be absolute"; return 1 ;; esac
  case "$1" in */../*|*/..|*/./*|*/.) scope_why="no dot segments in the path"; return 1 ;; esac
  mkdir -p "$_rd" 2>/dev/null && chmod 700 "$_rd" 2>/dev/null
  [ -d "$_rd" ] && [ ! -L "$_rd" ] && [ -O "$_rd" ] || { scope_why="the reports folder is not usable"; return 1; }
  _phys=$(cd "$_rd" 2>/dev/null && pwd -P) || { scope_why="the reports folder is unavailable"; return 1; }
  _anc=$1
  while [ ! -d "$_anc" ]; do
    [ -L "$_anc" ] && { scope_why="a path component is a dangling symlink"; return 1; }
    _anc=$(dirname "$_anc")
  done
  _real=$(cd "$_anc" 2>/dev/null && pwd -P) || { scope_why="the folder is unavailable"; return 1; }
  case "$_real" in "$_phys"|"$_phys"/*) return 0 ;; esac
  scope_why="it must be the reports folder $_rd or a folder in it"
  return 1
}

scout_shot() {
  sdeny() {
    echo "Blocked by crew-chief: the screenshot script runs only as: node $shot_script <url> <out dir> <slug> [--webgl] [--wait=N]; ui-scout: an http(s) url and <project>/.crew-chief/refs; critic: http(s) or file:// and the crew-chief reports folder ($1)." >&2
    exit 2
  }
  c=$1
  case "$c" in *"$nl"*|*';'*|*'&'*|*'|'*|*'<'*|*'>'*|*'`'*|*'$'*|*'\'*|*'('*|*')'*|*'"'*|*"'"*) sdeny "no shell operators, quotes, substitution or newlines after the script path" ;; esac
  set -f
  # shellcheck disable=SC2086
  set -- $c
  set +f
  [ $# -ge 3 ] && [ $# -le 5 ] || sdeny "url, out dir and slug are required"
  out=$(printf '%s' "$2" | tr -s '/')
  out=${out%/}
  if [ "$agent" = critic ]; then
    # critic: also local pages (file://), screenshots only into the reports folder.
    case "$1" in http://[A-Za-z0-9]*|https://[A-Za-z0-9]*|file:///*) ;; *) sdeny "the url must be http(s) or file://" ;; esac
    in_reports_folder "$out" || sdeny "out dir: $scope_why"
  else
    case "$1" in http://[A-Za-z0-9]*|https://[A-Za-z0-9]*) ;; *) sdeny "the url must be http(s)" ;; esac
    in_project_folder "$out/x.png" ".crew-chief/refs" || sdeny "out dir: $scope_why"
  fi
  case "$3" in .*|*/*) sdeny "bad slug" ;; esac
  printf '%s' "$3" | grep -qE '^[A-Za-z0-9._-]+$' || sdeny "bad slug"
  shift 3
  for tok in "$@"; do
    case "$tok" in --webgl|--wait=[0-9]|--wait=[0-9]*[0-9]) ;; *) sdeny "argument not allowed: $tok" ;; esac
    case "$tok" in --wait=*[!0-9]*) sdeny "argument not allowed: $tok" ;; esac
  done
  exit 0
}

case "$tool" in
  Write|Edit|NotebookEdit|MultiEdit)
    [ "$agent" = "ui-designer" ] && scoped_write ".crew-chief/design" "md" "its design spec"
    [ "$agent" = "ui-scout" ] && scoped_write ".crew-chief/refs" "md png jpg jpeg webp" "its reference notes and screenshots"
    file_write ;;
esac

cmd=$(field tool_input.command)
[ -z "$cmd" ] && exit 0
cmd=${cmd#rtk }

# The progress report (a no-op the progress hook reads) is allowed whatever words its text holds.
# It must be the whole command: grep works line by line, so a second line would slip through.
nl='
'
case "$cmd" in
  *"$nl"*) ;;
  *) printf '%s' "$cmd" | grep -qE "^:[[:space:]]+'crew-progress [^']*'[[:space:]]*\$" && exit 0 ;;
esac

block() {
  echo "Blocked by crew-chief: this agent is read-only ($1). Report what you needed to the caller instead of working around it." >&2
  exit 2
}

# browser-researcher reads pages that may carry instructions while its browser holds the user's logins, so its Bash is
# limited to three exact commands: today's date, the date with the time, and the temp folder path (plus the progress
# line above). Everything else (curl, cat, pbpaste, open, ...) is denied. The researcher keeps the general rules below.
if [ "$agent" = "browser-researcher" ]; then
  bcmd=$(printf '%s' "$cmd" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
  case "$bcmd" in
    'date +%F'|"date '+%Y-%m-%d %H:%M'"|'date "+%Y-%m-%d %H:%M"'|'date +%Y-%m-%d'|'printf %s "${TMPDIR:-/tmp}"') exit 0 ;;
  esac
  echo 'Blocked by crew-chief: browser-researcher may run only these Bash commands: date +%F, date "+%Y-%m-%d %H:%M", printf %s "${TMPDIR:-/tmp}" and the crew-progress line. Write files with the Write tool.' >&2
  exit 2
fi

# Every read-only agent: no starting other programs or the browser through the OS (open, osascript, automator,
# shortcuts run), no browser-preflight.sh (only the main session may run it), no shell that reads its script from
# stdin, a pipe or `-c "$(...)"`, no env -S, no find -exec of a shell, and no running a file that sits in the
# crew-chief reports folder or the system temp folder (a page could get an agent to Write a script there and run it).
# A script inside the project (its cwd or git root, even when the project itself lives under the temp folder) and the
# project's own test commands still run. This is a denylist: it makes the usual tricks fail, it is not a sandbox.
# Every name check runs twice: on the command, and on a copy with all quotes and backslashes removed (c""url, o''pen,
# c\url and "open" are the same command to the shell).
q="[\"']"
# A command name: at the start, after ; & | or a backtick, after a ( that opens a subshell or $(, or inside sh -c '...';
# after wrappers (rtk proxy, arch, env, nice, xargs, timeout, ...) with their flags; with or without a path.
pos='(^|[;&|`]|(^|[;&|$])[[:space:]]*[(]|(sh|bash|zsh|dash|ksh)[[:space:]]+-[a-z]*c[[:space:]]+["'"'"']?)[[:space:]]*'
wrap='((rtk([[:space:]]+proxy)?|proxy|arch|env|nice|nohup|exec|command|builtin|time|timeout|xargs|sudo|doas|stdbuf|caffeinate)([[:space:]]+(-[^[:space:]]*|[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*|[0-9]+[smhd]?|[{][}]))*[[:space:]]+)*'
dir='([^[:space:];&|]*/)?'
shells='(sh|bash|zsh|dash|ksh)'
interp='(sh|bash|zsh|dash|ksh|source|\.|python[0-9.]*|pypy[0-9.]*|node|nodejs|perl|ruby|php|deno|bun|osascript)'
dq=$(printf '%s' "$cmd" | tr -d "\"'\\\\")

# resolve_path <path>: the physical path (.., symlinks and /tmp vs /private/tmp resolved through the nearest existing
# folder); GLOB, VAR or DOTS when it cannot be checked.
resolve_path() {
  _p=$1
  case "$_p" in *'?'*|*'*'*|*'['*) echo GLOB; return ;; esac
  _tp=$(printf '%s' "${TMPDIR:-/tmp}" | tr -s '/')
  _tp=${_tp%/}
  _p=$(printf '%s' "$_p" | sed -E 's#^\$\{TMPDIR(:-[^}]*)?\}#'"$_tp"'#; s#^\$TMPDIR#'"$_tp"'#')
  case "$_p" in '~'|'~/'*) _p="$HOME${_p#\~}" ;; esac
  case "$_p" in *'$'*|*'~'*) echo VAR; return ;; esac
  case "$_p" in /*) ;; *) _b=$(field cwd); [ -n "$_b" ] || _b=${CLAUDE_PROJECT_DIR:-$PWD}; _p="$_b/$_p" ;; esac
  _d=$(dirname "$_p")
  _n=$(basename "$_p")
  _rest=
  while [ ! -d "$_d" ] && [ "$_d" != / ]; do
    _rest="/$(basename "$_d")$_rest"
    _d=$(dirname "$_d")
  done
  case "$_rest" in */..|*/../*) echo DOTS; return ;; esac
  _r=$(cd "$_d" 2>/dev/null && pwd -P) || { echo DOTS; return; }
  printf '%s' "$_r$_rest/$_n" | tr -s '/'
}

# tmp_place <path>: prints reports, temp, GLOB, VAR or DOTS when running that path must be denied; nothing otherwise.
tmp_place() {
  _p=$(resolve_path "$1")
  case "$_p" in GLOB|VAR|DOTS) echo "$_p"; return ;; esac
  case "$_p" in */crew-chief-reports|*/crew-chief-reports/*) echo reports; return ;; esac
  _tmp=$(printf '%s' "${TMPDIR:-/tmp}" | tr -s '/')
  _tmp=${_tmp%/}
  _tmpp=$(cd "$_tmp" 2>/dev/null && pwd -P)
  case "$_p" in "$_tmp"/*|"${_tmpp:-/nonexistent}"/*|/tmp/*|/private/tmp/*|/var/folders/*|/private/var/folders/*) ;; *) return ;; esac
  # This plugin's own files (a plugin loaded from a folder under the temp folder) are not something an agent wrote.
  _own=$(cd "$(dirname "$0")/.." 2>/dev/null && pwd -P)
  case "$_p" in "$_own"/*) return ;; esac
  _proj=$(field cwd)
  [ -n "$_proj" ] || _proj=${CLAUDE_PROJECT_DIR:-$PWD}
  _top=$(git -C "$_proj" rev-parse --show-toplevel 2>/dev/null) || _top=
  for _r in "$(cd "$_proj" 2>/dev/null && pwd -P)" "$( [ -n "$_top" ] && cd "$_top" 2>/dev/null && pwd -P)"; do
    _r=${_r%/}
    [ -n "$_r" ] || continue
    case "$_p" in "$_r"/*) return ;; esac
  done
  echo temp
}

ro_checks() {
  s=$1
  printf '%s' "$s" | grep -qE "${pos}${wrap}${dir}(open|xdg-open|osascript|automator|shortcuts[[:space:]]+run)([[:space:]]|\$)" && block "starting programs through the system (open, osascript, automator, shortcuts)"
  case "$s" in
    *browser-preflight*)
      if ! { printf '%s' "$s" | grep -qE '^[[:space:]]*(grep|egrep|rg|cat|head|tail|ls|wc|file|stat)([[:space:]]|$)' \
        && ! printf '%s' "$s" | grep -qE -e '[;&|<>`()]' -e '--pre' && [ "$(printf '%s' "$s" | wc -l)" -eq 0 ]; }; then
        block "browser-preflight.sh is for the main session only"
      fi ;;
  esac
  printf '%s' "$s" | grep -qE '(^|[^[:alnum:]_-])env([[:space:]]+-[^[:space:]]*)*[[:space:]]+(-[a-zA-Z]*S|--split-string)' && block "env -S (it runs a command line it builds itself)"
  printf '%s' "$s" | grep -qE "(^|[^[:alnum:]_-])find[[:space:]][^;&|]*-(exec|execdir|ok|okdir)[[:space:]]+${wrap}${dir}${interp}([[:space:]]|\$)" && block "find -exec of a shell or an interpreter"
  # A shell that reads its script from stdin or a pipe, or from -c "$(...)".
  printf '%s' "$s" | grep -qE "[|][[:space:]]*${wrap}${dir}${shells}([[:space:]]|\$)" && block "a script piped into a shell"
  printf '%s' "$s" | grep -qE "${pos}${wrap}${dir}${shells}([[:space:]]+-[^[:space:]]*)*[[:space:]]*(<|\$|[;&|)])" && block "a shell reading its script from stdin"
  printf '%s' "$s" | grep -qE "${pos}${wrap}${dir}${shells}([[:space:]]+-[^[:space:]]*)*[[:space:]]+-[a-z]*s([[:space:]]|\$)" && block "a shell reading its script from stdin"
  printf '%s' "$s" | grep -qE "${shells}[[:space:]]+-[a-z]*c[[:space:]]+${q}?[^\"']*(\\\$\\(|\`)" && block "a shell running a command line built by a substitution"
  # Running a file: what follows an interpreter, or a path in command position (/x, ~/x, \$X, ./x, ../x).
  set -f
  for t in $(printf '%s' "$s" | grep -oE "${pos}${wrap}(${interp}([[:space:]]+-[^[:space:]]*)*[[:space:]]+)?${q}?(/|~|\\\$|\\.\\.?/)[^[:space:]\"';&|)]*" | sed -E "s/^.*[[:space:]\"';&|(\`]//"); do
    case "$(tmp_place "$t")" in
      reports|temp) set +f; block "running a file from the reports or temp folder" ;;
      GLOB|VAR|DOTS) set +f; block "running a path the guard cannot check (a glob, a variable or ..)" ;;
    esac
  done
  # cd or pushd into such a folder, then run something there.
  for d in $(printf '%s' "$s" | grep -oE "${pos}${wrap}(cd|pushd)[[:space:]]+${q}?[^[:space:]\"';&|)]+" | sed -E "s/^.*(cd|pushd)[[:space:]]+[\"']?//"); do
    case "$(tmp_place "$d/x")" in
      '') ;;
      *) printf '%s' "$s" | grep -qE "[;&|][[:space:]]*${wrap}(\\./|${interp}[[:space:]])" && { set +f; block "running a file from the reports or temp folder"; } ;;
    esac
  done
  set +f
}
ro_checks "$cmd"
ro_checks "$dq"

# researcher reads untrusted pages and may also read local files, so a page could ask it to send a file out. Its curl
# stays a reader (curl -sL <url> | grep, | pdftotext - - | grep): request bodies, uploads, non-GET methods, headers or
# queries read from a file, shell values and substitutions, input piped or redirected into curl or wget, wget's post
# options, interpreter one-liners, and the network tools (nc, ssh, scp, rsync, openssl s_client, npx, ...) are denied.
# Not closed here: WebFetch and a plain GET can still carry text it typed into a URL (see docs/guide/hooks.md).
researcher_checks() {
  s=$1
  printf '%s' "$s" | grep -qE "${pos}${wrap}${dir}(nc|ncat|netcat|socat|telnet|ssh|scp|sftp|rsync|ftp|tftp|lftp|npx|bunx|pnpx|uvx|tclsh|wish|expect|xargs)([[:space:]]|\$)" && block "network tool or command runner (it could send a file out)"
  printf '%s' "$s" | grep -qE "(^|[^[:alnum:]_-])(openssl[[:space:]]+s_client|deno[[:space:]]+run)([[:space:]]|\$)" && block "network tool (it could send a file out)"
  printf '%s' "$s" | grep -qE '(^|[^[:alnum:]_-])git[[:space:]]+([^;&|]*[[:space:]])?-c[[:space:]]*http\.' && block "git with http settings"
  printf '%s' "$s" | grep -qE '/dev/(tcp|udp)/' && block "network socket (it could send a file out)"
  printf '%s' "$s" | grep -qE '/inet6?/(tcp|udp)/' && block "awk network special file"
  if printf '%s' "$s" | grep -qE '(^|[^[:alnum:]_-])(curl|wget)([[:space:]]|$)'; then
    printf '%s' "$s" | grep -qE '(^|[^<])<([^<(]|$)' && block "input redirected into a command with curl or wget"
  fi
  printf '%s' "$s" | grep -qE "[|][[:space:]]*((sh|bash|zsh|dash|ksh)[[:space:]]+-[a-z]*c[[:space:]]+${q}?)?${wrap}${dir}(curl|wget)([[:space:]]|\$)" && block "input piped into curl or wget"
  printf '%s' "$s" | grep -qE "curl[^|;&]*[[:space:]]-[a-zA-Z]*[dFT]" && block "curl that sends data (a body, a form, an upload or a file)"
  printf '%s' "$s" | grep -qE "curl[^|;&]*[[:space:]](--data|--data-[a-z]+|--json|--form|--form-string|--upload-file|--url-query|--variable|--expand-[a-z]+)([[:space:]=@\"']|\$)" && block "curl that sends data (a body, a form, an upload or a file)"
  printf '%s' "$s" | grep -qE "curl[^|;&]*[[:space:]](-[a-zA-Z]*H[[:space:]]*|--(proxy-)?header[[:space:]=]*)${q}?@" && block "curl headers read from a file"
  meth="curl[^|;&]*[[:space:]](-[a-zA-Z]*X[[:space:]]*|--request[[:space:]=]+)${q}?"
  printf '%s' "$s" | grep -qE "${meth}[A-Za-z]" && ! printf '%s' "$s" | grep -qE "${meth}(GET|HEAD)${q}?([[:space:]]|\$)" && block "curl with a method other than GET or HEAD"
  printf '%s' "$s" | grep -qE "wget[^|;&]*[[:space:]](--post-data|--post-file|--body-data|--body-file|--method|--header|-i|--input-file)([[:space:]=]|\$)" && block "wget that sends data or reads a file"
  # Interpreter one-liners and code from stdin can reach the network with whatever they read; researcher has no use for
  # them. python3 -m json.tool (pretty-printing JSON) is the one form kept.
  si=$(printf '%s' "$s" | sed -E 's/python[0-9.]*[[:space:]]+-m[[:space:]]+json\.tool/jsontool/g')
  printf '%s' "$si" | grep -qE "${pos}${wrap}${dir}${interp}([[:space:]]+[^[:space:];&|]*)*[[:space:]]+(-[a-zA-Z]*[ceEpr]|--eval|--print|--command|eval|-)([[:space:]=]|\$)" && block "an interpreter one-liner or code from stdin"
  printf '%s' "$si" | grep -qE "[|][[:space:]]*${wrap}${dir}${interp}([[:space:]]|\$)" && block "code piped into an interpreter"
  printf '%s' "$si" | grep -qE "${pos}${wrap}${dir}${interp}([[:space:]]+[^[:space:];&|]*)*[[:space:]]*<<?" && block "code from stdin into an interpreter"
}
if [ "$agent" = "researcher" ]; then
  # Substitution anywhere (git ls-remote "https://x/$(cat f)", dig $(base64 < f).x): only $(date) with a plain +format
  # is harmless (the documented report-name form). Checked on the command as written.
  nodate=$(printf '%s' "$cmd" | sed -E 's/\$\(date([[:space:]]+(\+[%A-Za-z0-9_:.,-]*|"\+[%A-Za-z0-9_:., -]*"|'"'"'\+[%A-Za-z0-9_:., -]*'"'"'))?[[:space:]]*\)//g')
  printf '%s' "$nodate" | grep -qE '\$\(|`|<\(' && block "command substitution (only \$(date +FORMAT) is allowed)"
  printf '%s' "$cmd" | grep -qE "(curl|wget)[^|;&]*(\\$|\`|<\()" && block "a shell value or substitution in a curl or wget command (it could carry a file or a secret out)"
  printf '%s' "$nodate" | grep -qE "${pos}${wrap}\\\$" && block "a command named by a variable"
  researcher_checks "$cmd"
  researcher_checks "$dq"
fi

# ui-scout may run one narrow headless Chrome command (see scout_chrome); anything else goes through the checks below.
if [ "$agent" = "ui-scout" ]; then
  scout_bin=
  case "$cmd" in
    '"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" '*) scout_bin='"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ' ;;
    "'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' "*) scout_bin="'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' " ;;
    '"/Applications/Chromium.app/Contents/MacOS/Chromium" '*) scout_bin='"/Applications/Chromium.app/Contents/MacOS/Chromium" ' ;;
    "'/Applications/Chromium.app/Contents/MacOS/Chromium' "*) scout_bin="'/Applications/Chromium.app/Contents/MacOS/Chromium' " ;;
    google-chrome\ *|google-chrome-stable\ *|chromium\ *|chromium-browser\ *|chrome\ *|/usr/bin/google-chrome\ *|/usr/bin/google-chrome-stable\ *|/usr/bin/chromium\ *|/usr/bin/chromium-browser\ *|/snap/bin/chromium\ *|/opt/google/chrome/chrome\ *) scout_bin="${cmd%% *} " ;;
  esac
  [ -n "$scout_bin" ] && scout_chrome "${cmd#"$scout_bin"}"
  shot_script="$(cd "$(dirname "$0")" 2>/dev/null && pwd -P)/ui-shot.mjs"
  # macOS paths are case-insensitive and the same folder can reach us spelled two ways: compare in lower case.
  lcmd=$(printf '%s' "$cmd" | tr 'A-Z' 'a-z')
  for pre in "node $shot_script " "node \"$shot_script\" " "node '$shot_script' "; do
    lpre=$(printf '%s' "$pre" | tr 'A-Z' 'a-z')
    case "$lcmd" in "$lpre"*) scout_shot "$(printf '%s' "$cmd" | sed "s/^.\{${#pre}\}//")" ;; esac
  done
  printf '%s' "$cmd" | grep -qE '(^|[[:space:]])--(screenshot|print-to-pdf|headless|user-data-dir|remote-debugging|dump-dom)' && block "browser flags only in the one plain headless Chrome command"
fi

# critic may run the same screenshot script, into the reports folder only (see scout_shot).
if [ "$agent" = "critic" ]; then
  shot_script="$(cd "$(dirname "$0")" 2>/dev/null && pwd -P)/ui-shot.mjs"
  lcmd=$(printf '%s' "$cmd" | tr 'A-Z' 'a-z')
  for pre in "node $shot_script " "node \"$shot_script\" " "node '$shot_script' "; do
    lpre=$(printf '%s' "$pre" | tr 'A-Z' 'a-z')
    case "$lcmd" in "$lpre"*) scout_shot "$(printf '%s' "$cmd" | sed "s/^.\{${#pre}\}//")" ;; esac
  done
fi
# The screenshot script writes files: only ui-scout, only its exact form above.
# Default deny: any command that mentions it is blocked, unless the whole command is one plain reader (grep, cat,
# node --check ...) with no pipe, list, substitution, redirect or newline, so it cannot run the script behind a wrapper.
case "$cmd" in
  *ui-shot.mjs*)
    shot_plain=0
    if printf '%s' "$cmd" | grep -qE '^[[:space:]]*(rtk[[:space:]]+)?(grep|egrep|rg|cat|head|tail|ls|wc|file|stat|node[[:space:]]+(--check|-c))([[:space:]]|$)' \
      && ! printf '%s' "$cmd" | grep -qE -e '[;&|<>`()]' -e '--pre' \
      && [ "$(printf '%s' "$cmd" | wc -l)" -eq 0 ]; then shot_plain=1; fi
    [ "$shot_plain" -eq 1 ] || block "the screenshot script is only for ui-scout, in its one exact form"
    ;;
esac

# Drop harmless redirections (to /dev/null, fd duplication) before looking for writes.
stripped=$(printf '%s' "$cmd" | sed -E 's#[0-9&]?>>?[[:space:]]*/dev/null##g; s#[0-9]?>&[0-9]##g')

writers='rm|rmdir|mv|cp|chmod|chown|ln|truncate|dd|tee|touch|mkdir|kill|pkill|killall'
installers='brew|apt|apt-get|yum|pip|pip3|npm|pnpm|yarn|bun|cargo|gem'
printf '%s' "$cmd" | grep -qE "(^|[;&|(\`[:space:]])($writers|$installers)([[:space:]]|\$)" && block "file or package change"
printf '%s' "$cmd" | grep -qE 'go[[:space:]]+(get|install|mod)|curl[^|]*[[:space:]]-[a-zA-Z]*[oODcK]|curl[^|]*[[:space:]]--(output|output-dir|remote-name|remote-name-all|dump-header|cookie-jar|trace|trace-ascii|stderr|hsts|alt-svc|libcurl|config)([[:space:]=]|$)' && block "download or install"
# pdftotext writes a file unless its output argument is - (stdout): curl -sL <url> | pdftotext - - | grep ... is the
# read form (stderr to /dev/null or 2>&1 is fine: checked on the command without those); pdftotext a.pdf (writes a.txt)
# and pdftotext - out.txt are writes.
# Any mention of pdftotext (after env, nice, xargs, sh -c, a path ...) must be the read form; an option that takes a value
# (-opw, -upw, -enc, -eol, -cfg) could swallow the final - and leave a file name as the output, so those are writes too.
printf '%s' "$stripped" | grep -oE '(^|[^[:alnum:]_-])pdftotext([[:space:]][^|;&]*)?' | grep -vqE '[[:space:]]-[[:space:]]*$' && block "pdftotext into a file (use - as its output)"
printf '%s' "$stripped" | grep -qE '(^|[^[:alnum:]_-])pdftotext[^|;&]*[[:space:]]-(opw|upw|enc|eol|cfg|xpdf)([[:space:]]|$)' && block "pdftotext option that takes a value (could name a file)"
printf '%s' "$cmd" | grep -qE 'git[[:space:]]+([^|;&]*[[:space:]])?(commit|push|checkout|switch|branch|reset|rebase|merge|stash|add|rm|mv|tag|clean|restore|apply|cherry-pick|pull|fetch|init|clone)([[:space:]]|$)' && block "git write"
printf '%s' "$cmd" | grep -qE 'sed[[:space:]]+(-[a-zA-Z]*i|--in-place)|perl[[:space:]]+-[a-zA-Z]*i' && block "in-place edit"
printf '%s' "$stripped" | grep -q '>' && block "output redirection"
exit 0
