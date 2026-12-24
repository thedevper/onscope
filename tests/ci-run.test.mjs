// #1323: scripts/done-check.mjs --ci and scripts/lib/ci-run.mjs: a full green CI run of exactly this head and tree, plus
// the tests that run skipped, stands for a full run here; anything less records nothing and says why. gh is a stand-in
// that answers from a file; the last tests read this repo's own suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { GATE, declared, failures, neededHere, results, shownHere } from '../scripts/lib/ci-run.mjs';
import { checksBlock, latest } from '../scripts/lib/tested-trees.mjs';
import { verdict } from '../skills/review/scripts/checks-head.mjs';
import { repoFiles } from './mods/helpers/roots.mjs';
import { ROOT, run, tempDir } from './helpers.mjs';

const SCRIPT = 'scripts/done-check.mjs';
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
const write = (repo, p, c) => {
  mkdirSync(dirname(join(repo, p)), { recursive: true });
  writeFileSync(join(repo, p), c);
};

// A pushed repo with the gate's files, whose runner logs its arguments and runs node --test on them; its test "mac only"
// fails when <home>/red exists. `gh` answers from <home>/gh.json: { api: { path start: answer }, logs: { job: text } };
// `run watch` puts <home>/after.json in its place, as a run that ends does.
function setup() {
  const home = tempDir('onscope-ci-run-');
  const repo = join(home, 'repo'), bare = join(home, 'origin.git'), bin = join(home, 'bin');
  git(home, 'init', '-q', '--bare', bare);
  git(home, 'init', '-q', '-b', 'main', repo);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['remote.origin.url', 'https://github.com/acme/app.git'], [`url.${bare}.insteadOf`, 'https://github.com/acme/app.git']]) git(repo, 'config', k, v);
  write(repo, GATE.workflow, 'name: test\n');
  write(repo, GATE.runner, `import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(join(home, 'ran'))}, JSON.stringify(args) + '\\n');
process.exit(spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...args], { stdio: 'inherit' }).status ?? 1);
`);
  write(repo, 'tests/a.test.mjs', `import test from 'node:test';
import { existsSync } from 'node:fs';
test('everywhere', () => { throw new Error('CI ran this one: not here again'); });
test('mac only (a "quoted" one)', { skip: false }, () => { if (existsSync(${JSON.stringify(join(home, 'red'))})) throw new Error('red here'); });
`);
  write(repo, 'tests/b.test.mjs', "import test from 'node:test';\ntest('needs no skip', () => { throw new Error('CI ran this one'); });\n");
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'first');
  git(repo, 'push', '-q', 'origin', 'main');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const fs = require('fs'), file = ${JSON.stringify(join(home, 'gh.json'))}, a = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(file, 'utf8'));
