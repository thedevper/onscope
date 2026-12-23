import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { masterStartLine } from '../scripts/lib/master.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { carriedFlags, endOld, intoMasterFailure, masterProcess, orcaScript, paneHolds, selfRespawn, sessionRestart, surfaceHolds, surfaceOf, terminalArgs } from '../skills/master/scripts/restart.mjs';
import { boxState } from '../skills/master/scripts/lib/input-box.mjs';
import { ROOT, run, tempDir } from './helpers.mjs';

const SID = '6f1c2d3e-0000-4000-8000-00000000abcd';
const SURF = '0F0F0F0F-0000-0000-0000-000000000000';
// A folder on PATH holding an executable claude; its name may hold a space or a backslash.
function claudeIn(name) {
  const dir = join(tempDir(), name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'claude'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(dir, 'claude'), 0o755);
  return dir;
}
const CLAUDE_DIR = claudeIn('claude bin');
// The master's own claude, as masterProcess reads it.
const OLD = { pid: 4242, start: 'Mon Nov 16 10:00:00 2026' };
// restart.mjs run as the master's Bash tool runs it: under a process whose command line is claude (a /bin/sh given
// argv[0] claude by bash's exec -a). With `idle` that claude lives on after restart.mjs ends and lives through
// SIGHUP, as a master did when respawn-pane -k hung its pane up (2026-11-15); it ends only when something ends it.
function underClaude(args, env, { idle = false } = {}) {
  if (!env.HOME) throw new Error('tests must pass a temp HOME');
  const body = idle ? 'trap "" HUP; "$@"; i=0; while [ $((i += 1)) -le 300 ]; do sleep 1; done' : '"$@"; exit $?';
  const r = spawnSync('/bin/bash', ['-c', `exec -a claude /bin/sh -c '${body}' sh "$@"`, 'bash', process.execPath, join(ROOT, 'skills/master/scripts/restart.mjs'), ...args], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 20000 });
  return { code: r.status, signal: r.signal, stdout: r.stdout, error: r.error };
}
// A fake tmux's or cmux's answer to a screen read (#1239): the file FAKE_SCREEN names, else an empty input box.
const SCREEN = '[ "$1" = capture-pane ] && case " $* " in *" -e "*) ;; *) exit 3;; esac\n{ [ "$1" = capture-pane ] || [ "$1" = read-screen ]; } && { [ -n "$FAKE_SCREEN" ] && { cat "$FAKE_SCREEN"; exit $?; }; echo "────────────────────"; echo "❯ "; echo "────────────────────"; exit 0; }\n';
function masterEnv(extra = {}) {
  const data = tempDir();
  writeFileSync(join(data, 'master-settings.json'), '{}');
  // claude is found on the master's own PATH when it restarts, never from a recorded path.
  return { ONSCOPE_MASTER: data, PATH: `${CLAUDE_DIR}:/usr/bin:/bin`, ONSCOPE_CWD: '/work/proj', SHELL: '/opt/homebrew/bin/fish', TMUX: '/tmp/tmux-501/default,7,0', TMUX_PANE: '%4', CLAUDE_CODE_SESSION_ID: SID, CMUX_SURFACE_ID: SURF, ...extra };
}

test('a fresh restart respawns the pane with the same name, settings, mode and model, and no --resume', () => {
  const env = masterEnv();
  const argv = ['claude', '--dangerously-skip-permissions', '--settings', '/x', '--model', 'opus[1m]', '--name', 'onscope-master'];
  const { args, error } = selfRespawn(env, argv, ['PATH', 'CMUX_PANEL_ID', 'CMUX_SOCKET_PATH', 'CMUX_SURFACE_ID'], { old: OLD });
  assert.equal(error, undefined);
  const file = join(env.ONSCOPE_MASTER, 'master-settings.json');
  const clear = 'env -u CLAUDE_CODE_SESSION_ID -u CLAUDE_SESSION_ID -u CMUX_PANEL_ID -u CMUX_SURFACE_ID';
  const line = `${clear} PATH='${env.PATH}' ${masterStartLine(file, ['--dangerously-skip-permissions', '--model', "'opus[1m]'"], { claude: join(CLAUDE_DIR, 'claude') })}`;
  assert.deepEqual(args, ['respawn-pane', '-k', '-t', '%4', '-c', '/work/proj', `${endOld(OLD)}; ${line}; exec '/opt/homebrew/bin/fish' -l`]);
  assert.match(line, new RegExp(` --settings '${file}' --name onscope-master$`));
  assert.ok(!line.includes('--resume') && !line.includes(SID), 'a new session: neither --resume nor the old id');
});

test('--resume-same respawns its own tmux pane with its id, name, mode and model, then a shell', () => {
  const env = masterEnv();
  const argv = ['claude', '--dangerously-skip-permissions', '--settings', '/x', '--model', 'opus[1m]', '--name', 'onscope-master'];
  const { args, error } = selfRespawn(env, argv, ['PATH', 'CMUX_PANEL_ID', 'CMUX_SOCKET_PATH', 'CMUX_SURFACE_ID'], { resume: true, old: OLD });
  assert.equal(error, undefined);
  const file = join(env.ONSCOPE_MASTER, 'master-settings.json');
  // The pane gets tmux's environment: another session's id and cmux ids are cleared, cmux's socket is kept.
  const clear = 'env -u CLAUDE_CODE_SESSION_ID -u CLAUDE_SESSION_ID -u CMUX_PANEL_ID -u CMUX_SURFACE_ID';
  // The master's own PATH goes into the line: the tmux server's may have no node for `node worker.mjs`.
  const line = `${clear} PATH='${env.PATH}' ${masterStartLine(file, ['--dangerously-skip-permissions', '--model', "'opus[1m]'"], { claude: join(CLAUDE_DIR, 'claude'), resume: SID })}`;
  assert.deepEqual(args, ['respawn-pane', '-k', '-t', '%4', '-c', '/work/proj', `${endOld(OLD)}; ${line}; exec '/opt/homebrew/bin/fish' -l`]);
  assert.match(line, new RegExp(`^${clear} PATH='[^']*' '${CLAUDE_DIR}/claude' --dangerously-skip-permissions --model 'opus\\[1m\\]' --strict-mcp-config .* --settings '${file}' --resume '${SID}' --name onscope-master$`));
  assert.ok(!args.join(' ').includes(SURF), 'no cmux id is used');
  assert.match(selfRespawn(env, ['claude', '--model=sonnet'], [], { old: OLD }).args.at(-1), / '--model=sonnet' --strict-mcp-config /);
  // A SHELL that is not an absolute path: /bin/sh keeps the pane.
  assert.match(selfRespawn(masterEnv({ SHELL: 'fish' }), ['claude'], [], { old: OLD }).args.at(-1), /; exec '\/bin\/sh' -l$/);
});

