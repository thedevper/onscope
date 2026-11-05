#!/bin/sh
# Spike I2 measurements: run from anywhere; $1 = an empty scratch folder outside the repo, $2 = repo to clone.
set -eu
NS=${CK_NS:-refs/worktree/onscope}
S=$1 SRC=$2 CK=$(cd "$(dirname "$0")" && pwd)/checkpoint.sh
ms() { perl -MTime::HiRes=time -e 'printf "%d", time*1000'; }
kb() { du -sk "$1" | cut -f1; }
cd "$S"
git clone -q --no-local "$SRC" repo
cd repo
git -c gc.auto=0 gc -q
git worktree add -q -b w1 ../w1
git worktree add -q -b w2 ../w2
echo "== start: objects $(kb .git/objects) KB, $(git count-objects -v | grep -E '^(count|size-pack)' | tr '\n' ' ')"
echo "== tracked files: $(git ls-files | wc -l), worktree size $(kb ../w1) KB"

cd ../w1
echo "== 20 checkpoints, each after a small edit to 3 files + 1 new file"
t0=$(ms)
for i in $(seq 1 20); do
  echo "edit $i" >> README.md; echo "edit $i" >> CREDITS.md; echo "edit $i" >> package.json
  echo "new $i" > "new-$i.txt"
  "$CK" save w1 >/dev/null
done
t1=$(ms)
echo "   total $((t1 - t0)) ms, $(( (t1 - t0) / 20 )) ms per save; objects now $(kb ../repo/.git/objects) KB, $(git count-objects -v | grep '^count')"

echo "== one 20 MB untracked binary, then save"
head -c 20000000 /dev/urandom > big.bin
t0=$(ms); "$CK" save w1 >/dev/null; t1=$(ms)
echo "   save $((t1 - t0)) ms; objects $(kb ../repo/.git/objects) KB"
rm big.bin

echo "== visibility"
echo "   w1 sees:   $(git for-each-ref $NS | wc -l | tr -d ' ') refs"
echo "   main sees: $(git -C ../repo for-each-ref $NS | wc -l | tr -d ' ') refs, branches: $(git -C ../repo branch --format='%(refname:short)' | tr '\n' ' ')"
echo "   w2 sees:   $(git -C ../w2 for-each-ref $NS | wc -l | tr -d ' ') refs"
echo "   main 'git log --all' mentions a checkpoint: $(git -C ../repo log --all --oneline | grep -c 'onscope checkpoint' || true)"
echo "   w1   'git log --all' mentions a checkpoint: $(git log --all --oneline | grep -c 'onscope checkpoint' || true)"
echo "   ref store: $(git for-each-ref "$NS/w1" | wc -l | tr -d ' ') refs under $NS/w1"

echo "== revert to checkpoint 5"
t0=$(ms); "$CK" revert w1 5; t1=$(ms)
echo "   revert $((t1 - t0)) ms; README tail: $(tail -1 README.md); new-6.txt exists: $(test -e new-6.txt && echo yes || echo no); new-5.txt exists: $(test -e new-5.txt && echo yes || echo no)"
echo "   index untouched (status of README): $(git status --porcelain README.md)"
"$CK" revert w1 pre-revert >/dev/null
echo "   undo: README tail $(tail -1 README.md), new-20.txt $(test -e new-20.txt && echo yes || echo no)"

echo "== guard: commit, then revert to 5"
git commit -q --allow-empty -m other
"$CK" revert w1 5 2>&1 | sed 's/^/   /' || true
git reset -q --soft HEAD~1

echo "== gc keeps checkpoints"
git -C ../repo gc -q --prune=now
echo "   after gc --prune=now: checkpoint 1 readable: $(git cat-file -e $NS/w1/1 && echo yes); objects $(kb ../repo/.git/objects) KB"
git -C ../repo reflog expire --expire=now --all; git -C ../repo gc -q --prune=now
echo "   after reflog expire + gc: checkpoint 1 readable: $(git cat-file -e $NS/w1/1 && echo yes)"

echo "== worktree remove drops the refs; gc then frees the objects"
cd ../repo
git worktree remove --force ../w1
echo "   refs left anywhere: $(git for-each-ref | grep -c onscope || true)"
git gc -q --prune=now
echo "   objects after gc: $(kb .git/objects) KB"
