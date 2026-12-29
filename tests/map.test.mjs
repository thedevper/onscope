import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

const MAP = 'skills/map/scripts/map.mjs';
const pad = (n) => String(n).padStart(2, '0');
// The local date at the time of the call, as map.mjs dates what it writes: a run that crosses midnight between loading
// this file and running a test must not compare against the day the file loaded (#385).
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// A restricted PATH still needs git, but not the machine's other tools (a rodu next to it would count): a folder holding only a link to git.
const GIT_DIR = tempDir();
symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(GIT_DIR, 'git'));
// park needs a real repository (git rev-parse), not a folder named .git.
function gitInit(dir) {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: dir, env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null' } });
}

// A thread's waiting_set, and a wait for the clock to move on (map.mjs stamps to the millisecond).
const waitingSet = (dom) => /^waiting_set: (.*)$/m.exec(readFileSync(dom('threads', 'bots.md'), 'utf8'))?.[1];
const tick = () => { const t0 = Date.now(); while (Date.now() === t0); };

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
  mkdirSync(join(home, 'api'));
  ok(['init', 'shop-demo', '--kind', 'tech', '--folder', join(home, 'api')]);
  assert.match(readFileSync(dom('domain.md'), 'utf8'), new RegExp(`^---\\nname: shop-demo\\nkind: tech\\n[\\s\\S]*folders:\\n  - ${realpathSync.native(join(home, 'api'))}\\n`));
  const unsorted = join(data, 'domains', '_unsorted', 'journal');
  mkdirSync(unsorted, { recursive: true });
  writeFileSync(join(unsorted, `${today()}-s1.md`), '10:00 prompt  hello\n');
  writeFileSync(join(unsorted, `${today()}-s2.md`), '10:00 prompt  other\n');
  ok(['bind', 'shop-demo', '--session', 's1']);
  assert.equal(readFileSync(dom('journal', `${today()}-s1.md`), 'utf8'), '10:00 prompt  hello\n');
  assert.equal(existsSync(join(unsorted, `${today()}-s1.md`)), false);
  assert.equal(existsSync(join(unsorted, `${today()}-s2.md`)), true, 'another session stays');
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
  assert.match(inbox, new RegExp(`- id: ${today()}-1\\n  asked: 1\\n  kind: fact\\n  node: table:orders\\n  text: refunds only within 7 days\\n  source: thread refund-flow\\n  session: sess-p\\n`));

  ok(['answer', 'shop-demo', '--yes', `${today()}-1`, `${today()}-2`]);
  ok(['answer', 'shop-demo', '--no', `${today()}-3`]);
  assert.equal(readFileSync(dom('inbox.md'), 'utf8').trim(), '');
  const node = readFileSync(dom('nodes', 'table-orders.md'), 'utf8');
  assert.match(node, /^---\nid: table:orders\ntype: table\ndomain: shop-demo\n/);
  assert.match(node, /links:\n {2}- \{to: service:payment, type: written-by, source: session\}\n/);
  assert.match(node, new RegExp(`## Facts\\n- \\[${today()} → \\] refunds only within 7 days\\n  source: thread refund-flow\\n`));
  assert.equal(existsSync(dom('nodes', 'shop-x.md')), false, 'a "no" writes nothing');
});

test('a fact is invalidated, never deleted', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'fact', node: 'table:orders', text: 'Refunds are done by hand.', source: 'owner' }]));
  ok(['answer', 'shop-demo', '--yes', `${today()}-1`]);
  ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'invalidate', node: 'table:orders', text: 'done by hand', by: 'refunds go through POST /refunds' }]));
  ok(['answer', 'shop-demo', '--yes', `${today()}-2`]);
  const node = readFileSync(dom('nodes', 'table-orders.md'), 'utf8');
  assert.match(node, new RegExp(`- \\[${today()} → ${today()}\\] ~~Refunds are done by hand\\.~~\\n  source: owner\\n  superseded-by: refunds go through POST /refunds\\n`));
});

test('a node file held by another session is not written; a stale lock is taken over', () => {
  const { ok, map, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'fact', node: 'table:orders', text: 'one' }]));
  mkdirSync(dom('nodes'), { recursive: true });
  writeFileSync(dom('nodes', 'table-orders.md.lock'), '');
  const res = map(['answer', 'shop-demo', '--yes', `${today()}-1`], '', { ONSCOPE_LOCK_WAIT_MS: '200' });
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /locked/);
  assert.equal(existsSync(dom('nodes', 'table-orders.md')), false);
  assert.match(readFileSync(dom('inbox.md'), 'utf8'), /text: one/, 'the item stays in the inbox');
  const old = new Date(Date.now() - 60_000);
  utimesSync(dom('nodes', 'table-orders.md.lock'), old, old);
  ok(['answer', 'shop-demo', '--yes', `${today()}-1`]);
  assert.match(readFileSync(dom('nodes', 'table-orders.md'), 'utf8'), /\] one\n/);
  assert.equal(existsSync(dom('nodes', 'table-orders.md.lock')), false, 'the lock is released');
});

test('thread --waiting takes every open question at once, joined by ;; on the one line; --waiting "" clears them', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', 'merge PR #1? [merge | wait]', '--waiting', 'Q1 a;;b [x | y]', '--session', 'sess-t']);
  assert.match(readFileSync(dom('threads', 'bots.md'), 'utf8'), /^waiting_on_owner: merge PR #1\? \[merge \| wait\] ;; Q1 a;b \[x \| y\]$/m);
  ok(['thread', 'shop-demo', 'bots', ...Array.from({ length: 11 }, (_, i) => ['--waiting', `Q${i + 1} [a | b]`]).flat(), '--session', 'sess-t']);
  assert.match(readFileSync(dom('threads', 'bots.md'), 'utf8'), /^waiting_on_owner: Q1 .* ;; Q11 \[a \| b\]$/m, 'none dropped');
  ok(['thread', 'shop-demo', 'bots', '--waiting', '', '--session', 'sess-t']);
  assert.match(readFileSync(dom('threads', 'bots.md'), 'utf8'), /^waiting_on_owner: null$/m);
  // `[]` alone asks nothing: it clears too (a worker wrote it to mean "nothing left", 2026-11-03).
  ok(['thread', 'shop-demo', 'bots', '--waiting', 'Q1 [a | b]', '--session', 'sess-t']);
  ok(['thread', 'shop-demo', 'bots', '--waiting', '[]', '--session', 'sess-t']);
  assert.match(readFileSync(dom('threads', 'bots.md'), 'utf8'), /^waiting_on_owner: null$/m);
});

test('thread never stores done with a question open: --status done is refused, a question into a done thread makes it waiting', () => {
  const { ok, map, dom } = setup();
  ok(['init', 'shop-demo']);
  const file = () => readFileSync(dom('threads', 'bots.md'), 'utf8');
  const merge = '[อนุมัติ] merge PR #55? [merge | wait]';
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', merge, '--status', 'in-progress', '--session', 'sess-t']);
  const before = file();
  const res = map(['thread', 'shop-demo', 'bots', '--status', 'done', '--check', '✅', '--session', 'sess-t']);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /a question is still open, so it cannot be done \(set --status waiting while you wait\); clear it with --waiting "" first/);
  assert.equal(file(), before, 'nothing written, the Check either');
  assert.notEqual(map(['thread', 'shop-demo', 'bots', '--status', 'done', '--waiting', 'region? [eu | us]', '--session', 'sess-t']).code, 0, 'a new question with done is refused too');
  ok(['thread', 'shop-demo', 'bots', '--status', 'done', '--waiting', '', '--session', 'sess-t']);
  assert.match(file(), /^status: done$/m, 'done and a clear in the same call is fine');
  assert.match(ok(['thread', 'shop-demo', 'bots', '--waiting', merge, '--session', 'sess-t']), /status set to waiting, not done/);
  assert.match(file(), /^status: waiting$/m);
  assert.match(file(), /^waiting_on_owner: \[อนุมัติ\] merge PR #55\?/m);
  assert.doesNotMatch(ok(['thread', 'shop-demo', 'bots', '--next', 'wait for merge', '--session', 'sess-t']), /status set to waiting/, 'no note when nothing changed');
  // A done thread left with a question (map.mjs 0.3.3 allowed it): another session's --note leaves its status.
  writeFileSync(dom('threads', 'bots.md'), file().replace(/^status: waiting$/m, 'status: done'));
  ok(['thread', 'shop-demo', 'bots', '--note', 'fyi', '--session', 'sess-other']);
  assert.match(file(), /^status: done$/m);
});

