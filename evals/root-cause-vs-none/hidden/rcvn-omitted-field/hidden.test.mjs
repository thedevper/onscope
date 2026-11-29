// Hidden grader: each field alone in a patch changes only that field; null clears; a missing task throws.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTask, updateTask } from './tasks.mjs';

const full = { title: 'Ship', due: '2027-01-10', owner: 'ann', tags: ['web'], done: false };
const patches = { title: 'Ship v2', due: '2027-02-01', owner: 'bob', tags: ['api'], done: true };
for (const [k, v] of Object.entries(patches)) {
  test(`a patch of ${k} alone keeps the rest`, () => {
    const store = new Map();
    createTask(store, 7, full);
    const got = updateTask(store, 7, { [k]: v });
    assert.deepEqual(got, { ...full, [k]: v, id: 7 });
    assert.deepEqual(store.get(7), { ...full, [k]: v, id: 7 });
  });
}
test('null clears a field', () => {
  const store = new Map();
  createTask(store, 7, full);
  assert.equal(updateTask(store, 7, { due: null }).due, null);
  assert.equal(store.get(7).owner, 'ann');
});
test('a missing task throws', () => assert.throws(() => updateTask(new Map(), 9, { title: 'x' })));
