// #994: worker.mjs --pending listed an [อนุมัติ] question as "answered …, expired unused" once its hour had passed, even
// after the worker read the owner's allow with --approved and acted on it. A read allow counts as used: --pending drops
// it; "expired unused" stays for an allow nobody read. There is no clock seam, so the hour passes by moving every
// timestamp the run wrote two hours back.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { AS_WORKER, NO_THREAD, PUSH_Q, approvals, gitIn, map, run, setup, threadFile, workers } from './lib/worker-fixture.mjs';

const ISO = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g;
const back = (text, ms) => text.replace(ISO, (t) => new Date(Date.parse(t) - ms).toISOString());
// Every timestamp in the data folder's jsonl files and the thread, moved back by `ms`.
function timePasses(s, ms) {
  for (const f of readdirSync(s.data).filter((x) => x.endsWith('.jsonl')).map((x) => join(s.data, x))) writeFileSync(f, back(readFileSync(f, 'utf8'), ms));
  writeFileSync(threadFile(s, 'refund'), back(readFileSync(threadFile(s, 'refund'), 'utf8'), ms));
}
// The owner's allow on the question, given in the master chat `min` minutes ago, as one approvals.jsonl line.
const allow = (id, min) => `${JSON.stringify({ at: new Date(Date.now() - min * 60e3).toISOString(), worker: 'refund', id, kind: 'question', what: PUSH_Q, decision: 'allow', choice: 'push', by: 'owner', via: 'master' })}\n`;
// A worker with one open [อนุมัติ] question, asked 40 minutes ago, and the owner's allow on it 30 minutes ago.
function allowed() {
  const s = setup();
  approvals(s);
  const [w] = workers(s);
  const asked = new Date(Date.now() - 40 * 60e3).toISOString();
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${w.session}\nwaiting_on_owner: ${PUSH_Q}\nwaiting_stamps: ${asked}\n---\n# refund\n`);
  const id = /^refund (a-[0-9a-f]{8}) question /m.exec(run(s, ['--pending']).stdout)?.[1];
  assert.ok(id, 'the question is listed open before any answer');
  writeFileSync(join(s.data, 'approvals.jsonl'), allow(id, 30));
  return { s, id };
}

test('an allow the worker read with --approved is used: past its hour --pending drops it, never "expired unused"', () => {
  const { s, id } = allowed();
  const read = run(s, ['--approved', 'refund', id], AS_WORKER);
  assert.equal(read.code, 0, read.stdout + read.stderr);
  assert.match(read.stdout, /^APPROVED /);
  timePasses(s, 2 * 3600e3);
  const out = run(s, ['--pending']).stdout;
  assert.doesNotMatch(out, /expired unused/);
  assert.doesNotMatch(out, new RegExp(`refund ${id} `), 'nor listed open again');
});

test('an allow nobody read still shows as expired unused past its hour', () => {
  const { s, id } = allowed();
  timePasses(s, 2 * 3600e3);
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${id} answered allow \\(push\\) at \\d\\d:\\d\\d, expired unused: `, 'm'));
});

test("the master's --approved run (recording a press for the worker) is no use: past its hour it is still expired unused", () => {
  const { s, id } = allowed();
  // The fixture runs as the master (ONSCOPE_MASTER is the data folder).
  const read = run(s, ['--approved', 'refund', id]);
  assert.match(read.stdout, /^APPROVED /);
  timePasses(s, 2 * 3600e3);
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${id} answered allow .*, expired unused: `, 'm'));
});

test('a used allow whose wake had failed is not offered for a resend', () => {
  const { s, id } = allowed();
  const rec = JSON.parse(readFileSync(join(s.data, 'approvals.jsonl'), 'utf8'));
  writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify(rec)}\n${JSON.stringify({ at: new Date(Date.now() - 29 * 60e3).toISOString(), worker: 'refund', kind: 'wake', of: rec.at, what: PUSH_Q, why: 'no session', text: 'push' })}\n`);
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${id} answered allow .*, wake failed: `, 'm'), 'listed for a resend before the read');
  assert.match(run(s, ['--approved', 'refund', id], AS_WORKER).stdout, /^APPROVED /);
  assert.doesNotMatch(run(s, ['--pending']).stdout, new RegExp(`refund ${id} `));
});

