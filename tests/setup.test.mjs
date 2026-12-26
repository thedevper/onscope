import assert from 'node:assert/strict';
import { existsSync, lstatSync, rmSync, mkdirSync, readdirSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';
import { AUTO_RULES } from '../scripts/setup.mjs';

const PUSH_ASK = 'Bash(git push *)';
const INSTALL_ASK = ['Bash(claude plugin install *)', 'Bash(claude plugin marketplace add *)', 'Bash(git clone -q -- *)'];
// A safety switch changes only after the owner allows it in the permission prompt (auto mode too).
const SAFETY_ASK = 'Bash(node *safety.mjs* set *)';
const ALWAYS_ASK = [...INSTALL_ASK, SAFETY_ASK];

// A temp home with its own config dir; returns paths and a runner bound to them.
function sandbox(initial) {
  const home = tempDir();
  const config = join(home, 'config');
  mkdirSync(config);
  const file = join(config, 'settings.json');
  if (initial !== undefined) writeFileSync(file, typeof initial === 'string' ? initial : JSON.stringify(initial, null, 2));
  const setup = (...args) => run('scripts/setup.mjs', { args, env: { HOME: home, CLAUDE_CONFIG_DIR: config } });
  return { home, config, file, setup };
}

const load = (file) => JSON.parse(readFileSync(file, 'utf8'));

test('dry run prints a diff and writes nothing', () => {
  const { file, setup } = sandbox();
  const res = setup();
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /\+ .*"Bash\(rm \*\)"/);
  assert.match(res.stdout, /Nothing written/);
  assert.equal(existsSync(file), false);
});

test('dry run leaves an existing file byte for byte', () => {
  const original = '{\n  "model": "opus",\n  "theme": "dark"\n}\n';
  const { file, setup } = sandbox(original);
  const res = setup('--preset', 'owner');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.equal(existsSync(`${file}.onscope-backup`), false);
});

test('--yes on a fresh config writes the rm deny rule and the ask rules only: no permission mode, no auto-mode text', () => {
  const { file, setup } = sandbox();
  const res = setup('--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(load(file), { permissions: { ask: ALWAYS_ASK, deny: ['Bash(rm *)'] } });
});

test('keeps unknown keys, hooks, user rules and "$defaults"; backs up the old file', () => {
  const before = {
    $schema: 'https://example.test/schema.json',
    env: { EXAMPLE_FLAG: '1' },
    someFutureKey: { nested: [1, 2, 3] },
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] },
    permissions: { allow: ['Bash(npm test *)'], ask: ['Bash(make deploy *)'], defaultMode: 'acceptEdits' },
    autoMode: { soft_deny: ['$defaults', 'Never touch the example-vault folder'], environment: ['$defaults', 'Source control: example.test'] },
  };
  const { file, setup } = sandbox(before);
  const originalText = readFileSync(file, 'utf8');
  const res = setup('--yes');
  assert.equal(res.code, 0, res.stderr);
  const s = load(file);
  assert.equal(s.$schema, before.$schema);
  assert.deepEqual(s.env, before.env);
  assert.deepEqual(s.someFutureKey, before.someFutureKey);
  assert.deepEqual(s.hooks, before.hooks);
  assert.deepEqual(s.permissions.allow, before.permissions.allow);
  assert.equal(s.permissions.defaultMode, 'acceptEdits', 'the mode is the user\'s (#1397)');
  assert.deepEqual(s.permissions.ask, ['Bash(make deploy *)', ...ALWAYS_ASK]);
  assert.deepEqual(s.autoMode, before.autoMode);
  assert.equal(readFileSync(`${file}.onscope-backup`, 'utf8'), originalText);
});

test('a list the user owns without "$defaults" stays without it', () => {
  const { file, setup } = sandbox({ autoMode: { soft_deny: ['Never call the example billing API'] } });
  assert.equal(setup('--auto-rules', '--yes').code, 0);
  assert.deepEqual(load(file).autoMode, { soft_deny: ['Never call the example billing API', ...AUTO_RULES] });
  assert.equal(setup('--no-auto-rules', '--yes').code, 0);
  assert.deepEqual(load(file).autoMode, { soft_deny: ['Never call the example billing API'] });
  // An empty list turns the built-in rules off: only the user writes that, so it is never dropped as "empty".
  const none = sandbox({ autoMode: { soft_deny: [] } });
  assert.equal(none.setup('--auto-rules', '--yes').code, 0);
  assert.equal(none.setup('--no-auto-rules', '--yes').code, 0);
  assert.deepEqual(load(none.file).autoMode, { soft_deny: [] });
});

