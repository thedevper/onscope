// plugins/qa/cli/scripts/qa.mjs (#778): a cli: line that starts and ends with a quoted word, and two runs at once in
// one repo, each with its own session cap. Same fixture and fake claude as tests/qa/cli/scripts.test.mjs.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const QA = join(ROOT, 'plugins', 'qa', 'cli', 'scripts', 'qa.mjs');
const FIXTURE = join(ROOT, 'tests', 'qa', 'cli', 'fixtures', 'sample-cli');

function setup(front) {
  const dir = tempDir('qa-cli-test-');
  const root = join(dir, 'repo');
  cpSync(FIXTURE, root, { recursive: true });
  for (const d of ['bin', 'home', 'tmp']) mkdirSync(join(dir, d));
  spawnSync('git', ['init', '-q', root]);
  const req = join(root, 'qa', 'requirements.md');
  writeFileSync(req, readFileSync(req, 'utf8').replace(/^cli: .*$/m, front));
  const env = { PATH: [join(dir, 'bin'), dirname(process.execPath), '/usr/bin', '/bin'].join(':'), HOME: join(dir, 'home'), TMPDIR: join(dir, 'tmp'), ONSCOPE_HEAVY_SLOTS: '4' };
  return { dir, root, env };
}
const write = (root, f, body) => {
  mkdirSync(dirname(join(root, f)), { recursive: true });
  writeFileSync(join(root, f), body);
};
const json = (r) => JSON.parse(r.stdout);

test('a cli: line that starts and ends with a quoted word keeps its quotes', () => {
  const { root, env } = setup('cli: "$QA_ROOT/bin/run.sh" --data "$QA_ROOT/data dir"');
  write(root, 'bin/run.sh', '#!/bin/sh\nprintf "%s|" "$@" > "$QA_ROOT/args"\n');
  chmodSync(join(root, 'bin', 'run.sh'), 0o755);
  write(root, 'qa/cli/AC1.3-args.sh', '# qa: AC1.3\n"$QA_CLI" extra\necho QA-CHECK\n');
  const r = spawnSync(process.execPath, [QA, 'bug-test', 'qa/cli/AC1.3-args.sh', '--root', root], { env, encoding: 'utf8' });
  assert.equal(json(r).tests[0].status, 'passed', r.stdout);
  assert.equal(readFileSync(join(root, 'args'), 'utf8'), `--data|${root}/data dir|extra|`);
});

// Review: a value quoted whole with inner quotes of the same kind is unquoted as before (its first word is no whole
// quoted word followed by a space).
test('a cli: line quoted whole, with inner quotes, is unquoted as before', () => {
  const { root, env } = setup('cli: "sh "$QA_ROOT/bin/run.sh""');
  write(root, 'bin/run.sh', '#!/bin/sh\nprintf "%s|" "$@" > "$QA_ROOT/args"\n');
  write(root, 'qa/cli/AC1.3-args.sh', '# qa: AC1.3\n"$QA_CLI" extra\necho QA-CHECK\n');
  const r = spawnSync(process.execPath, [QA, 'bug-test', 'qa/cli/AC1.3-args.sh', '--root', root], { env, encoding: 'utf8' });
  assert.equal(json(r).tests[0].status, 'passed', r.stdout);
  assert.equal(readFileSync(join(root, 'args'), 'utf8'), 'extra|');
});

// Review: a run killed before its exit handler leaves sessions-<pid>; the next run removes one whose pid is gone.
test("a killed run's session folder is removed by the next run", () => {
  const { root, env } = setup('cli: node "$QA_ROOT/bin/notes.mjs"');
  const left = join(root, '.qa-cli', 'sessions-999999');
  mkdirSync(left, { recursive: true });
  spawnSync(process.execPath, [QA, 'run', '--root', root], { env, encoding: 'utf8' });
  assert.equal(existsSync(left), false);
});

test('a second run in the same repo does not reset the session count of a run still going', async () => {
  const { dir, root, env } = setup('cli-plugin: plugin\ncli-sessions: 2\ncli-timeout: 60\ncli: node "$QA_ROOT/bin/notes.mjs"');
  write(root, 'plugin/.claude-plugin/plugin.json', '{"name":"example"}\n');
  write(dir, 'bin/claude', '#!/bin/sh\necho fake-answer\n');
  chmodSync(join(dir, 'bin', 'claude'), 0o755);
  // The first run's scenario spends one session; the second run starts then, and once its scenario runs the first
  // tries two more.
  write(root, 'qa/cli/AC1.3-cap.sh', [
    '# qa: AC1.3',
    'if mkdir "$QA_ROOT/first" 2>/dev/null; then',
    '  claude -p a >/dev/null; touch "$QA_ROOT/spent"',
    '  until [ -f "$QA_ROOT/second" ]; do sleep 0.1; done',
    '  claude -p b >/dev/null; claude -p c >/dev/null 2>&1; echo $? > "$QA_ROOT/third"',
    'else touch "$QA_ROOT/second"; fi',
    'echo QA-CHECK',
  ].join('\n'));
  const go = () => new Promise((done) => {
    const c = spawn(process.execPath, [QA, 'run', '--yes-spend', '1', '--root', root], { env });
    c.on('close', done);
  });
  const first = go();
  while (!existsSync(join(root, 'spent'))) await new Promise((r) => setTimeout(r, 50));
  await Promise.all([first, go()]);
  assert.equal(readFileSync(join(root, 'third'), 'utf8').trim(), '97', 'the third session of the first run is over its cap of 2');
});