// #1099/#1100: the read happened on an onscope before #994's mark (0.4.23 and older), so no approvals-used line exists;
// the worker's own transcript holds the Bash result `APPROVED <record>`. `rec` is the record the result prints. `dir`:
// the project folder (default one under no worktree, found by its session id); `session`: the transcript's id;
// `after`: bytes of later entries; `part`: the content part that holds the text.
const folderOf = (path) => path.replace(/[^A-Za-z0-9]/g, '-');
function readInTranscript(s, rec, { text = `APPROVED ${JSON.stringify(rec)}`, dir = '-example-app-worktree', session, after = 0, part = 'tool_result', before = [] } = {}) {
  const [w] = workers(s);
  const folder = join(s.cfg, 'projects', dir);
  mkdirSync(folder, { recursive: true });
  const at = new Date(Date.parse(rec.at) + 60e3).toISOString();
  const content = part === 'tool_result' ? { type: 'tool_result', tool_use_id: 'toolu_read1', content: [{ type: 'text', text }] } : part === 'text' ? { type: 'text', text } : { type: part, content: text };
  const rows = [
    { type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_read1', name: 'Bash', input: { command: `node worker.mjs --approved refund ${rec.id}` } }] } },
    { type: part === 'tool_result' ? 'user' : 'assistant', timestamp: at, message: { role: part === 'tool_result' ? 'user' : 'assistant', content: [...before, content] } },
  ];
  // Later work: many 64 KiB entries, as a long session writes after the read.
  const filler = JSON.stringify({ type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(64 * 1024) }] } });
  const later = Array.from({ length: Math.ceil(after / filler.length) }, () => filler);
  writeFileSync(join(folder, `${session ?? w.session}.jsonl`), `${[...rows.map((r) => JSON.stringify(r)), ...later].join('\n')}\n`);
}
const record = (s) => JSON.parse(readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').at(-1));
const READ = (id) => new RegExp(`^refund ${id} answered allow \\(push\\) at \\d\\d:\\d\\d, read by the worker with --approved at \\d\\d:\\d\\d; use not tracked: `, 'm');
const UNUSED = (id) => new RegExp(`^refund ${id} answered allow .*, expired unused: `, 'm');

test('an allow read with --approved before the used mark existed is "read by the worker; use not tracked", never "expired unused" (#1099)', () => {
  const { s, id } = allowed();
  timePasses(s, 2 * 3600e3);
  readInTranscript(s, record(s));
  const out = run(s, ['--pending']).stdout;
  assert.doesNotMatch(out, /expired unused/);
  assert.match(out, READ(id));
});

test('the read is found past 4 MiB of later entries, and in an earlier session of the worker\'s worktree (#1099)', () => {
  {
    const { s, id } = allowed();
    timePasses(s, 2 * 3600e3);
    readInTranscript(s, record(s), { after: 5 * 1024 * 1024 });
    assert.match(run(s, ['--pending']).stdout, READ(id), 'a read followed by 5 MiB');
  }
  const { s, id } = allowed();
  const [w] = workers(s);
  timePasses(s, 2 * 3600e3);
  // An empty item beside the tool result (a null in the content list) stops no read.
  readInTranscript(s, record(s), { dir: folderOf(w.worktree), session: 'feed0001-0000-4000-8000-earlier', before: [null] });
  assert.match(run(s, ['--pending']).stdout, READ(id), 'a read in an earlier session in its worktree folder');
});

test('a transcript APPROVED of another id, another decision or another worker is no read of this allow', () => {
  for (const change of [{ id: 'a-00000000' }, { at: '2026-01-01T00:00:00.000Z' }, { worker: 'other' }]) {
    const { s, id } = allowed();
    timePasses(s, 2 * 3600e3);
    readInTranscript(s, { ...record(s), ...change });
    assert.match(run(s, ['--pending']).stdout, UNUSED(id), JSON.stringify(change));
  }
  // The record quoted inside other output, not as the APPROVED line itself, is no read either; nor the line in Claude's
  // own text (no tool result), nor in a block of another type that has a content (the master's review of #1175).
  for (const over of [(r) => ({ text: `NOT APPROVED: say APPROVED ${JSON.stringify(r)}` }), () => ({ part: 'text' }), () => ({ part: 'tool_use' })]) {
    const { s, id } = allowed();
    timePasses(s, 2 * 3600e3);
    readInTranscript(s, record(s), over(record(s)));
    assert.match(run(s, ['--pending']).stdout, UNUSED(id));
  }
});

// The worker's thread written as map.mjs keeps it, so a take-out can be written (and a wrong one seen).
function mapped(s, wait = PUSH_Q, stamps) {
  map(s, ['init', 'shop-demo']);
  const text = readFileSync(threadFile(s, 'refund'), 'utf8');
  const stamp = /^waiting_stamps: (.*)$/m.exec(text)[1];
  writeFileSync(threadFile(s, 'refund'), text.replace(`waiting_on_owner: ${PUSH_Q}`, `waiting_on_owner: ${wait}`).replace(/^waiting_stamps: .*$/m, `waiting_stamps: ${stamps ?? wait.split(' ;; ').map(() => stamp).join(' ;; ')}`));
}
const waitingLine = (s) => /^waiting_on_owner: (.*)$/m.exec(readFileSync(threadFile(s, 'refund'), 'utf8'))[1];

test("the worker's --approved takes the answered question out of its waiting_on_owner and keeps the others (#1099)", () => {
  const { s, id } = allowed();
  const [w] = workers(s);
  const other = 'which region? [eu | us]';
  mapped(s, `${other} ;; ${PUSH_Q}`);
  const read = run(s, ['--approved', 'refund', id], { ...AS_WORKER, CLAUDE_CODE_SESSION_ID: w.session });
  assert.match(read.stdout, /^APPROVED /);
  assert.equal(read.stderr, '');
  assert.equal(waitingLine(s), other);
  assert.doesNotMatch(run(s, ['--pending']).stdout, new RegExp(`refund ${id} `));
});

// #1122: that allow was given for the earlier ask, so it no longer approves this one either (before, it printed
// APPROVED and only left the question in the thread).
test('an allow older than the question\'s current ask (the same words asked again) is NOT APPROVED and leaves that ask in waiting_on_owner', () => {
  const { s, id } = allowed();
  const [w] = workers(s);
  mapped(s, PUSH_Q, new Date().toISOString());
  const read = run(s, ['--approved', 'refund', id], { ...AS_WORKER, CLAUDE_CODE_SESSION_ID: w.session });
  assert.equal(read.code, 1);
  assert.match(read.stdout, new RegExp(`^NOT APPROVED: ${id} was asked again at `));
  assert.equal(waitingLine(s), PUSH_Q);
});

test("the master's --approved run leaves the worker's waiting_on_owner as it is", () => {
  const { s, id } = allowed();
  const [w] = workers(s);
  mapped(s);
  // Under the worker's session id too, so only the master check keeps the thread as it is.
  assert.match(run(s, ['--approved', 'refund', id], { CLAUDE_CODE_SESSION_ID: w.session }).stdout, /^APPROVED /);
  assert.equal(waitingLine(s), PUSH_Q);
});

test('a read of an older allow does not count for the same question answered again later', () => {
  const { s, id } = allowed();
  assert.equal(run(s, ['--approved', 'refund', id], AS_WORKER).code, 0);
  // The owner answers it again (a newer record); that one nobody read.
  writeFileSync(join(s.data, 'approvals.jsonl'), `${readFileSync(join(s.data, 'approvals.jsonl'), 'utf8')}${allow(id, 10)}`);
  timePasses(s, 2 * 3600e3);
  assert.match(run(s, ['--pending']).stdout, /expired unused/);
});

// A thread with no stamp of the question's own (an older map.mjs) dates the ask by waiting_at, which every write
// moves: that cannot refuse the allow (#1122 refuses only on a real stamp), so the question stays for the owner.
test('a re-ask the allow is older than, dated only by waiting_at, gets a stderr line saying it waits for the owner, never "take it out"', () => {
  const { s, id } = allowed();
  const [w] = workers(s);
  map(s, ['init', 'shop-demo']);
  writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^waiting_stamps: .*$/m, `waiting_at: ${new Date().toISOString()}`));
  const read = run(s, ['--approved', 'refund', id], { ...AS_WORKER, CLAUDE_CODE_SESSION_ID: w.session });
  assert.equal(read.stderr, `${id} stays in thread:refund's waiting_on_owner: it was asked again after this allow, so it waits for the owner's answer to that ask\n`);
});

