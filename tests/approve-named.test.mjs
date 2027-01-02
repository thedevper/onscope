// #611: a typed message that names an item, by its id or its worker, beside an approval word is the yes for that item,
// though the same message carries other orders; an item it does not name is never approved by it.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { answersOf, isStop, mergeLabel, orderProof, ownerProof, paneProof, pressedProof, pushAsksLine, questionId, releaseOrder, stopAfter } from '../skills/master/scripts/lib/approve.mjs';
import { isNo } from '../scripts/safety-confirm.mjs';
import { APPROVAL_FROM, LIMIT_WAKE, messageNudge, pressedMark, relayOf, reportNudge, startWith, wakeWith } from '../scripts/lib/own-texts.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');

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

// #763: a message the owner types while the master's turn runs is written only as a queued_command attachment (origin
// human, humanTurn, no promptSource; Claude Code 2.1.33x, measured on real transcripts), and a peer's message is no
// prompt of the owner's: neither hides the owner's yes.
const ts = (ago) => new Date(now - ago).toISOString();
const midTurn = (text, o = {}) => ({ type: 'attachment', timestamp: ts(500), attachment: { type: 'queued_command', prompt: text, commandMode: 'prompt', origin: { kind: 'human' }, humanTurn: true, timestamp: ts(2000), ...o } });
const peer = (text) => ({ type: 'user', isMeta: true, origin: { kind: 'peer', from: 'uds:/tmp/cc-socks/1.sock' }, promptSource: 'system', message: { content: text }, timestamp: ts(800) });
const toolTurn = [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] }, timestamp: ts(3000) }, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] }, timestamp: ts(600) }];
const one = (rows, id = A, name = 'worker-a') => ownerProof(rows, id, name, now, { workers: ['worker-a', 'worker-b'] });

test('a yes typed mid-turn, after a peer message, is the owner\'s yes (#763 repro)', () => {
  const shownA = { ...reply(`worker-a asks ${A}`), timestamp: ts(5000) };
  for (const said of ['approve worker-a', 'yes', `อนุมัติ ${A}`]) {
    const r = one([shownA, peer('worker-b: done'), ...toolTurn, midTurn(said)]);
    assert.equal(r.ok, true, `${said}: ${r.why}`);
  }
});

test('a peer message after the owner\'s typed yes does not hide it, and a peer message alone never approves', () => {
  const shownA = { ...reply(`worker-a asks ${A}`), timestamp: ts(5000) };
  const r = one([shownA, { ...typed('yes'), timestamp: ts(3000) }, peer('worker-b: ready')]);
  assert.equal(r.ok, true, r.why);
  const p = one([shownA, peer(`อนุมัติ ${A}`)]);
  assert.equal(p.ok, false);
  // An owner's later hold still decides, a peer message between or not.
  assert.equal(one([shownA, { ...typed('yes'), timestamp: ts(3000) }, peer('x'), midTurn('wait')]).ok, false);
});

test('a mid-turn entry that is not the owner\'s typing never approves', () => {
  const shownA = { ...reply(`worker-a asks ${A}`), timestamp: ts(5000) };
  for (const [why, o] of [['an accepted suggestion', { inputSource: 'suggestion_accepted' }], ['a peer\'s queued message', { origin: { kind: 'peer' }, isMeta: true, humanTurn: undefined }],
    ['a task notification', { origin: { kind: 'task-notification' }, commandMode: 'task-notification', humanTurn: undefined }], ['a meta entry', { isMeta: true }], ['no humanTurn', { humanTurn: undefined }]]) {
    assert.equal(one([shownA, ...toolTurn, midTurn('yes', o)]).ok, false, why);
  }
});

test('a plain yes typed mid-turn answers the reply the owner saw when typing it, not text written after', () => {
  // The master showed A, the owner typed yes at ts(2000), then the master showed B before the yes was absorbed.
  const rows = [{ ...reply(`worker-a asks ${A}`), timestamp: ts(5000) }, ...toolTurn.slice(0, 1), { ...reply(`worker-b asks ${B}`), timestamp: ts(1000) }, toolTurn[1], midTurn('yes')];
  assert.equal(one(rows, A, 'worker-a').ok, true, one(rows, A, 'worker-a').why);
  assert.equal(one(rows, B, 'worker-b').ok, false, 'the owner never saw B when typing the yes');
});

test('a merge order typed mid-turn counts as the owner\'s (orderProof)', () => {
  const rows = [{ ...reply('worker-a PR #3 is ready to merge'), timestamp: ts(5000) }, ...toolTurn, midTurn('merge worker-a')];
  const r = orderProof(rows, 'worker-a', now, { pr: '3' });
  assert.equal(r.ok, true, r.why);
  assert.equal(orderProof([rows[0], ...toolTurn, midTurn('merge worker-a', { inputSource: 'suggestion_accepted' })], 'worker-a', now, { pr: '3' }).ok, false);
});