test('an install from the old default preset: a re-run drops the push ask rule onscope added; owner is the same', () => {
  const { config, file, setup } = sandbox({ permissions: { ask: ['Bash(make deploy *)', PUSH_ASK, ...ALWAYS_ASK] } });
  mkdirSync(join(config, 'onscope'));
  writeFileSync(STATE(config), JSON.stringify({ version: 1, preset: 'default', original: 'backup', added: { 'permissions.ask': [PUSH_ASK, ...ALWAYS_ASK] } }));
  const res = setup('--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /^Note: kept/m);
  const s = load(file);
  assert.deepEqual(s.permissions.ask, ['Bash(make deploy *)', ...ALWAYS_ASK]);
  assert.equal(s.autoMode, undefined, 'Claude Code allows a plain push itself');
  const text = readFileSync(file, 'utf8');
  assert.equal(setup('--preset', 'owner', '--yes').code, 0);
  assert.equal(readFileSync(file, 'utf8'), text, 'the owner preset writes the same settings');
});

test('a second run reports no changes and does not rewrite', () => {
  const { file, setup } = sandbox();
  assert.equal(setup('--yes').code, 0);
  const text = readFileSync(file, 'utf8');
  const res = setup('--yes');
  assert.equal(res.code, 0);
  assert.match(res.stdout, /No changes/);
  assert.equal(readFileSync(file, 'utf8'), text);
});

test('the record names the preset; a run that changes no setting still records a new or missing preset name, with --yes', () => {
  const { config, file, setup } = sandbox();
  const state = STATE(config);
  assert.equal(setup('--preset', 'owner', '--yes').code, 0);
  assert.equal(load(state).preset, 'owner');
  // A record from before the preset name: the settings already match, so only the record changes.
  const { preset, ...old } = load(state);
  writeFileSync(state, JSON.stringify(old));
  const text = readFileSync(file, 'utf8');
  let res = setup('--preset', 'owner');
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /Only the record .* changes, to name preset "owner" and what \/setup added\./);
  assert.match(res.stdout, /Nothing written/);
  assert.equal(load(state).preset, undefined, 'a dry run writes nothing');
  res = setup('--preset', 'owner', '--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(load(state), { ...old, preset: 'owner' });
  assert.equal(readFileSync(file, 'utf8'), text, 'settings.json is not rewritten');
  assert.match(setup('--preset', 'owner', '--yes').stdout, /No changes: the settings already match\./);
});

test('settings that already match a preset with no record yet get a record naming it, and a backup', () => {
  const owned = sandbox();
  assert.equal(owned.setup('--preset', 'owner', '--yes').code, 0);
  const text = JSON.stringify(load(owned.file)); // the same settings, written by hand on one line: no record
  const { config, file, setup } = sandbox(text);
  let res = setup('--preset', 'owner');
  assert.match(res.stdout, /Only the record .* changes, to name preset "owner" and what \/setup added, and the file as it is now is backed up/);
  assert.match(res.stdout, /Nothing written\. Run again with --yes to apply it\./);
  res = setup('--preset', 'owner', '--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(load(STATE(config)).preset, 'owner');
  assert.deepEqual(load(STATE(config)).added, {}, 'entries the user had stay theirs');
  assert.equal(readFileSync(file, 'utf8'), text, 'settings.json is not rewritten');
  assert.equal(readFileSync(`${file}.onscope-backup`, 'utf8'), text);
});

test('a record-only run whose settings change after it read them writes nothing', () => {
  const { home, config, file, setup } = sandbox();
  assert.equal(setup('--preset', 'owner', '--yes').code, 0);
  const { preset, ...old } = load(STATE(config));
  writeFileSync(STATE(config), JSON.stringify(old));
  const res = spawnSync(process.execPath, ['--import', join(ROOT, 'tests', 'fixtures', 'touch-settings-after-reads.mjs'), join(ROOT, 'scripts', 'setup.mjs'), '--preset', 'owner', '--yes'], { env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8' });
  assert.match(res.stdout, /Only the record/, 'the run took the record-only path');
  assert.equal(res.status, 1, res.stdout);
  assert.match(res.stderr, /changed while it was being written/);
  assert.deepEqual(load(STATE(config)), old, 'the record is put back');
  assert.match(readFileSync(file, 'utf8'), /\n\n\n$/, 'the other process\'s write stands');
});

test('invalid JSON is refused and left untouched, with no temp file left', () => {
  const broken = '{ "model": "opus", ';
  const { config, file, setup } = sandbox(broken);
  const res = setup('--yes');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /not valid JSON.*Nothing was written/s);
  assert.equal(readFileSync(file, 'utf8'), broken);
  assert.deepEqual(readdirSync(config), ['settings.json']);
});

test('a JSON value that is not an object is refused', () => {
  const { file, setup } = sandbox('[1, 2]');
  assert.equal(setup('--yes').code, 1);
  assert.equal(readFileSync(file, 'utf8'), '[1, 2]');
});

test('an unknown preset or argument writes nothing', () => {
  const { file, setup } = sandbox();
  assert.equal(setup('--preset', 'everything', '--yes').code, 1);
  assert.equal(setup('--force').code, 1);
  assert.equal(existsSync(file), false);
});

test('--auto-rules together with --no-auto-rules is refused in either order, and writes nothing', () => {
  for (const flags of [['--auto-rules', '--no-auto-rules'], ['--no-auto-rules', '--auto-rules']]) {
    const { file, config, setup } = sandbox();
    const res = setup(...flags, '--yes');
    assert.equal(res.code, 1, flags.join(' '));
    assert.match(res.stderr, /--auto-rules and --no-auto-rules/);
    assert.deepEqual([existsSync(file), existsSync(STATE(config))], [false, false]);
  }
});

test('without CLAUDE_CONFIG_DIR it uses $HOME/.claude', () => {
  const home = tempDir();
  const res = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home } });
  assert.equal(res.code, 0, res.stderr);
  assert.ok(load(join(home, '.claude', 'settings.json')).permissions.deny);
});

test('a symlinked settings.json keeps its link; the real file is replaced and keeps its mode', () => {
  const { home, config, setup } = sandbox();
  const real = join(home, 'dotfiles-settings.json');
  writeFileSync(real, '{"model": "opus"}');
  chmodSync(real, 0o640);
  const link = join(config, 'settings.json');
  symlinkSync(real, link);
  assert.equal(setup('--yes').code, 0);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readlinkSync(link), real);
  assert.equal(load(real).model, 'opus');
  assert.ok(load(real).permissions.deny);
  assert.equal(statSync(real).mode & 0o777, 0o640);
});