test('--approved in a session that does not own the thread leaves it as it is and says so', () => {
  const { s, id } = allowed();
  mapped(s);
  const read = run(s, ['--approved', 'refund', id], { ...AS_WORKER, CLAUDE_CODE_SESSION_ID: 'feed0002-0000-4000-8000-notowner' });
  assert.match(read.stdout, /^APPROVED /);
  assert.match(read.stderr, new RegExp(`${id} stays in thread:refund's waiting_on_owner: this session does not own that thread`));
  assert.equal(waitingLine(s), PUSH_Q);
});

test('a folder named *.jsonl in the worktree project folder is skipped, not an error', () => {
  const { s, id } = allowed();
  const [w] = workers(s);
  timePasses(s, 2 * 3600e3);
  mkdirSync(join(s.cfg, 'projects', folderOf(w.worktree), 'x.jsonl'), { recursive: true });
  const res = run(s, ['--pending']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, UNUSED(id));
});

test('--fresh is not held by an allow the worker read with no used mark', () => {
  const s = setup();
  assert.equal(run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD]).code, 0);
  const [w] = workers(s);
  writeFileSync(join(w.worktree, 'refund.md'), 'a refund\n');
  gitIn(w.worktree, 'add', 'refund.md');
  gitIn(w.worktree, 'commit', '-qm', 'feat: refund');
  mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\nowner: ${w.session}\nwaiting_on_owner: ${PUSH_Q}\nwaiting_stamps: ${new Date(Date.now() - 3 * 3600e3).toISOString()}\n---\n# refund\n**Destination:** refunds also reach the ledger\n**Check:** ⏳\n\n## Next\n- tests\n\n## Notes\n- 2026-12-05 10:00 ${w.session}: handoff: the endpoint is done, its tests are next\n`);
  const id = /^refund (a-[0-9a-f]{8}) question /m.exec(run(s, ['--pending']).stdout)[1];
  const rec = { at: new Date(Date.now() - 2 * 3600e3).toISOString(), worker: 'refund', id, kind: 'question', what: PUSH_Q, decision: 'allow', choice: 'push', by: 'owner', via: 'master' };
  writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify(rec)}\n`);
  readInTranscript(s, rec);
  assert.match(run(s, ['--pending']).stdout, READ(id));
  const ok = run(s, ['--fresh', 'refund']);
  assert.equal(ok.code, 0, ok.stderr);
});

// #1122 (PR #1101): the id is checked on the record itself, not only somewhere in the line; and the read is found on a
// transcript's last line though no line break ends it.
test('#1122 an APPROVED of another id beside a mention of this one is no read; a read on a last line with no line break is', () => {
  {
    const { s, id } = allowed();
    timePasses(s, 2 * 3600e3);
    const rec = record(s);
    readInTranscript(s, rec, { text: `${id} waits\nAPPROVED ${JSON.stringify({ ...rec, id: 'a-00000000' })}` });
    assert.match(run(s, ['--pending']).stdout, UNUSED(id));
  }
  const { s, id } = allowed();
  const [w] = workers(s);
  timePasses(s, 2 * 3600e3);
  readInTranscript(s, record(s));
  const f = join(s.cfg, 'projects', '-example-app-worktree', `${w.session}.jsonl`);
  writeFileSync(f, readFileSync(f, 'utf8').trimEnd());
  assert.match(run(s, ['--pending']).stdout, READ(id));
});

// #1454: takeOut reads the questions, then map.mjs writes the rest back: one the worker's thread got in between was lost.
// A preload adds it as map.mjs starts, before its lock, so every run has the bad order.
const NEW_Q = 'which colour? [red | blue]';
function writtenMeanwhile(s, times = 1) {
  const file = join(s.home, 'meanwhile.mjs');
  const left = join(s.home, 'meanwhile-left');
  writeFileSync(left, String(times));
  writeFileSync(file, `import { readFileSync, writeFileSync } from 'node:fs';
