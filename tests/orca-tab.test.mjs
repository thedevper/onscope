// skills/master/scripts/lib/orca.mjs: the Orca tab the master pane and worker.mjs open from a master in Orca.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanLine } from '../plugins/orca-bridge/scripts/orca.mjs';
import { answerOf, CLEAN, inOrcaSession, loginQuote, openInOrca, projectOf, tabLine } from '../skills/master/scripts/lib/orca.mjs';
import { quote } from '../scripts/lib/quote.mjs';

test('a tab cleans its environment exactly as orca-bridge\'s master tab does, and close mode adds exit', () => {
  for (const cfg of ['/Users/owner/.claude-work', undefined]) assert.equal(tabLine("'/usr/local/bin/claude' attach 'a2'", cfg), cleanLine("'/usr/local/bin/claude' attach 'a2'", cfg));
  assert.equal(tabLine('claude', undefined, true), `${cleanLine('claude')}; exit`);
});

test("an onscope tab keeps its pane key for orca-bridge's restart, as the master opened by worker.mjs --open needs (#1345)", () => {
  const r = spawnSync('/bin/sh', ['-c', tabLine('/usr/bin/printenv ONSCOPE_ORCA_PANE')], { env: { PATH: '/usr/bin:/bin', ORCA_PANE_KEY: 'tab:own' }, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), 'tab:own', r.stderr);
});

test('an Orca answer: its result, its error code and message, unreadable output, and no answer at all', () => {
  const args = ['terminal', 'create', '--worktree', 'path:/x'];
  assert.deepEqual(answerOf(args, { exitCode: 0, stdout: '{"ok":true,"result":{"terminal":{"handle":"term_1"}}}', stderr: '' }), { ok: true, result: { terminal: { handle: 'term_1' } } });
  assert.deepEqual(answerOf(args, { exitCode: 1, stdout: '{"ok":false,"error":{"code":"selector_not_found","message":"No worktree matches"}}', stderr: '' }), { ok: false, code: 'selector_not_found', why: 'orca terminal create failed: No worktree matches' });
  assert.deepEqual(answerOf(args, { exitCode: 127, stdout: '', stderr: 'env: orca: No such file or directory\n' }), { ok: false, why: 'orca terminal create failed (exit 127): env: orca: No such file or directory' });
  assert.deepEqual(answerOf(args, undefined), { ok: false, why: 'orca terminal create did not answer in time', cut: true });
});

test('a Claude Code worktree is listed under its main clone; a folder outside git is its own project', () => {
  assert.deepEqual(projectOf('/work/shop/.git\n', '/work/shop/.claude/worktrees/w1'), { path: '/work/shop', kind: 'git' });
  assert.deepEqual(projectOf('', '/work/notes'), { path: '/work/notes', kind: 'folder' });
  assert.deepEqual(projectOf('/work/bare.git', '/work/bare.git'), { path: '/work/bare.git', kind: 'folder' });
});

test('a folder Orca knows with its worktrees shown opens in one call; any refusal on the way is returned as it is', async () => {
  const calls = [];
  const ok = (result) => ({ ok: true, result });
  const known = await openInOrca({ call: (a) => (calls.push(a), ok({ terminal: { handle: 'term_9' } })), commonDir: () => '', dir: '/work/shop', line: 'claude', title: 't' });
  assert.deepEqual(known, { handle: 'term_9', why: '' });
  assert.equal(calls.length, 1);
  // Known but hidden: no repo add, only repo set, then the tab.
  const seen = [];
  const answers = [{ ok: false, code: 'selector_not_found', why: 'x' }, ok({ repos: [{ path: '/work/shop', externalWorktreeVisibility: 'hide' }] }), ok({}), ok({ terminal: { handle: 'term_2' } })];
  const hidden = await openInOrca({ call: (a) => (seen.push(a.slice(0, 2).join(' ')), answers.shift()), commonDir: async () => '/work/shop/.git', dir: '/work/shop/.claude/worktrees/w1', line: 'claude', title: 't' });
  assert.deepEqual(hidden, { handle: 'term_2', why: '' });
  assert.deepEqual(seen, ['terminal create', 'repo list', 'repo set', 'terminal create']);
  // repo add refused: that refusal, and no second create.
  const refused = [{ ok: false, code: 'selector_not_found', why: 'x' }, ok({ repos: [] }), { ok: false, code: 'invalid_argument', why: 'orca repo add failed: not a folder' }];
  const left = await openInOrca({ call: () => refused.shift(), commonDir: () => '', dir: '/work/gone', line: 'claude', title: 't' });
  assert.deepEqual(left, { ok: false, code: 'invalid_argument', why: 'orca repo add failed: not a folder' });
  assert.equal(refused.length, 0);
});

