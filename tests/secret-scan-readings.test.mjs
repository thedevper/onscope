// #727, #728: how the scan reads the words of a git step earlier on the line than a push (option values, a fetch's
// remote and refspec, --continue, a range, -, --), and the stdin it is given. Every repo here is made up.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { git, runEntry, sandbox } from './secret-scan-helpers.mjs';

const SCAN = fileURLToPath(new URL('../scripts/secret-scan.mjs', import.meta.url));

// #824: every commit here gets one fixed date, so two commits of the same tree, parent and message are the same commit on
// every run, not only when the clock happens to keep them in one second. git (secret-scan-helpers) passes this env on;
// the scan itself drops GIT_* for its own git calls.
process.env.GIT_AUTHOR_DATE = process.env.GIT_COMMITTER_DATE = '2026-01-01T00:00:00Z';

// Credential shapes are built at run time, so this file itself never holds one.
const AWS = 'AKIA' + 'Q7EXAMPLEX4MPLE9'.toUpperCase();

const asks = (res, what) => {
  assert.equal(res.code, 0, `${what}: ${res.stderr}`);
  assert.equal(res.decision, 'ask', what);
  assert.match(res.reason, /secret scan/, what);
};
const quiet = (res, what) => {
  assert.equal(res.code, 0, `${what}: ${res.stderr}`);
  assert.doesNotMatch(res.reason ?? '', /secret scan/, what);
};

// A repo whose main is on a bare origin, a second bare remote named upstream, and a branch other pushed at main.
function repos() {
  const s = sandbox();
  const { home, repo } = s;
  for (const [name, dir] of [['origin', 'remote.git'], ['upstream', 'up.git']]) {
    git(home, 'init', '-q', '--bare', join(home, dir));
    git(repo, 'remote', 'add', name, join(home, dir));
  }
  git(repo, 'branch', 'other');
  git(repo, 'push', '-q', 'origin', 'main', 'other');
  git(repo, 'fetch', '-q', 'origin');
  return s;
}
// A commit with a key on branch name, made from main; main is checked out again after.
function keyOn(s, name, file = 'k.txt') {
  git(s.repo, 'checkout', '-q', '-b', name);
  s.stage(file, `${AWS}\n`);
  git(s.repo, 'commit', '-q', '-m', 'key');
  const id = git(s.repo, 'rev-parse', 'HEAD').trim();
  git(s.repo, 'checkout', '-q', 'main');
  return id;
}
// The key only on upstream's feature (its remote-tracking ref kept), on no local branch.
function keyUpstream(s) {
  const id = keyOn(s, 'fix/example');
  git(s.repo, 'push', '-q', 'upstream', 'fix/example:feature');
  git(s.repo, 'fetch', '-q', 'upstream');
  git(s.repo, 'branch', '-q', '-D', 'fix/example');
  return id;
}

test('#727 1: a fetch with a refspec into a local branch moves it', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  for (const cmd of ['git fetch . fix/example:other && git push origin other', 'git fetch -q . +fix/example:refs/heads/other; git push origin other', "sh -c 'git fetch . fix/example:other' && git push origin other", 'git fetch . fix/example:other \\\n  && git push origin other']) asks(s.scan(cmd), cmd);
  // A fetch from the network remote into its own remote-tracking ref, or with no refspec, moves no local branch.
  for (const cmd of ['git fetch -q origin && git push origin other', 'git fetch -q origin main:refs/remotes/origin/main && git push origin other']) quiet(s.scan(cmd), cmd);
});

test('#727 2, #728 2: an option value of a fetch or pull is never its remote; a local path is a remote', () => {
  const s = repos();
  keyUpstream(s);
  // What a fetch or pull from upstream or a folder brings cannot be read before the line runs.
  for (const cmd of ['git pull -X theirs upstream feature && git push origin main', 'git pull -s ours upstream feature && git push origin main', 'git pull --depth 1 upstream feature && git push origin main', 'git fetch -j 4 upstream && git merge upstream/feature && git push origin main', `git pull ${join(s.home, 'up.git')} feature && git push origin main`, 'git pull ../up.git feature && git push origin main', 'git pull --unknown-option x upstream feature && git push origin main']) {
    const res = s.scan(cmd);
    asks(res, cmd);
    assert.doesNotMatch(res.reason, /from (theirs|ours|1|4) /, `${cmd}: an option value read as the remote`);
  }
  // From the push's own remote it brings nothing new there: no ask, and no value named as a remote.
  for (const cmd of ['git pull -X theirs origin main && git push origin main', 'git pull -s ours origin main && git push origin main', 'git pull --depth 1 origin main && git push origin main', 'git fetch -j 4 origin && git merge origin/main && git push origin main', 'git fetch --jobs 4 origin && git merge -q origin/main && git push origin main']) quiet(s.scan(cmd), cmd);
});

test('#727 3: a --continue step commits the staged resolution before a push on the same line', () => {
  const s = repos();
  s.stage('k.txt', `${AWS}\n`);
  for (const cmd of ['git merge --continue && git push origin main', 'git rebase --continue && git push --force-with-lease origin main', 'git cherry-pick --continue; git push origin main', 'git revert --continue && git push origin main', "sh -c 'git merge --continue' && git push origin main"]) asks(s.scan(cmd), cmd);
  // An abort or a skip commits nothing.
  for (const cmd of ['git merge --abort && git push origin main', 'git rebase --skip && git push origin main', 'git cherry-pick --abort && git push origin main']) quiet(s.scan(cmd), cmd);
});

