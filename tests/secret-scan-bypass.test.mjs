// Every bypass probe from the security reviews, run through the real hooks.json entry. The rule
// under test: a form the scanner does not fully understand scans everything.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { git, sandbox } from './secret-scan-helpers.mjs';

const AWS = 'AKIA' + 'Q7EXAMPLEX4MPLE9'.toUpperCase();

const asks = (res, what) => {
  assert.equal(res.code, 0, `${what}: ${res.stderr}`);
  assert.equal(res.decision, 'ask', what);
  assert.match(res.reason, /secret scan/, what);
};

test('quoted or escaped spellings of git are scanned', () => {
  const { stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of ["g''it commit -m x", 'g\\it commit -m x', '"git" commit -m x', "'git' commit -m x", 'gi""t commit -m x']) asks(scan(cmd), cmd);
});

test('wrapper flags and unknown programs in front of git scan everything', () => {
  const { stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of ['nice -n 5 git commit -m x', 'time -p git commit -m x', 'command -p git commit -m x', 'caffeinate -i git commit -m x', 'stdbuf -o0 git commit -m x', 'xcrun git commit -m x', 'mytool git commit -m x', 'G=git; $G commit -m x']) {
    asks(scan(cmd), cmd);
  }
});

test('a subcommand that is neither built in nor an alias scans everything', () => {
  const { stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of ['git commit-tree HEAD^{tree} -m x', 'git send-pack ../r main', 'git http-push x main', 'git subtree push --prefix=a origin main', 'git lfs push origin main']) asks(scan(cmd), cmd);
});

test('git config, export GIT_* or -c alias/remote/push/branch earlier in the line scan everything', () => {
  const { home, repo, stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of ['git config alias.ci commit && git ci -m x', 'git -c alias.ci=commit ci -m x', 'git --config-env=alias.ci=CI ci -m x', 'git -c branch.main.remote=x commit -m x']) asks(scan(cmd), cmd);
  asks(scan(`pushd ${repo} && git commit -m x`, home), 'pushd');
  // Owner, 2026-11-19: a git step the line hides runs, and the scan reads the repo it runs in. In the repo it still
  // scans the staged change; from a folder with no repo (GIT_DIR set by an export) there is nothing to read, so it no
  // longer asks. Before: asked from home too.
  for (const cmd of [`export GIT_DIR=${repo}/.git; git commit -m x`, `declare -x GIT_DIR=${repo}/.git; git commit -m x`]) {
    asks(scan(cmd), cmd);
    assert.equal(scan(cmd, home).stdout, '', `${cmd} from a folder with no repo`);
  }
});

function remoteRepo() {
  const s = sandbox();
  const remote = join(s.home, 'remote.git');
  git(s.home, 'init', '-q', '--bare', remote);
  git(s.repo, 'remote', 'add', 'origin', remote);
  git(s.repo, 'push', '-q', 'origin', 'main');
  git(s.repo, 'fetch', '-q', 'origin');
  git(s.repo, 'checkout', '-q', '-b', 'feat');
  s.stage('k.txt', `${AWS}\n`);
  git(s.repo, 'commit', '-q', '-m', 'k');
  git(s.repo, 'checkout', '-q', 'main');
  return s;
}

test('push range: -c remote.*.push, push.default, an earlier git config and a mirror remote all go wide', () => {
  const { repo, scan } = remoteRepo();
  for (const cmd of ['git -c remote.origin.push=refs/heads/feat:refs/heads/main push origin', 'git -c push.default=matching push origin', 'git config remote.origin.push refs/heads/feat:refs/heads/main && git push origin']) asks(scan(cmd), cmd);
  const m = remoteRepo();
  const sha = git(m.repo, 'rev-parse', 'feat').trim();
  git(m.repo, 'update-ref', 'refs/custom/x', sha);
  git(m.repo, 'branch', '-q', '-D', 'feat');
  git(m.repo, 'config', 'remote.origin.mirror', 'true');
  asks(m.scan('git push origin'), 'mirror remote pushes every ref');
  void repo;
});

