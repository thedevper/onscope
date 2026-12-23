#!/bin/sh
# onscope's fail-closed PreToolUse wrapper for the Antigravity CLI (agy), #1240.
# usage (from a hooks.json the agy adapter writes):
#   /bin/sh agy-guard.sh <agy-policy.mjs> <worktree> <branch> <deny log> <run temp folder>
#
# agy runs a user or workspace PreToolUse hook FAIL-OPEN: a non-zero exit, a crash, a timeout, a missing binary or
# output that is not valid JSON lets the tool call run (agy 1.6.1 docs/hooks.md "Error Handling"; measured in
# docs/harness-adapter.md). Only exit 0 with {"decision":"deny"} on stdout blocks. So this wrapper, plain POSIX sh
# (bash's sh and dash alike) with no node, prints a deny it builds itself for every outcome but one: the policy ran,
# exited 0 within its time and its first line is exactly {"decision":"allow"}. A TERM, INT or HUP to the wrapper also
# prints the deny, kills the policy and removes the temp files. The reason is cut to plain
# characters, so the deny is always valid JSON, and each deny is appended to the deny log (outside the worktree),
# which the adapter reads after the run. Every call first touches <deny log>.hooked: the adapter's proof that agy
# loaded this hook at all.
# No job control (set -m fails under dash without a tty): the policy stays in agy's process group, so the adapter's
# one group kill ends the policy and its guards too. The policy reads the hook input itself, so the watchdog covers an
# input that is never closed and no file holds it; its answer goes to a file in the run's own folder, which the adapter
# removes, under a name known before the file is made.
pid='' tout=''
log=${4:-}
cleanup() {
  p=''
  # The wait returns when the policy is gone, not only signalled (#1259: a busy machine still showed it after the exit).
  # A signal between the policy's fork and pid=$! finds pid empty: $! is the policy then (the first background job).
  [ "$pid" = gone ] || p=${pid:-$!}
  [ -n "$p" ] && { kill -9 "$p"; wait "$p"; } 2>/dev/null
  [ -n "$tout" ] && rm -f "$tout"
}
deny() {
  # No signal may re-enter deny() before its JSON is out: a second one would exit with nothing printed (fail open).
  trap '' TERM INT HUP
  why=$(printf '%s' "$1" | tr -cd 'A-Za-z0-9 .,:;_/()=+-' | cut -c1-400)
  printf '{"decision":"deny","reason":"onscope guard (fail-closed): %s"}\n' "$why"
  [ -n "$log" ] && printf '%s\n' "$why" >> "$log" 2>/dev/null
  cleanup
  exit 0
}
trap 'deny "the guard was stopped by a signal"' TERM INT HUP
[ $# -eq 5 ] || deny "wrapper called with $# arguments, not 5"
# true, not ":": a failed redirect on a special builtin ends dash with nothing printed (fail open).
{ [ -n "$log" ] && true > "$log.hooked"; } 2>/dev/null || deny "could not write the hook marker next to the deny log"
[ -f "$1" ] || deny "policy script $1 is missing"
[ -d "$5" ] || deny "the run temp folder $5 is missing"
command -v node >/dev/null 2>&1 || deny "node is not on PATH, so the guards cannot run"
tout="$5/out.$$"
true > "$tout" || deny "could not make a temp file"
# Through fd 3: a background job's own stdin is /dev/null.
{ node "$1" "$2" "$3" <&3 3<&- > "$tout" 2>/dev/null & } 3<&0
pid=$!
# The watchdog ends a policy that runs past 50 s, inside the 60 s hook timeout the adapter writes (an agy timeout
# would fail open). It is never signalled: a TERM that reaches a shell between fork and exec is lost (measured:
# watchdog sleeps left behind under bash's sh and dash), so it sleeps 1 s at a time and ends by itself within 1 s of
# the wrapper. A seconds value that is not a number ends the policy at once (fail-closed). Its stdio is closed so agy
# never waits on it.
w=$$
(
  n=${ONSCOPE_AGY_GUARD_SECONDS:-50}
  while [ "$n" -gt 0 ]; do
    sleep 1
    kill -0 "$w" 2>/dev/null || exit 0
    n=$((n - 1))
  done
  kill -9 "$pid" 2>/dev/null
) </dev/null >/dev/null 2>&1 &
wait "$pid"
rc=$?
pid=gone
first=$(sed -n 1p "$tout")
why=$(sed -n 2p "$tout")
[ "$rc" -eq 0 ] || deny "the policy exited $rc (crash, kill or timeout)"
if [ "$first" = '{"decision":"allow"}' ]; then
  trap '' TERM INT HUP # the allow line goes out whole, or the deny above did
  cleanup
  printf '{"decision":"allow"}\n'
  exit 0
fi
[ "$first" = '{"decision":"deny"}' ] && deny "${why:-denied}"
deny "the policy printed no decision"