const n = Number(readFileSync(${JSON.stringify(left)}, 'utf8'));
if (/map\\.mjs$/.test(process.argv[1] ?? '') && process.argv[2] === 'thread' && n > 0) {
  writeFileSync(${JSON.stringify(left)}, String(n - 1));
  const f = ${JSON.stringify(threadFile(s, 'refund'))};
  writeFileSync(f, readFileSync(f, 'utf8').replace(/^waiting_on_owner: .*$/m, (l) => l + ' ;; ' + n + ' ' + ${JSON.stringify(NEW_Q)}).replace(/^waiting_stamps: .*$/m, (l) => l + ' ;; ' + new Date().toISOString()));
}
`);
  return { NODE_OPTIONS: `--import=${pathToFileURL(file).href}` };
}
const waitingOf = (s) => /^waiting_on_owner: (.*)$/m.exec(readFileSync(threadFile(s, 'refund'), 'utf8'))[1];

test('#1454: a question written while another is taken out is never lost, by --approved and by --withdraw', () => {
  {
    const { s, id } = allowed();
    map(s, ['init', 'shop-demo']);
    const read = run(s, ['--approved', 'refund', id], { ...AS_WORKER, CLAUDE_CODE_SESSION_ID: workers(s)[0].session, ...writtenMeanwhile(s) });
    assert.match(read.stdout, /^APPROVED /, read.stderr);
    assert.equal(waitingOf(s), `1 ${NEW_Q}`);
  }
  const ask = '[อนุมัติ] merge PR #7 into main? [merge | not yet]';
  for (const [times, code, left] of [[1, 0, `1 ${NEW_Q}`], [3, 1, `${ask} ;; 3 ${NEW_Q} ;; 2 ${NEW_Q} ;; 1 ${NEW_Q}`]]) {
    const { s } = allowed();
    map(s, ['init', 'shop-demo']);
    writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(PUSH_Q, ask));
    const r = run(s, ['--withdraw', 'refund', '7', 'merged', 'acme/app'], writtenMeanwhile(s, times));
    assert.equal(r.code, code, r.stderr);
    assert.equal(waitingOf(s), left, 'changed at each of the three tries: the question stays, and nothing is lost');
    assert.equal(/"kind":"withdrawn"/.test(readFileSync(join(s.data, 'approvals.jsonl'), 'utf8')), code === 0);
  }
});

test('#1454: a question the worker took out by itself meanwhile is no failure, and nothing is recorded', () => {
  const { s } = allowed();
  map(s, ['init', 'shop-demo']);
  writeFileSync(join(s.data, 'approvals.jsonl'), '');
  const ask = '[อนุมัติ] merge PR #7 into main? [merge | not yet]';
  writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(PUSH_Q, ask));
  const file = join(s.home, 'gone.mjs');
  writeFileSync(file, `import { readFileSync, writeFileSync } from 'node:fs';
const f = ${JSON.stringify(threadFile(s, 'refund'))};
if (/map\\.mjs$/.test(process.argv[1] ?? '')) writeFileSync(f, readFileSync(f, 'utf8').replace(/^waiting_on_owner: .*$/m, 'waiting_on_owner: null'));
`);
  const r = run(s, ['--withdraw', 'refund', '7', 'merged', 'acme/app'], { NODE_OPTIONS: `--import=${pathToFileURL(file).href}` });
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, '[]\n', '']);
  assert.equal(readFileSync(join(s.data, 'approvals.jsonl'), 'utf8'), '');
});

test("#1454: the master's own --ask of that merge, in no thread, is withdrawn too", () => {
  const s = setup();
  approvals(s);
  const ask = run(s, ['--ask', 'refund', '[อนุมัติ] merge PR #7 into main?', 'merge', 'not yet']);
  assert.equal(ask.code, 0, ask.stderr);
  assert.match(run(s, ['--pending']).stdout, /merge PR #7/);
  const r = run(s, ['--withdraw', 'refund', '7', 'closed', 'acme/app']);
  assert.equal(JSON.parse(r.stdout).length, 1, r.stderr);
  assert.doesNotMatch(run(s, ['--pending']).stdout, /merge PR #7/);
});