test('commit messages: -F <file> and messages of pushed commits are scanned', () => {
  const { repo, stage, scan } = sandbox();
  stage('ok.txt', 'fine\n');
  writeFileSync(join(repo, 'msg.txt'), `deploy key ${AWS}\n`);
  asks(scan('git commit -F msg.txt'), '-F file');
  const p = remoteRepo();
  p.stage('ok2.txt', 'fine\n');
  git(p.repo, 'commit', '-q', '-m', `key ${AWS}`);
  asks(p.scan('git push origin main'), 'pushed message');
});

test('more vendor token shapes are caught', () => {
  const tokens = [
    'https://hooks.slack.com/services/' + 'T0ABCDEFG/B0ABCDEFG/' + 'a1b2c3d4e5f6g7h8i9j0k1l2',
    'glpat-' + 'a1B2c3D4e5F6g7H8i9J0',
    'npm_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8',
    'SG.' + 'a1B2c3D4e5F6g7H8i9J0k1' + '.' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V',
    'pypi-' + 'AgEIcHlwaS5vcmc' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V2w3X4y5Z6',
    'ya29.' + 'a0AfH6SMBa1B2c3D4e5F6g7H8i9J0',
    'sk_test_' + 'a1B2c3D4e5F6g7H8i9J0k1L2',
    'rk_live_' + 'a1B2c3D4e5F6g7H8i9J0k1L2',
  ];
  for (const tok of tokens) {
    const { stage, scan } = sandbox();
    stage('c.txt', `x ${tok}\n`);
    asks(scan('git commit -m x'), tok.slice(0, 8));
  }
});

test('Stripe publishable keys pass the scan: they are public by design', () => {
  // Under any key name and as a Bearer token; a secret key under the same names still asks.
  const B = 'Authorization: Bear' + 'er ';
  const lines = (tok) => [`STRIPE_PUBLISHABLE_KEY=${tok}`, `stripeApiKey: "${tok}"`, `${B}${tok}`];
  const { stage, scan } = sandbox();
  for (const m of ['live', 'test']) {
    stage('c.txt', lines('pk_' + m + '_' + 'a1B2c3D4e5F6g7H8i9J0k1L2').join('\n') + '\n');
    const res = scan('git commit -m x');
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.stdout, '', m);
  }
  // Only a whole lowercase key passes: a secret key, or a longer Bearer value behind the prefix, still asks.
  const pk = 'pk_' + 'live_' + 'a1B2c3D4e5F6g7H8i9J0k1L2';
  for (const text of [`NEXT_PUBLIC_STRIPE_API_KEY=${'sk_' + 'live_' + 'a1B2c3D4e5F6g7H8i9J0k1L2'}`, `${B}${pk}/x9+Yz==`, `${B}${pk}.hunter2sup3rsecret`, `${B}${pk}#hunter2sup3rsecret`]) {
    stage('c.txt', `${text}\n`);
    asks(scan('git commit -m x'), text);
  }
});

test('a scan that runs out of time asks instead of passing', () => {
  const { stage, scan } = sandbox();
  stage('c.txt', 'fine\n');
  const res = scan('git commit -m x', undefined, { ONSCOPE_SCAN_BUDGET_MS: '1' });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.decision, 'ask');
  assert.match(res.reason, /ran out of time/);
});

test('a git add through a case-swapped path still counts for the commit (native real path)', () => {
  const { repo, scan } = sandbox();
  const swapped = repo.replace(/[a-z]/g, (c) => c.toUpperCase());
  const insensitive = spawnSync('test', ['-d', swapped]).status === 0;
  writeFileSync(join(repo, 'new.txt'), `${AWS}\n`);
  if (!insensitive) return assert.ok(realpathSync(repo));
  mkdirSync(join(repo, 'sub'), { recursive: true });
  asks(scan(`git -C ${swapped} add . && git commit -m x`), 'case-swapped add');
});

test('a computed program word or a git-core binary that may run git scans everything', () => {
  const { stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of ['$(echo git) commit -m x', '`which git` commit -m x', '"$(which git)" commit -m x', '/usr/libexec/git-core/git-commit -m x', 'git-commit -m x', 'git-push origin main']) asks(scan(cmd), cmd);
});

