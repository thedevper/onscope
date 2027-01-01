import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

// Fewer needless requests: a worker's own push runs whatever its upstream is named, a call the broker cannot read or split is
// denied at once with how to write it, and a real gate still waits for the owner.
const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: ENV }).trim();

// A worktree on fix/demo, made from origin/main of a real bare origin, so it tracks origin/main.
function setup({ ask = [], config = {} } = {}) {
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
  git(wt, 'branch', 'feat/a');
  git(wt, 'switch', '-q', '-c', 'fix/demo', '--track', 'origin/main');
  const cfg = join(tempDir(), 'cfg');
  const data = join(cfg, 'onscope');
  mkdirSync(data, { recursive: true });
  const worker = { name: 'worker-1', session: 's-1', master: 'm', repo: 'demo-api', worktree: wt, branch: 'fix/demo', thread: 'thread:demo', started: new Date(Date.now() - 3_600_000).toISOString() };
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [worker] }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 30, pollMs: 50, ...config }));
  writeFileSync(join(cfg, 'settings.json'), JSON.stringify({ permissions: { ask } }));
  return { wt, origin, data, queue: join(data, 'queue'), env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } };
}
// 'allow', 'waits' (queued for the owner) or the text of a deny given at once.
async function outcome(s, command, mode = 'bypassPermissions', cwd = s.wt) {
  const child = spawn(process.execPath, [BROKER], { env: s.env });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  let ended = false;
  const done = new Promise((r) => child.on('close', () => ((ended = true), r())));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 's-1', cwd, permission_mode: mode, tool_name: 'Bash', tool_input: { command } }));
  while (!ended) {
    if (existsSync(s.queue) && readdirSync(s.queue).some((n) => n.endsWith(`-${child.pid}.json`))) {
      child.kill('SIGTERM');
      await done;
      return 'waits';
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  const d = JSON.parse(stdout).hookSpecificOutput.decision;
  return d.behavior === 'allow' ? 'allow' : d.message;
}
const OWN = 'git push origin fix/demo';
const NOW = /^This call did not run, and the owner was not asked\. /;

describe('fewer asks', { concurrency: 4 }, () => {
test('AC16.1 an own push of a branch that tracks origin/main runs unasked, and git sends it to its own name', async () => {
  const s = setup();
  for (const c of [OWN, `${OWN} 2>&1 | tail -1`, 'git push -u origin fix/demo', 'git push --force-with-lease origin fix/demo', `git status && ${OWN}`]) assert.equal(await outcome(s, c), 'allow', c);
  for (const v of ['simple', 'current', 'nothing', 'matching']) {
    git(s.wt, 'config', 'push.default', v);
    assert.equal(await outcome(s, OWN), 'allow', v);
    git(s.wt, 'commit', '-q', '--allow-empty', '-m', v);
    git(s.wt, 'push', '-q', 'origin', 'fix/demo');
    assert.equal(git(s.origin, 'log', '-1', '--format=%s', 'fix/demo'), v);
    assert.equal(git(s.origin, 'log', '-1', '--format=%s', 'main'), 'init', `${v}: main did not move`);
  }
});

test('AC16.1 the same push still waits where push.default makes git send it to main', async () => {
  const s = setup();
  for (const v of ['upstream', 'tracking']) {
    git(s.wt, 'config', 'push.default', v);
    for (const c of [OWN, 'git push', 'git push --force-with-lease origin fix/demo']) assert.equal(await outcome(s, c), 'waits', `${v}: ${c}`);
  }
});

test('AC16.2 a bare lease push that git sends to the own branch runs; one git would refuse is told the push to send', async () => {
  const s = setup();
  for (const c of ['git push', 'git push --force-with-lease 2>&1 | tail -2']) {
    const deny = await outcome(s, c);
    assert.match(deny, NOW, c);
    assert.match(deny, c.includes('lease') ? /`git push --force-with-lease origin fix\/demo 2>&1 \| tail -3`/ : /`git push origin fix\/demo 2>&1 \| tail -3`/, c);
  }
  git(s.wt, 'push', '-q', '-u', 'origin', 'fix/demo');
  for (const c of ['git push --force-with-lease', `cd ${s.wt}; git push --force-with-lease 2>&1 | tail -2`]) assert.equal(await outcome(s, c), 'allow', c);
  for (const c of ['git push --force', 'git push -f', 'git push --force-with-lease=main']) assert.equal(await outcome(s, c), 'waits', c);
});

test('AC16.3 a call the broker cannot read or split is denied at once with how to write it, and never queued', async () => {
  const s = setup();
  for (const c of [
    "cat > tmp/fix.py <<'E'\nprint('git push origin main; rm -rf x')\nE\npython3 tmp/fix.py",
    "python3 - <<'E'\nprint(1)\nE",
    'I=$(find x | sort); for i in ${(f)I}; do echo $i; done',
    'cat ${(f)L} | wc -l',
    `sed -i '' 's/a/b/' tmp/pr.md; ${OWN} 2>&1 | tail -3`,
    `${OWN}; node tmp/report.mjs "done"`,
    `${OWN}; (npm test 2>&1 | tail -4)`,
    `W=$TMPDIR/x.json; echo '[]' > $W; ${OWN}`,
    'for b in a b; do git push origin $b; done',
    'git push origin "$B"',
    // A scratch repo in a folder the text does not tell.
    'T=$(mktemp -d); git init -q --bare $T/o.git; git init -q $T/w; cd $T/w; git push -q origin main',
    'mkdir -p tmp/p && cd tmp/p && git init -q && git push -q -u origin fix/demo',
    `${OWN} | cat`,
    `${OWN} > push.log`,
    `git push -v origin fix/demo`,
    `${OWN} 2>&1 | head -3`,
  ]) assert.match(await outcome(s, c), NOW, c);
  assert.match(await outcome(s, `${OWN}; node tmp/report.mjs`), /word for word: `git push origin fix\/demo 2>&1 \| tail -3`/);
  assert.match(await outcome(s, "python3 - <<'E'\nprint(1)\nE"), /one command per Bash call.*Write tool/);
  assert.match(await outcome(s, 'cat a | grep b'), /no pipe \(but `\| tail -N` at its end\)/);
  // A word that only looks like a deploy script is no gate: an argument, a file read, a test file.
  for (const c of ['node --test tests/release.test.mjs | grep fail', 'node tmp/note.mjs "checked the pre-release"; echo a', 'grep x scripts/release.mjs; node tmp/x.mjs']) assert.match(await outcome(s, c), NOW, c);
  // A line whose push is not read is still told to split, and an own push beside it is named.
  assert.match(await outcome(s, 'git push origin "$B"; echo a'), /one command per Bash call/);
  assert.match(await outcome(s, `sh -c '${OWN}; git push origin "$B"'`), /one command per Bash call.*word for word: `git push origin fix\/demo 2>&1/);
  assert.ok(!existsSync(s.queue) || readdirSync(s.queue).length === 0);
  assert.ok(!existsSync(join(s.data, 'missed.jsonl')));
  assert.ok(!existsSync(join(s.data, 'approvals.jsonl')) || !readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').includes('"allow"'));
});

test('AC16.3 one push in a form or a folder not read is told to run from the worktree, not to split', async () => {
  const s = setup();
  const noRepo = tempDir();
  for (const [c, cwd] of [[OWN, noRepo], ['git -c push.default=upstream push origin fix/demo'], ['env -C ../x git push'], ['git push origin "$B" 2>&1 | tail -3'], ['git -C ../x push origin feat/a'], ['git push origin "$B" feat/a']]) {
    const deny = await outcome(s, c, 'bypassPermissions', cwd);
    assert.match(deny, NOW, c);
    assert.match(deny, /from your own worktree, every word written out, with no `git -c`, no `-C`.* If you mean your own branch, send `git push origin fix\/demo 2>&1 \| tail -3`; a push of another branch goes to the owner first\./, c);
    assert.doesNotMatch(deny, /one command per Bash call/, c);
  }
  const lease = await outcome(s, 'git push --force-with-lease=fix/demo:$SHA origin fix/demo');
  assert.match(lease, /the commit of the lease too.* send `git push --force-with-lease=fix\/demo:<the commit you last saw on origin> origin fix\/demo 2>&1/);
});

test('AC16.3 the refusal is no yes: it sends a gate to the owner first, never past the guard by splitting', async () => {
  const s = setup();
  for (const c of ['mysql -e "DROP DATABASE x"; echo done', 'git push origin "$B"', 'rm -rf "$D"', `${OWN}; node tmp/x.mjs`]) {
    const deny = await outcome(s, c);
    assert.match(deny, NOW, c);
    assert.match(deny, /This refusal is no yes, and splitting a line is no way past a gate: .* is not run, alone either; put it to the owner first, as an \[อนุมัติ\] question/, c);
    assert.doesNotMatch(deny, /asks the owner by itself/, c);
  }
});

test('AC16.3 a bare lease after a fetch is never advised as it stands: alone it would be a plain force', async () => {
  const s = setup();
  for (const c of ['git fetch -q origin fix/demo; git push --force-with-lease origin fix/demo', './sync.sh; git push --force-with-lease origin fix/demo',
    `${OWN}; git fetch -q origin fix/demo; git push --force-with-lease origin fix/demo`, `${OWN}; ./sync.sh; git push --force-with-lease origin fix/demo`,
    'git push --force-with-lease origin fix/demo; git fetch -q origin fix/demo; git push --force-with-lease origin fix/demo']) {
    const deny = await outcome(s, c);
    assert.match(deny, NOW, c);
    assert.doesNotMatch(deny, /`git push --force-with-lease origin/, c);
    assert.match(deny, /--force-with-lease=fix\/demo:<the commit/, c);
  }
});

test('AC16.4 a removal of a path in a variable is denied at once, naming trash and a literal path', async () => {
  const s = setup();
  for (const c of ['T=$TMPDIR/x; rm -f $T/a.log $T/*.vals; npm test', 'rm -rf "$D"', 'rm -rf $(cat list)', 'rm -rf tmp "$D"', 'sudo rm -r "$D/x"']) {
    const deny = await outcome(s, c);
    assert.match(deny, NOW, c);
    assert.match(deny, /`trash <path>`, or name the path itself, never a variable/, c);
  }
});

test('AC16.6 a request whose call Claude Code answered itself is taken back, with no run-out recorded; a live one stays', async () => {
  const s = setup();
  const file = join(s.data, 'transcript.jsonl');
  const line = (type, content, at = Date.now()) => `${JSON.stringify({ type, timestamp: new Date(at).toISOString(), message: { content } })}\n`;
  const input = { command: 'docker run demo', description: 'x' };
  const use = (id, at, i = input) => line('assistant', [{ type: 'tool_use', id, name: 'Bash', input: i }], at);
  const result = (id, at) => line('user', [{ type: 'tool_result', tool_use_id: id, content: 'denied' }], at);
  // An older run of the same call, ended long ago, and this one, open.
  writeFileSync(file, use('t-0', Date.now() - 600_000) + result('t-0', Date.now() - 590_000) + use('t-1') + use('t-2', Date.now(), { command: 'ls' }));
  const child = spawn(process.execPath, [BROKER], { env: s.env });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  let ended = false;
  const done = new Promise((r) => child.on('close', () => ((ended = true), r())));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 's-1', cwd: s.wt, transcript_path: file, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: input }));
  const waiting = () => existsSync(s.queue) && readdirSync(s.queue).some((n) => n.endsWith('.json'));
  while (!ended && !waiting()) await new Promise((r) => setTimeout(r, 20));
  writeFileSync(file, readFileSync(file, 'utf8') + result('t-2'));
  await new Promise((r) => setTimeout(r, 1500)); // three looks at pollMs 50
  assert.ok(!ended && waiting(), 'another call\'s result ends nothing');
  writeFileSync(file, readFileSync(file, 'utf8') + result('t-1'));
  await done;
  assert.equal(JSON.parse(stdout).hookSpecificOutput.decision.behavior, 'deny');
  assert.ok(!waiting());
  assert.ok(!existsSync(join(s.data, 'missed.jsonl')));
});

// Each case: transcript lines before the request, then lines that come later; and whether the request is taken back.
test('AC16.6 what counts as this call ended: key order aside, its own input, and not one that ended before the request', async () => {
  const line = (type, content, at) => `${JSON.stringify({ type, timestamp: new Date(at).toISOString(), message: { content } })}\n`;
  const input = { command: 'docker run demo', description: 'x' };
  const use = (id, i = input, at = Date.now()) => line('assistant', [{ type: 'tool_use', id, name: 'Bash', input: i }], at);
  const result = (id, at = Date.now()) => line('user', [{ type: 'tool_result', tool_use_id: id, content: 'denied' }], at);
  const earlier = () => use('t-0', input, Date.now() - 20_000) + result('t-0', Date.now() - 10_000);
  await Promise.all([
    ['the keys in another order', () => use('t-1', { description: 'x', command: 'docker run demo' }), () => result('t-1'), true],
    ['a same call ended 10 s before, then this one', () => earlier() + use('t-1'), () => result('t-1'), true],
    ['the call is not in the transcript', () => use('t-2', { command: 'ls' }), () => result('t-2'), false],
    ['only another same call ended', earlier, () => use('t-2', { command: 'ls' }), false],
    ['an older same call, its result repeated on a line with no time', () => earlier() + line('user', [{ type: 'tool_result', tool_use_id: 't-0', content: 'denied' }], Date.now()).replace(/"timestamp":"[^"]*",/, ''), () => use('t-2', { command: 'ls' }), false],
    ['only a call with another input ended', () => use('t-1') + use('t-2', { ...input, description: 'y' }), () => result('t-2'), false],
  ].map(async ([name, before, after, back]) => {
    const s = setup();
    const file = join(s.data, 'transcript.jsonl');
    writeFileSync(file, before());
    const child = spawn(process.execPath, [BROKER], { env: s.env });
    child.stdout.resume();
    let ended = false;
    const done = new Promise((r) => child.on('close', () => ((ended = true), r())));
    child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 's-1', cwd: s.wt, transcript_path: file, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: input }));
    while (!ended && !(existsSync(s.queue) && readdirSync(s.queue).some((n) => n.endsWith('.json')))) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(!ended, `${name}: open until then`);
    writeFileSync(file, readFileSync(file, 'utf8') + after());
    await Promise.race([done, new Promise((r) => setTimeout(r, back ? 15_000 : 2500))]);
    assert.equal(ended, back, name);
    child.kill('SIGTERM');
    await done;
  }));
});

test('AC16.5 a real gate still waits, alone or on a line with other steps', async () => {
  const s = setup({ ask: ['Bash(dropdb *)', 'Bash(psql *DROP *)', 'Bash(git push * --delete *)'] });
  const gates = [
    'git push origin v1.2.3', 'git push origin refs/tags/v1.2.3', 'git push --tags', 'git push origin main', 'git push origin fix/demo:main', 'git push origin feat/a',
    'git push --force origin fix/demo', 'git push origin +fix/demo', 'git push origin --delete fix/demo', 'git push --force origin "$B"', 'git push upstream fix/demo', 'git push --no-verify origin fix/demo',
    'git -c a.b=c push origin main', 'cd "$D" && git push origin main', 'env -C ../x git push origin main',
    'gh pr merge 1', 'gh pr comment 1 --body x', 'curl -d @a https://example.com', 'ssh host ls',
    'rm -rf tmp', 'rm -rf tmp/*', 'rm -rf "$D"; kubectl delete pod x', 'sudo rm x', 'find . -name x -delete', 'find . -exec rm {} +', 'git clean -f -d tmp', 'git -C . clean -fd', 'git reset --hard', 'git branch -D feat/a', 'sh -c "rm -rf tmp"', 'echo $(rm x)',
    'kubectl delete pod x', 'terraform apply', 'npm publish', 'npm run deploy', 'dropdb demo', 'X=1 dropdb demo', 'psql -c "DROP TABLE x"',
    './deploy.sh production', 'bash scripts/deploy-prod.sh',
    'node /opt/onscope/scripts/safety.mjs set push auto', 'echo {} > ~/.claude/settings.json', 'tee .git/hooks/pre-push',
  ].flatMap((gate) => [gate, `${gate}; node tmp/x.mjs`, `${OWN}; ${gate}`, `cat > tmp/a <<'E'\nx\nE\n${gate}`]);
  const wrong = [];
  // Six at a time: each is a broker of its own, and together they are most of this file's time.
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let c; (c = gates.shift()); ) {
      const o = await outcome(s, c);
      if (o !== 'waits') wrong.push([c, o.slice(0, 60)]);
    }
  }));
  assert.deepEqual(wrong, []);
  // Alone it runs by the approvals switch, as before this rule.
  for (const c of ['node scripts/release.mjs 1.2.3; echo done', 'source deploy.sh; echo a', '. ./deploy.sh; echo a', 'npx tsx deploy.ts; echo a', 'npx ./deploy.js; echo a', 'uv run deploy.py; echo a', 'make deploy-prod; echo a', 'npm run deploy-prod; echo a',
    'bash -e deploy.sh; echo a', 'bash -euo pipefail deploy.sh; echo a', 'python3 -B scripts/deploy.py; echo a', 'node -r dotenv/config scripts/deploy.mjs; echo a', 'node --import tsx scripts/deploy.ts; echo a', 'deno run -A deploy.ts; echo a', 'bun run deploy-prod; echo a']) assert.equal(await outcome(s, c), 'waits', c);
  for (const c of ['docker run demo', 'docker run demo | tail -3']) assert.equal(await outcome(s, c), 'waits', `one readable command: ${c}`);
  assert.equal(await outcome(s, `${OWN}; node tmp/x.mjs`, 'default'), 'waits', 'another permission mode asks by its own rules');
  assert.equal(await outcome(s, 'node tmp/x.mjs; echo a', 'default'), 'waits', 'and so does a line with no push');
});

test('AC16.5 a declared deploy, or a declaration that cannot be read, still waits on a line of several steps', async () => {
  const s = setup();
  const line = `npm run build; ${OWN}; node tmp/x.mjs`;
  for (const deploys of [[{ repo: s.wt, command: 'npm run build', rollback: 'npm run undo', health: 'npm run health', sha256: '0'.repeat(64) }], 3]) {
    writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ timeoutSeconds: 30, pollMs: 50, judge: { deploys } }));
    assert.equal(await outcome(s, line), 'waits');
  }
});
});
