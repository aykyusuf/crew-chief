#!/bin/sh
# crew-chief browser guard: limits what crew-chief:browser-researcher (or a copy named browser-researcher) may do in
# Claude in Chrome. Every other agent and the main session pass untouched. Modes:
#   browser-guard.sh         PreToolUse on mcp__claude-in-chrome__.* (the checks below)
#   browser-guard.sh brief   PreToolUse on Agent: a call to browser-researcher made by the main session (an input without
#                            agent_id and agent_type; a call from inside a subagent writes nothing, and so does the main
#                            thread of a session started with --agent, which carries agent_type: fail closed) REPLACES
#                            ${CLAUDE_PLUGIN_DATA}/browser-guard/allow-<session> with the hosts of the http(s) URLs in its
#                            prompt. Only a URL that starts a token counts (after the start of the text, a space, a quote,
#                            "(", "[", ",", a backtick or "<"), so a URL inside another URL's path (an archive link) adds nothing. A host on a
#                            public or shared-hosting suffix (github.io, co.uk, vercel.app, ...; the list below) is stored
#                            as exact:<host> (that host only, plus www.); a bare suffix is never stored; any other host also
#                            allows its subdomains. A brief without a usable URL removes the list. This is the run's host
#                            allowlist; there is no other way to add a host.
#   browser-guard.sh track   PostToolUse on tabs_create_mcp: records the new tab's id for this agent in tabs-<session>-<agent>.
#                            Accepted: a top-level tabId, tab.id in an object, or a text line that is exactly
#                            "Tab ID: <n>" or "tabId: <n>". More than one different id = nothing recorded (fail closed).
#   browser-guard.sh stop    SubagentStop: the ending agent gives the browser lock back. The SubagentStop input carries
#                            agent_id and agent_type (.claude-plugin/types/claude-code/index.d.ts, SubagentStopHookInput);
#                            the lock is released by agent_id, and if agent_id were missing, by the lock's session.
# Every mode first removes allow-*, tabs-*, *.count and lock files older than a day.
#
# Why: the agent's browser carries the user's logged-in cookies, and any page may carry instructions. No browser agent is
# immune to prompt injection, so the guard limits capability instead of relying on the agent to notice an attack: the
# agent may only open hosts the main session put in its brief, only in the tab it opened itself, with a small set of
# actions and budgets. It has no Read, Grep, Glob, Skill, WebFetch or WebSearch (agents/browser-researcher.md), so a
# page cannot make it read a local file; its Bash is limited to a date and a path line and its Write to the reports
# folder (readonly-guard.sh). A plugin subagent cannot carry hooks in its own frontmatter, so this lives in hooks/hooks.json.
#
# Identity: the agent is recognised by agent_type in the hook input. Claude Code sets agent_type (with agent_id) on every
# hook that fires inside a subagent (see .claude-plugin/types, the PreToolUse input: "Present when the hook fires from
# within a subagent"); readonly-guard.sh relies on the same field. An input without agent_type is the main session.
#
# Checks for browser-researcher (exit 2 with the reason on stderr = deny):
#  0. fail closed: when jq is missing or the input cannot be parsed, or when there is no writable data folder
#     (CLAUDE_PLUGIN_DATA unset, mkdir fails, not writable), only tabs_context_mcp and tabs_create_mcp pass.
#  a. tools: tabs_context_mcp, tabs_create_mcp, tabs_close_mcp, navigate, get_page_text, read_page, find, computer,
#     resize_window; anything else is denied (browser_batch would hide its nested calls). Each tool and computer action
#     accepts only its known fields: any other field (modifiers in any form, ...) is denied, save_to_disk must be false,
#     key's repeat at most 1.
#  b. own tab: before the agent opened a tab only tabs_context_mcp and tabs_create_mcp pass; after that every other tool
#     needs a tabId the track mode recorded for this agent (navigate included; tabs_close_mcp only for its own tab). The
#     tabId must be a whole number (or a string of digits); it is compared as a whole line, literally.
#  c. navigate: an explicit http:// or https:// URL (or back/forward), at most 300 characters in all, a query of at most
#     100 and a fragment of at most 100; the host must be printable ASCII letters, digits, dots and hyphens (no %, no
#     non-ASCII, no brackets or IPv6, no user:pass@, no IP address: a host whose last label is numeric or starts with 0x,
#     which also covers 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16 and 100.64/10), not localhost, *.localhost or
#     *.local, not a login, account or payment URL by a best-effort word list (login, signin, sign-in, signup, logout,
#     oauth, authorize, checkout, payment, billing, password, 2fa in the host or path; mail.google.com,
#     outlook.live.com, accounts.google.com), not an open proxy or fetch-through service (web.archive.org/save,
#     archive.ph|is|today/submit, *.translate.goog, translate.google.com/translate|website,
#     webcache.googleusercontent.com, r.jina.ai), no url=, u=, redirect=, next= or target= followed by http(s): (also
#     percent-encoded), nothing in the path, query or fragment that looks like a secret (the typed-text filter of d.,
#     run on the raw text and on it percent-decoded twice), and the host must be in the run's allowlist. No allowlist
#     for the session (a brief without URLs) = navigate denied. A name that resolves to a private address (DNS
#     rebinding, localtest.me) cannot be caught by string rules; the allowlist is what covers it.
#  d. computer: screenshot, zoom, wait, scroll, scroll_to, hover (mouse_move) pass; left_click and triple_click count as
#     clicks; key only Enter, Tab, Escape, PageDown, PageUp, the arrows, Home, End (no combinations); type counts, at most
#     120 characters, no control or line-separator characters, nothing that looks like a secret (password, passwd, pwd,
#     pw, pass word, token, bearer, secret, credential, api key, key=, sk-..., sk_live_/pk_test_ style keys, AKIA keys,
#     gh[posu]_ and xox[bpas]- tokens, a hex or base64 run over 32 characters, an email address, a card number). A
#     secret split over several type calls is limited only by the budgets (10 x 120 characters). Other actions are denied.
#  e. budgets per run (session + agent id): 25 clicks, 10 typed texts, 40 navigations, 200 calls. One line is appended
#     per call and the count is taken after appending, so parallel calls cannot pass a budget by more than one.
#  f. one browser agent at a time: a lock (agent id, time of its last call, session), ignored after 20 idle minutes.
#  g. each decision is logged with gate_log (passed or held; tool or action and host only, never a path, query or text).
#
# Not enforced here (and cannot be): where a click leads (a link that leaves the allowlisted site) and server redirects
# (a page on an allowed host can still send the tab elsewhere), what a page says, and data split into small pieces
# over many allowed navigations. The extension's own site permissions are the last line for those.
#
# CREW_CHIEF_BROWSER_GUARD=off turns it off.

