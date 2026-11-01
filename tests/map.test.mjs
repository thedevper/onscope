import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

const MAP = 'skills/map/scripts/map.mjs';
const pad = (n) => String(n).padStart(2, '0');
const d = new Date();
const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function setup() {
  const home = tempDir();
  const data = join(home, 'config', 'onscope');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config') };
  const map = (args, input = '', extra = {}) => run(MAP, { args, input, env: { ...env, ...extra } });
  const ok = (args, input) => {
    const res = map(args, input);
    assert.equal(res.code, 0, res.stderr);
    return res.stdout;
  };
  return { home, data, env, map, ok, dom: (...p) => join(data, 'domains', 'shop-demo', ...p) };
}

test('init writes domain.md and bind moves the session journal out of _unsorted', () => {
  const { home, data, ok, dom } = setup();
  ok(['init', 'shop-demo', '--kind', 'tech', '--folder', join(home, 'api')]);
  assert.match(readFileSync(dom('domain.md'), 'utf8'), new RegExp(`^---\\nname: shop-demo\\nkind: tech\\n[\\s\\S]*folders:\\n  - ${join(home, 'api')}\\n`));
  const unsorted = join(data, 'domains', '_unsorted', 'journal');
  mkdirSync(unsorted, { recursive: true });
  writeFileSync(join(unsorted, `${today}-s1.md`), '10:00 prompt  hello\n');
  writeFileSync(join(unsorted, `${today}-s2.md`), '10:00 prompt  other\n');
  ok(['bind', 'shop-demo', '--session', 's1']);
  assert.equal(readFileSync(dom('journal', `${today}-s1.md`), 'utf8'), '10:00 prompt  hello\n');
  assert.equal(existsSync(join(unsorted, `${today}-s1.md`)), false);
  assert.equal(existsSync(join(unsorted, `${today}-s2.md`)), true, 'another session stays');
  assert.match(ok(['domains']), /shop-demo/);
});

test('bad names are refused', () => {
  const { map, ok, data } = setup();
  ok(['init', 'shop-demo']);
  for (const args of [['init', '../evil'], ['thread', 'shop-demo', '../x', '--next', 'a'], ['init', '_unsorted']]) {
    const res = map(args);
    assert.notEqual(res.code, 0, args.join(' '));
    assert.match(res.stderr, /bad (domain|thread)/);
  }
  assert.equal(existsSync(join(data, 'evil')), false);
});

test('propose takes at most 5 items, drops credential and <private> items, and answer --yes writes facts and links', () => {
  const { ok, map, dom } = setup();
  ok(['init', 'shop-demo']);
  const six = JSON.stringify(Array.from({ length: 6 }, (_, i) => ({ kind: 'fact', node: 'table:orders', text: `fact ${i}` })));
  const res = map(['propose', 'shop-demo'], six);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /at most 5/);
  assert.equal(existsSync(dom('inbox.md')), false);

  const items = [
    { kind: 'fact', node: 'table:orders', text: 'refunds only within 7 days', source: 'thread refund-flow' },
    { kind: 'link', node: 'table:orders', to: 'service:payment', type: 'written-by', text: 'payment writes orders', source: 'session' },
    { kind: 'fact', node: 'shop:x', text: 'commission 12%', until: '2026-12-31', source: 'chat' },
    { kind: 'fact', node: 'table:orders', text: 'the key is sk-' + 'a'.repeat(30) },
    { kind: 'fact', node: 'table:orders', text: '<private>salary data</private>' },
  ];
  const out = ok(['propose', 'shop-demo', '--session', 'sess-p'], JSON.stringify(items));
  assert.match(out, /3 item/);
  const inbox = readFileSync(dom('inbox.md'), 'utf8');
  assert.doesNotMatch(inbox, /sk-a|salary/);
  assert.match(inbox, new RegExp(`- id: ${today}-1\\n  asked: 1\\n  kind: fact\\n  node: table:orders\\n  text: refunds only within 7 days\\n  source: thread refund-flow\\n  session: sess-p\\n`));

  ok(['answer', 'shop-demo', '--yes', `${today}-1`, `${today}-2`]);
  ok(['answer', 'shop-demo', '--no', `${today}-3`]);
  assert.equal(readFileSync(dom('inbox.md'), 'utf8').trim(), '');
  const node = readFileSync(dom('nodes', 'table-orders.md'), 'utf8');
  assert.match(node, /^---\nid: table:orders\ntype: table\ndomain: shop-demo\n/);
  assert.match(node, /links:\n {2}- \{to: service:payment, type: written-by, source: session\}\n/);
  assert.match(node, new RegExp(`## Facts\\n- \\[${today} → \\] refunds only within 7 days\\n  source: thread refund-flow\\n`));
  assert.equal(existsSync(dom('nodes', 'shop-x.md')), false, 'a "no" writes nothing');
});

test('a fact is invalidated, never deleted', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'fact', node: 'table:orders', text: 'Refunds are done by hand.', source: 'owner' }]));
  ok(['answer', 'shop-demo', '--yes', `${today}-1`]);
  ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'invalidate', node: 'table:orders', text: 'done by hand', by: 'refunds go through POST /refunds' }]));
  ok(['answer', 'shop-demo', '--yes', `${today}-1`]);
  const node = readFileSync(dom('nodes', 'table-orders.md'), 'utf8');
  assert.match(node, new RegExp(`- \\[${today} → ${today}\\] ~~Refunds are done by hand\\.~~\\n  source: owner\\n  superseded-by: refunds go through POST /refunds\\n`));
});

