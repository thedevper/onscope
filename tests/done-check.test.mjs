// #641: scripts/done-check.mjs and its ledger (scripts/lib/tested-trees.mjs): a clean tree that passed is not run again,
// a dirty or different tree runs as before, a newer red vetoes reuse, and a release-only diff from a passed base is read
// as tested.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run, tempDir } from './helpers.mjs';

const SCRIPT = 'scripts/done-check.mjs';
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1' } }).trim();

// A repo whose check appends one line to <home>/runs per run, exits as <home>/exit says (0 when missing), and may
// write a file into the repo when <home>/touch exists.
function setup() {
  const home = tempDir('onscope-donecheck-');
  const repo = join(home, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 't'); git(repo, 'config', 'user.email', 't@example.com'); git(repo, 'config', 'commit.gpgsign', 'false');
  const files = {
    'package.json': JSON.stringify({ name: 'app', version: '1.0.0', devDependencies: { a: '1.0.0' } }, null, 2) + '\n',
    'package-lock.json': JSON.stringify({ name: 'app', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'app', version: '1.0.0' } } }, null, 2) + '\n',
    'plugins/p/plugin.json': JSON.stringify({ name: 'p', version: '0.2.0' }, null, 2) + '\n',
    'rules.md': '# Rules (app, 1.0.0)\n\nbody\n',
    'src.mjs': 'export const x = 1;\n',
    'catalog.json': '{"version": 1, "items": []}\n',
  };
  for (const [p, c] of Object.entries(files)) write(repo, p, c);
  commit(repo, 'first');
  const check = `const fs=require('fs');fs.appendFileSync(${JSON.stringify(join(home, 'runs'))},(process.env.GIT_DIR||'-')+'\\n');` +
    `if(fs.existsSync(${JSON.stringify(join(home, 'touch'))}))fs.writeFileSync('made.txt','x');` +
    `process.exit(fs.existsSync(${JSON.stringify(join(home, 'exit'))})?+fs.readFileSync(${JSON.stringify(join(home, 'exit'))},'utf8'):0)`;
  const cmd = [process.execPath, '-e', check];
  const dc = (args = [], { cwd = repo, env = {} } = {}) => run(SCRIPT, { args: [...args, '--', ...cmd], env: { HOME: home, ...env }, cwd });
  const runs = () => (existsSync(join(home, 'runs')) ? readFileSync(join(home, 'runs'), 'utf8').split('\n').filter(Boolean).length : 0);
  const ledger = () => join(repo, '.git', 'onscope-tested-trees');
  return { home, repo, dc, runs, ledger, command: cmd.join(' ') };
}
function write(repo, p, c) {
  mkdirSync(join(repo, p, '..'), { recursive: true });
  writeFileSync(join(repo, p), c);
}
function commit(repo, m) {
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', m);
  return git(repo, 'rev-parse', 'HEAD');
}

test('a clean tree that passed is recorded and not run again; another tree runs', () => {
  const s = setup();
  let r = s.dc();
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /exit 0 recorded for tree/);
  const rec = JSON.parse(readFileSync(s.ledger(), 'utf8').trim());
  assert.deepEqual(Object.keys(rec).sort(), ['command', 'exit', 'head', 'time', 'tree']);
  assert.equal(rec.tree, git(s.repo, 'rev-parse', 'HEAD^{tree}'));
  assert.equal(rec.command, s.command);
  r = s.dc();
  assert.equal(r.code, 0);
  assert.match(r.stdout, /not run again/);
  assert.equal(s.runs(), 1);
  // A new commit with the same tree (a reworded squash) is still tested; a changed tree is not.
  git(s.repo, 'commit', '-q', '--amend', '-m', 'reworded');
  assert.match(s.dc().stdout, /not run again/);
  write(s.repo, 'src.mjs', 'export const x = 2;\n'); commit(s.repo, 'change');
  assert.match(s.dc().stdout, /recorded/);
  assert.equal(s.runs(), 2);
});

