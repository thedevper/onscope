// scripts/safety.mjs: show, preview and undo, and the prose an older mirror left.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';
import { node, sh, hookSees, arm, setAs, say, sandbox, load, confirmedLog, marksFor, esc, lastLine, staleProse } from './lib/safety-helpers.mjs';

test('a copy of safety.mjs refuses to run: under another name, or outside the plugin folder', () => {
  const { env, safetyFile } = sandbox();
  const copy = join(tempDir(), 'plugin');
  cpSync(ROOT, copy, { recursive: true, filter: (src) => !/[/\\](\.git|node_modules|evals)([/\\]|$)/.test(src.slice(ROOT.length)) });
  renameSync(join(copy, 'scripts', 'safety.mjs'), join(copy, 'scripts', 'sw.mjs'));
  const renamed = spawnSync(process.execPath, [join(copy, 'scripts', 'sw.mjs'), 'set', 'production', 'auto', '--yes'], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  assert.equal(renamed.status, 2, renamed.stderr);
  assert.match(renamed.stderr, /only the plugin's own safety\.mjs/);
  renameSync(join(copy, 'scripts', 'sw.mjs'), join(copy, 'scripts', 'safety.mjs'));
  const moved = spawnSync(process.execPath, [join(copy, 'scripts', 'safety.mjs'), 'set', 'production', 'auto', '--yes'], { env: { PATH: process.env.PATH, ...env, CLAUDE_PLUGIN_ROOT: ROOT }, encoding: 'utf8' });
  assert.equal(moved.status, 2, moved.stderr);
  assert.equal(existsSync(safetyFile), false);
});

// #375: the Bash tool's CLAUDE_PLUGIN_ROOT named an older cached copy (inherited), so the loaded version's own
// safety.mjs was refused, even for show, and the message named the older copy.
test('show runs read-only from any copy; the own copy is the installed one, named in a refusal', () => {
  const { env, settingsFile, safetyFile, marksFile, home } = sandbox();
  const cache = join(home, 'config', 'plugins', 'cache', 'onscope', 'onscope');
  const copy = (dir) => {
    cpSync(join(ROOT, 'scripts'), join(dir, 'scripts'), { recursive: true });
    return join(dir, 'scripts', 'safety.mjs');
  };
  const older = copy(join(cache, '0.4.4'));
  const loaded = copy(join(cache, '0.4.5'));
  const elsewhere = copy(join(tempDir(), 'plugin'));
  // A project-scope entry listed first: the refusal still names the user scope's copy. It is own only in its
  // project; an onscope from another marketplace is never this session's copy.
  const project = copy(join(cache, '0.4.3'));
  const notOwn = ['0.4.2', '0.4.1', '0.4.0', '0.3.9', '0.3.8'].map((v) => copy(join(cache, v)));
  const otherMarket = copy(join(home, 'config', 'plugins', 'cache', 'fork', 'onscope', '9.9.9'));
  // The project is a git repo; a work root above it (holding it and a sibling) is not its project.
  const work = join(home, 'work');
  const projectDir = join(work, 'proj');
  const sibling = join(work, 'other');
  const git = (cwd, ...a) => assert.equal(spawnSync('git', a, { cwd, encoding: 'utf8' }).status, 0, a.join(' '));
  for (const dir of [projectDir, sibling]) {
    mkdirSync(join(dir, 'sub'), { recursive: true });
    git(dir, 'init', '-q');
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'x');
  }
  const worktree = join(home, 'proj-wt');
  git(projectDir, 'worktree', 'add', '-q', worktree);
  writeFileSync(join(home, 'config', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
    'onscope@onscope': [{ scope: 'project', projectPath: projectDir, installPath: join(cache, '0.4.3'), version: '0.4.3' }, { scope: 'user', installPath: join(cache, '0.4.5'), version: '0.4.5' },
      // Never own: a scope that is not project or local, and a project at the filesystem root, the home folder or above it.
      { scope: 'managed', projectPath: projectDir, installPath: join(cache, '0.4.2'), version: '0.4.2' },
      { scope: 'project', projectPath: '/', installPath: join(cache, '0.4.1'), version: '0.4.1' },
      { scope: 'local', projectPath: env.HOME, installPath: join(cache, '0.4.0'), version: '0.4.0' },
      { scope: 'project', projectPath: dirname(env.HOME), installPath: join(cache, '0.3.9'), version: '0.3.9' },
      { scope: 'project', projectPath: work, installPath: join(cache, '0.3.8'), version: '0.3.8' }],
    'onscope@fork': [{ scope: 'user', installPath: join(home, 'config', 'plugins', 'cache', 'fork', 'onscope', '9.9.9'), version: '9.9.9' }],
  } }));
  // Stale prose that only the own copy's show tidies away.
  const stale = { autoMode: { allow: ['onscope switch: push in global: stale'] } };
  writeFileSync(settingsFile, JSON.stringify(stale));
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: {}, log: [] }));
  writeFileSync(marksFile, JSON.stringify({ marks: [] }));
  const cliIn = (cwd, file, ...args) => spawnSync(process.execPath, [file, ...args], { cwd, env: { PATH: process.env.PATH, ...env, CLAUDE_PLUGIN_ROOT: join(cache, '0.4.4') }, encoding: 'utf8' });
  const cli = (file, ...args) => cliIn(home, file, ...args);
  const away = cli(elsewhere, 'show');
  assert.equal(away.status, 0, away.stderr);
  assert.match(away.stdout, /onscope safety switches here/);
  assert.deepEqual(load(settingsFile), stale, 'show from a copy that is not the plugin\'s own wrote settings');
  // The command is read as the dispatch reads it, flags first or not.
  assert.equal(cli(elsewhere, '--cwd', home, 'show').status, 0);
  assert.equal(cli(elsewhere, '--cwd', home, 'set', 'production', 'auto', '--yes').status, 2);
  // A bad call to show from any copy gets its own error, not the refusal.
  const typo = cli(elsewhere, 'show', '--bogus');
  assert.equal(typo.status, 1, typo.stderr);
  assert.doesNotMatch(typo.stderr, /only the plugin's own/);
  const refused = cli(elsewhere, 'set', 'production', 'auto', '--yes');
  assert.equal(refused.status, 2, refused.stderr);
  assert.match(refused.stderr, new RegExp(`only the plugin's own safety\\.mjs \\(${realpathSync(loaded).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`));
  // The installed copy is its own, and the inherited one still counts too.
  for (const file of [loaded, older]) assert.doesNotMatch(cli(file, 'preview', 'production', 'auto').stderr, /only the plugin's own/);
  for (const cwd of [projectDir, join(projectDir, 'sub'), worktree]) assert.doesNotMatch(cliIn(cwd, project, 'preview', 'production', 'auto').stderr, /only the plugin's own/, `the project install was refused in ${cwd}`);
  assert.match(cliIn(join(sibling, 'sub'), project, 'preview', 'production', 'auto').stderr, /only the plugin's own/, 'a project install counted in a sibling repo');
  assert.match(cli(project, 'preview', 'production', 'auto').stderr, /only the plugin's own/, 'a project install counted outside its project');
  assert.match(cli(otherMarket, 'preview', 'production', 'auto').stderr, /only the plugin's own/, 'another marketplace\'s onscope counted as own');
  for (const cwd of [join(projectDir, 'sub'), join(sibling, 'sub')]) for (const file of notOwn) assert.match(cliIn(cwd, file, 'preview', 'production', 'auto').stderr, /only the plugin's own/, `${file} counted as own in ${cwd}`);
  const own = cli(loaded, 'show');
  assert.equal(own.status, 0, own.stderr);
  assert.deepEqual(load(settingsFile).autoMode.allow, []);
  assert.equal(load(safetyFile).log.length, 0);
});

test('preview still shows the change and the undo line when settings.json cannot be read', () => {
  const { settingsFile, safetyFile, safetyCli } = sandbox({ settings: { model: 'opus' } });
  chmodSync(settingsFile, 0o000);
  try {
    const res = safetyCli('preview', 'push', 'off', '--scope', 'global');
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /global: push auto → off/);
    assert.match(res.stdout, /settings diff could not be shown/);
    assert.match(res.stdout, /Undo .*set push back to auto/);
    assert.equal(safetyCli('set', 'push', 'off', '--scope', 'global', '--yes').code, 1, 'set still refuses to write blind');
    assert.equal(existsSync(safetyFile), false);
  } finally {
    chmodSync(settingsFile, 0o600);
  }
});

// 2026-11-06: with push auto in force (the default since 2026-11-25) the
// preview of push auto said to set it "back to auto", which undoes nothing; "back to ask" instead would be
// stricter than before. The undo removes this scope's switch.
test('when the value set is already in force, the undo removes this scope\'s switch, and following it restores the state before', () => {
  const { repo, key, env, safetyFile, safetyCli, owner } = sandbox();
  assert.equal(run('scripts/setup.mjs', { args: ['--preset', 'owner', '--yes'], env }).code, 0);
  const pre = arm(env, ['push', 'auto', '--scope', 'repo', '--cwd', repo], 'test-session-undo');
  assert.equal(pre.code, 0, pre.stderr);
  assert.match(pre.stdout, new RegExp(`Undo after applying: say "remove the push switch for ${esc(key)}" \\(node .* set 'push' 'unset' --scope '${esc(key)}' --yes\\)`));
  assert.doesNotMatch(pre.stdout, /back to (ask|auto)/);
  const set = owner('push', 'auto', '--scope', 'repo', '--cwd', repo);
  assert.equal(set.code, 0, set.stderr);
  assert.match(set.stdout, /Written\. Undo: say "remove the push switch for /);
  // The undo: the line falls back to auto (the default), so removing the switch is a loosening and
  // needs the owner's yes like any other.
  assert.equal(safetyCli('set', 'push', 'unset', '--scope', key, '--yes').code, 2, 'no yes: refused');
  assert.equal(load(safetyFile).switches[key].push, 'auto');
  const undo = owner('push', 'unset', '--scope', key);
  assert.equal(undo.code, 0, undo.stderr);
  assert.match(undo.stdout, new RegExp(`${esc(key)}: push auto → unset \\(this scope's push switch is removed`));
  const s = load(safetyFile);
  assert.equal(s.switches[key], undefined, 'the scope holds no switch any more');
  assert.deepEqual([s.log.at(-1).from, s.log.at(-1).to, s.log.at(-1).by], ['auto', 'unset', 'owner yes']);
  assert.deepEqual(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.push, { value: 'auto', scope: 'default' });
  assert.match(safetyCli('preview', 'push', 'unset', '--scope', key).stdout, /no push switch is set here\. Nothing to change\./);
});

// A repo "ask" under a project switch "auto": removing the repo switch lets the project's auto through,
// though the repo scope and global alone fall back to ask. So removing always needs the owner's yes.
test('removing a switch always needs the owner\'s yes, keeps the other lines and the domain snapshot, and never reads domain.md', () => {
  const { repo, key, safetyFile, domainFile, safetyCli, owner } = sandbox();
  const folder = realpathSync(repo);
  const switches = { [key]: { push: 'ask' }, 'domain:shop-demo': { production: 'auto', push: 'auto' } };
  const log = confirmedLog(switches);
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches, domains: { 'shop-demo': [folder] }, log }));
  writeFileSync(join(safetyFile, '..', 'safety.confirmed.json'), marksFor(log));
  assert.deepEqual(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.push, { value: 'ask', scope: key });
  const refused = safetyCli('set', 'push', 'unset', '--scope', key, '--yes');
  assert.equal(refused.code, 2, refused.stdout);
  assert.match(refused.stderr, /the owner has not confirmed push unset/);
  assert.equal(load(safetyFile).switches[key].push, 'ask', 'nothing changed without a yes');
  const res = owner('push', 'unset', '--scope', key);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`${esc(key)}: push ask → unset \\(this scope's push switch is removed`));
  assert.deepEqual(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.push, { value: 'auto', scope: 'domain:shop-demo' });
  rmSync(domainFile); // removing a domain switch never reads domain.md
  assert.equal(owner('production', 'unset', '--scope', 'domain:shop-demo').code, 0);
  const s = load(safetyFile);
  assert.deepEqual(s.switches, { 'domain:shop-demo': { push: 'auto' } });
  assert.deepEqual(s.domains, { 'shop-demo': [folder] });
  assert.deepEqual([s.log.at(-1).to, s.log.at(-1).by], ['unset', 'owner yes']);
  // Its last switch gone, the domain's snapshot goes too: no stale scope stays bound to the folders.
  assert.equal(owner('push', 'unset', '--scope', 'domain:shop-demo').code, 0);
  assert.deepEqual([load(safetyFile).switches, load(safetyFile).domains], [{}, {}]);
  assert.deepEqual(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).scopes, [key, 'global']);
});

