// worker.mjs tests, part of the split of tests/worker.test.mjs (#873); the shared fakes and helpers are in tests/lib/worker-fixture.mjs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { mergeLabel, mergeYes } from '../skills/master/scripts/lib/approve.mjs';
import { setup, run, workers, listAgents, resumes, threadFile, NO_THREAD, PUSH_Q, approvals, pressRows, peerReady, MERGE_Q, inboxRows, AS_WORKER } from './lib/worker-fixture.mjs';

// #763: a peer's message no longer hides an older yes, so a yes typed before an id was asked must not approve it.
test('--approve allow refuses a typed yes from before the request was asked, and records a mid-turn yes as such', () => {
  const s = setup();
  const a = approvals(s);
  const fresh = { ...a.req, id: `${Date.now() - 60_000}-4243`, nonce: 'e'.repeat(32) };
  writeFileSync(join(s.data, 'queue', `${fresh.id}.json`), JSON.stringify(fresh));
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  a.say([{ ...a.reply(`refund asks to push (${fresh.id})`), timestamp: ago(3 * 60_000) }, a.prompt(`อนุมัติ ${fresh.id}`, { timestamp: ago(2 * 60_000) })]);
  const r = run(s, ['--approve', 'refund', fresh.id, 'allow']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, new RegExp(`from before ${fresh.id} was asked`));
  assert.deepEqual(a.records(), []);
  const midTurn = { type: 'attachment', timestamp: ago(0), attachment: { type: 'queued_command', prompt: `อนุมัติ ${fresh.id}`, commandMode: 'prompt', origin: { kind: 'human' }, humanTurn: true, timestamp: ago(10_000) } };
  a.say([a.reply(`refund asks to push (${fresh.id})`), midTurn]);
  const ok = run(s, ['--approve', 'refund', fresh.id, 'allow']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.deepEqual([a.records()[0].promptSource, a.records()[0].promptAt], ['mid-turn', midTurn.attachment.timestamp]);
});

// #763: a question with no recorded ask time cannot date the yes, so a yes a peer's message came after is refused: it may
// be an old yes naming the id, typed before the question was asked. The same yes as the last prompt still approves.
test('--approve allow on a question with no ask time refuses a yes a peer message came after', () => {
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  const yes = a.prompt(`อนุมัติ ${id}`, { timestamp: new Date(Date.now() - 5 * 60_000).toISOString() });
  const peer = { type: 'user', isMeta: true, origin: { kind: 'peer', from: 'uds:/tmp/cc-socks/1.sock' }, promptSource: 'system', message: { role: 'user', content: 'refund: ready' }, timestamp: new Date().toISOString() };
  a.say([a.reply(`refund: ${PUSH_Q} (${id})`), yes, peer]);
  listAgents(s, []);
  const r = run(s, ['--approve', 'refund', id, 'allow']);
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, new RegExp(`when ${id} was asked is not recorded`));
  assert.deepEqual(a.records(), []);
  // A task notification written as a user entry (no prompt to isPrompt) after the old yes is refused the same way.
  const note = { type: 'user', origin: { kind: 'task-notification' }, promptSource: 'system', message: { role: 'user', content: '<task-notification>done</task-notification>' }, timestamp: new Date().toISOString() };
  a.say([a.reply(`refund: ${PUSH_Q} (${id})`), yes, note]);
  assert.equal(run(s, ['--approve', 'refund', id, 'allow']).code, 1, 'a notification entry after the old yes');
  assert.deepEqual(a.records(), []);
  a.say([a.reply(`refund: ${PUSH_Q} (${id})`), yes]);
  const ok = run(s, ['--approve', 'refund', id, 'allow']);
  assert.equal(ok.code, 0, ok.stderr);
});

// #737: an open push-grant ask (push-grant.mjs --ask) waits beside the broker's requests, so a plain yes after a reply
// that showed both proves neither, and the worker's name alone is no yes for its request.
test('--approve allow is refused on a plain yes after a reply that showed an open push-grant ask too', () => {
  const s = setup();
  const a = approvals(s);
  writeFileSync(join(s.data, 'push-grants.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), kind: 'ask', id: 'a-0badf00d', worker: 'refund', started: '2026-11-01T10:00:00+07:00', branches: ['feat/x'] })}\n`);
  for (const yes of ['yes', 'refund อนุมัติ']) {
    a.say([a.reply(`refund asks to run git push (1763300000000-4242); refund a-0badf00d push grant: feat/x. อนุมัติไหม?`), a.prompt(yes)]);
    const res = run(s, ['--approve', 'refund', a.req.id, 'allow']);
    assert.equal(res.code, 1, yes);
    assert.equal(a.decision(), null, yes);
  }
  // The worker's own open ask is one more of its items, even when the reply showed the request alone: its name is no yes.
  writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/ ;; .*$/m, ''));
  a.say([a.reply(`refund asks to run git push (1763300000000-4242). อนุมัติไหม?`), a.prompt('refund อนุมัติ')]);
  const own = run(s, ['--approve', 'refund', a.req.id, 'allow']);
  assert.equal(own.code, 1, 'refund อนุมัติ with its own grant ask open');
  assert.match(own.stderr, /waits on a-0badf00d too/, 'the grant ask is its one other item');
  // The ask's id is refund's own, never "no listed worker's".
  a.say([a.reply(`refund asks to run git push (1763300000000-4242). อนุมัติไหม?`), a.prompt('refund (a-0badf00d) อนุมัติ')]);
  const beside = run(s, ['--approve', 'refund', a.req.id, 'allow']);
  assert.equal(beside.code, 1);
  assert.doesNotMatch(beside.stderr, /no listed worker's/, 'the grant ask is known as refund\'s');
  a.say([a.reply(`refund asks to run git push (1763300000000-4242); refund a-0badf00d push grant: feat/x.`), a.prompt('อนุมัติ 1763300000000-4242')]);
  assert.equal(run(s, ['--approve', 'refund', a.req.id, 'allow']).code, 0, 'the yes that names the request');
});