test('the master does not restart itself outside tmux and cmux, outside a master, or without its id or settings', () => {
  const cases = [
    [{ ONSCOPE_MASTER: '' }, /not a master session/],
    // The line typed by hand carries no handoff, so it resumes the same id even where tmux would start a fresh one.
    // Short (#566): typed in the tab's own shell, so no env -u and no PATH; it resumes the same id.
    [{ TMUX: '' }, new RegExp(`^the master is in neither tmux nor cmux; to restart it, quit it and type in its tab: cd '/work/proj' && claude [^=]* --resume '${SID}' --name onscope-master$`)],
    // A tmux tab whose pane is unusable keeps the long line: its shell has the tmux server's env.
    [{ TMUX_PANE: 'a:0' }, /in neither tmux nor cmux; to restart it, quit it and type in its tab: env -u CLAUDE_CODE_SESSION_ID /],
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
  assert.equal(paneHolds(tmux('', 1), '%4', parentOf, 50), null, 'no such pane, or no tmux: not known');
});

test('the old master is found as the nearest claude above this script, and ended only while its start time holds', () => {
  const table = { 50: '40 /bin/zsh -c node restart.mjs', 40: '30 claude --dangerously-skip-permissions --continue', 30: '1 -fish' };
  const ps = (args) => (args.includes('lstart=') ? 'Mon Nov 16  9:05:00 2026\n' : `${table[args.at(-1)] ?? ''}\n`);
  assert.deepEqual(masterProcess(ps, 50), { pid: 40, start: 'Mon Nov 16  9:05:00 2026', argv: ['claude', '--dangerously-skip-permissions', '--continue'] });
  assert.equal(masterProcess((args) => (args.includes('lstart=') ? 'x\n' : '1 node x\n'), 50), undefined, 'no claude above it');
  assert.match(selfRespawn(masterEnv(), ['claude']).error ?? '', /claude process was not found.*type in its tab: env -u /, 'no old master to end: it refuses with the manual line');
  for (const bad of [undefined, { pid: 1, start: 'Mon' }, { pid: 7.5, start: 'Mon' }, { pid: 40, start: '' }, { pid: 40, start: "Mon'; rm x" }, { pid: 40, start: 'a$(b)' }]) assert.equal(endOld(bad), '', JSON.stringify(bad));
  // The start time is matched with its spaces normalised, and the script carries no quote or backslash for fish.
  const step = endOld({ pid: 40, start: 'Mon Nov 16  9:05:00 2026' });
  assert.match(step, /^\/bin\/sh -c '.*\[ "\$\*" = "Mon Nov 16 9:05:00 2026" \] \|\| exit 0; kill -TERM 40 .*kill -0 40 2>\/dev\/null && kill -KILL 40; exit 0'$/);
  assert.ok(!/\\/.test(step) && step.split("'").length === 3, step);
  // A live process of another start time (a reused pid) is left alone; its own start time ends it.
  const sleeper = spawnSync('/bin/sh', ['-c', 'sleep 30 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' });
  const pid = Number(sleeper.stdout.trim());
  const start = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' } }).stdout;
  const alive = () => spawnSync('kill', ['-0', String(pid)]).status === 0;
  spawnSync('/bin/sh', ['-c', endOld({ pid, start: 'Thu Jan  1 00:00:00 1970' })]);
  assert.ok(alive(), 'another start time: not ended');
  // Read as masterProcess reads it, run in a pane whose TZ differs (the pane gets tmux's environment).
  spawnSync('/bin/sh', ['-c', endOld({ pid, start })], { env: { ...process.env, TZ: 'Asia/Bangkok' } });
  assert.ok(!alive(), 'its own start time: ended');
});

test('restart.mjs --self ends the old master in the respawned pane even when it lives through the hang-up', () => {
  // The failing shape: tmux hangs the pane up (SIGHUP to the old claude, which ignores it), the tool call running
  // restart.mjs dies, and the respawned pane runs its line. A fake tmux does those three in that order. Before the
  // fix the old claude stayed up beside the new master (here: until the 20 s timeout); now the line ends it first.
  const dir = tempDir();
  const fake = join(dir, 'tmux');
  writeFileSync(fake, `#!/bin/sh\n${SCREEN}[ "$1" = show-environment ] && exit 0\n[ "$1" = display-message ] && { echo "$PPID"; exit 0; }\nprintf '%s\\n' "$@" > "${dir}/args"\nold=$(ps -o ppid= -p $PPID | tr -d ' ')\nkill -HUP $old\nkill $PPID\nexec /bin/sh -c "$7" >/dev/null 2>&1\n`);
  chmodSync(fake, 0o755);
  const env = { ...masterEnv({ SHELL: '/bin/true' }), HOME: dir, ONSCOPE_TMUX: fake };
  const r = underClaude(['--self', '--resume-same'], env, { idle: true });
  assert.equal(r.error?.code, undefined, 'the old claude was ended, not left running until the timeout');
  assert.equal(r.signal, 'SIGTERM', 'ended by the respawned line');
  assert.match(readFileSync(join(dir, 'args'), 'utf8'), /^\/bin\/sh -c 'set -- .*kill -TERM \d+ .*'; env -u CLAUDE_CODE_SESSION_ID /m);
});

test('restart.mjs --self hands the respawn to tmux, and says when tmux refuses or neither tmux nor cmux is there', () => {
  const dir = tempDir();
  const fake = join(dir, 'tmux');
  // A fake tmux: show-environment lists cmux variables of another session; display-message names this run's node as the pane's process (FAKE_PANE_PID another one);
  // respawn-pane records its arguments, then ends its caller as respawn-pane -k ends the master; with
  // FAKE_REFUSE it refuses instead.
  writeFileSync(fake, `#!/bin/sh\n${SCREEN}[ "$1" = show-environment ] && { printf 'CMUX_PANEL_ID=wrong\\n-CMUX_TAB_ID\\nCMUX_SOCKET_PATH=/s\\n'; exit 0; }\n[ "$1" = display-message ] && { echo "\${FAKE_PANE_PID:-$PPID}"; exit 0; }\nprintf '%s\\n' "$@" > "${dir}/args"\n[ -n "$FAKE_REFUSE" ] && { echo "can't find pane: %4" >&2; exit 1; }\nkill $PPID\n`);
  chmodSync(fake, 0o755);
  const env = { ...masterEnv(), HOME: dir, ONSCOPE_TMUX: fake };
  const same = ['--self', '--resume-same'];
  const r = underClaude(same, env);
  assert.equal(r.code, 143, 'restart.mjs ended by tmux (SIGTERM)');
  assert.match(r.stdout, /^onscope-master: restarting; this turn ends here: tmux 'respawn-pane' '-k' '-t' '%4'/);
  const args = readFileSync(join(dir, 'args'), 'utf8').split('\n');
  assert.deepEqual(args.slice(0, 6), ['respawn-pane', '-k', '-t', '%4', '-c', '/work/proj']);
  assert.match(args[6], / --resume '6f1c2d3e-0000-4000-8000-00000000abcd' --name onscope-master; exec /);
  assert.match(args[6], /^\/bin\/sh -c '[^']*'; env -u CLAUDE_CODE_SESSION_ID -u CLAUDE_SESSION_ID -u CMUX_PANEL_ID -u CMUX_SURFACE_ID -u CMUX_TAB_ID PATH='[^']*' '/);
  assert.ok(!existsSync(join(env.ONSCOPE_MASTER, 'master-handoff.json')), '--resume-same leaves no handoff');
  const refused = underClaude(same, { ...env, FAKE_REFUSE: '1' });
  assert.equal(refused.code, 1);
  assert.match(refused.stdout, /failed: tmux refused: can't find pane: %4/);
  const dry = underClaude([...same, '--dry-run'], { ...env, FAKE_REFUSE: '1' });
  assert.equal(dry.code, 0);
  assert.match(dry.stdout, /^onscope-master: would run tmux 'respawn-pane'/);
  const out = underClaude(same, { ...env, TMUX: '' });
  assert.equal(out.code, 1);
  assert.match(out.stdout, /^onscope-master: skipped: the master is in neither tmux nor cmux; to restart it, quit it and type in its tab: /);
  // TMUX_PANE leaked in from another pane: it does not count as tmux (#669), so nothing is respawned there and the
  // master is in neither tmux nor cmux; the line to type is the short one for its own tab, with no env -u.
  rmSync(join(dir, 'args'));
  const leaked = underClaude(same, { ...env, FAKE_PANE_PID: '999999' });
  assert.equal(leaked.code, 1);
  assert.match(leaked.stdout, /^onscope-master: note: tmux pane %4 does not run this master \(its TMUX came from elsewhere\), so tmux is not used\nonscope-master: skipped: the master is in neither tmux nor cmux; to restart it, quit it and type in its tab: cd '\/work\/proj' && claude /);
  assert.ok(!leaked.stdout.includes('env -u'), 'no line built for the other tmux server');
  assert.ok(!existsSync(join(dir, 'args')), 'respawn-pane never ran');
});

// #1239: the screens below are Claude Code 2.1.354's, read with tmux capture-pane -e, with made-up text.
const RULE = `\x1b[38;5;244m${'─'.repeat(40)}`;
const NAMED = `\x1b[38;5;244m${'─'.repeat(24)} mock-master ─`;
const FOOT = '\x1b[39m  \x1b[38;5;220m⏵⏵ auto mode on \x1b[38;5;248m(shift+tab to cycle)\x1b[39m';
const PLAIN = (rows) => rows.map((r) => r.replace(/\x1b\[[0-9;:]*m/g, ''));
const BOXES = [
  ['empty', 'an empty box', [NAMED, '\x1b[39m❯\xa0', RULE, FOOT]],
  ['empty', 'a dim hint', [RULE, '\x1b[39m❯ \x1b[2mTry "fix lint errors"\x1b[0m', RULE, FOOT]],
  ['empty', 'a dim hint in a colour', [RULE, '\x1b[39m❯ \x1b[2m\x1b[38;5;248mmock hint\x1b[0m', RULE, FOOT]],
  ['draft', 'a draft', [NAMED, '\x1b[39m❯ mock draft one', RULE, FOOT]],
  ['draft', 'a draft in one character, after a dim prompt sign', [NAMED, '\x1b[2m❯\x1b[22mx', RULE, FOOT]],
  ['draft', 'a draft in colour 2 of 256 (no dim)', [NAMED, '\x1b[39m❯ \x1b[38;5;2mmock', RULE, FOOT]],
  ['draft', 'a draft whose first line is empty', [NAMED, '\x1b[39m❯\xa0', '  second line', RULE, FOOT]],
  ['draft', 'a long draft, scrolled', [`\x1b[38;5;244m───\x1b[39m \x1b[38;5;248m↑ 31 more \x1b[38;5;244m${'─'.repeat(12)} mock-master ─`, '\x1b[38;5;248m  \x1b[39mline 32', '  line 33', RULE, FOOT]],
  ['draft', 'shell mode', [NAMED, '\x1b[38;5;211m! \x1b[39mls mock', RULE, FOOT]],
  ['draft', 'a draft put aside with Ctrl+S', ['      \x1b[38;5;248mctrl+y to paste deleted text · draft stashed\x1b[39m', NAMED, '\x1b[39m❯\xa0', RULE, FOOT]],
  ['draft', 'a paste, folded', [NAMED, '\x1b[39m❯ [Pasted text #1 +20 lines]', RULE, FOOT]],
  ['draft', 'an image', [NAMED, '\x1b[39m❯ [Image #1]', RULE, FOOT]],
  ['draft', 'a pasted box with rules and a prompt sign in it', [NAMED, '\x1b[39m❯ mock box', `  ${'─'.repeat(20)}`, '  ❯', `  ${'─'.repeat(20)}`, RULE, FOOT]],
  ['draft', 'a sent message that waits its turn', ['\x1b[49m  \x1b[38;5;248m⎿  Running…\x1b[39m', '     \x1b[38;5;248m(ctrl+b to run in background)\x1b[39m', '\x1b[38;5;248m\x1b[48;5;236m❯ mock queued one\x1b[39m', NAMED, '\x1b[38;5;248m❯ \x1b[2m\x1b[39mPress up to edit queued messages\x1b[0m', RULE, FOOT]],
  ['draft', 'a waiting message above a band, with no hint', ['✻ Working…', '\x1b[38;5;248m❯ mock queued one', '🎯 mock band', NAMED, '\x1b[39m❯\xa0', RULE, FOOT]],
  ['draft', 'the waiting hint alone', [NAMED, '\x1b[38;5;248m❯ \x1b[2mPress up to edit queued messages\x1b[0m', RULE, FOOT]],
  ['draft', 'two boxes on the screen', [NAMED, '❯\xa0', RULE, '❯ mock', RULE, FOOT]],
  ['empty', "this turn's own prompt above its tool rows", ['❯ mock prompt', '⏺ Bash(mock)', '✻ Working…', NAMED, '\x1b[39m❯\xa0', RULE, FOOT]],
  ['draft', 'a draft in a 58:2::r:g:b colour (no dim)', [NAMED, '❯ \x1b[58:2::1:2:3mmock', RULE, FOOT]],
  ['draft', 'a draft in a 38;2;;r;g;b colour (no dim)', [NAMED, '❯ \x1b[38;2;;1;2;3mmock', RULE, FOOT]],
  ['unread', 'a dialog in place of the box', [RULE, ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No']],
  ['unread', 'a shell after claude ended', ['~/work', '❯ claude --name mock-master', '❯ ']],
  ['unread', 'nothing', []],
];
test('boxState tells an empty input box from text in it and from no box, with the screen colours or without', () => {
  for (const [state, what, rows] of BOXES) assert.equal(boxState(rows, 'colours'), state, what);
  // Without colours only the "Try …" form may be a hint; any other text is a draft.
  const plain = { 'a dim hint': 'maybe', 'a dim hint in a colour': 'draft' };
  for (const [state, what, rows] of BOXES) assert.equal(boxState(PLAIN(rows), 'plain'), plain[what] ?? state, `${what}, plain`);
  assert.equal(boxState([NAMED, '❯ Try "mock" and more', RULE], 'plain'), 'draft');
  assert.equal(boxState([NAMED, '❯ one', '  two', RULE], 'plain'), 'draft');
  // Orca cuts typed text out: one row left after ❯ is a hint, more rows or a folded paste are not.
  for (const [state, what, rows] of BOXES) if (!/^a draft(?:$| in)/.test(what)) assert.equal(boxState(PLAIN(rows), 'cut'), state, `${what}, cut`);
  // An older prompt in the conversation above is not the box.
  assert.equal(boxState(['❯ an old prompt', RULE, 'mock answer', NAMED, '❯\xa0', RULE, FOOT], 'colours'), 'empty');
});

test('restart.mjs --self never ends a master with a draft in its input box, and one it cannot read only when the owner asked', () => {
  const dir = tempDir();
  const fake = join(dir, 'tmux');
  writeFileSync(fake, `#!/bin/sh\n${SCREEN}[ "$1" = show-environment ] && exit 0\n[ "$1" = display-message ] && { echo "$PPID"; exit 0; }\nprintf '%s\\n' "$@" > "${dir}/args"\nkill $PPID\n`);
  chmodSync(fake, 0o755);
  const env = { ...masterEnv(), HOME: dir, ONSCOPE_TMUX: fake, FAKE_SCREEN: join(dir, 'screen') };
  const before = readFileSync(join(env.ONSCOPE_MASTER, 'master-settings.json'), 'utf8');
  const self = (...args) => underClaude(['--self', '--resume-same', ...args], env);
  const kept = (r, why) => {
    assert.equal(r.code, 1, r.stdout);
    assert.match(r.stdout, why);
    assert.equal(r.stdout.trim().split('\n').length, 1, 'one line');
    assert.ok(!r.stdout.includes('mock'), 'the draft is never printed');
    assert.ok(!existsSync(join(dir, 'args')), 'nothing was respawned');
    assert.equal(readFileSync(join(env.ONSCOPE_MASTER, 'master-settings.json'), 'utf8'), before);
  };
  kept(self(), /skipped: the input box could not be read/); // the screen read fails: no such file
  writeFileSync(env.FAKE_SCREEN, [NAMED, '❯ mock draft', RULE, FOOT].join('\n'));
  kept(self(), /skipped: the input box holds an unsent draft/);
  kept(self('--owner-asked'), /skipped: the input box holds an unsent draft/);
  writeFileSync(env.FAKE_SCREEN, 'a dialog\n');
  kept(self(), /skipped: the input box could not be read.*--owner-asked$/m);
  assert.equal(self('--owner-asked').code, 143, 'the owner asked: respawned');
  assert.ok(existsSync(join(dir, 'args')));
});

test('restart.mjs --self in an Orca tab hands the restart to orca-bridge, also with a stray TMUX_PANE (#669)', () => {
  const dir = tempDir();
  const fake = join(dir, 'tmux');
  // A tmux server of another app: its pane %0 runs some other process (FAKE_HOLD: any pane runs this one; FAKE_FAIL:
  // tmux cannot be read).
  writeFileSync(fake, `#!/bin/sh\necho "$1" >> "${dir}/calls"\n[ "$1" = show-environment ] && { echo CMUX_PANEL_ID=wrong; exit 0; }\n[ "$1" = display-message ] && [ -n "$FAKE_FAIL" ] && exit 1\n[ "$1" = display-message ] && [ -n "$FAKE_HOLD" ] && { echo "$PPID"; exit 0; }\n[ "$1" = display-message ] && { echo 999999; exit 0; }\nprintf '%s\\n' "$@" > "${dir}/args"\n`);
  chmodSync(fake, 0o755);
  const env = { ...masterEnv({ TMUX: '/x/.cmux/local-tmux/s,7,0', TMUX_PANE: '%0', TERM_PROGRAM: 'Orca' }), HOME: dir, ONSCOPE_TMUX: fake };
  const same = ['--self', '--resume-same'];
  // orca-bridge not installed: it says so and names no line for the owner to type.
  const none = underClaude([...same, '--dry-run'], env);
  assert.equal(none.code, 1);
  assert.match(none.stdout, /skipped: this master runs in an Orca tab, and the orca-bridge plugin that restarts it there is not installed/);
  assert.ok(!none.stdout.includes('type in its tab'), none.stdout);
  // An installed orca-bridge (Claude Code's record): its orca.mjs restart runs, with --dry-run passed on, and its
  // output and exit code are restart.mjs's.
  const root = join(dir, '.claude', 'plugins', 'cache', 'onscope', 'orca-bridge', '0.2.8');
  mkdirSync(join(root, 'scripts'), { recursive: true });
  // The fake prints the TMUX_PANE it got (restart.mjs clears a stray one for what it starts) and, with FAKE_ORCA_KILL,
  // is killed by a signal before it ends.
  writeFileSync(join(root, 'scripts', 'orca.mjs'), "if (process.env.FAKE_ORCA_KILL) process.kill(process.pid, 'SIGKILL'); process.stdout.write(`orca ${process.argv.slice(2).join(' ')} pane=${process.env.TMUX_PANE ?? ''}\\n`); process.exit(process.argv.includes('--dry-run') ? 0 : 3);\n");
  const version = (v) => {
    mkdirSync(join(root, '.claude-plugin'), { recursive: true });
    writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'orca-bridge', version: v }));
  };
  version('0.2.8');
  writeFileSync(join(dir, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'onscope@onscope': [], 'orca-bridge@onscope': [{ scope: 'user', installPath: root }] } }));
  const dry = underClaude([...same, '--dry-run'], env);
  assert.equal(dry.code, 0, dry.stdout);
  assert.match(dry.stdout, /note: tmux pane %0 does not run this master \(its TMUX came from elsewhere\), so tmux is not used\norca restart --dry-run pane=\n$/);
  const real = underClaude(same, env);
  assert.equal(real.code, 3);
  assert.match(real.stdout, /\norca restart pane=\n$/);
  assert.match(underClaude([...same, '--owner-asked'], env).stdout, /\norca restart --owner-asked pane=\n$/, "the owner's ask is passed on");
  // An orca-bridge older than 0.2.10 has no --fresh (#1278): a fresh restart resumes the same conversation, and says so.
  assert.match(underClaude(['--self', '--thread', 'main', '--dry-run'], env).stdout, /note: orca-bridge 0\.2\.8 cannot start a fresh session \(0\.2\.10 or later can\), so the master comes back on the same conversation \(--resume\)\norca restart --dry-run pane=\n$/);
  assert.ok(!existsSync(join(env.ONSCOPE_MASTER, 'master-handoff.json')), 'a resumed master gets no handoff record');
  // TMUX inherited with no %N pane at all, or one of another shape (even where tmux would answer for it): not tmux.
  assert.match(underClaude([...same, '--dry-run'], { ...env, TMUX_PANE: '' }).stdout, /note: tmux pane \(none named\) does not run this master[^\n]*\norca restart --dry-run pane=\n$/);
  assert.match(underClaude([...same, '--dry-run'], { ...env, TMUX_PANE: 'x', FAKE_HOLD: '1' }).stdout, /note: tmux pane x does not run this master[^\n]*\norca restart --dry-run pane=\n$/);
  // tmux cannot be read: the note says it is not known, not that the pane runs another process.
  assert.match(underClaude([...same, '--dry-run'], { ...env, FAKE_FAIL: '1' }).stdout, /note: could not confirm tmux pane %0 runs this master, so tmux is not used\norca restart --dry-run pane=\n$/);
  // orca.mjs killed before it ends: said, and not a pass.
  const killed = underClaude(same, { ...env, FAKE_ORCA_KILL: '1' });
  assert.equal(killed.code, 1);
  assert.match(killed.stdout, /failed: orca.mjs restart did not finish \(SIGKILL\)\n$/);
  // An orca-bridge older than 0.2.8 does not look for an unsent draft (#1239): said in plain words, orca.mjs not run.
  version('0.2.7');
  const old = underClaude([...same, '--dry-run'], env);
  assert.equal(old.code, 1);
  assert.match(old.stdout, /skipped: orca-bridge 0\.2\.7 cannot restart the master without risking an unsent draft; update it to 0\.2\.8 or later, then restart again\n$/);
  assert.ok(!old.stdout.includes('orca restart'), old.stdout);
  version('0.10.0');
  assert.match(underClaude([...same, '--dry-run'], env).stdout, /\norca restart --dry-run pane=\n$/, 'versions compare by number');
  // No Orca tab: the stray pane still never runs respawn-pane.
  assert.match(underClaude([...same, '--dry-run'], { ...env, TERM_PROGRAM: 'Apple_Terminal' }).stdout, /skipped: the master is in neither tmux nor cmux/);
  assert.ok(!existsSync(join(dir, 'args')), 'respawn-pane never ran');
  assert.deepEqual([...new Set(readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n'))], ['display-message'], "the other server's environment is never read");
  // A master really in its own tmux pane, in Orca: tmux restarts it, not orca-bridge.
  const own = underClaude([...same, '--dry-run'], { ...env, TMUX_PANE: '%3', FAKE_HOLD: '1' });
  assert.match(own.stdout, /^onscope-master: would run tmux 'respawn-pane' '-k' '-t' '%3' /, own.stdout);
  assert.ok(!/orca restart|tmux is not used/.test(own.stdout), own.stdout);
  assert.ok(readFileSync(join(dir, 'calls'), 'utf8').includes('show-environment'), 'its own tmux is read');
});

test('restart.mjs --self in an Orca tab starts a fresh master from a checked handoff, and keeps its record only while a tab may open (#1278)', () => {
  const dir = tempDir();
  const root = join(dir, '.claude', 'plugins', 'cache', 'onscope', 'orca-bridge', '0.2.10');
  mkdirSync(join(root, 'scripts'), { recursive: true });
  mkdirSync(join(root, '.claude-plugin'));
  const env = { ...masterEnv({ TMUX: '', TMUX_PANE: '', CMUX_SURFACE_ID: '', TERM_PROGRAM: 'Orca' }), HOME: dir };
  const handoff = join(env.ONSCOPE_MASTER, 'master-handoff.json');
  // The fake says what it was given and whether the record was there before it ran, then ends as FAKE_EXIT says.
  writeFileSync(join(root, 'scripts', 'orca.mjs'), "import { existsSync } from 'node:fs'; process.stdout.write(`orca ${process.argv.slice(2).join(' ')} record=${existsSync(process.env.ONSCOPE_MASTER + '/master-handoff.json')}\\n`); if (process.env.FAKE_EXIT === 'kill') process.kill(process.pid, 'SIGKILL'); process.exit(Number(process.env.FAKE_EXIT ?? 0));\n");
  const version = (v) => writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'orca-bridge', ...(v && { version: v }) }));
  version('0.2.10');
  writeFileSync(join(dir, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'orca-bridge@onscope': [{ scope: 'user', installPath: root }] } }));
  const restart = (args, extra = {}) => underClaude(['--self', ...args], { ...env, ...extra });
  // No thread, or one with no handoff of this master: skipped as in tmux, orca-bridge never run.
  assert.match(restart([]).stdout, /^onscope-master: skipped: a fresh restart needs --thread .*or restart with --resume-same\n$/);
  assert.match(restart(['--thread', 'nope']).stdout, /^onscope-master: skipped: no thread nope in the map; [^\n]*\n$/);
  assert.match(restart(['--thread', 'main'], { CLAUDE_CODE_SESSION_ID: '' }).stdout, /^onscope-master: skipped: this session's id is unknown\n$/);
  assert.match(restart(['--thread', 'main'], { ONSCOPE_MASTER: '' }).stdout, /^onscope-master: skipped: this is not a master session\n$/);
  assert.equal(run('skills/map/scripts/map.mjs', { args: ['init', 'work'], env }).code, 0);
  const m = run('skills/map/scripts/map.mjs', { args: ['thread', 'work', 'main', '--session', SID, '--note', 'handoff: running: worker a'], env });
  assert.equal(m.code, 0, m.stderr);
  const dry = restart(['--thread', 'main', '--dry-run']);
  assert.equal(dry.stdout, 'onscope-master: note: a fresh session (new id); it reads its handoff in thread:main\norca restart --fresh --dry-run record=false\n');
  assert.ok(!existsSync(handoff), 'a dry run records nothing');
  const r = restart(['--thread', 'main', '--owner-asked']);
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /\norca restart --fresh --owner-asked record=true\n$/, 'recorded before the tab opens');
  const h = JSON.parse(readFileSync(handoff, 'utf8'));
  assert.deepEqual({ ...h, at: undefined }, { from: SID, domain: 'work', thread: 'thread:main', at: undefined });
  // No clear answer (exit 2) or orca.mjs killed: the tab may still open, so the record stays. A refusal: it goes.
  for (const [exit, code, kept] of [['2', 2, true], ['kill', 1, true], ['1', 1, false]]) {
    const x = restart(['--thread', 'main'], { FAKE_EXIT: exit });
    assert.equal(x.code, code, x.stdout);
    assert.equal(existsSync(handoff), kept, exit);
  }
  assert.equal(restart(['--resume-same']).stdout, 'orca restart record=false\n', '--resume-same is as before');
  // A copy that names no version is not known to take --fresh.
  version();
  assert.match(restart(['--thread', 'main']).stdout, /note: orca-bridge of an unknown version cannot start a fresh session .*\norca restart record=false\n$/);
});

