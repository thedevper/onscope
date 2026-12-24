// #1323: one question per PR. The owner's yes to a merge that deploys still counts past its hour when the PR was only
// rebased: worker.mjs --go --deploys <id> on real git, with a stand-in GitHub, and the rows check by itself.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { allYes, leavesYes, questionId, yesCarries } from '../skills/master/scripts/lib/approve.mjs';
import { approvals, NO_THREAD, pressRows, run, setup, workers } from './lib/worker-fixture.mjs';

const GH = 'acme/demo-api';
const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
const Q = '[อนุมัติ] merge PR #12 into main (deploys to live) [merge | not yet]';
const ABOUT = 'merge PR #12 into main (deploys to live)';

// The refund worker with PR #12 on a GitHub origin git reaches through a stand-in ssh; main can move on.
function world({ question = Q, choice = 'merge', ago = 2 * HOUR } = {}) {
  const s = setup();
  const git = (dir, ...a) => {
    const r = spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });
    assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  assert.equal(run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD]).code, 0);
  const [w] = workers(s);
  const tree = w.worktree;
  const main = git(s.repo, 'branch', '--show-current');
  const bare = join(s.home, 'origin.git');
  git(s.home, 'clone', '-q', '--bare', s.repo, bare);
  git(bare, 'update-ref', 'refs/heads/main', git(s.repo, 'rev-parse', main));
  git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  const ssh = join(s.home, 'ssh.sh');
  writeFileSync(ssh, `#!/bin/sh\nexec git upload-pack "${bare}"\n`);
  chmodSync(ssh, 0o755);
  if (git(s.repo, 'remote')) git(s.repo, 'remote', 'remove', 'origin');
  git(s.repo, 'remote', 'add', 'origin', `git@github.com:${GH}.git`);
  git(s.repo, 'config', 'core.sshCommand', ssh);
  git(s.repo, 'fetch', '-q', 'origin');
  git(s.repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const put = (on, file, text) => {
    mkdirSync(join(on, file, '..'), { recursive: true });
    writeFileSync(join(on, file), text);
    git(on, 'add', file);
    git(on, 'commit', '-qm', file);
    return git(on, 'rev-parse', 'HEAD');
  };
  const lines = (dir, sid, rows) => {
    mkdirSync(join(s.cfg, 'projects', dir), { recursive: true });
    writeFileSync(join(s.cfg, 'projects', dir, `${sid}.jsonl`), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  };
  const typed = (text, at = Date.now() - 5 * MIN, over = {}) => ({ type: 'user', message: { role: 'user', content: text }, origin: { kind: 'human' }, promptSource: 'typed', timestamp: iso(at), ...over });
  const file = join(s.data, 'approvals.jsonl');
  const records = () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const write = (rows) => writeFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const pressed = Date.now() - ago;
  const t = { s, w, tree, git, put, typed, records, write, pressed, id: questionId(question) };
  t.sayMaster = (...rows) => lines('-master-desk', 'master-sid', rows);
  t.sayOwn = (...rows) => lines('-refund-tree', w.session, rows);
  t.sayMaster();
  t.sayOwn();
  t.gh = (head, { pr = 12, into = 'main', down = false } = {}) => {
    const one = { number: pr, title: 'feat: refunds', head: { ref: 'feat/refund', sha: head, repo: { full_name: GH } }, base: { ref: into, repo: { default_branch: 'main', full_name: GH } } };
    writeFileSync(join(s.bin, 'gh.json'), JSON.stringify([[one]]));
    writeFileSync(join(s.bin, 'gh'), `#!/bin/sh\n${down ? 'echo "no network" >&2; exit 1' : `cat "${join(s.bin, 'gh.json')}"`}\n`);
    chmodSync(join(s.bin, 'gh'), 0o755);
  };
  t.lines = lines;
  t.go = (head, env) => run(s, ['--go', 'refund', head, '--deploys', t.id], env);
  t.gos = () => records().filter((r) => r.kind === 'go');
  // main gains a commit, and the PR's branch is rebased onto it.
  t.moveMain = (name, text = 'x\n') => {
    const other = join(s.home, 'other');
    if (!existsSync(other)) git(s.home, 'clone', '-q', bare, other);
    git(other, 'pull', '-q', 'origin', 'main');
    put(other, name, text);
    git(other, 'push', '-q', 'origin', 'HEAD:main');
    git(tree, 'fetch', '-q', 'origin');
  };
  t.rebase = (name = 'docs/other.md') => {
    t.moveMain(name);
    git(tree, 'rebase', '-q', 'origin/main');
    const head = git(tree, 'rev-parse', 'HEAD');
    t.gh(head);
    return head;
  };
  t.first = put(tree, 'api/refunds/new.ts', 'export const refund = 1;\n');
  t.gh(t.first);
  // The press, still fresh, carries the first go; then both move back to when it was pressed.
  write([{ at: iso(Date.now() - MIN), worker: 'refund', id: t.id, kind: 'question', what: question, decision: 'allow', choice, by: 'owner', via: 'pane', session: w.session, prompt: 'merge', promptAt: iso(Date.now() - MIN) }]);
  const r = t.go(t.first);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(t.gos()[0].yesAt, records()[0].promptAt, 'the go names the press it rests on');
  write(records().map((x) => (x.kind === 'go' ? { ...x, at: iso(pressed + 5 * MIN), yesAt: iso(pressed) } : { ...x, at: iso(pressed), promptAt: iso(pressed) })));
  t.refused = (head, why, note = '', env = undefined) => {
    const was = t.gos().length;
    const no = t.go(head, env);
    assert.equal(no.code, 1, `${note}${no.stdout}`);
    assert.match(no.stderr, why, note);
    assert.equal(t.gos().length, was, `${note}: nothing recorded`);
  };
  return t;
}

test('#1323: past the hour, a clean rebase of the change the yes was for needs no new question', () => {
  const t = world();
  const head = t.rebase();
  const r = t.go(head);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /still counts: the review stands/);
  const [first, second] = t.gos();
  assert.deepEqual([second.head, second.pr, second.yesAt, second.sameAs], [head, 12, first.yesAt, first.id]);
  // main moves once more: compared with the first go's head again.
  const third = t.go(t.rebase('docs/third.md'));
  assert.equal(third.code, 0, third.stderr);
  assert.equal(t.gos()[2].sameAs, first.id);
});

