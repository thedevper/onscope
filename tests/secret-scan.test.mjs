import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';
import { findInDiff, gitActions } from '../scripts/secret-scan.mjs';
import { diffOf, git, runEntry, sandbox } from './secret-scan-helpers.mjs';

// Credential shapes are built at run time, so this file itself never holds one.
const AWS = 'AKIA' + 'Q7EXAMPLEX4MPLE9'.toUpperCase();
const GH = 'ghp' + '_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const PEM = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
const LONG = 'Zx9Q' + 'w3Er5Ty7Ui9Op1As3Df5';

const asks = (res, what) => {
  assert.equal(res.code, 0, `${what}: ${res.stderr}`);
  assert.equal(res.decision, 'ask', what);
  assert.match(res.reason, /secret scan/, what);
};

test('a clean staged diff passes with no output', () => {
  const { stage, scan } = sandbox();
  stage('app.js', 'const token = process.env.API_TOKEN;\nconst key = "${API_KEY}";\nconsole.log("hello");\n');
  const res = scan('git commit -m "add app"');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, '');
});

test('a credential shape in the staged diff of git commit is caught, named by file and line, never echoed', () => {
  for (const secret of [AWS, GH, PEM]) {
    const { stage, scan } = sandbox();
    stage('config.js', `// settings\nexport const key = "${secret}";\n`);
    const res = scan('git commit -m "config"');
    asks(res, secret.slice(0, 4));
    assert.match(res.reason, /config\.js:2/);
    assert.ok(!res.stdout.includes(secret), 'the secret must not be echoed');
  }
});

// Owner, 2026-11-27: only a vendor token format (VENDOR_SHAPES) is a finding. A generic key name with a long mixed
// value, a quoted password word, a YAML value on the next line, a flag value or a token-shaped # comment passes.
test('only a vendor shape is a finding: a generic key with a long value or a quoted password passes', () => {
  const pw = 'pass' + 'word';
  const generic = [`GITHUB_TOKEN=${LONG}`, `export MY_API_KEY="${LONG}"`, `DB_PASSWORD='${LONG}'`, `client_secret: ${LONG}`, `${pw}="Tr0ub4dor&3"`,
    `${pw}:`, `  ${LONG}`, `deploy --to${'ken'} ${LONG}`, `# ${LONG}`, `UPDATE users SET ${pw} = 'x' || '${LONG}';`];
  assert.deepEqual(findInDiff(diffOf(generic)), []);
  const clean = sandbox();
  clean.stage('.env', `API_KEY=${LONG}\n${pw}="Xq7#mP2vL9"\n`);
  assert.equal(clean.scan('git commit -m k').stdout, '');
  for (const line of [`key = "${AWS}"`, `t.Setenv("GH", "${GH}")`, `Authorization: Bear${'er'} ${LONG}`]) {
    assert.deepEqual(findInDiff(diffOf([line])), ['f.txt:1'], `missed ${line}`);
  }
});

// 2026-11-19: a URL's password or a Bearer token that only stands in for one passes; a real one is caught.
test('a placeholder URL password or Bearer token passes; a real one, or one beside a placeholder, is caught', () => {
  const pw = 'pass' + 'word';
  const at = (u, p) => `postgres:\x2f/${u}:${p}@localhost:5432/app`;
  const R = 'Xq7mP2' + 'vL9rT4';
  const placeholders = [`url = f"${at('{cfg.user}', '{cfg.' + pw + '}')}"`, 'const url = `' + at('${user}', '${pass}') + '`', `DATABASE_URL \x3d "${at('u', 'secret')}"`, `DATABASE_URL \x3d "${at('postgres', 'postgres')}"`, `headers = {"authorization"\x3a "Bear${'er'} invalid_token123"}`];
  for (const line of placeholders) assert.deepEqual(findInDiff(diffOf([line])), [], `caught ${line}`);
  const secrets = [`url \x3d "https:\x2f/x:${GH}@github.com/me/r.git"`, `DATABASE_URL \x3d "${at('app', R)}"`, `Authorization\x3a Bear${'er'} 8fJ2kLq9ZxV3mN7pR1tY`, `Authorization\x3a Bear${'er'} abcdefghqrstuvwxyzmn`,
    `db \x3d "mysql:\x2f/root:${'let'}me${'in'}@db.prod.example.com/app"`, `urls = ["${at('u', 'test')}","postgres:\x2f/app:${R}@h2/db"]`, `next \x3d "https:\x2f/u:{p}@x.com/?next=https:\x2f/app:${R}@h2/db"`,
    `a = "${at('u', '{p}')}" b = "${at('app', R)}"`];
  for (const line of secrets) assert.deepEqual(findInDiff(diffOf([line])), ['f.txt:1'], `missed ${line}`);
});

test('a URL with a password and no user is caught, its stand-in passes, and compact JSON with a port and an address passes (#1461)', () => {
  const R = 'Xq7mP2' + 'vL9rT4';
  const url = (p, host = 'cache.example.com') => `redis:\x2f/:${p}@${host}:6379/0`;
  const json = '{"url":"http:\x2f/localhost:3000","email":"ann@example.com"}';
  const standIns = ['<password>', '***', '[password]', 'password'].map((p) => `REDIS_URL\x3d${url(p, 'localhost')}`);
  for (const line of [...standIns, `REDIS_URL \x3d "${url('${REDIS_PASS}')}"`, `u \x3d "${url('secret', 'localhost')}"`, json,
    `{"db":"postgres:\x2f/u:test@localhost","url":"http:\x2f/localhost:3000","email":"ann@example.com"}`]) assert.deepEqual(findInDiff(diffOf([line])), [], `caught ${line}`);
  for (const line of [`REDIS_URL \x3d "${url(R)}"`, `{"port":1,"url":"${url(R)}"}`, `${url('test', 'localhost')},${url(R)}`]) assert.deepEqual(findInDiff(diffOf([line])), ['f.txt:1'], `missed ${line}`);
});

// #513: a lower-case kebab-case note slug after sk- passes; a real sk- key stops.
test('a kebab-case sk- slug passes; a real sk- key stops', () => {
  const sk = 's' + 'k-';
  const R = 'Xk9mQ2vL7pR4zT8w' + 'B3nC6yH1jF5dS0aE';
  for (const line of [`see [[${sk}example-memory-earnings-preview-2026]]`, `slug = "${sk}acme-corp-q3-notes-2026"`]) assert.deepEqual(findInDiff(diffOf([line])), [], `caught ${line}`);
  for (const line of [`${sk}${R}${R}`, `${sk}proj-${R}`, `${sk}ant-api03-${R}`, `${sk}3f9a2c1d-7b4e-4a8f-9c2d-1e5f7a9b3c4d`, `${sk}AbCdEfGhIj-KlMnOpQrSt-UvWx`]) {
    assert.deepEqual(findInDiff(diffOf([line])), ['f.txt:1'], `missed ${line}`);
  }
});

test('an added line that starts with "++" is still scanned', () => {
  const { stage, scan } = sandbox();
  stage('notes.txt', `-- old\n++ ${AWS}\n`);
  asks(scan('git commit -m x'), '++ line');
});

test('only commit and push are scanned', () => {
  const { stage, scan } = sandbox();
  stage('config.js', `const k = "${AWS}";\n`);
  for (const cmd of ['git status', 'git diff --cached', 'git log -1', 'git stash list', 'ls -la', 'echo commit']) assert.equal(scan(cmd).stdout, '', cmd);
});

test('git add before commit in one command: unstaged and untracked files are scanned too', () => {
  const { repo, scan } = sandbox();
  writeFileSync(join(repo, 'README.md'), `# demo\n${GH}\n`);
  asks(scan('git add -A && git commit -m wip'), 'add -A');
  const second = sandbox();
  writeFileSync(join(second.repo, 'new.txt'), `${AWS}\n`);
  const res = second.scan('git add . && git commit -m wip');
  asks(res, 'add .');
  assert.match(res.reason, /new\.txt:1/);
  assert.equal(second.scan('git commit -am wip').decision, undefined, 'commit -a takes tracked files only');
  const third = sandbox();
  writeFileSync(join(third.repo, 'README.md'), `${AWS}\n`);
  asks(third.scan('git commit -am wip'), 'commit -am');
});

test('git stage, git add -f of an ignored file, pathspec, -i and -o commits are scanned', () => {
  const a = sandbox();
  writeFileSync(join(a.repo, 'new.txt'), `${AWS}\n`);
  asks(a.scan('git stage new.txt && git commit -m x'), 'stage');
  const b = sandbox();
  writeFileSync(join(b.repo, '.gitignore'), 'secret.txt\n');
  writeFileSync(join(b.repo, 'secret.txt'), `${AWS}\n`);
  asks(b.scan('git add -f secret.txt && git commit -m x'), 'add -f');
  const c = sandbox();
  writeFileSync(join(c.repo, 'README.md'), `${AWS}\n`);
  asks(c.scan('git commit -m x README.md'), 'pathspec');
  asks(c.scan('git commit -i README.md -m x'), '-i');
  asks(c.scan('git commit -o -m x -- README.md'), '-o');
});

