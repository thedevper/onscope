// #1157: a worker restarted with --fresh carried an [อนุมัติ] question the owner had answered in the pane but its old
// session never used (--pending: "expired unused", which --fresh lets through: the question waits for the new session).
// Kept word for word, the question keeps its first stamp, so the old decision (past the hour) sat after it and blocked
// every later press on that ask: the owner pressed it again in the pane, the new session got the answer, but its
// --approved said NOT APPROVED ("over an hour old: ask again") and --pending still listed it as expired unused. Only the
// master's own --approve got through. A decision past the hour no longer answers the ask, so a press after it does.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PANE_DELIVERIES, PANE_PRESSES, deliveryLine, pressLine } from '../mods/lib/pane-delivery.mjs';
import { LATE_MARGIN_MS, RELAY_MS } from '../skills/master/scripts/lib/approvals.mjs';
import { NO_THREAD, gitIn, run, setup, threadFile, workers } from './lib/worker-fixture.mjs';

const Q = '[อนุมัติ] run the local build? [build | wait]';
const ago = (ms) => new Date(Date.now() - ms).toISOString();

// A started worker whose old session asked Q 3 h ago; the owner's pane press on it was recorded 2 h ago and never used.
// Then --fresh: a new session (its own id, as Claude Code gives each start) holds the thread with Q word for word.
// `source`: how the old session's --approved read the press (typed: its transcript; pane-press: pane-presses.jsonl).
// `decision`, `choice`: what the old record decided.
// `recordAgo`, `pressedAgo`: how long ago the record was written, and the press it took.
function freshWithOldAnswer({ source = 'typed', decision = 'allow', choice = 'build', recordAgo = 2 * 3600e3, pressedAgo = recordAgo + 5 * 60e3 } = {}) {
  const s = setup();
  // The fixture's fake claude gives every --bg start one fixed id; the real one gives each start its own.
  writeFileSync(join(s.bin, 'claude'), readFileSync(join(s.bin, 'claude'), 'utf8').replace("const job = 'ab12cd34';", "const job = require('node:crypto').randomBytes(4).toString('hex');"));
  assert.equal(run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD]).code, 0);
  const [old] = workers(s);
  writeFileSync(join(old.worktree, 'refund.md'), 'a refund\n');
  gitIn(old.worktree, 'add', 'refund.md');
  gitIn(old.worktree, 'commit', '-qm', 'feat: refund');
  mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  const asked = ago(3 * 3600e3);
  const thread = (owner) => writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\nowner: ${owner}\nwaiting_on_owner: ${Q}\nwaiting_at: ${asked}\nwaiting_stamps: ${asked}\nwaiting_stamps_at: ${asked}\n---\n# refund\n**Destination:** refunds\n**Check:** ⏳\n\n## Next\n- tests\n\n## Notes\n- 2026-12-05 10:00 ${old.session}: handoff: the endpoint is done\n`);
  thread(old.session);
  const id = /^refund (a-[0-9a-f]{8}) question /m.exec(run(s, ['--pending']).stdout)[1];
  // Recorded by the old session's --approved 2 h ago, on a press made 5 minutes before that (promptAt).
  const at = ago(recordAgo);
  const pressedAt = ago(pressedAgo);
  appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at, worker: 'refund', id, kind: 'question', what: Q, decision, choice, by: 'owner', via: 'pane', session: old.session, prompt: choice, promptAt: pressedAt, promptSource: source })}\n`);
  assert.match(run(s, ['--pending']).stdout, /expired unused/);
  const r = run(s, ['--fresh', 'refund']);
  assert.equal(r.code, 0, r.stderr);
  const [w] = workers(s);
  assert.notEqual(w.session, old.session);
  thread(w.session);
  const dir = join(s.cfg, 'projects', w.worktree.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  // The pane wakes the session with the owner's press (claude --resume <id> --bg "<answer>"): a typed prompt there.
  const said = (text, when = Date.now()) => appendFileSync(join(dir, `${w.session}.jsonl`), `${JSON.stringify({ type: 'user', timestamp: new Date(when).toISOString(), origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: text } })}\n`);
  const approved = () => run(s, ['--approved', 'refund', id], { ONSCOPE_MASTER: '', CLAUDE_CODE_SESSION_ID: w.session });
  const records = () => readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const held = (row) => appendFileSync(join(s.data, PANE_PRESSES), pressLine({ worker: 'refund', what: Q, ...row }));
  return { s, w, old, id, at, pressedAt, said, held, approved, records };
}

test('AC7.16 #1157 after --fresh, the owner\'s new pane press on a carried question is recorded: --approved prints APPROVED and --pending no longer lists it', () => {
  const f = freshWithOldAnswer();
  f.said('build');
  const pending = run(f.s, ['--pending']).stdout;
  assert.doesNotMatch(pending, /expired unused/, pending);
  assert.match(pending, new RegExp(`^refund ${f.id} pressed build in the pane at \\d\\d:\\d\\d, not read by the worker yet`, 'm'), pending);
  const a = f.approved();
  assert.equal(a.code, 0, a.stdout);
  const r = JSON.parse(/^APPROVED (\{.*\})$/m.exec(a.stdout)[1]);
  assert.deepEqual([r.decision, r.choice, r.via, r.session], ['allow', 'build', 'pane', f.w.session]);
  assert.match(run(f.s, ['--pending']).stdout, /^read at .*\nnothing waits on the owner's approval\n$/);
});

test('AC7.16 #1157 a press the pane holds for the busy new session (pane-presses.jsonl) counts the same way; a deny pressed counts as DENIED', () => {
  for (const [choice, code, word] of [['build', 0, 'APPROVED'], ['wait', 2, 'DENIED']]) {
    const f = freshWithOldAnswer();
    appendFileSync(join(f.s.data, PANE_PRESSES), pressLine({ at: Date.now() - 5_000, worker: 'refund', what: Q, choice, text: choice }));
    const a = f.approved();
    assert.equal(a.code, code, a.stdout);
    assert.match(a.stdout, new RegExp(`^${word} `), a.stdout);
  }
});

test('AC7.16 #1157 no new press: the expired answer still approves nothing and --pending still says expired unused', () => {
  const f = freshWithOldAnswer();
  // A press older than the expired record (the one it recorded, or one before it) is no new answer.
  f.said('build', Date.parse(f.at) - 60_000);
  appendFileSync(join(f.s.data, PANE_PRESSES), pressLine({ at: Date.parse(f.at) - 30_000, worker: 'refund', what: Q, choice: 'build', text: 'build' }));
  // Presses after it on another worker's question of the same words, or on another question of this worker, are none.
  appendFileSync(join(f.s.data, PANE_PRESSES), pressLine({ at: Date.now() - 5_000, worker: 'other', what: Q, choice: 'build', text: 'build' }));
  appendFileSync(join(f.s.data, PANE_PRESSES), pressLine({ at: Date.now() - 4_000, worker: 'refund', what: '[อนุมัติ] run the deploy? [build | wait]', choice: 'build', text: 'build' }));
  assert.match(run(f.s, ['--pending']).stdout, new RegExp(`^refund ${f.id} answered allow \\(build\\) at \\d\\d:\\d\\d, expired unused: `, 'm'));
  const a = f.approved();
  assert.equal(a.code, 1, a.stdout);
  assert.match(a.stdout, /^NOT APPROVED: the last decision on a-[0-9a-f]{8} is from .*, over an hour old: ask again/);
  assert.equal(f.records().length, 1, 'nothing recorded');
});

// Master review of PR #1159: the pane kept the old press for the ended session (pane-presses.jsonl, made before the
// record) and delivers it to the new session hours later. Its prompt there is dated at the delivery, after the expired
// record, but it is the old answer, not a new press: it must not be recorded as a fresh allow.
test('AC7.16 #1159 review: an old press the pane kept, delivered after the record expired, is no new press: NOT APPROVED, nothing recorded', () => {
  const f = freshWithOldAnswer();
  f.held({ at: Date.parse(f.at) - 1_000, choice: 'build', text: 'build' });
  f.said('build');
  const a = f.approved();
  assert.equal(a.code, 1, a.stdout);
  assert.match(a.stdout, /^NOT APPROVED: the last decision on a-[0-9a-f]{8} is from .*, over an hour old: ask again/);
  assert.equal(f.records().length, 1, 'nothing recorded');
  assert.match(run(f.s, ['--pending']).stdout, /expired unused/);
});

test('AC7.16 #1159 review: once the pane withdrew that kept press, the owner\'s new press after the record counts; a new press of another choice counts while it is kept', () => {
  const f = freshWithOldAnswer();
  f.held({ at: Date.parse(f.at) - 1_000, choice: 'build', text: 'build' });
  f.held({ at: Date.now() - 60_000, withdrawn: true });
  f.said('build');
  assert.equal(f.approved().code, 0);

  const g = freshWithOldAnswer();
  g.held({ at: Date.parse(g.at) - 1_000, choice: 'build', text: 'build' });
  g.said('wait');
  const d = g.approved();
  assert.equal(d.code, 2, d.stdout);
  assert.match(d.stdout, /^DENIED /);
});

// Master re-review of e02f640 (P1): a held press the pane delivered and the old session recorded is used, not kept: the
// pane writes no line when it delivers one. The owner's new press of the same choice after --fresh then counts. The
// delivery may sit in the new session's transcript or in the old one's (the session the record names).
test('AC7.16 #1159 re-review: a held press delivered and recorded before the answer expired is used: a new press of the same choice counts', () => {
  for (const where of ['this session', 'the recording session']) {
    const f = freshWithOldAnswer();
    f.held({ at: Date.parse(f.at) - 60_000, choice: 'build', text: 'build' });
    const prompt = { type: 'user', timestamp: new Date(Date.parse(f.at) - 30_000).toISOString(), origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: 'build' } };
    if (where === 'this session') f.said('build', Date.parse(f.at) - 30_000);
    else {
      const dir = join(f.s.cfg, 'projects', f.old.worktree.replace(/[^A-Za-z0-9]/g, '-'));
      mkdirSync(dir, { recursive: true });
      appendFileSync(join(dir, `${f.old.session}.jsonl`), `${JSON.stringify(prompt)}\n`);
    }
    f.said('build');
    const a = f.approved();
    assert.equal(a.code, 0, `${where}: ${a.stdout}`);
    assert.match(a.stdout, /^APPROVED /, where);
  }
});

// Master review round 3 of 8bddecc, 1: the old session was busy, so its --approved took the press straight from
// pane-presses.jsonl (#693, promptSource pane-press, promptAt the press's time): no answer sits in any transcript.
// That row is the record's own press, used: the owner's new press of the same choice counts.
test('AC7.16 #1159 round 3: a held press the old session\'s --approved took from pane-presses.jsonl is used: a new press of the same choice counts', () => {
  const f = freshWithOldAnswer({ source: 'pane-press' });
  f.held({ at: Date.parse(f.pressedAt), choice: 'build', text: 'build' });
  f.said('build');
  const a = f.approved();
  assert.equal(a.code, 0, a.stdout);
  assert.match(a.stdout, /^APPROVED /);
});

// Round 3, 2: the pane handed the kept press to the old session as the owner's own prompt (a plugin prompt, asUser,
// with its pane-deliveries.jsonl line): that delivery counts as the row's use, as a typed one does.
test('AC7.16 #1159 round 3: a held press the pane delivered as its own prompt (pane-deliveries.jsonl) is used: a new press of the same choice counts', () => {
  const f = freshWithOldAnswer();
  const t = Date.parse(f.at) - 30_000;
  f.held({ at: Date.parse(f.at) - 60_000, choice: 'build', text: 'build' });
  appendFileSync(join(f.s.data, PANE_DELIVERIES), deliveryLine({ at: t, session: f.old.session, text: 'build', worker: 'refund' }));
  const dir = join(f.s.cfg, 'projects', f.old.worktree.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${f.old.session}.jsonl`), `${JSON.stringify({ type: 'user', timestamp: new Date(t).toISOString(), origin: { kind: 'plugin', name: 'onscope', asUser: true }, message: { role: 'user', content: 'build' } })}\n`);
  f.said('build');
  const a = f.approved();
  assert.equal(a.code, 0, a.stdout);
  assert.match(a.stdout, /^APPROVED /);
});

