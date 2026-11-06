import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { masterStartLine } from '../scripts/lib/master.mjs';
import { parentsIn, terminalIn } from '../skills/master/scripts/cmux-ids.mjs';
import { draftOf, envPart, inTmux, surfaceOf } from '../skills/master/scripts/cmux.mjs';
import { lineFor, paneHolds, plan, resumeLine, selfRespawn } from '../skills/master/scripts/restart.mjs';
import { run, tempDir } from './helpers.mjs';

test('the resume line keeps the permission mode and model, and the session id and name', () => {
  const argv = ['claude', '--permission-mode', 'bypassPermissions', '--name', 'demo-api-6f', '--settings', '/x/s.json', '--model', 'opus', 'Read', 'your', 'brief'];
  // Plain words stay bare; a word the shell would change is quoted (claudeLine, scripts/lib/master.mjs).
  assert.equal(resumeLine(argv, 'sid-1', 'refund'), 'claude --permission-mode bypassPermissions --model opus --resume sid-1 --name refund');
  assert.equal(resumeLine(['claude', '--dangerously-skip-permissions', '--resume', 'old'], 'sid-2', "it's"), "claude --dangerously-skip-permissions --resume sid-2 --name 'it'\\''s'");
  assert.equal(resumeLine(['claude', '--model', 'a b'], 'sid-3', '=x'), "claude --model 'a b' --resume sid-3 --name '=x'");
});

test('a worker, or a session that ran with suggestions off, is resumed with them off; others as they were', () => {
  const argv = ['claude', '--permission-mode', 'bypassPermissions'];
  const off = (line) => line.startsWith('CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false claude ');
  const [worker, other] = plan([{ sessionId: 'a', name: 'x', status: 'idle' }, { sessionId: 'b', name: 'y', status: 'idle' }], [{ name: 'refund', session: 'a' }]);
  assert.ok(off(lineFor(worker, argv, 'PATH=/bin')), 'a registered worker');
  assert.ok(off(lineFor(other, argv, 'PATH=/bin CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false')), 'a reopened session or an ended worker');
  assert.ok(lineFor(other, argv, 'PATH=/bin').startsWith('claude '), 'any other session');
  assert.match(lineFor(other, argv, ''), / --resume b --name y$/);
  // Run by the real binary behind cmux's shim, it still comes back through the bare `claude` (the shim adds
  // cmux's --settings), not by that path.
  assert.ok(off(lineFor(worker, ['/Users/x/.local/bin/claude', '--session-id', 'a', '--settings', '/x/s.json', '--model', 'opus'], '')));
});

test('a variable named in the command line is not the environment (macOS ps -E prints both)', () => {
  const command = "/Users/x/.local/bin/claude --name y Quote CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false in the docs";
  const env = envPart(command, `${command} PATH=/bin CMUX_SURFACE_ID=0F0F0F0F-0000-0000-0000-000000000000`);
  assert.ok(!env.includes('PROMPT_SUGGESTION'));
  assert.ok(env.startsWith('PATH=/bin '));
  const [, other] = plan([{ sessionId: 'a', name: 'x', status: 'idle' }, { sessionId: 'b', name: 'y', status: 'idle' }], [{ name: 'refund', session: 'a' }]);
  assert.ok(lineFor(other, command.split(' '), env).startsWith('claude '));
  // A ps line that does not start with the command line is kept whole.
  assert.equal(envPart('other', 'PATH=/bin'), 'PATH=/bin');
});

test('a worker comes back under its worker name; the master, this session and busy ones are left alone', () => {
  const sessions = [
    { sessionId: 'a', name: 'demo-api-6f', status: 'idle' },
    { sessionId: 'b', name: 'onscope-master', status: 'idle' },
    { sessionId: 'c', name: 'me', status: 'busy' },
    { sessionId: 'd', name: 'other', status: 'waiting' },
    { sessionId: 'e', name: 'plain-1a', status: 'idle' },
  ];
  const got = plan(sessions, [{ name: 'refund', session: 'a' }], { self: 'c' });
  assert.deepEqual(got.map((s) => [s.name, s.skip]), [['refund', ''], ['onscope-master', 'the master (in tmux it restarts itself with --self)'], ['me', 'this session'], ['other', 'waiting'], ['plain-1a', '']]);
  assert.deepEqual(plan(sessions, [{ name: 'refund', session: 'a' }], { names: ['refund'] }).map((s) => s.sessionId), ['a']);
});

