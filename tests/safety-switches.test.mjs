// scripts/safety.mjs: scopes, defaults, storing a switch and its mirror in settings.json.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT, run, tempDir } from './helpers.mjs';
import { PUSH_ALLOW } from './../scripts/safety.mjs';
import { PRODUCTION_TEXTS } from '../scripts/setup.mjs';
import { node, arm, setAs, transcript, say, ownerSet, PUSH_ASK, gitq, sandbox, load, confirmedLog, marksFor, esc } from './lib/safety-helpers.mjs';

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
    const res = safetyCli(cmd, 'push', 'off', '--scope', 'global');
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /global: push auto → off/);
    assert.match(res.stdout, /- +"Bash\(git push \*\)"/);
    assert.match(res.stdout, /Nothing written/);
  }
  assert.equal(existsSync(safetyFile), false);
  assert.equal(readFileSync(settingsFile, 'utf8'), before);
});

test('the owner flow stores the switch, logs the confirmed request by its id, and prints a quoted absolute undo line', () => {
  const { repo, key, env, safetyFile, owner } = sandbox();
  assert.equal(run('scripts/safety.mjs', { args: ['set', 'push', 'ask', '--yes'], env }).code, 0, 'push asks globally first');
  const res = owner('push', 'auto', '--scope', 'repo', '--cwd', repo);
  assert.equal(res.code, 0, res.stderr);
  const s = load(safetyFile);
  assert.equal(s.version, 1);
  assert.equal(s.switches[key].push, 'auto');
  assert.equal(s.log.length, 2);
  const entry = s.log[1];
  assert.deepEqual([entry.scope, entry.line, entry.from, entry.to, entry.by], [key, 'push', 'ask', 'auto', 'owner yes']);
  assert.match(entry.request, /^[0-9a-f]{16}$/);
  assert.match(entry.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  // the global ask it overrides is no copy to restore: the undo removes this scope's switch (#949 4)
  assert.ok(res.stdout.includes(`node '${join(ROOT, 'scripts', 'safety.mjs')}' set 'push' 'unset' --scope '${key}' --yes`), res.stdout);
});

test('later yes marks never push out the mark that proves a live switch', () => {
  const { repo, key, marksFile, safetyCli, owner } = sandbox();
  assert.equal(owner('push', 'auto', '--scope', 'repo', '--cwd', repo).code, 0);
  // Hundreds of earlier yes marks that were never used and have expired.
  const old = { at: '2026-01-01T00:00:00.000Z', scope: 'global', line: 'push', to: 'auto', session: 'old' };
  const filler = Array.from({ length: 250 }, (_, i) => ({ ...old, request: `old-${i}` }));
  writeFileSync(marksFile, JSON.stringify({ marks: [...load(marksFile).marks, ...filler] }));
  assert.equal(owner('push', 'auto', '--scope', 'global').code, 0);
  const show = JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout);
  assert.deepEqual(show.lines.push, { value: 'auto', scope: key });
});

