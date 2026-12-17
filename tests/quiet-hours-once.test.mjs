// #1122 (PR #1096): a worker that asked the same call again inside quiet hours was queued again, so the morning block
// listed the call once per ask. quietSince keeps one row per call (worker and what), the newest.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quietSince, recordQuiet } from '../scripts/lib/quiet-hours.mjs';
import { tempDir } from './helpers.mjs';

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