input=$(cat)
[ "${CREW_CHIEF_BROWSER_GUARD:-on}" = "off" ] && exit 0
mode=${1:-check}

parsed=no
if command -v jq >/dev/null 2>&1 && printf '%s' "$input" | jq -e 'type == "object"' >/dev/null 2>&1; then
  parsed=yes
fi

# field <jq path>: a scalar field as text; without jq a sed match on the last name of the path (string values only).
field() {
  if [ "$parsed" = yes ]; then
    printf '%s' "$input" | jq -r "$1"' // empty | if type == "string" or type == "number" or type == "boolean" then tostring else empty end' 2>/dev/null
    return
  fi
  _n=${1##*.}
  printf '%s' "$input" | tr '\n' ' ' | sed -nE 's/.*"'"$_n"'"[[:space:]]*:[[:space:]]*"(([^"\\]|\\.)*)".*/\1/p' | head -n 1
}

sid=$(field .session_id | tr -cd 'A-Za-z0-9_-' | cut -c1-40)
dir=
if [ -n "${CLAUDE_PLUGIN_DATA:-}" ] && [ "$parsed" = yes ]; then
  _d="$CLAUDE_PLUGIN_DATA/browser-guard"
  if mkdir -p "$_d" 2>/dev/null && [ -d "$_d" ] && [ -w "$_d" ]; then dir=$_d; fi
fi
[ -n "$dir" ] && find "$dir" -type f \( -name 'allow-*' -o -name 'tabs-*' -o -name '*.count' -o -name 'lock' -o -name 'lock.*' \) -mmin +1440 -delete 2>/dev/null

is_browser_agent() { case "$1" in crew-chief:browser-researcher|browser-researcher) return 0 ;; esac; return 1; }