test('a repo call cut off asked for no tab: a refusal, so the fallback opens; a folder unknown (/) is never added to Orca', async () => {
  const cutList = [{ ok: false, code: 'selector_not_found', why: 'x' }, { ok: false, why: 'orca repo list did not answer in time', cut: true }];
  assert.deepEqual(await openInOrca({ call: () => cutList.shift(), commonDir: () => '', dir: '/work/shop', line: 'claude', title: 't' }), { ok: false, why: 'orca repo list did not answer in time' });
  const calls = [];
  const root = await openInOrca({ call: (a) => (calls.push(a.slice(0, 2).join(' ')), { ok: false, code: 'selector_not_found', why: 'x' }), commonDir: () => '', dir: '/', line: 'claude', title: 't' });
  assert.deepEqual(root, { ok: false, why: 'no folder to open the tab in' });
  assert.deepEqual(calls, ['terminal create']);
});

test('a tab under another folder\'s card goes into its own folder first, the path quoted however it reads', async () => {
  const dir = "/work/it's here/.claude/worktrees/w1";
  const line = tabLine('claude', undefined, true, dir);
  // The folder is quoted once, outside the script, so a login shell of any kind (fish reads a nested \\' as an escape)
  // hands it to sh word for word.
  assert.equal(line, `/bin/sh -c ${loginQuote(`${CLEAN}; cd "$1" && exec claude`)} sh ${loginQuote(dir)}; exit`);
  assert.ok(tabLine('claude', '/c', false, dir).includes(`CLAUDE_CONFIG_DIR=$1; export CLAUDE_CONFIG_DIR; cd "$2" && exec claude' sh '/c' ${loginQuote(dir)}`));
  // Run as the owner's shell would: it lands in such a folder, word for word.
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'orca-tab-')));
  try {
    const real = join(tmp, "it's a $dir");
    mkdirSync(real);
    const r = spawnSync('/bin/sh', ['-c', tabLine('/bin/pwd', undefined, false, real)], { encoding: 'utf8', cwd: '/' });
    assert.equal(r.stdout.trim(), real);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  // The card is `at`; a card Orca does not know is added as a folder project, as orca-bridge adds the master's, with no
  // git lookup and no worktree visibility call.
  const calls = [];
  const looked = [];
  const answers = [{ ok: false, code: 'selector_not_found', why: 'x' }, { ok: true, result: { repos: [] } }, { ok: true, result: {} }, { ok: true, result: { terminal: { handle: 'term_3' } } }, { ok: false, why: 'one call too many' }];
  const t = await openInOrca({ call: (a) => (calls.push(a), answers.shift()), commonDir: (d) => (looked.push(d), ''), dir, at: '/work/master', line: 'claude', title: 'w1' });
  assert.deepEqual(t, { handle: 'term_3', why: '' });
  assert.deepEqual(looked, []);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[2], ['repo', 'add', '--path', '/work/master', '--kind', 'folder']);
  for (const c of [calls[0], calls[3]]) {
    assert.equal(c[c.indexOf('--worktree') + 1], 'path:/work/master');
    assert.equal(c[c.indexOf('--command') + 1], tabLine('claude', undefined, false, dir));
  }
  // A view with no folder of its own (/) is refused before any call, under another card too.
  const none = [];
  assert.deepEqual(await openInOrca({ call: (a) => (none.push(a), { ok: true, result: {} }), commonDir: () => '', dir: '/', at: '/work/master', line: 'claude', title: 't' }), { ok: false, why: 'no folder to open the tab in' });
  assert.deepEqual(none, []);
  // No `at`: the folder's own card and no cd, as the master's own opens always were.
  const own = [];
  await openInOrca({ call: (a) => (own.push(a), { ok: true, result: { terminal: { handle: 'term_4' } } }), commonDir: () => '', dir: '/work/shop', line: 'claude', title: 't' });
  assert.equal(own[0][own[0].indexOf('--worktree') + 1], 'path:/work/shop');
  assert.ok(!own[0][own[0].indexOf('--command') + 1].includes('cd "$'));
});

