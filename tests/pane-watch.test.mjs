// Issue #415: a master whose mods were unloaded is told the way back by its UserPromptSubmit hook, which reads the
// pane's heartbeat (poll.alive / poll.start) from the end of D/pane-events.jsonl.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { GRACE_MS, NOTICE, paneState, STALE_MS } from '../skills/master/scripts/pane-watch.mjs';
import { contextOf, run, tempDir } from './helpers.mjs';

const SCRIPT = 'skills/master/scripts/pane-watch.mjs';
const NOW = Date.parse('2026-11-20T12:00:00Z');
const line = (msAgo, kind, extra = {}) => JSON.stringify({ at: new Date(NOW - msAgo).toISOString(), kind, ...extra });
const write = (D, name, lines) => writeFileSync(join(D, name), lines.map((l) => `${l}\n`).join(''));

test('a newest line within the window is alive; an older one, or no log, is stale', () => {
  const D = tempDir();
  assert.equal(paneState(D, NOW), 'stale', 'no log at all');
  write(D, 'pane-events.jsonl', [line(STALE_MS - 1_000, 'poll.alive')]);
  assert.equal(paneState(D, NOW), 'alive', 'a heartbeat just inside the window');
  write(D, 'pane-events.jsonl', [line(60_000, 'poll.alive'), line(STALE_MS + 1, 'poll.alive')]);
  assert.equal(paneState(D, NOW), 'stale', 'the last line decides');
  write(D, 'pane-events.jsonl', [line(STALE_MS + 1, 'poll.alive'), line(60_000, 'item.drawn')]);
  assert.equal(paneState(D, NOW), 'alive', 'any line proves the mod ran: a pane from before the heartbeat');
});

test('an empty log falls back to pane-events.1.jsonl, a torn last line to the one before', () => {
  const D = tempDir();
  writeFileSync(join(D, 'pane-events.jsonl'), '');
  write(D, 'pane-events.1.jsonl', [line(5 * 60_000, 'poll.alive')]);
  assert.equal(paneState(D, NOW), 'alive', 'just turned over');
  write(D, 'pane-events.jsonl', [line(STALE_MS + 1, 'item.drawn')]);
  assert.equal(paneState(D, NOW), 'stale', 'a line in the newer file ends the search');
  writeFileSync(join(D, 'pane-events.jsonl'), `${line(60_000, 'poll.alive')}\n{"at":"2026-11-20T1`);
  assert.equal(paneState(D, NOW), 'alive', 'an append in flight');
  writeFileSync(join(D, 'pane-events.jsonl'), '{"at":"2026-11-20T1\n\n');
  assert.equal(paneState(D, NOW), 'unknown', 'bytes but no whole line: no notice, no fallback to the older file');
});

test('a log it cannot open is an error, not a dead pane', () => {
  const D = tempDir();
  write(D, 'pane-events.1.jsonl', [line(60_000, 'poll.alive')]);
  write(D, 'pane-events.jsonl', [line(60_000, 'poll.alive')]);
  chmodSync(join(D, 'pane-events.jsonl'), 0o000); // EACCES at open, unlike a folder, which opens and fails the read
  assert.throws(() => paneState(D, NOW), { code: 'EACCES' });
});

test('a big log is judged by its last line, from the tail alone', () => {
  const D = tempDir();
  const filler = Array.from({ length: 3000 }, (_, i) => line(STALE_MS * 2, 'item.drawn', { text: `row ${i} ${'x'.repeat(40)}` }));
  write(D, 'pane-events.jsonl', [...filler, line(60_000, 'toast', { text: 'y'.repeat(100) })]);
  assert.equal(paneState(D, NOW), 'alive');
  write(D, 'pane-events.jsonl', [line(60_000, 'poll.alive'), ...filler]);
  assert.equal(paneState(D, NOW), 'stale', 'a fresh line before the old tail is never read');
});

// The hook itself, as Claude Code runs it: the master is the session master-session.json records.
const MASTER = 'aaaaaaaa-1111-2222-3333-444444444444';
function hook({ recorded = MASTER, since = 5 * 60_000 } = {}) {
  const home = tempDir();
  const config = join(home, '.claude');
  const D = join(config, 'onscope');
  mkdirSync(D, { recursive: true });
  if (recorded) writeFileSync(join(D, 'master-session.json'), JSON.stringify({ sessionId: recorded, at: new Date(Date.now() - since).toISOString() }));
  const go = (session = MASTER) => run(SCRIPT, { env: { HOME: home, CLAUDE_CONFIG_DIR: config }, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: session ?? undefined, prompt: 'hi' }) });
  return { D, go };
}

test('in the master with no recent log line the hook adds the notice, naming the way back', () => {
  const res = hook().go();
  assert.equal(res.code, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.equal(contextOf(res.stdout), NOTICE);
  assert.match(NOTICE, /\/master-pane.*\/restart/);
});

test('silent when the pane is alive, and in any session that is not the recorded master', () => {
  const { D, go } = hook();
  writeFileSync(join(D, 'pane-events.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), kind: 'poll.alive', ms: 1000 })}\n`);
  assert.equal(go().stdout, '');
  // A worker, a background session or a `claude -p` the master started inherit ONSCOPE_MASTER but have their own id.
  assert.equal(hook().go('bbbbbbbb-1111-2222-3333-444444444444').stdout, '');
  assert.equal(hook().go('').stdout, '');
  assert.equal(hook({ recorded: null }).go().stdout, '', 'no master set up');
  const torn = hook();
  writeFileSync(join(torn.D, 'master-session.json'), JSON.stringify({ at: new Date(Date.now() - 5 * 60_000).toISOString() }));
  assert.equal(torn.go(null).stdout, '', 'a record with no id never matches a hook input with none');
  const timeless = hook();
  writeFileSync(join(timeless.D, 'master-session.json'), JSON.stringify({ sessionId: MASTER }));
  assert.equal(timeless.go().stdout, '', 'a record with no time');
});

test('a master started under GRACE_MS ago is not told yet: its pane has not logged poll.start', () => {
  assert.equal(hook({ since: 0 }).go().stdout, '');
  assert.equal(contextOf(hook({ since: GRACE_MS + 5_000 }).go().stdout), NOTICE);
});

test('a log it cannot read never fails the prompt', () => {
  const { D, go } = hook();
  mkdirSync(join(D, 'pane-events.jsonl')); // a folder where the file should be
  const res = go();
  assert.equal(res.code, 0);
  assert.match(res.stderr, /onscope pane-watch:/);
});