# Public and shared-hosting suffixes: anyone can own a name directly under them, so a brief host on one of them is
# allowed exactly (exact:<host>), never with its siblings or the suffix itself.
SHARED_SUFFIXES="co.uk org.uk ac.uk gov.uk me.uk ltd.uk plc.uk net.uk com.tr org.tr net.tr gov.tr edu.tr gen.tr web.tr
com.au net.au org.au edu.au gov.au co.jp ne.jp or.jp ac.jp go.jp co.nz org.nz co.za co.in net.in org.in com.br com.cn
com.mx com.ar com.sg com.hk co.kr com.tw co.id com.my com.ph co.il com.ua com.pl com.es com.de github.io gitlab.io
vercel.app netlify.app netlify.com pages.dev workers.dev herokuapp.com herokuapp.co blogspot.com wordpress.com
appspot.com web.app firebaseapp.com onrender.com fly.dev azurewebsites.net azureedge.net cloudapp.net cloudfront.net
s3.amazonaws.com amazonaws.com elasticbeanstalk.com glitch.me repl.co replit.app replit.dev surge.sh now.sh
ngrok.io ngrok-free.app ngrok.app trycloudflare.com readthedocs.io wixsite.com weebly.com tumblr.com myshopify.com
deno.dev railway.app up.railway.app"

# The secret filter shared by `type` and `navigate` (jq definitions; secret(url) returns "" or what was found).
SECRET_JQ='
def hexval: if . >= 97 then . - 87 elif . >= 65 then . - 55 else . - 48 end;
def pdecode: gsub("%(?<h>[0-9A-Fa-f]{2})"; (.h | explode | map(hexval) | .[0] * 16 + .[1]) | [.] | implode);
def luhn: (gsub("[^0-9]"; "") | explode | map(. - 48) | reverse) as $d
  | ([range(0; $d | length)] | map(if . % 2 == 1 then ($d[.] * 2 | if . > 9 then . - 9 else . end) else $d[.] end) | add) % 10 == 0;