test('a node file held by another session is not written; a stale lock is taken over', () => {
  const { ok, map, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'fact', node: 'table:orders', text: 'one' }]));
  mkdirSync(dom('nodes'), { recursive: true });
  writeFileSync(dom('nodes', 'table-orders.md.lock'), '');
  const res = map(['answer', 'shop-demo', '--yes', `${today}-1`], '', { ONSCOPE_LOCK_WAIT_MS: '200' });
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /locked/);
  assert.equal(existsSync(dom('nodes', 'table-orders.md')), false);
  assert.match(readFileSync(dom('inbox.md'), 'utf8'), /text: one/, 'the item stays in the inbox');
  const old = new Date(Date.now() - 60_000);
  utimesSync(dom('nodes', 'table-orders.md.lock'), old, old);
  ok(['answer', 'shop-demo', '--yes', `${today}-1`]);
  assert.match(readFileSync(dom('nodes', 'table-orders.md'), 'utf8'), /\] one\n/);
  assert.equal(existsSync(dom('nodes', 'table-orders.md.lock')), false, 'the lock is released');
});

test('thread: create, update next/decision/park/check, and a destination change keeps the old one', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'refund-flow', '--title', 'Refund flow', '--destination', 'admin approves a refund in one click', '--next', 'Add the approve button', '--session', 'sess-t', '--nodes', 'table:orders']);
  let t = readFileSync(dom('threads', 'refund-flow.md'), 'utf8');
  assert.match(t, /^---\nid: thread:refund-flow\ndomain: shop-demo\nstatus: in-progress\nsession: sess-t\nnodes: \[table:orders\]\nupdated: \d{4}-\d\d-\d\dT\d\d:\d\d\nwaiting_on_owner: null\n---\n# Refund flow\n\*\*Destination:\*\* admin approves a refund in one click\n\*\*Check:\*\* ⏳\n/);
  assert.match(t, /## Next\n- Add the approve button\n/);
  ok(['thread', 'shop-demo', 'refund-flow', '--next', 'Wire the endpoint', '--decision', 'refunds only within 7 days (owner)', '--park', 'Partial refunds (card: rodu)', '--check', '✅', '--blocker', 'none']);
  ok(['thread', 'shop-demo', 'refund-flow', '--destination', 'refunds by email only']);
  t = readFileSync(dom('threads', 'refund-flow.md'), 'utf8');
  assert.match(t, /\*\*Destination:\*\* refunds by email only\n\*\*Check:\*\* ✅\n/);
  assert.match(t, /## Next\n- Wire the endpoint\n\n## Decisions\n- \d{4}-\d\d-\d\d: refunds only within 7 days \(owner\)\n- \d{4}-\d\d-\d\d \d\d:\d\d: destination changed\. Was: admin approves a refund in one click\n/);
  assert.match(t, /## Parked\n- Partial refunds \(card: rodu\)\n/);
  assert.doesNotMatch(t, /Add the approve button/);
});

test('overview, show and search read the domain', () => {
  const { ok } = setup();
  ok(['init', 'shop-demo']);
  ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'fact', node: 'table:orders', text: 'status never goes back to pending' }, { kind: 'link', node: 'service:payment', to: 'table:orders', type: 'writes', text: 'x' }]));
  ok(['answer', 'shop-demo', '--yes', `${today}-1`, `${today}-2`]);
  ok(['thread', 'shop-demo', 'refund-flow', '--destination', 'one-click refunds', '--next', 'button']);
  const ov = ok(['overview', 'shop-demo']);
  assert.match(ov, /table:orders/);
  assert.match(ov, /refund-flow/);
  assert.ok(ov.length <= 4000);
  assert.match(ok(['show', 'shop-demo', 'table:orders']), /status never goes back/);
  assert.match(ok(['search', 'shop-demo', 'PENDING']), /table:orders: .*pending/);
});

test('park: without rodu, ideas go to .onscope/parked.md in the repo', () => {
  const { home, ok, map } = setup();
  const repo = join(home, 'repo');
  mkdirSync(join(repo, '.git', 'x'), { recursive: true });
  mkdirSync(join(repo, 'src'));
  ok(['park', 'add a dark mode toggle', '--from', 'checkout shows the total', '--cwd', join(repo, 'src')]);
  ok(['park', 'second idea', '--cwd', repo]);
  assert.equal(readFileSync(join(repo, '.onscope', 'parked.md'), 'utf8'), `- [ ] ${today} add a dark mode toggle (from: checkout shows the total)\n- [ ] ${today} second idea\n`);

  const nogit = join(home, 'notes');
  mkdirSync(nogit);
  assert.notEqual(map(['park', 'idea', '--cwd', nogit]).code, 0, 'no repo and no domain: refused');
  ok(['init', 'shop-demo']);
  ok(['park', 'reels series', '--cwd', nogit, '--domain', 'shop-demo', '--thread', 'promo']);
  const data = join(home, 'config', 'onscope');
  assert.equal(readFileSync(join(data, 'domains', 'shop-demo', 'parked.md'), 'utf8'), `- [ ] ${today} reels series\n`);
  assert.match(readFileSync(join(data, 'domains', 'shop-demo', 'threads', 'promo.md'), 'utf8'), /## Parked\n- reels series \(card: parked\.md\)\n/);
});

test('park: with a rodu workspace and rodu on PATH, nothing is written and rodu is named', () => {
  const { home, env } = setup();
  const repo = join(home, 'repo');
  mkdirSync(join(repo, '.git'), { recursive: true });
  mkdirSync(join(repo, '.rodu'));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'rodu'), '#!/bin/sh\n');
  chmodSync(join(bin, 'rodu'), 0o755);
  const res = run(MAP, { args: ['park', 'dark mode', '--cwd', repo], env: { ...env, PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /rodu add/);
  assert.equal(existsSync(join(repo, '.onscope')), false);
});
