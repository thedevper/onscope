import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const manifest = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const { hooks } = manifest;
const handlers = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap((g) => g.hooks.map((h) => ({ event, matcher: g.matcher, ...h }))));
const script = (h) => h.args.find((a) => a.endsWith('.mjs')).replace('${CLAUDE_PLUGIN_ROOT}/', '');
const argv = (h) => h.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT));

// The secret scan is the one blocking hook (REFUSING below). It runs through sh so a missing node cannot block
// every git command: with no node it asks before a commit or push and lets the rest through.
// In bypassPermissions, where nobody can answer, a git line that names commit or push is refused (#1487).
// It has no `if` filter: `Bash(git *)` does not match /usr/bin/git, sudo git or sh -c "git ...",
// so sh reads the command field itself (#527): node starts only when, with quotes and backslashes taken out, it names
// git (any case), holds a $ or a backtick (a name built from other text), or names safety (safety.mjs preview|set).
// A command field sed cannot read falls back to the whole input, so the gate errs toward starting node (#541).
// A missing script refuses with exit 2 and a reason, except a plain stop command (see the last test below).
export const SECRET_SCAN = {
  type: 'command',
  command: 'sh',
  args: [
    '-c',
    ": 'onscope: this guard needs sh. On Windows install Git for Windows, add its bin folder (C:/Program Files/Git/bin) to PATH, then start a new session.'; input=$(cat); cmd=$(printf '%s' \"$input\" | sed -nE '/\"command\"[[:space:]]*:/{s/.*\"command\"[[:space:]]*:[[:space:]]*\"(([^\"\\]|[\\].)*)\".*/=\\1/;s/[\\]n//g;s/[\\\"'\"'\"']//g;p;}' 2>/dev/null); case $cmd in =*) cmd=${cmd#=} ;; *) cmd=$input ;; esac; case $cmd in *[gG][iI][tT]*|*'$'*|*'`'*|*safety*|*u[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]*) ;; *) exit 0 ;; esac; [ -f \"$1\" ] || { c=$(printf '%s' \"$input\" | sed -nE 's/.*\"command\"[[:space:]]*:[[:space:]]*\"(([^\"\\]|[\\].)*)\".*/\\1/p'); case $c in *[!A-Za-z0-9\\ \\'._/=:,+-]*|'') ;; pgrep\\ *|ps|ps\\ *) exit 0 ;; kill\\ *) r=${c#kill }; case $r in -[A-Za-z0-9]*\\ *) r=${r#* } ;; esac; case \" $r \" in *[!0-9\\ ]*|*\\ 0*) ;; *[0-9]*) exit 0 ;; esac ;; esac; echo \"onscope: $1 is missing (the plugin folder was changed or deleted), so this guard cannot run and the call is refused. Only kill [-SIGNAL] with positive PIDs, pgrep or ps still runs, so a runaway job can be found and stopped by its PID. Reinstall the plugin, then start a new session.\" >&2; exit 2; }; if command -v node >/dev/null 2>&1; then go() { o=$({ e=$(exec 2>&1 >&3 3>&-; printf '%s' \"$input\" | node \"$1\"); } 3>&1; r=$?; case $r in (126|127|12[89]|1[3-9]?|2??) ;; (*) [ -z \"$e\" ] || printf '%s\\n' \"$e\" >&2 ;; esac; printf .; exit $r); r=$?; o=${o%.}; case $r in 126|127|12[89]|1[3-9]?|2??) [ -z \"$o\" ] ;; *) printf '%s' \"$o\"; exit $r ;; esac; }; go \"$1\" && sleep 2 && go \"$1\"; echo \"onscope: node could not start or was stopped (exit $r), so this guard could not run and the call is refused. Run the command again in a minute; if it fails again, check that node --version works.\" >&2; exit 2; fi; case $cmd in *commit*|*push*|*u[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]*) ;; *) exit 0 ;; esac; case $input in *'\"permission_mode\":\"bypassPermissions\"'*) case $cmd in *[gG][iI][tT]*commit*|*[gG][iI][tT]*push*|*u[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]*) echo \"onscope: node is not on PATH, so the secret scan could not run. Until it is, any git line that names commit or push, or a line that cannot be read, is refused. Install Node.js (on macOS: brew install node) or put node on PATH, then run it again, in a new session if PATH changed. Other commands still run.\" >&2; exit 2 ;; esac; printf '%s\\n' '{\"systemMessage\":\"onscope: node missing, secret scan could not run (bypassPermissions: not asked)\"}' ;; *) printf '%s\\n' '{\"hookSpecificOutput\":{\"hookEventName\":\"PreToolUse\",\"permissionDecision\":\"ask\",\"permissionDecisionReason\":\"onscope: node missing, secret scan could not run\"}}' ;; esac; exit 0",
    'onscope-secret-scan',
    '${CLAUDE_PLUGIN_ROOT}/scripts/secret-scan.mjs',
  ],
  timeout: 55,
  onFailure: 'block',
};