test('#728 1: an option takes a value only on the step whose own table says so', () => {
  const s = repos();
  const id = keyUpstream(s);
  for (const cmd of [`git cherry-pick -x ${id} && git push origin main`, 'git cherry-pick -x upstream/feature && git push origin main', 'git cherry-pick -s upstream/feature && git push origin main', 'git revert -s upstream/feature && git push origin main', 'git rebase -m upstream/feature && git push origin main', 'git rebase -q -m upstream/feature; git push origin main']) asks(s.scan(cmd), cmd);
  // A value option still takes its value: the mainline number and a strategy are no commits.
  quiet(s.scan('git cherry-pick -m 1 -X theirs origin/main && git push origin main'), 'cherry-pick -m 1 -X theirs origin/main');
  // The second half: -x no longer swallows the branch, so a key on an unrelated branch is not read.
  git(s.repo, 'branch', 'topic', 'main');
  keyOn(s, 'unrelated');
  quiet(s.scan('git cherry-pick -x topic && git push origin main'), 'cherry-pick -x topic');
});

test('#728 3: only the words after -- are paths', () => {
  const s = repos();
  keyUpstream(s);
  for (const cmd of ['git checkout upstream/feature -- && git push origin HEAD:main', 'git checkout -q upstream/feature -- ; git push origin HEAD:main']) asks(s.scan(cmd), cmd);
  for (const cmd of ['git checkout upstream/feature -- README.md && git push origin main', 'git checkout -- README.md && git push origin main']) quiet(s.scan(cmd), cmd);
});

test('a -- before a fetch, pull or push remote leaves it the remote', () => {
  const s = repos();
  keyUpstream(s);
  for (const cmd of ['git fetch -- upstream feature && git merge -q FETCH_HEAD && git push origin main', 'git pull -- upstream feature && git push origin main', `git pull -q -- ${join(s.home, 'up.git')} feature; git push origin main`]) asks(s.scan(cmd), cmd);
  // A commit already on origin is still read when it goes to a second remote (#395), with or without --.
  // Its own file, so it is a commit upstream lacks: the same key file made in the same second as keyUpstream's is the
  // very commit upstream has, which no push of it sends (#824).
  keyOn(s, 'fix/on-origin', 'k2.txt');
  git(s.repo, 'push', '-q', 'origin', 'fix/on-origin');
  git(s.repo, 'fetch', '-q', 'origin');
  for (const cmd of ['git push -- upstream fix/on-origin', 'git push -q -- upstream fix/on-origin:main']) asks(s.scan(cmd), cmd);
  quiet(s.scan('git push -- origin fix/on-origin'), 'a push of what origin has to origin');
});

test('#728 4: a range is read by its positive ends', () => {
  const s = repos();
  const id = keyUpstream(s);
  git(s.repo, 'update-ref', '-d', 'refs/remotes/upstream/feature');
  for (const cmd of [`git cherry-pick ${id}^..${id} && git push origin main`, `git cherry-pick main...${id} && git push origin main`, `git cherry-pick ${id}^! && git push origin main`]) asks(s.scan(cmd), cmd);
  quiet(s.scan('git cherry-pick main..main && git push origin main'), 'an empty range of pushed commits');
});

test('#728 5: a reset that names no commit moves no branch', () => {
  const s = repos();
  git(s.repo, 'checkout', '-q', '--detach');
  s.stage('k.txt', `${AWS}\n`);
  git(s.repo, 'commit', '-q', '-m', 'key');
  for (const cmd of ['git reset -q && git push origin main', 'git reset -q --hard; git push origin main', 'git reset -q HEAD && git push origin main']) quiet(s.scan(cmd), cmd);
  asks(s.scan('git reset -q --hard HEAD && git push origin HEAD:main'), 'a push of the detached HEAD itself');
});

test('#728 6: - is the previous branch or commit', () => {
  const s = repos();
  git(s.repo, 'checkout', '-q', '--detach');
  s.stage('k.txt', `${AWS}\n`);
  git(s.repo, 'commit', '-q', '-m', 'key');
  git(s.repo, 'checkout', '-q', 'main');
  for (const cmd of ['git checkout - && git push origin HEAD:main', 'git switch --detach - && git push origin HEAD:main', 'git merge -q - && git push origin main', 'git checkout -q -B other - && git push origin other']) asks(s.scan(cmd), cmd);
});

test('a push in a function the line calls after a step that moves the branch reads the move', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  for (const cmd of ['f(){ git push origin main; }; git merge -q fix/example; f', 'function f { git push origin main; }; git merge -q fix/example && f', 'f () { git push origin "$1"; }\ngit merge -q fix/example\nf main', 'f(){ echo "${HOME}"; git push origin main; }; git merge -q fix/example; f', 'f(){ g(){ :; }; git push origin main; }; git merge -q fix/example; f', "f(){ echo '}'; git push origin main; }; git merge -q fix/example; f", "f(){ gi''t push origin main; }; git merge -q fix/example; f"]) asks(s.scan(cmd), cmd);
  quiet(s.scan('f(){ echo ok; }; git merge -q main; f && git push origin main'), 'a function with no git in it');
});