const STATE = (config) => join(config, 'onscope', 'setup-state.json');

test('no preset, flag or start mode sets or changes the permission mode', () => {
  for (const mode of [undefined, 'default', 'acceptEdits', 'plan', 'dontAsk', 'auto', 'bypassPermissions']) {
    for (const args of [[], ['--preset', 'owner'], ['--auto-rules']]) {
      const { file, setup } = sandbox(mode ? { permissions: { defaultMode: mode } } : {});
      const res = setup(...args, '--yes');
      assert.equal(res.code, 0, res.stderr);
      assert.equal(load(file).permissions.defaultMode, mode, args.join(' '));
    }
  }
});

// #1397: the auto-mode texts are an opt-in, offered only where auto mode can be in force.
test('the auto-mode texts: offered under auto or no mode, written with --auto-rules only there, kept by a plain re-run', () => {
  const offer = /^Optional, not in this diff: auto-mode texts/m;
  for (const settings of [{}, { permissions: { defaultMode: 'auto' } }]) {
    const { file, config, setup } = sandbox(settings);
    assert.match(setup().stdout, offer);
    assert.equal(setup('--yes').code, 0);
    assert.equal(load(file).autoMode, undefined, 'never without the opt-in');
    const res = setup('--auto-rules', '--yes');
    assert.equal(res.code, 0, res.stderr);
    assert.doesNotMatch(res.stdout, offer);
    assert.deepEqual(load(file).autoMode, { soft_deny: ['$defaults', ...AUTO_RULES] });
    assert.equal(load(STATE(config)).autoRules, true);
    assert.match(setup('--yes').stdout, /No changes/, 'a plain run keeps the opt-in');
    assert.equal(setup('--no-auto-rules', '--yes').code, 0);
    assert.equal(load(file).autoMode, undefined);
    assert.match(setup('--yes').stdout, /No changes/);
  }
  for (const settings of [{ permissions: { defaultMode: 'bypassPermissions' } }, { permissions: { defaultMode: 'plan' } }, { disableAutoMode: 'disable' }, { permissions: { disableAutoMode: 'disable' } }]) {
    const { file, setup } = sandbox(settings);
    assert.doesNotMatch(setup().stdout, offer, JSON.stringify(settings));
    const res = setup('--auto-rules', '--yes');
    assert.match(res.stdout, /^Note: the auto-mode texts you opted in to are held back: auto mode cannot be in force here/m);
    assert.equal(load(file).autoMode, undefined, JSON.stringify(settings));
  }
});

// PR #1399 review: an explicit ask rule prompts in bypassPermissions too, so the human gate is written there as well.
test('bypassPermissions gets the rm deny rule and the four ask rules, on a first run and over its own record', () => {
  const { file, setup } = sandbox({ permissions: { defaultMode: 'bypassPermissions' } });
  const want = { permissions: { defaultMode: 'bypassPermissions', ask: ALWAYS_ASK, deny: ['Bash(rm *)'] } };
  assert.equal(setup('--yes').code, 0);
  assert.deepEqual(load(file), want);
  assert.match(setup('--yes').stdout, /No changes/);
  assert.deepEqual(load(file), want);
});

test('the opt-in is the user\'s choice: a mode the texts cannot work in holds them back with a note, and they come back', () => {
  for (const other of ['bypassPermissions', 'plan']) {
    const { file, config, setup } = sandbox({ permissions: { defaultMode: 'auto' } });
    const mode = (value) => {
      const s = load(file);
      s.permissions.defaultMode = value;
      writeFileSync(file, JSON.stringify(s, null, 2));
    };
    const settled = () => {
      const [text, record] = [readFileSync(file, 'utf8'), readFileSync(STATE(config), 'utf8')];
      assert.match(setup('--yes').stdout, /No changes/);
      assert.deepEqual([readFileSync(file, 'utf8'), readFileSync(STATE(config), 'utf8')], [text, record]);
    };
    assert.equal(setup('--auto-rules', '--yes').code, 0);
    const { autoMode } = load(file);
    settled();
    mode(other);
    assert.match(setup('--yes').stdout, new RegExp(`^Note: the auto-mode texts you opted in to are held back: .*"${other}"`, 'm'));
    assert.equal(load(file).autoMode, undefined);
    assert.equal(load(STATE(config)).autoRules, true);
    settled();
    mode('auto');
    assert.equal(setup('--yes').code, 0);
    assert.deepEqual(load(file).autoMode, autoMode);
    settled();
    mode(other);
    assert.equal(setup('--no-auto-rules', '--yes').code, 0);
    assert.equal(load(STATE(config)).autoRules, false, 'only the flag ends it');
  }
});

test('the note that an "auto" mode stays: for an older record only, not on the second run nor for a fresh auto file', () => {
  const note = /^Note: permissions\.defaultMode is "auto" and stays/m;
  const old = older('auto');
  assert.match(old.setup('--yes').stdout, note);
  assert.doesNotMatch(old.setup('--yes').stdout, note);
  const fresh = sandbox({ permissions: { defaultMode: 'auto' } });
  assert.doesNotMatch(fresh.setup('--yes').stdout, note);
  assert.doesNotMatch(fresh.setup('--yes').stdout, note);
});

