// Owner 2027-01-02: no pane opens by itself; the owner answers approvals by typing at the master.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { catchUp, recordMissed } from '../scripts/missed.mjs';
import { writeJsonAtomic } from '../scripts/lib/io.mjs';
import { questionId } from '../skills/master/scripts/lib/approve.mjs';
import { ASK_IN_PANE } from '../skills/master/scripts/lib/ask-guard.mjs';
import { ROOT, tempDir } from './helpers.mjs';
import { cutLine, HIDDEN, openQuestions } from '../skills/master/scripts/lib/waiting.mjs';
import { render, workerRows } from '../skills/master/scripts/morning-report.mjs';
import { approvals, run, setup, threadFile } from './lib/worker-fixture.mjs';

const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

// Each text that told its reader the owner answers, or a question waits, in the pane. Not listed: a press the pane did get.
const PANE_TEXT = /รอในแท็บ pane|ดูเต็มในแท็บรายงาน|ตอบใน master pane|กด อื่นๆ ของคำถามนั้น|waits in the (?:master )?pane(?! at)[:. ]|answer(?:s|ed) (?:only )?from the master pane|press ส่งซ้ำ in the pane|by the owner in the onscope master pane|pressed in the pane, given|master pane wakes it|stays in the pane;|left the pane, withdrawn|still show in the pane|press in the pane the go line|\(deploys to live\) \[merge \| not yet\]` press|once more in the pane|always show in the pane|vanishes from the pane|that the pane is gone|did not load \(no pane\)|พิมพ์ "|press in (?:the|onscope's) pane[, .]+(?:not by Orca|Orca's)|decided only by the owner's press|only the owner's press decides|every request (?:and question )?is answered in the (?:master )?pane|a pane beside the chat shows every|your press in the master pane|the pane shows it(?: once|;)|a push of it asks the owner in the pane|The master pane shows it on|its pane draws inline|ไม่มีอะไรเปลี่ยน \(\/master\)|waits in the pane|goes to the pane|never reach(?:ed)? the pane/;
const TEXTS = ['rules/master.md', 'skills/master/SKILL.md', 'skills/master/brief.md', 'skills/master/references/approvals.md', 'skills/master/references/worker-rules.md', 'skills/master/scripts/worker.mjs', 'skills/master/scripts/pane-watch.mjs', 'scripts/missed.mjs', 'scripts/broker.mjs', 'scripts/lib/own-texts.mjs', 'skills/map/SKILL.md', 'README.md', 'docs/formats.md', 'mods/master-pane.tsx', 'skills/safety/SKILL.md', 'scripts/lib/quiet-hours.mjs', 'skills/master/scripts/master-start.mjs', ...['README.md', 'skills/orca-bridge/SKILL.md', '.claude-plugin/plugin.json', 'panel/orca-plugin.json', 'panel/panel.tsx'].map((f) => `plugins/orca-bridge/${f}`), ...['ask-guard', 'go', 'gate-asks', 'worker-stall', 'pr-watch', 'waiting'].map((n) => `skills/master/scripts/lib/${n}.mjs`)];
test('AC18.3 no text a session or the owner reads sends the owner to a pane that is not open, or puts quotes round the words to type', () => {
  for (const f of TEXTS) {
    const said = read(f).split('\n').filter((l) => !/^\s*(?:\/\/|\*)/.test(l)).join('\n'); // code comments reach nobody
    assert.doesNotMatch(said, PANE_TEXT, f);
  }
  assert.match(read('skills/master/SKILL.md'), /It exits on a new permission request, an open question,/);
  assert.match(ASK_IN_PANE, /the owner answers only at the master/);
  assert.match(read('rules/master.md'), /No pane opens by itself; `\/master-pane` opens it/);
});

test('AC18.4 the words the master tells the owner to type pass --approve: a request, a question, another choice', () => {
  for (const [name, words, args] of [
    ['request', (a) => `อนุมัติ ${a.req.id}`, (a) => [a.req.id, 'allow']],
    ['question', (a, id) => `อนุมัติ ${id}`, (a, id) => [id, 'allow', 'push']],
    ['another choice', (a, id) => `อนุมัติ ${id} dry run`, (a, id) => [id, 'allow', 'dry run']],
  ]) {
    const s = setup();
    const a = approvals(s, { question: '[อนุมัติ] push feat/refund? [push | dry run | wait]' });
    const id = a.qid.exec(run(s, ['--pending']).stdout)?.[1];
    assert.ok(id, name);
    a.say([a.reply(`[refund] ${a.req.id} git push, ${id} push feat/refund?`), a.prompt(words(a, id))]);
    const r = run(s, ['--approve', 'refund', ...args(a, id)]);
    assert.equal(a.records()[0]?.by, 'owner', `${name}: ${r.stderr}`);
    assert.equal(a.records()[0].decision, name === 'another choice' ? 'deny' : 'allow', name); // #1516: only the first choice approves
  }
});

test('AC18.4 the no the master names is never read as a yes, and a relayed yes approves nothing', () => {
  const s = setup();
  const a = approvals(s);
  const say = (row) => { a.say([a.reply(`refund asks to push (${a.req.id})`), row]); return run(s, ['--approve', 'refund', a.req.id, 'allow']); };
  assert.equal(say(a.prompt(`ไม่อนุมัติ ${a.req.id}`)).code, 1);
  assert.equal(say(a.prompt(`อนุมัติ ${a.req.id}`, { origin: { kind: 'peer', name: 'bot' } })).code, 1);
  assert.equal(a.decision(), null);
  assert.deepEqual(a.records(), []);
});

test('AC18.3 --pending says when a request is more than its line shows, and names the file that holds it whole', () => {
  const s = setup();
  const a = approvals(s);
  const line = (input) => {
    writeFileSync(join(s.data, 'queue', `${a.req.id}.json`), JSON.stringify({ ...a.req, input }));
    return run(s, ['--pending']).stdout.split('\n').find((l) => l.startsWith(`refund ${a.req.id} request `));
  };
  assert.doesNotMatch(line({ command: 'git push', description: 'push' }), /cut:/);
  const long = line({ command: `echo ${'a'.repeat(300)} && rm -rf build` });
  assert.match(long, /then it is denied; cut: longer than shown, read the whole call in \S+\/queue\/1763300000000-4242\.json before you say it\)/);
  // Folded to one line, what follows the comment would read as part of it.
  assert.match(line({ command: 'echo ok # note\nrm -rf build' }), /cut: it has several lines, shown as one/);
  assert.match(line({ command: 'echo ok\u202e' }), /cut: it holds characters that do not show/);
  assert.match(line({ file_path: '/w/a.js', old_string: 'a', new_string: 'b' }), /cut: the change itself is not shown/);
});

test('AC18.5 a request denied unanswered is never offered as a press or a typed yes: ask again live, or a question with no time limit', () => {
  const D = tempDir();
  recordMissed(D, { at: new Date().toISOString(), worker: 'refund', id: '1-1', what: 'Bash: npm publish', why: 'no answer within 600 s' });
  const text = catchUp(D, writeJsonAtomic);
  assert.match(text, /npm publish/);
  assert.match(text, /A yes typed now does not run a denied one\./);
  assert.match(text, /ask it again live, which waits only a short while, or to put it as an \[อนุมัติ\] question in its thread, which has no time limit/);
  assert.doesNotMatch(text, /one press|master pane/);
});

test('AC18.3 the cut mark: 200 characters are whole, 201 are not, and a trailing newline or a path alone marks nothing', () => {
  const mark = (input) => cutLine('/d', { id: '1-1', input });
  assert.equal(mark({ command: 'a'.repeat(200) }), '');
  assert.match(mark({ command: 'a'.repeat(201) }), /longer than shown/);
  assert.equal(mark({ command: `${'a'.repeat(200)}\n` }), '');
  assert.equal(mark({ file_path: '/w/a.js' }), '');
  for (const c of ['\u2028', '\u2029', '\u200b', '\u202e']) assert.match(mark({ command: `echo ok${c}rm` }), /characters that do not show/, c.codePointAt(0).toString(16));
  // The pane's own set, which this .mjs cannot load.
  assert.equal(`/${HIDDEN.source}/g`, /export const HIDDEN = (.*)/.exec(read('mods/lib/requests.ts'))[1]);
});

// The watch the master runs, until it ends: what it printed.
const watch = (s, args = [], secs = 4, { once = ['--once'], said } = {}) => new Promise((res) => {
  const child = spawn(process.execPath, [join(ROOT, 'scripts', 'broker.mjs'), '--watch', ...once, ...args, '--for', String(secs)], { env: { ...s.env, CLAUDE_CODE_SESSION_ID: 'master-sid' } });
  let out = '';
  child.stdout.on('data', (d) => {
    out += d;
    said?.(out);
  });
  child.on('close', () => res(out));
});
// A worker whose thread waits on `waiting`, asked at `at`, with no request queued.
function asking(waiting, at = '2026-11-08T01:00:00.000Z') {
  const s = setup();
  const a = approvals(s);
  rmSync(join(s.data, 'queue', `${a.req.id}.json`));
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(s.data, 'broker.json'), 'utf8')), prWatch: false, inboxPollMs: 50 }));
  const ask = (w, t) => writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${a.w.session}\nwaiting_at: ${t}\nwaiting_stamps: ${w.split(' ;; ').map(() => t).join(' ;; ')}\nwaiting_stamps_at: ${t}\nwaiting_on_owner: ${w}\n---\n# refund\n`);
  ask(waiting, at);
  return { s, ask };
}
// One more worker, web, whose own question shows the watch ran and read the threads.
const WEB = 'which host? [a | b]';
function addWeb(s, more = {}) {
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  writeFileSync(s.registry, JSON.stringify({ ...reg, workers: [...reg.workers, { ...reg.workers[0], name: 'web', thread: 'thread:web', session: 'web-sid', ...more }] }));
  const file = threadFile(s, 'web');
  writeFileSync(file, `---\nid: thread:web\nstatus: waiting\nwaiting_at: 2026-11-08T01:00:00.000Z\nwaiting_on_owner: ${WEB}\n---\n`);
  return file;
}
const PUSH = '[อนุมัติ] push to main? [push | wait]';
const PUSH_ID = questionId(PUSH);

