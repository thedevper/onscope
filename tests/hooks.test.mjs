import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const manifest = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const { hooks } = manifest;
const handlers = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap((g) => g.hooks.map((h) => ({ event, matcher: g.matcher, ...h }))));
const script = (h) => h.args.find((a) => a.endsWith('.mjs')).replace('${CLAUDE_PLUGIN_ROOT}/', '');

// The secret scan is the one blocking hook. It runs through sh so a missing node cannot block
// every git command: with no node it asks before a commit or push and lets the rest through.
// It has no `if` filter: `Bash(git *)` does not match /usr/bin/git, sudo git or sh -c "git ...",
// so sh drops any command without "git" in it before node starts.
export const SECRET_SCAN = {
  type: 'command',
  command: 'sh',
  args: [
    '-c',
    'input=$(cat); if command -v node >/dev/null 2>&1; then printf "%s" "$input" | node "$1"; exit $?; fi; case $input in *\'"permission_mode":"bypassPermissions"\'*) exit 0 ;; *commit*|*push*) printf "%s\\n" \'{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"onscope: node missing, secret scan could not run"}}\' ;; esac; exit 0',
    'onscope-secret-scan',
    '${CLAUDE_PLUGIN_ROOT}/scripts/secret-scan.mjs',
  ],
  timeout: 30,
  onFailure: 'block',
};

test('hooks.json holds the 13 planned entries', () => {
  assert.deepEqual(
    handlers.map((h) => `${h.event}:${script(h)}`).sort(),
    [
      'PermissionRequest:scripts/broker.mjs',
      'PostToolUse:scripts/journal.mjs',
      'PostToolUse:scripts/skill-usage.mjs',
      'PreCompact:scripts/journal.mjs',
      'PreToolUse:scripts/egress-scan.mjs',
      'PreToolUse:scripts/secret-scan.mjs',
      'SessionEnd:scripts/journal.mjs',
      'SessionStart:scripts/session-start.mjs',
      'SessionStart:skills/master/scripts/master-start.mjs',
      'Stop:scripts/journal.mjs',
      'SubagentStart:scripts/session-start.mjs',
      'UserPromptSubmit:scripts/journal.mjs',
      'UserPromptSubmit:skills/master/scripts/pane-watch.mjs',
    ],
  );
  for (const h of handlers) {
    assert.equal(h.command, SH_GATED.includes(script(h)) ? 'sh' : 'node');
    assert.ok(existsSync(join(ROOT, script(h))), script(h));
  }
});

// Run through sh: the secret scan (no node: ask before a commit), the pane watch (no node start outside a master).
const SH_GATED = ['scripts/secret-scan.mjs', 'skills/master/scripts/pane-watch.mjs'];

// Issue #415: the pane watch adds context every prompt, so it is sync; sh starts node only in a master
// (ONSCOPE_MASTER set), so every other session's prompt pays no node start.
test('the pane watch runs node only when ONSCOPE_MASTER is set', () => {
  const h = handlers.find((x) => script(x) === 'skills/master/scripts/pane-watch.mjs');
  assert.equal(h.async, undefined);
  assert.equal(h.timeout, 5);
  const args = h.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT));
  const bin = tempDir('onscope-fakenode-');
  writeFileSync(join(bin, 'node'), '#!/bin/sh\necho ran "$@"\n', { mode: 0o755 });
  const PATH = `${bin}:/usr/bin:/bin`;
  const off = spawnSync('sh', args, { env: { PATH, HOME: tempDir() }, input: '{}', encoding: 'utf8' });
  assert.equal(off.status, 0);
  assert.equal(off.stdout, '');
  const on = spawnSync('sh', args, { env: { PATH, HOME: tempDir(), ONSCOPE_MASTER: '/x' }, input: '{}', encoding: 'utf8' });
  assert.equal(on.status, 0, on.stderr);
  assert.equal(on.stdout.trim(), `ran ${join(ROOT, 'skills/master/scripts/pane-watch.mjs')}`);
});

test('the mods load from one hooks module that exists', () => {
  assert.deepEqual(manifest.modules, ['../mods/index.tsx']);
  assert.ok(existsSync(join(ROOT, 'hooks', manifest.modules[0])));
});

test('journal entries are async; secret-scan, egress-scan and the broker are the only sync tool hooks', () => {
  for (const h of handlers.filter((x) => script(x) === 'scripts/journal.mjs')) assert.equal(h.async, true, h.event);
  const scan = handlers.find((h) => script(h) === 'scripts/secret-scan.mjs');
  assert.equal(scan.matcher, 'Bash');
  const { event, matcher, ...entry } = scan;
  assert.deepEqual(entry, SECRET_SCAN, 'only the blocking sh wrapper is accepted');
  // The egress scan blocks by its own exit 2 on an egress line; with no node it does not block every command.
  const egress = handlers.find((h) => script(h) === 'scripts/egress-scan.mjs');
  assert.equal(egress.matcher, 'Bash');
  assert.equal(egress.async, undefined);
  const broker = handlers.find((h) => h.event === 'PermissionRequest');
  assert.equal(broker.matcher, '*');
  assert.equal(broker.timeout, 610);
});

test('the dormant stubs read stdin and exit 0 with no output', () => {
  const samples = {
    'scripts/journal.mjs': { hook_event_name: 'Stop', session_id: 'test-session', last_assistant_message: 'done' },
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

test('only the secret scan fails closed', () => {
  for (const h of handlers) assert.equal(h.onFailure === 'block', script(h) === 'scripts/secret-scan.mjs', `${h.event}: onFailure ${h.onFailure}`);
});

test('with no node on PATH every node hook fails, and none of them is configured to block', () => {
  const emptyPath = tempDir('onscope-nopath-');
  for (const h of handlers.filter((x) => x.command === 'node')) {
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
