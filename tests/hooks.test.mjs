import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const handlers = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap((g) => g.hooks.map((h) => ({ event, matcher: g.matcher, ...h }))));
const script = (h) => h.args[0].replace('${CLAUDE_PLUGIN_ROOT}/', '');

test('hooks.json holds the 8 planned entries', () => {
  assert.deepEqual(
    handlers.map((h) => `${h.event}:${script(h)}`).sort(),
    [
      'PermissionRequest:scripts/broker.mjs',
      'PostToolUse:scripts/journal.mjs',
      'PreCompact:scripts/journal.mjs',
      'PreToolUse:scripts/secret-scan.mjs',
      'SessionEnd:scripts/journal.mjs',
      'SessionStart:scripts/session-start.mjs',
      'Stop:scripts/journal.mjs',
      'UserPromptSubmit:scripts/journal.mjs',
    ],
  );
  for (const h of handlers) {
    assert.equal(h.command, 'node');
    assert.ok(existsSync(join(ROOT, script(h))), script(h));
  }
});

test('journal entries are async; only secret-scan and the broker block', () => {
  for (const h of handlers.filter((x) => script(x) === 'scripts/journal.mjs')) assert.equal(h.async, true, h.event);
  const scan = handlers.find((h) => h.event === 'PreToolUse');
  assert.equal(scan.matcher, 'Bash');
  assert.equal(scan.if, 'Bash(git *)');
  assert.equal(scan.onFailure, 'block');
  const broker = handlers.find((h) => h.event === 'PermissionRequest');
  assert.equal(broker.matcher, '*');
  assert.equal(broker.timeout, 610);
});

test('the dormant stubs read stdin and exit 0 with no output', () => {
  const samples = {
    'scripts/journal.mjs': { hook_event_name: 'Stop', session_id: 'test-session', last_assistant_message: 'done' },
    'scripts/secret-scan.mjs': { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -m test' } },
    'scripts/broker.mjs': { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } },
  };
  for (const [file, input] of Object.entries(samples)) {
    for (const stdin of [JSON.stringify(input), '']) {
      const res = run(file, { env: { HOME: tempDir() }, input: stdin });
      assert.equal(res.code, 0, `${file}: ${res.stderr}`);
      assert.equal(res.stdout, '', file);
      assert.equal(res.stderr, '', file);
    }
  }
});
