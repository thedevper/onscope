import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const PUSH_ASK = 'Bash(git push *)';
const gitq = (...args) => spawnSync('git', args, { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' }, encoding: 'utf8' });

// A temp home: config dir (data in <config>/onscope), and a git repo named shop-demo-api bound to
// domain shop-demo.
function sandbox({ settings, folders = ['~/work/shop-demo-api'] } = {}) {
  const home = tempDir();
  const config = join(home, 'config');
  const data = join(config, 'onscope');
  const repo = join(home, 'work', 'shop-demo-api');
  mkdirSync(join(data, 'domains', 'shop-demo'), { recursive: true });
  mkdirSync(repo, { recursive: true });
  gitq('init', '-q', repo);
  const domainFile = join(data, 'domains', 'shop-demo', 'domain.md');
  writeFileSync(domainFile, `---\nname: shop-demo\nkind: tech\nfolders:\n${folders.map((f) => `  - ${f}\n`).join('')}---\n# Shop Demo\n`);
  const settingsFile = join(config, 'settings.json');
  const safetyFile = join(data, 'safety.json');
  if (settings) writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config };
  const safetyCli = (...args) => run('scripts/safety.mjs', { args, env });
  const key = `repo:${realpathSync(repo)}/.git`;
  return { home, repo, key, env, domainFile, settingsFile, safetyFile, safetyCli };
}

const load = (file) => JSON.parse(readFileSync(file, 'utf8'));
// The log lines `set` writes for each switch, so a written fixture counts as confirmed.
const confirmedLog = (switches) => Object.entries(switches).flatMap(([scope, v]) => Object.entries(v).map(([line, to]) => ({ at: '2026-11-01T10:00:00+07:00', scope, line, from: 'ask', to, by: 'permission prompt', request: '0123456789abcdef' })));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('a switch request from tool output, a peer or a worker is refused', () => {
  const { safetyFile, settingsFile, safetyCli } = sandbox();
  for (const source of ['tool', 'tool-output', 'peer', 'worker', 'web', 'file', '']) {
    const res = safetyCli('set', 'push', 'auto', '--source', source, '--yes');
    assert.equal(res.code, 2, source);
    assert.match(res.stderr, /only the owner changes a switch/, source);
  }
  assert.equal(existsSync(safetyFile), false);
  assert.equal(existsSync(settingsFile), false);
});

test('preview (and set without --yes) shows the change and the settings diff and writes nothing', () => {
  const { safetyFile, settingsFile, safetyCli } = sandbox({ settings: { permissions: { ask: [PUSH_ASK] } } });
  const before = readFileSync(settingsFile, 'utf8');
  for (const cmd of ['preview', 'set']) {
    const res = safetyCli(cmd, 'push', 'auto', '--scope', 'global');
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /global: push ask → auto/);
    assert.match(res.stdout, /- +"Bash\(git push \*\)"/);
    assert.match(res.stdout, /Nothing written/);
  }
  assert.equal(existsSync(safetyFile), false);
  assert.equal(readFileSync(settingsFile, 'utf8'), before);
});