test('a background session is skipped, idle or not: its next answer from the pane starts it afresh', () => {
  const got = plan([{ sessionId: 'a', name: 'refund', status: 'idle', kind: 'bg' }, { sessionId: 'b', name: 'x', status: 'idle', kind: 'interactive' }], [{ name: 'refund', session: 'a', kind: 'bg' }]);
  assert.match(got[0].skip, /^a background session: it starts afresh/);
  assert.equal(got[1].skip, '');
});

test('a worker whose entry has a null or stale session id is still known by its worktree, and comes back with suggestions off', () => {
  const tree = tempDir();
  const sessions = [
    { sessionId: 'n1', name: 'renamed-by-resume', status: 'idle', cwd: tree },
    { sessionId: 'n2', name: 'plain', status: 'idle', cwd: '/elsewhere' },
  ];
  for (const session of [null, 'gone-id']) {
    const [w, other] = plan(sessions, [{ name: 'refund', session, worktree: tree }]);
    assert.deepEqual([w.name, w.worker, other.worker], ['refund', true, false], `entry session ${session}`);
    assert.ok(lineFor(w, ['claude'], '').startsWith('CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false claude '));
    assert.deepEqual(plan(sessions, [{ name: 'refund', session, worktree: tree }], { names: ['refund'] }).map((s) => s.sessionId), ['n1']);
  }
  // An entry whose own session still runs is that session's alone.
  const [w] = plan([...sessions, { sessionId: 'live', name: 'refund', status: 'busy', cwd: tree }], [{ name: 'refund', session: 'live', worktree: tree }]);
  assert.equal(w.worker, false);
  // Two live sessions in the worktree and no live id: neither is taken for the worker.
  const two = plan([...sessions, { sessionId: 'n3', name: 'mine', status: 'idle', cwd: tree }], [{ name: 'refund', session: null, worktree: tree }]);
  assert.deepEqual(two.map((x) => x.worker), [false, false, false]);
});

test('a draft is read from the prompt box: empty, one line, or unreadable when it spans lines', () => {
  const box = (...l) => ['output', '─────', ...l, '─────', '  ⏵⏵ bypass'].join('\n');
  assert.equal(draftOf(box('❯ ')), '');
  assert.equal(draftOf(box('❯ merge PR #19 ให้เลย')), 'merge PR #19 ให้เลย');
  assert.equal(draftOf(box('❯ line one', '  line two')), undefined);
  assert.equal(draftOf('no prompt here'), undefined);
  // The shapes the pane's box reader (mods/lib/box.mjs) was built from: an answer wrapped inside a Thai word,
  // a pasted line break, side borders, a paste placeholder, a blank line left under a one-line answer.
  assert.equal(draftOf(box('❯ ถ่ายใหม่ทั้งหมดแล้วส่งให้ดูอีกรอบก่อนจะ', '  merge')), undefined, 'wrapped: several lines');
  assert.equal(draftOf(box('❯ merge ก่อน', '  แล้วลบ branch')), undefined, 'a pasted line break');
  assert.equal(draftOf(box('❯ hi   │')), 'hi', 'a right-side border');
  // A paste shows as a placeholder: what it holds is not on screen, so it is never typed back or lost to a restart.
  assert.equal(draftOf(box('❯ [Pasted text #1 +3 lines]')), undefined);
  assert.equal(draftOf(box('❯ [Pasted text #2]')), undefined);
  assert.equal(draftOf(box('❯ ถ่ายใหม่', '')), 'ถ่ายใหม่');
  assert.equal(draftOf('─────\n❯ merge'), undefined, 'no rule closes the box: unreadable');
  assert.equal(draftOf(undefined), undefined, 'a screen that could not be read');
});

