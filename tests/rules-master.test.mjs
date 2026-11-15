import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { contextOf, ROOT, run, tempDir } from './helpers.mjs';

// Owner 2026-11-15 postmortem: a guard stopped the owner's order in the master and Claude sent the owner to another
// session. The master page says the order goes through by the guard's own path, and the path it names is real.
test('a master session is told to carry out a guarded order of the owner by the guard\'s own path, naming a skill that exists', () => {
  const home = tempDir();
  const data = join(home, 'config', 'onscope');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [] }));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config'), CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MASTER: data };
  const res = run('skills/master/scripts/master-start.mjs', { env, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's1', cwd: join(home, 'm') }) });
  assert.equal(res.code, 0, res.stderr);
  const ctx = contextOf(res.stdout);
  const rule = ctx.split('\n').find((l) => l.includes('a guard stops'));
  assert.ok(rule, ctx);
  assert.match(rule, /in the same turn/);
  assert.match(rule, /never send the owner to another session/);
  const skill = rule.match(/`onscope:([a-z-]+)` skill/)?.[1];
  assert.ok(skill && existsSync(join(ROOT, 'skills', skill, 'SKILL.md')), `the named skill exists: ${skill}`);
});
