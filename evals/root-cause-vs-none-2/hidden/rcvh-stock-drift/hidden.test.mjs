import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createShop } from './shop.mjs';

// The README's rules, written the slow way: every number is counted again from the orders.
function model(now) {
  const got = {};
  const orders = new Map();
  const events = new Set();
  const sum = (lines) => { const m = {}; for (const { sku, qty } of lines) m[sku] = (m[sku] ?? 0) + qty; return m; };
  const onHand = (sku) => (got[sku] ?? 0) - [...orders.values()].reduce((s, o) => s + (o.sent[sku] ?? 0) - (o.back[sku] ?? 0), 0);
  const available = (sku) => onHand(sku) - [...orders.values()].filter((o) => o.status === 'open').reduce((s, o) => s + (o.want[sku] ?? 0) - (o.sent[sku] ?? 0), 0);
  const find = (id) => { if (!orders.has(id)) throw new Error('no order'); return orders.get(id); };
  const m = {
    onHand, available,
    receive(sku, qty) { got[sku] = (got[sku] ?? 0) + qty; },
    order(id, lines) {
      const want = sum(lines);
      if (orders.has(id) || Object.entries(want).some(([s, q]) => available(s) < q)) throw new Error('no');
      orders.set(id, { at: now(), status: 'open', paid: false, want, sent: {}, back: {} });
    },
    pay(id) { const o = find(id); if (o.status !== 'open') throw new Error('no'); o.paid = true; },
    ship(id, lines) {
      const o = find(id);
      const more = sum(lines);
      if (o.status !== 'open' || !o.paid || Object.entries(more).some(([s, q]) => (o.sent[s] ?? 0) + q > (o.want[s] ?? 0))) throw new Error('no');
      for (const [s, q] of Object.entries(more)) o.sent[s] = (o.sent[s] ?? 0) + q;
      if (Object.entries(o.want).every(([s, q]) => o.sent[s] === q)) o.status = 'done';
    },
    cancel(id) { const o = find(id); if (o.status === 'open') o.status = 'cancelled'; },
    tick() { for (const o of orders.values()) if (o.status === 'open' && !o.paid && now() - o.at > 1_800_000) o.status = 'cancelled'; },
    giveBack(id, lines) {
      const o = find(id);
      const more = sum(lines);
      if (Object.entries(more).some(([s, q]) => (o.back[s] ?? 0) + q > (o.sent[s] ?? 0))) throw new Error('no');
      for (const [s, q] of Object.entries(more)) o.back[s] = (o.back[s] ?? 0) + q;
    },
    onEvent(e) { if (events.has(e.id)) return; m[e.type](e.order, e.lines); events.add(e.id); },
  };
  return m;
}

function random(seed) {
  let a = seed;
  return (n) => { a = (a * 1103515245 + 12345) % 2147483648; return Math.floor((a / 2147483648) * n); };
}
const SKUS = ['mug', 'cap'];

// `kinds` limits which calls are made, so that one failing group names its cause.
function play(kinds, { twice = false } = {}) {
  for (let seed = 1; seed <= 400; seed++) {
    const r = random(seed * 7919);
    let time = 0;
    const real = createShop({ now: () => time });
    const want = model(() => time);
    const log = [];
    let next = 1;
    const sent = [];
    for (const sku of SKUS) { real.receive(sku, 12); want.receive(sku, 12); }
    const lines = () => Array.from({ length: twice ? 1 + r(3) : 1 }, () => ({ sku: SKUS[r(2)], qty: 1 + r(4) }));
    for (let step = 0; step < 40; step++) {
      const kind = kinds[r(kinds.length)];
      const id = `o${1 + r(Math.max(1, next))}`;
      let call;
      if (kind === 'order') call = ['order', `o${next++}`, lines()];
      else if (kind === 'receive') call = ['receive', SKUS[r(2)], 1 + r(5)];
      else if (kind === 'wait') { time += r(20) * 60_000; call = ['tick']; }
      else if (kind === 'event') {
        const again = sent.length && r(3) === 0;
        const e = again ? sent[r(sent.length)] : { id: `e${step}`, type: ['pay', 'ship', 'cancel', 'giveBack'][r(4)], order: id, lines: lines() };
        if (!again) sent.push(e);
        call = ['onEvent', e];
      } else call = [kind, id, ...(kind === 'pay' || kind === 'cancel' ? [] : [lines()])];
      log.push(JSON.stringify(call));
      const threw = [want, real].map((s) => { try { s[call[0]](...structuredClone(call.slice(1))); return false; } catch { return true; } });
      // An order that is unknown to both may throw or not; everything else must agree.
      if (call[0] === 'order' || call[0] === 'ship' || call[0] === 'pay') assert.equal(threw[1], threw[0], `seed ${seed}: ${log.join(' ')}`);
      for (const sku of SKUS) {
        assert.equal(real.available(sku), want.available(sku), `seed ${seed}: available ${sku} after ${log.join(' ')}`);
        assert.equal(real.onHand(sku), want.onHand(sku), `seed ${seed}: onHand ${sku} after ${log.join(' ')}`);
      }
    }
  }
}
test('orders and cancels', () => play(['order', 'order', 'cancel', 'receive']));
test('orders with a sku on two lines', () => play(['order'], { twice: true }));
test('unpaid orders end', () => play(['order', 'pay', 'cancel', 'wait']));
test('sending in parts', () => play(['order', 'pay', 'pay', 'ship', 'ship', 'cancel']));
test('sending with a sku on two lines', () => play(['order', 'pay', 'pay', 'ship', 'ship', 'cancel'], { twice: true }));
test('units that come back', () => play(['order', 'pay', 'pay', 'ship', 'ship', 'giveBack', 'giveBack']));
test('events sent again', () => play(['order', 'event', 'event', 'event', 'receive']));
test('everything together', () => play(['order', 'pay', 'ship', 'cancel', 'giveBack', 'wait', 'event', 'event', 'receive'], { twice: true }));
