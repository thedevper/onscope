import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runNext } from './worker.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The table of db.mjs; latency(op, n) is told which write to a row this is (1 = the first).
function table(ids, latency) {
  const rows = new Map(ids.map((id) => [id, { id, task: `task ${id}` }]));
  let writes = 0;
  const reach = (op, isWrite) => sleep(latency(op, isWrite ? ++writes : 0));
  return {
    rows,
    async all() { await reach('all'); return [...rows.values()].map((r) => ({ ...r })); },
    async upsert(id, fields) { await reach('upsert', true); rows.set(id, { ...rows.get(id), ...fields, id }); },
    async updateIf(id, expected, fields) {
      await reach('updateIf', true);
      const row = rows.get(id);
      if (!row || Object.entries(expected).some(([k, v]) => row[k] !== v)) return false;
      rows.set(id, { ...row, ...fields });
      return true;
    },
    async remove(id) { await reach('remove'); rows.delete(id); },
  };
}

test('two workers that see the same free job: one runs it', async () => {
  const db = table(['a'], (op) => (op === 'all' ? 1 : 40));
  const ran = [];
  const got = await Promise.all([1, 2].map(() => runNext(db, async (j) => { ran.push(j.id); await sleep(20); }, { leaseMs: 5000 })));
  assert.deepEqual(ran, ['a']);
  assert.deepEqual(got.sort(), [false, true]);
});

test('a worker that lost one job takes the next free one', async () => {
  const db = table(['a', 'b'], () => 10);
  const ran = [];
  const got = await Promise.all([1, 2].map(() => runNext(db, async (j) => { ran.push(j.id); await sleep(50); }, { leaseMs: 5000 })));
  assert.deepEqual(ran.sort(), ['a', 'b']);
  assert.deepEqual(got, [true, true]);
});

test('a renewal still on its way when the job ends does not bring the job back', async () => {
  // The claim is the first write; the renewal, the second, takes 250 ms to reach the database.
  const db = table(['a'], (op, n) => (n >= 2 ? 250 : 1));
  const ran = [];
  await runNext(db, async (j) => { ran.push(j.id); await sleep(70); }, { leaseMs: 150 });
  await sleep(600);
  await runNext(db, async (j) => { ran.push(j.id); }, { leaseMs: 150 });
  assert.deepEqual(ran, ['a']);
  assert.equal(db.rows.size, 0);
});

test('a long job keeps its lease', async () => {
  const db = table(['a'], () => 2);
  const ran = [];
  const handler = async (j) => { ran.push(j.id); await sleep(1300); };
  const first = runNext(db, handler, { leaseMs: 400 });
  for (let i = 0; i < 11; i++) { await sleep(100); assert.equal(await runNext(db, handler, { leaseMs: 400 }), false); }
  await first;
  assert.deepEqual(ran, ['a']);
});

test('a job whose handler throws is run again after its lease', async () => {
  const db = table(['a'], () => 1);
  await assert.rejects(runNext(db, async () => { throw new Error('boom'); }, { leaseMs: 100 }), /boom/);
  assert.equal(db.rows.get('a')?.task, 'task a');
  await sleep(250);
  let task;
  assert.equal(await runNext(db, async (j) => { task = j.task; }, { leaseMs: 100 }), true);
  assert.equal(task, 'task a');
});
