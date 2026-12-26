// worker.mjs tests, part of the split of tests/worker.test.mjs (#873); the shared fakes and helpers are in tests/lib/worker-fixture.mjs.
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup, run, listAgents, resumes, threadFile, PUSH_Q, approvals, pressRows, peerReady, RUN_Q, PENDING_W, pendingRows, pressed, MERGE_Q, peerSays, inboxRows } from './lib/worker-fixture.mjs';

test('--approved: an ask made again after its decision is not approved by that decision', () => {
  const s = setup();
  const a = approvals(s);
  listAgents(s, []);
  const id = /^refund (a-[0-9a-f]{8})/.exec(run(s, ['--ask', 'refund', 'deploy the docs site?']).stdout)[1];
  a.say([...pressRows(`refund (${id}): deploy the docs site?`, 'yes', { labels: ['yes', 'no'] })]);
  const res = run(s, ['--approve', 'refund', id, 'allow']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(run(s, ['--approved', 'refund', id]).stdout, /^APPROVED /);
  assert.doesNotMatch(run(s, ['--pending']).stdout, new RegExp(id));
  assert.doesNotMatch(run(s, ['--ask', 'refund', 'deploy the docs site?']).stdout, /already open/);
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^refund ${id} question`, 'm'));
  const again = run(s, ['--approved', 'refund', id]);
  assert.equal(again.code, 1);
  assert.match(again.stdout, new RegExp(`^NOT APPROVED: ${id} was asked again at \\S+, after its last decision; do not do the step: wait for the owner's answer to it$`, 'm'));
});

test('an ask made before --pending ran does not stop a reworded question\'s carry; one made after it does (#371)', () => {
  // The command as --master-settings prints it, and as the master skill gives it (quoted, from the plugin's data folder).
  for (const [after, bin] of [[false, (s) => join(s.cfg, 'onscope', 'bin', 'worker.mjs')], [true, (s) => join(s.cfg, 'onscope', 'bin', 'worker.mjs')], [false, (s) => `"${s.cfg}/plugins/data/onscope-onscope/../../../onscope/bin/worker.mjs"`]]) {
    const s = setup();
    const a = approvals(s, { question: RUN_Q });
    listAgents(s, []);
    const ask = () => run(s, ['--ask', 'refund', 'deploy the docs site?']);
    if (!after) assert.equal(ask().code, 0);
    const ranAt = new Date().toISOString();
    const listed = run(s, ['--pending']).stdout;
    const old = a.qid.exec(listed)[1];
    if (after) assert.equal(ask().code, 0);
    a.say([...pendingRows(listed, `node ${bin(s)} --pending`, ranAt), ...pressRows(`refund (${old}): run the migration on the test database?`, 'run it', { labels: ['run it', 'skip'] })]);
    writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^waiting_on_owner: .*$/m, 'waiting_on_owner: [อนุมัติ] run the  migration on the test database? [run it | skip]'));
    const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
    assert.notEqual(id, old);
    const res = run(s, ['--approve', 'refund', id, 'allow', 'run it']);
    assert.equal(res.code, after ? 1 : 0, `${after}: ${res.stderr}`);
    assert.equal(a.records().length, after ? 0 : 1);
    if (!after) assert.equal(a.records()[0].proof, 'reworded');
  }
});

