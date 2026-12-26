// docs/judge.md, the production row: which declarations count, which request is one, and each fact the code checks.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, test } from 'node:test';
import { checkDeploys, deployFacts, deployOf, pinOf } from '../scripts/lib/judge-deploys.mjs';
import { record, recordCi } from '../scripts/lib/tested-trees.mjs';
import { claudeTypes } from './lib/claude-types.mjs';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const temp = () => (dirs.push(realpathSync(mkdtempSync(join(tmpdir(), 'onscope-deploy-test-')))), dirs.at(-1));
const git = (dir, ...a) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (dir, files) => {
  for (const [p, text] of Object.entries(files)) (mkdirSync(join(dir, p, '..'), { recursive: true }), writeFileSync(join(dir, p), text));
};
const SCRIPTS = { test: 'node --test tests/', deploy: 'bash scripts/deploy.sh --prod', rollback: 'bash scripts/deploy.sh --back' };
// A clone with its remote, a worktree of it on the merged head, and a declaration that holds there.
function setup() {
  const [remote, main] = [temp(), temp()];
  const wt = join(temp(), 'wt');
  git(remote, 'init', '-q', '--bare', '-b', 'main');
  git(main, 'init', '-q', '-b', 'main');
  write(main, { 'package.json': JSON.stringify({ version: '1.0.0', scripts: SCRIPTS }), 'scripts/deploy.sh': 'echo\n', 'src/a.js': '1\n', '.gitignore': '.npmrc\n' });
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'one');
  git(main, 'remote', 'add', 'origin', remote);
  git(main, 'push', '-q', 'origin', 'main');
  git(main, 'worktree', 'add', '-q', '-b', 'fix/x', wt);
  const d = { repo: main, command: 'npm run deploy', tests: 'npm test', rollback: 'npm run rollback', health: 'https://app.example.com/healthz', files: ['scripts/deploy.sh'] };
  d.sha256 = pinOf(main, d).sha256;
  const tested = (exit = 0) => record(wt, { command: 'npm test', exit, tree: git(wt, 'rev-parse', 'HEAD^{tree}'), head: git(wt, 'rev-parse', 'HEAD') });
  // Commits what is in the worktree and merges it on the remote.
  const land = () => (git(wt, 'add', '.'), git(wt, 'commit', '-q', '-m', 'next'), git(wt, 'push', '-q', 'origin', 'HEAD:main'), tested());
  return { remote, main, wt, d, tested, land, facts: (x = d) => deployFacts(x, wt, Date.now() + 20_000) };
}

test('deploys: a declaration is checked as strictly as the hosts', () => {
  const ok = { repo: '/r', command: 'npm run deploy', rollback: 'npm run rollback', health: 'npm run health', sha256: 'a'.repeat(64) };
  assert.deepEqual(checkDeploys([ok]), [{ ...ok, tests: 'npm test', files: [] }]);
  assert.deepEqual(checkDeploys([]), []);
  for (const command of ['bash scripts/x.sh --prod', './x.sh', 'node scripts/x.mjs', 'kubectl apply -f k8s/app.yaml', 'pnpm run ship:prod']) assert.equal(checkDeploys([{ ...ok, command }])[0].command, command);
  for (const bad of [
    'x', {}, [null], [{ ...ok, extra: 1 }], [{ ...ok, repo: 'r' }], [{ ...ok, sha256: undefined }], [{ ...ok, sha256: 'A'.repeat(64) }], [ok, ok],
    ...['', undefined, 'npm  run deploy', 'npm run deploy ', 'npm run deploy && x', 'npm run deploy -- x', 'npm deploy', 'yarn deploy', 'npx x', 'make deploy', 'FOO=1 npm run deploy', 'bash -c x', 'npm run $X', 'npm run "deploy"', 'kubectl apply -f .', 'kubectl apply -fk8s/app.yaml', 'kubectl apply --filename=../x', 'kubectl apply -f /tmp/x', 'npm run deploy\nx'].map((command) => [{ ...ok, command }]),
    ...['', undefined, 'npm run deploy'].flatMap((v) => [[{ ...ok, rollback: v }], [{ ...ok, health: v }]]),
    [{ ...ok, health: 'https://x.example.com/?a=$(x)' }], [{ ...ok, tests: 'a\nb' }], [{ ...ok, files: ['../x'] }], [{ ...ok, files: ['/x'] }], [{ ...ok, files: './x' }],
  ]) assert.throws(() => checkDeploys(bad), /judge\.deploys/, JSON.stringify(bad));
});