test('the undo line still goes back to the value in force when it differs from the new one', () => {
  const { env } = sandbox();
  const res = arm(env, ['push', 'off', '--scope', 'global'], 'test-session-undo-back');
  assert.match(res.stdout, /Undo after applying: say "set push back to auto for global" \(node .* set 'push' 'auto' --scope 'global' --yes\)/);
});

test('show lists the history', () => {
  const { repo, safetyCli, owner } = sandbox();
  owner('secret-scan', 'off', '--scope', 'repo', '--cwd', repo);
  assert.match(safetyCli('show').stdout, /repo:\S+\/\.git +secret-scan ask → off \(owner yes\)/);
});


test('a preview nothing can confirm hands out no set --yes command, and the armed readable path still does', () => {
  const { env, safetyCli } = sandbox();
  const args = ['push', 'off', '--scope', 'global'];
  const bare = safetyCli('preview', ...args); // no hook saw it: not run inside a Claude Code session
  assert.equal(bare.code, 0, bare.stderr);
  assert.match(bare.stdout, /global: push auto → off/);
  assert.match(bare.stdout, /Nothing written/);
  assert.match(bare.stdout, /Undo .*set push back to auto/);
  assert.match(lastLine(bare.stdout), /^cannot apply: nothing can record a yes from this session \(it is not a Claude Code session, or its sandbox hides the onscope data folder\)$/);
  assert.doesNotMatch(bare.stdout.slice(bare.stdout.indexOf('Nothing written')), /--yes|safety\.mjs/);
  const armed = arm(env, args, 'test-session-armed');
  assert.equal(armed.code, 0, armed.stderr);
  assert.match(armed.stdout, /confirm push off global \(request [0-9a-f]{16}\)/);
  assert.match(armed.stdout, /Apply it with: node .* set 'push' 'off' --scope 'global' --yes/);
});

