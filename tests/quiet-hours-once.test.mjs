// #1122 (PR #1096): a worker that asked the same call again inside quiet hours was queued again, so the morning block
// listed the call once per ask. quietSince keeps one row per call (worker and what), the newest.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { callKey } from '../scripts/missed.mjs';
import { callRef, QUIET_FILE, quietSince, recordQuiet } from '../scripts/lib/quiet-hours.mjs';
import { ROOT, tempDir } from './helpers.mjs';

// Far from most hosts' zone: quiet hours are local time, so the broker must run in the zone this test counts in.
process.env.TZ = 'Pacific/Kiritimati';

test('#1122: a call queued twice inside quiet hours is one row, its newest; another call or worker keeps its own', () => {
  const D = tempDir();
  const row = (at, worker, what) => recordQuiet(D, { at, worker, id: `${Date.parse(at)}-1`, what });
  row('2026-12-10T18:00:00.000Z', 'refund', 'Bash: git push origin feat/refund');
  row('2026-12-10T18:10:00.000Z', 'ledger', 'Bash: git push origin feat/refund');
  row('2026-12-10T18:20:00.000Z', 'refund', 'Bash: npm publish');
  row('2026-12-10T19:00:00.000Z', 'refund', 'Bash: git push origin feat/refund');
  const { rows, torn } = quietSince(D, Date.parse('2026-12-10T17:00:00Z'));
  assert.equal(torn, 0);
  assert.deepEqual(rows.map((r) => [r.at.slice(11, 16), r.worker, r.what]), [
    ['18:10', 'ledger', 'Bash: git push origin feat/refund'],
    ['18:20', 'refund', 'Bash: npm publish'],
    ['19:00', 'refund', 'Bash: git push origin feat/refund'],
  ]);
});

// #1122 (PR #1188 review): the broker's re-ask check (a master --ask of the yes's id after the yes holds the call) had
// two surviving mutants: `>` read as `>=` (an ask at the yes's own time is no re-ask) and a pane yes dated by its
// record's `at` instead of the press (`promptAt`), which lets an ask between the press and its record pass.
const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const CMD = 'curl -s https://qa.example.com';
function reaskWorld() {
  const WT = tempDir();
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'init', '-q', '-b', 'main'], { cwd: WT, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  const cfg = join(tempDir(), 'cfg');
  const D = join(cfg, 'onscope');
  mkdirSync(D, { recursive: true });
  const hm = (min) => {
    const d = new Date(Date.now() + min * 60_000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: 'session-worker-1', worktree: WT, started: '2026-11-01T10:00:00+07:00' }] }));
  writeFileSync(join(D, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 1, pollMs: 50, quietHours: `${hm(-60)}-${hm(60)}` }));
  writeFileSync(join(D, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { push: 'ask', approvals: 'ask' } }, log: [] })); // approvals ask, stored: the default is judge (#1302).
  writeFileSync(join(cfg, 'session.jsonl'), ''); // no transcript to read holds the call (#1316)
  const iso =(ms) => new Date(ms).toISOString();
  const key = callKey('Bash', { command: CMD }, WT);
  const what = `[อนุมัติ] run the read-only check (call ${callRef(key)}) [yes | not yet]`;
  return {
    quiet: join(D, QUIET_FILE),
    held: (at) => writeFileSync(join(D, QUIET_FILE), `${JSON.stringify({ at: iso(at), kind: 'queued-quiet', worker: 'worker-1', id: `${at}-1`, what: `Bash: ${CMD}`, tool: 'Bash', cwd: WT, key, ref: callRef(key) })}\n`),
    yes: (at, promptAt) => writeFileSync(join(D, 'approvals.jsonl'), `${JSON.stringify({ at: iso(at), worker: 'worker-1', id: 'a-0000cafe', kind: 'question', what, decision: 'allow', choice: 'yes', by: 'owner', via: 'pane', promptAt: iso(promptAt) })}\n`),
    ask: (at) => writeFileSync(join(D, 'asks.jsonl'), `${JSON.stringify({ at: iso(at), worker: 'worker-1', id: 'a-0000cafe', what })}\n`),
    run: () => {
      const input = JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'session-worker-1', transcript_path: join(cfg, 'session.jsonl'), cwd: WT, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command: CMD } });
      const r = spawnSync(process.execPath, [BROKER], { env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg, TZ: process.env.TZ }, input, encoding: 'utf8', timeout: 20_000 });
      return JSON.parse(r.stdout).hookSpecificOutput.decision.behavior;
    },
  };
}

test('#1122: a master ask at the very time of the owner\'s yes is no re-ask: the held call runs', () => {
  const now = Date.now();
  const w = reaskWorld();
  w.held(now - 60_000);
  w.yes(now - 30_000, now - 30_000);
  w.ask(now - 30_000);
  assert.equal(w.run(), 'allow');
});

test('#1122: a pane yes is dated by its press: a master ask after the press and before its record holds the call', () => {
  const now = Date.now();
  // Pressed 50 s ago, recorded by --approved 10 s ago; the master asked the same id again 30 s ago.
  const w = reaskWorld();
  w.held(now - 90_000);
  w.yes(now - 10_000, now - 50_000);
  w.ask(now - 30_000);
  assert.equal(w.run(), 'deny', 'asked again after the press');
  assert.equal(readFileSync(w.quiet, 'utf8').trim().split('\n').length, 2, 'inside quiet hours: queued again, not timed out');
  // The control: the same record with the ask before the press runs the call.
  const c = reaskWorld();
  c.held(now - 90_000);
  c.yes(now - 10_000, now - 50_000);
  c.ask(now - 70_000);
  assert.equal(c.run(), 'allow', 'asked before the press');
});
