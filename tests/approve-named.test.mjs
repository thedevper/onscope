// #611: a typed message that names an item, by its id or its worker, beside an approval word is the yes for that item,
// though the same message carries other orders; an item it does not name is never approved by it.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ownerProof, pushAsksLine } from '../skills/master/scripts/lib/approve.mjs';

const A = 'a-5678efab';
const B = 'a-1234abcd';
const C = 'a-9999cccc';
const now = Date.now();
const at = new Date(now - 1000).toISOString();
const reply = (text) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, timestamp: at });
const typed = (text) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { content: text }, timestamp: at });
const shown = reply(`worker-a asks ${A}; worker-b asks ${B}; worker-c asks ${C}`);
const proof = (said, id, name, o = {}) => ownerProof([shown, typed(said)], id, name, now, { others: [A, B, C].filter((x) => x !== id), workers: ['worker-a', 'worker-b', 'worker-c'], owners: { [A]: 'worker-a', [B]: 'worker-b', [C]: 'worker-c' }, ...o });

test('the reported message approves each item it names by worker or id, beside its other orders', () => {
  const said = `push 12, worker-a and worker-b (${B}) อนุมัติ`;
  assert.equal(proof(said, A, 'worker-a').ok, true, proof(said, A, 'worker-a').why);
  assert.equal(proof(said, B, 'worker-b').ok, true, proof(said, B, 'worker-b').why);
  for (const s of ['push 441 452, worker-a/worker-b approve', `merge #3; yes ${A}`, 'ok push 12; worker-a: approved']) {
    assert.equal(proof(s, A, 'worker-a').ok, true, s);
  }
});

test('an item the message does not name is never approved, and the refusal states the accepted form', () => {
  const r = proof(`push 12, worker-a and worker-b (${B}) อนุมัติ`, C, 'worker-c');
  assert.equal(r.ok, false);
  assert.match(r.why, /Accepted: a plain yes, or a message naming a-9999cccc or worker-c beside อนุมัติ, yes or approve \("worker-c อนุมัติ", "yes a-9999cccc"\)/);
  // A longer name that holds the worker's is another worker: worker-ab is no name for worker-a.
  assert.equal(proof('push 12, worker-ab อนุมัติ', A, 'worker-a').ok, false);
});

test('no approval word, a no, or a hold beside it is no yes, and a worker waiting on two ids must be named by id', () => {
  for (const s of ['push 12, worker-a', 'push 12, worker-a ไม่อนุมัติ', `worker-a อนุมัติ ${B} deny`, 'worker-a approve later', 'push 12, worker-a อนุมัติทีหลัง', 'worker-a yes but wait',
    // A question, an exception, or the name only inside a path is no yes either.
    'worker-a: yes?', 'is worker-a approved?', 'worker-a อนุมัติไหม', 'worker-a อนุมัติ มั้ย', 'approve everything except worker-a', 'yes to all but worker-a',
    'อนุมัติทั้งหมด ยกเว้น worker-a', 'cat ~/work/worker-a/log ; yes']) {
    assert.equal(proof(s, A, 'worker-a').ok, false, s);
  }
  const two = proof('push 12, worker-a อนุมัติ', A, 'worker-a', { siblings: ['a-7777dddd'] });
  assert.equal(two.ok, false);
  assert.match(two.why, /worker-a waits on a-7777dddd too, so its name alone does not say which/);
  assert.equal(proof(`push 12, ${A} อนุมัติ`, A, 'worker-a', { siblings: ['a-7777dddd'] }).ok, true, 'named by id it is still the yes');
});

test('the accepted form itself is a yes while the master showed several items, and a list of names shares one yes', () => {
  for (const s of ['worker-a อนุมัติ', 'worker-a yes', 'approve worker-a', `yes ${A}`, 'worker-b, worker-a อนุมัติ', 'worker-a and worker-b: approve']) {
    assert.equal(proof(s, A, 'worker-a').ok, true, `${s}: ${proof(s, A, 'worker-a').why}`);
  }
  // The first-named worker of a list shares the yes of the clause after it.
  assert.equal(proof('worker-b, worker-a อนุมัติ', B, 'worker-b').ok, true);
  assert.equal(proof('worker-a, worker-b อนุมัติ', A, 'worker-a').ok, true);
  // รอบ (a round), แต่ง (to edit) hold the letters of รอ and แต่ but hold nothing.
  for (const s of ['push 12 รอบสอง, worker-a อนุมัติ', 'แต่ง README แล้ว, worker-a yes', 'worker-a อนุมัติครับ']) assert.equal(proof(s, A, 'worker-a').ok, true, `${s}: ${proof(s, A, 'worker-a').why}`);
});

test('a yes taken back, doubted or held anywhere in the message is no yes, and the refusal says which word', () => {
  for (const [s, word] of [['push 12, worker-a อนุมัติ, เดี๋ยวก่อน', 'เดี๋ยว'], ['worker-a อนุมัติ. ยกเลิก', 'ยกเลิก'], ['push 12, worker-a yes, never mind', 'never'], ['worker-a approve, undo that', 'undo'],
    ['maybe, worker-a yes', 'maybe'], ['worker-a yes, worker-b wait', 'wait'], ['worker-a อนุมัติ ก่อน merge', 'ก่อน'], ['worker-a yes, scratch that', 'scratch']]) {
    const r = proof(s, A, 'worker-a');
    assert.equal(r.ok, false, s);
    assert.match(r.why, new RegExp(`it holds "${word}", which holds, takes back, doubts or asks\\. Accepted: `), s);
  }
  const no = proof('worker-a yes, worker-b deny', A, 'worker-a');
  assert.equal(no.ok, false);
  assert.match(no.why, /it holds a no \("deny"\)/);
});

