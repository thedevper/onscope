#!/bin/sh
# Spike I2: does `git gc` keep objects reachable only from another worktree's refs/worktree/* ?
# $1 = empty scratch folder, $2 = repo to clone.
set -u
S=$1 SRC=$2 CK=$(cd "$(dirname "$0")" && pwd)/checkpoint.sh
cd "$S" && git clone -q --no-local "$SRC" repo && cd repo && git worktree add -q -b w1 ../w1
cd ../w1
echo x > new.txt; "$CK" save w1 >/dev/null
R1=$(git rev-parse refs/worktree/onscope/w1/1)
echo "ref file: $(cat ../repo/.git/worktrees/w1/refs/worktree/onscope/w1/1)"
echo "refStorage: $(git config extensions.refStorage || echo files)"
echo "-- gc --prune=now run in the MAIN checkout"
git -C ../repo gc -q --prune=now
echo "   checkpoint 1 object: $(git cat-file -t "$R1" 2>&1)"
echo "   fsck in w1: $(git fsck 2>&1 | head -3 | tr '\n' '|')"
echo "-- gc --prune=now run IN w1"
echo y > new2.txt; "$CK" save w1 >/dev/null
R2=$(git rev-parse refs/worktree/onscope/w1/2)
git gc -q --prune=now
echo "   checkpoint 2 object: $(git cat-file -t "$R2" 2>&1)"
echo "-- shared ref refs/onscope/w1/3 instead (main sees it), gc in MAIN"
echo z > new3.txt; "$CK" save w1 >/dev/null
R3=$(git rev-parse refs/worktree/onscope/w1/3); git update-ref refs/onscope/w1/3 "$R3"
git -C ../repo gc -q --prune=now
echo "   checkpoint 3 object: $(git cat-file -t "$R3" 2>&1); main sees: $(git -C ../repo for-each-ref refs/onscope | wc -l | tr -d ' ')"
echo "-- default gc (prune 2 weeks) in MAIN, on a fresh unreferenced-from-main checkpoint"
echo w > new4.txt; "$CK" save w1 >/dev/null
R4=$(git rev-parse refs/worktree/onscope/w1/4)
git -C ../repo gc -q
echo "   checkpoint 4 object after default gc: $(git cat-file -t "$R4" 2>&1)"
echo "-- clean worktree w2: gc --prune=now run IN w2 itself"
git -C ../repo worktree add -q -b w2 ../w2 && cd ../w2
echo q > n.txt; "$CK" save w2 >/dev/null
R5=$(git rev-parse refs/worktree/onscope/w2/1)
git gc -q --prune=now 2>&1 | head -2
echo "   w2 checkpoint 1 object: $(git cat-file -t "$R5" 2>&1)"
echo "   w1's checkpoint 2 after gc in w2: $(git cat-file -t "$R2" 2>&1)"
