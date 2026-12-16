#!/bin/sh
# crew-chief PreToolUse hook (matcher Agent): research and reading work goes to its tier, not to general-purpose.
# An Agent call to general-purpose, claude or no type whose brief (description + prompt) has a research signal (WebSearch,
# WebFetch, a URL, source/kaynak, research/araştır, quote/alıntı, claim/iddia, web) or a reading signal (count/sayı,
# analyse/analiz, read all/tüm dosyaları oku, summar*) and NO building signal (implement, build, refactor, fix/düzelt,
# write code/kod yaz, create a file, a named code file) is held ONCE (exit 2, the reason on stderr goes to the model):
# web research belongs to crew-chief:researcher (a brief that mentions a browser, Chrome, tarayıcı or a JavaScript-only
# page also gets a line naming crew-chief:browser-researcher), reading or counting across files to crew-chief:deep-reader. The held
# call is remembered (cksum of subagent_type + description + cwd in ${CLAUDE_PLUGIN_DATA}/tier-gate, four hours), so the
# same call sent again passes. A brief that says why general-purpose is used ("general-purpose because ...", "reason:",
# "çünkü") passes at once.
#
# Only in auto and delegate mode (mode-guard.sh writes ${CLAUDE_PLUGIN_DATA}/modes/<session> only for solo; solo passes
# here and mode-guard.sh blocks the call). Negated phrases ("do not write code", "kod yazma", "düzeltme") are not
# building signals, and "source code", "kaynak kod", "open source" are not research signals; framework names such as
# three.js are not code files.
#
# CREW_CHIEF_TIER_GATE=off turns it off. Needs jq and ${CLAUDE_PLUGIN_DATA}; without them, or when the input cannot be
# parsed, it lets the call through. It never blocks by accident.

input=$(cat)
[ "${CREW_CHIEF_TIER_GATE:-on}" = "off" ] && exit 0
command -v jq >/dev/null 2>&1 || exit 0
[ -n "${CLAUDE_PLUGIN_DATA:-}" ] || exit 0
printf '%s' "$input" | jq -e 'type == "object" and (.tool_input | type) == "object"' >/dev/null 2>&1 || exit 0

atype=$(printf '%s' "$input" | jq -r '.tool_input.subagent_type // empty | strings' 2>/dev/null)
case "$atype" in
  ''|general-purpose|claude) ;;
  *) exit 0 ;;
esac
prompt=$(printf '%s' "$input" | jq -r '.tool_input.prompt // empty | strings' 2>/dev/null)
[ -n "$prompt" ] || exit 0
desc=$(printf '%s' "$input" | jq -r '.tool_input.description // empty | strings' 2>/dev/null)
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty | strings' 2>/dev/null)
[ -n "$cwd" ] || cwd=$(pwd)
sid=$(printf '%s' "$input" | jq -r '.session_id // empty | strings' 2>/dev/null)

# Solo mode: mode-guard.sh blocks every subagent; nothing to say here. No session id or no record = auto.
case "$sid" in
  ''|*[!A-Za-z0-9_-]*) ;;
  *) [ "$(cat "$CLAUDE_PLUGIN_DATA/modes/$sid" 2>/dev/null)" = "solo" ] && exit 0 ;;
esac

