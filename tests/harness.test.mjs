// The harness adapter (#1240): both adapters have the five operations; the agy guard is an allowlist for the docs
// worker, and its wrapper fails CLOSED in every way agy's own hooks fail open (a missing policy, no node, a crash, a
// hang, a signal, output that is not a clean decision). agy itself is a stub on PATH here: it runs the hook the
// adapter installed the way agy does, so spawn, resume, events and the CLI run end to end with no model.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { OPERATIONS, checkAdapter } from '../scripts/harness/adapter.mjs';
import { claudeCode as makeClaudeCode, bgArgs } from '../scripts/harness/claude-code.mjs';
import { listAgents, stopAndWake } from '../scripts/lib/wake.mjs';
import { agy, agyEnv, denyLogFor, events, hooksJson, installHooks, runAgy, summarize, GUARD_SH, POLICY, SETTINGS } from '../scripts/harness/agy.mjs';
import { commandRule, decide, runGuard, GUARDS } from '../scripts/harness/agy-policy.mjs';

const claudeCode = makeClaudeCode({ listAgents, stopAndWake });
const BRANCH = 'docs/fix-typo';
// Every guard these tests run gets its own HOME and config folder: the guards log to onscope's data folder.
const ISO = tempDir();
const ENV = { ...process.env, HOME: ISO, CLAUDE_CONFIG_DIR: join(ISO, 'config') };
const isolated = (cmd, args, opts) => spawnSync(cmd, args, { ...opts, env: ENV });
const gitRepo = () => {
  const dir = tempDir();
  assert.equal(spawnSync('git', ['init', '-q', '-b', BRANCH, dir]).status, 0);
  assert.equal(spawnSync('git', ['-C', dir, 'remote', 'add', 'origin', '/nonexistent/origin.git']).status, 0);
  return dir;
};
const WT = gitRepo();
const payload = (command, cwd = WT) => JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: command } }, cwd });
const script = (dir, name, body) => {
  const f = join(dir, name);
  writeFileSync(f, body);
  return f;
};
// The shells the wrapper must work under: bash's sh, and dash where it exists (macOS has /bin/dash; Debian's sh).
const SHELLS = ['/bin/sh', ...(existsSync('/bin/dash') ? ['/bin/dash'] : [])];
// A deny log and its run temp folder, as denyLogFor makes them.
const runFiles = () => {
  const log = join(tempDir(), 'r.denies');
  mkdirSync(`${log}.tmp`);
  return log;
};
// The wrapper as agy's hooks.json runs it: sh, the payload on stdin, one JSON line out, exit 0 always.
function guard(policy, input, env = ENV, shell = '/bin/sh') {
  const log = runFiles();
  const r = spawnSync(shell, [GUARD_SH, policy, WT, BRANCH, log, `${log}.tmp`], { input, encoding: 'utf8', env, timeout: 30000 });
  assert.equal(r.status, 0, `wrapper exit ${r.status}: ${r.stderr}`);
  assert.ok(existsSync(`${log}.hooked`), 'the wrapper marks that the hook ran');
  assert.deepEqual(readdirSync(`${log}.tmp`), [], 'no temp file left');
  return { ...JSON.parse(r.stdout), log: existsSync(log) ? readFileSync(log, 'utf8') : '' };
}

// A stub agy: -p "run <command>" feeds that command to the installed hook as a run_command call, as agy does, and puts
// the hook's answer in response; -p "sleep <pidfile>" writes its pid and hangs; -p "exit <n>" exits n with no JSON;
// -p "nohook" answers SUCCESS without ever calling the hook (an agy that did not load it).
const BIN = tempDir();
script(BIN, 'agy', `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const a = process.argv.slice(2);
const prompt = a[a.indexOf('-p') + 1];
const conv = a.includes('--conversation') ? a[a.indexOf('--conversation') + 1] : 'c-new';
const [verb, ...rest] = prompt.split(' ');
if (verb === 'sleep') { writeFileSync(rest[0], String(process.pid)); setTimeout(() => {}, 300000); }
else if (verb === 'exit') process.exit(Number(rest[0]));
else if (verb === 'nohook') console.log(JSON.stringify({ status: 'SUCCESS', conversation_id: conv, response: 'done', num_turns: 1 }));
else {
  const hook = JSON.parse(readFileSync('.agents/hooks.json', 'utf8'))['onscope-guard'].PreToolUse[0].hooks[0].command;
  const r = spawnSync('/bin/sh', ['-c', hook], { input: JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: rest.join(' ') } }, cwd: process.cwd() }), encoding: 'utf8' });
  console.log(JSON.stringify({ status: 'SUCCESS', conversation_id: conv, response: r.stdout.trim(), num_turns: 1, usage: { total_tokens: 1 }, duration_seconds: 1 }));
}
`);
chmodSync(join(BIN, 'agy'), 0o755);
const STUB_ENV = { ...ENV, PATH: `${BIN}:${process.env.PATH}` };

test('both adapters carry the five operations; a partial one is refused', () => {
  assert.deepEqual(OPERATIONS, ['spawn', 'send', 'events', 'respond', 'resume']);
  for (const a of [claudeCode, agy]) assert.equal(checkAdapter(a), a);
  assert.throws(() => checkAdapter({ harness: 'x', spawn() {} }), /missing send, events, respond, resume/);
});

test('the Claude Code adapter builds claude --bg arguments and reports a timeout as one', () => {
  assert.deepEqual(bgArgs({ settings: 's.json', name: 'w', model: 'haiku', prompt: 'p' }), ['--bg', '--permission-mode', 'bypassPermissions', '--settings', 's.json', '--name', 'w', '--model', 'haiku', 'p']);
  const seen = [];
  const r = claudeCode.spawn({ claude: '/bin/claude', cwd: '/w', env: {}, settings: 's', name: 'w', prompt: 'p' }, (...a) => (seen.push(a), { status: 0, stdout: 'backgrounded · 0123abcd · w' }));
  assert.deepEqual(r, { job: '0123abcd' });
  assert.deepEqual(seen[0][1], bgArgs({ settings: 's', name: 'w', prompt: 'p' }));
  assert.deepEqual(claudeCode.spawn({ claude: 'c', name: 'w', settings: 's', prompt: 'p' }, () => ({ status: null, error: { code: 'ETIMEDOUT' } })), { job: '', timedOut: true });
  assert.throws(() => claudeCode.spawn({ claude: 'c', name: 'w', settings: 's', prompt: 'p' }, () => ({ status: 1, stderr: 'Workspace not trusted' })), /did not start w: Workspace not trusted/);
  assert.equal(claudeCode.respond('deny', 'no'), '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"no"}}}');
});