// #864 item 5: restart.mjs reads Orca by the shared inOrcaSession. A master in an Orca chat (no TERM_PROGRAM) is no
// Orca tab: orca-bridge's restart refuses it, and there is no tab to type into; it is told so, and nothing runs.
test('restart.mjs --self in an Orca chat skips with one line, never orca-bridge, tmux or a line typed into a tab', () => {
  const dir = tempDir();
  const root = join(dir, '.claude', 'plugins', 'cache', 'onscope', 'orca-bridge', '0.2.8');
  mkdirSync(join(root, 'scripts'), { recursive: true });
  writeFileSync(join(root, 'scripts', 'orca.mjs'), "process.stdout.write('orca ran\\n');\n");
  writeFileSync(join(dir, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'orca-bridge@onscope': [{ scope: 'user', installPath: root }] } }));
  for (const mark of [{ CLAUDE_CODE_ENTRYPOINT: 'orca' }, { ORCA_STRUCTURED_SESSION: '1' }, { ORCA_AGENT_PANE: 'pane-1' }]) {
    const r = underClaude(['--self', '--resume-same', '--dry-run'], { ...masterEnv({ TMUX: '', TMUX_PANE: '', CMUX_SURFACE_ID: '', TERM_PROGRAM: '', ...mark }), HOME: dir });
    assert.equal(r.code, 1, r.stdout);
    assert.equal(r.stdout, 'onscope-master: skipped: this master runs in an Orca chat or agent pane, not an Orca tab, and neither orca-bridge nor tmux can restart it there; quit it and ask for the master again (it opens in an Orca tab)\n', JSON.stringify(mark));
  }
});

