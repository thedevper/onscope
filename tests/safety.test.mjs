import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

const PUSH_ASK = 'Bash(git push *)';

// A temp home: config dir, plugin data dir, and a git repo named shop-demo-api bound to domain shop-demo.
function sandbox({ settings, safety } = {}) {
  const home = tempDir();
  const config = join(home, 'config');
  const data = join(home, 'data');
  const repo = join(home, 'work', 'shop-demo-api');
  mkdirSync(config, { recursive: true });
  mkdirSync(join(data, 'domains', 'shop-demo'), { recursive: true });
  mkdirSync(repo, { recursive: true });
  spawnSync('git', ['init', '-q', repo]);
  writeFileSync(join(data, 'domains', 'shop-demo', 'domain.md'), '---\nname: shop-demo\nkind: tech\nfolders:\n  - ~/work/shop-demo-api\n---\n# Shop Demo\n');
  const settingsFile = join(config, 'settings.json');
  const safetyFile = join(data, 'safety.json');
  if (settings) writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
  if (safety) writeFileSync(safetyFile, JSON.stringify(safety, null, 2));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: data };
  const safetyCli = (...args) => run('scripts/safety.mjs', { args, env });
  return { home, repo, settingsFile, safetyFile, safetyCli };
}

const load = (file) => JSON.parse(readFileSync(file, 'utf8'));

test('a switch request from tool output, a peer, a worker or with no source is refused', () => {
  const { safetyFile, settingsFile, safetyCli } = sandbox();
  for (const source of ['tool', 'tool-output', 'peer', 'worker', 'web', 'file']) {
    const res = safetyCli('set', 'push', 'auto', '--source', source, '--yes');
    assert.equal(res.code, 2, source);
    assert.match(res.stderr, /only the owner's own chat message/, source);
  }
  const none = safetyCli('set', 'push', 'auto', '--yes');
  assert.equal(none.code, 2);
  assert.equal(existsSync(safetyFile), false);
  assert.equal(existsSync(settingsFile), false);
});

test('without --yes it shows the change and the settings diff and writes nothing', () => {
  const { safetyFile, settingsFile, safetyCli } = sandbox({ settings: { permissions: { ask: [PUSH_ASK] } } });
  const before = readFileSync(settingsFile, 'utf8');
  const res = safetyCli('set', 'push', 'auto', '--scope', 'global', '--source', 'owner');
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /global: push ask → auto/);
  assert.match(res.stdout, /- +"Bash\(git push \*\)"/);
  assert.match(res.stdout, /Nothing written/);
  assert.equal(existsSync(safetyFile), false);
  assert.equal(readFileSync(settingsFile, 'utf8'), before);
});

