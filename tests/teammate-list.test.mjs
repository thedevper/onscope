// #1323: PRs that wait on a teammate's merge (worker.mjs --teammate, --teammates; lib/teammate.mjs).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { teammateView } from '../skills/master/scripts/lib/teammate.mjs';
import { NO_THREAD, run, setup, workers } from './lib/worker-fixture.mjs';
import { ROOT } from './helpers.mjs';

const GH = 'acme/demo-api';
const DAY = 86_400_000;

test('the list is oldest first, drops merged and closed PRs, and keeps a row whose read failed', () => {
  const now = Date.parse('2026-12-24T00:00:00Z');
  const row = (worker, pr, days) => ({ worker, pr, repo: 'demo-api', github: GH, base: 'main', title: `t${pr}`, opened: new Date(now - days * DAY).toISOString() });
  const answers = {
    1: { state: 'open', mergeable: false, base: { ref: 'main' } },
    2: { state: 'closed', merged: true, base: { ref: 'main' } },
    3: { state: 'closed', merged: false, base: { ref: 'main' } },
    4: { state: 'open', mergeable: null, base: { ref: 'main' } },
  };
  const read = (r) => {
    if (!answers[r.pr]) throw new Error('GitHub could not be read (403)');
    return answers[r.pr];
  };
  const { lines, gone } = teammateView([row('new', 4, 1), row('down', 5, 3), row('old', 1, 9), row('done', 2, 5), row('shut', 3, 4)], { read, start: (r) => `START ${r.worker}`, now });
  assert.deepEqual(lines.map((l) => l.split(' ')[0]), ['old', 'done', 'shut', 'down', 'new']);
  assert.match(lines[0], /open 9 days \| CONFLICTS with main\n.*START old/);
  assert.match(lines[1], /merged on GitHub: off the list now/);
  assert.match(lines[2], /closed on GitHub: off the list now/);
  assert.match(lines[3], /t5 \| open 3 days \| READ FAILED, kept on the list: GitHub could not be read \(403\)\n.*START down/);
  assert.match(lines[4], /does not say yet/);
  assert.deepEqual(gone.map((r) => r.pr), [2, 3]);
});

// The refund worker, started by the fixture, on a GitHub origin git reaches through a stand-in ssh (as ship-or-hold.test.mjs).
function world() {
  const s = setup();
  const sh = (args, code = 0) => {
    const r = run(s, args);
    assert.equal(r.code, code, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    return r;
  };
  const git = (dir, ...a) => {
    const r = spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });
    assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  sh(['--repo', s.repo, '--name', 'refund', ...NO_THREAD]);
  const tree = workers(s).find((x) => x.name === 'refund').worktree;
  git(s.repo, 'remote', 'add', 'origin', `git@github.com:${GH}.git`);
  mkdirSync(join(tree, 'api'), { recursive: true });
  writeFileSync(join(tree, 'api', 'refund.ts'), 'export const refund = 1;\n');
  git(tree, 'add', 'api/refund.ts');
  git(tree, 'commit', '-qm', 'refund');
  const head = git(tree, 'rev-parse', 'HEAD');
  const gh = ({ pull = { state: 'open', merged: false, mergeable: true }, draft = false, sha = head, down = false, ref = 'feat/refund', during = '' } = {}) => {
    const pr = { number: 12, title: 'feat: refunds', draft, created_at: new Date(Date.now() - 2 * DAY).toISOString(), head: { ref, sha, repo: { full_name: GH } }, base: { ref: 'main', repo: { full_name: GH } } };
    writeFileSync(join(s.bin, 'gh-pulls.json'), JSON.stringify([[pr]]));
    writeFileSync(join(s.bin, 'gh-one.json'), JSON.stringify({ ...pr, ...pull }));
    writeFileSync(join(s.bin, 'gh'), `#!/bin/sh\n${down ? 'echo "no network" >&2; exit 1\n' : ''}case "$*" in *"acme/other/pulls/12") echo '{"state":"open","mergeable":true,"base":{"ref":"main"},"head":{"sha":"x"}}';; *"/pulls?state=open"*) cat "${join(s.bin, 'gh-pulls.json')}";; *"/pulls/12") ${during}cat "${join(s.bin, 'gh-one.json')}";; *) echo "unexpected: $*" >&2; exit 1;; esac\n`);
    chmodSync(join(s.bin, 'gh'), 0o755);
  };
  const file = join(s.cfg, 'onscope', 'teammate.json');
  return { s, sh, gh, tree, file, git, rows: () => JSON.parse(readFileSync(file, 'utf8')).rows };
}