test('the printed undo line is one shell command whose words are exactly the values, even for odd folder names', () => {
  const home = tempDir();
  const repo = join(home, "it's $(touch pwned) `x`; y");
  mkdirSync(repo, { recursive: true });
  gitq('init', '-q', repo);
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config') };
  const res = ownerSet(env, 'push', 'off', '--scope', `repo:${repo}`);
  assert.equal(res.code, 0, res.stderr);
  const line = /\((node '.*--yes)\)\.$/m.exec(res.stdout)[1];
  const words = spawnSync('sh', ['-c', `printf '%s\\n' ${line.slice(5)}`], { cwd: home, encoding: 'utf8' }).stdout.trim().split('\n');
  assert.deepEqual(words, [join(ROOT, 'scripts', 'safety.mjs'), 'set', 'push', 'auto', '--scope', `repo:${realpathSync(repo)}/.git`, '--yes']);
  assert.equal(existsSync(join(home, 'pwned')), false);
});

test('repo scopes are keyed by the real git common dir: worktrees share it, a same-named clone does not', () => {
  const { home, repo, key, safetyCli, owner } = sandbox();
  gitq('-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'i');
  const wt = join(home, 'wt', 'feature');
  gitq('-C', repo, 'worktree', 'add', '-q', wt);
  const clone = join(home, 'scratch', 'shop-demo-api');
  mkdirSync(clone, { recursive: true });
  gitq('init', '-q', clone);
  assert.equal(owner('push', 'auto', '--scope', `repo:${repo}`).code, 0);
  assert.match(safetyCli('show', '--cwd', wt).stdout, new RegExp(`push +auto +\\(${esc(key)}\\)`));
  assert.match(safetyCli('show', '--cwd', clone).stdout, /push +auto +\(default: own branch only; set push auto to cover other branches\)/);
});

test('a dotfiles repo at HOME gives no repo scope to the folders under it', () => {
  const { home, safetyFile, safetyCli } = sandbox();
  gitq('init', '-q', home);
  const proj = join(home, 'notes');
  mkdirSync(proj);
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: { [`repo:${realpathSync(home)}/.git`]: { push: 'auto' } }, log: [] }));
  assert.match(safetyCli('show', '--cwd', proj).stdout, /push +auto +\(default: own branch only; set push auto to cover other branches\)/);
  const res = safetyCli('set', 'push', 'off', '--scope', 'repo', '--cwd', proj, '--yes');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /home folder/);
});

// On a case-insensitive volume (macOS default) a case-swapped spelling names the same folder,
// and must give the same scope keys and the same HOME check.
const swap = (p) => p.replace(/[a-z]/g, (c) => c.toUpperCase());
test('a case-swapped path gives the same repo key and the same HOME check', () => {
  const { home, repo, key, safetyFile, safetyCli, owner } = sandbox();
  const insensitive = existsSync(swap(repo));
  const res = owner('push', 'auto', '--scope', `repo:${swap(repo)}`);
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
  const { repo, key, safetyFile, marksFile, safetyCli } = sandbox();
  const switches = { global: { push: 'ask', production: 'ask' }, 'domain:shop-demo': { push: 'off', production: 'auto' }, [key]: { push: 'auto' } };
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches, domains: { 'shop-demo': [realpathSync(repo)] }, log: confirmedLog(switches) }));
  writeFileSync(marksFile, marksFor(confirmedLog(switches)));
  const res = safetyCli('show', '--cwd', repo);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`push +auto +\\(${esc(key)}\\)`));
  assert.match(res.stdout, /production +auto +\(domain:shop-demo\)/);
  assert.match(res.stdout, /commit +auto +\(default\)/);
});

test('a domain switch snapshots its folders; later edits to domain.md change nothing', () => {
  const { repo, home, domainFile, safetyFile, safetyCli, owner } = sandbox();
  assert.equal(owner('production', 'auto', '--scope', 'domain:shop-demo').code, 0);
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
  const res = ownerSet({ CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR, HOME: '' }, 'production', 'auto', '--scope', 'domain:shop-demo');
  assert.equal(res.code, 0, res.stderr);
  const [folder] = load(safetyFile).domains['shop-demo'];
  assert.notEqual(folder, '/work/shop-demo-api');
  assert.ok(folder.startsWith(userInfo().homedir), folder);
});

test('every change is logged, and an unchanged value is not a change', () => {
  const { safetyFile, safetyCli, owner } = sandbox();
  owner('secret-scan', 'off');
  safetyCli('set', 'secret-scan', 'ask', '--yes');
  const same = safetyCli('set', 'secret-scan', 'ask', '--yes');
  assert.match(same.stdout, /already/);
  assert.deepEqual(load(safetyFile).log.map((e) => `${e.from}>${e.to}`), ['ask>off', 'off>ask']);
});

