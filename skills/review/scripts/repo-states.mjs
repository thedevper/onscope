// Throwaway git repos in the states that broke git-reading code after its review passed
// (review tune 2026-11-17): run the changed code once in each and compare with what it should say.
//   node repo-states.mjs [parent folder]   prints one line per case: <case>\t<path>\t<what is unusual>
// Each work repo's origin is a bare repo next to it. Nothing outside the new folder is written;
// git runs with no global or system config, so the owner's signing and hooks are not involved.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// gc.auto=0 below: no commit or fetch here leaves a detached maintenance writing after the script ends.
// The caller's GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE or -c settings would point every command at its repo.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
};
function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', '-c', 'gc.auto=0', ...args], { cwd, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} in ${cwd}: ${r.stderr.trim()}`);
  return r.stdout.trim();
}
const put = (dir, file, text) => {
  mkdirSync(join(dir, file, '..'), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const commit = (dir, file, text, msg) => {
  put(dir, file, text);
  git(dir, 'add', '--', file);
  git(dir, 'commit', '-q', '-m', msg);
};

const root = mkdtempSync(join(process.argv[2] ?? tmpdir(), 'repo-states-'));
// First, so the caller has the folder to Trash even when a case below throws.
// lens-copy.mjs --remove takes only a folder directly under the temp folder.
const inTemp = dirname(realpathSync(root)) === realpathSync(tmpdir());
console.log(`root\t${root}\tevery case below is inside; after the review ${inTemp ? 'run lens-copy.mjs --remove on it' : 'move it to the Trash by this path, written out (it is outside the temp folder, so lens-copy.mjs --remove refuses it)'}`);
// A bare origin with one commit on main, and a clone of it named for the case.
function origin(name) {
  const bare = join(root, `${name}.git`);
  const seed = join(root, `${name}-seed`);
  git(root, 'init', '-q', '--bare', bare);
  // A push here starts an auto gc or maintenance that holds objects/maintenance.lock, and a local clone
  // copying objects/ dies when the lock goes mid-copy (#559). A local push drops the pusher's -c, so the
  // origin's own config turns it off (receive.autogc works on every git version, maintenance.auto from 2.47).
  git(bare, 'config', 'receive.autogc', 'false');
  git(root, 'init', '-q', seed);
  commit(seed, 'a.txt', 'one\n', 'base');
  git(seed, 'push', '-q', bare, 'main');
  return { bare, seed };
}
const clone = (bare, name, ...opts) => {
  const dir = join(root, name);
  git(root, 'clone', '-q', ...opts, bare, dir);
  return dir;
};
const add = (name, dir, what) => console.log([name, dir, what].join('\t'));

{ // committed work that origin does not have
  const { bare } = origin('unpushed');
  const dir = clone(bare, 'unpushed');
  commit(dir, 'b.txt', 'local\n', 'not pushed');
  add('unpushed', dir, 'HEAD is one commit ahead of origin/main and nothing is pushed: a worktree branched from origin loses it');
}
{ // a branch already merged by squash, and main has edited its file again since
  const { bare, seed } = origin('squash-merged');
  const dir = clone(bare, 'squash-merged');
  git(dir, 'switch', '-q', '-c', 'feat');
  commit(dir, 'a.txt', 'one\ntwo\n', 'feat 1');
  commit(dir, 'c.txt', 'c\n', 'feat 2');
  git(seed, 'pull', '-q', bare, 'main');
  put(seed, 'a.txt', 'one\ntwo\n');
  put(seed, 'c.txt', 'c\n');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'feat (squashed)');
  commit(seed, 'a.txt', 'one\ntwo\nthree\n', 'main edits a.txt again');
  git(seed, 'push', '-q', bare, 'main');
  git(dir, 'fetch', '-q');
  add('squash-merged', dir, 'branch feat: its commit ids are not in origin/main but its content is (squash), and main edited a.txt again since');
}
{ // origin/HEAD not set: the default branch must be asked of origin, not guessed
  const { bare } = origin('no-origin-head');
  git(bare, 'branch', '-q', '-m', 'main', 'trunk');
  git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/trunk');
  const dir = clone(bare, 'no-origin-head');
  git(dir, 'remote', 'set-head', 'origin', '-d');
  add('no-origin-head', dir, 'refs/remotes/origin/HEAD is unset and the default branch is trunk, not main or master');
}
{ // a single-branch clone has no local ref for the default branch
  const { bare, seed } = origin('single-branch');
  git(seed, 'switch', '-q', '-c', 'feat');
  commit(seed, 'f.txt', 'f\n', 'feat');
  git(seed, 'push', '-q', bare, 'feat');
  const dir = clone(bare, 'single-branch', '--single-branch', '--branch', 'feat');
  add('single-branch', dir, 'cloned --single-branch feat: no refs/remotes/origin/main, and a fetch brings only feat');
}
{ // submodules that plain git status and diff are told to ignore
  const { bare: subBare } = origin('sub');
  const { bare } = origin('ignore-submodules');
  const dir = clone(bare, 'ignore-submodules');
  git(dir, 'submodule', '-q', 'add', subBare, 'sub');
  git(dir, 'commit', '-q', '-m', 'add sub');
  git(dir, 'push', '-q', 'origin', 'main');
  commit(join(dir, 'sub'), 'a.txt', 'moved\n', 'move sub');
  git(dir, 'add', 'sub');
  git(dir, 'commit', '-q', '-m', 'move the sub pointer only');
  put(join(dir, 'sub'), 'a.txt', 'dirty\n');
  git(dir, 'config', 'diff.ignoreSubmodules', 'all');
  add('ignore-submodules', dir, 'diff.ignoreSubmodules=all; the one unpushed commit only moves the sub pointer, and sub has an uncommitted edit');
}
{ // paths a line-based status parser gets wrong
  const { bare } = origin('odd-paths');
  const dir = clone(bare, 'odd-paths');
  commit(dir, 'old.txt', 'x\n', 'old');
  mkdirSync(join(dir, 'with space'));
  renameSync(join(dir, 'old.txt'), join(dir, 'with space', 'naïve.txt'));
  git(dir, 'add', '-A');
  put(dir, 'tab\there.txt', 'y\n');
  add('odd-paths', dir, 'a staged rename into "with space/naïve.txt" (quoted and escaped in plain status) and an untracked name with a tab; read with -z');
}
console.log(`env\t-\trun the code once more with SSH_AUTH_SOCK unset and no credential helper (env -i PATH="$PATH" HOME="$HOME"): a fetch must fail fast with its reason, never prompt or wait (set GIT_TERMINAL_PROMPT=0 and ssh -o BatchMode=yes, and a timeout)`);
