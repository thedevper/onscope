// #1280: in bypassPermissions a scan that ends unfinished (out of time, or an error) is run once more on only what the
// command sends; clean runs, a credential denies, and a second unfinished scan denies with its reason.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { git, runEntry, sandbox } from './secret-scan-helpers.mjs';

const KEY = `AKIA${'Z'.repeat(16)}`;
const REAL = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();

// A git in front of the real one that spoils the scan's own calls (the only ones with core.attributesFile=/dev/null)
// whose words match `on`: sleeps until the scan's timer kills it (slow), or fails as git does (fail). times: how many
// matching calls are spoiled; a call leaves one mark, so the count holds across the two scans.
function fakeGit(s, { on, how, times = Infinity }) {
  const bin = join(s.home, 'bin');
  mkdirSync(bin);
  const marks = join(s.home, 'marks');
  writeFileSync(marks, '');
  const spoil = how === 'slow' ? 'exec sleep 120' : "echo 'fatal: unable to read tree' >&2; exit 128";
  const limit = times === Infinity ? '' : `[ "$(wc -l < '${marks}')" -lt ${times} ] && `;
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$(pwd) $*" in *core.attributesFile=/dev/null*'${on}'*) ${limit}{ echo x >> '${marks}'; ${spoil}; } ;; esac\nexec ${REAL} "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  return { PATH: `${bin}:${process.env.PATH}`, marks: () => readFileSync(marks, 'utf8').split('\n').length - 1 };
}

function scan(s, command, { PATH, budget, cwd = s.repo, mode = 'bypassPermissions' } = {}) {
  const env = { ...s.env, ...(budget ? { ONSCOPE_SCAN_BUDGET_MS: String(budget) } : {}) };
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', permission_mode: mode, tool_input: { command } });
  const res = runEntry({ env, input, ...(PATH ? { PATH } : {}) });
  const out = res.code === 0 && res.stdout.trim() ? JSON.parse(res.stdout) : {};
  return { ...res, out, decision: out.hookSpecificOutput?.permissionDecision, reason: out.hookSpecificOutput?.permissionDecisionReason ?? '' };
}

const staged = (text) => {
  const s = sandbox();
  s.stage('c.txt', `${text}\n`);
  return s;
};

// The budget is far above what a scan takes on a loaded machine (tests/secret-scan.test.mjs, #440), so only the held
// call runs out of time.
test('#1280: out of time once, then clean: the command runs', () => {
  const s = staged('fine');
  const fake = fakeGit(s, { on: ' diff ', how: 'slow', times: 1 });
  const res = scan(s, 'git commit -m x', { PATH: fake.PATH, budget: 8000 });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout.trim(), '');
  assert.equal(fake.marks(), 1, 'the first scan was held');
});

test('#1280: out of time once, then a credential: denied, and never echoed', () => {
  const s = staged(KEY);
  const fake = fakeGit(s, { on: ' diff ', how: 'slow', times: 1 });
  const res = scan(s, 'git commit -m x', { PATH: fake.PATH, budget: 8000 });
  assert.equal(res.decision, 'deny', res.stdout);
  assert.match(res.reason, /credential at c\.txt:1/);
  assert.ok(!res.stdout.includes(KEY));
});

test('#1280: out of time twice: denied with the reason and what to do, for a commit and a push', () => {
  const s = staged('fine');
  for (const cmd of ['git commit -m x', 'git push origin main', "sh -c 'git push origin main'"]) {
    const res = scan(s, cmd, { budget: 1 });
    assert.equal(res.decision, 'deny', `${cmd}: ${res.stdout}`);
    assert.match(res.reason, /ran out of time twice[\s\S]*fewer commits/, cmd);
    assert.doesNotMatch(res.reason, /If you invented this value/, 'no value was found');
  }
  // Outside bypassPermissions it asks after the one scan, as before.
  assert.equal(scan(s, 'git commit -m x', { budget: 1, mode: 'default' }).decision, 'ask');
});