test('defaults: commit auto, push auto, approvals judge, the rest ask: with no /setup, after either preset, and whatever its record says', () => {
  // Owner, 2026-11-25: push is auto by default for every user, not only the owner preset.
  const { home, env, safetyCli } = sandbox();
  const record = join(env.CLAUDE_CONFIG_DIR, 'onscope', 'setup-state.json');
  const want = { commit: 'auto', push: 'auto', production: 'ask', 'secret-scan': 'ask', approvals: 'judge' };
  const lines = () => Object.fromEntries(Object.entries(JSON.parse(safetyCli('show', '--json', '--cwd', home).stdout).lines).map(([l, v]) => [l, v.scope === 'default' && v.value]));
  assert.deepEqual(lines(), want, 'no /setup');
  for (const preset of ['default', 'owner']) {
    assert.equal(run('scripts/setup.mjs', { args: ['--preset', preset, '--yes'], env }).code, 0);
    assert.deepEqual(lines(), want, preset);
  }
  writeFileSync(record, JSON.stringify({ version: 1, preset: 'everything', original: 'backup', added: {} }));
  assert.deepEqual(lines(), want, 'a record naming an unknown preset');
  writeFileSync(record, '{not json');
  assert.deepEqual(lines(), want, 'a record that does not parse');
  // "ask me again before push" still sets push ask, and it needs no yes.
  assert.equal(safetyCli('set', 'push', 'ask', '--yes').code, 0);
  assert.match(safetyCli('show', '--cwd', home).stdout, /push +ask +\(global\)/);
});

// Review 2026-11-25: only a global push set changes the machine-wide push rules; a repo or project push auto
// dropped the user's own Bash(git push *) ask rule, or allowed push for every folder.
test('the mirror: a repo or project push auto keeps the machine-wide ask rule, adds no push allow, and names its folder in auto-mode prose', () => {
  const { repo, settingsFile, owner } = sandbox({ settings: { model: 'opus', permissions: { ask: [PUSH_ASK, 'Bash(make deploy *)'] } } });
  const res = owner('push', 'auto', '--scope', 'repo', '--cwd', repo);
  assert.equal(res.code, 0, res.stderr);
  const s = load(settingsFile);
  assert.equal(s.model, 'opus');
  assert.deepEqual(s.permissions.ask, [PUSH_ASK, 'Bash(make deploy *)']);
  assert.equal(s.autoMode.allow[0], '$defaults');
  assert.ok(!s.autoMode.allow.includes(PUSH_ALLOW), JSON.stringify(s.autoMode.allow));
  assert.ok(s.autoMode.allow.includes(`onscope switch: push in the repository at ${realpathSync(repo)}: plain git push of the current branch runs without asking (never force push); the owner said so.`), JSON.stringify(s.autoMode.allow));
  for (const args of [['--scope', 'repo', '--cwd'], ['--scope', 'domain:shop-demo']]) {
    const none = sandbox();
    assert.equal(none.owner('push', 'auto', ...args, ...(args.length === 3 ? [none.repo] : [])).code, 0);
    const after = load(none.settingsFile);
    assert.ok(!(after.autoMode?.allow ?? []).includes(PUSH_ALLOW), `${args[1]}: ${JSON.stringify(after.autoMode)}`);
    assert.ok((after.autoMode?.allow ?? []).some((r) => r.startsWith('onscope switch: push in ')), args[1]);
  }
});

test('the mirror: global push ask keeps the ask rule, a repo switch leaves it; switching back removes the repo prose', () => {
  const { repo, settingsFile, safetyCli, owner } = sandbox({ settings: { permissions: { ask: [PUSH_ASK] } } });
  assert.equal(safetyCli('set', 'push', 'ask', '--yes').code, 0);
  owner('push', 'auto', '--scope', 'repo', '--cwd', repo);
  assert.deepEqual(load(settingsFile).permissions.ask, [PUSH_ASK], 'a narrower auto leaves the machine-wide ask rule');
  safetyCli('set', 'push', 'ask', '--scope', 'repo', '--cwd', repo, '--yes');
  const s = load(settingsFile);
  assert.deepEqual(s.permissions.ask, [PUSH_ASK]);
  assert.ok(!(s.autoMode?.allow ?? []).some((r) => r.startsWith('onscope switch:')));
});

