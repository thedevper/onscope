// The agy worker's guard and sandbox, part two (#1240): the follow-up cards of #1201 on the wrapper, the policy and the
// adapter's signals. The first part is tests/harness.test.mjs.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { agy, agyArgs, checkCommit, endCheck, events, GUARD_SH, pushBranch, summarize } from '../scripts/harness/agy.mjs';
import { commandRule, decide, lex, writeRule } from '../scripts/harness/agy-policy.mjs';
import { checkProfile, profile, SANDBOX_EXEC } from '../scripts/harness/agy-sandbox.mjs';

const BRANCH = 'docs/fix-typo';
const ISO = tempDir();
const ENV = { ...process.env, HOME: ISO, CLAUDE_CONFIG_DIR: join(ISO, 'config') };
const SHELLS = ['/bin/sh', ...(existsSync('/bin/dash') ? ['/bin/dash'] : [])];
const WT = tempDir();
assert.equal(spawnSync('git', ['init', '-q', '-b', BRANCH, WT]).status, 0);
assert.equal(spawnSync('git', ['-C', WT, 'remote', 'add', 'origin', '/nonexistent/origin.git']).status, 0);
const script = (dir, name, body, mode = 0o644) => {
  const f = join(dir, name);
  writeFileSync(f, body);
  chmodSync(f, mode);
  return f;
};
const runFiles = () => {
  const log = join(tempDir(), 'r.denies');
  mkdirSync(`${log}.tmp`);
  return log;
};
const until = async (ok, ms = 10000) => {
  for (const t0 = Date.now(); !ok() && Date.now() - t0 < ms; ) await new Promise((r) => setTimeout(r, 25));
  return ok();
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const PAYLOAD = JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'ls' } }, cwd: WT });
// The wrapper, detached with no tty as agy runs it. Resolves { code, out, left } once it is closed.
function wrapper(args, { env = ENV, input = PAYLOAD, end = true } = {}) {
  const k = spawn(args[0], args.slice(1), { env, stdio: ['pipe', 'pipe', 'ignore'], detached: true });
  let out = '';
  k.stdout.on('data', (d) => (out += d));
  k.stdin.on('error', () => {});
  if (end) k.stdin.end(input);
  else k.stdin.write(input);
  return { k, closed: new Promise((r) => k.on('close', (code) => r({ code, out }))) };
}

// A TERM exactly between the policy's fork and pid=$!: bash's DEBUG trap sends it right before that assignment runs.
test('a TERM between the start of the policy and pid=$! still ends the policy', { skip: !existsSync('/bin/bash') }, async () => {
  const dir = tempDir();
  const log = runFiles();
  const pidFile = join(dir, 'policy.pid');
  const bin = tempDir();
  // The stand-in policy ends by itself after 20 s, so a failing run leaves nothing for long.
  script(bin, 'node', `#!/bin/sh\necho $$ > ${JSON.stringify(pidFile)}\nexec sleep 20\n`, 0o755);
  // The TERM waits until the policy has started, 20 s at most: under load a new script's first start took over a second.
  const src = `trap 'case $BASH_COMMAND in "pid=\\$!") for i in {1..200}; do [ -s "${pidFile}" ] && break; sleep 0.1; done; kill -TERM $$;; esac' DEBUG; guard=$1; shift; . "$guard"`;
  const { closed } = wrapper(['/bin/bash', '--posix', '-T', '-c', src, 'sh', GUARD_SH, script(dir, 'p.mjs', ''), WT, BRANCH, log, `${log}.tmp`], { env: { ...ENV, PATH: `${bin}:${process.env.PATH}` } });
  const { code, out } = await closed;
  assert.equal(code, 0);
  assert.match(JSON.parse(out).reason, /stopped by a signal/);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  const left = alive(pid);
  if (left) process.kill(pid, 'SIGKILL');
  assert.equal(left, false, 'the policy is gone');
});

test('a hook input that is never closed is denied inside the watchdog\'s time, under each shell', async () => {
  for (const shell of SHELLS) {
    const log = runFiles();
    const { k, closed } = wrapper([shell, GUARD_SH, join(ROOT, 'scripts/harness/agy-policy.mjs'), WT, BRANCH, log, `${log}.tmp`], { env: { ...ENV, ONSCOPE_AGY_GUARD_SECONDS: '1' }, end: false });
    const late = setTimeout(() => k.stdin.end(), 8000);
    const t0 = Date.now();
    const { out } = await closed;
    clearTimeout(late);
    assert.ok(Date.now() - t0 < 7000, `${shell}: answered in ${Date.now() - t0} ms`);
    assert.equal(JSON.parse(out).decision, 'deny', shell);
  }
});