test('#1323: the pane\'s late copy of the yes is no stop', () => {
  const t = world();
  const head = t.rebase();
  t.sayOwn(t.typed(`${Q} → merge`, t.pressed + 2 * MIN, { origin: { kind: 'plugin', name: 'onscope', asUser: true }, promptSource: 'sdk' }));
  const r = t.go(head);
  assert.equal(r.code, 0, r.stderr);
});

test('#1323: a "not yet" pressed since, further back than the tail other checks read, asks again', () => {
  const t = world();
  const head = t.rebase();
  const filler = { type: 'assistant', message: { content: [{ type: 'text', text: 'x'.repeat(5 << 20) }] } };
  t.sayOwn(t.typed(`${ABOUT} → not yet`, t.pressed + 10 * MIN), filler, { type: 'assistant' });
  t.refused(head, /typed "merge PR #12.* → not yet" after the yes/);
});

const FILLER = [{ type: 'assistant', message: { content: [{ type: 'text', text: 'x'.repeat(5 << 20) }] } }, { type: 'assistant' }];
const NEXT = 'fefe1212-0000-4000-8000-000000000000';
// The worker runs on under a new session, as after --fresh; `mid` ran between, and its restart is on file.
const restarted = (t, mid) => {
  writeFileSync(t.s.registry, readFileSync(t.s.registry, 'utf8').replaceAll(t.w.session, NEXT));
  if (mid) appendFileSync(join(t.s.data, 'worker-numbers.jsonl'), `${JSON.stringify({ at: iso(Date.now() - 10 * MIN), worker: 'refund', event: 'fresh', session: mid })}\n`);
};

test('#1323: a bare no since the yes counts in every session of the worker, however much came after it', () => {
  for (const no of ['no', 'ไม่']) {
    const t = world();
    const head = t.rebase();
    t.sayOwn(t.typed(no), ...FILLER);
    t.refused(head, /after the yes, which may take it back/, no);
    // The session the yes was given in, one that ran between two restarts, and the one now: each in a folder of its own.
    t.sayOwn();
    restarted(t, 'abab0000-0000-4000-8000-000000000000');
    t.lines('-now', NEXT, []);
    t.lines('-mid', 'abab0000-0000-4000-8000-000000000000', [t.typed(no)]);
    t.refused(head, /after the yes, which may take it back/, `${no} in the middle session`);
    t.lines('-mid', 'abab0000-0000-4000-8000-000000000000', []);
    t.sayOwn(t.typed(no), ...FILLER);
    t.refused(head, /after the yes, which may take it back/, `${no} in the session of the yes`);
    t.sayOwn();
    const r = t.go(head);
    assert.equal(r.code, 0, r.stderr);
  }
});

