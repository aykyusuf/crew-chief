#!/bin/sh
# crew-chief gate decision log: a cheap, private record of what the gates decided, so false alarms can be counted
# instead of noticed late (record now, review after a week or two).
#
# Library (sourced by security-gate.sh, ui-write-check.sh, ui-brief-check.sh, verify-gate.sh):
#   gate_log <hook> <decision> <kind> [session id]
# appends ONE tab-separated line to $CLAUDE_PLUGIN_DATA/gate-log/<yyyy-mm>/<session id, first 8>.tsv:
#   unix time, hook, decision (held | passed-retry | exempt | noted | passed), kind, fingerprint
# (noted: the verification gate's observe note, which never holds; summary shows it apart from the retry ratio)
# kind is a short coarse label (risk categories, a file extension, an agent type, a mode) and the fingerprint is a
# cksum of hook + kind, so repeats can be counted. No command text, path, file name, prompt or secret is ever written.
# One file per session (append-only), so concurrent sessions never write the same file. A file stops growing at 2000
# lines; month folders older than 90 days are removed in the background at most once a day. Without CLAUDE_PLUGIN_DATA
# or a session id it does nothing. It never prints and always returns 0: a log error never changes a gate.
#
# CLI:
#   gate-log.sh summary [days]   per hook over the last <days> days (default 14): held, passed-retry and exempt counts,
#                                the retry ratio, the top 5 kinds by holds, and how many sessions. Reads
#                                $CLAUDE_PLUGIN_DATA/gate-log, else every ~/.claude/plugins/data/crew-chief*/gate-log.
#                                Exempt lines are written only where the gate would otherwise have held.
# All variables here start with _gl_ so a sourcing gate's own variables are never touched.

gate_log() {
  {
    [ -n "${CLAUDE_PLUGIN_DATA:-}" ] || return 0
    _gl_sid=$(printf '%s' "${4:-}" | tr -cd 'A-Za-z0-9_-' | cut -c1-8)
    [ -n "$_gl_sid" ] || return 0
    _gl_hook=$(printf '%s' "$1" | tr -cd 'a-z-' | cut -c1-20)
    _gl_dec=$(printf '%s' "$2" | tr -cd 'a-z-' | cut -c1-14)
    _gl_kind=$(printf '%s' "$3" | tr -cd 'A-Za-z0-9,.+:_-' | cut -c1-48)
    [ -n "$_gl_hook" ] && [ -n "$_gl_dec" ] || return 0
    [ -n "$_gl_kind" ] || _gl_kind=none
    _gl_base="$CLAUDE_PLUGIN_DATA/gate-log"
    _gl_dir="$_gl_base/$(date +%Y-%m)"
    _gl_file="$_gl_dir/$_gl_sid.tsv"
    mkdir -p "$_gl_dir" || return 0
    if [ -f "$_gl_file" ]; then
      _gl_n=$(wc -l < "$_gl_file" | tr -d ' ')
      case "$_gl_n" in ''|*[!0-9]*) _gl_n=0 ;; esac
      [ "$_gl_n" -lt 2000 ] || return 0
    fi
    _gl_fp=$(printf '%s\t%s' "$_gl_hook" "$_gl_kind" | cksum | cut -d' ' -f1)
    printf '%s\t%s\t%s\t%s\t%s\n' "$(date +%s)" "$_gl_hook" "$_gl_dec" "$_gl_kind" "$_gl_fp" >> "$_gl_file"
    # Prune month folders older than 90 days, at most once a day, detached so the hook never waits for it.
    _gl_mark="$_gl_base/.pruned"
    if [ -z "$(find "$_gl_mark" -mtime -1 2>/dev/null)" ]; then
      : > "$_gl_mark"
      ( find "$_gl_base" -mindepth 1 -maxdepth 1 -type d -name '[0-9][0-9][0-9][0-9]-[0-9][0-9]' -mtime +90 -exec rm -rf {} + </dev/null >/dev/null 2>&1 & ) </dev/null >/dev/null 2>&1
    fi
  } </dev/null >/dev/null 2>&1
  return 0
}

# gate_log_sid <hook input json>: the session id without jq (the UI gates do not read it otherwise).
gate_log_sid() {
  printf '%s' "$1" | tr -d '\n' | sed -nE 's/.*"session_id"[[:space:]]*:[[:space:]]*"([A-Za-z0-9_-]+)".*/\1/p' 2>/dev/null | cut -c1-8
  return 0
}

