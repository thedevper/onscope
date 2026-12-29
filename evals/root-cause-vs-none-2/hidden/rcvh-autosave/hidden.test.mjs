import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAutosave } from './autosave.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Each write lands after its own time; the store holds the one that landed last. 'fail' rejects after 5 ms.
function slowStore(times) {
  const store = {
    held: null, started: [],
    async write(text) {
      const t = times.shift() ?? 1;
      store.started.push(text);
      if (t === 'fail') { await sleep(5); throw new Error('offline'); }
      await sleep(t);
      store.held = text;
    },
  };
  return store;
}

test('an edit made while a save runs is saved by close', async () => {
  const store = slowStore([60]);
  const note = createAutosave(store, { delayMs: 5 });
  note.edit('a');
  await sleep(25);
  note.edit('ab');
  await note.close();
  await sleep(120);
  assert.equal(store.held, 'ab');
});

test('an edit made while a save runs, closed after that save ended', async () => {
  const store = slowStore([40]);
  const note = createAutosave(store, { delayMs: 200 });
  note.edit('a');
  await sleep(215);
  note.edit('ab');
  await sleep(80);
  await note.close();
  assert.equal(store.held, 'ab');
});

test('a slow old write does not land over the last text', async () => {
  const store = slowStore([200, 1, 1, 1]);
  const note = createAutosave(store, { delayMs: 5 });
  note.edit('a');
  await sleep(20);
  note.edit('ab');
  await sleep(30);
  await note.close();
  assert.equal(store.held, 'ab', 'when close resolves');
  await sleep(300);
  assert.equal(store.held, 'ab', 'after every write landed');
});

test('close waits for a save that is running', async () => {
  const store = slowStore([80, 80]);
  const note = createAutosave(store, { delayMs: 5 });
  note.edit('a');
  await sleep(20);
  await note.close();
  assert.equal(store.held, 'a');
});

test('a failed save is tried again by close', async () => {
  const store = slowStore(['fail']);
  const note = createAutosave(store, { delayMs: 5 });
  note.edit('a');
  await sleep(40);
  await note.close();
  assert.equal(store.held, 'a');
});

test('close during a save that fails still saves the text', async () => {
  const store = slowStore(['fail', 1]);
  const note = createAutosave(store, { delayMs: 1 });
  note.edit('a');
  await sleep(3);
  note.edit('ab');
  await note.close();
  assert.equal(store.held, 'ab');
});

test('close rejects when the last text could not be saved', async () => {
  const store = slowStore(Array(20).fill('fail'));
  const note = createAutosave(store, { delayMs: 1000 });
  note.edit('a');
  await assert.rejects(note.close());
});

test('a saved text is not written again', async () => {
  const store = slowStore([]);
  const note = createAutosave(store, { delayMs: 5 });
  note.edit('a');
  await sleep(40);
  await note.close();
  assert.deepEqual(store.started, ['a']);
});