test('a preview from someone other than the owner ends in the fixed cannot apply line, on one line; a bad call stays an error', () => {
  const { safetyCli } = sandbox();
  for (const source of ['tool', 'tool\nsecond line']) {
    const res = safetyCli('preview', 'push', 'auto', '--source', source);
    assert.equal(res.code, 2, res.stderr);
    assert.equal(lastLine(res.stderr), `cannot apply: the request came from "${source.replace('\n', ' ')}", not the owner`);
  }
  for (const args of [['preview', 'push', 'maybe'], ['preview', 'push', 'auto', '--bogus'], ['set', 'push', 'maybe', '--yes']]) {
    const res = safetyCli(...args);
    assert.equal(res.code, 1, res.stderr);
    assert.doesNotMatch(res.stderr, /cannot apply/, 'Claude fixes its own call; the owner is not told it cannot be applied');
  }
});

test('a preview whose request cannot be recorded still gives the undo wording, and no command', () => {
  const { env, home } = sandbox();
  if (userInfo().uid === 0) return;
  const data = join(home, 'config', 'onscope');
  const args = ['push', 'off', '--scope', 'global'];
  hookSees(env, 'test-session-readonly', `node ${sh([join(ROOT, 'scripts', 'safety.mjs'), 'preview', ...args])}`);
  chmodSync(data, 0o555); // readable, but the request cannot be written (EPERM/EACCES in a sandbox)
  try {
    const res = node('safety.mjs', env, ['preview', ...args]);
    assert.equal(res.code, 2, res.stderr);
    const out = res.stdout + res.stderr;
    assert.match(out, /global: push auto → off/);
    assert.match(res.stderr, /Nothing was written and nothing was proposed/);
    assert.match(res.stderr, /Undo after applying: say "set push back to auto for global"/);
    assert.match(lastLine(res.stderr), /^cannot apply: the owner's yes cannot be recorded from this session \(E(ACCES|PERM)\)$/);
    assert.doesNotMatch(out, /--yes|confirm push|safety\.mjs/);
  } finally {
    chmodSync(data, 0o755);
  }
});

test('a preview held up by the pending lock says to run it again, keeps the undo wording, and never says it cannot be applied', () => {
  const { env, home } = sandbox();
  const data = join(home, 'config', 'onscope');
  const args = ['push', 'off', '--scope', 'global'];
  hookSees(env, 'test-session-locked-pending', `node ${sh([join(ROOT, 'scripts', 'safety.mjs'), 'preview', ...args])}`);
  writeFileSync(join(data, 'safety.pending.json.lock'), `${process.pid} held-by-the-test`);
  const res = node('safety.mjs', { ...env, ONSCOPE_LOCK_WAIT_MS: '300' }, ['preview', ...args]);
  assert.equal(res.code, 2, res.stderr);
  assert.match(res.stderr, /^onscope safety: .*locked by another session; try again\. Nothing was written and nothing was proposed\./);
  assert.match(res.stderr, /Undo after applying: say "set push back to auto for global"/);
  assert.equal(lastLine(res.stderr), 'busy: run the preview again');
  assert.doesNotMatch(res.stderr, /cannot apply/);
  assert.doesNotMatch(res.stdout + res.stderr, /--yes|confirm push|safety\.mjs/);
});

test('a preview that cannot read its state says so, exits 2, proposes nothing and hands out no --yes', () => {
  const { env, home } = sandbox();
  const data = join(home, 'config', 'onscope');
  const args = ['push', 'auto', '--scope', 'global'];
  if (userInfo().uid === 0) return;
  const pending = join(data, 'safety.pending.json');
  writeFileSync(pending, '{}');
  chmodSync(pending, 0o000); // the pending file is there but unreadable
  try {
    const res = arm(env, args, 'test-session-eperm');
    assert.equal(res.code, 2, res.stderr);
    assert.match(res.stderr, /safety\.pending\.json could not be read \(EACCES\)/);
    assert.doesNotMatch(res.stdout, /--yes|confirm push/);
  } finally {
    chmodSync(pending, 0o600);
  }
  chmodSync(data, 0o000); // the whole onscope folder is hidden, as in a sandbox
  try {
    const res = node('safety.mjs', env, ['preview', ...args]);
    assert.equal(res.code, 2, res.stderr);
    assert.match(lastLine(res.stderr), /^cannot apply: .*could not be read \(EACCES\)$/);
    assert.doesNotMatch(res.stdout, /--yes|confirm push/);
    assert.equal(node('safety.mjs', env, ['show']).code, 1, 'show fails closed too');
  } finally {
    chmodSync(data, 0o755);
  }
});

// Review 2026-11-25: a stored value that is not ask, auto or off read as no switch, so push ran at the default auto.
test('a stored switch value that is not ask, auto or off reads as ask, with a one-line warning; set replaces a broken scope entry', () => {
  const { repo, safetyFile, safetyCli } = sandbox();
  mkdirSync(join(safetyFile, '..'), { recursive: true });
  for (const switches of [{ global: { push: 'Ask' } }, { global: { push: 'always' } }, { global: { push: null } }, { global: { push: 'xyz' } }, { global: 'ask' }]) {
    writeFileSync(safetyFile, JSON.stringify({ version: 1, switches, log: [] }));
    const push = JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.push;
    assert.equal(push.value, 'ask', JSON.stringify(switches));
    assert.equal(push.scope, 'global');
    assert.match(push.warning, /^onscope: .* in safety\.json holds .*, so (it|every line there) reads as ask until it is fixed\.$/);
    const shown = safetyCli('show', '--cwd', repo);
    assert.equal(shown.code, 0, shown.stderr);
    assert.match(shown.stdout, /^ {2}push +ask +\(global\)$/m, JSON.stringify(switches));
    assert.ok(shown.stdout.split('\n').includes(push.warning), shown.stdout);
  }
  assert.equal(safetyCli('set', 'push', 'ask', '--yes').code, 0);
  assert.deepEqual(load(safetyFile).switches.global, { push: 'ask' }, 'replaced, not spread into letters');
});

test('set refuses to overwrite a safety.json that does not parse or has the wrong shape; show still reads it as empty', () => {
  const { repo, safetyFile, settingsFile, safetyCli } = sandbox({ settings: { model: 'opus' } });
  mkdirSync(join(safetyFile, '..'), { recursive: true });
  const settingsBefore = readFileSync(settingsFile, 'utf8');
  for (const [broken, why] of [['{"version": 1, "switches": {"global": {"push": "auto"}', /not valid JSON/], ['{"switches": 1, "log": []}', /wrong shape|does not hold/]]) {
    writeFileSync(safetyFile, broken);
    for (const argv of [['set', 'push', 'ask', '--scope', 'global', '--yes'], ['preview', 'push', 'auto', '--scope', 'global']]) {
      const res = safetyCli(...argv);
      assert.equal(res.code, 2, `${argv[0]}: ${res.stdout}${res.stderr}`);
      assert.match(res.stderr, why);
      if (argv[0] === 'preview') assert.match(lastLine(res.stderr), /^cannot apply: /);
      else assert.doesNotMatch(res.stderr, /cannot apply/, 'set keeps its own refusal');
    }
    assert.equal(readFileSync(safetyFile, 'utf8'), broken, 'the file is left as it was');
    const shown = safetyCli('show', '--cwd', repo);
    assert.equal(shown.code, 0, 'show reads it as empty');
    assert.match(shown.stdout, /does not parse or has the wrong shape: its switches are not counted, every line is at its default except push and approvals, which ask\. Fix or remove the file\.$/m);
    // Push defaults to auto, so a broken file reads push as ask: a push ask it held must not stop asking.
    const lines = JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines;
    assert.deepEqual(lines.push, { value: 'ask', scope: 'safety.json (it does not parse)' });
    assert.deepEqual(lines.commit, { value: 'auto', scope: 'default' }, 'the other lines stay at their default');
  }
  assert.equal(readFileSync(settingsFile, 'utf8'), settingsBefore);
});

test('set writes safety.json under a lock: a held lock stops it, and parallel sets lose none', async () => {
  const { repo, env, safetyFile } = sandbox();
  mkdirSync(join(safetyFile, '..'), { recursive: true });
  writeFileSync(`${safetyFile}.lock`, `${process.pid} held-by-the-test`);
  const held = run('scripts/safety.mjs', { args: ['set', 'push', 'ask', '--scope', 'global', '--yes'], env: { ...env, ONSCOPE_LOCK_WAIT_MS: '300' } });
  assert.notEqual(held.code, 0);
  assert.equal(existsSync(safetyFile), false, 'nothing was written while the lock was held');
  rmSync(`${safetyFile}.lock`);
  const lines = ['commit', 'push', 'production', 'secret-scan', 'approvals'];
  const done = await Promise.all(lines.map((line) => new Promise((resolve) => {
    const p = spawn(process.execPath, [join(ROOT, 'scripts', 'safety.mjs'), 'set', line, 'ask', '--scope', 'global', '--yes'], { env: { PATH: process.env.PATH, ...env, ONSCOPE_LOCK_WAIT_MS: '20000' }, cwd: repo });
    p.on('close', resolve);
  })));
  assert.deepEqual(done, lines.map(() => 0));
  assert.equal(load(safetyFile).log.length, lines.length, 'every parallel set is in the log');
});

test('set --yes with an unusable marks file prints the refusal once, not at every poll', () => {
  const { repo, env, marksFile } = sandbox();
  mkdirSync(join(marksFile, '..'), { recursive: true });
  writeFileSync(marksFile, '{"marks": [');
  const session = 'test-session-once';
  const args = ['push', 'auto', '--scope', 'repo', '--cwd', repo];
  arm(env, args, session); // the yes has not arrived: set waits for it while the request is pending
  const res = setAs(env, session, args);
  assert.equal(res.code, 2);
  assert.equal(res.stderr.split('not valid JSON').length - 1, 1, res.stderr);
});

test('show clears "onscope switch:" prose an older mirror wrote for an unconfirmed switch, once, and keeps confirmed prose', () => {
  const { repo, settingsFile, safetyCli, kept, stale, prose } = staleProse();
  const others = load(settingsFile).autoMode.allow.filter((r) => r !== stale);
  const first = safetyCli('show', '--cwd', repo);
  assert.equal(first.code, 0, first.stderr);
  assert.ok(first.stdout.includes(`  - ${stale}`), first.stdout);
  assert.deepEqual(prose(), [kept]);
  assert.deepEqual(load(settingsFile).autoMode.allow, others, 'nothing else in the allow list changed');
  const text = readFileSync(settingsFile, 'utf8');
  const again = safetyCli('show', '--cwd', repo);
  assert.doesNotMatch(again.stdout, /Removed from/);
  assert.equal(readFileSync(settingsFile, 'utf8'), text, 'a clean settings file is not written again');
});

test('a confirmed switch whose prose has an old wording or folder snapshot gets the prose mirror writes now, not none', () => {
  const { repo, settingsFile, safetyCli, kept, stale, prose } = staleProse();
  const old = kept.replace(/\(folders [^)]*\)/, '(folders /an/old/folder)');
  const s = load(settingsFile);
  s.autoMode.allow = s.autoMode.allow.filter((r) => r !== kept && r !== stale).concat(old);
  writeFileSync(settingsFile, JSON.stringify(s, null, 2));
  const res = safetyCli('show', '--cwd', repo);
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(prose(), [kept]);
  assert.ok(res.stdout.includes(`  - ${old}`) && res.stdout.includes(`Written in its place, for confirmed switches:\n  - ${kept}`), res.stdout);
});

