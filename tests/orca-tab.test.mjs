// skills/master/scripts/lib/orca.mjs: the Orca tab the master pane and worker.mjs open from a master in Orca.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanLine } from '../plugins/orca-bridge/scripts/orca.mjs';
import { answerOf, CLEAN, openInOrca, projectOf, tabLine } from '../skills/master/scripts/lib/orca.mjs';
import { quote } from '../scripts/lib/quote.mjs';

test('a tab cleans its environment exactly as orca-bridge\'s master tab does, and close mode adds exit', () => {
  for (const cfg of ['/Users/owner/.claude-work', undefined]) assert.equal(tabLine("'/usr/local/bin/claude' attach 'a2'", cfg), cleanLine("'/usr/local/bin/claude' attach 'a2'", cfg));
  assert.equal(tabLine('claude', undefined, true), `${cleanLine('claude')}; exit`);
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
  assert.equal(line, `/bin/sh -c ${quote(`${CLEAN}; cd "$1" && exec claude`)} sh ${quote(dir)}; exit`);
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
  assert.ok(!own[0][own[0].indexOf('--command') + 1].includes(' && exec'));
});
