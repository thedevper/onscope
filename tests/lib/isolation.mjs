// The test isolation both entry points share: npm test (isolated.mjs) and any `node --import ./tests/lib/preload.mjs --test`
// run (npm run test:node, one file). It makes a throwaway HOME and CLAUDE_CONFIG_DIR, set up as if from a master session
// whose data folder is the throwaway one, drops the caller's ONSCOPE_* and, at the end, fails when any test wrote that data
// folder. So a test that reaches for the user's real onscope data instead of its own temp dir fails here, never in the
// user's files (2026-11-04: a run overwrote the real master settings with lines naming the repo copy).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Set in the isolated env; a process that already has it (a test file node --test spawns) is inside a run's isolation.
export const MARK = 'ONSCOPE_TEST_ISOLATED';

export function isolate() {
  const home = mkdtempSync(join(tmpdir(), 'onscope-suite-'));
  const config = join(home, 'config');
  const desk = join(home, 'desk');
  // Both data folders a test could reach: CLAUDE_CONFIG_DIR's and the default one under HOME.
  const sentinels = [join(config, 'onscope'), join(home, '.claude', 'onscope')].map((data) => {
    mkdirSync(data, { recursive: true });
    const text = JSON.stringify({ env: { ONSCOPE_MASTER: data, ONSCOPE_CWD: desk }, permissions: { allow: ['Bash(node /sentinel/worker.mjs:*)'] } });
    writeFileSync(join(data, 'master-settings.json'), text);
    return { data, text };
  });
  mkdirSync(desk);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ONSCOPE_')));
  Object.assign(env, { HOME: home, CLAUDE_CONFIG_DIR: config, ONSCOPE_MASTER: sentinels[0].data, ONSCOPE_CWD: desk, [MARK]: home });

  // Checks the sentinels, removes the throwaway HOME and returns the run's exit code (1 when a test wrote a data folder).
  function finish(code) {
    for (const { data, text } of sentinels) {
      const file = join(data, 'master-settings.json');
      const problems = existsSync(data) ? readdirSync(data, { recursive: true }).filter((f) => f !== 'master-settings.json').map((f) => `new ${f}`) : ['the folder was removed'];
      if (!existsSync(file) || readFileSync(file, 'utf8') !== text) problems.unshift('master-settings.json changed');
      if (problems.length) {
        process.stderr.write(`\nonscope test isolation: the suite wrote the onscope data folder it was given (${data}): ${problems.join('; ')}\nA test must give every script it runs its own temp HOME and CLAUDE_CONFIG_DIR.\n`);
        code = code || 1;
      }
    }
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
    return code;
  }
  return { env, finish };
}