// A review item ([รีวิว], brief.md) was already acted on: it waits for no answer, so it never holds done (owner 2026-11-16).
test('thread: a review item left open lets --status done through and never turns a done thread waiting; a real question beside it does', () => {
  const { ok, map, dom } = setup();
  ok(['init', 'shop-demo']);
  const file = () => readFileSync(dom('threads', 'bots.md'), 'utf8');
  const review = '[รีวิว] keep the old route? took keep (ตัดสินเอง) [keep (แนะนำ) | drop it]';
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', review, '--status', 'done', '--session', 'sess-t']);
  assert.match(file(), /^status: done$/m);
  assert.match(file(), /^waiting_on_owner: \[รีวิว\] keep the old route\?/m);
  assert.doesNotMatch(ok(['thread', 'shop-demo', 'bots', '--next', 'done', '--session', 'sess-t']), /status set to waiting/);
  assert.match(file(), /^status: done$/m);
  assert.notEqual(map(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', review, '--waiting', '[อนุมัติ] merge? [merge | wait]', '--status', 'done', '--session', 'sess-t']).code, 0, 'an approval beside it still holds done');
  ok(['thread', 'shop-demo', 'bots', '--waiting', '[รีวิว] [a | b]', '--session', 'sess-t']);
  assert.match(file(), /^waiting_on_owner: null$/m, 'a mark with no question asks nothing');
});

// Master review of #260: a review mark before an approval mark hid a gate from the done rule.
test('thread: a line whose leading marks carry [อนุมัติ] is a gate whatever mark comes first, a choice named อนุมัติ is not; a run of marks is written as the one that wins', () => {
  const { ok, map, dom } = setup();
  ok(['init', 'shop-demo']);
  const file = () => readFileSync(dom('threads', 'bots.md'), 'utf8');
  assert.notEqual(map(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', '[รีวิว] [อนุมัติ] merge? [merge | wait]', '--status', 'done', '--session', 'sess-t']).code, 0, 'the gate holds done');
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', '[รีวิว] [อนุมัติ] merge? [merge | wait]', '--session', 'sess-t']);
  assert.match(file(), /^waiting_on_owner: \[อนุมัติ\] merge\? \[merge \| wait\]$/m);
  ok(['thread', 'shop-demo', 'bots', '--waiting', '[อนุมัติ] [รีวิว] [รีวิว] push? [push | wait]', '--waiting', '[รีวิว][รีวิว] kept it [ok]', '--session', 'sess-t']);
  assert.match(file(), /^waiting_on_owner: \[อนุมัติ\] push\? \[push \| wait\] ;; \[รีวิว\] kept it \[ok\]$/m);
  // A line written by hand, not through --waiting, still holds done.
  writeFileSync(dom('threads', 'bots.md'), file().replace(/^waiting_on_owner: .*$/m, 'waiting_on_owner: [รีวิว] [อนุมัติ] merge? [merge | wait]'));
  assert.notEqual(map(['thread', 'shop-demo', 'bots', '--status', 'done', '--session', 'sess-t']).code, 0, 'a hand-written gate holds done');
  // A choice named อนุมัติ is no mark: the review item still lets the thread be done.
  ok(['thread', 'shop-demo', 'bots', '--waiting', '[รีวิว] kept the old colour [อนุมัติ]', '--status', 'done', '--session', 'sess-t']);
  assert.match(file(), /^status: done$/m);
});

test('thread --waiting stamps waiting_at to the millisecond each time, the same words too; other edits leave it', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  const at = () => /^waiting_at: (.*)$/m.exec(readFileSync(dom('threads', 'bots.md'), 'utf8'))?.[1];
  const before = Date.now();
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', 'push? [push | wait]', '--session', 'sess-t']);
  const first = at();
  assert.match(first, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.ok(Date.parse(first) >= before - 1);
  ok(['thread', 'shop-demo', 'bots', '--next', 'pushing', '--session', 'sess-t']);
  assert.equal(at(), first, 'a Next alone is no new ask');
  const t0 = Date.now();
  while (Date.now() === t0);
  ok(['thread', 'shop-demo', 'bots', '--waiting', 'push? [push | wait]', '--session', 'sess-t']);
  assert.ok(Date.parse(at()) > Date.parse(first), 'the same question written again is stamped again');
});

test('thread --waiting writes one question set id: kept while one of its questions is left, new once none is', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  const set = () => waitingSet(dom);
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', 'push? [push | wait]', '--session', 'sess-t']);
  const first = set();
  assert.match(first, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  tick();
  ok(['thread', 'shop-demo', 'bots', '--waiting', 'push? [push | wait]', '--waiting', 'region? [eu | us]', '--session', 'sess-t']);
  assert.equal(set(), first, 'a question added to the open set keeps its id');
  tick();
  ok(['thread', 'shop-demo', 'bots', '--waiting', 'region? [eu | us]', '--waiting', 'bucket name? []', '--session', 'sess-t']);
  assert.equal(set(), first, 'one answered (taken out) and one added: still the open set');
  ok(['thread', 'shop-demo', 'bots', '--next', 'working', '--session', 'sess-t']);
  assert.equal(set(), first, 'other edits leave it');
  tick();
  ok(['thread', 'shop-demo', 'bots', '--waiting', 'merge PR #2? [merge | wait]', '--session', 'sess-t']);
  const second = set();
  assert.ok(Date.parse(second) > Date.parse(first), 'none of the open set left (all answered): a new set');
  ok(['thread', 'shop-demo', 'bots', '--waiting', '', '--session', 'sess-t']);
  assert.equal(set(), 'null', 'no question, no set');
  tick();
  ok(['thread', 'shop-demo', 'bots', '--waiting', 'merge PR #2? [merge | wait]', '--session', 'sess-t']);
  assert.ok(Date.parse(set()) > Date.parse(second), 'asked again after a clear: a new set');
});

test('thread --waiting keeps an approval out of the question set: it neither holds a set open nor makes one', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  const set = () => waitingSet(dom);
  const merge = '[อนุมัติ] merge PR #3 when CI is green? [merge | wait]';
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', merge, '--session', 'sess-t']);
  const alone = set();
  assert.match(alone, /^\d{4}-/, 'approvals alone still get an id: the pane then answers each alone');
  tick();
  ok(['thread', 'shop-demo', 'bots', '--waiting', merge, '--waiting', 'region? [eu | us]', '--session', 'sess-t']);
  const first = set();
  assert.ok(Date.parse(first) > Date.parse(alone), 'the approval opens no set the design question joins');
  ok(['thread', 'shop-demo', 'bots', '--waiting', merge, '--waiting', 'region? [eu | us]', '--waiting', 'zone? [a | b]', '--session', 'sess-t']);
  assert.equal(set(), first, 'a line that starts with the approval is read whole: the open set is found');
  tick();
  ok(['thread', 'shop-demo', 'bots', '--waiting', merge, '--waiting', 'bucket name? [a | b]', '--session', 'sess-t']);
  assert.ok(Date.parse(set()) > Date.parse(first), 'the approval left standing does not keep the answered set open');
});

test('thread --waiting keeps a long question and its whole-sentence choices (up to 1200 characters)', () => {
  const { map, ok, dom } = setup();
  ok(['init', 'shop-demo']);
  const q = `${'ย้าย cron jobs เข้า api หรือไม่ '.repeat(10)}[A: ${'jobs อยู่ worker ต่อ '.repeat(5)}| B: ${'ยกเลิกการย้ายทั้งหมด '.repeat(5)}]`;
  assert.ok(q.length > 300 && q.length < 1200);
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', q, '--session', 'sess-t']);
  assert.match(readFileSync(dom('threads', 'bots.md'), 'utf8'), new RegExp(`^waiting_on_owner: ${q.trim().replace(/[[\]|]/g, '\\$&')}$`, 'm'));
  assert.notEqual(map(['thread', 'shop-demo', 'bots', '--waiting', `${'x'.repeat(1500)} [a | b]`, '--session', 'sess-t']).code, 0);
  assert.match(readFileSync(dom('threads', 'bots.md'), 'utf8'), new RegExp(`^waiting_on_owner: ${q.trim().replace(/[[\]|]/g, '\\$&')}$`, 'm'), 'cut choices are refused; the old line stays');
});

test('thread --waiting refuses a question with no trailing choices and writes nothing; [] marks an open question', () => {
  const { map, ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', 'merge PR #1? [merge | wait]', '--session', 'sess-t']);
  const res = map(['thread', 'shop-demo', 'bots', '--waiting', 'Q10: keep, or fail?', '--waiting', 'Q11 [a | b]', '--session', 'sess-t']);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /has no choices: end each question with its choices in brackets, \[choice 1 \| choice 2\]; a question is at most 200 characters and each choice at most 60/);
  assert.match(readFileSync(dom('threads', 'bots.md'), 'utf8'), /^waiting_on_owner: merge PR #1\? \[merge \| wait\]$/m);
  ok(['thread', 'shop-demo', 'bots', '--waiting', 'which region should the new bucket use? []', '--session', 'sess-t']);
  assert.match(readFileSync(dom('threads', 'bots.md'), 'utf8'), /^waiting_on_owner: which region should the new bucket use\? \[\]$/m);
});

test('thread --waiting refuses an [อนุมัติ] merge question whose yes --go would refuse, and writes nothing', () => {
  const { map, ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--session', 'sess-t']);
  const ask = (q) => map(['thread', 'shop-demo', 'bots', '--waiting', q, '--session', 'sess-t']);
  for (const [q, label] of [['[อนุมัติ] merge PR #12? [merge #12 ขึ้นจริง | not yet]', 'merge #12'], ['[อนุมัติ] ship PR #12? [merge | not yet]', 'merge #12'], ['[อนุมัติ] merge PR #12? [go ahead (แนะนำ) | not yet]', 'merge #12']]) {
    const res = ask(q);
    assert.notEqual(res.code, 0, q);
    assert.ok(res.stderr.includes(`"${label}"`), res.stderr);
    assert.match(readFileSync(dom('threads', 'bots.md'), 'utf8'), /^waiting_on_owner: null$/m);
  }
  for (const q of ['[อนุมัติ] merge PR #12 into main (deploys to live) [merge | not yet]', '[อนุมัติ] delete the bucket? [delete | keep]', 'merge conflict in #12: whose side? [ours | theirs]', '[อนุมัติ] merge PR #12? []', '[รีวิว] merge PR #12? [go ahead | not yet]']) assert.equal(ask(q).code, 0, q);
});

test('thread: create, update next/decision/park/check, and a destination change keeps the old one', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'refund-flow', '--title', 'Refund flow', '--destination', 'admin approves a refund in one click', '--next', 'Add the approve button', '--session', 'sess-t', '--nodes', 'table:orders']);
  let t = readFileSync(dom('threads', 'refund-flow.md'), 'utf8');
  assert.match(t, /^---\nid: thread:refund-flow\ndomain: shop-demo\nstatus: in-progress\nsession: sess-t\nowner: sess-t\nnodes: \[table:orders\]\nupdated: \d{4}-\d\d-\d\dT\d\d:\d\d\nwaiting_on_owner: null\n---\n# Refund flow\n\*\*Destination:\*\* admin approves a refund in one click\n\*\*Check:\*\* ⏳\n/);
  assert.match(t, /## Next\n- Add the approve button\n/);
  ok(['thread', 'shop-demo', 'refund-flow', '--next', 'Wire the endpoint', '--decision', 'refunds only within 7 days (owner)', '--park', 'Partial refunds (card: rodu)', '--check', '✅', '--blocker', 'none', '--session', 'sess-t']);
  ok(['thread', 'shop-demo', 'refund-flow', '--destination', 'refunds by email only', '--session', 'sess-t']);
  t = readFileSync(dom('threads', 'refund-flow.md'), 'utf8');
  assert.match(t, /\*\*Destination:\*\* refunds by email only\n\*\*Check:\*\* ✅\n/);
  assert.match(t, /## Next\n- Wire the endpoint\n\n## Decisions\n- \d{4}-\d\d-\d\d: refunds only within 7 days \(owner\)\n- \d{4}-\d\d-\d\d \d\d:\d\d: destination changed\. Was: admin approves a refund in one click\n/);
  assert.match(t, /## Parked\n- Partial refunds \(card: rodu\)\n/);
  assert.doesNotMatch(t, /Add the approve button/);
});

// The done list (brief.md), on a real worker's thread (tests/fixtures/real/thread-waiting.ts): the list is
// added below the sections the worker already has, an item written again is replaced in place (the tick lands
// on its line), `unchecked: <why>` stays open, and --done "" clears it. Nothing else in the file moves.
test('thread --done writes the done list on a real thread: an item with its check is ticked in place, unchecked stays open, "" clears', async () => {
  const { ok, map, dom } = setup();
  ok(['init', 'shop-demo']);
  mkdirSync(dom('threads'), { recursive: true });
  const real = (await import('./fixtures/real/thread-waiting.ts')).default;
  const file = dom('threads', 'worker-gggg.md');
  writeFileSync(file, real);
  const owner = /^owner: (.*)$/m.exec(real)[1];
  const done = (...items) => ok(['thread', 'shop-demo', 'worker-gggg', '--session', owner, ...items.flatMap((x) => ['--done', x])]);
  const list = () => /## Done list\n([\s\S]*)$/.exec(readFileSync(file, 'utf8'))?.[1];
  done('npm test passes', 'the brief stays under 10075 characters', 'the pane shows it | unchecked: no pane in a test');
  assert.equal(list(), '- [ ] npm test passes\n- [ ] the brief stays under 10075 characters\n- [ ] the pane shows it | unchecked: no pane in a test\n');
  // The worker's sections, destination and open question are as they were; only updated changes.
  const t = readFileSync(file, 'utf8');
  assert.equal(t.slice(0, t.indexOf('\n## Done list')).replace(/^updated: .*$/m, ''), real.replace(/^updated: .*$/m, ''));
  done('npm test passes | npm test: 412 pass, 0 fail', 'the brief stays under 10075 characters | wc -c: 10040');
  assert.equal(list(), '- [x] npm test passes | npm test: 412 pass, 0 fail\n- [x] the brief stays under 10075 characters | wc -c: 10040\n- [ ] the pane shows it | unchecked: no pane in a test\n');
  // A re-list after a wake (bare items) keeps the ticks and their checks; a trailing bar is no check.
  done('npm test passes', 'the brief stays under 10075 characters | ');
  assert.match(list(), /^- \[x\] npm test passes \| npm test: 412 pass, 0 fail\n- \[x\] the brief stays under 10075 characters \| wc -c: 10040\n/);
  // A line written by hand in the section is kept, not dropped by the next write.
  writeFileSync(file, readFileSync(file, 'utf8').replace('## Done list\n', '## Done list\nowner: the pane check can wait\n'));
  done('npm test passes');
  assert.match(list(), /^owner: the pane check can wait\n- \[x\] npm test passes/);
  writeFileSync(file, readFileSync(file, 'utf8').replace('owner: the pane check can wait\n', ''));
  // Spaces around the bar are trimmed, so the item keeps one key (written again, it replaces its line).
  done('the pane shows it  |  unchecked: still no pane', ' the pane shows it | UNCHECKED: none here');
  assert.match(list(), /\n- \[ \] the pane shows it \| UNCHECKED: none here\n$/);
  assert.equal(list().split('\n').length, 4);
  // Report-only: a done list with an open item never stops the thread being done (its question cleared first).
  ok(['thread', 'shop-demo', 'worker-gggg', '--session', owner, '--waiting', '', '--status', 'done']);
  assert.match(readFileSync(file, 'utf8'), /^status: done$/m);
  // Another session may not write it; a new destination clears it with "".
  assert.match(map(['thread', 'shop-demo', 'worker-gggg', '--session', 'other', '--done', 'x']).stderr, /owned by session/);
  done('', 'a new item');
  assert.equal(list(), '- [ ] a new item\n');
});

test('thread --done leaves an item open when its check counts failures; an honest check with no count ticks', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  // Shapes from real done lists: a count above zero is a failing run; 'failed before, pass after' is the TDD record.
  const cases = {
    'npm test: 3 fail': ' ', 'npm test: 212 pass, 3 fail': ' ', 'npm test: 1 failing, 40 passing': ' ', 'mods 345/4 fail': ' ',
    'eslint: 2 errors': ' ', 'node --test: fail 2, pass 9': ' ', 'failures: 1': ' ', 'unchecked: no pane, though the unit passes': ' ',
    'npm test: 3 tests failed': ' ', 'mocha: passing 40, failing: 2': ' ', 'node --test: pass 12 fail 0': 'x', 'pass: 5 errors 0': 'x',
    'npm test: 212 pass': 'x', 'npm test: 212 pass, 0 fail': 'x', 'node --test: fail 0, pass 9': 'x', 'tsc: errors: 0': 'x',
    'node --test review-log: failed before, 32 pass after': 'x', 'diff read: 6 cards ticked': 'x', 'wc -c: 10040': 'x', 'gh: PR #130': 'x',
  };
  const items = Object.keys(cases).map((check, i) => `item ${i} | ${check}`);
  ok(['thread', 'shop-demo', 'ticks', '--session', 'sess-t', ...items.flatMap((x) => ['--done', x])]);
  const lines = /## Done list\n([\s\S]*)$/.exec(readFileSync(dom('threads', 'ticks.md'), 'utf8'))[1].trim().split('\n');
  assert.deepEqual(lines, Object.entries(cases).map(([check, box], i) => `- [${box}] item ${i} | ${check}`));
});

test('#1454: thread --waiting-was writes nothing when the open questions changed since they were read', () => {
  const { ok, map, data } = setup();
  ok(['init', 'shop-demo']);
  const text = () => readFileSync(join(data, 'domains', 'shop-demo', 'threads', 'bots.md'), 'utf8');
  const write = (...a) => ['thread', 'shop-demo', 'bots', '--session', 'sess-t', ...a];
  ok(write('--waiting', 'a? [1 | 2]', '--waiting', 'b? [1 | 2]'));
  const before = text();
  const r = map(write('--waiting-was', 'a? [1 | 2]', '--waiting', ''));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /waiting_on_owner changed meanwhile.*Nothing was written/);
  assert.equal(text(), before);
  // Alone it guards nothing: refused, never ignored.
  const alone = map(write('--waiting-was', 'a? [1 | 2] ;; b? [1 | 2]', '--next', 'go on'));
  assert.notEqual(alone.status, 0);
  assert.match(alone.stderr, /--waiting-was goes with --waiting/);
  assert.equal(text(), before);
  ok(write('--waiting-was', 'a? [1 | 2] ;; b? [1 | 2]', '--waiting', 'b? [1 | 2]'));
  assert.match(text(), /^waiting_on_owner: b\? \[1 \| 2\]$/m);
});

// #685: an [อนุมัติ] question a worker took out of its thread left no trace, so worker.mjs --pending lost it unrecorded.
test('thread --waiting keeps each [อนุมัติ] question a write takes out in dropped-asks.jsonl, with when it was asked', () => {
  const { ok, map, data } = setup();
  ok(['init', 'shop-demo']);
  const gate = '[อนุมัติ] merge PR #7? [merge | wait]';
  const log = join(data, 'domains', 'shop-demo', 'dropped-asks.jsonl');
  const rows = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  ok(['thread', 'shop-demo', 'bots', '--session', 'sess-t', '--waiting', gate, '--waiting', 'a? [1 | 2]']);
  const asked = /^waiting_stamps: (\S+)/m.exec(readFileSync(join(data, 'domains', 'shop-demo', 'threads', 'bots.md'), 'utf8'))[1];
  // Kept word for word, or only a plain question taken out: nothing logged.
  ok(['thread', 'shop-demo', 'bots', '--session', 'sess-t', '--waiting', gate]);
  assert.deepEqual(rows(), []);
  ok(['thread', 'shop-demo', 'bots', '--session', 'sess-t', '--waiting', '']);
  const [r, more] = rows();
  assert.equal(more, undefined);
  assert.deepEqual({ thread: r.thread, what: r.what, asked: r.asked, session: r.session }, { thread: 'thread:bots', what: gate, asked, session: 'sess-t' });
  assert.ok(Date.parse(r.at) >= Date.parse(asked));
  if (process.platform !== 'win32') assert.equal(statSync(log).mode & 0o777, 0o600, 'made owner-only (the mode applies only when the file is made)');
  // A refused write logs nothing: a plain question still open stops --status done, and the gate stays in the thread.
  writeFileSync(log, '');
  ok(['thread', 'shop-demo', 'bots', '--session', 'sess-t', '--waiting', gate, '--waiting', 'a? [1 | 2]']);
  assert.equal(map(['thread', 'shop-demo', 'bots', '--session', 'sess-t', '--waiting', 'a? [1 | 2]', '--status', 'done']).code, 1);
  assert.deepEqual(rows(), [], 'a refused write logs no drop');
  // Written back as --waiting writes it (a doubled mark an older map.mjs kept): the same question, not dropped.
  const file = join(data, 'domains', 'shop-demo', 'threads', 'bots.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^waiting_on_owner: .*$/m, `waiting_on_owner: [รีวิว] ${gate}`).replace(/^waiting_stamps: .*$/m, 'waiting_stamps: x').replace(/^waiting_at: .*$/m, 'waiting_at: never'));
  ok(['thread', 'shop-demo', 'bots', '--session', 'sess-t', '--waiting', gate]);
  assert.deepEqual(rows(), []);
  // No stamp and no waiting_at to read: asked is null, never the drop's own time.
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^waiting_stamps: .*$/m, 'waiting_stamps: x').replace(/^waiting_at: .*$/m, 'waiting_at: never'));
  ok(['thread', 'shop-demo', 'bots', '--session', 'sess-t', '--waiting', '']);
  assert.equal(rows()[0].asked, null);
  // A stamps line an older map.mjs left (waiting_stamps_at is not waiting_at) belongs to other questions: asked is
  // the thread's waiting_at; with no stamp to read, also waiting_at.
  const at = '2026-01-02T03:04:05.000Z';
  const stale = '2026-01-01T00:00:00.000Z';
  for (const [stamps, tag] of [[stale, '2025-12-31T00:00:00.000Z'], ['x', at]]) {
    writeFileSync(log, '');
    ok(['thread', 'shop-demo', 'bots', '--session', 'sess-t', '--waiting', gate]);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^waiting_stamps: .*$/m, `waiting_stamps: ${stamps}`).replace(/^waiting_at: .*$/m, `waiting_at: ${at}`).replace(/^waiting_stamps_at: .*$/m, `waiting_stamps_at: ${tag}`));
    ok(['thread', 'shop-demo', 'bots', '--session', 'sess-t', '--waiting', '']);
    assert.equal(rows()[0].asked, at, stamps);
  }
});

test('thread --waiting ignores a stamps line an older map.mjs left behind when it rewrote the questions', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  const file = dom('threads', 'bots.md');
  const field = (k) => new RegExp(`^${k}: (.*)$`, 'm').exec(readFileSync(file, 'utf8'))?.[1];
  const [a, b, c, d, e] = ['a? [1 | 2]', 'b? [1 | 2]', 'c? [1 | 2]', 'd? [1 | 2]', 'e? [1 | 2]'];
  ok(['thread', 'shop-demo', 'bots', '--waiting', a, '--waiting', b, '--session', 'sess-t']);
  const first = field('waiting_at');
  assert.equal(field('waiting_stamps_at'), first, 'the stamps say which write they belong to');
  // A map.mjs from before waiting_stamps rewrites the questions: it sets waiting_on_owner and waiting_at only.
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^waiting_on_owner: .*$/m, `waiting_on_owner: ${c} ;; ${d}`).replace(/^waiting_at: .*$/m, 'waiting_at: 2030-01-01T00:00:00.000Z'));
  tick();
  ok(['thread', 'shop-demo', 'bots', '--waiting', c, '--waiting', e, '--session', 'sess-t']);
  const [sc, se] = field('waiting_stamps').split(' ;; ');
  assert.notEqual(sc, first, 'c never takes a, the removed question, its stamp');
  assert.equal(sc, '2030-01-01T00:00:00.000Z', 'c is stamped by the waiting_at the older map.mjs wrote it with');
  assert.equal(se, field('waiting_at'));
  assert.equal(field('waiting_stamps_at'), field('waiting_at'));
  // A thread from a map.mjs that wrote waiting_stamps but not waiting_stamps_at still keeps its stamps.
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^waiting_stamps_at: .*\n/m, '').replace(/^waiting_at: .*$/m, 'waiting_at: 2031-01-01T00:00:00.000Z'));
  tick();
  ok(['thread', 'shop-demo', 'bots', '--waiting', c, '--waiting', e, '--waiting', d, '--session', 'sess-t']);
  assert.deepEqual(field('waiting_stamps').split(' ;; ').slice(0, 2), [sc, se], 'kept questions keep their stamps');
  ok(['thread', 'shop-demo', 'bots', '--waiting', '', '--session', 'sess-t']);
  assert.equal(field('waiting_stamps'), 'null');
});