test('with safety.json or the marks file missing, show removes no prose: every confirmed switch would look unconfirmed', () => {
  for (const gone of ['safety', 'marks']) {
    const { repo, safetyFile, marksFile, safetyCli, kept, stale, prose } = staleProse();
    rmSync(gone === 'safety' ? safetyFile : marksFile);
    assert.equal(safetyCli('show', '--cwd', repo).code, 0);
    assert.deepEqual(prose(), [kept, stale], gone);
  }
});

test('show prunes only under the safety.json lock, so it never judges prose against a state a running set is changing', () => {
  // A set holds this lock from reading safety.json to writing settings; a show that pruned past it could read
  // the state before the set and its settings after, and take the new switch's prose for stale.
  const { repo, env, safetyFile, kept, stale, prose } = staleProse();
  writeFileSync(`${safetyFile}.lock`, `${process.pid} held-by-the-test`);
  const res = run('scripts/safety.mjs', { args: ['show', '--cwd', repo], env: { ...env, ONSCOPE_LOCK_WAIT_MS: '300' } });
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(prose(), [kept, stale], 'nothing pruned while the lock is held');
  assert.match(res.stdout, /could not be removed/);
  rmSync(`${safetyFile}.lock`);
});

test('a set on another line clears the stale prose too, and its preview diff shows it', () => {
  const { safetyCli, kept, stale, prose } = staleProse();
  const pre = safetyCli('preview', 'commit', 'ask', '--scope', 'global');
  assert.match(pre.stdout, new RegExp(`^-.*${esc(JSON.stringify(stale))}`, 'm'), pre.stdout);
  assert.equal(prose().length, 2, 'preview writes nothing');
  assert.equal(safetyCli('set', 'commit', 'ask', '--scope', 'global', '--yes').code, 0);
  assert.deepEqual(prose(), [kept]);
});