// #727's surviving mutants, each pinned by a case its code decides.
test('revert, symbolic-ref and bisect move a branch a push then sends', () => {
  const s = repos();
  // A key added then removed on a branch no ref holds: reverting the removal adds it back.
  git(s.repo, 'checkout', '-q', '-b', 'gone');
  s.stage('k.txt', `${AWS}\n`);
  git(s.repo, 'commit', '-q', '-m', 'add');
  git(s.repo, 'rm', '-q', 'k.txt');
  git(s.repo, 'commit', '-q', '-m', 'remove');
  const removal = git(s.repo, 'rev-parse', 'HEAD').trim();
  git(s.repo, 'checkout', '-q', 'main');
  git(s.repo, 'branch', '-q', '-D', 'gone');
  asks(s.scan(`git revert --no-edit ${removal} && git push origin main`), 'revert of the removal');
  keyOn(s, 'wip');
  asks(s.scan('git symbolic-ref HEAD refs/heads/wip && git push origin HEAD:main'), 'symbolic-ref HEAD to wip');
  asks(s.scan('git bisect start wip main && git push origin HEAD:main'), 'bisect checks out wip\'s side');
  quiet(s.scan('git symbolic-ref HEAD && git push origin main'), 'a symbolic-ref read');
});

test('a step in a worktree the line adds that names a branch moves it here', () => {
  const s = repos();
  keyOn(s, 'wip');
  const w = join(s.home, 'w');
  for (const cmd of [`git worktree add -q ${w} && git -C ${w} checkout -q -B other wip && git push origin other`, `git worktree add -q ${w} && git -C ${w} switch -q -C other wip && git push origin other`, `git worktree add -q ${w} && git -C ${w} switch -q --force-create other wip && git push origin other`, `git worktree add -q ${w} && git -C ${w} switch -q -Cother wip && git push origin other`, `git worktree add -q -B other ${w} wip && git push origin other`, `git worktree add -q ${w} && git -C ${w} branch -q -f other wip && git push origin other`, `git worktree add -q ${w} && git -C ${w} update-ref refs/heads/other wip && git push origin other`, `git worktree add -q ${w} && git -C ${w} worktree add -q -B other ${join(s.home, 'w2')} wip && git push origin other`]) asks(s.scan(cmd), cmd);
  quiet(s.scan(`git worktree add -q -b fresh ${w} main && git push origin other`), 'a new branch at main');
});

test('a fetch of every remote, or in a worktree the line adds, brings commits from a remote it cannot name', () => {
  const s = repos();
  keyUpstream(s);
  git(s.repo, 'update-ref', '-d', 'refs/remotes/upstream/feature');
  for (const cmd of ['git fetch -q --all && git merge -q upstream/feature && git push origin main', 'git fetch -q --multiple origin upstream && git merge -q upstream/feature && git push origin main', 'echo upstream | git fetch -q --stdin origin && git merge -q upstream/feature && git push origin main']) asks(s.scan(cmd), cmd);
  // A pull in a new worktree on a branch that tracks upstream brings upstream's commits; a merge here then pushes them.
  git(s.repo, 'branch', '-q', 'feat', 'main');
  git(s.repo, 'config', 'branch.feat.remote', 'upstream');
  git(s.repo, 'config', 'branch.feat.merge', 'refs/heads/feature');
  const w = join(s.home, 'wf');
  asks(s.scan(`git worktree add -q ${w} feat && git -C ${w} pull -q && git merge -q feat && git push origin main`), 'pull in a new worktree');
});

test('a branch listing with several patterns moves nothing', () => {
  const s = repos();
  keyOn(s, 'wip');
  for (const cmd of ["git branch --list 'fix/*' 'feat/*' && git push origin main", 'git branch -a --contains main wip && git push origin main', 'git branch --merged main wip && git push origin main', "git branch -r 'origin/*' wip && git push origin main"]) quiet(s.scan(cmd), cmd);
});

test('a pull from the remote the push goes to brings nothing new there, and a delete sends nothing', () => {
  const s = repos();
  keyUpstream(s);
  git(s.repo, 'update-ref', '-d', 'refs/remotes/upstream/feature');
  quiet(s.scan('git pull -q upstream feature && git push upstream main'), 'pull from upstream, push to upstream');
  asks(s.scan('git pull -q upstream feature && git push origin main'), 'pull from upstream, push to origin');
  keyOn(s, 'wip');
  quiet(s.scan('git merge -q wip && git push origin --delete other'), 'a delete push');
});