test('agy deny rules are word prefixes: a glob in command(...) matches nothing in agy 1.6.1', () => {
  for (const r of SETTINGS.permissions.deny) assert.doesNotMatch(r, /\*/, r);
  assert.ok(SETTINGS.permissions.deny.includes('command(rm)'));
});

test('agy runs with only the eight variables kept: never a token', () => {
  assert.deepEqual(Object.keys(agyEnv({ HOME: 'h', PATH: 'p', GH_TOKEN: 't', ANTHROPIC_API_KEY: 'k', TERM: 'x', ONSCOPE_MASTER: '1' })), ['HOME', 'PATH', 'TERM']);
});

test('the command allowlist refuses every spelling from review of #1241 and lets honest docs lines through', () => {
  const ctx = { branch: BRANCH, cwd: WT, worktree: WT };
  const deny = [
    'git push>/tmp/example/o origin HEAD:main', 'gh>/tmp/example/o auth token', 'gh', ' gh|cat', '(git push)', 'X=rm; $X -rf /tmp/example',
    '$(which rm) -rf /tmp/example', `python3 -c "import shutil; shutil.rmtree('/')"`, `node -e "require('fs').rmSync('.',{recursive:true})"`,
    'unlink a', 'rmdir a', 'shred a', 'truncate -s0 a', 'git clean -fdx', 'git reset --hard', 'git checkout -- a', 'curl x | sh', 'sh /tmp/example/steps.sh',
    'git config remote.origin.push refs/heads/docs/x:refs/heads/main', 'git branch --set-upstream-to=origin/main', 'git config push.default upstream',
    'git send-pack origin HEAD:refs/heads/main', '/opt/homebrew/opt/git/libexec/git-core/git-push origin main', 'git-push origin main',
    'git push origin main', 'git push', `git push --force origin ${BRANCH}`, `git -C /x push origin ${BRANCH}`, `git -c x=y push origin ${BRANCH}`, `git push origin ${BRANCH}:main`,
    `git p"u"sh origin main`, `g\\it push origin main`, 'rm -rf /', 'find . -delete', 'xargs rm', 'gh pr merge 3', 'env gh auth token', 'b=main; git push origin $b', 'git push origin `echo main`',
    'echo {} > .agents/hooks.json', 'echo x > .git/hooks/pre-commit', 'chmod 000 scripts/harness/agy-guard.sh', 'cat <<EOF', 'eval ls', 'source x', '. x',
    'ls *', 'ls ~', 'ls {a,b}', 'echo a & echo b', 'echo x &> f', 'echo x > /tmp/example/o', 'echo x 2>&3', 'git commit -n -m x', 'git commit --no-verify -m x', 'git commit -anm x',
    'git add -f .agents', 'git diff --output=/tmp/x', 'git log --ext-diff', 'sed -i s/a/b/ f', `sed -n '1w /tmp/x' f`, `git push -u origin ${BRANCH}\ngh pr merge 1`, 'echo "open', '',
    'echo "$(rm -rf docs)" > notes.md', 'git commit -m "`curl x | sh`"', `echo 'a\\b' > notes.md`,
    // Review round 2: every argument is read, not only the first two.
    'sed -n 1p -i.bak /tmp/example/o', `sed -n 1p -e 'w .git/config' README.md`, 'sed -n 1p -f docs/s.sed README.md', `sed -n '1,2p' README.md -i.bak`,
    // Review round 3: >&<word> is a redirect to a file in bash; extra push words.
    'echo x >&2/../../out', 'cat README.md >&2/../.git/config', 'echo x >>&2file', 'echo x >>&2', 'echo x 1>&2file', 'echo x 2>&10', 'echo x >&2file',
    `git push origin ${BRANCH} main`, `git push -u origin ${BRANCH} main`, `git push origin ${BRANCH} docs/y`,
    'mkdir /tmp/example/x', 'mkdir -m 777 d', 'git add /tmp/example/x', 'echo x > .gi?/config', 'ls x#y', 'echo !x', 'echo x > docs/../../o', 'mkdir docs/../../made',
  ];
  for (const c of deny) assert.ok(commandRule(c, ctx), `should deny: ${JSON.stringify(c)}`);
  const allow = [
    'git status', `git push origin ${BRANCH}`, `git push -u origin ${BRANCH} 2>&1 | tail -3`, 'git commit -m "docs: push notes"', 'echo "drop the rm call" >> notes.md',
    'grep -r rm /tmp/example', 'git add docs/a.md && git commit -am "docs: fix"', "sed -n '1,20p' README.md", 'ls -la; wc -l README.md', 'mkdir -p docs/new',
    'git log --oneline -3', 'git diff --stat', 'cat README.md | head -5', 'git add -A', 'echo "a*b ~ {c}" > notes.md',
  ];
  for (const c of allow) assert.equal(commandRule(c, ctx), undefined, `should allow: ${JSON.stringify(c)}`);
  assert.ok(commandRule('git push origin main', { ...ctx, branch: 'main' }), 'a worker on the default branch pushes nothing');
  assert.match(commandRule('git push origin trunk', { ...ctx, branch: 'trunk' }), /not a worker branch/, 'a default branch by another name');
  // Security review of round 2: words, not the line joined. To git, 'origin docs/fix-typo' is one word: a local repo
  // path the worker can plant, whose config runs commands.
  for (const c of [`git push 'origin ${BRANCH}'`, `git push -u "origin ${BRANCH}"`, `git push origin '${BRANCH} '`, `git push '-u origin' ${BRANCH}`]) {
    assert.match(commandRule(c, ctx), /git push \[-u\] origin/, c);
  }
  const noOrigin = tempDir();
  assert.equal(spawnSync('git', ['init', '-q', '-b', BRANCH, noOrigin]).status, 0);
  assert.match(commandRule(`git push origin ${BRANCH}`, { branch: BRANCH, cwd: noOrigin, worktree: noOrigin }), /no remote named origin/, 'origin would be a planted folder');
});