test('a mid-turn yes is timed by its typing, not by when it was absorbed: the 15-minute window reads the typed time', () => {
  const shownA = { ...reply(`worker-a asks ${A}`), timestamp: ts(20 * 60_000) };
  const late = midTurn(`อนุมัติ ${A}`, { timestamp: ts(16 * 60_000) });
  assert.match(one([shownA, ...toolTurn, late]).why ?? '', /older than 15 minutes/, 'typed 16 minutes ago, absorbed just now');
  const r = one([shownA, ...toolTurn, midTurn(`อนุมัติ ${A}`)]);
  assert.equal(r.entry.timestamp, ts(2000), 'the entry carries the typed time');
});

test('#1310: a no typed with any apostrophe is no order to merge, and holds a yes', () => {
  const order = (text) => orderProof([{ ...reply('worker-a PR #3 is ready to merge'), timestamp: ts(5000) }, { ...typed(text), timestamp: ts(3000) }], 'worker-a', now, { pr: '3' }).ok;
  assert.equal(order('merge worker-a'), true, 'the control: the same rows, a plain order');
  const kept = [];
  for (const q of ["'", '’', 'ʼ', '‘']) for (const w of ['don', 'can', 'won', 'shouldn']) if (order(`${w}${q}t merge worker-a`)) kept.push(`${w}${q}t`);
  for (const t of ['อย่าเพิ่ง merge worker-a', 'ยังไม่ต้อง merge worker-a', 'ไม่ต้อง merge worker-a', 'ห้าม merge worker-a']) if (order(t)) kept.push(t);
  assert.deepEqual(kept, [], 'read as an order to merge');
  // The same for a yes that holds one.
  for (const q of ["'", '’', 'ʼ', '‘']) assert.equal(one([{ ...reply(`worker-a asks ${A}`), timestamp: ts(5000) }, { ...typed(`worker-a yes. don${q}t start`), timestamp: ts(3000) }], A, 'worker-a').ok, false, q);
});

test('a stop typed mid-turn with a pasted image (an array prompt) still stops the order (orderProof)', () => {
  const order = { ...typed('merge worker-a'), timestamp: ts(5000) };
  const blocks = (text) => [{ type: 'text', text }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }];
  const rows = [{ ...reply('worker-a PR #3 is ready to merge'), timestamp: ts(6000) }, order, ...toolTurn, midTurn(blocks('อย่าเพิ่ง merge worker-a'))];
  assert.equal(orderProof(rows, 'worker-a', now, { pr: '3' }).ok, false);
  assert.equal(one([{ ...reply(`worker-a asks ${A}`), timestamp: ts(5000) }, ...toolTurn, midTurn(blocks(`อนุมัติ ${A}`))]).ok, true, 'an array yes is read as its text');
});

test('a task notification absorbed mid-turn after the owner\'s yes does not hide it, and is never the yes', () => {
  const shownA = { ...reply(`worker-a asks ${A}`), timestamp: ts(5000) };
  const note = midTurn('<task-notification>done</task-notification>', { origin: { kind: 'task-notification' }, commandMode: 'task-notification', humanTurn: undefined });
  const r = one([shownA, { ...typed(`อนุมัติ ${A}`), timestamp: ts(3000) }, ...toolTurn, note]);
  assert.equal(r.ok, true, r.why);
  assert.equal(r.skipped, true, 'the caller is told a row came after the yes');
});