// #328: a quote inside a substitution hides git from a reading of the segment's own words and raw text.
test('a substitution that builds git, after env -S or script -c or as the program, scans everything (#328)', () => {
  const { stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of ["env -S'-i' $(echo gi''t) push origin", 'env -S"$(echo git) push" origin', `script -c "$(echo gi''t) push" /dev/null`, "script -q /dev/null $(echo gi''t) push", "$(echo gi''t) push origin", `env "$(echo gi''t)" push`, "env -S'-i' $(printf g%sit) push origin", '$(printf g%sit) push origin', '`printf g%sit` push origin']) asks(scan(cmd), cmd);
});

// #334: git built where the scan read no words: a shell -c body with a substitution, script -c's string, a name set
// from a substitution earlier on the line, and an expansion after a wrapper flag the scan cannot read.
test('git built in a shell -c body, script -c, a variable from a substitution or after env -S scans everything (#334)', () => {
  const { stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of [`sh -c "$(echo gi''t) push"`, `script -c "gi''t push" /dev/null`, "x=$(echo gi''t); $x push", "x=$(echo gi''t); y=$x; $y push", "env -S'-i' $X push origin",
    "/usr/bin/script -q /dev/null $(printf gi''t) push", "./script -q /dev/null `printf gi''t` push", "/bin/busybox $(printf gi''t) push"]) asks(scan(cmd), cmd);
});

// #332: the three scans share shell-words.mjs's wrapper and interpreter tables, so tsx and script reach this scan too.
test('tsx code naming git and git run by script scan everything (#332)', () => {
  const { stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of [`tsx -e 'require("child_process").execSync("git push")'`, 'script -q /dev/null git push', 'script -qc "git push" /dev/null', 'busybox git push']) asks(scan(cmd), cmd);
});

// A repo whose only secret is in an ignored .env, as in most real repos.
function ignoredEnv() {
  const s = sandbox();
  writeFileSync(join(s.repo, '.gitignore'), '.env\n');
  writeFileSync(join(s.repo, '.env'), `KEY=${AWS}\n`);
  git(s.repo, 'add', '.gitignore');
  git(s.repo, 'commit', '-q', '-m', 'ignore');
  return s;
}

test('rtk, brew/apt/man/which/npm/pip naming git, and command -p do not ask about ignored files', () => {
  const { scan } = ignoredEnv();
  for (const cmd of ['rtk git status', 'rtk proxy git status', 'brew info git', 'brew install git', 'apt-get install git', 'man git', 'which git', 'npm i git', 'pip install git', 'command -p git status', 'mytool git status']) {
    const res = scan(cmd);
    assert.equal(res.code, 0, `${cmd}: ${res.stderr}`);
    assert.equal(res.stdout, '', cmd);
  }
  asks(scan('mytool git add -f .env'), 'an uncertain line with -f scans ignored files too');
});

test('pinned: push --repo, --receive-pack and --exec go wide', () => {
  for (const cmd of ['git push --repo origin main', 'git push --receive-pack=git-receive-pack origin main', 'git push --exec git-receive-pack origin main']) {
    const { scan } = remoteRepo();
    asks(scan(cmd), cmd);
  }
});

test('pinned: wrapper flag tables (nice -n takes a value; command -p does not) keep the narrow scan', () => {
  const { repo, stage, scan } = sandbox();
  stage('ok.txt', 'fine\n');
  writeFileSync(join(repo, 'untracked.txt'), `${AWS}\n`);
  for (const cmd of ['nice -n 5 git commit -m x', 'command -p git commit -m x', 'rtk git commit -m x']) assert.equal(scan(cmd).stdout, '', cmd);
});

test('brew, apt, man, which, npm and pip naming git never scan; npm exec git does', () => {
  const { repo, scan } = sandbox();
  writeFileSync(join(repo, 'untracked.txt'), `${AWS}\n`);
  for (const cmd of ['brew info git', 'brew install git', 'apt-get install git', 'man git', 'which git', 'npm i git', 'pip install git']) assert.equal(scan(cmd).stdout, '', cmd);
  asks(scan('npm exec -- git commit -m x'), 'npm exec runs git');
});