test('wrapped and redirected forms of git commit are scanned', () => {
  const { home, repo, stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  const abs = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  for (const cmd of ['(git commit -m x)', '{ git commit -m x; }', 'command git commit -m x', `${abs} commit -m x`, 'env git commit -m x', 'sudo git commit -m x', 'FOO=1 git commit -m x', 'git --no-pager commit -m x']) {
    asks(scan(cmd), cmd);
  }
  for (const cmd of [`git --git-dir=${repo}/.git --work-tree=${repo} commit -m x`, `git --git-dir ${repo}/.git commit -m x`, `GIT_DIR=${repo}/.git git commit -m x`, `GIT_DIR=${repo}/.git GIT_WORK_TREE=${repo} git commit -m x`, `git -C ${repo} commit -m x`, `cd ${repo} && git commit -m x`]) {
    asks(scan(cmd, home), cmd);
  }
});

test('a git alias is resolved through git config', () => {
  const { repo, stage, scan } = sandbox();
  git(repo, 'config', 'alias.ci', 'commit -v');
  git(repo, 'config', 'alias.save', '!git add -A && git commit');
  stage('c.js', `${AWS}\n`);
  asks(scan('git ci -m x'), 'alias ci');
  asks(scan('git save'), 'shell alias: scan everything');
});

test('a line that cannot be parsed with certainty scans everything; ignored files only when it forces', () => {
  const { repo, scan } = sandbox();
  writeFileSync(join(repo, 'README.md'), `${AWS}\n`);
  asks(scan('sh -c "git commit -am x"'), 'sh -c tracked');
  const b = sandbox();
  writeFileSync(join(b.repo, '.gitignore'), 'local/\n');
  mkdirSync(join(b.repo, 'local'));
  writeFileSync(join(b.repo, 'local', 'key.txt'), `${AWS}\n`);
  asks(b.scan('bash -c "git add -f local && git commit -m x"'), 'forced add');
  for (const cmd of ['eval "git commit -m x"', 'git $(echo commit) -m x', 'echo x | xargs git commit -m']) assert.equal(b.scan(cmd).stdout, '', `${cmd}: an ignored file alone is not scanned`);
  writeFileSync(join(b.repo, 'new.txt'), `${AWS}\n`);
  for (const cmd of ['eval "git commit -m x"', 'git $(echo commit) -m x', 'echo x | xargs git commit -m']) asks(b.scan(cmd), cmd);
});

// A hidden step's push may send any ref the remote lacks: the stash, another remote's branch. A forced add in a
// hidden step takes an ignored file. Each is a real secret that would leave unseen.
test('a hidden push scans the stash and other remotes\' refs; a forced hidden add scans ignored files', () => {
  const { home, repo, scan } = sandbox();
  const origin = join(home, 'origin.git');
  const fork = join(home, 'fork.git');
  git(home, 'init', '-q', '--bare', origin);
  git(home, 'init', '-q', '--bare', fork);
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', 'origin', 'main');
  // Clean so far: a hidden push of the stash gives no output when the stash holds no secret.
  writeFileSync(join(repo, 'README.md'), '# demo, edited\n');
  git(repo, 'stash', '-q');
  assert.equal(scan('eval "git push origin refs/stash:refs/heads/leak"').stdout, '', 'a clean stash');
  git(repo, 'stash', 'drop', '-q');
  writeFileSync(join(repo, 'README.md'), `${AWS}\n`);
  git(repo, 'stash', '-q');
  for (const cmd of ['git -c remote.origin.push=refs/stash:refs/heads/leak push origin', 'eval "git push origin refs/stash:refs/heads/leak"']) asks(scan(cmd), cmd);
  git(repo, 'stash', 'drop', '-q');
  // Another remote's branch holds the key; origin lacks it.
  const other = join(home, 'other');
  git(home, 'clone', '-q', repo, other);
  writeFileSync(join(other, 'keys.txt'), `${AWS}\n`);
  git(other, 'add', 'keys.txt');
  git(other, 'commit', '-q', '-m', 'k');
  git(other, 'push', '-q', fork, 'HEAD:refs/heads/main');
  git(repo, 'remote', 'add', 'fork', fork);
  git(repo, 'fetch', '-q', 'fork');
  asks(scan('git -c remote.origin.push=refs/remotes/fork/main:refs/heads/leak push origin'), 'a fork ref pushed through config');
  // An ignored .env a hidden step adds with -f.
  const b = sandbox();
  writeFileSync(join(b.repo, '.gitignore'), '.env\n');
  writeFileSync(join(b.repo, '.env'), `AWS_ACCESS_KEY_ID=${AWS}\n`);
  asks(b.scan('eval "git add -f .env" && git commit -m x && git push origin main'), 'a forced add hidden in eval');
  assert.equal(b.scan('eval "git add .env" && git commit -m x').stdout, '', 'an ignored file no add forces is not scanned');
});

// A sh -c body is read like the line around it: a git add before it counts for a commit inside
// it, and a cd inside it ends with the subshell.
test('a sh -c body shares the line state, and its cd does not outlast it', async () => {
  const { gitActions } = await import('../scripts/secret-scan.mjs');
  const cwd = tempDir();
  const acts = gitActions(`sh -c 'cd /elsewhere && git commit -m x'; git push`, cwd);
  assert.deepEqual(acts.map((a) => [a.kind, a.ctx.dir]), [['commit', '/elsewhere'], ['push', cwd]]);
  const b = sandbox();
  writeFileSync(join(b.repo, 'new.txt'), `${AWS}\n`);
  asks(b.scan(`git add new.txt && bash -c 'git commit -m x'`), 'add outside, commit inside');
  // Not read as a body, so the whole line stays a scan of everything, never no action: more options
  // after -c, a shell fed from a pipe or here-string, a GIT_DIR prefix, a -c after a script.
  for (const cmd of ["sh -c -- 'git push'", "bash -c -e 'git push'", "echo 'git commit -m x' | sh -c 'sh'", "sh -c '. /dev/stdin' <<< 'git commit -m x'", "GIT_DIR=/o/.git sh -c 'git commit -m x'", "bash deploy.sh -c 'git push'"]) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => [a.kind, a.sure]), [['any', undefined]], cmd);
  }
});

test('.gitattributes cannot hide added lines as binary or through a textconv driver', () => {
  const { repo, stage, scan } = sandbox();
  stage('.gitattributes', '*.txt -diff\n*.cfg diff=hide\n');
  git(repo, 'commit', '-q', '-m', 'attrs');
  git(repo, 'config', 'diff.hide.textconv', 'true');
  stage('a.txt', `${AWS}\n`);
  asks(scan('git commit -m x'), '-diff');
  const b = sandbox();
  b.stage('.gitattributes', '*.cfg diff=hide\n');
  git(b.repo, 'commit', '-q', '-m', 'attrs');
  git(b.repo, 'config', 'diff.hide.textconv', 'true');
  b.stage('a.cfg', `${AWS}\n`);
  asks(b.scan('git commit -m x'), 'textconv');
});

test('git -C <dir> commit scans that repo', () => {
  const { home, repo, stage, scan } = sandbox();
  stage('config.js', `const k = "${AWS}";\n`);
  asks(scan(`git -C ${repo} commit -m x`, home), '-C');
  asks(scan(`cd ${repo} && git commit -m x`, home), 'cd');
});

test('a git add in one repo does not pull untracked files of another repo into its commit', () => {
  const a = sandbox();
  const b = sandbox();
  writeFileSync(join(b.repo, 'scratch.txt'), `${AWS}\n`);
  writeFileSync(join(a.repo, 'ok.txt'), 'fine\n');
  assert.equal(a.scan(`git -C ${a.repo} add . && git -C ${b.repo} commit -m x`).stdout, '');
});

function pushed(opts) {
  const s = sandbox(opts);
  const remote = join(s.home, 'remote.git');
  git(s.home, 'init', '-q', '--bare', remote);
  git(s.repo, 'remote', 'add', 'origin', remote);
  git(s.repo, 'push', '-q', 'origin', 'main');
  git(s.repo, 'fetch', '-q', 'origin');
  return s;
}

test('git push scans the commits no remote has yet', () => {
  const { repo, scan, stage } = pushed();
  assert.doesNotMatch(scan('git push origin HEAD:main').reason, /secret scan/, 'nothing new to push');
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  const res = scan('git push origin HEAD:main');
  asks(res, 'push HEAD');
  assert.match(res.reason, /deploy\.sh:1/);
});

test('env takes a word holding = and a blank as an assignment: the git push after it is scanned (#316)', () => {
  const { repo, scan, stage } = pushed();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  for (const cmd of ['env X=1 git push origin HEAD:main', "env 'a b=1' git push origin HEAD:main", "env 'a{b=1' git push origin HEAD:main", 'env A="$(date)" git push origin HEAD:main']) {
    const res = scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /deploy\.sh:1/, cmd);
  }
  // Read as a push, not the catch-all scan. A bare push in a folder with no repo runs no git, so the scan's
  // time budget, counted from this file's import, cannot run out in a long suite.
  const cwd = tempDir();
  for (const cmd of ['env X=1 git push', "env 'a b=1' git push", "env 'a{b=1' git push", 'env A="$(date)" git push']) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['push'], cmd);
  }
  // An expansion before the = can leave none, so ${A:=git} is the program, not an assignment; an env flag holding = is no assignment.
  // A word with an expansion keeps the NAME= rule: a substitution's text is not in the word, and an unquoted $X may
  // split into the program. A GIT_* value from an expansion is unknown.
  for (const cmd of ['env ${A:=git} push', 'env --unset=X git push', 'env $(echo git push -o)=x origin', 'env "$(echo git push -o)=x" origin', 'env `echo git push -o`=x origin', "X='1 git'; env 'a b'=$X push", 'env "a b=$HOME" git push', 'env GIT_DIR=$D git push']) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['any'], cmd);
  }
});

// The shell reads no assignment in a word whose text before the first = comes from a substitution: it expands
// $(echo git push -o)X=1 origin to git push -oX=1 origin, a push (#319).
test('a substitution before a word\'s = makes it the program, not an assignment: the push in it is scanned (#319)', () => {
  const { repo, scan, stage } = pushed();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  const hidden = ['$(echo git push -o)X=1 origin HEAD:main', 'env $(echo git push -o)X=1 origin HEAD:main', '"$(echo git push -o)"X=1 origin HEAD:main', '`echo git push -o`X=1 origin HEAD:main', 'X$(echo)=1 git push origin HEAD:main'];
  for (const cmd of hidden) {
    const res = scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /deploy\.sh:1/, cmd);
  }
  const cwd = tempDir();
  for (const cmd of hidden) assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['any'], cmd);
  // An export whose name a substitution starts may set GIT_DIR, so the push after it is no sure push in this folder.
  for (const cmd of ['export $(echo GIT)_DIR=/o; git push', 'export GIT_DIR=/o; git push']) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => [a.kind, a.sure]), [['any', undefined]], cmd);
  }
  // A substitution after the = keeps the assignment, so the push is read as a push (after env, a quoted one, #323).
  for (const cmd of ['X=$(date) git push', 'env X="$(date)" git push', 'X=a$(date)b git push']) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['push'], cmd);
  }
});

