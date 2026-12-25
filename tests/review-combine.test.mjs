// #1299: several PR heads are merged in a throwaway clone and checked once; a read that failed is never green.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const SCRIPT = join(ROOT, 'skills/review/scripts/combine.mjs');
const env = {
  ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
};
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const put = (dir, files) => {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
};
const commit = (dir, files) => {
  put(dir, files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'c');
  return git(dir, 'rev-parse', 'HEAD');
};

// A bare origin, the "main clone" of it, and a gh that answers `pr view` from prs.json.
function world(base = { 'a.txt': 'a\n', 'b.txt': 'b\n', '.gitignore': 'node_modules/\n' }) {
  const root = tempDir();
  const [origin, dir, bin, temp, config] = ['origin.git', 'clone', 'bin', 'temp', 'config'].map((n) => join(root, n));
  for (const d of [bin, temp, config]) mkdirSync(d);
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'clone', '-q', origin, dir);
  git(dir, 'switch', '-q', '-c', 'main');
  commit(dir, base);
  git(dir, 'push', '-q', 'origin', 'main');
  const prs = {};
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const prs = JSON.parse(require('fs').readFileSync(${JSON.stringify(join(root, 'prs.json'))}, 'utf8'));
const pr = prs[process.argv[4]];
if (pr === 'fail') { console.error('HTTP 502'); process.exit(1); }
if (!pr) { console.error('GraphQL: Could not resolve to a PullRequest with the number of ' + process.argv[4]); process.exit(1); }
console.log(JSON.stringify(pr));
`);
  chmodSync(join(bin, 'gh'), 0o755);
  const save = () => writeFileSync(join(root, 'prs.json'), JSON.stringify(prs));
  save();
  // A branch off `from` with `files`, pushed; the clone ends on main again.
  const branch = (name, files, from = 'main') => {
    git(dir, 'switch', '-q', '-c', name, from);
    const head = commit(dir, files);
    git(dir, 'push', '-q', 'origin', name);
    git(dir, 'switch', '-q', 'main');
    return head;
  };
  const pr = (n, files, { from, fork = false, state = 'OPEN', oid } = {}) => {
    const head = branch(`pr-${n}`, files, from);
    git(dir, 'push', '-q', 'origin', `${head}:refs/pull/${n}/head`);
    prs[n] = { headRefOid: oid ?? head, isCrossRepository: fork, state };
    save();
    return head;
  };
  const runEnv = { ...env, PATH: `${bin}:${env.PATH}`, TMPDIR: temp, CLAUDE_CONFIG_DIR: config, ONSCOPE_HEAVY_SLOTS: '1', ONSCOPE_HEAVY_FLOOR: '0' }; // the suite turns the queue off; this one is the temp config's own
  delete runEnv.ONSCOPE_HEAVY_SLOT_HELD;
  const run = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, '-C', dir, ...args], { cwd: root, env: runEnv, encoding: 'utf8', timeout: 60_000 });
    return { status: r.status, out: r.stdout + r.stderr, stdout: r.stdout };
  };
  const state = () => [git(dir, 'show-ref'), git(dir, 'status', '--porcelain'), git(dir, 'symbolic-ref', 'HEAD'),
    git(dir, 'worktree', 'list'), readFileSync(join(dir, '.git/index')).toString('base64'), git(origin, 'show-ref')].join('\n');
  return { root, origin, dir, temp, prs, save, branch, pr, run, runEnv, state };
}

test('green: one block with the base, each full head, the command and the exit; nothing left, the clone unchanged', () => {
  const w = world();
  const one = w.pr(1, { 'one.txt': '1\n' });
  const two = w.branch('feat/two', { 'two.txt': '2\n' });
  const base = git(w.dir, 'rev-parse', 'main');
  const before = w.state();
  const seen = join(w.root, 'seen');
  const r = w.run('--check', `ls *.txt > ${seen}; git remote >> ${seen}; git config core.hooksPath >> ${seen}`, '1', 'feat/two');
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /^combined check: green$/m);
  for (const text of [`origin/main ${base}`, `#1 ${one}`, `feat/two ${two}`, 'exit 0']) assert.ok(r.stdout.includes(text), `${text} in ${r.stdout}`);
  assert.equal(readFileSync(seen, 'utf8'), 'a.txt\nb.txt\none.txt\ntwo.txt\n/dev/null\n', 'both merged, no remote to push to, hooks off');
  assert.equal(w.state(), before);
  assert.deepEqual(readdirSync(w.temp), []);
});