test('#1323: a yes with no session on file, or a session with no transcript, does not carry', () => {
  const t = world();
  const head = t.rebase();
  const rows = t.records();
  t.write(rows.map(({ session, ...r }) => r));
  t.refused(head, /names no session of the worker/);
  t.write(rows);
  restarted(t, 'abab0000-0000-4000-8000-000000000000');
  t.lines('-now', NEXT, []);
  t.refused(head, /no transcript of refund's session abab0000/);
});

test('#1323: a no in the master chat that names the worker or the PR counts; one about another does not', () => {
  const t = world();
  const head = t.rebase();
  for (const no of ['refund: no', '#12: ไม่', 'not PR 12 please']) {
    t.sayMaster(t.typed(no));
    t.refused(head, /after the yes, which may take it back/, no);
  }
  t.sayMaster(t.typed('#13: no'), t.typed('thanks'), t.typed('refund: no', t.pressed - MIN));
  const r = t.go(head);
  assert.equal(r.code, 0, r.stderr);
});

test('#1323: only the pane\'s own whole copy of the yes is left out, never an answer to another question or a typed list', () => {
  const p = (text, at = iso(Date.now())) => ({ text, at });
  const yes = { what: Q, choice: 'merge' };
  const leaves = (text, { answers = [], pane = true, ...over } = {}) => leavesYes({ ...p(text), ...over }, yes, answers, pane);
  for (const own of ['merge', `${ABOUT} → merge`, `${Q} → merge`]) {
    assert.equal(leaves(own), true, own);
    assert.equal(leaves(own, { pane: false }), false, 'typed');
    assert.equal(leaves(own, { to: 'which first?' }), false, 'an answer');
  }
  for (const other of [`${ABOUT} → not yet`, `wait (2): 1. ${ABOUT} → merge`, 'which first? → merge', `${ABOUT} → merge ;; ship? → stop`]) assert.equal(leaves(other), false, other);
  // An answer on file: the pane's row, for this yes and for another question with no merge word, by its very text.
  const row = (over) => ({ press: true, at: iso(Date.now() - MIN), what: '[อนุมัติ] spend 5 dollars? [yes | no]', choice: 'no', text: 'spend 5 dollars? → no', ...over });
  assert.equal(leaves('spend 5 dollars? → no', { answers: [row()], pane: false }), true);
  assert.equal(leaves('merge', { answers: [row({ what: Q, choice: 'merge', text: 'merge' })], pane: false }), true, 'a wake with the pressed yes');
  for (const [text, over] of [['spend 5 dollars? → no, and hold on', {}], ['spend 5 dollars? → no', { at: iso(Date.now() - 2 * HOUR) }], ['spend 5 dollars? → no', { what: '[รีวิว] spend 5 dollars? [yes | no]' }], ['spend 5 dollars? → no', { what: '[อนุมัติ] merge the docs? [yes | no]' }], ['not yet', { what: Q, choice: 'not yet', text: 'not yet' }]]) assert.equal(leaves(text, { answers: [row(over)], pane: false }), false, JSON.stringify([text, over]));

  const t = world();
  const head = t.rebase();
  restarted(t, 'abab0000-0000-4000-8000-000000000000');
  t.lines('-now', NEXT, []);
  const mid = (...rows) => t.lines('-mid', 'abab0000-0000-4000-8000-000000000000', rows);
  for (const said of ['อย่าเพิ่ง merge นะ (2): 1. หน้า login พัง ;; 2. ปุ่มหาย', 'wait, not yet (2): 1. merge']) {
    mid(t.typed(said));
    t.refused(head, /after the yes, which may take it back/, said);
  }
  const at = iso(Date.now() - 5 * MIN);
  mid(...pressRows('PR #12: which step should wait?', 'merge', { labels: ['build', 'merge'] }).map((r) => ({ ...r, timestamp: at })));
  t.refused(head, /answered "merge" to "PR #12: which step should wait\?" after the yes/);
});

test('#1323: a press in the pane since, or the yes taken back there, asks again', () => {
  const t = world();
  const head = t.rebase();
  const row = (over) => writeFileSync(join(t.s.data, 'pane-presses.jsonl'), `${JSON.stringify({ at: iso(t.pressed + 90 * MIN), worker: 'refund', what: Q, choice: 'merge', by: 'pane', ...over })}\n`);
  for (const over of [{ choice: 'not yet' }, { withdrawn: true }, { what: '[อนุมัติ] merge the refund branch? [merge | no]' }]) {
    row(over);
    t.refused(head, /asked about the merge again/, JSON.stringify(over));
  }
  row({});
  const r = t.go(head);
  assert.equal(r.code, 0, r.stderr);
});

test('#1323: a merge question asked since and left unanswered counts past an hour, asked or dropped', () => {
  const t = world({ ago: 4 * HOUR });
  const head = t.rebase();
  const what = '[อนุมัติ] merge PR #12 into main, rebased (deploys to live) [merge | not yet]';
  const file = join(t.s.data, 'asks.jsonl');
  writeFileSync(file, `${JSON.stringify({ at: iso(t.pressed + HOUR), worker: 'refund', id: questionId(what), what })}\n`);
  t.refused(head, /asked about the merge again/, 'asked');
  writeFileSync(file, '');
  const thread = workers(t.s)[0].thread;
  mkdirSync(join(t.s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(join(t.s.data, 'domains', 'shop-demo', 'threads', `${thread.replace('thread:', '')}.md`), `---\nid: ${thread}\ndomain: shop-demo\nwaiting_on_owner: null\n---\n`);
  const drops = join(t.s.data, 'domains', 'shop-demo', 'dropped-asks.jsonl');
  // The worker started after it was dropped, as after --fresh.
  writeFileSync(drops, `${JSON.stringify({ at: iso(t.pressed + 2 * HOUR), thread, what, asked: iso(t.pressed + HOUR) })}\n`);
  t.refused(head, /asked about the merge again/, 'dropped');
  writeFileSync(drops, '');
  const r = t.go(head);
  assert.equal(r.code, 0, r.stderr);
});

test('#1323: same-change.mjs has to say the review stands: an empty answer with exit 0 is no such word', () => {
  const t = world();
  const head = t.rebase();
  const stub = join(t.s.home, 'stub.mjs');
  writeFileSync(stub, "if (process.argv[1]?.endsWith('same-change.mjs')) process.exit(0);\n");
  t.refused(head, /does not carry over to this head/, '', { NODE_OPTIONS: `--import=${stub}` });
});

const carries = (over) => {
  const at = Date.now() - 2 * HOUR;
  const to = { worker: 'refund', repoPath: '/r', github: GH, pr: 12, into: 'main' };
  const y = { at: iso(at), promptAt: iso(at), worker: 'refund', id: 'a-1', kind: 'question', what: Q, choice: 'merge', prompt: 'merge', decision: 'allow', by: 'owner', via: 'pane', ...over };
  return yesCarries([y, { at: iso(at), worker: 'refund', id: 'go-1', kind: 'go', ...to, deploys: 'a-1', yesAt: iso(at) }], y, at, to).why;
};

test('#1323: only the bare choice to the standard question carries: any other word in the question, the choice or the prompt asks again', () => {
  const ask = (choice, words = ABOUT) => `[อนุมัติ] ${words} [${choice} | not yet]`;
  for (const c of ['merge', 'squash', 'merge เลย (แนะนำ)', 'อนุมัติ merge ขึ้น production', 'yes, merge #12', 'merge to live']) assert.equal(carries({ what: ask(c), choice: c, prompt: c }), undefined, c);
  assert.equal(carries({ prompt: `${ABOUT} → merge (กดใน master pane เมื่อ 10:00)` }), undefined, 'a press sent late');
  for (const c of ['merge until 18:00', 'merge ก่อน 18:00', 'merge in window', 'merge today', 'merge now', 'merge after #11', 'merge #13', 'merge #11 #12', 'merge #12 #11']) assert.match(carries({ what: ask(c), choice: c, prompt: c }) ?? '', /may bound it/, c);
  for (const q of ['at lunch', 'on the 26th', '12/26', '๑๘.๐๐ น.', 'tmrw', 'as long as CI holds', 'pending QA', 'ตราบใดที่ CI ผ่าน', 'along with PR #13', '?']) {
    assert.match(carries({ what: ask('merge', `${ABOUT} ${q}`) }) ?? '', /may bound it/, q);
    assert.match(carries({ what: `${ask('merge')} ${q}` }) ?? '', /may bound it/, `${q}, after the choices`);
  }
  for (const what of [ABOUT, `[อนุมัติ] ${ABOUT}`, Q.replace('main', 'develop'), Q.replace('#12', '#13')]) assert.match(carries({ what }) ?? '', /may bound it/, what);
  for (const prompt of ['merge refund today', 'merge refund by 5pm', 'merge before lunch', 'this morning only', 'yes', '', undefined]) assert.match(carries({ prompt, via: 'master' }) ?? '', /may bound it/, prompt);
  assert.match(carries({ choice: undefined }) ?? '', /may bound it/);
});

test('#1323: an order typed in the master chat and recorded by --approve does not carry', () => {
  const t = world();
  const head = t.rebase();
  const [yes, go] = t.records();
  t.write([{ ...yes, via: 'master', prompt: 'merge refund today' }, go]);
  t.refused(head, /may bound it/);
});

test('#1323: --approve records the worker\'s session, where the owner\'s later words are read', () => {
  const s = setup();
  const a = approvals(s, { question: Q });
  a.say(pressRows(`refund (${questionId(Q)}): ${ABOUT}?`, 'merge', { labels: ['merge', 'not yet'] }));
  const r = run(s, ['--approve', 'refund', questionId(Q), 'allow', 'merge']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(a.records().at(-1).session, a.w.session);
});

test('#1323: any answer since the yes, in the worker\'s session or on no other worker in the master chat, asks again', () => {
  const t = world();
  const head = t.rebase();
  const answer = (q, said = 'No') => pressRows(q, said, { labels: ['Yes', 'No'] }).map((r) => ({ ...r, timestamp: iso(Date.now() - 5 * MIN) }));
  for (const q of ['The rebase is clean. Still merge now?', 'Main changed under us. Go ahead?']) {
    t.sayOwn(...answer(q));
    t.refused(head, /answered "No" to/, q);
  }
  // No word of no, and naming nobody: in the worker's own session it still counts.
  t.sayOwn(t.typed('tomorrow'), ...FILLER);
  t.refused(head, /typed "tomorrow" after the yes/);
  t.sayOwn();
  t.sayMaster(...answer('Main moved and the yes is three hours old. Go ahead with the merge?'));
  t.refused(head, /answered "No" to/);
  t.sayMaster(...answer('PR #13: which color?', 'Yes'));
  const r = t.go(head);
  assert.equal(r.code, 0, r.stderr);
});

test('#1323: anything typed in the master chat about the worker or its PR, or a no about nobody, asks again', () => {
  const t = world();
  const head = t.rebase();
  for (const said of ['refund: tomorrow', 'refund พรุ่งนี้', 'let me look at refund first', 'I changed my mind about refund', 'เปลี่ยนใจเรื่อง refund', 'PR #12 looks good', 'no', 'ยังก่อน']) {
    t.sayMaster(t.typed(said));
    t.refused(head, /after the yes, which may take it back/, said);
  }
});

test('#1323: a changed diff, or a conflict solved by hand, asks again', () => {
  const t = world();
  t.rebase();
  t.put(t.tree, 'api/refunds/new.ts', 'export const refund = 2;\n');
  const head = t.git(t.tree, 'rev-parse', 'HEAD');
  t.gh(head);
  t.refused(head, /does not carry over to this head: review again: the change differs/);

  const c = world();
  c.moveMain('api/refunds/new.ts', 'export const other = 1;\n');
  assert.notEqual(spawnSync('git', ['rebase', '-q', 'origin/main'], { cwd: c.tree, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.test' } }).status, 0, 'it conflicts');
  writeFileSync(join(c.tree, 'api/refunds/new.ts'), 'export const refund = 1;\n');
  c.git(c.tree, 'add', 'api/refunds/new.ts');
  c.git(c.tree, '-c', 'core.editor=true', 'rebase', '--continue');
  const solved = c.git(c.tree, 'rev-parse', 'HEAD');
  c.gh(solved);
  c.refused(solved, /does not carry over to this head: review again/);
});

test('#1323: a stop the owner typed to the master or the worker since, or a transcript that is not there, asks again', () => {
  const t = world();
  const head = t.rebase();
  t.sayMaster(t.typed('stop everything'));
  t.refused(head, /typed "stop everything" after the yes/);
  t.sayMaster(t.typed('stop everything', t.pressed - MIN));
  t.sayOwn(t.typed('wait, not this one'));
  t.refused(head, /last decision is deny by owner.*taken back/);

  const gone = world();
  const next = gone.rebase();
  writeFileSync(gone.s.registry, readFileSync(gone.s.registry, 'utf8').replaceAll(gone.w.session, 'fefe1212-0000-4000-8000-000000000000'));
  gone.refused(next, /no transcript of refund's session/);
});

test('#1323: a failed read of GitHub or of the base asks again, never passes', () => {
  const t = world();
  const head = t.rebase();
  t.gh(head, { down: true });
  t.refused(head, /GitHub could not be read/);
  t.gh(head);
  t.git(t.s.repo, 'config', 'core.sshCommand', 'false');
  t.refused(head, /main could not be fetched/);
});

test('#1323: another PR or base, a used yes, a hold, a day gone, or an old go with no yesAt asks again', () => {
  const t = world();
  const head = t.rebase();
  const rows = t.records();
  t.gh(head, { pr: 13 });
  t.refused(head, /may bound it/, 'pr');
  t.gh(head, { into: 'develop' });
  t.refused(head, /may bound it/, 'base');
  t.gh(head);
  t.write([...rows, { at: iso(t.pressed + 6 * MIN), worker: 'refund', id: 'x', kind: 'request', decision: 'allow', by: 'master', via: 'broker', proof: 'go-merge', carried: rows[1].id }]);
  t.refused(head, /it is used/, 'used');
  t.write(rows.map(({ yesAt, ...r }) => r));
  t.refused(head, /no go is recorded on it/, 'old go');
  t.write(rows);
  assert.equal(run(t.s, ['--hold', 'refund']).code, 0);
  t.refused(head, /holds for the owner's word|is void: it was put on hold/, 'hold');

  const old = world({ ago: 24 * HOUR + MIN });
  old.refused(old.rebase(), /not from the last 24 hours/, 'a day');
});

test('#1323: the rows check: what ends a yes, and what does not', () => {
  const at = Date.now() - 2 * HOUR;
  const to = { worker: 'refund', repoPath: '/r', github: GH, pr: 12, into: 'main' };
  const yes = { at: iso(at), promptAt: iso(at), session: 's', choice: 'merge', prompt: 'merge', worker: 'refund', id: 'a-1', kind: 'question', what: Q, decision: 'allow', by: 'owner', via: 'pane' };
  const go = { at: iso(at + MIN), worker: 'refund', id: 'go-1', kind: 'go', repoPath: '/r', github: GH, branch: 'feat/refund', head: 'h', pr: 12, into: 'main', deploys: 'a-1', yesAt: iso(at) };
  const later = (over) => ({ at: iso(at + HOUR), worker: 'refund', id: 'a-2', kind: 'question', what: 'which color?', decision: 'allow', by: 'owner', via: 'pane', ...over });
  const why = (more = [], { asks = [], y = yes, g = go, on = to, now } = {}) => yesCarries([y, g, ...more], y, at, on, asks, now).why;
  assert.equal(yesCarries([yes, go], yes, at, to).go, go);
  // Not the owner's word on this merge.
  for (const r of [later(), later({ decision: 'deny', kind: 'request', by: 'judge', via: 'broker' }), later({ worker: 'other', what: 'merge PR #13?', decision: 'deny' }), later({ worker: 'other', what: 'merge PR #12?', decision: 'deny', repoPath: '/elsewhere' })]) assert.equal(why([r]), undefined, JSON.stringify(r));
  // A no, whoever recorded it and whatever the clock says; a newer ask, answered or open.
  for (const r of [later({ decision: 'deny' }), later({ decision: 'deny', by: 'master', via: 'master' }), later({ decision: 'deny', at: iso(at - HOUR) }), later({ worker: 'other', what: 'merge PR #12 now?', decision: 'deny' })]) assert.match(why([r]), /said no since/, JSON.stringify(r));
  assert.match(why([later({ what: 'merge the refund branch? [merge | no]' })]), /asked about the merge again/);
  assert.match(why([], { asks: [{ worker: 'refund', what: 'merge PR #12, rebased? [merge | no]', at: iso(at + HOUR) }] }), /asked about the merge again/);
  assert.match(why([], { asks: [{ worker: 'refund', what: Q }] }), /asked about the merge again/, 'an ask with no time');
  assert.equal(why([], { asks: [{ worker: 'refund', what: Q, at: iso(at - MIN) }] }), undefined, 'the ask it answers');
  // A hold on the task from between the press and the first go counts too.
  assert.match(why([{ at: iso(at + 1000), kind: 'ship', decision: 'deny', worker: 'refund', names: ['refund'], repoPath: '/r', branches: [], prs: [12] }]), /void/);
  assert.match(why([], { on: { ...to, repoPath: '/x', github: 'a/b' } }), /another PR, repo or base/);
  assert.match(why([], { on: { ...to, pr: undefined }, g: { ...go, pr: undefined } }), /may bound it/, 'no PR number');
  assert.match(why([], { y: { ...yes, what: '[อนุมัติ] merge PR #11 into main (deploys to live) [merge | no]' } }), /may bound it/, 'the question names another');
  for (const over of [{ pr: 13 }, { into: 'develop' }]) assert.match(why([], { g: { ...go, ...over } }), /another PR, repo or base/, JSON.stringify(over));
  // A no or an open ask on the master's own question that names only the worker.
  const mine = { worker: 'master', what: '[อนุมัติ] refund goes live after the rebase? [yes | no]', at: iso(at + HOUR) };
  assert.match(why([later({ ...mine, decision: 'deny', by: 'master', via: 'master' })]), /said no since/);
  assert.match(why([], { asks: [mine] }), /asked about the merge again/);
  assert.match(why([], { g: { ...go, yesAt: iso(at - HOUR) } }), /no go is recorded/, 'an earlier press on the same words');
  assert.match(why([], { y: { ...yes, what: '[อนุมัติ] merge PR #12 until 2020-01-01 10:00? [merge | no]' } }), /may bound it/, 'a window over before the yes');
  assert.equal(why([], { now: at + 24 * HOUR - 1 }), undefined);
  for (const now of [at + 24 * HOUR, at - 1]) assert.match(why([], { now }), /last 24 hours/);
});

test('#1323: ten merge answers in a row that were all yes: the master is told once that the owner may declare the repo', () => {
  const here = { repoPath: '/r', github: GH };
  const yes = (over) => ({ kind: 'question', what: Q, decision: 'allow', ...here, ...over });
  const ten = Array.from({ length: 10 }, () => yes());
  assert.equal(allYes(ten, here), true);
  assert.equal(allYes(ten.slice(1), here), false);
  assert.equal(allYes([...ten.slice(1), yes({ decision: 'deny' })], here), false);
  assert.equal(allYes([yes({ decision: 'deny' }), ...ten], here), true, 'the last ten');
  assert.equal(allYes([...ten.slice(1), yes({ repoPath: '/x', github: 'a/b' }), yes({ what: 'push? [push | no]' }), yes({ repoPath: undefined })], here), false, 'only this repo\'s merges');
  assert.equal(allYes([...ten, { kind: 'go', offer: true, ...here }], here), false, 'told already');

  const t = world();
  const repo = { repoPath: t.gos()[0].repoPath, github: GH };
  t.write([...Array.from({ length: 10 }, (_, i) => ({ at: iso(t.pressed - HOUR), worker: 'old', id: `a-${i}`, by: 'owner', via: 'pane', ...yes(repo) })), ...t.records()]);
  const config = readFileSync(join(t.s.data, 'broker.json'), 'utf8');
  const told = t.go(t.rebase());
  assert.equal(told.code, 0, told.stderr);
  assert.match(told.stdout, /^tell the owner once: their last 10 answers to merge questions in acme\/demo-api were all yes/m);
  assert.equal(readFileSync(join(t.s.data, 'broker.json'), 'utf8'), config, 'nothing is declared by code');
  assert.doesNotMatch(t.go(t.rebase('docs/again.md')).stdout, /tell the owner once/);
});