test('AC18.6 the watch says a worker\'s open question once per ask, a re-arm is silent, and an ask with a new stamp is said again', async () => {
  const { s, ask } = asking(PUSH);
  const first = await watch(s, ['--fresh']);
  assert.match(first, new RegExp(`^refund ${PUSH_ID} question \\[อนุมัติ\\] push to main\\? \\[push \\| wait\\]: say it to the owner now .*พิมพ์: อนุมัติ ${PUSH_ID};`, 'm'));
  assert.doesNotMatch(await watch(s), /push to main/);
  ask(PUSH, '2026-11-08T02:00:00.000Z');
  assert.match(await watch(s), /push to main/);
});

test('AC18.6 the watch says a plain question with the words to answer it, and nothing of a review, answered or pressed one', async () => {
  const fork = asking('which region? [eu | us]');
  assert.match(await watch(fork.s, ['--fresh']), /^refund asks the owner which region\? \[eu \| us\]: no approval, .*พิมพ์: @refund <answer>/m);
  const review = asking('[รีวิว] kept the name [keep (แนะนำ) | rename]');
  const answered = asking(PUSH);
  writeFileSync(join(answered.s.data, 'approvals.jsonl'), `${JSON.stringify({ at: '2026-11-08T01:05:00.000Z', worker: 'refund', id: PUSH_ID, kind: 'question', what: PUSH, decision: 'deny', by: 'owner', via: 'master' })}\n`);
  const pressed = asking(PUSH);
  writeFileSync(join(pressed.s.data, 'pane-presses.jsonl'), `${JSON.stringify({ at: '2026-11-08T01:05:00.000Z', worker: 'refund', what: PUSH, choice: 'push', text: 'push', by: 'pane' })}\n`);
  for (const { s } of [review, answered, pressed]) addWeb(s);
  for (const out of await Promise.all([review, answered, pressed].map(({ s }) => watch(s, ['--fresh'])))) {
    assert.match(out, /^web asks the owner which host\?/m, 'the watch ran');
    assert.doesNotMatch(out, /kept the name|push to main/);
  }
});

