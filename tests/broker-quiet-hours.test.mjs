// Owner 2026-12-11: quiet hours for approvals. Inside broker.json quietHours a worker's request that would wait for the
// owner is answered at once and queued for the morning (quiet-queued.jsonl), never a timeout in missed.jsonl; the
// allow paths (own push, a grant) behave as outside it; "off" and the default change nothing.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { callKey } from '../scripts/missed.mjs';
import { callRef, inQuiet, QUIET_FILE, quietAnswer, quietEnd, quietSince, quietWindow, recordQuiet } from '../scripts/lib/quiet-hours.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const STARTED = '2026-11-01T10:00:00+07:00';
const at = (h, m) => new Date(2026, 11, 11, h, m); // a fixed local clock

test('the window: inside, outside, its ends, across midnight', () => {
  const night = quietWindow('00:00-08:00');
  for (const [h, m] of [[0, 0], [1, 30], [7, 59]]) assert.equal(inQuiet(night, at(h, m)), true, `${h}:${m}`);
  for (const [h, m] of [[8, 0], [12, 0], [23, 59]]) assert.equal(inQuiet(night, at(h, m)), false, `${h}:${m}`);
  const across = quietWindow('22:30-06:15');
  for (const [h, m] of [[22, 30], [23, 59], [0, 0], [3, 0], [6, 14]]) assert.equal(inQuiet(across, at(h, m)), true, `${h}:${m}`);
  for (const [h, m] of [[6, 15], [12, 0], [22, 29]]) assert.equal(inQuiet(across, at(h, m)), false, `${h}:${m}`);
  // The end the answer names: today's when it is still ahead, tomorrow's once past it (a window across midnight).
  assert.equal(quietEnd(night, at(1, 30)).getTime(), at(8, 0).getTime());
  assert.equal(quietEnd(across, at(23, 0)).getTime(), new Date(2026, 11, 12, 6, 15).getTime());
  assert.equal(quietEnd(across, at(3, 0)).getTime(), at(6, 15).getTime());
  assert.match(quietAnswer(across), /^The owner is away until 06:15 \(quiet hours 22:30-06:15\).*waiting_on_owner.*ask again after 06:15\./);
});

test('"off" and no key are no window; a bad value throws, never a guessed window', () => {
  assert.equal(quietWindow('off'), null);
  assert.equal(quietWindow(undefined), null, 'the default is off');
  assert.equal(inQuiet(null, at(1, 0)), false);
  for (const v of ['24:00-08:00', '0:00-08:00', '00:00-08:60', '00:00 - 08:00', '08:00-08:00', 'on', '', null, 8, ['00:00-08:00']]) {
    assert.throws(() => quietWindow(v), /quietHours must/, JSON.stringify(v));
  }
});

test('the ledger: kind queued-quiet, since the mark, a torn line counted and the next record kept whole', () => {
  const D = tempDir();
  writeFileSync(join(D, QUIET_FILE), '{"at":"2026-12-10T18:00:00Z","kind":"queued-quiet","worker":"old","id":"1","what":"Bash: x"}\n{"at":"2026-12-10T19:00:00Z","worker":"w","id":"2","what":"Bash: tor');
  recordQuiet(D, { at: '2026-12-10T20:00:00Z', worker: 'w', id: '3', what: 'Bash: npm publish' });
  const r = quietSince(D, Date.parse('2026-12-10T18:30:00Z'));
  assert.deepEqual(r.rows.map((x) => [x.id, x.kind, x.what]), [['3', 'queued-quiet', 'Bash: npm publish']]);
  assert.equal(r.torn, 1);
  // A later report: the torn line sits before a row an earlier window held, so it was said then and is not said again.
  assert.deepEqual(quietSince(D, Date.parse('2026-12-10T21:00:00Z')), { rows: [], torn: 0 });
  assert.deepEqual(quietSince(tempDir(), 0), { rows: [], torn: 0 });
});

