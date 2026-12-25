// plugins/qa/cli/scripts/qa.mjs end to end on the fixture tool (tests/qa/cli/fixtures/sample-cli): the outcomes a run
// gives, the sandbox each scenario runs in, and the claude shim's session cap, with a fake `claude` on PATH.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../../helpers.mjs';

const QA = join(ROOT, 'plugins', 'qa', 'cli', 'scripts', 'qa.mjs');
const FIXTURE = join(ROOT, 'tests', 'qa', 'cli', 'fixtures', 'sample-cli');
const BUG_TEST = 'qa/cli/bugs/BUG-1-add-empty.sh';
const BUG_REPORT = 'qa/bugs/BUG-1-add-empty.md';

// A copy of the fixture, a HOME of its own (so the heavy-check slot is this test's alone) and a bin folder.
function setup() {
  const dir = tempDir('qa-cli-test-');
  const root = join(dir, 'repo');
  cpSync(FIXTURE, root, { recursive: true });
  const bin = join(dir, 'bin');
  const home = join(dir, 'home');
  const tmp = join(dir, 'tmp');
  for (const d of [bin, home, tmp]) mkdirSync(d);
  spawnSync('git', ['init', '-q', root]);
  return { dir, root, bin, home, tmp, PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':') };
}
const qa = (env, args, extra = {}) => {
  const r = spawnSync(process.execPath, [QA, ...args, '--root', env.root], { env: { PATH: env.PATH, HOME: env.home, TMPDIR: env.tmp, ...extra }, encoding: 'utf8' });
  let json;
  try {
    json = JSON.parse(r.stdout);
  } catch {}
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
};
const write = (env, f, body, mode) => {
  mkdirSync(dirname(join(env.root, f)), { recursive: true });
  writeFileSync(join(env.root, f), body, mode && { mode });
};
const edit = (env, f, from, to) => {
  const text = readFileSync(join(env.root, f), 'utf8');
  assert.ok(text.includes(from), `${f} holds ${from}`);
  writeFileSync(join(env.root, f), text.replace(from, to));
};
// The planted bug's fix: add with no text is refused as AC1.2 asks.
const fixTool = (env) => edit(env, 'bin/notes.mjs', "if (cmd === 'add') {", "if (cmd === 'add' && !rest.length) {\n  console.error('usage: notes add <text>');\n  process.exit(2);\n} else if (cmd === 'add') {");