test('AC18.3 the watch marks a request its line does not show whole, as --pending does', async () => {
  const lines = await Promise.all(['echo ok # note\nrm -rf /tmp/example', `echo ${'a'.repeat(200)}; rm -rf /tmp/example`].map(async (command) => {
    const s = setup();
    const a = approvals(s);
    writeFileSync(join(s.data, 'queue', `${a.req.id}.json`), JSON.stringify({ ...a.req, input: { command } }));
    return (await watch(s, ['--fresh'])).split('\n').find((l) => l.includes(a.req.id));
  }));
  assert.match(lines[0], /then it is denied; cut: it has several lines, shown as one, read the whole call in \S+\.json before you say it\): show it to the owner now/);
  assert.match(lines[1], /cut: longer than shown, read the whole call in /);
});

test('AC18.7 the morning report says in a plain line, no FAIL, that stalls are recorded only while the pane is open', () => {
  const D = tempDir(); // no pane log
  const none = { rows: [] };
  const page = (reg) => render({ workers: workerRows(D, { reg, agents: [], now: 0, prOf: () => '' }), merged: none, open: none, red: none, denied: none, quiet: none, worktrees: none }, { since: 0, now: 0 });
  assert.match(page([{ name: 'refund' }]), /^- ค้าง: บันทึกเฉพาะช่วงที่เปิด \/master-pane/m);
  assert.doesNotMatch(page([{ name: 'refund' }]), /FAIL: .*(?:ค้าง:|stall)/);
  assert.doesNotMatch(page([]), /master-pane/);
});

