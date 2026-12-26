// The job list (skills/master/scripts/lib/jobs.mjs, docs/design/job-list.md): one row per order of the owner, its state
// worked out from the files that hold it. The rule under test: an order is never lost, and never "done" unproven.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { withLock } from '../scripts/lib/lock.mjs';
import { alive } from '../scripts/lib/sessions.mjs';
import { addJob, claimJob, claimOver, closeJob, closeJobsOf, jobState, listText, oneLine, readWorld, startText } from '../skills/master/scripts/lib/jobs.mjs';
import { contextOf, ROOT, run as runScript, tempDir } from './helpers.mjs';
import { ADOPT, gitIn, listAgents, NO_THREAD, realTree, run, setup, threadFile, workers } from './lib/worker-fixture.mjs';

const file = (s) => join(s.data, 'jobs.json');
const jobs = (s) => JSON.parse(readFileSync(file(s), 'utf8')).jobs;
const job = (s, id) => jobs(s).find((j) => j.id === id);
const ok = (s, args, env) => {
  const r = run(s, args, env);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
  return r.stdout;
};
const no = (s, args, why, env) => {
  const was = existsSync(file(s)) ? readFileSync(file(s), 'utf8') : '';
  const r = run(s, args, env);
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, why);
  assert.equal(existsSync(file(s)) ? readFileSync(file(s), 'utf8') : '', was, 'the list is as it was');
};
const add = (s, words, extra = []) => ok(s, ['--job-add', words, '--repo', s.repo, ...extra]);
const startArgs = (s, name, extra = []) => ['--repo', s.repo, '--name', name, ...NO_THREAD, ...extra];
const begin = (s, name, extra) => ok(s, startArgs(s, name, extra));
const raw = (s) => ok(s, ['--jobs']);
// --jobs while each worker's session runs. The fixture's claude leaves a session file under the pid of the start, which has
// ended by now, so each gets one under this process's pid, for this one read (an --end would look for that process's children).
const list = (s) => {
  const files = (existsSync(s.registry) ? workers(s) : []).filter((w) => w.session && w.kind === 'bg').map((w, i) => {
    s.session(`9${i}`, { pid: process.pid, sessionId: w.session, kind: 'bg', name: w.name, cwd: w.worktree, status: 'idle' });
    return join(s.cfg, 'sessions', `9${i}.json`);
  });
  try {
    return raw(s);
  } finally {
    for (const f of files) rmSync(f);
  }
};
const edit = (s, fn) => writeFileSync(s.registry, JSON.stringify({ version: 1, workers: fn(workers(s)) }));
// The rows of --jobs as { j1: 'runs', … }.
const states = (s) => Object.fromEntries([...list(s).matchAll(/^ {2}(j\d+) (?:\(\w+\) )?(waits for the owner|waits for memory|waits for another job|in review|runs|not running|starts now|ready|not started|done|dropped)/gm)].map((m) => [m[1], m[2]]));

test('five orders of three projects are all listed, by project and priority, and a start leaves the others as they are', () => {
  const s = setup();
  const other = (name) => {
    const dir = join(s.home, 'work', name);
    mkdirSync(dir, { recursive: true });
    return realpathSync(dir);
  };
  const [shop, notes] = [other('shop'), other('notes')];
  add(s, 'refunds for  a customer\nin one press');
  add(s, 'fix the login', ['--priority', 'high']);
  add(s, 'then the report of refunds', ['--after', 'j1']);
  ok(s, ['--job-add', 'new price page', '--repo', shop, '--why', 'the owner sends the prices first']);
  ok(s, ['--job-add', 'sort the notes', '--repo', notes]);
  assert.match(begin(s, 'refund', ['--job', 'j1']), /^refund has job j1$/m);
  const out = list(s);
  assert.match(out, /^5 open jobs in 3 projects\n/);
  assert.match(out, /\ndemo-api \(.*\)\n {2}j2 \(high\) not started\n {4}"fix the login"\n {4}next: start it with --job j2\n {2}j1 \(normal\) runs: worker refund\n {4}"refunds for a customer in one press"\n/);
  assert.match(out, /j3 \(normal\) waits for another job: j1\n.*\n {4}next: start it with --job j3 once it is done/);
  assert.match(out, /j4 \(normal\) not started: the owner sends the prices first/);
  assert.match(out, /\nnotes \(.*\)\n {2}j5 /);
  assert.doesNotMatch(out, /with no job/);
  begin(s, 'login', ['--job', 'j2']);
  assert.deepEqual(states(s), { j1: 'runs', j2: 'runs', j3: 'waits for another job', j4: 'not started', j5: 'not started' });
  assert.equal(jobs(s).some((j) => 'state' in j), false, 'no state is stored');
});

