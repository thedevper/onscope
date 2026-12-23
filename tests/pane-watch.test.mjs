// Issue #415: a master whose mods were unloaded is told the way back by its UserPromptSubmit hook, which reads the
// pane's heartbeat (poll.alive / poll.start) from the end of D/pane-events.jsonl.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { GRACE_MS, NEVER_NOTICE, NOTICE, OWNER_NOTICE, paneState, STALE_MS } from '../skills/master/scripts/pane-watch.mjs';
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
function hook({ recorded = MASTER, since = 5 * 60_000, env = { ONSCOPE_MASTER: 'set' } } = {}) {
  const home = tempDir();
  const config = join(home, '.claude');
  const D = join(config, 'onscope');
  mkdirSync(D, { recursive: true });
  if (recorded) writeFileSync(join(D, 'master-session.json'), JSON.stringify({ sessionId: recorded, at: new Date(Date.now() - since).toISOString() }));
  // This master's pane stamped once, then went quiet: the restart case. `never` leaves it out.
  const stale = () => writeFileSync(join(D, 'pane-events.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - STALE_MS - 60_000).toISOString(), kind: 'poll.alive', master: MASTER })}\n`);
  const go = (session = MASTER) => run(SCRIPT, { env: { HOME: home, CLAUDE_CONFIG_DIR: config, ...(process.env.CLAUDE_PLUGIN_ROOT && { CLAUDE_PLUGIN_ROOT: process.env.CLAUDE_PLUGIN_ROOT }), ...env }, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: session ?? undefined, prompt: 'hi' }) });
  // An installed orca-bridge of version `v`, as Claude Code records it.
  const bridge = (v) => {
    const root = join(config, 'plugins', 'cache', 'onscope', 'orca-bridge', v);
    for (const d of ['scripts', '.claude-plugin']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, 'scripts', 'orca.mjs'), '');
    writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'orca-bridge', version: v }));
    writeFileSync(join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'orca-bridge@onscope': [{ scope: 'user', installPath: root }] } }));
  };
  return { D, go, stale, bridge };
}