test('AC18.6 a thread the watch cannot read is said by its path, and the other workers\' questions still are', { skip: process.getuid?.() === 0 && 'root reads every file' }, async () => {
  const { s } = asking(PUSH);
  chmodSync(addWeb(s), 0o000);
  const out = await watch(s, ['--fresh']);
  assert.match(out, /threads\/web\.md could not be read \(EACCES\): a worker's question for the owner may wait there unseen/);
  assert.match(out, /push to main/);
});

test('AC18.6 a thread folder that cannot be read is said; one that is gone, or a stray file, is empty', { skip: process.getuid?.() === 0 && 'root reads every file' }, () => {
  const D = tempDir();
  const w = [{ name: 'web', thread: 'thread:web', session: 'web-sid' }];
  const unread = () => { const u = []; assert.deepEqual(openQuestions(D, w, w, u), []); return u.map(([k]) => k); };
  assert.deepEqual(unread(), []);
  mkdirSync(join(D, 'domains', 'gone'), { recursive: true });
  writeFileSync(join(D, 'domains', '.DS_Store'), 'x');
  assert.deepEqual(unread(), []);
  const dir = join(D, 'domains', 'shop', 'threads');
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o000);
  try {
    assert.deepEqual(unread(), [`ask-unread:${dir}:EACCES`]);
  } finally {
    chmodSync(dir, 0o700);
  }
});

test('AC18.6 a question already said is not said again after its thread could not be read over a re-arm', { skip: process.getuid?.() === 0 && 'root reads every file' }, async () => {
  const { s } = asking(PUSH);
  assert.match(await watch(s, ['--fresh']), /push to main/);
  chmodSync(threadFile(s, 'refund'), 0o000);
  assert.match(await watch(s), /refund\.md could not be read/);
  addWeb(s);
  const other = await watch(s);
  assert.match(other, /which host/, 'it ends on another line, the thread still unread');
  assert.doesNotMatch(other, /refund/);
  chmodSync(threadFile(s, 'refund'), 0o600);
  assert.match(await watch(s, [], 2), /^onscope broker: watch stopped after 2 s/);
});