test('interpreter code that names git (python -c, node -e, perl, ruby, bun, deno) scans everything', () => {
  const { stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of [
    `python3 -c "import subprocess; subprocess.run(['git', 'commit', '-m', 'x'])"`,
    `node -e "require('child_process').execSync('git push')"`,
    `perl -e 'system("git", "commit", "-m", "x")'`,
    `ruby -e 'system("git commit -m x")'`,
    `bun -e "Bun.spawnSync(['git', 'push'])"`,
    `deno eval "new Deno.Command('git', { args: ['push'] }).outputSync()"`,
  ]) asks(scan(cmd), cmd);
  assert.equal(scan('python3 -c "print(1)"').stdout, '');
});

// Owner, 2026-11-19: an earlier step that writes files no longer asks (before: "writes files the scan cannot see",
// ~30 asks on a user Mac, all safe). The commit after it still scans what is staged.
test('an output redirect earlier in the line does not ask; the commit after it still scans the staged change', () => {
  for (const op of ['>', '>>', '>|', '&>', '&>>']) {
    const { stage, scan } = sandbox();
    stage('ok.txt', 'fine\n');
    assert.equal(scan(`echo key ${op} new.txt; git commit -m x`).stdout, '', op);
    stage('c.js', `${AWS}\n`);
    asks(scan(`echo key ${op} new.txt; git commit -m x`), op);
  }
  const { stage, scan } = sandbox();
  stage('ok.txt', 'fine\n');
  for (const cmd of ['git status 2>&1 | head; git commit -m x', 'git log >/dev/null; git commit -m x', 'git commit -m x |& tee /dev/null']) assert.equal(scan(cmd).stdout, '', cmd);
});

test('a here-document fed to a shell or interpreter that names git scans everything', () => {
  const { stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of ["bash <<'EOF'\ngit commit -m x\nEOF", 'python3 - <<EOF\nimport os; os.system("git push")\nEOF']) asks(scan(cmd), cmd);
});

test('a redirect on a git step does not ask for the commit after it (owner, 2026-11-19)', () => {
  const { stage, scan } = sandbox();
  stage('ok.txt', 'fine\n');
  assert.equal(scan('git show HEAD:ok.txt > copy.txt; git commit -m x').stdout, '');
  assert.equal(scan('git commit -m x > log.txt').stdout, '', 'the redirect of the commit itself writes after it');
});

test("ANSI-C quoting $'…' spells git and is decoded, so the push is scanned", () => {
  const s = remoteRepo();
  for (const cmd of ["$'\\x67it' push origin feat", "$'\\147it' push origin feat", "$'g\\u0069t' push origin feat"]) asks(s.scan(cmd), cmd);
});

test('git text fed to a shell through a pipe, here-string or here-document scans everything', () => {
  const { stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of ['echo "git commit -m x" | sh', 'printf %s "git push origin main" | bash', 'sh -s <<<"git commit -m x"', 'zsh <<< "git push"', 'cat cmds.txt git | dash', "fish <<'EOF'\ngit commit -m x\nEOF"]) asks(scan(cmd), cmd);
  assert.equal(scan('echo "ls" | sh').stdout, '');
});

