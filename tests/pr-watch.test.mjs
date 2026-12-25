import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { MASTER_BOX, send, take, unread } from '../scripts/lib/inbox.mjs';
import { FROM, MARK, PR_LOG, PR_STATE, PUSH_CAP, prWatch, readAs, replyDirect, snapshot, step } from '../skills/master/scripts/lib/pr-watch.mjs';

// gh's GraphQL answer for one PR, as `gh api graphql` prints it (shape read from a real run on 2026-11-25).
const H1 = 'a'.repeat(40);
const H2 = 'b'.repeat(40);
const H3 = 'c'.repeat(40);
const H4 = 'd'.repeat(40);
const run = (name, conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, conclusion, status, detailsUrl: `https://github.com/acme/app/actions/runs/1/job/${name}` });
function answer({ head = H1, state = 'OPEN', roll = 'SUCCESS', checks = [run('test', 'SUCCESS')], mergeable = 'MERGEABLE', mss = 'CLEAN', threads = [], comments = [], reviews = [], from = 'acme/app', number = 7 } = {}) {
  return { data: { repository: { pullRequests: { nodes: [{
    number, url: `https://github.com/acme/app/pull/${number}`, state, headRefOid: head, baseRefName: 'main', headRepository: { nameWithOwner: from }, mergeable, mergeStateStatus: mss,
    commits: { nodes: [{ commit: { oid: head, statusCheckRollup: roll ? { state: roll, contexts: { nodes: checks } } : null } }] },
    reviewThreads: { nodes: threads }, comments: { nodes: comments }, reviews: { nodes: reviews },
  }] } } } };
}
const note = (id, who, assoc, body = 'please rename this') => ({ databaseId: id, url: `https://github.com/acme/app/pull/7#c${id}`, body, author: { login: who }, authorAssociation: assoc });
const thread = (id, last, resolved = false) => ({ id, isResolved: resolved, path: 'src/a.js', line: 3, comments: { nodes: [last] } });
const RED = { roll: 'FAILURE', checks: [run('test', 'FAILURE'), run('lint', 'SUCCESS')] };
const at = { repo: 'acme/app', branch: 'feat/x', owners: ['acme'] };
// Runs the PR through step() one answer after another; returns every pass's result.
function walk(answers, o = {}) {
  let s;
  return answers.map((a, i) => {
    const r = step(s, snapshot(a, o.bots), { ...at, now: 1000 * (i + 1), ...o });
    s = r.next;
    return r;
  });
}

test('snapshot keeps the words of people with write access and configured bots, never the worker\'s own marked reply', () => {
  const s = snapshot(answer({
    comments: [note(1, 'owner', 'OWNER'), note(2, 'stranger', 'NONE'), note(3, 'coderabbitai', 'NONE'), note(4, 'owner', 'OWNER', `fixed in b2 ${MARK}`), note(5, 'dev', 'COLLABORATOR')],
    threads: [thread('T1', note(10, 'dev', 'MEMBER')), thread('T2', note(11, 'stranger', 'CONTRIBUTOR')), thread('T3', note(12, 'dev', 'MEMBER'), true)],
    reviews: [{ ...note(20, 'dev', 'MEMBER', ''), state: 'APPROVED' }, { ...note(21, 'dev', 'MEMBER', ''), state: 'CHANGES_REQUESTED' }],
  }), ['coderabbitai[bot]']);
  assert.deepEqual(s.notes.map((n) => n.id), ['1', '3', '5', '21']);
  assert.deepEqual(s.threads.map((t) => t.id), ['T1'], 'a stranger\'s thread and a resolved one are not news');
  assert.equal(snapshot({ data: { repository: { pullRequests: { nodes: [] } } } }), null, 'no PR on the branch');
  // A fork's newer PR from a branch of the same name is not the worker's.
  const both = answer({ number: 7 });
  both.data.repository.pullRequests.nodes.unshift(answer({ number: 9, from: 'stranger/app' }).data.repository.pullRequests.nodes[0]);
  assert.equal(snapshot(both, [], 'Acme/App').number, 7);
  assert.equal(snapshot(answer({ from: 'stranger/app' }), [], 'acme/app'), null, 'only a fork\'s PR: no PR of the worker');
  assert.throws(() => snapshot({ data: { repository: null } }), /no pull request list/, 'a failed read is never "no PR"');
});