const SURF = '0F0F0F0F-0000-0000-0000-000000000000';
// What a shell in a cmux surface carries (read from live cmux sessions on macOS).
const CMUX = '__CFBundleIdentifier=com.cmuxterm.app TERM_PROGRAM=ghostty';
// Process 50 runs in a tmux pane of server 99 (50 -> 40 shell -> 99 tmux); process 60 runs in cmux (60 -> 41
// fish -> 30 login -> 20 cmux), started from inside that tmux, so it inherited TMUX.
const TREE = parentsIn('   50    40\n   40    99\n   99     1\n   60    41\n   41    30\n   30    20\n   20     1\n');
const TMUX = 'TMUX=/tmp/tmux-501/default,99,0 TMUX_PANE=%3';
test('inside tmux the cmux ids a process carries are not its own, so it has no surface', () => {
  assert.equal(surfaceOf(50, `PATH=/bin ${CMUX} CMUX_SURFACE_ID=${SURF}`, TREE), SURF);
  // The tmux server's global environment carried another session's ids into this pane.
  assert.equal(surfaceOf(50, `${CMUX} CMUX_SURFACE_ID=${SURF} ${TMUX}`, TREE), undefined);
  assert.equal(surfaceOf(50, `TMUX= ${CMUX} CMUX_SURFACE_ID=${SURF}`, TREE), SURF, 'an empty TMUX is not tmux');
  assert.equal(surfaceOf(50, `TMUX_PANE=%3 ${CMUX} CMUX_SURFACE_ID=${SURF}`, TREE), SURF, 'only TMUX itself counts');
});

test('TMUX inherited by a session cmux runs is not tmux: only a tmux server among its ancestors counts', () => {
  assert.equal(inTmux(TMUX, 60, TREE), false);
  assert.equal(surfaceOf(60, `${CMUX} CMUX_SURFACE_ID=${SURF} ${TMUX}`, TREE), SURF);
  assert.equal(inTmux(TMUX, 50, TREE), true);
  // When the ancestry cannot be told, it still counts as tmux: nothing is typed into a surface that may not be its own.
  assert.equal(inTmux(TMUX, 70, TREE), true, 'a process ps does not list');
  assert.equal(inTmux(TMUX, 60, new Map()), true, 'ps failed');
  assert.equal(inTmux('TMUX=/tmp/tmux-501/default', 60, TREE), true, 'no server pid in TMUX');
  assert.equal(inTmux(TMUX), true, 'no pid: TMUX alone');
  assert.equal(inTmux('TMUX=', 50, TREE), false);
  assert.deepEqual(parentsIn('garbage\n 5 1\n\n 7\n'), new Map([[5, 1]]));
});

// A session started by `cmux new-workspace --command` has CMUX_WORKSPACE_ID and the wrapper shim root, but
// no CMUX_SURFACE_ID: its surface is the shim root's when its workspace lists it, else the workspace's one terminal.
const WS = '1A1A1A1A-0000-0000-0000-000000000000';
const SHIM = '2B2B2B2B-0000-0000-0000-000000000000';
const OTHER = '3C3C3C3C-0000-0000-0000-000000000000';
const shim = (id) => `${CMUX} CMUX_WORKSPACE_ID=${WS} CMUX_CLAUDE_WRAPPER_SHIM_ROOT=/u/.cmuxterm/cmux-cli-shims/${id}`;
test('with no CMUX_SURFACE_ID the surface is the shim root\'s when its workspace lists it, else the workspace\'s one terminal', () => {
  const cmux = join(tempDir(), 'cmux');
  // The workspace has one terminal (SHIM); the dock's terminal (SURF) is not the workspace's.
  const panels = JSON.stringify({ surfaces: [{ id: SHIM, type: 'terminal' }, { id: SURF, type: 'terminal', dock_scope: 'global' }] });
  writeFileSync(cmux, `#!/bin/sh\necho "$@" >> '${cmux}.log'\nprintf '%s\\n' '${panels}'\n`);
  chmodSync(cmux, 0o755);
  const was = process.env.ONSCOPE_CMUX;
  process.env.ONSCOPE_CMUX = cmux;
  try {
    assert.equal(surfaceOf(1, `${shim(SHIM)} CMUX_SURFACE_ID=${SURF}`), SURF, 'its own id wins');
    assert.equal(existsSync(`${cmux}.log`), false, 'cmux is not asked when the environment names the surface');
    assert.equal(surfaceOf(1, shim(SHIM)), SHIM);
    assert.equal(readFileSync(`${cmux}.log`, 'utf8').trim(), `--json --id-format uuids list-panels --workspace ${WS}`);
    assert.equal(surfaceOf(1, shim('not-an-id')), SHIM, 'the workspace\'s one terminal');
    assert.equal(surfaceOf(50, `${shim(SHIM)} ${TMUX}`, TREE), undefined, 'still none inside tmux');
    assert.equal(surfaceOf(60, `${shim(SHIM)} ${TMUX}`, TREE), SHIM, 'TMUX inherited, not tmux');
    // A Terminal.app tab carries the ids of where it was opened: another session's surface.
    assert.equal(surfaceOf(60, `${shim(SHIM)} TERM_PROGRAM=Apple_Terminal ${TMUX}`, TREE), undefined, 'a Terminal.app tab');
    assert.equal(surfaceOf(1, `${CMUX} CMUX_CLAUDE_WRAPPER_SHIM_ROOT=/u/cmux-cli-shims/${SHIM}`), undefined, 'no workspace to check the shim against');
    assert.equal(readFileSync(`${cmux}.log`, 'utf8').trim().split('\n').length, 3, 'cmux was asked only for the shim cases in cmux, outside tmux');
  } finally {
    if (was === undefined) delete process.env.ONSCOPE_CMUX;
    else process.env.ONSCOPE_CMUX = was;
  }
});