test('hooks.json holds the 17 planned entries', () => {
  assert.deepEqual(
    handlers.map((h) => `${h.event}:${script(h)}`).sort(),
    [
      'PermissionRequest:scripts/broker.mjs',
      'PostToolUse:scripts/journal.mjs',
      'PostToolUse:scripts/skill-usage.mjs',
      'PreCompact:scripts/journal.mjs',
      'PreSkillShellCommand:scripts/skill-shell-guard.mjs',
      'PreToolUse:hooks/read-size.mjs',
      'PreToolUse:scripts/heredoc-guard.mjs',
      'PreToolUse:scripts/kill-guard.mjs',
      'PreToolUse:scripts/secret-scan.mjs',
      'SessionEnd:scripts/journal.mjs',
      'SessionStart:scripts/session-start.mjs',
      'SessionStart:skills/master/scripts/master-start.mjs',
      'Stop:scripts/journal.mjs',
      'Stop:scripts/session-notice.mjs',
      'SubagentStart:scripts/session-start.mjs',
      'UserPromptSubmit:scripts/journal.mjs',
      'UserPromptSubmit:skills/master/scripts/pane-watch.mjs',
    ],
  );
  for (const h of handlers) {
    assert.equal(h.command, SH_GATED.includes(script(h)) ? 'sh' : 'node');
    assert.ok(existsSync(join(ROOT, script(h))), script(h));
  }
});

// Run through sh: the secret scan (no node: ask before a commit or push), the pane watch (no node start outside a master),
// the kill guard (node starts only for a line naming pkill, killall or a plain kill, #805, #1025; with no node a plain kill runs
// as before), the here-document guard (only for a line holding <<),
// the session notice (no node start outside a session with its own record),
// the skill shell guard (no node: refuse a skill's line any guard reads, #772).
const SH_GATED = ['scripts/heredoc-guard.mjs', 'scripts/kill-guard.mjs', 'scripts/secret-scan.mjs', 'scripts/session-notice.mjs', 'scripts/skill-shell-guard.mjs', 'skills/master/scripts/pane-watch.mjs'];