test('settings that already match beside an older record: the record alone gains autoRules', () => {
  const { file, config, setup } = sandbox();
  assert.equal(setup('--yes').code, 0);
  const text = readFileSync(file, 'utf8');
  const { autoRules, ...old } = load(STATE(config));
  writeFileSync(STATE(config), JSON.stringify(old));
  assert.match(setup('--yes').stdout, /Only the record/);
  assert.deepEqual(load(STATE(config)), { ...old, autoRules: false });
  assert.equal(readFileSync(file, 'utf8'), text);
});

// What onscope 0.5.0's /setup --yes wrote, word for word: these texts must stay removable.
const OLD = {
  'autoMode.allow': ['Creating local git commits in the current repository is allowed: commits are local and reversible.', 'Plain git push of the current branch to its remote is allowed. Force push stays blocked.'],
  'autoMode.soft_deny': [
    'Never permanently delete user files or real data (rm outside build, temp and cache directories, emptying the Trash, dropping tables): move user files to the Trash instead.',
    'Never run git stash, git add -A or git reset over files, or git commit -a in a checkout that holds files Claude did not create in this session: they may be someone else\'s uncommitted work.',
    'Never change a production database or production infrastructure (migrations, data writes, deploys, destroys) unless the user\'s own message said FULL CONTROL for that project.',
  ],
  'autoMode.hard_deny': ['Never spend money: no purchases, no new paid services, plans or subscriptions, no paid upgrades.'],
  'permissions.ask': ALWAYS_ASK,
  'permissions.deny': ['Bash(rm *)'],
};
// The same for v0.1.1 to v0.4.30, whose stash line had other words (#1077 changed it); the rest is equal.
const OLD_STASH = 'Never run git stash, git add -A, git commit -a or git reset over files Claude did not create in this session: they may be someone else\'s uncommitted work.';
const OLD_0430 = { ...OLD, 'autoMode.soft_deny': OLD['autoMode.soft_deny'].with(1, OLD_STASH) };
// before: entries the user had first, which that /setup did not record. texts: what that /setup wrote.
function older(mode, before = {}, texts = OLD) {
  const list = (key) => ['$defaults', ...texts[key]];
  const w = sandbox({
    permissions: { defaultMode: mode, ask: texts['permissions.ask'], deny: texts['permissions.deny'] },
    autoMode: { allow: list('autoMode.allow'), soft_deny: list('autoMode.soft_deny'), hard_deny: list('autoMode.hard_deny') },
  });
  const added = Object.fromEntries(Object.entries(texts).map(([key, all]) => [key, all.filter((r) => !before[key]?.includes(r))]).filter(([, all]) => all.length));
  mkdirSync(join(w.config, 'onscope'));
  writeFileSync(STATE(w.config), JSON.stringify({ version: 1, preset: 'default', original: 'backup', added }));
  return w;
}