test('with the marks unreadable, show removes no prose and a set on another line refuses: confirmed prose would look stale', () => {
  const { repo, marksFile, safetyCli, kept, stale, prose } = staleProse();
  writeFileSync(marksFile, '{"not json');
  assert.equal(safetyCli('show', '--cwd', repo).code, 0);
  assert.deepEqual(prose(), [kept, stale]);
  assert.equal(safetyCli('set', 'commit', 'ask', '--scope', 'global', '--yes').code, 2, 'set refuses while the marks cannot be read');
  assert.deepEqual(prose(), [kept, stale]);
});

test('with safety.json not JSON, show removes no prose: every switch would look unset', () => {
  const { repo, safetyFile, safetyCli, kept, stale, prose } = staleProse();
  writeFileSync(safetyFile, '{"not json');
  assert.equal(safetyCli('show', '--cwd', repo).code, 0);
  assert.deepEqual(prose(), [kept, stale]);
});

test('show says the yes marks cannot be read, and why, instead of calling every switch ignored', () => {
  const { repo, key, safetyFile, marksFile, safetyCli } = sandbox();
  const switches = { global: { commit: 'auto' }, [key]: { push: 'auto' } };
  const log = confirmedLog(switches);
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches, log }));
  for (const [junk, why] of [['{"marks": [', /not valid JSON/], ['{"version": 1}', /has no "marks" array/]]) {
    writeFileSync(marksFile, junk);
    const res = safetyCli('show', '--cwd', repo);
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /yes marks cannot be read: .*safety\.confirmed\.json/);
    assert.match(res.stdout, why);
    assert.doesNotMatch(res.stdout, /ignored: the owner did not confirm it/);
    assert.equal(res.stdout.match(/not counted: the yes marks cannot be read/g)?.length, 2);
  }
  // Readable again: the same switches count, and no marks line is shown.
  writeFileSync(marksFile, marksFor(log));
  assert.doesNotMatch(safetyCli('show', '--cwd', repo).stdout, /cannot be read|not counted|ignored/);
});
