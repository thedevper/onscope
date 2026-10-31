import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const rules = readFileSync(join(ROOT, 'rules', 'rules.md'), 'utf8').trim();

function check(res) {
  assert.equal(res.code, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.ok(ctx.includes(rules), 'the whole rules page is injected');
  assert.ok(ctx.length < 10000, 'stays under the native 10k SessionStart cap');
}

test('injects the rules page from CLAUDE_PLUGIN_ROOT', () => {
  const home = tempDir();
  const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'test-session' });
  check(run('scripts/session-start.mjs', { env: { HOME: home, CLAUDE_PLUGIN_ROOT: ROOT }, input }));
});

test('finds the rules page without CLAUDE_PLUGIN_ROOT and with empty stdin', () => {
  check(run('scripts/session-start.mjs', { env: { HOME: tempDir() } }));
});

test('bad stdin does not break the hook', () => {
  check(run('scripts/session-start.mjs', { env: { HOME: tempDir() }, input: 'not json' }));
});