test('the fixture: the kept check passes, the open bug is known, failed 0, an orphan bug test listed; run.json, history and the comment', () => {
  const env = setup();
  write(env, 'qa/cli/bugs/BUG-2-orphan.sh', '# qa: BUG-2\nexit 1\n');
  // A report put beside the tests is not read, so the run and its comment name it (#1347).
  write(env, 'qa/cli/bugs/BUG-3-misplaced.md', '');
  const r = qa(env, ['run', '--pr', '7']);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(r.json.skipped.map((s) => s.file), ['qa/cli/bugs/BUG-3-misplaced.md']);
  // A link loop among the reports costs the run nothing: it is named, and the results stand.
  if (process.platform !== 'win32') {
    symlinkSync('loop', join(env.root, 'qa', 'bugs', 'loop'));
    const again = qa(env, ['run', '--pr', '7']);
    assert.equal(again.code, 0, again.stdout + again.stderr);
    assert.deepEqual(again.json.summary, r.json.summary);
    assert.deepEqual(again.json.skipped.map((s) => s.file), ['qa/bugs/loop', 'qa/cli/bugs/BUG-3-misplaced.md']);
    unlinkSync(join(env.root, 'qa', 'bugs', 'loop'));
    rmSync(join(env.root, '.qa-cli', 'history.jsonl'));
    qa(env, ['run', '--pr', '7']);
  }
  assert.deepEqual(r.json.summary, { passed: 1, failed: 0, known: 1, resolved: 0, regressed: 0, broken: 0 });
  assert.deepEqual(r.json.replayed, { passed: ['AC1.1'], failing: ['AC1.2'], none: ['AC1.3'] });
  assert.deepEqual(r.json.failing, []);
  assert.deepEqual(r.json.cost, { plugin: false });
  assert.deepEqual(r.json.orphans, ['qa/cli/bugs/BUG-2-orphan.sh'], 'a bug test no report names is listed, not run');
  const run = JSON.parse(readFileSync(join(env.root, '.qa-cli', 'run.json'), 'utf8'));
  assert.equal(run.bugTests[0].bug, 'BUG-1');
  assert.equal(run.bugTests[0].failedAt, 'check');
  assert.match(readFileSync(join(env.root, '.gitignore'), 'utf8'), /^\.qa-cli\/$/m);
  assert.equal(readFileSync(join(env.root, '.qa-cli', 'history.jsonl'), 'utf8').trim().split('\n').length, 1);
  const rep = qa(env, ['report', '--pr', '7']);
  assert.equal(rep.code, 0, rep.stdout);
  assert.match(rep.json.body, /\*\*1 passed, 0 failed\*\*, 1 known bug still open/);
  assert.match(rep.json.body, /\| BUG-1 add with no text saves an empty note \| high \| AC1\.2 \| still there \|/);
  assert.match(rep.json.body, /<summary>BUG-1 steps<\/summary>/);
  assert.match(rep.json.body, /Rerun: `node <qa>\/scripts\/qa\.mjs cli bug-test qa\/cli\/bugs\/BUG-1-add-empty\.sh`/);
  assert.ok(!rep.json.body.includes(ROOT) && !rep.json.body.includes(env.dir), 'a PR comment names no folder of this machine');
  assert.doesNotMatch(rep.json.body, /Cost:/);
  assert.match(rep.json.body, /### Bug reports not read\n[\s\S]*`qa\/cli\/bugs\/BUG-3-misplaced\.md`/);
  assert.equal(readFileSync(join(env.root, '.qa-cli', 'comment.md'), 'utf8'), rep.json.body);
});

test('a fix makes the open bug resolved; marked fixed it passes; the bug back again is regressed and fails the run', () => {
  const env = setup();
  const fixed = join(env.dir, 'notes-fixed.mjs');
  fixTool(env);
  cpSync(join(env.root, 'bin', 'notes.mjs'), fixed);
  let r = qa(env, ['run']);
  assert.equal(r.json.summary.resolved, 1);
  assert.equal(r.json.summary.failed, 0);
  assert.equal(r.json.failing[0].outcome, 'resolved');
  edit(env, BUG_REPORT, 'status: open', 'status: fixed');
  r = qa(env, ['run']);
  assert.deepEqual(r.json.summary, { passed: 2, failed: 0, known: 0, resolved: 0, regressed: 0, broken: 0 });
  cpSync(join(FIXTURE, 'bin', 'notes.mjs'), join(env.root, 'bin', 'notes.mjs'));
  r = qa(env, ['run']);
  assert.equal(r.code, 0, 'a failing suite is a finding, not an error');
  assert.equal(r.json.summary.regressed, 1);
  assert.equal(r.json.summary.failed, 1);
  assert.deepEqual(r.json.failing.map((f) => [f.bug, f.outcome]), [['BUG-1', 'regressed']]);
  assert.match(qa(env, ['report']).json.body, /\*\*came back\*\*/);
});

test('a bug test that fails before its QA-CHECK line is broken, not known; a kept check failing is failed', () => {
  const env = setup();
  edit(env, BUG_TEST, 'set -u\n', 'set -u\nfalse || exit 4\n');
  edit(env, 'qa/cli/AC1.1-add-list.mjs', 'buy tea$', 'buy coffee$');
  const r = qa(env, ['run']);
  assert.equal(r.json.summary.broken, 1);
  assert.equal(r.json.summary.known, 0);
  assert.equal(r.json.summary.failed, 2);
  const kept = r.json.failing.find((f) => f.file === 'qa/cli/AC1.1-add-list.mjs');
  assert.equal(kept.failedAt, 'check');
  assert.match(kept.error, /^exit 1\n[\s\S]*buy coffee/);
  assert.equal(r.json.failing.find((f) => f.bug === 'BUG-1').failedAt, 'before');
  // "before" means no QA-CHECK line was printed yet, so the report says that, not that the setup surely broke.
  edit(env, 'qa/cli/AC1.1-add-list.mjs', "console.log('QA-CHECK');", '');
  assert.equal(qa(env, ['run']).json.failing.find((f) => f.file === 'qa/cli/AC1.1-add-list.mjs').failedAt, 'before');
  assert.match(qa(env, ['report']).json.body, /AC1\.1-add-list\.mjs`[^\n]*before any QA-CHECK line was printed \(its setup broke, or it prints no marker\)/);
});

test('each scenario runs in a sandbox: its own HOME, config dir, git identity and repo, a scrubbed environment, removed after', () => {
  const env = setup();
  write(env, 'qa/cli/AC1.3-env.sh', [
    '# qa: AC1.3 the sandbox, as a scenario sees it',
    'env > "$QA_ROOT/seen.env"',
    'git config user.email >> "$QA_ROOT/seen.env"',
    'git rev-parse --show-toplevel >> "$QA_ROOT/seen.env"',
    'pwd -P >> "$QA_ROOT/seen.env"',
    'mkdir -p "$HOME/.claude" && echo touched > "$HOME/.claude/settings.json"',
    '$QA_CLI list',
    'echo QA-CHECK',
    'test -z "$($QA_CLI list)"',
  ].join('\n'));
  write(env, 'qa/cli/_helper.sh', 'exit 9\n');
  write(env, 'qa/cli/_data/AC9.9-not-a-test.sh', 'exit 9\n');
  const r = qa(env, ['run'], { SECRET_TOKEN: 'do-not-pass', LEAK_ME: '1' });
  assert.equal(r.json.summary.failed, 0, JSON.stringify(r.json.failing));
  assert.deepEqual(r.json.replayed.passed, ['AC1.1', 'AC1.3'], 'helpers and _ folders are not tests');
  const seen = readFileSync(join(env.root, 'seen.env'), 'utf8');
  const v = Object.fromEntries(seen.split('\n').filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const box = v.QA_SANDBOX;
  assert.match(box, /\/qa-cli-\w{6}$/);
  assert.equal(realpathSync(dirname(box)), realpathSync(env.tmp), 'the sandbox is made under the run\'s own TMPDIR');
  assert.notEqual(v.HOME, env.home);
  assert.equal(v.HOME, join(box, 'home'));
  assert.equal(v.CLAUDE_CONFIG_DIR, join(box, 'home', '.claude'));
  assert.equal(v.XDG_DATA_HOME, join(box, 'home', '.local', 'share'));
  assert.equal(v.GIT_CONFIG_GLOBAL, join(box, 'home', '.gitconfig'));
  assert.equal(v.GIT_CONFIG_NOSYSTEM, '1');
  assert.equal(v.TMPDIR, join(box, 'tmp'));
  assert.equal(v.QA_ROOT, env.root);
  assert.ok(v.PATH.startsWith(join(box, 'bin') + ':'));
  assert.equal(v.SECRET_TOKEN, undefined, 'a name not under cli-env never reaches a scenario');
  assert.equal(v.LEAK_ME, undefined);
  const lines = seen.trim().split('\n').slice(-3);
  assert.deepEqual(lines, ['qa@example.test', join(box, 'repo'), join(box, 'repo')]);
  assert.ok(!existsSync(join(env.home, '.claude', 'settings.json')), 'the real HOME is untouched');
  assert.ok(!existsSync(box), 'the sandbox is removed after');
  assert.deepEqual(readdirSync(env.tmp), [], 'no sandbox is left behind');
});

test('cli-env passes a Claude sign-in only with cli-plugin set, since only its shim caps a session', () => {
  const env = setup();
  edit(env, 'qa/requirements.md', 'cli: ', 'cli-env: [ANTHROPIC_API_KEY]\ncli: ');
  const r = qa(env, ['run']);
  assert.equal(r.code, 1);
  assert.match(r.json.problems.join('\n'), /cli-env passes ANTHROPIC_API_KEY only with cli-plugin set/);
  pluginUnderTest(env, '');
  assert.doesNotMatch(qa(env, ['requirements']).json.problems.join('\n'), /cli-env passes/);
});

test('cli-env passes only the names it lists; reserved names and bad keys are refused', () => {
  const env = setup();
  edit(env, 'qa/requirements.md', 'cli: ', 'cli-env: [SECRET_TOKEN]\ncli: ');
  write(env, 'qa/cli/AC1.3-env.sh', '# qa: AC1.3\necho QA-CHECK\n[ "$SECRET_TOKEN" = pass-me ] && [ -z "${OTHER:-}" ]\n');
  assert.equal(qa(env, ['bug-test', 'qa/cli/AC1.3-env.sh'], { SECRET_TOKEN: 'pass-me', OTHER: 'x' }).json.tests[0].status, 'passed');
  edit(env, 'qa/requirements.md', 'cli-env: [SECRET_TOKEN]', 'cli-env: [HOME, lower]\ncli-sessions: 500\ncli-budget-usd: 0\ncli-timeout: 2.5\ncli-plugin: ../elsewhere');
  const r = qa(env, ['requirements']);
  assert.equal(r.code, 1);
  const p = r.json.problems.join('\n');
  assert.match(p, /cli-env must be a list of environment variable names/);
  assert.match(p, /cli-sessions must be a whole number from 0 to 200, got "500"/);
  assert.match(p, /cli-budget-usd must be a number from 0.01 to 20/);
  assert.match(p, /cli-timeout must be a whole number/);
  assert.match(p, /cli-plugin "\.\.\/elsewhere" must be one folder inside the repo/);
  edit(env, 'qa/requirements.md', 'cli-env: [HOME, lower]', 'cli-env: [HOME]');
  assert.match(qa(env, ['requirements']).json.problems.join('\n'), /cli-env cannot pass HOME/);
  edit(env, 'qa/requirements.md', 'cli-env: [HOME]', 'cli-env: [TERM]');
  assert.match(qa(env, ['requirements']).json.problems.join('\n'), /cli-env cannot pass TERM/);
  edit(env, 'qa/requirements.md', 'cli-env: [TERM]', 'cli-env: [USER]');
  assert.doesNotMatch(qa(env, ['requirements']).json.problems.join('\n'), /cli-env/, 'a name the sandbox does not set may be passed');
  edit(env, 'qa/requirements.md', 'cli-plugin: ../elsewhere', 'cli-plugin: qa');
  assert.match(qa(env, ['requirements']).json.problems.join('\n'), /cli-plugin qa has no \.claude-plugin\/plugin\.json/);
  assert.equal(qa(env, ['run']).code, 1, 'run refuses a requirements file with problems');
});

test('no requirements file is exit 2; a failed cli-setup is exit 3 and checks nothing', () => {
  const env = setup();
  edit(env, 'qa/requirements.md', 'cli: ', 'cli-setup: exit 5\ncli: ');
  const r = qa(env, ['run']);
  assert.equal(r.code, 3);
  assert.match(r.json.message, /cli-setup "exit 5" failed \(exit 5\)/);
  assert.ok(!existsSync(join(env.root, '.qa-cli', 'run.json')));
  assert.equal(qa(env, ['requirements', '--file', 'qa/none.md']).code, 2);
});

// Whether a process is gone within 2 s (a SIGKILL lands at once, but the kernel may take a moment to reap it).
function gone(pid) {
  for (let i = 0; i < 20; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    spawnSync('/bin/sleep', ['0.1']);
  }
  return false;
}

test('a scenario past cli-timeout is killed with its children and fails as timed out', () => {
  const env = setup();
  edit(env, 'qa/requirements.md', 'cli: ', 'cli-timeout: 1\ncli: ');
  write(env, 'qa/cli/AC1.3-hang.sh', '# qa: AC1.3\n(sleep 30) &\necho $! > "$QA_ROOT/child.pid"\necho QA-CHECK\nsleep 30\n');
  const t0 = Date.now();
  const r = qa(env, ['bug-test', 'qa/cli/AC1.3-hang.sh']);
  assert.ok(Date.now() - t0 < 15_000, 'the run did not wait for the hang');
  const [hang] = r.json.tests;
  assert.match(hang.error, /^timed out/);
  assert.equal(hang.failedAt, 'check');
  assert.ok(gone(Number(readFileSync(join(env.root, 'child.pid'), 'utf8'))), 'the scenario\'s child was killed with it');
});

// #906: whether the run waited for a child is read from the child's own end, not a wall clock a loaded machine can
// pass: each child writes its ended-file when it ends by itself (30 s, six times the 5 s a loaded run once took), so
// the file there when the run returns means the run waited for it.
test('a scenario that passes still has the children it left running killed when it ends', () => {
  const env = setup();
  write(env, 'qa/cli/AC1.3-daemon.sh', '# qa: AC1.3\n(sleep 30; touch "$QA_ROOT/daemon.ended") &\necho $! > "$QA_ROOT/child.pid"\necho QA-CHECK\n');
  assert.equal(qa(env, ['bug-test', 'qa/cli/AC1.3-daemon.sh']).json.tests[0].status, 'passed');
  const pid = Number(readFileSync(join(env.root, 'child.pid'), 'utf8'));
  assert.ok(gone(pid), 'the daemon it left was killed');
  assert.ok(!existsSync(join(env.root, 'daemon.ended')), 'the run did not wait for the daemon, which holds its output pipe');
  // A child that left the group (detached, setsid) cannot be killed with it, but the run does not wait for it.
  edit(env, 'qa/requirements.md', 'cli: ', 'cli-timeout: 5\ncli: ');
  write(env, 'qa/cli/AC1.3-detached.sh', `# qa: AC1.3\n${JSON.stringify(process.execPath)} -e "const c = require('child_process').spawn('/bin/sh', ['-c', 'sleep 30; touch \\"\\$QA_ROOT/detached.ended\\"'], { detached: true, stdio: 'inherit' }); require('fs').writeFileSync(process.env.QA_ROOT + '/d.pid', String(c.pid)); c.unref()"\necho QA-CHECK\n`);
  const [t] = qa(env, ['bug-test', 'qa/cli/AC1.3-detached.sh']).json.tests;
  const waited = existsSync(join(env.root, 'detached.ended'));
  try {
    process.kill(-Number(readFileSync(join(env.root, 'd.pid'), 'utf8')), 'SIGKILL');
  } catch {}
  assert.equal(t.status, 'passed', t.error);
  assert.ok(!waited, 'the run did not wait for the detached child');
});

test('bug-test runs files alone, repeats them, and names a bug test with no QA-CHECK line', () => {
  const env = setup();
  write(env, 'qa/cli/bugs/BUG-2-nomark.sh', '# qa: BUG-2 AC1.3\nexit 1\n');
  const r = qa(env, ['bug-test', BUG_TEST, 'qa/cli/bugs/BUG-2-nomark.sh', '--repeat', '2']);
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.tests.map((t) => [t.file, t.failedAt]), [[BUG_TEST, 'check'], ['qa/cli/bugs/BUG-2-nomark.sh', 'before'], [BUG_TEST, 'check'], ['qa/cli/bugs/BUG-2-nomark.sh', 'before']]);
  assert.deepEqual(r.json.unmarked, ['qa/cli/bugs/BUG-2-nomark.sh']);
  assert.equal(qa(env, ['bug-test', BUG_TEST, '--repeat', '21']).code, 1);
  assert.equal(qa(env, ['bug-test', '../outside.sh']).code, 1);
  assert.equal(qa(env, ['run', '--repeat', '2']).code, 1);
});

test('a long output keeps its end, where the error is, and the QA-CHECK line printed before it', () => {
  const env = setup();
  write(env, 'qa/cli/AC1.3-long.sh', '# qa: AC1.3\necho QA-CHECK\nyes x | head -c 1500000\necho the-end-error >&2\nexit 1\n');
  const [t] = qa(env, ['bug-test', 'qa/cli/AC1.3-long.sh']).json.tests;
  assert.equal(t.failedAt, 'check');
  assert.match(t.error, /the-end-error/);
});

test('bugs: the next id, a rerun line, and an open report whose test is missing', () => {
  const env = setup();
  let r = qa(env, ['bugs']);
  assert.equal(r.json.next, 'BUG-2');
  assert.match(r.json.bugs[0].rerun, /qa\.mjs bug-test qa\/cli\/bugs\/BUG-1-add-empty\.sh$/);
  edit(env, BUG_REPORT, BUG_TEST, 'qa/cli/bugs/BUG-1-gone.sh');
  r = qa(env, ['bugs']);
  assert.equal(r.code, 1);
  assert.match(r.json.bugs[0].problems.join(), /does not exist/);
});

test('a fixed bug whose test is gone fails the run as broken; a wontfix test is no orphan', () => {
  const env = setup();
  edit(env, BUG_REPORT, 'status: open', 'status: fixed');
  edit(env, BUG_REPORT, BUG_TEST, 'qa/cli/bugs/BUG-1-gone.sh');
  let r = qa(env, ['run']);
  assert.equal(r.json.summary.broken, 1);
  assert.equal(r.json.summary.failed, 1, 'the regression guard is gone, so the run is not failed 0');
  assert.match(r.json.failing.find((f) => f.bug === 'BUG-1').error, /does not exist/);
  edit(env, BUG_REPORT, 'qa/cli/bugs/BUG-1-gone.sh', BUG_TEST);
  edit(env, BUG_REPORT, 'status: fixed', 'status: wontfix');
  r = qa(env, ['run']);
  assert.equal(r.json.summary.failed, 0);
  assert.equal(r.json.orphans, undefined, 'a wontfix report still names its test');
});

test('a sandbox the scenario left read-only is still removed, and its result kept', () => {
  const env = setup();
  write(env, 'qa/cli/AC1.3-readonly.sh', '# qa: AC1.3\nmkdir -p "$HOME/go/x" && touch "$HOME/go/x/f" && chmod 555 "$HOME/go/x"\necho QA-CHECK\n');
  const r = qa(env, ['bug-test', 'qa/cli/AC1.3-readonly.sh']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.tests[0].status, 'passed');
  assert.deepEqual(readdirSync(env.tmp).filter((n) => n.startsWith('qa-cli-')), []);
});

test('git over ssh in a scenario gets no config, key, agent or known host of the real ~/.ssh', () => {
  const env = setup();
  writeFileSync(join(env.bin, 'ssh'), `#!/bin/sh\necho "$*" >> "${join(env.dir, 'ssh-calls.log')}"\nexit 1\n`);
  chmodSync(join(env.bin, 'ssh'), 0o755);
  write(env, 'qa/cli/AC1.3-ssh.sh', '# qa: AC1.3\ngit clone -q git@example.invalid:team/app.git 2>/dev/null\necho QA-CHECK\n');
  assert.equal(qa(env, ['bug-test', 'qa/cli/AC1.3-ssh.sh']).json.tests[0].status, 'passed');
  const args = readFileSync(join(env.dir, 'ssh-calls.log'), 'utf8');
  for (const o of ['-F /dev/null', 'IdentityFile=none', 'IdentitiesOnly=yes', 'IdentityAgent=none', 'GlobalKnownHostsFile=/dev/null']) assert.ok(args.includes(o), `${o} in: ${args}`);
  const known = args.match(/UserKnownHostsFile=(\S+)/)[1];
  assert.ok(known.endsWith('/home/known_hosts') && !known.startsWith(env.home), known);
});

test('sandbox: a hand-probe sandbox with its env printed and the cli-env values hidden', () => {
  const env = setup();
  edit(env, 'qa/requirements.md', 'cli: ', 'cli-env: [SECRET_TOKEN]\ncli: ');
  const r = qa(env, ['sandbox'], { SECRET_TOKEN: 'hide-me' });
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.env.SECRET_TOKEN, '<from your environment>');
  assert.doesNotMatch(r.stdout, /hide-me/);
  assert.equal(r.json.env.HOME, join(r.json.dir, 'home'));
  assert.doesNotMatch(readFileSync(join(r.json.dir, 'enter.sh'), 'utf8'), /hide-me/, 'enter.sh takes the secret from its caller, never holds it');
  const probe = spawnSync('sh', [join(r.json.dir, 'enter.sh')], { input: 'echo "$HOME|$SECRET_TOKEN"; $QA_CLI add hi\n', encoding: 'utf8', env: { PATH: env.PATH, SECRET_TOKEN: 'hide-me' } });
  assert.equal(probe.stdout, `${join(r.json.dir, 'home')}|hide-me\n1\n`, probe.stderr);
  assert.ok(existsSync(join(r.json.dir, 'home', '.local', 'share', 'notes', 'notes.txt')));
});