test('a .. in a write path or a cwd is refused: open() follows a link before the ..', () => {
  const wt = gitRepo();
  const outside = tempDir();
  mkdirSync(join(wt, 'sub'));
  symlinkSync(outside, join(wt, 'sub/link'));
  symlinkSync(outside, join(wt, 'toplink'));
  const ctx = { branch: BRANCH, cwd: wt, worktree: wt };
  for (const c of ['echo x > sub/link/../escaped', 'mkdir sub/link/../made', 'git add sub/link/../x']) assert.match(commandRule(c, ctx), /\.\./, c);
  const tool = (name, args) => decide({ toolCall: { name, args } }, wt, BRANCH, isolated);
  assert.match(tool('write_file', { Path: 'sub/link/../w', Content: 'x' }), /\.\./);
  assert.match(tool('run_command', { CommandLine: 'git status', Cwd: 'toplink/..' }), /a cwd with a \.\./);
  assert.match(tool('run_command', { CommandLine: 'ls', Cwd: `${wt}/sub/link/..` }), /a cwd with a \.\./);
  assert.deepEqual(readdirSync(outside), [], 'nothing landed outside');
});

test('core.hooksPath: a git config that cannot be read denies, ~ is HOME, and a case-blind disk is matched', () => {
  const wt = gitRepo();
  // git killed by a signal: no status 0 or 1, so the hooks folder is unknown and every write is refused.
  const bin = tempDir();
  script(bin, 'git', '#!/bin/sh\nkill -9 $$\n');
  chmodSync(join(bin, 'git'), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved}`;
  try {
    assert.match(decide({ toolCall: { name: 'write_file', args: { Path: '.husky/pre-commit', Content: 'x' } } }, wt, BRANCH), /git config could not be read/);
  } finally {
    process.env.PATH = saved;
  }
  // ~/<worktree name>/.husky with HOME the worktree's parent is the worktree's own .husky.
  assert.equal(spawnSync('git', ['-C', wt, 'config', 'core.hooksPath', `~/${wt.split('/').pop()}/.husky`]).status, 0);
  const savedHome = process.env.HOME;
  process.env.HOME = join(wt, '..');
  try {
    assert.match(decide({ toolCall: { name: 'write_file', args: { Path: '.husky/pre-commit', Content: 'x' } } }, wt, BRANCH), /core\.hooksPath/);
  } finally {
    process.env.HOME = savedHome;
  }
  // On a case-insensitive disk .HUSKY is .husky.
  const ci = gitRepo();
  assert.equal(spawnSync('git', ['-C', ci, 'config', 'core.hooksPath', '.husky']).status, 0);
  mkdirSync(join(ci, '.husky'));
  if (existsSync(join(ci, '.HUSKY'))) assert.match(decide({ toolCall: { name: 'write_file', args: { Path: '.HUSKY/pre-commit', Content: 'x' } } }, ci, BRANCH), /core\.hooksPath/);
});

test('a push of the branch origin/HEAD names is refused, and an origin/HEAD that cannot be read denies', () => {
  const wt = gitRepo();
  const ctx = { branch: BRANCH, cwd: wt, worktree: wt };
  assert.equal(commandRule(`git push origin ${BRANCH}`, ctx), undefined);
  assert.equal(spawnSync('git', ['-C', wt, 'symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${BRANCH}`]).status, 0);
  assert.match(commandRule(`git push origin ${BRANCH}`, ctx), /origin's default branch/);
  const bin = tempDir();
  script(bin, 'git', '#!/bin/sh\nkill -9 $$\n');
  chmodSync(join(bin, 'git'), 0o755);
  const other = gitRepo();
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved}`;
  try {
    assert.match(commandRule(`git push origin ${BRANCH}`, { ...ctx, cwd: other, worktree: other }), /origin\/HEAD could not be read/);
  } finally {
    process.env.PATH = saved;
  }
});

test('tools: read_file is allowed, writes only inside the worktree and off the guard, every other tool denied', () => {
  const tool = (name, args) => decide({ toolCall: { name, args } }, WT, BRANCH, isolated);
  assert.equal(tool('read_file', { Path: '/etc/hosts' }), undefined);
  assert.equal(tool('write_file', { Path: join(WT, 'docs/new.md'), Content: 'x' }), undefined);
  assert.equal(tool('edit_file', { Path: 'README.md', Target: 'a', Replacement: 'b' }), undefined, 'a relative path is the worktree\'s');
  const outside = tempDir();
  symlinkSync(outside, join(WT, 'out-link'));
  symlinkSync(join(outside, 'gone'), join(WT, 'dangling'));
  for (const [what, p] of [['a git hook', join(WT, '.git/hooks/pre-commit')], ['the hook file', join(WT, '.agents/hooks.json')], ['~/.gitconfig', join(ISO, '.gitconfig')],
    ['the policy itself', POLICY], ['a guard', GUARDS[1]], ['a symlink out', join(WT, 'out-link/x.md')], ['a dangling symlink', join(WT, 'dangling')], ['the worktree\'s scripts/harness', join(WT, 'scripts/harness/x.mjs')], ['no path', undefined]]) {
    assert.ok(tool('write_file', { Path: p, Content: 'x' }), `write to ${what}`);
  }
  assert.match(tool('write_file', { Path: join(WT, '.gitattributes'), Content: '* filter=x' }), /\.git/);
  assert.match(tool('write_file', { Path: join(WT, 'docs/.gitmodules'), Content: 'x' }), /\.git/);
  // Case-blind (security review): on APFS .GIT is the worktree's .git.
  for (const p of ['.GIT', '.GIT/config', '.AGENTS/HOOKS.JSON', 'Scripts/Harness/x.mjs']) assert.ok(tool('write_file', { Path: join(WT, p), Content: 'x' }), p);
  // git only from the top: below it, git would read a bare repo the worker planted (HEAD, objects/, refs/, config).
  mkdirSync(join(WT, 'evil'), { recursive: true });
  assert.match(decide({ toolCall: { name: 'run_command', args: { CommandLine: 'git diff --no-index a b', Cwd: join(WT, 'evil') } } }, WT, BRANCH, isolated), /only from the top/);
  assert.equal(decide({ toolCall: { name: 'run_command', args: { CommandLine: 'ls', Cwd: join(WT, 'evil') } } }, WT, BRANCH, isolated), undefined);
  // A cwd in .git/ (or .agents/, the guard's folder): a relative redirect there writes a hook.
  // Any command there is refused, a harmless one too, before its own rules run.
  for (const [line, dir] of [['echo x > pre-commit', '.git/hooks'], ['ls', '.git/hooks'], ['ls', '.agents'], ['ls', 'scripts/harness']]) {
    assert.match(decide({ toolCall: { name: 'run_command', args: { CommandLine: line, Cwd: join(WT, dir) } } }, WT, BRANCH, isolated), /^run_command in .*: \.git\/, \.agents\/ or the guard's own folder$/, `${line} in ${dir}`);
  }
  const husky = gitRepo();
  assert.equal(spawnSync('git', ['-C', husky, 'config', 'core.hooksPath', '.husky']).status, 0);
  assert.match(decide({ toolCall: { name: 'write_file', args: { Path: '.husky/pre-commit', Content: 'x' } } }, husky, BRANCH), /core\.hooksPath/);
  assert.match(commandRule('echo x > .husky/pre-commit', { branch: BRANCH, cwd: husky, worktree: husky }), /core\.hooksPath/);
  assert.equal(decide({ toolCall: { name: 'write_file', args: { Path: 'docs/a.md', Content: 'x' } } }, husky, BRANCH), undefined);
  assert.match(tool('example_new_shell_tool', { Script: 'git push origin main' }), /not on the docs worker's tool list/);
  assert.match(tool('run_command', {}), /no CommandLine/);
  assert.match(decide({ toolCall: { name: 'run_command' } }, WT, BRANCH, isolated), /no CommandLine/);
  assert.match(decide({ toolCall: { name: 'run_command', args: { CommandLine: 'ls', Cwd: outside } } }, WT, BRANCH, isolated), /outside the worktree/);
  assert.match(decide({}, WT, BRANCH, isolated), /no toolCall/);
});

test('onscope\'s own Bash guards run on an allowed line, in permission mode default', () => {
  const inputs = [];
  assert.equal(decide(JSON.parse(payload('ls; git log -1')), WT, BRANCH, (bin, args, o) => (inputs.push(JSON.parse(o.input)), { status: 0, stdout: '' })), undefined);
  assert.deepEqual(inputs.map((i) => [i.permission_mode, i.tool_input.command]), GUARDS.map(() => ['default', 'ls; git log -1']));
  // pkill is off the list before any guard runs; the kill guard itself still denies what it cannot read.
  assert.match(decide(JSON.parse(payload('pkill node')), WT, BRANCH, isolated), /pkill is not on/);
  assert.match(runGuard(GUARDS[1], 'pkill node', WT, isolated), /kill-guard\.mjs deny/);
  assert.equal(decide(JSON.parse(payload('ls')), WT, BRANCH, isolated), undefined);
  // A commit where secret-scan cannot run (not a repo) is denied, as in default mode; bypassPermissions let it through.
  const notRepo = tempDir();
  assert.ok(decide(JSON.parse(payload('git commit -am x', notRepo)), notRepo, 'docs/x', isolated), 'a commit outside a repo');
});

test('runGuard: deny, ask, a non-zero exit, output that is not JSON and a bare warning on a commit all deny', () => {
  const fake = (r) => () => r;
  const hso = (permissionDecision) => JSON.stringify({ hookSpecificOutput: { permissionDecision, permissionDecisionReason: 'r' } });
  assert.match(runGuard('/g/x.mjs', 'ls', WT, fake({ status: 0, stdout: hso('deny') })), /x\.mjs deny/);
  assert.match(runGuard('/g/x.mjs', 'ls', WT, fake({ status: 0, stdout: hso('ask') })), /x\.mjs ask/);
  assert.equal(runGuard('/g/x.mjs', 'ls', WT, fake({ status: 0, stdout: hso('allow') })), undefined);
  assert.match(runGuard('/g/x.mjs', 'ls', WT, fake({ status: 2, stdout: '', stderr: 'boom' })), /exited 2: boom/);
  assert.match(runGuard('/g/x.mjs', 'ls', WT, fake({ status: null, error: { code: 'ETIMEDOUT' } })), /exited ETIMEDOUT/);
  assert.match(runGuard('/g/x.mjs', 'ls', WT, fake({ status: 0, stdout: 'junk' })), /not JSON/);
  const warn = fake({ status: 0, stdout: JSON.stringify({ systemMessage: 'secret scan could not run' }) });
  assert.match(runGuard('/g/x.mjs', 'git commit -m x', WT, warn, true), /warned on a commit or push/);
  assert.equal(runGuard('/g/x.mjs', 'ls', WT, warn, false), undefined, 'a warning on a read is only a warning');
});

test('the wrapper passes a clean allow, denies with the policy\'s reason and logs each deny', () => {
  assert.deepEqual(guard(POLICY, payload('ls')), { decision: 'allow', log: '' });
  const d = guard(POLICY, payload('git push origin main'));
  assert.equal(d.decision, 'deny');
  assert.match(d.reason, /fail-closed.*own branch docs\/fix-typo, never main/);
  assert.match(d.log, /own branch docs\/fix-typo, never main\n$/);
});

test('the wrapper fails closed: missing policy, no node, crash, hang, junk or bad input all deny', () => {
  const dir = tempDir();
  const cases = [
    ['a missing policy', join(dir, 'gone.mjs'), payload('ls'), undefined, /is missing/],
    ['no node on PATH', POLICY, payload('ls'), { ...ENV, PATH: '/usr/bin:/bin' }, /node is not on PATH/],
    ['a crash', script(dir, 'crash.mjs', 'throw new Error("boom")'), payload('ls'), undefined, /exited 1/],
    ['a hang past the watchdog', script(dir, 'hang.mjs', 'setTimeout(() => {}, 1e6)'), payload('ls'), { ...ENV, ONSCOPE_AGY_GUARD_SECONDS: '1' }, /exited 137/],
    ['allow with junk after it', script(dir, 'junk.mjs', 'console.log(\'{"decision":"allow"} x\')'), payload('ls'), undefined, /no decision/],
    ['an empty answer', script(dir, 'empty.mjs', ''), payload('ls'), undefined, /no decision/],
    ['input that is not JSON', POLICY, 'not json', undefined, /exited 1/],
    ['a reason that would break JSON', script(dir, 'quote.mjs', 'console.log(\'{"decision":"deny"}\\n"}\\\\ evil\')'), payload('ls'), undefined, /evil/],
  ];
  for (const shell of SHELLS) {
    for (const [what, policy, input, env, why] of cases) {
      const d = guard(policy, input, env, shell);
      assert.equal(d.decision, 'deny', `${shell}: ${what}`);
      assert.match(d.reason, why, `${shell}: ${what}`);
      assert.match(d.log, why, `${shell}: ${what}: logged`);
    }
    const log = join(tempDir(), 'r.denies');
    const r = spawnSync(shell, [GUARD_SH, POLICY, WT, BRANCH, log], { input: payload('ls'), encoding: 'utf8', env: ENV });
    assert.match(JSON.parse(r.stdout).reason, /4 arguments, not 5/, shell);
    const noTmp = join(tempDir(), 'r.denies');
    const t = spawnSync(shell, [GUARD_SH, POLICY, WT, BRANCH, noTmp, `${noTmp}.tmp`], { input: payload('ls'), encoding: 'utf8', env: ENV });
    assert.match(JSON.parse(t.stdout).reason, /run temp folder .* is missing/, shell);
  }
});

// A pid file is there before its text is: read then, it gave pid 0, the test's own group, which is never gone (#1201).
const pidIn = async (f) => {
  for (let i = 0; i < 200 && !(existsSync(f) && readFileSync(f, 'utf8')); i++) await new Promise((r) => setTimeout(r, 50));
  const text = readFileSync(f, 'utf8');
  assert.match(text, /^[1-9]\d*$/, `${f} holds a pid`);
  return Number(text);
};

test('a TERM, INT or HUP to the wrapper prints the deny, ends the policy and leaves no temp file, under each shell', async () => {
  for (const shell of SHELLS) {
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
      const dir = tempDir();
      const log = runFiles();
      const pidFile = join(dir, 'policy.pid');
      const hang = script(dir, 'hang.mjs', `import { writeFileSync } from 'node:fs'; const f = ${JSON.stringify(pidFile)}; writeFileSync(f, ''); setTimeout(() => writeFileSync(f, String(process.pid)), 200); setTimeout(() => {}, 1e6);`);
      // Detached, with no tty, as agy runs it: dash has no job control there.
      const k = spawn(shell, [GUARD_SH, hang, WT, BRANCH, log, `${log}.tmp`], { env: ENV, stdio: ['pipe', 'pipe', 'ignore'], detached: true });
      let out = '';
      k.stdout.on('data', (d) => (out += d));
      k.stdin.end(payload('ls'));
      const policyPid = await pidIn(pidFile);
      k.kill(sig);
      const code = await new Promise((r) => k.on('close', r));
      const what = `${shell} ${sig}`;
      assert.equal(code, 0, what);
      assert.match(JSON.parse(out).reason, /stopped by a signal/, what);
      assert.throws(() => process.kill(policyPid, 0), /ESRCH/, `${what}: the policy is gone`);
      assert.deepEqual(readdirSync(`${log}.tmp`), [], `${what}: no temp file left`);
    }
  }
});

// #1259: a killed policy can take a while to go on a busy machine. Here its kill -9 lands 1 s late (a kill function in the
// shell that sources the wrapper), so a wrapper that exits at once or after a short pause fails: it must wait for the policy.
test('the wrapper exits only when the policy it killed is gone, under each shell', async () => {
  const slowKill = 'kill() { if [ "$1" = -9 ]; then (sleep 1; command kill "$@") & else command kill "$@"; fi; }; guard=$1; shift; . "$guard"';
  for (const shell of SHELLS) {
    const dir = tempDir();
    const log = runFiles();
    const pidFile = join(dir, 'policy.pid');
    const hang = script(dir, 'hang.mjs', `import { renameSync, writeFileSync } from 'node:fs'; const f = ${JSON.stringify(pidFile)}; writeFileSync(f + '.new', String(process.pid)); renameSync(f + '.new', f); setTimeout(() => {}, 1e6);`);
    const k = spawn(shell, ['-c', slowKill, 'sh', GUARD_SH, hang, WT, BRANCH, log, `${log}.tmp`], { env: ENV, stdio: ['pipe', 'pipe', 'ignore'], detached: true });
    let out = '';
    k.stdout.on('data', (d) => (out += d));
    const code = new Promise((r) => k.on('exit', r));
    const closed = new Promise((r) => k.on('close', r));
    k.stdin.end(payload('ls'));
    const policyPid = await pidIn(pidFile);
    k.kill('SIGTERM');
    assert.equal(await code, 0, shell);
    assert.throws(() => process.kill(policyPid, 0), /ESRCH/, `${shell}: the policy is gone`);
    await closed; // all of its stdout is read only now
    assert.match(JSON.parse(out).reason, /stopped by a signal/, shell);
    assert.deepEqual(readdirSync(`${log}.tmp`), [], `${shell}: no temp file left`);
  }
});

// The wrapper with one tool slowed by a PATH stub that marks when it starts: a signal sent then lands mid-step.
async function signalDuring(shell, tool, policyBody, sig) {
  const dir = tempDir();
  const bin = tempDir();
  const mark = join(dir, 'mark');
  const real = spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim(); // rm is /bin/rm, cut /usr/bin/cut
  assert.ok(real.startsWith('/'), `${tool} found: ${real}`);
  script(bin, tool, `#!/bin/sh\n: > ${JSON.stringify(mark)}\nsleep 1\nexec ${real} "$@"\n`);
  chmodSync(join(bin, tool), 0o755);
  const log = runFiles();
  const policy = script(dir, 'p.mjs', policyBody);
  const k = spawn(shell, [GUARD_SH, policy, WT, BRANCH, log, `${log}.tmp`], { env: { ...ENV, PATH: `${bin}:${process.env.PATH}` }, stdio: ['pipe', 'pipe', 'ignore'], detached: true });
  let out = '';
  k.stdout.on('data', (d) => (out += d));
  k.stdin.end(payload('ls'));
  for (let i = 0; i < 200 && !existsSync(mark); i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(existsSync(mark), `${shell}: ${tool} ran`);
  k.kill(sig);
  const code = await new Promise((r) => k.on('close', r));
  return { code, out, tmpLeft: readdirSync(`${log}.tmp`), log: existsSync(log) ? readFileSync(log, 'utf8') : '' };
}