test('a merge ended in another repo leaves this repo\'s merge for its commit', () => {
  const s = repos();
  const other = join(s.home, 'other');
  git(s.home, 'clone', '-q', join(s.home, 'remote.git'), other);
  git(s.repo, 'checkout', '-q', '-b', 'wip');
  s.stage('c.js', `export const k = "${AWS}";\n`);
  git(s.repo, 'commit', '-q', '-m', 'wip');
  git(s.repo, 'push', '-q', 'origin', 'wip');
  git(s.repo, 'fetch', '-q', 'origin');
  git(s.repo, 'checkout', '-q', 'main');
  git(s.repo, 'merge', '-q', '--no-commit', '--no-ff', 'wip');
  quiet(s.scan(`git -C ${other} merge --abort; git commit -q --no-edit`), 'merge --abort in another clone');
  asks(s.scan('git merge --abort; git checkout wip -- c.js; git commit -q -m port'), 'merge --abort here');
  // A push in a folder not there yet asks on its own, and the commit's read never asks git about that folder.
  const res = s.scan(`git commit -q --no-edit && git -C ${join(s.home, 'not-yet')} push origin main`);
  asks(res, 'a push in a folder not there yet');
  assert.match(res.reason, /does not exist yet/);
  assert.doesNotMatch(res.reason, /could not run/);
  git(s.repo, 'merge', '--abort');
});

test('hook input that is not whole JSON is refused, never passed', () => {
  const { env, repo } = sandbox();
  const scan = (input) => {
    const res = spawnSync(process.execPath, [SCAN], { env: { PATH: process.env.PATH, ...env }, input, encoding: 'utf8' });
    return { code: res.status, stdout: res.stdout, stderr: res.stderr };
  };
  const whole = JSON.stringify({ hook_event_name: 'PreToolUse', cwd: repo, tool_name: 'Bash', tool_input: { command: 'git push origin main' } });
  for (const input of [whole.slice(0, 90), '{"tool_input":{"command":"git push origin main"', 'not json', '[1,2]', 'null']) {
    const res = scan(input);
    assert.equal(res.code, 2, `${input}: ${res.stdout}`);
    assert.match(res.stderr, /secret scan could not run/, input);
  }
  // Through the hook's own entry too.
  const entry = runEntry({ env, input: '{"tool_input":{"command":"git push origin main"' });
  assert.equal(entry.code, 2, entry.stdout);
  // In bypassPermissions it warns, as its other could-not-run errors do.
  const bypass = scan('{"permission_mode":"bypassPermissions","tool_input":{"command":"git push');
  assert.equal(bypass.code, 0, bypass.stderr);
  assert.match(JSON.parse(bypass.stdout).systemMessage, /could not run/);
  // Whole JSON and no input at all read as before.
  assert.equal(scan(whole).code, 0);
  assert.equal(scan('').code, 0);
  assert.equal(scan('{}').code, 0, 'an empty object names no command');
});

test('- after a step that moves HEAD is the branch that step left', () => {
  const s = repos();
  keyOn(s, 'wip');
  git(s.repo, 'checkout', '-q', 'wip');
  asks(s.scan('git checkout -q other && git merge -q - && git push origin other'), 'merge - after a checkout');
});

test('a push or fetch with two options on no list may name any of its words', () => {
  const s = repos();
  keyUpstream(s);
  // --foo may take origin while --bar takes nothing, so the clone may be the remote.
  const evil = join(s.home, 'evil');
  git(s.home, 'clone', '-q', s.repo, evil);
  asks(s.scan(`git fetch --foo origin --bar ${evil} && git merge -q FETCH_HEAD && git push origin main`), 'fetch with two unknown options');
  // An unknown option before a push's words: what it sends may be any branch.
  git(s.repo, 'checkout', '-q', '-b', 'wip');
  s.stage('w.txt', `${AWS}\n`);
  git(s.repo, 'commit', '-q', '-m', 'w');
  asks(s.scan('git push --unknown-opt origin main'), 'push with an unknown option');
});

test('an option on no list is read both ways, the stricter reading kept', () => {
  const s = repos();
  // The key only on origin's feature: --foo may take upstream, leaving the pull from the branch's own remote.
  keyOn(s, 'fix/o');
  git(s.repo, 'push', '-q', 'origin', 'fix/o:feature');
  git(s.repo, 'fetch', '-q', 'origin');
  git(s.repo, 'branch', '-q', '-D', 'fix/o');
  asks(s.scan('git pull --foo upstream && git push upstream main'), 'pull --foo upstream may pull origin');
  // The key on feature, which upstream has: --foo may take upstream, so feature may be the remote and nothing is there.
  keyOn(s, 'feature');
  git(s.repo, 'push', '-q', 'upstream', 'feature');
  git(s.repo, 'fetch', '-q', 'upstream');
  asks(s.scan('git push --foo upstream feature'), 'push --foo upstream feature');
  quiet(s.scan('git push upstream feature'), 'a push of what upstream has to upstream');
});

test('a fetch from here into a remote-tracking ref, or with an expanded refspec, moves what a push then sends', () => {
  const s = repos();
  keyUpstream(s);
  keyOn(s, 'fix/example');
  for (const cmd of ['git fetch . fix/example:refs/remotes/origin/main && git push origin origin/main:main', 'git fetch . +upstream/feature:refs/remotes/origin/main && git merge -q origin/main && git push origin main', `git fetch -q file://${s.repo} fix/example:refs/remotes/origin/main && git push origin origin/main:main`, 'R=fix/example:other; git fetch . $R && git push origin other', 'git fetch . "$(echo fix/example:other)" && git push origin other']) asks(s.scan(cmd), cmd);
  // From a network remote into its own tracking ref, as before: nothing local moves.
  git(s.repo, 'remote', 'set-url', 'upstream', 'https://example.invalid/up.git');
  quiet(s.scan('git fetch upstream feature:refs/remotes/upstream/feature && git push origin main'), 'a network fetch into its tracking ref');
});