test('#1280: an error once is read again; twice denies and names the error', () => {
  const s = staged('fine');
  const once = fakeGit(s, { on: ' diff ', how: 'fail', times: 1 });
  const ok = scan(s, 'git commit -m x', { PATH: once.PATH });
  assert.equal(ok.stdout.trim(), '', ok.stdout);
  assert.equal(once.marks(), 1);

  const t = staged('fine');
  const always = fakeGit(t, { on: ' diff ', how: 'fail' });
  const res = scan(t, 'git commit -m x', { PATH: always.PATH });
  assert.equal(res.decision, 'deny', res.stdout);
  assert.match(res.reason, /could not finish[\s\S]*unable to read tree[\s\S]*Fix/);
  assert.equal(always.marks(), 2, 'two scans, no more');
  assert.equal(scan(t, 'git commit -m x', { PATH: always.PATH, mode: 'default' }).code, 2, 'other modes block as before');

  const k = staged(KEY);
  const found = scan(k, 'git commit -m x', { PATH: fakeGit(k, { on: ' diff ', how: 'fail', times: 1 }).PATH });
  assert.equal(found.decision, 'deny', found.stdout);
  assert.match(found.reason, /credential at c\.txt:1/);
});

test('#1280: what git cannot open passes as before: no repository, no folder, no git', () => {
  const s = staged('fine');
  const plain = tempDir();
  writeFileSync(join(plain, 'a.txt'), 'fine\n');
  for (const [cmd, cwd] of [
    ['git commit -m x', plain],
    ['git init -q && git add -A && git commit -qm first', plain],
    ['git push origin main', plain],
    ['git commit -m x', join(s.home, 'no-such-dir')],
    [`GIT_DIR=${join(s.home, 'none')}/.git git commit -m x`, s.home],
  ]) {
    const res = scan(s, cmd, { cwd });
    assert.equal(res.code, 0, `${cmd}: ${res.stderr}`);
    assert.equal(res.decision, undefined, `${cmd}: ${res.stdout}`);
    assert.match(res.out.systemMessage, /could not run \(.+\); not blocked in bypassPermissions/, cmd);
  }
  // The hook's own tools, with no git on the PATH.
  const bin = join(s.home, 'nogit');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'node'));
  for (const tool of ['sh', 'cat', 'sed', 'tr']) symlinkSync(spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim(), join(bin, tool));
  const none = scan(s, 'git commit -m x', { PATH: bin });
  assert.equal(none.decision, undefined, none.stdout);
  assert.match(none.out.systemMessage, /could not run \(ENOENT\)/);
});

test('#1280: a step in no repository does not hide the next step from the scan', () => {
  const s = staged(KEY);
  const plain = tempDir();
  const res = scan(s, `git -C ${plain} commit -m x; git commit -m y`);
  assert.equal(res.decision, 'deny', res.stdout);
  assert.match(res.reason, /credential at c\.txt:1/);
});

test('#1280: a line that only mentions git, and a repo where the scan only warns, pass as before', () => {
  const s = staged('fine');
  // The wide reading of a line that only mentions git warns on a finding, so an unfinished one is no deny.
  const fake = fakeGit(s, { on: ' log ', how: 'fail' });
  const note = scan(s, 'node map.mjs thread t --note "then git push origin x"', { PATH: fake.PATH });
  assert.equal(note.decision, undefined, note.stdout);
  assert.match(note.out.systemMessage, /could not run/);
  assert.equal(scan(s, 'git status', { budget: 1 }).decision, undefined);

  const auto = sandbox({ safety: () => ({ global: { 'secret-scan': 'auto' } }) });
  auto.stage('c.txt', 'fine\n');
  const res = scan(auto, 'git commit -m x', { PATH: fakeGit(auto, { on: ' diff ', how: 'fail' }).PATH });
  assert.equal(res.decision, undefined, res.stdout);
  assert.match(res.out.systemMessage, /could not run/);
});

