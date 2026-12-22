// #1264, the master's review of PR #1267: which question, answer and typed order is a yes to push one tag, and for how long.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';
import * as approve from '../skills/master/scripts/lib/approve.mjs';

const { releaseOrder, tagPushOf, tagYes, yesEnds } = approve;
const C = '0123456789ab';
const MIN = 60_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const hhmm = (t) => `${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}`;

test('#1264: a tag question is read whole, in a closed list of shapes', () => {
  const named = { tag: 'v1.2.3', commit: C };
  for (const q of [
    `push tag v1.2.3 at ${C} and publish the release? [push and publish | not yet]`,
    `push tag v1.2.3 at ${C}? [push | not yet]`,
    `push the tag v1.2.3 at ${C} to origin until 23:00? [push | not yet]`,
    `push tag v1.2.3 at ${C} and publish the release before 2027-01-02 23:00? [push and publish | not yet]`,
    // The two shapes the owner answered yes to in real releases (names made up).
    `push signed tag v1.2.3 (at ${C}, already created locally) to origin; the broker's push line asked and got no answer in 600 s [push tag v1.2.3 | not yet]`,
    `หลังแก้ให้ name-scan ผ่าน: push tag v1.2.3 (ชี้ main ${C}) อีกครั้ง แล้ว publish GitHub release v1.2.3 [push และ publish | ยังไม่ทำ]`,
  ]) {
    const { until, ...push } = tagPushOf(`[อนุมัติ] ${q}`) ?? {};
    assert.deepEqual(push, named, q);
    assert.equal(until, /(?:until|before) ([\d: -]+\d)/.exec(q)?.[1], q);
  }
  for (const q of [
    `push tag v1.2.3 at ${C} [push | not yet] to my fork only, not origin`,
    `push tag v1.2.3 at ${C} [push | not yet] only once CI is green`,
    `push tag v1.2.3 at ${C} before 25:00? [push | not yet]`,
    `push tag v1.2.3 at ${C} to my fork only, not origin? [push | not yet]`,
    `push tag v1.2.3 at ${C} to upstream? [push | not yet]`,
    `push tag v1.2.3 at ${C} once CI is green? [push | not yet]`,
    `push tag v1.2.3 at ${C}, then push tag v1.2.4 at ${C}? [push | not yet]`,
    `push tag v1.2.3 at ${C} and publish the release v1.2.4? [push and publish | not yet]`,
    `run golden, then push tag v1.2.3 at ${C}? [run golden | skip]`,
    `หลังแก้ให้ name-scan ผ่านและรัน golden: push tag v1.2.3 (ชี้ main ${C}) [push | ยังไม่ทำ]`,
    `do not push tag v1.2.3 at ${C}? [push | not yet]`,
    'push tag v1.2.3 and publish the release? [push and publish | not yet]',
    `push tag v1.2.3 at ${C.slice(0, 6)}? [push | not yet]`,
    `publish the release? [push tag v1.2.3 at ${C} | not yet]`,
  ]) assert.equal(tagPushOf(`[อนุมัติ] ${q}`), undefined, q);
});

