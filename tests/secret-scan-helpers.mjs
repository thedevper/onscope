// Shared by the secret-scan tests: a temp home with a git repo, and the scanner run as a hook.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run, tempDir } from './helpers.mjs';

export const git = (cwd, ...args) => {
  const res = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout;
};

export function sandbox({ safety, settings, name = 'shop-demo-api' } = {}) {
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
  if (safety) writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches: safety(realpathSync(repo)), log: [] }));
  if (settings) writeFileSync(join(config, 'settings.json'), JSON.stringify(settings));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config };
  const scan = (command, cwd = repo) => {
    const res = run('scripts/secret-scan.mjs', { env, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', tool_input: { command } }) });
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