test('the mirror: FULL CONTROL is production auto for the domain, in auto-mode prose with its snapshot folders', () => {
  const { repo, settingsFile, owner } = sandbox();
  const res = owner('production', 'auto', '--scope', 'domain:shop-demo');
  assert.equal(res.code, 0, res.stderr);
  const allow = load(settingsFile).autoMode.allow;
  assert.ok(allow.some((r) => /FULL CONTROL/.test(r) && r.includes(`project shop-demo (folders ${realpathSync(repo)})`)), JSON.stringify(allow));
});

test('the mirror: a global commit or push ask takes out the allow an older /setup wrote; auto leaves it and writes none', () => {
  const COMMIT_ALLOW = 'Creating local git commits in the current repository is allowed: commits are local and reversible.';
  const both = ['$defaults', COMMIT_ALLOW, PUSH_ALLOW];
  for (const [line, text] of [['commit', COMMIT_ALLOW], ['push', PUSH_ALLOW]]) {
    const { settingsFile, safetyCli, owner } = sandbox({ settings: { autoMode: { allow: both } } });
    const allow = () => load(settingsFile).autoMode.allow;
    assert.equal(owner(line, 'auto', '--scope', 'global').code, 0);
    assert.deepEqual(allow(), both, `${line} auto`);
    assert.equal(safetyCli('set', line, 'ask', '--scope', 'global', '--yes').code, 0);
    assert.deepEqual(allow(), both.filter((r) => r !== text), `${line} ask`);
    assert.equal(owner(line, 'auto', '--scope', 'global').code, 0);
    assert.deepEqual(allow(), both.filter((r) => r !== text), `${line} auto again`);
  }
});

test('the mirror: global production auto removes the production text /setup added, in either wording; back at ask restores the one in the record', () => {
  const OLD = 'Never change a production database or production infrastructure (migrations, data writes, deploys, destroys) unless the user\'s own message said FULL CONTROL for that project.';
  for (const from of ['opt-in', 'older /setup', 'no opt-in']) {
    const home = tempDir();
    const config = join(home, 'config');
    const env = { HOME: home, CLAUDE_CONFIG_DIR: config };
    const setup = (...args) => assert.equal(run('scripts/setup.mjs', { args: [...args, '--yes'], env }).code, 0);
    if (from === 'older /setup') {
      mkdirSync(join(config, 'onscope'), { recursive: true });
      writeFileSync(join(config, 'settings.json'), JSON.stringify({ autoMode: { soft_deny: ['$defaults', OLD] } }));
      writeFileSync(join(config, 'onscope', 'setup-state.json'), JSON.stringify({ version: 1, preset: 'default', original: 'none', added: { 'autoMode.soft_deny': [OLD] } }));
    } else setup(...(from === 'opt-in' ? ['--auto-rules'] : []));
    const prod = () => (load(join(config, 'settings.json')).autoMode?.soft_deny ?? []).filter((r) => /production/.test(r));
    const start = prod();
    assert.equal(start.length, from === 'no opt-in' ? 0 : 1, from);
    assert.equal(ownerSet(env, 'production', 'auto').code, 0);
    assert.deepEqual(prod(), [], from);
    if (from === 'opt-in') {
      assert.match(run('scripts/setup.mjs', { args: [], env }).stdout, /^Note: production is open everywhere \(a global production switch\)/m);
      setup();
      assert.deepEqual(prod(), [], 'a /setup re-run does not undo the owner\'s FULL CONTROL');
    }
    assert.equal(run('scripts/safety.mjs', { args: ['set', 'production', 'ask', '--yes'], env }).code, 0);
    assert.deepEqual(prod(), start, from);
    if (from !== 'opt-in') continue;
    setup('--no-auto-rules');
    assert.deepEqual(prod(), [], 'still onscope\'s own in the record, so an opt-out removes it');
  }
});