// Mutation probes that survived the role's own tests (#778): each line below fails when its guard is taken out.
test('the reserved names, the XDG dirs, the real-home guard, a marker split across reads and the other-PR checks', () => {
  const { root, env } = setup('cli-env: [XDG_CONFIG_HOME, GIT_DIR, QA_X, NODE_OPTIONS]\ncli: node "$QA_ROOT/bin/notes.mjs"');
  const qa = (args, extra = {}) => spawnSync(process.execPath, [QA, ...args, '--root', root], { env: { ...env, ...extra }, encoding: 'utf8' });
  const problems = json(qa(['requirements'])).problems.join('\n');
  for (const n of ['XDG_CONFIG_HOME', 'GIT_DIR', 'QA_X', 'NODE_OPTIONS']) assert.match(problems, new RegExp(`cli-env cannot pass ${n}:`));
  const req = join(root, 'qa', 'requirements.md');
  writeFileSync(req, readFileSync(req, 'utf8').replace(/^cli-env: .*\n/m, ''));
  const box = json(qa(['sandbox'])).dir;
  const shown = json(qa(['sandbox'])).env;
  assert.equal(shown.XDG_CONFIG_HOME.replace(/\/qa-cli-\w+\//, '/'), join(dirname(box), 'home', '.config'));
  mkdirSync(join(env.HOME, '.claude', 'tmp'), { recursive: true });
  const inHome = qa(['sandbox'], { TMPDIR: join(env.HOME, '.claude', 'tmp') });
  assert.equal(inHome.status, 1);
  assert.match(json(inHome).message, /would be the real home, hold it, or sit in its \.claude/);
  write(root, 'qa/cli/bugs/BUG-9-split.sh', "printf 'QA-CH'; sleep 0.5; printf 'ECK\\n'; exit 1\n");
  // The same refusal with a run's signal handling armed and no scenario yet (#1201).
  const early = qa(['bug-test', 'qa/cli/bugs/BUG-9-split.sh'], { TMPDIR: join(env.HOME, '.claude', 'tmp') });
  assert.deepEqual([early.status, early.stderr], [1, '']);
  // The handlers are set once a run: one more per scenario gives node's listener warning at the eleventh.
  write(root, 'qa/cli/AC1.3-quick.sh', '# qa: AC1.3\nexit 0\n');
  assert.equal(qa(['bug-test', 'qa/cli/AC1.3-quick.sh', '--repeat', '12']).stderr, '');
  assert.equal(json(qa(['bug-test', 'qa/cli/bugs/BUG-9-split.sh'])).tests[0].failedAt, 'check');
  assert.equal(qa(['run', '--pr', '1']).status, 0);
  write(root, '.qa-cli/review.md', 'read against the requirements\n');
  assert.equal(qa(['run', '--pr', '1']).status, 0);
  assert.ok(existsSync(join(root, '.qa-cli', 'review.md')), 'a run for the same PR keeps the review');
  assert.equal(qa(['report', '--pr', '2']).status, 1, 'a report for another PR than the last run is refused');
  assert.equal(qa(['run', '--pr', '2']).status, 0);
  assert.ok(!existsSync(join(root, '.qa-cli', 'review.md')), 'a run for another PR drops the last PR\'s review');
});

// #778 (#770 review): a fixed bug whose test fails before its QA-CHECK line (not signed in, the session cap hit, a
// timeout in setup) shows nothing about the bug, so it is broken, not "came back"; a kept check that fails before its
// marker says so in the comment instead of a bare "exit 1".
test('a fixed bug whose test fails before QA-CHECK is broken, not regressed; a kept check failing before its marker says so', () => {
  const { root, env } = setup('cli: node "$QA_ROOT/bin/notes.mjs"');
  const report = join(root, 'qa', 'bugs', 'BUG-1-add-empty.md');
  writeFileSync(report, readFileSync(report, 'utf8').replace('status: open', 'status: fixed'));
  const bugTest = join(root, 'qa', 'cli', 'bugs', 'BUG-1-add-empty.sh');
  writeFileSync(bugTest, readFileSync(bugTest, 'utf8').replace('set -u\n', 'set -u\nfalse || exit 4\n'));
  write(root, 'qa/cli/AC1.3-setup.sh', '# qa: AC1.3\necho no sign-in >&2\nexit 3\necho QA-CHECK\n');
  const qa = (args) => json(spawnSync(process.execPath, [QA, ...args, '--root', root], { env, encoding: 'utf8' }));
  const r = qa(['run']);
  assert.deepEqual(r.failing.filter((f) => f.bug).map((f) => [f.bug, f.outcome, f.failedAt]), [['BUG-1', 'broken', 'before']]);
  assert.equal(r.summary.regressed, 0);
  assert.equal(r.summary.broken, 1);
  const body = qa(['report']).body;
  assert.doesNotMatch(body, /came back/);
  assert.match(body, /\| BUG-1 .*\| its test broke before the check \|/);
  assert.match(body, /- `qa\/cli\/AC1\.3-setup\.sh` \(AC1\.3\): exit 3, before any QA-CHECK line was printed \(its setup broke, or it prints no marker\)/);
});

// Mutation probe (#778): the run's own sessions folder is emptied at its start. A folder left under this pid (a pid
// reused after a run that was killed) would else count its sessions against this run.
test("a run's session count starts at 0 even when a folder under its own pid is left full", () => {
  const { dir, root, env } = setup('cli-plugin: plugin\ncli-sessions: 2\ncli: node "$QA_ROOT/bin/notes.mjs"');
  write(root, 'plugin/.claude-plugin/plugin.json', '{"name":"example"}\n');
  write(dir, 'bin/claude', '#!/bin/sh\necho fake-answer\n');
  chmodSync(join(dir, 'bin', 'claude'), 0o755);
  write(root, 'qa/cli/AC1.3-one.sh', '# qa: AC1.3\nclaude -p a >/dev/null\necho QA-CHECK\n');
  // Loaded before qa.mjs in the same process, so it fills the folder qa.mjs will call its own.
  write(dir, 'prefill.mjs', "import { mkdirSync, writeFileSync } from 'node:fs';\nconst d = `${process.env.QA_PREFILL}/.qa-cli/sessions-${process.pid}`;\nmkdirSync(d, { recursive: true });\nfor (const n of ['0', '1']) writeFileSync(`${d}/${n}`, 'old\\n');\n");
  const r = spawnSync(process.execPath, ['--import', join(dir, 'prefill.mjs'), QA, 'run', '--yes-spend', '1', '--root', root], { env: { ...env, QA_PREFILL: root }, encoding: 'utf8' });
  const out = json(r);
  assert.deepEqual(out.failing.filter((f) => f.file === 'qa/cli/AC1.3-one.sh'), [], out.failing.map((f) => f.error).join('\n'));
  assert.equal(out.cost.sessions, 1);
});

// Mutation probe (#778): the sandbox keeps the caller's LANG, or C.UTF-8 when it has none, so a tool's text is read in
// a known encoding.
test("a scenario sees the caller's LANG, else C.UTF-8", () => {
  const { root, env } = setup('cli: node "$QA_ROOT/bin/notes.mjs"');
  write(root, 'qa/cli/AC1.3-lang.sh', '# qa: AC1.3\nprintf "%s" "$LANG" > "$QA_ROOT/lang"\necho QA-CHECK\n');
  const lang = (extra) => {
    spawnSync(process.execPath, [QA, 'bug-test', 'qa/cli/AC1.3-lang.sh', '--root', root], { env: { ...env, ...extra }, encoding: 'utf8' });
    return readFileSync(join(root, 'lang'), 'utf8');
  };
  assert.equal(lang({ LANG: 'th_TH.UTF-8' }), 'th_TH.UTF-8');
  assert.equal(lang({}), 'C.UTF-8');
});

// #1201: node ends on a signal without its exit handlers, so a stopped run left its scenario running and its sandbox.
test('a run stopped by a signal ends its scenario and removes the sandbox', async () => {
  const text = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim() : '');
  const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); return ok(); };
  const gone = (pid) => { try { return process.kill(pid, 0), false; } catch (e) { return e.code === 'ESRCH'; } };
  for (const [sig, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
    const { dir, root, env } = setup('cli: node "$QA_ROOT/bin/notes.mjs"');
    write(root, 'qa/cli/AC1.3-long.sh', '# qa: AC1.3\necho "$QA_SANDBOX" > "$QA_ROOT/box"\necho $$ > "$QA_ROOT/pid"\nexec sleep 120\n');
    const k = spawn(process.execPath, [QA, 'bug-test', 'qa/cli/AC1.3-long.sh', '--root', root], { env, stdio: 'ignore' });
    const ended = new Promise((r) => k.on('exit', (c, s) => r(c ?? s)));
    assert.ok(await until(() => text(join(root, 'pid'))), sig);
    const pid = Number(text(join(root, 'pid')));
    k.kill(sig);
    assert.equal(await ended, code, sig);
    const stopped = await until(() => gone(pid));
    if (!stopped) process.kill(pid, 'SIGKILL');
    assert.ok(stopped, `${sig}: the scenario is gone`);
    assert.equal(existsSync(text(join(root, 'box'))), false, `${sig}: its sandbox too, in ${dir}`);
  }
});
