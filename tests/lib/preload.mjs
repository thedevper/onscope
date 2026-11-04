// `node --import ./tests/lib/preload.mjs --test [files]` (npm run test:node, or one file): the runner process moves itself
// into a throwaway HOME and CLAUDE_CONFIG_DIR before any test loads, so every test file it spawns inherits them, and fails
// the run at exit when a test wrote the onscope data folder. A process already inside a run's isolation (a test file the
// runner spawned, or the runner under npm test) changes nothing.
import { isolate, MARK } from './isolation.mjs';

// Only a MARK that names the HOME in use counts: a stray one left in a shell must not switch the isolation off.
if (!process.env[MARK] || process.env[MARK] !== process.env.HOME) {
  const { env, finish } = isolate();
  for (const k of Object.keys(process.env)) if (k.startsWith('ONSCOPE_')) delete process.env[k];
  Object.assign(process.env, env);
  process.on('exit', (code) => {
    process.exitCode = finish(code);
  });
}