test('--job-add: the same open order is one job, an id is never used twice, and what cannot be kept is refused', () => {
  const s = setup();
  assert.match(add(s, 'fix the login'), /^j1 added for demo-api/);
  assert.match(add(s, ' fix the  login '), /^j1 holds that order already/);
  ok(s, ['--job-drop', 'j1', 'not wanted now']);
  assert.match(add(s, 'fix the login'), /^j2 added/);
  assert.equal(job(s, 'j1').closed.how, 'not wanted now');
  add(s, 'the page <private>for the secret client</private> first');
  assert.doesNotMatch(readFileSync(file(s), 'utf8'), /secret client/);
  assert.match(add(s, 'a <private>b</private> c'), /the private part was left out; stored: "a c"/);
  assert.match(ok(s, ['--job-drop', 'j4', 'a <private reason="x">b</private > c <private-beta> d']), /stored: "a c <private-beta> d"/);
  add(s, 'a c');
  const how = ok(s, ['--job-done', 'j5', 'seen <private>by him</private> today']);
  assert.match(how, /stored: "seen today"/);
  for (const words of ['fix <private>the client', 'fix <private reason=x the client', 'fix <private reason=x> the client', 'fix < private\nreason="x" >the client', 'x</private > y', 'a <private/> b']) no(s, ['--job-add', words, '--repo', s.repo], /a <private> tag without its other half/);
  no(s, ['--job-drop', 'j2', 'no <private>x'], /a <private> tag without its other half/);
  // A key and its value on two lines are one line once stored.
  const split = `api_key =\n${'a1B2'.repeat(9)}`;
  no(s, ['--job-add', split, '--repo', s.repo], /the text holds/);
  no(s, ['--job-add', 'x', '--why', split, '--repo', s.repo], /the text holds/);
  for (const c of ['--job-done', '--job-drop']) no(s, [c, 'j2', split], /the text holds/);
  no(s, ['--job-add', '- a list', '--repo', s.repo], /--job-add='<the owner's words>'/);
  no(s, ['--job-done', 'j2', '- a list'], /--job-done <id> -- '<text>'/);
  assert.match(ok(s, ['--job-add=- a list', '--repo', s.repo]), /^j6 added/);
  assert.match(add(s, 'nest <private>b<private>c</private>d</private> e'), /the private part was left out; stored: "nest e"/);
  no(s, ['--job-add', '\u200b', '--repo', s.repo], /takes the owner's words/);
  no(s, ['--job-add', ' ', '--repo', s.repo], /takes the owner's words/);
  no(s, ['--job-add', 'x'.repeat(501), '--repo', s.repo], /at most 500 characters/);
  no(s, ['--job-add', 'x'], /needs --repo/);
  no(s, ['--job-add', 'x', '--repo', join(s.home, 'nowhere')], /a folder that is there/);
  no(s, ['--job-add', 'x', '--repo', s.repo, '--after', 'j9'], /--after names j9/);
  no(s, ['--job-add', 'x', '--repo', s.repo, '--priority', 'now'], /--priority must be/);
  no(s, ['--job-add', `use ghp_${'a1B2'.repeat(9)}`, '--repo', s.repo], /the text holds/);
  no(s, ['--job-add', 'x', 'y', '--repo', s.repo], /goes on a run of its own/);
  no(s, ['--job-drop', 'j2'], /and the reason/);
  no(s, ['--job-done', 'j9', 'seen'], /no job j9/);
  no(s, ['--job-done', 'j1', 'seen'], /closed already \(dropped/);
  no(s, ['--job', 'j2'], /goes on a start/);
  no(s, ['--worker', 'refund'], /only with --job/);
});

test('a worker reads the list and changes nothing in it', () => {
  const s = setup();
  mkdirSync(join(s.data, 'sessions'), { recursive: true });
  writeFileSync(join(s.data, 'sessions', 'ended000-0000-4000-8000-000000000000'), '{}');
  add(s, 'refunds');
  begin(s, 'refund', ['--job', 'j1']);
  const [{ session }] = workers(s);
  for (const env of [{ CLAUDE_CODE_SESSION_ID: session }, { CLAUDE_CODE_SESSION_ID: 'ended000-0000-4000-8000-000000000000' }, { ONSCOPE_CLAIM: 'token' }]) {
    for (const args of [['--job-add', 'more', '--repo', s.repo], ['--job-done', 'j1', 'I did'], ['--job-drop', 'j1', 'no'], ['--job', 'j1', '--worker', 'refund']]) no(s, args, /a worker does not change the job list/, env);
    assert.match(ok(s, ['--jobs'], env), /j1 \(normal\)/);
  }
});

test('a vanished worker leaves its job not started, and its order is in the list still', () => {
  const s = setup();
  add(s, 'refunds');
  begin(s, 'refund', ['--job', 'j1']);
  assert.equal('starter' in job(s, 'j1'), false, 'the claim ends with the start');
  edit(s, () => []);
  assert.match(list(s), /j1 \(normal\) not started: worker refund is gone, and nothing shows it done\n {4}"refunds"\n {4}next: start it with --job j1/);
  begin(s, 'refund2', ['--job', 'j1']);
  assert.equal(job(s, 'j1').worker, 'refund2');
});

test('a start whose job another worker has, or that is of another project or closed, starts nothing', () => {
  const s = setup();
  const shop = join(s.home, 'shop');
  mkdirSync(shop);
  add(s, 'refunds');
  ok(s, ['--job-add', 'prices', '--repo', shop]);
  add(s, 'old');
  ok(s, ['--job-drop', 'j3', 'no']);
  begin(s, 'refund', ['--job', 'j1']);
  no(s, startArgs(s, 'twice', ['--job', 'j1']), /j1 is taken already: with a worker \(worker refund\)/);
  no(s, startArgs(s, 'twice', ['--job', 'j2']), /j2 is an order for .*shop, not/);
  no(s, startArgs(s, 'twice', ['--job', 'j3']), /closed already/);
  no(s, startArgs(s, 'twice', ['--job', 'j8']), /no job j8/);
  assert.deepEqual(workers(s).map((w) => w.name), ['refund']);
});

test('--end closes a job only after a done report, and opens it again otherwise', () => {
  const s = setup();
  add(s, 'refunds');
  begin(s, 'refund', ['--job', 'j1']);
  assert.match(ok(s, ['--end', 'refund']), /job j1 is open still: no done report/);
  assert.equal(states(s).j1, 'not started');

  // Under the same name with no --job, the start says which order it takes up.
  assert.match(begin(s, 'refund'), /refund takes up j1 \("refunds"\), linked to that name/);
  ok(s, ['--reported', 'refund']);
  assert.equal(states(s).j1, 'in review');
  assert.match(ok(s, ['--end', 'refund']), NO_MERGE);
  assert.equal(states(s).j1, 'not started');
  assert.match(list(s), /worker refund is gone, and nothing shows it done/);
});

const NO_MERGE = /job j1 is open still: no merge of its own was seen\. Close it with --job-done <id> '<what shows it>' once the owner has the result/;
// Each of these ends with a clean worktree that holds nothing the default branch lacks, as finished work does.
test('--end after a done report closes no job by the commits in git: reset, reverted, an earlier worker\'s, or landed with no merge seen', () => {
  const reset = (s, tree) => gitIn(tree, 'reset', '-q', '--hard', 'main');
  const revert = (s, tree) => {
    gitIn(tree, 'revert', '--no-edit', 'HEAD');
    return gitIn(s.repo, 'merge', '-q', '--ff-only', 'feat/refund');
  };
  const earlier = (s) => {
    gitIn(s.repo, 'merge', '-q', '--ff-only', 'feat/refund');
    ok(s, ['--end', 'refund', '--keep-worktree']);
    begin(s, 'refund', ['--job', 'j1']);
    return { status: 0 };
  };
  const landed = (s) => gitIn(s.repo, 'merge', '-q', '--ff-only', 'feat/refund');
  for (const [name, after] of Object.entries({ reset, revert, earlier, landed })) {
    const s = setup();
    add(s, 'refunds');
    begin(s, 'refund', ['--job', 'j1']);
    const tree = probeTree(s, 'refund');
    assert.equal(after(s, tree).status, 0, name);
    ok(s, ['--reported', 'refund']);
    assert.match(ok(s, ['--end', 'refund']), NO_MERGE, name);
    assert.equal(states(s).j1, 'not started', name);
  }
});

// As --ready, --teammates and --after-merge keep a merge they found, on the jobs worker `name` had by now.
const sawMerge = (s, name) => closeJobsOf(s.data, { name, repoPath: s.repo }, '', { before: new Date().toISOString(), merged: 12 });
test('--end closes a job on a merge of its own seen while its worker ran, and on no earlier one', () => {
  const s = setup();
  add(s, 'refunds');
  add(s, 'and more');
  begin(s, 'refund', ['--job', 'j1']);
  landWork(s, 'refund');
  sawMerge(s, 'refund');
  ok(s, ['--job', 'j2', '--worker', 'refund']);
  assert.match(list(s), /j1 \(normal\) runs: worker refund; PR #12 of it is merged/);
  ok(s, ['--reported', 'refund']);
  const out = ok(s, ['--end', 'refund']);
  assert.match(out, /job j1 is done: "refunds"/);
  assert.match(out, /job j2 is open still: no merge of its own was seen/);
  assert.equal(job(s, 'j1').closed.how, 'refund ended after its done report, its PR merged');
  assert.deepEqual(states(s), { j1: 'done', j2: 'not started' });

  // Seen while an earlier worker of that name ran: the start with no --job keeps the link, so only its start tells them apart.
  begin(s, 'later', ['--job', 'j2']);
  sawMerge(s, 'later');
  ok(s, ['--end', 'later']);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); // an entry's start time is in whole seconds
  begin(s, 'later');
  ok(s, ['--reported', 'later']);
  assert.match(ok(s, ['--end', 'later']), /job j2 is open still: no merge of its own was seen/);

  // Seen while another worker had the job, and this one ran already.
  add(s, 'third');
  begin(s, 'one', ['--job', 'j3']);
  begin(s, 'two');
  sawMerge(s, 'one');
  ok(s, ['--end', 'one']);
  ok(s, ['--job', 'j3', '--worker', 'two']);
  ok(s, ['--reported', 'two']);
  assert.match(ok(s, ['--end', 'two']), /job j3 is open still: no merge of its own was seen/);
});

test('--end leaves a job open whose PR is merged while more work of its worker is not', () => {
  const s = setup();
  for (const [i, name] of ['more', 'kept', 'gone'].entries()) {
    const id = `j${i + 1}`;
    add(s, name);
    begin(s, name, ['--job', id]);
    const tree = probeTree(s, name);
    sawMerge(s, name);
    ok(s, ['--reported', name]);
    if (name === 'gone') gitIn(s.repo, 'worktree', 'remove', '--force', tree);
    const why = name === 'gone' ? 'its worktree is not there' : 'its work is not merged: 1 commit';
    assert.match(ok(s, ['--end', name, ...(name === 'kept' ? ['--keep-worktree'] : [])]), new RegExp(`job ${id} is open still: ${why}`));
    assert.equal(states(s)[id], 'not started');
  }
});

test('--land closes the job by the merge it proved', () => {
  const s = setup();
  add(s, 'refunds');
  begin(s, 'refund', ['--job', 'j1']);
  const tree = realTree(s, { push: true });
  listAgents(s, []);
  const head = gitIn(tree, 'rev-parse', 'HEAD').stdout.trim();
  writeFileSync(join(s.data, 'approvals.jsonl'), [
    { id: 'go-1', kind: 'go', head, deploys: 'no', by: 'master' },
    { id: '1-1', kind: 'request', decision: 'allow', by: 'master', via: 'broker', proof: 'go-merge', carried: 'go-1' },
  ].map((r) => `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', ...r })}\n`).join(''));
  assert.equal(gitIn(tree, 'push', '-q', 'origin', 'feat/refund:main').status, 0);
  // On main already by a fast-forward: its go names the merge base, as --go records it.
  const base = gitIn(s.repo, 'rev-parse', 'HEAD').stdout.trim();
  writeFileSync(join(s.data, 'approvals.jsonl'), readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').replace('"deploys"', `"mergeBase":"${base}","deploys"`));
  add(s, 'and more, after the go');
  ok(s, ['--job', 'j2', '--worker', 'refund']);
  const out = ok(s, ['--land', 'refund']);
  assert.match(out, /job j1 is done: "refunds"/);
  assert.equal(out.match(/job j2 is open still: refund got it later/g).length, 1, 'said once, by --land');
  assert.equal(job(s, 'j2').closed, undefined);
  assert.equal(job(s, 'j1').closed.how, `merged as ${head.slice(0, 12)}`);
});

test('a job whose PR is held or waits on a teammate is ready, and closes once GitHub has it merged', () => {
  const s = setup();
  const pr = { github: 'acme/demo-api', pr: 12, branch: 'feat/refund', base: 'main', head: 'a'.repeat(40), repo: 'demo-api' };
  const now = () => new Date().toISOString();
  const gh = (pull) => {
    writeFileSync(join(s.bin, 'gh-one.json'), JSON.stringify({ number: 12, head: { sha: pr.head, ref: pr.branch }, base: { ref: 'main' }, title: 't', ...pull }));
    writeFileSync(join(s.bin, 'gh'), `#!/bin/sh\ncat "${join(s.bin, 'gh-one.json')}"\n`);
    chmodSync(join(s.bin, 'gh'), 0o755);
  };
  const hold = (worker, id) => writeFileSync(join(s.data, 'ready.json'), JSON.stringify({ version: 1, tasks: [{ id, at: now(), line: 'x', repoPath: s.repo, github: pr.github, names: [worker], branches: [pr.branch], prs: [12], sessions: [], own: [pr.branch], heldAt: now(), ready: { ...pr, worker, at: now() } }] }));
  const park = (worker) => writeFileSync(join(s.data, 'teammate.json'), JSON.stringify({ version: 1, rows: [{ ...pr, worker, repoPath: s.repo, title: 't', at: now(), opened: now() }] }));
  const merged = { state: 'closed', merged: true, merged_at: '2027-12-02T00:00:00Z' };

  add(s, 'refunds');
  begin(s, 'refund', ['--job', 'j1']);
  hold('refund', 's-00000001');
  ok(s, ['--reported', 'refund']);
  assert.match(ok(s, ['--end', 'refund', '--keep-worktree']), /job j1 stays open: its PR waits to be merged/);
  assert.match(list(s), /j1 \(normal\) ready: PR #12 of refund waits for the owner's word/);
  // Another order under that name would be closed by this PR's merge: refused while it waits.
  add(s, 'another order');
  no(s, startArgs(s, 'refund', ['--job', 'j2']), /a PR of refund still waits to be merged: give j2 another --name/);
  ok(s, ['--job-drop', 'j2', 'no']);
  gh(merged);
  // Started again to ship: the worker's own end closes the job, not the list.
  begin(s, 'refund', ['--job', 'j1']);
  const held = readFileSync(join(s.data, 'ready.json'), 'utf8');
  assert.match(ok(s, ['--ready']), /job j1 is open still: its PR #12 is merged, and refund runs/);
  assert.match(list(s), /j1 \(normal\) runs: worker refund; PR #12 of it is merged/);
  assert.match(ok(s, ['--end', 'refund', '--keep-worktree']), /open still: no done report/);
  assert.match(list(s), /j1 \(normal\) not started: .*PR #12 of it is merged\n.*\n {4}next: look at what that PR did: --job-done j1/);
  edit(s, () => []);
  writeFileSync(join(s.data, 'ready.json'), held);
  assert.match(ok(s, ['--ready']), /job j1 is done: "refunds"/);
  assert.equal(job(s, 'j1').closed.how, 'PR #12 is merged');

  add(s, 'held, then closed');
  begin(s, 'closed', ['--job', 'j3']);
  hold('closed', 's-00000003');
  ok(s, ['--reported', 'closed']);
  ok(s, ['--end', 'closed', '--keep-worktree']);
  gh({ state: 'closed', merged: false });
  assert.doesNotMatch(ok(s, ['--ready']), /is done/);
  assert.equal(states(s).j3, 'not started');
  ok(s, ['--job-drop', 'j3', 'no']);

  // Closed there with no merge, or merged into another base: off the list, and the order is still to do.
  for (const [id, pull, state] of [['j4', { state: 'closed', merged: false }, 'not started'], ['j5', { ...merged, base: { ref: 'next' } }, 'not started'], ['j6', merged, 'done']]) {
    add(s, `order ${id}`);
    begin(s, `w-${id}`, ['--job', id]);
    park(`w-${id}`);
    ok(s, ['--reported', `w-${id}`]);
    ok(s, ['--end', `w-${id}`, '--keep-worktree']);
    assert.equal(states(s)[id], 'ready');
    gh(pull);
    ok(s, ['--teammates']);
    assert.equal(states(s)[id], state);
  }
});

const probeTree = (s, name, text = 'work\n') => {
  const { worktree } = workers(s).find((w) => w.name === name);
  writeFileSync(join(worktree, `${name}.md`), text);
  gitIn(worktree, 'add', `${name}.md`);
  assert.equal(gitIn(worktree, 'commit', '-qm', 'feat: work').status, 0);
  return worktree;
};
// A commit of worker `name`, in the default branch by a fast-forward.
const landWork = (s, name, text) => {
  const tree = probeTree(s, name, text);
  assert.equal(gitIn(s.repo, 'merge', '-q', '--ff-only', gitIn(tree, 'rev-parse', 'HEAD').stdout.trim()).status, 0);
  return tree;
};
test('an adopted worker closes its job on a merge that was seen, never on its done report alone', () => {
  const s = setup();
  add(s, 'refunds');
  s.session(process.pid, { sessionId: 'abab1212-0000-4000-8000-owner', cwd: s.repo, kind: 'interactive', name: 'mbp-own', status: 'idle' });
  const adopt = () => ok(s, ['--adopt', 'mbp-own', '--name', 'own', ...ADOPT, '--job', 'j1']);
  adopt();
  const tree = landWork(s, 'own');
  ok(s, ['--reported', 'own']);
  assert.match(ok(s, ['--end', 'own']), NO_MERGE);
  assert.equal(gitIn(s.repo, 'worktree', 'remove', tree).status, 0);
  gitIn(s.repo, 'branch', '-D', 'feat/own');
  adopt();
  landWork(s, 'own', 'more\n');
  sawMerge(s, 'own');
  ok(s, ['--reported', 'own']);
  assert.match(ok(s, ['--end', 'own']), /job j1 is done/);
});

test('a PR that waits with no job of its own keeps its name from a new order', () => {
  const s = setup();
  add(s, 'refunds');
  writeFileSync(join(s.data, 'teammate.json'), JSON.stringify({ version: 1, rows: [{ worker: 'refund', at: new Date().toISOString(), repoPath: s.repo, github: 'acme/demo-api', pr: 12, base: 'main', opened: '2026-12-01T00:00:00Z' }] }));
  no(s, startArgs(s, 'refund', ['--job', 'j1']), /a PR of refund still waits to be merged/);
  assert.deepEqual(workers(s), []);
});

test('a worker whose session ended reads as not running, and one that could not be looked for says so', () => {
  const s = setup();
  add(s, 'refunds');
  begin(s, 'refund', ['--job', 'j1']);
  const [{ session }] = workers(s);
  edit(s, (ws) => ws.map((w) => ({ ...w, session: 'dead0000-0000-4000-8000-000000000000' })));
  listAgents(s, []);
  assert.match(raw(s), /j1 \(normal\) not running: its worker refund\n.*\n {4}next: --wake refund/);
  writeFileSync(join(s.bin, 'agents.json'), '{');
  assert.match(raw(s), /j1 \(normal\) runs: worker refund; whether it runs could not be read/);
  edit(s, (ws) => ws.map((w) => ({ ...w, session: null, starter: 2 ** 22 + 1 })));
  assert.match(list(s), /j1 \(normal\) not running: the start of refund was cut off/);
  edit(s, (ws) => ws.map((w) => ({ ...w, session })));
  listAgents(s, []);
  assert.equal(states(s).j1, 'runs');
});

test('a start takes its job before it makes anything, so a second one is refused, and gives it back when it fails', () => {
  const D = tempDir();
  const at = { name: 'one', repoPath: '/r', start: true };
  addJob(D, { text: 'x', repoPath: '/r' });
  const { undo } = claimJob(D, 'j1', at);
  assert.equal(jobState(readWorld(D).jobs[0], readWorld(D)).state, 'starts now');
  for (const name of ['two', 'one']) assert.throws(() => claimJob(D, 'j1', { ...at, name }), /j1 is taken already: starts now/);
  undo();
  claimJob(D, 'j1', { ...at, name: 'two' });

  const s = setup();
  add(s, 'refunds');
  mkdirSync(join(s.repo, '.claude', 'worktrees'), { recursive: true });
  writeFileSync(join(s.bin, 'claude'), '#!/bin/sh\nexit 1\n');
  const r = run(s, startArgs(s, 'refund', ['--job', 'j1']));
  assert.equal(r.code, 1, r.stdout);
  assert.deepEqual(workers(s), []);
  assert.deepEqual(['worker', 'linked', 'starter'].filter((k) => k in job(s, 'j1')), []);
  // Killed outright while it held the job: its pid runs no more.
  writeFileSync(file(s), JSON.stringify({ version: 1, jobs: [{ ...job(s, 'j1'), worker: 'refund', linked: new Date().toISOString(), starter: { pid: 2 ** 22 + 1, at: new Date().toISOString() } }] }));
  assert.equal(states(s).j1, 'not started');
});

test('a start holds its job for 15 minutes at most, never by a time ahead, and only its own process gives it back or ends the claim', () => {
  const D = tempDir();
  const at = { name: 'one', repoPath: '/r', start: true };
  const row = () => readWorld(D).jobs[0];
  const starter = (pid, minutes) => writeFileSync(join(D, 'jobs.json'), JSON.stringify({ version: 1, jobs: [{ ...row(), starter: { pid, at: new Date(Date.now() - minutes * 60_000).toISOString() } }] }));
  const state = () => jobState(row(), readWorld(D)).state;
  addJob(D, { text: 'x', repoPath: '/r' });
  const { undo } = claimJob(D, 'j1', at);
  for (const [minutes, is] of [[14, 'starts now'], [16, 'not started'], [-1, 'not started']]) {
    starter(process.pid, minutes);
    assert.equal(state(), is, `${minutes} minutes ago`);
  }
  starter(process.ppid, 1);
  undo();
  claimOver(D, 'j1');
  assert.deepEqual([row().worker, row().starter.pid], ['one', process.ppid], 'another process holds it');
  starter(process.pid, 1);
  claimOver(D, 'j1');
  assert.deepEqual([row().worker, 'starter' in row()], ['one', false]);
  // A link of a worker that runs is no start: the old claim goes with it.
  starter(process.pid, 16);
  claimJob(D, 'j1', { name: 'one', repoPath: '/r' });
  assert.equal('starter' in row(), false);
});

test('a job closed by hand stays closed when the queue cannot be read, and names a waiting start of its own project only', () => {
  const s = setup();
  const queue = (text) => writeFileSync(join(s.data, 'start-queue.json'), text);
  const entry = (repoPath) => JSON.stringify({ version: 1, entries: [{ name: 'refund', why: 'no room', repoPath }] });
  const close = (id, text) => {
    add(s, `order ${id}`);
    claimJob(s.data, id, { name: 'refund', repoPath: job(s, id).repoPath });
    queue(text);
    const out = ok(s, ['--job-done', id, 'seen']);
    assert.equal(job(s, id).closed.as, 'done');
    return out;
  };
  assert.match(close('j1', '{'), /j1 done: "order j1"\. Whether its worker refund still waits to start could not be read \(.*start-queue\.json/);
  queue(entry('/other'));
  assert.doesNotMatch(close('j2', entry('/other')), /still waits/);
  assert.match(close('j3', entry(job(s, 'j1').repoPath)), /refund still waits to start: --unqueue refund/);
});

test('words are kept as they were given: joined emoji and Thai marks stay, and a long why or how says it was cut', () => {
  const thai = 'แก้\u200bหน้า 👩\u200d💻';
  assert.equal(oneLine(` ${thai}\n\tต่อ\u0007 `), `${thai} ต่อ`);
  const D = tempDir();
  const { job: j } = addJob(D, { text: thai, repoPath: '/r', why: 'w'.repeat(301) });
  assert.equal(j.text, thai);
  const { closed } = closeJob(D, 'j1', 'done', '👩'.repeat(200));
  for (const said of [j.why, closed.how]) {
    assert.match(said, /… \(cut\)$/);
    assert.ok(said.length <= 300 && said.isWellFormed(), said);
  }
  assert.equal(addJob(D, { text: 'y', repoPath: '/r', why: 'w'.repeat(300) }).job.why, 'w'.repeat(300));
});

test('a queued start of the same name in another project is not this job\'s', () => {
  const D = tempDir();
  addJob(D, { text: 'x', repoPath: '/r' });
  claimJob(D, 'j1', { name: 'refund', repoPath: '/r' });
  const queued = (more) => {
    writeFileSync(join(D, 'start-queue.json'), JSON.stringify({ version: 1, entries: [{ name: 'refund', why: 'no room', ...more }] }));
    const w = readWorld(D);
    return jobState(w.jobs[0], w);
  };
  assert.equal(queued({ repoPath: '/other' }).state, 'not started');
  assert.equal(queued({ repoPath: '/r' }).state, 'waits for memory');
  assert.match(queued({}).note, /names no project/);
});

test('jobs of the same worker name in another project are not closed with it', () => {
  const D = tempDir();
  for (const repoPath of ['/r', '/other']) {
    const { job: j } = addJob(D, { text: 'x', repoPath });
    claimJob(D, j.id, { name: 'refund', repoPath });
  }
  const { closed } = closeJobsOf(D, { name: 'refund', repoPath: '/r' }, 'merged', { before: new Date(Date.now() + 1000).toISOString() });
  assert.deepEqual(closed.map((j) => j.id), ['j1']);
  assert.equal(readWorld(D).jobs[1].closed, undefined);
});

test('a queued start keeps its job: it waits for memory with the job\'s priority, and is not started once taken out', async (t) => {
  const s = setup();
  Object.assign(s.env, { ONSCOPE_HEAVY_SLOTS: '', ONSCOPE_START_LOAD: '0', ONSCOPE_START_POLL_MS: '100' });
  const floor = (n) => writeFileSync(join(s.data, 'heavy-slots.json'), JSON.stringify({ floor: n }));
  const queue = join(s.data, 'start-queue.json');
  const until = async (what, fn) => {
    for (const end = Date.now() + 40_000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (fn()) return;
    assert.fail(`never: ${what}`);
  };
  t.after(async () => {
    if (!existsSync(queue)) return;
    const pid = JSON.parse(readFileSync(queue, 'utf8')).runner?.pid;
    withLock(queue, () => writeFileSync(queue, JSON.stringify({ version: 1, entries: [] })));
    await until('the runner ended', () => !alive(pid));
  });
  floor(100);
  add(s, 'refunds', ['--priority', 'high']);
  assert.match(begin(s, 'refund', ['--job', 'j1']), /waits in the start queue[^]*refund has job j1/);
  assert.equal(JSON.parse(readFileSync(queue, 'utf8')).entries[0].priority, 'high');
  assert.match(list(s), /j1 \(high\) waits for memory: worker refund: free memory is/);
  no(s, startArgs(s, 'twice', ['--job', 'j1']), /j1 is taken already: waits for memory/);
  ok(s, ['--unqueue', 'refund']);
  assert.equal(states(s).j1, 'not started');
  begin(s, 'refund', ['--job', 'j1']);
  floor(0);
  await until('refund started', () => workers(s)[0]?.session);
  await until('its job runs', () => states(s).j1 === 'runs');
});

test('--job links a running worker and an adopted session; one worker may have two jobs', () => {
  const s = setup();
  add(s, 'refunds');
  add(s, 'and their report');
  begin(s, 'refund');
  assert.match(list(s), /with no job: refund \(demo-api\)/);
  for (const id of ['j1', 'j2']) ok(s, ['--job', id, '--worker', 'refund']);
  assert.deepEqual(states(s), { j1: 'runs', j2: 'runs' });
  no(s, ['--job', 'j1', '--worker', 'nobody'], /no worker named nobody/);
  assert.match(ok(s, ['--job-done', 'j2', 'the owner saw the report']), /j2 done: "and their report"\. Its worker refund still runs/);

  add(s, 'the owner\'s own session');
  s.session(process.pid, { sessionId: 'abab1212-0000-4000-8000-owner', cwd: s.repo, kind: 'interactive', name: 'mbp-own', status: 'idle' });
  assert.match(ok(s, ['--adopt', 'mbp-own', '--name', 'own', ...ADOPT, '--job', 'j3']), /own has job j3/);
  assert.equal(states(s).j3, 'runs');
});

test('a worker with an open question waits for the owner, and one that runs shows its thread\'s next step', () => {
  const s = setup();
  add(s, 'refunds');
  begin(s, 'refund', ['--job', 'j1']);
  const thread = (waiting) => {
    mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
    writeFileSync(join(s.data, 'domains', 'shop-demo', 'domain.md'), '---\nid: domain:shop-demo\n---\n# shop-demo\n');
    writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\nsession: \nowner: \nwaiting_on_owner: ${waiting}\n---\n# refund\n\n## Next\n- write the handler\n\n## Notes\n`);
  };
  thread('null');
  assert.match(list(s), /j1 \(normal\) runs: worker refund\n.*\n {4}next: write the handler/);
  thread('[อนุมัติ] run the migration? [run it | skip]');
  assert.match(list(s), /j1 \(normal\) waits for the owner: worker refund: \[อนุมัติ\] run the migration/);
});

test('--fresh keeps the job with the worker, also when its done report had been taken', () => {
  const s = setup();
  add(s, 'refunds');
  begin(s, 'refund', ['--job', 'j1']);
  const [{ session }] = workers(s);
  mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\nowner: ${session}\nwaiting_on_owner: null\n---\n# refund\n**Destination:** refunds\n\n## Notes\n- 2026-12-26 10:00 ${session}: handoff: half done\n`);
  ok(s, ['--reported', 'refund']);
  const out = ok(s, ['--fresh', 'refund']);
  assert.match(out, /restarted refund fresh/);
  assert.doesNotMatch(out, /open still|is done/);
  assert.equal(states(s).j1, 'runs');
});

test('a file that cannot be read stops the list with its name; it is never read as no worker', () => {
  for (const name of ['jobs.json', 'workers.json', 'start-queue.json', 'ready.json', 'teammate.json']) {
    const D = tempDir();
    addJob(D, { text: 'x', repoPath: '/r' });
    writeFileSync(join(D, name), '{');
    assert.throws(() => readWorld(D), new RegExp(name));
    writeFileSync(join(D, name), '{"other":1}');
    assert.throws(() => readWorld(D), new RegExp(`${name} could not be read as`));
  }
  // Another version, or a row of another shape: refused, and the file is left as it is.
  const D = tempDir();
  const row = { id: 'j1', repoPath: '/r', text: 'x', priority: 'normal' };
  for (const [got, why] of [[{ version: 2, jobs: [row] }, /jobs\.json could not be read as version 1 .* its version is 2/], [{ version: 1, jobs: [{ ...row, after: 'j2' }] }, /jobs\.json could not be read as/]]) {
    const text = JSON.stringify(got);
    writeFileSync(join(D, 'jobs.json'), text);
    assert.throws(() => readWorld(D), why);
    assert.throws(() => addJob(D, { text: 'y', repoPath: '/r' }), why);
    assert.equal(readFileSync(join(D, 'jobs.json'), 'utf8'), text);
  }
});

test('a start for a job takes the name over from an older job, which is not started then', () => {
  const D = tempDir();
  for (const text of ['one', 'two', 'three']) addJob(D, { text, repoPath: '/r' });
  addJob(D, { text: 'other project', repoPath: '/other' });
  const refund = { name: 'refund', repoPath: '/r' };
  claimJob(D, 'j1', refund);
  claimJob(D, 'j4', { ...refund, repoPath: '/other' });
  const { undo } = claimJob(D, 'j2', { ...refund, start: true });
  assert.deepEqual(readWorld(D).jobs.map((j) => j.worker), [undefined, 'refund', undefined, 'refund'], 'the other project keeps its link');
  undo();
  assert.deepEqual(readWorld(D).jobs.map((j) => j.worker), ['refund', undefined, undefined, 'refund'], 'a failed start gives all of it back');
  claimJob(D, 'j2', { ...refund, start: true });
  claimJob(D, 'j3', refund);
  closeJob(D, 'j4', 'dropped', 'no');
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ workers: [{ name: 'refund', repoPath: '/r', session: 'x' }] }));
  const world = readWorld(D);
  assert.deepEqual(world.jobs.slice(0, 3).map((j) => jobState(j, world).state), ['not started', 'with a worker', 'with a worker']);
  // The same name in another project is another worker.
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ workers: [{ name: 'refund', repoPath: '/other' }] }));
  assert.match(listText(readWorld(D)), /with no job: refund \(other\)/);
});

test('a job after a dropped one says so, and a closed job leaves the list after a day', () => {
  const D = tempDir();
  addJob(D, { text: 'one', repoPath: '/r' });
  addJob(D, { text: 'two', repoPath: '/r', after: ['j1'] });
  closeJob(D, 'j1', 'dropped', 'no need', new Date('2026-12-01T00:00:00Z'));
  const text = (now) => listText(readWorld(D), {}, Date.parse(now));
  assert.match(text('2026-12-01T12:00:00Z'), /j2 \(normal\) not started: it was to come after j1, which was dropped\n[^]*j1 dropped: "one" \(no need\)/);
  assert.doesNotMatch(text('2026-12-03T00:00:00Z'), /j1 dropped:/);
});

test('the master sees its open orders at a start in a few lines, only when there are any', () => {
  const home = tempDir();
  const D = join(home, 'config', 'onscope');
  mkdirSync(D, { recursive: true });
  const at = (env = { ONSCOPE_MASTER: D }) => {
    const r = runScript('skills/master/scripts/master-start.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config'), CLAUDE_PLUGIN_ROOT: ROOT, ...env }, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's1', cwd: join(home, 'm') }) });
    assert.equal(r.code, 0, r.stderr);
    return r.stdout ? contextOf(r.stdout) : '';
  };
  assert.doesNotMatch(at(), /Job list/);
  for (let i = 1; i <= 7; i++) addJob(D, { text: `order ${i}`, repoPath: '/work/shop' });
  claimJob(D, 'j1', { name: 'refund', repoPath: '/work/shop' });
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ workers: [{ name: 'refund', repoPath: '/work/shop' }] }));
  const ctx = at();
  assert.match(ctx, /Job list: 7 open orders of the owner \(1 with a worker, 6 not started\)\. worker\.mjs --jobs/);
  assert.match(ctx, /- not started: j2 \(shop, normal\) "order 2"/);
  assert.match(ctx, /- and 1 more not started/);
  assert.equal(startText(D).split('\n').length, 7);
  assert.doesNotMatch(at({}), /Job list/, 'a session that is no master pays nothing');
  for (let i = 1; i <= 7; i++) closeJob(D, `j${i}`, 'done', 'seen');
  assert.doesNotMatch(at(), /Job list/);
  writeFileSync(join(D, 'jobs.json'), '{');
  assert.match(at(), /The job list could not be read \(.*jobs\.json/);
});