def secret($url):
  . as $t
  | (if $url then ((capture("[?#](?<q>[\\s\\S]*)") | .q) // "") else $t end) as $qf
  | (if $url then "[A-Za-z0-9]{33,}" else "[A-Za-z0-9+/=_-]{33,}" end) as $runs
  | if ($t | test("(^|[^A-Za-z0-9])(password|passwd|passphrase|pass[ _.-]+word|pwd|pw|token|bearer|secrets?|credentials?|api[ _-]?key)([^A-Za-z0-9]|$)|key="; "i"))
      then "what looks like a secret (password, pw, pwd, token, bearer, secret, credential, api key, key=)"
    elif ($t | test("(^|[^A-Za-z0-9])sk-[A-Za-z0-9]|\\b(sk|pk|rk)_(live|test)_|AKIA[ ]?[0-9A-Z ]{16,20}|\\bgh[posu]_[A-Za-z0-9]{20,}|\\bxox[bpas]-"))
      then "what looks like an API key"
    elif ([$t | match($runs; "g") | .string] | any(test("[0-9]") or test("^[0-9a-fA-F]+$"))) then "a long hex or base64 run"
    elif ($t | test("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}")) then "an email address"
    elif ([$qf | match("(?<![0-9])[0-9](?:[ .-]?[0-9]){12,18}(?![0-9])"; "g") | .string] | any(luhn)) then "a card number"
    else "" end;
'

# Brief mode: the run's host allowlist from the main session's Agent call.
if [ "$mode" = brief ]; then
  [ "$parsed" = yes ] && [ -n "$dir" ] && [ -n "$sid" ] || exit 0
  [ -n "$(field .agent_id)$(field .agent_type)" ] && exit 0
  is_browser_agent "$(field .tool_input.subagent_type)" || exit 0
  prompt=$(field .tool_input.prompt)
  f="$dir/allow-$sid"
  hosts=$(printf '%s\n' "$prompt" | grep -oiE '(^|[[:space:]"'"'"'([,`<])https?://[A-Za-z0-9.:@%_~+!$&*,;=-]+' \
      | sed -E 's/^[^hH]//; s#^[A-Za-z]+://##; s#^.*@##; s#:[0-9]*$##' \
      | tr 'A-Z' 'a-z' | sed -e 's/^www\.//' -e 's/\.$//' \
      | grep -E '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' \
      | grep -vE '(^|\.)[0-9]+$|(^|\.)0x[0-9a-f]*$|(^|\.)localhost$|\.local$' | sort -u)
  out=
  for h in $hosts; do
    bare=no; exact=no
    for s in $SHARED_SUFFIXES; do
      [ "$h" = "$s" ] && { bare=yes; break; }
      case "$h" in *."$s") exact=yes ;; esac
    done
    [ "$bare" = yes ] && continue
    if [ "$exact" = yes ]; then out="$out exact:$h"; else out="$out $h"; fi
  done
  if [ -z "$out" ]; then
    rm -f "$f" 2>/dev/null
    exit 0
  fi
  printf '%s\n' $out | sort -u > "$f.$$" 2>/dev/null && mv -f "$f.$$" "$f" 2>/dev/null
  exit 0
fi

agent=$(field .agent_type)
is_browser_agent "$agent" || exit 0
aid_in=$(field .agent_id | tr -cd 'A-Za-z0-9_-' | cut -c1-40)
aid=${aid_in:-main-${sid:-none}}
lock=${dir:+$dir/lock}
tabs=${dir:+$dir/tabs-${sid:-none}-$aid}

# SubagentStop: the ending agent gives the browser back (by agent_id; without one, the lock of this session).
if [ "$mode" = stop ]; then
  [ -n "$lock" ] && [ -f "$lock" ] || exit 0
  read -r holder _ts lsid < "$lock" 2>/dev/null
  if [ -n "$aid_in" ]; then
    [ "$holder" = "$aid_in" ] && rm -f "$lock" 2>/dev/null
  elif [ -n "$sid" ] && [ "$lsid" = "$sid" ]; then
    rm -f "$lock" 2>/dev/null
  fi
  exit 0
fi

# Track mode: record the id of the tab the agent just opened (one unambiguous id, or nothing).
if [ "$mode" = track ]; then
  [ -n "$dir" ] || exit 0
  [ "$(field .tool_name)" = mcp__claude-in-chrome__tabs_create_mcp ] || exit 0
  id=$(printf '%s' "$input" | jq -r '
    def idv: if type == "number" and . == floor and . >= 0 then tostring
             elif type == "string" and test("\\A[0-9]+\\z") then . else empty end;
    def fromobj: if type == "object" then (.tabId? | idv), (.tab? | if type == "object" then (.id? | idv) else empty end) else empty end;
    def fromtext: if type == "string" then (splits("\r?\n") | capture("\\A([^0-9]{0,80}[ .:;,-])?(Tab ID|tabId): *(?<n>[0-9]+)\\z") | .n) else empty end;
    .tool_response as $r
    | [ if ($r | type) == "object" then (($r | fromobj), (($r.content? // []) | if type == "array" then .[] | (.text? // empty) | fromtext else empty end))
        elif ($r | type) == "string" then (($r | fromtext), (try ($r | fromjson | fromobj) catch empty))
        elif ($r | type) == "array" then ($r[] | if type == "object" then (.text? // empty) else . end | fromtext)
        else empty end ]
    | unique | if length == 1 then .[0] else empty end' 2>/dev/null)
  case "$id" in ''|*[!0-9]*) exit 0 ;; esac
  printf '%s\n' "$id" >> "$tabs" 2>/dev/null
  exit 0
fi

here=$(dirname "$0")
if [ -n "$dir" ] && [ -f "$here/gate-log.sh" ]; then . "$here/gate-log.sh"; else gate_log() { :; }; fi

tool=$(field .tool_name)
case "$tool" in
  mcp__claude-in-chrome__*) short=${tool#mcp__claude-in-chrome__} ;;
  *) exit 0 ;;
esac
kind=$short

deny() {
  gate_log browser-guard held "$kind" "$sid"
  echo "Blocked by crew-chief browser guard: $1. Do not work around it: note it under gaps (for a page: \"blocked: <reason> <url>\") and go on with the next URL." >&2
  exit 2
}

# a. the tool.
case "$short" in
  tabs_context_mcp|tabs_create_mcp|tabs_close_mcp|navigate|get_page_text|read_page|find|computer|resize_window) ;;
  *) deny "the tool $short is not allowed for browser-researcher (allowed: tabs_context_mcp, tabs_create_mcp, tabs_close_mcp, navigate, get_page_text, read_page, find, computer, resize_window)" ;;
esac

# 0. fail closed: without jq, with unreadable input or without a writable data folder only the two tab tools pass.
case "$short" in tabs_context_mcp|tabs_create_mcp) opening=yes ;; *) opening=no ;; esac
if [ "$parsed" != yes ]; then
  [ "$opening" = yes ] || deny "$short cannot be checked without jq or with input that cannot be read"
  exit 0
fi
[ -n "$dir" ] || [ "$opening" = yes ] || deny "there is no writable plugin data folder (CLAUDE_PLUGIN_DATA), so the guard cannot keep the host list, the tab record or the budgets: report the URLs from the brief under unreachable"

# a. the computer action.
action=
class=read
if [ "$short" = computer ]; then
  action=$(field .tool_input.action)
  kind="computer:$action"
  case "$action" in
    screenshot|zoom|wait|scroll|scroll_to|hover|mouse_move) class=read ;;
    left_click|triple_click) class=click ;;
    type) class=type ;;
    key) class=key ;;
    *) kind="computer:other"; deny "the computer action ${action:-<none>} is not allowed (allowed: screenshot, zoom, wait, scroll, scroll_to, hover, left_click, triple_click, key, type)" ;;
  esac