test('#1264: the question worker-rules.md gives a worker is one a yes can be read from', () => {
  const rules = readFileSync(join(ROOT, 'skills', 'master', 'references', 'worker-rules.md'), 'utf8');
  const what = /`(\[อนุมัติ\] push tag [^`]+)`/.exec(rules)[1].replace('<tag>', 'v1.2.3').replace('<commit>', C);
  assert.deepEqual(tagYes({ kind: 'question', decision: 'allow', by: 'owner', what, choice: 'push and publish' }), { tag: 'v1.2.3', commit: C });
});

test('#1264: only the first choice, a plain push of that tag, is a tag yes', () => {
  const row = (choices, choice, o = {}) => ({ kind: 'question', decision: 'allow', by: 'owner', what: `[อนุมัติ] push tag v1.2.3 at ${C}? [${choices}]`, choice, at: ago(MIN), ...o });
  for (const c of ['push', 'push it', 'push the tag', 'push and publish', 'push และ publish', 'push tag v1.2.3', 'push tag v1.2.3 and publish the release', 'push (แนะนำ)'])
    for (const chosen of [c, undefined]) assert.deepEqual(tagYes(row(`${c} | not yet`, chosen)), { tag: 'v1.2.3', commit: C }, c);
  for (const c of ['push later', 'push tag v1.2.4', 'push to my fork', 'keep it local', 'run golden']) assert.equal(tagYes(row(`${c} | push`, c)), undefined, c);
  assert.equal(tagYes(row('push | not yet', 'not yet')), undefined);
  assert.equal(tagYes(row('push | not yet', 'push', { decision: 'deny' })), undefined);
  assert.equal(tagYes(row('push | not yet', 'push', { by: 'master' })), undefined);
  assert.equal(tagYes(row('', 'push', { what: `[อนุมัติ] push tag v1.2.3 at ${C} until 2026-01-02 10:00? [push | not yet]` })), undefined, 'a window already over');
});

test('#1261: a tag question\'s window holds only for the choice that pushes', () => {
  const at = ago(MIN);
  const end = Date.now() + 5 * 60 * MIN;
  const row = (choices, choice) => ({ kind: 'question', decision: 'allow', by: 'owner', via: 'master', at, choice, what: `[อนุมัติ] push tag v1.2.3 at ${C} until ${hhmm(end)}? [${choices}]` });
  const hour = Date.parse(at) + 60 * MIN;
  assert.ok(Math.abs(yesEnds(row('push | not yet', 'push')) - end) < 2 * MIN);
  assert.equal(yesEnds(row('push | skip the release and delete the local tag', 'skip the release and delete the local tag')), hour);
  assert.equal(yesEnds(row('delete the local tag | push', 'delete the local tag')), hour);
});

test('#1264: a release order is the owner\'s newest typed prompt, within the hour', () => {
  const prompt = (text, ms = MIN, o = {}) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: text }, timestamp: ago(ms), ...o });
  const order = prompt('release 1.2.3', 5 * MIN);
  const ok = (all, tag = 'v1.2.3') => releaseOrder(all, tag).ok;
  assert.equal(ok([order]), true);
  for (const later of ['เดี๋ยวก่อน', 'ยังก่อน', 'พักไว้ก่อน', 'เลื่อนไปพรุ่งนี้', 'postpone it', 'nevermind', 'no', 'fix the readme first', 'ok']) assert.equal(ok([order, prompt(later)]), false, later);
  assert.equal(ok([prompt('wait', 5 * MIN), prompt('release 1.2.3')]), true, 'an order after a stop');
  assert.equal(ok([prompt('release 1.2.3', 59 * MIN)]), true);
  assert.equal(ok([prompt('release 1.2.3', 61 * MIN)]), false, 'over an hour old');
  // Not the owner's typing: it is neither an order nor what hides one.
  const peer = { isMeta: true, origin: { kind: 'peer' }, promptSource: 'system' };
  assert.equal(ok([prompt('release 1.2.3', MIN, peer)]), false, 'a peer');
  assert.equal(ok([order, prompt('the worker is ready', MIN, peer)]), true, 'a peer after the order');
  const press = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'answered' }] }, toolUseResult: { questions: [{ question: 'CI is red. Release anyway?' }], answers: { 'CI is red. Release anyway?': 'No, hold it' } }, timestamp: ago(MIN) };
  assert.equal(ok([order, press]), false, 'an answer pressed after the order');
  assert.equal(ok([press, order]), true, 'an answer before it');
  assert.equal(ok([order, { ...press, toolUseResult: { stdout: 'x' } }]), true, 'another tool\'s result');
  for (const tag of ['now', 'please', 'v1']) assert.equal(ok([prompt(`release ${tag}`)], tag), false, `--tag ${tag}`);
});