// ---- the broker, as the hook runs it ----
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
function repo() {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git(dir, 'branch', 'feat/a');
  git(dir, 'switch', '-q', '-c', 'fix/mine');
  return dir;
}
const WT = repo();
// A window of local HH:MM `from` to `to` minutes from now, so the broker's own clock is inside it or not.
const hm = (min) => {
  const d = new Date(Date.now() + min * 60_000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
function setup(quietHours, grants = []) {
  const cfg = join(tempDir(), 'cfg');
  const D = join(cfg, 'onscope');
  mkdirSync(D, { recursive: true });
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: 'session-worker-1', worktree: WT, started: STARTED }] }));
  writeFileSync(join(D, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 1, pollMs: 50, ...(quietHours !== undefined && { quietHours }) }));
  writeFileSync(join(D, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { push: 'ask', approvals: 'ask' } }, log: [] })); // approvals ask, stored: the default is judge (#1302).
  writeFileSync(join(D, 'push-grants.jsonl'), grants.map((r) => `${JSON.stringify(r)}\n`).join(''));
  writeFileSync(join(cfg, 'session.jsonl'), '');
  return { D, transcript: join(cfg, 'session.jsonl'), env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg } };
}
function broker(s, command, cwd = WT, session = 'session-worker-1', more = {}) {
  const input = JSON.stringify({ transcript_path: s.transcript, ...more, hook_event_name: 'PermissionRequest', session_id: session, cwd, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command } });
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [BROKER], { env: s.env, input, encoding: 'utf8', timeout: 20_000 });
  return { decision: JSON.parse(r.stdout).hookSpecificOutput.decision, ms: Date.now() - t0, stderr: r.stderr };
}
const rows = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

test('inside quiet hours a request is answered at once with the owner\'s return, queued for the morning, no timeout', () => {
  // The window's end is read once: a minute that turns between the setup and the assert must not change it.
  const end = hm(60);
  const s = setup(`${hm(-60)}-${end}`);
  const r = broker(s, 'npm publish --dry-run');
  assert.equal(r.decision.behavior, 'deny');
  assert.match(r.decision.message, new RegExp(`^The owner is away until ${end} \\(quiet hours .*waiting_on_owner.*ask again after ${end}\\.`));
  assert.doesNotMatch(r.decision.message, /No answer from the owner/);
  assert.equal(rows(join(s.D, 'missed.jsonl')).length, 0, 'not a timeout');
  const [q, ...more] = rows(join(s.D, QUIET_FILE));
  assert.deepEqual(more, []);
  assert.deepEqual([q.kind, q.worker, q.what, q.tool, q.cwd], ['queued-quiet', 'worker-1', 'Bash: npm publish --dry-run', 'Bash', WT]);
  assert.ok(Date.parse(q.until) > Date.now(), q.until);
  assert.equal(existsSync(join(s.D, 'queue')), false, 'never queued, so the pane never shows it');
});

test('inside quiet hours the allow paths behave as today: the worker\'s own push and a granted branch still run', () => {
  const grant = { at: new Date().toISOString(), kind: 'grant', id: 'a-0000beef', worker: 'worker-1', started: STARTED, branches: ['feat/a'], by: 'owner', via: 'master' };
  const s = setup(`${hm(-60)}-${hm(60)}`, [grant]);
  assert.equal(broker(s, 'git push origin fix/mine').decision.behavior, 'allow');
  assert.equal(broker(s, 'git push origin HEAD:feat/a').decision.behavior, 'allow');
  assert.equal(rows(join(s.D, QUIET_FILE)).length, 0);
});

test('inside quiet hours the answer keeps the push switch\'s reason and the split advice, as a timeout\'s does', () => {
  const s = setup(`${hm(-60)}-${hm(60)}`);
  const other = broker(s, 'git push origin HEAD:feat/a');
  assert.match(other.decision.message, /^push auto asks: .+\. The owner is away until /);
  assert.ok(rows(join(s.D, QUIET_FILE)).at(-1).pushAsks, 'the reason is recorded');
  // A merge push with no go: the go's own lead, and the master's to settle, as a timeout's answer says.
  const merge = broker(s, 'git push origin fix/mine:main');
  assert.match(merge.decision.message, /^the merge push waits for a go: .+\. The owner is away until .*Once the master has done what the reason asks, run the same call again\.$/);
  assert.equal(rows(join(s.D, QUIET_FILE)).at(-1).asksBy, 'go');
  // A line the broker cannot split is told so at once, at any hour, and nothing is kept for the morning.
  const kept = rows(join(s.D, QUIET_FILE)).length;
  assert.match(broker(s, 'git commit -qm x; git push origin fix/mine 2>&1 | tail -1').decision.message, /^This call did not run, and the owner was not asked\./);
  assert.equal(rows(join(s.D, QUIET_FILE)).length, kept);
  // One with a gate beside the push waits for the owner.
  const chained = broker(s, 'rm -rf build; git push origin fix/mine 2>&1 | tail -1');
  assert.match(chained.decision.message, /^The owner is away until .*This line joins your own push with other steps/);
});