test('a dirty worktree runs every time and records nothing', () => {
  const s = setup();
  writeFileSync(join(s.repo, 'new.txt'), 'untracked'); // an untracked file
  let r = s.dc();
  assert.equal(r.code, 0);
  assert.match(r.stdout, /not recorded/);
  rmSync(join(s.repo, 'new.txt'));
  write(s.repo, 'src.mjs', 'export const x = 3;\n'); // a tracked change, unstaged
  assert.match(s.dc().stdout, /not recorded/);
  git(s.repo, 'add', 'src.mjs'); // staged only
  assert.match(s.dc().stdout, /not recorded/);
  assert.equal(s.runs(), 3);
  assert.equal(existsSync(s.ledger()), false);
});

test('a run that changes the worktree records nothing', () => {
  const s = setup();
  writeFileSync(join(s.home, 'touch'), '');
  const r = s.dc();
  assert.match(r.stdout, /changed during the run/);
  assert.equal(existsSync(s.ledger()), false);
});

test('a failed run exits as the check, is recorded, and runs again; a newer red vetoes an older pass', () => {
  const s = setup();
  writeFileSync(join(s.home, 'exit'), '3');
  let r = s.dc();
  assert.equal(r.code, 3);
  assert.match(r.stdout, /exit 3 recorded/);
  const head = git(s.repo, 'rev-parse', 'HEAD');
  assert.equal(s.dc(['--tested', head]).code, 1);
  writeFileSync(join(s.home, 'exit'), '0');
  assert.equal(s.dc().code, 0);
  assert.equal(s.runs(), 2, 'a red record is no reason to skip');
  assert.match(s.dc(['--tested', head]).stdout, /passed on tree/);
  // The same tree went red after its pass (a flaky test caught later): reuse stops.
  const tree = git(s.repo, 'rev-parse', 'HEAD^{tree}');
  appendFileSync(s.ledger(), JSON.stringify({ command: s.command, exit: 1, tree, head, time: new Date().toISOString() }) + '\n');
  r = s.dc(['--tested', head]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /newest .* on tree \w+ failed/);
  assert.match(s.dc().stdout, /recorded/);
  assert.equal(s.runs(), 3);
});

test('another command, an old bare-hash line or a broken line proves nothing', () => {
  const s = setup();
  const head = git(s.repo, 'rev-parse', 'HEAD'), tree = git(s.repo, 'rev-parse', 'HEAD^{tree}');
  writeFileSync(s.ledger(), `${tree}\n{not json\n${JSON.stringify({ command: 'npm run lint', exit: 0, tree, head, time: 't' })}\n`);
  const r = s.dc(['--tested', head]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /no passing .* for tree/);
});

test('a worker worktree writes the ledger the main clone reads; git variables never reach the check', () => {
  const s = setup();
  const wt = join(s.home, 'wt');
  git(s.repo, 'worktree', 'add', '-q', '-b', 'fix/x', wt);
  write(wt, 'src.mjs', 'export const x = 9;\n');
  const head = commit(wt, 'worker change');
  const other = join(s.home, 'other.git');
  const r = s.dc([], { cwd: wt, env: { GIT_DIR: other, GIT_WORK_TREE: s.home } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readFileSync(join(s.home, 'runs'), 'utf8'), '-\n', 'GIT_DIR stripped from the check');
  assert.equal(existsSync(other), false);
  const m = s.dc(['-C', s.repo, '--tested', head], { cwd: s.home });
  assert.equal(m.code, 0, m.stdout);
  assert.match(m.stdout, /passed on tree/);
  assert.equal(s.dc(['-C', s.repo, '--tested', 'main'], { cwd: s.home }).code, 1);
});

// A release on a passed main: version fields and release notes only.
function release(s, edit) {
  const base = git(s.repo, 'rev-parse', 'HEAD');
  assert.equal(s.dc().code, 0); // main passed
  git(s.repo, 'switch', '-q', '-c', `release-${Math.random().toString(16).slice(2)}`);
  const bump = (p) => write(s.repo, p, readFileSync(join(s.repo, p), 'utf8').replaceAll('1.0.0"', '1.1.0"').replace('(app, 1.0.0)', '(app, 1.1.0)'));
  for (const p of ['package-lock.json', 'rules.md']) bump(p);
  const pkg = JSON.parse(readFileSync(join(s.repo, 'package.json'), 'utf8'));
  write(s.repo, 'package.json', JSON.stringify({ ...pkg, version: '1.1.0' }, null, 2) + '\n');
  write(s.repo, 'plugins/p/plugin.json', JSON.stringify({ name: 'p', version: '0.2.1' }, null, 2) + '\n');
  write(s.repo, 'docs/release-notes-1.1.0.md', '# 1.1.0\n');
  edit?.(s.repo);
  return { base, head: commit(s.repo, 'release') };
}

test('a release-only diff from a passed base is read as tested', () => {
  const s = setup();
  const { base, head } = release(s);
  const r = s.dc(['--tested', head, '--base', base]);
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /only in version fields and release notes/);
  assert.equal(s.dc(['--tested', head]).code, 1, 'without --base it is no pass');
});