test('the base is the origin default branch as it is now, not the clone\'s stale one', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const stale = git(w.dir, 'rev-parse', 'main');
  const fresh = commit(w.dir, { 'new.txt': 'n\n' });
  git(w.dir, 'push', '-q', 'origin', 'main');
  git(w.dir, 'reset', '-q', '--hard', stale);
  git(w.dir, 'update-ref', 'refs/remotes/origin/main', stale);
  const r = w.run('--check', 'test -f new.txt', '1', '2');
  assert.equal(r.status, 0, r.out);
  assert.ok(r.stdout.includes(fresh), r.stdout);
});

test('a conflict names the PR, the file and the earlier PR, and runs no check', () => {
  const w = world();
  w.pr(1, { 'a.txt': 'one\n' });
  w.pr(2, { 'other.txt': 'x\n' });
  w.pr(3, { 'a.txt': 'three\n' });
  const ran = join(w.root, 'ran');
  const r = w.run('--check', `touch ${ran}`, '1', '2', '3');
  assert.equal(r.status, 3, r.out);
  assert.match(r.stdout, /conflict: #3 does not merge/);
  assert.match(r.stdout, /a\.txt: changed by #1$/m);
  assert.ok(!existsSync(ran));
  assert.doesNotMatch(r.out, /green/);
  assert.deepEqual(readdirSync(w.temp), []);
});

test('a conflict with the base is blamed on the base', () => {
  const w = world();
  w.pr(1, { 'a.txt': 'one\n' });
  w.pr(2, { 'two.txt': '2\n' });
  commit(w.dir, { 'a.txt': 'base moved\n' });
  git(w.dir, 'push', '-q', 'origin', 'main');
  const r = w.run('--check', 'true', '1', '2');
  assert.equal(r.status, 3, r.out);
  assert.match(r.stdout, /a\.txt: changed by the base \(origin\/main\)$/m);
});

test('red without --find: red, the cost of the search, one run only', () => {
  const w = world();
  for (const n of [1, 2, 3, 4]) w.pr(n, { [`${n}.txt`]: 'x\n' });
  const count = join(w.root, 'count');
  const r = w.run('--check', `echo run >> ${count}; echo boom-line; test ! -f 3.txt`, '1', '2', '3', '4');
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /^combined check: red \(exit 1\)$/m);
  assert.match(r.stdout, /--find costs up to 4 more runs/);
  assert.match(r.out, /boom-line/);
  assert.equal(readFileSync(count, 'utf8'), 'run\n');
});

test('--find names the first PR that turns the check red, whichever it is', () => {
  for (const bad of [1, 3, 4]) {
    const w = world();
    for (const n of [1, 2, 3, 4]) w.pr(n, { [`${n}.txt`]: 'x\n' });
    const r = w.run('--find', '--check', `test ! -f ${bad}.txt`, '1', '2', '3', '4');
    assert.equal(r.status, 1, r.out);
    assert.match(r.stdout, new RegExp(`red from #${bad} on`), r.stdout);
  }
});

test('--find with a red base blames the base, never a PR', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const r = w.run('--find', '--check', 'false', '1', '2');
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /the base is red/);
  assert.doesNotMatch(r.stdout, /red from/);
});

test('--find leaves no build output of one run to the next', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const r = w.run('--find', '--check', 'test ! -f built || exit 7; touch built; test ! -f two.txt', '1', '2');
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /red from #2 on/);
});

test('one head, an unknown PR or branch, a head in the base, a closed PR: a plain line, no run', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' }, { state: 'MERGED' });
  git(w.dir, 'push', '-q', 'origin', 'main:refs/heads/old');
  for (const [args, line] of [
    [['1'], /one head only/],
    [['1', '9'], /no PR #9/],
    [['1', 'nope'], /no branch nope on origin/],
    [['1', 'old'], /old is already in origin\/main/],
    [['1', '2'], /#2 is MERGED/],
    [['1', '1'], /given twice/],
    [['1', '--upload-pack=x'], /usage/],
    [[], /usage/],
  ]) {
    const r = w.run('--check', 'true', ...args);
    assert.equal(r.status, 2, `${args}: ${r.out}`);
    assert.match(r.out, line);
    assert.doesNotMatch(r.out, /green/);
  }
  const none = w.run('1', '2');
  assert.equal(none.status, 2);
  assert.match(none.out, /usage/);
  assert.deepEqual(readdirSync(w.temp), []);
});

test('a failed gh read, a moved head and a failed fetch are never green', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  w.prs[3] = 'fail';
  w.pr(4, { 'four.txt': '4\n' }, { oid: '0'.repeat(40) });
  const failed = w.run('--check', 'true', '1', '3');
  assert.equal(failed.status, 2, failed.out);
  assert.match(failed.out, /could not read PR #3.*HTTP 502/);
  const moved = w.run('--check', 'true', '1', '4');
  assert.equal(moved.status, 2, moved.out);
  assert.match(moved.out, /#4.*moved/);
  git(w.dir, 'remote', 'set-url', 'origin', join(w.root, 'gone.git'));
  const gone = w.run('--check', 'true', '1', '2');
  assert.equal(gone.status, 2, gone.out);
  assert.doesNotMatch(failed.out + moved.out + gone.out, /green/);
  assert.deepEqual(readdirSync(w.temp), []);
});

test('stacked heads get a line and are still checked', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' }, { from: 'pr-1' });
  const r = w.run('--check', 'true', '1', '2');
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /stacked: #2 contains #1/);
});

test('a PR from a fork is refused, and runs only with --allow-fork', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' }, { fork: true });
  const ran = join(w.root, 'ran');
  const r = w.run('--check', `touch ${ran}`, '1', '2');
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /#2 comes from a fork.*--allow-fork/s);
  assert.ok(!existsSync(ran));
  assert.equal(w.run('--check', 'true', '--allow-fork', '1', '2').status, 0);
});