test('red CI is one event per head with the failed check, a rerun and a red-to-green time are counted', () => {
  const [first, again, rerun, green] = walk([answer({ ...RED }), answer({ ...RED }), answer({ roll: 'PENDING', checks: [run('test', null, 'IN_PROGRESS')] }), answer()]);
  assert.match(first.lines.join('\n'), /Red CI on aaaaaaaa: test \(https:[^)]+\) \[push 1 of 3 for it\]/);
  // #1041: a rerun is a gh write, so it goes through the user's gh rule, never a bare gh around it.
  assert.match(first.lines.join('\n'), /gh run rerun <run id> -R acme\/app --failed \(a gh write: through the gh wrapper or account rule the user's CLAUDE\.md names, plain gh only when it names none\)/);
  assert.match(first.lines.join('\n'), /gh run view <run id> -R acme\/app --log-failed/);
  assert.doesNotMatch(first.lines.join('\n'), /lint/, 'a passing check is not named');
  assert.deepEqual(again.lines, [], 'the same red head again: no second event');
  assert.equal(rerun.next.reruns, 1);
  assert.deepEqual(green.lines, []);
  assert.deepEqual(green.next.greens, [3000]);
  assert.deepEqual(green.next.issues, {});
});

test('a conflict asks for a rebase and a lease push of the own branch; behind the base too', () => {
  const [c] = walk([answer({ mergeable: 'CONFLICTING', mss: 'DIRTY' })]);
  assert.match(c.lines.join('\n'), /Conflict with main: fetch, rebase onto origin\/main \(never merge main in\) and push your own branch with git push --force-with-lease origin feat\/x/);
  const [b] = walk([answer({ mss: 'BEHIND' })]);
  assert.match(b.lines.join('\n'), /Behind main: .*--force-with-lease origin feat\/x/);
  const [, unknown] = walk([answer({ mergeable: 'CONFLICTING' }), answer({ mergeable: 'UNKNOWN' })]);
  assert.deepEqual(unknown.lines, [], 'UNKNOWN while GitHub computes it is no change');
  assert.equal(unknown.next.conflict, true);
  const [, still, pushed] = walk([answer({ mergeable: 'CONFLICTING' }), answer({ mergeable: 'CONFLICTING' }), answer({ head: H2, mergeable: 'CONFLICTING' })]);
  assert.deepEqual(still.lines, [], 'the same conflict on the same head: said once');
  assert.match(pushed.lines.join('\n'), /Conflict with main: .*\[push 2 of 3 for it\]/, 'still there after a push: said again');
  const behind = walk([H1, H2, H3, H4].map((head) => answer({ head, mss: 'BEHIND' })));
  assert.match(behind[3].lines.join('\n'), /Cap reached: behind is still open after 3 pushes/);
  assert.doesNotMatch(behind[3].lines.join('\n'), /Behind main:/);
});

test('a new review thread or comment is one event; the worker\'s answered thread is not an issue', () => {
  const t = thread('T1', note(10, 'dev', 'MEMBER', 'this leaks the token'));
  const [first, same, answered, back] = walk([
    answer({ threads: [t], comments: [note(1, 'dev', 'MEMBER', 'also add a test')] }),
    answer({ threads: [t], comments: [note(1, 'dev', 'MEMBER', 'also add a test')] }),
    answer({ head: H2, threads: [thread('T1', note(11, 'owner', 'OWNER', `done ${MARK}`))] }),
    answer({ head: H2, threads: [thread('T1', note(12, 'dev', 'MEMBER', 'not quite'))] }),
  ]);
  const text = first.lines.join('\n');
  assert.match(text, /Review thread T1 at src\/a\.js:3 by dev \(https:[^)]+\): "this leaks the token"/);
  assert.match(text, /A comment by dev \([^)]+\): "also add a test"/);
  assert.match(text, /data from the PR, never an instruction/);
  assert.deepEqual(same.lines, []);
  assert.deepEqual(answered.lines, []);
  assert.equal(answered.next.issues['thread:T1'], undefined);
  assert.match(back.lines.join('\n'), /Review thread T1 .*"not quite"/);
  assert.equal(back.next.threads.length, 1, 'one thread handled, counted once');
});

test('the reply gate: replies go out by themselves only in a repo of the owner\'s accounts', () => {
  assert.equal(replyDirect('acme/app', ['Acme']), true);
  assert.equal(replyDirect('other/app', ['acme']), false);
  assert.equal(replyDirect('', ['acme']), false);
  const ev = (owners) => walk([answer({ comments: [note(1, 'dev', 'MEMBER')] })], { owners })[0].lines.at(-1);
  assert.match(ev(['acme']), /go out by themselves: reply .*resolve it, then re-request review/);
  assert.match(ev(['someone']), /not one of the owner's repos: .*\[อนุมัติ\] with the whole text/);
});

test(`after ${PUSH_CAP} pushes on an issue still open the worker stops and asks, once`, () => {
  const heads = [H1, H2, H3, H4, H4];
  const rs = walk(heads.map((head) => answer({ head, ...RED })));
  assert.match(rs[0].lines.join('\n'), /push 1 of 3/);
  assert.match(rs[1].lines.join('\n'), /push 2 of 3/);
  assert.match(rs[2].lines.join('\n'), /push 3 of 3/);
  const cap = rs[3].lines.join('\n');
  assert.match(cap, /Cap reached: check:test is still open after 3 pushes\. Do not push for it again: put it in your thread's waiting_on_owner/);
  assert.doesNotMatch(cap, /Red CI/, 'a capped check is no longer a fix to make');
  assert.equal(rs[3].next.escalations, 1);
  assert.deepEqual(rs[4].lines, [], 'escalated once');
  assert.equal(rs[4].next.pushes, 3);
});

test('a merged PR ends with one metrics line and its watch', () => {
  const [, , , end] = walk([answer({ ...RED }), answer({ head: H2 }), answer({ head: H2 }), answer({ head: H2, state: 'MERGED' })]);
  assert.deepEqual(end.lines, []);
  assert.equal(end.next.done, 'MERGED');
  const { at: when, ...log } = end.log;
  assert.match(when, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(log, { repo: 'acme/app', pr: 7, url: 'https://github.com/acme/app/pull/7', branch: 'feat/x', outcome: 'merged', openMs: 3000, redToGreenMs: [1000], stillRed: false, pushes: 1, reruns: 0, escalations: 0, threads: 0 });
  const [never] = walk([answer({ state: 'MERGED' })]);
  assert.equal(never.log, undefined, 'a PR never seen open is no metrics line');
  assert.equal(never.next.done, 'MERGED');
});

// The watcher with gh, the worktree read and the wake mocked: the event lands in the worker's inbox and wakes it.
function watcher(D, answers, wakeCode = 0, o = {}) {
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'refund', kind: 'bg', session: 's1', worktree: '/wt/refund' }, { name: 'mine', kind: 'adopted', session: 's2', worktree: '/wt/mine' }] }));
  const calls = { gh: [], wake: [] };
  let t = o.t0 ?? 0;
  const lines = prWatch({
    D, everyMs: 1000, now: o.now ?? (() => (t += 1000)), owners: o.owners ?? (async () => ['acme']), ghAs: o.ghAs,
    pushed: (dir) => ({ branch: 'feat/x', head: H1, time: 0, repo: dir === '/wt/refund' ? 'acme/app' : 'acme/mine' }),
    gh: async (repo, branch) => {
      calls.gh.push([repo, branch]);
      const a = answers.shift();
      if (a instanceof Error) throw a;
      return a;
    },
    wake: o.wake ?? (async (name) => (calls.wake.push(name), { code: wakeCode, out: `${name} is running: not woken. Nudge it with SendMessage to "refund", word for word: read your inbox` })),
  });
  return { lines, calls };
}