test('push of another branch, --all, a renaming refspec, --tags and --mirror are scanned', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'feat');
  stage('k.txt', `${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'k');
  git(repo, 'tag', 'v1');
  git(repo, 'checkout', '-q', 'main');
  for (const cmd of ['git push origin feat', 'git push --all', 'git push origin feat:main', 'git push origin +feat', 'git push --tags', 'git push origin v1', 'git push --mirror', 'git push origin refs/heads/*:refs/heads/*']) asks(scan(cmd), cmd);
});

test('a secret added while resolving a merge is caught on push', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'side');
  stage('README.md', 'side\n');
  git(repo, 'commit', '-q', '-m', 'side');
  git(repo, 'checkout', '-q', 'main');
  stage('README.md', 'main\n');
  git(repo, 'commit', '-q', '-m', 'main');
  spawnSync('git', ['merge', 'side'], { cwd: repo });
  writeFileSync(join(repo, 'README.md'), `merged ${AWS}\n`);
  git(repo, 'add', 'README.md');
  git(repo, 'commit', '-q', '--no-edit');
  asks(scan('git push origin main'), 'merge');
});

test('the secret-scan switch: off skips the scan, auto lets it through with a warning', () => {
  const off = sandbox({ safety: (repo) => ({ [`repo:${repo}/.git`]: { 'secret-scan': 'off' } }) });
  off.stage('c.js', `${AWS}\n`);
  assert.equal(off.scan('git commit -m x').stdout, '');
  const auto = sandbox({ safety: () => ({ global: { 'secret-scan': 'auto' } }) });
  auto.stage('c.js', `${AWS}\n`);
  const res = auto.scan('git commit -m x');
  assert.equal(res.decision, undefined);
  assert.match(res.out.systemMessage, /c\.js:1/);
});

test('a hand-written secret-scan off with no confirmed log line is ignored', () => {
  const s = sandbox({ handWritten: true, safety: (repo) => ({ global: { 'secret-scan': 'off' }, [`repo:${repo}/.git`]: { 'secret-scan': 'off' } }) });
  s.stage('c.js', `${AWS}\n`);
  asks(s.scan('git commit -m x'), 'hand-written off');
});

test('a repo switch keyed by another folder of the same name does not apply', () => {
  const s = sandbox({ safety: () => ({ 'repo:shop-demo-api': { 'secret-scan': 'off' } }) });
  s.stage('c.js', `${AWS}\n`);
  asks(s.scan('git commit -m x'), 'name-only key');
});

test('push asks per scope; no second ask while the native ask rule matches', () => {
  // Push is auto by default for every user since 2026-11-25.
  const plain = sandbox();
  assert.equal(plain.scan('git push').stdout, '', 'push defaults to auto');
  const asks = () => ({ global: { push: 'ask' } });
  const res = sandbox({ safety: asks }).scan('git push');
  assert.equal(res.decision, 'ask');
  assert.match(res.reason, /push = ask in global/);
  const native = { permissions: { ask: ['Bash(git push *)'] } };
  assert.equal(sandbox({ safety: asks, settings: native }).scan('git push').stdout, '');
  assert.equal(sandbox({ safety: asks, settings: native }).scan('git -C . push').decision, 'ask', 'the native rule does not match -C');
  assert.equal(sandbox({ safety: (repo) => ({ global: { push: 'ask' }, [`repo:${repo}/.git`]: { push: 'auto' } }) }).scan('git push').stdout, '', 'the repo switch comes first');
  assert.equal(sandbox({ safety: () => ({ global: { push: 'off' } }) }).scan('git push').stdout, '');
  assert.equal(sandbox({ safety: () => ({ global: { commit: 'ask' } }) }).scan('git commit -m x').decision, 'ask');
  assert.equal(plain.scan('git commit -m x').stdout, '', 'commit defaults to auto');
});

test('a cut-off safety.json that held a repo push ask still asks before a push', () => {
  const s = sandbox({ safety: (repo) => ({ [`repo:${repo}/.git`]: { push: 'ask' } }) });
  const file = join(s.env.CLAUDE_CONFIG_DIR, 'onscope', 'safety.json');
  assert.equal(s.scan('git push').decision, 'ask', 'the stored ask, while the file parses');
  writeFileSync(file, readFileSync(file, 'utf8').slice(0, 40));
  const res = s.scan('git push');
  assert.equal(res.decision, 'ask', res.stderr);
  assert.match(res.reason, /push = ask in safety\.json \(it does not parse\)/);
  assert.equal(s.scan('git commit -q -m x --allow-empty').stdout, '', 'commit stays at its default');
});

// Review 2026-11-25: a stored push value that is not ask, auto or off read as no switch, so push ran at the
// default auto with no word. It reads as ask, with a one-line warning.
test('a push switch that holds no known value asks, with a one-line warning', () => {
  for (const switches of [{ global: { push: 'Ask' } }, { global: { push: 'always' } }, { global: { push: null } }, { global: { push: 'xyz' } }, { global: 'ask' }]) {
    const res = sandbox({ safety: () => switches, handWritten: true }).scan('git push');
    assert.equal(res.decision, 'ask', JSON.stringify(switches));
    assert.match(res.reason, /^onscope: .* in safety\.json holds .*, so (it|every line there) reads as ask until it is fixed\.$/m, JSON.stringify(switches));
  }
});

// Rule 2: deleting a remote branch asks. Review 2026-11-25: with push auto by default, the hook let it run.
test('a push that can delete a remote branch asks while push is auto, in every spelling', () => {
  const plain = sandbox();
  const DELETES = /^onscope: this git push can delete a branch or tag on the remote, which always asks, also while push = auto by default\.$/m;
  for (const command of ['git push origin --delete old', 'git push -d origin old', 'git push --del origin old', 'git push -fd origin old', 'git push origin :old', 'git push origin +:old', 'git push --prune origin', 'git push --mirror origin']) {
    const res = plain.scan(command);
    assert.equal(res.decision, 'ask', command);
    assert.match(res.reason, DELETES, command);
  }
  for (const command of ['git push origin main', 'git push origin :', 'git push -o d origin main', 'git push -od origin main', 'git push --dry-run origin main']) assert.doesNotMatch(plain.scan(command).stdout, /can delete a branch/, command);
  const off = sandbox({ safety: () => ({ global: { push: 'off' } }) }).scan('git push origin :old');
  assert.equal(off.decision, 'ask', 'push off too');
  assert.match(off.reason, /also while push = off in global\.$/m);
});

// Since 2026-11-25 the defaults are the same for every /setup preset, so a run reads no /setup record for them.
test('the safety defaults read no /setup record: commit and push pass under the default preset', () => {
  const { env, scan } = sandbox();
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'setup-state.json'), JSON.stringify({ version: 1, preset: 'default', original: 'none', added: {} }));
  const res = scan('git commit -q -m x --allow-empty && git push && git push', undefined, { COUNT_READS: 'setup-state.json', NODE_OPTIONS: `--import=${join(ROOT, 'tests', 'fixtures', 'count-reads.mjs')}` });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, '', 'commit auto, push auto');
  assert.match(res.stderr, /reads=0\n/);
});

test('untracked files: symlinks and folders are skipped; big or binary files ask by name', () => {
  const { repo, scan } = sandbox();
  symlinkSync(join(repo, 'nowhere'), join(repo, 'dangling'));
  symlinkSync('/etc', join(repo, 'outside'));
  const res = scan('git add . && git commit -m x');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, '');
  const big = sandbox();
  writeFileSync(join(big.repo, 'dump.sql'), 'x'.repeat(1100 * 1024));
  const r1 = big.scan('git add . && git commit -m x');
  assert.equal(r1.decision, 'ask');
  assert.match(r1.reason, /dump\.sql/);
  const bin = sandbox();
  writeFileSync(join(bin.repo, 'blob.bin'), `a\0b ${AWS}`);
  const r2 = bin.scan('git add . && git commit -m x');
  assert.equal(r2.decision, 'ask');
  assert.match(r2.reason, /blob\.bin/);
});

test('a git error never passes as a clean scan: the scanner exits 2', () => {
  const { home, scan } = sandbox();
  const gone = scan(`GIT_DIR=${join(home, 'none')}/.git git commit -m x`, home);
  assert.equal(gone.code, 2);
  assert.match(gone.stderr, /could not run/);
  assert.equal(scan('git commit -m x', join(home, 'no-such-dir')).code, 2);
});

test('a commit in a repo with no commits yet is scanned', () => {
  const home = tempDir();
  const repo = join(home, 'fresh');
  mkdirSync(repo);
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'k.txt'), `${AWS}\n`);
  git(repo, 'add', 'k.txt');
  const res = run('scripts/secret-scan.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'c') }, input: JSON.stringify({ cwd: repo, tool_input: { command: 'git commit -am x' } }) });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /k\.txt:1/);
  const push = run('scripts/secret-scan.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'c'), }, input: JSON.stringify({ cwd: repo, tool_input: { command: 'git push origin main' } }) });
  assert.equal(push.code, 0, push.stderr);
});

// F2 of docs/spikes/security-pass.md: a background worker in bypassPermissions never sees a
// systemMessage, so a credential hit is a deny whose reason Claude reads. A switch ask stays silent
// (owner decision 2026-11-02), and so does the "could not run" line.
const bypass = (s, command, cwd = s.repo) => {
  const res = runEntry({ env: s.env, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', permission_mode: 'bypassPermissions', tool_input: { command } }) });
  const out = res.code === 0 && res.stdout.trim() ? JSON.parse(res.stdout) : {};
  return { ...res, out, decision: out.hookSpecificOutput?.permissionDecision, reason: out.hookSpecificOutput?.permissionDecisionReason ?? '' };
};

test('bypassPermissions: a credential hit on commit or push is a deny with the reason, never echoed', () => {
  const s = pushed();
  s.stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  const commit = bypass(s, 'git commit -m deploy');
  assert.equal(commit.decision, 'deny', commit.stdout);
  assert.match(commit.reason, /credential at deploy\.sh:1/);
  assert.ok(!commit.stdout.includes(AWS), 'the secret must not be echoed');
  git(s.repo, 'commit', '-q', '-m', 'deploy');
  const push = bypass(s, 'git push origin HEAD:main');
  assert.equal(push.decision, 'deny', push.stdout);
  assert.match(push.reason, /credential at deploy\.sh:1/);
  assert.doesNotMatch(push.reason, /push asks first/, 'the switch ask is not part of the deny');
});

test('bypassPermissions: a credential found before the scan runs out of time is still a deny', () => {
  const s = sandbox();
  s.stage('config.js', `const key = "${AWS}";\n`);
  const slow = join(s.home, 'slowrepo');
  mkdirSync(slow);
  git(slow, 'init', '-q');
  const bin = join(s.home, 'bin');
  mkdirSync(bin);
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  // #440: the order, not the speed. The slow repo's scan calls (the only ones passing core.attributesFile=/dev/null)
  // hold until the scan's own timer kills them, so the slow repo always runs out of time, however long the budget,
  // and only after the first repo was scanned. The safety lookups stay plain git. The budget is far above what the
  // first repo takes on a loaded machine (about 2 s with 24 of these runs at once; 0.25 s alone).
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$(pwd) $*" in *slowrepo*core.attributesFile=/dev/null*) exec sleep 120 ;; esac\nexec ${real} "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', cwd: s.repo, tool_name: 'Bash', permission_mode: 'bypassPermissions', tool_input: { command: `git commit -m x && git -C ${slow} commit -m y` } });
  const res = runEntry({ env: { ...s.env, ONSCOPE_SCAN_BUDGET_MS: '8000' }, PATH: `${bin}:${process.env.PATH}`, input });
  assert.equal(res.code, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.hookSpecificOutput?.permissionDecision, 'deny', res.stdout);
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /credential at config\.js:1[\s\S]*ran out of time/);
});

test('bypassPermissions: a switch ask or a scan that could not run stays a silent systemMessage; an auto credential stays a warning', () => {
  const s = pushed({ safety: () => ({ global: { push: 'ask' } }) });
  const push = bypass(s, 'git push origin HEAD:main');
  assert.equal(push.decision, undefined, push.stdout);
  assert.match(push.out.systemMessage, /push asks first.*bypassPermissions: not asked/);
  const auto = sandbox({ safety: () => ({ global: { 'secret-scan': 'auto' } }) });
  auto.stage('c.js', `${AWS}\n`);
  const warned = bypass(auto, 'git commit -m x');
  assert.equal(warned.decision, undefined, warned.stdout);
  assert.match(warned.out.systemMessage, /c\.js:1/);
  const gone = bypass(s, `GIT_DIR=${join(s.home, 'none')}/.git git commit -m x`, s.home);
  assert.equal(gone.code, 0, gone.stderr);
  assert.equal(gone.decision, undefined);
  assert.match(gone.out.systemMessage, /^onscope secret scan could not run \(.+\); not blocked in bypassPermissions\.$/);
});

test('git push scans the commits the pushed remote lacks, even when a mirror already has them', () => {
  const { repo, scan, stage } = pushed();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  // The commit went to an internal mirror first: only refs/remotes/backup/* has it.
  git(repo, 'remote', 'add', 'backup', 'https://gitlab.example.invalid/me/r.git');
  git(repo, 'update-ref', 'refs/remotes/backup/main', 'HEAD');
  for (const cmd of ['git push origin HEAD:main', 'git push origin main', 'git push', 'git config user.name x && git push origin main']) {
    const res = scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /deploy\.sh:1/, cmd);
  }
  // A mirror named origin/m keeps its refs under refs/remotes/origin/m/: they are not origin's
  // (git remote add refuses that name only once origin exists; a config line or the other order makes it).
  git(repo, 'config', 'remote.origin/m.url', 'https://gitlab.example.invalid/me/m.git');
  git(repo, 'update-ref', 'refs/remotes/origin/m/fix/x', 'HEAD');
  assert.match(scan('git push origin main').reason, /deploy\.sh:1/, 'mirror named origin/m');
  // The branch's own pushRemote is the target of a plain git push.
  git(repo, 'config', 'branch.main.pushRemote', 'backup');
  assert.doesNotMatch(scan('git push').reason, /secret scan/, 'backup already has it');
  // Pushing to the mirror itself sends nothing new.
  assert.doesNotMatch(scan('git push backup main').reason, /secret scan/, 'the mirror has it');
  // Once the pushed remote has the commit, it is not scanned again.
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.doesNotMatch(scan('git push origin main').reason, /secret scan/, 'origin has it');
  // A remote this clone never fetched holds none of it as far as this clone can see: what origin has is read again (#395).
  git(repo, 'remote', 'add', 'fresh', 'https://example.invalid/x.git');
  assert.match(scan('git push fresh main').reason, /deploy\.sh:1/, 'never fetched: origin\'s commits go there too');
});

// #303: a tag the line makes before pushing it does not exist yet when the line is read.
test('a tag made earlier on the line is scanned for what origin lacks, not every branch and tag', () => {
  const { repo, scan, stage } = pushed();
  // A made-up fixture on an old local branch whose work reached main as another (squashed) commit.
  git(repo, 'checkout', '-q', '-b', 'old-work');
  stage('tests/fixture.test.mjs', `const key = '${AWS}';\n`);
  git(repo, 'commit', '-q', '-m', 'old');
  git(repo, 'checkout', '-q', 'main');
  stage('CHANGELOG.md', 'release\n');
  git(repo, 'commit', '-q', '-m', 'release');
  const line = 'git push origin HEAD:release && git push origin HEAD:main && git tag -s v0.0.0-example -m x HEAD && git push origin v0.0.0-example';
  for (const cmd of [line, 'git tag v0.0.0-example && git push origin refs/tags/v0.0.0-example', 'git tag -a -m "r 1" v0.0.0-example main && git push origin v0.0.0-example']) {
    assert.doesNotMatch(scan(cmd).reason, /credential/, cmd);
  }
  // Read-only plumbing between the tag and its push moves nothing (#794): the tag is still read alone.
  for (const read of ['merge-base --is-ancestor main old-work', 'show-branch main old-work', 'whatchanged -1', 'verify-commit HEAD', 'verify-tag v0', 'diff-tree -r HEAD']) {
    const cmd = `git tag v0.0.0-example && git ${read}; git push origin v0.0.0-example`;
    assert.doesNotMatch(scan(cmd).reason, /credential/, cmd);
  }
  // A step that may move HEAD or the tag, or a tag step it cannot read, keeps the wide scan.
  for (const cmd of ['git merge old-work && git tag v0.0.0-example && git push origin v0.0.0-example', 'git tag v0.0.0-example && ./retag.sh && git push origin v0.0.0-example', 'git tag $T && git push origin v0.0.0-example', 'git fetch -q origin && git tag v0.0.0-example HEAD && git push origin v0.0.0-example', 'git tag v0.0.0-example && git tag -d v0.0.0-example && git push origin v0.0.0-example']) {
    assert.match(scan(cmd).reason, /fixture\.test\.mjs:1/, cmd);
  }
  // A tag on a commit origin lacks is still scanned.
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  const res = scan('git push origin HEAD:release && git tag v0.0.0-new && git push origin v0.0.0-new');
  assert.match(res.reason, /deploy\.sh:1/);
  assert.doesNotMatch(res.reason, /fixture\.test\.mjs/);
  assert.match(scan('git tag v0.0.0-old old-work && git push origin v0.0.0-old').reason, /fixture\.test\.mjs:1/, 'a tag on the old branch sends it');
  // The name made twice: the second may fail and leave the first. --tags and --follow-tags send it too.
  git(repo, 'reset', '-q', '--hard', 'HEAD~1');
  for (const cmd of ['git tag v1 old-work; git tag v1 HEAD; git push origin v1', 'git tag v1 old-work || git tag v1 HEAD; git push origin v1', 'git tag v1 old-work && git push origin --tags', 'git tag v1 old-work && git push --follow-tags origin main', 'git tag v1 old-work && git push --mirror origin']) {
    assert.match(scan(cmd).reason, /fixture\.test\.mjs:1/, cmd);
  }
  // A push to this repo itself moves its tags and branches: a secret only an internal mirror has
  // is still scanned when the tag goes to origin.
  git(repo, 'checkout', '-q', '-b', 'internal');
  stage('internal.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'internal');
  git(repo, 'remote', 'add', 'mirror', 'https://gitlab.example.invalid/me/r.git');
  git(repo, 'update-ref', 'refs/remotes/mirror/internal', 'HEAD');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'branch', 'rel');
  git(repo, 'remote', 'add', 'self', repo);
  for (const cmd of ['git tag v9 && git push -f . +internal:refs/tags/v9 && git push origin v9', 'git push . +internal:refs/heads/rel && git tag v9 rel && git push origin v9', 'git tag v9 && git push -f self +internal:refs/tags/v9 && git push origin v9']) {
    assert.match(scan(cmd).reason, /internal\.sh:1/, cmd);
  }
  assert.doesNotMatch(scan('git push mirror HEAD:main && git tag v9 && git push origin v9').reason, /credential/, 'a push to another repo moves nothing here');
  // A target that names a tag the line made or moved reads that tag's new commit when it runs.
  git(repo, 'tag', 'v1');
  for (const cmd of ['git tag -f v1 internal && git tag v9 v1 && git push origin v9', 'git tag -f v1 internal && git tag v9 tags/v1 && git push origin v9', 'git tag -f rel internal && git tag v9 rel && git push origin v9']) {
    assert.match(scan(cmd).reason, /internal\.sh:1/, cmd);
  }
  // git tag takes refs/tags/v1 as the name itself (refs/tags/refs/tags/v1): it is not tag v1.
  assert.doesNotMatch(scan('git tag refs/tags/v1 internal && git push origin v1').reason, /credential/);
});

// A release line reads a config key, pulls or fetches from the network remote and prints with sed before its
// tag step (incidents 2026-11-17 and 2026-11-19): none moves a ref to a commit only this machine has.
test('a config read, a pull or fetch from a network remote, set and sed -n keep the tag made on the line', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'old-work');
  stage('tests/fixture.test.mjs', `const key = '${AWS}';\n`);
  git(repo, 'commit', '-q', '-m', 'old');
  git(repo, 'checkout', '-q', 'main');
  const local = git(repo, 'remote', 'get-url', 'origin').trim();
  git(repo, 'remote', 'set-url', 'origin', 'https://git.example.invalid/me/r.git');
  git(repo, 'remote', 'add', 'near', local);
  for (const cmd of ['set -e; git config user.name; git tag -s v1 -m "r 1" HEAD; git cat-file -p v1 | sed -n 3,4p; git push origin v1', 'git config --global --get user.email && git config --bool commit.gpgsign && git tag v1 && git push origin v1', 'git pull -q --ff-only; git tag -s v1 -m x origin/main && git push origin v1', 'git fetch -q; git tag v1 HEAD && git push origin v1', 'git fetch -q origin main && git tag v1 && git push origin v1']) {
    assert.doesNotMatch(scan(cmd).reason, /credential/, cmd);
  }
  // A config write, a fetch from a repo on this machine, sed that may write, or a tag on the old branch keep it wide.
  for (const cmd of ['git config user.name x; git tag v1 && git push origin v1', 'git fetch -q near; git tag v1 && git push origin v1', 'git fetch -q --all; git tag v1 && git push origin v1', 'git tag v1 && sed -i s/a/b/ x && git push origin v1', 'git pull -q; git tag v1 old-work && git push origin v1']) {
    assert.match(scan(cmd).reason, /fixture\.test\.mjs:1/, cmd);
  }
});

// #354: a tag made on a remote-tracking ref (git tag -s v1 -m m origin/main) sends what that ref names, which the
// remote has; only a push earlier on the line can move the ref before the tag step reads it.
test('a tag made on a remote-tracking ref is scanned for what origin lacks, not every branch and tag', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'old-pr');
  stage('tests/fixture.test.mjs', `const key = '${AWS}';\n`);
  git(repo, 'commit', '-q', '-m', 'old');
  git(repo, 'checkout', '-q', 'main');
  for (const cmd of ['git -c user.name=X -c user.email=x@example.invalid tag -s v9.9.9 -m m origin/main && git push origin v9.9.9', 'git tag v9 refs/remotes/origin/main && git push origin v9']) {
    assert.doesNotMatch(scan(cmd).reason, /credential/, cmd);
  }
  // A push to a mirror that has old-pr moves mirror/main there before the tag step reads it.
  git(repo, 'remote', 'add', 'mirror', 'https://gitlab.example.invalid/me/r.git');
  git(repo, 'update-ref', 'refs/remotes/mirror/main', 'main');
  git(repo, 'update-ref', 'refs/remotes/mirror/old-pr', 'old-pr');
  assert.match(scan('git push mirror old-pr:main && git tag v9 mirror/main && git push origin v9').reason, /fixture\.test\.mjs:1/);
  assert.doesNotMatch(scan('git push mirror old-pr:main').reason, /credential/, 'the mirror has old-pr');});

// #688: a release line (cd, git tag at a commit id, a read of the tag, the gh token, GH_TOKEN=… git push of the tag)
// dropped the line's tag tracking at its gh step, so the push scanned every local branch and tag, and a fixture on an
// unpushed branch the tag does not contain stopped it. Only a call whose every step is on releaseLine's list is read
// so; any other reads as before.
test('a release line pushing a tag is scanned for what the tag reaches; any other line as before', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'fix/example');
  stage('tests/fixture.test.mjs', `const key = '${AWS}';\n`);
  git(repo, 'commit', '-q', '-m', 'old');
  git(repo, 'checkout', '-q', 'main');
  stage('CHANGELOG.md', 'release\n');
  git(repo, 'commit', '-q', '-m', 'release');
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'tag', 'v0');
  const sha = git(repo, 'rev-parse', 'main').trim();
  const gh = 't="$(gh auth token -u example)" && GH_TOKEN="$t" git push origin v1';
  // Each row pins one entry of the list: without it the row reads as before, and the gh step scans every branch.
  for (const cmd of [
    `cd ${repo} && git tag -s v1 ${sha} -m "example 1.2.3" && git cat-file -p v1 | head -4 && ${gh} 2>&1 | tail -3`,
    `git tag -a v1 main -m x && git show -s v1 | tail -n 2 && ${gh}`,
    `git tag -F CHANGELOG.md v1 ${sha} && git log -1 v1 | grep -q release && ${gh}`,
    `git tag v1 v0 && git status && ${gh}`,
    `git tag v1 && git rev-parse v1; git describe v1; git for-each-ref refs/tags; git ls-remote origin\n${gh}`,
    `git tag -a v1 -m x && t="$(gh auth token -u example)" && GH_TOKEN="$t" git push -q origin tag v1 main 2>&1 | head -n 5`,
    'git push origin tag v0',
  ]) assert.doesNotMatch(scan(cmd).reason, /credential/, cmd);
  // Over a secret commit, or off the list (read as before: every branch, with the unpushed one), it stops.
  for (const cmd of [
    `git tag v1 fix/example && ${gh}`,
    `git tag v1 ${sha} && git push origin tag v1 fix/example`,
    'git push origin tag fix/example',
    'git push origin fix/example',
    // The round 4 bypasses: a wrapper word, a rebase exec, a fetch through git remote, a variable, any other program.
    `time H=$(git rev-parse main) && git tag v1 $H && ${gh}`,
    `git tag v1 main && git rebase -qx "git tag -f v1 fix/example" main && ${gh}`,
    `git tag v1 main && git rebase --exec="git tag -f v1 fix/example" main && ${gh}`,
    `git tag v1 main && git remote -v update && ${gh}`,
    `git tag v1 main && gh example && git push origin v1`,
    `git tag v1 main && time ${gh}`,
    `cd ${repo} && cd ${repo} && git tag v1 main && ${gh}`,
    `git tag v1 main && git cat-file -p v1 | sh && ${gh}`,
    `git tag v1 main && ${gh} 2>&1 | sh`,
    `git tag v1 main && ${gh} 2>&1 > out.log`,
    // Steps main reads as moving no tag, still off the list: the line reads as main, with the gh step wide.
    `git tag -f v1 main && ${gh}`,
    `git tag v1 main && echo push origin v1 && ${gh}`,
    `git tag v1 main && git diff origin main && ${gh}`,
    `git tag v1 main && git log -1 "$REF" && ${gh}`,
    `git tag v1 main && git log -1 | wc -l && ${gh}`,
    `git tag v1 main | head && ${gh}`,
    'echo release && git push origin tag v0',
  ]) assert.match(scan(cmd).reason, /fixture\.test\.mjs:1/, cmd);
  assert.doesNotMatch(scan('git push origin main').reason, /credential/);
});

// #314: a push from a worktree the same line adds, often through a variable (W=…; cd $W), was read
// in the old checkout: a push word or a tag it could not resolve there scanned every branch and tag.
test('a push from a worktree the line adds sends that commit, not every unpushed local branch', () => {
  const { home, repo, scan, stage } = pushed();
  // A made-up fixture on an old local branch that no push here sends.
  git(repo, 'checkout', '-q', '-b', 'old-work');
  stage('tests/fixture.test.mjs', `const key = '${AWS}';\n`);
  git(repo, 'commit', '-q', '-m', 'old');
  git(repo, 'checkout', '-q', 'main');
  stage('CHANGELOG.md', 'release\n');
  git(repo, 'commit', '-q', '-m', 'release');
  const sha = git(repo, 'rev-parse', 'HEAD').trim();
  const wt = join(home, 'wt');
  git(repo, 'branch', 'side', 'main');
  // A worktree there is already, at the old branch.
  const old = join(home, 'old');
  git(repo, 'worktree', 'add', '-q', old, 'old-work');
  const clean = (cmd) => {
    const res = scan(cmd);
    assert.equal(res.code, 0, `${cmd}: ${res.stderr}`);
    assert.doesNotMatch(res.reason, /credential|fixture/, cmd);
  };
  clean(`git worktree add --detach ${wt} main && cd ${wt} && git commit --allow-empty -m msg && git push origin HEAD:fix/example`);
  clean(`git -C ${repo} worktree add -q -b fix/x ${wt} && git -C ${wt} push origin fix/x`);
  // The release line of the issue: a scratch folder in a variable, pushes, a tag made there.
  clean(`cd ${repo} && S=${home} && W=$S/m300 && git worktree add -q --detach $W ${sha} && cd $W && git push -q --force-with-lease=release:${sha} origin HEAD:release 2>&1 | tail -2 && git push -q origin HEAD:main 2>&1 | tail -2 && git tag -a v0.0.0-example -m "r 1" HEAD && git tag -l v0.0.0-example | grep -c v0 ; git push -q origin v0.0.0-example 2>&1 | tail -2; cd ${repo} && git worktree remove $W`);
  // The merge line: the branch name from a command, a rebase and a squash commit in the new worktree.
  clean(`H=${sha} && git fetch -q origin && B=$(echo fix/x) && git worktree add -q --detach ${home}/m310 $H && cd ${home}/m310 && git rebase -q origin/main && git reset -q --soft origin/main && git commit -q -m "fix: x" && git push --force-with-lease=$B:$H origin HEAD:$B 2>&1 | tail -4`);
  // What the new worktree does send is still scanned: its own start, a branch merged or rebased in there.
  const hits = (cmd) => assert.match(scan(cmd).reason, /fixture\.test\.mjs:1/, cmd);
  hits(`git worktree add --detach ${wt} old-work && cd ${wt} && git push origin HEAD:x`);
  hits(`W=${wt} && git worktree add --detach $W old-work && cd $W && git push origin HEAD:x`);
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git merge -q old-work && git push origin HEAD:x`);
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git rebase -q --onto old-work main && git push origin HEAD:x`);
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git tag v9 old-work && git push origin v9`);
  // A branch the worktree checks out, or makes, holds what a step there brings in, by any of its names.
  hits(`git worktree add ${wt} side && cd ${wt} && git merge -q old-work && git push origin side:x`);
  clean(`git worktree add -b fix/y ${wt} main && cd ${wt} && git tag v9 refs/heads/fix/y && git push origin v9`);
  // An add that fails (its folder is there) or may have failed (a ; or || since) leaves the step in the folder it was in.
  hits(`git worktree add --detach ${old} main && cd ${old} && git push origin HEAD:x`);
  hits(`cd ${old} && git worktree add --detach ${wt} main ; cd ${wt} && git push origin HEAD:x`);
  hits(`cd ${old} && git worktree add --detach ${wt} main || true && cd ${wt} && git push origin HEAD:x`);
  // A step there it cannot read, or a tag that may move after it was made, keeps the wide scan.
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git pull -q && git push origin HEAD:x`);
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git merge $X && git push origin HEAD:x`);
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git tag v9 && ./retag.sh && git push origin v9`);
  hits(`git worktree add ${wt} && cd ${wt} && git push origin HEAD:x`);
  // A variable given two values is not followed: the folder stays unknown, and that asks.
  const twice = scan(`W=${wt}; W=${repo}2; git worktree add --detach $W main && cd $W && git push origin HEAD:x`);
  assert.equal(twice.decision, 'ask');
  assert.match(twice.reason, /expansion/);
  // So is one set after an && once a ; is past: the shell may have skipped it.
  assert.match(scan(`true && W=${old}; cd $W && git push origin HEAD:x`).reason, /through an expansion/);
  hits(`true && W=${old} && cd $W && git push origin HEAD:x`);
  // A folder the line makes some other way cannot be read before it exists: it asks, it does not pass.
  for (const make of [`git clone -q ${join(home, 'remote.git')} ${home}/c`, `mkdir -p ${home}/c`]) {
    const res = scan(`${make} && cd ${home}/c && git push origin HEAD:x`);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.decision, 'ask');
    assert.match(res.reason, /does not exist yet/);
  }
  // An older commit of the worktree's HEAD is in what the start commit holds.
  hits(`git worktree add --detach ${wt} old-work && cd ${wt} && git push origin HEAD~0:x`);
  // An empty folder takes the add as a new one.
  const empty = join(home, 'empty');
  mkdirSync(empty);
  hits(`git worktree add --detach ${empty} old-work && cd ${empty} && git push origin HEAD:x`);
  clean(`git worktree add --detach ${empty} main && cd ${empty} && git push origin HEAD:x`);
  // A cd to a folder not there fails: past a ; the push runs where the shell stayed.
  hits(`cd ${home}/nope; git push origin old-work:x`);
  // After a second cd, a failed add leaves the shell where that cd went.
  hits(`git worktree add --detach ${wt} main; cd ${old}; cd ${wt}; git push origin HEAD:x`);
  // A 2>&1 is no ; : the add ran, so the push sends only the worktree's commit.
  clean(`cd ${old} && git worktree add --detach ${wt} main 2>&1 && cd ${wt} && git push origin HEAD:x`);
  // A value set in a pipe, a background step or a function body is not followed.
  for (const set of [`W=${old} | cat;`, `W=${old} &`, `f() { W=${old}; };`]) assert.match(scan(`${set} cd $W && git push origin HEAD:x`).reason, /through an expansion/, set);
  // A value with a blank splits into more words when the shell reads it.
  hits(`R='origin old-work:x' && git push $R`);
  // A glob in the worktree's folder may name another folder.
  assert.match(scan(`git worktree add --detach ${home}/ol? main && cd ${home}/ol? && git push origin HEAD:x`).reason, /fixture\.test\.mjs:1|does not exist yet/);
  // A sh -c body there is read there too, and where the shell was if the add may have failed.
  hits(`git worktree add --detach ${wt} main && sh -c 'cd ${wt} && git merge -q old-work' && cd ${wt} && git push origin HEAD:x`);
  hits(`cd ${old} && git worktree add --detach ${wt} main; sh -c 'cd ${wt} && git push origin HEAD:x'`);
  // Another program on the line may write a file into the new worktree that a commit there takes: that asks.
  const key = `"AKIA"+"${AWS.slice(4)}"`;
  for (const write of [`node -e 'require("fs").writeFileSync("k.txt",${key})'`, `printf x > ${wt}/k.txt`, `git show main:README.md > ${wt}/k.txt`]) {
    const res = scan(`git worktree add --detach ${wt} HEAD && cd ${wt} && ${write} && git add k.txt && git commit -q -m x && git push origin HEAD:refs/heads/probe`);
    assert.equal(res.decision, 'ask', write);
    assert.match(res.reason, /may change the new worktree|writes files the scan cannot see/, write);
  }
  // So does a git step there it cannot follow: the commits it makes are not there to read yet.
  assert.match(scan(`git worktree add --detach ${wt} main && cd ${wt} && git pull -q && git push origin HEAD:x`).reason, /may change the new worktree/);
  // The master's merge flow: only git there, and a node_modules link.
  clean(`git worktree add -q --detach ${wt} ${sha} && cd ${wt} && ln -s ${repo}/node_modules node_modules && git rebase -q origin/main && git reset -q --soft origin/main && git commit -q -m "fix: x (#1)" && git log --oneline -1 && git diff --stat HEAD~1 && git push origin HEAD:main`);
  // A quoted name before the = is still an assignment, not a crash.
  assert.equal(scan(`A"B"=1; git push origin HEAD:x`).code, 0);
});

// After env a word is an argument, so an unquoted expansion after its = splits it into the program: env
// A=$(echo ' git push') runs env A= git push. A quoted or escaped = is no assignment: "X=1" git push runs the program
// X=1, so the line is no sure push (#323).
test('an env word split by an expansion after its =, and a quoted =, are no assignment: the line is unsure (#323)', () => {
  const cwd = tempDir();
  for (const cmd of [`env A=$(echo ' git push')`, `env A=$X git push`, `env X=$(date) git push`, `"X=1" git push`, `X\\=1 git push`, `'GIT_DIR=/o' git push`, `GIT_DIR+=/o git push`, `GIT_DIR[0]=/o git push`]) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['any'], cmd);
  }
  // A value read earlier on the line has no blank, so it does not split.
  for (const cmd of [`X=1; env A=$X git push`, `env A="$X" git push`, `X=1 git push`]) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind).filter((k) => k !== 'other'), ['push'], cmd);
  }
});

// #395: git routes that stage an ignored file or send a secret by a way the commit and push scan did not read.
test('update-index --add, an abbreviated --force and a forcing alias take an ignored file; a look-alike that adds none passes', () => {
  const ignored = () => {
    const s = sandbox();
    writeFileSync(join(s.repo, '.gitignore'), '.env\n');
    git(s.repo, 'add', '.gitignore');
    git(s.repo, 'commit', '-q', '-m', 'ignore');
    writeFileSync(join(s.repo, '.env'), `AWS_ACCESS_KEY_ID=${AWS}\n`);
    return s;
  };
  for (const cmd of ['git update-index --add .env && git commit -m x', 'git update-index --add -- .env && git commit -m x', 'git add --forc .env && git commit -m x', 'git add --fo .env && git commit -m x',
    'git config alias.ad "add -f" && git ad .env && git commit -m x', "git config alias.ad 'add --forc' && git ad .env && git commit -m x"]) {
    const res = ignored().scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /\.env:1/, cmd);
  }
  for (const body of ['add -f', 'add --forc']) {
    const s = ignored();
    git(s.repo, 'config', 'alias.ad', body);
    asks(s.scan('git ad .env && git commit -m x'), body);
  }
  // Look-alikes: update-index of another file, an add that does not force, an alias without force.
  const s = ignored();
  writeFileSync(join(s.repo, 'notes.txt'), 'hello\n');
  git(s.repo, 'config', 'alias.ad', 'add');
  for (const cmd of ['git update-index --add notes.txt && git commit -m x', 'git add --dry-run . && git commit -m x', 'git add . && git commit -m x', 'git ad . && git commit -m x']) {
    assert.equal(s.scan(cmd).stdout, '', cmd);
  }
  // A force that goes with no add (rm -rf, push -f) beside a step it cannot read does not take the ignored file.
  for (const cmd of ['rm -rf dist && git config user.name bot && git commit -m x', 'git config user.name bot && git commit -m x && git push -f']) {
    assert.doesNotMatch(s.scan(cmd).reason, /\.env/, cmd);
  }
});

test('a pushed annotated tag\'s message is scanned; a clean or lightweight tag is not a finding', () => {
  const { repo, scan } = pushed();
  git(repo, 'tag', '-a', 'v1', '-m', `release ${AWS}`);
  for (const cmd of ['git push origin v1', 'git push origin refs/tags/v1', 'git push --tags origin', 'git push --follow-tags origin main', 'git push --mirror origin']) {
    const res = scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /the message of tag v1/, cmd);
  }
  git(repo, 'tag', '-d', 'v1');
  git(repo, 'tag', '-a', 'v2', '-m', 'release two');
  git(repo, 'tag', 'v3');
  for (const cmd of ['git push origin v2', 'git push origin v3', 'git push --tags origin']) assert.doesNotMatch(scan(cmd).reason, /secret scan/, cmd);
});

test('a pushed notes ref is scanned; a clean note passes', () => {
  const { repo, scan } = pushed();
  git(repo, 'notes', 'add', '-m', 'reviewed');
  assert.doesNotMatch(scan('git push origin refs/notes/commits').reason, /secret scan/, 'a clean note');
  git(repo, 'notes', 'add', '-f', '-m', `key ${AWS}`);
  asks(scan('git push origin refs/notes/commits'), 'a note with a key');
});

test('commits origin has are scanned again when they go to a second remote; once it has them they pass', () => {
  const { home, repo, scan, stage } = pushed();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  git(repo, 'push', '-q', 'origin', 'main');
  assert.doesNotMatch(scan('git push origin main').reason, /secret scan/, 'origin has it');
  const fork = join(home, 'fork.git');
  git(home, 'init', '-q', '--bare', fork);
  git(repo, 'remote', 'add', 'fork', fork);
  for (const cmd of ['git push fork main', 'git push --mirror fork', `git push ${fork} main`]) {
    const res = scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /deploy\.sh:1/, cmd);
  }
  // The origin URL itself reads as origin.
  assert.doesNotMatch(scan(`git push ${join(home, 'remote.git')} main`).reason, /secret scan/, 'origin by its URL');
  // A URL no configured remote has knows nothing of what it holds: the commits are read again.
  const bare = join(home, 'bare.git');
  git(home, 'init', '-q', '--bare', bare);
  assert.match(scan(`git push ${bare} main`).reason, /deploy\.sh:1/, 'a URL no remote has');
  git(repo, 'push', '-q', 'fork', 'main');
  assert.doesNotMatch(scan('git push fork main').reason, /secret scan/, 'the fork has it now');
  // A push that names no target, where git's pick is no configured remote, still leaves out what every remote has.
  git(repo, 'remote', 'rename', 'origin', 'upstream');
  git(repo, 'remote', 'remove', 'fork');
  git(repo, 'checkout', '-q', '-b', 'topic');
  assert.doesNotMatch(scan('git push').reason, /deploy\.sh/, 'no target named, no origin');
});

// #437: git add <file> && git commit in one command. The scan runs before the add, so the index still holds the
// old version of the file; what the commit takes for a file the add names is its working-tree version.
test('a git add on the same line that names a fixed file judges its working-tree version, not the old staged one (#437)', () => {
  const { repo, stage, scan } = sandbox();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  asks(scan('git commit -m x'), 'the staged credential');
  writeFileSync(join(repo, 'deploy.sh'), 'export AWS_KEY="$AWS_KEY"\n');
  const fixed = scan('git add deploy.sh && git commit -m x');
  assert.equal(fixed.code, 0, fixed.stderr);
  assert.equal(fixed.stdout, '', 'the fixed file passes');
  mkdirSync(join(repo, 'sub'));
  const below = scan('git add ../deploy.sh && git commit -m x', join(repo, 'sub'));
  assert.equal(below.stdout, '', 'a relative path from a subfolder');
  // A staged file the add does not name is still read as staged, and a named file whose working tree holds one is caught.
  stage('other.sh', `export GH=${GH}\n`);
  const other = scan('git add deploy.sh && git commit -m x');
  asks(other, 'staged file the add does not name');
  assert.match(other.reason, /other\.sh:1/);
  assert.doesNotMatch(other.reason, /deploy\.sh/);
  writeFileSync(join(repo, 'deploy.sh'), `export AWS_KEY=${AWS}\n`);
  assert.match(scan('git add deploy.sh && git commit -m x').reason, /deploy\.sh:1/, 'the working tree the add takes');
  // A glob the scan cannot match the way the shell does reads the staged version, as before.
  git(repo, 'add', 'deploy.sh');
  writeFileSync(join(repo, 'deploy.sh'), 'fine\n');
  assert.match(scan("git add '*.sh' && git commit -m x").reason, /deploy\.sh:1/, 'a git glob');
  // An add that may stage less than the working tree leaves the staged version in the commit (review).
  // A negated add (! git add) lets the commit run when it failed (code review).
  for (const add of ['git add -n deploy.sh', 'git add --dry-run deploy.sh', 'git add -N deploy.sh', 'git add --refresh deploy.sh', 'git add -vp deploy.sh', 'git add --patch deploy.sh', '! git add deploy.sh missing.txt', 'git add deploy.sh && git apply --cached x.patch']) {
    assert.match(scan(`${add} && git commit -m x`).reason, /deploy\.sh:1/, add);
  }
  // A commit on another index or tree than the add's takes what that one holds (security review).
  const otherIndex = { ...process.env, GIT_INDEX_FILE: join(repo, '.git', 'other') };
  writeFileSync(join(repo, 'deploy.sh'), `export AWS_KEY=${AWS}\n`);
  assert.equal(spawnSync('git', ['add', 'deploy.sh'], { cwd: repo, env: otherIndex }).status, 0);
  writeFileSync(join(repo, 'deploy.sh'), 'fine\n');
  for (const line of ['git add deploy.sh && GIT_INDEX_FILE=.git/other git commit -m x', 'git add deploy.sh && env GIT_INDEX_FILE=.git/other git commit -m x', 'GIT_INDEX_FILE=.git/other git add -A && git commit -m x']) {
    assert.match(scan(line).reason ?? '', /deploy\.sh:1/, line);
  }
  assert.equal(scan('GIT_INDEX_FILE=.git/other git add deploy.sh && GIT_INDEX_FILE=.git/other git commit -m x').stdout, '', 'the same index on both');
  // A named path git reads against another work tree (--work-tree from outside it) is not read by name (code review).
  const outside = tempDir('secret-scan-outside');
  writeFileSync(join(outside, 'deploy.sh'), 'fine\n');
  const wt = `git --git-dir=${join(repo, '.git')} --work-tree=${repo}`;
  assert.match(scan(`${wt} add deploy.sh && ${wt} commit -m x`, outside).reason ?? '', /deploy\.sh:1/, 'a work tree from outside');
});

test('a git add of the whole tree joined by && judges the working tree; an add the commit may run without reads the staged version and says so (#437)', () => {
  const { repo, stage, scan } = sandbox();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  writeFileSync(join(repo, 'deploy.sh'), 'fine\n');
  mkdirSync(join(repo, 'sub'));
  for (const add of ['git add -A', 'git add --all', 'git add -u', 'git add .', 'git add :/', 'git add -A .']) {
    const res = scan(`${add} && git commit -m x`);
    assert.equal(res.stdout, '', `${add}: ${res.stdout}`);
  }
  // An add that leaves removals unstaged keeps a staged file deleted from the working tree (code review).
  rmSync(join(repo, 'deploy.sh'));
  for (const add of ['git add --no-all .', 'git add --ignore-removal .']) assert.match(scan(`${add} && git commit -m x`).reason ?? '', /deploy\.sh:1/, add);
  writeFileSync(join(repo, 'deploy.sh'), 'fine\n');
  assert.equal(scan('git add :/ && git commit -m x', join(repo, 'sub')).stdout, '', ':/ from a subfolder');
  // The whole tree's working tree is still read: a credential there is caught.
  writeFileSync(join(repo, 'sub', 'new.sh'), `export GH=${GH}\n`);
  assert.match(scan('git add -A && git commit -m x').reason, /new\.sh:1/, 'an untracked file -A takes');
  rmSync(join(repo, 'sub', 'new.sh'));
  // A . in a subfolder, an add the commit runs without (; || & a pipe, a group), one after the commit, a missing path
  // that fails the add: the staged version is what may be committed.
  const staged = [
    ['git add . && git commit -m x', join(repo, 'sub')],
    ['git add deploy.sh ; git commit -m x'],
    ['git add deploy.sh missing.txt ; git commit -m x'],
    ['git add deploy.sh || git commit -m x'],
    ['git add -A | cat && git commit -m x'],
    ['git add -A & git commit -m x'],
    ['(git add -A) && git commit -m x'],
    ['git add -A\ngit commit -m x'],
  ];
  for (const [line, dir] of staged) {
    const res = scan(line, dir);
    asks(res, line);
    assert.match(res.reason, /deploy\.sh:1/, line);
    assert.match(res.reason, /staged version.*git add on the same line has not run yet.*run the git add as its own command first/, line);
  }
  const after = scan('git commit -m x && git add deploy.sh').reason;
  assert.match(after, /deploy\.sh:1/, 'an add after the commit');
  assert.doesNotMatch(after, /has not run yet/, 'an add after the commit gets no note (code review)');
  assert.doesNotMatch(scan('git commit -m x').reason, /has not run yet/, 'no add on the line, no note');
});

// #694: a push after a step on the same line that may move the branch reads that branch as unknown and scans wide.
test('a branch push after a step that moves it on the same line scans wide', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'fix/example');
  stage('test/fixture.txt', `${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'fixture');
  const dangling = git(repo, 'rev-parse', 'HEAD').trim();
  git(repo, 'checkout', '-q', 'main');
  for (const cmd of ['git merge -q fix/example && git push origin main', 'git merge -q fix/example; git push', 'git reset -q --hard fix/example && git push origin HEAD', 'git pull -q . fix/example && git push origin main', 'git rebase -q fix/example && git push origin main', 'git branch -f other fix/example && git push origin other', 'git update-ref refs/heads/main fix/example && git push origin main', 'git checkout -q fix/example && git push origin HEAD:main', 'git switch -q fix/example && git push', 'git -C . merge -q fix/example && git -C . push origin main', "sh -c 'git merge -q fix/example' && git push origin main", 'git merge -q fix/example\ngit push origin main', 'git status; git merge -q fix/example || true; git push origin main']) asks(scan(cmd), cmd);
  // The same push with nothing on the line moving the branch reads only main.
  for (const cmd of ['git status && git push origin main', 'git log -1 fix/example && git push origin main', 'git fetch -q origin && git push origin main', 'git branch --show-current && git push origin main', 'git branch -a && git push origin main', 'git symbolic-ref --short HEAD && git push origin main']) assert.doesNotMatch(scan(cmd).reason, /secret scan/, cmd);
  // A commit named only by its id is still read once a step brings it in.
  git(repo, 'branch', '-D', 'fix/example');
  asks(scan(`git cherry-pick ${dangling} && git push origin main`), 'cherry-pick by id');
  // A remote-tracking ref of another remote is on no local branch and not on the target either.
  git(repo, 'update-ref', 'refs/remotes/upstream/feature', dangling);
  asks(scan('git merge -q upstream/feature && git push origin main'), 'merge of another remote');
  asks(scan('git merge -q upstream/feature \\\n  && git push origin main'), 'after a backslash-newline');
});