test('git runs with core.fsmonitor off, so a repo setting never runs a program during the scan', () => {
  const { repo, stage, scan } = sandbox();
  stage('c.js', 'fine\n');
  const marker = join(repo, '..', 'fsmonitor-ran');
  writeFileSync(join(repo, '..', 'mon.sh'), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  git(repo, 'config', 'core.fsmonitor', join(repo, '..', 'mon.sh'));
  scan('git commit -m x');
  assert.equal(spawnSync('test', ['-e', marker]).status, 1, 'the fsmonitor hook ran');
});

test('a known-safe program counts only by its bare name, not a path that ends in it', () => {
  const { stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of ['/tmp/x/echo git commit -m x', './grep git commit -m x']) asks(scan(cmd), cmd);
});

test('cd ~ and cd ~/<folder> follow the home folder', () => {
  const { home, stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  for (const cmd of ['cd ~/shop-demo-api && git commit -m x', 'cd ~ && cd shop-demo-api && git commit -m x', 'pushd ~/shop-demo-api && git commit -m x']) asks(scan(cmd, home), cmd);
});

test('every git call of the scan and of safety.mjs scopes starts with the shared GIT_SAFE options', () => {
  const s = sandbox({ safety: (repo) => ({ [`repo:${repo}/.git`]: { commit: 'auto' } }) });
  s.stage('ok.txt', 'fine\n');
  const bin = join(s.home, 'bin');
  mkdirSync(bin);
  const log = join(s.home, 'git.log');
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  s.scan('git commit -m x', s.repo, { PATH: `${bin}:${process.env.PATH}` });
  const calls = readFileSync(log, 'utf8').trim().split('\n');
  assert.ok(calls.length > 1, calls.join('\n'));
  for (const call of calls) assert.ok(call.startsWith('-c core.fsmonitor=false -c core.hooksPath=/dev/null --no-optional-locks '), call);
});

// #337 and #338: git after taskset, chrt or time -p is read; git named by for, read or a bash -c with more options
// after the -c scans everything.
test('git after taskset, chrt or time -p is read; git built for a for, read or bash -c -e scans everything (#337, #338)', async () => {
  const { gitActions } = await import('../scripts/secret-scan.mjs');
  const cwd = process.cwd();
  for (const cmd of ['taskset 0x1 git push', 'taskset -c 1 git push', 'chrt -f 10 git push', 'time -p git push']) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['push'], cmd);
  }
  for (const cmd of ["for x in $(echo gi''t); do $x push; done", "read x < <(echo gi''t); $x push", `bash -c -e "$(echo gi''t) push"`,
    'for x in $(printf g%sit); do $x push; done', `bash -c -o pipefail "$(echo gi''t) push"`]) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['any'], cmd);
  }
  for (const cmd of ['for f in $(ls); do echo $f; done', 'read -r ans; echo $ans', "bash -c -e 'echo hi'"]) assert.deepEqual(gitActions(cmd, cwd), [], cmd);
});

// #337, #338 review: an assignment built from one before it in the same command, a moved -c body with git hidden by
// quotes, an option bundle ending in o, and chrt with no priority.
test('x=$(…) y=$x, bash -c -e with a quoted git, -eo pipefail and chrt -o are read (#337, #338 review)', async () => {
  const { gitActions } = await import('../scripts/secret-scan.mjs');
  const cwd = process.cwd();
  for (const cmd of ["x=$(echo gi''t) y=$x; $y push", `bash -c -e 'g""it push'`, `sh -c -- 'g""it push'`, `bash -c -eo pipefail "$(echo gi''t) push"`]) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['any'], cmd);
  }
  for (const cmd of ['chrt -o git push', 'chrt -f $P git push']) assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['push'], cmd);
  assert.deepEqual(gitActions('x=1 y=$x; echo $y', cwd), []);
});

// #347: names bound by mapfile, readarray, read -a or printf -v (used with a subscript too) scan everything, as read's do;
// #348: chrt and taskset long flags read like their short forms.
test('git named by mapfile, readarray, read -a or printf -v scans everything; chrt and taskset long flags are read (#347, #348)', async () => {
  const { gitActions } = await import('../scripts/secret-scan.mjs');
  const cwd = process.cwd();
  for (const cmd of ["mapfile -t a < <(echo gi''t); ${a[0]} push", "readarray -d , a < <(echo gi''t); ${a[0]} push", `read -a a <<< "gi''t"; \${a[0]} push`,
    "printf -v x %s gi''t; $x push", "printf -vx %s gi''t; $x push", "mapfile < <(echo gi''t); ${MAPFILE[0]} push", "printf -v 'a[0]' %s gi''t; ${a[0]} push", "builtin printf -v x %s gi''t; $x push", "command read x < <(echo gi''t); $x push"]) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['any'], cmd);
  }
  for (const cmd of ['chrt --fifo 10 git push', 'chrt --rr --reset-on-fork 5 git push', 'taskset --cpu-list 1 git push', 'taskset --all-tasks 0x1 git push']) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['push'], cmd);
  }
  for (const cmd of ['mapfile -t a < list.txt; echo "${a[0]}"', 'printf -v x %s hi; echo $x']) assert.deepEqual(gitActions(cmd, cwd), [], cmd);
});

