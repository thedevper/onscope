#!/bin/sh
# Spike I2 (study only, not product code): a checkpoint of a worker's worktree as a hidden git ref.
#   checkpoint.sh save   <worker>        snapshot the worktree (tracked + untracked, not ignored)
#   checkpoint.sh list   <worker>
#   checkpoint.sh revert <worker> <n>    put the worktree's files back to checkpoint n (HEAD and index stay)
# Run inside the worker's worktree. The ref is refs/worktree/onscope/<worker>/<n>: refs/worktree/* is
# per-worktree (git-worktree(1), "REFS"), so it never shows in the owner's checkout or another worker's,
# and `git worktree remove` drops it. Objects still land in the shared object store.
# Idea from T3 Code (pingdotgg/t3code, MIT), which keeps checkpoints as hidden refs per thread turn.
set -eu
cmd=$1 worker=$2
case $worker in *[!A-Za-z0-9._-]*|'') echo "bad worker name" >&2; exit 2 ;; esac
top=$(git rev-parse --show-toplevel)
cd "$top"
base=${CK_NS:-refs/worktree/onscope}/$worker # CK_NS=refs/onscope: shared namespace, gc-safe (see the note)

snapshot() { # prints a commit holding the worktree's files, without touching the real index
  tmp=$(mktemp "${TMPDIR:-/tmp}/ckidx.XXXXXX")
  cp "$(git rev-parse --git-path index)" "$tmp" 2>/dev/null || :
  GIT_INDEX_FILE=$tmp git add -A .
  tree=$(GIT_INDEX_FILE=$tmp git write-tree)
  rm -f "$tmp"
  git commit-tree "$tree" -p HEAD -m "onscope checkpoint $worker" </dev/null
}

case $cmd in
save)
  last=$(git for-each-ref --format='%(refname:lstrip=-1)' "$base/" | sort -n | tail -1)
  n=$(( ${last:-0} + 1 ))
  c=$(snapshot)
  git update-ref "$base/$n" "$c"
  echo "$n $c" ;;
list)
  git for-each-ref --sort=refname --format='%(refname:lstrip=-1) %(objectname:short) %(committerdate:iso)' "$base/" ;;
revert)
  n=$3
  target=$(git rev-parse --verify -q "$base/$n^{commit}") || { echo "no checkpoint $n" >&2; exit 1; }
  # Guard 1: the checkpoint was taken on this very HEAD; after a commit, reset or rebase, refuse.
  [ "$(git rev-parse "$target^1")" = "$(git rev-parse HEAD)" ] || { echo "HEAD moved since checkpoint $n; refusing" >&2; exit 1; }
  # Guard 2: save the current state first, so the revert itself can be undone.
  now=$(snapshot); git update-ref "$base/pre-revert" "$now"
  # Files that exist now but not in the checkpoint go; the rest are written from it.
  git diff --name-only --diff-filter=A -z "$target" "$now" | xargs -0 rm -f --
  git restore --source="$target" --worktree -- .
  echo "reverted to $n (undo: revert $worker pre-revert)" ;;
*) echo "usage: $0 save|list|revert <worker> [n]" >&2; exit 2 ;;
esac
