#!/bin/sh
# Runs the root-cause vs none eval (PLAN.md). Usage: run.sh <out dir> <runs> <cap per arm USD> [case glob]
# Builds two plugin copies of HEAD from git archive: on (as committed) and off (skills/root-cause removed),
# each with only this eval's cases under rcvn/ (no hidden graders), then runs both arms at once.
set -eu
out=$1; runs=$2; cap=$3; glob=${4:-'rcvn-*'}
root=$(git rev-parse --show-toplevel)
head=$(git rev-parse --short HEAD)
mkdir -p "$out"
for arm in on off; do
  d="$out/$arm"
  [ -e "$d" ] && { echo "$d exists; pick a new out dir" >&2; exit 2; }
  mkdir -p "$d"
  git -C "$root" archive HEAD | tar -x -C "$d"
  mv "$d/evals/root-cause-vs-none/cases" "$d/rcvn"
  rm -r "$d/evals"
  [ "$arm" = off ] && rm -r "$d/skills/root-cause"
  [ -d "$d/skills/root-cause" ] && echo "$arm: root-cause present" || echo "$arm: root-cause absent"
done
echo "HEAD $head" > "$out/head.txt"
for arm in on off; do
  claude plugin eval "$out/$arm" --eval-dir rcvn --case "$glob" --runs "$runs" --ablation none -j 2 \
    --model claude-opus-5-5 --scaffold --trust-plugin --no-publish --keep-temp --max-cost-usd "$cap" \
    --allow-tools Bash Edit Write --output-dir "$out/$arm-results" --json "$out/$arm.json" > "$out/$arm.log" 2>&1 &
  eval "pid_$arm=$!"
done
bad=0
for arm in on off; do
  eval "wait \$pid_$arm" || { echo "the $arm arm's eval failed: see $out/$arm.log" >&2; bad=1; }
done
[ "$bad" = 0 ] || exit 1
echo "done: $out/on.json $out/off.json"
