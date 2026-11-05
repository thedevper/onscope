#!/bin/sh
# Spike I4 follow-up: does `disable-model-invocation: true` take a skill's description out of the prompt?
# Runs the onscope copy at $2 with --plugin-dir (installed onscope off), as is and with the flag on 4 skills.
# $1 = empty scratch folder, $2 = onscope checkout.
set -u
S=$1 R=$2
cd "$S"
mkdir -p plain hidden
for d in plain hidden; do
  for p in .claude-plugin agents hooks mods output-styles rules scripts skills package.json; do cp -R "$R/$p" "$d/"; done
done
for s in setup persona safety recommend; do
  f=hidden/skills/$s/SKILL.md
  awk 'NR==1{print; print "disable-model-invocation: true"; next} {print}' "$f" > "$f.new" && mv "$f.new" "$f"
done
OFF='{"enabledPlugins":{"onscope@onscope":false}}'
tok() {
  claude -p 'Reply with just OK. Do not use any tool.' --output-format json --max-turns 1 --no-session-persistence --settings "$OFF" "$@" 2>/dev/null |
    jq '.usage.input_tokens + .usage.cache_creation_input_tokens + .usage.cache_read_input_tokens'
}
echo "no onscope:     $(tok)"
echo "plain copy:     $(tok --plugin-dir "$S/plain")"
echo "4 skills hidden: $(tok --plugin-dir "$S/hidden")"