test('/setup offers only the auto-mode texts it would write: no production text while a global production auto or off stands', () => {
  for (const value of ['auto', 'off']) {
    const home = tempDir();
    const config = join(home, 'config');
    const env = { HOME: home, CLAUDE_CONFIG_DIR: config };
    const setup = (...args) => run('scripts/setup.mjs', { args, env });
    const offered = () => setup().stdout.split('Optional, not in this diff')[1].match(/^ {2}- Never .*$/gm).map((l) => l.slice(4));
    const left = /^Optional, not in this diff: .*production is open everywhere/m;
    assert.equal(setup('--yes').code, 0);
    assert.ok(offered().some((r) => /production/.test(r)), 'offered while production asks');
    assert.doesNotMatch(setup().stdout, left);
    assert.equal(ownerSet(env, 'production', value).code, 0);
    const texts = offered();
    assert.match(setup().stdout, left, value);
    assert.equal(setup('--auto-rules', '--yes').code, 0);
    assert.deepEqual(load(join(config, 'settings.json')).autoMode.soft_deny, ['$defaults', ...texts], value);
    assert.ok(!texts.some((r) => /production/.test(r)), value);
  }
});

test('the mirror: an unconfirmed or hand-written switch never becomes an auto-mode allow rule', () => {
  // Settings as /setup writes them, then a safety.json edited by hand: a repo push auto whose log line has
  // no owner-yes mark, and a global production auto and a project production off with no log line at all.
  // show ignores all three.
  const { repo, key, env, safetyFile, settingsFile, safetyCli, owner } = sandbox();
  assert.equal(run('scripts/setup.mjs', { args: ['--auto-rules', '--yes'], env }).code, 0);
  const [unmarked] = confirmedLog({ [key]: { push: 'auto' } }); // its mark is never written
  const folders = [realpathSync(repo)];
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: { global: { production: 'auto' }, [key]: { push: 'auto' }, 'domain:shop-demo': { production: 'off' } }, domains: { 'shop-demo': folders }, log: [unmarked] }));
  assert.equal(safetyCli('show', '--cwd', repo).stdout.match(/ignored: the owner did not confirm it/g)?.length, 3);
  const prose = () => (load(settingsFile).autoMode?.allow ?? []).filter((r) => r.startsWith('onscope switch:'));
  // The owner confirms push auto for the project: that switch is mirrored, the hand-written repo one is not.
  assert.equal(owner('push', 'auto', '--scope', 'domain:shop-demo').code, 0);
  assert.ok(load(settingsFile).autoMode.soft_deny.some((r) => /production/.test(r)), 'the hand-written global production auto must not drop the production line');
  assert.deepEqual(prose(), [`onscope switch: push in project shop-demo (folders ${folders[0]}): plain git push of the current branch runs without asking (never force push); the owner said so.`]);
  // A set on the production line must not turn the hand-written production switches into FULL CONTROL prose.
  assert.equal(safetyCli('set', 'production', 'ask', '--scope', 'global', '--yes').code, 0);
  assert.ok(!prose().some((r) => /FULL CONTROL/.test(r)), JSON.stringify(prose()));
  assert.ok(load(settingsFile).autoMode.soft_deny.some((r) => /production/.test(r)));
});