// #701 item 1: a merge commit is judged by what it adds over both parents.
test('a conflicted catch-up merge does not ask for fixture lines already on the other parent', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'old');
  stage('README.md', 'old\n');
  git(repo, 'commit', '-q', '-m', 'old');
  git(repo, 'push', '-q', 'origin', 'old');
  git(repo, 'checkout', '-q', 'main');
  stage('test/fixture.txt', `${AWS}\n`);
  stage('README.md', 'main\n');
  git(repo, 'commit', '-q', '-m', 'fixture on main');
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'fetch', '-q', 'origin');
  git(repo, 'checkout', '-q', 'old');
  spawnSync('git', ['merge', 'main'], { cwd: repo });
  writeFileSync(join(repo, 'README.md'), 'resolved\n');
  git(repo, 'add', 'README.md');
  assert.doesNotMatch(scan('git commit --no-edit').reason, /secret scan/, 'commit of the merge');
  assert.doesNotMatch(scan('git commit --no-edit && git push origin old').reason, /secret scan/, 'commit and push');
  // A line new over both parents still asks.
  writeFileSync(join(repo, 'README.md'), `resolved ${AWS}\n`);
  git(repo, 'add', 'README.md');
  asks(scan('git commit --no-edit'), 'a new line in the merge');
  writeFileSync(join(repo, 'README.md'), 'resolved\n');
  git(repo, 'add', 'README.md');
  git(repo, 'commit', '-q', '--no-edit');
  // Its push reads the merge over both parents too.
  assert.doesNotMatch(scan('git push origin old').reason, /secret scan/, 'push of the merge');
});

