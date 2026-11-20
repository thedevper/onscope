// npm test: runs the whole suite (node tests, each role plugin's tests in tests/<plugin> (listed below), then the mod tests, each
// file against the one mod it tests: tests/mods/helpers/roots.mjs) under the
// isolation in isolation.mjs, the same one the --import preload gives npm run test:node and single-file runs.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolate } from './isolation.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const { env, finish } = isolate();

let code = 0;
// spec, not TAP (node's default when piped): it lists each failing test by name and file:line after the totals, so a
// cut log (`| tail`) still names it. A TAP run once lost the name of its one failure that way (2026-11-08).
for (const [cmd, args] of [[process.execPath, ['--test', '--test-reporter=spec', 'tests/*.test.mjs', 'tests/qa-web/*.test.mjs', 'tests/qa-app/*.test.mjs', 'tests/dev-web/*.test.mjs', 'tests/dev-ops/*.test.mjs', 'tests/dev-backend/*.test.mjs', 'tests/dev-app/*.test.mjs', 'tests/po-pm/*.test.mjs', 'tests/ux-ui/*.test.mjs', 'tests/qa-backend/*.test.mjs', 'tests/mods/helpers/*.test.mjs']], [process.execPath, ['tests/mods/helpers/roots.mjs']]]) {
  const r = spawnSync(cmd, args, { cwd: ROOT, env, stdio: 'inherit' });
  code = r.status ?? 1;
  if (r.error) process.stderr.write(`${cmd}: ${r.error.message}\n`);
  if (code !== 0) break;
}
process.exit(finish(code));