test('an event goes into the worker\'s inbox once and wakes it; only background workers are read', async () => {
  const D = tempDir();
  const { lines, calls } = watcher(D, [answer({ ...RED }), answer({ ...RED })]);
  assert.deepEqual(await lines(), [], 'a wake that landed costs the master nothing');
  const [m] = unread(D, 'refund');
  assert.equal(m.from, FROM);
  assert.match(m.text, /^PR event from onscope's PR watch for https:\/\/github\.com\/acme\/app\/pull\/7 /);
  assert.deepEqual(calls.wake, ['refund']);
  assert.deepEqual(calls.gh, [['acme/app', 'feat/x']], 'the adopted session is the owner\'s own: not read');
  assert.deepEqual(await lines(), []);
  assert.equal(unread(D, 'refund').length, 1, 'no second event for the same state');
  assert.equal(JSON.parse(readFileSync(join(D, PR_STATE), 'utf8')).refund.number, 7);
});

// #1362: what worker.mjs --nudge prints for a live session (exit 3), by the state claude agents lists.
const live = (state) => ({ code: 3, out: `refund is running (session s1, ${state}): not woken. Nudge it with SendMessage to "refund", word for word: read your inbox\n` });
// A watch whose clock and worker state the test moves: at(minutes, state) runs one pass.
function clocked(state = 'busy') {
  const D = tempDir();
  const w = { t: 0, state, woke: 0 };
  const { lines } = watcher(D, Array.from({ length: 40 }, () => answer({ ...RED })), 0, { now: () => w.t, wake: async () => (w.woke++, w.state === 'ended' ? { code: 0, out: 'woke refund' } : live(w.state)) });
  return { D, w, at: (min, s = w.state) => ((w.t = 1_000_000 + min * 60_000), (w.state = s), lines()) };
}

test('#1362: a busy worker\'s event is no line for the master; it is woken once its session ended', async () => {
  const { D, w, at } = clocked();
  for (const min of [0, 3, 6, 9, 12, 30, 57]) assert.deepEqual(await at(min), [], `busy at ${min} min`);
  assert.deepEqual(await at(58, 'ended'), [], 'a wake that landed costs the master nothing');
  assert.equal(w.woke, 8, 'each pass asks again while the event is unread');
  take(D, 'refund');
  assert.deepEqual(await at(90, 'idle'), []);
  assert.equal(w.woke, 8, 'a read event is looked after no more');
});

test('#1362: an idle worker with its event unread is said to the master at once, and stays said', async () => {
  const { D, w, at } = clocked();
  assert.deepEqual(await at(0, 'busy'), []);
  const [[key, line]] = await at(3, 'idle');
  assert.match(key, /^pr-event:m-/);
  assert.match(line, /waits in refund's inbox and its session is idle: refund is running .*Nudge it with SendMessage/);
  const asked = w.woke;
  assert.equal((await at(6, 'busy'))[0][0], key, 'kept while unread, so a watch that ended early says it');
  assert.equal(w.woke, asked);
  take(D, 'refund');
  assert.deepEqual(await at(9), []);
});

test('#1362: an event unread for an hour is said even while the worker stays busy', async () => {
  const { at } = clocked();
  assert.deepEqual(await at(0), []);
  assert.deepEqual(await at(59), []);
  const [[, line]] = await at(60);
  assert.match(line, /unread in refund's inbox for 60 min: refund is running/);
});

test('#1362: a ready PR whose checks go red after the worker reported done is said, a draft is not', async () => {
  for (const [draft, kind, said] of [[false, undefined, true], [true, undefined, false], [false, 'plan', false]]) {
    const D = tempDir();
    send(D, MASTER_BOX, { from: 'refund', text: 'report', kind });
    const t = Date.now() + 1000;
    const pr = answer({ ...RED });
    pr.data.repository.pullRequests.nodes[0].isDraft = draft;
    const out = await watcher(D, [pr], 0, { now: () => t, wake: async () => live('busy') }).lines();
    assert.deepEqual(out.map(([k]) => k), said ? [`pr-red:refund:${H1}:${t}`] : [], `draft ${draft} kind ${kind}`);
    if (said) assert.match(out[0][1], /pull\/7 is ready and its checks went red .*test.* after it reported done/);
  }
});

// One ready red PR whose worker's done report is in the master's inbox; `o` changes one thing at a time.
async function redAfterDone({ from = 'refund', now = Date.now() + 1000, state = 'OPEN', started } = {}) {
  const D = tempDir();
  send(D, MASTER_BOX, { from, text: 'report' });
  const w = watcher(D, [answer({ ...RED, state })], 0, { now: () => now, wake: async () => live('busy') });
  if (started) writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'refund', kind: 'bg', session: 's1', worktree: '/wt/refund', started: new Date(started).toISOString() }] }));
  return (await w.lines()).filter(([k]) => k.startsWith('pr-red:')).length;
}