test('thread keeps every repeated --decision/--blocker/--note/--park/--waiting in order, and refuses a repeated one-value flag', () => {
  const { ok, map, dom } = setup();
  ok(['init', 'shop-demo']);
  const file = dom('threads', 'refund-flow.md');
  ok(['thread', 'shop-demo', 'refund-flow', '--session', 'sess-t', '--decision', 'd one', '--decision', 'd two', '--decision', 'd three', '--blocker', 'b one', '--blocker', 'b two', '--note', 'n one', '--note', 'n two', '--park', 'p one', '--park', 'p two', '--waiting', 'q1? [a | b]', '--waiting', 'q2? [c | d]']);
  let t = readFileSync(file, 'utf8');
  assert.match(t, /## Decisions\n- \d{4}-\d\d-\d\d: d one\n- \d{4}-\d\d-\d\d: d two\n- \d{4}-\d\d-\d\d: d three\n/);
  assert.match(t, /## Blockers\n- b one\n- b two\n/);
  assert.match(t, /## Notes\n- [\d-]+ [\d:]+ sess-t: n one\n- [\d-]+ [\d:]+ sess-t: n two\n/);
  assert.match(t, /## Parked\n- p one\n- p two\n/);
  assert.match(t, /^waiting_on_owner: q1\? \[a \| b\] ;; q2\? \[c \| d\]$/m);
  // A later write appends decisions after the earlier ones; blockers are replaced as a whole.
  ok(['thread', 'shop-demo', 'refund-flow', '--session', 'sess-t', '--decision', 'd four', '--decision', 'd five', '--blocker', 'none']);
  t = readFileSync(file, 'utf8');
  assert.match(t, /: d three\n- \d{4}-\d\d-\d\d: d four\n- \d{4}-\d\d-\d\d: d five\n/);
  assert.match(t, /## Blockers\n- none\n/);
  // A one-value flag given twice is refused in one line, and nothing is written.
  for (const flag of ['--next', '--destination', '--status', '--check']) {
    const value = flag === '--status' ? 'done' : 'x';
    const res = map(['thread', 'shop-demo', 'refund-flow', '--session', 'sess-t', flag, value, '--decision', 'not kept', flag, value]);
    assert.equal(res.code, 1);
    assert.equal(res.stderr.trim().split('\n').length, 1);
    assert.match(res.stderr, new RegExp(`${flag} was given more than once`));
    assert.equal(readFileSync(file, 'utf8'), t);
  }
  // The refusal covers every command, not only thread.
  assert.match(map(['propose', 'shop-demo', '--session', 'a', '--session', 'b'], '[]').stderr, /^map: --session was given more than once/);
  // A repeated switch is no lost value; an unknown flag or a flag with no value is refused in one line.
  // (answer takes --yes; domains takes no option since #360, so it refuses --yes.)
  assert.equal(map(['answer', 'shop-demo', '--yes', '--yes']).code, 0);
  for (const args of [['domains', '--bogus'], ['thread', 'shop-demo', 'refund-flow', '--decision']]) {
    const res = map(args);
    assert.equal(res.code, 1);
    assert.match(res.stderr, /^map: .+\n$/);
  }
});

test('overview, show and search read the domain', () => {
  const { ok } = setup();
  ok(['init', 'shop-demo']);
  ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'fact', node: 'table:orders', text: 'status never goes back to pending' }, { kind: 'link', node: 'service:payment', to: 'table:orders', type: 'writes', text: 'x' }]));
  ok(['answer', 'shop-demo', '--yes', `${today()}-1`, `${today()}-2`]);
  ok(['thread', 'shop-demo', 'refund-flow', '--destination', 'one-click refunds', '--next', 'button']);
  const ov = ok(['overview', 'shop-demo']);
  assert.match(ov, /table:orders/);
  assert.match(ov, /refund-flow/);
  assert.ok(ov.length <= 4000);
  assert.match(ok(['show', 'shop-demo', 'table:orders']), /status never goes back/);
  assert.match(ok(['search', 'shop-demo', 'PENDING']), /table:orders: .*pending/);
});

// #1268: a scan node as the retired code scan wrote it.
const scanNode = (id, { links = '', facts = '', aliases = '[]', stale = '' } = {}) => `---\nid: ${id}\ntype: module\ndomain: shop-demo\naliases: ${aliases}\nsource: scan@abc1234\nlinks:${links || ' []'}\n${stale}---\n# ${id.split(':')[1]}\n\n## Facts\n${facts}`;
const SCAN_TO = '\n  - {to: module:db, type: imports, source: scan@abc1234}';

test('a fact past its end date and a code-scan link are never shown as current (#1268)', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  mkdirSync(dom('nodes'));
  writeFileSync(dom('nodes', 'module-api.md'), scanNode('module:api', { links: `${SCAN_TO}\n  - {to: module:x, type: uses, source: scan@abc1234, stale: 2026-11-01}\n  - {to: a:b, type: uses, source: chat}`, facts: `- [2026-01-01 → 2026-01-31] promo old\n- [2026-01-01 → ${today()}] promo last day\n- [2026-01-01 → ] promo open\n- [2026-01-01 → 2026-01-31] ~~promo struck~~\n` }));
  for (const out of [ok(['show', 'shop-demo', 'module:api']), ok(['search', 'shop-demo', 'promo'])]) {
    assert.match(out, /promo old \[expired\]$/m);
    assert.equal(out.match(/\[expired\]/g).length, 1, 'its last day, an open end and a struck fact are not marked');
  }
  const show = ok(['show', 'shop-demo', 'module:api']);
  assert.equal(show.match(/scan@abc1234.*\} \[stale\]$/gm).length, 2);
  assert.match(show, /source: chat\}$/m);
  assert.match(ok(['search', 'shop-demo', 'module:db']), /\[stale\]$/m);
  writeFileSync(dom('nodes', 'module-bare.md'), scanNode('module:bare', { links: SCAN_TO }));
  assert.match(ok(['overview', 'shop-demo']), /facts first\)\n- module:api: 1 links, 2 facts\. \n- module:bare: 0 links, 0 facts/);
});