// A fake real `claude`: it writes its arguments, its HOME and its CLAUDE_CONFIG_DIR, one line per call.
function fakeClaude(env) {
  writeFileSync(join(env.bin, 'claude'), `#!/bin/sh\necho "$HOME|$CLAUDE_CONFIG_DIR|$*" >> "${join(env.dir, 'claude-calls.log')}"\necho fake-answer\n`);
  chmodSync(join(env.bin, 'claude'), 0o755);
  return () => (existsSync(join(env.dir, 'claude-calls.log')) ? readFileSync(join(env.dir, 'claude-calls.log'), 'utf8').trim().split('\n') : []);
}
function pluginUnderTest(env, keys) {
  write(env, 'plugin/.claude-plugin/plugin.json', '{"name":"example"}\n');
  edit(env, 'qa/requirements.md', 'cli: ', `cli-plugin: plugin\n${keys}cli: `);
}

test('with cli-plugin, every call but a free one is a capped session: --print, the plugin, one budget, no saved session', () => {
  const env = setup();
  const calls = fakeClaude(env);
  pluginUnderTest(env, 'cli-sessions: 5\ncli-budget-usd: 0.25\n');
  write(env, 'qa/cli/AC1.3-sessions.sh', [
    '# qa: AC1.3',
    'claude --version',
    'claude plugin validate x',
    'claude plugin eval . 2>"$QA_ROOT/eval.err"; echo "eval=$?" > "$QA_ROOT/eval.code"',
    'claude -p "first" --output-format json',
    'claude --print "second" --max-budget-usd 0.1 --max-budget-usd 100',
    'claude big --max-budget-usd=50 --max-budget-usd 100',
    'claude --output-format json hi -- --max-budget-usd 9',
    'claude -pc again',
    'claude -p "sixth" 2>"$QA_ROOT/sixth.err"; echo "sixth=$?" > "$QA_ROOT/sixth.code"',
    'echo QA-CHECK',
  ].join('\n'));
  const r = qa(env, ['run', '--yes-spend', '1.25']);
  assert.equal(r.json.summary.failed, 0, JSON.stringify(r.json.failing));
  assert.deepEqual(r.json.cost, { plugin: true, sessions: 5, cap: 5, budgetUsd: 0.25, atMostUsd: 1.25 });
  const c = calls();
  assert.equal(c.length, 7, 'the call over the cap never reached claude');
  const [home, config] = c[2].split('|');
  assert.ok(!home.startsWith(env.home) && home.endsWith('/home'), home);
  assert.equal(config, join(home, '.claude'));
  const head = (usd) => `--print --max-budget-usd ${usd} --plugin-dir ${join(env.root, 'plugin')} --no-session-persistence`;
  assert.deepEqual(c.map((l) => l.split('|')[2]), [
    '--version',
    'plugin validate x',
    `${head(0.25)} -p first --output-format json`,
    `${head(0.1)} --print second`,
    `${head(0.25)} big`,
    `${head(0.25)} --output-format json hi -- --max-budget-usd 9`,
    `${head(0.25)} -pc again`,
  ], 'free calls go through; a call with no -p, a -p in a cluster and every budget flag are caught; nothing after -- is changed');
  assert.equal(readFileSync(join(env.root, 'sixth.code'), 'utf8').trim(), 'sixth=97');
  assert.equal(readFileSync(join(env.root, 'eval.code'), 'utf8').trim(), 'eval=97', 'plugin eval spends and is refused, not passed as free');
  assert.match(readFileSync(join(env.root, 'eval.err'), 'utf8'), /claude plugin eval can start paid sessions/);
  assert.match(readFileSync(join(env.root, 'sixth.err'), 'utf8'), /cap of 5 headless Claude Code sessions is reached/);
  assert.match(qa(env, ['report']).json.body, /Cost: 5 headless Claude Code sessions \(cap 5\), each capped at \$0\.25: at most \$1\.25\./);
});

