import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { ROOT, tempDir } from './helpers.mjs';
import * as fx from './lib/worker-fixture.mjs';
import { namedRoleSkills } from '../skills/master/scripts/lib/role.mjs';

const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
const gitIn = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd, encoding: 'utf8' });

// A registered, trusted repo with an origin, and an open session of the owner's in it to adopt: enough for --dry-run.
function setup() {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'example-app');
  const origin = join(home, 'origin.git');
  for (const d of [data, repo, join(cfg, 'sessions')]) mkdirSync(d, { recursive: true });
  gitIn(home, 'init', '-q', '--bare', '-b', 'main', origin);
  gitIn(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  gitIn(repo, 'add', 'README.md');
  gitIn(repo, 'commit', '-qm', 'init');
  gitIn(repo, 'remote', 'add', 'origin', origin);
  gitIn(repo, 'push', '-q', 'origin', 'main');
  const real = realpathSync(repo);
  writeFileSync(join(cfg, '.claude.json'), JSON.stringify({ projects: { [real]: { hasTrustDialogAccepted: true } } }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [real] }));
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: 'master-sid', at: '2026-11-08T00:00:00.000Z' }));
  writeFileSync(join(cfg, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, kind: 'interactive', startedAt: Date.now(), sessionId: 'abab1212-0000-4000-8000-owner', cwd: real, name: 'mbp-own', status: 'idle' }));
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: home };
  return { repo: real, env, cwd: home };
}
const BASE = ['--domain', 'shop-demo', '--destination', 'a customer can request a refund', '--owns', 'api/refunds/**', '--master', 'master-sid', '--dry-run'];
const briefOf = (s, args) => {
  // A start picks its model (#1167); an adopted session runs its own.
  const res = spawnSync(process.execPath, [WORKER, ...args, ...BASE, ...(args.includes('--repo') ? ['--model', 'sonnet'] : [])], { env: s.env, cwd: s.cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout).brief;
};

// #544, #547: Claude Code's worktree guard refuses a worktree worker git aimed at the main clone, a heredoc with a
// quote inside {…} and a compound line naming bind. An adopted worker enters its worktree (EnterWorktree), so its brief
// says how to do the same work from there; a started one runs in its worktree with no guard, so its brief keeps it out
// of the main clone instead (owner 2026-11-27).
test('an adopted worker\'s brief says what the worktree guard refuses; a started one\'s keeps it out of the main clone', () => {
  const s = setup();
  const start = briefOf(s, ['--repo', s.repo, '--name', 'refund', '--thread', 'shop-demo/refund-flow']);
  const adopt = briefOf(s, ['--adopt', 'mbp-own', '--name', 'refund']);
  assert.ok(adopt.includes(`refuses git aimed at the main clone ${s.repo}`));
  assert.match(adopt, /unchecked: the master runs .* in the main clone/);
  assert.match(adopt, /heredoc .* under tmp\/ in your worktree and pass the file/);
  assert.match(adopt, /map\.mjs bind as a plain command on its own\. \S/);
  assert.match(adopt, /git push origin <branch>:<default branch>/);
  assert.ok(start.includes(`The main clone ${s.repo} is the owner's checkout: never edit, commit, stash or switch branches there`));
  assert.doesNotMatch(start, /worktree guard refuses/);
});

// A worker whose files take in a plugin's mods/ or hooks/ folder is told to use the plugin-authoring skill for them;
// others are not, and their brief has no blank line in its place. The briefs are built at once (about 1 s each).
test('a brief names the plugin-authoring skill only when the worker\'s files take in a plugin\'s mods/ or hooks/', async () => {
  const plugin = setup();
  const files = ['.claude-plugin/plugin.json', 'mods/band.tsx', 'plugins/demo/.claude-plugin/plugin.json', 'plugins/demo/hooks/hooks.json', 'plugins/fresh/.claude-plugin/plugin.json', 'src/hooks/useCart.ts'];
  for (const f of files) {
    mkdirSync(join(plugin.repo, f, '..'), { recursive: true });
    writeFileSync(join(plugin.repo, f), '{}\n');
  }
  gitIn(plugin.repo, 'add', '.');
  gitIn(plugin.repo, 'commit', '-qm', 'plugin');
  const plain = setup(); // a repo with no plugin in it
  const brief = async (s, owns, ...more) => {
    const args = [WORKER, '--repo', s.repo, '--name', 'refund', '--thread', 'shop-demo/refund-flow', ...BASE.slice(0, -1), '--model', 'sonnet', '--owns', owns, ...more, '--dry-run'];
    const { stdout } = await promisify(execFile)(process.execPath, args, { env: s.env, cwd: s.cwd, encoding: 'utf8' });
    return JSON.parse(stdout).brief;
  };
  const yes = [['mods/band.tsx'], ['mods/new-theme.tsx'], ['hooks/**'], [`${plugin.repo}/mods/**`], ['plugins/demo/**'], ['**'], ['src/**', '--shares', 'mods/band.tsx'],
    ['plugins/fresh/**'], [`${plugin.repo}/mods/new-theme.tsx`], [`${plugin.repo}/**`]]; // a plugin with no hooks/ yet; absolute names
  const no = [[plugin, 'src/hooks/**'], [plugin, 'src/**'], [plugin, 'docs/hooks.md'], [plain, '**'], [plain, 'hooks/**']];
  const briefs = await Promise.all([...yes.map((a) => brief(plugin, ...a)), ...no.map(([s, ...a]) => brief(s, ...a))]);
  yes.forEach((a, i) => assert.match(briefs[i], /^\*\*Mods and hooks:\*\* .*invoke the `plugin-authoring` skill/m, a.join(' ')));
  no.forEach((a, i) => {
    const b = briefs[yes.length + i];
    assert.doesNotMatch(b, /plugin-authoring/, a[1]);
    assert.match(b, /has the whole rule\.\n\nHow a worker works:/, a[1]);
  });
});

// #821: both brief fills (a started and an adopted worker) name the Checks block step with worker.mjs's own path.
test('the brief tells a started and an adopted worker to paste the block worker.mjs --checks prints', () => {
  const s = setup();
  for (const args of [['--repo', s.repo, '--name', 'refund', '--thread', 'shop-demo/refund-flow'], ['--adopt', 'mbp-own', '--name', 'refund']]) {
    const brief = briefOf(s, args);
    assert.match(brief, /paste the block `node \S+worker\.mjs --checks` prints in the PR body's Checks section, as printed/, args[0]);
  }
});

// #657: a worker may write one skill draft after the merge, and says so in its last report.
test('the brief lets a worker write one skill draft after the merge and before --end', () => {
  const s = setup();
  for (const args of [['--repo', s.repo, '--name', 'refund', '--thread', 'shop-demo/refund-flow'], ['--adopt', 'mbp-own', '--name', 'refund']]) {
    assert.match(briefOf(s, args), /\*\*Skill draft \(#657\), optional:\*\* after the merge and before `--end`.*not a one-off fix.*skill-drafts\.mjs write.*says so in its last report/, args[0]);
  }
});

test('worker.mjs --checks takes nothing else, and outside a git worktree says why', () => {
  const s = setup();
  for (const extra of [['--name', 'x'], ['word']]) {
    const res = spawnSync(process.execPath, [WORKER, '--checks', ...extra], { env: s.env, cwd: s.repo, encoding: 'utf8' });
    assert.notEqual(res.status, 0, extra.join(' '));
    assert.match(res.stderr, /--checks takes nothing else/, extra.join(' '));
  }
  const res = spawnSync(process.execPath, [WORKER, '--checks'], { env: s.env, cwd: s.cwd, encoding: 'utf8' });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /--checks reads the git worktree it runs in/);
});

// #933: a worker whose role the repo fits (no --role) gets the role's done-check line, as a --role worker does; the
// start line tells the master so. #934: onscope:git is named in the Skills line of a --type release worker only, at its
// start and at a rebrief.
test('a fitted role brings its done-check into the brief; only a release worker is told to invoke onscope:git', () => {
  const s = fx.setup();
  fx.roles(s, 'dev');
  writeFileSync(join(s.repo, 'package.json'), JSON.stringify({ dependencies: { next: '16.0.0', 'react-dom': '19.2.0' } }));
  const fitted = fx.briefOf(s, 'web-fit');
  assert.match(fitted, /^\*\*Role that fits this repo:\*\* .*surface in play: web.*`dev:dev`.*\n\*\*Role done-check \(dev\):\*\* `node .*scripts\/check\.mjs`, on the PR head\..* It is part of done/m);
  const skillsLine = (b) => b.split('\n').find((l) => l.startsWith('**Skills to load first:**'));
  assert.doesNotMatch(fitted, /onscope:git/);
  assert.doesNotMatch(JSON.parse(fx.start(s, 'plain', ['--type', 'fix', '--dry-run']).stdout).brief, /onscope:git/);
  assert.equal(fx.start(s, 'cut', ['--type', 'release']).code, 0);
  const brief = (n) => readFileSync(join(s.data, 'briefs', `${n}.md`), 'utf8');
  assert.match(skillsLine(brief('cut')), /This is a release worker: besides any role skill above, \*\*Before your first edit,\*\* invoke the skill `onscope:git` with the Skill tool/);
  // --go reads it back with the role skills, so a release worker that skips it is reported (#919).
  assert.deepEqual(namedRoleSkills(brief('cut')), ['dev:dev', 'onscope:git']);
  assert.deepEqual(namedRoleSkills(fitted), ['dev:dev']);
  // A rebrief reads the branch from the old brief: the release worker keeps the line, a feat one does not get it.
  assert.equal(fx.start(s, 'feat-one', ['--thread', 'shop-demo/feat-one']).code, 0);
  for (const n of ['cut', 'feat-one']) assert.equal(fx.run(s, ['--rebrief', n]).code, 0, n);
  assert.match(skillsLine(brief('cut')), /invoke the skill `onscope:git`/);
  assert.doesNotMatch(brief('feat-one'), /onscope:git/);
  assert.match(brief('feat-one'), /^\*\*Role done-check \(dev\):\*\*/m, 'a rebrief keeps the fitted done-check');
});

// #1033 (#1036 item 5): the skill-draft line names the plugin's own skill-drafts.mjs and its usage doc by full path,
// at a start and a rebrief, so the worker can run it from its own repo.
test('the skill-draft line names skill-drafts.mjs and docs/skill-drafts.md by their full paths at a start and a rebrief', () => {
  const s = fx.setup();
  const line = /^- \*\*Skill draft \(#657\), optional:\*\* .*with `node (\/\S+\/scripts\/skill-drafts\.mjs) write …` \(usage: (\/\S+\/docs\/skill-drafts\.md)\)/m;
  const started = line.exec(fx.briefOf(s, 'drafts-a'));
  assert.ok(started, 'the line names both paths');
  assert.ok(existsSync(started[1]) && existsSync(started[2]), `${started[1]} and ${started[2]} exist`);
  assert.equal(fx.start(s, 'drafts-b', ['--thread', 'shop-demo/drafts-b']).code, 0);
  assert.equal(fx.run(s, ['--rebrief', 'drafts-b']).code, 0);
  assert.deepEqual(line.exec(readFileSync(join(s.data, 'briefs', 'drafts-b.md'), 'utf8'))?.slice(1), started.slice(1));
});

// #978 (#964): the brief's {{context}} is filled at a start and a rebrief (a dropped fill ships an empty
// command), and `--context <session>` prints what the session's last call carried, or refuses.
test('--context: the brief names the command at a start and a rebrief; the command prints the context or refuses', () => {
  const s = fx.setup();
  const line = /read it at each thread call, in the same Bash call: `node \S*worker\.mjs --context "\$\{CLAUDE_CODE_SESSION_ID\}"`\./;
  const started = fx.briefOf(s, 'ctx-a');
  assert.match(started, line);
  assert.doesNotMatch(started, /\{\{/);
  assert.equal(fx.start(s, 'ctx-b', ['--thread', 'shop-demo/ctx-b']).code, 0);
  assert.equal(fx.run(s, ['--rebrief', 'ctx-b']).code, 0);
  const rebriefed = readFileSync(join(s.data, 'briefs', 'ctx-b.md'), 'utf8');
  assert.match(rebriefed, line);
  assert.doesNotMatch(rebriefed, /\{\{/);

  const sid = 'abcd1234-0000-4000-8000-000000000001';
  const dir = join(s.cfg ?? join(s.data, '..'), 'projects', '-example-app');
  mkdirSync(dir, { recursive: true });
  const usage = (input, write, read) => JSON.stringify({ message: { model: 'm', usage: { input_tokens: input, cache_creation_input_tokens: write, cache_read_input_tokens: read, output_tokens: 9 } } });
  writeFileSync(join(dir, `${sid}.jsonl`), `${usage(1, 2, 3)}\n${usage(10, 200, 3000)}\n{"torn":`);
  const ok = fx.run(s, ['--context', sid]);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(ok.stdout.trim(), 'context 3210', 'the last usage line, torn tail skipped');
  assert.equal(fx.run(s, ['--context', 'abcd1234-0000-4000-8000-000000000002']).code, 1, 'no transcript is a failure');
  assert.match(fx.run(s, ['--context', 'not a session']).stderr, /--context takes a session id/);
  assert.match(fx.run(s, ['--context', sid, '--model', 'opus']).stderr, /--context takes only the session id/);
});

// #1184: a worker piped or joined its push and the push became an owner ask. Every place the brief tells a worker to
// push says the push is its own Bash call: no pipe (but `| tail -N`), no redirect into another command, no joined step.
test('#1184: the generated brief says each push, its --force-with-lease push included, is its own Bash call', () => {
  const s = fx.setup();
  const brief = fx.briefOf(s, 'push-a');
  const lines = brief.split('\n').filter((l) => /push after each commit|When the destination is met|--force-with-lease/.test(l));
  assert.equal(lines.length, 3, 'the three lines that tell a worker to push');
  for (const l of lines) assert.match(l, /its own Bash call.*no (other )?pipe.*redirect.*joined.*owner ask/s, l.slice(0, 120));
});