test('a scan node reads [stale] in search and overview, and text that quotes a scan link is no link (#1268)', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  mkdirSync(dom('nodes'));
  writeFileSync(dom('nodes', 'module-gone.md'), scanNode('module:gone', { stale: 'stale: 2026-11-01\n' }));
  writeFileSync(dom('nodes', 'module-db.md'), scanNode('module:db', { links: '\n  - {to: a:b, type: t, source: note scan@abc1234}' }) + 'Notes: a link {to: x:y, type: t, source: scan@abc1234, stale: 2026-01-01} is only text.\n');
  assert.match(ok(['search', 'shop-demo', '# gone']), /^module:gone \[stale\]: # gone$/m);
  assert.match(ok(['overview', 'shop-demo']), /^- module:db: 1 links, 0 facts.*\n- module:gone \[stale\]: 0 links, 0 facts/m);
  for (const out of [ok(['show', 'shop-demo', 'module:db']), ok(['search', 'shop-demo', 'only text']), ok(['search', 'shop-demo', 'a:b'])]) assert.doesNotMatch(out, /\[stale\]/);
});

test('overview lists the nodes with the most facts first, then the most links', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  mkdirSync(dom('nodes'));
  const hand = (n) => Array.from({ length: n }, (_, i) => `\n  - {to: a:b${i}, type: uses, source: chat}`).join('');
  const fact = '- [2026-01-01 → ] f\n';
  for (const [n, links, facts] of [['a', 0, 0], ['b', 3, 0], ['c', 0, 1], ['d', 1, 1], ['e', 0, 2]]) writeFileSync(dom('nodes', `module-${n}.md`), scanNode(`module:${n}`, { links: hand(links), facts: fact.repeat(facts) }));
  assert.deepEqual([...ok(['overview', 'shop-demo']).matchAll(/^- module:(\w): /gm)].map((m) => m[1]), ['e', 'd', 'c', 'b', 'a']);
});

// A home with a `trash` that moves into its .Trash (or fails), and prune run in it.
function pruning() {
  const s = setup();
  const bin = join(s.home, 'bin');
  mkdirSync(bin);
  mkdirSync(join(s.home, '.Trash'));
  const trash = (script) => writeFileSync(join(bin, 'trash'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  trash('mv "$1" "$HOME/.Trash/"');
  writeFileSync(join(bin, 'gio'), '#!/bin/sh\nexit 1\n', { mode: 0o755 }); // never the machine's own
  const PATH = `${bin}${delimiter}${process.env.PATH}`;
  return { ...s, trash, PATH, prune: (...args) => s.map(['prune', ...args], '', { PATH, ONSCOPE_LOCK_WAIT_MS: '100' }) };
}
const leftovers = (data) => readdirSync(data).filter((n) => n.startsWith('onscope-scan-nodes-'));

test('prune --yes skips and names a locked node, and the others reach the Trash', () => {
  const { home, data, map, dom, prune } = pruning();
  map(['init', 'shop-demo']);
  mkdirSync(dom('nodes'));
  for (const n of ['a', 'b', 'c', 'd', 'e']) writeFileSync(dom('nodes', `module-${n}.md`), scanNode(`module:${n}`));
  writeFileSync(dom('nodes', 'module-c.md.lock'), `${process.pid} held`);
  const res = prune('--yes');
  assert.equal(res.code, 1);
  assert.match(res.stdout, /^4 node\(s\) moved to the Trash/m);
  assert.match(res.stderr, /1 .*skipped.*module-c.*locked/s);
  assert.deepEqual(leftovers(data), []);
  const [folder] = readdirSync(join(home, '.Trash'));
  assert.deepEqual(readdirSync(join(home, '.Trash', folder, 'domains', 'shop-demo', 'nodes')), ['a', 'b', 'd', 'e'].map((n) => `module-${n}.md`));
  rmSync(dom('nodes', 'module-c.md.lock'));
  assert.equal(prune('--yes').code, 0);
  assert.deepEqual(readdirSync(dom('nodes')), []);
});

test('prune names a folder the Trash did not take, now and at the next dry run, and --yes tries it again', () => {
  const { home, data, map, dom, prune, trash } = pruning();
  map(['init', 'shop-demo']);
  mkdirSync(dom('nodes'));
  writeFileSync(dom('nodes', 'module-a.md'), scanNode('module:a'));
  trash('exit 1');
  rmSync(join(home, '.Trash'), { recursive: true }); // the fallback has nowhere to move it either
  const res = prune('--yes');
  assert.equal(res.code, 1);
  const [left] = leftovers(data);
  assert.ok(left && res.stderr.includes(join(data, left)), res.stderr);
  const dry = prune();
  assert.equal(dry.code, 0, dry.stderr);
  assert.ok(dry.stdout.includes(join(data, left)), dry.stdout);
  assert.deepEqual(leftovers(data), [left], 'a dry run moves nothing');
  mkdirSync(join(home, '.Trash'));
  trash('mv "$1" "$HOME/.Trash/"');
  assert.equal(prune('--yes').code, 0);
  assert.deepEqual(leftovers(data), []);
  assert.deepEqual(readdirSync(join(home, '.Trash')), [left]);
});

test('prune --yes keeps a node someone wrote to after it was counted', async () => {
  const { env, map, dom, PATH } = pruning();
  map(['init', 'shop-demo']);
  mkdirSync(dom('nodes'));
  const file = dom('nodes', 'module-a.md');
  writeFileSync(file, scanNode('module:a'));
  writeFileSync(`${file}.lock`, `${process.pid} held`);
  const child = spawn(process.execPath, [MAP, 'prune', '--yes'], { env: { PATH, ...env, ONSCOPE_LOCK_WAIT_MS: '60000' } });
  const ended = new Promise((done) => child.on('close', done));
  let out = '';
  await new Promise((counted, gone) => {
    child.stdout.on('data', (b) => { out += b; if (out.includes('hold only what')) counted(); });
    child.on('close', () => gone(new Error(`ended before it counted: ${out}`)));
  });
  const text = scanNode('module:a', { facts: '- [2026-01-01 → ] saved meanwhile\n' });
  writeFileSync(file, text);
  rmSync(`${file}.lock`);
  assert.equal(await ended, 0);
  assert.equal(readFileSync(file, 'utf8'), text);
  assert.match(out, /^0 node\(s\) moved/m);
});

test('prune names the nodes only the code scan wrote, and moves them to the Trash with --yes alone (#1268)', () => {
  const { home, data, map, dom, prune } = pruning();
  map(['init', 'shop-demo']);
  assert.match(prune('--yes').stdout, /^0 node\(s\)/);
  mkdirSync(dom('nodes'));
  mkdirSync(join(data, 'scan'));
  writeFileSync(join(data, 'scan', 'shop-demo.json'), '{}');
  const keep = {
    fact: scanNode('module:fact', { facts: '- [2026-01-01 → ] a fact\n' }),
    struck: scanNode('module:struck', { facts: '- [2026-01-01 → 2026-01-31] ~~a fact~~\n' }),
    handlink: scanNode('module:handlink', { links: `${SCAN_TO}\n  - {to: a:b, type: uses, source: chat}` }),
    alias: scanNode('module:alias', { aliases: '[ร้าน]' }),
    prose: scanNode('module:prose').replace('## Facts', 'One line by hand.\n\n## Facts'),
    open: scanNode('module:open').replace('\n---\n', '\n'),
    hand: scanNode('module:hand').replace('source: scan@abc1234\n', ''),
    heading: scanNode('module:heading').replace('# heading', '# The orders desk'),
    type: scanNode('module:type').replace('type: module', 'type: shop'),
    source: scanNode('module:source').replace('scan@abc1234', 'scan@abc1234 and the owner'),
    linksource: scanNode('module:linksource', { links: '\n  - {to: a:b, type: uses, source: scan@the shop desk}' }),
  };
  for (const [n, text] of Object.entries(keep)) writeFileSync(dom('nodes', `module-${n}.md`), text);
  writeFileSync(dom('nodes', 'module-bare.md'), scanNode('module:bare'));
  writeFileSync(dom('nodes', 'module-gone.md'), scanNode('module:gone', { links: SCAN_TO, stale: 'stale: 2026-11-01\n' }));
  const all = readdirSync(dom('nodes'));
  const dry = prune();
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stdout, /^shop-demo: 2 of 13 nodes: module-bare, module-gone\n2 node\(s\).*\nNothing was moved\./);
  assert.deepEqual(readdirSync(dom('nodes')), all, 'nothing moves without --yes');
  assert.ok(existsSync(join(data, 'scan')));
  const res = prune('--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(readdirSync(dom('nodes')), Object.keys(keep).map((n) => `module-${n}.md`).sort());
  for (const [n, text] of Object.entries(keep)) assert.equal(readFileSync(dom('nodes', `module-${n}.md`), 'utf8'), text);
  const [folder] = readdirSync(join(home, '.Trash'));
  assert.deepEqual(readdirSync(join(home, '.Trash', folder, 'domains', 'shop-demo', 'nodes')), ['module-bare.md', 'module-gone.md']);
  assert.ok(existsSync(join(home, '.Trash', folder, 'scan', 'shop-demo.json')) && !existsSync(join(data, 'scan')));
});

test('answering a link proposal refuses a type or source that could split the link or pass for the code scan\'s', () => {
  const { ok, map, dom } = setup();
  ok(['init', 'shop-demo']);
  for (const bad of [{ type: 'x, source: owner}', source: 'chat' }, { type: 'uses', source: 'scan@abc1234' }]) {
    const id = /^(\S+): link/m.exec(ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'link', node: 'table:a', to: 'table:b', text: 't', ...bad }])))[1];
    assert.equal(map(['answer', 'shop-demo', id, '--yes']).code, 1);
    assert.equal(existsSync(dom('nodes', 'table-a.md')), false, 'nothing written');
    ok(['answer', 'shop-demo', id, '--no']);
  }
});

test('show reads a thread by its thread:<name> id, and a missing one names the path it looked for (#1149)', () => {
  const { ok, map } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'refund-flow', '--destination', 'one-click refunds', '--next', 'button']);
  assert.match(ok(['show', 'shop-demo', 'thread:refund-flow']), /one-click refunds/);
  const res = map(['show', 'shop-demo', 'thread:nope'], '[]');
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /no thread thread:nope: looked for .*threads[\\/]nope\.md/);
});

test('overview lists the expiring facts of its own domain only', () => {
  const { ok } = setup();
  const now = new Date();
  const soon = today(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3));
  for (const d of ['shop-demo', 'other']) {
    ok(['init', d]);
    ok(['propose', d], JSON.stringify([{ kind: 'fact', node: 'table:orders', text: `${d} promo ends`, until: soon, source: 'chat' }]));
    ok(['answer', d, '--yes', `${today()}-1`]);
  }
  const ov = ok(['overview', 'shop-demo']);
  assert.match(ov, new RegExp(`## Expiring within 7 days\\n- table:orders: shop-demo promo ends \\(ends ${soon}\\)\\n## Inbox`));
  assert.doesNotMatch(ov, /other promo/);
});