// #1161: a worker read the owner's "push it", typed in its own session, as the yes and ran the push again; the broker
// cannot tell the owner's words from any other text there, so the answer says the yes goes through the master.
// #1181: a held call with a ref takes a typed yes once --approved records it on a question naming the ref.
test('inside quiet hours the answer says an owner\'s yes typed in the worker\'s session passes nothing by itself: the master or --approved records it, then the same call runs again', () => {
  const grant = { at: new Date().toISOString(), kind: 'grant', id: 'a-0000beef', worker: 'worker-1', started: STARTED, branches: ['feat/a'], by: 'owner', via: 'master' };
  const s = setup(`${hm(-60)}-${hm(60)}`);
  const rest = /: the broker cannot tell the owner's words from any other text in a worker session\. Tell the master in one line, naming the call; the master records the owner's yes \(a push: a push grant, push-grant\.mjs --grant, then run it as git push origin HEAD:<branch>; any other call: the master's --ask and the owner's answer\), and then run the same call again\./;
  const push = broker(s, 'git push origin HEAD:feat/a');
  const other = broker(s, 'npm publish --dry-run');
  for (const r of [push, other]) {
    assert.equal(r.decision.behavior, 'deny');
    assert.match(r.decision.message, rest);
  }
  assert.match(push.decision.message, /If the owner types a yes in your own session, it does not let this call through: /);
  assert.doesNotMatch(push.decision.message, /\(call q-/, 'a push the switch asks about has no ref');
  assert.match(other.decision.message, /A yes the owner types in your own session lets this call through only once worker\.mjs --approved records it on an \[อนุมัติ\] question naming its ref \(below\): /);
  // The master's grant is what lets the re-run through in quiet hours, unchanged; nothing else does.
  writeFileSync(join(s.D, 'push-grants.jsonl'), `${JSON.stringify(grant)}\n`);
  assert.equal(broker(s, 'git push origin HEAD:feat/a').decision.behavior, 'allow');
  assert.equal(broker(s, 'npm publish --dry-run').decision.behavior, 'deny');
});

// #1181: the owner pressed yes in the pane on the worker's [อนุมัติ] question for a held call (--approved printed
// APPROVED), and the same call was held again. The answer names the call's ref; an owner yes recorded on a question that
// names it lets that exact call through once, inside quiet hours too; no yes, another call or a second run stays held.
test('#1181: an owner yes recorded on a question naming the held call\'s ref runs that call once, and no other', () => {
  const s = setup(`${hm(-60)}-${hm(60)}`);
  const first = broker(s, 'curl -s https://qa.example.com');
  assert.equal(first.decision.behavior, 'deny');
  const ref = /\(call (q-[0-9a-f]{12})\)/.exec(first.decision.message)?.[1];
  assert.ok(ref, first.decision.message);
  assert.equal(rows(join(s.D, QUIET_FILE)).at(-1).ref, ref);
  // Another call has its own ref; the same call from another folder too.
  const other = /\(call (q-[0-9a-f]{12})\)/.exec(broker(s, 'curl -s https://other.example.com').decision.message)[1];
  assert.notEqual(other, ref);
  const q = `[อนุมัติ] run the read-only check (call ${ref}) [yes | not yet]`;
  const yes = (fields) => writeFileSync(join(s.D, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'worker-1', id: 'a-0000cafe', kind: 'question', what: q, decision: 'allow', choice: 'yes', by: 'owner', via: 'pane', promptAt: new Date().toISOString(), ...fields })}\n`);
  // Not the owner's, a no, or another worker's: still held.
  for (const f of [{ by: 'master' }, { decision: 'deny', choice: 'not yet' }, { worker: 'worker-2' }, { promptAt: new Date(Date.now() - 2 * 3600_000).toISOString() }]) {
    yes(f);
    assert.equal(broker(s, 'curl -s https://qa.example.com').decision.behavior, 'deny', JSON.stringify(f));
  }
  // A question naming two refs is no yes for either: one yes lets one call through.
  yes({ what: `[อนุมัติ] run both checks (call ${ref}) (call ${other}) [yes | not yet]` });
  assert.equal(broker(s, 'curl -s https://qa.example.com').decision.behavior, 'deny', 'two refs');
  // A yes the owner took back (a later no on the same question) is no yes.
  yes({});
  writeFileSync(join(s.D, 'approvals.jsonl'), `${readFileSync(join(s.D, 'approvals.jsonl'), 'utf8')}${JSON.stringify({ at: new Date().toISOString(), worker: 'worker-1', id: 'a-0000cafe', kind: 'question', what: q, decision: 'deny', by: 'owner', via: 'pane', promptAt: new Date().toISOString() })}\n`);
  assert.equal(broker(s, 'curl -s https://qa.example.com').decision.behavior, 'deny', 'taken back');
  yes({});
  assert.equal(broker(s, 'curl -s https://other.example.com').decision.behavior, 'deny', 'a yes for one call lets no other through');
  assert.equal(broker(s, 'curl -s https://qa.example.com').decision.behavior, 'allow', 'the owner\'s yes runs the call');
  assert.equal(rows(join(s.D, 'approvals.jsonl')).at(-1).proof, 'quiet-yes', 'its use is recorded');
  assert.equal(broker(s, 'curl -s https://qa.example.com').decision.behavior, 'deny', 'once only');
  // The master's --approve on the owner's yes in the master chat counts the same way.
  writeFileSync(join(s.D, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'worker-1', id: 'a-0000feed', kind: 'question', what: q, decision: 'allow', by: 'owner', via: 'master', promptAt: new Date().toISOString() })}\n`);
  assert.equal(broker(s, 'curl -s https://qa.example.com').decision.behavior, 'allow');
});

