// #1364: one merge and deploy rule per project: worker.mjs --rule-set writes it, --rule shows it, --go with no --deploys goes by it,
// on real git. What loosens needs its proof, and a changed trigger file ends the rule.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ruleForGo } from '../skills/master/scripts/lib/project-rule.mjs';
import { AS_WORKER, gitIn, inboxRows, listAgents, realTree, run, setup, start } from './lib/worker-fixture.mjs';

const CI = '.github/workflows/test.yml';
const NO = { merge: "the repo's own rule: squash merge", by: 'worker', deploys: 'no', read: `${CI} only runs tests; no host is connected`, done: 'hold' };
const YES = { ...NO, deploys: 'yes', read: 'the host builds main on push', done: 'ask' };

// A worker with a reviewed, pushed head on a repo whose main holds one CI workflow.
function world() {
  const s = setup();
  const commit = (dir, file, text) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    if (text === null) gitIn(dir, 'rm', '-q', file);
    else if (typeof text === 'object') symlinkSync(text.link, join(dir, file));
    else writeFileSync(join(dir, file), text);
    gitIn(dir, 'add', '-A', '--', file);
    assert.equal(gitIn(dir, 'commit', '-qm', `change ${file}`).status, 0);
    return gitIn(dir, 'rev-parse', 'HEAD').stdout.trim();
  };
  commit(s.repo, CI, 'on: push\n');
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true });
  listAgents(s, []);
  const t = { s, tree, head: gitIn(tree, 'rev-parse', 'HEAD').stdout.trim(), commit };
  t.set = (rule, env) => run(s, ['--rule-set', s.repo, ...(rule === undefined ? [] : [typeof rule === 'string' ? rule : JSON.stringify(rule)])], env);
  t.ok = (rule) => {
    const r = t.set(rule);
    assert.equal(r.code, 0, r.stderr);
    return r.stdout;
  };
  t.no = (rule, why) => {
    const was = t.stored();
    const r = t.set(rule);
    assert.equal(r.code, 1, r.stdout);
    assert.match(r.stderr, why);
    assert.equal(t.stored(), was, 'nothing was written');
  };
  t.file = join(s.data, 'project-rules.json');
  t.stored = () => (existsSync(t.file) ? readFileSync(t.file, 'utf8') : '');
  t.edit = (over) => writeFileSync(t.file, JSON.stringify({ version: 1, rules: JSON.parse(t.stored()).rules.map((r) => ({ ...r, ...over })) }));
  t.show = (env) => run(s, ['--rule', s.repo], env);
  t.go = (...more) => run(s, ['--go', 'refund', t.head, ...more]);
  t.gos = () => (existsSync(join(s.data, 'approvals.jsonl')) ? readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []).filter((r) => r.kind === 'go');
  // The go is refused as with no rule: the master says --deploys itself.
  t.asBefore = (note) => {
    const n = t.gos().length;
    const r = t.go();
    assert.equal(r.code, 1, r.stdout);
    assert.match(r.stderr, note);
    assert.match(r.stderr, /say whether merging refund's PR deploys/);
    assert.equal(t.gos().length, n);
  };
  t.push = (file, text) => {
    commit(s.repo, file, text);
    assert.equal(gitIn(s.repo, 'push', '-q', 'origin', 'HEAD:main').status, 0);
  };
  t.byDefault = () => t.ok({ ...NO, done: 'merge' });
  return t;
}