// Master review round 4 of bdc2cb7: a kept 'build' press made 5 s before a typed 'wait' the record took is no press
// the record took (another time, another decision): it stays kept, so its late delivery approves nothing.
test('AC7.16 #1159 round 4: a kept press before the record\'s own press but of another decision is not the record\'s: its late delivery is NOT APPROVED', () => {
  for (const typed of [false, true]) {
    const f = freshWithOldAnswer({ decision: 'deny', choice: 'wait' });
    f.held({ at: Date.parse(f.pressedAt) - 5_000, choice: 'build', text: 'build' });
    if (typed) {
      const dir = join(f.s.cfg, 'projects', f.old.worktree.replace(/[^A-Za-z0-9]/g, '-'));
      mkdirSync(dir, { recursive: true });
      appendFileSync(join(dir, `${f.old.session}.jsonl`), `${JSON.stringify({ type: 'user', timestamp: f.pressedAt, origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: 'wait' } })}\n`);
    }
    f.said('build');
    const a = f.approved();
    assert.equal(a.code, 1, `typed wait ${typed}: ${a.stdout}`);
    assert.match(a.stdout, /^NOT APPROVED: /);
    assert.equal(f.records().length, 1, 'nothing recorded');
  }
});

// Round 4 (Gemini): the busy old session's --approved took the press from pane-presses.jsonl (#693), and the pane still
// delivered that kept answer once the session was idle, within its hour, after the record. That delivery is the
// record's own press again, not a new one: after the record expires it approves nothing. A press after the pane's hour
// for that row (it never delivers one older) is new.
test('AC7.16 #1159 round 4: the pane\'s late delivery of the press a pane-press record took is no new press; a press after that row\'s hour is', () => {
  // Pressed 62 min ago, recorded a minute later (expired now), delivered by the pane at 59 min, 3 min ago.
  const f = freshWithOldAnswer({ source: 'pane-press', recordAgo: 61 * 60e3, pressedAgo: 62 * 60e3 });
  f.held({ at: Date.parse(f.pressedAt), choice: 'build', text: 'build' });
  f.said('build', Date.parse(f.pressedAt) + 59 * 60e3);
  const a = f.approved();
  assert.equal(a.code, 1, a.stdout);
  assert.match(a.stdout, /^NOT APPROVED: /);
  f.said('build');
  assert.equal(f.approved().code, 0);
});

