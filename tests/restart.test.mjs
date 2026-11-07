import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { masterStartLine } from '../scripts/lib/master.mjs';
import { paneHolds, selfRespawn } from '../skills/master/scripts/restart.mjs';
import { run, tempDir } from './helpers.mjs';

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

test('without --self it restarts nothing and says what to do instead', () => {
  const res = run('skills/master/scripts/restart.mjs', { env: { HOME: tempDir() } });
  assert.equal(res.code, 1);
  assert.match(res.stdout, /restarts only the master \(--self\).*type \/reload-plugins/);
  // A session name, as restart.mjs took before 0.3.11: the same line, never a stack trace.
  const named = run('skills/master/scripts/restart.mjs', { args: ['worker-1'], env: { HOME: tempDir() } });
  assert.equal(named.code, 1);
  assert.match(named.stdout, /restarts only the master/);
  assert.equal(named.stderr, '');
});