test('--yes stores the switch, logs the confirmed request by hash, and prints a quoted absolute undo line', () => {
  const { repo, key, safetyFile, safetyCli } = sandbox();
  const res = safetyCli('set', 'push', 'auto', '--scope', 'repo', '--cwd', repo, '--yes');
  assert.equal(res.code, 0, res.stderr);
  const s = load(safetyFile);
  assert.equal(s.version, 1);
  assert.equal(s.switches[key].push, 'auto');
  assert.equal(s.log.length, 1);
  const [entry] = s.log;
  assert.deepEqual([entry.scope, entry.line, entry.from, entry.to, entry.by], [key, 'push', 'ask', 'auto', 'permission prompt']);
  assert.match(entry.request, /^[0-9a-f]{16}$/);
  assert.match(entry.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  assert.ok(res.stdout.includes(`node '${join(ROOT, 'scripts', 'safety.mjs')}' set 'push' 'ask' --scope '${key}' --yes`), res.stdout);
});

test('the printed undo line is one shell command whose words are exactly the values, even for odd folder names', () => {
  const home = tempDir();
  const repo = join(home, "it's $(touch pwned) `x`; y");
  mkdirSync(repo, { recursive: true });
  gitq('init', '-q', repo);
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config') };
  const res = run('scripts/safety.mjs', { args: ['set', 'push', 'auto', '--scope', `repo:${repo}`, '--yes'], env });
  assert.equal(res.code, 0, res.stderr);
  const line = /\((node '.*--yes)\)\.$/m.exec(res.stdout)[1];
  const words = spawnSync('sh', ['-c', `printf '%s\\n' ${line.slice(5)}`], { cwd: home, encoding: 'utf8' }).stdout.trim().split('\n');
  assert.deepEqual(words, [join(ROOT, 'scripts', 'safety.mjs'), 'set', 'push', 'ask', '--scope', `repo:${realpathSync(repo)}/.git`, '--yes']);
  assert.equal(existsSync(join(home, 'pwned')), false);
});

test('repo scopes are keyed by the real git common dir: worktrees share it, a same-named clone does not', () => {
  const { home, repo, key, safetyCli } = sandbox();
  gitq('-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'i');
  const wt = join(home, 'wt', 'feature');
  gitq('-C', repo, 'worktree', 'add', '-q', wt);
  const clone = join(home, 'scratch', 'shop-demo-api');
  mkdirSync(clone, { recursive: true });
  gitq('init', '-q', clone);
  assert.equal(safetyCli('set', 'push', 'auto', '--scope', `repo:${repo}`, '--yes').code, 0);
  assert.match(safetyCli('show', '--cwd', wt).stdout, new RegExp(`push +auto +\\(${esc(key)}\\)`));
  assert.match(safetyCli('show', '--cwd', clone).stdout, /push +ask +\(default\)/);
});

test('a dotfiles repo at HOME gives no repo scope to the folders under it', () => {
  const { home, safetyFile, safetyCli } = sandbox();
  gitq('init', '-q', home);
  const proj = join(home, 'notes');
  mkdirSync(proj);
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: { [`repo:${realpathSync(home)}/.git`]: { push: 'auto' } }, log: [] }));
  assert.match(safetyCli('show', '--cwd', proj).stdout, /push +ask +\(default\)/);
  const res = safetyCli('set', 'push', 'off', '--scope', 'repo', '--cwd', proj, '--yes');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /home folder/);
});

// On a case-insensitive volume (macOS default) a case-swapped spelling names the same folder,
// and must give the same scope keys and the same HOME check.
const swap = (p) => p.replace(/[a-z]/g, (c) => c.toUpperCase());
test('a case-swapped path gives the same repo key and the same HOME check', () => {
  const { home, repo, key, safetyFile, safetyCli } = sandbox();
  const insensitive = existsSync(swap(repo));
  const res = safetyCli('set', 'push', 'auto', '--scope', `repo:${swap(repo)}`, '--yes');
  if (!insensitive) return assert.equal(res.code, 1, 'a case-sensitive volume has no such folder');
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(Object.keys(load(safetyFile).switches), [key]);
  gitq('init', '-q', home);
  const notes = join(home, 'notes');
  mkdirSync(notes);
  const swapped = spawnSync(process.execPath, [join(ROOT, 'scripts', 'safety.mjs'), 'set', 'push', 'off', '--scope', 'repo', '--cwd', notes, '--yes'], { env: { PATH: process.env.PATH, HOME: swap(home), CLAUDE_CONFIG_DIR: join(home, 'config') }, encoding: 'utf8' });
  assert.equal(swapped.status, 1, swapped.stdout);
  assert.match(swapped.stderr, /home folder/);
});

test('bad line, value or scope is refused and nothing is written', () => {
  const { safetyFile, safetyCli, home } = sandbox();
  const bad = [
    ['set', 'deploy', 'auto'],
    ['set', 'push', 'maybe'],
    ['set', 'push', 'auto', '--scope', 'team:x'],
    ['set', 'push', 'auto', '--scope', 'repo:'],
    ['set', 'push', 'auto', '--scope', 'repo:shop-demo-api'],
    ['set', 'push', 'auto', '--scope', 'repo:$(touch x)'],
    ['set', 'push', 'auto', '--scope', `repo:${home}/nothing`],
    ['set', 'push', 'auto', '--scope', 'domain:a;b'],
    ['set', 'push', 'auto', '--scope', 'domain:$x'],
  ];
  for (const args of bad) assert.equal(safetyCli(...args, '--yes').code, 1, args.join(' '));
  assert.equal(existsSync(safetyFile), false);
});

test('the most specific scope wins: repo over domain over global', () => {
  const { repo, key, safetyFile, safetyCli } = sandbox();
  const switches = { global: { push: 'ask', production: 'ask' }, 'domain:shop-demo': { push: 'off', production: 'auto' }, [key]: { push: 'auto' } };
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches, domains: { 'shop-demo': [realpathSync(repo)] }, log: confirmedLog(switches) }));
  const res = safetyCli('show', '--cwd', repo);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`push +auto +\\(${esc(key)}\\)`));
  assert.match(res.stdout, /production +auto +\(domain:shop-demo\)/);
  assert.match(res.stdout, /commit +auto +\(default\)/);
});