test('a workspace\'s terminal: the shim\'s when listed, else its only one; none when several or on output that is not cmux\'s JSON', () => {
  const list = (...s) => JSON.stringify({ surfaces: s });
  const two = list({ id: SURF, type: 'terminal' }, { id: SHIM, type: 'terminal' });
  assert.equal(terminalIn(two, SHIM), SHIM);
  assert.equal(terminalIn(two, OTHER), undefined, 'an inherited shim root names another workspace\'s surface');
  assert.equal(terminalIn(two), undefined);
  assert.equal(terminalIn(list({ id: SURF, type: 'terminal' }, { id: SHIM, type: 'browser' })), SURF, 'a browser is not a terminal');
  assert.equal(terminalIn(list({ id: SURF, type: 'terminal' }, { id: SHIM, type: 'browser' }), SHIM), undefined, 'a shim that is not a terminal');
  assert.equal(terminalIn(list({ id: SURF, type: 'terminal' }, { id: OTHER, type: 'terminal', dock_scope: 'global' })), SURF, 'the global dock is not the workspace\'s');
  assert.equal(terminalIn(list({ id: SURF, type: 'terminal' }, { id: OTHER, type: 'terminal', dock_scope: 'global' }), OTHER), undefined, 'an unlisted shim: not even the one terminal');
  assert.equal(terminalIn(list({ id: 'surface:3', type: 'terminal' })), undefined, 'a ref, not an id');
  assert.equal(terminalIn('Error: no such workspace', SHIM), undefined);
  assert.equal(terminalIn('{"surfaces":null}'), undefined);
  assert.equal(terminalIn(undefined), undefined);
});

test('a window of another terminal opened from inside cmux has no surface: its cmux ids are inherited', () => {
  const ids = `CMUX_SURFACE_ID=${SURF} CMUX_WORKSPACE_ID=${SURF}`;
  for (const [app, program] of [['com.apple.Terminal', 'Apple_Terminal'], ['com.googlecode.iterm2', 'iTerm.app'], ['com.github.wez.wezterm', 'WezTerm'], ['com.mitchellh.ghostty', 'ghostty']]) {
    assert.equal(surfaceOf(1, `${ids} __CFBundleIdentifier=${app} TERM_PROGRAM=${program}`), undefined, app);
    // The values set later (by the other terminal) win over the inherited cmux ones.
    assert.equal(surfaceOf(1, `${CMUX} ${ids} __CFBundleIdentifier=${app} TERM_PROGRAM=${program}`), undefined, `${app} after cmux`);
  }
  assert.equal(surfaceOf(1, ids), undefined, 'no bundle id or TERM_PROGRAM at all');
  // Each half of the check on its own: cmux's bundle id with another TERM_PROGRAM, and ghostty under another app.
  assert.equal(surfaceOf(1, `${ids} __CFBundleIdentifier=com.cmuxterm.app TERM_PROGRAM=iTerm.app`), undefined);
  assert.equal(surfaceOf(1, `${ids} __CFBundleIdentifier=com.mitchellh.ghostty TERM_PROGRAM=ghostty`), undefined);
  assert.equal(surfaceOf(1, `${CMUX} CMUX_SURFACE_ID=not-an-id`), undefined, 'a surface id that is not one');
});