// A workspace link in node_modules must reach the combined code, or a PR's change to the package is never run.
test('dependencies are there, a workspace link reaches the combined code, and writes stay out of the clone', () => {
  const w = world({ 'pkg/v.txt': 'old\n', '.gitignore': 'node_modules/\n' });
  w.pr(1, { 'pkg/v.txt': 'new\n' });
  w.pr(2, { 'two.txt': '2\n' });
  put(w.dir, { 'node_modules/dep/v.txt': 'dep\n', 'node_modules/@s/other/v.txt': 'other\n' });
  symlinkSync('../../pkg', join(w.dir, 'node_modules/@s/pkg'));
  symlinkSync('../pkg', join(w.dir, 'node_modules/pkg'));
  const r = w.run('--check', 'grep -qx new node_modules/pkg/v.txt && grep -qx new node_modules/@s/pkg/v.txt && grep -qx dep node_modules/dep/v.txt && grep -qx other node_modules/@s/other/v.txt && mkdir node_modules/.cache', '1', '2');
  assert.equal(r.status, 0, r.out);
  assert.ok(!existsSync(join(w.dir, 'node_modules/.cache')));
  assert.equal(readFileSync(join(w.dir, 'node_modules/dep/v.txt'), 'utf8'), 'dep\n');
});

test('a batch that changes a lockfile says the copied dependencies are not its own', () => {
  const w = world();
  w.pr(1, { 'package-lock.json': '{}\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const r = w.run('--check', 'true', '1', '2');
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /package-lock\.json/);
});

test('a batch that changes only a Python requirement gets no note about copied dependencies: none is copied', () => {
  const w = world();
  w.pr(1, { 'requirements.txt': 'a\n', 'pyproject.toml': '\n', 'uv.lock': '\n', 'poetry.lock': '\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const r = w.run('--check', 'true', '1', '2');
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.stdout, /note:/);
});

test('a source folder named venv is no virtual environment: a node_modules under it is copied', () => {
  const w = world({ 'venv/a.txt': 'a\n', 'app/venv/a.txt': 'a\n', '.gitignore': 'node_modules/\nlib/\n*.pyc\n' });
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  put(w.dir, { 'venv/node_modules/dep/v.txt': 'v\n', 'venv/b.pyc': '', 'app/venv/pyvenv.cfg': '', 'app/venv/lib/x': '' });
  git(w.dir, 'config', 'status.showUntrackedFiles', 'no');
  const r = w.run('--check', 'grep -qx v venv/node_modules/dep/v.txt', '1', '2');
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.stdout, /note: venv/);
  assert.match(r.stdout, /note: app\/venv is not copied: a venv/, 'one with a pyvenv.cfg still is');
});

test('a node_modules that is a file or a link to nothing is left out and named', () => {
  const w = world({ 'a.txt': 'a\n', 'app/a.txt': 'a\n', '.gitignore': 'node_modules\n' });
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  put(w.dir, { node_modules: 'x\n' });
  symlinkSync(join(w.root, 'gone'), join(w.dir, 'app/node_modules'));
  const r = w.run('--check', 'test ! -e node_modules && test ! -L app/node_modules', '1', '2');
  assert.equal(r.status, 0, r.out);
  for (const rel of ['node_modules', 'app/node_modules']) assert.ok(r.stdout.includes(`note: ${rel} is not copied: it is no folder`), r.stdout);
});

test('a killed run stops its check and removes its folder', async () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const started = join(w.root, 'started');
  const later = join(w.root, 'later');
  const k = spawn(process.execPath, [SCRIPT, '-C', w.dir, '--check', `touch ${started}; sleep 3; touch ${later}`, '1', '2'], { env: w.runEnv, stdio: 'ignore' });
  const done = new Promise((res) => k.on('exit', res));
  for (let i = 0; i < 600 && !existsSync(started); i++) await new Promise((res) => setTimeout(res, 50));
  assert.ok(existsSync(started));
  k.kill('SIGTERM');
  assert.equal(await done, 143);
  assert.deepEqual(readdirSync(w.temp), []);
  await new Promise((res) => setTimeout(res, 3500));
  assert.ok(!existsSync(later), 'the check outlived the run');
});