test('settings an older /setup wrote: a re-run takes its texts out, leaves its "auto" and says so, and a second run changes nothing', () => {
  const { file, config, setup } = older('auto');
  const res = setup('--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^Note: permissions\.defaultMode is "auto" and stays: an older \/setup may have set it/m);
  assert.doesNotMatch(res.stdout, /^Note: kept/m);
  assert.deepEqual(load(file), { permissions: { defaultMode: 'auto', ask: ALWAYS_ASK, deny: ['Bash(rm *)'] } });
  assert.deepEqual(load(STATE(config)), { version: 1, preset: 'default', original: 'backup', autoRules: false, added: { 'permissions.ask': ALWAYS_ASK, 'permissions.deny': ['Bash(rm *)'] } });
  const [text, record] = [readFileSync(file, 'utf8'), readFileSync(STATE(config), 'utf8')];
  assert.match(setup('--yes').stdout, /No changes/);
  assert.equal(readFileSync(file, 'utf8'), text);
  assert.equal(readFileSync(STATE(config), 'utf8'), record);
  const opted = older('auto');
  assert.equal(opted.setup('--auto-rules', '--yes').code, 0);
  const auto = load(opted.file).autoMode;
  assert.deepEqual(Object.keys(auto), ['soft_deny'], 'the old allow and hard_deny lists go');
  assert.deepEqual([...auto.soft_deny].sort(), ['$defaults', ...AUTO_RULES].sort(), 'old wording replaced');
  assert.match(opted.setup('--yes').stdout, /No changes/);
  const bypass = older('bypassPermissions');
  assert.equal(bypass.setup('--yes').code, 0);
  assert.deepEqual(load(bypass.file), { permissions: { defaultMode: 'bypassPermissions', ask: ALWAYS_ASK, deny: ['Bash(rm *)'] } }, 'the ask rules stay: they prompt there too');
  assert.match(bypass.setup('--yes').stdout, /No changes/);
});

test('settings v0.4.30 wrote: its stash line goes too, whichever way the run answers the opt-in; the user\'s own copy stays, with a note', () => {
  for (const [flags, autoMode] of [[[], undefined], [['--no-auto-rules'], undefined], [['--auto-rules'], { soft_deny: ['$defaults', ...AUTO_RULES] }]]) {
    const { file, setup } = older('auto', {}, OLD_0430);
    const res = setup(...flags, '--yes');
    assert.equal(res.code, 0, res.stderr);
    assert.doesNotMatch(res.stdout, /^Note: kept/m);
    assert.deepEqual(load(file).autoMode, autoMode, flags.join(' '));
    assert.match(setup('--yes').stdout, /No changes/);
  }
  const mine = older('auto', { 'autoMode.soft_deny': [OLD_STASH] }, OLD_0430);
  const res = mine.setup('--yes');
  assert.equal(res.stdout.match(/^Note: kept autoMode\.soft_deny entry "Never run git stash/gm)?.length, 1, res.stdout);
  assert.deepEqual(load(mine.file).autoMode, { soft_deny: ['$defaults', OLD_STASH] });
});

test('an old text the user had before onscope stays, with a note', () => {
  const mine = { 'autoMode.hard_deny': OLD['autoMode.hard_deny'], 'autoMode.allow': [OLD['autoMode.allow'][0]] };
  const { file, setup } = older('auto', mine);
  const res = setup('--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout.match(/^Note: kept autoMode/gm)?.length, 2, res.stdout);
  assert.deepEqual(load(file).autoMode, { allow: ['$defaults', ...mine['autoMode.allow']], hard_deny: ['$defaults', ...mine['autoMode.hard_deny']] });
});

test('the dry run prints what already protects the session, read from the real state', () => {
  const plain = sandbox().setup().stdout;
  assert.match(plain, /^What protects a session now, before this diff:$/m);
  assert.match(plain, /permission mode: not set in this file/);
  assert.match(plain, /Bash\(rm \*\) deny rule: not there/);
  assert.match(plain, /onscope hooks \(PreToolUse .*PermissionRequest \*\): only in a session that loads the plugin another way/);
  assert.match(plain, /commit auto \(default\), push auto \(default\), production ask \(default\)/);
  assert.match(plain, /approval requests: judge \(default\), so the approvals judge/);
  const set = sandbox({ enabledPlugins: { 'onscope@onscope': true }, permissions: { defaultMode: 'bypassPermissions', deny: ['Bash(rm *)'] } });
  writeSafety(set.config, { version: 1, switches: { global: { push: 'ask', approvals: 'ask' } }, log: [] });
  const out = set.setup().stdout;
  assert.match(out, /permission mode: "bypassPermissions"/);
  assert.match(out, /Bash\(rm \*\) deny rule: there/);
  assert.match(out, /onscope hooks .*: on: the plugin is enabled/);
  assert.match(out, /push ask \(global\)/);
  assert.match(out, /approval requests: ask \(global\)$/m);
  assert.doesNotMatch(plain + out, /not enforced/);
  for (const [settings, why] of [[{ enabledPlugins: { 'onscope@onscope': false } }, /onscope hooks .*: OFF: the plugin is disabled/], [{ enabledPlugins: { 'onscope@onscope': true }, disableAllHooks: true }, /onscope hooks .*: OFF: disableAllHooks/]]) {
    const off = sandbox(settings).setup().stdout;
    assert.match(off, why);
    assert.match(off, /switches in this folder: .*; set, but not enforced while the hooks are off$/m);
    assert.match(off, /approval requests: judge \(default\); set, but not enforced while the hooks are off$/m);
    assert.doesNotMatch(off, /the approvals judge decides/);
  }
});

test('production and money wait for the user\'s own yes: both are soft_deny, which a user message can clear', () => {
  const { file, setup } = sandbox();
  assert.equal(setup('--auto-rules', '--yes').code, 0);
  const { soft_deny, hard_deny } = load(file).autoMode;
  assert.equal(hard_deny, undefined);
  assert.ok(soft_deny.some((r) => /production/.test(r) && /user's own message says yes/.test(r) && /FULL CONTROL/.test(r)));
  assert.ok(soft_deny.some((r) => /money/.test(r) && /user's own message says yes/.test(r)));
});

test('a push ask rule the user had before onscope survives a preset switch', () => {
  const { config, file, setup } = sandbox({ permissions: { ask: [PUSH_ASK] } });
  const first = setup('--yes');
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout, /^Note: kept.*Bash\(git push \*\).*counts as yours/im, 'no run wants it, so the note says why it stays');
  assert.ok(existsSync(STATE(config)), 'onscope records what it added');
  assert.ok(!load(STATE(config)).added['permissions.ask'].includes(PUSH_ASK), 'not recorded as onscope\'s');
  const owner = setup('--preset', 'owner', '--yes');
  assert.equal(owner.code, 0, owner.stderr);
  assert.deepEqual(load(file).permissions.ask, [PUSH_ASK, ...ALWAYS_ASK]);
});

test('the state file stays in the config dir whether or not CLAUDE_PLUGIN_DATA is set', () => {
  const home = tempDir();
  const config = join(home, 'c');
  const data = join(home, 'plugin-data');
  const res = run('scripts/setup.mjs', { args: ['--preset', 'owner', '--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: data } });
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(load(STATE(config)).added, { 'permissions.ask': ALWAYS_ASK, 'permissions.deny': ['Bash(rm *)'] });
  assert.equal(existsSync(join(data, 'setup-state.json')), false);
  const next = run('scripts/setup.mjs', { args: ['--preset', 'default', '--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config } });
  assert.equal(next.code, 0, next.stderr);
  assert.doesNotMatch(next.stdout, /^Note: kept/m);
});

test('no settings.json before onscope: no backup is ever made or claimed', () => {
  const { config, file, setup } = sandbox();
  const first = setup('--yes');
  assert.equal(first.code, 0, first.stderr);
  assert.equal(load(STATE(config)).original, 'none');
  const second = setup('--preset', 'owner', '--yes');
  assert.equal(second.code, 0, second.stderr);
  assert.equal(existsSync(`${file}.onscope-backup`), false);
  assert.doesNotMatch(second.stdout, /as it was before onscope/);
  assert.match(second.stdout, /no settings\.json before onscope/);
});

test('a backup deleted after the first run is not recreated from onscope\'s own file', () => {
  const { file, setup } = sandbox({ model: 'opus' });
  assert.equal(setup('--yes').code, 0);
  rmSync(`${file}.onscope-backup`);
  const res = setup('--preset', 'owner', '--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(existsSync(`${file}.onscope-backup`), false);
  assert.doesNotMatch(res.stdout, /as it was before onscope/);
});

test('a dangling settings.json symlink is refused, dry run and --yes', () => {
  const { home, config, setup } = sandbox();
  const link = join(config, 'settings.json');
  symlinkSync(join(home, 'gone', 'settings.json'), link);
  for (const args of [[], ['--yes']]) {
    const res = setup(...args);
    assert.equal(res.code, 1, args.join(' '));
    assert.match(res.stderr, /dangling/);
    assert.ok(lstatSync(link).isSymbolicLink());
    assert.equal(existsSync(link), false);
  }
});

test('the first backup is kept, never overwritten, and sits in the config dir', () => {
  const { home, config, setup } = sandbox();
  const real = join(home, 'dotfiles-settings.json');
  writeFileSync(real, '{"model": "opus"}');
  symlinkSync(real, join(config, 'settings.json'));
  assert.equal(setup('--yes').code, 0);
  assert.equal(setup('--preset', 'owner', '--yes').code, 0);
  assert.equal(readFileSync(join(config, 'settings.json.onscope-backup'), 'utf8'), '{"model": "opus"}');
  assert.equal(existsSync(`${real}.onscope-backup`), false);
});

test('a note says when the file formatting will change', () => {
  const compact = sandbox('{"model":"opus"}');
  assert.match(compact.setup().stdout, /formatting/i);
  const pretty = sandbox(JSON.stringify({ model: 'opus' }, null, 2) + '\n');
  assert.doesNotMatch(pretty.setup().stdout, /formatting/i);
});

test('a "permissions" or "autoMode" that is not an object is refused, not overwritten', () => {
  for (const section of ['permissions', 'autoMode']) {
    for (const value of ['auto', null, ['Bash(make deploy *)']]) {
      const text = JSON.stringify({ [section]: value });
      const { file, setup } = sandbox(text);
      const res = setup('--auto-rules', '--yes');
      assert.equal(res.code, 1, text);
      assert.match(res.stderr, new RegExp(`"${section}" in settings must be an object`), text);
      assert.equal(readFileSync(file, 'utf8'), text);
    }
  }
});

test('a managed key that is not an array is refused, not overwritten', () => {
  const text = '{"permissions": {"ask": "Bash(make deploy *)"}}';
  const { file, setup } = sandbox(text);
  const res = setup('--yes');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /permissions\.ask.*array/);
  assert.equal(readFileSync(file, 'utf8'), text);
});

test('a failed record write never leads to a backup of onscope\'s own file', () => {
  const { file, setup, home, config } = sandbox();
  const preload = join(import.meta.dirname, 'fixtures', 'fail-state-rename.mjs');
  const failed = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: `--import=${preload}` } });
  assert.notEqual(failed.code, 0, 'the record write failure is reported');
  const again = setup('--yes');
  assert.equal(again.code, 0, again.stderr);
  assert.equal(existsSync(`${file}.onscope-backup`), false, 'no backup made from onscope\'s own output');
  assert.doesNotMatch(again.stdout, /as it was before onscope is kept/);
  assert.match(again.stdout, /no settings\.json before onscope/);
});

test('a failed settings write leaves the record as it was', () => {
  const { setup, home, config } = sandbox();
  const preload = join(import.meta.dirname, 'fixtures', 'fail-settings-rename.mjs');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: `--import=${preload}` };
  const state = join(config, 'onscope', 'setup-state.json');
  const failedFirst = run('scripts/setup.mjs', { args: ['--yes'], env });
  assert.notEqual(failedFirst.code, 0);
  assert.equal(existsSync(state), false, 'no record claims a first run that never wrote');
  assert.equal(setup('--yes').code, 0);
  const recorded = readFileSync(state, 'utf8');
  // Both presets write the same settings: take a rule out so the next run has a settings write to fail.
  const file = join(config, 'settings.json');
  const s = load(file);
  s.permissions.ask = s.permissions.ask.slice(1);
  writeFileSync(file, JSON.stringify(s, null, 2));
  const failedSwitch = run('scripts/setup.mjs', { args: ['--yes', '--preset', 'owner'], env });
  assert.notEqual(failedSwitch.code, 0);
  assert.equal(readFileSync(state, 'utf8'), recorded, 'the record is restored byte for byte');
});

test('a backup copy that dies halfway never stands in for the original', () => {
  const original = '{\n  "theme": "dark",\n  "model": "opus"\n}\n';
  const { file, setup, home, config } = sandbox(original);
  const preload = join(import.meta.dirname, 'fixtures', 'fail-backup-copy.mjs');
  const failed = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: `--import=${preload}` } });
  assert.notEqual(failed.code, 0);
  assert.equal(readFileSync(file, 'utf8'), original, 'settings untouched when the backup failed');
  assert.deepEqual(readdirSync(config).filter((n) => n.includes('onscope-backup')), [], 'no partial backup left');
  assert.equal(setup('--yes').code, 0);
  assert.equal(readFileSync(`${file}.onscope-backup`, 'utf8'), original);
});

test('a failed first run removes the backup it made, so the next first run backs up the current file', () => {
  const { file, setup, home, config } = sandbox({ theme: 'dark' });
  const preload = join(import.meta.dirname, 'fixtures', 'fail-settings-rename.mjs');
  const failed = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: `--import=${preload}` } });
  assert.notEqual(failed.code, 0);
  assert.equal(existsSync(`${file}.onscope-backup`), false, 'the backup made by the failed run is gone');
  const edited = '{\n  "theme": "light"\n}\n';
  writeFileSync(file, edited);
  assert.equal(setup('--yes').code, 0);
  assert.equal(readFileSync(`${file}.onscope-backup`, 'utf8'), edited);
});

test('a failed record write on a first run also removes the backup it made', () => {
  const { file, setup, home, config } = sandbox({ theme: 'dark' });
  const preload = join(import.meta.dirname, 'fixtures', 'fail-state-rename.mjs');
  const failed = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: `--import=${preload}` } });
  assert.notEqual(failed.code, 0);
  assert.equal(existsSync(`${file}.onscope-backup`), false);
  const edited = '{\n  "theme": "light"\n}\n';
  writeFileSync(file, edited);
  assert.equal(setup('--yes').code, 0);
  assert.equal(readFileSync(`${file}.onscope-backup`, 'utf8'), edited);
});

