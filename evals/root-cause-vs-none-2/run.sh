#!/bin/sh
# Runs evals/root-cause-vs-none-2 (RESULTS.md). Usage: run.sh <out dir> <runs> <cap per arm USD> ["case case…", all when empty] [arms] [model]
# Builds a plugin copy of HEAD per arm from git archive: on (as committed) and off (skills/root-cause removed, and
# its name taken out of every file left). Neither copy holds docs, tests or a hidden grader. At most 2 runs at once.
set -eu
out=$1; runs=$2; cap=$3; only=${4:-}; arms=${5:-on off}; model=${6:-claude-opus-5-6}
root=$(git rev-parse --show-toplevel)
mkdir -p "$out"
case $arms in *' '*) jobs=1 ;; *) jobs=2 ;; esac
for arm in $arms; do
  d="$out/$arm"
  [ -e "$d" ] && { echo "$d exists; pick a new out dir" >&2; exit 2; }
  mkdir -p "$d"
  git -C "$root" archive HEAD | tar -x -C "$d"
  mv "$d/evals/root-cause-vs-none-2/cases" "$d/rcvh"
  # --case takes one name with * only, so a list is made by leaving the other cases out of the copy.
  [ -z "$only" ] || for c in "$d"/rcvh/*; do case " $only " in *" ${c##*/} "*) ;; *) rm -r "$c" ;; esac; done
  rm -r "$d/evals" "$d/docs" "$d/tests" "$d/qa" "$d/spikes"
  if [ "$arm" = off ]; then
    rm -r "$d/skills/root-cause"
    # The eval's own case files keep the name (the skill-fired grader); a run never sees them.
    { grep -rlI 'root-cause' "$d" --exclude-dir=rcvh || [ $? = 1 ]; } | while IFS= read -r f; do perl -pi -e 's/root-cause/debugging/g' "$f"; done
    if grep -rn 'root-cause' "$d" --exclude-dir=rcvh; then echo "off: the skill is still named" >&2; exit 2; fi
  fi
  [ -d "$d/skills/root-cause" ] && echo "$arm: root-cause present" || echo "$arm: root-cause absent"
done
git -C "$root" rev-parse HEAD > "$out/head.txt"
echo "$model" > "$out/model.txt"
for arm in $arms; do
  claude plugin eval "$out/$arm" --eval-dir rcvh --case 'rcvh-*' --runs "$runs" --ablation none --threshold 0 -j "$jobs" \
    --model "$model" --scaffold --trust-plugin --no-publish --keep-temp --max-cost-usd "$cap" \
    --allow-tools Bash Edit Write --output-dir "$out/$arm-results" --json "$out/$arm.json" > "$out/$arm.log" 2>&1 &
  eval "pid_$arm=$!"
done
bad=0
for arm in $arms; do
  eval "wait \$pid_$arm" || { echo "the $arm arm ended with an error: see $out/$arm.log" >&2; bad=1; }
done
exit $bad
