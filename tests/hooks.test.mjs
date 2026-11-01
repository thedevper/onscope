import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

test('journal entries are async; secret-scan and the broker are the only sync tool hooks', () => {
  for (const h of handlers.filter((x) => script(x) === 'scripts/journal.mjs')) assert.equal(h.async, true, h.event);
  const scan = handlers.find((h) => h.event === 'PreToolUse');
  assert.equal(scan.matcher, 'Bash');
  assert.equal(scan.if, 'Bash(git *)');
  assert.equal(scan.onFailure, undefined, 'M1 stub must not fail closed; M4 adds block with the real scanner');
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

test('no hook in M1 fails closed', () => {
  for (const h of handlers) assert.notEqual(h.onFailure, 'block', `${h.event} must not block when it fails`);
});

test('with no node on PATH every hook command fails, and none is configured to block', () => {
  const emptyPath = tempDir('onscope-nopath-');
  for (const h of handlers) {
    const args = h.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT));
    const res = spawnSync(h.command, args, { env: { PATH: emptyPath, HOME: tempDir() }, input: '{}', encoding: 'utf8' });
    assert.equal(res.error?.code, 'ENOENT', `${h.event}: node must not be found`);
    // A failing command hook with onFailure unset or "continue" does not block the action (hooks.md).
    assert.ok(h.onFailure === undefined || h.onFailure === 'continue', `${h.event}: onFailure is ${h.onFailure}`);
  }
});

test('hooks.json loads the one hooks module, mods/index.tsx, which registers every mod', () => {
  const { modules } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  assert.deepEqual(modules, ['../mods/index.tsx']);
  assert.ok(existsSync(join(ROOT, 'hooks', modules[0])), 'the module path resolves from hooks/');
  const index = readFileSync(join(ROOT, 'mods', 'index.tsx'), 'utf8');
  const mods = readdirSync(join(ROOT, 'mods')).filter((n) => n.endsWith('.tsx') && n !== 'index.tsx');
  for (const mod of mods) {
    const alias = new RegExp(`register as (\\w+) \\} from '\\./${mod.replace('.tsx', '')}'`).exec(index)?.[1];
    assert.ok(alias, `${mod} is imported`);
    assert.match(index, new RegExp(`\\b${alias}\\(on, options\\)`), `${mod} is called`);
  }
});

test('the journal hook sees every file-editing tool, not only Edit and Write', () => {
  const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const journal = (hooks.PostToolUse ?? []).find((e) => e.hooks?.some((h) => /journal\.mjs/.test([h.command, ...(h.args ?? [])].join(' '))));
  assert.ok(journal, 'a PostToolUse entry runs journal.mjs');
  for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash']) assert.ok(journal.matcher.split('|').includes(tool), tool);
});
