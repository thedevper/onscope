// #641: scripts/done-check.mjs and its ledger (scripts/lib/tested-trees.mjs): a clean tree that passed is not run again,
// a dirty or different tree runs as before, a newer red vetoes reuse, and a release-only diff from a passed base is read
// as tested.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { alive } from '../scripts/lib/sessions.mjs';
import { verdict } from '../skills/review/scripts/checks-head.mjs';
import { ROOT, endChild, run, tempDir } from './helpers.mjs';
import { claudeTypes } from './lib/claude-types.mjs';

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
  // #915 5: the check waits for its own signal to end it; ending first would be a plain exit 0
  const r = run(SCRIPT, { args: ['--', process.execPath, '-e', "process.kill(process.pid, 'SIGTERM'); setTimeout(() => {}, 60000)"], env: { HOME: s.home }, cwd: s.repo });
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

test('a check that leaves a process running ends at its own exit, not when that process lets go of the pipes', () => {
  const s = setup();
  const t = Date.now();
  // the left process holds stdout for 20 s; done-check used to wait for it (resolving on 'close')
  const r = run(SCRIPT, { args: ['--', 'sh', '-c', 'sleep 20 & echo started'], env: { HOME: s.home }, cwd: s.repo });
  assert.ok(Date.now() - t < 10000, `returned after ${Date.now() - t} ms`);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /started\ndone-check: .* exit 0 recorded for tree/);
});

test('a multi-line check command prints as one bullet line in the Checks block', () => {
  const s = setup();
  assert.equal(run(SCRIPT, { args: ['--', 'sh', '-c', 'true\n  true'], env: { HOME: s.home }, cwd: s.repo }).code, 0);
  const out = run('skills/master/scripts/worker.mjs', { args: ['--checks'], env: { HOME: s.home }, cwd: s.repo }).stdout;
  assert.match(out, /^- `sh -c true true` exit 0/m);
});

test('#1308: the Checks block holds no home path, and the ledger, --tested and checks-head.mjs read as before', () => {
  const s = setup();
  const config = join(tempDir('onscope-config-'), 'my config');
  const slug = s.home.replace(/[^A-Za-z0-9]/g, '-');
  const args = [
    [join(s.home, '.claude/plugins/cache/m/onscope/0.4.38/scripts/lib/heavy-slot.mjs'), '<plugin>/scripts/lib/heavy-slot.mjs'],
    [join(config, 'plugins/cache/m/dev/1.0.0/x.mjs'), '<plugin>/x.mjs'],
    [`--out=${join(s.home, 'out.txt')}`, '--out=~/out.txt'],
    [`file://${realpathSync(s.home)}/a.mjs`, 'file://~/a.mjs'],
    [s.home, '~'],
    [`${s.home}er/x`, `${s.home}er/x`], // another folder whose name starts the same
    ['/Users/someone/x', '~/x'], // another account's, whatever HOME is
    ['/home/someone/x', '~/x'],
    [`/tmp/${slug}-repo/x`, '/tmp/~-repo/x'], // Claude Code's folder name for it
    ['src/home/page.mjs', 'src/home/page.mjs'],
    ['src/users/list.mjs', 'src/users/list.mjs'],
  ];
  const cmd = ['--', 'true', ...args.map(([a]) => a)];
  const env = { HOME: s.home, CLAUDE_CONFIG_DIR: config };
  assert.equal(run(SCRIPT, { args: cmd, env, cwd: s.repo }).code, 0);
  write(s.repo, 'src.mjs', 'export const x = 2;\n');
  assert.equal(run(SCRIPT, { args: ['--mutant', `reads ${s.home}/x`, ...cmd], env, cwd: s.repo }).code, 0);
  git(s.repo, 'checkout', '--', 'src.mjs');
  const out = run('skills/master/scripts/worker.mjs', { args: ['--checks'], env, cwd: s.repo }).stdout;
  assert.ok(out.includes(`- \`true ${args.map(([, b]) => b).join(' ')}\` exit 0`), out);
  assert.match(out, /1 survived: reads ~\/x\./);
  assert.equal(JSON.parse(readFileSync(s.ledger(), 'utf8')).command, cmd.slice(1).join(' '), 'the ledger keeps the command as run');
  assert.equal(run(SCRIPT, { args: ['--tested', 'HEAD', ...cmd], env, cwd: s.repo }).code, 0);
  assert.match(verdict(out, git(s.repo, 'rev-parse', 'HEAD')), /names the PR head [0-9a-f]{7}$/);
});