const SID = '6f1c2d3e-0000-4000-8000-00000000abcd';
// A folder on PATH holding an executable claude; its name may hold a space or a backslash.
function claudeIn(name) {
  const dir = join(tempDir(), name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'claude'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(dir, 'claude'), 0o755);
  return dir;
}
const CLAUDE_DIR = claudeIn('claude bin');
function masterEnv(extra = {}) {
  const data = tempDir();
  writeFileSync(join(data, 'master-settings.json'), '{}');
  // claude is found on the master's own PATH when it restarts, never from a recorded path.
  return { ONSCOPE_MASTER: data, PATH: `${CLAUDE_DIR}:/usr/bin:/bin`, ONSCOPE_CWD: '/work/proj', SHELL: '/opt/homebrew/bin/fish', TMUX: '/tmp/tmux-501/default,7,0', TMUX_PANE: '%4', CLAUDE_CODE_SESSION_ID: SID, CMUX_SURFACE_ID: SURF, ...extra };
}

test('the master restarts itself by respawning its own tmux pane, with its id, name, mode and model, then a shell', () => {
  const env = masterEnv();
  const argv = ['claude', '--dangerously-skip-permissions', '--settings', '/x', '--model', 'opus[1m]', '--name', 'onscope-master'];
  const { args, error, note } = selfRespawn(env, argv, ['PATH', 'CMUX_PANEL_ID', 'CMUX_SOCKET_PATH', 'CMUX_SURFACE_ID']);
  assert.equal(error, undefined);
  assert.equal(note, '');
  const file = join(env.ONSCOPE_MASTER, 'master-settings.json');
  // The pane gets tmux's environment: another session's id and cmux ids are cleared, cmux's socket is kept.
  const clear = 'env -u CLAUDE_CODE_SESSION_ID -u CLAUDE_SESSION_ID -u CMUX_PANEL_ID -u CMUX_SURFACE_ID';
  // The master's own PATH goes into the line: the tmux server's may have no node for `node worker.mjs`.
  const line = `${clear} PATH='${env.PATH}' ${masterStartLine(file, ['--dangerously-skip-permissions', '--model', "'opus[1m]'"], { claude: join(CLAUDE_DIR, 'claude'), resume: SID })}`;
  assert.deepEqual(args, ['respawn-pane', '-k', '-t', '%4', '-c', '/work/proj', `${line}; exec '/opt/homebrew/bin/fish' -l`]);
  assert.match(line, new RegExp(`^${clear} PATH='[^']*' '${CLAUDE_DIR}/claude' --dangerously-skip-permissions --model 'opus\\[1m\\]' --strict-mcp-config .* --settings '${file}' --resume '${SID}' --name onscope-master$`));
  assert.ok(!args.join(' ').includes(SURF), 'no cmux id is used');
  assert.match(selfRespawn(env, ['claude', '--model=sonnet']).args.at(-1), / '--model=sonnet' --strict-mcp-config /);
  // A SHELL that is not an absolute path: /bin/sh keeps the pane.
  assert.match(selfRespawn(masterEnv({ SHELL: 'fish' }), ['claude']).args.at(-1), /; exec '\/bin\/sh' -l$/);
  // No command line found (a claude path with a space): it still restarts, in the settings' default mode, and says so.
  const blind = selfRespawn(env, []);
  assert.ok(blind.args);
  assert.match(blind.note, /comes back in the master settings' default mode/);
});

test('the master does not restart itself outside tmux, outside a master, or without its id or settings', () => {
  const cases = [
    [{ ONSCOPE_MASTER: '' }, /not a master session/],
    [{ TMUX: '' }, /^the master is not in tmux; to restart it, quit it and type in its tab: env -u CLAUDE_CODE_SESSION_ID .*\/claude bin\/claude' .* --resume /],
    [{ TMUX_PANE: 'a:0' }, /not in tmux/],
    // A bare claude would come from the tmux server's PATH, and no folder would resume in the pane's own.
    [{ PATH: '/usr/bin:/bin' }, /^ต้องติดตั้ง claude \(https:\/\/code\.claude\.com\/docs\/en\/setup\)$/],
    [{ ONSCOPE_CWD: 'proj' }, /records no absolute folder/],
    // fish, a shell tmux may run the line with, reads a backslash as an escape even inside single quotes.
    [{ SHELL: '/opt/a\\b/fish' }, /backslash/],
    [{ PATH: claudeIn('a\\b') }, /backslash/],
    [{ CLAUDE_CODE_SESSION_ID: '', CLAUDE_SESSION_ID: '' }, /id is unknown/],
    [{ CLAUDE_CODE_SESSION_ID: '$(touch x)' }, /id is unknown/],
    [{ ONSCOPE_MASTER: '/nonexistent' }, /master-settings.json is missing/],
  ];
  for (const [extra, why] of cases) assert.match(selfRespawn(masterEnv(extra), []).error ?? '', why, JSON.stringify(extra));
});

test('the pane holds this process only when its first process is this one or an ancestor', () => {
  const parents = { 50: 40, 40: 30, 30: 1 };
  const parentOf = (pid) => parents[pid] ?? 0;
  const tmux = (out, status = 0) => (args) => (assert.deepEqual(args, ['display-message', '-p', '-t', '%4', '#{pane_pid}']), { status, stdout: out });
  assert.equal(paneHolds(tmux('30\n'), '%4', parentOf, 50), true, 'the pane shell, two hops up');
  assert.equal(paneHolds(tmux('50\n'), '%4', parentOf, 50), true, 'this process itself');
  assert.equal(paneHolds(tmux('31\n'), '%4', parentOf, 50), false, 'another pane');
  assert.equal(paneHolds(tmux('1\n'), '%4', parentOf, 50), false, 'init is everyone\'s ancestor and proves nothing');
  assert.equal(paneHolds(tmux('', 1), '%4', parentOf, 50), false, 'no such pane');
});

test('restart.mjs --self hands the respawn to tmux, and says when tmux refuses or is not in tmux', () => {
  const dir = tempDir();
  const fake = join(dir, 'tmux');
  // A fake tmux: show-environment lists cmux variables of another session; display-message names this run's node as the pane's process (FAKE_PANE_PID another one);
  // respawn-pane records its arguments, then ends its caller as respawn-pane -k ends the master; with
  // FAKE_REFUSE it refuses instead.
  writeFileSync(fake, `#!/bin/sh\n[ "$1" = show-environment ] && { printf 'CMUX_PANEL_ID=wrong\\n-CMUX_TAB_ID\\nCMUX_SOCKET_PATH=/s\\n'; exit 0; }\n[ "$1" = display-message ] && { echo "\${FAKE_PANE_PID:-$PPID}"; exit 0; }\nprintf '%s\\n' "$@" > "${dir}/args"\n[ -n "$FAKE_REFUSE" ] && { echo "can't find pane: %4" >&2; exit 1; }\nkill $PPID\n`);
  chmodSync(fake, 0o755);
  const env = { ...masterEnv(), HOME: dir, ONSCOPE_TMUX: fake };
  const r = run('skills/master/scripts/restart.mjs', { args: ['--self'], env });
  assert.equal(r.code, null, 'ended by tmux');
  assert.match(r.stdout, /^onscope-master: restarting; this turn ends here: tmux 'respawn-pane' '-k' '-t' '%4'/);
  const args = readFileSync(join(dir, 'args'), 'utf8').split('\n');
  assert.deepEqual(args.slice(0, 6), ['respawn-pane', '-k', '-t', '%4', '-c', '/work/proj']);
  assert.match(args[6], / --resume '6f1c2d3e-0000-4000-8000-00000000abcd' --name onscope-master; exec /);
  assert.match(args[6], /^env -u CLAUDE_CODE_SESSION_ID -u CLAUDE_SESSION_ID -u CMUX_PANEL_ID -u CMUX_SURFACE_ID -u CMUX_TAB_ID PATH='[^']*' '/);
  const refused = run('skills/master/scripts/restart.mjs', { args: ['--self'], env: { ...env, FAKE_REFUSE: '1' } });
  assert.equal(refused.code, 1);
  assert.match(refused.stdout, /failed: tmux refused: can't find pane: %4/);
  const dry = run('skills/master/scripts/restart.mjs', { args: ['--self', '--dry-run'], env: { ...env, FAKE_REFUSE: '1' } });
  assert.equal(dry.code, 0);
  assert.match(dry.stdout, /^onscope-master: would run tmux 'respawn-pane'/);
  const out = run('skills/master/scripts/restart.mjs', { args: ['--self'], env: { ...env, TMUX: '' } });
  assert.equal(out.code, 1);
  assert.match(out.stdout, /^onscope-master: skipped: the master is not in tmux; to restart it, quit it and type in its tab: /);
  // TMUX_PANE leaked in from another pane: nothing is respawned.
  rmSync(join(dir, 'args'));
  const leaked = run('skills/master/scripts/restart.mjs', { args: ['--self'], env: { ...env, FAKE_PANE_PID: '999999' } });
  assert.equal(leaked.code, 1);
  assert.match(leaked.stdout, /^onscope-master: skipped: tmux pane %4 does not run this master/);
  assert.ok(!existsSync(join(dir, 'args')), 'respawn-pane never ran');
});

test('a dry run makes the real run checks: a session outside cmux is reported skipped, not "would restart"', () => {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  // A live process whose environment has no cmux markers (a Terminal tab, say), registered as an idle session.
  const child = spawn('sleep', ['30'], { env: { PATH: '/usr/bin:/bin' }, stdio: 'ignore' });
  try {
    mkdirSync(join(cfg, 'sessions'), { recursive: true });
    writeFileSync(join(cfg, 'sessions', `${child.pid}.json`), JSON.stringify({ pid: child.pid, sessionId: 'tab-1', name: 'tab', kind: 'interactive', status: 'idle', cwd: home }));
    // Skipped, never a crash: a file half-written as it is read, and one whose process is gone.
    writeFileSync(join(cfg, 'sessions', '1.json'), '{"pid": 1, "sessionId": "half');
    const gone = spawnSync('true').pid;
    writeFileSync(join(cfg, 'sessions', `${gone}.json`), JSON.stringify({ pid: gone, sessionId: 'gone', name: 'gone', kind: 'interactive', status: 'idle' }));
    // pid 0 is this process group, never a session.
    writeFileSync(join(cfg, 'sessions', '0.json'), JSON.stringify({ pid: 0, sessionId: 'group', name: 'group', kind: 'interactive', status: 'idle' }));
    const res = run('skills/master/scripts/restart.mjs', { args: ['--dry-run'], env: { HOME: home, CLAUDE_CONFIG_DIR: cfg } });
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /^tab: skipped: not in a cmux surface/m);
    assert.doesNotMatch(res.stdout, /would restart/);
    assert.doesNotMatch(res.stdout, /^(gone|group):/m, 'a session whose process is gone, or pid 0, is not listed');
  } finally {
    child.kill();
  }
});

// Real session files (tests/fixtures/real, Claude Code 2.1.319): every field as written, but the pid, which must run.
test('real session files of kind interactive and bg are read: the master and a background worker are both skipped', async () => {
  const [{ default: interactive }, { default: bg }, { default: workers }] = await Promise.all(
    ['session-interactive', 'session-bg', 'workers'].map((f) => import(`./fixtures/real/${f}.ts`)),
  );
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const kids = [0, 1].map(() => spawn('sleep', ['30'], { env: { PATH: '/usr/bin:/bin' }, stdio: 'ignore' }));
  try {
    mkdirSync(join(cfg, 'sessions'), { recursive: true });
    mkdirSync(join(cfg, 'onscope'), { recursive: true });
    for (const [s, kid] of [[interactive, kids[0]], [bg, kids[1]]]) writeFileSync(join(cfg, 'sessions', `${kid.pid}.json`), JSON.stringify({ ...s, pid: kid.pid }));
    writeFileSync(join(cfg, 'onscope', 'workers.json'), JSON.stringify(workers));
    const worker = workers.workers.find((w) => w.session === bg.sessionId);
    assert.ok(worker, 'the bg session is a registered worker in the real registry');
    const res = run('skills/master/scripts/restart.mjs', { args: ['--dry-run'], env: { HOME: home, CLAUDE_CONFIG_DIR: cfg } });
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, new RegExp(`^${interactive.name}: skipped: the master`, 'm'));
    assert.match(res.stdout, new RegExp(`^${worker.name}: skipped: a background session`, 'm'));
    assert.doesNotMatch(res.stdout, /would restart/);
  } finally {
    for (const kid of kids) kid.kill();
  }
});