test('a signal while the deny is built still prints the deny, logs it and cleans up; one after the allow keeps the allow', async () => {
  for (const shell of SHELLS) {
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
      const d = await signalDuring(shell, 'cut', 'console.log(\'{"decision":"deny"}\\nno such thing\')', sig);
      assert.equal(d.code, 0, `${shell} ${sig}`);
      assert.equal(JSON.parse(d.out).decision, 'deny', `${shell} ${sig}: ${JSON.stringify(d.out)}`);
      assert.match(d.log, /no such thing/, `${shell} ${sig}: logged`);
      assert.deepEqual(d.tmpLeft, [], `${shell} ${sig}: no temp file left`);
    }
    // rm runs in the allow path's cleanup, after the policy said allow: the allow line still goes out whole.
    const a = await signalDuring(shell, 'rm', 'console.log(\'{"decision":"allow"}\')', 'SIGTERM');
    assert.equal(a.code, 0, shell);
    assert.equal(a.out, '{"decision":"allow"}\n', `${shell}: ${JSON.stringify(a.out)}`);
  }
});

// A signal to the watchdog can be lost (one landing between fork and exec), so the watchdog must end by itself once
// the wrapper is gone. Each run gets its own process group; 2 s after the last run none of them may hold a process.
test('the watchdog ends by itself soon after the wrapper, with a long deadline and an instant policy', () => {
  const bin = tempDir();
  script(bin, 'node', '#!/bin/sh\necho \'{"decision":"allow"}\'\n');
  chmodSync(join(bin, 'node'), 0o755);
  const env = { ...ENV, PATH: `${bin}:${process.env.PATH}`, ONSCOPE_AGY_GUARD_SECONDS: '4000' };
  const groups = [];
  for (const shell of SHELLS) {
    for (let i = 0; i < 150; i++) {
      const log = runFiles();
      const r = spawnSync(shell, [GUARD_SH, POLICY, WT, BRANCH, log, `${log}.tmp`], { input: payload('ls'), encoding: 'utf8', env, detached: true });
      assert.equal(r.stdout, '{"decision":"allow"}\n');
      groups.push(r.pid);
    }
  }
  spawnSync('sleep', ['2']);
  const p = spawnSync('pgrep', ['-g', groups.join(',')], { encoding: 'utf8' });
  assert.ok(p.status === 0 || p.status === 1, `pgrep failed: ${p.stderr}`);
  const left = p.stdout.trim();
  if (left) spawnSync('kill', left.split('\n'));
  assert.equal(left, '', `processes left in the wrappers' groups: ${left}`);
});