test('#1308: a home path in any place or spelling is taken out, whatever HOME is', () => {
  const s = setup();
  const config = join(tempDir('onscope-config-'), 'config');
  mkdirSync(join(s.home, 'real-config'));
  symlinkSync(join(s.home, 'real-config'), config);
  const cases = [
    ['-I/Users/someone/inc', '-I~/inc'],
    ['-L/home/someone/lib', '-L~/lib'],
    ['-isystem/home/someone/inc', '-isystem~/inc'],
    ['/mnt/c/Users/someone/x', '/mnt/c/~/x'],
    ['/System/Volumes/Data/Users/someone/x', '/System/Volumes/Data/~/x'],
    ['file://localhost/Users/someone/x', 'file://localhost/~/x'],
    ['file:///Users/someone/x', 'file://~/x'],
    ['/users/Someone/x', '~/x'], // macOS reads it in any case
    ['/Users/demo user/x', '~/x'],
    ['/Users/demo\\ user/x', '~/x'],
    ['"/Users/demo user"', '"~"'],
    ["/Users/demo'user/x", '~/x'],
    ["'/Users/demo'\\''user/x'", "'~/x'"],
    ['C:\\Users\\someone\\x', '~\\x'],
    ['C:\\Users\\demo user\\x', '~\\x'],
    ['C:/Users/someone/x', '~/x'],
    ['/tmp/-Users-someone-work/x', '/tmp/~/x'],
    ['/tmp/-home-someone-work/x', '/tmp/~/x'],
    ['/tmp/C--Users-someone-work/x', '/tmp/~/x'],
    ['/Users/someone && node a/b', '~ && node a/b'],
    ['"/Users/someone" "a/b"', '"~" "a/b"'],
    // No home folder: a repo's own.
    ['src/users/list.mjs', 'src/users/list.mjs'],
    ['./home/page.mjs', './home/page.mjs'],
    ['--home-dir x/y', '--home-dir x/y'],
    // A home that is one plain top folder: only at the start of a path.
    ['src/app/page.test.mjs', 'src/app/page.test.mjs', '/app'],
    ['/app/x', '~/x', '/app'],
    ['-I/root/inc', '-I~/inc', '/root'],
    ['src/root/x', 'src/root/x', '/root'],
    ['/tmp/x', '/tmp/x', '/'],
    ['/', '/', '/'], // the root itself is no home to take out
    // An installed plugin, by the folder's real path too.
    [join(realpathSync(config), 'plugins/cache/m/dev/1.0.0/scripts/home/x.mjs'), '<plugin>/scripts/home/x.mjs', '/nowhere/else'],
  ].map(([arg, want, HOME = s.home]) => ({ arg, want, HOME }));
  // One run holds every case, and the block is printed once per HOME.
  const env = { CLAUDE_CONFIG_DIR: config };
  assert.equal(run(SCRIPT, { args: ['--', 'true', ...cases.flatMap((c) => [c.arg, '@@'])], env: { ...env, HOME: s.home }, cwd: s.repo }).code, 0);
  const wrong = [];
  for (const HOME of new Set(cases.map((c) => c.HOME))) {
    const out = run('skills/master/scripts/worker.mjs', { args: ['--checks'], env: { ...env, HOME }, cwd: s.repo }).stdout;
    const got = /^- `true (.*) @@` exit 0/m.exec(out)?.[1].split(' @@ ') ?? [];
    assert.equal(got.length, cases.length, out);
    cases.forEach((c, i) => { if (c.HOME === HOME && got[i] !== c.want) wrong.push(`${c.arg} (HOME ${HOME}): ${got[i]}, want ${c.want}`); });
  }
  assert.deepEqual(wrong, []);
});