fs.appendFileSync(${JSON.stringify(join(home, 'gh.log'))}, a.join(' ') + '\\n');
if (s.down) { console.error('HTTP 502'); process.exit(1); }
if (a[0] === 'api') { const k = Object.keys(s.api).find((p) => a[1].startsWith(p)); if (!k) { console.error('HTTP 404'); process.exit(1); } console.log(JSON.stringify(s.api[k])); }
else if (a[1] === 'watch') { if (fs.existsSync(file + '.after')) fs.renameSync(file + '.after', file); }
else process.stdout.write(s.logs[a[a.indexOf('--job') + 1]]);
`);
  chmodSync(join(bin, 'gh'), 0o755);
  const head = git(repo, 'rev-parse', 'HEAD'), tree = git(repo, 'rev-parse', 'HEAD^{tree}');
  const env = { HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, ONSCOPE_CI_WAIT_S: '1' };
  const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);
  return {
    home, repo, head, tree,
    gh: (state, name = 'gh.json') => writeFileSync(join(home, name), JSON.stringify(state)),
    dc: (...args) => run(SCRIPT, { args, env, cwd: repo }),
    ran: () => lines(join(home, 'ran')).map((l) => JSON.parse(l)),
    ledger: () => lines(join(repo, '.git', 'onscope-tested-trees')).map((l) => JSON.parse(l)),
    asked: () => lines(join(home, 'gh.log')),
  };
}

const SKIP = '﹣ mac only (a "quoted" one) (0.1ms) # macOS only';
const log = (...ls) => ls.map((l) => `part 1/3\tUNKNOWN STEP\t2026-01-02T03:04:05.1234567Z ${l}\n`).join('');
// What GitHub says of a full green run of s's head; `over` changes the run, `jobs` and `logs` replace theirs.
function green(s, { over = {}, jobs, logs, tree = s.tree, named = [`tested-tree-${tree}`] } = {}) {
  const all = jobs ?? [[1, 'part 1/3'], [2, 'part 2/3'], [3, 'part 3/3'], [9, 'test']].map(([id, name]) => ({ id, name, conclusion: 'success' }));
  const r = { id: 77, run_attempt: 1, path: GATE.workflow, event: 'pull_request', head_sha: s.head, status: 'completed', conclusion: 'success', ...over };
  return {
    api: {
      'repos/acme/app/actions/runs?': { workflow_runs: [{ ...r, id: 78, conclusion: 'skipped' }, r] }, // 78: the run a closed PR starts
      'repos/acme/app/actions/runs/77/jobs': { total_count: all.length, jobs: all },
      'repos/acme/app/actions/runs/77/artifacts': { artifacts: named.map((name) => ({ name })) },
      'repos/acme/app/actions/runs/77': r,
    },
    logs: { 1: log('tests/mods/x.test.ts:', '(pass) one [1ms]', ' 5 pass', ' 0 fail', 'Ran 5 tests across 1 files. [1s]'), 2: log('✔ everywhere (1ms)', SKIP, 'ℹ tests 2', 'ℹ pass 1', 'ℹ skipped 1', 'ℹ todo 0'), 3: log('✔ needs no skip (1ms)', 'ℹ tests 1', 'ℹ pass 1', 'ℹ skipped 0', 'ℹ todo 0'), ...logs },
  };
}
const jobsWith = (id, conclusion) => green({}).api['repos/acme/app/actions/runs/77/jobs'].jobs.map((j) => (j.id === id ? { ...j, conclusion } : j));

test('--ci on a green run of this head runs only what CI skipped, and records the tree by that run', () => {
  const s = setup();
  s.gh(green(s));
  const r = s.dc('--ci');
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /recorded as passed for tree \w{7}: CI run 77, and here 1 of the 1 tests it skipped\./);
  assert.deepEqual(s.ran(), [['--test-name-pattern=^mac only \\(a "quoted" one\\)$', 'tests/a.test.mjs']]);
  const [rec] = s.ledger();
  assert.deepEqual({ ...rec, time: 0 }, { command: 'npm test', exit: null, tree: s.tree, head: s.head, time: 0, ci: { repo: 'acme/app', run: 77, attempt: 1, parts: 3, pass: 7, files: ['tests/a.test.mjs'], ran: 1, skipped: [] } });
  assert.equal(latest(s.repo, s.tree, 'npm test'), null, 'a reader that does not ask GitHub sees no pass');
  const block = checksBlock(s.repo);
  assert.match(block, /^- `npm test` exit 0 by CI run 77 \(3 parts, 7 pass\) and here, for the 1 tests CI skipped: 1 ran and passed, 0 skipped here too \(at /m);
  assert.match(verdict(block, s.head), /names the PR head \w{7}$/);
  // Reused, here and by the master, only after GitHub is read again.
  for (const args of [['--ci'], [], ['--tested', 'HEAD']]) {
    const before = s.asked().length;
    const again = s.dc(...args);
    assert.equal(again.code, 0, again.stdout);
    assert.match(again.stdout, /CI run 77, read again now; .*own record\); not run again/);
    assert.ok(s.asked().length > before);
  }
  assert.equal(s.ran().length, 1);
});

test('a CI record passes --tested only when GitHub shows that run as a full pass of that head and tree', () => {
  const s = setup();
  const ledger = join(s.repo, '.git', 'onscope-tested-trees');
  const rec = (ci = {}, over = {}) => writeFileSync(ledger, `${JSON.stringify({ command: 'npm test', exit: null, tree: s.tree, head: s.head, ci: { repo: 'acme/app', run: 77, attempt: 1, parts: 3, pass: 7, files: ['tests/a.test.mjs'], ran: 1, skipped: [], ...ci }, time: 't', ...over })}\n`);
  const refused = (why) => {
    const r = s.dc('--tested', 'HEAD');
    assert.equal(r.code, 1, `${why}: ${r.stdout}`);
    assert.match(r.stdout, why);
    assert.match(r.stdout, /no passing npm test for tree/);
  };
  s.gh(green(s));
  rec();
  assert.equal(s.dc('--tested', 'HEAD').code, 0);
  rec({ run: 5 }); refused(/HTTP 404/);
  rec({ repo: 'acme/other' }); refused(/a run of acme\/other, not of acme\/app/);
  rec({ files: [] }); refused(/does not name tests\/a\.test\.mjs as run here/);
  rec({}, { head: 'f'.repeat(40) }); refused(/ran on head/);
  rec();
  s.gh(green(s, { tree: 'e'.repeat(40) })); refused(/tested tree eeeeeee/);
  s.gh(green(s, { over: { conclusion: 'failure' }, jobs: jobsWith(2, 'failure') })); refused(/CI run 77 failed/);
  s.gh({ down: true }); refused(/cannot read GitHub \(gh .*HTTP 502/);
  // A newer red run here vetoes it, unread.
  s.gh(green(s));
  appendFileSync(ledger, `${JSON.stringify({ command: 'npm test', exit: 1, tree: s.tree, head: s.head, time: 't' })}\n`);
  assert.match(s.dc('--tested', 'HEAD').stdout, /the newest npm test on tree \w+ failed/);
});

test('--ci records nothing, exits 3 and says why when CI cannot vouch for the tree', () => {
  const s = setup();
  const cases = [
    [green(s, { over: { event: 'workflow_dispatch' } }), /workflow_dispatch run, which may be narrowed/],
    [green(s, { tree: 'e'.repeat(40) }), /tested tree eeeeeee, not the head's/],
    [green(s, { named: [] }), /names no tested tree/],
    [green(s, { jobs: jobsWith(2, 'skipped') }), /"part 2\/3" ended skipped/],
    [green(s, { jobs: jobsWith(9, 'cancelled') }), /"test" ended cancelled/],
    [green(s, { jobs: jobsWith(0).filter((j) => j.id !== 3) }), /does not show every part/],
    [green(s, { jobs: jobsWith(0).filter((j) => j.id !== 9) }), /has no gate job "test"/],
    [green(s, { logs: { 2: log('✔ everywhere (1ms)', 'ℹ tests 2', 'ℹ pass 1', 'ℹ skipped 1') } }), /skipped tests in "part 2\/3" that its log does not name/],
    [green(s, { logs: { 1: log(' 5 pass', ' 1 skip', 'Ran 6 tests across 1 files. [1s]') } }), /skipped tests in "part 1\/3" that its log does not name/],
    [green(s, { logs: { 3: log('cut') } }), /log of "part 3\/3" with no test totals/],
    [green(s, { logs: { 2: log('﹣ a test of no file (1ms) # macOS only', 'ℹ tests 1', 'ℹ skipped 1') } }), /CI skipped "a test of no file" and no test file of this tree declares it/],
    [green(s, { over: { status: 'in_progress', conclusion: null } }), /CI run 77 had not ended after 1 s/],
    [green(s, { over: { conclusion: 'cancelled' } }), /CI run 78 of this head was skipped/],
    [{ api: { 'repos/acme/app/actions/runs?': { workflow_runs: [] } } }, /no CI run of a pull request for this head/],
    [{ down: true }, /cannot read GitHub/],
  ];
  const refused = (why) => {
    const r = s.dc('--ci');
    assert.equal(r.code, 3, `${why}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, why);
    assert.match(r.stdout, /nothing recorded\. The full run here is the way on: node scripts\/done-check\.mjs/);
  };
  for (const [state, why] of cases) {
    s.gh(state);
    refused(why);
  }
  s.gh(green(s));
  write(s.repo, 'new.txt', 'x'); refused(/uncommitted or untracked/);
  git(s.repo, 'add', '.'); git(s.repo, 'commit', '-q', '-m', 'local only'); refused(/is not pushed/);
  git(s.repo, 'rm', '-q', GATE.workflow); git(s.repo, 'commit', '-q', '-m', 'no CI'); refused(/no CI gate in this repo/);
  git(s.repo, 'config', 'remote.origin.url', join(s.home, 'origin.git')); refused(/no GitHub origin/);
  assert.deepEqual([s.ledger(), s.ran()], [[], []]);
  for (const args of [['--ci', '--tested', 'HEAD'], ['--ci', '--mutant', 'x'], ['--ci', '--', 'node', '--test']]) assert.equal(s.dc(...args).code, 2, args.join(' '));
});