test('orcaScript finds an installed orca-bridge orca.mjs, user installs first, and nothing else', () => {
  const cfg = tempDir();
  assert.equal(orcaScript(cfg), undefined, 'no record');
  const at = (name) => {
    const root = join(cfg, name);
    mkdirSync(join(root, 'scripts'), { recursive: true });
    writeFileSync(join(root, 'scripts', 'orca.mjs'), '');
    return root;
  };
  const [proj, user] = [at('p'), at('u')];
  mkdirSync(join(cfg, 'plugins'));
  const record = (plugins) => writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), typeof plugins === 'string' ? plugins : JSON.stringify({ plugins }));
  record({ 'orca-bridge@m': [{ scope: 'project', installPath: proj }, { scope: 'user', installPath: user }] });
  assert.equal(orcaScript(cfg), join(user, 'scripts', 'orca.mjs'));
  record({ 'orca-bridgex@m': [{ installPath: user }], 'onscope@m': [{ installPath: user }], 'orca-bridge@m': [{ installPath: relative(process.cwd(), user) }, { installPath: join(cfg, 'gone') }] });
  assert.equal(orcaScript(cfg), undefined, 'another plugin, a relative path (one that exists from here), a missing folder');
  record('not json');
  assert.equal(orcaScript(cfg), undefined);
});

test('restart.mjs --self starts a fresh master only once its handoff is in a thread it owns, and records where', () => {
  const dir = tempDir();
  const fake = join(dir, 'tmux');
  writeFileSync(fake, `#!/bin/sh\n${SCREEN}[ "$1" = show-environment ] && exit 0\n[ "$1" = display-message ] && { echo "$PPID"; exit 0; }\nprintf '%s\\n' "$@" > "${dir}/args"\n[ -n "$FAKE_REFUSE" ] && { echo "no" >&2; exit 1; }\nkill $PPID\n`);
  chmodSync(fake, 0o755);
  const env = { ...masterEnv(), HOME: dir, ONSCOPE_TMUX: fake };
  const threads = join(dir, '.claude', 'onscope', 'domains', 'work', 'threads');
  mkdirSync(threads, { recursive: true });
  // A note as map.mjs writes it: `- <local date> <time> <session>: <text>`.
  const at = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const thread = (owner, note = `- ${at(new Date())} ${owner}: handoff: running: worker a`) => writeFileSync(join(threads, 'main.md'), `---\nid: thread:main\ndomain: work\nowner: ${owner}\n---\n# main\n## Next\n- handoff\n\n## Notes\n${note}\n`);
  const handoff = join(env.ONSCOPE_MASTER, 'master-handoff.json');
  const restart = (args, extra = {}) => underClaude(['--self', ...args], { ...env, ...extra });
  // No --thread, an unknown thread, another session's thread, a stale one: nothing respawns, and it says how.
  thread('aaaa0000-other');
  assert.match(restart([]).stdout, /^onscope-master: skipped: a fresh restart needs --thread .*or restart with --resume-same/);
  assert.match(restart(['--thread', 'nope']).stdout, /skipped: no thread nope in the map; write the handoff to it first/);
  assert.match(restart(['--thread', '../x']).stdout, /skipped: bad thread/);
  assert.match(restart(['--thread', 'main']).stdout, /skipped: thread main is owned by session aaaa0000-other, not this master/);
  // A handoff note 31 minutes old, one by another session, a note that is no handoff: the thread written just now
  // (its mtime is new) is still refused.
  for (const note of [`- ${at(new Date(Date.now() - 31 * 60 * 1000))} ${SID}: handoff: old`, `- ${at(new Date())} aaaa0000-other: handoff: x`, `- ${at(new Date())} ${SID}: picked up`]) {
    thread(SID, note);
    assert.match(restart(['--thread', 'main']).stdout, /skipped: thread main has no handoff: note from this master in the last 30 minutes/, note);
  }
  assert.ok(!existsSync(join(dir, 'args')) && !existsSync(handoff), 'nothing respawned or recorded');
  // Written just now by this master through map.mjs itself (so its note format is the one read), with a thread of
  // the same name in another domain held by someone else, and asked for by its id: tmux respawns a fresh session,
  // and the handoff record names this master's thread.
  thread(SID, '');
  assert.equal(run('skills/map/scripts/map.mjs', { args: ['init', 'work'], env }).code, 0);
  const m = run('skills/map/scripts/map.mjs', { args: ['thread', 'work', 'main', '--session', SID, '--note', 'handoff: running: worker a'], env });
  assert.equal(m.code, 0, m.stderr);
  mkdirSync(join(dir, '.claude', 'onscope', 'domains', 'a', 'threads'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'onscope', 'domains', 'a', 'threads', 'main.md'), '---\nid: thread:main\nowner: aaaa0000-other\n---\n');
  assert.match(restart(['--thread', 'thread:main', '--dry-run']).stdout, /note: a fresh session \(new id\); it reads its handoff in thread:main/);
  assert.ok(!existsSync(handoff), 'a dry run records nothing');
  const r = restart(['--thread', 'main']);
  assert.equal(r.code, 143, 'restart.mjs ended by tmux (SIGTERM)');
  const args = readFileSync(join(dir, 'args'), 'utf8').split('\n');
  assert.match(args[6], / --name onscope-master; exec /);
  assert.ok(!args[6].includes('--resume'), 'a new session');
  const h = JSON.parse(readFileSync(handoff, 'utf8'));
  assert.deepEqual({ ...h, at: undefined }, { from: SID, domain: 'work', thread: 'thread:main', at: undefined });
  // #1163: "handoff <text>:" is a handoff note too; "handoffs:" is not.
  thread(SID, `- ${at(new Date())} ${SID}: handoffs: x`);
  assert.match(restart(['--thread', 'main']).stdout, /skipped: thread main has no handoff: note/);
  // #1122: nor is a note that only holds a colon further on.
  thread(SID, `- ${at(new Date())} ${SID}: handoff blocked on thread:main`);
  assert.match(restart(['--thread', 'main']).stdout, /skipped: thread main has no handoff: note/);
  thread(SID, `- ${at(new Date())} ${SID}: handoff 2026-01-02 03:05Z: nothing running`);
  assert.equal(restart(['--thread', 'main']).code, 143, 'the "handoff <text>:" form respawns');
  // tmux refuses: this master runs on, so the record goes.
  const refused = restart(['--thread', 'main'], { FAKE_REFUSE: '1' });
  assert.equal(refused.code, 1);
  assert.ok(!existsSync(handoff), 'a failed respawn leaves no handoff');
});