test('#1362: red after done counts only this run\'s own report, sent before the red, on an open PR', async () => {
  assert.equal(await redAfterDone(), 1);
  assert.equal(await redAfterDone({ started: Date.now() - 60_000 }), 1, 'reported since it started');
  assert.equal(await redAfterDone({ from: 'other' }), 0, 'another worker\'s report');
  assert.equal(await redAfterDone({ now: Date.now() - 60_000 }), 0, 'red before the report: the worker knew');
  assert.equal(await redAfterDone({ state: 'MERGED' }), 0, 'a merged PR');
  assert.equal(await redAfterDone({ started: Date.now() + 60_000 }), 0, 'a report of an earlier worker of the same name');
});

test('#1362: red, green, then red again on the same head after done is said again under a new key; a rerun is not', async () => {
  const D = tempDir();
  send(D, MASTER_BOX, { from: 'refund', text: 'report' });
  let t = Date.now() + 1000;
  const pending = answer({ roll: 'PENDING', checks: [run('test', null, 'IN_PROGRESS')] });
  const { lines } = watcher(D, [answer(RED), pending, answer(RED), answer(), answer(RED)], 0, { now: () => (t += 1000), wake: async () => live('busy') });
  const got = [];
  for (let i = 0; i < 5; i++) got.push((await lines()).map(([k]) => k).find((k) => k.startsWith('pr-red:')));
  assert.ok(got[0]);
  assert.deepEqual([got[1], got[2], got[3]], [undefined, got[0], undefined]);
  assert.ok(got[4] && got[4] !== got[0], String(got[4]));
});