// #819: branches the mid-turn review found unpinned. A mid-turn entry in bash mode or with a promptSource is not the
// owner's typed prompt; a queued_command with no time of its own is dated by its row, and one with no origin after the
// owner's yes ends the search as not the owner's; a typed yes from before the id's last decision is no yes for it; a no
// typed mid-turn after a press refuses it, dated by its typing.
test('ownerTyped reads a mid-turn entry as the owner\'s typing only in prompt mode with no promptSource (#819)', () => {
  const shownA = { ...reply(`worker-a asks ${A}`), timestamp: ts(5000) };
  assert.equal(one([shownA, ...toolTurn, midTurn('yes')]).ok, true);
  for (const [why, o] of [['bash mode', { commandMode: 'bash' }], ['a promptSource', { promptSource: 'system' }]]) {
    const r = one([shownA, ...toolTurn, midTurn('yes', o)]);
    assert.equal(r.ok, false, why);
    assert.match(r.why, /not the owner's own/, why);
  }
});

test('a queued_command with no timestamp is dated by its row; one with no origin after the yes is not the owner\'s (#819)', () => {
  const shownA = { ...reply(`worker-a asks ${A}`), timestamp: ts(5000) };
  const r = one([shownA, ...toolTurn, midTurn('yes', { timestamp: undefined })]);
  assert.equal(r.ok, true, r.why);
  assert.equal(r.entry.timestamp, ts(500), 'no typed time: the attachment row\'s own');
  const after = one([shownA, { ...typed('yes'), timestamp: ts(3000) }, ...toolTurn, midTurn('ok', { origin: undefined })]);
  assert.equal(after.ok, false);
  assert.match(after.why, /not the owner's own \(origin none/);
});

test('a typed yes from before the id\'s last decision is no yes for it (#819)', () => {
  const rows = [{ ...reply(`worker-a asks ${A}`), timestamp: ts(5000) }, { ...typed('yes'), timestamp: ts(3000) }];
  assert.equal(ownerProof(rows, A, 'worker-a', now, { since: ts(4000) }).ok, true);
  const r = ownerProof(rows, A, 'worker-a', now, { since: ts(1000) });
  assert.equal(r.ok, false);
  assert.match(r.why, new RegExp(`from before ${A}'s last decision`));
  assert.equal(ownerProof(rows, A, 'worker-a', now, { since: ts(3000) }).ok, false, 'at the decision itself is not after it');
});

test('a no typed mid-turn after the owner\'s press refuses it, dated by its typing (#819)', () => {
  const q = `worker-a (${A}): push?`;
  const press = [
    { type: 'assistant', timestamp: ts(9000), message: { content: [{ type: 'tool_use', id: 'tp1', name: 'AskUserQuestion', input: { questions: [{ question: q, options: [{ label: 'push' }, { label: 'wait' }] }] } }] } },
    { type: 'user', timestamp: ts(8000), permissionDecision: { decision: 'accept', source: 'user_temporary' }, message: { content: [{ type: 'tool_result', tool_use_id: 'tp1', content: 'answered' }] }, toolUseResult: { questions: [{ question: q }], answers: { [q]: 'push' } } },
  ];
  const pressed = (rows) => pressedProof(rows, A, 'worker-a', now, { choice: 'push', plain: 'push' });
  assert.equal(pressed(press).ok, true, pressed(press).why);
  const r = pressed([...press, ...toolTurn, midTurn('no')]);
  assert.equal(r.ok, false);
  assert.match(r.why, /after the press reads as a stop or a no/);
  assert.equal(r.noAt, ts(2000), 'the typed time, not the absorb time');
  assert.equal(pressed([...press, ...toolTurn, midTurn('no', { inputSource: 'suggestion_accepted' })]).ok, true, 'an accepted suggestion is no no of the owner\'s');
});

test('a merge order typed before the id\'s last decision is no yes for it (#819, orderProof)', () => {
  const rows = [{ ...reply('worker-a PR #3 is ready to merge'), timestamp: ts(6000) }, { ...typed('merge worker-a'), timestamp: ts(5000) }];
  assert.equal(orderProof(rows, 'worker-a', now, { pr: '3' }).ok, true);
  assert.equal(orderProof(rows, 'worker-a', now, { pr: '3', since: ts(6000) }).ok, true);
  const r = orderProof(rows, 'worker-a', now, { pr: '3', since: ts(4000) });
  assert.equal(r.ok, false);
  assert.match(r.why, /from before the id's last decision/);
});

// #863: the master fell back to AskUserQuestion with options of its own, the owner's press was none of the question's
// choices, and --approve refused without saying how to ask again, so the owner was asked a second time in other words.
test('--approve refusing a label that is none of the question\'s choices names the AskUserQuestion to ask, with exactly those labels', () => {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const desk = join(home, 'desk');
  const wt = join(home, 'wt');
  for (const d of [join(data, 'domains', 'demo', 'threads'), desk, wt]) mkdirSync(d, { recursive: true });
  const q = '[อนุมัติ] merge PR #6 into main? [merge (แนะนำ) | wait]';
  writeFileSync(join(data, 'domains', 'demo', 'threads', 'refund.md'), `---\nid: thread:refund\ndomain: demo\nstatus: waiting\nwaiting_on_owner: ${q}\n---\n# refund\n`);
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ workers: [{ name: 'refund', thread: 'thread:refund', domain: 'demo', worktree: wt, session: 's1' }] }));
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: home };
  const worker = (args) => spawnSync(process.execPath, [WORKER, ...args], { env, cwd: desk, encoding: 'utf8' });
  assert.equal(worker(['--master-settings']).status, 0);
  Object.assign(env, JSON.parse(readFileSync(join(data, 'master-settings.json'), 'utf8')).env);
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: 'master-sid', at: '2026-11-08T00:00:00.000Z' }));
  const id = questionId(q);
  // --pending already prints the choices: the question whole, its labels in its last [ … | … ].
  assert.match(worker(['--pending']).stdout, new RegExp(`^refund ${id} question \\[อนุมัติ\\] merge PR #6 into main\\? \\[merge \\(แนะนำ\\) \\| wait\\]$`, 'm'));
  const r = worker(['--approve', 'refund', id, 'allow', 'yes, merge it']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`offers "merge" or "wait"; "yes, merge it" is none of them\\. Pass one of those labels word for word; it still waits: tell the owner the words to type, พิมพ์: อนุมัติ ${id} <choice>\\. Only if typed answers cannot be read, ask the owner again in one AskUserQuestion whose question starts "refund \\(${id}\\)" and whose options are exactly "merge" and "wait", nothing of your own`));
  // A no takes no choice: it is never told to ask the owner again.
  const no = worker(['--approve', 'refund', id, 'deny', 'nope']);
  assert.equal(no.status, 1);
  assert.match(no.stderr, /"nope" is none of them\. A no takes no choice: run this again with deny alone/);
  assert.doesNotMatch(no.stderr, /AskUserQuestion/);
  // A right label with no proof of the owner's yes: the fallback names the same labels.
  const unproved = worker(['--approve', 'refund', id, 'allow', 'merge']);
  assert.equal(unproved.status, 1);
  assert.match(unproved.stderr, new RegExp(`the words to type \\(พิมพ์: อนุมัติ ${id}\\).* Only if typed answers cannot be read, ask it with AskUserQuestion whose question starts "refund \\(${id}\\)" and whose options are exactly "merge" and "wait", then run this again`));
  // The master's own --ask question is not in the pane: the refusal never says it waits there.
  const asked = worker(['--ask', 'refund', 'tag v1.2.0?', 'tag', 'not yet']);
  assert.equal(asked.status, 0, asked.stderr);
  const own = /^refund (a-[0-9a-f]{8}) question .*tag v1\.2\.0/m.exec(worker(['--pending']).stdout)?.[1];
  assert.ok(own);
  const wrong = worker(['--approve', 'refund', own, 'allow', 'go ahead']);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, new RegExp(`"go ahead" is none of them\\. Pass one of those labels word for word; ${own} is the master's own --ask question, which the pane does not show: ask the owner again in one AskUserQuestion whose question starts "refund \\(${own}\\)" and whose options are exactly "tag" and "not yet"`));
  assert.doesNotMatch(wrong.stderr, /waits in the pane/);
});