test('AC18.6 a registry the watch cannot read is said, and a question said before it is not said again', { skip: process.getuid?.() === 0 && 'root reads every file' }, async () => {
  const { s } = asking(PUSH);
  assert.match(await watch(s, ['--fresh']), /push to main/);
  chmodSync(s.registry, 0o000);
  assert.match(await watch(s), /^the watch could not read the workers' questions \(.*one may wait unseen/m);
  chmodSync(s.registry, 0o600);
  assert.match(await watch(s, [], 2), /^onscope broker: watch stopped after 2 s/);
});

test('AC18.6 the master\'s watch leaves the question of another live session\'s worker to that session', async () => {
  const other = '3bd12f4c-0000-4000-8000-00000000c0de';
  const { s } = asking(PUSH);
  addWeb(s, { master: other });
  mkdirSync(join(s.data, 'masters'), { recursive: true });
  writeFileSync(join(s.data, 'masters', `${other}.json`), JSON.stringify({ session: true, sessionId: other }));
  s.session(process.pid, { sessionId: other, kind: 'interactive', entrypoint: 'cli', status: 'idle' });
  const out = await watch(s, ['--fresh']);
  assert.match(out, /push to main/);
  assert.doesNotMatch(out, /which host/);
});

// openQuestions on its own: threads { name: front matter }, records by file name.
const AT = '2026-11-08T01:00:00.000Z';
function reading(threads, files = {}) {
  const D = tempDir();
  mkdirSync(join(D, 'domains', 'shop', 'threads'), { recursive: true });
  for (const [name, front] of Object.entries(threads)) {
    writeFileSync(join(D, 'domains', 'shop', 'threads', `${name}.md`), `---\n${Object.entries({ id: `thread:${name}`, status: 'waiting', waiting_at: AT, ...front }).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n`);
  }
  for (const [name, rows] of Object.entries(files)) writeFileSync(join(D, name), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  return (workers = [REFUND], reg = workers) => openQuestions(D, workers, reg).map((q) => q.what);
}
const REFUND = { name: 'refund', thread: 'thread:refund', session: 'refund-sid' };
const decided = (at, more) => ({ at, worker: 'refund', id: PUSH_ID, kind: 'question', what: PUSH, decision: 'allow', by: 'owner', via: 'master', ...more });
const press = (at, more) => ({ at, worker: 'refund', what: PUSH, choice: 'push', text: 'push', by: 'pane', ...more });
const AFTER = '2026-11-08T01:05:00.000Z';
const BEFORE = '2026-11-08T00:55:00.000Z';

test('AC18.6 only this worker\'s own press on this question since it was asked, not withdrawn, closes a gate', () => {
  const open = (...rows) => reading({ refund: { waiting_on_owner: PUSH } }, { 'pane-presses.jsonl': rows })();
  assert.deepEqual(open(press(AFTER)), []);
  for (const [why, row] of Object.entries({ 'another worker': press(AFTER, { worker: 'web' }), 'another question': press(AFTER, { what: '[อนุมัติ] deploy? [deploy | wait]' }), 'not the pane': press(AFTER, { by: 'x' }), 'before the ask': press(BEFORE) })) assert.deepEqual(open(row), [PUSH], why);
  assert.deepEqual(open(press(AFTER), press(AFTER, { choice: undefined, text: undefined, withdrawn: true })), [PUSH], 'withdrawn');
  assert.deepEqual(open(press(AFTER), press(AFTER, { withdrawn: true }), press(AFTER)), [], 'pressed anew');
});

test('AC18.6 a decision closes a gate since its ask, and with no stamp for the hour --pending counts', () => {
  const open = (at, asked) => reading({ refund: { waiting_on_owner: PUSH, waiting_at: asked } }, { 'approvals.jsonl': [decided(at)] })();
  const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
  assert.deepEqual(open(AFTER, AT), []);
  assert.deepEqual(open(BEFORE, AT), [PUSH], 'an older decision answered an earlier ask');
  assert.deepEqual(open(ago(1)), [], 'no stamp, just decided');
  assert.deepEqual(open(ago(61)), [PUSH], 'no stamp, over an hour ago');
});

test('AC18.6 the watch and --pending agree on a gate with no stamp, just decided', async () => {
  const { s } = asking(PUSH);
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\nstatus: waiting\nwaiting_on_owner: ${PUSH}\n---\n`);
  addWeb(s);
  assert.match(run(s, ['--pending']).stdout, /push to main/);
  writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify(decided(new Date().toISOString(), { decision: 'deny' }))}\n`);
  assert.doesNotMatch(run(s, ['--pending']).stdout, /refund \S+ question/);
  const out = await watch(s, ['--fresh']);
  assert.match(out, /which host/);
  assert.doesNotMatch(out, /push to main/);
});

test('AC18.6 which threads and questions count: a done one\'s gate only, a thread the session wrote that no worker holds, each question once', () => {
  const [fork, other] = ['which region? [eu | us]', 'which colour? [red | blue]'];
  assert.deepEqual(reading({ refund: { status: 'done', waiting_on_owner: `${fork} ;; ${PUSH}` } })(), [PUSH], 'done');
  assert.deepEqual(reading({ refund: { waiting_on_owner: `${PUSH} ;; ${fork} ;; [รีวิว] kept it [keep | drop]` } }, { 'approvals.jsonl': [decided(AFTER)] })(), [fork], 'each judged on its own');
  assert.deepEqual(reading({ refund: { waiting_on_owner: fork } }, { 'pane-presses.jsonl': [press(AFTER, { what: fork })] })(), [fork], 'a plain one is open until its thread drops it');
  const two = reading({ refund: { waiting_on_owner: fork }, extra: { session: 'refund-sid', waiting_on_owner: `${fork} ;; ${other}` }, loose: { session: 'web-sid', waiting_on_owner: PUSH } });
  assert.deepEqual(two(), [fork, other], 'its session\'s other thread, no question twice, no other session\'s');
  assert.deepEqual(two([REFUND], [REFUND, { name: 'extra', thread: 'thread:extra', session: 'extra-sid' }]), [fork], 'a thread another worker holds is that worker\'s');
});

test('AC18.6 each question is judged by its own stamp, and by waiting_at when the stamps are of another write', () => {
  const [other, later] = ['[อนุมัติ] deploy? [deploy | wait]', '2026-11-08T01:10:00.000Z'];
  const open = (tag) => reading({ refund: { waiting_on_owner: `${PUSH} ;; ${other}`, waiting_at: later, waiting_stamps: `${AT} ;; ${later}`, waiting_stamps_at: tag } }, { 'approvals.jsonl': [decided(AFTER)] })();
  assert.deepEqual(open(later), [other], 'answered since its own stamp, before the newer question was asked');
  assert.deepEqual(open(AT), [PUSH, other], 'stamps of an older write');
});

test('AC18.6 a moved worker\'s question is found by its last live session, while the registry names the one it moved from', () => {
  const open = (from) => reading({ extra: { session: 'moved-sid', waiting_on_owner: PUSH } }, { 'last-live.json': [[['refund', [from, 'moved-sid']]]] })();
  assert.deepEqual(open('refund-sid'), [PUSH]);
  assert.deepEqual(open('older-sid'), [], 'a move of an earlier session');
});

test('AC18.6 a question is not said again when its thread went unreadable during the very watch that said it', { skip: process.getuid?.() === 0 && 'root reads every file' }, async () => {
  const { s } = asking(PUSH);
  const file = threadFile(s, 'refund');
  // A plain watch runs on after its line, so the failed read is in it.
  const out = await watch(s, [], 5, { once: [], said: (o) => o.includes('push to main') && chmodSync(file, 0o000) });
  assert.match(out, /push to main[\s\S]*refund\.md could not be read/);
  chmodSync(file, 0o600);
  assert.match(await watch(s, [], 2), /^onscope broker: watch stopped after 2 s/);
});
