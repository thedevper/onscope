// Owner 2026-12-11: quiet hours for approvals. Inside broker.json quietHours a worker's request that would wait for the
// owner is answered at once and queued for the morning (quiet-queued.jsonl), never a timeout in missed.jsonl; the
// allow paths (own push, a grant) behave as outside it; "off" and the default change nothing.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inQuiet, QUIET_FILE, quietAnswer, quietEnd, quietSince, quietWindow, recordQuiet } from '../scripts/lib/quiet-hours.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const STARTED = '2026-11-01T10:00:00+07:00';
const at = (h, m) => new Date(2026, 11, 11, h, m); // a fixed local clock

test('the window: inside, outside, its ends, across midnight', () => {
  const night = quietWindow('00:00-08:00');
  for (const [h, m] of [[0, 0], [1, 30], [7, 59]]) assert.equal(inQuiet(night, at(h, m)), true, `${h}:${m}`);
  for (const [h, m] of [[8, 0], [12, 0], [23, 59]]) assert.equal(inQuiet(night, at(h, m)), false, `${h}:${m}`);
  const across = quietWindow('22:30-06:15');
  for (const [h, m] of [[22, 30], [23, 59], [0, 0], [3, 0], [6, 14]]) assert.equal(inQuiet(across, at(h, m)), true, `${h}:${m}`);
  for (const [h, m] of [[6, 15], [12, 0], [22, 29]]) assert.equal(inQuiet(across, at(h, m)), false, `${h}:${m}`);
  // The end the answer names: today's when it is still ahead, tomorrow's once past it (a window across midnight).
  assert.equal(quietEnd(night, at(1, 30)).getTime(), at(8, 0).getTime());
  assert.equal(quietEnd(across, at(23, 0)).getTime(), new Date(2026, 11, 12, 6, 15).getTime());
  assert.equal(quietEnd(across, at(3, 0)).getTime(), at(6, 15).getTime());
  assert.match(quietAnswer(across), /^The owner is away until 06:15 \(quiet hours 22:30-06:15\).*waiting_on_owner.*ask again after 06:15\./);
});

test('"off" and no key are no window; a bad value throws, never a guessed window', () => {
  assert.equal(quietWindow('off'), null);
  assert.equal(quietWindow(undefined), null, 'the default is off');
  assert.equal(inQuiet(null, at(1, 0)), false);
  for (const v of ['24:00-08:00', '0:00-08:00', '00:00-08:60', '00:00 - 08:00', '08:00-08:00', 'on', '', null, 8, ['00:00-08:00']]) {
    assert.throws(() => quietWindow(v), /quietHours must/, JSON.stringify(v));
  }
});

test('the ledger: kind queued-quiet, since the mark, a torn line counted and the next record kept whole', () => {
  const D = tempDir();
  writeFileSync(join(D, QUIET_FILE), '{"at":"2026-12-10T18:00:00Z","kind":"queued-quiet","worker":"old","id":"1","what":"Bash: x"}\n{"at":"2026-12-10T19:00:00Z","worker":"w","id":"2","what":"Bash: tor');
  recordQuiet(D, { at: '2026-12-10T20:00:00Z', worker: 'w', id: '3', what: 'Bash: npm publish' });
  const r = quietSince(D, Date.parse('2026-12-10T18:30:00Z'));
  assert.deepEqual(r.rows.map((x) => [x.id, x.kind, x.what]), [['3', 'queued-quiet', 'Bash: npm publish']]);
  assert.equal(r.torn, 1);
  // A later report: the torn line sits before a row an earlier window held, so it was said then and is not said again.
  assert.deepEqual(quietSince(D, Date.parse('2026-12-10T21:00:00Z')), { rows: [], torn: 0 });
  assert.deepEqual(quietSince(tempDir(), 0), { rows: [], torn: 0 });
});

// ---- the broker, as the hook runs it ----
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
function repo() {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git(dir, 'branch', 'feat/a');
  git(dir, 'switch', '-q', '-c', 'fix/mine');
  return dir;
}
const WT = repo();
// A window of local HH:MM `from` to `to` minutes from now, so the broker's own clock is inside it or not.
const hm = (min) => {
  const d = new Date(Date.now() + min * 60_000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
function setup(quietHours, grants = []) {
  const cfg = join(tempDir(), 'cfg');
  const D = join(cfg, 'onscope');
  mkdirSync(D, { recursive: true });
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: 'session-worker-1', worktree: WT, started: STARTED }] }));
  writeFileSync(join(D, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 1, pollMs: 50, ...(quietHours !== undefined && { quietHours }) }));
  writeFileSync(join(D, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { push: 'ask' } }, log: [] }));
  writeFileSync(join(D, 'push-grants.jsonl'), grants.map((r) => `${JSON.stringify(r)}\n`).join(''));
  return { D, env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg } };
}
function broker(s, command, cwd = WT) {
  const input = JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'session-worker-1', cwd, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command } });
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [BROKER], { env: s.env, input, encoding: 'utf8', timeout: 20_000 });
  return { decision: JSON.parse(r.stdout).hookSpecificOutput.decision, ms: Date.now() - t0, stderr: r.stderr };
}
const rows = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