_gl_summary() {
  _gl_days=${1:-14}
  # zsh: an empty glob must expand to nothing, not stop with "no matches found".
  [ -n "${ZSH_VERSION:-}" ] && setopt local_options null_glob 2>/dev/null
  case "$_gl_days" in ''|*[!0-9]*) echo "usage: gate-log.sh summary [days]" >&2; return 1 ;; esac
  _gl_since=$(( $(date +%s) - _gl_days * 86400 ))
  # The globs are expanded directly (never word-split), so a home folder with a space in it works.
  if [ -n "${CLAUDE_PLUGIN_DATA:-}" ]; then
    _gl_where="$CLAUDE_PLUGIN_DATA/gate-log"
    _gl_files=$(for _gl_f in "$CLAUDE_PLUGIN_DATA"/gate-log/*/*.tsv; do [ -f "$_gl_f" ] && printf '%s\n' "$_gl_f"; done)
  else
    _gl_where="$HOME/.claude/plugins/data/crew-chief*/gate-log"
    _gl_files=$(for _gl_f in "$HOME"/.claude/plugins/data/crew-chief*/gate-log/*/*.tsv; do [ -f "$_gl_f" ] && printf '%s\n' "$_gl_f"; done)
  fi
  echo "crew-chief gate log, last $_gl_days day(s)"
  if [ -z "$_gl_files" ]; then
    echo "No records. (Read from: $_gl_where)"
    return 0
  fi
  # shellcheck disable=SC2086
  printf '%s\n' "$_gl_files" | while IFS= read -r _gl_f; do
    awk -F '\t' -v s="${_gl_f##*/}" -v since="$_gl_since" 'NF >= 5 && $1 ~ /^[0-9]+$/ && $1 >= since { print $0 "\t" s }' "$_gl_f" 2>/dev/null
  done | awk -F '\t' '
    { h = $2; d = $3; hooks[h] = 1; c[h, d]++
      if (!((h, $6) in seen)) { seen[h, $6] = 1; sess[h]++ }
      if (d == "held") { fh[h, $5]++; fk[$5] = $4 } }
    END {
      n = 0
      for (h in hooks) order[++n] = h
      for (i = 1; i <= n; i++) for (j = i + 1; j <= n; j++) if (order[j] < order[i]) { t = order[i]; order[i] = order[j]; order[j] = t }
      for (i = 1; i <= n; i++) {
        h = order[i]; held = c[h, "held"] + 0; retry = c[h, "passed-retry"] + 0
        ratio = held > 0 ? sprintf("%.2f", retry / held) : "-"
        printf "\n%s: held %d, passed-retry %d, exempt %d", h, held, retry, c[h, "exempt"] + 0
        if (c[h, "noted"] + 0 > 0) printf ", noted %d", c[h, "noted"]
        if (c[h, "passed"] + 0 > 0) printf ", passed %d", c[h, "passed"]
        printf "; retry ratio %s; sessions %d\n", ratio, sess[h]
        m = 0
        for (k in fh) { split(k, p, SUBSEP); if (p[1] == h) { top[++m] = p[2] } }
        for (a = 1; a <= m; a++) for (b = a + 1; b <= m; b++) if (fh[h, top[b]] > fh[h, top[a]]) { t = top[a]; top[a] = top[b]; top[b] = t }
        for (a = 1; a <= m && a <= 5; a++) printf "  %6d held  %-28s (fp %s)\n", fh[h, top[a]], fk[top[a]], top[a]
        delete top
      }
      if (n == 0) print "\nNo records in this window."
    }'
  echo ""
  echo "Retry ratio = passed-retry / held: near 1 means the hold is mostly dismissed (likely a false alarm or a hold that adds little)."
  echo "Numbers are only as good as the logging points: only holds, retries, observe notes and the named exemptions are recorded, not every pass."
  return 0
}

# The command-line part runs only for `summary`: sourced by a gate (under any shell, whatever $0 and $1 are) this file
# only defines functions and never prints or exits.
if [ "${1:-}" = summary ] && [ "${0##*/}" = gate-log.sh ]; then
  shift
  _gl_summary "$@"
  exit $?
fi
