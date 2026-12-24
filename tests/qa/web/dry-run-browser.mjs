// What the dry-run test files share: qa-web against the small booking site in fixtures/sample-app, with a real browser. It
// needs a Playwright on this machine (QA_WEB_TEST_PLAYWRIGHT names its `playwright` package folder; else a global
// @playwright/cli or playwright install is used) and its Chromium; without them `skip` says why. CI installs both in the
// part that holds a test file that imports this one (.github/workflows/test.yml).
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../../helpers.mjs';

export const HERE = dirname(fileURLToPath(import.meta.url));
const QA = join(HERE, '..', '..', '..', 'plugins', 'qa', 'web', 'scripts', 'qa.mjs');

function findPlaywright() {
  if (process.env.QA_WEB_TEST_PLAYWRIGHT) return process.env.QA_WEB_TEST_PLAYWRIGHT;
  let g = '';
  try { g = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
  return [join(g, '@playwright/cli/node_modules/playwright'), join(g, 'playwright'), join(g, '@playwright/test/node_modules/playwright')].find((p) => g && existsSync(join(p, 'cli.js')));
}
// The suite runs under a throwaway HOME; Playwright's browsers live under the real one.
export const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH || join(userInfo().homedir || homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
export const PW = findPlaywright();
// The exact Chromium build that Playwright launches, as its own installer reports it.
function browserMissing() {
  const r = spawnSync(process.execPath, [join(PW, 'cli.js'), 'install', '--dry-run', 'chromium-headless-shell'], { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers }, encoding: 'utf8' });
  const at = /Install location:\s*(\S+)/.exec(r.stdout ?? '')?.[1];
  return at && existsSync(at) ? false : `Playwright's Chromium is not installed (${at ?? 'unknown location'}): run \`npx playwright install chromium\``;
}
export const skip = !PW ? 'no Playwright found on this machine (set QA_WEB_TEST_PLAYWRIGHT)' : browserMissing();

export const freePort = () => new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// A copy of the sample app with node_modules/playwright linked to the machine's copy and @playwright/test as the thin
// re-export the real package is.
export function sandbox() {
  const dir = tempDir('onscope-qa-web-dry-');
  cpSync(join(HERE, 'fixtures', 'sample-app'), dir, { recursive: true });
  mkdirSync(join(dir, 'node_modules', '@playwright', 'test'), { recursive: true });
  symlinkSync(PW, join(dir, 'node_modules', 'playwright'), 'dir');
  const shim = join(dir, 'node_modules', '@playwright', 'test');
  writeFileSync(join(shim, 'package.json'), JSON.stringify({ name: '@playwright/test', version: JSON.parse(readFileSync(join(PW, 'package.json'), 'utf8')).version, main: 'index.js', bin: { playwright: 'cli.js' }, exports: { '.': { import: './index.mjs', default: './index.js' }, './package.json': './package.json' } }));
  writeFileSync(join(shim, 'index.js'), "module.exports = require('playwright/test');\n");
  writeFileSync(join(shim, 'index.mjs'), "export * from 'playwright/test';\nexport { default } from 'playwright/test';\n");
  writeFileSync(join(shim, 'cli.js'), "const { program } = require('playwright/lib/program');\nprogram.parse(process.argv);\n");
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

// The sample site as the pilot's was: pages behind a sign-in, one with an id and one that can break, the server's environment
// and the test command from the requirements, a mask, a hidden line and a fixed clock.
export function pilotSite() {
  const dir = sandbox();
  const config = join(dir, 'playwright.config.ts');
  writeFileSync(config, readFileSync(config, 'utf8').replace('retries: 0,', 'retries: 0,\n  workers: 1,'));
  writeFileSync(join(dir, 'qa', 'requirements.md'), [
    '---', 'qa-web: 1', 'pages: [/account, "/visit/{visit.id}", /broken]',
    'auth: qa/auth.setup.mjs', 'storage-state: qa/.auth/user.json', 'values: qa/values.json',
    'env: [QA_GREETING=Hello]', 'test: QA_TEST_CMD=yes node node_modules/@playwright/test/cli.js test',
    'mask: ["/account .now"]', 'hide: ["/account .now-line"]', 'clock: 2026-01-15T09:00:00Z', '---',
    '## R1 Account', '- AC1.1 A signed-in visitor sees their account.', '- AC1.2 Visits keep their count.',
  ].join('\n'));
  writeFileSync(join(dir, 'qa', 'values.json'), JSON.stringify({ visit: { id: 42 } }));
  writeFileSync(join(dir, 'qa', 'auth.setup.mjs'), [
    "import { test } from '@playwright/test';",
    "test('sign in', async ({ page }) => {",
    "  if (!process.env.QA_TEST_CMD) throw new Error('not run through the requirements test: command');",
    "  await page.goto('/login?u=sam');",
    "  await page.context().storageState({ path: 'qa/.auth/user.json' });",
    '});',
  ].join('\n'));
  return dir;
}

// DEBUG=pw:browser: Playwright logs how the browser process ended, and the line lands in the stderr of the test it ended
// under and in qa's own stderr (#492: a browser that ended mid-test under machine load read only as "Target page,
// context or browser has been closed" at the test's next call). A DEBUG the caller set is kept.
export const qa = (dir, env, ...args) => {
  const DEBUG = [process.env.DEBUG, 'pw:browser'].filter(Boolean).join(',');
  const r = spawnSync(process.execPath, [QA, ...args], { cwd: dir, env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers, CI: '1', DEBUG, ...env }, encoding: 'utf8', timeout: 240_000 });
  return { code: r.status, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};

// The message for a check on Playwright statuses: each test that did not pass, its own error first, then each abnormal
// browser exit (a signal or a non-zero code; a clean exitCode=0, signal=null close is not named): under the test when
// its last attempt logged it (flatten's stderr), else from the run's stderr (a browser that ended between tests).
const EXIT = /<process did exit: (?!exitCode=0, signal=null>)[^>]*>/g;
export function why(tests, runStderr) {
  let named = false;
  const lines = tests.filter((t) => t.status !== 'passed').map((t) => {
    const exits = t.stderr.match(EXIT) ?? [];
    named ||= exits.length > 0;
    return [`${t.project} › ${t.title}: ${t.status}`, `  ${t.error.split('\n').slice(0, 3).join('\n  ')}`,
      ...exits.map((x) => `  the browser process ended under this test: ${x}`)].join('\n');
  });
  const run = named ? [] : [...new Set(runStderr.match(EXIT) ?? [])].map((x) => `the run's stderr has a browser that ended outside any one test: ${x}`);
  return [...lines, ...run].join('\n') || 'every test passed';
}