// #881: a question with no choices answered with a label gets the next step too, and the labels a refusal offers are
// printed raw, so a label holding a backslash or a quote can be passed back word for word.
test('--approve: a label on a question with no choices says to run it with allow alone; labels are printed raw', () => {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const desk = join(home, 'desk');
  const wt = join(home, 'wt');
  for (const d of [join(data, 'domains', 'demo', 'threads'), desk, wt]) mkdirSync(d, { recursive: true });
  const plain = '[อนุมัติ] delete the old seed files?';
  const odd = String.raw`[อนุมัติ] copy the export? [C:\tmp\x | say "hi"]`;
  writeFileSync(join(data, 'domains', 'demo', 'threads', 'refund.md'), `---\nid: thread:refund\ndomain: demo\nstatus: waiting\nwaiting_on_owner: ${plain} ;; ${odd}\n---\n# refund\n`);
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ workers: [{ name: 'refund', thread: 'thread:refund', domain: 'demo', worktree: wt, session: 's1' }] }));
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: home };
  const worker = (args) => spawnSync(process.execPath, [WORKER, ...args], { env, cwd: desk, encoding: 'utf8' });
  assert.equal(worker(['--master-settings']).status, 0);
  Object.assign(env, JSON.parse(readFileSync(join(data, 'master-settings.json'), 'utf8')).env);
  const none = worker(['--approve', 'refund', questionId(plain), 'allow', 'yes']);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /offers no choices; "yes" is none of them\. A question with no choices takes a plain yes: run this again with allow alone/);
  const r = worker(['--approve', 'refund', questionId(odd), 'allow', 'go']);
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(String.raw`offers "C:\tmp\x" or "say "hi""; "go" is none of them`), r.stderr);
  assert.ok(r.stderr.includes(String.raw`whose options are exactly "C:\tmp\x" and "say "hi""`), r.stderr);
});

// #1122 (PR #1116): the master's own question (byName: false). "master" is how the owner calls the master, so the name
// is no part of a plain yes either, though the reply showed the master's id alone.
test('#1122: "master อนุมัติ" is no yes for the master\'s own question, even after a reply showing only its id', () => {
  const all = (said) => [reply(`master asks ${A}`), typed(said)];
  const o = { others: [], workers: ['worker-a'], owners: { [A]: 'master' }, byName: false };
  for (const s of ['master อนุมัติ', 'master yes', 'approve master']) assert.equal(ownerProof(all(s), A, 'master', now, o).ok, false, s);
  for (const s of ['อนุมัติ', `master อนุมัติ ${A}`, `yes ${A}`]) assert.equal(ownerProof(all(s), A, 'master', now, o).ok, true, s);
});

test('#1201: a typed order to merge nothing or on a later day is no merge order now', () => {
  const shown = { ...reply('worker-a PR #3 is ready to merge'), timestamp: ts(5000) };
  const order = (text) => orderProof([shown, { ...typed(text), timestamp: ts(3000) }], 'worker-a', now, { pr: '3' });
  for (const t of ['merge', 'merge worker-a', 'merge worker-a วันนี้', 'merge worker-a now, nothing else is open', 'merge worker-a in main', 'merge worker-a หน้า login']) assert.equal(order(t).ok, true, t);
  for (const t of ['merge none', 'merge, nothing', 'merge tomorrow', 'merge worker-a tonight', 'merge worker-a on Friday', 'merge worker-a พรุ่งนี้', 'merge วันจันทร์', 'merge worker-a คืนนี้', 'merge worker-a มะรืน', 'merge worker-a in an hour', 'merge worker-a in 2 days', 'merge worker-a in 30 minutes', 'merge worker-a at 18:00', 'merge worker-a ตอน 18:00', 'merge worker-a อีก 2 ชั่วโมง', 'merge worker-a อีกสองวัน', 'merge worker-a this weekend', 'merge worker-a this month', 'merge worker-a เย็นนี้', 'merge worker-a สัปดาห์หน้า', 'merge worker-a เดือนหน้า']) assert.match(order(t).why, /is not for now/, t);
});

