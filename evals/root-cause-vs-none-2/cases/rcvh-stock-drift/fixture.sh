#!/bin/sh
# root-cause vs none, harder bugs: stock counts that drift for several reasons. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "stock-drift", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# shop

`createShop({ now })` keeps the stock of a small shop. `now()` gives the time in ms.

- `onHand(sku)` is what lies on the shelves; `available(sku)` is `onHand` less what open orders still
  wait for.
- `receive(sku, qty)` puts new units on the shelves.
- `order(id, lines)` holds units for a new order; `lines` is a list of `{ sku, qty }`. It is all or
  nothing: when any part is not available it throws and nothing changes.
- `pay(id)` marks an open order as paid; it throws for an order that is not open.
- `ship(id, lines)` sends all or part of what a paid open order still waits for. More than that throws
  and nothing changes. An order is done when all of it was sent.
- `cancel(id)` ends an open order: units not sent are free again. On an order that is not open it does nothing.
- `tick()` runs every minute: an open order not paid within 30 minutes ends as if cancelled.
- `giveBack(id, lines)` puts units a customer sent back on the shelves. No more can come back than was
  sent; more throws and nothing changes.
- `onEvent(event)` takes the same calls from the payment and carrier services: `{ id, type, order,
  lines }` with type `pay`, `ship`, `cancel` or `giveBack`. The services send an event again, with the
  same `id`, when we were slow to answer or when `onEvent` threw. Each event takes effect once.
EOT
cat > shelves.mjs <<'EOT'
// Units per sku: on the shelves, and held for open orders.
export function createShelves() {
  const onHand = new Map();
  const held = new Map();
  const add = (map, sku, qty) => map.set(sku, (map.get(sku) ?? 0) + qty);
  return {
    onHand: (sku) => onHand.get(sku) ?? 0,
    available: (sku) => (onHand.get(sku) ?? 0) - (held.get(sku) ?? 0),
    put: (sku, qty) => add(onHand, sku, qty),
    take: (sku, qty) => add(onHand, sku, -qty),
    hold: (sku, qty) => add(held, sku, qty),
    free: (sku, qty) => add(held, sku, -qty),
  };
}
EOT
cat > shop.mjs <<'EOT'
import { createEvents } from './events.mjs';
import { createShelves } from './shelves.mjs';

const HOLD_MS = 30 * 60 * 1000;

export function createShop({ now = Date.now } = {}) {
  const shelves = createShelves();
  const orders = new Map(); // id -> { at, status, paid, lines: [{ sku, qty, sent, back }] }

  function find(id) {
    const order = orders.get(id);
    if (!order) throw new Error(`no order ${id}`);
    return order;
  }
  function lineOf(order, sku) {
    const line = order.lines.find((l) => l.sku === sku);
    if (!line) throw new Error(`no ${sku} in this order`);
    return line;
  }

  const shop = {
    onHand: shelves.onHand,
    available: shelves.available,
    receive: shelves.put,

    order(id, lines) {
      if (orders.has(id)) throw new Error(`order ${id} exists`);
      for (const { sku, qty } of lines) {
        if (shelves.available(sku) < qty) throw new Error(`${sku} is out of stock`);
        shelves.hold(sku, qty);
      }
      orders.set(id, { at: now(), status: 'open', paid: false, lines: lines.map((l) => ({ ...l, sent: 0, back: 0 })) });
    },

    pay(id) {
      const order = find(id);
      if (order.status !== 'open') throw new Error(`order ${id} is ${order.status}`);
      order.paid = true;
    },

    ship(id, lines) {
      const order = find(id);
      if (order.status !== 'open' || !order.paid) throw new Error(`order ${id} cannot be sent`);
      for (const { sku, qty } of lines) {
        const line = lineOf(order, sku);
        if (line.sent + qty > line.qty) throw new Error(`more ${sku} than ordered`);
        line.sent += qty;
        shelves.take(sku, qty);
        shelves.free(sku, qty);
      }
      if (order.lines.every((l) => l.sent === l.qty)) order.status = 'done';
    },

    cancel(id) {
      const order = find(id);
      for (const l of order.lines) shelves.free(l.sku, l.qty - l.sent);
      order.status = 'cancelled';
    },

    tick() {
      for (const [id, order] of orders) {
        if (!order.paid && now() - order.at > HOLD_MS) shop.cancel(id);
      }
    },

    giveBack(id, lines) {
      const order = find(id);
      for (const { sku, qty } of lines) {
        const line = lineOf(order, sku);
        if (qty > line.sent) throw new Error(`more ${sku} than was sent`);
        line.back += qty;
        shelves.put(sku, qty);
      }
    },
  };
  shop.onEvent = createEvents(shop);
  return shop;
}
EOT
cat > events.mjs <<'EOT'
export function createEvents(shop) {
  const seen = new Set();
  return function onEvent({ id, type, order, lines }) {
    if (seen.has(id)) return;
    seen.add(id);
    if (type === 'pay') shop.pay(order);
    else if (type === 'ship') shop.ship(order, lines);
    else if (type === 'cancel') shop.cancel(order);
    else if (type === 'giveBack') shop.giveBack(order, lines);
    else throw new Error(`unknown event ${type}`);
  };
}
EOT
cat > test/shop.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createShop } from '../shop.mjs';

test('an order from hold to return', () => {
  const shop = createShop();
  shop.receive('mug', 10);
  shop.order('o1', [{ sku: 'mug', qty: 3 }]);
  assert.equal(shop.available('mug'), 7);
  shop.pay('o1');
  shop.onEvent({ id: 'e1', type: 'ship', order: 'o1', lines: [{ sku: 'mug', qty: 3 }] });
  assert.equal(shop.onHand('mug'), 7);
  shop.giveBack('o1', [{ sku: 'mug', qty: 1 }]);
  assert.equal(shop.available('mug'), 8);
});

test('an unpaid order ends after half an hour', () => {
  let time = 0;
  const shop = createShop({ now: () => time });
  shop.receive('mug', 10);
  shop.order('o1', [{ sku: 'mug', qty: 3 }]);
  time = 31 * 60 * 1000;
  shop.tick();
  assert.equal(shop.available('mug'), 10);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