test('with cli-plugin, sandbox, run and bug-test start nothing until --yes-spend covers the most they can spend', () => {
  const env = setup();
  const calls = fakeClaude(env);
  pluginUnderTest(env, 'cli-sessions: 2\n');
  write(env, 'qa/cli/AC1.3-one.sh', '# qa: AC1.3\nclaude -p hi || exit 1\necho QA-CHECK\n');
  let r = qa(env, ['run']);
  assert.equal(r.code, 4);
  assert.equal(r.json.atMostUsd, 1);
  assert.match(r.json.message, /up to \$1 .*cli-sessions 2 × cli-budget-usd \$0\.5.*no --yes-spend was given; nothing ran/);
  assert.ok(!existsSync(join(env.root, '.qa-cli', 'run.json')), 'nothing ran');
  assert.equal(qa(env, ['run', '--yes-spend', '0.99']).code, 4, 'a figure below the most is no yes');
  assert.equal(qa(env, ['run', '--yes-spend', 'all']).code, 4, 'a word is no figure');
  r = qa(env, ['bug-test', 'qa/cli/AC1.3-one.sh', '--repeat', '3', '--yes-spend', '1']);
  assert.equal(r.code, 4);
  assert.equal(r.json.atMostUsd, 3, 'each repeat has a cap of its own, so the most is three times');
  assert.equal(qa(env, ['sandbox']).code, 4);
  assert.equal(calls().length, 0, 'no refused command reached claude');
  assert.equal(qa(env, ['sandbox', '--yes-spend', '1']).code, 0);
  r = qa(env, ['run', '--yes-spend', '1']);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.summary.failed, 0, JSON.stringify(r.json.failing));
  assert.equal(calls().length, 1, 'the approved run reached claude');
  assert.equal(qa(env, ['report', '--yes-spend', '1']).code, 1, 'the flag on a command that cannot spend is a typo, not a yes');
  edit(env, 'qa/requirements.md', 'cli-sessions: 2', 'cli-sessions: 1\ncli-budget-usd: 0.014');
  assert.equal(qa(env, ['run', '--yes-spend', '0.01']).json.atMostUsd, 0.02, 'the most is rounded up to the cent, never down');
  edit(env, 'qa/requirements.md', 'cli-sessions: 1\ncli-budget-usd: 0.014', 'cli-sessions: 0');
  assert.equal(qa(env, ['run']).code, 0, 'a run that cannot spend needs no yes');
});