test('a skip-worktree file outside the subfolder a check runs in still makes the worktree dirty', () => {
  const s = setup();
  write(s.repo, 'sub/.keep', ''); commit(s.repo, 'sub');
  git(s.repo, 'update-index', '--skip-worktree', 'src.mjs');
  write(s.repo, 'src.mjs', 'export const x = 9;\n'); // an edit git status does not show, above sub/
  assert.match(s.dc(['-C', 'sub']).stdout, /uncommitted or untracked files; .* not recorded/);
  assert.equal(existsSync(s.ledger()), false);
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

// #759: each guard the ledger and done-check hold, by a case only it decides.
test('#759: a mode change, trailing lines or a body line in a versioned file, notes changed, an added changelog are no release', () => {
  const cases = {
    'a mode change on a version-bumped Markdown file': (d) => chmodSync(join(d, 'rules.md'), 0o755),
    'a mode change on a version-bumped JSON file': (d) => chmodSync(join(d, 'package.json'), 0o755),
    'blank lines added after a bumped header': (d) => write(d, 'rules.md', '# Rules (app, 1.1.0)\n\nbody 1.0.0\n\n\n'),
    'the version swapped in a body line': (d) => write(d, 'rules.md', '# Rules (app, 1.1.0)\n\nbody 1.1.0\n'),
    'a header bumped to another version than package.json': (d) => write(d, 'rules.md', '# Rules (app, 1.2.0)\n\nbody 1.0.0\n'),
    'a versioned header in a doc with package.json left as it was': (d) => { for (const p of ['package.json', 'package-lock.json']) git(d, 'checkout', 'HEAD', '--', p); },
    'existing release notes changed': (d) => write(d, 'docs/release-notes-1.0.0.md', '# 1.0.0, rewritten\n'),
    'a changelog added': (d) => write(d, 'CHANGELOG.md', '# 1.1.0\n'),
    'a plugin version removed': (d) => write(d, 'plugins/p/plugin.json', JSON.stringify({ name: 'p' }, null, 2) + '\n'),
    'a plugin version made into a word': (d) => write(d, 'plugins/p/plugin.json', JSON.stringify({ name: 'p', version: 'V' }, null, 2) + '\n'),
  };
  for (const [name, edit] of Object.entries(cases)) {
    const s = setup();
    write(s.repo, 'rules.md', '# Rules (app, 1.0.0)\n\nbody 1.0.0\n');
    write(s.repo, 'docs/release-notes-1.0.0.md', '# 1.0.0\n');
    commit(s.repo, 'notes and a versioned body line');
    const { base, head } = release(s, edit);
    const r = s.dc(['--tested', head, '--base', base]);
    assert.equal(r.code, 1, `${name}: ${r.stdout}`);
    assert.match(r.stdout, /nor a release-only diff/, `${name}: ${r.stderr}`);
  }
});

test('#759: a changed changelog and a marketplace plugin version are part of a release', () => {
  const s = setup();
  write(s.repo, 'CHANGELOG.md', '# 1.0.0\n');
  write(s.repo, 'Manifest.JSON', JSON.stringify({ version: '1.0.0' }) + '\n');
  write(s.repo, 'marketplace.json', JSON.stringify({ name: 'm', plugins: [{ name: 'app', version: '1.0.0', source: './' }] }, null, 2) + '\n');
  commit(s.repo, 'changelog and marketplace');
  const { base, head } = release(s, (d) => {
    write(d, 'CHANGELOG.md', '# 1.1.0\n\n# 1.0.0\n');
    write(d, 'Manifest.JSON', JSON.stringify({ version: '1.1.0' }) + '\n');
    write(d, 'marketplace.json', JSON.stringify({ name: 'm', plugins: [{ name: 'app', version: '1.1.0', source: './' }] }, null, 2) + '\n');
  });
  const r = s.dc(['--tested', head, '--base', base]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /only in version fields and release notes/);
});

test('#759: a record with no integer exit neither passes nor vetoes; one with a short tree proves nothing', () => {
  const s = setup();
  const head = git(s.repo, 'rev-parse', 'HEAD'), tree = git(s.repo, 'rev-parse', 'HEAD^{tree}');
  const line = (r) => JSON.stringify({ command: s.command, head, time: 't', ...r }) + '\n';
  writeFileSync(s.ledger(), line({ exit: '0', tree }) + line({ exit: 0, tree: tree.slice(0, 7) }));
  let r = s.dc(['--tested', head]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /no passing/);
  writeFileSync(s.ledger(), line({ exit: 0, tree }) + line({ exit: '1', tree }));
  r = s.dc(['--tested', head]);
  assert.equal(r.code, 0, r.stdout);
});

test('#759: a revision starting with -, and a repeated option, are usage errors that say so', () => {
  const s = setup();
  for (const args of [['--tested', '--all'], ['--tested', 'HEAD', '--base', '-x']]) {
    const r = s.dc(args);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.stderr, /cannot start with -/, args.join(' '));
  }
  const r = s.dc(['-C', '.', '-C', '.']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /repeated/);
  assert.equal(s.runs(), 0);
});

test('#759: a check that commits during its run is not recorded for either tree', () => {
  const s = setup();
  const r = run(SCRIPT, { args: ['--', 'sh', '-c', 'echo y > src.mjs && git add src.mjs && git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -q -m during'], env: { HOME: s.home, GIT_CONFIG_NOSYSTEM: '1' }, cwd: s.repo });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /changed during the run/);
  assert.equal(existsSync(s.ledger()), false);
});

test('#759: a check that cannot start is a failure, not recorded', () => {
  const s = setup();
  const r = run(SCRIPT, { args: ['--', 'onscope-no-such-program'], env: { HOME: s.home }, cwd: s.repo });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /could not run onscope-no-such-program .*; not recorded/);
  assert.equal(existsSync(s.ledger()), false);
});