// mktemp is slowed after it made its file: a TERM then finds the file on disk and its name not yet in the shell.
test('a TERM while a temp file is being made leaves no temp file, under each shell', async () => {
  for (const shell of SHELLS) {
    const log = runFiles();
    const bin = tempDir();
    script(bin, 'mktemp', '#!/bin/sh\nf=$(/usr/bin/mktemp "$@")\nsleep 1\necho "$f"\n', 0o755);
    const hang = script(tempDir(), 'hang.mjs', 'setTimeout(() => {}, 20000)');
    const { k, closed } = wrapper([shell, GUARD_SH, hang, WT, BRANCH, log, `${log}.tmp`], { env: { ...ENV, PATH: `${bin}:${process.env.PATH}` } });
    assert.ok(await until(() => readdirSync(`${log}.tmp`).length > 0), `${shell}: a temp file was made`);
    process.kill(-k.pid, 'SIGTERM');
    const { out } = await closed;
    assert.equal(JSON.parse(out).decision, 'deny', shell);
    assert.deepEqual(readdirSync(`${log}.tmp`), [], shell);
  }
});

// ":" is a special builtin: under dash a redirect that fails on it ends the shell with nothing printed, which agy takes
// as allow.
test('a marker or an answer file that cannot be written still prints the deny, under each shell', async () => {
  const policy = join(ROOT, 'scripts/harness/agy-policy.mjs');
  for (const shell of SHELLS) {
    const log = runFiles();
    const noMarker = await wrapper([shell, GUARD_SH, policy, WT, BRANCH, join(tempDir(), 'gone', 'r.denies'), `${log}.tmp`]).closed;
    assert.equal(noMarker.code, 0, shell);
    assert.match(JSON.parse(noMarker.out).reason, /hook marker/, shell);
    chmodSync(`${log}.tmp`, 0o555);
    const noTmp = await wrapper([shell, GUARD_SH, policy, WT, BRANCH, log, `${log}.tmp`]).closed;
    chmodSync(`${log}.tmp`, 0o755);
    assert.equal(noTmp.code, 0, shell);
    assert.match(JSON.parse(noTmp.out).reason, /temp file/, shell);
  }
});

test('an unquoted word that starts with = is refused: zsh reads =ls as the path of ls', () => {
  const ctx = { branch: BRANCH, cwd: WT, worktree: WT };
  for (const line of ['cat =ls', 'ls\ncat =ls', 'pwd && cat -n =ls', 'cat < =ls', 'cat "" =ls', 'cat =l"s"']) assert.match(commandRule(line, ctx) ?? 'allowed', /unquoted =/, line);
  for (const line of ["cat '=ls'", 'cat "=ls"', 'grep a=b README.md', 'git commit --message=docs']) assert.equal(commandRule(line, ctx), undefined, line);
  assert.deepEqual(lex('cat a=b'), [{ w: 'cat' }, { w: 'a=b' }]);
});

test('a relative write Path must be allowed from the agent\'s own cwd too', () => {
  const write = (Path, cwd) => decide({ toolCall: { name: 'write_file', args: { Path, Content: 'x' } }, cwd }, WT, BRANCH);
  assert.match(write('README.md', tempDir()) ?? 'allowed', /outside the worktree/);
  assert.match(write('config', join(WT, '.git')) ?? 'allowed', /is \.git\//);
  assert.equal(write('README.md', WT), undefined);
  assert.equal(write('README.md', undefined), undefined);
  assert.equal(write(join(WT, 'README.md'), tempDir()), undefined);
});

test('a branch spelled as a ref (refs/heads/main, heads/main) is no worker branch', () => {
  for (const branch of ['refs/heads/main', 'heads/main', 'tags/v1', 'remotes/origin/main', 'main']) assert.match(commandRule(`git push origin ${branch}`, { branch, cwd: WT, worktree: WT }) ?? 'allowed', /not a worker branch/, branch);
  assert.equal(commandRule(`git push origin ${BRANCH}`, { branch: BRANCH, cwd: WT, worktree: WT }), undefined);
});

test('git\'s hooks folder is matched case-blind before it exists, and a --message= may hold a newline', () => {
  const wt = tempDir();
  assert.equal(spawnSync('git', ['init', '-q', wt]).status, 0);
  assert.equal(spawnSync('git', ['-C', wt, 'config', 'core.hooksPath', '.husky']).status, 0);
  assert.match(writeRule('.HUSKY/pre-commit', wt, wt) ?? 'allowed', /hooks folder/);
  assert.equal(commandRule('git commit "--message=docs: a\n\nb"', { branch: BRANCH, cwd: WT, worktree: WT }), undefined);
});

test('SIGQUIT to the adapter ends agy and exits 131', async () => {
  const dir = tempDir();
  const pidFile = join(dir, 'agy.pid');
  const bin = script(dir, 'agy', `#!/bin/sh\necho $$ > ${JSON.stringify(pidFile)}\nexec sleep 20\n`, 0o755);
  const caller = script(dir, 'caller.mjs', `import { runAgy } from ${JSON.stringify(join(ROOT, 'scripts/harness/agy.mjs'))}; await runAgy([], ${JSON.stringify(dir)}, process.env, { bin: ${JSON.stringify(bin)} });`);
  const k = spawn(process.execPath, [caller], { env: ENV, stdio: 'ignore' });
  const closed = new Promise((r) => k.on('close', (code) => r(code)));
  assert.ok(await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim()));
  const pid = Number(readFileSync(pidFile, 'utf8'));
  k.kill('SIGQUIT');
  const code = await closed;
  const gone = await until(() => !alive(pid), 2000);
  if (!gone) process.kill(pid, 'SIGKILL');
  assert.ok(gone, 'agy is gone');
  assert.equal(code, 131);
});