// #701 item 2 (a limit): a clean git merge writes its commit with no commit scan; the push scan still reads what it brings.
test('a clean merge of an unpushed branch is read when the branch is pushed', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'side');
  stage('k.txt', `${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'k');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  git(repo, 'branch', '-D', 'side');
  asks(scan('git push origin main'), 'push after a clean merge');
});

test('a merge drops a line only when the remote has the other parent, and a step before may end the merge', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'wip');
  stage('c.js', `export const k = "${AWS}";\n`);
  git(repo, 'commit', '-q', '-m', 'wip');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--no-commit', '--no-ff', 'wip');
  // wip is on no remote: the line is news, and a push on the same line cannot read wip's commits.
  asks(scan('git commit -qm merge'), 'merge of an unpushed branch');
  asks(scan('git commit -qm merge && git push -q origin main'), 'commit and push of it');
  git(repo, 'merge', '--abort');
  // A pushed branch with the line, then a step that ends the merge: the commit is a plain one again.
  git(repo, 'push', '-q', 'origin', 'wip');
  git(repo, 'merge', '-q', '--no-commit', '--no-ff', 'wip');
  assert.doesNotMatch(scan('git commit -qm merge').reason, /secret scan/, 'the remote has it');
  asks(scan('git merge --abort && git checkout wip -- c.js && git commit -qm port'), 'after merge --abort');
  asks(scan('git reset -q --merge; git checkout wip -- c.js; git commit -qm port'), 'after reset --merge');
  git(repo, 'merge', '--abort');
  // A message line cannot pass for a header naming the pushed wip as a parent.
  stage('c.js', `export const k = "${AWS}";\n`);
  const wip = git(repo, 'rev-parse', 'wip').trim();
  git(repo, 'commit', '-q', '-m', 'port', '-m', `commit ${wip.slice(0, 7)} ${wip} ${wip}`);
  asks(scan('git push origin main'), 'a header in the message');
  git(repo, 'reset', '-q', '--hard', 'HEAD~1');
  // A merge pushed with a line new on both sides asks at push.
  git(repo, 'merge', '-q', '--no-commit', '--no-ff', 'wip');
  writeFileSync(join(repo, 'README.md'), `${AWS}\n`);
  git(repo, 'add', 'README.md');
  git(repo, 'commit', '-q', '-m', 'merge');
  asks(scan('git push origin main'), 'push of a merge with a new line');
});

test('a push after a step that moves a branch to commits no branch holds reads them, or asks', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'remote', 'add', 'upstream', 'https://git.example.invalid/me/r.git');
  // A detached HEAD with a key: a step with no start point puts it on main.
  git(repo, 'checkout', '-q', '--detach');
  stage('k.txt', `${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'key');
  for (const cmd of ['git checkout -q -B main && git push origin main', 'git switch -q -C main && git push origin main', 'git branch -f main && git push origin main']) asks(scan(cmd), cmd);
  // A reflog entry names it once HEAD has left it.
  git(repo, 'checkout', '-q', 'main');
  asks(scan('git reset -q --hard HEAD@{1} && git push origin main'), 'reset to a reflog entry');
  asks(scan('git reset --hard HEAD@{1} -q && git push origin main'), 'a reflog entry read whole');
  asks(scan('git merge -q ORIG_HEAD HEAD@{1}; git push origin main'), 'merge of reflog names');
  // What a fetch or pull from another remote brings cannot be read before the line runs; an expansion is not known.
  for (const cmd of ['git pull -q upstream feature && git push origin main', 'git fetch -q upstream feature && git merge -q FETCH_HEAD && git push origin main', 'git merge -q "$(cat id.txt)" && git push origin main']) asks(scan(cmd), cmd);
  assert.doesNotMatch(scan('git fetch -q upstream && git push origin main').reason, /secret scan/, 'a fetch moves no branch');
  // A branch moved in a worktree the line adds is the same branch here.
  git(repo, 'branch', 'side', 'HEAD@{1}');
  asks(scan(`git worktree add -q ${join(repo, '..', 'w')} && git -C ${join(repo, '..', 'w')} branch -f other side && git push origin other`), 'branch -f in a new worktree');
});