// #1276: a compaction writes its summary as a user entry (isCompactSummary, no origin, no promptSource), and a typed /compact
// writes two more after it (the shapes of 210 real summaries, Claude Code 2.1.331 to 2.1.357). None is a prompt: the owner's
// yes before it still counts, and a yes inside the summary's text is nobody's yes.
const summary = (text = 'This session is being continued from a previous conversation. The owner said: yes') => ({ type: 'user', isCompactSummary: true, isVisibleInTranscriptOnly: true, turnOrigin: 'human', message: { role: 'user', content: text }, timestamp: ts(500) });
const compactRows = [
  { type: 'user', isMeta: true, message: { content: '<local-command-caveat>The command below was run directly</local-command-caveat>' }, timestamp: ts(480) },
  { type: 'user', message: { content: '<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>' }, timestamp: ts(470) },
  { type: 'user', message: { content: '<local-command-stdout>\x1b[2mCompacted (ctrl+o to see full summary)\x1b[22m</local-command-stdout>' }, timestamp: ts(460) },
];
const alone = reply(`worker-a asks ${A}`);
const proofOf = (...rows) => ownerProof(rows, A, 'worker-a', now, { workers: ['worker-a'], owners: { [A]: 'worker-a' } });

test('#1276: a yes typed just before a compaction still approves, after an automatic one and a typed /compact', () => {
  for (const said of ['yes', `yes ${A}`, 'worker-a อนุมัติ']) {
    for (const [what, rows] of [['automatic', [summary()]], ['typed', [summary(), ...compactRows]], ['two', [summary(), summary()]]]) {
      const r = proofOf(alone, typed(said), ...rows);
      assert.equal(r.ok, true, `${said}, ${what}: ${r.why}`);
      assert.equal(r.text, said);
      assert.equal(r.skipped, true, 'an undated ask still reads the yes as possibly old');
    }
  }
});

test('#1276: the text of a compaction summary is never a yes, an order or a stop', () => {
  for (const text of ['yes', 'อนุมัติ', `yes ${A}`, 'worker-a อนุมัติ']) {
    // Even one that carried the owner's own origin: the mark alone makes it no prompt.
    for (const s of [summary(text), { ...summary(text), origin: { kind: 'human' }, promptSource: 'typed' }]) {
      assert.match(proofOf(alone, s).why, /holds no prompt/, text);
      assert.equal(proofOf(alone, typed('what does it do?'), s).ok, false, text);
      assert.equal(proofOf(alone, typed('no'), s).ok, false, text);
    }
  }
  const own = (text) => ({ ...summary(text), origin: { kind: 'human' }, promptSource: 'typed' });
  const ready = reply('worker-a PR #3 is ready to merge');
  assert.equal(orderProof([ready, own('merge worker-a')], 'worker-a', now, { pr: '3' }).ok, false);
  assert.equal(orderProof([ready, typed('merge worker-a'), own('stop')], 'worker-a', now, { pr: '3' }).ok, true);
  assert.equal(releaseOrder([own('release 1.2.3')], 'v1.2.3', now).ok, false);
  assert.equal(releaseOrder([typed('release 1.2.3'), own('wait')], 'v1.2.3', now).ok, true);
  const q = '[อนุมัติ] run it? [run it | skip]';
  assert.equal(paneProof([own('run it')], q, 'worker-a', now).decision, undefined);
  assert.equal(paneProof([reply('run it?'), typed('yes'), summary('wait')], q, 'worker-a', now).decision, 'allow');
  // #1310: a later no of the owner's, in any apostrophe or starting with ยังไม่ or ห้าม, takes the yes back.
  for (const no of ["don't", 'don’t', 'donʼt', 'ยังไม่ต้อง', 'ห้าม']) assert.notEqual(paneProof([reply('run it?'), typed('yes'), typed(no)], q, 'worker-a', now).decision, 'allow', no);
});

// #1310: every n't word, in every apostrophe a keyboard types and without one, through each reader of the owner's text.
const QUOTES = ["'", '’', '‘', 'ʼ', '´', '`', '′', '＇', 'ʻ', '‛', '‵', ''];
const NOTS = ['do', 'ca', 'wo', 'should', 'is', 'does', 'did', 'could', 'would', 'are', 'was', 'has', 'have', 'had', 'must', 'need', 'ai'].flatMap((w) => QUOTES.map((q) => `${w}n${q}t`)).concat('cannot');
test('#1310: an n\'t word in any spelling is a no, a stop and a hold for every reader', () => {
  const q = '[อนุมัติ] run it? [run it | skip]';
  const pane = (...said) => paneProof([reply('run it?'), ...said.map(typed)], q, 'worker-a', now).decision;
  const order = (text) => orderProof([reply('worker-a PR #3 is ready to merge'), typed(text)], 'worker-a', now, { pr: '3' }).ok;
  assert.equal(pane('run it'), 'allow', 'the control: a press');
  assert.equal(order('merge worker-a'), true, 'the control: an order');
  assert.equal(proof('worker-a yes. start', A, 'worker-a').ok, true, 'the control: a yes');
  const missed = [];
  for (const w of NOTS) {
    if (!isNo(w)) missed.push(`isNo ${w}`);
    if (!isStop(w)) missed.push(`isStop ${w}`);
    if (pane('run it', w) !== 'deny') missed.push(`press ${w}`);
    if (pane('yes', `${w} start it`) === 'allow') missed.push(`typed yes ${w}`);
    if (proof(`worker-a yes. ${w} start`, A, 'worker-a').ok) missed.push(`yes ${w}`);
    if (order(`${w} merge worker-a`)) missed.push(`order ${w}`);
    if (mergeLabel(`${w} merge #9? [ok | wait]`, 'ok')) missed.push(`merge question ${w}`);
  }
  assert.deepEqual(missed, []);
  for (const t of ['พักก่อน merge worker-a', 'พักไว้ merge worker-a']) assert.equal(order(t), false, t);
  assert.notEqual(pane('yes', 'พักไว้'), 'allow');
  assert.equal(proof('worker-a yes. พักไว้', A, 'worker-a').ok, false);
  for (const t of ['important', 'plant', 'wonton', 'want', 'yes']) assert.equal(isNo(t) || isStop(t), false, t);
  assert.equal(order('merge worker-a ก่อน'), true, 'first, not later');
});

