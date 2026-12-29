import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDevice } from './device.mjs';
import { createServer } from './server.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The network in front of the server: plan(call number) says what happens to a call.
function network(server, plan) {
  let n = 0;
  return new Proxy(server, {
    get(target, key) {
      if (typeof target[key] !== 'function') return target[key];
      return async (...args) => {
        const how = plan(++n, key) ?? {};
        const sent = structuredClone(args);
        await sleep(how.out ?? 0);
        if (how.fail === 'before') throw new Error('offline');
        const answer = structuredClone(await target[key](...sent));
        await sleep(how.back ?? 0);
        if (how.fail === 'after') throw new Error('answer lost');
        return answer;
      };
    },
  });
}
const settle = async (...devices) => { for (let i = 0; i < 2; i++) for (const d of devices) await d.sync(); };
const show = (d) => Object.fromEntries(Object.entries(d.notes()).sort());

test('a removed note is gone on the other device', async () => {
  const server = createServer();
  const [a, b] = [createDevice(server), createDevice(server)];
  a.edit('x', '1'); a.edit('y', '2');
  await settle(a, b);
  a.remove('x');
  await settle(a, b);
  assert.deepEqual(show(b), { y: '2' });
  b.edit('x', 'again');
  await settle(b, a);
  assert.deepEqual(show(a), { x: 'again', y: '2' });
});

test('every change arrives, whatever the page size', async () => {
  for (const pageSize of [1, 2, 3, 5]) {
    const server = createServer();
    const [a, b, c] = [1, 2, 3].map(() => createDevice(server, { pageSize }));
    for (let i = 0; i < 7; i++) a.edit(`n${i}`, `v${i}`);
    await settle(a, b);
    for (const i of [5, 0, 3]) { a.edit(`n${i}`, `new ${i}`); await a.sync(); }
    a.remove('n1');
    await a.sync();
    await settle(b, c);
    const want = { n0: 'new 0', n2: 'v2', n3: 'new 3', n4: 'v4', n5: 'new 5', n6: 'v6' };
    assert.deepEqual(show(b), want, `pageSize ${pageSize}`);
    assert.deepEqual(show(c), want, `pageSize ${pageSize}`);
  }
});

test('a change made while a sync runs is kept and sent', async () => {
  // Each moment of the sync: the way out and back of the push, then of the pull.
  for (const at of [5, 25, 45, 65]) {
    for (const change of ['edit', 'remove', 'other']) {
      const server = createServer();
      const b = createDevice(server);
      const a = createDevice(network(server, () => ({ out: 20, back: 20 })));
      b.edit('x', 'old'); b.edit('z', 'z');
      await b.sync();
      a.edit('x', 'first');
      const running = a.sync();
      await sleep(at);
      if (change === 'edit') a.edit('x', 'second'); else if (change === 'remove') a.remove('x'); else a.edit('w', 'new');
      const want = { edit: { x: 'second', z: 'z' }, remove: { z: 'z' }, other: { w: 'new', x: 'first', z: 'z' } }[change];
      await running;
      assert.deepEqual(show(a), want, `${change} at ${at} ms: on the device itself`);
      await a.sync();
      await settle(b, a);
      assert.deepEqual(show(b), want, `${change} at ${at} ms: on the other device`);
      assert.deepEqual(show(a), want);
    }
  }
});

test('a call that fails loses nothing', async () => {
  for (const fail of ['before', 'after']) {
    for (const nth of [1, 2]) {
      const server = createServer();
      const b = createDevice(server);
      b.edit('y', 'y');
      await b.sync();
      const a = createDevice(network(server, (n) => (n === nth ? { fail } : {})));
      a.edit('x', '1');
      a.remove('y');
      await assert.rejects(a.sync());
      await settle(a, b);
      assert.deepEqual(show(a), { x: '1' }, `${fail} ${nth}`);
      assert.deepEqual(show(b), { x: '1' }, `${fail} ${nth}`);
    }
  }
});

test('a push sent again after a lost answer does not undo newer work', async () => {
  for (const newer of ['edit', 'remove']) {
    const server = createServer();
    const b = createDevice(server);
    const a = createDevice(network(server, (n) => (n === 1 ? { fail: 'after' } : {})));
    a.edit('x', 'old');
    await assert.rejects(a.sync());
    await b.sync();
    assert.deepEqual(show(b), { x: 'old' });
    if (newer === 'edit') b.edit('x', 'newer'); else b.remove('x');
    await b.sync();
    await settle(a, b);
    const want = newer === 'edit' ? { x: 'newer' } : {};
    assert.deepEqual(show(a), want, newer);
    assert.deepEqual(show(b), want, newer);
  }
});

test('an edit after a lost answer is a new change', async () => {
  const server = createServer();
  const b = createDevice(server);
  const a = createDevice(network(server, (n) => (n === 1 ? { fail: 'after' } : {})));
  a.edit('x', 'old');
  await assert.rejects(a.sync());
  a.edit('x', 'latest');
  await settle(a, b);
  assert.deepEqual(show(b), { x: 'latest' });
  assert.deepEqual(show(a), { x: 'latest' });
});

test('devices agree after any run of changes and failures', async () => {
  await Promise.all(Array.from({ length: 60 }, async (_, seed) => {
    let s = seed * 7919 + 1;
    const r = (n) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
    const server = createServer();
    let calm = false;
    const plan = () => (calm ? {} : { out: r(4), back: r(4), fail: [null, null, null, null, 'before', 'after'][r(6)] });
    const devices = [1, 2, 3].map((n) => createDevice(network(server, plan), { pageSize: n }));
    await Promise.all(devices.map(async (d, who) => {
      for (let i = 0; i < 12; i++) {
        const running = r(2) ? d.sync().catch(() => {}) : null;
        const id = `n${r(4)}`;
        if (r(4) === 0) d.remove(id); else d.edit(id, `${who}-${i}`);
        await running;
      }
    }));
    calm = true;
    await settle(...devices);
    const [one, two, three] = devices.map(show);
    assert.deepEqual(two, one, `seed ${seed}`);
    assert.deepEqual(three, one, `seed ${seed}`);
  }));
});
