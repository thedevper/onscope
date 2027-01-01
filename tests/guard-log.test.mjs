// The guard log (guard-events.jsonl): each guard writes one line per decision with fixed words only, never its input.
// Each guard runs through its real hooks.json entry with its own temp HOME and config dir.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { git, sandbox } from './secret-scan-helpers.mjs';
import { GUARD_EVENTS, guardLog } from '../scripts/lib/guard-log.mjs';

const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const entryOf = (event, file) => hooks[event].flatMap((g) => g.hooks).find((h) => h.args?.some((a) => a.endsWith(`/${file}`)));
const SESSION = 'session-guard-log-1';

function run(event, file, command, { env, cwd = '/', permission_mode = 'default' } = {}) {
  const h = entryOf(event, file);
  assert.ok(h, `hooks.json has no ${event} entry for ${file}`);
  const input = JSON.stringify({ session_id: SESSION, cwd, permission_mode, hook_event_name: event, tool_name: 'Bash', tool_input: { command } });
  const r = spawnSync(h.command, h.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT)), { env: { PATH: process.env.PATH, ...env }, input, encoding: 'utf8', timeout: (h.timeout ?? 30) * 1000 });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout.trim().split('\n').pop()) : {};
}

function freshEnv() {
  const home = tempDir();
  const config = join(home, 'config');
  return { env: { HOME: home, CLAUDE_CONFIG_DIR: config }, log: join(config, 'onscope', GUARD_EVENTS) };
}

const lines = (log) => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

// One line, only the five keys, and none of the input's text in it.
function oneLine(log, want, input) {
  const all = lines(log);
  assert.equal(all.length, 1, JSON.stringify(all));
  const [l] = all;
  assert.deepEqual(Object.keys(l).sort(), ['at', 'decision', 'guard', 'rule', 'session']);
  assert.deepEqual({ guard: l.guard, decision: l.decision, rule: l.rule, session: l.session }, want);
  assert.ok(!Number.isNaN(Date.parse(l.at)));
  const text = readFileSync(log, 'utf8');
  for (const part of input) assert.ok(!text.includes(part), `the log holds ${part}`);
  assert.equal(statSync(log).mode & 0o777, 0o600);
}

test('kill-guard: a deny writes one line with no input text', () => {
  const { env, log } = freshEnv();
  const out = run('PreToolUse', 'kill-guard.mjs', 'kill -9 -1', { env });
  assert.equal(out.hookSpecificOutput?.permissionDecision, 'deny');
  oneLine(log, { guard: 'kill-guard', decision: 'deny', rule: 'kill-all', session: SESSION }, ['-9 -1']);
});

test('kill-guard: a line with no kill in it is not logged', () => {
  const { env, log } = freshEnv();
  run('PreToolUse', 'kill-guard.mjs', 'ls -la && git status', { env });
  assert.deepEqual(lines(log), []);
});

test('kill-guard: a kill whose target it cannot read passes without a word, logged as passed-unread', () => {
  const { env, log } = freshEnv();
  const out = run('PreToolUse', 'kill-guard.mjs', 'pkill -f "$EXAMPLE"', { env });
  assert.equal(out.hookSpecificOutput, undefined);
  oneLine(log, { guard: 'kill-guard', decision: 'allow', rule: 'passed-unread', session: SESSION }, ['EXAMPLE']);
});

test('heredoc-guard: a deny writes one line with no input text; a checked here-document logs allow', () => {
  const { env, log } = freshEnv();
  const command = "cat > /tmp/example/notes.txt <<'EOF'\ncat <<'EOF'\ninner\nEOF\nrm -rf /tmp/example/x\nEOF";
  const out = run('PreToolUse', 'heredoc-guard.mjs', command, { env });
  assert.equal(out.hookSpecificOutput?.permissionDecision, 'deny');
  oneLine(log, { guard: 'heredoc-guard', decision: 'deny', rule: 'early-end', session: SESSION }, ['notes.txt', '/tmp/example', 'inner', 'EOF']);
  const next = freshEnv();
  run('PreToolUse', 'heredoc-guard.mjs', "cat > /tmp/example/a.txt <<'EOF'\nhello\nEOF", { env: next.env });
  oneLine(next.log, { guard: 'heredoc-guard', decision: 'allow', rule: 'clean', session: SESSION }, ['a.txt', 'hello']);
  run('PreToolUse', 'heredoc-guard.mjs', 'echo hi', { env: next.env });
  assert.equal(lines(next.log).length, 1, 'a line with no here-document is not logged');
});