test('only อนุมัติ, yes or approve(d) beside the name picks its item among several shown; another word is a plain yes, read by the reply', () => {
  // The reply showed three items: a yes in another word picks none of them.
  for (const s of ['worker-a ok, worker-b needs a rebase', 'deploy, worker-a confirm', 'worker-a all', 'worker-a ได้', 'worker-a sure', 'worker-a y', 'worker-a allow', 'worker-a yes yes ok']) {
    assert.equal(proof(s, A, 'worker-a').ok, false, s);
  }
  // The reply showed this item only: a plain yes that names the worker approves it, as before #611.
  const one = (said) => ownerProof([reply(`worker-a asks ${A}`), typed(said)], A, 'worker-a', now, { workers: ['worker-a', 'worker-b'], owners: { [A]: 'worker-a' } });
  for (const s of ['ok worker-a', 'ใช่ worker-a', 'worker-a yes yes']) assert.equal(one(s).ok, true, `${s}: ${one(s).why}`);
  // Other orders beside it are no plain yes.
  assert.equal(one('worker-a ok, worker-b needs a rebase').ok, false);
});

test('a name beside another worker\'s id is no yes for either item, and an id-shaped range says why it is refused', () => {
  for (const [id, name] of [[A, 'worker-a'], [B, 'worker-b']]) {
    const r = proof(`push 12, worker-a (${B}) yes`, id, name);
    assert.equal(r.ok, false, name);
    assert.match(r.why, new RegExp(`it names worker-a beside ${B}, which is worker-b's: which item it means is the owner's to say`), name);
  }
  const range = proof('push 441-452, worker-a yes', A, 'worker-a');
  assert.equal(range.ok, false);
  assert.match(range.why, /"441-452" reads as an id \(a-<8 hex>, or digits-digits as in a range\) and nothing waits on it/);
});

test('a plain yes or a named one that names the worker only inside a path is no yes for it', () => {
  // The plain path: "./worker-a yes" is a plain yes once the name is out; the name is a folder, so the reply decides.
  assert.equal(proof('./worker-a yes', A, 'worker-a').ok, false);
  assert.equal(proof('push 12, ./worker-a yes', A, 'worker-a').ok, false);
  // The reply showed this item alone: the folder is no name, so it stays the plain yes for the one item shown.
  const alone = ownerProof([reply(`worker-a asks ${A}`), typed('./worker-a yes')], A, 'worker-a', now, { others: [B, C], workers: ['worker-a', 'worker-b', 'worker-c'] });
  assert.equal(alone.ok, true, alone.why);
  // A plain yes with the name when the worker waits on two items does not say which.
  assert.equal(proof('worker-a อนุมัติ', A, 'worker-a', { siblings: ['a-7777dddd'] }).ok, false);
});

test('a yes for another item beside a complaint about this one is not its yes', () => {
  for (const s of ['worker-a failed again, worker-b yes', 'is worker-a approved? worker-b yes', 'yes worker-b; worker-a needs review', 'approve worker-b but check worker-a first',
    'worker-a is broken, worker-b approve', 'worker-a decline, yes worker-b', 'worker-a cancel; worker-b yes', 'worker-a revoke; worker-b อนุมัติ', `worker-a? yes ${B}`, 'worker-b อนุมัติ\nworker-a',
    // A yes that tells something about the worker, or approves another's id beside its name, is not its yes.
    `approve ${B} which worker-a found`, 'yes worker-a finished the refactor', 'yes worker-a looks done to me', 'worker-a merged yes', 'approve the plan worker-a wrote', `merge #3 then yes ${A}`,
    // An id waiting nowhere (the question's old wording) beside the name is not this item's yes.
    'push 12, worker-a yes a-11111111']) {
    assert.equal(proof(s, A, 'worker-a').ok, false, s);
  }
  assert.equal(proof('worker-a failed again, worker-b yes', B, 'worker-b').ok, true, "it is still worker-b's yes");
});

// #679: --pending and the broker's watch line lead with why push auto asks, kept to one line; a request with none adds nothing.
test('pushAsksLine names the broker\'s reason on one line, and nothing for a request without one', () => {
  assert.equal(pushAsksLine({ pushAsks: 'branch fix/demo tracks origin/main (upstream of another name): run git branch --unset-upstream' }), 'push auto asks: branch fix/demo tracks origin/main (upstream of another name): run git branch --unset-upstream; ');
  assert.equal(pushAsksLine({ pushAsks: 'a\nb' }), 'push auto asks: a b; ');
  assert.equal(pushAsksLine({ pushAsks: 'another repo (/x\u001b[2Jy)' }), 'push auto asks: another repo (/x[2Jy); ', 'no control character reaches the chat line');
  assert.equal(pushAsksLine({ pushAsks: 'a\u009b2Jb' }), 'push auto asks: a2Jb; ', 'nor a C1 control (CSI)');
  assert.equal(pushAsksLine({ pushAsks: 'x'.repeat(300) }), `push auto asks: ${'x'.repeat(200)}; `, 'cut to 200');
  for (const r of [{}, { pushAsks: '' }, { pushAsks: 3 }, undefined]) assert.equal(pushAsksLine(r), '');
});