test('a branch moved in another clone on the line is not read in the push repo, and git merge - reads the branch it names', () => {
  const { home, repo, scan, stage } = pushed();
  const other = join(home, 'other');
  git(home, 'clone', '-q', join(home, 'remote.git'), other);
  git(other, 'checkout', '-q', '-b', 'side');
  writeFileSync(join(other, 'side.txt'), 'side\n');
  git(other, 'add', 'side.txt');
  git(other, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'side');
  git(other, 'checkout', '-q', 'main');
  // An unpushed branch here with a key: a wide read of this repo would ask.
  git(repo, 'checkout', '-q', '-b', 'wip');
  stage('w.txt', `${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'wip');
  git(repo, 'checkout', '-q', 'main');
  for (const cmd of [`git -C ${other} merge -q side && git push origin main`, `cd ${other} && git merge -q side; cd ${repo} && git push origin main`, `git -C ${other} checkout -q side && git push origin main`, `git -C ${other} reset -q --hard side && git push origin main`]) {
    const res = scan(cmd);
    assert.equal(res.code, 0, `${cmd}: ${res.stderr}`);
    assert.doesNotMatch(res.reason ?? '', /secret scan|blocked/, cmd);
  }
  // A step there that names no commit (the previous branch) would read every branch here if it counted.
  assert.doesNotMatch(scan(`git -C ${other} merge -q - && git push origin main`).reason ?? '', /secret scan/, 'merge - in the other clone');
  // The same step in the push's own repo reads it.
  asks(scan(`git -C ${repo} merge -q wip && git push origin main`), 'merge in the push repo');
  // The previous branch (-) is named by no word the scan resolves: the wide read has it.
  asks(scan('git merge -q - && git push origin main'), 'merge of the previous branch');
});

test('a commit during a merge, pushed on the same line, is judged against that push\'s remote', () => {
  const { home, repo, scan, stage } = pushed();
  const up = join(home, 'up.git');
  git(home, 'init', '-q', '--bare', up);
  git(repo, 'remote', 'add', 'up', up);
  git(repo, 'checkout', '-q', '-b', 'feature');
  stage('c.js', `export const k = "${AWS}";\n`);
  git(repo, 'commit', '-q', '-m', 'feature');
  git(repo, 'push', '-q', 'up', 'feature');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--no-commit', '--no-ff', 'up/feature');
  // up has the line: a commit alone, or one pushed to up, brings no news.
  assert.doesNotMatch(scan('git commit -q --no-edit').reason ?? '', /secret scan/, 'a commit alone');
  assert.doesNotMatch(scan('git commit -q --no-edit && git push -q up main').reason ?? '', /secret scan/, 'pushed to up');
  // origin lacks it, and the push there cannot read the merge commit before it is made.
  asks(scan('git commit -q --no-edit && git push -q origin main'), 'pushed to origin');
  asks(scan('git commit -q --no-edit && git push -q up main && git push -q origin main'), 'pushed to both');
  // A push from another clone does not send this commit: the commit is judged as one alone.
  const other = join(home, 'other');
  git(home, 'clone', '-q', join(home, 'remote.git'), other);
  assert.doesNotMatch(scan(`git commit -q --no-edit && git -C ${other} push -q origin main`).reason ?? '', /secret scan/, 'a push in another clone');
  git(repo, 'merge', '--abort');
});

test('a name only a fetch from another remote earlier on the line brings asks, though it resolves to nothing yet', () => {
  const { home, repo, scan, stage } = pushed();
  const up = join(home, 'up.git');
  git(home, 'init', '-q', '--bare', up);
  git(repo, 'remote', 'add', 'upstream', up);
  git(repo, 'checkout', '-q', '-b', 'feat');
  stage('k.txt', `${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'k');
  git(repo, 'push', '-q', 'upstream', 'feat');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'branch', '-q', '-D', 'feat');
  git(repo, 'update-ref', '-d', 'refs/remotes/upstream/feat');
  for (const cmd of ['git fetch -q upstream && git switch -q feat && git push origin HEAD:x', 'git fetch -q upstream && git checkout -q feat && git push origin HEAD:x', 'git fetch -q upstream && git reset -q --hard upstream/feat && git push origin main', 'git fetch -q upstream && git checkout -q upstream/feat && git push origin HEAD:x', 'git fetch -q upstream && git checkout -q -B x upstream/feat && git push origin x', 'git fetch -q upstream && git branch -f x upstream/feat && git push origin x']) asks(scan(cmd), cmd);
});