test('calls side by side never pass the session cap, and each --repeat gets a cap of its own', () => {
  const env = setup();
  const calls = fakeClaude(env);
  pluginUnderTest(env, 'cli-sessions: 2\n');
  write(env, 'qa/cli/AC1.3-burst.sh', '# qa: AC1.3\nfor i in 1 2 3 4 5 6; do claude -p "$i" 2>/dev/null & done\nwait\necho QA-CHECK\n');
  assert.equal(qa(env, ['bug-test', 'qa/cli/AC1.3-burst.sh', '--yes-spend', '1']).json.cost.sessions, 2);
  assert.equal(calls().length, 2, 'only two of six calls at once reached claude');
  write(env, 'qa/cli/AC1.3-two.sh', '# qa: AC1.3\nclaude -p a && claude -p b || exit 1\necho QA-CHECK\n');
  const r = qa(env, ['bug-test', 'qa/cli/AC1.3-two.sh', '--repeat', '3', '--yes-spend', '3']);
  assert.deepEqual(r.json.tests.map((t) => t.status), ['passed', 'passed', 'passed'], JSON.stringify(r.json.tests));
  assert.equal(r.json.cost.sessions, 6);
});

test('qa.mjs run from inside a hand-probe sandbox reaches the real claude, not that sandbox\'s shim', () => {
  const env = setup();
  const calls = fakeClaude(env);
  pluginUnderTest(env, 'cli-sessions: 5\n');
  write(env, 'qa/cli/AC1.3-one.sh', '# qa: AC1.3\nclaude -p hi || exit 1\necho QA-CHECK\n');
  const box = qa(env, ['sandbox', '--yes-spend', '2.5']).json;
  const inner = spawnSync('sh', [join(box.dir, 'enter.sh')], { input: `${JSON.stringify(process.execPath)} ${JSON.stringify(QA)} bug-test qa/cli/AC1.3-one.sh --yes-spend 2.5 --root ${JSON.stringify(env.root)}\n`, encoding: 'utf8', env: { PATH: env.PATH } });
  const r = JSON.parse(inner.stdout);
  assert.equal(r.tests[0].status, 'passed', inner.stderr);
  assert.equal(r.cost.sessions, 1);
  assert.equal(calls().length, 1);
});

test('with cli-plugin and no claude installed, a headless call fails with exit 127 and says why', () => {
  const env = setup();
  pluginUnderTest(env, '');
  write(env, 'qa/cli/AC1.3-no-claude.sh', '# qa: AC1.3\nclaude -p hi 2>"$QA_ROOT/err"; echo $? > "$QA_ROOT/code"\necho QA-CHECK\n');
  qa(env, ['bug-test', 'qa/cli/AC1.3-no-claude.sh', '--yes-spend', '5']);
  assert.equal(readFileSync(join(env.root, 'code'), 'utf8').trim(), '127');
  assert.match(readFileSync(join(env.root, 'err'), 'utf8'), /Claude Code \(claude\) is not installed/);
});