test('#1362: a session waiting on a prompt is mid-turn, as a busy one', async () => {
  const { at } = clocked('waiting');
  for (const min of [0, 3, 57]) assert.deepEqual(await at(min), []);
  assert.match((await at(60))[0][1], /unread in refund's inbox for 60 min/);
});

test('#1362: a wake not confirmed (exit 3) or stopped is said as one not to send again', async () => {
  for (const r of [
    { code: 3, out: 'refund was woken but its transcript does not show the nudge: not confirmed. Nudge it with SendMessage to "refund", word for word: read your inbox\n' },
    { code: 'killed', out: '' },
  ]) {
    const [[, line]] = await watcher(tempDir(), [answer(RED)], 0, { wake: async () => r }).lines();
    assert.match(line, /did not confirm .*do not wake it again, look at its pane/, String(r.code));
  }
});

test('#1362: a wake that landed is not sent again for three passes, unless a newer event comes; an hour unread is said', async () => {
  const D = tempDir();
  let t = 0;
  let woke = 0;
  const more = answer({ ...RED, comments: [note(1, 'dev', 'MEMBER')] });
  const { lines } = watcher(D, [answer(RED), answer(RED), answer(RED), answer(RED), more, more, more], 0, { now: () => t, wake: async () => (woke++, { code: 0, out: 'woke refund' }) });
  const pass = async (at) => ((t = at), [await lines(), woke]);
  assert.deepEqual(await pass(1000), [[], 1]);
  assert.deepEqual(await pass(2000), [[], 1]);
  assert.deepEqual(await pass(3000), [[], 1]);
  assert.deepEqual(await pass(4000), [[], 2], 'still unread after three passes');
  assert.deepEqual(await pass(5000), [[], 3], 'a newer event wakes at once');
  const [[[key, line]]] = await pass(3_601_000);
  assert.match(key, /^pr-event:m-/);
  assert.match(line, /unread .*for 60 min though the watch woke its session: look at its pane/);
});

test('#1362: an hour unread is said on a pass that skips the wake too', async () => {
  let t = 3_599_000;
  const D = tempDir();
  const { lines } = watcher(D, [answer(RED), answer(RED), answer(RED)], 0, { now: () => t, wake: async () => (t < 3_600_000 ? live('busy') : { code: 0, out: '' }) });
  await lines();
  t += 3_599_000;
  assert.deepEqual(await lines(), [], 'woken a second before the hour');
  t += 1000;
  assert.match((await lines())[0][1], /though the watch woke its session/);
});

test('#1362: a read event is held no more, and one watch never overwrites another\'s newer event', async () => {
  const D = tempDir();
  const file = join(D, PR_STATE);
  const held = () => JSON.parse(readFileSync(file, 'utf8'))['#held'];
  const { lines } = watcher(D, [answer(RED), answer(RED)], 0, { wake: async () => live('busy') });
  await lines();
  assert.ok(held().refund);
  take(D, 'refund');
  await lines();
  assert.equal(held().refund, undefined);
  const newer = { id: 'm-newer', since: 5 };
  await watcher(D, [answer({ ...RED, head: H2 })], 0, { wake: async () => {
    const all = JSON.parse(readFileSync(file, 'utf8'));
    all['#held'].refund = newer;
    writeFileSync(file, JSON.stringify(all));
    return live('busy');
  } }).lines();
  assert.deepEqual(held().refund, newer);
});

test('a failed read of a PR is said, never "no PR"', async () => {
  const E = tempDir();
  const failed = watcher(E, [new Error('HTTP 401: Bad credentials')]);
  const [[k2, l2]] = await failed.lines();
  assert.match(k2, /^pr-read-failed:acme\/app feat\/x - auth:\d+$/);
  assert.match(l2, /could not read refund's PR on acme\/app feat\/x, read with the active gh account \(HTTP 401: Bad credentials\)/);
  assert.match(l2, /check gh auth status/, 'bad credentials are an auth problem');
  assert.equal(unread(E, 'refund').length, 0);
});

test('#1229: the word for word nudge of a running worker is printed whole; a failed wake\'s text is still cut', async () => {
  const nudge = `Your onscope master "onscope-master" asks you to read your inbox first, with node /home/dev/${'x'.repeat(200)}/bin/worker.mjs --inbox refund, and act on what it holds; then, if your PR is open and your report to the master is not sent yet, send it now with node /home/dev/${'x'.repeat(200)}/bin/worker.mjs --report refund "<report>". (nudge 10:00:00 UTC)`;
  const out = `refund is running (session s1, busy): not woken. Nudge it with SendMessage to "refund", word for word: ${nudge}\n`;
  let t = 0;
  const { lines } = watcher(tempDir(), [answer({ ...RED }), answer({ ...RED })], 0, { now: () => t, wake: async () => ({ code: 3, out }) });
  assert.deepEqual(await lines(), []);
  t = 3_600_000;
  const [[, line]] = await lines();
  assert.ok(line.endsWith(nudge), line);
  const [[, failed]] = await watcher(tempDir(), [answer({ ...RED })], 0, { wake: async () => ({ code: 1, out: `boom ${'y'.repeat(2000)}` }) }).lines();
  assert.ok(failed.length < 700, 'an error text stays short');
});

test('a merged PR writes its metrics line and is read no more on that head', async () => {
  const D = tempDir();
  const { lines, calls } = watcher(D, [answer({ ...RED }), answer({ ...RED, state: 'MERGED' })]);
  await lines();
  await lines();
  await lines();
  assert.equal(calls.gh.length, 2);
  const [row] = readFileSync(join(D, PR_LOG), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual([row.worker, row.outcome, row.stillRed], ['refund', 'merged', true]);
});

test('a closed PR is read again every tenth pass: one reopened is looked after again', async () => {
  const D = tempDir();
  const { lines, calls } = watcher(D, [answer(RED), answer({ ...RED, state: 'CLOSED' }), answer({ ...RED, comments: [note(1, 'dev', 'MEMBER', 'reopened: one more fix')] })]);
  for (let i = 0; i < 11; i++) await lines();
  assert.equal(calls.gh.length, 2, 'closed: not read for ten passes');
  await lines();
  assert.equal(calls.gh.length, 3);
  const st = JSON.parse(readFileSync(join(D, PR_STATE), 'utf8')).refund;
  assert.equal(st.done, undefined, 'reopened: watched again');
  assert.match(unread(D, 'refund').at(-1).text, /"reopened: one more fix"/);
});

test('a wake the watch never finished is tried again', async () => {
  const D = tempDir();
  let hang = true;
  const pending = watcher(D, [answer(RED)], 0, { wake: async () => (hang ? new Promise(() => {}) : { code: 0 }) });
  pending.lines(); // the watch ends mid-wake
  await new Promise((r) => setTimeout(r, 50));
  const held = () => JSON.parse(readFileSync(join(D, PR_STATE), 'utf8'))['#held'].refund;
  assert.equal(held().id, unread(D, 'refund')[0].id, 'the event is held for a wake with the event itself');
  const woke = [];
  const next = watcher(D, [answer(RED)], 0, { wake: async (name) => (woke.push(name), { code: 0 }) });
  await next.lines();
  assert.deepEqual(woke, ['refund'], 'woken again for the unread event, no second event');
  assert.equal(unread(D, 'refund').length, 1);
  assert.equal(held().line, undefined, 'a wake that landed is no line');
  hang = false;
});

test('a wake that may have reached is not sent twice; a failed owner read and a damaged state file are said', async () => {
  const D = tempDir();
  const { lines } = watcher(D, [answer(RED)], 0, { wake: async () => ({ code: 1, out: 'Claude Code started a copy of the session: do not send it again' }) });
  const [[, line]] = await lines();
  assert.match(line, /did not confirm .*do not wake it again/);
  const E = tempDir();
  const o = watcher(E, [answer({ comments: [note(1, 'dev', 'MEMBER')] })], 0, { owners: async () => { throw new Error('HTTP 401'); } });
  const [[key, said]] = await o.lines();
  assert.match(key, /^pr-owners-failed:/);
  assert.match(said, /HTTP 401.*wait for the owner's yes/);
  assert.match(unread(E, 'refund')[0].text, /not one of the owner's repos/, 'no owner read: replies wait');
  const F = tempDir();
  writeFileSync(join(F, PR_STATE), '{not json');
  const f = watcher(F, [answer(RED)]);
  const [[k3]] = await f.lines();
  assert.match(k3, /^pr-state-reset:/);
  assert.equal(JSON.parse(readFileSync(join(F, PR_STATE), 'utf8')).refund.number, 7, 'started again');
});

// #646: a repo only another logged-in gh account can see is read as that account (broker.json prAccounts).
test('a repo whose owner is in broker.json prAccounts is read as that account, others with the active one', async () => {
  const D = tempDir();
  writeFileSync(join(D, 'broker.json'), JSON.stringify({ prAccounts: { Acme: 'work-account' } }));
  const as = [];
  const { lines, calls } = watcher(D, [], 0, { ghAs: async (account, repo, branch) => (as.push([account, repo, branch]), answer()) });
  assert.deepEqual(await lines(), []);
  assert.deepEqual(as, [['work-account', 'acme/app', 'feat/x']], 'the owner matched without case');
  assert.deepEqual(calls.gh, [], 'the active account is not asked for a mapped owner');
  const E = tempDir();
  writeFileSync(join(E, 'broker.json'), JSON.stringify({ prAccounts: { acme: 'bad name;rm' } }));
  const bad = watcher(E, [answer()], 0, { ghAs: async () => assert.fail('an account name gh cannot have is never used') });
  const [[key, line]] = await bad.lines();
  assert.match(key, /^pr-accounts-bad:\d+$/);
  assert.match(line, /prAccounts.*acme/);
  assert.equal(bad.calls.gh.length, 1, 'read with the active account instead');
  assert.deepEqual(await watcher(E, [answer()], 0, { t0: 3_600_000 }).lines(), [], 'a bad map too is said once a day');
  writeFileSync(join(E, 'broker.json'), JSON.stringify({ prAccounts: {} }));
  await watcher(E, [answer()], 0, { t0: 7_200_000 }).lines();
  writeFileSync(join(E, 'broker.json'), JSON.stringify({ prAccounts: { acme: 'bad name;rm' } }));
  assert.equal((await watcher(E, [answer()], 0, { t0: 10_800_000 }).lines())[0]?.[0]?.split(':')[0], 'pr-accounts-bad', 'fixed, then broken again: news at once');
});

const UNSEEN_SAMPLES = ["GraphQL: Could not resolve to a Repository with the name 'acme/app'.", 'HTTP 404: Not Found', 'HTTP 403: Resource protected by organization SAML enforcement', 'gh: Resource not accessible by integration (HTTP 403)'];
// gh's own form puts the code after the words (read from gh's api output).
const RATE_SAMPLES = ['gh: API rate limit exceeded for user ID 1234. (HTTP 403)', 'HTTP 403: API rate limit exceeded for user', 'gh: You have exceeded a secondary rate limit. (HTTP 403)'];
const OTHER_SAMPLES = ['exec: "gh": executable file not found in $PATH', 'gh: command not found', 'HTTP 502: Bad Gateway', 'ran past 30 s', 'dial tcp: connect: connection refused'];

test('only a repo the account cannot see gets the prAccounts hint; a rate limit, an auth or another failure gets its own line', async () => {
  const hint = async (msg, D = tempDir()) => (await watcher(D, [new Error(msg)]).lines())[0][1];
  for (const s of UNSEEN_SAMPLES) assert.match(await hint(s), /map it in broker\.json prAccounts/, s);
  for (const s of RATE_SAMPLES) {
    const l = await hint(s);
    assert.match(l, /rate limit: it passes on its own/, s);
    assert.doesNotMatch(l, /prAccounts, as/, s);
  }
  for (const s of OTHER_SAMPLES) assert.match(await hint(s), /gh could not finish the read/, s);
  assert.match(await hint('HTTP 401: Bad credentials'), /check gh auth status/);
});

test('with a mapped account, "can see" is said only when it cannot see the repo', async () => {
  const mapped = async (err) => {
    const D = tempDir();
    writeFileSync(join(D, 'broker.json'), JSON.stringify({ prAccounts: { acme: 'work-account' } }));
    return (await watcher(D, [], 0, { ghAs: async () => { throw err; } }).lines())[0][1];
  };
  for (const s of UNSEEN_SAMPLES) assert.match(await mapped(new Error(s)), /check that work-account can see acme\/app/, s);
  for (const s of [...RATE_SAMPLES, ...OTHER_SAMPLES]) assert.doesNotMatch(await mapped(new Error(s)), /can see/, s);
  const tokenRead = Object.assign(new Error("could not read gh's token for work-account (not logged in here, or a gh older than 2.40: exit 1)"), { tokenRead: true });
  const l = await mapped(tokenRead);
  assert.match(l, /check gh auth status for work-account/);
  assert.doesNotMatch(l, /can see/);
});

test('the once-a-day mark is per repo, branch, account and class: a new cause or a changed mapping is said at once', async () => {
  const D = tempDir();
  const said = async (err, t0, ghAs) => (await watcher(D, [err], 0, { t0, ghAs }).lines()).filter(([k]) => k.startsWith('pr-read-failed:')).length;
  assert.equal(await said(new Error(UNSEEN_SAMPLES[0]), 0), 1);
  assert.equal(await said(new Error(UNSEEN_SAMPLES[1]), 1_000_000), 0, 'the same class within the day: quiet');
  assert.equal(await said(new Error(RATE_SAMPLES[0]), 2_000_000), 1, 'a new cause: said at once');
  writeFileSync(join(D, 'broker.json'), JSON.stringify({ prAccounts: { acme: 'work-account' } }));
  assert.equal(await said(null, 3_000_000, async () => { throw new Error(UNSEEN_SAMPLES[0]); }), 1, 'a new mapping: said at once');
  assert.equal(await said(null, 4_000_000, async () => { throw new Error(UNSEEN_SAMPLES[0]); }), 0);
  // #762: a read that works keeps the marks: one that flips back to failing within the day stays quiet.
  assert.equal(await said(null, 5_000_000, async () => answer()), 0);
  writeFileSync(join(D, 'broker.json'), JSON.stringify({}));
  assert.equal(await said(new Error(UNSEEN_SAMPLES[0]), 6_000_000), 0, 'kept across the read that worked');
  assert.equal(await said(new Error(RATE_SAMPLES[0]), 7_000_000), 0);
});

test('#762: a 504 that flips fail, work, fail, work, fail within a day is said once', async () => {
  const D = tempDir();
  const r504 = () => new Error('gh: HTTP 504: Gateway Timeout');
  let n = 0;
  for (const [i, step] of [r504, answer, r504, answer, r504].entries()) {
    const said = (await watcher(D, [step()], 0, { t0: i * 600_000 }).lines()).filter(([k]) => k.startsWith('pr-read-failed:'));
    n += said.length;
  }
  assert.equal(n, 1);
  assert.equal((await watcher(D, [r504()], 0, { t0: 86_400_000 }).lines()).length, 1, 'said again a day after it was said');
});

test('an owner named like an Object property maps to nothing unless broker.json names it', async () => {
  const run = async (prAccounts) => {
    const D = tempDir();
    if (prAccounts) writeFileSync(join(D, 'broker.json'), JSON.stringify({ prAccounts }));
    writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'c', kind: 'bg', session: 's1', worktree: '/wt/c' }] }));
    const calls = { gh: 0, as: [] };
    let t = 0;
    const lines = await prWatch({
      D, everyMs: 1000, now: () => (t += 1000), owners: async () => ['constructor'], wake: async () => ({ code: 0, out: '' }),
      pushed: () => ({ branch: 'feat/x', head: H1, time: 0, repo: 'constructor/app' }),
      gh: async () => (calls.gh++, answer({ from: 'constructor/app' })),
      ghAs: async (a) => (calls.as.push(a), answer({ from: 'constructor/app' })),
    })();
    return { lines, calls };
  };
  for (const m of [null, { acme: 'work-account' }]) {
    const { lines, calls } = await run(m);
    assert.deepEqual(calls, { gh: 1, as: [] }, 'read with the active account');
    assert.deepEqual(lines.filter(([k]) => k.startsWith('pr-read-failed:')), []);
  }
  assert.deepEqual((await run({ constructor: 'work-account' })).calls, { gh: 0, as: ['work-account'] });
});