test('--teammate parks a finished PR and ends its worker; --teammates lists it until it is merged', () => {
  const t = world();
  for (const [bad, why] of [[{ draft: true }, /is a draft/], [{ sha: 'f'.repeat(40) }, /not at the head/], [{ down: true }, /GitHub could not be read/]]) {
    t.gh(bad);
    assert.match(t.sh(['--teammate', 'refund'], 1).stderr, why);
  }
  assert.equal(existsSync(t.file), false, 'a refusal writes nothing');
  assert.match(t.sh(['--teammate', 'refund', '--ready'], 1).stderr, /run of its own/);

  t.gh();
  assert.match(t.sh(['--teammate', 'refund']).stdout, /PR #12 waits on a teammate/);
  assert.equal(workers(t.s).some((w) => w.name === 'refund'), false);
  assert.equal(existsSync(t.tree), true, 'the worktree stays');
  assert.equal(t.git(t.s.repo, 'branch', '--list', 'feat/refund').length > 0, true, 'the branch stays');
  assert.deepEqual(t.rows().map((r) => [r.worker, r.pr, r.branch]), [['refund', 12, 'feat/refund']]);

  t.gh({ pull: { state: 'open', mergeable: false } });
  const out = t.sh(['--teammates']).stdout;
  assert.match(out, /refund PR #12 https:\/\/github\.com\/acme\/demo-api\/pull\/12 \|.*feat: refunds \| open 2 days \| CONFLICTS with main/);
  assert.match(out, /when the teammate is ready: start it again: node .*--name=refund.*feat\/refund/);

  t.gh({ down: true });
  assert.match(t.sh(['--teammates']).stdout, /READ FAILED, kept on the list/);
  assert.equal(t.rows().length, 1);

  t.gh({ pull: { state: 'closed', merged: true } });
  assert.match(t.sh(['--teammates']).stdout, /merged on GitHub: off the list now/);
  assert.deepEqual(t.rows(), []);
  assert.match(t.sh(['--teammates']).stdout, /nothing waits on a teammate/);
});

test('a list file that cannot be read is an error, never an empty list', () => {
  const s = setup();
  mkdirSync(join(s.cfg, 'onscope'), { recursive: true });
  writeFileSync(join(s.cfg, 'onscope', 'teammate.json'), '{');
  const r = run(s, ['--teammates']);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /could not be read as the teammate list/);
  assert.doesNotMatch(r.stdout, /nothing waits/);
});

test('the start line takes the PR in from the base GitHub names now', () => {
  const t = world();
  t.gh();
  t.sh(['--teammate', 'refund']);
  t.gh({ pull: { state: 'open', mergeable: false, base: { ref: 'release/2', repo: { full_name: GH } } } });
  const out = t.sh(['--teammates']).stdout;
  assert.match(out, /CONFLICTS with release\/2/);
  assert.match(out, /Take origin\/release\/2 into it/);
  assert.doesNotMatch(out, /Take origin\/main/);
});

test('--teammate refuses an open question, a held task, unsaved work, a busy session and a branch no start reopens', () => {
  const refused = (prepare, why) => {
    const t = world();
    t.gh();
    prepare(t);
    const r = run(t.s, ['--teammate', 'refund']);
    assert.match(r.stderr, why, `${why}: exit ${r.code}, ${r.stdout}`);
    assert.equal(existsSync(t.file), false);
  };
  refused((t) => t.sh(['--ask', 'refund', 'which colour?', 'red', 'blue']), /open question.*which colour/);
  refused((t) => t.sh(['--hold', 'refund']), /held/);
  refused((t) => writeFileSync(join(t.tree, 'notes.txt'), 'x'), /uncommitted or untracked.*notes\.txt/);
  refused((t) => writeFileSync(join(t.tree, 'api', 'refund.ts'), 'changed'), /uncommitted or untracked/);
  refused((t) => t.s.session(process.pid, { sessionId: workers(t.s)[0].session, kind: 'bg', name: 'refund', cwd: t.tree, status: 'busy' }), /mid-command/);
  refused((t) => {
    t.git(t.tree, 'switch', '-qc', 'scratch');
    t.gh({ ref: 'scratch' });
  }, /no <type>/);
});

test('a row is taken off only as it was read: a newer park and the same number in another repo stay', () => {
  const t = world();
  t.gh();
  t.sh(['--teammate', 'refund']);
  const [mine] = t.rows();
  const other = { ...mine, worker: 'other', github: 'acme/other' };
  writeFileSync(t.file, JSON.stringify({ version: 1, rows: [mine, other] }));
  // Parked again while its PR was being read: the row on disk is newer than the one the read was for.
  const newer = JSON.stringify({ version: 1, rows: [{ ...mine, at: '2030-01-01T00:00:00.000Z' }, other] });
  t.gh({ pull: { state: 'closed', merged: true }, during: `printf '%s' '${newer.replace(/'/g, `'\\''`)}' > "${t.file}"; ` });
  t.sh(['--teammates']);
  assert.deepEqual(t.rows().map((r) => r.github).sort(), ['acme/demo-api', 'acme/other']);
});

test('a shared code file is told by function, a list file by entry; the master rule allows both', () => {
  const brief = (shares) => {
    const s = setup();
    const r = run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD, '--shares', shares, '--dry-run']);
    assert.equal(r.code, 0, r.stderr);
    return /^\*\*Files you share:\*\* .*$/m.exec(JSON.parse(r.stdout).brief)[0];
  };
  assert.match(brief('api/refund.ts'), /only the functions your brief names.*take theirs/);
  assert.match(brief('messages/*.json CHANGELOG.md'), /keep both sides' entries\.$/);
  assert.match(readFileSync(join(ROOT, 'rules', 'master.md'), 'utf8'), /different functions of one file/);
});

test('#1201: a worker of the same name on another branch is not told to take the base in for this PR', () => {
  const t = world();
  t.gh();
  t.sh(['--teammate', 'refund']);
  t.sh(['--repo', t.s.repo, '--name', 'refund', '--type', 'fix', ...NO_THREAD]);
  // A kept worktree opens on the branch it was left on: the new task's own branch is made in it.
  t.git(t.tree, 'switch', '-qc', 'fix/refund');
  const other = t.sh(['--teammates']).stdout;
  assert.doesNotMatch(other, /--wake it/);
  assert.match(other, /refund runs on another branch \(fix\/refund\): once it has ended, start it again: node .*--name=refund/);
  // --ship says the same of a held PR.
  const at = new Date(Date.now() - 60_000).toISOString();
  const [parked] = t.rows();
  writeFileSync(join(t.s.data, 'ready.json'), JSON.stringify({ version: 1, written: at, tasks: [{ id: 's-1', at, heldAt: at, line: '', repoPath: t.s.repo, github: GH, names: ['refund'], branches: ['feat/refund'], prs: [12], own: ['feat/refund'], ready: { ...parked, at, head: 'a'.repeat(40) } }] }));
  mkdirSync(join(t.s.cfg, 'projects', '-desk'), { recursive: true });
  const order = () => writeFileSync(join(t.s.cfg, 'projects', '-desk', 'master-sid.jsonl'), `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'ship refund' }, origin: { kind: 'human' }, promptSource: 'typed', timestamp: new Date().toISOString() })}\n`);
  order();
  assert.match(t.sh(['--ship']).stdout, /branch feat\/refund: refund runs on another branch \(fix\/refund\): once it has ended, start it again: node /);
  // On the PR's own branch it is that worker.
  t.git(t.tree, 'switch', '-q', 'feat/refund');
  assert.match(t.sh(['--teammates']).stdout, /refund runs: --wake it to take origin\/main in/);
  order();
  assert.match(t.sh(['--ship']).stdout, /branch feat\/refund: it runs: --wake it to take origin\/main in/);
});

test('#1201: a command of the master with no recorded session names itself in the refusal', () => {
  const s = setup({ master: false });
  for (const args of [['--ship'], ['--rule-set', s.repo, '{}']]) {
    const r = run(s, args);
    assert.equal(r.code, 1, r.stdout);
    assert.match(r.stderr, new RegExp(`then run this again for ${args[0]}`));
  }
});