test('#759: an unreadable ledger is named, read as no record, and the run exits as its check', () => {
  const s = setup();
  mkdirSync(s.ledger()); // a folder where the ledger file should be
  let r = s.dc(['--tested', 'HEAD']);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /cannot read the ledger \(EISDIR\)/);
  writeFileSync(join(s.home, 'exit'), '4');
  r = s.dc();
  assert.equal(r.code, 4, r.stderr);
  assert.match(r.stdout, /cannot write the ledger .* exit 4 not recorded/);
  assert.equal(s.runs(), 1);
});

// #821: the check's own totals go into its record, and worker.mjs --checks prints them with the mutants.
const totals = (pass, fail) => `ℹ tests ${pass + fail}\nℹ suites 0\nℹ pass ${pass}\nℹ fail ${fail}\nℹ cancelled 0\nℹ skipped 1\nℹ todo 0\n`;
test('#821: node --test totals are summed into the record; output with none records none', () => {
  const s = setup();
  // two summaries, as npm test's two node --test steps print, the ℹ split across two writes
  // indented: a test's own output, not a summary; the last summary ends with no newline
  const out = totals(3, 0) + 'between\n  ℹ pass 100\n  # tests 1\n' + totals(5, 1).replace(/ℹ todo 0\n$/, '').trimEnd();
  const cut = Buffer.from(out).indexOf(Buffer.from('ℹ pass 5')) + 1;
  const js = `const b=Buffer.from(${JSON.stringify(out)});process.stdout.write(b.subarray(0,${cut}));setTimeout(()=>process.stdout.write(b.subarray(${cut})),50)`;
  const r = run(SCRIPT, { args: ['--', process.execPath, '-e', js], env: { HOME: s.home }, cwd: s.repo });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.startsWith(out), 'the output is passed through whole, before the done-check line');
  const rec = JSON.parse(readFileSync(s.ledger(), 'utf8').trim());
  assert.deepEqual([rec.pass, rec.fail, rec.cancelled, rec.skipped, rec.todo, rec.summaries], [8, 1, 0, 2, 0, 2]);
  write(s.repo, 'src.mjs', 'export const x = 7;\n'); commit(s.repo, 'next');
  s.dc();
  const last = JSON.parse(readFileSync(s.ledger(), 'utf8').trim().split('\n').at(-1));
  assert.equal('pass' in last, false);
});

