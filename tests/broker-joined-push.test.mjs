import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { pushAsksLine } from '../skills/master/scripts/lib/approve.mjs';

// #1255: a worker's own push joined with parts that each pass by themselves runs unasked; #1264: one yes carries the push
// of one tag at one commit; #1255 too: a request that still asks says why on its --pending line.
const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const SESSION = 'session-worker-1';
const STARTED = new Date(Date.now() - 3 * 3_600_000).toISOString();
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: ENV }).trim();

// A worktree on fix/demo that tracks origin/fix/demo of a real bare origin whose default is main.
function setup({ approvals = () => [], settings, config = {} } = {}) {
  const origin = join(tempDir(), 'origin.git');
  git(tempDir(), 'init', '-q', '--bare', '-b', 'main', origin);
  const wt = tempDir();
  git(wt, 'init', '-q', '-b', 'main');
  git(wt, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(wt, 'remote', 'add', 'origin', origin);
  git(wt, 'push', '-q', 'origin', 'main');
  git(wt, 'fetch', '-q', 'origin');
  git(wt, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git(wt, 'tag', 'v1.2.3');
  git(wt, 'switch', '-q', '-c', 'fix/demo');
  git(wt, 'push', '-q', '-u', 'origin', 'fix/demo');
  writeFileSync(join(wt, 'package.json'), '{"scripts":{"test":"node --test"}}');
  const cfg = join(tempDir(), 'cfg');
  const data = join(cfg, 'onscope');
  mkdirSync(data, { recursive: true });
  const worker = { name: 'worker-1', session: SESSION, master: 'm', repo: 'demo-api', worktree: wt, thread: 'thread:demo', started: STARTED };
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [worker] }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 30, pollMs: 50, ...config }));
  writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { approvals: 'ask' } }, log: [] })); // approvals ask, stored: the default is judge (#1302).
  if (settings) writeFileSync(join(cfg, 'settings.json'), JSON.stringify(settings));
  const s = { wt, origin, cfg, data, queue: join(data, 'queue'), env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } };
  yes(s, ...approvals(git(wt, 'rev-parse', 'main')));
  return s;
}
const yes = (s, ...rows) => writeFileSync(join(s.data, 'approvals.jsonl'), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
async function outcome(s, command, { cwd = s.wt, wait = false } = {}) {
  const child = spawn(process.execPath, [BROKER], { env: s.env });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  let ended = false;
  const done = new Promise((r) => child.on('close', () => ((ended = true), r())));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command } }));
  const end = Date.now() + 120_000;
  while (!ended && Date.now() < end) {
    const f = !wait && existsSync(s.queue) && readdirSync(s.queue).find((n) => n.endsWith(`-${child.pid}.json`));
    if (f) {
      const queued = JSON.parse(readFileSync(join(s.queue, f), 'utf8'));
      child.kill('SIGTERM');
      await done;
      return { queued };
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  if (!ended) child.kill('SIGKILL');
  await done;
  const d = JSON.parse(stdout).hookSpecificOutput.decision;
  return d.behavior === 'allow' ? { allow: true } : { deny: d.message };
}
const proofs = (s) => readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.via === 'broker').map((r) => [r.by, r.proof, r.carried]);
const OWN = 'git push origin fix/demo';
// #1201: a line of a list below whose every part needs nobody: the split text at once, where the others wait for the owner.
const SPLIT_NOW = /^This call did not run, and the owner was not asked\. This line joins your own push with other steps/;
const splits = new Set();
const split = (c) => (splits.add(c), c);
// Owner 2027-01-01: a line of a list below that the broker cannot read or split: refused at once with how to write it, where the
// others wait for the owner (tests/broker-unread.test.mjs).
const TOLD = /^This call did not run, and the owner was not asked\. The guard cannot read it as written/;
const told = new Set();
const now = (c) => (told.add(c), c);
const asks = (r, c, msg = c) => (told.has(c) ? assert.match(String(r.deny), TOLD, msg) : assert.ok(r.queued, msg));
const HEAVY = join(ROOT, 'scripts', 'lib', 'heavy-slot.mjs');
const DONE = join(ROOT, 'scripts', 'done-check.mjs');
const ROLE = join(ROOT, 'plugins', 'dev', 'scripts', 'check.mjs');

