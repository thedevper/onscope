// npm test: runs the whole suite (node tests, each role plugin's tests in tests/<plugin> (listed below), then the mod tests, each
// file against the one mod it tests: tests/mods/helpers/roots.mjs) under the
// isolation in isolation.mjs, the same one the --import preload gives npm run test:node and single-file runs.
// Test files named as arguments run alone, in place of the suite (node tests/lib/isolated.mjs tests/x.test.mjs).
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { constants } from 'node:os';
import { join, resolve } from 'node:path';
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
// #613: a node --test step stopped from outside (a SIGTERM to it alone) exits 1, like a failed run, but prints no summary,
// so a cut push log read as a passed one. A second reporter writes TAP to a file in the throwaway HOME; its summary's
// last two lines (# todo N, # duration_ms N; a coverage report may follow) show whether node --test reached its summary.
// A run given its own reporter flags keeps them as before (node wants one destination per reporter), without the check.
const tap = flags.some((f) => f.startsWith('--test-reporter')) ? null : join(env.HOME, 'node-test.tap');
const node = ['--test', '--test-reporter=spec', ...(tap ? ['--test-reporter-destination=stdout', '--test-reporter=tap', `--test-reporter-destination=${tap}`] : [])];
const summed = () => !tap || (existsSync(tap) && /^# todo \d+\n# duration_ms [\d.]+$/m.test(readFileSync(tap, 'utf8')));

// spec, not TAP (node's default when piped), on stdout: it lists each failing test by name and file:line after the totals, so a
// cut log (`| tail`) still names it (the TAP above goes to its file only). A TAP run once lost the name of its one failure that way (2026-11-08).
const steps = files.length
  ? [[process.execPath, ['--test', '--test-reporter=spec', ...flags, ...files]]]
  : [[process.execPath, ['--test', '--test-reporter=spec', ...flags, 'tests/*.test.mjs', 'tests/qa-web/*.test.mjs', 'tests/qa-app/*.test.mjs', 'tests/dev-web/*.test.mjs', 'tests/dev-ops/*.test.mjs', 'tests/dev-backend/*.test.mjs', 'tests/dev-app/*.test.mjs', 'tests/po-pm/*.test.mjs', 'tests/ux-ui/*.test.mjs', 'tests/qa-backend/*.test.mjs', 'tests/qa-cli/*.test.mjs', 'tests/invest/*.test.mjs', 'tests/media/*.test.mjs', 'tests/mods/helpers/*.test.mjs']], [process.execPath, ['tests/mods/helpers/roots.mjs']]];
steps[0][1].splice(0, 2, ...node); // #613: the two literal flags above become node's reporter flags (spec, and TAP to its file)
// The opt-in orca-bridge plugin's tests, in the whole run's first step (#616).
if (!files.length) steps[0][1].push('tests/orca-bridge/*.test.mjs');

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
const stop = (sig, why) => {
  if (!stopped) process.stderr.write(`\nnpm test: ${why}, stopping the suite\n`);
  stopped ||= 128 + constants.signals[sig];
  if (!child) return;
  const { pid } = child;
  group(pid, sig);
  setTimeout(() => group(pid, 'SIGKILL'), 5000).unref();
};
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) process.on(sig, () => stop(sig, `${sig} received`));
// #488: a test file whose process never ended (a check it started was left running) once held two runs, and their
// heavy-check slots, for 40+ minutes. A run still going after the limit (a whole suite takes ~7 min) is stopped as on a
// SIGTERM, so it fails and frees its slot, and names the test files still running then (node --test's own process aside).
// ONSCOPE_TEST_RUN_LIMIT_S sets the limit in seconds. #909: the limit counts from the slot (this timer starts once
// takeSlot above returns), and is 60 min: a healthy suite on a Mac running both slots and a CI job outside them passed
// 30 min, so the stop is for a file that never ends, not for a slow machine.
const asked = process.env.ONSCOPE_TEST_RUN_LIMIT_S;
const fits = Number(asked) >= 1 && Number(asked) <= 2147483; // setTimeout fires at once past 2^31-1 ms
const limit = fits ? Number(asked) : 60 * 60;
if (asked !== undefined && !fits) process.stderr.write(`npm test: ONSCOPE_TEST_RUN_LIMIT_S=${JSON.stringify(asked)} ignored (not a number of seconds from 1 to 2147483); the run limit is ${limit} s\n`);
const running = () => {
  const ps = child && spawnSync('ps', ['-A', '-ww', '-o', 'pgid=,command='], { encoding: 'utf8' });
  if (!ps || ps.status !== 0) return `unknown (${ps ? ps.stderr.trim() || `ps exited ${ps.status}` : 'no step running'})`;
  const names = ps.stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter(([pgid, ...cmd]) => Number(pgid) === child.pid && !cmd.includes('--test'));
  const tests = [...new Set(names.flatMap(([, ...cmd]) => cmd.filter((a) => a.endsWith('.test.mjs'))))];
  return tests.join(', ') || 'none found (the step itself is stuck)';
};
setTimeout(() => stop('SIGTERM', `still running after the ${limit} s run limit; test files still running: ${running()}`), limit * 1000).unref();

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
  // #613: a node --test step that exited non-zero says so, and whether it got to its summary, so the last lines of a cut
  // log name the real failure.
  else if (status && args[0] === '--test') {
    const cut = summed() ? '' : ` before its summary${stopped ? '' : ' (stopped from outside?)'}`;
    process.stderr.write(`\nnpm test: node --test exited ${status}${cut}\n`);
  }
  if (code !== 0) break;
}
process.exit(finish(stopped || code));