// The owner's login shell types the tab's line: sh, bash, zsh and fish (which reads \' and \\ inside single quotes as
// escapes, #636), each run when installed. A config folder, a folder and an argument of the line each hold a quote, a
// backslash, a space and a $.
const flags = { '/bin/sh': [], bash: ['--norc', '--noprofile'], zsh: ['-f'], fish: ['--no-config'] };
for (const [shell, opts] of Object.entries(flags)) {
  const probe = spawnSync(shell, [...opts, '-c', 'exit 0']);
  const missing = probe.error || probe.status !== 0; // not installed, or too old for the flag
  test(`a tab's line runs in ${shell} with quotes, backslashes, spaces and $ in every value`, { skip: missing && `${shell} is not installed or does not take ${opts.join(' ') || 'no flags'}` }, () => {
    const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'orca-tab-')));
    try {
      const dir = join(tmp, "it's a \\ $dir");
      mkdirSync(dir);
      const cfg = join(tmp, "cfg it's \\' $HOME");
      const arg = "an 'arg' \\\\ $x";
      const line = `/bin/sh -c ${quote('printf "%s|%s|" "$CLAUDE_CONFIG_DIR" "$1"; /bin/pwd')} sh ${quote(arg)}`;
      const run = (cmd) => spawnSync(shell, [...opts, '-c', cmd], { encoding: 'utf8', cwd: '/' });
      for (const close of [false, true]) {
        const r = run(tabLine(line, cfg, close, dir));
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout.trim(), `${cfg}|${arg}|${dir}`);
      }
      const b = run(cleanLine(line, cfg));
      assert.equal(b.status, 0, b.stderr);
      assert.equal(b.stdout.trim(), `${cfg}|${arg}|/`, 'orca-bridge\'s master line too');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
}

// #829: Orca 1.4.284 sets TERM_PROGRAM=Orca only in its terminal tabs; its chat runs Claude Code with
// CLAUDE_CODE_ENTRYPOINT=orca and ORCA_STRUCTURED_SESSION=1. Either mark alone counts with no TERM_PROGRAM; a terminal
// that sets its own (a tmux started from an Orca chat inherits the marks) does not.
// #892: Orca's own check (1.4.287, hasStructuredSessionMarker) counts any non-empty ORCA_STRUCTURED_SESSION, '0' too.
test('inOrcaSession: an Orca tab, an Orca chat by either mark (any non-empty marker), an agent pane; not a plain terminal or another entrypoint', () => {
  for (const env of [{ TERM_PROGRAM: 'Orca' }, { CLAUDE_CODE_ENTRYPOINT: 'orca' }, { ORCA_STRUCTURED_SESSION: '1' }, { ORCA_STRUCTURED_SESSION: 'true' }, { ORCA_STRUCTURED_SESSION: '0' }, { ORCA_AGENT_PANE: 'pane-1' }]) assert.equal(inOrcaSession(env), true, JSON.stringify(env));
  for (const env of [{}, { TERM_PROGRAM: 'Apple_Terminal', CLAUDE_CODE_ENTRYPOINT: 'cli' }, { TERM_PROGRAM: 'orca' }, { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }, { ORCA_STRUCTURED_SESSION: '' }, { ORCA_AGENT_PANE: '' }, { TERM_PROGRAM: 'tmux', CLAUDE_CODE_ENTRYPOINT: 'orca', ORCA_STRUCTURED_SESSION: '1', ORCA_AGENT_PANE: 'pane-1' }]) assert.equal(inOrcaSession(env), false, JSON.stringify(env));
});