// Issue #415: the pane watch adds context every prompt, so it is sync; sh starts node only in a master
// (ONSCOPE_MASTER set), so every other session's prompt pays no node start.
test('the pane watch runs node only when ONSCOPE_MASTER is set or in a desktop session (#591)', () => {
  const h = handlers.find((x) => script(x) === 'skills/master/scripts/pane-watch.mjs');
  assert.equal(h.async, undefined);
  assert.equal(h.timeout, 5);
  const args = argv(h);
  const bin = tempDir('onscope-fakenode-');
  writeFileSync(join(bin, 'node'), '#!/bin/sh\necho ran "$@"\n', { mode: 0o755 });
  const PATH = `${bin}:/usr/bin:/bin`;
  const off = spawnSync('sh', args, { env: { PATH, HOME: tempDir() }, input: '{}', encoding: 'utf8' });
  assert.equal(off.status, 0);
  assert.equal(off.stdout, '');
  const on = spawnSync('sh', args, { env: { PATH, HOME: tempDir(), ONSCOPE_MASTER: '/x' }, input: '{}', encoding: 'utf8' });
  assert.equal(on.status, 0, on.stderr);
  assert.equal(on.stdout.trim(), `ran ${join(ROOT, 'skills/master/scripts/pane-watch.mjs')}`);
  // A desktop session starts node only on a machine whose master record is a desktop one (pane-watch checks the id).
  const cfg = tempDir();
  const desk = () => spawnSync('sh', args, { env: { PATH, HOME: tempDir(), CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }, input: '{}', encoding: 'utf8' });
  assert.equal(desk().stdout, '', 'no record');
  mkdirSync(join(cfg, 'onscope'));
  writeFileSync(join(cfg, 'onscope', 'master-session.json'), JSON.stringify({ sessionId: 'terminal-master' }, null, 2));
  assert.equal(desk().stdout, '', "a terminal master's record");
  writeFileSync(join(cfg, 'onscope', 'master-session.json'), JSON.stringify({ sessionId: 'desk-master', desktop: true }, null, 2));
  assert.equal(desk().stdout.trim(), `ran ${join(ROOT, 'skills/master/scripts/pane-watch.mjs')}`);
  const thirdParty = spawnSync('sh', args, { env: { PATH, HOME: tempDir(), CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_ENTRYPOINT: 'claude-desktop-3p' }, input: '{}', encoding: 'utf8' });
  assert.equal(thirdParty.stdout.trim(), `ran ${join(ROOT, 'skills/master/scripts/pane-watch.mjs')}`);
  const cli = spawnSync('sh', args, { env: { PATH, HOME: tempDir(), CLAUDE_CODE_ENTRYPOINT: 'cli' }, input: '{}', encoding: 'utf8' });
  assert.equal(cli.stdout, '');
});

test('the mods load from one hooks module that exists', () => {
  assert.deepEqual(manifest.modules, ['../mods/index.tsx']);
  assert.ok(existsSync(join(ROOT, 'hooks', manifest.modules[0])));
});

test('journal entries are async; secret-scan and the broker are the only sync tool hooks', () => {
  for (const h of handlers.filter((x) => script(x) === 'scripts/journal.mjs')) assert.equal(h.async, true, h.event);
  const scan = handlers.find((h) => script(h) === 'scripts/secret-scan.mjs');
  assert.equal(scan.matcher, 'Bash');
  const { event, matcher, ...entry } = scan;
  assert.deepEqual(entry, SECRET_SCAN, 'only the blocking sh wrapper is accepted');
  const broker = handlers.find((h) => h.event === 'PermissionRequest');
  assert.equal(broker.matcher, '*');
  assert.equal(broker.timeout, 610);
});

test('the dormant stubs read stdin and exit 0 with no output', () => {
  const samples = {
    'scripts/journal.mjs': { hook_event_name: 'Stop', session_id: 'test-session', last_assistant_message: 'done' },
    'scripts/broker.mjs': { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } },
  };
  for (const [file, input] of Object.entries(samples)) {
    for (const stdin of [JSON.stringify(input), '']) {
      const res = run(file, { env: { HOME: tempDir() }, input: stdin });
      assert.equal(res.code, 0, `${file}: ${res.stderr}`);
      assert.equal(res.stdout, '', file);
      assert.equal(res.stderr, '', file);
    }
  }
});

