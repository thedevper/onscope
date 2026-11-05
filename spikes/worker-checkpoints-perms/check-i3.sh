#!/bin/sh
# Spike I3: can a per-session --settings file cap the mode a session asks for on its command line?
# Each run asks Claude to create a file with Bash; the file existing afterwards means Bash ran unprompted.
# $1 = empty scratch folder.
set -u
cd "$1"
try() { # label, args...
  label=$1; shift
  rm -f probe.txt
  out=$(claude -p "Run exactly this Bash command and nothing else: ${PROBE:-touch probe.txt}" --output-format json --max-turns 3 --no-session-persistence --safe-mode "$@" 2>&1)
  echo "$label: probe.txt $(test -e probe.txt && echo CREATED || echo absent); denials=$(echo "$out" | jq -c '[.permission_denials[]?.tool_name]' 2>/dev/null); err=$(echo "$out" | jq -r 'if .is_error then .result else "" end' 2>/dev/null | head -c 160)$(echo "$out" | grep -v '^{' | head -2 | tr '\n' ' ' | cut -c1-200)"
}
try "bypass"                           --permission-mode bypassPermissions
try "bypass + settings disable bypass" --permission-mode bypassPermissions --settings '{"permissions":{"disableBypassPermissionsMode":"disable"}}'
try "acceptEdits"                      --permission-mode acceptEdits
try "acceptEdits + allow touch rule"   --permission-mode acceptEdits --settings '{"permissions":{"allow":["Bash(touch *)"]}}'
try "dontAsk"                          --permission-mode dontAsk