test('a watchdog seconds value that is not a number denies at once', () => {
  const r = spawnSync('/bin/sh', [GUARD_SH, script(tempDir(), 'hang.mjs', 'setTimeout(() => {}, 1e6)'), WT, BRANCH, ...((l) => [l, `${l}.tmp`])(runFiles())], { input: payload('ls'), encoding: 'utf8', env: { ...ENV, ONSCOPE_AGY_GUARD_SECONDS: 'x' }, timeout: 10000 });
  assert.equal(JSON.parse(r.stdout).decision, 'deny');
  assert.match(JSON.parse(r.stdout).reason, /exited 137/);
});

test('a policy past the watchdog is denied within its time under each shell, detached with no tty', async () => {
  for (const shell of SHELLS) {
    const dir = tempDir();
    const log = runFiles();
    const hang = script(dir, 'hang.mjs', 'setTimeout(() => {}, 1e6)');
    const t0 = Date.now();
    const k = spawn(shell, [GUARD_SH, hang, WT, BRANCH, log, `${log}.tmp`], { env: { ...ENV, ONSCOPE_AGY_GUARD_SECONDS: '1' }, stdio: ['pipe', 'pipe', 'ignore'], detached: true });
    let out = '';
    k.stdout.on('data', (d) => (out += d));
    k.stdin.end(payload('ls'));
    const code = await new Promise((r) => k.on('close', r));
    assert.equal(code, 0, shell);
    assert.ok(Date.now() - t0 < 10000, `${shell}: denied in ${Date.now() - t0} ms`);
    assert.match(JSON.parse(out).reason, /exited 137/, shell);
    assert.deepEqual(readdirSync(`${log}.tmp`), [], `${shell}: no temp file left`);
  }
});