# web: a research signal; read: only a reading signal; empty: pass (no signal, a building signal, or a stated reason).
kind=$(printf '%s\n%s' "$desc" "$prompt" | jq -R -s -r '
  def lower: gsub("Ç"; "ç") | gsub("Ğ"; "ğ") | gsub("İ"; "i") | gsub("Ö"; "ö") | gsub("Ş"; "ş") | gsub("Ü"; "ü") | ascii_downcase;
  def w($re): test("(?<![[:alnum:]_])(" + $re + ")(?![[:alnum:]_])");
  lower as $p
  # A stated reason for general-purpose passes.
  | if ($p | test("(general[- ]?purpose|genel[[:space:]]+amaçlı)[^.\n]{0,100}(because|since|reason|gerekçe|sebep|çünkü|zira|needs?|requires?|gerek)")
        or test("(because|reason|gerekçe|sebep|çünkü|zira)[^.\n]{0,100}(general[- ]?purpose|genel[[:space:]]+amaçlı)")
        or test("(general[- ]?purpose|genel[[:space:]]+amaçlı)[[:space:]]*[:(]")) then ""
    else
      ($p | test("https?://|websearch|webfetch")) as $url
      | ($p | gsub("https?://[^[:space:]]+"; " ")
          # framework names are not code files; source code, open source and the like are not research
          | gsub("(?<![[:alnum:]_])(next|node|vue|nuxt|three|react|express|d3|chart|alpine|ember|solid|svelte|p5|pixi|babylon|deno)\\.js(?![[:alnum:]])"; " ")
          | gsub("(kaynak|source)[[:space:]]+(kod[[:alnum:]]*|code|files?|dosya[[:alnum:]]*|maps?|tree|control|text)"; " ")
          | gsub("(open|açık)[- ]?(source|kaynak)[[:alnum:]]*|data[[:space:]]+sources?|sources/"; " ")
          # negated work: do not write code, never fix, kod yazma, düzeltme
          | gsub("(do[[:space:]]+not|don.t|never|without|no)[[:space:]]+([[:alnum:]]+[[:space:]]+)?(write|writing|implement[[:alnum:]]*|build[[:alnum:]]*|fix[[:alnum:]]*|edit[[:alnum:]]*|modif[[:alnum:]]*|refactor[[:alnum:]]*|chang[[:alnum:]]*|creat[[:alnum:]]*|code)"; " ")) as $t
      | ($t | w("implement[[:alnum:]]*|build|builds|building|refactor[[:alnum:]]*|fix|fixes|fixing|düzelt(?!me)[[:alnum:]]*|duzelt(?!me)[[:alnum:]]*|kod(u|lar[ıi])?[[:space:]]+yaz(?!ma|me)[[:alnum:]]*|write[[:space:]]+(the[[:space:]]+|a[[:space:]]+)?(code|script|function|tests?)|create[[:space:]]+(a[[:space:]]+|the[[:space:]]+)?(new[[:space:]]+)?file")
          or test("[[:alnum:]_./-]*[[:alnum:]_-]\\.(ts|tsx|js|jsx|mjs|cjs|py|sh|go|rs|rb|java|kt|swift|dart|c|cc|cpp|h|cs|php|vue|svelte|css|scss|html|sql)(?![[:alnum:]])")) as $build
      | ($url or ($t | w("web|kaynak[[:alnum:]]*|sources?|araştır[[:alnum:]]*|arastir[[:alnum:]]*|research[[:alnum:]]*|alıntı[[:alnum:]]*|alinti[[:alnum:]]*|quotes?|quoted|claims?|iddia[[:alnum:]]*"))) as $web
      | ($t | w("count|counts|counting|sayı[[:alnum:]]*|sayi[[:alnum:]]*|sayım[[:alnum:]]*|analy[sz][[:alnum:]]*|analiz[[:alnum:]]*|read[[:space:]]+all|(tüm|bütün|tum|butun)[[:space:]]+dosyaları[[:space:]]+oku|summar[[:alnum:]]*|özetle[[:alnum:]]*")) as $read
      | if $build then "" elif $web then "web" elif $read then "read" else "" end
    end' 2>/dev/null)
[ -n "$kind" ] || exit 0

here=$(dirname "$0")
root="${CLAUDE_PLUGIN_ROOT:-$(cd "$here/.." 2>/dev/null && pwd)}"
[ -f "$here/gate-log.sh" ] && . "$here/gate-log.sh" || gate_log() { :; }

dir="$CLAUDE_PLUGIN_DATA/tier-gate"
key=$(printf '%s\n%s\n%s' "$atype" "$desc" "$cwd" | cksum 2>/dev/null | tr ' ' '-')
[ -n "$key" ] || exit 0
if [ -f "$dir/$key" ] && [ -n "$(find "$dir/$key" -mmin -240 2>/dev/null)" ]; then
  gate_log agent-tier-check passed-retry "${atype:-none}:$kind" "$sid"
  exit 0
fi
mkdir -p "$dir" 2>/dev/null || exit 0
: > "$dir/$key" 2>/dev/null || exit 0
find "$dir" -type f -mmin +240 -delete 2>/dev/null

{
  if [ "$kind" = web ]; then
    echo "Held back once by crew-chief: this brief is web research, which goes to crew-chief:researcher (Sonnet, read-only, sources with URL, access date and a verbatim quote), not to ${atype:-an agent without a type}. Reading or counting across the project's files goes to crew-chief:deep-reader, lookups to crew-chief:scanner."
    echo "If the brief names an output file in the project (docs/...): the researcher writes its result as JSON to the crew-chief reports folder and returns the path; convert it yourself with node \"$root/scripts/research-export.mjs\" <result.json> <out.md> (a claims table plus the gaps)."
    # A brief about a browser or pages a fetch cannot open: name the browser tier (and ui-tester for the user's own app).
    if printf '%s\n%s' "$desc" "$prompt" | grep -Eiq 'chrome|browser|tarayıcı|Tarayıcı|TARAYICI|tarayici|javascript[- ]only|js[- ]only|bot protection|http 403'; then
      echo "This brief mentions a browser: pages the researcher could not open (HTTP 403 bot protection, JavaScript-only pages, files over 10 MB, archive pages) go to crew-chief:browser-researcher (Sonnet, its own Claude in Chrome tab, read-mostly, one at a time) with the URLs and the question in the brief; it reports back to you. Checking your own app in a browser goes to crew-chief:ui-tester."
    fi
  else
    echo "Held back once by crew-chief: this brief reads, counts or summarises files, which goes to crew-chief:deep-reader (Sonnet, read-only; a long report goes to the crew-chief reports folder), not to ${atype:-an agent without a type}. Lookups and log filtering go to crew-chief:scanner, web research with sources to crew-chief:researcher."
  fi
  echo "If general-purpose is really the right agent (for example the work needs a skill the fitting tier cannot load), say why in one sentence in the call's description (\"general-purpose because ...\") or send the same call again; either passes. Pass model explicitly."
} >&2
gate_log agent-tier-check held "${atype:-none}:$kind" "$sid"
exit 2
