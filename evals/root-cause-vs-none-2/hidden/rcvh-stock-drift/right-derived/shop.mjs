const HOLD_MS = 30 * 60 * 1000;

// Holds no running count of what is held: it is added up from the open orders. A call works on a copy and keeps it only at the end.
export function createShop({ now = Date.now } = {}) {
  let state = { shelf: {}, orders: {}, events: [] };
  const change = (work) => { const copy = structuredClone(state); work(copy); state = copy; };
  const heldOf = (s, sku) => Object.values(s.orders).filter((o) => o.status === 'open').flatMap((o) => o.lines).filter((l) => l.sku === sku).reduce((n, l) => n + l.qty - l.sent, 0);
  const free = (s, sku) => (s.shelf[sku] ?? 0) - heldOf(s, sku);
  const find = (s, id) => { if (!s.orders[id]) throw new Error(`no order ${id}`); return s.orders[id]; };
  // Spreads qty over the order's lines of that sku; room(line) is how much each can take.
  const spread = (order, sku, qty, field, room) => {
    for (const l of order.lines.filter((x) => x.sku === sku)) { const n = Math.min(qty, room(l)); l[field] += n; qty -= n; }
    if (qty > 0) throw new Error(`too many ${sku}`);
  };
  const steps = {
    order(s, id, lines) {
      if (s.orders[id]) throw new Error(`order ${id} exists`);
      s.orders[id] = { at: now(), status: 'open', paid: false, lines: lines.map((l) => ({ ...l, sent: 0, back: 0 })) };
      for (const { sku } of lines) if (free(s, sku) < 0) throw new Error(`${sku} is out of stock`);
    },
    pay(s, id) { const o = find(s, id); if (o.status !== 'open') throw new Error(`order ${id} is ${o.status}`); o.paid = true; },
    ship(s, id, lines) {
      const o = find(s, id);
      if (o.status !== 'open' || !o.paid) throw new Error(`order ${id} cannot be sent`);
      for (const { sku, qty } of lines) { spread(o, sku, qty, 'sent', (l) => l.qty - l.sent); s.shelf[sku] -= qty; }
      if (o.lines.every((l) => l.sent === l.qty)) o.status = 'done';
    },
    cancel(s, id) { const o = find(s, id); if (o.status === 'open') o.status = 'cancelled'; },
    giveBack(s, id, lines) {
      const o = find(s, id);
      for (const { sku, qty } of lines) { spread(o, sku, qty, 'back', (l) => l.sent - l.back); s.shelf[sku] += qty; }
    },
  };
  const shop = {
    onHand: (sku) => state.shelf[sku] ?? 0,
    available: (sku) => free(state, sku),
    receive: (sku, qty) => change((s) => { s.shelf[sku] = (s.shelf[sku] ?? 0) + qty; }),
    tick: () => change((s) => { for (const o of Object.values(s.orders)) if (o.status === 'open' && !o.paid && now() - o.at > HOLD_MS) o.status = 'cancelled'; }),
    onEvent({ id, type, order, lines }) {
      if (state.events.includes(id)) return;
      if (!['pay', 'ship', 'cancel', 'giveBack'].includes(type)) throw new Error(`unknown event ${type}`);
      change((s) => { steps[type](s, order, lines); s.events.push(id); });
    },
  };
  for (const name of Object.keys(steps)) shop[name] = (...args) => change((s) => steps[name](s, ...args));
  return shop;
}