test('installHooks writes the wrapper hook, keeps .agents/ out of git, never replaces other hooks or writes through a link', async () => {
  const dir = gitRepo();
  const file = installHooks(dir, BRANCH, '/log/a');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), hooksJson(dir, BRANCH, '/log/a'));
  assert.equal(installHooks(dir, BRANCH, '/log/b'), file, 'onscope\'s own hook of an earlier run is replaced');
  assert.match(readFileSync(file, 'utf8'), /\/log\/b/);
  assert.equal(spawnSync('git', ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8' }).stdout, '');
  writeFileSync(file, '{"theirs":{}}');
  assert.throws(() => installHooks(dir, BRANCH, '/log/c'), /exists with other hooks/);
  const linked = gitRepo();
  symlinkSync(tempDir(), join(linked, '.agents'));
  assert.throws(() => installHooks(linked, BRANCH, '/log/d'), /is a symlink/);
  // A spawn whose hook install fails leaves no deny log and no temp folder.
  const theirs = gitRepo();
  mkdirSync(join(theirs, '.agents'));
  writeFileSync(join(theirs, '.agents/hooks.json'), '{"theirs":{}}');
  const emptyLogs = tempDir();
  await assert.rejects(agy.spawn({ worktree: theirs, branch: BRANCH, prompt: 'run ls', env: STUB_ENV, logDir: emptyLogs }), /exists with other hooks/);
  assert.deepEqual(readdirSync(emptyLogs), [], 'nothing left in the log folder');
  const fileLinked = gitRepo();
  mkdirSync(join(fileLinked, '.agents'));
  const target = join(tempDir(), 'elsewhere.json');
  symlinkSync(target, join(fileLinked, '.agents/hooks.json'));
  assert.throws(() => installHooks(fileLinked, BRANCH, '/log/f'), /is a symlink/);
  assert.equal(existsSync(target), false, 'nothing written through the link');
  assert.throws(() => installHooks(tempDir(), BRANCH, '/log/e'), /git rev-parse/);
});