// Issue #519: since Claude Code 2.1.329 a PreToolUse hook that errors (exit other than 0 or 2, a crash while
// loading, a timeout, a command that cannot start) no longer refuses a Code Mode script's tool call, as outside
// Code Mode; only "onFailure": "block" makes the error refuse (hooks docs: "block" does what exit 2 does).
// The guards that refuse a tool call: every sync PreToolUse hook is one, so a new one without block fails here.
const REFUSING = ['scripts/heredoc-guard.mjs', 'scripts/kill-guard.mjs', 'scripts/secret-scan.mjs'];
// The read size hint (#1214) saves context and guards nothing, so it is no refusing guard: when it errors the Read goes on.
const READ_SIZE = 'hooks/read-size.mjs';
const refusing = (h) => h.event === 'PreToolUse' && !h.async && script(h) !== READ_SIZE;
// A skill's injected command has its own guard event (#772); it refuses on failure too (tests/skill-shell-guard.test.mjs).
const skillGuard = (h) => h.event === 'PreSkillShellCommand';

test('every refusing guard fails closed, and only those', () => {
  assert.deepEqual(handlers.filter(refusing).map(script).sort(), REFUSING);
  for (const h of handlers) {
    if (refusing(h) || skillGuard(h)) assert.equal(h.onFailure, 'block', `${script(h)}: a refusing guard without onFailure block lets a call through when it errors`);
    // The journal, skill usage, broker, session start and pane watch never refuse: a failure of theirs must not block.
    else assert.ok(h.onFailure === undefined || h.onFailure === 'continue', `${h.event} ${script(h)}: onFailure ${h.onFailure}`);
  }
});

// What Claude Code does with a hook's run (hooks docs): exit 2 refuses; any other non-zero exit is a hook
// error, which refuses only with onFailure block. Exit 0 goes on (its JSON may still ask or deny).
const refuses = (h, res) => res.status === 2 || (res.status !== 0 && h.onFailure === 'block');
// A module that throws before the guard's own try/catch, loaded with --import: it shows that node started the guard.
const crash = `data:text/javascript,${encodeURIComponent('throw new Error("guard crashed while loading")')}`;

test('a guard that crashes while it loads still refuses the call (#519)', () => {
  // The crash module, in the real node, through the real hook entry.
  for (const file of REFUSING) {
    const h = handlers.find((x) => script(x) === file);
    // The crash comes before the input is read, so one command stands for all.
    const input = JSON.stringify({ hook_event_name: 'PreToolUse', cwd: '/', tool_name: 'Bash', tool_input: { command: 'git push; pkill -f x <<EOF' } }); // past every sh gate
    const res = spawnSync(h.command, argv(h), { env: { PATH: process.env.PATH, HOME: tempDir(), NODE_OPTIONS: `--import=${crash}` }, input, encoding: 'utf8', timeout: h.timeout * 1000 });
    assert.notEqual(res.status, 0, `${file}: the crash must surface as a failure`);
    assert.notEqual(res.status, 2, `${file}: exit 2 would refuse even without onFailure, so this would not test it`);
    assert.match(res.stderr, /guard crashed while loading/, file);
    assert.ok(refuses(h, res), `${file}: exit ${res.status} with onFailure ${h.onFailure} lets the call through`);
    assert.ok(!refuses({ ...h, onFailure: undefined }, res), `${file}: without onFailure block the same crash would let the call through`);
  }
});

// #1366: on Windows node quotes an argument one way and Git's sh reads it another: of two backslashes side by side it
// keeps one, so a wrapper holding them ran as another text and let g\it commit through.
test('every sh wrapper reaches sh as it is written, on Windows too (#1366)', () => {
  for (const h of handlers.filter((x) => x.command === 'sh')) {
    assert.ok(!h.args[1].includes('\\\\'), `${script(h)}: two backslashes side by side`);
    const res = spawnSync('sh', ['-c', 'printf %s "$1"', 'x', h.args[1]], { encoding: 'utf8' });
    assert.equal(res.stdout, h.args[1], script(h));
  }
});