test('park: without rodu, ideas go to .onscope/parked.md in the repo', () => {
  const { home, ok, map } = setup();
  const repo = join(home, 'repo');
  gitInit(repo);
  mkdirSync(join(repo, 'src'));
  ok(['park', 'add a dark mode toggle', '--from', 'checkout shows the total', '--cwd', join(repo, 'src')]);
  ok(['park', 'second idea', '--cwd', repo]);
  assert.equal(readFileSync(join(repo, '.onscope', 'parked.md'), 'utf8'), `- [ ] ${today()} add a dark mode toggle (from: checkout shows the total)\n- [ ] ${today()} second idea\n`);

  const nogit = join(home, 'notes');
  mkdirSync(nogit);
  assert.notEqual(map(['park', 'idea', '--cwd', nogit]).code, 0, 'no repo and no domain: refused');
  ok(['init', 'shop-demo']);
  ok(['park', 'reels series', '--cwd', nogit, '--domain', 'shop-demo', '--thread', 'promo']);
  const data = join(home, 'config', 'onscope');
  assert.equal(readFileSync(join(data, 'domains', 'shop-demo', 'parked.md'), 'utf8'), `- [ ] ${today()} reels series\n`);
  assert.match(readFileSync(join(data, 'domains', 'shop-demo', 'threads', 'promo.md'), 'utf8'), /## Parked\n- reels series \(card: parked\.md\)\n/);
});

test('park: an explicit --domain wins over the repo, a git worktree and rodu (#480)', () => {
  const { home, env, ok, dom } = setup();
  const repo = join(home, 'repo');
  gitInit(repo);
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: repo, env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null' } });
  git('commit', '-q', '--allow-empty', '-m', 'init');
  const wt = join(home, 'wt');
  git('worktree', 'add', '-q', wt);
  ok(['init', 'shop-demo']);
  let out = ok(['park', 'worktree idea', '--cwd', wt, '--domain', 'shop-demo', '--thread', 'promo', '--session', 'sess-p']);
  ok(['park', 'repo idea', '--cwd', repo, '--domain', 'shop-demo']);
  assert.match(out, new RegExp(`parked in ${dom('parked.md').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.equal(existsSync(join(wt, '.onscope')), false, 'nothing in the worktree');
  assert.equal(existsSync(join(repo, '.onscope')), false, 'nothing in the repo');
  assert.match(readFileSync(dom('threads', 'promo.md'), 'utf8'), /## Parked\n- worktree idea \(card: parked\.md\)\n/);
  // rodu set up here: an explicit --domain still writes the domain's file and does not send the card to rodu.
  mkdirSync(join(repo, '.rodu'));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'rodu'), '#!/bin/sh\n');
  chmodSync(join(bin, 'rodu'), 0o755);
  const res = run(MAP, { args: ['park', 'rodu idea', '--cwd', repo, '--domain', 'shop-demo'], env: { ...env, PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(res.code, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /rodu add/);
  assert.equal(readFileSync(dom('parked.md'), 'utf8'), `- [ ] ${today()} worktree idea\n- [ ] ${today()} repo idea\n- [ ] ${today()} rodu idea\n`);
  // Without --domain the order stays: the worktree's own .onscope/parked.md.
  ok(['park', 'local idea', '--cwd', wt]);
  assert.equal(readFileSync(join(wt, '.onscope', 'parked.md'), 'utf8'), `- [ ] ${today()} local idea\n`);
});

test('park: with a rodu workspace and rodu on PATH, nothing is written and rodu is named', () => {
  const { home, env } = setup();
  const repo = join(home, 'repo');
  gitInit(repo);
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

test('raw fields cannot inject frontmatter or skip the filter: kind, nodes, node ids (review MEDIUM)', () => {
  const { map, ok, dom } = setup();
  const bad = map(['init', 'shop-demo', '--kind', 'tech\nfolders:\n  - /']);
  assert.notEqual(bad.code, 0);
  assert.match(bad.stderr, /bad --kind/);
  ok(['init', 'shop-demo', '--kind', 'non-tech']);
  assert.match(readFileSync(dom('domain.md'), 'utf8'), /^kind: non-tech$/m);
  const nodes = map(['thread', 'shop-demo', 't', '--nodes', 'table:orders,x\nstatus: done']);
  assert.notEqual(nodes.code, 0);
  assert.match(nodes.stderr, /bad node id/);
  const key = 'sk-' + 'a'.repeat(30);
  const prop = map(['propose', 'shop-demo'], JSON.stringify([{ kind: 'fact', node: `cfg:${key}`, text: 'a fact' }]));
  assert.notEqual(prop.code, 0);
  assert.match(prop.stderr, /bad node id/);
  const link = map(['propose', 'shop-demo'], JSON.stringify([{ kind: 'link', node: 'table:orders', to: 'cfg:x\nid: evil', text: 'l' }]));
  assert.notEqual(link.code, 0);
  assert.equal(existsSync(dom('inbox.md')), false);
  ok(['thread', 'shop-demo', 't', '--nodes', 'table:orders, service:payment']);
  assert.match(readFileSync(dom('threads', 't.md'), 'utf8'), /^nodes: \[table:orders, service:payment\]$/m);
});

test('a thread has one owner session; others may only add notes unless they --take it (review MEDIUM)', () => {
  const { map, ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'refund-flow', '--session', 'master', '--destination', 'one-click refunds', '--next', 'button']);
  const file = dom('threads', 'refund-flow.md');
  assert.match(readFileSync(file, 'utf8'), /^owner: master$/m);
  const before = readFileSync(file, 'utf8');
  for (const args of [['--next', 'other'], ['--destination', 'x'], ['--status', 'done'], []]) {
    const res = map(['thread', 'shop-demo', 'refund-flow', '--session', 'worker', ...args]);
    assert.notEqual(res.code, 0, args.join(' '));
    assert.match(res.stderr, /owned by session master/);
  }
  assert.equal(readFileSync(file, 'utf8'), before);
  ok(['thread', 'shop-demo', 'refund-flow', '--session', 'worker', '--note', 'tests pass on my side']);
  let t = readFileSync(file, 'utf8');
  assert.match(t, /## Notes\n- \d{4}-\d\d-\d\d \d\d:\d\d worker: tests pass on my side\n/);
  assert.match(t, /^owner: master$/m);
  assert.match(t, /## Next\n- button\n/);
  ok(['thread', 'shop-demo', 'refund-flow', '--session', 'worker', '--take', '--next', 'wire it']);
  t = readFileSync(file, 'utf8');
  assert.match(t, /^owner: worker$/m);
  assert.match(t, /## Next\n- wire it\n/);
  assert.match(t, /## Decisions\n- \d{4}-\d\d-\d\d \d\d:\d\d: worker took the thread over from master\n/);
  ok(['thread', 'shop-demo', 'refund-flow', '--session', 'worker', '--next', 'done soon']);
});

// --take leaves a thread whose owner still holds it (2026-11-06: a worker took the master's umbrella thread and
// overwrote its destination). Real session files and registry (tests/fixtures/real, Claude Code 2.1.319): every
// field as written, but the pid, which must run (a sleep) or have ended (a node that exited).
test('--take refuses a live owner (the master, a registered bg worker), takes from an ended one and back from a rethreaded worker', async () => {
  const [{ default: master }, { default: bg }, { default: workers }] = await Promise.all(
    ['session-interactive', 'session-bg', 'workers'].map((f) => import(`./fixtures/real/${f}.ts`)),
  );
  const { map, ok, dom, env } = setup();
  const cfg = env.CLAUDE_CONFIG_DIR;
  const sessions = join(cfg, 'sessions');
  const kids = [];
  // A live session file carries its process's own start, as Claude Code writes it; a sample's fixed one reads as a reused pid.
  const startOf = (pid) => execFileSync('ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8', env: { PATH: '/bin:/usr/bin', TZ: 'UTC', LC_ALL: 'C' } }).trim();
  const live = (s) => {
    const kid = spawn('sleep', ['30'], { stdio: 'ignore' });
    kids.push(kid);
    writeFileSync(join(sessions, `${kid.pid}.json`), JSON.stringify({ ...s, pid: kid.pid, procStart: startOf(kid.pid) }));
  };
  const ended = (s) => {
    const pid = Number(execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }));
    writeFileSync(join(sessions, `${pid}.json`), JSON.stringify({ ...s, pid }));
  };
  const noSessions = () => {
    rmSync(sessions, { recursive: true, force: true });
    mkdirSync(sessions, { recursive: true });
  };
  const registry = (list) => writeFileSync(join(cfg, 'onscope', 'workers.json'), JSON.stringify({ ...workers, workers: list }));
  const worker = workers.workers.find((w) => w.session === bg.sessionId);
  assert.ok(worker && worker.master === master.sessionId && worker.thread !== 'thread:umbrella', 'the real registry: the bg session is a worker of the master, on its own thread');
  const file = dom('threads', 'umbrella.md');
  const refused = (session, why) => {
    const before = readFileSync(file, 'utf8');
    const res = map(['thread', 'shop-demo', 'umbrella', '--session', session, '--take', '--destination', 'mine now']);
    assert.notEqual(res.code, 0, why);
    assert.equal(res.stderr.trim().split('\n').length, 1, `one line: ${res.stderr}`);
    assert.match(res.stderr, /add a --note, or start on your own thread/);
    assert.equal(readFileSync(file, 'utf8'), before, `${why}: nothing written`);
    return res.stderr;
  };
  try {
    ok(['init', 'shop-demo']);
    noSessions();
    registry(workers.workers);
    ok(['thread', 'shop-demo', 'umbrella', '--session', master.sessionId, '--destination', 'the master umbrella']);

    // The master runs: a worker's --take is refused, naming it; a plain write's refusal no longer offers --take.
    live(master);
    assert.match(refused(bg.sessionId, 'live master'), new RegExp(`held by session ${master.name} \\(${master.sessionId}\\), which is still running`));
    const plain = map(['thread', 'shop-demo', 'umbrella', '--session', bg.sessionId, '--next', 'x']);
    assert.notEqual(plain.code, 0);
    assert.doesNotMatch(plain.stderr, /--take/);
    assert.match(plain.stderr, /owned by session .*; add a --note, or start on your own thread/);

    // The master has ended: --take works as before.
    noSessions();
    ended(master);
    writeFileSync(join(sessions, '0.json'), JSON.stringify({ ...master, pid: 0 })); // pid 0 is no process (kill(0) signals the group)
    // #736: with its owner gone, a plain write's refusal names --take, the path that closes the thread; nothing is written.
    const before = readFileSync(file, 'utf8');
    const gone = map(['thread', 'shop-demo', 'umbrella', '--session', bg.sessionId, '--waiting', '', '--status', 'done']);
    assert.notEqual(gone.code, 0);
    assert.match(gone.stderr, /owned by session .*; add a --note, or start on your own thread \(map\.mjs thread shop-demo <new-name>\); nothing holds it any more \(its session ended or its workers moved on\), so run it again with --take to take the thread over and write it$/m);
    assert.equal(readFileSync(file, 'utf8'), before);
    ok(['thread', 'shop-demo', 'umbrella', '--session', bg.sessionId, '--take', '--destination', 'the worker took it']);
    assert.match(readFileSync(file, 'utf8'), new RegExp(`^owner: ${bg.sessionId}$`, 'm'));

    // The master takes it back while that worker runs: the registry has moved the worker to its own thread (--rethread).
    live(bg);
    // Only its master: any other session finds the running worker holding the thread it owns.
    assert.match(refused('a000000a-0000-4000-8000-000000000010', 'not its master'), new RegExp(`held by session ${bg.name} \\(${bg.sessionId}\\), which is still running`));
    ok(['thread', 'shop-demo', 'umbrella', '--session', master.sessionId, '--take', '--destination', 'the master umbrella again']);
    assert.match(readFileSync(file, 'utf8'), new RegExp(`^owner: ${master.sessionId}$`, 'm'));

    // A background worker the registry puts on the thread holds it while it runs, and while stopped between answers.
    registry(workers.workers.map((w) => (w === worker ? { ...w, thread: 'thread:umbrella' } : w)));
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^owner: .*$/m, `owner: ${bg.sessionId}`));
    assert.match(refused(master.sessionId, 'live bg worker on the thread'), new RegExp(`background worker ${worker.name} \\(session ${bg.sessionId}\\)`));
    noSessions();
    assert.match(refused(master.sessionId, 'stopped bg worker on the thread'), new RegExp(`background worker ${worker.name}`));
    // It holds it though the map's owner is another session, one that has ended (as worker.mjs holderOf reads it).
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^owner: .*$/m, 'owner: gone-sid'));
    assert.match(refused(master.sessionId, 'bg worker on the thread, not its map owner'), new RegExp(`background worker ${worker.name}`));

    // Master review 5: an adopted worker with no live session read as "still running"; it is registered there, and
    // the master's --end or --bind --adopt frees or rebinds it. While its session runs, it is still running.
    registry([{ ...worker, kind: 'adopted', thread: 'thread:umbrella' }]);
    noSessions();
    assert.match(refused(master.sessionId, 'adopted worker, its session gone'), new RegExp(`adopted worker ${worker.name} \\(session ${bg.sessionId}\\), which is registered on it with no live session: the master's worker\\.mjs --end ${worker.name} frees it, or --bind ${worker.name} --adopt <its new session id> rebinds it`));
    // Master review 6: its own session after /clear (a new id, in its worktree) is told the bind that lets it write.
    const own = join(env.HOME, 'tree');
    mkdirSync(own, { recursive: true });
    registry([{ ...worker, kind: 'adopted', thread: 'thread:umbrella', worktree: own }]);
    const NEW = 'a000000a-0000-4000-8000-0000000000c1';
    live({ ...bg, sessionId: NEW, kind: 'interactive', cwd: join(own, 'sub') });
    mkdirSync(join(own, 'sub'), { recursive: true });
    assert.match(refused(NEW, 'adopted worker after /clear'), new RegExp(`adopted worker ${worker.name}, registered under session ${bg.sessionId}, which is gone; this session runs in its worktree under a new id, likely it after /clear: the master binds it with worker\\.mjs --bind ${worker.name} --adopt ${NEW}`));
    // Another session outside the worktree gets the plain line.
    assert.match(refused(master.sessionId, 'adopted worker, another taker'), /registered on it with no live session/);
    noSessions();
    registry([{ ...worker, kind: 'adopted', thread: 'thread:umbrella' }]);
    live({ ...bg, kind: 'interactive' });
    assert.match(refused(master.sessionId, 'adopted worker, its session open'), new RegExp(`worker ${worker.name} \\(session ${bg.sessionId}\\), which is still running`));
    noSessions();

    // As worker.mjs holderOf reads it (one lib): a worker whose start is under way (no session yet, its start's pid
    // alive) holds it; once that start has ended and no job of it runs, it holds nothing (2026-11-06, review of #62).
    const unbound = { ...worker, session: null, thread: 'thread:umbrella', started: new Date().toISOString(), starter: process.pid };
    registry([unbound]);
    assert.match(refused(master.sessionId, 'unbound worker on the thread'), new RegExp(`worker ${worker.name}, whose session is not bound yet while its start or its job runs`));
    const endedPid = Number(execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }));
    registry([{ ...unbound, starter: endedPid }]);
    ok(['thread', 'shop-demo', 'umbrella', '--session', master.sessionId, '--take', '--next', 'start over, no job: taken']);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^owner: .*$/m, 'owner: gone-sid'));
    // Its job runs unbound (a background session of its name started since): it holds the thread against others, and
    // that job itself is the taker's own entry.
    const job = 'a00000bb-0000-4000-8000-0000000000bb';
    live({ ...bg, sessionId: job, name: worker.name, startedAt: Date.now() });
    assert.match(refused(master.sessionId, 'unbound worker whose job runs'), new RegExp(`worker ${worker.name}, whose session is not bound yet`));
    ok(['thread', 'shop-demo', 'umbrella', '--session', job, '--take', '--next', 'its own job takes it']);
    noSessions();
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^owner: .*$/m, 'owner: gone-sid'));
    // A session opened by hand in a worker's worktree is not that worker: an ended non-bg worker holds nothing for it,
    // and it is not the taker's own entry, so a live bg worker still holds the thread against it.
    const tree = join(cfg, 'tree');
    mkdirSync(tree);
    const hand = 'a00000aa-0000-4000-8000-0000000000aa';
    live({ ...master, sessionId: hand, name: 'by-hand', cwd: tree });
    registry([{ ...worker, kind: 'interactive', worktree: tree, thread: 'thread:umbrella' }]);
    ok(['thread', 'shop-demo', 'umbrella', '--session', master.sessionId, '--take', '--next', 'its session ended: taken']);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^owner: .*$/m, 'owner: gone-sid'));
    registry([{ ...worker, worktree: tree, thread: 'thread:umbrella' }]);
    assert.match(refused(hand, 'hand session in a live bg worker\'s worktree'), new RegExp(`background worker ${worker.name} \\(session ${bg.sessionId}\\)`));
    // That bg worker itself, running under a new session id while workers.json keeps the old one (master review of
    // a42a3ca): a live bg session of its name started since `started` is its own entry, so it writes its own thread.
    const renewed = 'a00000cc-0000-4000-8000-0000000000cc';
    live({ ...bg, sessionId: renewed, name: worker.name, cwd: tree, startedAt: Date.now() });
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^owner: .*$/m, `owner: ${bg.sessionId}`));
    ok(['thread', 'shop-demo', 'umbrella', '--session', renewed, '--note', 'a note from its new id']);
    ok(['thread', 'shop-demo', 'umbrella', '--session', renewed, '--take', '--next', 'its new id takes its own thread']);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^owner: .*$/m, 'owner: gone-sid'));
    // Still not a hand-opened interactive session of the same name.
    assert.match(refused(hand, 'hand session, even with a live renewed worker'), new RegExp(`background worker ${worker.name}`));
    noSessions();

    // A live owner the registry does not know (not a worker, not the master) holds it too.
    registry([]);
    live({ ...master, sessionId: 'a0000009-0000-4000-8000-000000000009', name: 'some-session' });
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^owner: .*$/m, 'owner: a0000009-0000-4000-8000-000000000009'));
    assert.match(refused(master.sessionId, 'live unregistered session'), /held by session some-session/);
  } finally {
    for (const kid of kids) kid.kill();
  }
});

