// npm test: runs the whole suite (node tests, each role plugin's tests in tests/<plugin> (listed below), then the mod tests, each
// file against the one mod it tests: tests/mods/helpers/roots.mjs) under the
// isolation in isolation.mjs, the same one the --import preload gives npm run test:node and single-file runs.
// Test files named as arguments run alone, in place of the suite (node tests/lib/isolated.mjs tests/x.test.mjs).
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { takeSlot } from '../../scripts/lib/heavy-slot.mjs';
import { isolate } from './isolation.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
// A flag (npm test -- --test-name-pattern=x) goes to node --test; a file argument replaces the suite.
const flags = process.argv.slice(2).filter((a) => a.startsWith('-'));
const files = process.argv.slice(2).filter((a) => !a.startsWith('-')).map((f) => resolve(f));
// #481: the whole suite is a heavy check, so it waits for a machine-wide slot (scripts/lib/heavy-slot.mjs); a run of
// named files does not. Taken before isolate() (the slots live in the real onscope data folder, not the throwaway one)
// and before the stop handlers below, so a signal while it waits ends this runner at once, holding nothing.
if (!files.length) process.on('exit', await takeSlot({ label: 'npm test', cwd: ROOT }));
const { env, finish } = isolate();

// spec, not TAP (node's default when piped): it lists each failing test by name and file:line after the totals, so a
// cut log (`| tail`) still names it. A TAP run once lost the name of its one failure that way (2026-11-08).
const steps = files.length
  ? [[process.execPath, ['--test', '--test-reporter=spec', ...flags, ...files]]]
  : [[process.execPath, ['--test', '--test-reporter=spec', ...flags, 'tests/*.test.mjs', 'tests/qa-web/*.test.mjs', 'tests/qa-app/*.test.mjs', 'tests/dev-web/*.test.mjs', 'tests/dev-ops/*.test.mjs', 'tests/dev-backend/*.test.mjs', 'tests/dev-app/*.test.mjs', 'tests/po-pm/*.test.mjs', 'tests/ux-ui/*.test.mjs', 'tests/qa-backend/*.test.mjs', 'tests/mods/helpers/*.test.mjs']], [process.execPath, ['tests/mods/helpers/roots.mjs']]];

// #472: stopping the run stops all of it. Each step runs in its own process group, so a SIGINT, SIGTERM, SIGHUP or SIGQUIT
// to this runner (npm passes its own on) goes to the whole group: node --test and every test file it started. A step that
// has not ended 5 s later is killed, and so is what stays in the group once it ended. Then finish() runs as at any end (its
// leftover check ends what left the group) and the run exits non-zero. Before, the default action killed this runner
// alone, the suite ran on reparented, and finish() never ran. A SIGKILL to this runner alone still leaves the group.
let child;
let stopped = 0;
const group = (pid, sig) => {
  try {
    process.kill(-pid, sig);
  } catch {
    // the group is gone already
  }
};
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
  process.on(sig, () => {
    if (!stopped) process.stderr.write(`\nnpm test: ${sig} received, stopping the suite\n`);
    stopped ||= 128 + constants.signals[sig];
    if (!child) return;
    const { pid } = child;
    group(pid, sig);
    setTimeout(() => group(pid, 'SIGKILL'), 5000).unref();
  });
}

let code = 0;
for (const [cmd, args] of steps) {
  if (stopped) break;
  child = spawn(cmd, args, { cwd: ROOT, env, stdio: 'inherit', detached: true });
  let status, signal;
  try {
    [status, signal] = await once(child, 'exit'); // rejects on 'error' (a spawn that failed)
  } catch (e) {
    process.stderr.write(`${cmd}: ${e.message}\n`);
  }
  if (stopped) group(child.pid, 'SIGKILL'); // a member that outlived the stopped step
  child = undefined;
  code = stopped || (status ?? 1);
  if (signal) process.stderr.write(`${cmd}: ended by ${signal}\n`);
  if (code !== 0) break;
}
process.exit(finish(stopped || code));