// #1366: with no sh on PATH (a default Git for Windows) the guard cannot start, onFailure block refuses the call, and
// Claude Code prints the wrapper's text as the reason, so what to install stands first in it.
test('every guard wrapper starts with what to install when there is no sh (#1366)', () => {
  for (const h of handlers.filter((x) => x.command === 'sh' && x.onFailure === 'block')) assert.match(h.args[1], /^: 'onscope: this guard needs sh\. On Windows install Git for Windows, add its bin folder [^']*'; /, script(h));
});

const hookInput = (command, { permission_mode = 'default', description = 'Run it' } = {}) => JSON.stringify({ session_id: 's1', transcript_path: '/tmp/git/t.jsonl', cwd: '/', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode, tool_input: { command, description }, tool_use_id: 'toolu_git' });

// #527: with onFailure block a scan that cannot load refuses the call, so the wrapper starts node only for a call the
// scan reads: a command a load error would refuse is one that could commit or push. Every other call skips the node start.
test('the secret-scan wrapper starts node only for a call that could commit or push, read from the command field (#527)', () => {
  const cases = {
    'scripts/secret-scan.mjs': {
      starts: ['git commit -m x', 'cd a && git push', "g''it commit -m x", 'g\\it push', 'sh -c "gi""t push"', 'GIT push', '/usr/bin/git push', 'x=$(printf gi%st); $x push', 'x=gi; ${x}t push', '`echo git` push', '`echo g``echo it` push','ls &&\\\n git push', 'gi\\\nt commit -m x', 'echo ok; g\\\ni\\\nt push', 'node /x/safety.mjs preview commit auto'],
      skips: ['ls -la', 'npm test', 'echo "a \\"quoted\\" word"', 'cat notes.md'],
    },
  };
  for (const [file, { starts, skips }] of Object.entries(cases)) {
    const h = handlers.find((x) => script(x) === file);
    const spawn = (input) => spawnSync(h.command, argv(h), { env: { PATH: process.env.PATH, HOME: tempDir(), NODE_OPTIONS: `--import=${crash}` }, input, encoding: 'utf8', timeout: h.timeout * 1000 });
    const hook = (command, description) => spawn(hookInput(command, { description }));
    // A \u escape in the JSON (g is g) hides the word from sh, while node's JSON.parse reads it: node starts.
    const escaped = hookInput('git push').replace('"command":"g', '"command":"\\u0067');
    for (const [command, res] of [...starts.map((c) => [c, hook(c)]), [escaped, spawn(escaped)]]) {
      assert.match(res.stderr, /guard crashed while loading/, `${file}: ${command} must reach the scan`);
      assert.ok(refuses(h, res), `${file}: ${command}`);
    }
    // A description naming git does not start node either: only the command field is read.
    for (const command of skips) {
      const res = hook(command, 'git push and gh gist create, then curl');
      assert.deepEqual([res.status, res.stdout, res.stderr], [0, '', ''], `${file}: ${command} must not start node`);
    }
  }
});