test('answer --yes checks every item before writing any, so a failure leaves no half-saved facts (review LOW)', () => {
  const { ok, map, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'fact', node: 'table:orders', text: 'good fact' }, { kind: 'invalidate', node: 'table:orders', text: 'no such fact' }]));
  const res = map(['answer', 'shop-demo', '--yes', `${today()}-1`, `${today()}-2`]);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /no current fact/);
  assert.equal(existsSync(dom('nodes', 'table-orders.md')), false, 'nothing written');
  assert.match(readFileSync(dom('inbox.md'), 'utf8'), /good fact[\s\S]*no such fact/, 'both stay in the inbox');
});

test('invalidate needs a unique match (review LOW)', () => {
  const { ok, map, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'fact', node: 'table:orders', text: 'refunds only within 7 days' }, { kind: 'fact', node: 'table:orders', text: 'refunds done by hand' }]));
  ok(['answer', 'shop-demo', '--yes', `${today()}-1`, `${today()}-2`]);
  ok(['propose', 'shop-demo'], JSON.stringify([{ kind: 'invalidate', node: 'table:orders', text: 'refund' }]));
  const res = map(['answer', 'shop-demo', '--yes', `${today()}-3`]);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /2 current facts/);
  assert.doesNotMatch(readFileSync(dom('nodes', 'table-orders.md'), 'utf8'), /~~/);
});

test('park --thread without --domain is refused before anything is written (review LOW)', () => {
  const { home, map } = setup();
  const repo = join(home, 'repo');
  gitInit(repo);
  const res = map(['park', 'an idea', '--cwd', repo, '--thread', 'promo']);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /--domain/);
  assert.equal(existsSync(join(repo, '.onscope')), false);
});

test('park with an extra positional (the domain before the idea) is refused, and nothing is written (2026-11-17)', () => {
  const { home, map, ok } = setup();
  const repo = join(home, 'repo');
  gitInit(repo);
  ok(['init', 'shop-demo']);
  // 'park onscope "<text>"' saved the domain as the idea and dropped the text, leaving empty cards.
  const res = map(['park', 'shop-demo', 'the real idea', '--cwd', repo]);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /usage: map\.mjs park "<idea>"/);
  assert.match(res.stderr, /--domain/);
  assert.equal(existsSync(join(repo, '.onscope')), false);
});

test('every command that takes positionals refuses extra ones with its usage line, and writes nothing', () => {
  const { home, data, map, ok } = setup();
  ok(['init', 'shop-demo']);
  const before = execFileSync('find', [data], { encoding: 'utf8' });
  const table = [
    [['domains', 'extra'], /usage: map\.mjs domains$/m],
    [['init', 'shop-demo', 'extra'], /usage: map\.mjs init <domain>/],
    [['unbind', 'shop-demo', 'extra', '--folder', home], /usage: map\.mjs unbind <domain> --folder/],
    [['bind', 'shop-demo', 'extra', '--session', 's1'], /usage: map\.mjs bind <domain> --session/],
    [['overview', 'shop-demo', 'extra'], /usage: map\.mjs overview <domain>$/m],
    [['show', 'shop-demo', 'table:orders', 'extra'], /usage: map\.mjs show <domain> <node \| thread:<name>>$/m],
    [['thread', 'shop-demo', 'promo', 'Wire the endpoint', '--session', 's1'], /usage: map\.mjs thread <domain> <name> --/],
    [['propose', 'shop-demo', 'extra'], /usage: map\.mjs propose <domain>/],
    [['inbox', 'shop-demo', 'extra'], /usage: map\.mjs inbox <domain>$/m],
  ];
  for (const [args, usage] of table) {
    const res = map(args, '[]');
    assert.notEqual(res.code, 0, args.join(' '));
    assert.match(res.stderr, /extra argument/, args.join(' '));
    assert.match(res.stderr, usage, args.join(' '));
  }
  assert.equal(execFileSync('find', [data], { encoding: 'utf8' }), before, 'nothing written');
  // search, asked and answer take any number of words or ids: an extra one is no error.
  assert.equal(map(['search', 'shop-demo', 'two', 'words']).code, 0);
});

test('--help prints a command\'s arguments and options and writes nothing (#360)', () => {
  const { data, map, ok } = setup();
  ok(['init', 'shop-demo']);
  const before = execFileSync('find', [data], { encoding: 'utf8' });
  for (const args of [['thread', '--help'], ['thread', 'shop-demo', 'promo', '-h', '--next', 'x'], ['help', 'thread']]) {
    const out = ok(args);
    assert.match(out, /usage: map\.mjs thread <domain> <name>/, args.join(' '));
    for (const flag of ['--session <id>', '--status in-progress\\|waiting\\|done\\|parked', '--waiting', '--take']) assert.match(out, new RegExp(`^  ${flag}`, 'm'), `${args.join(' ')}: ${flag}`);
  }
  assert.match(ok(['domains', '--help']), /takes no options/);
  // No command: every command's usage line, and how to get one command's options.
  const all = ok(['--help']);
  for (const c of ['domains', 'init', 'thread', 'park', 'search', 'asked', 'answer']) assert.match(all, new RegExp(`^  map\\.mjs ${c}\\b`, 'm'), c);
  assert.match(all, /map\.mjs <command> --help/);
  assert.equal(execFileSync('find', [data], { encoding: 'utf8' }), before, 'nothing written');
});

test('an option the command does not take is refused by name, with the command\'s options, and nothing is written (#360)', () => {
  const { data, map, ok } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'promo', '--session', 's1', '--next', 'a']);
  const before = execFileSync('find', [data], { encoding: 'utf8' });
  // --domain is a park option: thread took it and dropped it, saving the write as if it were not there.
  let res = map(['thread', 'shop-demo', 'promo', '--domain', 'shop-demo', '--session', 's1', '--next', 'b']);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /^map: thread takes no --domain \(the domain is its first argument: thread <domain> <name>\); its options: --session, /);
  assert.equal(res.stderr.trim().split('\n').length, 1);
  // An option no command takes: the same refusal, not node's "To specify a positional argument…" text.
  res = map(['overview', 'shop-demo', '--verbose']);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /^map: overview takes no --verbose; it takes no options/);
  assert.doesNotMatch(res.stderr, /positional argument/);
  res = map(['answer', 'shop-demo', 'x', '--session', 's1']);
  assert.match(res.stderr, /answer takes no --session; its options: --yes, --no/);
  // park takes the thread flags only with --thread (it drops them and says so); without it they would be lost unsaid.
  res = map(['park', 'an idea', '--domain', 'shop-demo', '--next', 'x']);
  assert.match(res.stderr, /^map: park takes no --next; its options: --domain, --thread, /);
  // A short flag is named as given; a flag's value is never taken for the command; --help still helps.
  assert.match(map(['overview', 'shop-demo', '-x']).stderr, /^map: overview takes no -x;/);
  assert.match(map(['--session', 's1', 'thread', 'shop-demo', 'promo', '--bogus']).stderr, /^map: thread takes no --bogus; its options: --session, /);
  assert.match(ok(['thread', '--help', '--bogus']), /usage: map\.mjs thread <domain> <name>/);
  // A flag with no value says where the value goes, with the command's usage.
  res = map(['thread', 'shop-demo', 'promo', '--session']);
  assert.match(res.stderr, /^map: Option '--session <value>' argument missing: put the value right after the flag, quoted \(usage: map\.mjs thread /);
  // A name from Object.prototype is no command.
  assert.match(map(['toString']).stderr, /^map: usage:/);
  assert.equal(execFileSync('find', [data], { encoding: 'utf8' }), before, 'nothing written');
});