test('#821: --mutant records each mutant on the head tree; worker.mjs --checks prints the block from the saved runs', () => {
  const s = setup();
  const checks = () => run('skills/master/scripts/worker.mjs', { args: ['--checks'], env: { HOME: s.home }, cwd: s.repo });
  assert.match(checks().stdout, /No check recorded on this tree/);
  const js = `process.stdout.write(${JSON.stringify(totals(12, 0))});process.exit(require('fs').readFileSync('src.mjs','utf8').includes('2')?1:0)`;
  const cmd = ['--', process.execPath, '-e', js];
  const dc = (args) => run(SCRIPT, { args: [...args, ...cmd], env: { HOME: s.home }, cwd: s.repo });
  write(s.repo, 'src.mjs', 'export const x = 2;\n');
  let r = dc(['--mutant', 'no baseline']);
  assert.equal(r.code, 2, 'no passing run of the command on the head yet');
  assert.match(r.stderr, /needs a passing .* recorded on HEAD's tree/);
  git(s.repo, 'checkout', '--', 'src.mjs');
  assert.equal(dc([]).code, 0);
  write(s.repo, 'src.mjs', 'export const x = 2;\n');
  writeFileSync(join(s.repo, 'new.test.mjs'), 'an uncommitted test');
  r = dc(['--mutant', 'with an untracked test']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /no untracked file/);
  rmSync(join(s.repo, 'new.test.mjs'));
  git(s.repo, 'checkout', '--', 'src.mjs');
  write(s.repo, 'src.mjs', 'export const x = 2;\n');
  git(s.repo, 'add', 'src.mjs');
  write(s.repo, 'src.mjs', 'export const x = 1;\n'); // staged, then undone in the files: no mutant runs
  r = dc(['--mutant', 'staged only']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /needs the mutant as an uncommitted change/);
  git(s.repo, 'reset', '-q');
  git(s.repo, 'update-index', '--skip-worktree', 'rules.md');
  write(s.repo, 'src.mjs', 'export const x = 2;\n');
  r = dc(['--mutant', 'beside a skipped file']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /no assume-unchanged or skip-worktree file/);
  assert.match(checks().stdout, /uncommitted or untracked files: what follows covers the committed head only/);
  git(s.repo, 'update-index', '--no-skip-worktree', 'rules.md');
  git(s.repo, 'checkout', '--', 'src.mjs');
  r = dc(['--mutant', 'clean']);
  assert.equal(r.code, 2, 'a clean worktree has no mutant');
  assert.match(r.stderr, /needs the mutant as an uncommitted change/);
  assert.equal(dc(['--mutant', 'x', '--tested', 'HEAD']).code, 2);
  write(s.repo, 'src.mjs', 'export const x = 2;\n');
  r = dc(['--mutant', 'x becomes 2']);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /mutant "x becomes 2" killed/);
  write(s.repo, 'src.mjs', 'export const x = 3;\n');
  assert.match(dc(['--mutant', 'x becomes 3']).stdout, /survived/);
  // a check that leaves an untracked file behind changed what the next run reads: not recorded
  git(s.repo, 'checkout', '--', 'src.mjs');
  const leaving = ['--', process.execPath, '-e', `if(require('fs').readFileSync('src.mjs','utf8').includes('5'))require('fs').writeFileSync('left.txt','x');${js}`];
  assert.equal(run(SCRIPT, { args: leaving, env: { HOME: s.home }, cwd: s.repo }).code, 0); // its baseline
  write(s.repo, 'src.mjs', 'export const x = 5;\n');
  const leaves = run(SCRIPT, { args: ['--mutant', 'leaves a file', ...leaving], env: { HOME: s.home }, cwd: s.repo });
  assert.match(leaves.stdout, /changed during the run; mutant not recorded/);
  rmSync(join(s.repo, 'left.txt'));
  git(s.repo, 'checkout', '--', 'src.mjs');
  // a check that edits a tracked file changed the mutant itself: not recorded
  const editing = ['--', process.execPath, '-e', `if(require('fs').readFileSync('src.mjs','utf8').includes('6'))require('fs').writeFileSync('src.mjs','export const x = 66;\\n');${js}`];
  assert.equal(run(SCRIPT, { args: editing, env: { HOME: s.home }, cwd: s.repo }).code, 0); // its baseline
  write(s.repo, 'src.mjs', 'export const x = 6;\n');
  assert.match(run(SCRIPT, { args: ['--mutant', 'edits itself', ...editing], env: { HOME: s.home }, cwd: s.repo }).stdout, /changed during the run; mutant not recorded/);
  git(s.repo, 'checkout', '--', 'src.mjs');
  const head = git(s.repo, 'rev-parse', 'HEAD'), tree = git(s.repo, 'rev-parse', 'HEAD^{tree}');
  r = checks();
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^### Checks\\nHead \`${head.slice(0, 7)}\` \\(tree \`${tree.slice(0, 7)}\`\\)`));
  assert.match(r.stdout, /exit 0: 12 pass, 0 fail, 1 skipped/);
  assert.match(r.stdout, /Mutation probe: 2 mutants, 1 killed, 1 survived: x becomes 3\./);
  assert.doesNotMatch(r.stdout, /uncommitted/);
  // a new head has none of the old head's runs
  write(s.repo, 'src.mjs', 'export const x = 4;\n'); commit(s.repo, 'next');
  r = checks();
  assert.match(r.stdout, /No check recorded on this tree/);
  assert.doesNotMatch(r.stdout, /Mutation probe/);
});

test('#821: a reader that leaves early (| head) does not stop the run or its record; a probe file it cannot write is named', () => {
  const s = setup();
  const js = "for(let i=0;i<20000;i++)process.stdout.write('line '+i+'\\n')";
  const r = execFileSync('sh', ['-c', `"$0" "$1" -- "$0" -e "$2" | head -1`, process.execPath, join(process.cwd(), SCRIPT), js], { cwd: s.repo, env: { PATH: process.env.PATH, HOME: s.home }, encoding: 'utf8' });
  assert.equal(r, 'line 0\n');
  assert.equal(JSON.parse(readFileSync(s.ledger(), 'utf8').trim()).exit, 0, 'recorded after the reader left');
  // a slow reader still gets every line before done-check exits: a pipe write on macOS is async, and an exit
  // without the drain cut this to about a third (reproduced)
  write(s.repo, 'src.mjs', 'export const x = 8;\n'); commit(s.repo, 'a tree with no record');
  // the reader reads nothing until done-check has exited (the file "ended" in the temp HOME), or 6 s pass: a done-check that drains
  // waits for it, one that does not exits first and loses what it had not written
  const slow = execFileSync('sh', ['-c', `{ "$0" "$1" -- "$0" -e "$2"; : > "$3"; } | { i=0; while [ ! -e "$3" ] && [ $i -lt 60 ]; do sleep 0.1; i=$((i+1)); done; wc -l; }`, process.execPath, join(process.cwd(), SCRIPT), js, join(s.home, 'ended')], { cwd: s.repo, env: { PATH: process.env.PATH, HOME: s.home }, encoding: 'utf8' });
  assert.equal(Number(slow.trim()), 20001, 'every line and the done-check line');
  mkdirSync(join(s.repo, '.git', 'onscope-mutation-probe'));
  assert.equal(s.dc().code, 0); // the baseline: the same check passed on the head
  write(s.repo, 'src.mjs', 'export const x = 2;\n');
  const m = s.dc(['--mutant', 'x is 2']);
  assert.equal(m.code, 0);
  assert.match(m.stdout, /mutant "x is 2" survived .*; cannot write the probe file \(EISDIR\), not recorded/);
});

