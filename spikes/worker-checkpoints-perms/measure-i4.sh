#!/bin/sh
# Spike I4: prompt tokens of one first request, with and without onscope / plugins / MCP / skills.
# $1 = an empty scratch folder to run in (no project CLAUDE.md), $2 = runs per variant (default 1).
# Prompt tokens = input_tokens + cache_creation_input_tokens + cache_read_input_tokens of `claude -p` json usage.
set -u
cd "$1"
N=${2:-1}
P='Reply with just OK. Do not use any tool.'
off() { # settings JSON turning the named plugins off
  printf '{"enabledPlugins":{'; sep=''
  for p in "$@"; do printf '%s"%s":false' "$sep" "$p"; sep=','; done
  printf '}}'
}
ALL=$(jq -r '.enabledPlugins | keys[]' ~/.claude/settings.json)
run() { # label, extra args...
  label=$1; shift
  i=0
  while [ $i -lt "$N" ]; do
    out=$(claude -p "$P" --output-format json --max-turns 1 --no-session-persistence "$@" 2>/dev/null)
    echo "$out" | jq -r --arg l "$label" '"\($l)\t\(.usage.input_tokens + .usage.cache_creation_input_tokens + .usage.cache_read_input_tokens)\tin=\(.usage.input_tokens) cc=\(.usage.cache_creation_input_tokens) cr=\(.usage.cache_read_input_tokens)\t\(.result|tostring|.[0:20])"'
    i=$((i + 1))
  done
}
run full
run no-onscope           --settings "$(off onscope@onscope)"
run no-onscope-no-rodu   --settings "$(off onscope@onscope rodu@onscope)"
# shellcheck disable=SC2086
run no-plugins           --settings "$(off $ALL)"
run no-mcp               --strict-mcp-config
run no-skills            --disable-slash-commands
run no-plugins-no-mcp    --settings "$(off $ALL)" --strict-mcp-config
run safe-mode            --safe-mode
