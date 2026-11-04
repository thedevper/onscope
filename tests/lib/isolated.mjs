// npm test: runs the whole suite (node tests, then the mod tests) under the isolation in isolation.mjs, the same one the
// --import preload gives npm run test:node and single-file runs.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolate } from './isolation.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const { env, finish } = isolate();

let code = 0;
for (const [cmd, args] of [[process.execPath, ['--test', 'tests/*.test.mjs']], ['claude', ['plugin', 'test', '.']]]) {
  const r = spawnSync(cmd, args, { cwd: ROOT, env, stdio: 'inherit' });
  code = r.status ?? 1;
  if (r.error) process.stderr.write(`${cmd}: ${r.error.message}\n`);
  if (code !== 0) break;
}
process.exit(finish(code));