test('a release diff with anything more, or a base that did not pass, runs', () => {
  const cases = {
    'a dependency change': (d) => write(d, 'package.json', JSON.stringify({ name: 'app', version: '1.1.0', devDependencies: { a: '2.0.0' } }, null, 2) + '\n'),
    'another line in a versioned text file': (d) => write(d, 'rules.md', '# Rules (app, 1.1.0)\n\nnew body\n'),
    'a code change': (d) => write(d, 'src.mjs', 'export const x = 5;\n'),
    'a new file outside the notes': (d) => write(d, 'docs/other.md', 'x\n'),
    'a deleted file': (d) => rmSync(join(d, 'src.mjs')),
    'notes in another folder': (d) => write(d, 'release-notes-1.1.0.md', 'x\n'),
    'a mode change': (d) => chmodSync(join(d, 'src.mjs'), 0o755),
    'a trailing-whitespace change': (d) => write(d, 'src.mjs', 'export const x = 1;\n\n  \n'),
    'a schema version in a data file': (d) => write(d, 'catalog.json', '{"version": 2, "items": []}\n'),
  };
  for (const [name, edit] of Object.entries(cases)) {
    const s = setup();
    const { base, head } = release(s, edit);
    const r = s.dc(['--tested', head, '--base', base]);
    assert.equal(r.code, 1, `${name}: ${r.stdout}`);
    assert.match(r.stdout, /nor a release-only diff/, `${name}: a clean answer, no crash: ${r.stderr}`);
  }
  const s = setup();
  writeFileSync(join(s.home, 'exit'), '1');
  const { base, head } = (() => {
    const b = git(s.repo, 'rev-parse', 'HEAD');
    s.dc(); // main failed
    write(s.repo, 'docs/release-notes-1.1.0.md', '# 1.1.0\n');
    return { base: b, head: commit(s.repo, 'notes') };
  })();
  assert.equal(s.dc(['--tested', head, '--base', base]).code, 1, 'a red base covers nothing');
});

test('usage errors exit 2', () => {
  const s = setup();
  assert.equal(s.dc(['--base', 'main']).code, 2);
  assert.equal(s.dc(['--tested', 'nope']).code, 2);
  assert.equal(s.dc(['--bogus', 'x']).code, 2);
  assert.equal(run(SCRIPT, { args: ['--'], env: { HOME: s.home }, cwd: s.repo }).code, 2);
});