// #425 comment: the owner's yes, then a background task's notification before the master ran --approve. The notification
// is Claude Code's own, not a message from anyone: it does not hide the owner's yes.
test('--approve allow takes the owner\'s yes when a task notification landed after it', () => {
  const s = setup();
  const a = approvals(s);
  const notice = (n) => a.prompt(`<task-notification>\n<task-id>b${n}</task-id>\n<status>completed</status>\n</task-notification>`, { origin: { kind: 'task-notification', producer: 'session-task' }, promptSource: 'system' });
  a.say([a.reply('refund asks to run git push (1763300000000-4242). อนุมัติไหม?'), a.prompt('อนุมัติ'), notice(1), a.reply('a job ended'), notice(2)]);
  const res = run(s, ['--approve', 'refund', a.req.id, 'allow']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(a.decision(), `allow ${a.req.nonce}`);
  const [r] = a.records();
  assert.equal(r.by, 'owner');
  assert.equal(r.prompt, 'อนุมัติ');
});

test('--approve deny needs no yes from the owner, and is recorded as the master\'s', () => {
  const s = setup();
  const a = approvals(s);
  a.say([a.reply('checking'), { type: 'user', isMeta: true, origin: { kind: 'peer' }, promptSource: 'system', message: { role: 'user', content: 'x' }, timestamp: new Date().toISOString() }]);
  const res = run(s, ['--approve', 'refund', a.req.id, 'deny']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(a.decision(), 'deny');
  assert.equal(a.records()[0].by, 'master');
  // Decided once: a second run changes nothing.
  assert.match(run(s, ['--approve', 'refund', a.req.id, 'deny']).stderr, /refund's 1763300000000-4242 was decided already \(deny by master at \S+\): nothing changed/);
});

// #611: --approve reads a named yes beside other orders with every worker's name, the worker's other items and each
// waiting id's worker, as ownerProof needs them.
test('--approve allow takes a named yes beside other orders, read with every worker, the worker\'s other items and each id\'s worker', () => {
  const s = setup();
  const a = approvals(s);
  assert.equal(run(s, ['--repo', s.repo, '--name', 'other', ...NO_THREAD]).code, 0);
  const other = workers(s).find((x) => x.name === 'other');
  const theirs = { ...a.req, id: '1763300000001-4343', worker: 'other', session: other.session, cwd: other.worktree };
  writeFileSync(join(s.data, 'queue', `${theirs.id}.json`), JSON.stringify(theirs));
  // refund waits on its [อนุมัติ] question too: its name alone does not say which.
  a.say([a.reply('two workers wait.'), a.prompt('push 12, refund อนุมัติ')]);
  const two = run(s, ['--approve', 'refund', a.req.id, 'allow']);
  assert.equal(two.code, 1);
  assert.match(two.stderr, /refund waits on a-[0-9a-f]{8} too/);
  // "other" is a worker's name and 1763300000001-4343 is other's: names, ids and one word.
  a.say([a.reply('two workers wait.'), a.prompt(`push 12, refund and other: ${a.req.id} ${theirs.id} อนุมัติ`)]);
  const res = run(s, ['--approve', 'refund', a.req.id, 'allow']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(a.decision(), `allow ${a.req.nonce}`);
});

test('--approve runs only in the master', () => {
  const s = setup();
  const a = approvals(s);
  a.say([a.reply('1763300000000-4242?'), a.prompt('yes')]);
  const res = run(s, ['--approve', 'refund', a.req.id, 'allow'], { ONSCOPE_MASTER: '' });
  assert.equal(res.code, 1);
  assert.match(res.stderr, /not an onscope master session/);
  assert.equal(a.decision(), null);
});

test('--approve allow on an [อนุมัติ] question wakes the stopped worker with it, as a pane press does; --approved checks the record', () => {
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  assert.match(run(s, ['--approved', 'refund', id]).stdout, /^NOT APPROVED: no decision/);
  a.say([a.reply(`refund: ${PUSH_Q} (${id})`), a.prompt('ok')]);
  listAgents(s, []);
  const res = run(s, ['--approve', 'refund', id, 'allow']);
  assert.equal(res.code, 0, res.stderr);
  const wakes = resumes(s);
  assert.equal(wakes.length, 1);
  assert.deepEqual(wakes[0].slice(0, 3), ['--resume', a.w.session, '--bg']);
  // #572: the approval waits in the inbox; the wake is the master's nudge to read it, never an approval itself.
  assert.match(inboxRows(s, 'refund').at(-1).text, new RegExp(`^Approval from the owner, given in the master chat and recorded by worker\\.mjs --approve at \\S+, id ${id} \\(check it: node \\S+ --approved refund ${id}\\):\\n\\npush feat/refund and open the PR\\? \\[push \\| wait\\] → push$`));
  assert.match(wakes[0][3], /never an approval itself.*waits in your inbox/s);
  const ok = run(s, ['--approved', 'refund', id]);
  assert.equal(ok.code, 0);
  assert.match(ok.stdout, /^APPROVED \{/);
  // Another worker's id, or a deny, is no approval.
  assert.equal(run(s, ['--approved', 'other', id]).code, 1);
});

// #573: the master's merge go, a mark the broker spends on one merge push of the worker's own branch to main.
test('--go records a go for the worker at the reviewed head; only in the master, only a commit in its worktree', () => {
  const s = setup();
  const a = approvals(s);
  const git = (...args) => execFileSync('git', ['-C', a.w.worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(a.w.worktree, { recursive: true });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'reviewed');
  const head = git('rev-parse', 'HEAD');
  const res = run(s, ['--go', 'refund', head.slice(0, 10), '--deploys', 'no']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`^go recorded for refund at ${head.slice(0, 12)} \\(go-[0-9a-f]{8}\\)`));
  assert.match(res.stdout, /a push the remote refuses needs a new --go/, '#717: the go is spent when the push is let through');
  const [g] = a.records();
  assert.equal(g.kind, 'go');
  assert.equal(g.head, head);
  assert.match(g.id, /^go-[0-9a-f]{8}$/);
  assert.equal(g.nonce, undefined);
  assert.equal(g.by, 'master');
  // A go is no decision on any request or question.
  assert.match(run(s, ['--approved', 'refund', g.id]).stdout, /^NOT APPROVED/);
  // #1134: a worktree on another branch than the one the worker was started on: the go names that branch.
  assert.equal(typeof a.w.branch, 'string');
  git('switch', '-q', '-c', 'docs/trial');
  const moved = run(s, ['--go', 'refund', head, '--deploys', 'no']);
  assert.equal(moved.code, 0, moved.stderr);
  assert.match(moved.stdout, new RegExp(`Its branch is docs/trial \\(not ${a.w.branch}, the one it was started on: the go is recorded for docs/trial alone\\)`));
  assert.equal(a.records().at(-1).branch, 'docs/trial');
  git('switch', '-q', '-C', a.w.branch);
  assert.equal(run(s, ['--go', 'refund', head, '--deploys', 'no']).code, 0);
  assert.equal(a.records().at(-1).branch, undefined, 'on its own branch the go names none');
  assert.match(run(s, ['--go', 'refund', 'no-such-ref', '--deploys', 'no']).stderr, /no-such-ref is no commit in refund's worktree/);
  assert.match(run(s, ['--go', 'nobody', head]).stderr, /no worker named nobody/);
  assert.match(run(s, ['--go', 'refund']).stderr, /--go takes the worker and the reviewed head/);
  assert.match(run(s, ['--go', 'refund', head], { ONSCOPE_MASTER: '' }).stderr, /not an onscope master session/);
  assert.equal(a.records().length, 3, 'the three goes above, nothing for the refused runs');
});

// #674: a merge that deploys went live on a go the owner never said yes to (the deploy path was "unknown"). The go says
// whether the merge deploys; a deploying one cites the owner's allow of the worker's [อนุมัติ] merge question or FULL
// CONTROL. #719: the go prints the worker's real branch, not a type guess.
test('--go says whether the merge deploys: no, the owner\'s allowed merge question, or FULL CONTROL; it names the real branch', async () => {
  const s = setup();
  const a = approvals(s);
  const git = (...args) => execFileSync('git', ['-C', a.w.worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(a.w.worktree, { recursive: true });
  git('init', '-q');
  git('switch', '-q', '-c', 'chore/refund');
  git('commit', '-q', '--allow-empty', '-m', 'reviewed');
  const head = git('rev-parse', 'HEAD');
  for (const said of [[], ['--deploys', ''], ['--deploys', 'unknown']]) {
    const r = run(s, ['--go', 'refund', head, ...said]);
    assert.equal(r.code, 1, said.join(' '));
    assert.match(r.stderr, /no go: say whether merging refund's PR deploys: --deploys no .*A deploy path nobody can tell is no go/);
  }
  const merge = '[อนุมัติ] merge PR #12 into main (deploys to live) [merge | not yet]';
  const rec = (over) => appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', kind: 'question', what: merge, decision: 'allow', choice: 'merge', by: 'owner', via: 'master', ...over })}\n`);
  rec({ id: 'a-11111111', decision: 'deny', choice: undefined });
  rec({ id: 'a-22222222', by: 'master' });
  rec({ id: 'a-33333333', what: '[อนุมัติ] push feat/refund and open the PR? [push | wait]', choice: 'push' });
  rec({ id: 'a-44444444', choice: 'not yet' });
  rec({ id: 'a-55555555', worker: 'other' });
  for (const id of ['a-11111111', 'a-22222222', 'a-33333333', 'a-44444444', 'a-55555555', 'a-99999999']) {
    const r = run(s, ['--go', 'refund', head, '--deploys', id]);
    assert.equal(r.code, 1, id);
    assert.match(r.stderr, new RegExp(`no go: ${id} is no merge the owner allowed for refund`));
    // #1294: an allow whose label is the cause names that label.
    assert.equal(/with the choice "([^"]+)", which is not read/.exec(r.stderr)?.[1], { 'a-44444444': 'not yet' }[id]);
    assert.equal(/whose question names no merge/.test(r.stderr), id === 'a-33333333', 'the question is the cause, not the choice');
  }
  // No production switch set: production asks, so full-control is refused.
  assert.match(run(s, ['--go', 'refund', head, '--deploys', 'full-control']).stderr, /no go: production is ask in .*, not FULL CONTROL/);
  assert.equal(a.records().filter((r) => r.kind === 'go').length, 0);
  // The same words asked again (an open question since after its allow): that allow was for the earlier ask.
  const again = `[อนุมัติ] merge PR #12 into main (deploys to live) [merge | not yet]`;
  const { questionId } = await import('../skills/master/scripts/lib/approve.mjs');
  const qid = questionId(again);
  rec({ id: qid, at: new Date(Date.now() - 3_600_000).toISOString() });
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${a.w.session}\nwaiting_on_owner: ${again}\nwaiting_at: ${new Date(Date.now() - 60_000).toISOString()}\n---\n# refund\n`);
  const old = run(s, ['--go', 'refund', head, '--deploys', qid]);
  assert.equal(old.code, 1, old.stdout);
  assert.match(old.stderr, new RegExp(`no go: ${qid} is open again for refund since .*that yes was for an earlier ask`));
  // The same, asked again on a second thread the worker's session wrote (#820: where the pane shows it), not its own.
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: active\nowner: ${a.w.session}\n---\n# refund\n`);
  writeFileSync(join(dirname(threadFile(s, 'refund')), 'refund-db.md'), `---\nid: thread:refund-db\ndomain: shop-demo\nstatus: waiting\nsession: ${a.w.session}\nwaiting_on_owner: ${again}\nwaiting_at: ${new Date(Date.now() - 60_000).toISOString()}\n---\n# refund-db\n`);
  const second = run(s, ['--go', 'refund', head, '--deploys', qid]);
  assert.equal(second.code, 1, second.stdout);
  assert.match(second.stderr, new RegExp(`no go: ${qid} is open again for refund since .*that yes was for an earlier ask`));
  // --pending lists it under the worker, so the worker finds its id there as its brief says.
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${qid} question \\[อนุมัติ\\] merge PR #12`, 'm'));
  // A wrong call names the --go form with --deploys (as the usage does; references/review.md gives `--deploys <approval id>|full-control|ship`).
  assert.match(run(s, ['stray']).stderr, /--go <worker> <reviewed head> --deploys no\|<id>\|full-control/);
  rec({ id: 'a-66666666' });
  const ok = run(s, ['--go', 'refund', head, '--deploys', 'a-66666666']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /Its branch is chore\/refund \(not feat\/refund, the one it was started on: the go is recorded for chore\/refund alone\): name that one in the go line, and say it deploys to live on the owner's yes a-66666666\./);
  assert.equal(a.records().findLast((r) => r.kind === 'go').deploys, 'a-66666666');
  const no = run(s, ['--go', 'refund', head, '--deploys', 'no']);
  assert.match(no.stdout, /Its branch is chore\/refund \(not feat\/refund, the one it was started on: the go is recorded for chore\/refund alone\): name that one in the go line\. Send refund/);
  git('switch', '-q', '--detach');
  // #1322: off GitHub only the branch could name what merges, so a detached worktree gets no go.
  const detached = run(s, ['--go', 'refund', head, '--deploys', 'no']);
  assert.equal(detached.code, 1, detached.stdout);
  assert.match(detached.stderr, /on no branch \(detached HEAD\)/);
});

test('--approve allow on an adopted or running worker\'s question prints the exact message for SendMessage', () => {
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  a.say([a.reply(`(${id})`), a.prompt('yes')]);
  listAgents(s, [{ id: 'ab12cd34', pid: process.pid, sessionId: a.w.session, cwd: a.w.worktree, kind: 'background', name: 'refund', status: 'busy', state: 'working' }]);
  // The choice is one the question offers, and one a plain yes does not pick is in the owner's own words.
  const odd = run(s, ['--approve', 'refund', id, 'allow', 'force-push']);
  assert.equal(odd.code, 1);
  assert.match(odd.stderr, /offers "push" or "wait"; "force-push" is none of them/);
  const unsaid = run(s, ['--approve', 'refund', id, 'allow', 'wait']);
  assert.equal(unsaid.code, 1);
  assert.match(unsaid.stderr, /does not name the choice "wait"/);
  assert.equal(a.records().length, 0);
  a.say([a.reply(`(${id})`), a.prompt('yes, wait')]);
  const res = run(s, ['--approve', 'refund', id, 'allow', 'wait']);
  assert.equal(res.code, 3, res.stderr);
  assert.match(res.stdout, /Nudge it with SendMessage to "refund", word for word: Message m-\S+ from your onscope master "onscope-master" waits in your inbox\. .*\n$/s);
  // #1516: only the first choice approves, so "wait" is the owner's no, in the message as in the record.
  assert.match(inboxRows(s, 'refund').at(-1).text, /^Not approved: .*→ wait$/s);
  assert.deepEqual([a.records()[0].decision, a.records()[0].choice, a.records()[0].by], ['deny', 'wait', 'owner']);
});

// #1516: "อนุมัติ <id> wait" was recorded as an allow, and --approved printed APPROVED and exited 0 on it.
const THREE_Q = '[อนุมัติ] push feat/refund? [push (แนะนำ) | dry run | not yet]';
for (const how of ['typed', 'pressed']) {
  test(`#1516: only the first of three choices approves, ${how}; any other is the owner's no in the record, the message and --approved`, () => {
    for (const [choice, yes] of [['push', true], ['push (แนะนำ)', true], ['dry run', false], ['not yet', false], ['not yet (แนะนำ)', false]]) {
      const s = setup();
      const a = approvals(s, { question: THREE_Q });
      const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
      const label = choice.replace(' (แนะนำ)', '');
      const said = how === 'typed' ? [a.prompt(`อนุมัติ ${id} ${label}`)] : pressRows(`refund (${id}): push feat/refund?`, choice, { labels: ['push (แนะนำ)', 'dry run', 'not yet'] });
      a.say([a.reply(`refund: push feat/refund? (${id})`), ...said]);
      listAgents(s, []);
      const res = run(s, ['--approve', 'refund', id, 'allow', choice]);
      assert.equal(res.code, 0, `${choice}: ${res.stderr}`);
      const [r] = a.records();
      assert.deepEqual([r.decision, r.choice, r.by], [yes ? 'allow' : 'deny', label, 'owner'], choice);
      assert.ok(r.prompt.includes(label), 'the owner\'s words stay on the row');
      assert.equal(res.stdout.includes(`recorded as the owner's no ("${label}")`), !yes, res.stdout);
      const { text } = inboxRows(s, 'refund').at(-1);
      assert.match(text, yes ? /^Approval from the owner, / : /^Not approved: /, choice);
      assert.ok(text.endsWith(`→ ${label}`), text);
      const read = run(s, ['--approved', 'refund', id], AS_WORKER);
      assert.equal(read.code, yes ? 0 : 2, choice);
      assert.match(read.stdout, yes ? /^APPROVED \{/ : /^DENIED \{/, choice);
      assert.equal(existsSync(join(s.data, 'approvals-used.jsonl')), yes, 'a no is never marked as a used yes');
    }
  });
}

test('#1516: a choice that is not the first still needs the owner\'s own words, and one the pane recorded is not decided again', () => {
  const s = setup();
  const a = approvals(s, { question: THREE_Q });
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  a.say([a.reply(`refund: push feat/refund? (${id})`), a.prompt('ok')]);
  assert.equal(run(s, ['--approve', 'refund', id, 'allow', 'not yet']).code, 1);
  assert.deepEqual(a.records(), []);
  const asked = new Date(Date.now() - 60_000).toISOString();
  writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^waiting_on_owner:/m, `waiting_at: ${asked}\nwaiting_on_owner:`));
  writeFileSync(join(s.data, 'pane-deliveries.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), session: a.w.session, text: 'push feat/refund? → not yet', worker: 'refund', by: 'pane' })}\n`);
  a.say([a.reply(`refund: push feat/refund? (${id})`), a.prompt(`อนุมัติ ${id} not yet`)]);
  const res = run(s, ['--approve', 'refund', id, 'allow', 'not yet']);
  assert.match(res.stdout, /was decided in the pane: the pane sent the owner's deny "not yet"/, res.stderr);
  assert.deepEqual(a.records(), []);
});

test('#1516: --go refuses an allow 0.6.0 stored with a later merge choice, and takes the first', () => {
  const s = setup();
  const a = approvals(s);
  const git = (...args) => execFileSync('git', ['-C', a.w.worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(a.w.worktree, { recursive: true });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'reviewed');
  const what = '[อนุมัติ] merge PR #12 into main [merge | merge after #11 | not yet]';
  for (const [id, choice, yes] of [['a-30001000', 'merge after #11', false], ['a-30002000', 'merge', true]]) {
    appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', id, kind: 'question', what, decision: 'allow', choice, by: 'owner', via: 'master' })}\n`);
    const r = run(s, ['--go', 'refund', git('rev-parse', 'HEAD'), '--deploys', id]);
    assert.equal(r.code, yes ? 0 : 1, `${choice}: ${r.stderr}`);
    if (!yes) assert.match(r.stderr, /its last decision is deny by owner .*with the choice "merge after #11", which is not read as a yes: only the question's first choice approves/);
  }
  assert.equal(a.records().filter((r) => r.kind === 'go').length, 1);
});

test('#1516: the second choice of the master\'s own --ask is said and recorded as denied', () => {
  const s = setup();
  const a = approvals(s);
  const ask = run(s, ['--ask', 'master', 'spend 5 dollars?', 'spend', 'not yet']);
  const id = /^master (a-[0-9a-f]{8}) question /m.exec(ask.stdout)?.[1];
  assert.ok(id, ask.stderr);
  a.say([a.reply('the plan'), ...pressRows(`master (${id}): spend 5 dollars?`, 'not yet', { labels: ['spend', 'not yet'] })]);
  const r = run(s, ['--approve', 'master', id, 'allow', 'not yet']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^denied the master's own ${id} `));
  assert.deepEqual(a.records().map((x) => [x.decision, x.choice, x.by]), [['deny', 'not yet', 'owner']]);
});

test('#1516: an allow that onscope 0.6.0 stored with another choice than the first reads as DENIED', () => {
  const s = setup();
  const a = approvals(s, { question: THREE_Q });
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  const stored = (over) => writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', id, kind: 'question', what: THREE_Q, decision: 'allow', by: 'owner', via: 'master', ...over })}\n`);
  for (const [choice, yes] of [['dry run', false], ['not yet', false], ['push', true], ['push (แนะนำ)', true], [undefined, true]]) {
    stored({ choice });
    const r = run(s, ['--approved', 'refund', id], AS_WORKER);
    assert.equal(r.code, yes ? 0 : 2, String(choice));
    assert.match(r.stdout, yes ? /^APPROVED \{/ : /^DENIED \{.*"decision":"deny"/, String(choice));
    if (!yes) assert.equal(existsSync(join(s.data, 'approvals-used.jsonl')), false);
  }
  // A question with no choices takes a plain yes, as before.
  stored({ what: '[อนุมัติ] push feat/refund?' });
  assert.equal(run(s, ['--approved', 'refund', id], AS_WORKER).code, 0);
});

// pane-approvals-batch (4): --pending lists a request asked again (the same worker session, tool and input) once, the
// newest, as the pane draws it (#439); a request with other input is its own line.
test('--pending lists only the newest of a worker\'s repeated requests, as the pane does', () => {
  const s = setup();
  const a = approvals(s);
  const again = { ...a.req, id: '1763300000500-4243', nonce: 'e'.repeat(32), created: new Date(Date.now() + 1000).toISOString() };
  const other = { ...a.req, id: '1763300000600-4244', nonce: 'd'.repeat(32), input: { command: 'git push origin feat/other' } };
  for (const r of [again, other]) writeFileSync(join(s.data, 'queue', `${r.id}.json`), JSON.stringify(r));
  const lines = run(s, ['--pending']).stdout.trim().split('\n').filter((l) => / request /.test(l));
  assert.deepEqual(lines.map((l) => l.split(' ')[1]), [again.id, other.id]);
});

// pane-approvals-batch (2), #425: the owner answered in the pane. --approve then records nothing and wakes nobody: the
// pane's delivery that has not reached the session yet, or the press in the worker's session, is the answer.
test('--approve on a question the owner answered in the pane says so, records nothing more and wakes nobody', () => {
  const s = setup();
  const a = approvals(s);
  const asked = new Date(Date.now() - 60_000).toISOString();
  writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^waiting_on_owner:/m, `waiting_at: ${asked}\nwaiting_on_owner:`));
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  a.say([a.reply(`refund: ${PUSH_Q} (${id})`), a.prompt('ok')]);
  listAgents(s, []);
  writeFileSync(join(s.data, 'pane-deliveries.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), session: a.w.session, text: 'push feat/refund and open the PR? → push', worker: 'refund', by: 'pane' })}\n`);
  const res = run(s, ['--approve', 'refund', id, 'allow']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`^refund's ${id} was decided in the pane: the pane sent the owner's allow "push" at \\d\\d:\\d\\d, not in refund's session yet\\. Nothing recorded or sent here`));
  assert.deepEqual(a.records(), []);
  assert.deepEqual(resumes(s), []);
  // The owner's later no, typed here, is another answer: it is recorded and sent, never dropped.
  const no = run(s, ['--approve', 'refund', id, 'deny']);
  assert.doesNotMatch(no.stdout, /decided in the pane/);
  assert.deepEqual(a.records().map((r) => r.decision), ['deny']);
  assert.equal(resumes(s).length, 1);
  // A delivery from before the question was asked is no answer to it.
  writeFileSync(join(s.data, 'pane-deliveries.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - 120_000).toISOString(), session: a.w.session, text: 'push feat/refund and open the PR? → push', worker: 'refund', by: 'pane' })}\n`);
  listAgents(s, []);
  // The owner types the yes again after that deny (#819: the first "ok" is from before it, no yes for it now).
  a.say([a.reply(`refund: ${PUSH_Q} (${id})`), a.prompt('ok', { timestamp: new Date(Date.now() + 1000).toISOString() })]);
  assert.equal(run(s, ['--approve', 'refund', id, 'allow']).code, 0);
  assert.equal(a.records().length, 2);
  assert.equal(a.records()[1].via, 'master');
  assert.equal(resumes(s).length, 2);
  // A free-text reply the pane sent is no press: --approve goes on to the owner's proof.
  writeFileSync(join(s.data, 'pane-deliveries.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), session: a.w.session, text: 'push feat/refund and open the PR? → รอ CI ก่อน', worker: 'refund', by: 'pane' })}\n`);
  listAgents(s, []);
  assert.doesNotMatch(run(s, ['--approve', 'refund', id, 'deny']).stdout, /decided in the pane/);
  assert.equal(a.records().length, 3);
});

// A press the pane recorded counts on an ask with no stamp too, within the hour, as the pane reads a record.
test('--approve on an unstamped question with the pane\'s recorded press says so and records nothing more', () => {
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  const pressed = { at: new Date(Date.now() - 60_000).toISOString(), worker: 'refund', id, kind: 'question', what: PUSH_Q, decision: 'allow', choice: 'push', by: 'owner', via: 'pane' };
  writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify(pressed)}\n`);
  a.say([a.reply(`refund: ${PUSH_Q} (${id})`), a.prompt('ok')]);
  listAgents(s, []);
  const res = run(s, ['--approve', 'refund', id, 'allow']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`^refund's ${id} was decided in the pane: allow "push" \\(\\d\\d:\\d\\d\\), recorded\\.`));
  assert.deepEqual(a.records(), [pressed]);
  assert.deepEqual(resumes(s), []);
});

// A wake that may have reached the worker (its transcript does not show the message) records no wake line, so the pane
// never offers to send the approval a second time. It prints the nudge line instead (#1115): the nudge only says to
// read the inbox, where the approval waits, so it is safe to send.
test('--approve whose wake may have reached the worker records no failed wake and prints the nudge line', () => {
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  a.say([a.reply(`refund: ${PUSH_Q} (${id})`), a.prompt('ok')]);
  listAgents(s, []);
  writeFileSync(join(s.bin, 'mode'), 'wordless lost');
  const res = run(s, ['--approve', 'refund', id, 'allow'], { ONSCOPE_WAKE_CONFIRM_MS: '1000' });
  assert.equal(res.code, 3, res.stderr);
  assert.match(res.stdout, /^refund was woken but its transcript does not show the nudge .*: not confirmed; message m-\S+ is in its inbox\. Nudge it with SendMessage to "refund", word for word: /m);
  assert.deepEqual(a.records().map((r) => r.kind), ['question']);
});

// pane-approvals-batch (3): --approve records before it wakes; a wake that fails leaves the record, and a wake line
// after it (no id, no decision) holds the words for the pane's ส่งซ้ำ. --approved still reads the decision.
test('--approve that cannot wake the worker keeps the decision recorded and records the failed wake with its words', () => {
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  a.say([a.reply(`refund: ${PUSH_Q} (${id})`), a.prompt('ok')]);
  writeFileSync(join(s.bin, 'agents.json'), 'not json');
  const res = run(s, ['--approve', 'refund', id, 'allow']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, new RegExp(`claude agents --json failed; refund was not woken; message m-\\S+ waits in its inbox, and the broker's watch names refund while it stays unread\\. The allow on ${id} stays recorded; later run --wake refund -- "node \\S+ --approved refund ${id}"`));
  const [rec, wake] = a.records();
  assert.equal(rec.id, id);
  assert.equal(rec.decision, 'allow');
  assert.deepEqual({ ...wake, at: undefined }, { at: undefined, worker: 'refund', kind: 'wake', of: rec.at, what: PUSH_Q, why: wake.why, text: wake.text });
  assert.match(wake.why, /^claude agents --json failed; refund was not woken; message m-\S+ waits in its inbox/);
  assert.match(wake.text, new RegExp(`^Approval from the owner, .* at ${rec.at}, id ${id} .*→ push$`, 's'));
  assert.equal(wake.id, undefined);
  assert.match(run(s, ['--approved', 'refund', id]).stdout, /^APPROVED \{/);
});

test('--approve allow takes the owner\'s press in the master\'s AskUserQuestion that holds the id, a peer\'s message after it or not (#352)', () => {
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  listAgents(s, []);
  // The issue's repro: the worker's "ready" message, the master's question, the owner's press, then another peer message.
  a.say([peerReady(), a.reply('refund waits on a push'), ...pressRows(`refund (${id}): push feat/refund and open the PR?`, 'push (แนะนำ)'), peerReady()]);
  const res = run(s, ['--approve', 'refund', id, 'allow', 'push']);
  assert.equal(res.code, 0, res.stderr);
  const [r] = a.records();
  assert.equal(r.by, 'owner');
  assert.equal(r.promptSource, 'pressed');
  assert.equal(r.prompt, 'push');
  assert.equal(r.choice, 'push');
  assert.match(inboxRows(s, 'refund').at(-1).text, /→ push$/);
  // A broker request has no choices: a pressed yes or allow word, its (Recommended) mark taken off, passes it.
  a.say([...pressRows(`refund (${a.req.id}): run git push. Allow?`, 'Allow (Recommended)'), peerReady()]);
  const req = run(s, ['--approve', 'refund', a.req.id, 'allow']);
  assert.equal(req.code, 0, req.stderr);
  assert.equal(a.decision(), `allow ${a.req.nonce}`);
});

// #403: the owner's "merge PR #6" in the master chat, for a worker that raised no merge question: --ask makes the id.
test('--ask makes the master\'s own [อนุมัติ] question that --pending lists and --approve decides on the owner\'s press; --approved checks it', () => {
  const s = setup();
  const a = approvals(s);
  const ask = run(s, ['--ask', 'refund', 'merge PR #6 into main?', 'merge', 'wait']);
  assert.equal(ask.code, 0, ask.stderr);
  const [, id] = /^refund (a-[0-9a-f]{8}) question \[อนุมัติ\] merge PR #6 into main\? \[merge \| wait\]$/m.exec(ask.stdout) ?? [];
  assert.ok(id, ask.stdout);
  assert.match(ask.stdout, new RegExp(`AskUserQuestion with the question starting "refund \\(${id}\\)" and the options "merge", "wait"; on the owner's yes, node \\S+ --approve refund ${id} allow "<choice>"`));
  const [rec] = readFileSync(join(s.data, 'asks.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual([rec.worker, rec.id, rec.what], ['refund', id, '[อนุมัติ] merge PR #6 into main? [merge | wait]']);
  assert.equal(statSync(join(s.data, 'asks.jsonl')).mode & 0o777, 0o600);
  // Asked again word for word while open: the same id, no second line.
  assert.match(run(s, ['--ask', 'refund', '[อนุมัติ] merge  PR #6 into main?', 'merge', 'wait']).stdout, new RegExp(`^refund ${id} question [\\s\\S]*already open: `));
  assert.equal(readFileSync(join(s.data, 'asks.jsonl'), 'utf8').trim().split('\n').length, 1);
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${id} question \\[อนุมัติ\\] merge PR #6 into main\\? \\[merge \\| wait\\]$`, 'm'));
  assert.match(run(s, ['--approved', 'refund', id]).stdout, /^NOT APPROVED: no decision/);
  // No yes of the owner's yet: refused, nothing recorded.
  a.say([a.reply(`refund (${id}): merge PR #6?`)]);
  const refused = run(s, ['--approve', 'refund', id, 'allow', 'merge']);
  assert.equal(refused.code, 1);
  // #425: not in the pane, so the refusal says to ask it here, never that it waits in the pane.
  assert.match(refused.stderr, new RegExp(`${id} is the master's own --ask question, which the pane does not show: ask it here`));
  assert.doesNotMatch(refused.stderr, /รอในแท็บ pane/);
  assert.deepEqual(a.records(), []);
  listAgents(s, []);
  a.say([a.reply('refund opened PR #6'), ...pressRows(`refund (${id}): merge PR #6 into main?`, 'merge (แนะนำ)', { labels: ['merge (แนะนำ)', 'wait'] })]);
  const res = run(s, ['--approve', 'refund', id, 'allow', 'merge']);
  assert.equal(res.code, 0, res.stderr);
  const [r] = a.records();
  assert.deepEqual([r.kind, r.by, r.choice, r.what], ['question', 'owner', 'merge', rec.what]);
  assert.match(inboxRows(s, 'refund').at(-1).text, new RegExp(`^Approval from the owner, given in the master chat and recorded by worker\\.mjs --approve at \\S+, id ${id} \\(check it: node \\S+ --approved refund ${id}\\):\\n\\nmerge PR #6 into main\\? \\[merge \\| wait\\] → merge$`));
  assert.match(run(s, ['--approved', 'refund', id]).stdout, /^APPROVED \{/);
  // Decided: no longer pending, and the decision is not given twice.
  assert.doesNotMatch(run(s, ['--pending']).stdout, new RegExp(id));
  assert.match(run(s, ['--approve', 'refund', id, 'allow', 'merge']).stderr, /was decided already/);
  // #605: asked again after that decision (inside its hour), the ask's own time is its stamp: open, not hidden.
  const recs = join(s.data, 'approvals.jsonl');
  writeFileSync(recs, `${JSON.stringify({ ...r, at: new Date(Date.now() - 10 * 60_000).toISOString() })}\n`);
  writeFileSync(join(s.data, 'asks.jsonl'), `${JSON.stringify({ ...rec, at: new Date().toISOString() })}\n`);
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${id} question `, 'm'), 'a re-ask is a new question');
});

// #1294: the owner pressed a merge label --go does not read as a merge, so the same thing was asked twice.
test('--ask refuses a merge yes that --go would refuse, naming a label it takes, and records nothing', () => {
  const s = setup();
  approvals(s);
  for (const args of [
    ['merge example-app #12?', 'merge #12 ขึ้นจริง', 'ยังไม่ merge'],
    ['merge example-app #12? [merge #12 ขึ้นจริง | ยังไม่ merge]'],
    ['merge example-app #12?', 'merge #13', 'wait'],
    ['merge example-app #12?', 'go ahead', 'wait'],
    ['merge example-app #12?', 'not yet', 'merge #12'],
    ['ship example-app #12?', 'merge #12', 'wait'],
  ]) {
    const r = run(s, ['--ask', 'refund', ...args]);
    assert.equal(r.code, 1, args.join(' '));
    const [, label] = /such as "([^"]+)"/.exec(r.stderr) ?? [];
    assert.equal(label, 'merge #12', r.stderr);
    assert.equal(existsSync(join(s.data, 'asks.jsonl')), false);
    assert.equal(run(s, ['--ask', 'refund', 'merge example-app #12?', label, 'wait']).code, 0, 'the label it names passes');
    rmSync(join(s.data, 'asks.jsonl'));
  }
  // The question must name the merge too, or --go refuses the best label: the refusal gives one that does.
  const ship = run(s, ['--ask', 'refund', 'ship example-app #12?', 'merge #12', 'wait']).stderr;
  const [, asked] = /ask it as "([^"]+)"/.exec(ship) ?? [];
  assert.ok(mergeYes(asked, 'merge #12'), ship);
  // Two PRs in the question: no label with a number passes, so none is named.
  assert.match(run(s, ['--ask', 'refund', 'merge #12 and #13?', 'merge #12', 'wait']).stderr, /such as "merge"/);
  // A question that only mentions a merge is none.
  for (const args of [['merge example-app #12?', 'merge #12 ขึ้น production', 'ยังไม่ merge'], ['run the migration before the merge of #12?', 'run it', 'wait'], ['merge example-app #12?']]) {
    const r = run(s, ['--ask', 'refund', ...args]);
    assert.equal(r.code, 0, r.stderr);
  }
});

test('a question is a merge ask by what it asks, not by its first word; a yes --go reads, and a question that asks no merge, are left alone', () => {
  const first = (q) => /\[([^|\]]*)/.exec(q)[1].trim();
  for (const q of [
    'Can I merge #12? [yes | wait]', 'ขอ merge #12 ขึ้น production? [ตกลง | ยังไม่]', 'ให้ merge #12 เลยไหม [ได้เลย | รอก่อน]', 'refund: merge #12? [yes | no]', 'PR #12 พร้อม merge ไหม [ใช่ | รอ]',
    'merge PR 12 into main? [go | wait]', 'approve the merge of #12? [yes | no]', 'fix the merge guard first, then merge #12? [yes | no]', 'When CI is green, merge #12? [yes | no]', 'เมิร์จ #12 ไหม [เอา | รอ]',
    'PR #7 is reviewed and green. Merge it? [do it | wait]', 'refund PR #7: squash-merge to main? [yes | no]', 'CI ผ่านแล้ว merge #7 ได้ไหม [ได้ | ยัง]', '#7 and #8 are ready, merge both? [both | none]', 'approve the merge of #7 into main? [yes | no]',
    'squash and merge #12? [go ahead | wait]', 'ship #12? [merge | wait]', 'ship it? [merge #12 | wait]', 'merge refund into main? [yes | no]', 'merge #12 after #11? [yes | no]', 'merge #12 and #13? [yes | no]',
  ]) {
    const fix = mergeLabel(q, first(q));
    assert.ok(fix, q);
    assert.equal(mergeYes(q, first(q)), false, q);
    for (const l of [fix.label, `${fix.label} ขึ้น production`]) assert.ok(mergeYes(fix.ask ?? q, l), `${q}: ${l}`);
  }
  for (const q of [
    'bring #12 up to date how? [merge main into it | rebase]', 'delete the branch now or later? [delete after merge | keep]', 'merge conflict in #12: whose side? [ours | theirs]', 'which strategy for this repo? [squash | rebase]',
    'the merge of #7 broke staging: roll back? [roll back | fix]', 'merge commit or squash for #7? [merge commit | squash]', 'who should review #7 before we merge? [refund | billing]', 'ลบ worktree หลัง PR #7 merge แล้วไหม [ลบ | เก็บ]',
    'how should #12 land? [squash | rebase]', '#12: squash or rebase? [squash | rebase]', 'merge main into #12? [yes | no]', 'run the migration before the merge of #12? [run it | wait]', 'deploy docs after merge #12? [deploy | wait]',
    'revert the merge of #12? [revert | keep]', 'turn on auto-merge for #12? [turn on | leave]', 'when do we merge #12? [tonight | tomorrow]', 'merge #12 แล้ว ลบ branch ไหม [ลบ | เก็บ]', 'ลบ branch หลัง merge #12 ไหม [ลบ | เก็บ]',
    '#12 changes the merge script: ok? [ok | drop it]', 'which goes first, #12 or #13? [merge #12 first | merge #13 first]', 'tag v1.2.0? [tag | wait]',
    'merge refund? [yes | no]', 'don’t merge #9? [ok | wait]', 'อย่าเพิ่ง merge #9 นะ [ok | wait]', 'ยังไม่ต้อง merge #9 นะ [ok | wait]',
    'merge #12? [merge | wait]', 'merge #12? [merge #12 ขึ้น production | wait]', 'ขอ merge #12? [อนุมัติ merge | wait]',
  ]) assert.equal(mergeLabel(q, first(q)), undefined, q);
});

test('--ask runs only in the master, for a registered worker, with a question and two choices or none', () => {
  const s = setup();
  approvals(s);
  const outside = run(s, ['--ask', 'refund', 'merge PR #6?', 'merge', 'wait'], { ONSCOPE_MASTER: '' });
  assert.equal(outside.code, 1);
  assert.match(outside.stderr, /not an onscope master session/);
  for (const [args, said] of [
    [['--ask', 'nobody', 'merge?'], /no worker named nobody/],
    [['--ask', 'refund'], /--ask takes the worker and the question/],
    [['--ask', 'refund', '[อนุมัติ]  '], /--ask takes the worker and the question/],
    [['--ask', 'refund', 'merge?', 'merge'], /give two choices or more/],
    [['--ask', 'refund', 'merge? ;; push?'], /may not hold ";;"/],
    [['--ask', 'refund', 'merge?', 'merge | now', 'wait'], /no \[ \] \| or ;;/],
    [['--ask', 'refund', 'merge? [merge | wait]', 'merge', 'wait'], /not both/],
    [['--ask', 'refund', 'merge?', 'merge', 'merge (แนะนำ)'], /two choices are the same/],
    [['--ask', 'refund', 'x'.repeat(201)], /keep it to 200/],
    [['--ask', 'refund', 'merge?', 'x'.repeat(61), 'wait'], /1 to 60 characters/],
    [['--ask', 'refund', 'merge?', 'merge', '(แนะนำ)'], /more than a \(แนะนำ\) mark/],
  ]) {
    const res = run(s, args);
    assert.equal(res.code, 1, args.join(' '));
    assert.match(res.stderr, said, args.join(' '));
  }
  assert.equal(existsSync(join(s.data, 'asks.jsonl')), false);
  // Choices may sit in the question itself; none at all is a plain yes or no.
  assert.match(run(s, ['--ask', 'refund', 'merge PR #6? [merge | wait]']).stdout, /question \[อนุมัติ\] merge PR #6\? \[merge \| wait\]$/m);
  assert.match(run(s, ['--ask', 'refund', 'tag v1.2.0?']).stdout, /question \[อนุมัติ\] tag v1\.2\.0\?\n.*a yes and a no option/);
});

test('--ask on the owner\'s merge order typed before it: the order passes the master\'s merge question, as a worker\'s', () => {
  const s = setup();
  const a = approvals(s);
  listAgents(s, []);
  a.say([a.reply('refund opened PR #6.'), a.prompt('merge PR #6')]);
  const id = /^refund (a-[0-9a-f]{8})/.exec(run(s, ['--ask', 'refund', 'merge PR #6 into main?', 'merge', 'wait']).stdout)[1];
  const res = run(s, ['--approve', 'refund', id, 'allow', 'merge']);
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual([a.records()[0].by, a.records()[0].proof], ['owner', 'order']);
  // A stop typed after the order refuses it.
  const s2 = setup();
  const b = approvals(s2);
  b.say([b.reply('refund opened PR #6.'), b.prompt('merge PR #6'), b.reply('ok'), b.prompt('wait, not yet')]);
  const id2 = /^refund (a-[0-9a-f]{8})/.exec(run(s2, ['--ask', 'refund', 'merge PR #6 into main?', 'merge', 'wait']).stdout)[1];
  assert.equal(run(s2, ['--approve', 'refund', id2, 'allow', 'merge']).code, 1);
  assert.deepEqual(b.records(), []);
});

test('--ask stays open an hour: an older ask is no longer pending', () => {
  const s = setup();
  approvals(s);
  const what = '[อนุมัติ] merge PR #6?';
  const id = /^refund (a-[0-9a-f]{8})/.exec(run(s, ['--ask', 'refund', what]).stdout)[1];
  writeFileSync(join(s.data, 'asks.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - 61 * 60_000).toISOString(), worker: 'refund', id, what })}\n`);
  assert.doesNotMatch(run(s, ['--pending']).stdout, new RegExp(id));
  // A line whose id is not its text's hash is no ask.
  writeFileSync(join(s.data, 'asks.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', id: 'a-00000000', what })}\n`);
  assert.doesNotMatch(run(s, ['--pending']).stdout, /a-00000000|merge PR #6/);
});

test('--ask of a question the worker holds, its spacing and (แนะนำ) marks aside, is that question: its id, recorded as the master\'s ask', () => {
  const s = setup();
  const a = approvals(s, { question: MERGE_Q });
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  const res = run(s, ['--ask', 'refund', 'squash-merge  PR #3 into main?', 'merge เลย', 'not now']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`^refund ${id} question \\[อนุมัติ\\] squash-merge PR #3 into main\\? \\[merge เลย \\(แนะนำ\\) \\| not now\\]\nalready open: `));
  // #1031: the ask is recorded under the worker's id, so it stays open its hour though the thread lets the question go.
  const asks = () => readFileSync(join(s.data, 'asks.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(asks().map((r) => [r.id, r.what]), [[id, MERGE_Q]]);
  // Asked again while that ask is open: no second line.
  assert.equal(run(s, ['--ask', 'refund', 'squash-merge PR #3 into main?', 'merge เลย', 'not now']).code, 0);
  assert.equal(asks().length, 1);
  // Held by the thread, so the pane shows it: a refusal never calls it the master's own question the pane does not show.
  const wrong = run(s, ['--approve', 'refund', id, 'allow', 'go']);
  assert.equal(wrong.code, 1);
  assert.match(wrong.stderr, /it still waits: tell the owner the words to type/);
  assert.doesNotMatch(wrong.stderr, /the pane does not show/);
  // Other choices are another question.
  assert.doesNotMatch(run(s, ['--ask', 'refund', 'squash-merge PR #3 into main?', 'merge เลย', 'later']).stdout, new RegExp(id));
});

// #1031: the issue's repro. The master asks a question the worker's thread holds too; the worker then clears, rewrites
// or finishes its thread; the owner's yes comes 30 minutes later. --approve records it, by the owner.
test('a master --ask stays answerable for its hour whatever the worker does to its thread (#1031)', () => {
  const Q = '[อนุมัติ] create the alert? [yes | no]';
  const edits = {
    cleared: (t) => t.replace(/^waiting_on_owner: .*$/m, 'waiting_on_owner: null'),
    rewritten: (t) => t.replace(/^waiting_on_owner: .*$/m, 'waiting_on_owner: [อนุมัติ] tag v2? [tag | wait]'),
    finished: (t) => t.replace(/^status: .*$/m, 'status: done').replace(/^waiting_on_owner: .*$/m, 'waiting_on_owner: null'),
  };
  for (const [how, edit] of Object.entries(edits)) {
    const s = setup();
    const a = approvals(s, { question: Q });
    listAgents(s, []);
    const id = /^refund (a-[0-9a-f]{8})/.exec(run(s, ['--ask', 'refund', 'create the alert?', 'yes', 'no']).stdout)[1];
    const file = join(s.data, 'asks.jsonl');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/"at":"[^"]+"/, `"at":"${new Date(Date.now() - 30 * 60_000).toISOString()}"`));
    writeFileSync(threadFile(s, 'refund'), edit(readFileSync(threadFile(s, 'refund'), 'utf8')));
    assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${id} question \\[อนุมัติ\\] create the alert\\?`, 'm'), how);
    a.say([...pressRows(`refund (${id}): create the alert?`, 'yes', { labels: ['yes', 'no'] })]);
    const res = run(s, ['--approve', 'refund', id, 'allow', 'yes']);
    assert.equal(res.code, 0, `${how}: ${res.stderr}`);
    assert.deepEqual(a.records().map((r) => [r.id, r.decision, r.by]), [[id, 'allow', 'owner']], how);
  }
});

// #864 item 2: an allow given as --deploys <id> had no age once its question left the thread: a yes for an earlier PR
// asked in the same words still passed. It counts for an hour, as --approved reads one.
test('--go --deploys <id>: an allow over an hour old whose question has left the thread is no go (#864)', async () => {
  const s = setup();
  const a = approvals(s);
  const git = (...args) => execFileSync('git', ['-C', a.w.worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(a.w.worktree, { recursive: true });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'reviewed');
  const head = git('rev-parse', 'HEAD');
  const merge = '[อนุมัติ] merge PR #12 into main (deploys to live) [merge | not yet]';
  const rec = (id, ago) => appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - ago).toISOString(), worker: 'refund', kind: 'question', what: merge, decision: 'allow', choice: 'merge', by: 'owner', via: 'master', id })}\n`);
  rec('a-77777777', 61 * 60_000);
  rec('a-88888888', 59 * 60_000);
  // An old deny is refused for what it is, never called a yes.
  appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - 2 * 3_600_000).toISOString(), worker: 'refund', kind: 'question', what: merge, decision: 'deny', by: 'owner', via: 'master', id: 'a-99990000' })}\n`);
  const denied = run(s, ['--go', 'refund', head, '--deploys', 'a-99990000']);
  assert.equal(denied.code, 1);
  assert.match(denied.stderr, /no go: a-99990000 is no merge the owner allowed for refund \(its last decision is deny by owner/);
  const old = run(s, ['--go', 'refund', head, '--deploys', 'a-77777777']);
  assert.equal(old.code, 1, old.stdout);
  assert.match(old.stderr, /no go: the owner's yes a-77777777 for refund is from .*, over an hour old, and the question is no longer open: ask the owner again/);
  const fresh = run(s, ['--go', 'refund', head, '--deploys', 'a-88888888']);
  assert.equal(fresh.code, 0, fresh.stderr);
  assert.equal(a.records().filter((r) => r.kind === 'go').length, 1);
  // While the question is still open in the thread, an allow given after its ask stands at any age: the hour counts only
  // once it has left (the question's own ask time is what bounds it then).
  const open = '[อนุมัติ] merge PR #14 into main (deploys to live) [merge | not yet]';
  const { questionId } = await import('../skills/master/scripts/lib/approve.mjs');
  const oid = questionId(open);
  appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - 90 * 60_000).toISOString(), worker: 'refund', kind: 'question', what: open, decision: 'allow', choice: 'merge', by: 'owner', via: 'master', id: oid })}\n`);
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${a.w.session}\nwaiting_on_owner: ${open}\nwaiting_at: ${new Date(Date.now() - 2 * 3_600_000).toISOString()}\n---\n# refund\n`);
  const stillOpen = run(s, ['--go', 'refund', head, '--deploys', oid]);
  assert.equal(stillOpen.code, 0, stillOpen.stderr);
});

// #1138, #1137: the owner pressed "merge หลัง #11" on a Thai merge question; --approved recorded it, --go refused it as
// no merge. #1135: a yes for a later window lapsed after an hour. Both read mergeYes / mergeUntil (approve.mjs).
test('--go --deploys <id>: AC8.10 a Thai merge question pressed "merge หลัง #N" is a go; AC8.11 a stated window holds the yes until its end (#1138, #1135)', async () => {
  const s = setup();
  const a = approvals(s);
  const git = (...args) => execFileSync('git', ['-C', a.w.worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(a.w.worktree, { recursive: true });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'reviewed');
  const head = git('rev-parse', 'HEAD');
  const rec = (id, what, choice, ago) => appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - ago).toISOString(), worker: 'refund', kind: 'question', what, decision: 'allow', choice, by: 'owner', via: 'master', id })}\n`);
  const thai = '[อนุมัติ] merge PR #12 (tests only) เข้า main ทันทีหลัง #11 เข้าแล้ว; การ merge จะ deploy เว็บอีกรอบ [merge หลัง #11 | not yet]';
  rec('a-10001000', thai, 'merge หลัง #11', 60_000);
  const go = run(s, ['--go', 'refund', head, '--deploys', 'a-10001000']);
  assert.equal(go.code, 0, go.stderr);
  // The same question pressed "not yet" is still no go.
  rec('a-10002000', thai, 'not yet', 60_000);
  assert.match(run(s, ['--go', 'refund', head, '--deploys', 'a-10002000']).stderr, /no go: a-10002000 is no merge the owner allowed for refund/);
  // A window that ends in two hours, its yes given three hours ago: still good. One that ended ten minutes ago: no go,
  // and the refusal names the window's end.
  const local = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  rec('a-10003000', `[อนุมัติ] merge PR #12 into main only in the window, until ${local(Date.now() + 2 * 3_600_000)} [merge in window | not yet]`, 'merge in window', 3 * 3_600_000);
  const inWindow = run(s, ['--go', 'refund', head, '--deploys', 'a-10003000']);
  assert.equal(inWindow.code, 0, inWindow.stderr);
  rec('a-10004000', `[อนุมัติ] merge PR #12 into main only in the window, until ${local(Date.now() - 10 * 60_000)} [merge in window | not yet]`, 'merge in window', 3 * 3_600_000);
  const over = run(s, ['--go', 'refund', head, '--deploys', 'a-10004000']);
  assert.equal(over.code, 1, over.stdout);
  assert.match(over.stderr, /no go: the owner's yes a-10004000 for refund held until .*, the end of the window its question names, and that has passed: ask the owner again/);
  assert.equal(a.records().filter((r) => r.kind === 'go').length, 2);
  // The master's review of #1140: a window's end binds while the question is still open in the thread too.
  const openQ = `[อนุมัติ] merge PR #13 into main (deploys to live) until ${local(Date.now() - 10 * 60_000)} [merge | not yet]`;
  const { questionId } = await import('../skills/master/scripts/lib/approve.mjs');
  rec(questionId(openQ), openQ, 'merge', 3 * 3_600_000);
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${a.w.session}\nwaiting_on_owner: ${openQ}\nwaiting_at: ${new Date(Date.now() - 4 * 3_600_000).toISOString()}\n---\n# refund\n`);
  const openOver = run(s, ['--go', 'refund', head, '--deploys', questionId(openQ)]);
  assert.equal(openOver.code, 1, openOver.stdout);
  assert.match(openOver.stderr, /held until .*, the end of the window its question names, and that has passed/);
  assert.equal(a.records().filter((r) => r.kind === 'go').length, 2);
});

// #1261: --approved said NOT APPROVED an hour after a yes whose question named a later window, while --go took it.
test('#1261: a yes for a named window counts for --approved and --go alike until that window ends', () => {
  const s = setup();
  const a = approvals(s);
  const git = (...args) => execFileSync('git', ['-C', a.w.worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(a.w.worktree, { recursive: true });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'reviewed');
  const head = git('rev-parse', 'HEAD');
  const local = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  const until = (ms) => `[อนุมัติ] merge PR #12 into main only in the window, until ${local(Date.now() + ms)} [merge in window | not yet]`;
  const HOUR = 3_600_000;
  for (const [id, what, choice, ago, good] of [
    ['a-20001000', until(2 * HOUR), 'merge in window', 3 * HOUR, true],
    ['a-20002000', until(-600_000), 'merge in window', 3 * HOUR, false],
    ['a-20003000', '[อนุมัติ] merge PR #12 into main [merge | not yet]', 'merge', 3 * HOUR, false],
    ['a-20004000', '[อนุมัติ] merge PR #12 into main [merge | not yet]', 'merge', 60_000, true],
  ]) {
    appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - ago).toISOString(), worker: 'refund', kind: 'question', what, decision: 'allow', choice, by: 'owner', via: 'master', id })}\n`);
    assert.match(run(s, ['--approved', 'refund', id]).stdout, good ? /^APPROVED \{/ : /^NOT APPROVED/, `--approved ${id}`);
    assert.equal(run(s, ['--go', 'refund', head, '--deploys', id]).code, good ? 0 : 1, `--go ${id}`);
  }
});

// #1264: the master's go for one tag, only on the owner's own typed order that names it.
test('#1264: --go --tag records a tag go on the owner\'s release order naming the tag, else refuses with the question to ask', () => {
  const s = setup();
  const a = approvals(s);
  const git = (...args) => execFileSync('git', ['-C', a.w.worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(a.w.worktree, { recursive: true });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'release');
  const head = git('rev-parse', 'HEAD');
  const go = (tag = 'v1.2.3', ...more) => run(s, ['--go', 'refund', head, '--tag', tag, ...more]);
  const tagGos = () => a.records().filter((r) => r.kind === 'tag-go');
  for (const say of [
    [a.prompt('ok')], [a.prompt('what is the status of release 1.2.3?')], [a.prompt('release 1.2.3 later')], [a.prompt('release 1.2.30')],
    [a.prompt('release 1.2.3'), a.prompt('no')], [a.prompt('release 1.2.3'), a.prompt('release 1.2.4')], [a.reply('release 1.2.3')], [a.prompt('release')], [a.prompt('release 1.2.3'), a.prompt('stop the other worker')], [a.prompt('release 1.2.3'), a.prompt('is it ready?')], [a.prompt('release 1.2.3'), a.prompt('พักไว้ก่อน')],
    ...['write the v1.2.3 release notes', 'delete tag v1.2.3', 'ลบ tag v1.2.3', 'release notes for v1.2.3 look good', 'v1.2.3 ออกไปแล้วพังหมด', 'release 1.2.3 when CI is green', 'release 1.2.3?', 'release 1.2.3 and 1.2.4'].map((x) => [a.prompt(x)]),
  ]) {
    a.say(say);
    const no = go();
    assert.equal(no.code, 1, JSON.stringify(say));
    assert.match(no.stderr, /no tag go: .*\[อนุมัติ\] push tag v1\.2\.3 at [0-9a-f]{12} and publish the release\? \[push and publish \| not yet\]/s);
  }
  assert.equal(tagGos().length, 0);
  for (const x of ['ปล่อย v1.2.3 เลยครับ', 'ok, release version 1.2.3', 'Publish v1.2.3 please.']) {
    a.say([a.prompt(x)]);
    assert.equal(go().code, 0, x);
  }
  writeFileSync(join(s.data, 'approvals.jsonl'), '');
  a.say([a.prompt('release 1.2.3 now')]);
  for (const bad of [go('v1.2.3', '--deploys', 'no'), go('--force'), go('v1 x'), run(s, ['--scope', 'refund', '--tag', 'v1.2.3'])]) assert.equal(bad.code, 1);
  assert.equal(run(s, ['--go', 'refund', head, '--tag', 'v1.2.3'], { ONSCOPE_MASTER: '' }).code, 1, 'only the master');
  const ok = go();
  assert.equal(ok.code, 0, ok.stderr);
  assert.deepEqual(tagGos().map((r) => [r.tag, r.commit, r.by, r.prompt]), [['v1.2.3', head, 'master', 'release 1.2.3 now']]);
  assert.match(run(s, ['--approved', 'refund', tagGos()[0].id]).stdout, /^NOT APPROVED/, 'no answer to a question');
});

// #864 item 3: a flag where it does not apply was ignored; it is refused, and nothing runs.
test('--deploys outside --go and --respawn-all with any other flag are refused (#864)', () => {
  const s = setup();
  const scope = run(s, ['--scope', 'refund', '--owns', 'api/**', '--deploys', 'no']);
  assert.equal(scope.code, 1);
  assert.match(scope.stderr, /--deploys goes only with --go <worker> <reviewed head>/);
  const named = run(s, ['--respawn-all', '--name', 'refund']);
  assert.equal(named.code, 1);
  assert.match(named.stderr, /--respawn-all takes nothing else: --name goes on a run of its own/);
  assert.match(run(s, ['--respawn-all', 'refund']).stderr, /--respawn-all takes nothing else: "refund" goes on a run of its own/);
  assert.deepEqual(s.claudeCalls().filter((c) => c.argv[0] === 'respawn'), []);
});

// #864 item 1: --deploys full-control passing where the production switch is loosened had no test, and an allow of a
// merge question whose words are no merge, or a decision of another kind, passed with either clause dropped.
test('--go --deploys: full-control passes where production is auto; an allow that is no merge question is no go (#864)', () => {
  const s = setup();
  const a = approvals(s);
  const git = (...args) => execFileSync('git', ['-C', a.w.worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(a.w.worktree, { recursive: true });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'reviewed');
  const head = git('rev-parse', 'HEAD');
  const rec = (over) => appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', kind: 'question', decision: 'allow', by: 'owner', via: 'master', ...over })}\n`);
  // No choices to pick from: only the question's own words say whether it is a merge.
  rec({ id: 'a-12121212', what: '[อนุมัติ] push feat/refund and open the PR?' });
  // A merge in its words, but a request, not an [อนุมัติ] question.
  rec({ id: 'a-34343434', kind: 'request', what: 'merge PR #12 into main' });
  for (const id of ['a-12121212', 'a-34343434']) {
    const r = run(s, ['--go', 'refund', head, '--deploys', id]);
    assert.equal(r.code, 1, id);
    assert.match(r.stderr, new RegExp(`no go: ${id} is no merge the owner allowed for refund`));
  }
  // Production auto, confirmed by the owner's yes mark as safety.mjs set writes it: FULL CONTROL.
  const at = new Date(Date.now() - 60_000).toISOString();
  const change = { scope: 'global', line: 'production', to: 'auto', request: 'req-1' };
  writeFileSync(join(s.data, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { production: 'auto' } }, log: [{ ...change, at }] }));
  writeFileSync(join(s.data, 'safety.confirmed.json'), JSON.stringify({ marks: [{ ...change, used: true, usedAt: at }] }));
  const full = run(s, ['--go', 'refund', head, '--deploys', 'full-control']);
  assert.equal(full.code, 0, full.stderr);
  assert.match(full.stdout, /say it deploys to live on FULL CONTROL/);
  assert.equal(a.records().findLast((r) => r.kind === 'go').deploys, 'full-control');
});

// #864 item 1: approve() passes the id's last decision as `since` to ownerProof and orderProof; only the lib pinned it.
// A typed yes or an earlier merge order from before a recorded no is no yes for the id now.
test('--approve: a typed yes or a merge order from before the id\'s last decision is no yes (#864)', () => {
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  listAgents(s, []);
  assert.equal(run(s, ['--approve', 'refund', id, 'deny']).code, 0);
  a.say([a.reply(`refund: ${PUSH_Q} (${id})`), a.prompt('ok', { timestamp: ago(60_000) })]);
  const typed = run(s, ['--approve', 'refund', id, 'allow']);
  assert.equal(typed.code, 1, typed.stdout);
  assert.match(typed.stderr, new RegExp(`from before ${id}'s last decision`));
  const m = setup();
  const b = approvals(m, { question: MERGE_Q });
  const mid = b.qid.exec(run(m, ['--pending']).stdout)[1];
  listAgents(m, []);
  assert.equal(run(m, ['--approve', 'refund', mid, 'deny']).code, 0);
  b.say([b.reply('refund PR #3 is green and ready to merge.'), b.prompt('merge refund', { timestamp: ago(60_000) }), b.reply('noted'), b.prompt('show me the CI log')]);
  const order = run(m, ['--approve', 'refund', mid, 'allow', 'merge เลย']);
  assert.equal(order.code, 1, order.stdout);
  assert.match(order.stderr, /nor is there an earlier order: .*from before the id's last decision/);
  assert.equal(b.records().filter((r) => r.decision === 'allow').length, 0);
});

// #864 item 3, the master's review of #903: --go given with --scope was dropped (the --scope run exited first, so no go
// was recorded and the scope changed). --go takes only its worker, its head and --deploys; any other flag is refused in
// either order, and nothing changes.
test('--go with --scope or any other command flag is refused in either order, and nothing changes (#864)', () => {
  const s = setup();
  const a = approvals(s);
  const before = JSON.stringify(workers(s));
  for (const args of [
    ['--go', 'refund', 'HEAD', '--deploys', 'no', '--scope', 'refund', '--owns', 'lib/**'],
    ['--scope', 'refund', '--owns', 'docs/**', '--go', 'refund', 'HEAD', '--deploys', 'no'],
    ['--go', 'refund', 'HEAD', '--deploys', 'no', '--end', 'refund'],
  ]) {
    const r = run(s, args);
    assert.equal(r.code, 1, `${args.join(' ')}: ${r.stdout}`);
    assert.match(r.stderr, /--go takes only the worker, the reviewed head and --deploys: --(scope|owns|end) goes on a run of its own\. Nothing was changed/);
  }
  assert.equal(JSON.stringify(workers(s)), before);
  assert.deepEqual(a.records(), []);
});

// #1122 (PR #1040): the master asked a question the worker's thread holds, after the owner's allow of it. --approved
// refused that allow ("asked again"); --go read only the thread's stamp and took it.
test('#1122 --go refuses an allow from before the master\'s own --ask of a question the thread holds', async () => {
  const s = setup();
  const a = approvals(s);
  const git = (...args) => execFileSync('git', ['-C', a.w.worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(a.w.worktree, { recursive: true });
  git('init', '-q');
  git('switch', '-q', '-c', 'chore/refund');
  git('commit', '-q', '--allow-empty', '-m', 'reviewed');
  const head = git('rev-parse', 'HEAD');
  const merge = '[อนุมัติ] merge PR #12 into main (deploys to live) [merge | not yet]';
  const { questionId } = await import('../skills/master/scripts/lib/approve.mjs');
  const qid = questionId(merge);
  const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${a.w.session}\nwaiting_on_owner: ${merge}\nwaiting_at: ${ago(10)}\nwaiting_stamps: ${ago(10)}\nwaiting_stamps_at: ${ago(10)}\n---\n# refund\n`);
  appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: ago(7), id: qid, worker: 'refund', kind: 'question', what: merge, decision: 'allow', choice: 'merge', by: 'owner', via: 'master' })}\n`);
  // The allow answers the thread's ask: a go.
  assert.equal(run(s, ['--go', 'refund', head, '--deploys', qid]).code, 0);
  // The master asks it again, five minutes ago: that allow is from before this ask.
  appendFileSync(join(s.data, 'asks.jsonl'), `${JSON.stringify({ at: ago(5), worker: 'refund', id: qid, what: merge, master: null })}\n`);
  const r = run(s, ['--go', 'refund', head, '--deploys', qid]);
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, new RegExp(`no go: ${qid} is open again for refund since .*that yes was for an earlier ask`));
  assert.match(run(s, ['--approved', 'refund', qid]).stdout, /^NOT APPROVED: .* was asked again/);
});

// #1122 (PR #1040): the worker asked the master's --ask question again (a newer thread stamp), then its thread let it
// go. The ask line still said the older time, so a yes typed between the two asks approved the question asked after it.
test('#1122 --approve reads the ask time of a dropped master question from its last thread stamp, not the older --ask line', () => {
  const Q = '[อนุมัติ] create the alert? [yes | no]';
  const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
  const s = setup();
  const a = approvals(s, { question: Q });
  listAgents(s, []);
  const id = /^refund (a-[0-9a-f]{8})/.exec(run(s, ['--ask', 'refund', 'create the alert?', 'yes', 'no']).stdout)[1];
  const file = join(s.data, 'asks.jsonl');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/"at":"[^"]+"/, `"at":"${ago(30)}"`));
  writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^waiting_on_owner: .*$/m, 'waiting_on_owner: null'));
  // The thread held it again 5 minutes ago and dropped it 2 minutes ago (map.mjs logs the drop with that stamp); the
  // worker started an hour ago (a drop from before its start is an earlier worker's).
  const reg = JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8'));
  writeFileSync(join(s.data, 'workers.json'), JSON.stringify({ ...reg, workers: reg.workers.map((x) => ({ ...x, started: ago(60) })) }));
  writeFileSync(join(s.data, 'domains', 'shop-demo', 'dropped-asks.jsonl'), `${JSON.stringify({ at: ago(2), thread: 'thread:refund', what: Q, asked: ago(5), session: a.w.session })}\n`);
  const log = join(s.data, 'domains', 'shop-demo', 'dropped-asks.jsonl');
  const yes = (min) => a.say([a.reply(`refund ${id} waits`), a.prompt(`อนุมัติ ${id} yes`, { timestamp: ago(min) })]);
  yes(10);
  const old = run(s, ['--approve', 'refund', id, 'allow', 'yes']);
  assert.equal(old.code, 1, old.stdout);
  assert.match(old.stderr, new RegExp(`from before ${id} was asked`));
  assert.deepEqual(a.records(), []);
  // The master's review of #1175: the drop is matched by the question's id (the thread's copy may differ in its outer
  // spaces), and a drop log that cannot be read leaves the last ask unknown, so even a yes just typed approves nothing.
  writeFileSync(log, readFileSync(log, 'utf8').replace(JSON.stringify(Q), JSON.stringify(`${Q} `)));
  assert.equal(run(s, ['--approve', 'refund', id, 'allow', 'yes']).code, 1);
  chmodSync(log, 0);
  yes(1);
  const unread = run(s, ['--approve', 'refund', id, 'allow', 'yes']);
  chmodSync(log, 0o600);
  assert.equal(unread.code, 1, unread.stdout);
  assert.match(unread.stderr, new RegExp(`from before ${id} was asked`));
  assert.deepEqual(a.records(), []);
  // A yes typed after that last ask approves it.
  yes(1);
  const res = run(s, ['--approve', 'refund', id, 'allow', 'yes']);
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(a.records().map((r) => [r.id, r.decision, r.by]), [[id, 'allow', 'owner']]);
});

// #1122 (PR #1116): no CLI test held that a worker's name beside อนุมัติ still picks its one open item.
test('#1122 --approve allow takes "<worker> อนุมัติ" for the worker\'s one open item', () => {
  const s = setup();
  const a = approvals(s);
  rmSync(join(s.data, 'queue', `${a.req.id}.json`));
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  listAgents(s, []);
  a.say([a.reply(`refund: ${PUSH_Q} (${id})`), a.prompt('refund อนุมัติ')]);
  const r = run(s, ['--approve', 'refund', id, 'allow']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual([a.records()[0].by, a.records()[0].decision], ['owner', 'allow']);
});

// #1276: the issue's repro, through --approve: the owner's yes, then a compaction summary.
test('--approve allow takes the owner\'s yes when a compaction summary landed after it, and never a yes in the summary', () => {
  const s = setup();
  const a = approvals(s);
  const summary = (text) => ({ type: 'user', isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: 'user', content: text }, timestamp: new Date().toISOString() });
  const asked = a.reply('refund asks to run git push (1763300000000-4242). อนุมัติไหม?');
  a.say([asked, summary('yes 1763300000000-4242')]);
  assert.equal(run(s, ['--approve', 'refund', a.req.id, 'allow']).code, 1);
  assert.equal(a.decision(), null);
  a.say([asked, a.prompt('อนุมัติ'), summary('This session is being continued from a previous conversation.')]);
  const res = run(s, ['--approve', 'refund', a.req.id, 'allow']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(a.decision(), `allow ${a.req.nonce}`);
  assert.equal(a.records()[0].prompt, 'อนุมัติ');
});
