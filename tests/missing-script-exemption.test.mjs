// #837: when a refusing guard's script is missing, its hooks.json wrapper still lets kill <pid>, pgrep and ps run (so a
// runaway job can be found and stopped) and refuses every other line. The check is cut out of each wrapper and run on
// bare lines, so no gate word is added to reach it (tests/hooks.test.mjs adds one, which a line like `kill 4242 pkill`
// fails for its own reason). Each refused line below is one the exemption's parts alone stop: the character allowlist
// (a line that starts with pgrep or ps, then chains, pipes, substitutes or redirects) and the exact program names
// (pgrep and ps, not psql or pgrepx).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const handlers = Object.values(hooks).flatMap((groups) => groups.flatMap((g) => g.hooks));
const REFUSING = ['heredoc-guard.mjs', 'kill-guard.mjs', 'secret-scan.mjs'];

// The wrapper's missing-script check alone, then exit 0: 2 refuses, 0 lets the line run.
function exemption(file) {
  const h = handlers.find((x) => x.args?.some((a) => a.endsWith(`/${file}`)));
  const check = h.args[1].match(/\[ -f "\$1" \] \|\| \{.*?exit 2; \};/)[0];
  return (command) => {
    const args = ['-c', `input=$(cat); ${check} exit 0`, ...h.args.slice(2)].map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', join(tempDir(), 'gone')));
    const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command, description: 'x' } });
    return spawnSync(h.command, args, { env: { PATH: process.env.PATH, HOME: tempDir() }, input, encoding: 'utf8' }).status;
  };
}

const RUN = ['kill 4242', 'kill -9 4242', 'kill -TERM 4242 4243', 'pgrep node', 'pgrep -fl rm', 'ps', 'ps -ax', 'ps -o pid=,comm= -p 4242'];
const REFUSED = [
  // The allowlist: pgrep or ps first, then anything that runs more.
  'pgrep x; rm -rf /tmp/example/x', 'ps && rm -rf /tmp/example/x', 'pgrep x | sh', 'ps $(rm -rf /tmp/example/x)', 'ps `rm -rf /tmp/example/x`',
  'pgrep x > /tmp/example/f', 'ps & rm -rf /tmp/example/x', 'pgrep x\nrm -rf /tmp/example/x', 'ps -o "pid" ; rm -rf /tmp/example/x',
  // The names: only pgrep and ps, each alone or followed by a blank.
  'pgrepx', 'psql -c x', 'pstree', 'ps2pdf a.ps', 'pgrep',
  // The kill part: positive PIDs only, no -1, 0 or a word.
  'kill -9 -1', 'kill 0', 'kill -- -123', 'kill 4242 x',
];

for (const file of REFUSING) {
  test(`${file} missing: kill <pid>, pgrep and ps run; a line that starts with them and runs more is refused`, () => {
    const run = exemption(file);
    for (const c of RUN) assert.equal(run(c), 0, `${file}: ${JSON.stringify(c)} should run`);
    for (const c of REFUSED) assert.equal(run(c), 2, `${file}: ${JSON.stringify(c)} should be refused`);
  });
}