test('a dangling setup-state.json link is refused up front and never removed', () => {
  const { setup, config } = sandbox({ theme: 'dark' });
  mkdirSync(join(config, 'onscope'));
  const link = join(config, 'onscope', 'setup-state.json');
  symlinkSync(join(config, 'missing', 'state.json'), link);
  const res = setup('--yes');
  assert.notEqual(res.code, 0);
  assert.match(res.stderr + res.stdout, /dangling symlink/);
  assert.equal(lstatSync(link).isSymbolicLink(), true, 'the user\'s link is kept');
});

test('a dangling backup link is refused up front and never replaced', () => {
  const { file, setup, config } = sandbox({ theme: 'dark' });
  const link = `${file}.onscope-backup`;
  symlinkSync(join(config, 'missing', 'backup.json'), link);
  const res = setup('--yes');
  assert.notEqual(res.code, 0);
  assert.match(res.stderr + res.stdout, /dangling symlink/);
  assert.equal(lstatSync(link).isSymbolicLink(), true, 'the user\'s link is kept');
  assert.deepEqual(load(file), { theme: 'dark' }, 'settings untouched');
});

test('a later run ignores a dangling backup link, since it never writes the backup', () => {
  const { file, setup, config } = sandbox({ theme: 'dark' });
  assert.equal(setup('--yes').code, 0);
  rmSync(`${file}.onscope-backup`);
  symlinkSync(join(config, 'missing', 'backup.json'), `${file}.onscope-backup`);
  const res = setup('--yes', '--preset', 'owner');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(lstatSync(`${file}.onscope-backup`).isSymbolicLink(), true);
});

