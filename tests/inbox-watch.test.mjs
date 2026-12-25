import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { inboxFile, MASTER_BOX, send, take } from '../scripts/lib/inbox.mjs';
import { githubRepo, inboxWatch, tellCarryOn } from '../skills/master/scripts/lib/inbox-watch.mjs';
import { dead } from './fixtures/real/claude-agents-stalled.ts';

const HOUR = 3_600_000;
const later = () => Date.now() + HOUR; // every message is past the grace
// `claude agents --json` as stopAndWake's runner returns it; null: the listing fails.
const runner = (list, calls = []) => async (argv) => {
  calls.push(argv);
  return list ? { exitCode: 0, stdout: JSON.stringify(list), stderr: '' } : { exitCode: 1, stdout: '', stderr: 'boom' };
};
const registry = (D, workers) => writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers }));
const bg = (name, extra = {}) => ({ name, kind: 'bg', session: `sid-${name}`, ...extra });
const running = (name) => ({ sessionId: `sid-${name}`, kind: 'background', name, state: 'working', status: 'busy', pid: 42 });
const keys = (pairs) => pairs.map(([k]) => k);

test('a report unread past the grace is named once by its id, and a read one is not', async () => {
  const D = tempDir();
  const a = send(D, MASTER_BOX, { from: 'refund', text: 'PR open' });
  const lines = inboxWatch({ D, claude: null, run: runner(null), now: later });
  const [[key, line]] = await lines();
  assert.equal(key, `inbox:${a.id}`);
  assert.match(line, new RegExp(`^report ${a.id} from refund waits in the master's inbox .*worker\\.mjs --inbox master$`));
  assert.deepEqual(await inboxWatch({ D, claude: null, run: runner(null) })(), [], 'inside the grace: nothing yet');
  take(D, MASTER_BOX);
  assert.deepEqual(await lines(), []);
});

// #1033 (#996 item 4): a report asking for a fresh restart (brief.md) names --fresh too, after the read that verifies it.
test('a waiting "restart me fresh" report names --fresh after --inbox master; another report does not', async () => {
  const D = tempDir();
  const a = send(D, MASTER_BOX, { from: 'refund', text: 'context 152000: Restart me fresh' });
  const b = send(D, MASTER_BOX, { from: 'ledger', text: 'PR open' });
  const out = new Map(await inboxWatch({ D, claude: null, run: runner(null), now: later })());
  assert.match(out.get(`inbox:${a.id}`), /: read it now with worker\.mjs --inbox master; it asks for a fresh restart: once --inbox shows it verified, run worker\.mjs --fresh refund$/);
  assert.match(out.get(`inbox:${b.id}`), /worker\.mjs --inbox master$/);
});

// #1122 (PR #1072): a message carrying a note (its sender not verified) never names --fresh, whatever its text asks.
test('a "restart me fresh" report with a note does not name --fresh', async () => {
  const D = tempDir();
  const a = send(D, MASTER_BOX, { from: 'refund', text: 'context 152000: Restart me fresh' });
  const file = inboxFile(D, MASTER_BOX);
  writeFileSync(file, readFileSync(file, 'utf8').replace(`"id":"${a.id}"`, `"id":"${a.id}","note":"sender not verified"`));
  const out = new Map(await inboxWatch({ D, claude: null, run: runner(null), now: later })());
  assert.match(out.get(`inbox:${a.id}`), /worker\.mjs --inbox master$/);
});