test('#1181: a yes pressed before the call was held, or for a ref this worker was never given, lets nothing through', () => {
  const s = setup(`${hm(-60)}-${hm(60)}`);
  const ref = /\(call (q-[0-9a-f]{12})\)/.exec(broker(s, 'curl -s https://qa.example.com').decision.message)[1];
  const press = (at, worker = 'worker-1') => writeFileSync(join(s.D, 'approvals.jsonl'), `${JSON.stringify({ at, worker, id: 'a-0000cafe', kind: 'question', what: `[อนุมัติ] run it (call ${ref}) [yes | no]`, decision: 'allow', by: 'owner', via: 'pane', promptAt: at })}\n`);
  press(new Date(Date.now() - 60_000).toISOString());
  assert.equal(broker(s, 'curl -s https://qa.example.com').decision.behavior, 'deny', 'pressed before the hold');
  // Another worker running the same call, with the same ref, on worker-1's yes or on its own yes before its own hold.
  const reg = JSON.parse(readFileSync(join(s.D, 'workers.json'), 'utf8'));
  reg.workers.push({ name: 'worker-2', session: 'session-worker-2', worktree: WT, started: STARTED });
  writeFileSync(join(s.D, 'workers.json'), JSON.stringify(reg));
  const before = new Date().toISOString();
  press(before);
  assert.equal(broker(s, 'curl -s https://qa.example.com', WT, 'session-worker-2').decision.behavior, 'deny', 'worker-1\'s yes');
  press(before, 'worker-2');
  assert.equal(broker(s, 'curl -s https://qa.example.com', WT, 'session-worker-2').decision.behavior, 'deny', 'worker-2 was never held before the yes');
  // A changed command is another call, so worker-1's yes does not pass it either.
  press(new Date().toISOString());
  assert.equal(broker(s, 'curl -s https://qa.example.com/x').decision.behavior, 'deny');
});