test('a run refused for low memory (#1343) runs no check and removes its folder', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const ran = join(w.root, 'ran');
  // A minimum of 100% refuses on the real reading; a clock 600 times as fast makes the ten-minute wait a second.
  const fast = 'const now = Date.now.bind(Date), from = now(); Date.now = () => from + (now() - from) * 600;';
  Object.assign(w.runEnv, { ONSCOPE_HEAVY_FLOOR: '100', ONSCOPE_HEAVY_MIN: '100', NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(fast)}` });
  const r = w.run('--check', `touch ${ran}`, '1', '2');
  assert.equal(r.status, 75, r.out);
  assert.match(r.out, /slot refused: .*combine check does not run/);
  assert.ok(!existsSync(ran));
  assert.deepEqual(readdirSync(w.temp), []);
});

test('a check that writes inside installed packages leaves the clone as it was', () => {
  const w = world({ 'a.txt': 'a\n', '.gitignore': 'node_modules/\n' });
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  put(w.dir, { 'node_modules/.vite/old.json': 'old', 'node_modules/dep/index.js': 'dep' });
  const r = w.run('--check', 'echo new > node_modules/.vite/old.json && echo x > node_modules/.vite/added && echo patched > node_modules/dep/index.js', '1', '2');
  assert.equal(r.status, 0, r.out);
  assert.equal(readFileSync(join(w.dir, 'node_modules/.vite/old.json'), 'utf8'), 'old');
  assert.equal(readFileSync(join(w.dir, 'node_modules/dep/index.js'), 'utf8'), 'dep');
  assert.ok(!existsSync(join(w.dir, 'node_modules/.vite/added')));
});

test('an installed package that loads a workspace package gets the combined code', () => {
  const w = world({ 'pkg/v.js': 'module.exports = "old";\n', '.gitignore': 'node_modules/\n' });
  w.pr(1, { 'pkg/v.js': 'module.exports = "new";\n' });
  w.pr(2, { 'two.txt': '2\n' });
  put(w.dir, { 'node_modules/dep/index.js': 'module.exports = require("pkg/v.js");\n' });
  symlinkSync(join(w.dir, 'pkg'), join(w.dir, 'node_modules/pkg'));
  const r = w.run('--check', 'node -e \'process.exit(require("dep") === "new" ? 0 : 1)\'', '1', '2');
  assert.equal(r.status, 0, r.out);
});

test('a read-only folder left by the check is removed, and changes no verdict', async () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const ro = 'mkdir -p ro && touch ro/x && chmod 555 ro';
  const green = w.run('--check', ro, '1', '2');
  assert.equal(green.status, 0, green.out);
  assert.deepEqual(readdirSync(w.temp), []);
  const found = w.run('--find', '--check', `test ! -e ro || exit 9; ${ro}; test ! -f two.txt`, '1', '2');
  assert.match(found.stdout, /red from #2 on/, found.out);
  assert.deepEqual(readdirSync(w.temp), []);
  const started = join(w.root, 'started');
  const k = spawn(process.execPath, [SCRIPT, '-C', w.dir, '--check', `${ro}; touch ${started}; sleep 3`, '1', '2'], { env: w.runEnv, stdio: 'ignore' });
  const done = new Promise((res) => k.on('exit', res));
  for (let i = 0; i < 600 && !existsSync(started); i++) await new Promise((res) => setTimeout(res, 50));
  k.kill('SIGTERM');
  assert.equal(await done, 143);
  assert.deepEqual(readdirSync(w.temp), []);
});

test('--find names no PR when the red does not come back', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const mark = join(w.root, 'mark');
  const r = w.run('--find', '--check', `test -f ${mark} && exit 0; touch ${mark}; exit 1`, '1', '2');
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /not reproduced/);
  assert.doesNotMatch(r.stdout, /red from/);
});

test('a check killed by a signal is red, and the check runs holding a heavy slot', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const killed = w.run('--check', 'kill -9 $$', '1', '2');
  assert.equal(killed.status, 1, killed.out);
  assert.match(killed.stdout, /red \(exit 137\)/);
  const slot = w.run('--check', 'grep -q "combine check" "$CLAUDE_CONFIG_DIR/onscope/heavy-slots.json"', '1', '2');
  assert.equal(slot.status, 0, slot.out);
});

test('a gh answer with no fork field is a failed read', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  delete w.prs[2].isCrossRepository;
  w.save();
  const r = w.run('--check', 'true', '1', '2');
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /could not read PR #2/);
});

test('an option where a value belongs is a usage error', () => {
  const w = world();
  for (const args of [['--check', '--find', '1', '2'], ['-C', '--find', '--check', 'true', '1', '2']]) {
    const r = w.run(...args);
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /usage/);
  }
});

test('a shallow clone that cannot merge says it is the clone, not the PR', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  commit(w.dir, { 'moved.txt': 'm\n' });
  git(w.dir, 'push', '-q', 'origin', 'main');
  commit(w.dir, { 'moved2.txt': 'm\n' });
  git(w.dir, 'push', '-q', 'origin', 'main');
  const shallow = join(w.root, 'shallow');
  git(w.root, 'clone', '-q', '--depth', '1', `file://${w.origin}`, shallow);
  const r = w.run('-C', shallow, '--check', 'true', '1', '2');
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /shallow/);
  assert.doesNotMatch(r.out, /green|conflict/);
  w.prs[2].state = 'MERGED';
  w.save();
  const merged = w.run('-C', shallow, '--check', 'true', '1', '2');
  assert.match(merged.out, /#2 is MERGED/);
  assert.doesNotMatch(merged.out, /shallow/);
  w.prs[2].state = 'OPEN';
  w.save();
  git(shallow, 'remote', 'set-url', 'origin', join(w.root, 'gone.git'));
  const gone = w.run('-C', shallow, '--check', 'true', '1', '2');
  assert.equal(gone.status, 2, gone.out);
  assert.match(gone.out, /ls-remote/);
  assert.doesNotMatch(gone.out, /shallow/);
});