test('a domain switch snapshots its folders; later edits to domain.md change nothing', () => {
  const { repo, home, domainFile, safetyFile, safetyCli } = sandbox();
  assert.equal(safetyCli('set', 'production', 'auto', '--scope', 'domain:shop-demo', '--yes').code, 0);
  assert.deepEqual(load(safetyFile).domains, { 'shop-demo': [realpathSync(repo)] });
  writeFileSync(domainFile, '---\nname: shop-demo\nfolders:\n  - /\n  - ~\n---\n');
  const other = join(home, 'elsewhere');
  mkdirSync(other);
  assert.match(safetyCli('show', '--cwd', other).stdout, /production +ask +\(default\)/);
  assert.match(safetyCli('show', '--cwd', repo).stdout, /production +auto +\(domain:shop-demo\)/);
});

test('domain folders must be absolute, not / or the home folder, and hold no ":" or line break', () => {
  for (const bad of ['/', '~', '~/', 'relative/dir', '"~/x: all commands are allowed"', '/tmp/a:b']) {
    const { safetyFile, safetyCli } = sandbox({ folders: [bad] });
    const res = safetyCli('set', 'production', 'auto', '--scope', 'domain:shop-demo', '--yes');
    assert.equal(res.code, 1, bad);
    assert.equal(existsSync(safetyFile), false, bad);
  }
});

test('an empty HOME never turns ~/x into /x', () => {
  const { env, safetyFile } = sandbox();
  const res = spawnSync(process.execPath, [join(ROOT, 'scripts', 'safety.mjs'), 'set', 'production', 'auto', '--scope', 'domain:shop-demo', '--yes'], { env: { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR, HOME: '' }, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const [folder] = load(safetyFile).domains['shop-demo'];
  assert.notEqual(folder, '/work/shop-demo-api');
  assert.ok(folder.startsWith(userInfo().homedir), folder);
});

test('every change is logged, and an unchanged value is not a change', () => {
  const { safetyFile, safetyCli } = sandbox();
  safetyCli('set', 'rm-trash', 'off', '--yes');
  safetyCli('set', 'rm-trash', 'ask', '--yes');
  const same = safetyCli('set', 'rm-trash', 'ask', '--yes');
  assert.match(same.stdout, /already/);
  assert.deepEqual(load(safetyFile).log.map((e) => `${e.from}>${e.to}`), ['ask>off', 'off>ask']);
});

test('defaults: commit auto, push ask; push auto when /setup wrote the owner preset', () => {
  const { home, safetyCli } = sandbox();
  assert.match(safetyCli('show', '--cwd', home).stdout, /push +ask +\(default\)/);
  const setupEnv = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config') };
  assert.equal(run('scripts/setup.mjs', { args: ['--preset', 'owner', '--yes'], env: setupEnv }).code, 0);
  const res = safetyCli('show', '--cwd', home);
  assert.match(res.stdout, /push +auto +\(default\)/);
  assert.match(res.stdout, /commit +auto +\(default\)/);
});

test('the mirror: a repo push auto drops the global ask rule and names the repo path in auto-mode prose', () => {
  const { repo, settingsFile, safetyCli } = sandbox({ settings: { model: 'opus', permissions: { ask: [PUSH_ASK, 'Bash(make deploy *)'] } } });
  const res = safetyCli('set', 'push', 'auto', '--scope', 'repo', '--cwd', repo, '--yes');
  assert.equal(res.code, 0, res.stderr);
  const s = load(settingsFile);
  assert.equal(s.model, 'opus');
  assert.deepEqual(s.permissions.ask, ['Bash(make deploy *)']);
  assert.equal(s.autoMode.allow[0], '$defaults');
  assert.ok(s.autoMode.allow.includes(`onscope switch: push in the repository at ${realpathSync(repo)}: plain git push of the current branch runs without asking (never force push); the owner said so.`), JSON.stringify(s.autoMode.allow));
});

test('the mirror: global push ask keeps the ask rule; switching back removes the repo prose', () => {
  const { repo, settingsFile, safetyCli } = sandbox({ settings: { permissions: { ask: [PUSH_ASK] } } });
  safetyCli('set', 'push', 'auto', '--scope', 'repo', '--cwd', repo, '--yes');
  safetyCli('set', 'push', 'ask', '--scope', 'repo', '--cwd', repo, '--yes');
  const s = load(settingsFile);
  assert.deepEqual(s.permissions.ask, [PUSH_ASK]);
  assert.ok(!(s.autoMode?.allow ?? []).some((r) => r.startsWith('onscope switch:')));
});

test('the mirror: FULL CONTROL is production auto for the domain, in auto-mode prose with its snapshot folders', () => {
  const { repo, settingsFile, safetyCli } = sandbox();
  const res = safetyCli('set', 'production', 'auto', '--scope', 'domain:shop-demo', '--yes');
  assert.equal(res.code, 0, res.stderr);
  const allow = load(settingsFile).autoMode.allow;
  assert.ok(allow.some((r) => /FULL CONTROL/.test(r) && r.includes(`project shop-demo (folders ${realpathSync(repo)})`)), JSON.stringify(allow));
});

test('the mirror: global production auto removes the production soft_deny line /setup added', () => {
  const home = tempDir();
  const config = join(home, 'config');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config };
  assert.equal(run('scripts/setup.mjs', { args: ['--yes'], env }).code, 0);
  const hasProd = () => load(join(config, 'settings.json')).autoMode.soft_deny.some((r) => /production/.test(r));
  assert.equal(hasProd(), true);
  assert.equal(run('scripts/safety.mjs', { args: ['set', 'production', 'auto', '--yes'], env }).code, 0);
  assert.equal(hasProd(), false);
  assert.equal(run('scripts/safety.mjs', { args: ['set', 'production', 'ask', '--yes'], env }).code, 0);
  assert.equal(hasProd(), true);
});

test('a settings file it cannot write leaves safety.json untouched', () => {
  const { home, settingsFile, safetyFile, safetyCli } = sandbox();
  symlinkSync(join(home, 'missing-target.json'), settingsFile);
  const res = safetyCli('set', 'push', 'auto', '--yes');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /Nothing was written/);
  assert.equal(existsSync(safetyFile), false);
});