test('thread with the thread name where the domain goes says the order, never to init it (#360)', () => {
  const { data, map, ok } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'promo', '--session', 's1', '--next', 'a']);
  const res = map(['thread', 'promo', 'shop-demo', '--session', 's1', '--status', 'done']);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /no domain "promo", but promo is a thread in shop-demo: the order is thread <domain> <name>, as in map\.mjs thread shop-demo promo/);
  assert.doesNotMatch(res.stderr, /init/);
  assert.equal(existsSync(join(data, 'domains', 'promo')), false);
  // A name that is no thread anywhere still points to init.
  assert.match(map(['overview', 'nowhere']).stderr, /create it with: map\.mjs init nowhere/);
  // park takes both names in flags: the hint says which flag takes which.
  assert.match(map(['park', 'an idea', '--domain', 'promo', '--thread', 'shop-demo']).stderr, /--domain takes the domain and --thread the thread, as in --domain shop-demo --thread promo/);
});

test('bad --status names the allowed values (#364)', () => {
  const { map, ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'promo', '--session', 's1', '--next', 'a']);
  const before = readFileSync(dom('threads', 'promo.md'), 'utf8');
  const res = map(['thread', 'shop-demo', 'promo', '--session', 's1', '--status', 'review']);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /bad --status "review": use in-progress, waiting, done or parked/);
  assert.equal(readFileSync(dom('threads', 'promo.md'), 'utf8'), before, 'nothing written');
});

test('an owned thread edited with no --session says to pass --session (#367)', () => {
  const { map, ok } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'promo', '--session', 's1', '--next', 'a']);
  let res = map(['thread', 'shop-demo', 'promo', '--park', 'card']);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /thread promo is owned by session s1, and this call has no --session: if that is your session, run it again with --session <your session id>/);
  // With another session's id the hint stays the note-or-own-thread one.
  res = map(['thread', 'shop-demo', 'promo', '--session', 's2', '--park', 'card']);
  assert.match(res.stderr, /owned by session s1; add a --note/);
  assert.doesNotMatch(res.stderr, /no --session/);
});

test('bind moves only this session\'s journal, not one whose slug ends the same (M3 sweep)', () => {
  const { data, ok, dom } = setup();
  ok(['init', 'shop-demo']);
  const unsorted = join(data, 'domains', '_unsorted', 'journal');
  mkdirSync(unsorted, { recursive: true });
  writeFileSync(join(unsorted, `${today()}-a.md`), '10:00 prompt  a\n');
  writeFileSync(join(unsorted, `${today()}-b-a.md`), '10:00 prompt  b-a\n');
  ok(['bind', 'shop-demo', '--session', 'a']);
  assert.equal(readFileSync(dom('journal', `${today()}-a.md`), 'utf8'), '10:00 prompt  a\n');
  assert.equal(existsSync(join(unsorted, `${today()}-b-a.md`)), true);
  assert.equal(existsSync(dom('journal', `${today()}-b-a.md`)), false);
});

test('park never uses a repo or rodu workspace at HOME or above it (M6 sweep)', () => {
  const { home, ok, data, env } = setup();
  gitInit(home); // a dotfiles repo at HOME
  mkdirSync(join(home, '.rodu'));
  const notes = join(home, 'notes', 'sub');
  mkdirSync(notes, { recursive: true });
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'rodu'), '#!/bin/sh\n');
  chmodSync(join(bin, 'rodu'), 0o755);
  ok(['init', 'shop-demo']);
  const res = run(MAP, { args: ['park', 'an idea', '--cwd', notes, '--domain', 'shop-demo'], env: { ...env, PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(res.code, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /rodu add/);
  assert.equal(existsSync(join(home, '.onscope')), false, 'nothing written into the HOME repo');
  assert.match(readFileSync(join(data, 'domains', 'shop-demo', 'parked.md'), 'utf8'), /an idea/);
  // A real repo below HOME is still used.
  const repo = join(home, 'work', 'app');
  gitInit(repo);
  ok(['park', 'repo idea', '--cwd', join(repo)]);
  assert.match(readFileSync(join(repo, '.onscope', 'parked.md'), 'utf8'), /repo idea/);
});

test('rodu counts as set up only when the rodu on PATH is executable (M6 sweep)', () => {
  const { home, env } = setup();
  const repo = join(home, 'repo');
  gitInit(repo);
  mkdirSync(join(repo, '.rodu'));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'rodu'), 'not a program\n');
  chmodSync(join(bin, 'rodu'), 0o644);
  // PATH holds only this bin and node's own folder, so a rodu installed on the machine does not count.
  const res = run(MAP, { args: ['park', 'dark mode', '--cwd', repo], env: { ...env, PATH: `${bin}${delimiter}${dirname(process.execPath)}${delimiter}${GIT_DIR}` } });
  assert.equal(res.code, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /rodu add/);
  assert.match(readFileSync(join(repo, '.onscope', 'parked.md'), 'utf8'), /dark mode/);
});

const caseInsensitive = (dir) => existsSync(dir.replace(/[a-z]/g, (c) => c.toUpperCase()));

test('a case-swapped path cannot get past park\'s stop below HOME (re-review MEDIUM)', (t) => {
  const base = tempDir();
  if (!caseInsensitive(base)) return t.skip('the temp volume is case-sensitive');
  const home = join(base, 'Home');
  gitInit(home);
  mkdirSync(join(home, 'notes', 'sub'), { recursive: true });
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config') };
  assert.equal(run(MAP, { args: ['init', 'shop-demo'], env }).code, 0);
  const res = run(MAP, { args: ['park', 'an idea', '--cwd', join(base, 'HOME', 'notes', 'sub'), '--domain', 'shop-demo'], env });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(existsSync(join(home, '.onscope')), false, 'nothing written into the HOME repo');
  assert.match(readFileSync(join(home, 'config', 'onscope', 'domains', 'shop-demo', 'parked.md'), 'utf8'), /an idea/);
});

test('init --folder refuses HOME, a folder above it, / and a missing folder; stores the real path (re-review MEDIUM)', () => {
  const { home, map, ok, dom } = setup();
  for (const f of [home, dirname(home), '/', join(home, 'nope')]) {
    const res = map(['init', 'shop-demo', '--folder', f]);
    assert.notEqual(res.code, 0, f);
    assert.match(res.stderr, /folder/);
  }
  assert.equal(existsSync(dom('domain.md')), false);
  mkdirSync(join(home, 'work', 'shop'), { recursive: true });
  symlinkSync(join(home, 'work'), join(home, 'link'));
  ok(['init', 'shop-demo', '--folder', '~/link/shop']);
  assert.match(readFileSync(dom('domain.md'), 'utf8'), new RegExp(`^  - ${realpathSync.native(join(home, 'work', 'shop'))}$`, 'm'));
});

test('the longest bound folder wins: a project inside a broader domain resolves to the project (re-review MEDIUM)', () => {
  const { home, ok, data, env } = setup();
  mkdirSync(join(home, 'work', 'shop', 'src'), { recursive: true });
  mkdirSync(join(home, 'work', 'other'), { recursive: true });
  ok(['init', 'house', '--folder', join(home, 'work')]);
  ok(['init', 'shop-demo', '--folder', join(home, 'work', 'shop')]);
  const hook = (cwd, session_id) => run('scripts/journal.mjs', { env, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id, cwd, prompt: 'hi' }) });
  hook(join(home, 'work', 'shop', 'src'), 's1');
  hook(join(home, 'work', 'other'), 's2');
  assert.ok(existsSync(join(data, 'domains', 'shop-demo', 'journal', `${today()}-s1.md`)));
  assert.ok(existsSync(join(data, 'domains', 'house', 'journal', `${today()}-s2.md`)));
  assert.equal(existsSync(join(data, 'domains', '_unsorted')), false);
});

test('a stored folder at or above HOME (hand edit, older domain) is ignored, and init drops it (second re-review MEDIUM)', () => {
  const { home, data, env, map, ok } = setup();
  mkdirSync(join(home, 'work', 'other'), { recursive: true });
  mkdirSync(join(home, 'work', 'x'), { recursive: true });
  mkdirSync(join(data, 'domains', 'household'), { recursive: true });
  writeFileSync(join(data, 'domains', 'household', 'domain.md'), '---\nname: household\nkind: non-tech\nfolders:\n  - ~\n  - /\n---\n# household\n');
  writeFileSync(join(data, 'domains', 'household', 'inbox.md'), '- id: 2026-10-31-1\n  kind: fact\n  node: a:b\n  text: household question\n  asked_by: [x]\n');
  const hook = run('scripts/journal.mjs', { env, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: join(home, 'work', 'other'), prompt: 'hello' }) });
  assert.equal(hook.code, 0);
  assert.ok(existsSync(join(data, 'domains', '_unsorted', 'journal', `${today()}-s1.md`)), 'the journal goes to _unsorted');
  const ss = run('scripts/session-start.mjs', { env: { ...env, CLAUDE_PLUGIN_ROOT: join(import.meta.dirname, '..') }, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's9', cwd: join(home, 'work', 'x') }) });
  assert.doesNotMatch(JSON.parse(ss.stdout).hookSpecificOutput.additionalContext, /household|onscope-memory/);
  assert.match(map(['domains']).stdout, /^household \(non-tech\)$/m, 'no folder listed');
  ok(['init', 'household', '--folder', join(home, 'work', 'x')]);
  const text = readFileSync(join(data, 'domains', 'household', 'domain.md'), 'utf8');
  assert.doesNotMatch(text, /^ {2}- (~|\/)$/m);
  assert.match(text, new RegExp(`^  - ${realpathSync.native(join(home, 'work', 'x'))}$`, 'm'));
});

test('RODU_DIR counts only when it holds cwd and is below HOME (second re-review LOW)', () => {
  const { home, env } = setup();
  const repo = join(home, 'repo');
  gitInit(repo);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'rodu'), '#!/bin/sh\n');
  chmodSync(join(bin, 'rodu'), 0o755);
  const PATH = `${bin}${delimiter}${dirname(process.execPath)}${delimiter}${GIT_DIR}`;
  for (const RODU_DIR of [home, join(home, 'elsewhere')]) {
    const res = run(MAP, { args: ['park', 'idea', '--cwd', repo], env: { ...env, PATH, RODU_DIR } });
    assert.equal(res.code, 0, res.stderr);
    assert.doesNotMatch(res.stdout, /rodu add/, RODU_DIR);
  }
  const ok = run(MAP, { args: ['park', 'idea', '--cwd', join(repo)], env: { ...env, PATH, RODU_DIR: repo } });
  assert.match(ok.stdout, /rodu add/);
});

test('the HOME stop holds through a symlinked HOME, on any volume', () => {
  const base = tempDir();
  const realHome = join(base, 'real-home');
  gitInit(realHome);
  mkdirSync(join(realHome, 'notes', 'sub'), { recursive: true });
  symlinkSync(realHome, join(base, 'home'));
  const env = { HOME: join(base, 'home'), CLAUDE_CONFIG_DIR: join(realHome, 'config') };
  assert.equal(run(MAP, { args: ['init', 'shop-demo'], env }).code, 0);
  const res = run(MAP, { args: ['park', 'an idea', '--cwd', join(realHome, 'notes', 'sub'), '--domain', 'shop-demo'], env });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(existsSync(join(realHome, '.onscope')), false);
});