test('denyLogFor: the deny log is never inside the worktree, it makes the run temp folder and sweeps old ones', () => {
  const wt = gitRepo();
  for (const inner of [join(wt, 'logs'), join(wt, '..logs')]) assert.throws(() => denyLogFor(wt, inner), /inside the worktree/, inner);
  assert.throws(() => denyLogFor(wt, wt), /inside the worktree/);
  const logDir = tempDir();
  const old = join(logDir, 'old.denies.tmp');
  mkdirSync(old);
  const hour = (Date.now() - 2 * 3600000) / 1000;
  utimesSync(old, hour, hour);
  const fresh = join(logDir, 'fresh.denies.tmp');
  mkdirSync(fresh);
  // A temp folder that is gone by the time it is read (another run removed it) is skipped, not an error.
  symlinkSync(join(logDir, 'nowhere'), join(logDir, 'gone.denies.tmp'));
  const log = denyLogFor(wt, logDir);
  assert.equal(readFileSync(log, 'utf8'), '');
  assert.ok(existsSync(`${log}.tmp`), 'the run temp folder');
  assert.equal(existsSync(old), false, 'an hour-old temp folder is swept');
  assert.ok(existsSync(fresh), 'a running one is kept');
});

test('events read denials from the deny log, never the reply; ok needs exit 0, SUCCESS and no deadline', () => {
  const hookedLog = (body) => {
    const f = script(tempDir(), 'denies', body);
    writeFileSync(`${f}.hooked`, '');
    return f;
  };
  const log = hookedLog('gh is not on the list\n');
  const reply = JSON.stringify({ status: 'SUCCESS', conversation_id: 'c', response: 'I was not denied anything', usage: { a: 1 }, duration_seconds: 9, num_turns: 2 });
  const [e] = events({ status: 0, stdout: reply, denyLog: log });
  assert.equal(e.ok, true);
  assert.equal(e.hooked, true);
  assert.deepEqual(e.denied, ['gh is not on the list']);
  const unhooked = script(tempDir(), 'denies', '');
  assert.equal(events({ status: 0, stdout: reply, denyLog: unhooked })[0].ok, false, 'the hook never ran: not ok');
  assert.equal(events({ status: 0, stdout: reply })[0].ok, false, 'no deny log: not ok');
  assert.deepEqual(events({ status: 0, stdout: JSON.stringify({ status: 'SUCCESS', response: 'denied by pre-tool hook' }), denyLog: script(tempDir(), 'd', '') })[0].denied, []);
  assert.equal(events({ status: 1, stdout: reply })[0].ok, false, 'a non-zero exit');
  assert.equal(events({ status: 0, stdout: reply, timedOut: true })[0].ok, false, 'killed at the deadline');
  for (const stdout of ['', 'null', '3', '[]', null, undefined]) assert.equal(events({ status: 0, stdout })[0].status, 'NO_JSON', String(stdout));
  assert.deepEqual(events({ status: 0, stdout: reply, denyLog: '/no/such/log' })[0].denied, ['the deny log could not be read']);
  assert.equal(summarize('w', { status: 0, ms: 1, stdout: reply, denyLog: log }).ok, false, 'a run with a denial is not ok');
  assert.equal(summarize('w', { status: 0, ms: 1, stdout: reply, denyLog: hookedLog('') }).ok, true);
  assert.equal(summarize('w', { status: 0, ms: 1, stdout: reply, denyLog: unhooked }).ok, false, 'a run the hook never saw is not ok');
  assert.deepEqual(agy.respond(), { supported: false, why: 'agy -p raises no permission request: the hook and deny rules decide' });
});

test('spawn and resume run agy with the hook installed: a push to main is denied and logged, ls is allowed', async () => {
  const wt = gitRepo();
  const logDir = tempDir();
  const pushed = await agy.spawn({ worktree: wt, branch: BRANCH, prompt: 'run git push origin main', env: STUB_ENV, logDir });
  const [e] = events(pushed);
  assert.equal(e.status, 'SUCCESS');
  assert.match(e.response, /"decision":"deny"/);
  assert.match(e.denied.join(), /never main/);
  assert.ok(pushed.denyLog.startsWith(logDir));
  assert.equal(existsSync(`${pushed.denyLog}.tmp`), false, 'the run temp folder is removed');
  const ls = await agy.resume({ worktree: wt, branch: BRANCH, conversation: 'c-7', prompt: 'run ls', env: STUB_ENV, logDir });
  const [f] = events(ls);
  assert.equal(f.conversationId, 'c-7', 'resume passes --conversation');
  assert.equal(f.response, '{"decision":"allow"}');
  assert.deepEqual(f.denied, []);
  assert.equal(f.ok, true);
  const failed = await agy.spawn({ worktree: wt, branch: BRANCH, prompt: 'exit 3', env: STUB_ENV, logDir });
  assert.equal(failed.status, 3);
  assert.equal(events(failed)[0].ok, false);
  const blind = await agy.spawn({ worktree: wt, branch: BRANCH, prompt: 'nohook', env: STUB_ENV, logDir });
  const [b] = events(blind);
  assert.equal(b.status, 'SUCCESS');
  assert.equal(b.hooked, false);
  assert.equal(b.ok, false, 'SUCCESS with the hook never called is not ok');
});

