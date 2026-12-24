// #1327, part 2: the words of the ready list (lib/ship.mjs shipOrder, isAnswer; lib/approve.mjs ownersLast). The commands
// themselves, --ready and --ship, run on real git in ship-or-hold.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownersLast, releaseOrder } from '../skills/master/scripts/lib/approve.mjs';
import { isAnswer, laterAnswer, shipOrder, wordOn } from '../skills/master/scripts/lib/ship.mjs';

const MIN = 60_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const row = (worker, pr, at = ago(60 * MIN)) => ({ id: `a-${worker}`, ready: { worker, pr, at } });
const rows = [row('refund', 12), row('invoice', 13), row('login-page', 14)];
const shown = { at: ago(30 * MIN), rows: rows.map((x) => ({ id: x.id, pr: x.ready.pr, head: `h${x.ready.pr}` })) };
const prs = (text, o = {}) => shipOrder(text, { rows, shown, ...o }).picks?.map((p) => p.x.ready.pr) ?? null;

test('an order to ship is the verb, which ones and nothing more', () => {
  for (const t of ['ship all', 'Ship all now', 'ok, ship all please', 'ship everything', 'deploy all to production', 'ขึ้นทั้งหมด', 'ขึ้นเลยทั้งหมด', 'ขึ้นทั้งหมดเลยครับ', 'ขึ้น prod ทั้งหมด', 'เอาขึ้นทั้งหมดเลย', 'ship all.']) assert.deepEqual(prs(t), [12, 13, 14], t);
  for (const t of ['ship refund', 'ship Refund', 'ship #12', 'ship PR 12', 'ship PR #12 now', 'ขึ้น refund', 'ขึ้น refund เลยค่ะ', 'ขึ้นเลย refund', 'ship refund to prod', 'ship refund #12']) assert.deepEqual(prs(t), [12], t);
  assert.deepEqual(prs('ship refund and #13'), [12, 13]);
  assert.deepEqual(prs('ship login-page, refund'), [14, 12]);
  assert.deepEqual(prs('ship refund, #13'), [12, 13]);
  for (const t of ['ship refund #13', 'ship refund PR 13', 'ขึ้น refund #13']) assert.match(shipOrder(t, { rows, shown }).why, /gives refund PR #12 the number of invoice PR #13/, t);
  // A condition, a delay, an exception, a question, a second order, an unknown name, or no name at all.
  for (const t of ['ship', 'ship it', 'do not ship refund', "don't ship all", 'ship all but refund', 'ship all except #12', 'ship refund later', 'ship refund?', 'ship refund if CI is green', 'ship all tomorrow', 'ship refund\nand fix the header', 'ship login', 'ship #99', 'ship 1.2.3', 'should I ship refund', 'yes', 'ยังไม่ต้องขึ้น refund', 'ขึ้นทั้งหมดพรุ่งนี้', 'ขึ้น refund ไหม', 'ขึ้นทั้งหมดยกเว้น refund', 'shipall']) assert.equal(prs(t), null, t);
  const twin = [...rows, { id: 'a-x', ready: { worker: 'refund', pr: 7, at: ago(60 * MIN) } }];
  assert.match(shipOrder('ship refund', { rows: twin, shown }).why, /more than one PR/);
  assert.deepEqual(shipOrder('ship #7', { rows: twin, shown }).picks.map((p) => p.x.id), ['a-x']);
});

test('"all" covers what the last list printed, at its heads; "these" what the text before the order names of that', () => {
  assert.deepEqual(shipOrder('ship all', { rows, shown }).picks.map((p) => p.head), ['h12', 'h13', 'h14']);
  assert.equal(shipOrder('ship refund', { rows, shown }).picks[0].head, undefined, 'a named PR is bound to no printed head');
  const later = shipOrder('ship all', { rows: [...rows, row('search', 15)], shown });
  assert.deepEqual([later.picks.length, later.left.length], [3, 1]);
  assert.match(later.left[0], /^search PR #15: not in the list printed/);
  const again = [row('refund', 12, ago(MIN)), rows[1]];
  assert.deepEqual(prs('ship all', { rows: again }), [13], 'held again since the list');
  assert.deepEqual(prs('ship all', { rows: [row('refund', 20), rows[1]] }), [13], 'another PR of the same row');
  assert.deepEqual(prs('ship all', { shown: { ...shown, rows: [{ id: 'a-other', pr: 12, head: 'h' }, shown.rows[1]] } }), [13], 'the same number in another repo');
  assert.match(shipOrder('ship all', { rows }).why, /no --ready list was printed/);
  assert.match(shipOrder('ship all', { rows: [], shown }).why, /covers none/);
  const reply = 'Ready: refund PR #12, and login-page #14. Also #13.';
  for (const t of ['ship these', 'ship them now', 'ขึ้นพวกนี้เลย']) assert.deepEqual(prs(t, { reply }), [12, 14], t);
  assert.match(shipOrder('ship these', { rows, shown, reply }).left.join(), /invoice PR #13: your message before the order does not name it/);
  assert.equal(prs('ship these', { reply: 'All tests pass.' }), null);
  assert.equal(prs('ship these', { reply: 'refund and invoice are ready' }), null, 'names with no PR number');
  assert.equal(prs('ship these', { reply, shown: undefined }), null);
});

test('the order is the newest message the owner typed, within the hour, with no answer after it', () => {
  const typed = (text, ms, o = {}) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: text }, timestamp: ago(ms), ...o });
  const reply = { type: 'assistant', timestamp: ago(6 * MIN), message: { role: 'assistant', content: [{ type: 'text', text: 'refund #12 is ready' }] } };
  const order = typed('ship these', 5 * MIN);
  assert.deepEqual(ownersLast([reply, order]), { text: 'ship these', at: order.timestamp, reply: 'refund #12 is ready' });
  assert.equal(ownersLast([order, typed('wait', MIN)]).text, 'wait');
  assert.ok(ownersLast([typed('ship all', 61 * MIN)]).why);
  assert.ok(ownersLast([]).why);
  assert.ok(ownersLast([typed('ship all', MIN, { promptSource: 'suggestion_accepted' })]).why, 'an accepted suggestion');
  const peer = typed('ship all', MIN, { isMeta: true, origin: { kind: 'peer' }, promptSource: 'system' });
  assert.ok(ownersLast([peer]).why);
  assert.equal(ownersLast([typed('hello', 5 * MIN), peer]).text, 'hello');
  const press = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }] }, toolUseResult: { questions: [{ question: 'sure?' }], answers: { 'sure?': 'no' } }, timestamp: ago(MIN) };
  assert.match(ownersLast([order, press]).why, /answered a question/);
  const no = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: "The user doesn't want to proceed with this tool use. To tell you how to proceed, the user said:\nnot that one, invoice" }] }, timestamp: ago(MIN) };
  const pane = typed('not that one, invoice', MIN, { origin: { kind: 'plugin', name: 'onscope', asUser: true }, promptSource: undefined });
  for (const after of [no, pane]) assert.match(ownersLast([order, after]).why ?? '', /said "not that one, invoice" after/);
  assert.equal(ownersLast([no, order]).text, 'ship these', 'their words before the order');
});

