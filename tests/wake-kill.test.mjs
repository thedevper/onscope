// #760: endGroups' guards and isClaude's reading of a program, on a scripted ps (no real process). Each case pins one
// guard that a mutation of wake.mjs left green in tests/stall-kill.test.mjs, which runs real processes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { treeCpu } from '../mods/lib/stall.mjs';
import { endGroups, GRACE_MS, isClaude } from '../scripts/lib/wake.mjs';

const START = 'Wed Dec 2 10:00:00 2026';
const row = (pid, pgid, command, o = {}) => ({ pid, ppid: o.ppid ?? 1, pgid, time: o.time ?? '0:00.10', start: o.start ?? START, command });
const line = (r) => `${r.pid} ${r.ppid} ${r.pgid} ${r.time} ${r.start} ${r.command}`;
const SH = '/bin/zsh -c source /made/up/shell-snapshots/snapshot-zsh-1.sh && eval npm test';
const shell = (pid) => ({ pid, start: START, command: SH });

// A fake run: each ps read takes the next table (the last one repeats); every kill is recorded, never sent.
function fake(...tables) {
  const kills = [];
  let n = 0;
  const run = async (argv) => {
    if (argv[0] === '/bin/kill') return (kills.push(argv.slice(1).join(' ')), { exitCode: 0, stdout: '' });
    const t = tables[Math.min(n++, tables.length - 1)];
    return { exitCode: 0, stdout: t.map(line).join('\n') };
  };
  return { run, kills };
}
const pause = async () => {};

test('the grace before SIGKILL is 5 s', () => assert.equal(GRACE_MS, 5_000));

test('a pid that now runs in another group is not the shell listed: taken as gone, never signalled', async () => {
  const { run, kills } = fake([row(40001, 39000, SH)]);
  const r = await endGroups(run, [shell(40001)], { pause });
  assert.deepEqual(r.ended.map((g) => g.pid), [40001]);
  assert.deepEqual(kills, []);
});

test('pid 1 and a pid that is no integer are refused, never signalled', async () => {
  const { run, kills } = fake([row(1, 1, SH)]);
  const r = await endGroups(run, [shell(1)], { pause });
  assert.deepEqual(r.refused.map((g) => g.pid), [1]);
  assert.deepEqual(kills, []);
});

test('a group whose leader is gone is signalled while a member is left in it, and ended when none is', async () => {
  const live = fake([row(40020, 40001, 'node build.mjs')], []);
  const r = await endGroups(live.run, [shell(40001)], { pause });
  assert.deepEqual(live.kills, ['-TERM -- -40001']);
  assert.deepEqual(r.termed.map((g) => g.pid), [40001]);
  const none = fake([row(40020, 40002, 'node build.mjs')]);
  assert.deepEqual((await endGroups(none.run, [shell(40001)], { pause })).ended.map((g) => g.pid), [40001]);
  assert.deepEqual(none.kills, []);
});

test('a claude process that joined the group during the grace stops the SIGKILL', async () => {
  const before = [row(40001, 40001, SH)];
  const during = [row(40001, 40001, SH), row(40030, 40001, '/Users/someone/.local/bin/claude daemon run')];
  const { run, kills } = fake(before, during);
  const r = await endGroups(run, [shell(40001)], { pause });
  assert.deepEqual(kills, ['-TERM -- -40001']);
  assert.deepEqual(r.refused.map((g) => g.pid), [40001]);
  assert.deepEqual(r.killed, []);
});

test("treeCpu counts a member of the shell's group whose parent is outside the tree", () => {
  const rows = [
    { pid: 40001, ppid: 1, pgid: 40001, cpu: 1 },
    { pid: 40040, ppid: 1, pgid: 40001, cpu: 2.5 },
  ];
  assert.equal(treeCpu(rows, 40001), 3.5);
});

test('isClaude reads the program under a folder with a space, through env and runtime flags, in any case', () => {
  for (const c of [
    '/Users/someone/Library/Application Support/Example/claude --resume x',
    '/Users/someone/Library/Application Support/Example/claude/versions/2.1.0 -p',
    'env claude daemon run',
    '/usr/bin/env FOO=1 -i claude bg-spare',
    'env -u ANTHROPIC_API_KEY claude daemon run',
    'node --max-old-space-size=4096 /opt/made-up/bin/claude',
    'node -r tsx /opt/made-up/bin/claude',
    'node --require ./hook.cjs --import tsx /opt/made-up/bin/claude',
    'bun --cwd /work/x /opt/made-up/claude',
    '/opt/homebrew/bin/bun /opt/made-up/claude daemon run',
    'node /Users/someone/Application Support/x/claude',
    '/Applications/Example.app/Contents/MacOS/Claude',
    // #866 item 3: a runtime's run subcommand, with its own flags before and after it.
    'bun run /opt/made-up/claude daemon run',
    'deno run -A /opt/made-up/claude',
    'deno run --allow-all --unstable /opt/made-up/bin/claude --resume x',
    '/opt/homebrew/bin/bun --smol run --bun /opt/made-up/claude',
    'deno run -c deno.json /opt/made-up/claude', // code review: run options that take a value
    'deno run --import-map m.json -A /opt/made-up/claude',
    'bun run --filter x /opt/made-up/claude',
  ]) assert.equal(isClaude(c), true, c);
  for (const c of [
    "/bin/zsh -c source /made/up/shell-snapshots/snapshot-zsh-1.sh && eval 'cd /work/claude && npm test'",
    '/bin/zsh -c cd /work/claude',
    'env FOO=1 npm test /work/claude',
    'env -u claude npm test',
    '/usr/bin/less /work/claude',
    '/usr/bin/tail -f /work/claude',
    'bun run claude.ts',
    'bun run test /work/claude',
    'deno run -A server.ts /work/claude',
    'node run /work/claude.js',
    'node /opt/made-up/claude.js',
  ]) assert.equal(isClaude(c), false, c);
});