// #898: the --mutant branches #877's mutation probe left without a test of their own.
test('#898: a mutant whose check is stopped by a signal, times out or cannot start counts neither killed nor survived', () => {
  const s = setup();
  // the check: exits as src.mjs's x says (a signal for 2, timeout(1)'s 124 for 3, 128+SIGKILL for 4, a plain 1 for 5,
  // 128 and 160 for 7 and 8, 128+SIGTERM for 9, 128+SIGINT for 10). #915 5: after its own SIGTERM it waits for the
  // signal to end it, never exiting first (the signal may land after process.kill returns); a minute on, exit 0
  // would show as a survivor.
  const chk = join(s.home, 'chk.cjs');
  writeFileSync(chk, "#!/usr/bin/env node\nconst x = +require('fs').readFileSync('src.mjs','utf8').match(/\\d+/)[0];\nif (x === 2) { process.kill(process.pid, 'SIGTERM'); setTimeout(() => process.exit(0), 60000); }\nelse process.exit({ 3: 124, 4: 137, 5: 1, 7: 128, 8: 160, 9: 143, 10: 130 }[x] ?? 0);\n", { mode: 0o755 });
  const dc = (args) => run(SCRIPT, { args: [...args, '--', chk], env: { HOME: s.home }, cwd: s.repo });
  assert.equal(dc([]).code, 0, 'the baseline');
  const probe = join(s.repo, '.git', 'onscope-mutation-probe');
  for (const [x, why] of [[2, /stopped by SIGTERM; mutant not recorded/], [3, /exit 124: timed out or stopped by a signal; mutant not recorded/], [4, /exit 137: timed out or stopped by a signal; mutant not recorded/],
    [9, /exit 143: timed out or stopped by a signal; mutant not recorded/], [10, /exit 130: timed out or stopped by a signal; mutant not recorded/]]) {
    write(s.repo, 'src.mjs', `export const x = ${x};\n`);
    const r = dc(['--mutant', `x is ${x}`]);
    assert.notEqual(r.code, 0);
    assert.match(r.stdout, why);
    assert.doesNotMatch(r.stdout, /killed|survived/);
    assert.equal(existsSync(probe), false, `x is ${x} wrote the probe file`);
  }
  write(s.repo, 'src.mjs', 'export const x = 5;\n');
  assert.match(dc(['--mutant', 'x is 5']).stdout, /mutant "x is 5" killed/, 'a plain failure is still a kill');
  for (const x of [7, 8]) { // 128 and 160 lie just outside the signal range: a kill
    write(s.repo, 'src.mjs', `export const x = ${x};\n`);
    assert.match(dc(['--mutant', `x is ${x}`]).stdout, new RegExp(`mutant "x is ${x}" killed`));
  }
  // the check is gone by the mutant's run: it could not start, which says nothing about the mutant
  rmSync(chk);
  write(s.repo, 'src.mjs', 'export const x = 6;\n');
  const gone = dc(['--mutant', 'x is 6']);
  assert.equal(gone.code, 1);
  assert.match(gone.stdout, /could not run .*; mutant not recorded/);
  assert.deepEqual(readFileSync(probe, 'utf8').trim().split('\n').map((l) => JSON.parse(l).label), ['x is 5', 'x is 7', 'x is 8']);
});