// #1316: the owner's words typed in the worker's session after the yes hold the call; so does a transcript that cannot be read.
test('#1316: a message typed after the yes on a held call holds it; a yes, a peer or none does not', () => {
  const CMD = 'curl -s https://qa.example.com';
  const s = setup(`${hm(-60)}-${hm(60)}`);
  const ref = /\(call (q-[0-9a-f]{12})\)/.exec(broker(s, CMD).decision.message)[1];
  const at = new Date().toISOString();
  const file = join(s.D, 'session.jsonl');
  const say = (text, kind = 'human') => writeFileSync(file, text === undefined ? '' : `${JSON.stringify({ type: 'user', origin: { kind }, promptSource: 'typed', message: { content: text }, timestamp: new Date(Date.parse(at) + 1).toISOString() })}\n`);
  let also = ''; // more lines of approvals.jsonl, after the yes
  const decide = (...to) => {
    const path = to.length ? to[0] : file;
    writeFileSync(join(s.D, 'approvals.jsonl'), `${JSON.stringify({ at, worker: 'worker-1', id: 'a-0000cafe', kind: 'question', what: `[อนุมัติ] run it (call ${ref}) [yes | no]`, decision: 'allow', choice: 'yes', by: 'owner', via: 'pane', promptAt: at })}\n${also}`);
    return broker(s, CMD, WT, 'session-worker-1', { transcript_path: path }).decision.behavior;
  };
  for (const [text, kind, want] of [['please stop', 'human', 'deny'], ['ขอบคุณ', 'human', 'deny'], ['ok', 'human', 'allow'], ['stop', 'peer', 'allow'], [undefined, undefined, 'allow']]) {
    say(text, kind);
    assert.equal(decide(), want, String(text));
  }
  for (const path of [join(s.D, 'gone.jsonl'), '', undefined]) assert.equal(decide(path), 'deny', `unreadable: ${path}`);
  // An answer to another question since: known by its press or its record, whether or not that question is still open.
  const push = { at: new Date(Date.parse(at) + 1).toISOString(), worker: 'worker-1', what: '[อนุมัติ] push the branch [push | later]', choice: 'push', text: 'push', by: 'pane' };
  for (const text of ['push', 'push the branch → push']) {
    say(text);
    writeFileSync(join(s.D, 'pane-presses.jsonl'), '');
    assert.equal(decide(), 'deny', `${text}, no such answer`);
    writeFileSync(join(s.D, 'pane-presses.jsonl'), `${JSON.stringify(push)}\n`);
    assert.equal(decide(), 'allow', text);
  }
  // A bare no to another held call's question, whose choices are this one's.
  say('no');
  assert.equal(decide(), 'deny', 'a no to this call');
  writeFileSync(join(s.D, 'pane-presses.jsonl'), `${JSON.stringify({ ...push, what: '[อนุมัติ] run the other one (call q-0123456789ab) [yes | no]', choice: 'no', text: 'no' })}\n`);
  assert.equal(decide(), 'allow', 'a no to the other call');
  // The pane holds that no in a set: the bare no typed meanwhile is the owner's own, not the set's late copy.
  writeFileSync(join(s.D, 'pane-presses.jsonl'), `${JSON.stringify({ ...push, what: '[อนุมัติ] run the other one (call q-0123456789ab) [yes | no]', choice: 'no', text: 'คำตอบทุกข้อ (2): 1. run the other one (call q-0123456789ab) → no ;; 2. push the branch → push' })}\n`);
  assert.equal(decide(), 'deny', 'a no typed while the pane holds a set');
  // --approved ran on the other question and recorded that bare no as its answer: the record clears nothing.
  const other = { at: new Date(Date.parse(at) + 2).toISOString(), worker: 'worker-1', id: 'a-0000beef', kind: 'question', what: '[อนุมัติ] run the other one (call q-0123456789ab) [yes | no]', decision: 'deny', choice: 'no', by: 'owner', via: 'pane', promptAt: new Date(Date.parse(at) + 1).toISOString() };
  also = `${JSON.stringify(other)}\n`;
  for (const presses of ['', readFileSync(join(s.D, 'pane-presses.jsonl'), 'utf8')]) {
    writeFileSync(join(s.D, 'pane-presses.jsonl'), presses);
    assert.equal(decide(), 'deny', `a no recorded as the other question's answer${presses ? ', the set held' : ''}`);
  }
});

// PR #1188 security review: the ref is 48 bits, so a worker could grind a second call whose ref collides with an
// approved one's. The hold is matched on the call's whole key: a held row with the same ref but another call's key (as a
// collision leaves it) lets nothing through.
test('#1181: a held row with the ref but another call\'s key, as a ref collision leaves it, lets nothing through', () => {
  const s = setup(`${hm(-60)}-${hm(60)}`);
  const first = broker(s, 'curl -s https://qa.example.com');
  const ref = /\(call (q-[0-9a-f]{12})\)/.exec(first.decision.message)[1];
  const held = rows(join(s.D, QUIET_FILE)).at(-1);
  assert.match(held.key, /^[0-9a-f]{64}$/, 'the row keeps the whole key');
  writeFileSync(join(s.D, QUIET_FILE), `${JSON.stringify({ ...held, key: '0'.repeat(64) })}\n`);
  const at = new Date().toISOString();
  writeFileSync(join(s.D, 'approvals.jsonl'), `${JSON.stringify({ at, worker: 'worker-1', id: 'a-0000cafe', kind: 'question', what: `[อนุมัติ] run it (call ${ref}) [yes | no]`, decision: 'allow', by: 'owner', via: 'pane', promptAt: at })}\n`);
  assert.equal(broker(s, 'curl -s https://qa.example.com').decision.behavior, 'deny');
});