test('a hidden change still counts as dirty: untracked files hidden by config, a dirty submodule under diff.ignoreSubmodules', () => {
  const s = setup();
  git(s.repo, 'config', 'status.showUntrackedFiles', 'no');
  writeFileSync(join(s.repo, 'new.txt'), 'untracked');
  assert.match(s.dc().stdout, /not recorded/);
  rmSync(join(s.repo, 'new.txt'));
  const sub = join(s.home, 'sub');
  mkdirSync(sub);
  git(sub, 'init', '-q', '-b', 'main');
  git(sub, 'config', 'user.name', 't'); git(sub, 'config', 'user.email', 't@example.com'); git(sub, 'config', 'commit.gpgsign', 'false');
  write(sub, 'a.txt', 'a\n'); commit(sub, 'sub');
  git(s.repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sub');
  commit(s.repo, 'add sub');
  git(s.repo, 'config', 'diff.ignoreSubmodules', 'all');
  writeFileSync(join(s.repo, 'sub', 'a.txt'), 'edited\n');
  assert.match(s.dc().stdout, /not recorded/);
  assert.equal(existsSync(s.ledger()), false);
});

test('a stopped check is not recorded', () => {
  const s = setup();
  const r = run(SCRIPT, { args: ['--', process.execPath, '-e', "process.kill(process.pid, 'SIGTERM')"], env: { HOME: s.home }, cwd: s.repo });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /stopped by SIGTERM; not recorded/);
  assert.equal(existsSync(s.ledger()), false);
});

test('a text lockfile whose dependency moves from the old version to the new one is no version bump', () => {
  const s = setup();
  write(s.repo, 'yarn.lock', 'dep@^1:\n  version "1.0.0"\n');
  commit(s.repo, 'lock');
  const { base, head } = release(s, (d) => write(d, 'yarn.lock', 'dep@^1:\n  version "1.1.0"\n'));
  assert.equal(s.dc(['--tested', head, '--base', base]).code, 1);
});

test('a torn last line does not swallow the next record', () => {
  const s = setup();
  writeFileSync(s.ledger(), '{"command":"npm test","exit":0,"tr'); // a crash mid-append
  assert.match(s.dc().stdout, /recorded/);
  assert.match(s.dc(['--tested', 'HEAD']).stdout, /passed on tree/);
});

test('a file git status is told to skip (assume-unchanged, skip-worktree) makes the worktree dirty', () => {
  for (const flag of ['--assume-unchanged', '--skip-worktree']) {
    const s = setup();
    git(s.repo, 'update-index', flag, 'src.mjs');
    write(s.repo, 'src.mjs', 'export const x = 9;\n'); // an edit git status does not show
    assert.match(s.dc().stdout, /uncommitted or untracked files; .* not recorded/, flag);
    assert.equal(existsSync(s.ledger()), false, flag);
  }
});

test('a check in a subfolder is not the same check at the top', () => {
  const s = setup();
  write(s.repo, 'sub/.keep', ''); commit(s.repo, 'sub');
  assert.match(s.dc(['-C', 'sub']).stdout, /recorded/);
  assert.equal(s.dc(['--tested', 'HEAD']).code, 1, 'the top-level check never ran');
  assert.equal(s.dc(['-C', 'sub', '--tested', 'HEAD']).code, 0);
});

test('the check keeps GIT_ variables that do not locate a repo', () => {
  const s = setup();
  const out = join(s.home, 'ssh');
  const r = run(SCRIPT, { args: ['--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(out)}, String(process.env.GIT_SSH_COMMAND))`], env: { HOME: s.home, GIT_SSH_COMMAND: 'ssh -o BatchMode=yes', GIT_DIR: '/nowhere' }, cwd: s.repo });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(readFileSync(out, 'utf8'), 'ssh -o BatchMode=yes');
});

test('a release with a big JSON file, or a version swapped in code, answers cleanly', () => {
  const big = setup();
  write(big.repo, 'big.json', JSON.stringify({ version: '1.0.0', pad: 'x'.repeat(2 * 1024 * 1024) }) + '\n'); commit(big.repo, 'big');
  let { base, head } = release(big, (d) => write(d, 'big.json', JSON.stringify({ version: '1.1.0', pad: 'x'.repeat(2 * 1024 * 1024) }) + '\n'));
  let r = big.dc(['--tested', head, '--base', base]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const code = setup();
  write(code.repo, 'src.mjs', "export const MIN = '1.0.0';\n"); commit(code.repo, 'min');
  ({ base, head } = release(code, (d) => write(d, 'src.mjs', "export const MIN = '1.1.0';\n")));
  r = code.dc(['--tested', head, '--base', base]);
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stdout, /nor a release-only diff/);
});