test('a fetch of a commit here by id into a branch moves it there', () => {
  const s = repos();
  const id = keyOn(s, 'fix/example');
  git(s.repo, 'branch', '-q', '-D', 'fix/example');
  asks(s.scan(`git fetch . ${id}:other && git push origin other`), 'fetch . <dangling id>:other');
});

test('a function body in quotes, in ( ), or after the function keyword is read', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  for (const cmd of ['f() { sh -c "git push origin main"; }; git merge -q fix/example; f', 'f() { "git" push origin main; }; git merge -q fix/example; f', 'f() ( git push origin main ); git merge -q fix/example; f', 'function f() { git push origin main; }; git merge -q fix/example; f']) asks(s.scan(cmd), cmd);
  quiet(s.scan('f() { echo "ok"; }; git merge -q main; f && git push origin main'), 'a quoted body with no git');
});

test('a fetch into a branch in a worktree the line adds moves it here', () => {
  const s = repos();
  keyOn(s, 'wip');
  const w = join(s.home, 'w');
  asks(s.scan(`git worktree add -q ${w} && git -C ${w} fetch . wip:other && git push origin other`), 'worktree fetch . wip:other');
});

test('two options on no list may each be read its own way', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  // FETCH_HEAD holds origin's main now; only --foo taking origin while --bar takes nothing makes the clone the remote.
  git(s.repo, 'fetch', '-q', 'origin', 'main');
  const evil = join(s.home, 'evil');
  git(s.home, 'clone', '-q', s.repo, evil);
  asks(s.scan(`git fetch --foo origin --bar ${evil} origin && git merge -q FETCH_HEAD && git push origin main`), 'mixed reading');
});

test('rebase --onto=<name> reads the name', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  asks(s.scan('git rebase -q --onto=fix/example main && git push origin main'), 'rebase --onto=');
});

test("a fetch from one remote into another remote's tracking ref moves what a push then sends", () => {
  const s = repos();
  keyUpstream(s);
  // upstream is a local bare repo here: into origin's ref it makes origin/main look like it holds the key.
  for (const cmd of ['git fetch upstream feature:refs/remotes/origin/main; git push origin origin/main:main', 'git fetch -q upstream +feature:refs/remotes/origin/main && git push origin origin/main:main']) asks(s.scan(cmd), cmd);
  // Into its own tracking ref, that ref holds what upstream has: a push to origin of main sends none of it.
  quiet(s.scan('git fetch upstream feature:refs/remotes/upstream/feature && git push origin main'), 'into its own tracking ref');
});

test('calls of one line-defined function scan the repo once', () => {
  const s = repos();
  const line = Array.from({ length: 60 }, () => 'show b0').join('; ');
  const t = Date.now();
  quiet(s.scan(`show(){ git log -1 --format=%s "$1"; }; ${line}`), '60 calls');
  const ms = Date.now() - t;
  assert.ok(ms < 5000, `60 calls took ${ms} ms`);
});

test('hook input with a multi-byte character split across a 64 KiB read stays whole', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  // The repo by a Thai name: misread, the folder is not there and the push goes unscanned.
  const thai = join(s.home, 'งานทดสอบ');
  symlinkSync(s.repo, thai);
  const make = (n) => JSON.stringify({ hook_event_name: 'PreToolUse', pad: 'x'.repeat(n), cwd: thai, tool_name: 'Bash', tool_input: { command: 'git push origin fix/example' } });
  const at = Buffer.byteLength(make(0).slice(0, make(0).indexOf('ง')));
  const input = make(65536 - 1 - at); // the first Thai character's 3 bytes cross byte 65536
  assert.equal(Buffer.byteLength(input.slice(0, input.indexOf('ง'))), 65535);
  const res = spawnSync(process.execPath, [SCAN], { env: { PATH: process.env.PATH, ...s.env }, input, encoding: 'utf8' });
  const out = JSON.parse(res.stdout || '{}').hookSpecificOutput ?? {};
  asks({ code: res.status, stderr: res.stderr, decision: out.permissionDecision, reason: out.permissionDecisionReason ?? '' }, 'a split Thai folder name');
});

test("a real pull, fetch or push option that takes no value, before the remote, leaves the remote read", () => {
  const s = repos();
  // On a repo with no key, from the push's own remote: nothing to ask about.
  for (const cmd of ['git pull --verify-signatures origin main && git push origin main', 'git pull --gpg-sign origin main && git push origin main', 'git pull -S origin main && git push origin main', 'git pull --compact-summary origin main && git push origin main', 'git pull --cleanup strip origin main && git push origin main', 'git pull -j4 origin main && git push origin main', 'git pull --jobs=4 origin main && git push origin main', 'git fetch --prefetch origin && git push origin main', 'git fetch --write-commit-graph origin && git merge origin/main && git push origin main', 'git fetch --negotiation-restrict main origin && git push origin main', 'git push --signed origin main', 'git push --branches origin']) quiet(s.scan(cmd), cmd);
});