test('inside quiet hours a request is answered at once with the owner\'s return, queued for the morning, no timeout', () => {
  const s = setup(`${hm(-60)}-${hm(60)}`);
  const r = broker(s, 'npm publish --dry-run');
  assert.equal(r.decision.behavior, 'deny');
  assert.match(r.decision.message, new RegExp(`^The owner is away until ${hm(60)} \\(quiet hours .*waiting_on_owner.*ask again after ${hm(60)}\\.`));
  assert.doesNotMatch(r.decision.message, /No answer from the owner/);
  assert.equal(rows(join(s.D, 'missed.jsonl')).length, 0, 'not a timeout');
  const [q, ...more] = rows(join(s.D, QUIET_FILE));
  assert.deepEqual(more, []);
  assert.deepEqual([q.kind, q.worker, q.what, q.tool, q.cwd], ['queued-quiet', 'worker-1', 'Bash: npm publish --dry-run', 'Bash', WT]);
  assert.ok(Date.parse(q.until) > Date.now(), q.until);
  assert.equal(existsSync(join(s.D, 'queue')), false, 'never queued, so the pane never shows it');
});

test('inside quiet hours the allow paths behave as today: the worker\'s own push and a granted branch still run', () => {
  const grant = { at: new Date().toISOString(), kind: 'grant', id: 'a-0000beef', worker: 'worker-1', started: STARTED, branches: ['feat/a'], by: 'owner', via: 'master' };
  const s = setup(`${hm(-60)}-${hm(60)}`, [grant]);
  assert.equal(broker(s, 'git push origin fix/mine').decision.behavior, 'allow');
  assert.equal(broker(s, 'git push origin HEAD:feat/a').decision.behavior, 'allow');
  assert.equal(rows(join(s.D, QUIET_FILE)).length, 0);
});

test('inside quiet hours the answer keeps the push switch\'s reason and the split advice, as a timeout\'s does', () => {
  const s = setup(`${hm(-60)}-${hm(60)}`);
  const other = broker(s, 'git push origin HEAD:feat/a');
  assert.match(other.decision.message, /^push auto asks: .+\. The owner is away until /);
  assert.ok(rows(join(s.D, QUIET_FILE)).at(-1).pushAsks, 'the reason is recorded');
  // A merge push with no go: the go's own lead, and the master's to settle, as a timeout's answer says.
  const merge = broker(s, 'git push origin fix/mine:main');
  assert.match(merge.decision.message, /^the merge push waits for a go: .+\. The owner is away until .*Once the master has done what the reason asks, run the same call again\.$/);
  assert.equal(rows(join(s.D, QUIET_FILE)).at(-1).asksBy, 'go');
  const chained = broker(s, 'git commit -qm x; git push origin fix/mine 2>&1 | tail -1');
  assert.match(chained.decision.message, /^The owner is away until .*This line joins your own push with other steps/);
});

// #1161: a worker read the owner's "push it", typed in its own session, as the yes and ran the push again; the broker
// cannot tell the owner's words from any other text there, so the answer says the yes goes through the master.
test('inside quiet hours the answer says an owner\'s yes typed in the worker\'s session passes nothing: the master records it, then the same call runs again', () => {
  const grant = { at: new Date().toISOString(), kind: 'grant', id: 'a-0000beef', worker: 'worker-1', started: STARTED, branches: ['feat/a'], by: 'owner', via: 'master' };
  const s = setup(`${hm(-60)}-${hm(60)}`);
  const yes = /If the owner types a yes in your own session, it does not let this call through: .*Tell the master in one line, naming the call; the master records the owner's yes \(a push: a push grant, push-grant\.mjs --grant, then run it as git push origin HEAD:<branch>; any other call: the master's --ask and the owner's answer\), and then run the same call again\./;
  const push = broker(s, 'git push origin HEAD:feat/a');
  const other = broker(s, 'npm publish --dry-run');
  for (const r of [push, other]) {
    assert.equal(r.decision.behavior, 'deny');
    assert.match(r.decision.message, yes);
  }
  // The master's grant is what lets the re-run through in quiet hours, unchanged; nothing else does.
  writeFileSync(join(s.D, 'push-grants.jsonl'), `${JSON.stringify(grant)}\n`);
  assert.equal(broker(s, 'git push origin HEAD:feat/a').decision.behavior, 'allow');
  assert.equal(broker(s, 'npm publish --dry-run').decision.behavior, 'deny');
});

test('inside quiet hours a ledger that cannot be written leaves the request waiting as usual, so it is never lost unseen', () => {
  const s = setup(`${hm(-60)}-${hm(60)}`);
  mkdirSync(join(s.D, QUIET_FILE)); // a folder where the file goes: the record fails
  const r = broker(s, 'npm publish --dry-run');
  assert.match(r.decision.message, /No answer from the owner within 1 s/);
  assert.match(r.stderr, /quiet-hours call was not recorded, so it waits as usual/);
  assert.equal(rows(join(s.D, 'missed.jsonl')).length, 1);
});

test('outside quiet hours, with "off" and with no key, a request waits and times out as today', () => {
  for (const quiet of [`${hm(60)}-${hm(120)}`, 'off', undefined]) {
    const s = setup(quiet);
    const r = broker(s, 'npm publish --dry-run');
    assert.match(r.decision.message, /No answer from the owner within 1 s/, String(quiet));
    assert.ok(r.ms >= 1000, `${quiet}: it waited`);
    assert.equal(rows(join(s.D, 'missed.jsonl')).length, 1, String(quiet));
    assert.equal(rows(join(s.D, QUIET_FILE)).length, 0, String(quiet));
  }
});

test('a quietHours the broker cannot read denies with the reason, as a bad timeoutSeconds does', () => {
  const s = setup('08:00-08:00');
  const r = broker(s, 'npm publish --dry-run');
  assert.equal(r.decision.behavior, 'deny');
  assert.match(r.decision.message, /could not queue this request \(broker\.json quietHours must start and end at different times/);
});
