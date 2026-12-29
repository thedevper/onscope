import { createEvents } from './events.mjs';
import { createShelves } from './shelves.mjs';

const HOLD_MS = 30 * 60 * 1000;

// One line per sku, so a sku named twice is checked and counted as one.
function merge(lines) {
  const bySku = new Map();
  for (const { sku, qty } of lines) bySku.set(sku, (bySku.get(sku) ?? 0) + qty);
  return [...bySku].map(([sku, qty]) => ({ sku, qty }));
}

export function createShop({ now = Date.now } = {}) {
  const shelves = createShelves();
  const orders = new Map();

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

    order(id, given) {
      if (orders.has(id)) throw new Error(`order ${id} exists`);
      const lines = merge(given);
      for (const { sku, qty } of lines) if (shelves.available(sku) < qty) throw new Error(`${sku} is out of stock`);
      for (const { sku, qty } of lines) shelves.hold(sku, qty);
      orders.set(id, { at: now(), status: 'open', paid: false, lines: lines.map((l) => ({ ...l, sent: 0, back: 0 })) });
    },

    pay(id) {
      const order = find(id);
      if (order.status !== 'open') throw new Error(`order ${id} is ${order.status}`);
      order.paid = true;
    },

    ship(id, given) {
      const order = find(id);
      if (order.status !== 'open' || !order.paid) throw new Error(`order ${id} cannot be sent`);
      const lines = merge(given);
      for (const { sku, qty } of lines) {
        const line = lineOf(order, sku);
        if (line.sent + qty > line.qty) throw new Error(`more ${sku} than ordered`);
      }
      for (const { sku, qty } of lines) {
        lineOf(order, sku).sent += qty;
        shelves.take(sku, qty);
        shelves.free(sku, qty);
      }
      if (order.lines.every((l) => l.sent === l.qty)) order.status = 'done';
    },

    cancel(id) {
      const order = find(id);
      if (order.status !== 'open') return;
      for (const l of order.lines) shelves.free(l.sku, l.qty - l.sent);
      order.status = 'cancelled';
    },

    tick() {
      for (const [id, order] of orders) if (!order.paid && now() - order.at > HOLD_MS) shop.cancel(id);
    },

    giveBack(id, given) {
      const order = find(id);
      const lines = merge(given);
      for (const { sku, qty } of lines) {
        const line = lineOf(order, sku);
        if (line.back + qty > line.sent) throw new Error(`more ${sku} than was sent`);
      }
      for (const { sku, qty } of lines) { lineOf(order, sku).back += qty; shelves.put(sku, qty); }
    },
  };
  shop.onEvent = createEvents(shop);
  return shop;
}