// PR #1188 master review: each way a yes must not pass, one case each; held rows written directly where the broker's
// own answer cannot make them (a push the switch asks about, an older hold, two keys under one ref).
test('#1181: a no choice, a request record, a push the switch asks about, a stale or early press, a later start, a re-ask or two held keys let nothing through', () => {
  const CMD = 'curl -s https://qa.example.com';
  const iso = (ms) => new Date(ms).toISOString();
  const key = callKey('Bash', { command: CMD }, WT);
  const ref = callRef(key);
  const q = `[อนุมัติ] run the read-only check (call ${ref}) [yes | not yet]`;
  const fresh = () => {
    const s = setup(`${hm(-60)}-${hm(60)}`);
    const held = (at, k = key, r = ref, more = {}) => writeFileSync(join(s.D, QUIET_FILE), `${existsSync(join(s.D, QUIET_FILE)) ? readFileSync(join(s.D, QUIET_FILE), 'utf8') : ''}${JSON.stringify({ at: iso(at), kind: 'queued-quiet', worker: 'worker-1', id: `${at}-1`, what: `Bash: ${CMD}`, tool: 'Bash', cwd: WT, key: k, ref: r, ...more })}\n`);
    const yes = (at, fields = {}) => writeFileSync(join(s.D, 'approvals.jsonl'), `${JSON.stringify({ at: iso(at), worker: 'worker-1', id: 'a-0000cafe', kind: 'question', what: q, decision: 'allow', choice: 'yes', by: 'owner', via: 'pane', promptAt: iso(at), ...fields })}\n`);
    return { s, held, yes, run: (cmd = CMD) => broker(s, cmd).decision.behavior };
  };
  const now = Date.now();
  // The control: a hold and a later yes run the call.
  let c = fresh();
  c.held(now - 60_000);
  c.yes(now - 30_000);
  assert.equal(c.run(), 'allow', 'control');
  // The master's --approve recorded with the second choice is no yes, whatever its decision field says.
  c = fresh();
  c.held(now - 60_000);
  c.yes(now - 30_000, { via: 'master', choice: 'not yet', promptAt: undefined });
  assert.equal(c.run(), 'deny', 'choice not yet');
  // An owner allow of kind request holding the tag is no answer to a question.
  c = fresh();
  c.held(now - 60_000);
  c.yes(now - 30_000, { kind: 'request' });
  assert.equal(c.run(), 'deny', 'kind request');
  // A push the switch asks about keeps its own path, even with a held row and a yes naming its computed ref.
  c = fresh();
  const PUSH = 'git push origin HEAD:feat/a';
  const pkey = callKey('Bash', { command: PUSH }, WT);
  c.held(now - 60_000, pkey, callRef(pkey), { pushAsks: 'push auto asks' });
  c.yes(now - 30_000, { what: `[อนุมัติ] push it (call ${callRef(pkey)}) [yes | not yet]` });
  assert.equal(c.run(PUSH), 'deny', 'push with a switch reason');
  // A press 61 minutes old, after an older hold: past the hour.
  c = fresh();
  c.held(now - 2 * 3600_000);
  c.yes(now - 61 * 60_000);
  assert.equal(c.run(), 'deny', '61 minutes old');
  // A press at exactly the hold's time is not after it.
  c = fresh();
  const t = now - 60_000;
  c.held(t);
  c.yes(t);
  assert.equal(c.run(), 'deny', 'press at the hold');
  // The worker started after the hold (a name used again after --end): the old hold is not this worker's.
  c = fresh();
  c.held(now - 120_000);
  c.yes(now - 30_000);
  const reg = JSON.parse(readFileSync(join(c.s.D, 'workers.json'), 'utf8'));
  reg.workers[0].started = iso(now - 90_000);
  writeFileSync(join(c.s.D, 'workers.json'), JSON.stringify(reg));
  assert.equal(c.run(), 'deny', 'started after the hold');
  // The master asked the question again after the yes: the yes answered the earlier ask. An ask before it is answered.
  c = fresh();
  c.held(now - 60_000);
  c.yes(now - 30_000);
  writeFileSync(join(c.s.D, 'asks.jsonl'), `${JSON.stringify({ at: iso(now - 40_000), worker: 'worker-1', id: 'a-0000cafe', what: q })}\n`);
  assert.equal(c.run(), 'allow', 'asked before the yes');
  c = fresh();
  c.held(now - 60_000);
  c.yes(now - 30_000);
  writeFileSync(join(c.s.D, 'asks.jsonl'), `${JSON.stringify({ at: iso(now - 10_000), worker: 'worker-1', id: 'a-0000cafe', what: q })}\n`);
  assert.equal(c.run(), 'deny', 'asked again after the yes');
  // #1122: a later ask of another worker, or of another id, is no re-ask of this yes.
  for (const [label, row] of [['another worker', { worker: 'worker-2', id: 'a-0000cafe' }], ['another id', { worker: 'worker-1', id: 'a-0000beef' }]]) {
    c = fresh();
    c.held(now - 60_000);
    c.yes(now - 30_000);
    writeFileSync(join(c.s.D, 'asks.jsonl'), `${JSON.stringify({ at: iso(now - 10_000), what: q, ...row })}\n`);
    assert.equal(c.run(), 'allow', label);
  }
  // #1122: an asks.jsonl that exists but cannot be read may hold a re-ask, so the call stays held (fail closed).
  c = fresh();
  c.held(now - 60_000);
  c.yes(now - 30_000);
  mkdirSync(join(c.s.D, 'asks.jsonl'));
  assert.equal(c.run(), 'deny', 'asks.jsonl unreadable');
  // Two held calls under one ref (forced here): the question cannot say which, so neither runs.
  c = fresh();
  c.held(now - 60_000);
  c.held(now - 50_000, '0'.repeat(64));
  c.yes(now - 30_000);
  assert.equal(c.run(), 'deny', 'two keys under one ref');
});

