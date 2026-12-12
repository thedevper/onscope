// #1109: the master records the owner's yes for its own media batch, the same way it does for a worker's
// [อนุมัติ] question, so gen.mjs submit --worker master --approval <id> passes the money gate.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { approvals, pressRows, run, setup } from './lib/worker-fixture.mjs';

const BATCH_Q = 'media batch b-1 (abcdef123456): 1 job, est. $0.04, up to $0.05';

test("--ask master takes the master's own batch question, and --approve master records the owner's yes", () => {
  const s = setup();
  const a = approvals(s);

  const ask = run(s, ['--ask', 'master', BATCH_Q, 'สร้าง', 'ไม่สร้าง']);
  assert.equal(ask.code, 0, ask.stderr);
  const id = /master (a-[0-9a-f]{8}) question/.exec(ask.stdout)?.[1];
  assert.ok(id, ask.stdout);

  a.say([a.reply(`master (${id}) asks ${a.req.id}`), ...pressRows(`master (${id})`, 'สร้าง', { labels: ['สร้าง', 'ไม่สร้าง'] })]);

  const res = run(s, ['--approve', 'master', id, 'allow', 'สร้าง']);
  assert.equal(res.code, 0, res.stderr);
  const rec = a.records().at(-1);
  assert.deepEqual(
    { worker: rec.worker, id: rec.id, decision: rec.decision, choice: rec.choice, by: rec.by },
    { worker: 'master', id, decision: 'allow', choice: 'สร้าง', by: 'owner' }
  );
});