// Round 5: the pane sends a kept answer up to LATE_MARGIN_MS before its hour, and the woken session's prompt can land
// seconds or minutes later: up to row.at + RELAY_MS it is still that late delivery. The pane never sends past the hour.
test('AC7.16 #1159 round 5: the late delivery landing seconds or minutes after the pane\'s last send is no new press', () => {
  for (const off of [-LATE_MARGIN_MS + 3_000, -60_000]) {
    const f = freshWithOldAnswer({ source: 'pane-press', recordAgo: 61 * 60e3, pressedAgo: 62 * 60e3 });
    f.held({ at: Date.parse(f.pressedAt), choice: 'build', text: 'build' });
    f.said('build', Date.parse(f.pressedAt) + RELAY_MS + off);
    const a = f.approved();
    assert.equal(a.code, 1, `off ${off}: ${a.stdout}`);
    assert.match(a.stdout, /^NOT APPROVED: /);
  }
});

test('AC7.16 #1157 an expired deny, then the owner\'s new allow press: APPROVED', () => {
  const f = freshWithOldAnswer();
  const at = ago(90 * 60e3);
  appendFileSync(join(f.s.data, 'approvals.jsonl'), `${JSON.stringify({ at, worker: 'refund', id: f.id, kind: 'question', what: Q, decision: 'deny', choice: 'wait', by: 'owner', via: 'pane', session: f.w.session, prompt: 'wait', promptAt: ago(95 * 60e3), promptSource: 'typed' })}\n`);
  f.said('build');
  const a = f.approved();
  assert.equal(a.code, 0, a.stdout);
  assert.match(a.stdout, /^APPROVED /);
});

test('AC7.16 #1157 a decision within the hour still stands: a later press does not replace it', () => {
  const f = freshWithOldAnswer();
  const at = ago(10 * 60e3);
  appendFileSync(join(f.s.data, 'approvals.jsonl'), `${JSON.stringify({ at, worker: 'refund', id: f.id, kind: 'question', what: Q, decision: 'deny', choice: 'wait', by: 'owner', via: 'pane', session: f.w.session, prompt: 'wait', promptAt: at, promptSource: 'typed' })}\n`);
  f.said('build');
  const a = f.approved();
  assert.equal(a.code, 2, a.stdout);
  assert.match(a.stdout, /^DENIED /);
});