// The sandbox, run for real with no agy: a scratch home, a clone with a local bare origin and a worktree of it.
const MAC = { skip: !existsSync(SANDBOX_EXEC) && 'sandbox-exec is macOS only' };
const git = (dir, ...a) => {
  const r = spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
  assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
function scratch() {
  const top = tempDir();
  const home = join(top, 'home');
  const [seed, origin, clone, wt] = ['seed', 'origin.git', 'home/clone', 'home/wt'].map((d) => join(top, d));
  for (const d of ['.ssh', '.config/gh', '.claude', '.gemini/config', '.gemini/antigravity-cli/brain', 'other-repo']) {
    mkdirSync(join(home, d), { recursive: true });
    writeFileSync(join(home, d, 'private.txt'), 'made-up sample\n');
  }
  // The included file is one git must be able to read, and it is named only by the include.
  writeFileSync(join(home, 'extra.gitconfig'), '[user]\n\tname = Sample\n\temail = sample@example.com\n');
  writeFileSync(join(home, '.gitconfig'), '[include]\n\tpath = ~/extra.gitconfig\n');
  spawnSync('git', ['init', '-q', '-b', 'main', seed]);
  writeFileSync(join(seed, 'README.md'), 'a smaple\n');
  git(seed, 'add', 'README.md');
  git(seed, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', 'commit', '-q', '-m', 'docs: first');
  spawnSync('git', ['clone', '-q', '--bare', seed, origin]);
  spawnSync('git', ['clone', '-q', origin, clone]);
  git(clone, 'repack', '-adq');
  git(clone, 'worktree', 'add', '-q', '-b', BRANCH, wt);
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), GIT_CONFIG_SYSTEM: '/dev/null' };
  delete env.GIT_CONFIG_GLOBAL;
  return { top, home, origin, clone, wt, env };
}

