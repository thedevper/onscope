// #601: the owner's one typed message that says the approve word before each of several ids is the yes for each id
// it names; a yes that names no id still approves only the one id the master's reply showed.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ownerProof } from '../skills/master/scripts/lib/approve.mjs';

const A = 'a-1111aaaa';
const B = 'a-2222bbbb';
const C = 'a-3333cccc';
const now = Date.now();
const at = new Date(now - 1000).toISOString();
const reply = (text) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, timestamp: at });
const typed = (text) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { content: text }, timestamp: at });
const proof = (rows, id, others) => ownerProof(rows, id, 'refund', now, { others });

test('one typed message with the approve word before each id approves every id it names', () => {
  const shown = reply(`Open: ${A}, ${B}, ${C}`);
  for (const said of [
    `อนุมัติ ${A} อนุมัติ ${B} อนุมัติ ${C}`,
    `อนุมัติ ${A}, อนุมัติ ${B}, อนุมัติ ${C} ครับ`,
    `approve ${A}\napprove ${B}\napprove ${C}`,
  ]) {
    for (const id of [A, B, C]) {
      const r = proof([shown, typed(said)], id, [A, B, C].filter((x) => x !== id));
      assert.equal(r.ok, true, `${said} -> ${id}: ${r.why}`);
    }
  }
});

test('a several-id message approves only the ids it names, and never one beside a no', () => {
  const shown = reply(`Open: ${A}, ${B}, ${C}`);
  const said = typed(`อนุมัติ ${A} อนุมัติ ${B}`);
  assert.equal(proof([shown, said], C, [A, B]).ok, false, 'C is not named');
  // A yes that names other waiting ids is no yes for the one the reply alone showed.
  // An id is matched whole: naming 1763300000000-1234 is not a yes for 1763300000000-123.
  assert.match(ownerProof([reply('two requests wait'), typed('อนุมัติ 1763300000000-1234')], '1763300000000-123', 'refund', now, { others: ['1763300000000-1234'] }).why, /names .* not 1763300000000-123/);
  // ...and so is one that names an id no longer waiting (decided, or mistyped).
  for (const other of [`อนุมัติ ${B}`, `อนุมัติ ${B} อนุมัติ ${C}`, 'อนุมัติ a-9999ffff', 'อนุมัติ 1763300000000-4242']) {
    assert.match(proof([reply(`refund asks: ${A}`), typed(other)], A, [B, C]).why, /names .* not a-1111aaaa/, other);
  }
  for (const mixed of [`อนุมัติ ${A} ไม่อนุมัติ ${B}`, `อนุมัติ ${A} deny ${B}`, `อนุมัติ ${A} อนุมัติ ${B} later`]) {
    assert.match(proof([shown, typed(mixed)], A, [B, C]).why, /not a plain yes/, mixed);
  }
});

test('a yes that names no id still approves only the one id the reply showed', () => {
  assert.equal(proof([reply(`refund asks: ${A}. อนุมัติไหม?`), typed('อนุมัติ')], A, [B]).ok, true);
  // The reply shows an id only whole: one that held 1763300000000-1234 never showed 1763300000000-123.
  assert.match(ownerProof([reply('refund asks: 1763300000000-1234'), typed('อนุมัติ')], '1763300000000-123', 'refund', now, { others: [] }).why, /neither/);
  const both = [reply(`Open: ${A}, ${B}`), typed('อนุมัติ อนุมัติ')];
  assert.match(proof(both, A, [B]).why, /names none/);
});