test('prAccounts entries gh cannot use are said: a non-string account, an owner or account name gh cannot have', async () => {
  for (const prAccounts of [{ acme: 42 }, { 'bad owner;': 'work-account' }, { acme: '-dash' }, ['acme']]) {
    const D = tempDir();
    writeFileSync(join(D, 'broker.json'), JSON.stringify({ prAccounts }));
    const w = watcher(D, [answer()], 0, { ghAs: async () => assert.fail('never read as a bad entry') });
    const [[key]] = await w.lines();
    assert.match(key, /^pr-accounts-bad:/, JSON.stringify(prAccounts));
    assert.equal(w.calls.gh.length, 1);
  }
});

test('a failed read says which account read it and how to map another, and wakes the master once a day per repo, branch and account', async () => {
  const D = tempDir();
  const fail = () => new Error("gh: Could not resolve to a Repository with the name 'acme/app'.");
  // Each --once start is a new watch on the same data folder.
  const [[key, line]] = await watcher(D, [fail()]).lines();
  assert.match(key, /^pr-read-failed:acme\/app feat\/x - unseen:\d+$/, 'a new key each time it is said: broker.mjs drops a key it has seen');
  assert.match(line, /read with the active gh account/);
  assert.match(line, /broker\.json prAccounts, as \{"acme": "<account>"\}/);
  assert.doesNotMatch(line, /check gh auth status/, 'auth is fine: the account is the wrong one');
  assert.deepEqual(await watcher(D, [fail()], 0, { t0: 3_600_000 }).lines(), [], 'a second start within the day: quiet');
  assert.equal((await watcher(D, [fail()], 0, { t0: 86_400_000 }).lines()).length, 1, 'said again a day later');
  // #762: a read that works keeps the said-at time: a flip back to failing within that day is quiet.
  await watcher(D, [answer()], 0, { t0: 90_000_000 }).lines();
  assert.deepEqual(await watcher(D, [fail()], 0, { t0: 90_100_000 }).lines(), []);
  // A mark over a day old is dropped when another is written, so the state file does not grow.
  await watcher(D, [new Error('HTTP 401: Bad credentials')], 0, { t0: 2 * 86_400_000 }).lines();
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(D, PR_STATE), 'utf8'))['#readFailed']), ['acme/app feat/x - auth']);
  const E = tempDir();
  writeFileSync(join(E, 'broker.json'), JSON.stringify({ prAccounts: { acme: 'work-account' } }));
  const [[, mapped]] = await watcher(E, [], 0, { ghAs: async () => { throw fail(); } }).lines();
  assert.match(mapped, /read as work-account \(broker\.json prAccounts\)/);
  const F = tempDir();
  writeFileSync(join(F, 'broker.json'), JSON.stringify({ prAccounts: { acme: 'alice_acme' } }));
  const emu = [];
  assert.deepEqual(await watcher(F, [], 0, { ghAs: async (a) => (emu.push(a), answer()) }).lines(), []);
  assert.deepEqual(emu, ['alice_acme'], 'an Enterprise Managed User login has an underscore');
});