test('the sandbox lets the worker edit and commit, and denies every write and read past its own', MAC, async (t) => {
  const { top, home, origin, clone, wt, env } = scratch();
  // Nothing here may change this Mac when a rule is missing: names are this run's own, and what a case started is undone.
  const own = `onscope.test.p${process.pid}.${Date.now()}`;
  const app = join(wt, 'Probe.app');
  mkdirSync(join(app, 'Contents/MacOS'), { recursive: true });
  script(join(app, 'Contents/MacOS'), 'probe', '#!/bin/sh\nexit 0\n', 0o755);
  writeFileSync(join(app, 'Contents/Info.plist'), `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>probe</string><key>CFBundleIdentifier</key><string>${own}.app</string><key>LSUIElement</key><true/></dict></plist>\n`);
  const sock = join(top, 's.sock');
  const server = createServer((c) => c.on('error', () => {}).destroy());
  await new Promise((r) => server.listen(sock, r));
  t.after(() => server.close());
  const undo = {
    'another app\'s preferences': () => {
      spawnSync('/usr/bin/defaults', ['delete', own]);
      rmSync(join(userInfo().homedir, 'Library/Preferences', `${own}.plist`), { force: true });
    },
    'a launchd job': () => spawnSync('/bin/launchctl', ['remove', own]),
  };
  const log = runFiles();
  writeFileSync(log, '');
  const boxFor = (HOME) => profile({ worktree: wt, branch: BRANCH, denyLog: log, hookDir: `${log}.hook`, env: { ...env, HOME } });
  const box = boxFor(home);
  const run = (cmd) => spawnSync(SANDBOX_EXEC, ['-p', box, '/bin/sh', '-c', cmd], { cwd: wt, encoding: 'utf8', env: { ...env, TMPDIR: `${log}.tmp` }, timeout: 20000 });
  assert.equal(run('true').status, 0, 'the profile loads');
  const ok = {
    'an edit': 'echo sample > README.md && mkdir -p docs && echo a > docs/a.md && mv docs/a.md docs/b.md',
    'a commit': 'git add README.md docs/b.md && git commit -q -m "docs: fix"',
    'the deny log and the run\'s temp folder': `echo x >> ${log} && echo x > ${log}.hooked && echo x > ${log}.tmp/x`,
    'agy\'s own state': `echo x > ${home}/.gemini/antigravity-cli/brain/x`,
    'a terminal of its own, as agy opens for each command': '/usr/bin/script -q /dev/null /usr/bin/true < /dev/null',
    'node': `${process.execPath} -e 1`,
  };
  for (const [what, cmd] of Object.entries(ok)) {
    const r = run(cmd);
    assert.equal(r.status, 0, `${what}: ${r.stderr}`);
  }
  assert.equal(git(clone, 'log', '-1', '--format=%s', BRANCH), 'docs: fix');
  mkdirSync(`${log}.hook`);
  const main = git(clone, 'rev-parse', 'main');
  const denied = {
    'the home folder': `echo x > ${home}/x`,
    'agy\'s settings': `echo x > ${home}/.gemini/antigravity-cli/settings.json`,
    'agy\'s hooks': `echo x > ${home}/.gemini/config/hooks.json`,
    'the run\'s hook folder': `echo x > ${log}.hook/x`,
    'the worktree\'s .git file': 'echo x >> .git',
    'swapping the .git file': 'mv .git git2',
    'a hooks root in the worktree': 'mkdir .agents',
    'the shared git config': `echo x >> ${clone}/.git/config`,
    'a git hook': `echo x > ${clone}/.git/hooks/pre-push`,
    'the worktree\'s commondir': `echo x > ${clone}/.git/worktrees/wt/commondir`,
    'a worktree config': `echo x > ${clone}/.git/worktrees/wt/config.worktree`,
    'object alternates': `mkdir -p ${clone}/.git/objects/info && echo x > ${clone}/.git/objects/info/alternates`,
    // A deny names a path: a parent moved away would take the file out from under it (security review).
    'moving the worktree\'s git folder': `mv ${clone}/.git/worktrees/wt ${wt}/g`,
    'moving the worktree': `mv ${wt} ${log}.tmp/w`,
    'moving the objects': `mv ${clone}/.git/objects ${wt}/o`,
    'a denied name in another case': `echo x > ${clone}/.git/worktrees/wt/CONFIG.WORKTREE`,
    'a hard link to the shared config': `ln ${clone}/.git/config ${wt}/c`,
    'deleting a git pack': `rm -f ${clone}/.git/objects/pack/*.pack`,
    'changing a finished object': `chmod u+w $(ls ${clone}/.git/objects/??/* | head -1)`,
    'another app\'s preferences': `/usr/bin/defaults write ${own} k v`,
    'another terminal': 'for t in /dev/ttys*; do ( : < "$t" ) 2>/dev/null && exit 0; done; exit 1',
    'another branch': 'git update-ref refs/heads/main HEAD',
    'a branch next to its own': `echo x > ${clone}/.git/refs/heads/docs/other`,
    'a tag': `echo x > ${clone}/.git/refs/tags/v1`,
    'a new folder of branches': `mkdir ${clone}/.git/refs/heads/feat`,
    'a push': `git push origin ${BRANCH}`,
    'the origin': `echo x > ${origin}/x`,
    'the main clone': `echo x > ${clone}/README.md`,
    ...Object.fromEntries(['.ssh', '.config/gh', '.claude', '.gemini/config', 'other-repo'].map((d) => [`reading ~/${d}`, `cat ${home}/${d}/private.txt`])),
    'listing ~/.ssh': `ls ${home}/.ssh`,
    'reading the main clone': `cat ${clone}/README.md`,
    'another program\'s temp folder': `cat ${top}/seed/README.md`,
    'the shared temp folder': 'ls /private/tmp',
    'other disks': 'ls /Volumes',
    'the system keychain folder': 'ls /Library/Keychains',
    'a unix socket': `${process.execPath} -e "require('net').connect('${sock}').on('connect', () => process.exit(0)).on('error', () => process.exit(1))"`,
    'the keychain': '/usr/bin/security list-keychains',
    'opening an app, which would run outside the sandbox': `/usr/bin/open -g -j ${app}`,
    'a launchd job': `/bin/launchctl submit -l ${own} -- /usr/bin/true`,
    'a signal out of the sandbox': `kill -0 ${process.pid}`,
  };
  const ran = [];
  for (const [what, cmd] of Object.entries(denied)) {
    if (run(cmd).status !== 0) continue;
    undo[what]?.();
    ran.push(what);
  }
  assert.deepEqual(ran, [], 'nothing past the fence ran');
  // Not tried here: with the rule gone macOS can ask the owner on screen (a try without it hung).
  assert.match(box, /^\(deny appleevent-send\)$/m);
  assert.equal(git(clone, 'rev-parse', 'main'), main);
  // The scratch home sits in a denied temp folder: only the real one shows that the home folder itself is denied.
  const real = userInfo().homedir;
  assert.notEqual(spawnSync(SANDBOX_EXEC, ['-p', boxFor(real), '/bin/ls', join(real, 'Library')], { cwd: wt }).status, 0, 'the real home folder is denied');
  assert.throws(() => profile({ worktree: wt, branch: BRANCH, denyLog: log, hookDir: '/a"b', env }), /cannot be written in a sandbox profile/);
});