test('--approve allow is refused on a press that is no owner\'s allow for that id (#352)', () => {
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  listAgents(s, []);
  const q = `refund (${id}): push feat/refund and open the PR?`;
  const old = new Date(Date.now() - 16 * 60_000).toISOString();
  for (const [why, rows, said, choice] of [
    ['a pressed deny', pressRows(q, 'wait'), /the owner pressed "wait", not "push"/],
    ['a pressed deny, with no choice given', pressRows(q, 'wait'), /the owner pressed "wait", not "push"/, null],
    ['a press on a question without the id', pressRows('refund: push feat/refund and open the PR?', 'push'), /no AskUserQuestion of the master's own holds/],
    ['an answer that is a tool result of another tool', pressRows(q, 'push', { tool: 'Bash' }), /no AskUserQuestion of the master's own holds/],
    ['answers Claude filled into the question itself', pressRows(q, 'push', { input: { questions: [{ question: q }], answers: { [q]: 'push' } } }), /no AskUserQuestion of the master's own holds/],
    ['an answer the owner did not press (a hook filled it)', pressRows(q, 'push', { decision: { decision: 'accept', source: 'hook' } }), /was not pressed by the owner/],
    ['a press older than 15 minutes', pressRows(q, 'push', { timestamp: old }), /older than 15 minutes/],
    ['a later press of the deny choice', [...pressRows(q, 'push'), ...pressRows(q, 'wait')], /the owner pressed "wait"/],
    ['the owner\'s own stop typed after the press', [...pressRows(q, 'push'), a.prompt('wait, not yet')], /reads as a stop/],
    ['the owner\'s typed yes, then a pressed deny', [a.reply(`(${id})`), a.prompt('yes'), ...pressRows(q, 'wait')], /the owner's later no: the owner pressed "wait"/],
    ['the owner\'s own no typed after the press', [...pressRows(q, 'push'), a.prompt('deny')], /reads as a stop or a no/],
    ['a question for another worker', pressRows(`docs (${id}): push the branch and open the PR?`, 'push'), new RegExp(`does not start with "refund \\(${id}\\)"`)],
    // #371: the worker's name as a word in the text is not whose question it is; only the `<name> (<id>)` head is.
    ['a question for another worker that names refund in its words', pressRows(`docs (${id}): push the refund branch?`, 'push'), /does not start with "refund/],
    ['a question with the name and the id but no head', pressRows(`push feat/refund (${id}) for refund?`, 'push'), /does not start with "refund/],
    ['the head later in the text', pressRows(`push the branch? refund (${id})`, 'push'), /does not start with "refund/],
    ['a head with another id', pressRows(`refund (a-00000000): push ${id}?`, 'push'), /does not start with "refund/],
    ['one question that holds two waiting ids', pressRows(`refund (${id}): push, and ${a.req.id} (git push). Allow?`, 'push'), new RegExp(`also holds ${a.req.id}: ask each id in its own question`)],
    ['a request id that only starts another id', pressRows(`refund (${a.req.id}7): run git push. Allow?`, 'Allow'), /no AskUserQuestion of the master's own holds/, a.req.id],
  ]) {
    a.say(rows);
    const res = run(s, ['--approve', 'refund', ...(typeof choice === 'string' ? [choice, 'allow'] : [id, 'allow', ...(choice === null ? [] : ['push'])])]);
    assert.equal(res.code, 1, why);
    assert.match(res.stderr, said, why);
    assert.deepEqual(a.records(), [], why);
    assert.deepEqual(resumes(s), [], why);
    assert.equal(a.decision(), null, why);
  }
  // A press older than the id's last decision decides nothing again (the same question asked again keeps its id).
  a.say(pressRows(q, 'push'));
  writeFileSync(join(s.data, 'approvals.jsonl'), JSON.stringify({ at: new Date(Date.now() + 1000).toISOString(), worker: 'refund', id, kind: 'question', decision: 'deny', by: 'master', via: 'master' }) + '\n');
  const again = run(s, ['--approve', 'refund', id, 'allow', 'push']);
  assert.equal(again.code, 1);
  assert.match(again.stderr, /older than its last decision/);
  // The label as Claude capitalised it is the same choice.
  writeFileSync(join(s.data, 'approvals.jsonl'), '');
  a.say(pressRows(q, 'Push (Recommended)'));
  assert.equal(run(s, ['--approve', 'refund', id, 'allow', 'push']).code, 0);
});
test('--approve allow takes a pressed label that is the worker\'s choice with yes words around it, a peer\'s message after it (#371)', () => {
  // #424: a label built from a plain yes and the id or the worker's name the question holds is the plain yes, the first choice.
  for (const label of ['Yes, run it', 'Yes — run it (Recommended)', 'อนุมัติ: run it', 'run it', 'run it (แนะนำ)', 'Yes', 'yes <id>', 'อนุมัติ refund (<id>)']) {
    const s = setup();
    const a = approvals(s, { question: RUN_Q });
    const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
    listAgents(s, []);
    a.say([...pressRows(`refund (${id}): run the migration on the test database?`, label.replace('<id>', id)), peerReady()]);
    // The issue's repro (#424) names no choice: a plain allow picks the first.
    const res = run(s, ['--approve', 'refund', id, 'allow', ...(label.includes('<id>') ? [] : ['run it'])]);
    assert.equal(res.code, 0, `${label}: ${res.stderr}`);
    const [r] = a.records();
    assert.equal(r.by, 'owner', label);
    assert.equal(r.choice, label.includes('<id>') ? undefined : 'run it', label);
    assert.equal(r.promptSource, 'pressed', label);
  }
});

test('--approve allow is refused on a pressed label that is not clearly the allow choice (#371)', () => {
  for (const [label, said] of [
    ['No, don\'t run it', /the owner pressed "No, don't run it", not "run it"/],
    ['run it later', /not "run it"/],
    ['Yes, skip', /not "run it"/],
    ['run it or skip', /not "run it"/],
    ['Recommended', /not "run it"/],
    ['Yes a-00000000', /not "run it"/],
    ['run it all', /not "run it"/],
    ['Approve all, run it', /not "run it"/],
  ]) {
    const s = setup();
    const a = approvals(s, { question: RUN_Q });
    const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
    listAgents(s, []);
    a.say([...pressRows(`refund (${id}): run the migration on the test database?`, label), peerReady()]);
    const res = run(s, ['--approve', 'refund', id, 'allow', 'run it']);
    assert.equal(res.code, 1, label);
    assert.match(res.stderr, said, label);
    assert.deepEqual(a.records(), [], label);
  }
});
test('a press on a reworded question carries to its new id only from the same worker\'s --pending line with the same choice words, once (#371)', async () => {
  const { pressedProof, questionId, choicesOf } = await import('../skills/master/scripts/lib/approve.mjs');
  const WAS = '[อนุมัติ] run the migration on the test database? [run it (แนะนำ) | skip]';
  const OLD = questionId(WAS);
  const listed = (who = 'refund', text = WAS, id = OLD) => pendingRows(`${who} ${id} question ${text}\n`);
  const rows = (answer, { who = 'refund', at, before = listed() } = {}) => [...before, ...pressRows(`${who} (${OLD}): run the migration on the test database?`, answer, { labels: ['run it', 'skip'], ...(at ? { timestamp: at } : {}) }), peerReady()];
  const NOW_Q = '[อนุมัติ]  run the migration on the  test \tdatabase?  [run it (แนะนำ)  |  skip] ';
  const NEW = questionId(NOW_Q);
  const reworded = (choices = ['run it', 'skip'], since, text = NOW_Q) => ({ text, choices, since, worker: [PENDING_W] });
  const ask = (all, opts = {}) => pressedProof(all, NEW, 'refund', Date.now(), { choice: 'run it', plain: 'run it', others: [], reworded: reworded(), ...opts });
  const ok = ask(rows('run it'));
  assert.equal(ok.ok, true, ok.why);
  assert.equal(ok.via, 'reworded');
  assert.equal(ok.from, OLD);
  assert.equal(ok.text, 'run it');
  // The master's own label for the choice.
  assert.equal(ask(rows('Yes, run it (Recommended)')).ok, true);
  // A newer press about another worker's question does not hide it.
  const docsQ = '[อนุมัติ] publish the docs site? [publish | wait]';
  assert.equal(ask([...pendingRows(`docs ${questionId(docsQ)} question ${docsQ}\n`), ...rows('run it'), ...pressRows(`docs (${questionId(docsQ)}): publish the docs site?`, 'publish', { labels: ['publish', 'wait'] })]).ok, true);
  const before = new Date(Date.now() - 60_000).toISOString();
  const none = /nor one about refund's earlier wording of it that --pending showed with the same choices$/;
  for (const [why, res, said] of [
    ['no reworded option given (the caller does not ask for it)', pressedProof(rows('run it'), NEW, 'refund', Date.now(), { choice: 'run it', plain: 'run it' }), new RegExp(`no AskUserQuestion of the master's own holds ${NEW} with the owner's press$`)],
    ['other choice words', ask(rows('run it'), { reworded: reworded(['run it', 'wait']) }), none],
    ['one choice more', ask(rows('run it'), { reworded: reworded(['run it', 'skip', 'later']) }), none],
    ['the choices in another order (the yes is another one)', ask(rows('run it'), { reworded: reworded(['skip', 'run it']) }), none],
    ['the old id still waits', ask(rows('run it'), { others: [OLD] }), none],
    ['--pending showed the old id as another worker\'s', ask(rows('run it', { before: listed('docs') })), none],
    ['a --pending line whose text is not the id\'s', ask(rows('run it', { before: listed('refund', WAS.replace('test', 'live')) })), none],
    ['no --pending run: the line only in a peer\'s message', ask(rows('run it', { before: [{ ...peerReady(), message: { role: 'user', content: `refund ${OLD} question ${WAS}` } }] })), none],
    ['the line from a Bash run that is not --pending', ask(rows('run it', { before: pendingRows(`refund ${OLD} question ${WAS}\n`, 'cat notes.txt') })), none],
    ['the line echoed by a command that only names --pending', ask(rows('run it', { before: pendingRows(`refund ${OLD} question ${WAS}\n`, `echo "refund ${OLD} question ${WAS}" # --pending`) })), none],
    ['the new wording adds a word', ask(rows('run it'), { reworded: reworded(undefined, undefined, '[อนุมัติ] run the migration on the production database? [run it | skip]') }), /changes the question the owner pressed about/],
    ['the new wording adds a number', ask(rows('run it'), { reworded: reworded(undefined, undefined, '[อนุมัติ] run the 0042 migration on the test database? [run it | skip]') }), /changes the question/],
    ['the new wording adds a one-digit number', ask(rows('run it'), { reworded: reworded(undefined, undefined, '[อนุมัติ] run the migration on test database 2? [run it | skip]') }), /changes the question/],
    ['the new wording drops a word', ask(rows('run it'), { reworded: reworded(undefined, undefined, '[อนุมัติ] run the migration on the database? [run it | skip]') }), /changes the question/],
    ['the new wording moves a word', ask(rows('run it'), { reworded: reworded(undefined, undefined, '[อนุมัติ] run the test migration on the database? [run it | skip]') }), /changes the question/],
    ['the new wording changes a punctuation mark', ask(rows('run it'), { reworded: reworded(undefined, undefined, '[อนุมัติ] run the migration on the test database! [run it (แนะนำ) | skip]') }), /changes the question/],
    ['the new wording drops the recommended mark', ask(rows('run it'), { reworded: reworded(undefined, undefined, '[อนุมัติ] run the migration on the test database? [run it | skip]') }), /changes the question/],
    ['the new wording changes case', ask(rows('run it'), { reworded: reworded(undefined, undefined, '[อนุมัติ] Run the migration on the TEST database? [run it (แนะนำ) | skip]') }), /changes the question/],
    ['the new wording adds a short word', ask(rows('run it'), { reworded: reworded(undefined, undefined, '[อนุมัติ] run no migration on the test database? [run it | skip]') }), /changes the question/],
    ['--pending showed the new id before the press: a sibling, not a rewording', ask(rows('run it', { before: pendingRows(`refund ${OLD} question ${WAS}\nrefund ${NEW} question ${NOW_Q}\n`) })), new RegExp(`${NEW} was waiting already when the owner pressed about`)],
    ['--pending run only after the press', ask([...rows('run it', { before: [] }), ...listed()]), none],
    ['a decision recorded for the worker since the press', ask(rows('run it', { at: before }), { reworded: reworded(undefined, new Date().toISOString()) }), /older than refund's last recorded decision/],
    ['the pressed deny', ask(rows('skip')), new RegExp(`the owner pressed "skip", not "run it" \\(the press about ${OLD}, which refund reworded as ${NEW}\\)`)],
    ['a press about another worker', ask(rows('run it', { who: 'docs', before: listed('docs') })), none],
    ['a peer\'s message alone', ask([peerReady()]), /no AskUserQuestion/],
  ]) {
    assert.equal(res.ok, false, why);
    assert.match(res.why, said, why);
  }
  // A code span stays as written: its punctuation is the command.
  const CODE = '[อนุมัติ] run `rm -rf ./build/cache` now? [run it | skip]';
  const codeRows = [...pendingRows(`refund ${questionId(CODE)} question ${CODE}\n`), ...pressRows(`refund (${questionId(CODE)}): run the cleanup?`, 'run it', { labels: ['run it', 'skip'] })];
  const codeAsk = (text) => pressedProof(codeRows, questionId(text), 'refund', Date.now(), { choice: 'run it', plain: 'run it', others: [], reworded: { text, choices: ['run it', 'skip'], worker: [PENDING_W] } });
  assert.equal(codeAsk('[อนุมัติ] run  `rm -rf ./build/cache`   now? [run it | skip]').ok, true);
  for (const text of ['[อนุมัติ] run `RM -rf ./build/cache` now? [run it | skip]', '[อนุมัติ] run `rm  -rf ./build/cache` now? [run it | skip]']) {
    assert.match(codeAsk(text).why ?? 'carried', /changes the question/, text);
  }
  // An unclosed backtick is code to the end of the text: spacing in it counts too.
  const OPEN = '[อนุมัติ] run `rm -rf x now? [run it | skip]';
  const openAsk = (text) => pressedProof([...pendingRows(`refund ${questionId(OPEN)} question ${OPEN}\n`), ...pressRows(`refund (${questionId(OPEN)}): run it?`, 'run it', { labels: ['run it', 'skip'] })],
    questionId(text), 'refund', Date.now(), { choice: 'run it', plain: 'run it', others: [], reworded: { text, choices: ['run it', 'skip'], worker: [PENDING_W] } });
  assert.equal(openAsk('[อนุมัติ]  run `rm -rf x now? [run it | skip]').ok, true);
  assert.match(openAsk('[อนุมัติ] run `rm  -rf x now? [run it | skip]').why ?? 'carried', /changes the question/);
  // Master review of #389: the text after the choices counts, and so does every symbol outside a code span.
  const carry = (was, now, listing = `refund ${questionId(was)} question ${was}\n`, name = 'refund', about = 'refund', { command, ranAt, pressAt, asks } = {}) => pressedProof(
    [...pendingRows(listing, command, ranAt), ...pressRows(`${about} (${questionId(was)}): go ahead?`, 'run it', { labels: ['run it', 'skip'], ...(pressAt ? { timestamp: pressAt } : {}) })],
    questionId(now), name, Date.now(), { choice: 'run it', plain: 'run it', others: [], reworded: { text: now, choices: choicesOf(now), asks, worker: [PENDING_W, '/Users/x/Application Support/onscope/bin/worker.mjs'] } });
  const TAIL = '[อนุมัติ] run the migration? [run it | skip] on the test database';
  assert.equal(carry(TAIL, '[อนุมัติ] run the migration?  [run it | skip]  on the test database').ok, true);
  for (const [was, now] of [
    [TAIL, '[อนุมัติ] run the migration? [run it | skip] on the production database'],
    ['[อนุมัติ] delete ./cache now? [run it | skip]', '[อนุมัติ] delete /cache now? [run it | skip]'],
    ['[อนุมัติ] set replicas to -1 offset 3? [run it | skip]', '[อนุมัติ] set replicas to 1 offset 3? [run it | skip]'],
    // Master review of 33b3ac0: case outside a code span counts too.
    ['[อนุมัติ] wipe /srv/Data now? [run it | skip]', '[อนุมัติ] wipe /srv/data now? [run it | skip]'],
    ['[อนุมัติ] run unset PATH in the shell? [run it | skip]', '[อนุมัติ] run unset path in the shell? [run it | skip]'],
    [TAIL, '[อนุมัติ] run the migration? [run it | skip] on the TEST database'],
  ]) assert.match(carry(was, now).why ?? 'carried', /changes the question/, now);
  // Master review of 33b3ac0: workers api and web wait on the same text (one id X); the owner presses api's; web
  // rewords. Whose question a press answered is its `<name> (<id>)` head, never "web" as a word in its text.
  const SAME = '[อนุมัติ] rebuild the web bundle? [run it | skip]';
  const X = questionId(SAME);
  const SAME2 = '[อนุมัติ]  rebuild the web bundle? [run it | skip]';
  const both = `api ${X} question ${SAME}\nweb ${X} question ${SAME}\n`;
  const webOnly = `web ${X} question ${SAME}\n`;
  const aboutApi = (opts) => pressedProof([...pendingRows(opts.listing, opts.command, opts.ranAt), ...pressRows(`api (${X}): rebuild the web bundle?`, 'run it', { labels: ['run it', 'skip'], ...(opts.pressAt ? { timestamp: opts.pressAt } : {}) })],
    questionId(SAME2), 'web', Date.now(), { choice: 'run it', plain: 'run it', others: [], reworded: { text: SAME2, choices: ['run it', 'skip'], asks: opts.asks, worker: [PENDING_W] } });
  assert.match(carry(SAME, SAME2, both, 'web', 'web').why ?? 'carried', new RegExp(`listed ${X} for api, web when the owner pressed`));
  const noneWeb = /nor one about web's earlier wording of it that --pending showed/;
  // 1. A --pending run cut by a pipe (`| tail -1` drops api's row), the press about api.
  assert.match(aboutApi({ listing: webOnly, command: 'node ~/.claude/onscope/bin/worker.mjs --pending | tail -1' }).why ?? 'carried', noneWeb);
  // and a run that is no plain --pending run counts not at all, whoever the press is about.
  for (const command of ['node ~/.claude/onscope/bin/worker.mjs --pending | tail -1', 'node ~/.claude/onscope/bin/worker.mjs --pending 2>&1 | head -20',
    'node ~/.claude/onscope/bin/worker.mjs --pending > /tmp/p; cat /tmp/p', 'node "$(echo /x)/worker.mjs" --pending', 'cd /x && node worker.mjs --pending',
    'node /x/worker.mjs --pending\necho web', 'node\n/x/worker.mjs --pending', 'node $(pwd)/worker.mjs --pending', 'node /x/worker.mjs --pending 2>&1 | tail -1',
    `node ${PENDING_W} --pending\necho web`, `node ${PENDING_W} --pending; true`, `node  ${PENDING_W} --pending`,
    // Master review of b404b6f: another script named worker.mjs (it can print one row only), never the master's own.
    'node ./worker.mjs --pending', 'node /tmp/evil/worker.mjs --pending', 'node ~/work/repo/.claude/worktrees/w1/skills/master/scripts/worker.mjs --pending',
    'node ~/.claude/onscope/bin/../../evil/worker.mjs --pending', 'node "~/.claude/onscope/bin/worker.mjs" --pending']) {
    assert.match(carry(SAME, SAME2, webOnly, 'web', 'web', { command }).why ?? 'carried', noneWeb, command);
  }
  for (const command of [`node ${PENDING_W} --pending`, `  node ${PENDING_W} --pending 2>&1 `, 'node "/Users/x/Application Support/onscope/bin/worker.mjs" --pending', "node '/Users/x/Application Support/onscope/bin/worker.mjs' --pending 2>&1"]) {
    assert.equal(carry(SAME, SAME2, webOnly, 'web', 'web', { command }).ok, true, command);
  }
  // 2. A stale --pending run: api asked after it, so the run listed X for web only; the press about api.
  const [ran, mid, pressAt] = [Date.now() - 60_000, Date.now() - 40_000, new Date(Date.now() - 20_000).toISOString()];
  const stale = { ranAt: new Date(ran).toISOString(), pressAt, asks: [{ worker: 'api', id: X, at: mid }] };
  assert.match(aboutApi({ listing: webOnly, ...stale }).why ?? 'carried', noneWeb);
  // and pressed about web: any ask between the run and the press refuses, one before the run or after the press does not.
  assert.match(carry(SAME, SAME2, webOnly, 'web', 'web', stale).why ?? 'carried', new RegExp(`api's ${X} came after the --pending run`));
  assert.match(carry(SAME, SAME2, webOnly, 'web', 'web', { ...stale, asks: [{ worker: 'docs', id: '1763600000000-42', at: mid }] }).why ?? 'carried', /docs's 1763600000000-42 came after/);
  assert.match(carry(SAME, SAME2, webOnly, 'web', 'web', { ...stale, asks: [{ worker: 'api', id: X, at: NaN }] }).why ?? 'carried', /came after/);
  for (const at of [ran - 1, ran, Date.parse(pressAt) + 1]) assert.equal(carry(SAME, SAME2, webOnly, 'web', 'web', { ...stale, asks: [{ worker: 'api', id: X, at }] }).ok, true, String(at));
  assert.equal(carry(SAME, SAME2, webOnly, 'web', 'web', { ...stale, asks: [{ worker: 'web', id: questionId(SAME2), at: mid }] }).ok, true, 'the rewording itself');
  // 3. The direct path, no rewording: the press about api is no press for web on the same id.
  const direct = pressedProof([...pendingRows(both), ...pressRows(`api (${X}): rebuild the web bundle?`, 'run it', { labels: ['run it', 'skip'] })], X, 'web', Date.now(), { choice: 'run it', plain: 'run it', others: [] });
  assert.match(direct.why ?? 'approved', new RegExp(`does not start with "web \\(${X}\\)"`));
  assert.equal(pressedProof(pressRows(`web (${X}): rebuild the web bundle?`, 'run it', { labels: ['run it', 'skip'] }), X, 'web', Date.now(), { choice: 'run it', plain: 'run it', others: [] }).ok, true);
  assert.match(codeAsk('[อนุมัติ] run `rm -rf ~/build/cache` now? [run it | skip]').why, /changes the question/);
  // Master review of b404b6f: the owner presses web's X "run it", web rewords to Y, a --pending lists Y, the master asks
  // about X again and the owner presses "skip": the newest press about X decides, so the earlier one carries to nothing.
  const Y = questionId(SAME2);
  const again = (answer, listing = `web ${Y} question ${SAME2}\n`) => pressedProof([...pendingRows(webOnly), ...pressRows(`web (${X}): rebuild the web bundle?`, 'run it', { labels: ['run it', 'skip'] }),
    ...pendingRows(listing), ...pressRows(`web (${X}): rebuild the web bundle?`, answer, { labels: ['run it', 'skip'] })],
    Y, 'web', Date.now(), { choice: 'run it', plain: 'run it', others: [], reworded: { text: SAME2, choices: ['run it', 'skip'], worker: [PENDING_W] } });
  for (const answer of ['skip', 'run it']) assert.match(again(answer).why ?? 'carried', new RegExp(`pressed about web's ${X} again after the press`), answer);
  // A later press --pending ties to X (its run listed X) is the one that carries.
  assert.equal(again('run it', webOnly).ok, true);
  assert.match(again('skip', webOnly).why ?? 'carried', /pressed "skip"/);
  // Only spaces, tabs and line breaks are spacing: an invisible character outside code counts.
  for (const [was, now] of [['[อนุมัติ] delete /\ufefftmp/cache? [run it | skip]', '[อนุมัติ] delete / tmp/cache? [run it | skip]'],
    ['[อนุมัติ] delete /tmp/cache? [run it | skip]', '[อนุมัติ] delete /tmp/cache?\u00a0[run it | skip]'],
    ['[อนุมัติ] delete /tmp/cache? [run it | skip] now', '[อนุมัติ] delete /tmp/cache? [run it | skip]\u2028now']])
    assert.match(carry(was, now).why ?? 'carried', /changes the question/, JSON.stringify(now));
  assert.equal(carry('[อนุมัติ] delete /tmp/cache? [run it | skip]', '[อนุมัติ] delete /tmp/cache?\n \t [run it | skip]').ok, true);
});

test('--approve allow on a reworded question takes the owner\'s press on its old wording, same worker and same choices only, once (#371)', () => {
  const s = setup();
  const a = approvals(s, { question: RUN_Q });
  const old = a.qid.exec(run(s, ['--pending']).stdout)[1];
  listAgents(s, []);
  const ask = (q) => {
    writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^waiting_on_owner: .*$/m, `waiting_on_owner: ${q}`));
    return a.qid.exec(run(s, ['--pending']).stdout)[1];
  };
  // The issue's second case: the master lists and asks, the owner presses the old id, the worker rewords meanwhile, a
  // peer's message lands after.
  a.say([...pendingRows(run(s, ['--pending']).stdout, `node ${join(s.cfg, 'onscope', 'bin', 'worker.mjs')} --pending`), ...pressRows(`refund (${old}): run the migration on the test database?`, 'run it', { labels: ['run it', 'skip'] }), peerReady()]);
  // A worker's or peer's message alone never approves, reworded or not.
  const changed = ask('[อนุมัติ] run the migration on the test database now? [run it | wait]');
  const refused = run(s, ['--approve', 'refund', changed, 'allow', 'run it']);
  assert.equal(refused.code, 1, 'other choices: the owner did not answer this one');
  assert.match(refused.stderr, /nor one about refund's earlier wording of it that --pending showed with the same choices/);
  assert.deepEqual(a.records(), []);
  // Same choices, but another question: the owner never saw "production".
  const other = ask('[อนุมัติ] run the migration on the production database? [run it | skip]');
  const no = run(s, ['--approve', 'refund', other, 'allow', 'run it']);
  assert.equal(no.code, 1);
  assert.match(no.stderr, /changes the question/);
  assert.deepEqual(a.records(), []);
  const id = ask('[อนุมัติ] run the  migration on the test database?  [run it | skip]');
  assert.notEqual(id, old);
  // A merge go the master marked after the press is no decision on this question: it does not make the press older.
  writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date(Date.now() + 60_000).toISOString(), worker: 'refund', id: 'go-12345678', kind: 'go', head: 'a'.repeat(40), nonce: 'b'.repeat(32), by: 'master', via: 'master' })}\n`);
  const res = run(s, ['--approve', 'refund', id, 'allow', 'run it']);
  assert.equal(res.code, 0, res.stderr);
  const [r] = a.records().filter((x) => x.kind !== 'go');
  assert.equal(r.id, id);
  assert.equal(r.by, 'owner');
  assert.equal(r.proof, 'reworded');
  assert.equal(r.from, old);
  assert.equal(r.promptSource, 'pressed');
  assert.match(inboxRows(s, 'refund').at(-1).text, /→ run it$/);
  // One press carries once: reworded again after that record, it is asked again.
  const third = ask('[อนุมัติ]  run the migration on the test  database? [run it | skip]');
  const again = run(s, ['--approve', 'refund', third, 'allow', 'run it']);
  assert.equal(again.code, 1);
  assert.match(again.stderr, /older than refund's last recorded decision/);
  assert.equal(a.records().filter((x) => x.kind !== 'go').length, 1);
});

test('--approve allow on a reworded question never takes a press about another worker (#371)', async () => {
  const s = setup();
  const a = approvals(s, { question: RUN_Q });
  listAgents(s, []);
  // docs's question with the same words, listed by --pending, pressed by the owner.
  const docs = '[อนุมัติ] run the migration on the test database? [run it | skip]';
  const { questionId } = await import('../skills/master/scripts/lib/approve.mjs');
  a.say([...pendingRows(`docs ${questionId(docs)} question ${docs}\n`), ...pressRows(`docs (${questionId(docs)}): run the migration on the test database?`, 'run it', { labels: ['run it', 'skip'] }), peerReady()]);
  writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^waiting_on_owner: .*$/m, 'waiting_on_owner: [อนุมัติ] run the 0042 migration on the test database? [run it | skip]'));
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  const res = run(s, ['--approve', 'refund', id, 'allow', 'run it']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /nor one about refund's earlier wording/);
  assert.deepEqual(a.records(), []);
});

test('the owner\'s pressed no undoes an earlier merge order for that id (#352)', () => {
  const s = setup();
  const a = approvals(s, { question: MERGE_Q });
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  listAgents(s, []);
  a.say([a.reply('refund is green.'), a.prompt('merge refund'), peerSays('x'), ...pressRows(`refund (${id}): squash-merge PR #3 into main?`, 'not now'), peerSays('x')]);
  const res = run(s, ['--approve', 'refund', id, 'allow', 'merge เลย']);
  assert.equal(res.code, 1, res.stderr);
  assert.match(res.stderr, /the owner's later no: the owner pressed "not now"/);
  assert.deepEqual(a.records(), []);
});

// Code review 2026-11-16: the cases a first version got wrong.
test('--pending reads waiting_on_owner as written: a lone [อนุมัติ] question with commas keeps its tag and its words', () => {
  const s = setup();
  const q = '[อนุมัติ] push feat/x, then open the PR? [wait for CI (แนะนำ) | push]';
  const a = approvals(s);
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${a.w.session}\nwaiting_on_owner: ${q}\n---\n# refund\n`);
  const out = run(s, ['--pending']).stdout;
  const [, id] = a.qid.exec(out);
  assert.match(out, /question \[อนุมัติ\] push feat\/x, then open the PR\? \[wait for CI \(แนะนำ\) \| push\]$/m);
  // A plain yes picks the recommended first choice, its (แนะนำ) mark taken off; a choice is named without the mark.
  a.say([a.reply(`(${id})`), a.prompt('ok')]);
  listAgents(s, []);
  assert.equal(run(s, ['--approve', 'refund', id, 'allow']).code, 0);
  assert.match(inboxRows(s, 'refund').at(-1).text, /→ wait for CI$/);
});

test('--approve deny on a question needs no master-session.json, and the worker reads it as DENIED', () => {
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  rmSync(join(s.data, 'master-session.json'));
  listAgents(s, []);
  const res = run(s, ['--approve', 'refund', id, 'deny']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(inboxRows(s, 'refund').at(-1).text, new RegExp(`^Not approved: a no from the master chat, recorded by worker\\.mjs --approve at \\S+, id ${id} .*→ ไม่อนุมัติ$`, 's'));
  const r = a.records()[0];
  assert.equal(r.by, 'master');
  assert.equal(r.master, null);
  const no = run(s, ['--approved', 'refund', id]);
  assert.equal(no.code, 2);
  assert.match(no.stdout, /^DENIED \{/);
  // An allow still needs it.
  assert.match(run(s, ['--approve', 'refund', a.req.id, 'allow']).stderr, /has not recorded its session id.*--approve refund/);
});

test('--approved holds an approval for an hour only: the same question asked again later needs a new yes', () => {
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  const old = { at: new Date(Date.now() - 61 * 60_000).toISOString(), worker: 'refund', id, kind: 'question', what: PUSH_Q, decision: 'allow', by: 'owner', via: 'master' };
  writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify(old)}\n`);
  const res = run(s, ['--approved', 'refund', id]);
  assert.equal(res.code, 1);
  assert.match(res.stdout, /over an hour old: ask again/);
  writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ ...old, at: new Date().toISOString() })}\n`);
  assert.equal(run(s, ['--approved', 'refund', id]).code, 0);
});

test('--approved records the owner\'s pane press of an [อนุมัติ] question, as the worker\'s own session shows it (#356)', () => {
  const s = setup();
  const a = pressed(s);
  a.own([a.reply('waiting on the owner')]);
  assert.match(run(s, ['--approved', 'refund', a.id]).stdout, /^NOT APPROVED: no decision .*no press of the owner's on it in refund's own session/);
  // The pane names the question when the thread holds more than one: `<question> → <choice>`.
  a.own([a.reply('waiting on the owner'), a.prompt('push feat/refund and open the PR? → push')]);
  const res = run(s, ['--approved', 'refund', a.id]);
  assert.equal(res.code, 0, res.stdout);
  assert.match(res.stdout, /^APPROVED \{/);
  const [r] = a.records();
  assert.equal(r.by, 'owner');
  assert.equal(r.via, 'pane');
  assert.equal(r.decision, 'allow');
  assert.equal(r.choice, 'push');
  assert.equal(r.session, a.w.session);
  // Recorded once: a second check reads the record and writes nothing more.
  assert.equal(run(s, ['--approved', 'refund', a.id]).code, 0);
  assert.equal(a.records().length, 1);
});

test('a pane press of the other choice is recorded as a deny; a press before the question, a free reply or the master\'s --wake text is none (#356)', () => {
  const s = setup();
  const a = pressed(s);
  a.own([a.prompt('push feat/refund and open the PR? → wait')]);
  const no = run(s, ['--approved', 'refund', a.id]);
  assert.equal(no.code, 2, no.stdout);
  assert.match(no.stdout, /^DENIED \{/);
  for (const [why, rows] of [
    ['a press older than the question', [a.prompt('push feat/refund and open the PR? → push', { timestamp: new Date(Date.parse(a.asked) - 1000).toISOString() })]],
    ['free words', [a.prompt('push feat/refund and open the PR? → push it tomorrow maybe')]],
    ['the master\'s --wake text that quotes an item', [a.prompt('Message from your onscope master "onscope-master", sent with worker.mjs --wake: hi ;; 2. push feat/refund and open the PR? → push')]],
    ['a peer\'s message', [{ ...a.prompt('push feat/refund and open the PR? → push'), isMeta: true, origin: { kind: 'peer' }, promptSource: 'system' }]],
    ['a plugin prompt with no pane delivery record', [{ ...a.prompt('push feat/refund and open the PR? → push'), origin: { kind: 'plugin', name: 'onscope', asUser: true }, promptSource: 'system' }]],
  ]) {
    const t = setup();
    const b = pressed(t);
    b.own(rows);
    const res = run(t, ['--approved', 'refund', b.id]);
    assert.equal(res.code, 1, `${why}: ${res.stdout}`);
    assert.deepEqual(b.records(), [], why);
  }
  // The same plugin prompt with the pane's delivery record counts; so does a whole set's answer naming it.
  const t = setup();
  const b = pressed(t);
  const text = 'คำตอบทุกข้อ (2): 1. which region? → eu ;; 2. push feat/refund and open the PR? → push';
  const at = new Date().toISOString();
  writeFileSync(join(t.data, 'pane-deliveries.jsonl'), `${JSON.stringify({ at, session: b.w.session, text, worker: 'refund', by: 'pane' })}\n`);
  b.own([{ ...b.prompt(text), origin: { kind: 'plugin', name: 'onscope', asUser: true }, promptSource: 'system', timestamp: at }]);
  assert.equal(run(t, ['--approved', 'refund', b.id]).code, 0);
});