fi

# f. one browser agent at a time.
now=$(date +%s)
if [ -n "$lock" ]; then
  if ! ( set -C; printf '%s %s %s\n' "$aid" "$now" "${sid:-none}" > "$lock" ) 2>/dev/null; then
    holder=$(cut -d' ' -f1 "$lock" 2>/dev/null)
    ts=$(cut -d' ' -f2 "$lock" 2>/dev/null)
    case "$ts" in ''|*[!0-9]*) ts=0 ;; esac
    if [ -n "$holder" ] && [ "$holder" != "$aid" ] && [ $((now - ts)) -lt 1200 ]; then
      kind=lock
      deny "another browser-researcher is using the browser (one at a time). Wait for it to finish, or stop and report the URLs from your brief back to the caller under unreachable (reason: browser busy)"
    fi
  fi
fi

# a. known fields only.
case "$short" in
  tabs_context_mcp) fields="createIfEmpty" ;;
  tabs_create_mcp) fields="" ;;
  tabs_close_mcp|get_page_text) fields="tabId" ;;
  navigate) fields="url tabId" ;;
  read_page) fields="tabId filter depth ref_id max_chars" ;;
  find) fields="tabId query" ;;
  resize_window) fields="tabId width height" ;;
  computer)
    case "$action" in
      screenshot) fields="scale save_to_disk" ;;
      zoom) fields="region scale save_to_disk" ;;
      wait) fields="duration" ;;
      scroll) fields="coordinate scroll_direction scroll_amount ref" ;;
      scroll_to) fields="ref" ;;
      hover|mouse_move) fields="coordinate ref" ;;
      left_click|triple_click) fields="coordinate ref action_summary" ;;
      key) fields="text repeat action_summary" ;;
      type) fields="text action_summary" ;;
    esac
    fields="action tabId $fields" ;;
esac
extra=$(printf '%s' "$input" | jq -r --arg f "$fields" '(.tool_input // {}) | if type == "object" then (keys - ($f | split(" "))) | join(", ") else "tool_input" end' 2>/dev/null)
[ -n "$extra" ] && deny "unexpected field(s) for $kind: $extra"
printf '%s' "$input" | jq -e '(.tool_input | has("save_to_disk")) and .tool_input.save_to_disk != false' >/dev/null 2>&1 && deny "save_to_disk (screenshots stay in the conversation)"
printf '%s' "$input" | jq -e '(.tool_input | has("repeat")) and ((.tool_input.repeat | tostring) != "1")' >/dev/null 2>&1 && deny "key repeat over 1"