test('a worker whose session ended with an unread message is named for --nudge; a running one is not', async () => {
  const D = tempDir();
  registry(D, [bg('refund'), bg('search'), { name: 'mine', kind: 'adopted', session: 'sid-mine' }]);
  const m = send(D, 'refund', { from: 'onscope-master', text: 'go' });
  send(D, 'search', { from: 'onscope-master', text: 'go' });
  send(D, 'mine', { from: 'onscope-master', text: 'go' });
  const calls = [];
  const lines = inboxWatch({ D, claude: '/bin/claude', run: runner([running('search')], calls), now: later });
  const out = await lines();
  assert.deepEqual(keys(out), [`ended:refund:${m.id}`]);
  assert.match(out[0][1], /^refund's session is listed no more with 1 unread message in its inbox .*worker\.mjs --nudge refund$/);
  assert.equal(calls.length, 1);
});

test('#1362: an ended worker\'s PR event the PR watch still holds is left to it; once said, not held or held too long it is named', async () => {
  const at = later();
  const ask = async (held, from = 'onscope-pr-watch') => {
    const D = tempDir();
    registry(D, [bg('a')]);
    send(D, 'a', { from, text: 'PR event' });
    if (held) writeFileSync(join(D, 'pr-watch.json'), JSON.stringify({ '#held': { a: held } }));
    return keys(await inboxWatch({ D, claude: 'claude', run: runner([]), now: () => at })()).map((k) => k.split(':')[0]);
  };
  const e = { id: 'm-1', since: at - 120_000 };
  assert.deepEqual(await ask(e), [], 'the PR watch wakes it on its next pass');
  assert.deepEqual(await ask({ ...e, line: 'the wake failed' }), ['ended']);
  assert.deepEqual(await ask(null), ['ended']);
  assert.deepEqual(await ask({ ...e, since: at - 71 * 60_000 }), ['ended'], 'a PR watch that stopped silences nothing');
  assert.deepEqual(await ask(e, 'onscope-master'), ['ended'], 'only the PR watch\'s own messages');
});

test('nothing unread and nothing pushed: no listing runs', async () => {
  const D = tempDir();
  registry(D, [bg('refund')]);
  const calls = [];
  assert.deepEqual(await inboxWatch({ D, claude: '/bin/claude', run: runner([], calls), now: later })(), []);
  assert.equal(calls.length, 0);
});

// #1122: one failed listing is no wake; failures seen for 15 min are, across watchers (every --once is a new process).
test('a listing that keeps failing is said at 15 min, never read as no worker ended', async () => {
  const D = tempDir();
  registry(D, [bg('refund')]);
  send(D, 'refund', { from: 'onscope-master', text: 'go' });
  let t = Date.now() + HOUR;
  const watch = () => inboxWatch({ D, claude: '/bin/claude', run: runner(null), everyMs: 30_000, now: () => t });
  assert.deepEqual(await watch()(), [], 'one failed listing says nothing, and names no ended worker');
  const lines = watch();
  for (let i = 0; i < 29; i++) {
    t += 30_000;
    assert.deepEqual(await lines(), [], `failing for ${(i + 1) / 2} min: nothing yet`);
  }
  t += 30_000;
  const [[key, line]] = await watch()();
  assert.equal(key, 'inbox-list-failed');
  assert.match(line, /claude agents --json failed.*every read failed for 15 min/);
});

// #1122 (master review): short --once runs with master turns of 2 min between them, each run one read, so no gap is
// within two polls: a listing that always fails is still said once it has failed for 15 min of wall time, never sooner.
test('a listing failing in short watches with 2 min gaps between is said once its reads span 15 min', async () => {
  const D = tempDir();
  registry(D, [bg('refund')]);
  send(D, 'refund', { from: 'onscope-master', text: 'go' });
  const t0 = Date.now() + HOUR;
  let t = t0;
  const watch = () => inboxWatch({ D, claude: '/bin/claude', run: runner(null), everyMs: 30_000, now: () => t });
  for (;;) {
    const out = await watch()();
    if (out.length) {
      assert.deepEqual(keys(out), ['inbox-list-failed']);
      break;
    }
    assert.ok(t - t0 < 15 * 60_000, `failing for ${(t - t0) / 60_000} min: said by now`);
    t += 140_000; // a 20 s run, then a 2 min turn
  }
  assert.ok(t - t0 >= 15 * 60_000, 'not before 15 min');
});

// A worktree on branch feat/x pushed to a bare remote: the shape of a worker whose PR may be open. `url`, when given,
// is set as origin's URL after the push, as a GitHub clone has it.
function pushedTree(url) {
  const dir = tempDir();
  const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const remote = join(dir, 'remote.git');
  const tree = join(dir, 'tree');
  execFileSync('git', ['init', '--quiet', '--bare', remote]);
  execFileSync('git', ['init', '--quiet', '-b', 'feat/x', tree]);
  g(tree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'x');
  g(tree, 'remote', 'add', 'origin', remote);
  g(tree, 'push', '--quiet', '-u', 'origin', 'feat/x');
  if (url) g(tree, 'remote', 'set-url', 'origin', url);
  return { tree, head: g(tree, 'rev-parse', 'HEAD') };
}

test('an ended worker with its PR open and no report since its last commit is named, gh read once per head', async () => {
  const D = tempDir();
  const { tree, head } = pushedTree();
  registry(D, [bg('refund', { worktree: tree })]);
  const gh = [];
  const lines = inboxWatch({ D, claude: '/bin/claude', run: runner([]), now: later, gh: (repo, branch) => (gh.push([repo, branch]), { url: 'https://example.com/pr/1' }) });
  const out = await lines();
  assert.deepEqual(keys(out), [`noreport:refund:${head}`]);
  assert.match(out[0][1], /PR open \(https:\/\/example\.com\/pr\/1\) and no report .*--nudge refund$/);
  await lines();
  assert.deepEqual(gh, [[null, 'feat/x']], 'a local remote names no GitHub repo');
  send(D, MASTER_BOX, { from: 'refund', text: 'plan', kind: 'plan' });
  take(D, MASTER_BOX);
  assert.deepEqual(keys(await lines()), [`noreport:refund:${head}`], '#1278: a plan is no done report');
  send(D, MASTER_BOX, { from: 'refund', text: 'done' });
  take(D, MASTER_BOX);
  assert.deepEqual(await lines(), [], 'a report after the last commit, read or not, is the report');
});

test('a PR gh cannot read is said as unread, and read again next pass; no PR open says nothing', async () => {
  const D = tempDir();
  const { tree, head } = pushedTree();
  registry(D, [bg('refund', { worktree: tree })]);
  let pr = { error: 'not signed in' };
  const lines = inboxWatch({ D, claude: '/bin/claude', run: runner([]), now: later, gh: () => pr });
  const out = await lines();
  assert.deepEqual(keys(out), [`noreport-unread:refund:${head}`]);
  assert.match(out[0][1], /gh could not read its PR \(not signed in\)/);
  pr = { none: true };
  assert.deepEqual(await lines(), []);
});

test('a "no PR" is asked again after 10 minutes on the same head; an unreadable master inbox names no worker as unreported', async () => {
  const D = tempDir();
  const { tree, head } = pushedTree();
  registry(D, [bg('refund', { worktree: tree })]);
  let t = later();
  let pr = { none: true };
  const lines = inboxWatch({ D, claude: '/bin/claude', run: runner([]), now: () => t, gh: () => pr });
  assert.deepEqual(await lines(), []);
  pr = { url: 'https://example.com/pr/2' };
  assert.deepEqual(await lines(), [], 'inside 10 minutes the cached answer stands');
  t += 600_000;
  assert.deepEqual(keys(await lines()), [`noreport:refund:${head}`]);
  mkdirSync(inboxFile(D, MASTER_BOX), { recursive: true }); // a folder where the file goes: the read fails
  const out = await inboxWatch({ D, claude: '/bin/claude', run: runner([]), now: later, gh: () => pr })();
  assert.deepEqual(keys(out), ['inbox-unread:EISDIR']);
});

// stopAndWake's runner as the watch calls it: `claude agents --json` lists `list`, and gh answers with `pr`.
const ghRunner = (list, pr, calls) => async (argv, timeout, cwd) => {
  calls.push({ argv, cwd });
  return argv[0] === 'gh' ? pr : { exitCode: 0, stdout: JSON.stringify(list), stderr: '' };
};

test('gh reads the PR with -R from the upstream URL, in the data folder, never in the worker\'s tree', async () => {
  const D = tempDir();
  const { tree, head } = pushedTree('https://github.com/example/app.git');
  registry(D, [bg('refund', { worktree: tree })]);
  const calls = [];
  const out = await inboxWatch({ D, claude: '/bin/claude', run: ghRunner([], { exitCode: 0, stdout: '[{"url":"https://github.com/example/app/pull/7"}]', stderr: '' }, calls), now: later })();
  assert.deepEqual(keys(out), [`noreport:refund:${head}`]);
  const gh = calls.filter((c) => c.argv[0] === 'gh');
  assert.equal(gh.length, 1);
  assert.deepEqual(gh[0].argv.slice(0, 7), ['gh', 'pr', 'list', '-R', 'example/app', '--head', 'feat/x']);
  assert.equal(gh[0].cwd, D);
  assert.notEqual(gh[0].cwd, tree);
});

test('gh that exits non-zero is a failed read even when it prints an empty list, never "no PR"', async () => {
  const D = tempDir();
  const { tree, head } = pushedTree('git@github.com:example/app.git');
  registry(D, [bg('refund', { worktree: tree })]);
  const out = await inboxWatch({ D, claude: '/bin/claude', run: ghRunner([], { exitCode: 1, stdout: '[]', stderr: 'HTTP 502' }, []), now: later })();
  assert.deepEqual(keys(out), [`noreport-unread:refund:${head}`]);
  assert.match(out[0][1], /gh could not read its PR \(HTTP 502\)/);
});

test('an upstream that is not on GitHub is said as unread, and gh is not asked', async () => {
  const D = tempDir();
  const { tree, head } = pushedTree();
  registry(D, [bg('refund', { worktree: tree })]);
  const calls = [];
  const out = await inboxWatch({ D, claude: '/bin/claude', run: ghRunner([], null, calls), now: later })();
  assert.deepEqual(keys(out), [`noreport-unread:refund:${head}`]);
  assert.match(out[0][1], /not a GitHub repo onscope can name, so gh was not asked/);
  assert.deepEqual(calls.filter((c) => c.argv[0] === 'gh'), []);
});

test('a session still listed but ended counts as gone: its unread inbox is named for --nudge', async () => {
  const D = tempDir();
  registry(D, [bg('refund')]);
  const m = send(D, 'refund', { from: 'onscope-master', text: 'go' });
  const done = { ...running('refund'), state: 'done', status: null, pid: null };
  const out = await inboxWatch({ D, claude: '/bin/claude', run: runner([done]), now: later })();
  assert.deepEqual(keys(out), [`ended:refund:${m.id}`]);
  assert.match(out[0][1], /^refund's session ended with 1 unread message/);
});

test('#924 AC5.9: a worker whose session died mid-turn (working, no pid, no status) is named for --nudge', async () => {
  const D = tempDir();
  registry(D, [bg('refund', { session: dead.sessionId })]);
  const m = send(D, 'refund', { from: 'onscope-master', text: 'go' });
  const out = await inboxWatch({ D, claude: '/bin/claude', run: runner([dead]), now: later })();
  assert.deepEqual(keys(out), [`ended:refund:${m.id}`]);
  assert.match(out[0][1], /^refund's session ended with 1 unread message .*worker\.mjs --nudge refund$/);
});

test('githubRepo reads owner/repo from https, ssh and scp URLs, and nothing else', () => {
  assert.equal(githubRepo('https://github.com/example/app.git'), 'example/app');
  assert.equal(githubRepo('https://github.com/example/app'), 'example/app');
  assert.equal(githubRepo('git@github.com:example/my.app.git\n'), 'example/my.app');
  assert.equal(githubRepo('ssh://git@github.com/example/app.git'), 'example/app');
  for (const bad of ['/tmp/remote.git', 'https://gitlab.com/example/app.git', 'https://github.com.evil.example/a/b', 'https://github.com/a/b/c', '']) assert.equal(githubRepo(bad), null, bad);
});

// #1278: the watch's own carry-on note asks nobody to wake the worker.
test('an ended worker whose only unread message is the carry-on note is not named', async () => {
  const D = tempDir();
  registry(D, [bg('refund')]);
  tellCarryOn(D, 'refund');
  assert.deepEqual(await inboxWatch({ D, claude: '/bin/claude', run: runner([]), now: later })(), []);
  send(D, 'refund', { from: 'onscope-master', text: 'go' });
  assert.equal((await inboxWatch({ D, claude: '/bin/claude', run: runner([]), now: later })()).length, 1);
});