// #915 1: a rerun of a label that says nothing of the mutant clears the earlier kill, so the label counts no more.
test('#915: a timed-out or stopped rerun of a killed mutant clears its kill to not counted', () => {
  const s = setup();
  assert.equal(s.dc().code, 0, 'the baseline');
  const probe = join(s.repo, '.git', 'onscope-mutation-probe');
  const checks = () => run('skills/master/scripts/worker.mjs', { args: ['--checks'], env: { HOME: s.home }, cwd: s.repo }).stdout;
  write(s.repo, 'src.mjs', 'export const x = 2;\n');
  for (const exit of ['124', '143']) {
    writeFileSync(join(s.home, 'exit'), '1');
    assert.match(s.dc(['--mutant', 'x is 2']).stdout, /mutant "x is 2" killed/);
    assert.match(checks(), /Mutation probe: 1 mutants, 1 killed, 0 survived/);
    writeFileSync(join(s.home, 'exit'), exit);
    const r = s.dc(['--mutant', 'x is 2']);
    assert.match(r.stdout, new RegExp(`exit ${exit}: timed out or stopped by a signal; mutant not recorded; its earlier run on this tree no longer counts`));
    assert.doesNotMatch(checks(), /Mutation probe/, `exit ${exit} left the old kill standing`);
  }
  // a label with no earlier run writes nothing, and another label's kill stands
  writeFileSync(join(s.home, 'exit'), '1');
  assert.match(s.dc(['--mutant', 'other']).stdout, /mutant "other" killed/);
  writeFileSync(join(s.home, 'exit'), '124');
  const lines = readFileSync(probe, 'utf8');
  assert.doesNotMatch(s.dc(['--mutant', 'new']).stdout, /no longer counts/);
  assert.equal(readFileSync(probe, 'utf8'), lines);
  assert.match(checks(), /Mutation probe: 1 mutants, 1 killed, 0 survived/);
  // the clearing lines carry no integer exit, so a reader from before #915 skips them rather than reading a kill
  const clears = lines.trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.counted === false);
  assert.equal(clears.length, 2);
  for (const r of clears) assert.equal(r.exit, null, JSON.stringify(r));
});

// #973 1: a run that leaves the worktree changed also clears the label's earlier kill.
test('#973: a mutant run that changes the worktree clears the label\'s earlier kill', () => {
  const s = setup();
  assert.equal(s.dc().code, 0, 'the baseline');
  const checks = () => run('skills/master/scripts/worker.mjs', { args: ['--checks'], env: { HOME: s.home }, cwd: s.repo }).stdout;
  write(s.repo, 'src.mjs', 'export const x = 2;\n');
  writeFileSync(join(s.home, 'exit'), '1');
  assert.match(s.dc(['--mutant', 'x is 2']).stdout, /mutant "x is 2" killed/);
  assert.match(checks(), /Mutation probe: 1 mutants, 1 killed, 0 survived/);
  writeFileSync(join(s.home, 'touch'), '');
  const r = s.dc(['--mutant', 'x is 2']);
  assert.match(r.stdout, /the worktree changed during the run; mutant not recorded; its earlier run on this tree no longer counts/);
  assert.doesNotMatch(checks(), /Mutation probe/, 'the old kill still stands');
});

// #915 6: done-check stopped by a signal stops its check too, instead of leaving it running as an orphan.
test('#915: done-check stopped by SIGTERM or SIGINT leaves no check running', async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // the third check catches the SIGTERM done-check passes on and exits 0: a stopped run is still no pass
  for (const [sig, code, trap] of [['SIGTERM', 143, ''], ['SIGINT', 130, ''], ['SIGHUP', 129, ''], ['SIGQUIT', 131, ''], ['SIGTERM', 143, "process.on('SIGTERM', () => process.exit(0));"]]) {
    const s = setup();
    const pidFile = join(s.home, 'pid');
    let pid;
    const k = spawn(process.execPath, [join(ROOT, SCRIPT), '--', process.execPath, '-e', `${trap}require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 300000)`],
      { cwd: s.repo, env: { PATH: process.env.PATH, HOME: s.home }, stdio: 'ignore' });
    try {
      // the file exists before the child's write is whole (#973 7): wait for a whole pid, not for the file
      for (let i = 0; i < 200 && !/^\d+$/.test(existsSync(pidFile) ? readFileSync(pidFile, 'utf8') : ''); i++) await sleep(50);
      pid = +readFileSync(pidFile, 'utf8');
      const ended = once(k, 'exit');
      k.kill(sig);
      // a done-check that catches the signal but leaves its check running would wait on it forever: fail, never hang
      let timer;
      const outcome = await Promise.race([ended, new Promise((r) => (timer = setTimeout(() => r('still running after 20 s'), 20_000)))]);
      clearTimeout(timer);
      assert.deepEqual(outcome, [code, null], `${sig}: done-check ends as a run stopped by ${sig}`);
      for (let i = 0; i < 40 && alive(pid); i++) await sleep(50);
      assert.equal(alive(pid), false, `${sig}: the check ${pid} still runs after done-check ended`);
      assert.equal(existsSync(s.ledger()), false, `${sig}: a stopped run was recorded`);
    } finally {
      await endChild(k);
      if (alive(pid)) process.kill(pid, 'SIGKILL'); // a check the old code left running
    }
  }
});