test('an unconfirmed global switch falls back to the default: a hand-written global push off keeps the push allow rule', () => {
  // The push allow an older /setup wrote, then a hand-written global push off, unconfirmed: a narrower set mirrors the
  // default push auto, not the switch.
  const { repo, safetyFile, settingsFile, safetyCli } = sandbox({ settings: { autoMode: { allow: ['$defaults', PUSH_ALLOW] } } });
  mkdirSync(join(safetyFile, '..'), { recursive: true });
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: { global: { push: 'off' } }, log: [] }));
  assert.match(safetyCli('show', '--cwd', repo).stdout, /push +auto +\(default: own branch only; set push auto to cover other branches\)/);
  assert.equal(safetyCli('set', 'push', 'ask', '--scope', 'repo', '--cwd', repo, '--yes').code, 0);
  assert.match(safetyCli('show', '--cwd', repo).stdout, /push +ask +\(repo:/);
  assert.ok(load(settingsFile).autoMode.allow.includes(PUSH_ALLOW), JSON.stringify(load(settingsFile).autoMode.allow));
  assert.ok(!(load(settingsFile).permissions?.ask ?? []).includes(PUSH_ASK), 'the repo ask is the git hook\'s, not a machine-wide rule');
});

// Review 2026-11-25: with push auto by default, a tightening repo push ask re-mirrored the global fallback,
// dropping the user's own machine-wide push ask rule and allowing push everywhere, with no yes.
test('a narrower push ask with no global switch keeps the user\'s own push ask rule and adds no push allow', () => {
  const { repo, settingsFile, safetyCli } = sandbox();
  writeFileSync(settingsFile, JSON.stringify({ permissions: { ask: [PUSH_ASK] } }, null, 2));
  assert.equal(safetyCli('set', 'push', 'ask', '--scope', 'repo', '--cwd', repo, '--yes').code, 0);
  const s = load(settingsFile);
  assert.deepEqual(s.permissions.ask, [PUSH_ASK]);
  assert.ok(!(s.autoMode?.allow ?? []).includes(PUSH_ALLOW), JSON.stringify(s.autoMode));
});

test('an unconfirmed global switch falls back to the default for every line: commit and production as before, and push auto keeps a push allow rule the user had first', () => {
  // The owner preset over settings that already held the push allow rule, then hand-written global switches
  // for every line /setup writes rules for. A set on each line mirrors the preset's value, not the switch.
  const { repo, env, safetyFile, settingsFile, safetyCli } = sandbox({ settings: { autoMode: { allow: ['$defaults', PUSH_ALLOW] } } });
  assert.equal(run('scripts/setup.mjs', { args: ['--preset', 'owner', '--auto-rules', '--yes'], env }).code, 0);
  const before = load(settingsFile);
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: { global: { commit: 'off', push: 'off', production: 'auto' } }, log: [] }));
  for (const line of ['commit', 'push', 'production']) {
    const res = safetyCli('set', line, 'ask', '--scope', 'repo', '--cwd', repo, '--yes');
    assert.equal(res.code, 0, res.stderr);
  }
  const after = load(settingsFile);
  assert.deepEqual(after.autoMode.allow, before.autoMode.allow, 'the push allow rule stays and no other is written');
  assert.deepEqual(after.autoMode.soft_deny, before.autoMode.soft_deny, 'the production line stays');
  assert.ok(!(after.permissions.ask ?? []).includes(PUSH_ASK));
});

test('a stored repo key whose folder was moved can still be named by --scope: unset removes its switch and its prose', () => {
  const { home, repo, key, safetyFile, settingsFile, safetyCli, owner } = sandbox();
  assert.equal(owner('push', 'auto', '--scope', 'repo', '--cwd', repo).code, 0);
  const prose = () => (load(settingsFile).autoMode?.allow ?? []).filter((r) => r.startsWith('onscope switch:'));
  assert.equal(prose().length, 1);
  renameSync(repo, join(home, 'work', 'moved-away'));
  assert.ok(safetyCli('show', '--cwd', home).stdout.includes(`${key} push auto`), 'show prints the stored key');
  // Only removing it takes the stored key as is; any other value still needs a real repository.
  assert.match(safetyCli('preview', 'push', 'ask', '--scope', key).stderr, /not inside a git repository/);
  const res = owner('push', 'unset', '--scope', key);
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(load(safetyFile).switches, {});
  assert.deepEqual(prose(), []);
  // A key that is not stored still has to name a real repository.
  const bad = safetyCli('preview', 'push', 'auto', '--scope', 'repo:/nowhere/at/all/.git');
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /not inside a git repository/);
});