test('a step to the previous branch, a range or a word that names no commit here reads every branch', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'wip');
  stage('w.txt', `${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'wip');
  git(repo, 'checkout', '-q', 'main');
  for (const cmd of ['git checkout - && git push origin HEAD:main', 'git switch - && git push origin HEAD', 'git checkout @{-1} && git push origin HEAD:main', 'git checkout -B main - && git push origin main', 'git reset --hard @{-1} && git push origin main', 'git reset --hard - && git push origin main', 'git merge -m main - && git push origin main', 'git cherry-pick main..wip && git push origin main', 'git merge -q main - && git push origin main', 'git rebase -q && git push origin main']) {
    const res = scan(cmd);
    assert.equal(res.code, 0, `${cmd}: ${res.stderr}`);
    asks(res, cmd);
  }
  // An option's value is no name: a merge of the remote's own branch with a message stays narrow.
  assert.doesNotMatch(scan('git merge -q -m "catch up" origin/main && git push origin main').reason ?? '', /secret scan/, 'merge -m of origin/main');
});

test('a step that moves no branch to commits the push lacks keeps the push narrow', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'wip');
  stage('w.txt', `${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'wip');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'branch', 'old');
  for (const cmd of ['git fetch -q origin && git merge -q origin/main && git push origin main', 'git rebase -q origin/main && git push origin main', 'git reset -q --hard origin/main && git push origin main', 'git checkout -q main && git push origin main', 'git checkout -q -- README.md && git push origin main', 'git branch -d old; git push origin main', 'git branch -q -u origin/main && git push origin main', 'git switch -q main && git push', 'git reset -q -- README.md && git push origin main', 'git reset -q && git push origin main']) {
    assert.doesNotMatch(scan(cmd).reason ?? '', /secret scan/, cmd);
  }
  // A look-alike that does bring it: a checkout of the branch, then a push of HEAD.
  asks(scan('git checkout -q wip && git push origin HEAD:main'), 'checkout of wip');
  asks(scan('git branch -f main wip && git push origin main'), 'branch -f to wip');
  // A checkout of paths from a branch fills the work tree only.
  assert.doesNotMatch(scan('git checkout -q wip -- . && git push origin main').reason ?? '', /secret scan/, 'checkout of paths from wip');
  // On a detached HEAD with a key, a delete or an upstream moves no branch onto it.
  git(repo, 'checkout', '-q', '--detach');
  stage('d.txt', `${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'detached');
  for (const cmd of ['git branch -d old; git push origin main', 'git branch -q -u origin/main main && git push origin main', 'git branch -q --set-upstream-to=origin/main main && git push origin main']) {
    assert.doesNotMatch(scan(cmd).reason ?? '', /secret scan/, cmd);
  }
  asks(scan('git branch -f main && git push origin main'), 'branch -f onto the detached HEAD');
});