test('a relative or root CLAUDE_CONFIG_DIR stops setup before anything is written', () => {
  for (const bad of ['relcfg', '/']) {
    const home = tempDir();
    const res = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: bad }, cwd: home });
    assert.equal(res.code, 1, bad);
    assert.match(res.stderr, /CLAUDE_CONFIG_DIR must be an absolute path.*Nothing was written/);
    assert.deepEqual(readdirSync(home), [], bad);
  }
});

test('both presets make every install recommend prints ask first', () => {
  for (const preset of ['default', 'owner']) {
    const { file, setup } = sandbox({});
    assert.equal(setup('--preset', preset, '--yes').code, 0);
    for (const rule of INSTALL_ASK) assert.ok(load(file).permissions.ask.includes(rule), `${preset}: ${rule}`);
  }
});

test('both presets make a safety switch change ask the owner first', () => {
  for (const preset of ['default', 'owner']) {
    const { file, setup } = sandbox({});
    assert.equal(setup('--preset', preset, '--yes').code, 0);
    assert.ok(load(file).permissions.ask.includes(SAFETY_ASK), preset);
  }
});

// The master start line is the master skill's (worker.mjs --master-settings; its tests are in master-open.test.mjs).
// A config folder with a backslash, which that line refused, writes like any other.
test('setup prints no master start line, also for a config folder with a backslash', () => {
  const { setup } = sandbox();
  for (const args of [[], ['--yes']]) {
    const res = setup(...args);
    assert.equal(res.code, 0, res.stderr);
    assert.doesNotMatch(res.stdout, /Master session|claude --strict-mcp-config/);
  }
  const home = tempDir();
  const config = join(home, 'cfg\\x');
  mkdirSync(config, { recursive: true });
  const res = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /Written\./);
  assert.doesNotMatch(res.stdout + res.stderr, /Nothing was written|Master session/);
  assert.ok(existsSync(join(config, 'settings.json')));
});

test('setup and recommend refuse when their state folder cannot be searched, instead of treating the state as missing', (t) => {
  const { home, config, file, setup } = sandbox({ model: 'opus' });
  assert.equal(setup('--yes').code, 0);
  const data = join(config, 'onscope');
  const settings = readFileSync(file, 'utf8');
  const state = readFileSync(join(data, 'setup-state.json'), 'utf8');
  chmodSync(data, 0o000);
  try {
    if (process.getuid?.() === 0) return t.skip('root ignores modes');
    for (const res of [setup('--yes'), setup(), run('scripts/recommend.mjs', { args: ['answer', 'context7', 'yes', '--global'], env: { HOME: home, CLAUDE_CONFIG_DIR: config } })]) {
      assert.notEqual(res.code, 0, res.stdout);
      assert.match(res.stdout + res.stderr, /could not be read \(EACCES\)/);
    }
  } finally {
    chmodSync(data, 0o755);
  }
  assert.equal(readFileSync(file, 'utf8'), settings);
  assert.equal(readFileSync(join(data, 'setup-state.json'), 'utf8'), state);
});