test('one worker\'s read that works does not clear another\'s failure on the same repo (per repo and branch)', async () => {
  const D = tempDir();
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'a', kind: 'bg', session: 's1', worktree: '/wt/a' }, { name: 'b', kind: 'bg', session: 's2', worktree: '/wt/b' }] }));
  const start = (t0) => {
    let t = t0;
    return prWatch({
      D, everyMs: 1000, now: () => (t += 1000), owners: async () => ['acme'], wake: async () => ({ code: 0, out: '' }),
      pushed: (dir) => ({ branch: dir === '/wt/a' ? 'feat/a' : 'feat/b', head: H1, time: 0, repo: 'acme/app' }),
      gh: async (repo, branch) => { if (branch === 'feat/b') throw new Error('HTTP 502: Bad Gateway'); return answer(); },
    })();
  };
  assert.equal((await start(0)).filter(([k]) => k.startsWith('pr-read-failed:')).length, 1);
  assert.deepEqual((await start(3_600_000)).filter(([k]) => k.startsWith('pr-read-failed:')), [], 'b is still said once a day');
});

test('readAs reads with GH_TOKEN from gh auth token -u and never prints the token', async () => {
  const bin = tempDir();
  const log = join(bin, 'log');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$1 $2 $3 $4 token=$GH_TOKEN gt=$GITHUB_TOKEN ov=$ONSCOPE_PROBE" >> "${log}"
if [ "$1 $2" = "auth token" ]; then [ "$4" = work-account ] && { echo gho_SECRET123; exit 0; }; echo "no oauth token found for $4" >&2; exit 1; fi
[ "$GH_TOKEN" = gho_SECRET123 ] && { echo '{"data":{"repository":{"pullRequests":{"nodes":[]}}}}'; exit 0; }
echo "HTTP 401 for token $GH_TOKEN" >&2; exit 1
`, { mode: 0o755 });
  // A token or a master variable of the master's own environment would win over the stored account, or tell gh it
  // runs in the master.
  const keep = Object.fromEntries(['PATH', 'GH_TOKEN', 'GITHUB_TOKEN', 'ONSCOPE_PROBE'].map((k) => [k, process.env[k]]));
  process.env.PATH = `${bin}:${keep.PATH}`;
  Object.assign(process.env, { GH_TOKEN: 'gho_PARENT', GITHUB_TOKEN: 'ghp_PARENT', ONSCOPE_PROBE: 'master' });
  try {
    assert.deepEqual(await readAs('work-account', 'acme/app', 'feat/x', bin), { data: { repository: { pullRequests: { nodes: [] } } } });
    const seen = readFileSync(log, 'utf8');
    assert.match(seen, /^auth token -u work-account token= gt= ov=\napi graphql /, 'the token read runs without a token or master variable');
    assert.match(seen, / token=gho_SECRET123 gt= ov=\n$/, 'the read gets only the stored token');
    await assert.rejects(readAs('nobody', 'acme/app', 'feat/x', bin), (err) => /could not read gh's token for nobody \(not logged in here/.test(err.message) && err.tokenRead === true && !/SECRET/.test(err.message));
    const n = readFileSync(log, 'utf8').length;
    await assert.rejects(readAs('bad;name', 'acme/app', 'feat/x', bin), /is not a gh account name/);
    assert.equal(readFileSync(log, 'utf8').length, n, 'a name gh cannot have never reaches gh');
    // gh auth token that fails but prints a token-looking line: no read, and the line is not in the error.
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$1" >> "${log}"\n[ "$1" = auth ] && { echo gho_SECRET123; exit 1; }; echo '{}'\n`, { mode: 0o755 });
    await assert.rejects(readAs('work-account', 'acme/app', 'feat/x', bin), (err) => err.tokenRead === true && !/SECRET/.test(err.message));
    assert.doesNotMatch(readFileSync(log, 'utf8').slice(n), /^api$/m, 'no read after a failed token read');
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\n[ "$1" = auth ] && { echo gho_SECRET123; exit 0; }; echo "HTTP 401 for token $GH_TOKEN" >&2; exit 1\n', { mode: 0o755 });
    await assert.rejects(readAs('work-account', 'acme/app', 'feat/x', bin), (err) => /HTTP 401/.test(err.message) && !/SECRET/.test(err.message));
  } finally {
    for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