test('a red CI run, or a skipped test that fails here, exits 1 with the failed tests and records nothing', () => {
  const s = setup();
  s.gh(green(s, { over: { conclusion: 'failure' }, jobs: jobsWith(2, 'failure'), logs: { 2: log('✖ failing tests:', '', 'test at tests/a.test.mjs:3:1', '✖ everywhere (1ms)', '##[error]Process completed with exit code 1.') } }));
  let r = s.dc('--ci');
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stdout, /CI run 77 failed; nothing recorded[\s\S]*part 2\/3:\n {2}tests\/a\.test\.mjs:3:1 {2}everywhere/);
  s.gh(green(s));
  writeFileSync(join(s.home, 'red'), '');
  r = s.dc('--ci');
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stdout, /did not pass here \(exit 1\); nothing recorded/);
  assert.deepEqual(s.ledger(), []);
});

test('--ci waits for a run that has not ended with one gh run watch', () => {
  const s = setup();
  s.gh(green(s, { over: { status: 'in_progress', conclusion: null } }));
  s.gh(green(s), 'gh.json.after');
  const r = s.dc('--ci');
  assert.equal(r.code, 0, r.stdout);
  assert.equal(s.asked().filter((l) => l.startsWith('run watch 77 -R acme/app')).length, 1);
});