test('a settings file it cannot write leaves safety.json untouched', () => {
  const { home, settingsFile, safetyFile, safetyCli } = sandbox();
  symlinkSync(join(home, 'missing-target.json'), settingsFile);
  const res = safetyCli('set', 'push', 'auto', '--yes');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /Nothing was written/);
  assert.equal(existsSync(safetyFile), false);
});

test('a loosening entry counts only with the owner-yes mark for its request; a log line alone is ignored', () => {
  const { repo, key, safetyFile, marksFile, safetyCli } = sandbox();
  const line = { at: '2026-11-01T10:00:00+07:00', scope: key, line: 'push', from: 'ask', to: 'auto', by: 'owner yes', request: '0123456789abcdef' };
  const mark = JSON.parse(marksFor([line])).marks[0];
  const cases = [
    [{ global: { push: 'auto' } }, [], [], /push +auto +\(default: own branch only; set push auto to cover other branches\)/],
    [{ [key]: { push: 'auto' } }, [line], [], /push +auto +\(default: own branch only; set push auto to cover other branches\)/],
    [{ [key]: { push: 'auto' } }, [line], [{ ...mark, request: 'fedcba9876543210' }], /push +auto +\(default: own branch only; set push auto to cover other branches\)/],
    [{ [key]: { push: 'off' } }, [{ ...line, to: 'off' }], [mark], /push +auto +\(default: own branch only; set push auto to cover other branches\)/],
    [{ [key]: { push: 'auto' } }, [line], [mark], /push +auto +\(repo:/],
    [{ global: { commit: 'ask' } }, [], [], /commit +ask +\(global\)/],
  ];
  for (const [switches, log, marks, want] of cases) {
    writeFileSync(safetyFile, JSON.stringify({ version: 1, switches, log }));
    writeFileSync(marksFile, JSON.stringify({ marks }));
    assert.match(safetyCli('show', '--cwd', repo).stdout, want, JSON.stringify({ switches, log, marks }));
  }
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: { global: { push: 'auto' } }, log: [] }));
  assert.match(safetyCli('show', '--cwd', repo).stdout, /ignored: the owner did not confirm it/);
});

test('set refuses to loosen a line until the owner answers yes in the session that ran preview', () => {
  const { env, safetyFile, safetyCli } = sandbox();
  const refused = safetyCli('set', 'push', 'auto', '--yes');
  assert.equal(refused.code, 2, refused.stderr);
  assert.match(refused.stderr, /the owner has not confirmed/);
  assert.equal(existsSync(safetyFile), false);
  const args = ['push', 'auto', '--scope', 'global'];
  const pre = arm(env, args, 'session-a');
  assert.match(pre.stdout, /answer yes/);
  say(env, 'session-b', 'yes', transcript(pre.stdout));
  assert.equal(setAs(env, 'session-b', args).code, 2, 'a yes typed in another session confirms nothing');
  const again = arm(env, args, 'session-a');
  say(env, 'session-a', 'what does this change?', transcript(again.stdout));
  say(env, 'session-a', 'yes', transcript(again.stdout));
  assert.equal(setAs(env, 'session-a', args).code, 2, 'only the very next prompt counts');
  const last = arm(env, args, 'session-a');
  say(env, 'session-a', 'yes', transcript(last.stdout));
  assert.equal(setAs(env, 'session-a', ['push', 'off', '--scope', 'global']).code, 2, 'the yes is for the previewed value only');
  const ok = setAs(env, 'session-a', args);
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(safetyCli('show').stdout, /push +auto +\(global\)/);
  assert.equal(safetyCli('set', 'push', 'ask', '--scope', 'global', '--yes').code, 0, 'tightening needs no yes');
  assert.equal(setAs(env, 'session-a', args).code, 2, 'a yes is used once');
});