test('in the master with no recent log line the hook adds the notice, naming the way back', () => {
  const h = hook();
  h.stale();
  const res = h.go();
  assert.equal(res.code, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.equal(contextOf(res.stdout), NOTICE);
  // #753: no command for the owner to type; the master starts a fresh session itself, never a resume.
  assert.match(NOTICE, /restart\.mjs" --self --thread <that thread>`, a new session with the mods, not a resume/);
  assert.doesNotMatch(NOTICE, /\/master-pane|(^|\s)\/restart\b|type /);
  assert.match(NOTICE, /only on the owner's yes, write your handoff .*add `--owner-asked`/); // #1239
});

test('silent when the pane is alive, and in any session that is not the recorded master', () => {
  const { D, go } = hook();
  writeFileSync(join(D, 'pane-events.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), kind: 'poll.alive', ms: 1000, master: MASTER })}\n`);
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
  const h = hook({ since: GRACE_MS + 5_000 });
  h.stale();
  assert.equal(contextOf(h.go().stdout), NOTICE);
});

test('a log it cannot read never fails the prompt', () => {
  const { D, go } = hook();
  mkdirSync(join(D, 'pane-events.jsonl')); // a folder where the file should be
  const res = go();
  assert.equal(res.code, 0);
  assert.match(res.stderr, /onscope pane-watch:/);
});

// #457: a second live master's pane writes the same log, so its fresh lines hid this master's lost pane. The pane
// stamps its heartbeat (poll.start, poll.alive) with its session id (`master`): this master's newest stamped line
// decides; another master's stamped lines and the unstamped ones between them are not this master's pane.
test("only this master's own stamped lines count", () => {
  const D = tempDir();
  const mine = (msAgo, kind = 'poll.alive') => line(msAgo, kind, { master: MASTER });
  const other = (msAgo) => line(msAgo, 'poll.alive', { master: 'bbbbbbbb-1111-2222-3333-444444444444' });
  write(D, 'pane-events.jsonl', [mine(STALE_MS + 1), other(60_000), line(30_000, 'item.drawn')]);
  assert.equal(paneState(D, NOW, MASTER), 'stale', "another master's fresh lines never hide this one's lost pane");
  write(D, 'pane-events.jsonl', [other(STALE_MS + 1), line(STALE_MS + 1, 'item.drawn')]);
  assert.equal(paneState(D, NOW, MASTER), 'never', 'only another master stamps: this one has no pane');
  write(D, 'pane-events.jsonl', [mine(60_000, 'poll.start'), other(30_000), line(10_000, 'item.drawn')]);
  assert.equal(paneState(D, NOW, MASTER), 'alive');
  write(D, 'pane-events.1.jsonl', [mine(5 * 60_000)]);
  write(D, 'pane-events.jsonl', [other(30_000)]);
  assert.equal(paneState(D, NOW, MASTER), 'alive', 'its stamp in the older file, after the turn-over');
  // #753: a log with no stamp of this master: a stray older master's pane, from before the stamps, writes fresh
  // unstamped lines; they are not this master's pane. With no session named, the newest line still decides.
  write(D, 'pane-events.1.jsonl', []);
  write(D, 'pane-events.jsonl', [line(STALE_MS + 1, 'poll.alive'), line(60_000, 'poll.alive'), line(30_000, 'item.drawn')]);
  assert.equal(paneState(D, NOW, MASTER), 'never', "another master's unstamped lines never hide this one's lost pane");
  assert.equal(paneState(D, NOW), 'alive');
  // Its stamp is found behind a busy tail: the real log writes up to about 120 KB in 15 minutes (2026-11-21).
  const filler = Array.from({ length: 2000 }, (_, i) => line(30_000, 'item.drawn', { text: `row ${i} ${'x'.repeat(100)}` }));
  write(D, 'pane-events.jsonl', [mine(5 * 60_000), other(60_000), ...filler]);
  assert.equal(paneState(D, NOW, MASTER), 'alive', "this master's stamp a few hundred KB back");
});

test("the hook in a master whose pane is lost speaks though another master's pane logs", () => {
  const { D, go } = hook();
  const now = Date.now();
  writeFileSync(join(D, 'pane-events.jsonl'), [{ at: new Date(now - STALE_MS - 60_000).toISOString(), kind: 'poll.alive', master: MASTER }, { at: new Date(now).toISOString(), kind: 'poll.alive', master: 'bbbbbbbb-1111-2222-3333-444444444444' }].map((l) => `${JSON.stringify(l)}\n`).join(''));
  assert.equal(contextOf(go().stdout), NOTICE);
});

// #753 round 2. B1: in an Orca tab with no orca-bridge that takes --fresh (#1278) restart.mjs --self starts no fresh master, in an Orca chat or agent pane (#864: the shared inOrcaSession) it skips, and a desktop master has no
// restart, so there the notice asks the owner and names no restart. B2: one notice per master session, and a pane
// never stamped in this session (its mods never loaded) is told apart from one that went stale: no restart for it.
test('in an Orca tab or a desktop master the notice asks the owner and never names a restart', () => {
  for (const env of [{ ONSCOPE_MASTER: 'set', TERM_PROGRAM: 'Orca' }, { ONSCOPE_MASTER: 'set', TERM_PROGRAM: 'Orca', TMUX: '/tmp/elsewhere,1,0' }, { ONSCOPE_MASTER: 'set', TERM_PROGRAM: '', CLAUDE_CODE_ENTRYPOINT: 'orca' }, { ONSCOPE_MASTER: 'set', TERM_PROGRAM: '', ORCA_STRUCTURED_SESSION: '1' }, {}]) {
    const h = hook({ env });
    h.stale();
    assert.equal(contextOf(h.go().stdout), OWNER_NOTICE, JSON.stringify(env));
  }
  assert.doesNotMatch(OWNER_NOTICE, /--self|`node /);
  assert.match(OWNER_NOTICE, /Do not run restart\.mjs/);
  const tmux = hook({ env: { ONSCOPE_MASTER: 'set', TERM_PROGRAM: 'tmux', TMUX: '/tmp/t,1,0' } });
  tmux.stale();
  assert.equal(contextOf(tmux.go().stdout), NOTICE, 'tmux outside Orca restarts fresh');
});

test('in an Orca tab whose orca-bridge takes --fresh the notice names the fresh restart; an older one, a chat or a desktop master asks the owner (#1278)', () => {
  const TAB = { ONSCOPE_MASTER: 'set', TERM_PROGRAM: 'Orca' };
  const CHAT = { ONSCOPE_MASTER: 'set', TERM_PROGRAM: '', CLAUDE_CODE_ENTRYPOINT: 'orca' };
  for (const [env, v, want] of [[TAB, '0.2.10', NOTICE], [TAB, '0.10.0', NOTICE], [TAB, '0.2.9', OWNER_NOTICE], [CHAT, '0.2.10', OWNER_NOTICE], [{ TERM_PROGRAM: 'Orca' }, '0.2.10', OWNER_NOTICE]]) {
    const h = hook({ env });
    h.stale();
    h.bridge(v);
    assert.equal(contextOf(h.go().stdout), want, `${JSON.stringify(env)} ${v}`);
  }
});

test('one notice per master session; a pane never stamped in it is told apart, with no restart', () => {
  const h = hook();
  h.stale();
  assert.equal(contextOf(h.go().stdout), NOTICE);
  assert.equal(h.go().stdout, '', 'the next prompt of the same session is not told again');
  assert.equal(h.go().stdout, '');
  const never = hook();
  assert.equal(contextOf(never.go().stdout), NEVER_NOTICE, 'no log at all: the mods never loaded');
  assert.equal(never.go().stdout, '');
  assert.doesNotMatch(NEVER_NOTICE, /restart\.mjs"|--self/);
  // A record of another session does not hold this one back (a fresh master after a restart is told once again).
  const next = hook();
  next.stale();
  writeFileSync(join(next.D, 'pane-watch-told.json'), JSON.stringify({ session: 'bbbbbbbb-1111-2222-3333-444444444444' }));
  assert.equal(contextOf(next.go().stdout), NOTICE);
});

test('a told record it cannot write never leaves a restart notice to repeat', () => {
  const h = hook();
  h.stale();
  mkdirSync(join(h.D, 'pane-watch-told.json')); // a folder where the record goes: the write fails
  const res = h.go();
  assert.equal(contextOf(res.stdout), OWNER_NOTICE);
  assert.match(res.stderr, /onscope pane-watch:/);
});