// #973 3: a signal after the check exited, while done-check drains the pipes a leftover helper holds, was swallowed by
// the listener; it stops done-check as it would with no listener. #973 2: the same stop during a --mutant run is not
// recorded as a kill or a survivor.
test('#973: a signal while done-check drains the pipes of an exited check stops it; so does one during a --mutant run', async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const s = setup();
  const mark = join(s.home, 'exited');
  // the check leaves a helper holding its pipes, writes a mark and exits at once: done-check waits up to a second
  const check = `const c=require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},4000)'],{stdio:'inherit',detached:true});c.unref();require('fs').writeFileSync(${JSON.stringify(mark)},String(c.pid));process.exit(0)`;
  const endHelper = () => { // the helper outlives done-check by design: a run of this file alone must not leave it (#468)
    if (existsSync(mark)) try { process.kill(Number(readFileSync(mark, 'utf8')), 'SIGKILL'); } catch {} // it ended by itself
    rmSync(mark, { force: true });
  };
  const stop = async (args, sig) => {
    const k = spawn(process.execPath, [join(ROOT, SCRIPT), ...args, '--', process.execPath, '-e', check], { cwd: s.repo, env: { PATH: process.env.PATH, HOME: s.home }, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    k.stdout.on('data', (b) => (out += b));
    try {
      for (let i = 0; i < 200 && !existsSync(mark); i++) await sleep(25);
      await sleep(250); // the check has exited; done-check is in the drain
      const ended = once(k, 'exit');
      k.kill(sig);
      const [code, signal] = await ended;
      return { code, signal, out };
    } finally {
      await endChild(k);
      endHelper();
    }
  };
  let r = await stop([], 'SIGTERM');
  assert.deepEqual([r.code, r.signal], [null, 'SIGTERM'], 'the signal took its default action');
  assert.equal(existsSync(s.ledger()), false, 'a stopped run was recorded');
  const base = run(SCRIPT, { args: ['--', process.execPath, '-e', check], env: { HOME: s.home }, cwd: s.repo }); // a mutant needs a recorded baseline
  assert.equal(base.code, 0, base.stderr);
  endHelper();
  write(s.repo, 'src.mjs', 'export const x = 2;\n');
  r = await stop(['--mutant', 'x is 2'], 'SIGTERM');
  assert.deepEqual([r.code, r.signal], [null, 'SIGTERM'], 'the mutant run is stopped by the signal too');
  assert.doesNotMatch(r.out, /killed|survived/);
});

test('#898: --mutant refuses an empty or blank label', () => {
  const s = setup();
  for (const label of ['', '  ']) {
    const r = s.dc(['--mutant', label]);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /--mutant needs a label/);
  }
  assert.equal(s.runs(), 0);
});

test('#898: totals are read from the check\'s stdout only: a summary on stderr is no count', () => {
  const s = setup();
  const r = run(SCRIPT, { args: ['--', process.execPath, '-e', `process.stderr.write(${JSON.stringify(totals(4, 0))})`], env: { HOME: s.home }, cwd: s.repo });
  assert.equal(r.code, 0, r.stderr);
  const rec = JSON.parse(readFileSync(s.ledger(), 'utf8').trim());
  assert.equal('pass' in rec, false, JSON.stringify(rec));
});

test('#898: worker.mjs --checks names cancelled and todo tests when there are any, and a run with no totals', () => {
  const s = setup();
  const tree = git(s.repo, 'rev-parse', 'HEAD^{tree}'), head = git(s.repo, 'rev-parse', 'HEAD');
  const rec = (command, extra) => JSON.stringify({ command, exit: 1, tree, head, ...extra, time: '2026-12-03T00:00:00.000Z' }) + '\n';
  appendFileSync(s.ledger(), rec('npm test', { pass: 7, fail: 1, cancelled: 2, skipped: 0, todo: 3, summaries: 1 }) + rec('make lint', {}));
  const r = run('skills/master/scripts/worker.mjs', { args: ['--checks'], env: { HOME: s.home }, cwd: s.repo });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^- `npm test` exit 1: 7 pass, 1 fail, 2 cancelled, 0 skipped, 3 todo \(at /m);
  assert.match(r.stdout, /^- `make lint` exit 1: no test totals in its output \(at /m);
});

test('#1386: the files Claude Code writes in a plugin repo do not stop the record; a tsconfig.json of the worker\'s does', () => {
  const s = setup();
  claudeTypes(s.repo);
  assert.match(s.dc().stdout, /exit 0 recorded for tree/);
  write(s.repo, 'src.mjs', 'export const x = 3;\n');
  git(s.repo, 'commit', '-qm', 'change', 'src.mjs');
  write(s.repo, 'tsconfig.json', '{ "extends": "./.claude-plugin/types/tsconfig.json", "compilerOptions": {} }\n');
  assert.match(s.dc().stdout, /uncommitted or untracked files; .* not recorded/);
});