test('results and failures read the spec reporter and the mod runner', () => {
  assert.deepEqual(results(['✔ a (b) (1.5ms)', '  ﹣ sub (0ms) # why # not', '﹣ no time', 'x ✖ y (1ms)']), [
    { name: 'a (b)', nested: false, state: 'pass', why: '' }, { name: 'sub', nested: true, state: 'skip', why: 'why # not' }]);
  assert.deepEqual(failures(['(fail) a mod test [1ms]', '##[error]x']), ['(fail) a mod test [1ms]']);
  assert.deepEqual(failures(['a', 'b', '##[error]validate']), ['a', 'b', '##[error]validate']);
});

test('what must run here: a skip by its name, a subtest and a platform read outside a test by the whole file', () => {
  const src = {
    named: "test('it\\'s one', () => {});\nfor (const s of x) test(`runs in ${s({ a: 1 })} now`, () => {});\n",
    nested: "test('parent', async (t) => {\n  await t.test('child', () => {});\n});\n",
    inside: "test('before', () => {\n});\ntest('branches', () => {\n  if (process.platform === 'darwin') check();\n});\n",
    helper: "const mac = process.platform !== 'linux';\ntest('uses it', () => {});\n",
    after: "test('t', () => {\n});\nconst mac = process.platform === 'darwin';\n",
    plain: "test('nothing', () => {\n  f({ platform: 'darwin' });\n});\n",
  };
  const files = Object.entries(src).map(([file, source]) => ({ file, source }));
  const skip = (name, nested = false) => ({ name, nested });
  assert.deepEqual(neededHere(files, [skip("it's one"), skip('runs in zsh now'), skip('child', true)]), {
    whole: ['after', 'helper', 'nested'], named: ['inside', 'named'], patterns: ['^branches$', "^it's one$", '^runs in zsh now$'] });
  assert.throws(() => neededHere(files, [skip('runs in zsh')]), /no test file of this tree declares it/);
  const need = { patterns: ['^branches$'] };
  assert.deepEqual(shownHere([skip('a'), skip('b')], need, '✔ a (1ms)\n\x1b[90m﹣ b (1ms) # no zsh\x1b[39m\n✔ branches (1ms)\n'), { ran: 1, skipped: ['b'] });
  assert.throws(() => shownHere([skip('a')], need, '✔ branches (1ms)\n'), /did not run here either \(\^a\$\)/);
  assert.throws(() => shownHere([], need, '✔ a (1ms)\n'), /did not run here either/);
});

// No test of the real suite may fall out: one that can skip must be placed by its name in its own file.
test('every test of this suite that can skip, or branches on the platform, is one --ci runs here', () => {
  const files = repoFiles(ROOT).filter((f) => /^tests\/.*\.test\.[cm]?js$/.test(f)).map((file) => ({ file, source: readFileSync(join(ROOT, file), 'utf8') }));
  let placed = 0;
  for (const f of files) {
    const names = declared(f.source);
    const calls = [...f.source.matchAll(/^[ \t]*(?:await )?(?:t\.)?(?:test|it)(?:\.(?:skip|todo|only))?\(/gm)].map((m) => m.index + m[0].search(/\S/));
    for (const at of calls) assert.ok(names.some((d) => d.at === at || f.source.slice(at, d.at) === 'await '), `${f.file}: a test whose name is no literal cannot be placed when CI skips it: ${f.source.slice(at, at + 80)}`);
    for (const d of names) {
      const name = d.name.source.slice(1, -1).replaceAll('[\\s\\S]*', 'x').replace(/\\([^\w])/g, '$1').replaceAll('\\n', '\n');
      const need = neededHere([f], [{ name, nested: !d.top }]);
      assert.ok([...need.whole, ...need.named].includes(f.file), `${f.file}: ${name}`);
      placed++;
    }
  }
  assert.ok(placed > 3000, `${placed} tests read`);
  const mods = repoFiles(ROOT).filter((f) => /^tests\/.*\.test\.tsx?$/.test(f) && /process\.platform|\.skip\(|\.skipIf\(/.test(readFileSync(join(ROOT, f), 'utf8')));
  assert.deepEqual(mods, [], 'the mod runner names no skipped test, so a mod test may not skip or branch on the platform');
});
