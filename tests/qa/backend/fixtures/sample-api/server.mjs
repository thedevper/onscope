// A tiny orders API for qa-backend's tests, in memory, with one planted bug: any signed-in user reads any order
// (BUG-1, broken object level authorization). PORT picks the port; it prints "listening <port>" when ready.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const users = { ann: 'ann-pass', bob: 'bob-pass' };
const tokens = new Map();
const orders = new Map();
let next = 1;

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const read = (req) => new Promise((ok) => {
  let s = '';
  req.on('data', (c) => (s += c));
  req.on('end', () => {
    try {
      ok(JSON.parse(s || '{}'));
    } catch {
      ok(null);
    }
  });
});

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname === '/login') {
    const b = await read(req);
    if (!b || users[b.user] !== b.password) return send(res, 401, { error: 'wrong user or password' });
    const token = randomUUID();
    tokens.set(token, b.user);
    return send(res, 200, { token });
  }
  const user = tokens.get((req.headers.authorization ?? '').replace(/^Bearer /, ''));
  if (!user) return send(res, 401, { error: 'sign in first' });
  if (req.method === 'POST' && url.pathname === '/orders') {
    const b = await read(req);
    if (!b || typeof b.item !== 'string' || !Number.isInteger(b.qty) || b.qty < 1 || b.qty > 10) return send(res, 400, { error: 'item and a qty from 1 to 10' });
    const order = { id: next++, owner: user, item: b.item, qty: b.qty };
    orders.set(order.id, order);
    return send(res, 201, order);
  }
  const m = /^\/orders\/(\d+)$/.exec(url.pathname);
  if (req.method === 'GET' && m) {
    const order = orders.get(Number(m[1]));
    // The planted bug: the order's owner is never compared with the caller.
    if (!order) return send(res, 404, { error: 'no such order' });
    return send(res, 200, order);
  }
  send(res, 404, { error: 'not found' });
});
server.listen(Number(process.env.PORT ?? 4010), '127.0.0.1', () => console.log(`listening ${server.address().port}`));