test('without --self or --session it restarts nothing and says what to do instead', () => {
  const res = run('skills/master/scripts/restart.mjs', { env: { HOME: tempDir() } });
  assert.equal(res.code, 1);
  assert.match(res.stdout, /restarts the master \(--self\) or this session \(--session, inside tmux or cmux\)/);
  // A session name, as restart.mjs took before 0.3.11: the same line, never a stack trace.
  const named = run('skills/master/scripts/restart.mjs', { args: ['worker-1'], env: { HOME: tempDir() } });
  assert.equal(named.code, 1);
  assert.match(named.stdout, /restarts the master/);
  assert.equal(named.stderr, '');
});

// cmux's local-tmux server keeps the environment of the session that started it (show-environment -g, 2026-11-21):
// another session's CLAUDECODE, CLAUDE_PID, ids and messaging socket, and a background session's job folder. The
// respawned master clears them, never CLAUDE_CONFIG_DIR or a setting the owner may export.
test('a respawn clears another session\'s Claude Code variables from tmux\'s environment, never the config folder', () => {
  const cleared = ['CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_JOB_DIR', 'ONSCOPE_CLAIM'];
  const kept = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_EFFORT', 'CMUX_SOCKET_PATH'];
  const { args } = selfRespawn(masterEnv(), ['claude'], [...cleared, ...kept], { old: OLD });
  const unset = [...args.at(-1).matchAll(/-u ([A-Z0-9_]+)/g)].map((m) => m[1]);
  for (const n of cleared) assert.ok(unset.includes(n), `${n} cleared`);
  for (const n of kept) assert.ok(!unset.includes(n), `${n} kept`);
});

// #511: any session restarts itself (--session), for a plan with no /restart: the same pane or surface, folder and
// conversation, with its name, permission mode, model and settings.
// argv as masterProcess reads it from ps: split on blanks, so the name 'my work' and the prompt come in words.
const PROC = { ...OLD, argv: ['claude', '--dangerously-skip-permissions', '--settings', '/s/x.json', '--model', 'opus[1m]', '--name', 'my', 'work', '--continue', 'fix', 'the', 'bug'] };
// What the session record and the file system say: its name, and which files exist.
const SEEN = { name: 'my work', exists: (p) => p.startsWith('/') };
const sessionEnv = (extra = {}) => ({ PATH: `${CLAUDE_DIR}:/usr/bin:/bin`, SHELL: '/opt/homebrew/bin/fish', TMUX: '/tmp/tmux-501/default,7,0', TMUX_PANE: '%4', CLAUDE_CODE_SESSION_ID: SID, ...extra });
const CMUX_ENV = { TMUX: '', TMUX_PANE: '', CMUX_SURFACE_ID: SURF, CMUX_WORKSPACE_ID: 'WS-1' };

test('a session carries its name, mode, model, settings and plugin folders, never a prompt or another resume', () => {
  assert.deepEqual(carriedFlags(PROC.argv, SEEN), ['--dangerously-skip-permissions', '--settings', '/s/x.json', '--model', 'opus[1m]', '--name', 'my work']);
  assert.deepEqual(carriedFlags(PROC.argv, { exists: SEEN.exists }), ['--dangerously-skip-permissions', '--settings', '/s/x.json', '--model', 'opus[1m]'], 'no record: a name cut short by ps is left out');
  const is = (want) => (p) => p === want;
  assert.deepEqual(carriedFlags(['claude', '--permission-mode', 'auto', '--model=sonnet', '-n', 'w', '--plugin-dir', '/p', '--setting-sources=user', '--resume', 'x', '-p', 'hi'], { exists: is('/p') }), ['--permission-mode', 'auto', '--model=sonnet', '--plugin-dir', '/p', '--setting-sources=user', '--name', 'w']);
  assert.deepEqual(carriedFlags(['claude', '--model']), [], 'a flag with no value left');
  // A value ps split on its spaces is joined again until it is a file (or JSON, for --settings).
  assert.deepEqual(carriedFlags(['claude', '--settings', '/my', 'dir/x.json', '--model', 'm'], { exists: is('/my dir/x.json') }), ['--settings', '/my dir/x.json', '--model', 'm']);
  assert.deepEqual(carriedFlags(['claude', '--settings=/my', 'dir/x.json'], { exists: is('/my dir/x.json') }), ['--settings=/my dir/x.json']);
  assert.deepEqual(carriedFlags(['claude', '--settings', '{"env":', '{}}', '--plugin-dir', 'p'], { exists: is('p') }), ['--settings', '{"env": {}}', '--plugin-dir', 'p']);
  assert.throws(() => carriedFlags(['claude', '--settings', '/gone.json', 'fix']), /--settings value .* could not be read back/);
  // A prompt's words that look like a flag (tail -n 50) never rename it: the name is the record's.
  assert.deepEqual(carriedFlags(['claude', '--model', 'm', 'show', 'tail', '-n', '50'], { name: 'w' }), ['--model', 'm', '--name', 'w']);
});

test('in tmux a session respawns its pane in its folder: old claude ended, an absolute claude resumes its id, then the shell', () => {
  const r = sessionRestart(sessionEnv(), PROC, { ...SEEN, cwd: '/work/my app', tmuxNames: ['CMUX_SURFACE_ID', 'CMUX_SOCKET_PATH'] });
  assert.equal(r.error, undefined);
  const claude = `'${join(CLAUDE_DIR, 'claude')}' --dangerously-skip-permissions --settings /s/x.json --model 'opus[1m]' --name 'my work' --resume ${SID}`;
  assert.deepEqual(r.tmux.slice(0, 6), ['respawn-pane', '-k', '-t', '%4', '-c', '/work/my app']);
  assert.equal(r.tmux[6], `${endOld(PROC)}; env -u CLAUDE_CODE_SESSION_ID -u CLAUDE_SESSION_ID -u CMUX_SURFACE_ID PATH='${CLAUDE_DIR}:/usr/bin:/bin' ${claude}; exec '/opt/homebrew/bin/fish' -l`);
  assert.equal(r.manual, `type /exit, then in '/work/my app': claude --dangerously-skip-permissions --settings /s/x.json --model 'opus[1m]' --name 'my work' --resume ${SID}`);
  // tmux wins over cmux variables (cmux's local-tmux runs tmux inside a cmux surface).
  assert.ok(sessionRestart(sessionEnv({ CMUX_SURFACE_ID: SURF, CMUX_WORKSPACE_ID: 'W' }), PROC, { ...SEEN, cwd: '/w', cmux: '/bin/cmux', shellParent: true }).tmux);
  // tmux expands formats in -c: a folder named a#(cmd) would run cmd (reproduced on tmux 3.8); ## is a literal #.
  const hash = sessionRestart(sessionEnv(), PROC, { ...SEEN, cwd: '/w/C#(touch x)' });
  assert.equal(hash.tmux[5], '/w/C##(touch x)');
  assert.match(hash.manual, /in '\/w\/C#\(touch x\)':/, 'the line to type keeps the folder as it is');
  // A CLAUDE_CONFIG_DIR the shell exported is carried (the pane starts in the tmux server's environment).
  const cfg = sessionRestart(sessionEnv({ CLAUDE_CONFIG_DIR: '/c/my cfg' }), PROC, { ...SEEN, cwd: '/w' });
  assert.match(cfg.tmux[6], / PATH='[^']*' CLAUDE_CONFIG_DIR='\/c\/my cfg' '[^']*\/claude' /);
});

