// #924: a background worker whose session died mid-turn stays listed as state working with no pid and no status
// (tests/fixtures/real/claude-agents-stalled.ts). It is woken as an ended one is (AC5.8); one only starting, which lists
// the same shape for ~2 s, is never woken beside its own process (AC5.10).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ended, holds, STALL_SETTLE_MS, stalled, stopAndWake } from '../scripts/lib/wake.mjs';
import { dead, running, starting } from './fixtures/real/claude-agents-stalled.ts';

const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' });
// Each `claude agents --json` gives the next listing (the last one repeats); a wake says it woke the session.
const replay = (listings, session, alive = [], woke = true) => {
  const calls = [];
  const pauses = [];
  let i = 0;
  const run = async (argv) => {
    calls.push(argv[0] === '/bin/ps' ? `ps ${argv[2]}` : argv.slice(1).join(' '));
    if (argv[0] === '/bin/ps') return alive.includes(argv[2]) ? ok(`${argv[2]}\n`) : { exitCode: 1, stdout: '', stderr: '' };
    if (argv[1] === 'agents') return ok(JSON.stringify(listings[Math.min(i++, listings.length - 1)]));
    if (argv[1] === 'stop') return ok();
    return ok(woke ? `note: woke session ${session.slice(0, 8)} with its saved options.\n` : '');
  };
  return { run, calls, pauses, pause: async (ms) => void pauses.push(ms) };
};
const wakes = (calls) => calls.filter((c) => c.startsWith('--resume') || c.startsWith('stop'));

test('AC5.8 the shape is named stalled; ended and holds still read it running, so a worktree check, the pane and --send see a starting session as live', () => {
  assert.equal(stalled(dead), true);
  assert.equal(stalled(starting), true);
  assert.equal(ended(dead), false);
  assert.equal(holds(dead), true);
  // With a process it is a running one, whatever its state; not background, the owner's own terminal.
  assert.equal(stalled(running), false);
  assert.equal(stalled({ ...dead, status: 'busy' }), false);
  assert.equal(stalled({ ...dead, kind: 'interactive' }), false);
  assert.equal(stalled({ ...dead, state: 'blocked' }), false);
});

test('AC5.8 --wake wakes a dead mid-turn session with no stop, after the start window shows no process came', async () => {
  const r = replay([[dead]], dead.sessionId);
  assert.deepEqual(await stopAndWake(r.run, 'c', dead.sessionId, 'go on', { pause: r.pause }), { outcome: 'sent', detail: '' });
  assert.deepEqual(wakes(r.calls), [`--resume ${dead.sessionId} --bg go on`], 'no claude stop, one wake');
  assert.deepEqual(r.pauses, [STALL_SETTLE_MS]);
  assert.ok(STALL_SETTLE_MS >= 4 * 2_200, 'the settle stays far past the 2.2 s start window measured (the fixture)');
  assert.equal(r.calls.filter((c) => c === 'agents --json').length, 3, 'listed twice, then again after the settle');
});

test('AC5.10 a session listed working with no pid that gets a process within the settle is held, never woken beside it', async () => {
  const r = replay([[starting], [starting], [running]], starting.sessionId);
  assert.deepEqual(await stopAndWake(r.run, 'c', starting.sessionId, 'go on', { pause: r.pause }), { outcome: 'busy', detail: 'started since: idle' });
  assert.deepEqual(wakes(r.calls), [], 'no stop, no second session');
  // Without a way to wait it cannot tell a start from a death: held.
  const n = replay([[starting]], starting.sessionId);
  assert.equal((await stopAndWake(n.run, 'c', starting.sessionId, 'go on')).outcome, 'busy');
  assert.deepEqual(wakes(n.calls), []);
});

test('AC5.10 a process found for it in its sessions file after the settle is waited for, not woken beside', async () => {
  const r = replay([[dead]], dead.sessionId, ['4242']);
  const out = await stopAndWake(r.run, 'c', dead.sessionId, 'go on', { pause: r.pause, tries: 2, pidOf: async () => 4242 });
  assert.deepEqual(out, { outcome: 'busy', detail: 'its process 4242 still runs' });
  assert.deepEqual(wakes(r.calls), []);
});

test('AC5.8 a wake that prints nothing, then reads its session still starting (working, no pid), is decided by its transcript, never unreached', async () => {
  // Dead at the two reads and the settle; after the wake, resuming, it lists the same shape (no pid yet) at every re-read.
  const r = replay([[dead]], dead.sessionId, [], false);
  const landed = async () => true;
  const sent = await stopAndWake(r.run, 'c', dead.sessionId, 'go on', { pause: r.pause, landed });
  assert.equal(sent.outcome, 'sent', 'the answer in its transcript');
  // Not in its transcript yet: unconfirmed, which nothing retries, never unreached, which the pane retries (a second send).
  const q = replay([[dead]], dead.sessionId, [], false);
  assert.equal((await stopAndWake(q.run, 'c', dead.sessionId, 'go on', { pause: q.pause, landed: async () => false })).outcome, 'unconfirmed');
  assert.deepEqual(wakes(q.calls), [`--resume ${dead.sessionId} --bg go on`]);
});