test('an order answers every row of its own PR and repo, and no other', () => {
  const x = { id: 'a-1', at: ago(60 * MIN), heldAt: ago(50 * MIN), repoPath: '/r', github: 'acme/demo-api' };
  const order = { at: ago(MIN), kind: 'ship', decision: 'allow', by: 'owner', id: 'ship-1', repoPath: '/r', github: 'acme/demo-api', pr: 12, promptAt: ago(2 * MIN) };
  assert.equal(isAnswer(order, x, 12), true);
  assert.ok(wordOn(x, order).yes);
  assert.ok(wordOn({ ...x, heldAt: ago(MIN) }, order).why, 'held after the message');
  assert.equal(isAnswer(order, { ...x, repoPath: '/clone' }, 12), true, 'a second clone');
  // The later word of two is by when the owner said a yes, not when it was recorded; a no wins the same moment.
  const no = { ...order, decision: 'deny', at: order.promptAt, promptAt: undefined };
  for (const [l, r] of [[no, order], [order, no]]) assert.equal(laterAnswer(l, r), no);
  assert.equal(laterAnswer({ ...no, at: ago(3 * MIN) }, order), order);
  for (const [why, r, y, pr] of [['another PR', order, x, 13], ['no PR told', order, x, undefined], ['another repo', order, { ...x, repoPath: '/z', github: 'acme/z' }, 12], ['a hold', { ...order, decision: 'deny' }, x, 12], ['asked since', order, { ...x, at: ago(0) }, 12], ['a go', { ...order, kind: 'go' }, x, 12], ['a line with no PR', { ...order, pr: undefined }, x, undefined]]) assert.equal(isAnswer(r, y, pr), false, why);
});

test('#1201: a tool call turned down, or words through the pane, put off an order to ship and one to release alike', () => {
  const human = (text, ms, o = {}) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: text }, timestamp: ago(ms), ...o });
  const result = (content, o = {}) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content, ...o }] }, timestamp: ago(MIN) });
  const refused = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). ";
  const after = {
    'with words': result(refused + 'To tell you how to proceed, the user said:\nnot now'),
    'with none': result(refused + 'STOP what you are doing and wait for the user to tell you how to proceed.'),
    'through the pane': human('not now', MIN, { origin: { kind: 'plugin', name: 'onscope', asUser: true }, promptSource: undefined }),
  };
  const both = (...rows) => [ownersLast([human('ship all', 5 * MIN), ...rows]).text !== undefined, releaseOrder([human('release 1.2.3', 5 * MIN), ...rows], 'v1.2.3').ok];
  for (const [how, row] of Object.entries(after)) assert.deepEqual(both(row), [false, false], how);
  assert.deepEqual(both(), [true, true]);
  assert.deepEqual(both(result('Exit code 1')), [true, true], 'a call that failed by itself');
  assert.equal(releaseOrder([after['with none'], human('release 1.2.3', 0)], 'v1.2.3').ok, true, 'before the order');
});

test('#1201: of two answers a no later in the file wins, and a yes must be said after every no before it', () => {
  const yes = (ms) => ({ decision: 'allow', at: ago(ms), promptAt: ago(ms) });
  const no = (ms) => ({ decision: 'deny', at: ago(ms) });
  const last = (...rows) => rows.reduce(laterAnswer, undefined).decision;
  assert.equal(last(yes(MIN), no(9 * MIN)), 'deny');
  assert.equal(last(no(2 * MIN), no(9 * MIN), yes(5 * MIN)), 'deny', 'the first no still counts');
  assert.equal(last(yes(9 * MIN), no(5 * MIN), yes(MIN)), 'allow');
});