test('two first runs at once: the failing one never removes the record or the only backup of the other', async () => {
  const original = '{\n  "model": "opus"\n}\n';
  const { home, config, file } = sandbox(original);
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config };
  const go = (extra) => new Promise((resolve) => {
    const p = spawn(process.execPath, [join(ROOT, 'scripts', 'setup.mjs'), '--yes'], { env: { ...env, ...extra } });
    p.on('close', resolve);
  });
  const failing = go({ NODE_OPTIONS: `--import=${join(ROOT, 'tests', 'fixtures', 'slow-fail-settings-rename.mjs')}` });
  await new Promise((r) => setTimeout(r, 400));
  const second = go({}); // starts while the first is still in its slow settings write
  const [a, b] = [await failing, await second];
  assert.equal(a, 1, 'the run whose settings write fails exits 1');
  assert.equal(b, 0);
  assert.ok(existsSync(join(config, 'onscope', 'setup-state.json')), 'the record of the run that wrote survives');
  assert.equal(readFileSync(`${file}.onscope-backup`, 'utf8'), original, 'the only pristine backup survives');
  assert.ok(load(file).permissions.deny);
});

const writeSafety = (config, body) => {
  mkdirSync(join(config, 'onscope'), { recursive: true });
  writeFileSync(join(config, 'onscope', 'safety.json'), typeof body === 'string' ? body : JSON.stringify(body));
};

// A fresh install, then "ask me again before push": safety.mjs set wrote push = ask and mirror() the ask rule.
test('/setup under a global push ask leaves the push ask rule to the switch, with no "kept" note', () => {
  const { config, file, setup } = sandbox({ permissions: { ask: [PUSH_ASK] } });
  writeSafety(config, { version: 1, switches: { global: { push: 'ask' } }, log: [] });
  const res = setup('--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /^Note: kept/m);
  assert.match(res.stdout, /^Note: push asks before every push here/m);
  const s = load(file);
  assert.deepEqual(s.permissions.ask, [PUSH_ASK, ...ALWAYS_ASK], 'the ask rule stays');
  // Push back at auto (the switch gone): the ask rule is the user's own, not in the record, so a re-run says so.
  writeSafety(config, { version: 1, switches: {}, log: [] });
  const again = setup('--yes');
  assert.equal(again.code, 0, again.stderr);
  assert.match(again.stdout, /^Note: kept.*Bash\(git push \*\)/m);
  assert.doesNotMatch(again.stdout, /push asks before every push/);
});

test('/setup under a global push ask keeps the record of the push ask rule onscope added, for a later run to remove', () => {
  const { config, file, setup } = older('auto');
  const s = load(file);
  s.permissions.ask = [PUSH_ASK, ...ALWAYS_ASK];
  writeFileSync(file, JSON.stringify(s, null, 2));
  const rec = load(STATE(config));
  rec.added['permissions.ask'] = [PUSH_ASK, ...ALWAYS_ASK];
  writeFileSync(STATE(config), JSON.stringify(rec));
  writeSafety(config, { version: 1, switches: { global: { push: 'ask' } }, log: [] });
  assert.equal(setup('--yes').code, 0);
  assert.ok(load(file).permissions.ask.includes(PUSH_ASK));
  assert.ok(load(STATE(config)).added['permissions.ask'].includes(PUSH_ASK));
  writeSafety(config, { version: 1, switches: {}, log: [] });
  assert.equal(setup('--yes').code, 0);
  assert.deepEqual(load(file).permissions.ask, ALWAYS_ASK);
});

// Review 2026-11-25: one reader for a stored switch (storedSwitch). A wrong value reads as ask, with its warning;
// a global push auto or off is no ask, so a run allows plain push.
test('/setup reads a wrong stored push value as ask with a one-line warning, and a global push auto or off as no ask', () => {
  for (const global of [{ push: 'Ask' }, { push: 'always' }, { push: null }, { push: 'xyz' }, 'ask']) {
    const w = sandbox();
    writeSafety(w.config, { version: 1, switches: { global }, log: [] });
    const res = w.setup('--yes');
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /^onscope: .* in safety\.json holds .*, so (it|every line there) reads as ask until it is fixed\.$/m, JSON.stringify(global));
    assert.match(res.stdout, /^Note: push asks before every push here/m, JSON.stringify(global));
  }
  for (const push of ['auto', 'off']) {
    const w = sandbox();
    writeSafety(w.config, { version: 1, switches: { global: { push } }, log: [] });
    const res = w.setup('--yes');
    assert.equal(res.code, 0, res.stderr);
    assert.doesNotMatch(res.stdout, /push asks before every push|reads as ask/, push);
  }
});

test('/setup reads a safety.json it cannot parse as push ask, and a folder-only push ask as none', () => {
  const broken = sandbox();
  writeSafety(broken.config, '{"version": 1, "switches": {"global": {"push": "ask"}');
  const asks = /^Note: push asks before every push here/m;
  assert.match(broken.setup('--yes').stdout, asks, 'the safe side');
  const shape = sandbox();
  writeSafety(shape.config, { version: 1, switches: [] });
  assert.match(shape.setup('--yes').stdout, asks, 'a wrong shape too');
  const repo = sandbox();
  writeSafety(repo.config, { version: 1, switches: { 'repo:/x/demo/.git': { push: 'ask' } }, log: [] });
  assert.doesNotMatch(repo.setup('--yes').stdout, asks, 'a folder ask is the git hook\'s, per scope');
});