test('in cmux a helper ends the old claude, then cmux send types the resume line into the surface\'s shell', () => {
  const r = sessionRestart(sessionEnv(CMUX_ENV), PROC, { ...SEEN, cwd: '/work/my app', shellParent: true, cmux: '/opt/cmux' });
  assert.equal(r.error, undefined);
  assert.deepEqual({ surface: r.cmux.surface, workspace: r.cmux.workspace }, { surface: SURF, workspace: 'WS-1' });
  assert.equal(r.cmux.text, `cd '/work/my app' && claude --dangerously-skip-permissions --settings /s/x.json --model 'opus[1m]' --name 'my work' --resume ${SID}\\n`);
  // The script run for real: a live "claude" of that start time is ended, then the fake cmux gets the send.
  const dir = tempDir();
  const fake = join(dir, 'cmux');
  writeFileSync(fake, `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/args"\n`);
  chmodSync(fake, 0o755);
  const pid = Number(spawnSync('/bin/sh', ['-c', 'sleep 30 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).stdout.trim());
  const start = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' } }).stdout;
  const live = sessionRestart(sessionEnv(CMUX_ENV), { pid, start, argv: ['claude'] }, { cwd: '/w', shellParent: true, cmux: fake });
  spawnSync('/bin/sh', ['-c', live.cmux.script, 'sh', fake, 'WS-1', SURF, live.cmux.text]);
  assert.equal(spawnSync('kill', ['-0', String(pid)]).status, 1, 'the old claude was ended');
  assert.equal(readFileSync(join(dir, 'args'), 'utf8'), `send\n--workspace\nWS-1\n--surface\n${SURF}\n--\ncd '/w' && claude --resume ${SID}\\n\n`);
});

test('a session refuses, with the line to type when it has one, outside tmux and cmux or without its id, claude, folder or shell', () => {
  const cases = [
    [{ ONSCOPE_MASTER: '/m' }, PROC, {}, /this is the master; it restarts with --self/],
    [{ CLAUDE_CODE_SESSION_ID: '' }, PROC, {}, /id is unknown.*claude --continue/],
    [{ CLAUDE_CODE_SESSION_ID: '$(x)' }, PROC, {}, /id is unknown/],
    [{}, undefined, {}, new RegExp(`claude process was not found; type /exit, then claude --resume ${SID} in its folder`)],
    [{}, PROC, { cwd: undefined }, /folder was not found/],
    [{}, PROC, { cwd: 'rel' }, /folder was not found/],
    [{}, { ...PROC, start: '' }, {}, /could not be ended safely; type \/exit, then in/],
    [{ TMUX: '' }, PROC, {}, new RegExp(`^this session is in neither tmux nor cmux; type /exit, then in '/w': claude .* --resume ${SID}$`)],
    [{ PATH: '/usr/bin:/bin' }, PROC, {}, /ต้องติดตั้ง claude.*; type \/exit/],
    [{ SHELL: '/a\\b/fish' }, PROC, {}, /backslash/],
    [{}, { ...PROC, argv: ['claude', '--settings', '/a\\b'] }, {}, /backslash/],
    [{}, { ...PROC, argv: ['claude', '--settings', 'gone.json'] }, {}, /--settings value of its command line could not be read back.*; type \/exit, then claude --resume/],
    [CMUX_ENV, PROC, { cmux: undefined }, /cmux was not found on PATH; type \/exit/],
    [CMUX_ENV, PROC, { shellParent: false }, /no shell runs this claude, so its cmux surface would close/],
    [{ ...CMUX_ENV, CMUX_WORKSPACE_ID: '' }, PROC, {}, /neither tmux nor cmux/],
  ];
  for (const [extra, proc, opts, why] of cases) {
    const r = sessionRestart(sessionEnv(extra), proc, { ...SEEN, cwd: '/w', cmux: '/opt/cmux', shellParent: true, ...opts });
    assert.ok(!r.tmux && !r.cmux, JSON.stringify(extra));
    assert.match(r.error ?? '', why, JSON.stringify(extra));
  }
});

test('a cmux surface holds this session only when its process rows lead from the claude up to that surface', () => {
  // As cmux --id-format uuids top --processes --format tsv prints it (cmux 0.65): cpu, memory, count, kind, id, parent, title.
  const top = ['0.0\t1\t3\tworkspace\tWS-1\tWIN\tx', '0.0\t1\t3\tpane\tPANE\tWS-1\t', `0.0\t1\t3\tsurface\t${SURF}\tPANE\t~/w - fish`, `0.0\t1\t1\tprocess\t27156\t${SURF.toLowerCase()}\tfish`, '0.0\t1\t1\tprocess\t39238\t27156\tclaude', '0.0\t1\t1\tprocess\t39523\t39238\tnode', '0.0\t1\t1\tsurface\tOTHER\tPANE\ty', '0.0\t1\t1\tprocess\t500\tOTHER\tzsh', '0.0\t1\t1\tprocess\t501\t500\tclaude'].join('\n');
  assert.equal(surfaceHolds(top, SURF, 39238), true, 'its claude, under the surface\'s shell');
  assert.equal(surfaceHolds(top, SURF, 501), false, 'a claude of another surface');
  assert.equal(surfaceHolds(top, SURF, 777), false, 'a process cmux does not list');
  assert.equal(surfaceHolds('', SURF, 39238), false, 'cmux top failed');
  assert.equal(surfaceHolds(top, '27156', 39238), false, 'a pid is no surface');
});

test('restart.mjs --session hands the respawn to tmux, prints the plan on a dry run, and refuses a leaked pane or no shell', () => {
  const dir = tempDir();
  const fake = join(dir, 'tmux');
  writeFileSync(fake, `#!/bin/sh\n[ "$1" = show-environment ] && exit 0\n[ "$1" = display-message ] && { echo "\${FAKE_PANE_PID:-$PPID}"; exit 0; }\nprintf '%s\\n' "$@" > "${dir}/args"\nkill $PPID\n`);
  chmodSync(fake, 0o755);
  const env = { ...sessionEnv(), HOME: dir, ONSCOPE_TMUX: fake };
  const dry = underClaude(['--session', '--dry-run'], env);
  assert.equal(dry.code, 0, dry.stdout);
  assert.match(dry.stdout, /^restart: would run tmux 'respawn-pane' '-k' '-t' '%4' '-c' '\//);
  assert.ok(!existsSync(join(dir, 'args')), 'a dry run respawns nothing');
  const r = underClaude(['--session'], env);
  assert.equal(r.code, 143, 'restart.mjs ended by tmux (SIGTERM)');
  const args = readFileSync(join(dir, 'args'), 'utf8').split('\n');
  // The folder is the fake claude's own (lsof), here this test's.
  assert.deepEqual(args.slice(0, 6), ['respawn-pane', '-k', '-t', '%4', '-c', realpathSync(process.cwd())]);
  assert.match(args[6], new RegExp(`^/bin/sh -c '[^']*'; env -u CLAUDE_CODE_SESSION_ID .*/claude' --resume ${SID}; exec '/opt/homebrew/bin/fish' -l$`));
  const leaked = underClaude(['--session'], { ...env, FAKE_PANE_PID: '999999' });
  assert.equal(leaked.code, 1);
  assert.match(leaked.stdout, /^restart: skipped: tmux pane %4 does not run this session.*; type \/exit, then in /);
  // In cmux, a claude no shell runs (here this test runner starts it): its surface would close, so nothing is sent.
  writeFileSync(join(dir, 'cmux'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/args"\n`);
  chmodSync(join(dir, 'cmux'), 0o755);
  rmSync(join(dir, 'args'));
  const cmux = underClaude(['--session'], { ...env, ...CMUX_ENV, PATH: `${dir}:${env.PATH}` });
  assert.equal(cmux.code, 1);
  assert.match(cmux.stdout, /^restart: skipped: no shell runs this claude/);
});

// A master in a cmux surface, not tmux (#551): no TMUX_PANE, its surface and workspace ids set.
const CMUX_MASTER = { TMUX: '', TMUX_PANE: '', CMUX_WORKSPACE_ID: 'WS-1' };
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

test('in a cmux surface the master is restarted by a helper that ends it, then types its start line into the surface', () => {
  const env = masterEnv(CMUX_MASTER);
  const file = join(env.ONSCOPE_MASTER, 'master-settings.json');
  const argv = ['claude', '--dangerously-skip-permissions', '--settings', '/x', '--model', 'opus[1m]', '--name', 'onscope-master'];
  const flags = ['--dangerously-skip-permissions', '--model', "'opus[1m]'"];
  const fresh = selfRespawn(env, argv, [], { old: OLD, cmux: '/opt/cmux', shellParent: true });
  assert.equal(fresh.error, undefined);
  assert.equal(fresh.args, undefined, 'no tmux');
  assert.deepEqual({ surface: fresh.cmux.surface, workspace: fresh.cmux.workspace }, { surface: SURF, workspace: 'WS-1' });
  // A bare claude, as the master's start in a cmux workspace typed it: the surface's shell runs it through cmux's shim.
  assert.equal(fresh.cmux.text, `cd '/work/proj' && ${masterStartLine(file, flags)}\\n`);
  assert.ok(!fresh.cmux.text.includes('--resume') && !fresh.cmux.text.includes('env -u'), 'a new session, typed in the shell\'s own environment');
  assert.equal(fresh.manual, `cd '/work/proj' && ${masterStartLine(file, flags, { resume: SID })}`, 'the line typed by hand resumes');
  const same = selfRespawn(env, argv, [], { resume: true, old: OLD, cmux: '/opt/cmux', shellParent: true });
  assert.equal(same.cmux.text, `cd '/work/proj' && ${masterStartLine(file, flags, { resume: SID })}\\n`);
  // tmux still wins: cmux's local-tmux runs tmux inside a cmux surface.
  assert.ok(selfRespawn(masterEnv({ CMUX_WORKSPACE_ID: 'WS-1' }), argv, [], { old: OLD, cmux: '/opt/cmux', shellParent: true }).args);
  // Refusals, each with the line to type.
  const cases = [
    [{ cmux: undefined }, /^cmux was not found on PATH; to restart it, quit it and type in its tab: cd '\/work\/proj' && claude .*--resume/],
    [{ shellParent: false }, /^no shell runs this master's claude, so its cmux surface would close/],
    [{ old: undefined }, /^this master's claude process was not found/],
    [{ argv: ['claude', '--model', 'a\\b'] }, /backslash/],
  ];
  for (const [o, why] of cases) {
    const r = selfRespawn(env, o.argv ?? argv, [], { old: OLD, cmux: '/opt/cmux', shellParent: true, ...o });
    assert.ok(!r.cmux, JSON.stringify(o));
    assert.match(r.error ?? '', why, JSON.stringify(o));
  }
  // Neither tmux nor a whole set of cmux ids: refused, naming both.
  assert.match(selfRespawn(masterEnv({ ...CMUX_MASTER, CMUX_WORKSPACE_ID: '' }), argv, [], { old: OLD, cmux: '/opt/cmux', shellParent: true }).error, /^the master is in neither tmux nor cmux/);
});

// cmux --id-format uuids top --all --processes --format tsv, as cmux 0.65 printed it on 2026-11-23 (made-up ids): a
// process row's parent is a pid, a surface, or an agent tag, and the same process may be listed under a tag and a surface.
const TOP_ALL = [
  '2.5\t1\t15\twindow\tWIN\ttotal\t',
  '0.4\t1\t10\tworkspace\tWS-1\tWIN\tonscope master',
  '0.4\t1\t4\ttag\tWS-1:tag:claude_code\tWS-1\tIdle',
  '0.3\t1\t1\tprocess\t39238\tWS-1:tag:claude_code\t2.1.330',
  '0.4\t1\t10\tpane\tPANE-1\tWS-1\t',
  `0.4\t1\t9\tsurface\t${SURF}\tPANE-1\t~/w - fish`,
  `0.0\t1\t1\tprocess\t27156\t${SURF.toLowerCase()}\tfish`,
  '0.3\t1\t1\tprocess\t39238\t27156\t2.1.330',
  '0.0\t1\t1\tprocess\t39523\t39238\tnode',
  '0.0\t1\t2\tworkspace\tWS-2\tWIN\tother',
  '0.0\t1\t2\tpane\tPANE-2\tWS-2\t',
  '0.0\t1\t2\tsurface\tOTHER\tPANE-2\ty',
  '0.0\t1\t1\tprocess\t500\tOTHER\tzsh',
  '0.0\t1\t1\tprocess\t501\t500\tclaude',
].join('\n');

test('without CMUX ids the master\'s surface and workspace are found from cmux top --all by its claude\'s pid (#566)', () => {
  assert.deepEqual(surfaceOf(TOP_ALL, 39238), { surface: SURF, workspace: 'WS-1' }, 'past the tag row, up to its surface, spelt as its own row spells it');
  assert.deepEqual(surfaceOf(TOP_ALL, 501), { surface: 'OTHER', workspace: 'WS-2' });
  assert.equal(surfaceOf(TOP_ALL, 777), undefined, 'a process cmux does not list');
  assert.equal(surfaceOf('', 39238), undefined, 'cmux top failed');
  assert.equal(surfaceOf(TOP_ALL.replace('\tPANE-1\t~/w', '\tNOPANE\t~/w'), 39238), undefined, 'a surface with no workspace above it');
  // The surface found stands in for the missing ids.
  const env = masterEnv({ ...CMUX_MASTER, CMUX_WORKSPACE_ID: '', CMUX_SURFACE_ID: '' });
  const r = selfRespawn(env, ['claude'], [], { old: OLD, cmux: '/opt/cmux', shellParent: true, surface: surfaceOf(TOP_ALL, 39238) });
  assert.equal(r.error, undefined);
  assert.deepEqual({ surface: r.cmux.surface, workspace: r.cmux.workspace }, { surface: SURF, workspace: 'WS-1' });
  // A surface found in another workspace than the one named does not hold it.
  assert.equal(surfaceHolds(TOP_ALL, SURF, 39238, 'WS-1'), true);
  assert.equal(surfaceHolds(TOP_ALL, SURF, 39238, 'WS-2'), false, 'a CMUX_WORKSPACE_ID from elsewhere');
  // Ids set in the env win over a lookup.
  assert.equal(selfRespawn(masterEnv(CMUX_MASTER), ['claude'], [], { old: OLD, cmux: '/opt/cmux', shellParent: true, surface: { surface: 'OTHER', workspace: 'WS-2' } }).cmux.surface, SURF);
  // Not found: a short line, typed in the tab's own shell (no env -u, no PATH).
  const none = selfRespawn(env, ['claude'], [], { old: OLD, cmux: '/opt/cmux', shellParent: true });
  assert.match(none.error, /^the master is in neither tmux nor cmux; to restart it, quit it and type in its tab: cd '\/work\/proj' && claude /);
  assert.ok(!/env -u|PATH=/.test(none.error) && none.error.length < 600, none.error);
  // Any other session (--session) takes the found surface the same way.
  const s = sessionRestart(sessionEnv({ TMUX: '', TMUX_PANE: '' }), PROC, { ...SEEN, cwd: '/w', cmux: '/opt/cmux', shellParent: true, surface: surfaceOf(TOP_ALL, 501) });
  assert.deepEqual({ surface: s.cmux.surface, workspace: s.cmux.workspace }, { surface: 'OTHER', workspace: 'WS-2' });
});

test('restart.mjs --self in a cmux surface ends the master and types its line there, and refuses a surface that does not run it', () => {
  const dir = tempDir();
  // A fake cmux: top lists this run's claude (restart.mjs's parent) under the surface, unless FAKE_OTHER; send records its arguments,
  // whole: the helper that sends runs on after restart.mjs ends, and a redirect makes the file empty before printf fills it
  // (#725), so the wait below must see args only once it is written.
  writeFileSync(join(dir, 'cmux'), `#!/bin/sh\n${SCREEN}if [ "$3" = top ]; then [ "$4" = --all ] || exit 2; [ -n "$FAKE_FAIL" ] && { echo 'socket gone' >&2; exit 1; }; c=$(ps -o ppid= -p $PPID | tr -d ' '); [ -n "$FAKE_OTHER" ] && c=1; printf '0\\t1\\t1\\tworkspace\\tWS-1\\tWIN\\tw\\n0\\t1\\t1\\tpane\\tP\\tWS-1\\t\\n0\\t1\\t1\\tsurface\\t${SURF}\\tP\\tx\\n0\\t1\\t1\\tprocess\\t%s\\t${SURF}\\tclaude\\n' "$c"; exit 0; fi\nprintf '%s\\n' "$@" > "${dir}/args.tmp" && mv "${dir}/args.tmp" "${dir}/args"\n`);
  chmodSync(join(dir, 'cmux'), 0o755);
  const env = { ...masterEnv(CMUX_MASTER), HOME: dir, PATH: `${dir}:${CLAUDE_DIR}:/usr/bin:/bin` };
  // As in a cmux surface, a shell runs the master's claude: sh, kept by the command after it, starts bash, which becomes it.
  // Named sh: Linux names a script's process by the script's file (macOS by its interpreter), and a shell's name is sh
  // (#938). In a folder of its own, off the PATH below, so no sh looked up there runs it.
  mkdirSync(join(dir, 'shell'));
  const shell = join(dir, 'shell', 'sh');
  writeFileSync(shell, '#!/bin/sh\n/bin/bash -c \'exec -a claude /bin/sh -c "$0" sh "$@"\' "$BODY" "$@"\nexit $?\n');
  chmodSync(shell, 0o755);
  const inShell = (args, extra = {}, { idle = false } = {}) => {
    const BODY = idle ? 'trap "" HUP; "$@"; i=0; while [ $((i += 1)) -le 300 ]; do sleep 1; done' : '"$@"; exit $?';
    const r = spawnSync(shell, [process.execPath, join(ROOT, 'skills/master/scripts/restart.mjs'), ...args], { env: { ...env, ...extra, BODY }, encoding: 'utf8', timeout: 20000 });
    return { code: r.status, stdout: r.stdout };
  };
  const dry = inShell(['--self', '--resume-same', '--dry-run']);
  assert.equal(dry.code, 0, dry.stdout);
  assert.match(dry.stdout, /^onscope-master: would run \/bin\/sh '-c' /);
  // A shell's -c that runs claude (a profile's command) ends with it, and its surface closes: nothing is sent.
  const byC = spawnSync('/bin/sh', ['-c', `/bin/bash -c 'exec -a claude /bin/sh -c "$0" sh "$@"' "$BODY" "$@"\nexit $?`, 'sh', process.execPath, join(ROOT, 'skills/master/scripts/restart.mjs'), '--self', '--resume-same', '--dry-run'], { env: { ...env, BODY: '"$@"; exit $?' }, encoding: 'utf8', timeout: 20000 });
  assert.equal(byC.status, 1, byC.stdout);
  assert.match(byC.stdout, /no shell runs this master's claude/);
  // No CMUX ids in the master's env (#566): its surface is found from cmux top --all by its claude's pid.
  const found = inShell(['--self', '--resume-same', '--dry-run'], { CMUX_SURFACE_ID: '', CMUX_WORKSPACE_ID: '', CMUX_SOCKET_PATH: '/tmp/cmux-test.sock' });
  assert.equal(found.code, 0, found.stdout);
  assert.match(found.stdout, new RegExp(`^onscope-master: would run /bin/sh '-c' .* 'WS-1' '${SURF}' 'cd `));
  const lost = inShell(['--self', '--resume-same', '--dry-run'], { CMUX_SURFACE_ID: '', CMUX_WORKSPACE_ID: '', CMUX_SOCKET_PATH: '/tmp/cmux-test.sock', FAKE_OTHER: '1' });
  assert.equal(lost.code, 1);
  assert.match(lost.stdout, /^onscope-master: skipped: the master is in neither tmux nor cmux; to restart it, quit it and type in its tab: cd '\/work\/proj' && claude /);
  // cmux top fails: the refusal says so, not only "neither tmux nor cmux".
  const failed = inShell(['--self', '--resume-same', '--dry-run'], { CMUX_SURFACE_ID: '', CMUX_WORKSPACE_ID: '', CMUX_SOCKET_PATH: '/tmp/cmux-test.sock', FAKE_FAIL: '1' });
  assert.equal(failed.code, 1);
  assert.match(failed.stdout, /^onscope-master: skipped: the master is in neither tmux nor cmux \(cmux top failed: socket gone\); to restart it, quit it and type in its tab: cd /);
  const other = inShell(['--self', '--resume-same'], { FAKE_OTHER: '1' });
  assert.equal(other.code, 1);
  assert.match(other.stdout, /^onscope-master: skipped: cmux surface .* does not run this master \(its CMUX_SURFACE_ID or CMUX_WORKSPACE_ID came from elsewhere\); to restart it, quit it and type in its tab: cd /);
  assert.ok(!existsSync(join(dir, 'args')), 'nothing was sent');
  // Text in the surface's input box (#1239): refused, nothing sent.
  writeFileSync(join(dir, 'screen'), [NAMED, '❯ mock draft', RULE].join('\n'));
  const drafted = inShell(['--self', '--resume-same'], { FAKE_SCREEN: join(dir, 'screen') });
  assert.equal(drafted.code, 1);
  assert.match(drafted.stdout, /^onscope-master: skipped: the input box holds an unsent draft/);
  // A row in the hint's own form may be one: refused until the owner asked, as below; a draft even then.
  writeFileSync(join(dir, 'screen'), [NAMED, '❯ Try "mock hint"', RULE].join('\n'));
  assert.match(inShell(['--self', '--resume-same'], { FAKE_SCREEN: join(dir, 'screen') }).stdout, /^onscope-master: skipped: the input box holds text that may be an unsent draft; .*--owner-asked$/m);
  writeFileSync(join(dir, 'screen'), [NAMED, '❯ mock draft', RULE].join('\n'));
  assert.match(inShell(['--self', '--resume-same', '--owner-asked'], { FAKE_SCREEN: join(dir, 'screen') }).stdout, /^onscope-master: skipped: the input box holds an unsent draft/);
  assert.ok(!existsSync(join(dir, 'args')), 'nothing was sent');
  // The master's claude stays on after restart.mjs ends, as a live master does: the helper ends it, then types the line.
  // Its box shows one row that may be a hint, and the owner asked.
  writeFileSync(join(dir, 'screen'), [NAMED, '❯ Try "mock hint"', RULE].join('\n'));
  const r = inShell(['--self', '--resume-same', '--owner-asked'], { FAKE_SCREEN: join(dir, 'screen') }, { idle: true });
  assert.equal(r.code, 143, 'the idle claude was ended (SIGTERM) by the helper');
  assert.match(r.stdout, /^onscope-master: restarting; this turn ends here: \/bin\/sh /);
  assert.match(r.stdout, /if it is not back in a few seconds, type in its tab: cd /);
  // Up to 20 s, the time each run above may take: a loaded full run can be slow to reach the send (#725).
  for (let i = 0; i < 200 && !existsSync(join(dir, 'args')); i++) sleepMs(100);
  assert.ok(existsSync(join(dir, 'args')), 'the helper typed the line within 20 s');
  const sent = readFileSync(join(dir, 'args'), 'utf8').split('\n');
  assert.deepEqual(sent.slice(0, 6), ['send', '--workspace', 'WS-1', '--surface', SURF, '--']);
  assert.match(sent[6], new RegExp(`^cd '/work/proj' && claude .*--mcp-config .* --resume '${SID}' --name onscope-master\\\\n$`));
});

test('the cmux helper types nothing while the old claude still lives, so the line never lands in its prompt', () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'cmux'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/args"\n`);
  chmodSync(join(dir, 'cmux'), 0o755);
  // A live process whose start time is not the one recorded: endOld leaves it alone, so the helper must not send.
  const live = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
  try {
    const r = selfRespawn(masterEnv(CMUX_MASTER), ['claude'], [], { old: { pid: live.pid, start: 'Mon Jan  1 00:00:00 2001' }, cmux: join(dir, 'cmux'), shellParent: true });
    const c = r.cmux;
    const h = spawnSync('/bin/sh', ['-c', c.script, 'sh', join(dir, 'cmux'), c.workspace, c.surface, c.text], { encoding: 'utf8', timeout: 10000 });
    assert.equal(h.status, 1, h.stderr);
    assert.ok(!existsSync(join(dir, 'args')), 'nothing was typed');
    // A claude that is gone (a process already ended and reaped): the helper sends.
    const gone = spawnSync('/usr/bin/true').pid;
    const g = selfRespawn(masterEnv(CMUX_MASTER), ['claude'], [], { old: { pid: gone, start: 'Mon Jan  1 00:00:00 2001' }, cmux: join(dir, 'cmux'), shellParent: true }).cmux;
    assert.equal(spawnSync('/bin/sh', ['-c', g.script, 'sh', join(dir, 'cmux'), g.workspace, g.surface, g.text]).status, 0);
    assert.equal(readFileSync(join(dir, 'args'), 'utf8').split('\n')[0], 'send');
  } finally {
    live.kill('SIGKILL');
  }
});

// #590: a session in the master folder becomes the master in place, on the same conversation (--into-master).
const MASTER_FILE = '/d/onscope/master-settings.json';
const masterLine = (claude) => masterStartLine(MASTER_FILE, ['--dangerously-skip-permissions', '--model', "'opus[1m]'"], { claude, resume: SID });
const TERM_ENV = { TMUX: '', TMUX_PANE: '', TERM_PROGRAM: 'Apple_Terminal' };

test('into the master: tmux respawns the pane and cmux types the line, each with the master start line resuming its id', () => {
  const t = sessionRestart(sessionEnv(), PROC, { ...SEEN, cwd: '/work/m', master: MASTER_FILE });
  assert.equal(t.error, undefined);
  assert.equal(t.tmux[6], `${endOld(PROC)}; env -u CLAUDE_CODE_SESSION_ID -u CLAUDE_SESSION_ID PATH='${CLAUDE_DIR}:/usr/bin:/bin' ${masterLine(join(CLAUDE_DIR, 'claude'))}; exec '/opt/homebrew/bin/fish' -l`);
  assert.match(t.tmux[6], /--settings '\/d\/onscope\/master-settings\.json' --resume '6f1c2d3e-[^']+' --name onscope-master;/);
  assert.doesNotMatch(t.tmux[6], /x\.json|my work/, 'not its own settings or name');
  const c = sessionRestart(sessionEnv(CMUX_ENV), PROC, { ...SEEN, cwd: '/work/m', shellParent: true, cmux: '/opt/cmux', master: MASTER_FILE });
  assert.equal(c.cmux.text, `cd '/work/m' && ${masterLine('claude')}\\n`);
  assert.equal(c.manual, `type /exit, then in '/work/m': ${masterLine('claude')}`);
  // Already the master: --self, as before.
  assert.match(sessionRestart(sessionEnv({ ONSCOPE_MASTER: '/d' }), PROC, { ...SEEN, cwd: '/w', master: MASTER_FILE }).error, /this is the master/);
});

test('into the master in Terminal and iTerm: the app types the start line into the tab on its tty, after the old claude ends', () => {
  const r = sessionRestart(sessionEnv(TERM_ENV), PROC, { ...SEEN, cwd: '/work/m', shellParent: true, master: MASTER_FILE, tty: '/dev/ttys004' });
  assert.equal(r.error, undefined);
  assert.deepEqual([r.terminal.app, r.terminal.tty, r.terminal.text], ['Terminal', '/dev/ttys004', `cd '/work/m' && ${masterLine('claude')}`]);
  assert.ok(r.terminal.lines.includes('tell application id "com.apple.Terminal"') && r.terminal.lines.includes('if (count of argv) > 1 then do script (item 2 of argv) in s'));
  const i = sessionRestart(sessionEnv({ ...TERM_ENV, TERM_PROGRAM: 'iTerm.app' }), PROC, { ...SEEN, cwd: '/work/m', shellParent: true, master: MASTER_FILE, tty: '/dev/ttys004' });
  assert.equal(i.terminal.app, 'iTerm');
  assert.ok(i.terminal.lines.includes('tell application id "com.googlecode.iterm2"') && i.terminal.lines.includes('if (count of argv) > 1 then tell s to write text (item 2 of argv)'));
  for (const [opts, env, why] of [
    [{ shellParent: false }, TERM_ENV, /no shell runs this claude, so its Terminal tab would close/],
    [{ tty: '/dev/??' }, TERM_ENV, /terminal \(tty\) was not found; type \/exit/],
    [{}, { ...TERM_ENV, TERM_PROGRAM: 'vscode' }, /neither tmux nor cmux nor Terminal\.app or iTerm; type \/exit, then in '\/w': claude /],
    [{ master: undefined }, TERM_ENV, /^this session is in neither tmux nor cmux; /],
  ]) assert.match(sessionRestart(sessionEnv(env), PROC, { ...SEEN, cwd: '/w', shellParent: true, master: MASTER_FILE, tty: '/dev/ttys004', ...opts }).error ?? '', why);
  // The helper run for real: a live "claude" of that start time is ended, then the fake osascript gets the lines, tty and text.
  const dir = tempDir();
  const fake = join(dir, 'osascript');
  writeFileSync(fake, `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/args"\n`);
  chmodSync(fake, 0o755);
  const pid = Number(spawnSync('/bin/sh', ['-c', 'sleep 30 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).stdout.trim());
  const start = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' } }).stdout;
  const live = sessionRestart(sessionEnv(TERM_ENV), { pid, start, argv: ['claude'] }, { cwd: '/w', shellParent: true, master: MASTER_FILE, tty: '/dev/ttys004' }).terminal;
  assert.equal(spawnSync('/bin/sh', ['-c', live.script, 'sh', ...terminalArgs(live, fake, live.text)]).status, 0);
  assert.equal(spawnSync('kill', ['-0', String(pid)]).status, 1, 'the old claude was ended');
  const args = readFileSync(join(dir, 'args'), 'utf8').split('\n');
  assert.deepEqual(args.slice(-3), ['/dev/ttys004', `cd '/w' && ${masterStartLine(MASTER_FILE, [], { resume: SID })}`, '']);
  assert.equal(args.filter((a) => a === '-e').length, live.lines.length);
  // While the old claude lives on (its start time differs, so it is not ended), nothing is typed.
  const other = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
  try {
    rmSync(join(dir, 'args'));
    const held = sessionRestart(sessionEnv(TERM_ENV), { pid: other.pid, start: 'Mon Jan  1 00:00:00 2001', argv: ['claude'] }, { cwd: '/w', shellParent: true, master: MASTER_FILE, tty: '/dev/ttys004' }).terminal;
    assert.equal(spawnSync('/bin/sh', ['-c', held.script, 'sh', ...terminalArgs(held, fake, held.text)], { timeout: 10000 }).status, 1);
    assert.ok(!existsSync(join(dir, 'args')), 'nothing was typed');
  } finally {
    other.kill('SIGKILL');
  }
});

// restart.mjs --into-master run as worker.mjs runs it: under a claude whose folder is `cwd`, the data folder under `home`.
function intoMaster(args, { home, cwd, env = {}, settings }) {
  const D = join(home, '.claude', 'onscope');
  mkdirSync(D, { recursive: true });
  if (settings !== null) writeFileSync(join(D, 'master-settings.json'), JSON.stringify(settings ?? { env: { ONSCOPE_MASTER: D, ONSCOPE_CWD: cwd } }));
  const r = spawnSync('/bin/bash', ['-c', `exec -a claude /bin/sh -c '"$@"; exit $?' sh "$@"`, 'bash', process.execPath, join(ROOT, 'skills/master/scripts/restart.mjs'), ...args], { cwd, env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), ...env }, encoding: 'utf8', timeout: 20000 });
  return { code: r.status, stdout: r.stdout };
}

test('restart.mjs --into-master turns a session in the master folder into the master by tmux, and refuses any other folder', () => {
  const home = tempDir();
  const cwd = realpathSync(tempDir());
  const dir = tempDir();
  const fake = join(dir, 'tmux');
  writeFileSync(fake, `#!/bin/sh\n[ "$1" = show-environment ] && exit 0\n[ "$1" = display-message ] && { echo "$PPID"; exit 0; }\nprintf '%s\\n' "$@" > "${dir}/args"\n`);
  chmodSync(fake, 0o755);
  const env = { ...sessionEnv(), ONSCOPE_TMUX: fake };
  const dry = intoMaster(['--into-master', '--dry-run'], { home, cwd, env });
  assert.equal(dry.code, 0, dry.stdout);
  assert.match(dry.stdout, /^restart: would run tmux 'respawn-pane' '-k' '-t' '%4' '-c' '[^']+' '[^\n]*--settings '\\''[^']+\/onscope\/master-settings\.json'\\'' --resume '\\''6f1c2d3e[^\n]*--name onscope-master; exec /);
  assert.ok(!existsSync(join(dir, 'args')), 'a dry run respawns nothing');
  const elsewhere = intoMaster(['--into-master', '--dry-run'], { home, cwd, env, settings: { env: { ONSCOPE_MASTER: join(home, '.claude', 'onscope'), ONSCOPE_CWD: '/work/other' } } });
  assert.equal(elsewhere.code, 1);
  assert.match(elsewhere.stdout, /^restart: skipped: this session runs in .*, not the master folder \/work\/other/);
  const none = intoMaster(['--into-master', '--dry-run'], { home: tempDir(), cwd, env, settings: null });
  assert.match(none.stdout, /^restart: skipped: .*master-settings\.json is missing or names another data folder/);
  const another = intoMaster(['--into-master', '--dry-run'], { home, cwd, env, settings: { env: { ONSCOPE_MASTER: '/elsewhere', ONSCOPE_CWD: cwd } } });
  assert.match(another.stdout, /names another data folder/);
  // In Terminal with no tty (this test's claude has none): skipped with the line to type, nothing ended.
  const term = intoMaster(['--into-master'], { home, cwd, env: { ...env, ...TERM_ENV } });
  assert.equal(term.code, 1);
  assert.match(term.stdout, /^restart: skipped: (no shell runs this claude|this claude's terminal \(tty\) was not found)/);
});

test('a failed --into-master says why from its own skipped or failed line, and whether tmux already took the respawn', () => {
  assert.deepEqual(intoMasterFailure("restart: skipped: no shell runs this claude, so its Terminal tab would close; type /exit, then in this tab: x\n"), { sent: false, why: 'no shell runs this claude, so its Terminal tab would close' });
  assert.deepEqual(intoMasterFailure("restart: restarting; this turn ends here: tmux 'respawn-pane'\nrestart: failed: tmux did not end this session; type /exit, then x\n"), { sent: true, why: 'tmux did not end this session' });
  assert.deepEqual(intoMasterFailure('spawnSync node ETIMEDOUT'), { sent: false, why: 'spawnSync node ETIMEDOUT' });
});