test('--yes stores the switch, logs it as the owner message and prints the undo line', () => {
  const { safetyFile, safetyCli } = sandbox();
  const res = safetyCli('set', 'push', 'auto', '--scope', 'repo:shop-demo-api', '--source', 'owner', '--yes');
  assert.equal(res.code, 0, res.stderr);
  const s = load(safetyFile);
  assert.equal(s.version, 1);
  assert.equal(s.switches['repo:shop-demo-api'].push, 'auto');
  assert.equal(s.log.length, 1);
  const [entry] = s.log;
  assert.equal(entry.scope, 'repo:shop-demo-api');
  assert.equal(entry.line, 'push');
  assert.equal(entry.from, 'ask');
  assert.equal(entry.to, 'auto');
  assert.equal(entry.by, 'owner message');
  assert.match(entry.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  assert.match(res.stdout, /Undo: .*push.*ask.*repo:shop-demo-api/);
});

test('every change is logged, and an unchanged value is not a change', () => {
  const { safetyFile, safetyCli } = sandbox();
  safetyCli('set', 'rm-trash', 'off', '--source', 'owner', '--yes');
  safetyCli('set', 'rm-trash', 'ask', '--source', 'owner', '--yes');
  const same = safetyCli('set', 'rm-trash', 'ask', '--source', 'owner', '--yes');
  assert.match(same.stdout, /already/);
  const s = load(safetyFile);
  assert.deepEqual(s.log.map((e) => `${e.from}>${e.to}`), ['ask>off', 'off>ask']);
});

test('bad line, value or scope is refused and nothing is written', () => {
  const { safetyFile, safetyCli } = sandbox();
  for (const args of [['set', 'deploy', 'auto'], ['set', 'push', 'maybe'], ['set', 'push', 'auto', '--scope', 'team:x'], ['set', 'push', 'auto', '--scope', 'repo:']]) {
    const res = safetyCli(...args, '--source', 'owner', '--yes');
    assert.equal(res.code, 1, args.join(' '));
  }
  assert.equal(existsSync(safetyFile), false);
});

test('the most specific scope wins: repo over domain over global', () => {
  const { repo, safetyCli } = sandbox({
    safety: { version: 1, switches: { global: { push: 'ask', production: 'ask' }, 'domain:shop-demo': { push: 'off', production: 'auto' }, 'repo:shop-demo-api': { push: 'auto' } }, log: [] },
  });
  const res = safetyCli('show', '--cwd', join(repo));
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /push +auto +\(repo:shop-demo-api\)/);
  assert.match(res.stdout, /production +auto +\(domain:shop-demo\)/);
  assert.match(res.stdout, /commit +auto +\(default\)/);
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

test('the mirror: a repo push auto drops the global ask rule and names the repo in auto-mode prose', () => {
  const { settingsFile, safetyCli } = sandbox({ settings: { model: 'opus', permissions: { ask: [PUSH_ASK, 'Bash(make deploy *)'] } } });
  const res = safetyCli('set', 'push', 'auto', '--scope', 'repo:shop-demo-api', '--source', 'owner', '--yes');
  assert.equal(res.code, 0, res.stderr);
  const s = load(settingsFile);
  assert.equal(s.model, 'opus');
  assert.deepEqual(s.permissions.ask, ['Bash(make deploy *)']);
  assert.equal(s.autoMode.allow[0], '$defaults');
  assert.ok(s.autoMode.allow.some((r) => /^onscope switch: push in .*shop-demo-api: .*git push/.test(r)), JSON.stringify(s.autoMode.allow));
});

test('the mirror: global push ask keeps the ask rule; switching back removes the repo prose', () => {
  const { settingsFile, safetyCli } = sandbox({ settings: { permissions: { ask: [PUSH_ASK] } } });
  safetyCli('set', 'push', 'auto', '--scope', 'repo:shop-demo-api', '--source', 'owner', '--yes');
  safetyCli('set', 'push', 'ask', '--scope', 'repo:shop-demo-api', '--source', 'owner', '--yes');
  const s = load(settingsFile);
  assert.deepEqual(s.permissions.ask, [PUSH_ASK]);
  assert.ok(!(s.autoMode?.allow ?? []).some((r) => r.startsWith('onscope switch:')));
});

test('the mirror: FULL CONTROL is production auto for the domain, in auto-mode prose with its folders', () => {
  const { settingsFile, safetyCli } = sandbox();
  const res = safetyCli('set', 'production', 'auto', '--scope', 'domain:shop-demo', '--source', 'owner', '--yes');
  assert.equal(res.code, 0, res.stderr);
  const allow = load(settingsFile).autoMode.allow;
  assert.ok(allow.some((r) => /FULL CONTROL/.test(r) && /shop-demo/.test(r) && /~\/work\/shop-demo-api/.test(r)), JSON.stringify(allow));
});

test('the mirror: global production auto removes the production soft_deny line /setup added', () => {
  const home = tempDir();
  const config = join(home, 'config');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: join(home, 'data') };
  assert.equal(run('scripts/setup.mjs', { args: ['--yes'], env }).code, 0);
  const hasProd = () => load(join(config, 'settings.json')).autoMode.soft_deny.some((r) => /production/.test(r));
  assert.equal(hasProd(), true);
  assert.equal(run('scripts/safety.mjs', { args: ['set', 'production', 'auto', '--source', 'owner', '--yes'], env }).code, 0);
  assert.equal(hasProd(), false);
  assert.equal(run('scripts/safety.mjs', { args: ['set', 'production', 'ask', '--source', 'owner', '--yes'], env }).code, 0);
  assert.equal(hasProd(), true);
});

test('a settings file it cannot write leaves safety.json untouched', () => {
  const { home, settingsFile, safetyFile, safetyCli } = sandbox();
  symlinkSync(join(home, 'missing-target.json'), settingsFile);
  const res = safetyCli('set', 'push', 'auto', '--source', 'owner', '--yes');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /Nothing was written/);
  assert.equal(existsSync(safetyFile), false);
});

test('show lists the history', () => {
  const { safetyCli } = sandbox();
  safetyCli('set', 'secret-scan', 'off', '--scope', 'repo:shop-demo-api', '--source', 'owner', '--yes');
  const res = safetyCli('show');
  assert.match(res.stdout, /repo:shop-demo-api +secret-scan ask → off/);
});