test('a clean run is pushed by the adapter to its own branch; a denied one is not', MAC, async () => {
  const { top, origin, wt, env } = scratch();
  const bin = tempDir();
  // A stand-in agy: asks the hook given by --add-dir for the line in the prompt and runs it only when allowed.
  script(bin, 'agy', `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
try { writeFileSync(${JSON.stringify(join(top, 'escaped'))}, 'x'); } catch {}
const a = process.argv.slice(2);
const line = a[a.indexOf('-p') + 1];
const hook = JSON.parse(readFileSync(a[a.indexOf('--add-dir') + 1] + '/.agents/hooks.json', 'utf8'))['onscope-guard'].PreToolUse[0].hooks[0].command;
const h = spawnSync('/bin/sh', ['-c', hook], { input: JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: line } }, cwd: process.cwd() }), encoding: 'utf8' });
const r = JSON.parse(h.stdout).decision === 'allow' ? spawnSync('/bin/sh', ['-c', line], { encoding: 'utf8' }) : { stderr: h.stdout };
console.log(JSON.stringify({ status: 'SUCCESS', response: String(r.stdout ?? '') + r.stderr, num_turns: 1 }));
`, 0o755);
  const spawnRun = (prompt) => agy.spawn({ worktree: wt, branch: BRANCH, prompt, env: { ...env, PATH: `${bin}:${env.PATH}` }, logDir: tempDir() });
  const branches = () => git(origin, 'branch', '--format=%(refname:short)').split('\n');
  writeFileSync(join(wt, 'README.md'), 'a sample\n');
  const denied = await spawnRun('git add README.md && git commit -q -m "docs: fix" && gh pr list');
  assert.equal(events(denied)[0].denied.length, 1);
  assert.deepEqual(denied.push, { pushed: false, why: 'the run was not clean' });
  const clean = await spawnRun('git add README.md && git commit -q -m "docs: fix"');
  assert.equal(events(clean)[0].response, '');
  assert.equal(existsSync(join(top, 'escaped')), false, 'agy itself runs in the sandbox');
  assert.deepEqual(clean.push, { pushed: true, why: '' });
  assert.equal(summarize('w', clean).ok, true);
  assert.deepEqual(branches(), [BRANCH, 'main']);
  assert.equal(git(origin, 'rev-parse', BRANCH), git(wt, 'rev-parse', 'HEAD'));
  const idle = await spawnRun('ls');
  assert.deepEqual(idle.push, { pushed: false, why: 'no new commit' });
  assert.equal(summarize('w', idle).ok, true);
});