// PR #1188 master review: a torn last line in approvals.jsonl must not swallow the yes's use record, or the yes would
// read as unused and run the call again.
test('#1181: a yes followed by a torn line runs the call once only', () => {
  const s = setup(`${hm(-60)}-${hm(60)}`);
  const ref = /\(call (q-[0-9a-f]{12})\)/.exec(broker(s, 'curl -s https://qa.example.com').decision.message)[1];
  const at = new Date().toISOString();
  writeFileSync(join(s.D, 'approvals.jsonl'), `${JSON.stringify({ at, worker: 'worker-1', id: 'a-0000cafe', kind: 'question', what: `[อนุมัติ] run it (call ${ref}) [yes | no]`, decision: 'allow', by: 'owner', via: 'pane', promptAt: at })}\n{"at":"${at}","worker":"wor`);
  assert.equal(broker(s, 'curl -s https://qa.example.com').decision.behavior, 'allow');
  assert.equal(broker(s, 'curl -s https://qa.example.com').decision.behavior, 'deny', 'once only');
});

test('inside quiet hours a ledger that cannot be written leaves the request waiting as usual, so it is never lost unseen', () => {
  const s = setup(`${hm(-60)}-${hm(60)}`);
  mkdirSync(join(s.D, QUIET_FILE)); // a folder where the file goes: the record fails
  const r = broker(s, 'npm publish --dry-run');
  assert.match(r.decision.message, /No answer from the owner within 1 s/);
  assert.match(r.stderr, /quiet-hours call was not recorded, so it waits as usual/);
  assert.equal(rows(join(s.D, 'missed.jsonl')).length, 1);
});

test('outside quiet hours, with "off" and with no key, a request waits and times out as today', () => {
  for (const quiet of [`${hm(60)}-${hm(120)}`, 'off', undefined]) {
    const s = setup(quiet);
    const r = broker(s, 'npm publish --dry-run');
    assert.match(r.decision.message, /No answer from the owner within 1 s/, String(quiet));
    assert.ok(r.ms >= 1000, `${quiet}: it waited`);
    assert.equal(rows(join(s.D, 'missed.jsonl')).length, 1, String(quiet));
    assert.equal(rows(join(s.D, QUIET_FILE)).length, 0, String(quiet));
  }
});

test('a quietHours the broker cannot read denies with the reason, as a bad timeoutSeconds does', () => {
  const s = setup('08:00-08:00');
  const r = broker(s, 'npm publish --dry-run');
  assert.equal(r.decision.behavior, 'deny');
  assert.match(r.decision.message, /could not queue this request \(broker\.json quietHours must start and end at different times/);
});