test('a go with no --deploys goes by a fresh rule: recorded as no, with the rule named, and the go line sent', () => {
  const t = world();
  t.byDefault();
  assert.match(t.show().stdout, /fresh\n {2}merge: the repo's own rule: squash merge, by the worker\n {2}a merge deploys: no\. .*\n {2}trigger files: \.github\/workflows\/test\.yml\n {2}a finished PR: merge/);
  const r = t.go();
  assert.ok([0, 3].includes(r.code), r.stderr);
  assert.match(r.stdout, /^by the project's rule of \S+: --deploys no, merge by the repo's own rule: squash merge\ngo recorded for refund/);
  const [go] = t.gos();
  assert.equal(go.deploys, 'no');
  assert.equal(go.rule, JSON.parse(t.stored()).rules[0].at);
  assert.match(inboxRows(t.s, 'refund').at(-1).text, /Merge by the repo's own rule: squash merge;/);
  // The master's own words win over the rule's.
  assert.match(t.go('--send', 'rebase').stdout, /merge by rebase\n/);
  assert.equal(t.go('--deploys', 'no').code, 0);
  assert.equal(t.gos().at(-1).rule, undefined);
});

test('with no rule a go is as before, and says what to record', () => {
  const t = world();
  t.asBefore(/no merge and deploy rule is recorded .*--rule-set/);
  const r = t.go('--deploys', 'no');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /--rule-set/);
  assert.match(t.show().stdout, /^no merge and deploy rule/);
});

test('a trigger file added, changed or removed on main ends the rule', () => {
  for (const [file, text, how] of [['.github/workflows/deploy.yml', 'on: push\n', 'added'], [CI, 'on: push # deploy\n', 'changed'], [CI, null, 'removed'], ['vercel.json', '{}\n', 'added']]) {
    const t = world();
    t.byDefault();
    t.push('src/page.ts', 'export {};\n');
    assert.match(t.show().stdout, /: fresh\n/, 'other files say nothing');
    t.push(file, text);
    assert.match(t.show().stdout, /: STALE, /, `${file} ${how}`);
    t.asBefore(new RegExp(`is stale and not used: trigger files differ on origin/main: "${file.replaceAll('.', '\\.')}" ${how}`));
  }
});

test('a trigger file in the PR itself, or one of the rule\'s own files, ends it too', () => {
  const t = world();
  t.push('tools/up.py', 'print(1)\n');
  t.ok({ ...NO, done: 'merge', files: ['tools/**'], read: `${NO.read}; tools/up.py is run by hand` });
  gitIn(t.tree, 'fetch', '-q', 'origin');
  assert.equal(gitIn(t.tree, 'rebase', '-q', 'origin/main').status, 0);
  t.head = t.commit(t.tree, 'src/a.ts', 'export {};\n');
  assert.ok([0, 3].includes(t.go().code));
  t.head = t.commit(t.tree, 'tools/up.py', 'print(2)\n');
  t.asBefore(/trigger files differ in this PR: "tools\/up\.py" changed/);
});

test('an origin that cannot be fetched makes no rule fresh', () => {
  const t = world();
  t.byDefault();
  gitIn(t.s.repo, 'remote', 'set-url', 'origin', join(t.s.home, 'gone.git'));
  assert.match(t.show().stdout, /STALE, .*origin could not be fetched/);
  assert.equal(t.go().code, 1);
  t.no(NO, /could not be fetched/);
});

test('deploys: no needs the read of every trigger file, each by its whole path, and none it cannot read', () => {
  const t = world();
  assert.match(t.ok(undefined), /^trigger files on origin\/main of .*: \.github\/workflows\/test\.yml\n[\s\S]*Nothing was changed/);
  assert.equal(t.stored(), '');
  t.no({ ...NO, read: 'I think nothing deploys' }, /read does not name \.github\/workflows\/test\.yml/);
  t.no({ ...NO, read: `old/${CI} runs tests` }, /does not name/);
  t.no({ ...NO, read: `${CI}.bak runs tests` }, /does not name/);
  t.ok({ ...NO, read: `Read ${CI}. It runs tests.` });
  t.push('deploy/live.yml', { link: '../elsewhere.yml' });
  t.no({ ...NO, read: `${CI} and deploy/live.yml deploy nothing` }, /cannot rest on .*deploy\/live\.yml is a link/);
  t.ok({ ...NO, deploys: 'unknown' });
});

test('a PR the owner holds, or a ship question not answered yet, wins over a go by the rule', () => {
  for (const args of [['--hold', 'refund'], ['--ship-ask', 'refund', 'a customer can ask for a refund']]) {
    const t = world();
    t.byDefault();
    const r = run(t.s, args);
    assert.equal(r.code, 0, r.stderr);
    const go = t.go();
    assert.equal(go.code, 1, go.stdout);
    assert.match(go.stdout, /--deploys no, merge by/, 'the rule was applied');
    assert.match(go.stderr, /no go: refund holds for the owner's word/);
    assert.equal(t.gos().length, 0);
  }
});

test('a deploy folder that is itself a link or a submodule is a trigger file nobody can read', () => {
  const t = world();
  t.push('infra', { link: '../elsewhere' });
  t.no({ ...NO, read: `${CI} and infra deploy nothing` }, /cannot rest on .*infra is a link/);
  t.push('infra', null);
  t.byDefault();
  const pointer = (id) => {
    assert.equal(gitIn(t.s.repo, 'update-index', '--add', '--cacheinfo', `160000,${id},k8s`).status, 0);
    assert.equal(gitIn(t.s.repo, 'commit', '-qm', 'k8s').status, 0);
    assert.equal(gitIn(t.s.repo, 'push', '-q', 'origin', 'HEAD:main').status, 0);
  };
  pointer('1'.repeat(40));
  assert.match(t.show().stdout, /STALE, .*"k8s" added/);
  t.no({ ...NO, read: `${CI} and k8s deploy nothing` }, /k8s is a submodule/);
  t.ok(YES);
  pointer('2'.repeat(40));
  assert.match(t.show().stdout, /STALE, .*"k8s" changed/);
});

test('files that match nothing on the default branch are refused: they would watch nothing', () => {
  const t = world();
  t.push('tools/up.sh', 'echo\n');
  for (const g of ['tools', 'tools/', './tools/**', 'no/such/**']) t.no({ ...NO, files: ['tools/**', g] }, new RegExp(`matches no file on origin/main.*: ${g.replace(/[.*]/g, '\\$&')}\\.`));
  t.ok({ ...NO, files: ['tools/**'], read: `${NO.read}; tools/up.sh is run by hand` });
  t.push('tools/up.sh', 'deploy\n');
  assert.match(t.show().stdout, /STALE, .*"tools\/up\.sh" changed/);
});

test('a default branch that is not known, or is another one now, makes no rule', () => {
  const t = world();
  t.byDefault();
  const bare = gitIn(t.s.repo, 'remote', 'get-url', 'origin').stdout.trim();
  gitIn(bare, 'branch', 'trunk', 'main');
  gitIn(bare, 'symbolic-ref', 'HEAD', 'refs/heads/trunk');
  gitIn(t.s.repo, 'config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main');
  gitIn(t.s.repo, 'symbolic-ref', '-d', 'refs/remotes/origin/HEAD');
  assert.match(t.show().stdout, /STALE, .*the default branch is not known/);
  t.no(NO, /the default branch is not known/);
  gitIn(t.s.repo, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
  assert.match(t.show().stdout, /STALE, .*it is for merges into main, and the default branch is origin\/trunk/);
});

test('a PR into another branch than the rule\'s does not go by it', () => {
  const t = world();
  t.byDefault();
  const rule = (into, said) => ruleForGo({ D: t.s.data, w: { name: 'refund', repoPath: JSON.parse(t.stored()).rules[0].repoPath, worktree: t.tree }, said, target: () => ({ into, head: t.head }), command: 'w' });
  assert.equal(rule('main').deploys, 'no');
  const other = rule('release');
  assert.equal(other.deploys, undefined);
  assert.match(other.note, /is for merges into main, not release/);
});

test('a stored done: judged gives no go by itself, and its read that a merge deploys still holds', () => {
  const t = world();
  t.ok(YES);
  t.edit({ done: 'judged' });
  const r = t.go();
  assert.equal(r.code, 1);
  assert.match(r.stderr, /leaves the go to the approvals judge, which is taken out: give --deploys <id> or --deploys ship .* done: ask/);
  assert.match(t.go('--deploys', 'no').stderr, /says a merge into main deploys/);
  assert.equal(t.gos().length, 0);
});

test('--seen goes with a rule that asks, and is refused by name with any other', () => {
  const t = world();
  t.ok(YES);
  assert.match(t.go('--seen', 'the mail text is inside it').stderr, /the owner was never asked whether it ships/);
  t.byDefault();
  assert.match(t.go('--seen', 'x').stderr, /--seen goes only with .* makes this one --deploys no/);
  assert.match(t.go('--deploys', 'no', '--seen', 'x').stderr, /--seen goes only with --go/);
  assert.equal(t.gos().length, 0);
});

test('a field that does not fit is refused: no merge by default where it deploys, or nobody can tell', () => {
  const t = world();
  for (const [rule, why] of [
    [{ ...YES, done: 'merge' }, /done: ask or hold/],
    [{ ...NO, deploys: 'unknown', done: 'merge' }, /done: hold/],
    [{ ...NO, done: 'ask' }, /done: merge or hold/],
    [{ ...NO, by: 'teammate', done: 'merge' }, /done: hold, where a teammate merges/],
    [{ ...NO, deploys: 'maybe' }, /yes, no or unknown/],
    [{ ...NO, merge: 'a\nb' }, /needs merge/],
    [{ ...NO, merge: '<RULE>' }, /needs merge/],
    [{ ...NO, read: '' }, /needs read/],
    [{ ...NO, files: ['a b'] }, /files must be/],
    [{ ...NO, approval: 'a-00000000' }, /a key it does not know \(approval\)/],
    [{ ...YES, done: 'judged' }, /done: ask or hold/],
    ['{', /is no JSON/],
    ['[]', /must be an object/],
  ]) t.no(rule, why);
});

test('ask, hold and a teammate\'s repo give no go by themselves', () => {
  const t = world();
  for (const [rule, why] of [
    [YES, /the owner was never asked whether it ships when done \(--ship-ask\)/],
    [{ ...YES, done: 'hold' }, /is held: .*--hold refund/],
    [{ ...NO, by: 'teammate' }, /a teammate merges here, so no go: once its review has a real run that was done \(the review skill's Hand-over\), report its PR to the owner, then .*--reported refund and .*--end refund/],
  ]) {
    t.ok(rule);
    const r = t.go();
    assert.equal(r.code, 1);
    assert.match(r.stderr, why);
  }
  assert.equal(t.gos().length, 0);
});

test('an explicit --deploys no against a fresh rule that says it deploys is refused; a stale one refuses nothing', () => {
  const t = world();
  t.ok(YES);
  const r = t.go('--deploys', 'no');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /says a merge into main deploys \("the host builds main on push"\)/);
  t.push(CI, 'on: pull_request\n');
  assert.equal(t.go('--deploys', 'no').code, 0);
});

test('only the master sets a rule, and any session reads it', () => {
  const t = world();
  const r = t.set(NO, AS_WORKER);
  assert.equal(r.code, 1);
  assert.equal(t.stored(), '');
  t.ok(NO);
  assert.match(t.show(AS_WORKER).stdout, /^rule of /);
  assert.match(run(t.s, ['--rule-set', t.s.repo, '{}', '--deploys', 'no']).stderr, /on a run of its own|goes only with --go/);
});

test('a row edited by hand to loosen, or a damaged file, is not used and not written over', () => {
  const t = world();
  t.ok(NO);
  const good = t.stored();
  for (const over of [{ deploys: 'yes', done: 'merge' }, { deploys: 'unknown', done: 'merge' }, { triggers: undefined }, { triggers: JSON.parse(good).rules[0].triggers.map((x) => ({ ...x, unread: 'a link' })) }]) {
    t.edit(over);
    t.asBefore(/does not hold/);
    writeFileSync(t.file, good);
  }
  writeFileSync(t.file, '{');
  t.asBefore(/not valid JSON/);
  t.no(NO, /not valid JSON/);
});

// #1443: a rule may name the folders that deploy: a PR with no file in them goes as deploys: no.
const PATHS = { ...YES, deployPaths: ['services/api/**', 'services/jobs/**'] };
// The rule set on a main that has both folders, and the worker's branch on it with the PR's changes: [file, text or null].
function pathWorld(rule = PATHS) {
  const t = world();
  for (const f of ['services/api/a.ts', 'services/jobs/j.ts', 'docs/a.md']) t.push(f, `${f}\n`.repeat(20));
  t.ok(rule);
  gitIn(t.tree, 'fetch', '-q', 'origin');
  assert.equal(gitIn(t.tree, 'rebase', '-q', 'origin/main').status, 0);
  t.pr = (...changes) => {
    for (const [file, text] of changes) t.head = t.commit(t.tree, file, text);
    assert.equal(gitIn(t.tree, 'push', '-q', '-f', 'origin', 'HEAD').status, 0);
    t.head = gitIn(t.tree, 'rev-parse', 'HEAD').stdout.trim();
    return t;
  };
  return t;
}

test('#1443: a PR with no file in the deployPaths goes as deploys: no, said or by the rule', () => {
  const t = pathWorld().pr(['scripts/readme.md', 'x\n']);
  assert.match(t.show().stdout, /a merge deploys: yes, only when it changes a file in services\/api\/\*\*, services\/jobs\/\*\*\. Read:/);
  assert.equal(t.go('--deploys', 'no').code, 0);
  const r = t.go();
  assert.ok([0, 3].includes(r.code), r.stderr);
  assert.match(r.stdout, /^by the project's rule of \S+: --deploys no \(no file of this PR is in its deployPaths\), merge by/);
  assert.deepEqual(t.gos().map((g) => g.deploys), ['no', 'no']);
});

test('#1443: a PR with a file in them is as with no deployPaths: added, deleted, or renamed in or out', () => {
  for (const [name, change] of [
    ['added', (t) => t.pr(['scripts/readme.md', 'x\n'], ['services/api/b.ts', 'x\n'])],
    ['deleted', (t) => t.pr(['services/jobs/j.ts', null])],
    ['letter case', (t) => t.pr(['Services/API/c.ts', 'x\n'])],
    ...[['services/api/a.ts', 'docs/moved.ts'], ['docs/a.md', 'services/api/moved.md']].map(([from, to]) => [`${from} renamed to ${to}`, (t) => {
      assert.equal(gitIn(t.tree, 'mv', from, to).status, 0);
      assert.equal(gitIn(t.tree, 'commit', '-qm', 'move').status, 0);
      return t.pr();
    }]),
  ]) {
    const t = change(pathWorld());
    const no = t.go('--deploys', 'no');
    assert.equal(no.code, 1, name);
    assert.match(no.stderr, /says a merge into main deploys .*this PR changes "services\/(api|jobs)\/[^"]+", inside its deployPaths/i, name);
    assert.match(t.go().stderr, /the owner was never asked whether it ships when done/, name);
    assert.deepEqual(t.gos(), [], name);
  }
});

// The merge follows a file main moved since the branch left it.
test('#1443: a file main moved into the deployPaths counts where the merge changes it; a conflict is as before', () => {
  const t = pathWorld();
  const move = (from, to) => {
    assert.equal(gitIn(t.s.repo, 'mv', from, to).status, 0);
    assert.equal(gitIn(t.s.repo, 'commit', '-qm', 'move').status, 0);
    assert.equal(gitIn(t.s.repo, 'push', '-q', 'origin', 'HEAD:main').status, 0);
  };
  t.pr(['docs/a.md', `${'docs/a.md\n'.repeat(20)}one more\n`]);
  assert.equal(t.go('--deploys', 'no').code, 0, 'before the move');
  move('docs/a.md', 'services/api/a.md');
  gitIn(t.tree, 'config', 'merge.renames', 'false'); // this machine's config changes nothing
  assert.match(t.go('--deploys', 'no').stderr, /this PR changes "services\/api\/a\.md", inside its deployPaths/);
  t.push('services/api/a.md', 'other\n');
  assert.match(t.go('--deploys', 'no').stderr, /could not be compared with its deployPaths \(git could not merge it cleanly/);
  assert.equal(t.gos().length, 1);
});

test('#1443: files that cannot be told, or a changed trigger file, are as before', () => {
  // A head that is the base of the default branch itself changes no file.
  const t = pathWorld();
  const rule = JSON.parse(t.stored()).rules[0];
  const D = t.s.data;
  const w = { name: 'refund', repoPath: rule.repoPath, worktree: t.tree };
  const ask = (head, said) => ruleForGo({ D, w, github: rule.github, said, command: 'w', target: () => ({ into: 'main', head }) });
  const main = gitIn(t.tree, 'rev-parse', 'origin/main').stdout.trim();
  assert.match(ask(main, 'no').why, /files could not be compared with its deployPaths \(it changes no file\)/);
  assert.notEqual(ask(main).deploys, 'no');
  // No common commit: git makes no merge to list the files of.
  const orphan = gitIn(t.tree, 'commit-tree', '-m', 'orphan', 'HEAD^{tree}').stdout.trim();
  assert.match(ask(orphan, 'no').why, /could not be compared with its deployPaths/);
  const ci = pathWorld().pr(['scripts/readme.md', 'x\n'], [CI, 'on: push # deploy\n']);
  ci.asBefore(/trigger files differ in this PR/);
});

test('#1443: the rule still holds a teammate\'s repo and done: hold, whatever the PR changes', () => {
  assert.match(pathWorld({ ...PATHS, done: 'hold' }).pr(['scripts/readme.md', 'x\n']).go().stderr, /is held: /);
  assert.match(pathWorld({ ...PATHS, by: 'teammate', done: 'hold' }).pr(['scripts/readme.md', 'x\n']).go().stderr, /a teammate merges here/);
});

test('#1443: deployPaths that would let everything through are refused', () => {
  const t = pathWorld(YES);
  for (const [deployPaths, why] of [[[], /deployPaths goes only with deploys: yes/], ['services/**', /must be a list/], [['service/api/**'], /deployPaths names what matches no file on origin\/main.*service\/api/], [['services/api'], /matches no file/], [['./services/**'], /matches no file/], [['a b'], /no space/]]) t.no({ ...YES, deployPaths }, why);
  t.no({ ...NO, deployPaths: ['services/**'] }, /deployPaths goes only with deploys: yes/);
  t.edit({ deployPaths: [] }); // a row edited by hand holds to the same
  t.pr(['scripts/readme.md', 'x\n']).asBefore(/does not hold/);
});