// #794: git's folder options take ~ as the shell gives it: expanded in a bare word, kept quoted or after =.
test('git -C, --git-dir and --work-tree expand a bare ~ the way the shell does (#794)', async () => {
  const { gitActions } = await import('../scripts/secret-scan.mjs');
  const { homedir } = await import('node:os');
  const ctx = (cmd) => gitActions(cmd, '/nowhere')[0].ctx;
  const h = process.env.HOME || homedir();
  assert.equal(ctx('git -C ~/x commit -m x').dir, `${h}/x`);
  assert.equal(ctx('git -C ~ commit -m x').dir, h);
  assert.equal(ctx('git --git-dir ~/x/.git commit -m x').env.GIT_DIR, `${h}/x/.git`);
  assert.equal(ctx('git --work-tree ~/x commit -m x').env.GIT_WORK_TREE, `${h}/x`);
  assert.equal(ctx('git -C "~/x" commit -m x').dir, '/nowhere/~/x');
  assert.equal(ctx('git --git-dir=~/x/.git commit -m x').env.GIT_DIR, '/nowhere/~/x/.git');
  assert.equal(ctx('git -C ~""/x commit -m x').dir, '/nowhere/~/x');
  assert.equal(ctx('git -C ~\\/x commit -m x').dir, '/nowhere/~/x');
  // ~user, ~+ and ~- name a folder it cannot tell: the step reads as unknown, like -C "$D".
  for (const d of ['~other/x', '~+/x', '~-', '~other']) {
    for (const cmd of [`git -C ${d} commit -m x`, `git --git-dir ${d} commit -m x`, `git -C "$D" commit -m x`]) assert.equal(gitActions(cmd, '/nowhere')[0].kind, 'any', cmd);
  }
});

// #794 review: one of the READS steps given a program to run on the line (a pager, gpg.program, an external diff or
// textconv) may hide a push, so it scans wide as it did as an unknown step. Every other step reads as before #794.
test('a READS step given a pager, gpg.program or external diff to run scans wide; other steps read as before (#794 review)', async () => {
  const { gitActions } = await import('../scripts/secret-scan.mjs');
  const cwd = process.cwd();
  for (const cmd of ["git -c gpg.program='git push' verify-commit HEAD", "git -c gpg.ssh.program='git push' verify-tag v1", "git -c pager.show-branch='git push' show-branch",
    "git -c core.pager='git push' merge-base a b", 'git -c core.pager merge-base a b', 'git --config-env=core.pager=P merge-base a b', 'git --config-env core.pager=P merge-base a b',
    "git -c diff.external='git push' diff-tree -p --ext-diff HEAD", "git -c diff.x.command='git push' diff-tree -p --ext-diff HEAD", "git -c diff.x.textconv='git push' diff-tree -p --textconv HEAD",
    "GIT_PAGER='git push' git whatchanged", "PAGER='git push origin main' git merge-base a b", "GIT_EXTERNAL_DIFF='git push' git diff-tree -p --ext-diff HEAD"]) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['any'], cmd);
  }
  // A pager that runs nothing more, and steps known before #794 with such config, read as on main.
  for (const cmd of ["git -c 'core.pager=less -R' merge-base a b", 'GIT_PAGER=cat git show-branch', 'git -c core.pager=cat log', "GIT_SSH_COMMAND='ssh -o BatchMode=yes' git fetch origin",
    'git -c diff.external=difft diff', 'GIT_SEQUENCE_EDITOR=: git rebase -i HEAD~1', 'git -c core.pager=delta diff', 'git -c core.fsmonitor=0 status']) {
    assert.deepEqual(gitActions(cmd, cwd), [], cmd);
  }
  for (const [cmd, kind] of [["GIT_SSH_COMMAND='ssh -i k' git push origin main", 'push'], ['git -c core.editor=vim commit -m x', 'commit'],
    ['GIT_EDITOR=: git rebase --continue', 'commit'], ['git -c core.editor=: merge --continue', 'commit']]) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), [kind], cmd);
  }
});
