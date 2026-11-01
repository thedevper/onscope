import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

// Credential shapes are built at run time, so this file itself never holds one.
const AWS = 'AKIA' + 'Q7EXAMPLEX4MPLE9'.toUpperCase();
const GH = 'ghp' + '_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const PEM = '-----BEGIN ' + 'RSA PRIVATE KEY-----';

// The hook entry the integrator puts in hooks/hooks.json: block on failure, but a missing node
// (the one failure that would block every git command) degrades to allow with a warning.
export const PROPOSED = {
  type: 'command',
  command: 'sh',
  args: ['-c', 'command -v node >/dev/null 2>&1 || { echo \'{"systemMessage":"onscope: node was not found, so the secret scan did not run."}\'; exit 0; }; exec node "$1"', 'onscope-secret-scan', '${CLAUDE_PLUGIN_ROOT}/scripts/secret-scan.mjs'],
  if: 'Bash(git *)',
  timeout: 30,
  onFailure: 'block',
};

const git = (cwd, ...args) => {
  const res = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout;
};

function sandbox({ safety, settings } = {}) {
  const home = tempDir();
  const repo = join(home, 'shop-demo-api');
  const data = join(home, 'data');
  const config = join(home, 'config');
  mkdirSync(repo);
  mkdirSync(data);
  mkdirSync(config);
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'README.md'), '# demo\n');
  git(repo, 'add', 'README.md');
  git(repo, 'commit', '-q', '-m', 'init');
  if (safety) writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches: safety, log: [] }));
  if (settings) writeFileSync(join(config, 'settings.json'), JSON.stringify(settings));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: data };
  const scan = (command, cwd = repo) => {
    const res = run('scripts/secret-scan.mjs', { env, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', tool_input: { command } }) });
    const out = res.stdout.trim() ? JSON.parse(res.stdout) : {};
    return { ...res, out, decision: out.hookSpecificOutput?.permissionDecision, reason: out.hookSpecificOutput?.permissionDecisionReason ?? '' };
  };
  return { home, repo, env, scan };
}

test('a clean staged diff passes with no output', () => {
  const { repo, scan } = sandbox();
  writeFileSync(join(repo, 'app.js'), 'const token = process.env.API_TOKEN;\nconsole.log("hello");\n');
  git(repo, 'add', 'app.js');
  const res = scan('git commit -m "add app"');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, '');
});

test('a credential shape in the staged diff of git commit is caught, named by file and line, never echoed', () => {
  for (const secret of [AWS, GH, PEM]) {
    const { repo, scan } = sandbox();
    writeFileSync(join(repo, 'config.js'), `// settings\nexport const key = "${secret}";\n`);
    git(repo, 'add', 'config.js');
    const res = scan('git commit -m "config"');
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.decision, 'ask', secret.slice(0, 4));
    assert.match(res.reason, /config\.js:2/);
    assert.ok(!res.stdout.includes(secret), 'the secret must not be echoed');
  }
});

test('only commit and push are scanned', () => {
  const { repo, scan } = sandbox();
  writeFileSync(join(repo, 'config.js'), `const k = "${AWS}";\n`);
  git(repo, 'add', 'config.js');
  for (const cmd of ['git status', 'git diff --cached', 'git log -1', 'git stash list']) assert.equal(scan(cmd).stdout, '', cmd);
});

test('git add before commit in one command: unstaged and untracked files are scanned too', () => {
  const { repo, scan } = sandbox();
  writeFileSync(join(repo, 'README.md'), `# demo\n${GH}\n`);
  assert.equal(scan('git add -A && git commit -m wip').decision, 'ask');
  const second = sandbox();
  writeFileSync(join(second.repo, 'new.txt'), `${AWS}\n`);
  const res = second.scan('git add . && git commit -m wip');
  assert.equal(res.decision, 'ask');
  assert.match(res.reason, /new\.txt:1/);
  assert.equal(second.scan('git commit -am wip').decision, undefined, 'commit -a takes tracked files only');
  const third = sandbox();
  writeFileSync(join(third.repo, 'README.md'), `${AWS}\n`);
  assert.equal(third.scan('git commit -am wip').decision, 'ask');
});

test('git -C <dir> commit scans that repo', () => {
  const { home, repo, scan } = sandbox();
  writeFileSync(join(repo, 'config.js'), `const k = "${AWS}";\n`);
  git(repo, 'add', 'config.js');
  assert.equal(scan(`git -C ${repo} commit -m x`, home).decision, 'ask');
  assert.equal(scan(`cd ${repo} && git commit -m x`, home).decision, 'ask');
});