test('deploys: a request is a declared one only word for word, from the root of a worktree of that repo', () => {
  const s = setup();
  const ask = (x = {}, call = {}) => deployOf({ tool_name: 'Bash', cwd: s.wt, tool_input: { command: 'npm run deploy', ...call }, ...x }, s.wt, [s.d]);
  assert.equal(ask(), s.d);
  assert.equal(ask({}, { description: 'd', timeout: 1 }), s.d);
  for (const command of ['npm run deploy ', 'npm run deploy; x', 'npm run rollback', undefined]) assert.equal(ask({}, { command }), undefined);
  assert.equal(ask({}, { run_in_background: true }), undefined);
  assert.equal(ask({ cwd: join(s.wt, 'src') }), undefined);
  assert.equal(ask({ tool_name: 'Monitor' }), undefined);
  assert.equal(deployOf({ tool_name: 'Bash', cwd: s.main, tool_input: { command: 'npm run deploy' } }, s.main, [{ ...s.d, repo: setup().main }]), undefined, 'another repo');
});

test('deploys: every fact must hold, and a missing one is named', () => {
  const s = setup();
  assert.match(s.facts(undefined && s.d).missing, /tests \(no run of "npm test"/);
  assert.match(deployFacts(undefined, s.wt).missing, /tests, a rollback and a health check .*no deploy the owner declared/);
  s.tested();
  const { text } = s.facts();
  assert.match(text, /"npm test" passed on exactly these files/);
  assert.match(text, /head of the default branch, as the remote itself says/);
  assert.equal(s.facts().text, text, 'two readings of one state are the same');
  s.tested(1);
  assert.match(s.facts().missing, /tests \(the newest .* failed\)/);
  s.tested();
  write(s.wt, { 'src/new.js': '1' });
  assert.match(s.facts().missing, /changes that are not committed/);
  rmSync(join(s.wt, 'src/new.js'));
  write(s.wt, { 'src/a.js': '2' });
  git(s.wt, 'update-index', '--assume-unchanged', 'src/a.js');
  assert.match(s.facts().missing, /changes that are not committed/, 'an edit git is told to skip');
});

test('deploys: the tsconfig.json Claude Code writes is no change, another is', () => {
  const s = setup();
  s.tested();
  claudeTypes(s.wt);
  assert.match(s.facts().text, /the worktree is clean/);
  write(s.wt, { 'tsconfig.json': '{}\n' });
  assert.match(s.facts().missing, /changes that are not committed/);
});

test('deploys: only the default branch\'s head, by the remote\'s own word', () => {
  const s = setup();
  write(s.wt, { 'src/a.js': '2' });
  git(s.wt, 'commit', '-q', '-am', 'not merged');
  s.tested();
  git(s.wt, 'update-ref', 'refs/remotes/origin/main', 'HEAD'); // a local ref proves nothing
  assert.match(s.facts().missing, /a merged commit .*is not the head of the default branch/);
  git(s.wt, 'push', '-q', 'origin', 'HEAD:main');
  assert.ok(s.facts().text);
  rmSync(s.remote, { recursive: true });
  assert.match(s.facts().missing, /default branch's head \(it could not be read from the remote/);
});

test('deploys: a replace ref cannot show an unmerged commit under the merged id', () => {
  const s = setup();
  s.tested();
  const merged = git(s.wt, 'rev-parse', 'HEAD');
  write(s.wt, { 'src/a.js': 'unmerged' });
  git(s.wt, 'commit', '-q', '-am', 'unmerged');
  s.tested();
  git(s.wt, 'replace', merged, 'HEAD');
  git(s.wt, 'reset', '-q', '--hard', merged);
  assert.deepEqual([git(s.wt, 'rev-parse', 'HEAD'), git(s.wt, 'status', '--porcelain')], [merged, ''], 'plain git is fooled');
  assert.match(s.facts().missing ?? '', /not committed/);
});

test('deploys: a script that changed since the declaration is a deny, a version bump is not', () => {
  for (const [name, files, want] of [
    ['a version bump and code', { 'package.json': JSON.stringify({ version: '1.0.1', scripts: SCRIPTS }), 'src/a.js': '2' }, null],
    ['the script\'s body', { 'package.json': JSON.stringify({ scripts: { ...SCRIPTS, deploy: 'bash scripts/deploy.sh --other' } }) }, /they changed since/],
    ['a pre script', { 'package.json': JSON.stringify({ scripts: { ...SCRIPTS, predeploy: 'echo hi' } }) }, /they changed since/],
    ['the test script', { 'package.json': JSON.stringify({ scripts: { ...SCRIPTS, test: 'true' } }) }, /they changed since/],
    ['a post script of the rollback', { 'package.json': JSON.stringify({ scripts: { ...SCRIPTS, postrollback: 'echo hi' } }) }, /they changed since/],
    ['package.json\'s config', { 'package.json': JSON.stringify({ scripts: SCRIPTS, config: { target: 'x' } }) }, /they changed since/],
    ['the rollback gone', { 'package.json': JSON.stringify({ scripts: { test: SCRIPTS.test, deploy: SCRIPTS.deploy } }) }, /no script rollback/],
    ['a listed file', { 'scripts/deploy.sh': 'echo other\n' }, /they changed since/],
    ['a new pnpm file', { 'pnpm-workspace.yaml': 'x: 1\n' }, /they changed since/],
    ['an ignored .npmrc', { '.npmrc': 'script-shell=./x\n', 'src/a.js': '3' }, /\.npmrc is not committed/],
  ]) {
    const s = setup();
    write(s.wt, files);
    s.land();
    const got = s.facts();
    if (want) assert.match(got.missing ?? '', want, name);
    else assert.ok(got.text, `${name}: ${got.missing}`);
  }
});

test('deploys: a tracked file the scripts run must be in files', () => {
  const s = setup();
  assert.match(pinOf(s.main, { ...s.d, files: [] }).problems.join(), /scripts\/deploy\.sh is run or read/);
  assert.match(pinOf(s.main, { ...s.d, files: ['scripts/gone.sh'] }).problems.join(), /scripts\/gone\.sh is not in the commit/);
  assert.match(pinOf(s.main, { ...s.d, command: 'bash scripts/none.sh' }).problems.join(), /scripts\/none\.sh is not in the commit/);
  assert.match(pinOf(s.main, { ...s.d, command: 'kubectl apply --filename=src/a.js' }).problems.join(), /src\/a\.js is run or read/);
  assert.deepEqual(pinOf(s.main, { ...s.d, files: ['scripts'] }).problems, []);
  assert.match(pinOf(s.main, { ...s.d, command: 'kubectl apply -f src', files: ['scripts', 'src/a.js'] }).problems.join(), /src is run or read/, 'one file of a folder is not the folder');
});

test('deploys: the scripts before and after a named one are read too', () => {
  for (const extra of ['predeploy', 'postdeploy', 'prerollback']) {
    const s = setup();
    write(s.main, { 'package.json': JSON.stringify({ scripts: { ...SCRIPTS, [extra]: 'node src/a.js' } }) });
    git(s.main, 'commit', '-q', '-am', 'x');
    assert.match(pinOf(s.main, s.d).problems.join(), /src\/a\.js is run or read/, extra);
  }
});

test('deploys: a named or listed file the commit does not hold is a problem', () => {
  const s = setup();
  const problems = (x) => pinOf(s.main, { ...s.d, ...x }).problems.join();
  write(s.main, { '.git/info/exclude': 'build/\n*.tmp\n', 'build/app.yaml': 'x', 'k8s/app.yaml': 'x' });
  git(s.main, 'add', 'k8s');
  git(s.main, 'commit', '-q', '-m', 'k8s');
  assert.match(problems({ command: 'kubectl apply -f build/app.yaml' }), /build\/app\.yaml is named .* not in the commit/);
  const k8s = { command: 'kubectl apply -f k8s', files: ['scripts/deploy.sh', 'k8s'] };
  assert.equal(problems(k8s), '');
  write(s.main, { 'k8s/new.tmp': 'x' });
  assert.equal(problems(k8s), 'k8s/new.tmp is not in the commit');
  rmSync(join(s.main, 'k8s/new.tmp'));
  symlinkSync('../src', join(s.main, 'k8s/link'));
  git(s.main, 'add', 'k8s/link');
  git(s.main, 'commit', '-q', '-m', 'link');
  assert.match(problems(k8s), /k8s\/link is a link/);
  // `npm run build` names a script, not the ignored folder build.
  write(s.main, { 'package.json': JSON.stringify({ scripts: { ...SCRIPTS, build: 'echo', deploy: 'npm run build && bash scripts/deploy.sh' } }) });
  git(s.main, 'commit', '-q', '-am', 'build');
  assert.equal(problems({}), '');
});

// #1323: done-check --ci records the tree by a CI run, and done-check then runs nothing on that tree: a judge that read
// only local runs could never be satisfied. gh is a stand-in whose answers are of one green run of the head, or of none.
test('deploys: a tree recorded by done-check --ci passes when GitHub shows that run green now, and only then', () => {
  const s = setup();
  write(s.wt, { '.github/workflows/test.yml': 'name: test\n', 'tests/lib/isolated.mjs': '\n' });
  git(s.wt, 'add', '.');
  git(s.wt, 'commit', '-q', '-m', 'ci');
  git(s.wt, 'push', '-q', 'origin', 'HEAD:main');
  git(s.main, 'config', 'remote.origin.url', 'https://github.com/acme/app.git');
  git(s.main, 'config', `url.${s.remote}.insteadOf`, 'https://github.com/acme/app.git');
  const [head, tree] = [git(s.wt, 'rev-parse', 'HEAD'), git(s.wt, 'rev-parse', 'HEAD^{tree}')];
  const run = { id: 77, run_attempt: 1, path: '.github/workflows/test.yml', event: 'pull_request', head_sha: head, status: 'completed', conclusion: 'success' };
  const jobs = [[1, 'part 1/1'], [9, 'test']].map(([id, name]) => ({ id, name, conclusion: 'success' }));
  const bin = temp();
  const gh = (conclusion) => {
    const answers = { 'runs?': { workflow_runs: [{ ...run, conclusion }] }, '/jobs': { total_count: 2, jobs }, '/artifacts': { artifacts: [{ name: `tested-tree-${tree}` }] }, 'runs/77': { ...run, conclusion } };
    writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const a = process.argv.slice(2), answers = ${JSON.stringify(answers)};
console.log(a[0] === 'api' ? JSON.stringify(answers[Object.keys(answers).find((k) => a[1].includes(k))]) : 'part 1/1\\tstep\\t2026-01-02T03:04:05.1Z ℹ tests 1\\npart 1/1\\tstep\\t2026-01-02T03:04:05.1Z ℹ pass 1');
`);
    chmodSync(join(bin, 'gh'), 0o755);
  };
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
  try {
    gh('success');
    s.tested(1);
    recordCi(s.wt, { command: 'npm test', tree, head, ci: { repo: 'acme/app', run: 77, attempt: 1, parts: 1, pass: 1, files: [], ran: 0, skipped: [] } });
    const f = s.facts();
    assert.equal(f.missing, undefined);
    assert.match(f.text, /"npm test" passed on exactly these files .*CI run 77, read again now.*a run here of the same tree failed \(exit 1 at/);
    assert.equal(s.facts().text, f.text, 'two readings of one state are the same');
    gh('failure');
    assert.match(s.facts().missing, /tests \(no run of "npm test" is recorded for commit \w+: run it through done-check\.mjs; .*CI run 77 does not count: /);
    s.tested(1);
    assert.match(s.facts().missing, /tests \(the newest .* failed\)/, 'a newer red run here is read first');
  } finally {
    process.env.PATH = path;
  }
});