test('skill-shell-guard: a deny writes one line with no input text', () => {
  const { env, log } = freshEnv();
  const out = run('PreSkillShellCommand', 'skill-shell-guard.mjs', 'git commit -m "release notes for example-app"', { env });
  assert.equal(out.hookSpecificOutput?.permissionDecision, 'deny');
  oneLine(log, { guard: 'skill-shell-guard', decision: 'deny', rule: 'git-injected', session: SESSION }, ['commit', 'release notes', 'example-app']);
});

test('secret-scan: a credential-shaped command is denied and its log line holds none of it', () => {
  const s = sandbox();
  const log = join(s.env.CLAUDE_CONFIG_DIR, 'onscope', GUARD_EVENTS);
  const token = 'ghp' + '_' + 'Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2Ji1Hg0FeDcBa';
  const command = `git commit -m "deploy key ${token}"`;
  const out = run('PreToolUse', 'secret-scan.mjs', command, { env: s.env, cwd: s.repo, permission_mode: 'bypassPermissions' });
  assert.equal(out.hookSpecificOutput?.permissionDecision, 'deny');
  oneLine(log, { guard: 'secret-scan', decision: 'deny', rule: 'credential', session: SESSION }, [token, token.slice(4, 16), 'deploy key', s.repo, s.home]);
});

test('secret-scan: a staged credential asks in default mode; a clean commit logs allow', () => {
  const s = sandbox();
  const log = join(s.env.CLAUDE_CONFIG_DIR, 'onscope', GUARD_EVENTS);
  const token = 'ghp' + '_' + 'Qa1Ws2Ed3Rf4Tg5Yh6Uj7Ik8Ol9Pz0XcVbNm';
  s.stage('config/app.env', `TOKEN=${token}\n`);
  const out = run('PreToolUse', 'secret-scan.mjs', 'git commit -m wip', { env: s.env, cwd: s.repo });
  assert.equal(out.hookSpecificOutput?.permissionDecision, 'ask');
  oneLine(log, { guard: 'secret-scan', decision: 'ask', rule: 'credential', session: SESSION }, [token, 'app.env', 'wip', s.repo]);
  git(s.repo, 'reset', '-q');
  writeFileSync(join(s.repo, 'notes.md'), 'plain text\n');
  git(s.repo, 'add', 'notes.md');
  run('PreToolUse', 'secret-scan.mjs', 'git commit -m notes', { env: s.env, cwd: s.repo });
  const all = lines(log);
  assert.equal(all.length, 2);
  assert.deepEqual({ decision: all[1].decision, rule: all[1].rule }, { decision: 'allow', rule: 'clean' });
  run('PreToolUse', 'secret-scan.mjs', 'ls -la', { env: s.env, cwd: s.repo });
  assert.equal(lines(log).length, 2, 'a line with no git action is not logged');
});

test('guardLog keeps only fixed words and a plain session id, and never throws', () => {
  const D = join(tempDir(), 'data');
  guardLog('kill-guard', 'deny', 'kill-all', 'abc-123_DEF', D);
  guardLog('kill-guard', 'deny', 'kill-all', 'x"; rm -rf /tmp/example', D); // not plain: null
  guardLog('kill-guard', 'deny', 'kill -9 1', 's', D); // not a fixed word: dropped
  guardLog('kill-guard', 'Deny', 'x', 's', D);
  const all = lines(join(D, GUARD_EVENTS));
  assert.deepEqual(all.map((l) => l.session), ['abc-123_DEF', null]);
  assert.equal(statSync(join(D, GUARD_EVENTS)).mode & 0o777, 0o600);
  assert.equal(statSync(D).mode & 0o077, 0, 'the folder it makes is the user\'s alone');
  // A data folder it cannot write (a file in its place) drops the line.
  const blocked = join(tempDir(), 'file');
  writeFileSync(blocked, '');
  assert.doesNotThrow(() => guardLog('kill-guard', 'deny', 'kill-all', 's', join(blocked, 'data')));
});