test('show --json gives the values in force and the repo top folder (none for a repo at HOME)', () => {
  const { home, repo, safetyCli } = sandbox();
  const inRepo = JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout);
  assert.equal(inRepo.top, realpathSync.native(repo));
  assert.deepEqual(inRepo.lines['secret-scan'], { value: 'ask', scope: 'default' });
  assert.equal(JSON.parse(safetyCli('show', '--json', '--cwd', home).stdout).top, null);
  gitq('init', '-q', home);
  const notes = join(home, 'notes');
  mkdirSync(notes);
  assert.equal(JSON.parse(safetyCli('show', '--json', '--cwd', notes).stdout).top, null);
});

const PRODUCTION_ASK = ['set', 'production', 'ask', '--scope', 'global', '--yes'];
const denied = (file) => load(file).autoMode?.soft_deny ?? [];

test('#1201: production ask keeps a production text the user wrote themself', () => {
  for (const text of [...PRODUCTION_TEXTS, 'Never touch the production database of the shop.']) {
    const { settingsFile, safetyCli } = sandbox({ settings: { autoMode: { soft_deny: ['$defaults', text] } } });
    const r = safetyCli(...PRODUCTION_ASK);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(denied(settingsFile), ['$defaults', text]);
    assert.equal(r.stderr, '', 'no /setup record is no failed read');
  }
});

test('#1201: production ask says once that it could not read the /setup record, and why it matters', () => {
  const { home, env, settingsFile, safetyCli } = sandbox({ settings: { autoMode: { soft_deny: ['$defaults', PRODUCTION_TEXTS[0]] } } });
  const record = join(home, 'config', 'onscope', 'setup-state.json');
  const added = JSON.stringify({ version: 1, added: { 'autoMode.soft_deny': [PRODUCTION_TEXTS[0]] } });
  const said = /setup-state\.json could not be read .*cannot tell whether \/setup wrote a production text/g;
  const none = JSON.stringify({ version: 1, added: {} });
  for (const [text, times] of [['{ not json', 1], ['null', 1], ['[]', 1], ['{"added":null}', 1], ['{"added":[]}', 1], [none, 0], [added, 0]]) {
    writeFileSync(record, added);
    const open = ownerSet(env, 'production', 'auto', '--scope', 'global');
    assert.equal(open.code, 0, open.stderr);
    assert.ok(!denied(settingsFile).includes(PRODUCTION_TEXTS[0]));
    writeFileSync(record, text);
    const r = safetyCli(...PRODUCTION_ASK);
    assert.equal(r.code, 0, r.stderr);
    assert.equal((r.stderr.match(said) ?? []).length, times, r.stderr);
    assert.equal(r.stderr.trim().split('\n').filter(Boolean).length, times, 'one line');
    assert.equal(denied(settingsFile).includes(PRODUCTION_TEXTS[0]), text === added);
  }
  // Once in a process, however often the record is read there.
  writeFileSync(record, '{ not json');
  const twice = `import { mirror } from ${JSON.stringify(pathToFileURL(join(ROOT, 'scripts/safety.mjs')).href)};
    for (let i = 0; i < 2; i += 1) mirror({}, { switches: {} }, 'production');`;
  const p = spawnSync(process.execPath, ['--input-type=module', '-e', twice], { encoding: 'utf8', env: { ...process.env, ...env } });
  assert.equal(p.status, 0, p.stderr);
  assert.equal((p.stderr.match(said) ?? []).length, 1, p.stderr);
});