test('git push scans the commits no remote has yet', () => {
  const { home, repo, scan } = sandbox();
  const remote = join(home, 'remote.git');
  git(home, 'init', '-q', '--bare', remote);
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-q', 'origin', 'HEAD:main');
  assert.doesNotMatch(scan('git push origin HEAD:main').reason, /secret scan/, 'nothing new to push');
  writeFileSync(join(repo, 'deploy.sh'), `export AWS_KEY=${AWS}\n`);
  git(repo, 'add', 'deploy.sh');
  git(repo, 'commit', '-q', '-m', 'deploy');
  const res = scan('git push origin HEAD:main');
  assert.equal(res.decision, 'ask');
  assert.match(res.reason, /deploy\.sh:1/);
});

test('the secret-scan switch: off skips the scan, auto lets it through with a warning', () => {
  const off = sandbox({ safety: { 'repo:shop-demo-api': { 'secret-scan': 'off' } } });
  writeFileSync(join(off.repo, 'c.js'), `${AWS}\n`);
  git(off.repo, 'add', 'c.js');
  assert.equal(off.scan('git commit -m x').stdout, '');
  const auto = sandbox({ safety: { global: { 'secret-scan': 'auto' } } });
  writeFileSync(join(auto.repo, 'c.js'), `${AWS}\n`);
  git(auto.repo, 'add', 'c.js');
  const res = auto.scan('git commit -m x');
  assert.equal(res.decision, undefined);
  assert.match(res.out.systemMessage, /c\.js:1/);
});

test('push asks per scope; no second ask while the native ask rule is there', () => {
  const plain = sandbox();
  const res = plain.scan('git push');
  assert.equal(res.decision, 'ask');
  assert.match(res.reason, /push/);
  assert.equal(sandbox({ settings: { permissions: { ask: ['Bash(git push *)'] } } }).scan('git push').stdout, '');
  assert.equal(sandbox({ safety: { 'repo:shop-demo-api': { push: 'auto' } } }).scan('git push').stdout, '');
  assert.equal(sandbox({ safety: { global: { push: 'off' } } }).scan('git push').stdout, '');
  assert.equal(sandbox({ safety: { global: { commit: 'ask' } } }).scan('git commit -m x').decision, 'ask');
  assert.equal(plain.scan('git commit -m x').stdout, '', 'commit defaults to auto');
});

test('a scanner crash exits non-zero, so the hook blocks under onFailure: block', () => {
  const { home, scan } = sandbox();
  const res = scan('git commit -m x', join(home, 'no-such-dir'));
  assert.notEqual(res.code, 0);
});

// Runs a hook entry the way Claude Code does: the command with its args, the plugin root filled in.
function runEntry(entry, { PATH, root = ROOT, input = '{}', env = {} }) {
  const args = entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', root));
  return spawnSync(entry.command, args, { env: { PATH, ...env }, input, encoding: 'utf8' });
}

test('proposed entry: with no node on PATH the git command goes ahead, with a warning', () => {
  const bin = tempDir('onscope-shonly-');
  symlinkSync('/bin/sh', join(bin, 'sh'));
  const res = runEntry(PROPOSED, { PATH: bin, env: { HOME: tempDir() } });
  assert.equal(res.error, undefined);
  assert.equal(res.status, 0, res.stderr);
  assert.match(JSON.parse(res.stdout).systemMessage, /node was not found/);
});

test('proposed entry: with node it runs the scanner, and a scanner crash is a non-zero exit', () => {
  const { home, repo, env } = sandbox();
  writeFileSync(join(repo, 'c.js'), `${AWS}\n`);
  git(repo, 'add', 'c.js');
  const input = (cwd) => JSON.stringify({ cwd, tool_input: { command: 'git commit -m x' } });
  const found = runEntry(PROPOSED, { PATH: process.env.PATH, env, input: input(repo) });
  assert.equal(found.status, 0, found.stderr);
  assert.equal(JSON.parse(found.stdout).hookSpecificOutput.permissionDecision, 'ask');
  const crash = runEntry(PROPOSED, { PATH: process.env.PATH, env, input: input(join(home, 'gone')) });
  assert.notEqual(crash.status, 0);
});

test('hooks.json: the secret-scan entry either does not block, or is exactly the proposed wrapper', () => {
  const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const entry = hooks.PreToolUse.flatMap((g) => g.hooks).find((h) => h.args.some((a) => a.endsWith('secret-scan.mjs')));
  if (entry.onFailure === 'block') assert.deepEqual(entry, PROPOSED);
  else assert.ok(entry.onFailure === undefined || entry.onFailure === 'continue');
});
