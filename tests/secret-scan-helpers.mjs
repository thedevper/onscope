// Shared by the secret-scan tests: a temp home with a git repo, and the scanner run as a hook.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, tempDir } from './helpers.mjs';

// A unified diff that adds these lines to f.txt, as findInDiff reads it.
export const diffOf = (lines, file = 'f.txt') => [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join('\n');

// The secret-scan entry of hooks/hooks.json, run the way Claude Code runs it.
const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
export const ENTRY = hooks.PreToolUse.flatMap((g) => g.hooks).find((h) => h.args.some((a) => a.endsWith('secret-scan.mjs')));
export function runEntry({ env, input, PATH = process.env.PATH }) {
  const args = ENTRY.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT));
  const res = spawnSync(ENTRY.command, args, { env: { PATH, ...env }, input, encoding: 'utf8', timeout: ENTRY.timeout * 1000 });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr, error: res.error };
}

export const git = (cwd, ...args) => {
  const res = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout;
};

// A written safety.json counts only with the log lines `set` writes and the owner's yes marks; handWritten leaves both out.
// One request per log entry: a request counts for the first entry that carries it.
const confirmedLog = (switches, n = 0) => Object.entries(switches).flatMap(([scope, v]) => Object.entries(v).map(([line, to]) => ({ at: '2026-11-01T10:00:00+07:00', scope, line, from: 'ask', to, by: 'owner yes', request: `0123456789abc${String(n++).padStart(3, '0')}` })));

export function sandbox({ safety, settings, name = 'shop-demo-api', handWritten = false } = {}) {
  const home = tempDir();
  const repo = join(home, name);
  const config = join(home, 'config');
  const data = join(config, 'onscope');
  mkdirSync(repo);
  mkdirSync(data, { recursive: true });
  git(repo, 'init', '-q');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.test');
  writeFileSync(join(repo, 'README.md'), '# demo\n');
  git(repo, 'add', 'README.md');
  git(repo, 'commit', '-q', '-m', 'init');
  if (safety) {
    const switches = safety(realpathSync(repo));
    const log = handWritten ? [] : confirmedLog(switches);
    writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches, log }));
    // The owner's yes for each logged request, as the UserPromptSubmit hook writes it.
    writeFileSync(join(data, 'safety.confirmed.json'), JSON.stringify({ marks: log.map(({ at, scope, line, to, request }) => ({ at, scope, line, to, request, used: true, usedAt: at })) }));
  }
  if (settings) writeFileSync(join(config, 'settings.json'), JSON.stringify(settings));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config };
  const scan = (command, cwd = repo, extraEnv = {}) => {
    const res = runEntry({ env: { ...env, ...extraEnv }, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', tool_input: { command } }) });
    const out = res.code === 0 && res.stdout.trim() ? JSON.parse(res.stdout) : {};
    return { ...res, out, decision: out.hookSpecificOutput?.permissionDecision, reason: out.hookSpecificOutput?.permissionDecisionReason ?? '' };
  };
  const stage = (file, text) => {
    mkdirSync(join(repo, file, '..'), { recursive: true });
    writeFileSync(join(repo, file), text);
    git(repo, 'add', file);
  };
  return { home, repo, env, scan, stage };
}