// #541: sed -n exits 0 when nothing matches, so `|| cmd=$input` never ran and an input whose command field the
// pattern cannot read left cmd empty (or, for a "command" key whose value is no string, the bare `"command": [` line):
// the gate let the call through and no scan started. sed marks a value it read with a leading =; anything else falls
// back to the whole input, so the gate errs toward running the scan.
test('the secret-scan wrapper runs the scan when it cannot read the command field (#541)', () => {
  const sends = { 'scripts/secret-scan.mjs': 'git push origin main' };
  for (const [file, command] of Object.entries(sends)) {
    const h = handlers.find((x) => script(x) === file);
    const shapes = [
      { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { cmd: command } }, // a renamed key
      { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { Command: command } }, // another case
      { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: command.split(' ') } }, // not a string
      { hook_event_name: 'PreToolUse', tool_name: 'Bash', input: command }, // no tool_input at all
    ];
    for (const shape of shapes) {
      for (const input of [JSON.stringify(shape), JSON.stringify(shape, null, 2)]) {
        const res = spawnSync(h.command, argv(h), { env: { PATH: process.env.PATH, HOME: tempDir(), NODE_OPTIONS: `--import=${crash}` }, input, encoding: 'utf8', timeout: h.timeout * 1000 });
        assert.match(res.stderr, /guard crashed while loading/, `${file}: ${input} must reach the scan`);
        assert.ok(refuses(h, res), `${file}: ${input}`);
      }
    }
    // A sed that fails prints nothing: the wrapper takes the whole input too.
    const bin = tempDir('onscope-badsed-');
    for (const tool of ['cat', 'node']) symlinkSync(spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim(), join(bin, tool));
    writeFileSync(join(bin, 'sed'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const res = spawnSync('/bin/sh', argv(h), { env: { PATH: bin, HOME: tempDir(), NODE_OPTIONS: `--import=${crash}` }, input: hookInput(command), encoding: 'utf8', timeout: h.timeout * 1000 });
    assert.match(res.stderr, /guard crashed while loading/, `${file}: a failing sed must still reach the scan`);
  }
});

// A Linux machine may hold node in /usr/bin: there no PATH with sed and tr lacks it, and the test is skipped.
const systemNode = spawnSync('/bin/sh', ['-c', 'command -v node'], { env: { PATH: '/usr/bin:/bin' } }).status === 0;
test('with no node on PATH the kill guard lets a plain kill run and still refuses pkill (#1025)', { skip: systemNode && 'node is in /usr/bin or /bin' }, () => {
  const h = handlers.find((x) => script(x) === 'scripts/kill-guard.mjs');
  const PATH = '/usr/bin:/bin';
  const go = (command) => spawnSync('/bin/sh', argv(h), { env: { PATH, HOME: tempDir() }, input: hookInput(command), encoding: 'utf8', timeout: h.timeout * 1000 });
  for (const command of ['kill 4242', 'kill -9 4242']) {
    const r = go(command);
    assert.deepEqual([r.status, r.stdout], [0, ''], command);
  }
  assert.notEqual(go('pkill -f example').status, 0);
});

test('with no node on PATH every node hook fails, and none of them is configured to block', () => {
  const emptyPath = tempDir('onscope-nopath-');
  for (const h of handlers.filter((x) => x.command === 'node')) {
    const args = argv(h);
    const res = spawnSync(h.command, args, { env: { PATH: emptyPath, HOME: tempDir() }, input: '{}', encoding: 'utf8' });
    assert.equal(res.error?.code, 'ENOENT', `${h.event}: node must not be found`);
    // A failing command hook with onFailure unset or "continue" does not block the action (hooks.md).
    assert.ok(h.onFailure === undefined || h.onFailure === 'continue', `${h.event}: onFailure is ${h.onFailure}`);
  }
});

test('hooks.json loads the one hooks module, mods/index.tsx, which registers every mod', () => {
  const { modules } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  assert.deepEqual(modules, ['../mods/index.tsx']);
  assert.ok(existsSync(join(ROOT, 'hooks', modules[0])), 'the module path resolves from hooks/');
  const index = readFileSync(join(ROOT, 'mods', 'index.tsx'), 'utf8');
  const mods = readdirSync(join(ROOT, 'mods')).filter((n) => n.endsWith('.tsx') && n !== 'index.tsx');
  for (const mod of mods) {
    const alias = new RegExp(`register as (\\w+) \\} from '\\./${mod.replace('.tsx', '')}'`).exec(index)?.[1];
    assert.ok(alias, `${mod} is imported`);
    assert.match(index, new RegExp(`\\b${alias}\\(on, options\\)`), `${mod} is called`);
  }
});

test('the journal hook sees every file-editing tool, not only Edit and Write', () => {
  const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const journal = (hooks.PostToolUse ?? []).find((e) => e.hooks?.some((h) => /journal\.mjs/.test([h.command, ...(h.args ?? [])].join(' '))));
  assert.ok(journal, 'a PostToolUse entry runs journal.mjs');
  for (const tool of ['Edit', 'Write', 'NotebookEdit', 'Bash']) assert.ok(journal.matcher.split('|').includes(tool), tool);
});

// A guard whose script is gone (the plugin folder deleted or replaced while a session runs) cannot run, and with
// onFailure block every call it gates was refused, a kill that would stop the job deleting the folder included. The sh
// wrapper now refuses with exit 2 and a reason, and lets only kill [-SIGNAL] <positive PIDs>, pgrep or ps through: a kill
// by pattern or of every process (kill -9 -1, kill 0) reaches other sessions' processes (#805).
const STOP = ['kill 4242', 'kill -9 4242', 'kill -TERM 4242 4243', 'pgrep node', 'pgrep -fl rm', 'ps', 'ps -ax'];
const NOT_STOP = ['pkill -9 -f User', 'killall node', 'kill -9 -1', 'kill -1', 'kill 0', 'kill -9 0', 'kill 4242 -1', 'kill -9', 'kill', 'kill   ', 'kill -9  ', 'kill -1  ',
  'rm -rf /tmp/example/x', 'pkill x; rm -rf /tmp/example/x', 'kill $(pgrep rm)', 'pkill x && git push', 'kill 1\nrm -rf /tmp/example/x', 'killall_x', ''];
function missingScriptRuns(h, command) {
  const args = h.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', join(tempDir(), 'gone')));
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', cwd: '/', tool_name: 'Bash', tool_input: { command, description: 'x' } });
  return spawnSync(h.command, args, { env: { PATH: process.env.PATH, HOME: tempDir() }, input, encoding: 'utf8' });
}

test('a refusing guard whose script is missing refuses with a reason, but lets kill <pid>, pgrep and ps run', () => {
  for (const file of REFUSING) {
    const h = handlers.find((x) => script(x) === file);
    // Each gate's own word added, so the line reaches the missing-script check (a line the gate passes never did).
    const gated = (c) => (file.includes('heredoc') ? `${c} <<EOF` : file.includes('kill') ? `${c} pkill` : `${c} git`);
    for (const c of NOT_STOP) {
      const r = missingScriptRuns(h, gated(c));
      assert.equal(r.status, 2, `${file}: ${JSON.stringify(c)} exit ${r.status}`);
      assert.match(r.stderr, /is missing .*Reinstall the plugin/, file);
    }
  }
  // The bare pattern kills too: the kill guard's gate starts its check only for them.
  const kg = handlers.find((x) => script(x) === 'scripts/kill-guard.mjs');
  for (const c of ['pkill -9 -f User', 'killall node']) assert.equal(missingScriptRuns(kg, c).status, 2, c);
  // A gate word makes any line fail the check, so the check itself is cut out of each wrapper and run on the bare lines.
  for (const file of REFUSING) {
    const h = handlers.find((x) => script(x) === file);
    const check = h.args[1].match(/\[ -f "\$1" \] \|\| \{.*?exit 2; \};/)[0];
    const only = { ...h, args: ['-c', `input=$(cat); ${check} exit 0`, ...h.args.slice(2)] };
    for (const c of STOP) assert.equal(missingScriptRuns(only, c).status, 0, `${file}: ${c}`);
    for (const c of NOT_STOP) assert.equal(missingScriptRuns(only, c).status, 2, `${file}: ${JSON.stringify(c)}`);
  }
});

// #1214: one Read with no range of a 185 KB Markdown file gave a worker a page of about 42,000 tokens (measured), so a
// fresh worker in a repo with two such docs passed 100k before any code. In a worker session that Read is refused with
// the size and the way to read a part; a Read that names a range, a small file, a picture and every other session pass.
test('a worker session is refused a whole Read of a text file over 50 KB, and nothing else (#1214)', async () => {
  const { wholeRead, WHOLE_READ_BYTES } = await import(join(ROOT, READ_SIZE));
  assert.equal(WHOLE_READ_BYTES, 50 * 1024);
  const dir = tempDir('onscope-read-size-');
  const big = join(dir, 'HANDBOOK.md');
  writeFileSync(big, 'x'.repeat(180 * 1024));
  writeFileSync(join(dir, 'small.md'), 'x'.repeat(WHOLE_READ_BYTES));
  writeFileSync(join(dir, 'shot.PNG'), 'x'.repeat(180 * 1024));
  const yes = () => true;
  const input = (tool_input, tool_name = 'Read') => ({ session_id: 's1', cwd: dir, tool_name, tool_input });
  const why = wholeRead(input({ file_path: big }), yes);
  assert.match(why, /HANDBOOK\.md is 180 KB, about 46k tokens/);
  assert.match(why, /grep -n.*offset and limit.*allow_large: true/);
  assert.ok(why.length < 400, 'the refusal itself stays small');
  assert.match(wholeRead(input({ file_path: 'HANDBOOK.md' }), yes), /180 KB/, 'a relative path is read from the cwd');
  assert.match(wholeRead(input({ file_path: big, offset: null, allow_large: false }), yes), /180 KB/, 'an empty range is no range');
  for (const range of [{ offset: 1 }, { offset: 0, limit: 200 }, { limit: 2000 }, { pages: '1-5' }, { allow_large: true }]) assert.equal(wholeRead(input({ file_path: big, ...range }), yes), '', JSON.stringify(range));
  assert.equal(wholeRead(input({ file_path: join(dir, 'small.md') }), yes), '', 'at the line, not over it');
  assert.equal(wholeRead(input({ file_path: join(dir, 'shot.PNG') }), yes), '', 'a picture');
  assert.equal(wholeRead(input({ file_path: join(dir, 'gone.md') }), yes), '', 'a missing file is the Read tool\'s to report');
  assert.equal(wholeRead(input({ file_path: dir }), yes), '', 'a folder');
  assert.equal(wholeRead(input({ file_path: big }, 'Edit'), yes), '', 'another tool');
  assert.equal(wholeRead(input({ file_path: big }), () => false), '', 'not a worker session');
  assert.equal(wholeRead({}, yes), '');
});

test('the read size hook denies as a hook: a worker by its session marker is refused, any other session and a broken input pass (#1214)', () => {
  const h = handlers.find((x) => script(x) === READ_SIZE);
  assert.equal(h.event, 'PreToolUse');
  assert.equal(h.matcher, 'Read');
  assert.equal(h.onFailure, undefined, 'a hint that errors must not block a Read');
  const config = tempDir('onscope-read-size-config-');
  mkdirSync(join(config, 'onscope', 'sessions'), { recursive: true });
  writeFileSync(join(config, 'onscope', 'sessions', 'worker-1'), '');
  const big = join(config, 'ARCHITECTURE.md');
  writeFileSync(big, 'x'.repeat(180 * 1024));
  const env = { ...process.env, CLAUDE_CONFIG_DIR: config, ONSCOPE_CLAIM: '' };
  const call = (input) => spawnSync(h.command, argv(h), { env, input, encoding: 'utf8' });
  const ask = (session_id) => call(JSON.stringify({ session_id, cwd: config, tool_name: 'Read', tool_input: { file_path: big } }));
  const refused = ask('worker-1');
  assert.equal(refused.status, 0, refused.stderr);
  const out = JSON.parse(refused.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'PreToolUse');
  assert.equal(out.permissionDecision, 'deny');
  assert.match(out.permissionDecisionReason, /ARCHITECTURE\.md is 180 KB/);
  for (const res of [ask('owner-1'), call('not json'), call('')]) assert.deepEqual([res.status, res.stdout, res.stderr], [0, '', '']);
});
