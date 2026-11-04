import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftOf, envPart } from '../skills/master/scripts/cmux.mjs';
import { lineFor, plan, resumeLine } from '../skills/master/scripts/restart.mjs';

test('the resume line keeps the permission mode and model, and the session id and name', () => {
  const argv = ['claude', '--permission-mode', 'bypassPermissions', '--name', 'demo-api-6f', '--settings', '/x/s.json', '--model', 'opus', 'Read', 'your', 'brief'];
  assert.equal(resumeLine(argv, 'sid-1', 'refund'), "claude '--permission-mode' 'bypassPermissions' '--model' 'opus' --resume sid-1 --name 'refund'");
  assert.equal(resumeLine(['claude', '--dangerously-skip-permissions', '--resume', 'old'], 'sid-2', "it's"), "claude '--dangerously-skip-permissions' --resume sid-2 --name 'it'\\''s'");
});

test('a worker, or a session that ran with suggestions off, is resumed with them off; others as they were', () => {
  const argv = ['claude', '--permission-mode', 'bypassPermissions'];
  const off = (line) => line.startsWith('CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false claude ');
  const [worker, other] = plan([{ sessionId: 'a', name: 'x', status: 'idle' }, { sessionId: 'b', name: 'y', status: 'idle' }], [{ name: 'refund', session: 'a' }]);
  assert.ok(off(lineFor(worker, argv, 'PATH=/bin')), 'a registered worker');
  assert.ok(off(lineFor(other, argv, 'PATH=/bin CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false')), 'a reopened session or an ended worker');
  assert.ok(lineFor(other, argv, 'PATH=/bin').startsWith('claude '), 'any other session');
  assert.match(lineFor(other, argv, ''), / --resume b --name 'y'$/);
  // Run by the real binary behind cmux's shim, it still comes back through the bare `claude` (the shim adds
  // cmux's --settings), not by that path.
  assert.ok(off(lineFor(worker, ['/Users/x/.local/bin/claude', '--session-id', 'a', '--settings', '/x/s.json', '--model', 'opus'], '')));
});

test('a variable named in the command line is not the environment (macOS ps -E prints both)', () => {
  const command = "/Users/x/.local/bin/claude --name y Quote CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false in the docs";
  const env = envPart(command, `${command} PATH=/bin CMUX_SURFACE_ID=0F0F0F0F-0000-0000-0000-000000000000`);
  assert.ok(!env.includes('PROMPT_SUGGESTION'));
  assert.ok(env.startsWith('PATH=/bin '));
  const [, other] = plan([{ sessionId: 'a', name: 'x', status: 'idle' }, { sessionId: 'b', name: 'y', status: 'idle' }], [{ name: 'refund', session: 'a' }]);
  assert.ok(lineFor(other, command.split(' '), env).startsWith('claude '));
  // A ps line that does not start with the command line is kept whole.
  assert.equal(envPart('other', 'PATH=/bin'), 'PATH=/bin');
});

test('a worker comes back under its worker name; the master, this session and busy ones are left alone', () => {
  const sessions = [
    { sessionId: 'a', name: 'demo-api-6f', status: 'idle' },
    { sessionId: 'b', name: 'onscope-master', status: 'idle' },
    { sessionId: 'c', name: 'me', status: 'busy' },
    { sessionId: 'd', name: 'other', status: 'waiting' },
    { sessionId: 'e', name: 'plain-1a', status: 'idle' },
  ];
  const got = plan(sessions, [{ name: 'refund', session: 'a' }], { self: 'c' });
  assert.deepEqual(got.map((s) => [s.name, s.skip]), [['refund', ''], ['onscope-master', 'the master (restart it on its own)'], ['me', 'this session'], ['other', 'waiting'], ['plain-1a', '']]);
  assert.deepEqual(plan(sessions, [{ name: 'refund', session: 'a' }], { names: ['refund'] }).map((s) => s.sessionId), ['a']);
});

test('a draft is read from the prompt box: empty, one line, or unreadable when it spans lines', () => {
  const box = (...l) => ['output', '─────', ...l, '─────', '  ⏵⏵ bypass'].join('\n');
  assert.equal(draftOf(box('❯ ')), '');
  assert.equal(draftOf(box('❯ merge PR #19 ให้เลย')), 'merge PR #19 ให้เลย');
  assert.equal(draftOf(box('❯ line one', '  line two')), undefined);
  assert.equal(draftOf('no prompt here'), undefined);
});