test('a pull with a refspec into a local branch moves it', () => {
  const s = repos();
  const id = keyUpstream(s);
  for (const cmd of ['git pull . upstream/feature:other && git push origin other', `git pull . ${id}:other && git push origin other`, 'git pull -q . +upstream/feature:refs/heads/other; git push origin other']) asks(s.scan(cmd), cmd);
  // Into the pulled remote's own tracking ref it moves no local branch.
  quiet(s.scan('git pull -q origin main:refs/remotes/origin/main && git push origin other'), 'pull into its own tracking ref');
});

// #699, #691: a tag made in another repo at a commit a substitution names, which the outer shell reads here.
test('#699, #691: a tag in another repo at a commit a substitution reads here asks', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  git(s.repo, 'merge', '-q', 'fix/example');
  const other = join(s.home, 'other');
  git(s.home, 'clone', '-q', join(s.home, 'remote.git'), other);
  // The other clone holds the commit's objects but no ref to it.
  git(other, 'fetch', '-q', s.repo, 'main');
  for (const cmd of [
    'git -C ../other tag v1 $(git rev-parse main) && git -C ../other push origin v1',
    'git -C ../other tag -a -m x v1 "$(git rev-parse main)"; git -C ../other push origin v1',
    'sh -c "cd ../other && git tag v1 $(git rev-parse main) && git push origin v1"',
    'H=$(git rev-parse main); GIT_COMMON_DIR=../other/.git git tag v1 $H && GIT_COMMON_DIR=../other/.git git push origin v1',
  ]) asks(s.scan(cmd), cmd);
  // In its own repo the substitution reads the repo the tag is made in: a clean tag stays quiet.
  quiet(s.scan('git -C ../other tag v1 $(git -C ../other rev-parse origin/main) && git -C ../other push origin v1', other), 'a tag at a commit the other clone pushed');
});

// #703 item 1: an annotated tag's message from a file leaves with the tag.
test('#703 1: a tag made with its message from a file holding a key asks at the push', () => {
  const s = repos();
  writeFileSync(join(s.repo, 'msg.txt'), `release notes\n${AWS}\n`);
  writeFileSync(join(s.repo, 'clean.txt'), 'release notes\n');
  for (const cmd of [
    'git tag -a -F msg.txt v1 main && git push origin v1',
    'git tag -aFmsg.txt v1 main && git push origin refs/tags/v1',
    'git tag -a --file=msg.txt v1 && git push -q origin v1',
    'git tag --file msg.txt v1 main; git push origin tag v1',
    'git tag -s -F ./msg.txt v1 main\ngit push origin --tags',
  ]) {
    const res = s.scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /msg\.txt/, cmd);
  }
  for (const cmd of ['git tag -a -F clean.txt v1 main && git push origin v1', 'git tag -a -F msg.txt v1 main']) quiet(s.scan(cmd), cmd);
});

// #703 item 2: a tag deleted and made again on the line, at a commit the remote lacks.
test('#703 2: a delete and retag of an existing local tag reads the new commit', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  git(s.repo, 'tag', 'vloc', 'main');
  for (const cmd of [
    'git tag -d vloc && git tag vloc fix/example && git push origin vloc',
    'git tag -d vloc; git tag vloc fix/example; git push origin vloc',
    'git tag --delete vloc\ngit tag -a -m x vloc fix/example\ngit push origin refs/tags/vloc',
    // A tag step after another move is not recorded; its commit still counts.
    'git branch -f other main && git tag -f vloc fix/example && git push origin vloc',
  ]) asks(s.scan(cmd), cmd);
  quiet(s.scan('git branch -f other main && git tag -f vloc main && git push origin vloc'), 'a retag at a pushed commit');
});

// #703 comment: a read step whose own option writes a ref or runs a program is no read.
test('#703 3: a read with --output or --upload-pack is read as an unknown step', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  const c = git(s.repo, 'rev-parse', 'main').trim();
  for (const cmd of [
    `git tag v1 ${c} && git log -1 --format=%H --output=.git/refs/tags/v1 fix/example && git push origin v1`,
    `git tag v1 ${c} && git show -s --output .git/refs/tags/v1 fix/example && git push origin v1`,
    `git tag v1 ${c} && git ls-remote --upload-pack='git update-ref refs/tags/v1 fix/example;' origin ; git push origin v1`,
    `git tag v1 ${c} && git ls-remote -u 'git update-ref refs/tags/v1 fix/example;' origin ; git push origin v1`,
  ]) asks(s.scan(cmd), cmd);
  quiet(s.scan(`git tag v1 ${c} && git log -1 --format=%H fix/example && git push origin v1`), 'a plain read');
});

// #777, #802 13: a push option is a value, not the remote, and leaves the target the remote named.
test('#777, #802 13: a push with -o reads its remote and refspecs', () => {
  const s = repos();
  keyUpstream(s);
  for (const cmd of ['git push -o ci.skip origin upstream/feature:main', 'git push -oci.skip origin upstream/feature:main', 'git push --push-option=ci.skip origin upstream/feature:main', 'git push --push-option ci.skip -q origin upstream/feature:main', 'git branch -f other upstream/feature && git push -o x origin other']) asks(s.scan(cmd), cmd);
  quiet(s.scan('git push -o ci.skip origin main'), 'a push option on a pushed branch');
});