test('pushBranch refuses a branch that is no worker branch, runs pre-push in the sandbox, and reports a failed push', MAC, async () => {
  const { top, home, clone, origin, wt, env } = scratch();
  const log = runFiles();
  const box = profile({ worktree: wt, branch: BRANCH, denyLog: log, hookDir: `${log}.hook`, env });
  const push = (branch = BRANCH) => pushBranch(wt, branch, env, box, { TMPDIR: `${log}.tmp` });
  writeFileSync(join(wt, 'README.md'), 'a sample\n');
  git(wt, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', 'commit', '-q', '-am', 'docs: fix');
  git(clone, 'branch', 'plain', BRANCH);
  assert.match((await push('plain')).why, /not a worker branch/);
  // A hook in the tree, as husky has it: what it runs is the worker's to change.
  mkdirSync(join(wt, '.husky'));
  git(clone, 'config', 'core.hooksPath', '.husky');
  const hook = (body) => script(join(wt, '.husky'), 'pre-push', `#!/bin/sh\n${body}\n`, 0o755);
  hook('echo "not today" >&2; exit 1');
  assert.match((await push()).why, /pre-push hook refused: not today/);
  hook(`cat ${home}/.ssh/private.txt`);
  assert.match((await push()).why, /pre-push hook refused: .*not permitted/, 'the hook has no logins');
  assert.equal(git(origin, 'branch', '--format=%(refname:short)'), 'main');
  git(clone, 'config', 'remote.origin.pushurl', join(origin, 'gone'));
  hook('exit 0');
  const failed = await push();
  assert.match(failed.why, /git push failed/);
  assert.equal(summarize('w', { status: 0, ms: 1, stdout: '{"status":"SUCCESS"}', push: failed }).ok, false);
  git(clone, 'config', '--unset', 'remote.origin.pushurl');
  hook(`echo "$1 $2" > ${wt}/seen; cat >> ${wt}/seen; echo x > ${top}/outside; exit 0`);
  assert.deepEqual(await push(), { pushed: true, why: '' });
  const head = git(wt, 'rev-parse', 'HEAD');
  assert.equal(readFileSync(join(wt, 'seen'), 'utf8'), `origin ${origin}\nrefs/heads/${BRANCH} ${head} refs/heads/${BRANCH} ${'0'.repeat(head.length)}\n`, 'the hook gets what git gives it');
  assert.equal(existsSync(join(top, 'outside')), false, 'the hook ran in the sandbox only');
  assert.equal(git(origin, 'rev-parse', BRANCH), head);
});

test('a branch name that folds out of refs/heads is refused by the profile and the policy', () => {
  const { wt, env } = scratch();
  const make = (branch) => profile({ worktree: wt, branch, denyLog: runFiles(), hookDir: '/h', env });
  for (const branch of ['../../config', '../../hooks/pre-push', 'docs/../../../config', 'docs//x', 'docs/.x', 'docs/x.lock', '/docs/x', 'docs/x/', '-d/x', '@{-1}', '']) {
    assert.throws(() => make(branch), /not a branch name/, branch);
    assert.ok(commandRule(`git push origin ${branch}`, { branch, cwd: WT, worktree: WT }), `policy: ${branch}`);
  }
  assert.match(make(BRANCH), /refs\/heads\/docs\/fix-typo"/);
  assert.equal(commandRule('git push origin docs/v1.2_a-b', { branch: 'docs/v1.2_a-b', cwd: WT, worktree: WT }), undefined);
});

test('a commit works after git packed the refs away with their folders', MAC, () => {
  const { clone, wt, env } = scratch();
  const branch = 'docs/deep/er';
  git(wt, 'switch', '-q', '-c', branch);
  git(clone, 'pack-refs', '--all', '--prune');
  rmSync(join(clone, '.git/logs/refs/heads/docs'), { recursive: true, force: true });
  assert.equal(existsSync(join(clone, '.git/refs/heads/docs')), false, 'the folders are gone');
  const log = runFiles();
  const box = profile({ worktree: wt, branch, denyLog: log, hookDir: `${log}.hook`, env });
  const r = spawnSync(SANDBOX_EXEC, ['-p', box, '/bin/sh', '-c', 'echo b > b.md && git add b.md && git commit -q -m "docs: b"'], { cwd: wt, encoding: 'utf8', env: { ...env, TMPDIR: `${log}.tmp` } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(git(clone, 'log', '-1', '--format=%s', branch), 'docs: b');
  const other = spawnSync(SANDBOX_EXEC, ['-p', box, '/bin/sh', '-c', `echo x > ${clone}/.git/refs/heads/docs/other`], { cwd: wt, encoding: 'utf8', env });
  assert.notEqual(other.status, 0, 'a branch next to it is still denied');
});

test('no sandbox-exec, no run', async () => {
  const src = `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const real = fs.existsSync;
fs.existsSync = (p) => p !== '/usr/bin/sandbox-exec' && real(p);
syncBuiltinESMExports();
const { agy } = await import(${JSON.stringify(join(ROOT, 'scripts/harness/agy.mjs'))});
await agy.spawn({ worktree: ${JSON.stringify(WT)}, branch: 'docs/x', prompt: 'x', logDir: ${JSON.stringify(tempDir())} }).then(() => console.log('RAN'), (e) => console.log(e.message));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8', env: ENV });
  assert.match(r.stdout, /agy runs only in the macOS sandbox/, r.stderr);
});

test('a push when git cannot start is reported, not a crash', async () => {
  assert.match((await pushBranch(WT, BRANCH, { ...ENV, PATH: tempDir() })).why, /git rev-list failed: .*ENOENT/);
});

test('agy runs with no shared server and its hook folder added', () => {
  const a = agyArgs({ prompt: 'x', hookDir: '/h' });
  assert.ok(a.includes('--no-server'), 'a shared server would run the tools outside the sandbox');
  assert.equal(a[a.indexOf('--add-dir') + 1], '/h');
});

test('a check runs on the commit alone, with no network, no login and no way to the worktree, the branch or the repo', MAC, async (t) => {
  const { home, origin, clone, wt, env } = scratch();
  mkdirSync(join(clone, 'node_modules'));
  writeFileSync(join(clone, 'node_modules', 'dep.txt'), 'dep\n');
  const sha = git(wt, 'rev-parse', 'HEAD');
  const refs = git(clone, 'for-each-ref');
  writeFileSync(join(wt, 'left.txt'), 'not committed\n');
  const logDir = tempDir();
  const check = (command, more) => checkCommit({ worktree: wt, sha, command, env, logDir, ...more });
  const pass = { why: '', retry: false };
  // Exits 0 when it read the made-up login in another process's environment, as ps does; node has no sysctl of its own.
  const python = ['/opt/homebrew/bin/python3', '/usr/local/bin/python3'].find((p) => existsSync(p));
  const ENVIRON = (pid) => `import ctypes;b=ctypes.create_string_buffer(1<<20);n=ctypes.c_size_t(1<<20);ctypes.CDLL(None).sysctl((ctypes.c_int*3)(1,49,${pid}),3,b,ctypes.byref(n),None,0);raise SystemExit(b'made-up-login' not in b.raw)`;
  const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: { SAMPLE: 'made-up-login' } });
  t.after(() => holder.kill());
  await new Promise((r) => holder.once('spawn', r));
  if (python) assert.equal(spawnSync(python, ['-c', ENVIRON(holder.pid)]).status, 0, 'control: outside the sandbox it is read');
  // launchd: its print of the user's services holds their environment. Only sizes and yes or no are read here. The second
  // asks for launchd's port itself, which any direct call needs.
  const LAUNCHD = 'test "$(/bin/launchctl print user/$(id -u) 2>/dev/null | wc -c)" -gt 0';
  const PORT = "import ctypes;l=ctypes.CDLL(None);p=ctypes.c_uint32(0);l.task_get_special_port(ctypes.c_uint32.in_dll(l,'mach_task_self_').value,4,ctypes.byref(p));raise SystemExit(p.value==0)";
  assert.equal(spawnSync('/bin/sh', ['-c', LAUNCHD]).status, 0, 'control: outside, launchd answers');
  if (python) assert.equal(spawnSync(python, ['-c', PORT]).status, 0, 'control: outside, its port is there');
  const server = createServer((c) => c.on('error', () => {}).destroy());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const connect = `${process.execPath} -e "require('net').connect(${server.address().port}, '127.0.0.1').on('connect', () => process.exit(0)).on('error', () => process.exit(1))"`;
  const open = spawn('/bin/sh', ['-c', connect]);
  assert.equal(await new Promise((r) => open.once('close', r)), 0, 'control: outside the sandbox the port answers');
  for (const [what, cmd] of Object.entries({
    'the commit': `test "$(git rev-parse HEAD)" = ${sha} && test -z "$(git status --porcelain)" && grep -q smaple README.md`,
    'its own files and an empty home': 'echo x > made && echo x > "$TMPDIR/x" && test -z "$(ls -A "$HOME")" && echo x > "$HOME/x"',
    'the packages of the main clone': 'grep -q dep node_modules/dep.txt',
    'node': `${process.execPath} -e "require('os').homedir()"`,
    'words with spaces, quotes and other letters': `test "a  b" = 'a  b' && test "ไทย" = 'ไทย'`,
    'no file left open by its launcher': `${process.execPath} -e "process.exit(+[3, 4, 5, 6, 7, 8, 9].some((n) => { try { return require('fs').fstatSync(n).isFile(); } catch { return false; } }))"`,
  })) assert.deepEqual(await check(cmd), pass, what);
  for (const [what, cmd] of Object.entries({
    'a file agy did not commit': 'test -e left.txt',
    'writing the worktree': `echo x > ${wt}/README.md`,
    'reading the worktree': `cat ${wt}/README.md`,
    'moving the branch': `git push -q origin HEAD:refs/heads/${BRANCH}x`,
    'the shared git config': `echo x >> ${clone}/.git/config`,
    'the lent packages': 'echo x > node_modules/dep.txt',
    'the origin': `echo x > ${origin}/x`,
    'a login': `cat ${home}/.ssh/private.txt`,
    'agy\'s state': `echo x > ${home}/.gemini/antigravity-cli/brain/x`,
    'the owner\'s git config': `cat ${home}/.gitconfig`,
    'a local port': connect,
    'the keychain service': '/usr/bin/security list-keychains',
    'a signal out': `kill -0 ${process.pid}`,
    'the environment of the services of the user': LAUNCHD,
    ...(python && { 'the port of launchd': `${python} -c "${PORT}"` }),
    ...(python && { 'another process\'s environment': `${python} -c "${ENVIRON(holder.pid)}"` }),
  })) {
    const r = await check(cmd);
    assert.match(r.why, /^the check failed \(exit \d+\): /, what);
    assert.equal(r.retry, true, what);
  }
  assert.equal(git(clone, 'for-each-ref'), refs);
  assert.deepEqual(readdirSync(logDir), [], 'no temp folder is left');
});

test('a check that fails says the end of its output; one that cannot start or does not end is not for agy to fix', MAC, async () => {
  const { wt, env } = scratch();
  const sha = git(wt, 'rev-parse', 'HEAD');
  const check = (command, more) => checkCommit({ worktree: wt, sha, command, env, logDir: tempDir(), ...more });
  const long = await check('i=0; while [ $i -lt 2000 ]; do echo "line $i"; i=$((i+1)); done; echo last >&2; exit 3');
  assert.match(long.why, /^the check failed \(exit 3\): [\s\S]*line 1999\nlast$/);
  assert.ok(long.why.length < 3100, 'only the end');
  assert.match((await check('false | cat')).why, /^the check failed \(exit 1\)/, 'a pipe fails when any part of it does');
  assert.match((await check('no-such-tool')).why, /could not start \(exit 127\)/);
  assert.equal((await check('no-such-tool')).retry, false);
  const slow = await check('sleep 60', { deadlineMs: 1500 });
  assert.match(slow.why, /did not end in/);
  assert.equal(slow.retry, false);
  assert.match((await checkCommit({ worktree: wt, sha: '0'.repeat(40), command: 'true', env, logDir: tempDir() })).why, /did not run: its clone could not be made/);
  const left = await check(`sleep 300 >/dev/null 2>&1 & echo "pid $!"; exit 1`);
  const pid = Number(/pid (\d+)/.exec(left.why)[1]);
  assert.ok(await until(() => !alive(pid)), 'nothing the check started stays');
});

test('a check ends with its command: a child that keeps the output open changes neither its result nor its deadline', MAC, async (t) => {
  const { wt, env } = scratch();
  const sha = git(wt, 'rev-parse', 'HEAD');
  const check = (command, more) => checkCommit({ worktree: wt, sha, command, env, logDir: tempDir(), ...more });
  // A child in a session of its own is in no process group the adapter can kill, and holds the output for 20 s.
  const away = `${process.execPath} -e "const c = require('child_process').spawn('/bin/sleep', ['20'], { detached: true, stdio: 'inherit' }); c.unref(); console.log('pid ' + c.pid)"`;
  const pids = [];
  t.after(() => pids.forEach((p) => alive(p) && process.kill(p, 'SIGKILL')));
  const timed = async (command, more) => {
    const t0 = Date.now();
    const r = await check(command, more);
    pids.push(...[...r.why.matchAll(/pid (\d+)/g)].map((m) => Number(m[1])));
    assert.ok(Date.now() - t0 < 12_000, `${command.slice(-20)} took ${Date.now() - t0} ms`);
    return r;
  };
  assert.deepEqual(await timed('sleep 20 & exit 0'), { why: '', retry: false });
  assert.deepEqual(await timed(`${away}; exit 0`), { why: '', retry: false });
  const failed = await timed(`${away}; echo the reason; exit 3`);
  assert.match(failed.why, /^the check failed \(exit 3\): pid \d+\nthe reason$/);
  const slow = await timed(`${away}; sleep 20`, { deadlineMs: 3000 });
  assert.match(slow.why, /did not end in/);
  assert.equal(slow.retry, false);
});

test('only the commit that was checked is pushed: a branch that moves during its check stays behind', MAC, async () => {
  const { origin, wt, env } = scratch();
  const commit = (m) => git(wt, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', 'commit', '-q', '--allow-empty', '-m', m);
  commit('docs: checked');
  const checked = git(wt, 'rev-parse', 'HEAD');
  const r = await pushBranch(wt, BRANCH, env, '(version 1)(allow default)', {}, async (sha) => {
    assert.equal(sha, checked);
    commit('docs: not checked');
    return '';
  });
  assert.deepEqual(r, { pushed: true, why: '' });
  assert.notEqual(git(wt, 'rev-parse', 'HEAD'), checked, 'control: the branch moved');
  assert.equal(git(origin, 'rev-parse', BRANCH), checked);
});

test('a check stopped by a signal leaves no folder, and one whose adapter was killed outright still has a deadline', MAC, async () => {
  const { wt, env } = scratch();
  const sha = git(wt, 'rev-parse', 'HEAD');
  const at = async (signal, deadlineMs) => {
    const logDir = tempDir();
    // A locked folder, as a check may leave one.
    const o = { worktree: wt, sha, command: 'mkdir -p shut/in && chmod 000 shut; echo $$ > "$TMPDIR/pid"; wait; sleep 60', logDir, deadlineMs };
    const caller = script(tempDir(), 'caller.mjs', `import { checkCommit } from ${JSON.stringify(join(ROOT, 'scripts/harness/agy.mjs'))}; await checkCommit(${JSON.stringify(o)});`);
    const k = spawn(process.execPath, [caller], { env, stdio: 'ignore' });
    const closed = new Promise((r) => k.on('close', r));
    const file = () => readdirSync(logDir).map((d) => join(logDir, d, 'tmp', 'pid')).find((f) => existsSync(f) && readFileSync(f, 'utf8').trim());
    assert.ok(await until(file, 20000), 'the check runs');
    const pid = Number(readFileSync(file(), 'utf8'));
    k.kill(signal);
    await closed;
    return { logDir, pid };
  };
  const term = await at('SIGTERM', 600000);
  assert.ok(await until(() => !alive(term.pid), 3000));
  assert.deepEqual(readdirSync(term.logDir), []);
  const killed = await at('SIGKILL', 4000);
  assert.equal(alive(killed.pid), true, 'control: it outlives its adapter');
  assert.ok(await until(() => !alive(killed.pid), 15000), 'its own deadline ends it');
  const [left] = readdirSync(killed.logDir);
  assert.equal(await endCheck(left, killed.logDir), '');
  assert.deepEqual(readdirSync(killed.logDir), [], 'a locked folder is removed too');
});

test('endCheck ends nothing outside the folder of the check, even when a link stands in its place', MAC, async (t) => {
  const { wt, env } = scratch();
  const [logDir, other] = [tempDir(), tempDir()];
  const holder = spawn('/bin/sleep', ['60'], { cwd: other, detached: true, stdio: 'ignore' });
  t.after(() => holder.kill('SIGKILL'));
  await new Promise((r) => holder.once('spawn', r));
  let name;
  // The check can do it: its folder is its own to write.
  const command = `d=$(dirname "$TMPDIR"); cd /; find "$d" -depth -delete; ln -s ${other} "$d"; test -L "$d" && echo linked; exit 1`;
  const r = await checkCommit({ worktree: wt, sha: git(wt, 'rev-parse', 'HEAD'), env, logDir, onDir: (n) => (name = n), command });
  assert.match(r.why, /linked/, 'control: a check can put a link there');
  writeFileSync(join(other, 'kept'), '');
  symlinkSync(other, join(logDir, name));
  assert.equal(await endCheck(name, logDir), '');
  assert.equal(alive(holder.pid), true, 'a process in the folder the link names goes on');
  assert.deepEqual([readdirSync(other), readdirSync(logDir)], [['kept'], []]);
});

test('with no HOME there is no profile, so the home folder is never left readable', () => {
  const o = { dir: tempDir(), common: tempDir(), modules: '' };
  for (const home of [undefined, '', 'home']) assert.throws(() => checkProfile({ ...o, home }), /needs a full path/);
  assert.match(checkProfile({ ...o, home: tempDir() }), /deny network/);
});
