import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { masterStartLine } from '../scripts/lib/master.mjs';
import { spawnSync } from 'node:child_process';
import { endOld, masterProcess, paneHolds, selfRespawn } from '../skills/master/scripts/restart.mjs';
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
  const body = idle ? 'trap "" HUP; "$@"; while :; do sleep 1; done' : '"$@"; exit $?';
  const r = spawnSync('/bin/bash', ['-c', `exec -a claude /bin/sh -c '${body}' sh "$@"`, 'bash', process.execPath, join(ROOT, 'skills/master/scripts/restart.mjs'), ...args], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 20000 });
  return { code: r.status, signal: r.signal, stdout: r.stdout, error: r.error };
}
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

test('the master does not restart itself outside tmux, outside a master, or without its id or settings', () => {
  const cases = [
    [{ ONSCOPE_MASTER: '' }, /not a master session/],
    // The line typed by hand carries no handoff, so it resumes the same id even where tmux would start a fresh one.
    [{ TMUX: '' }, new RegExp(`^the master is not in tmux; to restart it, quit it and type in its tab: env -u CLAUDE_CODE_SESSION_ID .*/claude bin/claude' .* --resume '${SID}' --name onscope-master$`)],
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
  writeFileSync(fake, `#!/bin/sh\n[ "$1" = show-environment ] && exit 0\n[ "$1" = display-message ] && { echo "$PPID"; exit 0; }\nprintf '%s\\n' "$@" > "${dir}/args"\nold=$(ps -o ppid= -p $PPID | tr -d ' ')\nkill -HUP $old\nkill $PPID\nexec /bin/sh -c "$7" >/dev/null 2>&1\n`);
  chmodSync(fake, 0o755);
  const env = { ...masterEnv({ SHELL: '/bin/true' }), HOME: dir, ONSCOPE_TMUX: fake };
  const r = underClaude(['--self', '--resume-same'], env, { idle: true });
  assert.equal(r.error?.code, undefined, 'the old claude was ended, not left running until the timeout');
  assert.equal(r.signal, 'SIGTERM', 'ended by the respawned line');
  assert.match(readFileSync(join(dir, 'args'), 'utf8'), /^\/bin\/sh -c 'set -- .*kill -TERM \d+ .*'; env -u CLAUDE_CODE_SESSION_ID /m);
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
  assert.match(out.stdout, /^onscope-master: skipped: the master is not in tmux; to restart it, quit it and type in its tab: /);
  // TMUX_PANE leaked in from another pane: nothing is respawned.
  rmSync(join(dir, 'args'));
  const leaked = underClaude(same, { ...env, FAKE_PANE_PID: '999999' });
  assert.equal(leaked.code, 1);
  assert.match(leaked.stdout, /^onscope-master: skipped: tmux pane %4 does not run this master/);
  assert.ok(!existsSync(join(dir, 'args')), 'respawn-pane never ran');
});

test('restart.mjs --self starts a fresh master only once its handoff is in a thread it owns, and records where', () => {
  const dir = tempDir();
  const fake = join(dir, 'tmux');
  writeFileSync(fake, `#!/bin/sh\n[ "$1" = show-environment ] && exit 0\n[ "$1" = display-message ] && { echo "$PPID"; exit 0; }\nprintf '%s\\n' "$@" > "${dir}/args"\n[ -n "$FAKE_REFUSE" ] && { echo "no" >&2; exit 1; }\nkill $PPID\n`);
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
  // tmux refuses: this master runs on, so the record goes.
  const refused = restart(['--thread', 'main'], { FAKE_REFUSE: '1' });
  assert.equal(refused.code, 1);
  assert.ok(!existsSync(handoff), 'a failed respawn leaves no handoff');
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