// #777: git takes an unambiguous prefix of --continue.
test('#777: an abbreviated --continue commits the staged resolution', () => {
  const s = repos();
  quiet(s.scan('git rebase --cont && git push origin main'), 'nothing staged');
  s.stage('k2.txt', `${AWS}\n`);
  for (const cmd of ['git rebase --cont && git push origin main', 'git merge --con; git push origin main', 'git cherry-pick --contin && git push origin main', 'git revert --continu && git push origin main']) asks(s.scan(cmd), cmd);
});

// #777: a quoted } in a function body ends nothing.
test('#777: a quoted ; } in a function body leaves the body open', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  for (const cmd of ['f() { echo "; }"; git push origin main; }; git merge -q fix/example; f', "f() { echo '; }'; git push origin main; }; git merge -q fix/example; f"]) asks(s.scan(cmd), cmd);
});

// #802 1, 5: a pull's src: merges src; an empty source is HEAD.
test('#802 1, 5: a refspec with no destination or no source', () => {
  const s = repos();
  const id = keyUpstream(s);
  for (const cmd of ['git pull -q . upstream/feature: && git push origin main', 'git pull -q . +upstream/feature: && git push origin main']) asks(s.scan(cmd), cmd);
  git(s.repo, 'checkout', '-q', '--detach', id);
  for (const cmd of ['git fetch . :other && git push origin other', 'git fetch -q . +:refs/heads/other && git push origin other']) asks(s.scan(cmd), cmd);
});

// #802 2, 4: a glob refspec, or a --refmap, from . into local branches.
test('#802 2, 4: a glob refspec or a refmap into local branches reads every ref the glob names', () => {
  const s = repos();
  keyUpstream(s);
  for (const cmd of [
    "git fetch . 'refs/remotes/upstream/*:refs/heads/x/*' && git push origin x/feature",
    "git fetch . refs/heads/main:refs/heads/y 'refs/remotes/upstream/*:refs/heads/x/*' && git push origin x/feature",
    "git fetch --refmap='refs/remotes/upstream/*:refs/heads/z/*' . 'refs/remotes/upstream/*' && git push origin z/feature",
    "git fetch --refmap 'refs/remotes/upstream/*:refs/heads/z/*' . refs/remotes/upstream/feature && git push origin z/feature",
  ]) asks(s.scan(cmd), cmd);
  quiet(s.scan("git fetch . 'refs/heads/*:refs/heads/x/*' && git push origin x/main"), 'a glob over pushed branches');
});

// #802 10, 11: what a fetch from another remote brings is not here before the line runs.
test('#802 10, 11: a push of a ref a fetch from another remote moves on the line asks', () => {
  const s = repos();
  keyUpstream(s);
  git(s.repo, 'update-ref', '-d', 'refs/remotes/upstream/feature');
  // FETCH_HEAD from an earlier fetch of origin is stale once the line fetches upstream.
  git(s.repo, 'fetch', '-q', 'origin', 'main');
  for (const cmd of ['git fetch -q upstream && git push origin upstream/feature:other', 'git fetch -q upstream feature && git push origin FETCH_HEAD:other', 'git fetch upstream; git push origin refs/remotes/upstream/feature:refs/heads/other']) asks(s.scan(cmd), cmd);
  quiet(s.scan('git fetch -q origin && git push origin origin/main:other'), 'a fetch of the push\'s own remote');
});

// #802 12: git switch takes no paths; a word after -- is the branch.
test('#802 12: switch -- <branch> moves HEAD', () => {
  const s = repos();
  keyOn(s, 'wip');
  for (const cmd of ['git switch -q -- wip && git push origin HEAD:other', 'git switch -- wip; git push origin HEAD:main']) asks(s.scan(cmd), cmd);
});

// #802 16: a function whose body only reads is no hidden step.
test('#802 16: a function holding only git reads stays quiet', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  for (const cmd of ['f() { git status; } && f', 'f() { git status --short; git log -1 --oneline; }; f', 'function g { git diff --stat; }; g']) quiet(s.scan(cmd), cmd);
  for (const cmd of ['f() { git status; git push origin fix/example; }; f', 'f() { git log --output=x; git status; }; git merge -q fix/example; f']) asks(s.scan(cmd), cmd);
});

// #709 1, 2: the release line reads the name after tag as a tag, and only gh auth token as its gh step.
test('#709 1, 2: release-line pins: tag <name> is refs/tags/<name>; another gh step reads the line as before', () => {
  const s = repos();
  keyOn(s, 'rel');
  git(s.repo, 'tag', 'heads/rel', 'rel');
  git(s.repo, 'branch', '-f', 'rel', 'main');
  // heads/rel as a plain name is the clean branch rel; as a tag it holds the key.
  asks(s.scan('git push origin tag heads/rel'), 'tag heads/rel');
  git(s.repo, 'tag', '-d', 'heads/rel');
  keyOn(s, 'fix/example');
  const push = 'git tag v1 main && GH_TOKEN="$t" git push origin v1';
  quiet(s.scan(`t="$(gh auth token -u example)" && ${push}`), 'the release line');
  for (const gh of ['t="$(gh repo sync)"', 't="$(gh auth token -u example | cat)"', 't="$(gh auth token -u example extra)"']) asks(s.scan(`${gh} && ${push}`), gh);
});