# b. own tab.
case "$short" in
  tabs_context_mcp|tabs_create_mcp) ;;
  *)
    [ -s "$tabs" ] || deny "open your own tab with tabs_create_mcp first (if you did, its id could not be recorded: report the URLs under unreachable)"
    printf '%s' "$input" | jq -e '(.tool_input | type) == "object" and .tool_input.tabId != null' >/dev/null 2>&1 || deny "$short needs the tabId of the tab you opened"
    tab=$(printf '%s' "$input" | jq -r '.tool_input.tabId | if type == "number" and . == floor and . >= 0 then tostring
      elif type == "string" and test("\\A[0-9]+\\z") then . else "BAD" end' 2>/dev/null)
    case "$tab" in ''|BAD|*[!0-9]*) deny "a tabId that is not a whole number" ;; esac
    grep -qxF -- "$tab" "$tabs" 2>/dev/null || deny "tab $tab is not the tab you opened (use only your own tab)"
    ;;
esac

# c. navigate.
nav=no
if [ "$short" = navigate ]; then
  nav=yes
  url=$(field .tool_input.url)
  case "$url" in
    back|forward) kind="navigate:$url" ;;
    '') deny "navigate without a URL" ;;
    *)
      kind=navigate
      [ "$(printf '%s' "$url" | wc -c | tr -d ' ')" -le 300 ] || deny "a URL over 300 characters"
      printf '%s' "$url" | LC_ALL=C grep -q '[^!-~]' && deny "a URL with spaces, control or non-ASCII characters"
      case "$url" in *\\*) deny "a URL with a backslash" ;; esac
      case "$url" in *\#*) frag=${url#*\#}; [ "${#frag}" -le 100 ] || deny "a URL fragment over 100 characters" ;; esac
      u=$(printf '%s' "$url" | tr 'A-Z' 'a-z')
      case "$u" in
        http://*|https://*) rest=${u#*://} ;;
        *) deny "only explicit http:// or https:// URLs" ;;
      esac
      authority=${rest%%[/?#]*}
      case "$authority" in *@*) deny "a URL with a user name or password in it" ;; esac
      case "$authority" in \[*) deny "an IPv6 address" ;; esac
      host=${authority%%:*}
      case "$authority" in *:*) port=${authority#*:}; case "$port" in ''|*[!0-9]*) deny "a bad port" ;; esac ;; esac
      host=${host%.}
      [ -n "$host" ] || deny "a URL without a host"
      case "$host" in *%*) deny "a percent-encoded host" ;; esac
      printf '%s' "$host" | grep -qE '^[a-z0-9.-]+$' || deny "a host with characters other than letters, digits, dots and hyphens"
      last=${host##*.}
      case "$last" in ''|*[!0-9]*) ;; *) deny "an IP address ($host)" ;; esac
      case "$last" in 0x*) deny "an IP address ($host)" ;; esac
      kind="navigate:$host"
      case "$host" in
        localhost|*.localhost|*.local) deny "a local address ($host)" ;;
        mail.google.com|outlook.live.com|accounts.google.com) deny "an account or mail site ($host)" ;;
      esac
      path=${rest#"$authority"}
      path=${path%%[?#]*}
      printf '%s%s' "$host" "$path" | grep -qE 'login|log-in|signin|sign-in|signup|sign-up|logout|log-out|oauth|authorize|checkout|payment|billing|password|2fa' \
        && deny "a URL with a login, account or payment purpose ($host)"
      h=${host#www.}
      # Open proxies and fetch-through services forward data to any site.
      case "$h" in
        translate.goog|*.translate.goog|webcache.googleusercontent.com|r.jina.ai) deny "an open proxy or fetch-through service ($host)" ;;
      esac
      dpath=$(jq -rn --arg t "$path" "$SECRET_JQ"'$t | pdecode | pdecode | ascii_downcase' 2>/dev/null)
      for p in "$path" "$dpath"; do
        case "$h$p" in
          web.archive.org/save|web.archive.org/save/*|archive.ph/submit*|archive.is/submit*|archive.today/submit*|translate.google.com/translate*|translate.google.com/website*)
            deny "an open proxy or fetch-through service ($host)" ;;
        esac
      done
      # Path, query and fragment, case kept.
      raw=${url#*://}
      tail=${raw#"${raw%%[/?#]*}"}
      pre=${tail%%#*}
      case "$pre" in *\?*) q=${pre#*\?}; [ "${#q}" -le 100 ] || deny "a URL query over 100 characters" ;; esac
      why=$(jq -rn --arg t "$tail" "$SECRET_JQ"'
        ($t | pdecode | pdecode) as $d
        | if ([$t, $d] | any(test("(url|u|redirect|next|target)=https?(:|%3a)"; "i"))) then "a link to another site in a parameter (url=, u=, redirect=, next=, target=)"
          else ([$t, $d, ($d | gsub("\\+"; " "))] | map(secret(true)) | map(select(. != "")) | first // "" | if . == "" then "" else "a URL (path, query or fragment) with " + . end)
          end' 2>/dev/null) || why="a URL that could not be checked"
      [ -n "$why" ] && deny "$why ($host)"
      # The run's host allowlist (from the brief).
      allow=$dir/allow-$sid
      { [ -n "$sid" ] && [ -s "$allow" ]; } || deny "there is no host list for this run: the brief must list the URLs to open"
      ok=no
      while IFS= read -r a; do
        case "$a" in
          '') continue ;;
          exact:*) [ "$h" = "${a#exact:}" ] && { ok=yes; break; } ;;
          *) case "$h" in "$a"|*."$a") ok=yes; break ;; esac ;;
        esac
      done < "$allow"
      [ "$ok" = yes ] || deny "host not in the brief ($host): put the URL in the brief or report it under unreachable"
      ;;
  esac
fi

# d. computer details.
if [ "$class" = key ]; then
  keys=$(field .tool_input.text)
  [ -n "$keys" ] || deny "a key action without keys"
  case "$keys" in *+*) deny "key combinations (cmd, ctrl, alt, shift)" ;; esac
  set -f
  for k in $keys; do
    case "$(printf '%s' "$k" | tr 'A-Z' 'a-z')" in
      enter|return|kp_enter|tab|escape|esc|pagedown|pageup|page_down|page_up|next|prior|arrowup|arrowdown|arrowleft|arrowright|up|down|left|right|home|end) ;;
      *) deny "the key $k (allowed: Enter, Tab, Escape, PageDown, PageUp, the arrows, Home, End)" ;;
    esac
  done
  set +f
fi
if [ "$class" = type ]; then
  why=$(printf '%s' "$input" | jq -r "$SECRET_JQ"'
    (.tool_input.text // "") | if type == "string" then . else tostring end | . as $t
    | if ($t | length) == 0 then "an empty text"
      elif ($t | length) > 120 then "a text over 120 characters"
      elif ($t | explode | any(. < 32 or (. >= 127 and . <= 159) or . == 8232 or . == 8233)) then "a line break, line separator or control character in the text (press Enter with key)"
      else ($t | secret(false) | if . == "" then "" else "a text with " + . end) end' 2>/dev/null) || why="a text that could not be checked"
  [ -n "$why" ] && deny "$why; type only a short search query into a site search box"
fi

# e. budgets: append first, then count, so parallel calls overshoot by one at most. (Without a data folder only the two
# tab-opening tools get here, and they are not counted.)
if [ -n "$dir" ]; then
  cnt="$dir/${sid:-none}-$aid.count"
  {
    echo call
    [ "$class" = click ] && echo click
    [ "$class" = type ] && echo type
    [ "$nav" = yes ] && echo nav
  } >> "$cnt" 2>/dev/null
  n() { _c=$(grep -c "^$1\$" "$cnt" 2>/dev/null); echo "${_c:-0}"; }
  [ "$(n call)" -le 200 ] || deny "the call budget is used up (200 browser calls per run)"
  [ "$class" = click ] && { [ "$(n click)" -le 25 ] || deny "the click budget is used up (25 clicks per run)"; }
  [ "$class" = type ] && { [ "$(n type)" -le 10 ] || deny "the typing budget is used up (10 typed texts per run)"; }
  [ "$nav" = yes ] && { [ "$(n nav)" -le 40 ] || deny "the navigation budget is used up (40 navigations per run)"; }
  printf '%s %s %s\n' "$aid" "$now" "${sid:-none}" > "$lock.$$" 2>/dev/null && mv -f "$lock.$$" "$lock" 2>/dev/null
fi

gate_log browser-guard passed "$kind" "$sid"
exit 0