test('--find names no PR for a red that the search saw by chance', () => {
  const w = world();
  for (const n of [1, 2, 3, 4]) w.pr(n, { [`${n}.txt`]: 'x\n' });
  const count = join(w.root, 'count');
  const r = w.run('--find', '--check', `echo r >> ${count}; n=$(grep -c r ${count}); test $n = 3 && exit 1; test ! -f 4.txt`, '1', '2', '3', '4');
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /not reproduced/);
  assert.doesNotMatch(r.stdout, /red from/);
});

// A venv in the clone with an editable install of its src/, activated in the caller's shell.
function venvWorld() {
  const w = world({ 'src/m.py': 'V = "old"\n', '.gitignore': '.venv/\n' });
  w.pr(1, { 'src/m.py': 'V = "new"\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const made = spawnSync('python3', ['-m', 'venv', '--without-pip', join(w.dir, '.venv')], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const lib = join(w.dir, '.venv/lib');
  writeFileSync(join(lib, readdirSync(lib)[0], 'site-packages/m.pth'), `${join(w.dir, 'src')}\n`);
  Object.assign(w.runEnv, { VIRTUAL_ENV: join(w.dir, '.venv'), PATH: `${join(w.dir, '.venv/bin')}:${w.runEnv.PATH}` });
  return w;
}

test('a venv is not copied and is named, and an activated one never runs the clone\'s code', () => {
  const w = venvWorld();
  const r = w.run('--check', 'test ! -e .venv', '1', '2');
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /note: \.venv is not copied.*uv run/);
  const old = w.run('--check', `python3 -B -c 'import m, sys; print(m.V, m.__file__); sys.exit(m.V != "old")'`, '1', '2');
  assert.equal(old.status, 1, old.out);
  assert.match(old.out, /No module named 'm'/);
});

test('a venv that is a link, or holds one, changes nothing outside the clone', () => {
  const w = world({ 'app/a.txt': 'a\n', '.gitignore': 'venv\n.venv\n' });
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  put(w.root, { 'sp/_m.pth': `${join(w.dir, 'src')}\n` });
  put(w.dir, { '.venv/lib/python3.15/x': '' });
  symlinkSync(join(w.root, 'sp'), join(w.dir, '.venv/lib/python3.15/site-packages'));
  symlinkSync(join(w.root, 'sp'), join(w.dir, 'app/venv'));
  const r = w.run('--check', 'true', '1', '2');
  assert.equal(r.status, 0, r.out);
  for (const rel of ['.venv', 'app/venv']) assert.ok(r.stdout.includes(`note: ${rel} is not copied`), r.stdout);
  assert.equal(readFileSync(join(w.root, 'sp/_m.pth'), 'utf8'), `${join(w.dir, 'src')}\n`);
});

test('the check\'s environment names nothing in the clone, however it is spelled, and keeps the rest', () => {
  const w = world({ 'src/m.py': 'x\n', '.gitignore': '.venv/\n' });
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  put(w.dir, { '.venv/bin/x': '' });
  symlinkSync(w.dir, join(w.root, 'alias'));
  symlinkSync(join(w.dir, 'src'), join(w.root, 'middle'));
  const out = join(w.root, 'outside');
  const seen = join(w.root, 'seen');
  const check = `printf '%s\\n' "$PATH" "\${PYTHONPATH-unset}" "\${NODE_PATH-unset}" "\${VIRTUAL_ENV-unset}" "\${UV_PROJECT_ENVIRONMENT-unset}" > ${seen}`;
  const PATH = w.runEnv.PATH;
  const run = (vars) => {
    // Started in the clone, so a relative entry would be taken for the clone's if it were read from there.
    const r = spawnSync(process.execPath, [SCRIPT, '--check', check, '1', '2'], { cwd: w.dir, env: { ...w.runEnv, ...vars }, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return readFileSync(seen, 'utf8').trimEnd().split('\n');
  };
  assert.deepEqual(run({
    PATH: `${join(w.dir, '.venv/bin')}:${join(w.root, 'alias/gone')}:${PATH}`,
    PYTHONPATH: `src:${join(w.root, 'middle')}:${out}`,
    NODE_PATH: join(w.dir, 'src'),
    VIRTUAL_ENV: join(w.dir, '.venv'),
    UV_PROJECT_ENVIRONMENT: join(w.root, 'alias/.venv'),
  }), [PATH, `src:${out}`, 'unset', 'unset', 'unset']);
  assert.deepEqual(run({ PATH, PYTHONPATH: out, NODE_PATH: out, VIRTUAL_ENV: out, UV_PROJECT_ENVIRONMENT: '.venv' }), [PATH, out, out, out, '.venv']);
});

test('any other variable that holds a path in the clone is named on the verdict, without its value', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  put(w.dir, { 'x.js': '' });
  symlinkSync(w.dir, join(w.root, 'alias'));
  const real = realpathSync(w.dir);
  const run = (vars) => {
    const r = spawnSync(process.execPath, [SCRIPT, '--check', 'true', '1', '2'], { cwd: w.dir, env: { PATH: w.runEnv.PATH, HOME: w.root, TMPDIR: w.runEnv.TMPDIR, CLAUDE_CONFIG_DIR: w.runEnv.CLAUDE_CONFIG_DIR, ONSCOPE_HEAVY_FLOOR: '0', PWD: w.dir, OLDPWD: w.dir, ...vars }, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout;
  };
  const out = run({ NODE_OPTIONS: `--no-warnings --require=${join(w.dir, 'x.js')}`, UV_PROJECT: join(w.root, 'alias'), CFLAGS: `-I${w.dir}/include`, LOADER: `file://${w.dir}/l.mjs`, MIXED: `rel/x|${real}/y`, FINE: join(w.root, 'outside'), SIBLING: `${real}-private/x`, SIBLING_DOT: `${real}.old/x` });
  assert.match(out, /^note: these variables of the caller name the clone[^\n]*: CFLAGS, LOADER, MIXED, NODE_OPTIONS, UV_PROJECT$/m);
  assert.ok(!out.includes(w.dir), out);
  assert.doesNotMatch(run({}), /note:/, 'the shell sets PWD itself');
});

test('a dependency link through a tracked link follows the batch\'s version of it', () => {
  const w = world({ 'v1/v.txt': 'old\n', 'v2/v.txt': 'new\n', '.gitignore': 'node_modules\n' });
  symlinkSync('v1', join(w.dir, 'current'));
  commit(w.dir, {});
  git(w.dir, 'push', '-q', 'origin', 'main');
  git(w.dir, 'switch', '-q', '-c', 'move');
  unlinkSync(join(w.dir, 'current'));
  symlinkSync('v2', join(w.dir, 'current'));
  commit(w.dir, {});
  git(w.dir, 'push', '-q', 'origin', 'move');
  git(w.dir, 'switch', '-q', 'main');
  w.pr(2, { 'two.txt': '2\n' });
  mkdirSync(join(w.dir, 'node_modules'));
  symlinkSync('../current', join(w.dir, 'node_modules/rel'));
  symlinkSync(join(w.dir, 'current'), join(w.dir, 'node_modules/abs'));
  const r = w.run('--check', 'cat node_modules/rel/v.txt node_modules/abs/v.txt; grep -qx new node_modules/rel/v.txt && grep -qx new node_modules/abs/v.txt', 'move', '2');
  assert.equal(r.status, 0, r.out);
});

test('a dependency link with .. after a linked folder goes where the OS takes it, not where its text reads', () => {
  const w = world({ 'pkg/v.txt': 'old\n', '.gitignore': 'node_modules\n' });
  w.pr(1, { 'pkg/v.txt': 'new\n' });
  w.pr(2, { 'two.txt': '2\n' });
  mkdirSync(join(w.dir, 'node_modules'));
  put(w.root, { 'store/pkg/v.txt': 'store\n', 'store/in/x': '' });
  symlinkSync(join(w.root, 'store/in'), join(w.dir, 'node_modules/in'));
  symlinkSync(`${join(w.dir, 'node_modules/in')}/../pkg`, join(w.dir, 'node_modules/dep')); // the store's pkg; as text, node_modules/pkg
  const r = w.run('--check', 'grep -qx store node_modules/dep/v.txt', '1', '2');
  assert.equal(r.status, 0, r.out);
});

test('links inside a shared install, and one into the middle of the clone, reach the combined code', () => {
  const w = world({ 'pkg/v.txt': 'old\n', '.gitignore': 'node_modules\n' });
  w.pr(1, { 'pkg/v.txt': 'new\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const shared = join(w.root, 'shared');
  mkdirSync(join(shared, '.store'), { recursive: true });
  symlinkSync(join(w.dir, 'pkg'), join(shared, '.store/pkg'));
  symlinkSync('.store/pkg', join(shared, 'pkg'));
  symlinkSync(join(w.dir, 'pkg'), join(w.root, 'middle'));
  symlinkSync(join(w.root, 'middle'), join(shared, 'middle'));
  symlinkSync(shared, join(w.dir, 'node_modules'));
  const r = w.run('--check', 'grep -qx new node_modules/pkg/v.txt && grep -qx new node_modules/middle/v.txt', '1', '2');
  assert.equal(r.status, 0, r.out);
});

test('dependencies are copied when TMPDIR is spelled in another letter case', (t) => {
  const w = world();
  const odd = join(w.root, 'TEMP');
  if (!existsSync(odd)) { t.skip('the volume tells letter cases apart'); return; }
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  put(w.dir, { 'node_modules/dep/v.txt': 'dep\n' });
  w.runEnv.TMPDIR = odd;
  const r = w.run('--check', 'test -f node_modules/dep/v.txt', '1', '2');
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.stdout, /not copied/);
});

test('files the batch commits in a dependency folder are not written over', () => {
  const w = world();
  put(w.dir, { 'node_modules/dep/v.txt': 'batch\n' });
  git(w.dir, 'switch', '-q', '-c', 'vendored');
  git(w.dir, 'add', '-f', 'node_modules');
  git(w.dir, 'commit', '-q', '-m', 'vendored');
  git(w.dir, 'push', '-q', 'origin', 'vendored');
  git(w.dir, 'switch', '-q', 'main');
  w.pr(2, { 'two.txt': '2\n' });
  put(w.dir, { 'node_modules/dep/v.txt': 'clone\n' });
  const r = w.run('--check', 'grep -qx batch node_modules/dep/v.txt', 'vendored', '2');
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /node_modules is not copied: the batch commits files there/);
});

test('a check that points git at another folder gets nothing cleaned there', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  put(w.root, { 'victim/keep.txt': 'keep\n' });
  const r = w.run('--find', '--check', `git config core.worktree ${join(w.root, 'victim')}; test ! -f two.txt`, '1', '2');
  assert.ok(existsSync(join(w.root, 'victim/keep.txt')), r.out);
  assert.match(r.stdout, /red from #2 on/, r.out);
});

test('a temp folder inside the clone is refused, and a check that moves .git away reaches nothing outside', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  writeFileSync(join(w.dir, 'a.txt'), 'uncommitted\n');
  const inside = join(w.dir, 'tmp-inside');
  mkdirSync(inside);
  const run = (check, TMPDIR = w.temp) => spawnSync(process.execPath, [SCRIPT, '-C', w.dir, '--find', '--check', check, '1', '2'], { env: { ...w.runEnv, TMPDIR }, encoding: 'utf8', timeout: 60_000 });
  const refused = run('mv .git ../gone; false', inside);
  assert.equal(refused.status, 2, refused.stderr);
  assert.match(refused.stderr, /inside the clone/);
  for (const check of ['mv .git ../gone; false', 'cd .. && mv repo moved && ln -s moved repo; false']) {
    const r = run(check);
    assert.equal(r.status, 2, r.stdout + r.stderr);
  }
  assert.equal(readFileSync(join(w.dir, 'a.txt'), 'utf8'), 'uncommitted\n');
});

test('dependencies are not copied through a parent folder the batch made a link', () => {
  const w = world({ 'app/a.txt': 'a\n', '.gitignore': 'node_modules/\n' });
  const outside = join(w.root, 'outside');
  mkdirSync(outside);
  git(w.dir, 'switch', '-q', '-c', 'pr-1');
  git(w.dir, 'rm', '-q', '-r', 'app');
  symlinkSync(outside, join(w.dir, 'app'));
  git(w.dir, 'add', 'app');
  git(w.dir, 'commit', '-q', '-m', 'link');
  git(w.dir, 'push', '-q', 'origin', 'pr-1:refs/pull/1/head');
  w.prs[1] = { headRefOid: git(w.dir, 'rev-parse', 'HEAD'), isCrossRepository: false, state: 'OPEN' };
  git(w.dir, 'switch', '-q', 'main');
  w.pr(2, { 'two.txt': '2\n' });
  put(w.dir, { 'app/node_modules/dep/v.txt': 'dep\n' });
  const r = w.run('--check', 'true', '1', '2');
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /app\/node_modules.*not copied/);
  assert.deepEqual(readdirSync(outside), []);
});

test('links in a subfolder, out of the clone, in a linked node_modules and in a read-only folder', () => {
  const w = world({ 'pkg/v.txt': 'old\n', '.gitignore': 'node_modules\n' });
  w.pr(1, { 'pkg/v.txt': 'new\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const shared = join(w.root, 'shared', 'nm');
  put(w.root, { 'shared/nm/dep/v.txt': 'dep\n', 'shared/beside/v.txt': 'beside\n' });
  mkdirSync(join(shared, '@s'));
  mkdirSync(join(shared, 'ro'));
  symlinkSync(join(w.dir, 'pkg'), join(shared, '@s/pkg'));
  symlinkSync('../beside', join(shared, 'beside'));
  symlinkSync(join(w.dir, 'pkg'), join(shared, 'ro/pkg'));
  chmodSync(join(shared, 'ro'), 0o555);
  symlinkSync(shared, join(w.dir, 'node_modules'));
  const r = w.run('--check', 'grep -qx new node_modules/@s/pkg/v.txt && grep -qx new node_modules/ro/pkg/v.txt && grep -qx beside node_modules/beside/v.txt && ls -ld node_modules/ro | grep -q ^dr-xr-xr-x', '1', '2');
  chmodSync(join(shared, 'ro'), 0o755);
  assert.equal(r.status, 0, r.out);
});

test('from a linked worktree, a link into the main clone reaches the combined code', () => {
  const w = world({ 'pkg/v.txt': 'old\n', '.gitignore': 'node_modules\n' });
  w.pr(1, { 'pkg/v.txt': 'new\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const tree = join(w.root, 'tree');
  git(w.dir, 'worktree', 'add', '-q', '--detach', tree);
  put(w.dir, { 'node_modules/x': '' });
  symlinkSync(join(w.dir, 'pkg'), join(w.dir, 'node_modules/pkg'));
  symlinkSync(join(w.dir, 'node_modules'), join(tree, 'node_modules'));
  const r = w.run('-C', tree, '--check', 'grep -qx new node_modules/pkg/v.txt', '1', '2');
  assert.equal(r.status, 0, r.out);
});

test('a partly tracked dependency folder is said not to be copied', () => {
  const w = world({ 'node_modules/kept/v.txt': 'k\n', '.gitignore': 'node_modules/other/\n' });
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  put(w.dir, { 'node_modules/other/v.txt': 'o\n' });
  const r = w.run('--check', 'true', '1', '2');
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /node_modules.*not copied/);
});

test('a folder that cannot be removed is named and changes no verdict', () => {
  const w = world();
  w.pr(1, { 'one.txt': '1\n' });
  w.pr(2, { 'two.txt': '2\n' });
  const r = w.run('--check', `chmod 555 ${w.temp}`, '1', '2');
  chmodSync(w.temp, 0o755);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /left behind/);
});