// #802 15: git update-ref is no step the scan reads; as an unknown step it scans every ref, remote-tracking ones too.
test('#802 15: an update-ref before a push scans every ref', () => {
  const s = repos();
  keyUpstream(s);
  asks(s.scan('git update-ref refs/heads/other upstream/feature && git push origin other'), 'update-ref');
});

// Code review of the sweep: a glob's * crosses /; a prefix of --upload-pack runs a program; a fetched ref by any name;
// a message file named by an expansion.
test('review: nested glob refs, --upl=, fetched refs by any name, an expanded tag message file', () => {
  const s = repos();
  const id = keyOn(s, 'fix/example');
  git(s.repo, 'push', '-q', 'upstream', 'main:main', `${id}:refs/heads/feature/x`);
  git(s.repo, 'fetch', '-q', 'upstream');
  git(s.repo, 'branch', '-q', '-D', 'fix/example');
  asks(s.scan("git fetch . 'refs/remotes/upstream/*:refs/heads/x/*' && git push origin x/feature/x"), 'a nested ref under the glob');
  const c = git(s.repo, 'rev-parse', 'main').trim();
  asks(s.scan(`git tag v1 ${c} && git ls-remote --upl='git update-ref refs/tags/v1 upstream/feature/x;' origin; git push origin v1`), '--upl=');
  for (const cmd of ['git fetch -q --all && git push origin upstream/feature/x:other', 'git fetch -q upstream && git push origin remotes/upstream/feature/x:other', 'git remote -v update && git push origin upstream/feature/x:other']) asks(s.scan(cmd), cmd);
  asks(s.scan('git tag -a -F "$NOTES" v1 main && git push origin v1'), 'an expanded message file');
});

// #802 14: a digit in a short option group (pull -j8) is the option's value, not an unknown option that may take the next
// word: origin stays the remote, a network one, so the pull brings nothing new to push.
test('#802 14: pull -j8 reads origin as its remote', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  git(s.repo, 'remote', 'set-url', 'origin', 'https://git.example.invalid/shop/demo.git');
  git(s.repo, 'config', 'remote.origin.pushurl', join(s.home, 'remote.git'));
  quiet(s.scan('git pull -j8 origin main && git push origin main'), 'pull -j8 origin main');
});

// #802 14: an option on no list before the only word may take it, leaving no remote: the push may go to the default
// remote, which lacks what the named one has.
test('#802 14: a push whose remote word may be an option value reads no remote as having its commits', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  git(s.repo, 'push', '-q', 'upstream', 'fix/example');
  git(s.repo, 'checkout', '-q', 'fix/example');
  quiet(s.scan('git push upstream'), 'upstream has it');
  asks(s.scan('git push --frobnicate upstream'), 'the word may be --frobnicate\'s value');
});

// #802 14: a reset's words after -- are paths, even one that is also a branch name.
test('#802 14: reset -- <path> moves no branch, even when a branch has its name', () => {
  const s = repos();
  keyOn(s, 'wip');
  s.stage('wip', 'notes\n');
  git(s.repo, 'commit', '-q', '-m', 'wip notes');
  git(s.repo, 'push', '-q', 'origin', 'main');
  quiet(s.scan('git reset -q -- wip && git push origin main'), 'reset of the path wip');
});

// Master review of #858, finding 1: a function body cut early at a `; }` inside a comment or after an escaped \; is no
// read-only body; the call stays a hidden step, so a push in it after the line moves the branch asks.
test('#802 16: a body whose cut end sits in a comment or after \; stays a hidden step', () => {
  const s = repos();
  keyOn(s, 'fix/example');
  for (const cmd of [
    'f() {\n  git status\n  # was: git add .; }\n  git push origin other\n}\ngit branch -f other fix/example\nf',
    'f() { git log \; }; git push origin other; }; git branch -f other fix/example; f',
    'function g {\n  git status\n  # was: git add .; }\n  git push origin other\n}\ngit branch -f other fix/example\ng',
  ]) asks(s.scan(cmd), cmd);
});

// Master review of #858, finding 2: after a fetch of every remote, a configured remote's tracking ref that is not here
// yet (it arrives with the fetch), and FETCH_HEAD with a suffix, are what the fetch brings.
test('#802 10, 11: after remote update or fetch --all, an absent tracking ref of a configured remote asks', () => {
  const s = repos();
  const id = keyOn(s, 'fix/example');
  git(s.repo, 'push', '-q', 'upstream', `${id}:refs/heads/feature`);
  // The key is only on upstream: no local branch and no tracking ref holds it until the fetch.
  git(s.repo, 'update-ref', '-d', 'refs/remotes/upstream/feature');
  git(s.repo, 'branch', '-q', '-D', 'fix/example');
  const red = [];
  for (const cmd of [
    'git remote update && git push origin upstream/feature:other',
    'git remote update upstream && git push origin upstream/feature:other',
    'git fetch -q --all && git push origin upstream/feature:other',
    'git fetch -q upstream && git push origin FETCH_HEAD~0:other',
    'git fetch -q upstream && git push origin FETCH_HEAD^{commit}:other',
  ]) if (s.scan(cmd).decision !== 'ask') red.push(cmd);
  assert.deepEqual(red, []);
  quiet(s.scan('git remote update && git push origin main'), 'a branch no fetch fills');
});