test('#1310: a stop typed after a no leaves the no a deny; after a typed yes it voids the yes', () => {
  const q = '[อนุมัติ] run it? [run it | skip]';
  const pane = (...said) => paneProof([reply('run it?'), ...said.map(typed)], q, 'worker-a', now).decision;
  const stops = ['พักก่อน', 'ห้าม', 'ยังไม่ต้อง', "can't now", 'wont do', 'พักไว้', 'wait'];
  for (const no of ['no', 'ไม่', 'stop', 'don’t']) for (const stop of stops) assert.equal(pane('run it', no, stop), 'deny', `${no}, ${stop}`);
  for (const stop of stops) assert.equal(pane('yes', stop), undefined, stop);
});

// #1312, #1318: a press, a pressed choice or a typed yes, then the owner's own words, in every order of two to four
// messages: the yes stands only when nothing the owner typed came after it but a yes or an answer to another question.
test('#1312, #1318: a message the owner types after any yes takes it back, whatever came between', () => {
  const q = '[อนุมัติ] run it? [run it | wait]';
  const other = '[อนุมัติ] Stop the old job? [stop it | wait]';
  const ts = (i) => new Date(now - 60_000 + i * 1000).toISOString();
  const typedAt = (text) => (i) => ({ ...typed(text), timestamp: ts(i) });
  const paneAt = (text) => (i) => ({ ...typed(text), origin: { kind: 'plugin', name: 'onscope', asUser: true }, promptSource: 'system', timestamp: ts(i) });
  const midAt = (text) => (i) => ({ type: 'attachment', timestamp: ts(i), attachment: { type: 'queued_command', prompt: text, timestamp: ts(i), origin: { kind: 'human' }, humanTurn: true, commandMode: 'prompt' } });
  const peerAt = (text) => (i) => ({ type: 'user', origin: { kind: 'peer' }, message: { content: text }, timestamp: ts(i) });
  const yes = { press: typedAt('run it'), delivered: paneAt('run it? → run it'), plain: typedAt('yes') };
  const stop = { stop: typedAt('stop'), no: typedAt('no'), midTurn: midAt('wait, hold off'), named: typedAt('run it? → not now'), bare: typedAt('wait'), soft: typedAt('ไม่เป็นไร'), late: typedAt('please stop'), neutral: typedAt('on it') };
  const none = { otherPress: typedAt('Stop the old job? → stop it'), otherDelivered: paneAt('Stop the old job? → wait'), peer: peerAt('stop'), wake: typedAt(wakeWith('m', messageNudge('m-1', 'm', 'node w --inbox a'))), limit: typedAt(LIMIT_WAKE) };
  const all = { ...yes, ...stop, ...none };
  const decide = (keys, others) => {
    const rows = [{ ...reply('run it?'), timestamp: ts(0) }, ...keys.flatMap((k, i) => [all[k](i * 2 + 1), { ...reply('working'), timestamp: ts(i * 2 + 2) }])];
    const deliveries = rows.filter((r) => r.origin?.kind === 'plugin').map((r) => ({ at: r.timestamp, worker: 'worker-a', by: 'pane', text: r.message.content }));
    return paneProof(rows, q, 'worker-a', now, { deliveries, others, answers: [{ at: ts(0), what: other, choice: 'stop it' }] });
  };
  const wrong = [];
  const walk = (keys, left) => {
    if (keys.length > 1) for (const others of [[], [other]]) {
      const [y, z] = [yes, stop].map((set) => keys.findLastIndex((k) => k in set));
      // A plain yes counts only right after the ask, so a press alone says what must still pass.
      const press = keys.findLastIndex((k) => k === 'press' || k === 'delivered');
      const { decision } = decide(keys, others);
      if (decision === 'allow' ? z > y || y < 0 : press > z) wrong.push(`${keys.join(', ')} (${others.length + 1} open): ${decision}`);
    }
    if (left) for (const k of Object.keys(all)) walk([...keys, k], left - 1);
  };
  walk([], 4);
  assert.deepEqual(wrong.slice(0, 10), []);
  // The words of #1318, each after a press: no list holds them. A yes, the choice again and onscope's own texts are none.
  for (const text of ['please stop', 'ok stop', 'actually no', 'abort', 'never mind', 'pause', 'hang on', 'not that', 'เดี๋ยวก่อน', 'ยังก่อน', 'ขอหยุด', 'ไว้ก่อน', 'ขอบคุณ', 'yes but wait', 'run it? → later', 'later', 'no',
    'are you sure? → stop, do not run it', 'Your onscope master "m" is wrong, stop', `${LIMIT_WAKE}, and stop`]) {
    assert.equal(paneProof([yes.press(1), typedAt(text)(2)], q, 'worker-a', now, { others: [other, ...(text === 'later' ? [] : ['when? [now | later | no]'])] }).decision, 'deny', text);
  }
  for (const text of ['ok', 'อนุมัติ', 'run it', 'run it? → run it', 'Stop the old job? → stop it', 'eu', 'which region? → eu west, please', 'which region? → no change, keep the old one', 'which region? → ไม่ต้องเปลี่ยน',
    relayOf(APPROVAL_FROM, at, B, 'node w --approved a', 'x?', 'y'), reportNudge('m', 'node w --inbox a', 'node w --report a', '10:00:00'), startWith('/x.md')]) {
    assert.equal(paneProof([yes.press(1), typedAt(text)(2)], q, 'worker-a', now, { others: [other, 'which region? [eu | us]'] }).decision, 'allow', text);
  }
  // The issue's own rows: a deny, dated and worded as the stop, so the pane's older row of the press never wins.
  const { decision, entry, text, choice } = decide(['press', 'neutral', 'stop'], []);
  assert.deepEqual([decision, entry.timestamp, text, choice], ['deny', ts(5), 'stop', undefined]);
});