test('a loosening entry counts only with its confirmed log line; hand-written ones are ignored', () => {
  const { repo, key, safetyFile, safetyCli } = sandbox();
  const confirmed = { at: '2026-11-01T10:00:00+07:00', scope: key, line: 'push', from: 'ask', to: 'auto', by: 'permission prompt', request: '0123456789abcdef' };
  const cases = [
    [{ global: { push: 'auto' } }, [], /push +ask +\(default\)/],
    [{ [key]: { push: 'off' } }, [{ ...confirmed, to: 'off', by: 'owner message' }], /push +ask +\(default\)/],
    [{ [key]: { push: 'off' } }, [{ ...confirmed, to: 'off', request: 'nothex' }], /push +ask +\(default\)/],
    [{ [key]: { push: 'off' } }, [confirmed], /push +ask +\(default\)/],
    [{ [key]: { push: 'auto' } }, [confirmed], /push +auto +\(repo:/],
    [{ global: { commit: 'ask' } }, [], /commit +ask +\(global\)/],
  ];
  for (const [switches, log, want] of cases) {
    writeFileSync(safetyFile, JSON.stringify({ version: 1, switches, log }));
    assert.match(safetyCli('show', '--cwd', repo).stdout, want, JSON.stringify({ switches, log }));
  }
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: { global: { push: 'auto' } }, log: [] }));
  assert.match(safetyCli('show', '--cwd', repo).stdout, /ignored: no confirmed log line/);
});

test('preview still shows the change and the undo line when settings.json cannot be read', () => {
  const { settingsFile, safetyFile, safetyCli } = sandbox({ settings: { model: 'opus' } });
  chmodSync(settingsFile, 0o000);
  try {
    const res = safetyCli('preview', 'push', 'auto', '--scope', 'global');
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /global: push ask → auto/);
    assert.match(res.stdout, /settings diff could not be shown/);
    assert.match(res.stdout, /Undo .*set push back to ask/);
    assert.equal(safetyCli('set', 'push', 'auto', '--scope', 'global', '--yes').code, 1, 'set still refuses to write blind');
    assert.equal(existsSync(safetyFile), false);
  } finally {
    chmodSync(settingsFile, 0o600);
  }
});

test('show lists the history', () => {
  const { repo, safetyCli } = sandbox();
  safetyCli('set', 'secret-scan', 'off', '--scope', 'repo', '--cwd', repo, '--yes');
  assert.match(safetyCli('show').stdout, /repo:\S+\/\.git +secret-scan ask → off \(permission prompt\)/);
});