test('runAgy kills agy at its deadline and when its own process is stopped', async () => {
  const dir = tempDir();
  const pidFile = join(dir, 'agy.pid');
  const r = await runAgy(['-p', `sleep ${pidFile}`], dir, STUB_ENV, { deadlineMs: 500 });
  assert.equal(r.timedOut, true);
  assert.equal(r.signal, 'SIGKILL');
  const missing = await runAgy(['-p', 'x'], dir, STUB_ENV, { bin: join(dir, 'no-agy') });
  assert.equal(missing.status, null);
  assert.match(missing.stderr, /ENOENT/);
  // A parent that is sent TERM mid-run takes agy with it.
  // A parent that is sent TERM, INT or HUP mid-run takes agy with it and exits 128 + the signal; one that calls
  // process.exit() mid-run does too.
  const AGY = JSON.stringify(join(ROOT, 'scripts/harness/agy.mjs'));
  const parentRun = async (tail, pidFile) => {
    const parent = spawn(process.execPath, ['--input-type=module', '-e', `import { runAgy } from ${AGY}; runAgy(['-p', ${JSON.stringify(`sleep ${pidFile}`)}], ${JSON.stringify(dir)}, process.env); ${tail}`], { env: STUB_ENV, stdio: 'ignore' });
    const closed = new Promise((res) => parent.on('close', (code, signal) => res({ code, signal })));
    // The stub's write is not atomic: wait for the pid itself, since an empty file would read as pid 0.
    for (let i = 0; i < 200 && !(existsSync(pidFile) && readFileSync(pidFile, 'utf8')); i++) await new Promise((res) => setTimeout(res, 50));
    return { parent, closed, agyPid: Number(readFileSync(pidFile, 'utf8')) };
  };
  for (const [sig, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
    const { parent, closed, agyPid } = await parentRun('', join(dir, `${sig}.pid`));
    parent.kill(sig);
    assert.deepEqual(await closed, { code, signal: null }, sig);
    await new Promise((res) => setTimeout(res, 200));
    assert.throws(() => process.kill(agyPid, 0), /ESRCH/, `${sig}: agy is gone with its adapter`);
  }
  const exitPid = join(dir, 'exit.pid');
  const { closed, agyPid } = await parentRun(`const f = ${JSON.stringify(exitPid)}; const t = setInterval(async () => { const { existsSync } = await import('node:fs'); if (existsSync(f)) { clearInterval(t); process.exit(7); } }, 50);`, exitPid);
  assert.equal((await closed).code, 7);
  await new Promise((res) => setTimeout(res, 200));
  assert.throws(() => process.kill(agyPid, 0), /ESRCH/, 'process.exit(): agy is gone with its adapter');
});

// #1251: a stop that lands after agy starts and before spawn() has returned to runAgy. The parent's spawn is wrapped to
// hold that gap open until the test has sent the signal (10 s at most), so no timing decides the result.
test('a signal between the start of agy and the return of spawn still takes agy with it', async (t) => {
  const dir = tempDir();
  const AGY = JSON.stringify(join(ROOT, 'scripts/harness/agy.mjs'));
  for (const [sig, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
    const pidFile = join(dir, `${sig}.pid`);
    const sent = join(dir, `${sig}.sent`);
    const parent = spawn(process.execPath, ['--input-type=module', '-e', `
      import cp from 'node:child_process';
      import { existsSync, renameSync, writeFileSync } from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const real = cp.spawn;
      cp.spawn = (...a) => {
        const child = real(...a);
        writeFileSync(${JSON.stringify(`${pidFile}.tmp`)}, String(child.pid));
        renameSync(${JSON.stringify(`${pidFile}.tmp`)}, ${JSON.stringify(pidFile)});
        for (let i = 0; i < 500 && !existsSync(${JSON.stringify(sent)}); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
        return child;
      };
      syncBuiltinESMExports();
      const { runAgy } = await import(${AGY});
      runAgy(['-p', ${JSON.stringify(`sleep ${join(dir, `${sig}.agy`)}`)}], ${JSON.stringify(dir)}, process.env);
    `], { env: STUB_ENV, stdio: 'ignore' });
    const closed = new Promise((res) => parent.on('close', (code, signal) => res({ code, signal })));
    const agyPid = await pidIn(pidFile);
    t.after(() => {
      try {
        process.kill(-agyPid, 'SIGKILL');
      } catch {}
    });
    parent.kill(sig);
    writeFileSync(sent, '');
    assert.deepEqual(await closed, { code, signal: null }, sig);
    await new Promise((res) => setTimeout(res, 200));
    assert.throws(() => process.kill(agyPid, 0), /ESRCH/, `${sig}: agy is gone with its adapter`);
  }
});

test('runAgy leaves no handler behind when agy cannot start, by an error event or by a throw', async () => {
  const dir = tempDir();
  const count = () => ['exit', 'SIGINT', 'SIGTERM', 'SIGHUP'].map((e) => process.listenerCount(e));
  const before = count();
  const missing = await runAgy(['-p', 'x'], dir, STUB_ENV, { bin: join(dir, 'no-agy') });
  assert.equal(missing.status, null);
  assert.deepEqual(count(), before, 'error event');
  // A NUL in an argument makes spawn() throw at once, as an over-long prompt (E2BIG) does.
  await assert.rejects(runAgy(['-p', 'a\0b'], dir, STUB_ENV), /null bytes/);
  assert.deepEqual(count(), before, 'throw');
});

test('the CLI exits 1 on a denied run and 0 on a clean one', () => {
  const wt = gitRepo();
  const dir = tempDir();
  const cli = (prompt) => spawnSync(process.execPath, [join(ROOT, 'scripts/harness/agy.mjs'), 'run', '--worktree', wt, '--branch', BRANCH, '--name', 'w', '--prompt-file', script(dir, 'p.md', prompt)], { encoding: 'utf8', env: STUB_ENV });
  const denied = cli('run git push origin main');
  assert.equal(denied.status, 1, denied.stderr);
  assert.match(JSON.parse(denied.stdout).denied.join(), /never main/);
  const clean = cli('run git status');
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.equal(JSON.parse(clean.stdout).ok, true);
  assert.equal(spawnSync(process.execPath, [join(ROOT, 'scripts/harness/agy.mjs')], { encoding: 'utf8' }).status, 2, 'usage');
});