describe('joined push and tag push', { concurrency: 4 }, () => {
test('#1255: the incident line and other lines of parts that each pass run unasked', async () => {
  const s = setup();
  const lines = [
    `cd ${s.wt}\ngit add src/index.ts && git commit -qm "fix: example\n\nCo-Authored-By: Example <noreply@example.com>" && git push 2>&1 | tail -2; git log -1 --format='%h %ae %s'\nnode ${HEAVY} run --label "example done-check" -- node ${ROLE} > $CLAUDE_JOB_DIR/tmp/check.txt 2>&1; echo "check exit $?"\ngit status --short`,
    now('git push'), // git resolves it to origin fix/demo, its own upstream
    'git push -q -u origin fix/demo; echo push=$?', // a worker's timed-out line of 2026-12-22
    `git status --short && ${OWN}`,
    `${OWN}; npm test`,
    `npm test && ${OWN} 2>&1 | tail -1`,
    `${OWN} && node ${DONE} -- npm test 2>&1 | tail -20`,
    `node ${HEAVY} run -- node ${DONE} -- node --test tests/a.test.mjs > tmp/check.log 2>&1; ${OWN}`,
    `git add a.mjs; git commit -m "x"; ${OWN}`,
    `git log -1 --format='%h %s'; ${OWN}; ls tmp; grep -n "push" a.mjs`,
  ];
  for (const c of lines) assert.deepEqual(await outcome(s, c), { allow: true }, c);
  assert.deepEqual(proofs(s), lines.map(() => ['switch', 'push-auto', undefined]));
});

test('#1255: one part that does not pass keeps the whole line waiting, and the --pending line names it', async () => {
  const s = setup();
  // tmp is a clone of its own on a branch of the same name, so a push that ran in it would be of another repo.
  git(s.wt, 'clone', '-q', '-b', 'fix/demo', s.origin, 'tmp');
  const foreign = join(tempDir(), 'scripts', 'check.mjs');
  mkdirSync(join(foreign, '..'));
  writeFileSync(foreign, '');
  mkdirSync(join(s.wt, 'dir', 'scripts', 'check.mjs'), { recursive: true });
  for (const d of ['scripts', join('sub', 'myscripts'), join('--import=.', 'scripts')]) { // the last: a real file, still an option to node
    mkdirSync(join(s.wt, d), { recursive: true });
    writeFileSync(join(s.wt, d, 'check.mjs'), '');
  }
  assert.deepEqual(await outcome(s, `node scripts/check.mjs && ${OWN}`), { allow: true }, 'the worktree\'s own check');
  yes(s);
  for (const [c, part] of [
    [`${OWN}; rm -rf tmp`, 'rm -rf tmp'],
    [`${OWN}; npm publish`, 'npm publish'],
    [`${OWN}; npm run deploy`, 'npm run deploy'],
    [now(`${OWN}; node tmp/x.mjs`), 'node tmp/x.mjs'],
    [now(`${OWN}; node ${foreign}`), `node ${foreign}`.slice(0, 60)], // a real file, but no script of the worktree or a plugin
    [now(`${OWN}; node ${DONE} -- node ${DONE} -- npm test`), 'node '], // each wrapper once, the slot outside
    [now(`${OWN}; node ${HEAVY} run -- node ${HEAVY} run -- npm test`), 'node '],
    [now(`${OWN}; node ${DONE} -- node ${HEAVY} run -- npm test`), 'node '],
    // A word that only ends like a check's script: an option of node (it can run any code), a file that is not there, a folder,
    // another folder's name, a wrapper of each kind.
    [now(`node --require=scripts/check.mjs other.js && ${OWN}`), 'node --require=scripts/check.mjs other.js'],
    [now(`node '--eval=x() //scripts/check.mjs' && ${OWN}`), "node '--eval=x() //scripts/check.mjs'"],
    [now(`node --import=./scripts/check.mjs && ${OWN}`), 'node --import=./scripts/check.mjs'],
    [now(`node -r./scripts/done-check.mjs -- npm test && ${OWN}`), 'node -r./scripts/done-check.mjs -- npm test'],
    [now(`node --require=scripts/lib/heavy-slot.mjs run -- npm test && ${OWN}`), 'node --require=scripts/lib/heavy-slot.mjs run -- npm test'.slice(0, 60)],
    [now(`node gone/scripts/check.mjs && ${OWN}`), 'node gone/scripts/check.mjs'],
    [now(`node gone/scripts/done-check.mjs -- npm test && ${OWN}`), 'node gone/scripts/done-check.mjs -- npm test'],
    [now(`node gone/scripts/lib/heavy-slot.mjs run -- npm test && ${OWN}`), 'node gone/scripts/lib/heavy-slot.mjs run -- npm test'],
    [now(`node dir/scripts/check.mjs && ${OWN}`), 'node dir/scripts/check.mjs'],
    [now(`node sub/myscripts/check.mjs && ${OWN}`), 'node sub/myscripts/check.mjs'],
    // Reads by gate.mjs's rules, that the shell runs otherwise than read there: the call's own stdin, a redirect.
    [now(`${OWN}; tail -3`), 'tail -3'],
    [split(`${OWN}; git log -1 > /dev/null`), 'git log -1 > /dev/null'],
    [`${OWN}; node ${HEAVY} run -- git push origin main`, 'node '], // a push behind the slot
    [`${OWN}; node ${HEAVY} run -- rm -rf tmp`, 'node '],
    [now(`${OWN}; node ${DONE} -- sh -c x`), 'node '],
    [split(`${OWN}; node ${DONE} --mutant x -- npm test`), 'node '],
    [now(`${OWN}; npm test > /etc/x`), 'npm test > /etc/x'],
    [`${OWN}; npm test > .git/config`, 'npm test > .git/config'],
    [now(`${OWN}; npm test > $CLAUDE_JOB_DIR/tmp/../x`), 'npm test'],
    [now(`${OWN}; npm test | sh`), 'npm test | sh'],
    [`${OWN}; echo $(rm -rf tmp)`, ''],
    [now(`${OWN}; echo "\`id\`"`), ''],
    [now(`${OWN}; echo $HOME`), 'echo $HOME'],
    [`${OWN}; echo x > .git/hooks/pre-push`, 'echo x'],
    [split(`${OWN}; cat a > b`), 'cat a > b'],
    [`${OWN}; echo $? & rm x`, '&'],
    [now(`${OWN} || npm test`), '||'],
    [now(`npm test &\n${OWN}`), '&'],
    [now(`(npm test); ${OWN}`), ''],
    [now(`npm test <<EOF\nx\nEOF\n${OWN}`), ''],
    [now(`${OWN}; git status <<<x`), ''],
    [now(`${OWN}; git log -1 "$(id)"`), ''],
    [split(`git switch main; ${OWN}`), 'git switch main'],
    [now(`git config push.default matching; ${OWN}`), 'git config push.default matching'],
    [split(`${OWN}; ${OWN}`), OWN],
    [split(`npm test; git push`), 'a check before a push that names no branch'],
    [now(`npm test && git push --force-with-lease origin fix/demo`), 'a fetch or a check before a bare --force-with-lease'],
    [now(`git fetch origin; git status; git push --force-with-lease origin fix/demo`), 'a fetch or a check before a bare --force-with-lease'],
    [now(`cd /tmp; npm test; ${OWN}`), 'a folder outside your worktree'],
    [now(`cd ../x; ${OWN}; npm test`), 'cd ../x'],
    [`cd tmp; ${OWN}; npm test`, 'cd tmp'],
    [`git status; cd tmp; ${OWN}`, 'cd tmp'], // a repo nested in the worktree
    [`git status && cd tmp && ${OWN}`, 'cd tmp'],
    // An assignment before the program hides its name: the second cd ran the push in a nested clone.
    [`CI=1 cd tmp && ${OWN}`, 'CI=1 cd tmp'],
    ['CI=1 cd tmp && git push', 'CI=1 cd tmp'],
    [now(`CI=1 git status; ${OWN}`), 'CI=1 git status'],
    [now(`${OWN}; CI=1 npm test`), 'CI=1 npm test'],
    [now(`git log *; ${OWN}`), 'git log *'], // a file named --output=x
    [now(`git log {-1,HEAD}; ${OWN}`), 'git log {-1,HEAD}'],
    [now(`GIT_DIR=/tmp/x/.git; ${OWN}`), 'GIT_DIR=/tmp/x/.git'],
    [now(`export GIT_DIR=/tmp/x/.git; ${OWN}`), 'export GIT_DIR=/tmp/x/.git'],
    [now(`alias git=x; ${OWN}`), 'alias git=x'],
    [split(`# note\n${OWN}; npm test # x`), ''],
    [`${OWN}; npm test\nX=1 git push origin main`, 'X=1 git push origin main'],
  ]) {
    const { queued, deny } = await outcome(s, c);
    if (splits.has(c)) {
      assert.match(String(deny), SPLIT_NOW, c);
      continue;
    }
    asks({ queued, deny }, c);
    if (told.has(c)) continue;
    assert.match(pushAsksLine(queued), /^the joined line asks: .+; $/, c);
    assert.ok(queued.pushAsks.startsWith(`"${part}`), `${c}: ${queued.pushAsks}`);
  }
  assert.deepEqual(proofs(s), []);
});

test('#1255: another branch, main, a second ref, force, tags or a substitution in the push part never joins', async () => {
  const s = setup();
  git(s.wt, 'branch', 'feat/a');
  for (const p of ['git push origin main', 'git push origin fix/demo:main', 'git push origin feat/a', 'git push origin fix/demo main', 'git push --force origin fix/demo', 'git push -f', 'git push origin +fix/demo', 'git push --tags', 'git push --all', 'git push origin', 'git push origin v1.2.3', 'git push origin refs/tags/v1.2.3', 'git push origin :fix/demo', now('git push origin $(echo main)'), now('git push origin "$B"'), 'git push --no-verify', 'git push other fix/demo']) {
    for (const c of [p, `git status; ${p}`, `${p}; npm test`, `git add a.mjs && git commit -m "x" && ${p}; echo $?`]) asks(await outcome(s, p.includes('$') ? now(c) : c), c);
  }
  assert.deepEqual(proofs(s), []);
});

test('#1255: a bare push waits where git would send anything but the own branch to its own name on origin', async () => {
  for (const [key, value] of [['push.default', 'matching'], ['push.default', 'nothing'], ['branch.fix/demo.merge', 'refs/heads/main'], ['branch.fix/demo.remote', 'other'], ['branch.fix/demo.pushRemote', 'other'], ['remote.pushDefault', 'other'], ['remote.origin.push', 'refs/heads/*:refs/heads/x/*'], ['remote.origin.mirror', 'true'], ['push.followTags', 'true']]) {
    const s = setup();
    git(s.wt, 'config', key, value);
    // Under nothing, and with main as the upstream under the default simple, git refuses a bare push, so there is nothing for the owner to decide: told the push to send instead.
    for (const c of ['git push', 'git push; npm test']) {
      const r = await outcome(s, c);
      if (value === 'nothing' || value === 'refs/heads/main') assert.match(String(r.deny), /word for word: `git push origin fix\/demo 2>&1/, c);
      else assert.ok(r.queued, `${key}=${value}: ${c}`);
    }
  }
  const s = setup();
  git(s.wt, 'switch', '-q', 'main');
  assert.ok((await outcome(s, 'git push')).queued, 'on main');
});

test('#1255: a part the owner\'s ask rules or declared deploys name waits', async () => {
  const s = setup({ settings: { permissions: { ask: ['Bash(npm test:*)', 'Bash(git push *)'] } } });
  assert.match((await outcome(s, `${OWN}; npm test`)).queued.pushAsks, /^"npm test"/);
  assert.deepEqual(await outcome(s, `${OWN}; echo $?`), { allow: true });
  mkdirSync(join(s.wt, '.claude'));
  writeFileSync(join(s.wt, '.claude', 'settings.json'), JSON.stringify({ permissions: { ask: ['Bash'] } }));
  assert.ok((await outcome(s, `${OWN}; echo $?`)).queued);
  const d = setup();
  const deploy = { repo: d.wt, command: 'npm run build', rollback: 'npm run undo', health: 'npm run health', sha256: '0'.repeat(64) };
  writeFileSync(join(d.data, 'broker.json'), JSON.stringify({ timeoutSeconds: 30, pollMs: 50, judge: { deploys: [deploy] } }));
  assert.match((await outcome(d, `${OWN}; npm run build`)).queued.pushAsks, /declared/);
  writeFileSync(join(d.data, 'broker.json'), JSON.stringify({ timeoutSeconds: 30, pollMs: 50, judge: { deploys: 3 } }));
  assert.ok((await outcome(d, `${OWN}; npm test`)).queued, 'a judge config that cannot be read');
});

test('#1255: a request no onscope rule raised says so in its line and its deny; a zsh flag is told at once', async () => {
  const s = setup();
  asks(await outcome(s, now('I=$(find x | sort); echo $(for i in ${(f)I}; do echo -n "-i $i "; done | tr -d \'\\n\')')), 'I=$(find x | sort); echo $(for i in ${(f)I}; do echo -n "-i $i "; done | tr -d \'\\n\')');
  const { queued } = await outcome(s, 'node tmp/x.mjs');
  assert.equal(queued.pushAsks, undefined);
  assert.match(pushAsksLine(queued), /^no onscope rule asks about this line/);
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ timeoutSeconds: 1, pollMs: 50 }));
  assert.match((await outcome(s, 'node tmp/x.mjs', { wait: true })).deny, /^no onscope rule asks about this line.*No answer from the owner within 1 s/);
});

// #1264
const TAG = 'git push origin refs/tags/v1.2.3';
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const question = (commit, o = {}) => ({ at: ago(60_000), worker: 'worker-1', id: 'a-12345678', kind: 'question', what: `[อนุมัติ] push tag v1.2.3 at ${commit.slice(0, 12)} and publish the release? [push and publish | not yet]`, decision: 'allow', choice: 'push and publish', by: 'owner', via: 'pane', promptAt: ago(60_000), ...o });
const masterNo = (commit, o = {}) => ({ ...question(commit), decision: 'deny', choice: undefined, by: 'master', via: 'master', promptAt: undefined, at: ago(30_000), ...o });
const tagGo = (commit, o = {}) => ({ at: ago(60_000), worker: 'worker-1', id: 'tag-1', kind: 'tag-go', tag: 'v1.2.3', commit, by: 'master', via: 'master', ...o });

test('#1264: one yes, by question or tag go, carries the tag\'s push until origin has it', async () => {
  for (const row of [question, tagGo]) {
    const s = setup({ approvals: (c) => [row(c)] });
    for (const c of [TAG, `${TAG}:refs/tags/v1.2.3 2>&1 | tail -3`, `cd ${s.wt} && git push -q origin refs/tags/v1.2.3`]) assert.deepEqual(await outcome(s, c), { allow: true }, c); // a refused push spends nothing
    assert.deepEqual(new Set(proofs(s).map((p) => p.join())), new Set([`owner,tag-yes,${row('x').id}`]));
    git(s.wt, 'push', '-q', 'origin', 'refs/tags/v1.2.3');
    const { queued } = await outcome(s, TAG);
    assert.match(pushAsksLine(queued), /^the tag push waits for its yes: origin has tag v1\.2\.3 already/);
  }
});

test('#1264: the near misses of a tag yes wait', async () => {
  const s = setup({ approvals: (c) => [question(c)] });
  git(s.wt, 'tag', 'v1.2.4', 'main');
  for (const c of ['git push origin refs/tags/v1.2.4', `${TAG} refs/tags/v1.2.4`, `${TAG} main`, 'git push origin main', `git push --force origin refs/tags/v1.2.3`, 'git push -f origin refs/tags/v1.2.3', 'git push origin +refs/tags/v1.2.3', 'git push --tags origin', 'git push --follow-tags origin refs/tags/v1.2.3', 'git push origin :refs/tags/v1.2.3', 'git push --delete origin refs/tags/v1.2.3', 'git push origin refs/tags/v1.2.3:refs/heads/main', 'git push origin refs/tags/v1.2.3:refs/tags/v1.2.4', 'git push origin refs/tags/*', 'git push origin refs/tags/$(echo v1.2.3)', 'git push other refs/tags/v1.2.3', `git push --no-verify origin refs/tags/v1.2.3`, `git tag -f v1.2.3; ${TAG}`, `${TAG}; git push origin main`, `${TAG} | head -3`]) asks(await outcome(s, c), c);
  for (const [k, v] of [['push.followTags', 'true'], ['remote.origin.push', 'refs/tags/*:refs/heads/*']]) {
    git(s.wt, 'config', k, v);
    assert.equal((await outcome(s, TAG)).queued?.asksBy, 'tag', k);
    git(s.wt, 'config', '--unset', k);
  }
  // Moved to a commit that is not the yes's, then the yes for that commit, which is not on main.
  git(s.wt, 'commit', '-q', '--allow-empty', '-m', 'next');
  git(s.wt, 'tag', '-f', 'v1.2.3');
  assert.match((await outcome(s, TAG)).queued.pushAsks, /not .*the commit the yes names/);
  // A ref named as the approved commit's short id: git resolves that name first.
  git(s.wt, 'switch', '-q', 'main');
  git(s.wt, 'merge', '-q', '--ff-only', 'fix/demo');
  git(s.wt, 'update-ref', 'refs/remotes/origin/main', 'main');
  const first = git(s.wt, 'rev-parse', 'main~1');
  yes(s, question(first));
  git(s.wt, 'tag', first.slice(0, 12), 'main');
  assert.match((await outcome(s, TAG)).queued.pushAsks, /not .*the commit the yes names/);
  git(s.wt, 'update-ref', 'refs/remotes/origin/main', first);
  yes(s, question(git(s.wt, 'rev-parse', 'HEAD')));
  assert.match((await outcome(s, TAG)).queued.pushAsks, /is not on origin\/main/);
  assert.deepEqual(proofs(s), []);
});

test('#1264: a yes that is old, denied, asked again, another worker\'s, from before the start or names no commit is none', async () => {
  const c = (s) => git(s.wt, 'rev-parse', 'main');
  const s = setup();
  assert.match((await outcome(s, TAG)).queued.pushAsks, /^no yes names tag v1\.2\.3: ask `\[อนุมัติ\] push tag v1\.2\.3 at [0-9a-f]{12} and publish/);
  const old = 61 * 60_000;
  const rows = [
    [question(c(s), { at: ago(old), promptAt: ago(old) })], [tagGo(c(s), { at: ago(old) })],
    [question(c(s)), question(c(s), { decision: 'deny', choice: 'not yet' })], [tagGo(c(s)), question(c(s), { decision: 'deny', choice: 'not yet' })],
    [question(c(s), { choice: 'not yet' })], [question(c(s), { by: 'master' })], [question(c(s), { worker: 'worker-2' })], [tagGo(c(s), { worker: 'worker-2' })],
    [question(c(s), { at: ago(4 * 3_600_000), promptAt: ago(4 * 3_600_000) })], [question(c(s), { kind: 'request' })],
    [question(c(s), { what: '[อนุมัติ] push tag v1.2.3 and publish [push and publish | not yet]' })],
    [question(c(s), { what: `[อนุมัติ] publish the release? [push tag v1.2.3 at ${c(s)} | not yet]`, choice: undefined })],
    [question(c(s), { what: `[อนุมัติ] push tag v1.2.3 at ${c(s)}, then push tag v1.2.4 at ${c(s)} [push and publish | not yet]` })],
    // A yes to another step that names the push, and a first choice that is no push.
    [question(c(s), { what: `[อนุมัติ] run golden before I push tag v1.2.3 at ${c(s)}? [run golden | skip golden]`, choice: 'run golden' })],
    [question(c(s), { what: `[อนุมัติ] push tag v1.2.3 at ${c(s)}? [keep it local | push]`, choice: 'keep it local' })],
    [question(c(s), { what: `[อนุมัติ] push tag v1.2.3 at ${c(s)}? [push later | push]`, choice: 'push later' })],
    [question('0'.repeat(40))], [tagGo(c(s), { tag: 'v1.2.30' })], [tagGo(c(s), { commit: undefined })],
    [question(c(s), { what: `[อนุมัติ] push tag v1.2.3 at ${c(s)} to my fork only, not origin? [push | not yet]`, choice: 'push' })],
    // A later no ends the yes: the master's --approve deny (by master, no choice), whatever the order of the lines, and a no
    // to the push asked in other words.
    [question(c(s)), masterNo(c(s))], [tagGo(c(s)), masterNo(c(s))], [masterNo(c(s)), question(c(s))],
    [question(c(s)), question(c(s), { id: 'a-87654321', what: '[อนุมัติ] really push v1.2.3 now? [push | not yet]', decision: 'deny', choice: 'not yet', at: ago(1000), promptAt: ago(1000) })],
    ...['publish release v1.2.3 now? [yes | no]', 'push `v1.2.3` to origin? [push | not yet]', 'push refs/tags/v1.2.3? [push | not yet]', 'ready to push v1.2.3. Go? [go | no]'].map((q) => [question(c(s)), masterNo(c(s), { id: 'a-87654321', what: `[อนุมัติ] ${q}` })]),
    [question(c(s)), question(c(s), { id: 'a-87654321', what: '[อนุมัติ] hold the push of tag v1.2.3? [hold | push anyway]', choice: 'hold', at: ago(1000), promptAt: ago(1000) })],
    [question(c(s)), { ...masterNo(c(s)), id: '1-2', kind: 'request', what: `Bash: git fetch origin && ${TAG}` }],
    // The owner's order, then a no, then the go recorded on that order.
    [masterNo(c(s)), tagGo(c(s), { at: ago(1000), promptAt: ago(60_000) })],
  ];
  for (const r of rows) {
    yes(s, ...r);
    assert.ok((await outcome(s, TAG)).queued, JSON.stringify(r));
  }
  yes(s, question(c(s)));
  writeFileSync(join(s.data, 'asks.jsonl'), `${JSON.stringify({ at: ago(1000), worker: 'worker-1', id: 'a-12345678' })}\n`);
  assert.match((await outcome(s, TAG)).queued.pushAsks, /was asked again/);
  assert.deepEqual(proofs(s), []);
});

test('#1264: a yes given after a no counts, and a window never carries one from before the worker\'s start', async () => {
  const s = setup();
  const c = git(s.wt, 'rev-parse', 'main');
  yes(s, question(c), masterNo(c, { what: '[อนุมัติ] push tag v1.2.30 or v1.2.3-rc.1? [push | not yet]' }), { ...masterNo(c), id: '1-2', kind: 'request', by: 'judge', via: 'broker', what: `Bash: ${TAG}; ls` }); // other tags; the judge leaving a call to the pane
  assert.deepEqual(await outcome(s, TAG), { allow: true });
  yes(s, masterNo(c, { at: ago(120_000) }), question(c));
  assert.deepEqual(await outcome(s, TAG), { allow: true });
  // Both inside the window the question names; the worker started 3 hours ago.
  const end = new Date(Date.now() + 5 * 3_600_000);
  const until = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
  const windowed = (h) => question(c, { what: `[อนุมัติ] push tag v1.2.3 at ${c} until ${until}? [push | not yet]`, choice: 'push', at: ago(h * 3_600_000), promptAt: ago(h * 3_600_000) });
  yes(s, windowed(2));
  assert.deepEqual(await outcome(s, TAG), { allow: true });
  yes(s, windowed(4));
  assert.match((await outcome(s, TAG)).queued.pushAsks, /^no yes names tag v1\.2\.3/);
});

// #1201: found in the review of #1267.
test('#1201: a push of HEAD after a check, an unbalanced redirect quote and a read with no file wait', async () => {
  const s = setup();
  git(s.wt, 'commit', '-q', '--allow-empty', '-m', 'work');
  writeFileSync(join(s.wt, 'a.txt'), 'x\n');
  const T = '$CLAUDE_JOB_DIR/tmp/t.log';
  for (const c of ['git push origin HEAD; npm test', 'git status && git push origin HEAD', `${OWN}; npm test > "${T}" 2>&1`, `${OWN}; npm test > ${T}`,
    `${OWN}; grep -c x a.txt`, `${OWN}; grep -e x a.txt`, `${OWN}; grep -rn x`, `${OWN}; tail -n 3 a.txt`, `${OWN}; wc -l a.txt`, `${OWN}; cat a.txt | tail -1`, `${OWN}; cat -- a.txt`, `${OWN}; grep -c -- x a.txt`])
    assert.deepEqual(await outcome(s, c), { allow: true }, c);
  for (const [c, part] of [
    [split('npm test && git push origin HEAD'), 'a check before a push that names no branch'],
    [split('npm test; git push -u origin HEAD 2>&1 | tail -3'), 'a check before a push that names no branch'],
    [now(`${OWN}; npm test > "${T}`), 'npm test'], [now(`${OWN}; npm test > ${T}"`), 'npm test'],
    ...['cat', 'cat -', 'grep x', 'grep -e x', 'grep -A 3 x', 'wc', 'wc -l', 'tail -n 3', 'tail -f a.txt', 'tail -5F a.txt', 'tail --follow=name a.txt', 'head -c 9', 'cat | tail -1', 'cat --', 'grep -- x', 'grep -e x --'].map((x) => [now(`${OWN}; ${x}`), x]),
  ]) {
    const { queued, deny } = await outcome(s, c);
    if (splits.has(c)) assert.match(String(deny), SPLIT_NOW, c);
    else if (told.has(c)) asks({ deny }, c);
    else assert.ok(queued?.pushAsks?.startsWith(`"${part}`), `${c}: ${queued?.pushAsks}`);
  }
});

test('#1201: a yes for a tag name that only a case-blind disk finds pushes nothing', async () => {
  const s = setup({ approvals: (c) => [question(c, { what: `[อนุมัติ] push tag V1.2.3 at ${c.slice(0, 12)} and publish the release? [push and publish | not yet]` })] });
  assert.match((await outcome(s, 'git push origin refs/tags/V1.2.3')).queued.pushAsks, /^V1\.2\.3 is no tag of a commit in your clone/);
});

// #1201: a line that waits only because it is not split is answered at once with the split text, and never queued.
test('#1201: a joined line whose every other part needs nobody is told to split at once', async () => {
  const s = setup();
  mkdirSync(join(s.wt, 'src'));
  writeFileSync(join(s.wt, 'src', 'a.mjs'), '');
  for (const c of [
    // The line of 2026-12-23: a mutant probe cut by grep, the mutant put back, the push.
    `node ${DONE} --mutant "the refusal is inverted" -- node --test tests/a.test.mjs 2>&1 | grep -E '^ℹ (pass|fail)|done-check' | head; git checkout -q -- src/a.mjs && git status --short && ${OWN} 2>&1 | tail -1`,
    `node ${DONE} --mutant x -- npm test 2>&1 | grep "fail"\n${OWN}`,
    `npm test 2>&1 | grep -E "pass|fail" | head -3; ${OWN}`,
    `cd ${s.wt} && ${OWN}; git switch main`, // all git steps: the push switch reads the line too
    `sleep 20; ${OWN}; echo $?`,
    `${OWN}; ${OWN}`,
  ]) {
    const { deny } = await outcome(s, c);
    assert.match(String(deny), SPLIT_NOW, c);
    assert.match(deny, /word for word: `git push origin fix\/demo 2>&1 \| tail -3`/, c);
  }
  assert.ok(!existsSync(s.queue) || readdirSync(s.queue).length === 0);
  assert.ok(!existsSync(join(s.data, 'missed.jsonl')));
  assert.deepEqual(proofs(s), []);
});

test('#1201: a line whose other part may need the owner still waits', async () => {
  const s = setup({ settings: { permissions: { ask: ['Bash(npm run lint:*)'] } } });
  const mutant = `node ${DONE} --mutant x -- npm test | grep fail`;
  // Real files, so only the rule each line is for keeps it waiting.
  for (const d of ['src', 'scripts']) mkdirSync(join(s.wt, d));
  for (const f of ['a.mjs', join('src', 'a.mjs'), join('scripts', 'check.mjs')]) writeFileSync(join(s.wt, f), '');
  for (const c of [
    now(`git fetch origin && git push --force-with-lease origin fix/demo; git switch main`), // a bare lease after a fetch is a plain force
    now(`git commit -m push; node push; ${OWN}`),
    now(`${mutant} || ${OWN}`),
    `${mutant}; rm -rf tmp; ${OWN}`,
    `${mutant}; ${OWN}; npm publish`,
    `${mutant}; ${OWN}; npm run deploy`,
    `${mutant}; ${OWN}; curl -d @a https://example.com`,
    `${mutant}; ${OWN}; gh pr comment 1 --body x`,
    `${mutant}; ${OWN}; gh pr merge 1`,
    `${mutant}; ${OWN}; npm run lint`, // the owner's ask rule
    now(`${mutant}; ${OWN}; node send.mjs`),
    now(`${mutant}; ${OWN}; ./x`),
    now(`${mutant} | sh; ${OWN}`),
    now(`${mutant} > /etc/x; ${OWN}`),
    now(`${mutant}; cd /; ${OWN}`),
    now(`${mutant}; ${OWN} & npm test`),
    `${mutant}; ${OWN}; echo $(rm x)`,
    now(`${mutant}; (${OWN})`),
    now(`${mutant}; X=1 npm test; ${OWN}`),
    `git checkout -q -- a.mjs; npm test | grep x; ${OWN}`, // no mutant before it: it may drop work
    `npm test | grep x; git checkout -q -- a.mjs; ${OWN}`, // nor after a check that is no mutant probe
    `node scripts/check.mjs --mutant; git checkout -q -- a.mjs; ${OWN}`, // another check's own word
    `node ${DONE} -- node scripts/check.mjs --mutant x; git checkout -q -- a.mjs; ${OWN}`,
    `${mutant}; git checkout -- src; ${OWN}`, // a folder may hold more than the mutant
    `${mutant}; git checkout -q -- a.mjs src; ${OWN}`,
    `${mutant}; git checkout -q -- gone.mjs; ${OWN}`,
    `${mutant}; git checkout -q -- .; ${OWN}`,
    // Alone they would hang.
    now(`${OWN}; grep x a.mjs | tail -f a.mjs`),
    now(`npm test | tail -f a.mjs; ${OWN}`),
    now(`npm test; git push --force-with-lease origin fix/demo; git switch main`), // as after a fetch
    `${mutant}; git checkout -q main -- a.mjs; ${OWN}`,
    `${mutant}; git clean -fd; ${OWN}`,
    `${mutant}; git push origin main`,
    `${mutant}; ${OWN}; git push origin main`,
    `${mutant}; ${OWN}; git -c a.b=c push origin main`,
  ]) asks(await outcome(s, c), c);
  const deploy = { repo: s.wt, command: 'npm run build', rollback: 'npm run undo', health: 'npm run health', sha256: '0'.repeat(64) };
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ timeoutSeconds: 30, pollMs: 50, judge: { deploys: [deploy] } }));
  assert.ok((await outcome(s, `${mutant}; npm run build; ${OWN}`)).queued, 'a declared deploy');
});
});
