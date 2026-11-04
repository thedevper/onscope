// npm test: runs the whole suite (node tests, then the mod tests) under a throwaway HOME and CLAUDE_CONFIG_DIR,
// as if from a master session whose data folder is the throwaway one, and fails when any test wrote that data
// folder. So a test that reaches for the user's real onscope data instead of its own temp dir fails here, never
// in the user's files (2026-11-04: a run overwrote the real master settings with lines naming the repo copy).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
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
Object.assign(env, { HOME: home, CLAUDE_CONFIG_DIR: config, ONSCOPE_MASTER: sentinels[0].data, ONSCOPE_CWD: desk });

let code = 0;
for (const [cmd, args] of [[process.execPath, ['--test', 'tests/*.test.mjs']], ['claude', ['plugin', 'test', '.']]]) {
  const r = spawnSync(cmd, args, { cwd: ROOT, env, stdio: 'inherit' });
  code = r.status ?? 1;
  if (r.error) process.stderr.write(`${cmd}: ${r.error.message}\n`);
  if (code !== 0) break;
}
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
process.exit(code);