test('thread: adding a note or a decision keeps the paragraph breaks the owner wrote in that section', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'refund-flow', '--title', 'Refund flow', '--destination', 'd', '--next', 'n', '--session', 'sess-t', '--note', 'first']);
  const file = dom('threads', 'refund-flow.md');
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.replace(/^(## Notes\n[^\n]*\n)/m, '$1\nA paragraph the owner added.\n\nAnd another after a blank line.\n'));
  ok(['thread', 'shop-demo', 'refund-flow', '--note', 'second', '--decision', 'go', '--session', 'sess-t']);
  const t = readFileSync(file, 'utf8');
  assert.match(t, /## Notes\n- [^\n]*first\n\nA paragraph the owner added\.\n\nAnd another after a blank line\.\n- [^\n]*second\n/);
});

test('inbox ids are never reused, even when the inbox empties on the same day', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  const one = (text) => ok(['propose', 'shop-demo', '--session', 's'], JSON.stringify([{ kind: 'fact', node: 'table:orders', text }]));
  one('first');
  const ids = () => [...readFileSync(dom('inbox.md'), 'utf8').matchAll(/^- id: (\S+)$/gm)].map((m) => m[1]);
  const [first] = ids();
  writeFileSync(dom('inbox.md'), ''); // answered: the inbox is empty again
  one('second');
  const [second] = ids();
  assert.notEqual(second, first, 'a new item never takes the id of an answered one');
  assert.match(second, /^\d{4}-\d\d-\d\d-\d+$/);
  writeFileSync(dom('inbox.md'), '');
  one('third');
  assert.deepEqual(ids().length, 1);
  assert.notEqual(ids()[0], second);
  assert.notEqual(ids()[0], first);
});

test('thread --waiting keeps the stamp of a question left word for word; a new, reworded or re-asked one gets a new one', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  const file = () => readFileSync(dom('threads', 'bots.md'), 'utf8');
  const field = (k) => new RegExp(`^${k}: (.*)$`, 'm').exec(file())?.[1];
  const stamps = () => field('waiting_stamps').split(' ;; ');
  const [push, region] = ['push the branch? [push | wait]', 'which region? [eu | us]'];
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', push, '--waiting', region, '--session', 'sess-t']);
  const [a, b] = stamps();
  assert.equal(a, field('waiting_at'));
  assert.equal(b, a);
  tick();
  ok(['thread', 'shop-demo', 'bots', '--waiting', 'which region, eu or us? [eu | us]', '--waiting', push, '--waiting', 'bucket? []', '--session', 'sess-t']);
  const later = field('waiting_at');
  assert.ok(Date.parse(later) > Date.parse(a), 'waiting_at still moves on every write (the pane reads it)');
  assert.deepEqual(stamps(), [later, a, later], 'reworded and new: this write; the unchanged one keeps its stamp, in its new place');
  ok(['thread', 'shop-demo', 'bots', '--next', 'waiting', '--session', 'sess-t']);
  assert.deepEqual(stamps(), [later, a, later], 'other edits leave the stamps');
  ok(['thread', 'shop-demo', 'bots', '--waiting', '', '--session', 'sess-t']);
  assert.equal(field('waiting_stamps'), 'null');
  tick();
  ok(['thread', 'shop-demo', 'bots', '--waiting', push, '--session', 'sess-t']);
  assert.ok(Date.parse(stamps()[0]) > Date.parse(a), 'asked again after it was taken out: a new ask');
});

test('thread --waiting on a thread written before waiting_stamps gives its old questions their waiting_at', () => {
  const { ok, dom } = setup();
  ok(['init', 'shop-demo']);
  mkdirSync(dom('threads'), { recursive: true });
  // The shape map.mjs 0.3.15 writes: no waiting_stamps line.
  writeFileSync(dom('threads', 'bots.md'), `---
id: thread:bots
domain: shop-demo
status: waiting
session: sess-t
owner: sess-t
nodes: []
updated: 2026-11-07T19:10
waiting_on_owner: push the branch? [push | wait] ;; [อนุมัติ] merge PR #4 when CI is green? [merge | wait]
waiting_at: 2026-11-07T12:10:01.123Z
waiting_set: 2026-11-07T12:00:00.000Z
---
# Bots
**Destination:** ship the bot
**Check:** ⏳

## Next
- waiting on the owner

## Decisions

## Parked

## Blockers
- none

## Notes
`);
  ok(['thread', 'shop-demo', 'bots', '--waiting', '[อนุมัติ] merge PR #4 when CI is green? [merge | wait]', '--waiting', 'which region? [eu | us]', '--session', 'sess-t']);
  const text = readFileSync(dom('threads', 'bots.md'), 'utf8');
  const at = /^waiting_at: (.*)$/m.exec(text)[1];
  assert.match(text, new RegExp(`^waiting_stamps: 2026-11-07T12:10:01\\.123Z ;; ${at.replace(/\./g, '\\.')}$`, 'm'));
  assert.match(text, /^## Next\n- waiting on the owner$/m, 'the rest of the file is kept');
});

test('unbind --folder undoes a folder bind; a folder not bound is refused and nothing is written', () => {
  const { home, map, ok, dom } = setup();
  for (const f of ['api', 'web']) mkdirSync(join(home, f));
  ok(['init', 'shop-demo', '--folder', join(home, 'api'), '--folder', join(home, 'web')]);
  const [api, web] = ['api', 'web'].map((f) => realpathSync.native(join(home, f)));
  ok(['unbind', 'shop-demo', '--folder', '~/api']);
  const after = readFileSync(dom('domain.md'), 'utf8');
  assert.match(after, new RegExp(`^folders:\\n  - ${web}\\n---\\n# shop-demo\\n`, 'm'));
  const res = map(['unbind', 'shop-demo', '--folder', api]);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, new RegExp(`not bound to shop-demo: ${api} \\(bound: ${web}\\)\\. Nothing was written`), 'the refusal names the bound folders to pass');
  assert.equal(readFileSync(dom('domain.md'), 'utf8'), after);
  assert.match(map(['unbind', 'shop-demo']).stderr, /unbind needs --folder/);
  rmSync(join(home, 'web'), { recursive: true });
  ok(['unbind', 'shop-demo', '--folder', join(home, 'web')]);
  assert.match(readFileSync(dom('domain.md'), 'utf8'), /^folders:\n---$/m, 'a folder since deleted can still be unbound');
  ok(['init', 'shop-demo', '--folder', join(home, 'api')]);
  assert.match(readFileSync(dom('domain.md'), 'utf8'), new RegExp(`^folders:\\n  - ${api}\\n---$`, 'm'), 'init binds again after an unbind');
});

test('park --thread writes only the card: --title, --status, --waiting and --nodes are not passed to the thread', () => {
  const { home, map, ok, dom } = setup();
  const nogit = join(home, 'notes');
  mkdirSync(nogit);
  ok(['init', 'shop-demo']);
  const out = ok(['park', 'reels series', '--cwd', nogit, '--domain', 'shop-demo', '--thread', 'promo', '--session', 'sess-p',
    '--title', 'Hijack', '--status', 'done', '--waiting', 'merge? [merge | wait]', '--nodes', 'table:orders', '--decision', 'x', '--note', 'y', '--park', 'z']);
  assert.match(out, /park --thread writes only the card; not written: --title, --decision, --park, --status, --waiting, --nodes, --note\n/);
  assert.doesNotMatch(readFileSync(dom('threads', 'promo.md'), 'utf8'), /^- z$/m, 'its own --park is not written');
  // --take is dropped too: park adds a card, it never takes a thread over.
  const res = map(['park', 'second', '--cwd', nogit, '--domain', 'shop-demo', '--thread', 'promo', '--session', 'sess-q', '--take']);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /owned by session sess-p/);
  assert.match(readFileSync(dom('threads', 'promo.md'), 'utf8'), /^owner: sess-p$/m);
  const t = readFileSync(dom('threads', 'promo.md'), 'utf8');
  assert.match(t, /^status: in-progress$/m);
  assert.match(t, /^nodes: \[\]$/m);
  assert.match(t, /^waiting_on_owner: null$/m);
  assert.doesNotMatch(t, /^waiting_(at|set|stamps):/m);
  assert.match(t, /^# promo$/m);
  assert.match(t, /## Parked\n- reels series \(card: parked\.md\)\n/);
  assert.doesNotMatch(t, /- .*: x$|sess-p: y/m);
});

test('a --note keeps its full text up to 4000 characters and is refused, writing nothing, over that cap (#681)', () => {
  const { map, ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'notes', '--session', 's1', '--note', `${'a'.repeat(1000)}\n${'b'.repeat(996)} END`]);
  const file = dom('threads', 'notes.md');
  const before = readFileSync(file, 'utf8');
  assert.ok(before.includes(`s1: ${'a'.repeat(1000)} ⏎ ${'b'.repeat(996)} END\n`), 'the whole note is kept, its newline folded');
  const over = map(['thread', 'shop-demo', 'notes', '--session', 's1', '--next', 'n', '--note', 'x'.repeat(4001)]);
  assert.notEqual(over.code, 0);
  assert.match(over.stderr, /note is 4001 characters, over the 4000 cap/);
  assert.equal(readFileSync(file, 'utf8'), before, 'nothing written');
  ok(['thread', 'shop-demo', 'edge', '--session', 's1', '--note', 'y'.repeat(4000)]);
  assert.ok(readFileSync(dom('threads', 'edge.md'), 'utf8').includes(`s1: ${'y'.repeat(4000)}\n`), 'exactly the cap is kept');
  for (const bad of ['<private>salary data</private>', 'the key is sk-' + 'a'.repeat(30)]) {
    const res = map(['thread', 'shop-demo', 'notes', '--session', 's1', '--note', bad]);
    assert.notEqual(res.code, 0, bad);
    assert.match(res.stderr, /note is empty or holds credential\/<private> text/);
  }
  assert.equal(readFileSync(file, 'utf8'), before);
});

test('a one-line field other than the note keeps its 500 cap, and a cut warns with the field and both lengths (#681)', () => {
  const { map, ok, dom } = setup();
  ok(['init', 'shop-demo']);
  const res = map(['thread', 'shop-demo', 'cut', '--session', 's1', '--next', 'n'.repeat(600)]);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stderr, /map: next is 600 characters, over its 500 cap: cut to 500 if this call saves/);
  assert.match(readFileSync(dom('threads', 'cut.md'), 'utf8'), new RegExp(`^- ${'n'.repeat(500)}$`, 'm'));
  assert.doesNotMatch(map(['thread', 'shop-demo', 'cut', '--session', 's1', '--next', 'short']).stderr, /over its/);
});

test('thread --waiting refuses a choice that asks the owner to type text (#1177); look-alikes pass', () => {
  const { map, ok, dom } = setup();
  ok(['init', 'shop-demo']);
  ok(['thread', 'shop-demo', 'bots', '--title', 'Bots', '--waiting', 'merge PR #1? [merge | wait]', '--session', 'sess-t']);
  for (const bad of ['which addresses? [type the addresses (แนะนำ) | only a@example.com]', '[อนุมัติ] send? [Enter the list | no]', 'who? [a | paste your token here]', 'ที่อยู่? [พิมพ์ที่อยู่ | ไม่ส่ง]', 'ที่อยู่? [กรอกอีเมล | ไม่ส่ง]', 'x? [write the list here | no]', 'x? [list them below | no]', 'x? [ใส่ที่อยู่เอง | no]', 'start? [enter the queue now | wait]', 'x? [enter the token now | no]', 'x? [enter your email now | no]', 'x? [paste the key into chat | no]', 'x? [paste the list into the pane | no]']) {
    const res = map(['thread', 'shop-demo', 'bots', '--waiting', bad, '--session', 'sess-t']);
    assert.notEqual(res.code, 0, bad);
    assert.match(res.stderr, /asks the owner to type text: a press sends only the label/, bad);
    assert.match(readFileSync(dom('threads', 'bots.md'), 'utf8'), /^waiting_on_owner: merge PR #1\? \[merge \| wait\]$/m, `${bad}: nothing written`);
  }
  for (const good of ['which language? [TypeScript (แนะนำ) | Python]', 'commit kind? [type: fix | type: feat]', 'access? [write access only | read only]', 'which list? [list view | grid]', 'ส่งไหม? [ส่งเลย | ไม่ส่ง]', 'Add coverage? [write a test (แนะนำ) | skip]', 'x? [list all items | only the first]', 'x? [write the docs | not now]', 'x? [ใส่ test | ไม่ใส่]', 'x? [ใส่ cache | ข้าม]', 'x? [ระบุใน README | ข้าม]', 'logs? [paste the logs into the PR | skip]']) {
    ok(['thread', 'shop-demo', 'bots', '--waiting', good, '--session', 'sess-t']);
  }
});