// Review of #1320: the second question left the thread, so only its record or press (answersOf) says what its answer was.
test('#1318: an answer to a question closed since the yes does not take it back; words no such answer explains do', () => {
  const q = '[อนุมัติ] run it? [run it | wait]';
  const ts = (s) => new Date(now - 60_000 + s * 1000).toISOString();
  const say = (text, s) => ({ ...typed(text), timestamp: ts(s) });
  const Q2 = '[อนุมัติ] push the branch [push | later | wait]';
  const D = tempDir();
  const rec = (o) => ({ at: ts(30), worker: 'worker-a', kind: 'question', what: Q2, choice: 'push', by: 'owner', promptAt: ts(20), ...o });
  const press = (o) => ({ at: ts(15), worker: 'worker-a', what: Q2, choice: 'push', text: 'push', by: 'pane', ...o });
  const decide = (text, { records = [], presses = [], before = [], ask = q } = {}) => {
    writeFileSync(join(D, 'approvals.jsonl'), records.map((r) => `${JSON.stringify(r)}\n`).join(''));
    writeFileSync(join(D, 'pane-presses.jsonl'), presses.map((r) => `${JSON.stringify(r)}\n`).join(''));
    const rows = [...before, say('run it', 10), say(text, 20)];
    const answers = answersOf(D, 'worker-a');
    // Both readers: a yes still in the session (paneProof), and one recorded already (stopAfter).
    return [paneProof(rows, ask, 'worker-a', now, { answers }).decision, stopAfter(rows, ask, ts(10), [], answers)?.decision ?? 'allow'].join();
  };
  const late = pressedMark('10:02');
  for (const [why, text, files] of [
    ['its bare choice, pressed only', 'push', { presses: [press()] }],
    ['named, no question mark at its end', 'push the branch → push', { records: [rec()] }],
    ['a stop word that is its own choice, named', 'push the branch → wait', { records: [rec({ choice: 'wait' })] }],
    ['the pane\'s late copy with its time', `push${late}`, { presses: [press()] }],
    ['this yes again, late', `run it${late}`],
    ['a set that names it', 'คำตอบทุกข้อ (2): 1. push the branch → push ;; 2. push the branch → later', { presses: [press()] }],
    ['a set that holds this yes and a question no file names', 'คำตอบทุกข้อ (2): 1. run it? → run it ;; 2. which file → a.txt'],
  ]) assert.equal(decide(text, files), 'allow,allow', why);
  // Only the very prompt that is its answer: a stop word that merely could be one still takes the yes back.
  const NO = '[อนุมัติ] drop the table? [drop | no]';
  for (const [why, text, files] of [
    ['a stop to it in words it does not offer', 'push the branch → stop, all of it', { records: [rec()] }],
    ['its bare no, pressed and recorded, the pane\'s copy come in', 'no', { records: [rec({ what: NO, choice: 'no', decision: 'deny' })], presses: [press({ what: NO, choice: 'no', text: 'no' })] }],
    ['its bare no, pressed only', 'no', { presses: [press({ what: NO, choice: 'no', text: 'no' })] }],
  ]) assert.equal(decide(text, files), 'allow,allow', why);
  assert.equal(decide('wait', { presses: [press({ choice: 'wait', text: 'wait' })] }), 'deny,allow', 'a bare choice both offer, pressed on the other: a yes recorded already stands');
  // A press is matched by the very text the pane sent: a stop typed while the pane holds a set, or a named answer, is
  // no late copy of it, before or after the set comes in.
  const SHIP = '[อนุมัติ] ship it? [ship it | not yet]';
  const GO_ON = '[อนุมัติ] go on? [go | wait]';
  const held = (other, choice, texts = [], checked = false) => {
    const set = `คำตอบทุกข้อ (2): 1. ship it? → ship it ;; 2. ${other.replace(/^\S+ | \[.*$/g, '')} → ${choice}`;
    const row = { at: ts(10), worker: 'worker-a', by: 'pane', text: set };
    // `checked`: --approved ran on the other question first and recorded the bare stop as its answer.
    const at = texts.findIndex((t) => t !== 'set');
    writeFileSync(join(D, 'approvals.jsonl'), checked ? `${JSON.stringify({ at: ts(40), worker: 'worker-a', kind: 'question', what: other, decision: 'deny', choice, by: 'owner', via: 'pane', promptAt: ts(20 + at) })}\n` : '');
    writeFileSync(join(D, 'pane-presses.jsonl'), [{ ...row, what: SHIP, choice: 'ship it' }, { ...row, what: other, choice }].map((r) => `${JSON.stringify(r)}\n`).join(''));
    return stopAfter(texts.map((t, i) => say(t === 'set' ? set : t, 20 + i)), SHIP, ts(10), [other], answersOf(D, 'worker-a'))?.decision ?? 'allow';
  };
  assert.equal(held(GO_ON, 'wait'), 'allow', 'nothing typed');
  assert.equal(held(GO_ON, 'wait', ['set']), 'allow', 'the set alone');
  assert.equal(held(GO_ON, 'wait', ['wait']), 'deny', 'a stop typed while the set is held');
  assert.equal(held(NO, 'no', ['no']), 'deny', 'a no typed while the set is held');
  assert.equal(held(GO_ON, 'wait', ['wait', 'set']), 'deny', 'a stop typed before the held set comes in');
  assert.equal(held(GO_ON, 'wait', ['set', 'wait']), 'deny', 'a stop typed after the set came in');
  assert.equal(held(GO_ON, 'wait', ['go on? → wait']), 'allow', 'the other question answered by name is its answer, as before');
  for (const [other, word] of [[GO_ON, 'wait'], [NO, 'no']]) for (const texts of [[word], ['set', word], [word, 'set']]) {
    assert.equal(held(other, word, texts, true), 'deny', `${texts.join(', then ')}: --approved on the other question ran first`);
  }
  for (const [why, text, files] of [
    // A record alone clears no bare prompt: --approved on the other question records a bare stop as that one's answer.
    ['its bare choice, recorded and never pressed', 'push', { records: [rec()] }],
    ['its bare no, recorded and never pressed', 'no', { records: [rec({ what: NO, choice: 'no', decision: 'deny' })] }],
    ['a press with no text on file', 'no', { presses: [press({ what: NO, choice: 'no', text: undefined })] }],
    ['a bare no after its own answer came in by name', 'no', { presses: [press({ at: ts(1), what: NO, choice: 'no', text: 'drop the table? → no' })], before: [say('drop the table? → no', 5)] }],
    ['a bare no that is not its answer', 'no', { records: [rec({ what: NO, choice: 'no', promptAt: ts(15) })] }],
    ['a stop beside its own answer', 'คำตอบทุกข้อ (2): 1. push the branch → push ;; 2. stop', { presses: [press()] }],
    ['no answer known', 'push'],
    ['a choice it offered and did not get', 'later', { records: [rec({ promptAt: ts(15) })] }],
    ['another worker\'s answer', 'push', { records: [rec({ worker: 'worker-b' })], presses: [press({ worker: 'worker-b' })] }],
    ['a press withdrawn', 'push', { presses: [press(), { ...press(), at: ts(16), choice: undefined, withdrawn: true }] }],
    ['a press whose copy came before the yes', 'push', { presses: [press({ at: ts(1) })], before: [say('push', 5)] }],
    ['an answer hours old', 'push the branch → push', { records: [rec({ at: new Date(now - 3 * 3600e3).toISOString() })] }],
    ['a set with this question\'s no', 'คำตอบทุกข้อ (2): 1. run it? → wait ;; 2. push the branch → push', { records: [rec()] }],
    ['this question\'s other choice, though it reads as a yes', 'yes', { ask: q.replace('wait', 'yes') }],
  ]) assert.equal(decide(text, files), 'deny,deny', why);
});

test('#1276: a later no, another command and a person\'s own text that looks like a /compact row still hide the yes', () => {
  assert.equal(proofOf(alone, typed('yes'), summary(), typed('no')).ok, false);
  assert.equal(proofOf(alone, typed('yes'), typed('wait'), summary()).ok, false);
  const row = (content, over = {}) => ({ type: 'user', message: { content }, timestamp: ts(400), ...over });
  const compact = (args) => `<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args>${args}</command-args>`;
  assert.equal(proofOf(alone, typed('yes'), row(compact(''))).ok, true, 'the bare command, as the look-alikes below');
  for (const r of [row(compact('and do not push yet')), row('<command-name>/clear</command-name>'), row('<local-command-stdout>ok</local-command-stdout>'), row('no <command-name>/compact</command-name>'),
    row(compact(''), { origin: { kind: 'human' }, promptSource: 'typed' })]) {
    assert.equal(proofOf(alone, typed('yes'), r).ok, false, JSON.stringify(r));
  }
});