test('#1280: the guard log says a scan passed on its second read, and why one was denied', () => {
  const s = staged('fine');
  const rules = () => readFileSync(join(s.env.CLAUDE_CONFIG_DIR, 'onscope', 'guard-events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((e) => `${e.decision} ${e.rule}`);
  const fake = fakeGit(s, { on: ' diff ', how: 'fail', times: 1 });
  scan(s, 'git commit -m x', { PATH: fake.PATH });
  scan(s, 'git commit -m x', { budget: 1 });
  scan(s, 'git commit -m x');
  assert.deepEqual(rules(), ['allow clean-again', 'deny timeout', 'allow clean']);
});

// Review of #1284: what a line whose git steps could not be read still does.
test('#1280: a step in a missing folder does not hide a commit or push beside it', () => {
  const s = staged(KEY);
  writeFileSync(join(s.home, '.gitconfig'), '[alias]\n\tlg = log --oneline\n');
  const none = join(s.home, 'none');
  const commit = scan(s, `git -C ${none} lg; git commit -m y`);
  assert.equal(commit.decision, 'deny', commit.stdout);
  assert.match(commit.reason, /credential at c\.txt:1/);
  git(s.repo, 'commit', '-q', '-m', 'key');
  const push = scan(s, `git -C ${none} lg; git push origin main`);
  assert.equal(push.decision, 'deny', push.stdout);
  assert.match(push.reason, /credential at c\.txt:1/);
  // Alone, it passes as before.
  const alone = scan(s, `git -C ${none} lg`);
  assert.equal(alone.code, 0, alone.stderr);
  assert.equal(alone.decision, undefined, alone.stdout);
});

test('#1280: after a cd that fails on a file or a closed folder, a commit is read where the shell stayed', () => {
  const s = staged(KEY);
  chmodSync(join(s.repo, 'c.txt'), 0o755); // a program, which a cd refuses too
  const shut = join(s.repo, 'shut');
  mkdirSync(shut);
  chmodSync(shut, 0o000);
  try {
    for (const cmd of ['cd c.txt; git commit -m y', 'cd c.txt || git commit -m y', 'cd shut; git commit -m y']) {
      assert.match(scan(s, cmd).reason, /credential at c\.txt:1/, cmd);
    }
    // Joined with &&, the commit does not run.
    assert.equal(scan(s, 'cd c.txt && git commit -m y').decision, undefined);
  } finally {
    chmodSync(shut, 0o700);
  }
});

const NO_UPLOAD = ['node map.mjs thread t --note "then git push origin x"', 'git fetch origin push-notifications', 'git pull --rebase origin fix/commit-hook', 'git checkout -b fix/commit-hook', 'git tag v1 -m "first commit"', 'git st # before the commit'];
test('#1280: a line with no commit or push passes unfinished; one beside it does not', () => {
  const s = staged('fine');
  writeFileSync(join(s.home, '.gitconfig'), '[alias]\n\tst = status\n\tci = commit\n');
  for (const cmd of NO_UPLOAD) {
    const res = scan(s, cmd, { budget: 1 });
    assert.equal(res.code, 0, `${cmd}: ${res.stderr}`);
    assert.equal(res.decision, undefined, `${cmd}: ${res.stdout}`);
    const beside = scan(s, `git commit -m x; ${cmd}`, { budget: 1 });
    assert.equal(beside.decision, 'deny', `beside ${cmd}: ${beside.stdout}`);
  }
  // Every way to write one is still a commit or push: an alias, a wrapper, a shell string, another folder, a new worktree.
  for (const cmd of ['git ci -m x', 'env A=1 git push', "bash -c 'git add . && git commit -m x'", `git -C ${s.repo} push`, 'git --frob push origin main', 'git worktree add ../w -b w && cd ../w && git commit --allow-empty -m x']) {
    assert.equal(scan(s, cmd, { budget: 1 }).decision, 'deny', cmd);
  }
});

test('#1280: unfinished twice, a commit in no repository, or where the scan only warns or is off, passes', () => {
  const plain = tempDir();
  assert.equal(scan(staged('fine'), 'git commit -m x', { budget: 1, cwd: plain }).decision, undefined);
  for (const value of ['auto', 'off']) {
    const s = sandbox({ safety: () => ({ global: { 'secret-scan': value } }) });
    // With an add, the time runs out while the line is read, before any switch is.
    for (const cmd of ['git commit -m x', 'git add . && git commit -m x']) {
      const res = scan(s, cmd, { budget: 1 });
      assert.equal(res.code, 0, res.stderr);
      assert.equal(res.decision, undefined, `${value} ${cmd}: ${res.stdout}`);
    }
  }
});

test('#1280: a step the scan cannot finish where it only warns does not hide the next step', () => {
  const s = sandbox({ safety: (repo) => ({ [`repo:${repo}/.git`]: { 'secret-scan': 'auto' } }) });
  const locked = join(s.repo, 'locked.dat');
  writeFileSync(locked, 'x');
  chmodSync(locked, 0o000);
  const other = join(s.home, 'other');
  mkdirSync(other);
  git(other, 'init', '-q');
  writeFileSync(join(other, 'k.txt'), `${KEY}\n`);
  git(other, 'add', 'k.txt');
  try {
    assert.equal(scan(s, 'git add -A && git commit -m x').decision, undefined);
    assert.match(scan(s, `git add -A && git commit -m x; git -C ${other} commit -m y`).reason, /credential at k\.txt:1/);
  } finally {
    chmodSync(locked, 0o600);
  }
});

test('#1280: a fetch whose remote never answers the scan passes; a commit beside it does not', () => {
  const s = staged('fine');
  const { PATH } = fakeGit(s, { on: ' remote ', how: 'slow' });
  assert.equal(scan(s, 'git fetch origin x', { PATH, budget: 1500 }).decision, undefined);
  assert.equal(scan(s, 'git fetch origin x; git commit -m x', { PATH, budget: 1500 }).decision, 'deny');
});

test('#1280: a safety.json that cannot be read denies a commit, not a line that only mentions one', () => {
  const s = sandbox({ safety: () => ({ global: { push: 'ask' } }) });
  const file = join(s.env.CLAUDE_CONFIG_DIR, 'onscope', 'safety.json');
  chmodSync(file, 0o000);
  try {
    const note = scan(s, NO_UPLOAD[0]);
    assert.equal(note.decision, undefined, note.stdout);
    assert.match(note.out.systemMessage, /could not run/);
    assert.equal(scan(s, 'git commit -m x').decision, 'deny');
  } finally {
    chmodSync(file, 0o600);
  }
});

test('#1280: git add -u with an unreadable untracked file is no deny; what an add takes is still read', () => {
  const s = sandbox();
  s.stage('c.txt', 'one\n');
  git(s.repo, 'commit', '-q', '-m', 'c');
  writeFileSync(join(s.repo, 'c.txt'), 'two\n');
  const locked = join(s.repo, 'locked.dat');
  writeFileSync(locked, 'x');
  chmodSync(locked, 0o000);
  try {
    const res = scan(s, 'git add -u && git commit -m x');
    assert.equal(res.stdout.trim(), '', res.stdout);
    // An add that takes the file, or another add beside -u, is still unread.
    for (const cmd of ['git add -A && git commit -m x', 'git add -u && git add . && git commit -m x', 'git add . && git add -u && git commit -m x']) assert.equal(scan(s, cmd).decision, 'deny', cmd);
    writeFileSync(join(s.repo, 'c.txt'), `${KEY}\n`);
    assert.match(scan(s, 'git add -u && git commit -m x').reason, /credential at c\.txt:1/);
  } finally {
    chmodSync(locked, 0o600);
  }
  writeFileSync(join(s.repo, 'c.txt'), 'two\n');
  writeFileSync(join(s.repo, 'new.txt'), `${KEY}\n`);
  const all = scan(s, 'git add -A && git commit -m x', { PATH: fakeGit(s, { on: ' diff ', how: 'fail', times: 1 }).PATH });
  assert.match(all.reason, /credential at new\.txt:1/, all.stdout);
});
