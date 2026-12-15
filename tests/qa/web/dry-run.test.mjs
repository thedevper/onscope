// The dry run: qa-web against the small booking site in fixtures/sample-app, with a real browser. It needs a Playwright
// on this machine (QA_WEB_TEST_PLAYWRIGHT names its `playwright` package folder; else a global @playwright/cli or
// playwright install is used) and its Chromium; without them the test is skipped and says why.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { flatten } from '../../../plugins/qa/web/scripts/lib/report.mjs';
import { endChild, tempDir } from '../../helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const QA = join(HERE, '..', '..', '..', 'plugins', 'qa', 'web', 'scripts', 'qa.mjs');

function findPlaywright() {
  if (process.env.QA_WEB_TEST_PLAYWRIGHT) return process.env.QA_WEB_TEST_PLAYWRIGHT;
  let g = '';
  try { g = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
  return [join(g, '@playwright/cli/node_modules/playwright'), join(g, 'playwright'), join(g, '@playwright/test/node_modules/playwright')].find((p) => g && existsSync(join(p, 'cli.js')));
}
// The suite runs under a throwaway HOME; Playwright's browsers live under the real one.
const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH || join(userInfo().homedir || homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
const PW = findPlaywright();
// The exact Chromium build that Playwright launches, as its own installer reports it.
function browserMissing() {
  const r = spawnSync(process.execPath, [join(PW, 'cli.js'), 'install', '--dry-run', 'chromium-headless-shell'], { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers }, encoding: 'utf8' });
  const at = /Install location:\s*(\S+)/.exec(r.stdout ?? '')?.[1];
  return at && existsSync(at) ? false : `Playwright's Chromium is not installed (${at ?? 'unknown location'}): run \`npx playwright install chromium\``;
}
const skip = !PW ? 'no Playwright found on this machine (set QA_WEB_TEST_PLAYWRIGHT)' : browserMissing();

const freePort = () => new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// A copy of the sample app with node_modules/playwright linked to the machine's copy and @playwright/test as the thin
// re-export the real package is.
function sandbox() {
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

// DEBUG=pw:browser: Playwright logs how the browser process ended, and the line lands in the stderr of the test it ended
// under and in qa's own stderr (#492: a browser that ended mid-test under machine load read only as "Target page,
// context or browser has been closed" at the test's next call). A DEBUG the caller set is kept.
const qa = (dir, env, ...args) => {
  const DEBUG = [process.env.DEBUG, 'pw:browser'].filter(Boolean).join(',');
  const r = spawnSync(process.execPath, [QA, ...args], { cwd: dir, env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers, CI: '1', DEBUG, ...env }, encoding: 'utf8', timeout: 240_000 });
  return { code: r.status, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};

// The message for a check on Playwright statuses: each test that did not pass, its own error first, then each abnormal
// browser exit (a signal or a non-zero code; a clean exitCode=0, signal=null close is not named): under the test when
// its last attempt logged it (flatten's stderr), else from the run's stderr (a browser that ended between tests).
const EXIT = /<process did exit: (?!exitCode=0, signal=null>)[^>]*>/g;
function why(tests, runStderr) {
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

// A browser that does not start is named by Playwright's own error, not by a line printed before it on stderr: a
// pw:browser debug line (DEBUG, as qa() sets it) or Node's banner for an uncaught error. No real browser: a stand-in
// @playwright/test whose launch logs a debug line, then fails.
test('a browser that does not start is named by its own error, not by a debug line printed before it', () => {
  const dir = tempDir('onscope-qa-web-preflight-');
  cpSync(join(HERE, 'fixtures', 'sample-app'), dir, { recursive: true });
  const pkg = join(dir, 'node_modules', '@playwright', 'test');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@playwright/test', type: 'module', version: '1.55.0', bin: { playwright: 'cli.js' }, exports: { '.': './index.mjs', './package.json': './package.json' } }));
  writeFileSync(join(pkg, 'index.mjs'), "export const chromium = { launch: async () => { process.stderr.write('2026-11-22T00:00:00.000Z pw:browser <launching> /x/chrome --headless\\n'); throw new Error('browserType.launch: Target page, context or browser has been closed\\nBrowser logs: libnss3.so: cannot open shared object file'); } };\n");
  writeFileSync(join(pkg, 'cli.js'), '');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const r = qa(dir, {}, 'run');
  assert.equal(r.code, 3, r.stderr);
  assert.equal(r.json.error, 'browserType.launch: Target page, context or browser has been closed', r.stdout);
});

// A browser that ends while the UI spec's settle() waits fails the test there, saying so, not at toHaveScreenshot's first
// call as "screencast.hideOverlays: Target page, context or browser has been closed" (#492's incident). The page keeps an
// aria-busy element, so settle() waits on it, and asks this test's server to SIGKILL the browser: the one whose profile
// sits in this run's own TMPDIR.
test('the UI spec: a browser that ends while the page settles fails there, named as a browser that ended', { skip, timeout: 120_000 }, async (t) => {
  const dir = sandbox();
  const tmp = tempDir('onscope-qa-web-closed-');
  mkdirSync(join(dir, 'closed'));
  cpSync(join(HERE, '..', '..', '..', 'plugins', 'qa', 'web', 'templates', 'qa-web-ui.spec.mjs'), join(dir, 'closed', 'qa-web-ui.spec.mjs'));
  const port = await freePort();
  writeFileSync(join(dir, 'closed.config.mjs'), `export default { testDir: 'closed', reporter: [['json', { outputFile: 'closed.json' }]], workers: 1, retries: 0, projects: [{ name: 'qa-web-desktop', use: { baseURL: 'http://127.0.0.1:${port}' } }] };\n`);
  const server = createHttpServer((q, r) => {
    if (q.url === '/kill') { spawnSync('pkill', ['-KILL', '-f', tmp]); r.end(); return; }
    r.setHeader('content-type', 'text/html');
    r.end(`<html lang="en"><body><div aria-busy="true">loading</div><script>addEventListener('load', () => setTimeout(() => fetch('/kill'), 300))</script></body></html>`);
  });
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  const run = spawn(process.execPath, [join(PW, 'cli.js'), 'test', '-c', 'closed.config.mjs', '--grep', 'screenshot'], { cwd: dir, env: { ...process.env, TMPDIR: tmp, PLAYWRIGHT_BROWSERS_PATH: browsers, QA_WEB_PAGES: '["/"]', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  run.stdout.on('data', (d) => (out += d));
  run.stderr.on('data', (d) => (out += d));
  try {
    await once(run, 'close', { signal: t.signal }); // the test's timeout ends the wait, and the finally the run
  } finally {
    await endChild(run);
    server.close();
  }
  const results = join(dir, 'closed.json');
  assert.ok(existsSync(results), `Playwright wrote no results (exit ${run.exitCode}):\n${out}`);
  const [r] = flatten(JSON.parse(readFileSync(results, 'utf8')));
  assert.equal(r.status, 'failed', out);
  assert.match(r.error, /^Error: the browser ended \(disconnected\) while http:\/\/127\.0\.0\.1:\d+\/ was settling, before any check ran: a browser that ended mid-check, not a fault of the site \(/, r.error);
  assert.doesNotMatch(r.error, /hideOverlays/);
});

test('dry run: the whole site, both screen sizes, a known bug, a planted accessibility fault, then the PR comment', { skip, timeout: 600_000 }, async () => {
  const dir = sandbox();
  const env = { PORT: String(await freePort()) };
  // First run: the repo's own suite runs as regression; the screenshots have no baseline yet.
  const first = qa(dir, env, 'run');
  assert.equal(first.code, 0, first.stderr);
  assert.equal(first.json.run.kind, 'local');
  assert.equal(first.json.run.url, null, 'no url in the requirements: the repo config\'s own baseURL and webServer are used');
  const r1 = JSON.parse(readFileSync(join(dir, '.qa-web', 'results.json'), 'utf8'));
  assert.ok(r1.suites.length, 'Playwright wrote its JSON results');
  assert.equal(first.json.summary.baseline, 4, 'two pages at two sizes: four first screenshots');
  assert.ok(existsSync(join(dir, 'qa', 'qa-web-ui.spec.mjs-snapshots')), 'the baselines sit beside the UI spec, to be committed');
  // The suite replayed AC1.1 and AC1.2 (passing tests name them); only BUG-1's test names AC1.3, and a bug test is no
  // replay, so AC1.3 is checked by hand with AC2.1, which no test names.
  assert.deepEqual(first.json.replayed, { passed: ['AC1.1', 'AC1.2'], failing: [], none: ['AC1.3', 'AC2.1'] });
  // A kept check in the repo's suite is checked alone in the main run, where it passes.
  const kept = qa(dir, env, 'bug-test', 'e2e/booking.spec.ts');
  assert.equal(kept.code, 0, kept.stderr);
  assert.deepEqual(kept.json.tests.map((t) => [t.title.slice(0, 5), t.status]), [['AC1.1', 'passed'], ['AC1.2', 'passed'], ['BUG-1', 'failed']]);

  // Second run compares against them; nothing on the site changed, so the screenshots pass.
  const second = qa(dir, env, 'run');
  assert.equal(second.code, 0, second.stderr);
  const report = qa(dir, env, 'report', '--pr', '7');
  assert.equal(report.code, 0, report.stderr);
  const body = report.json.body;
  assert.match(body, /^## qa-web: ❌ 1 open bug, 3 failing checks \(this comment does not block the merge\)$/m, 'BUG-1 and its own failing test are counted apart');
  assert.match(body, /\| Regression e2e \| 2 pass, 1 fail \|/);
  assert.match(body, /\| UI: screenshots vs last good \| 4 pass \|/);
  assert.match(body, /\| UI: accessibility \| 2 pass, 2 fail \|/, 'the home page logo has no alt, at both sizes');
  assert.match(body, /\| UI: fits the screen \| 4 pass \|/);
  assert.match(body, /image without alt/);
  assert.match(body, /BUG-1 \(high\)\*\* A booking with no phone number is confirmed · breaks AC1\.3/);
  assert.match(body, /BUG-1 AC1\.3 a booking with no phone is refused/);
  assert.match(body, /### Acceptance criteria with no test yet\n\n- AC2\.1 The home page links to \/book\./);
  assert.doesNotMatch(body, /AC1\.4/, 'a struck criterion is not asked for');
  assert.match(body, /\| Exploratory QA \| not run \|/);
  assert.ok(report.json.attach.length >= 1, 'the failing checks carry their screenshots');
  for (const f of report.json.attach) assert.ok(existsSync(join(dir, f)), `${f} exists to attach`);
  assert.equal(readFileSync(join(dir, '.qa-web', 'comment.md'), 'utf8'), body);
  assert.match(readFileSync(join(dir, '.gitignore'), 'utf8'), /^\.qa-web\/$/m);

  // A visible change to the home page, with a strip wider than any screen: its screenshots and its fit fail at both
  // sizes, with the difference picture attached.
  const server = join(dir, 'server.mjs');
  writeFileSync(server, readFileSync(server, 'utf8').replace('<h1>Book a visit</h1>', '<h1 style="color:#c00">Book a visit today</h1><div style="width:3000px;height:4px"></div>'));
  assert.equal(qa(dir, env, 'run').code, 0);
  const third = qa(dir, env, 'report');
  assert.match(third.json.body, /\| UI: screenshots vs last good \| 2 pass, 2 fail \|/);
  assert.match(third.json.body, /\| UI: fits the screen \| 2 pass, 2 fail \|/);
  assert.match(third.json.body, /scrolls sideways by \d+px/);
  assert.match(third.json.body, /\*\*screenshot \/\*\* \(qa-web-desktop\)/);
  assert.ok(third.json.attach.some((f) => /home-[0-9a-f]{6}-diff\.png$/.test(f)), `a diff picture is attached: ${third.json.attach}`);

  // The owner says the change was intended: --accept-ui rewrites qa-web's baselines only; the repo's suite is not run.
  const accept = qa(dir, env, 'run', '--accept-ui');
  assert.equal(accept.code, 0, accept.stderr);
  const accepted = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'results.json'), 'utf8')));
  assert.ok(accepted.length && accepted.every((t) => /^qa-web-/.test(t.project)), 'only qa-web projects ran');
  assert.equal(qa(dir, env, 'run').code, 0);
  assert.match(qa(dir, env, 'report').json.body, /\| UI: screenshots vs last good \| 4 pass \|/);
});

// #296: with bug-tests: expected-fail, a criterion whose only test is marked test.fail() (not built yet) is a known
// bug, never replayed as passed nor counted as a pass in the comment.
test('dry run: an expected-to-fail test leaves its criterion failing, as a known bug', { skip, timeout: 300_000 }, async () => {
  const dir = sandbox();
  const env = { PORT: String(await freePort()) };
  const req = join(dir, 'qa', 'requirements.md');
  writeFileSync(req, readFileSync(req, 'utf8').replace('qa-web: 1\n', 'qa-web: 1\nbug-tests: expected-fail\n') + '- AC2.2 The home page shows a banner.\n');
  writeFileSync(join(dir, 'e2e', 'banner.spec.ts'), [
    "import { expect, test } from '@playwright/test';",
    "test('AC2.2 the home page shows a banner', async ({ page }) => {",
    "  test.fail(true, 'not built yet');",
    "  await page.goto('/');",
    "  await test.step('check', async () => { await expect(page.getByText('banner')).toBeVisible({ timeout: 1000 }); });",
    '});',
  ].join('\n'));
  const r = qa(dir, env, 'run');
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.replayed, { passed: ['AC1.1', 'AC1.2'], failing: ['AC2.2'], none: ['AC1.3', 'AC2.1'] });
  assert.equal(r.json.summary['known-bug'], 1);
  // Checked alone, it still says where it failed: at its check, for the reported reason.
  const alone = qa(dir, env, 'bug-test', 'e2e/banner.spec.ts');
  assert.deepEqual(alone.json.tests.map((t) => [t.status, t.failedAt]), [['known-bug', 'check']], alone.stderr);
  const body = qa(dir, env, 'report').json.body;
  assert.match(body, /\| Regression e2e \| 2 pass, 1 fail, 1 known bug \(expected to fail\) \|/);
  assert.match(body, /### Known bugs \(expected to fail\)\n\n[^#]*- \*\*AC2\.2 the home page shows a banner\*\* \(\S+\) `e2e\/banner\.spec\.ts`: AC2\.2 fails/);
});

// #930: in a package with no "type": "module", Playwright loads playwright.config.ts as CommonJS, so its import from the
// generated .mjs config is { default: config }. The repo's testMatch must still hold: a vitest file outside e2e/ that
// throws on load would else be picked up by the default match, and the repo's own tests not run.
test('dry run: a CommonJS package gets its own config: its testDir and testMatch, never a vitest file', { skip, timeout: 300_000 }, async () => {
  const dir = sandbox();
  const env = { PORT: String(await freePort()) };
  const pkg = join(dir, 'package.json');
  const { type, ...cjs } = JSON.parse(readFileSync(pkg, 'utf8'));
  assert.equal(type, 'module');
  writeFileSync(pkg, JSON.stringify(cjs));
  const config = join(dir, 'playwright.config.ts');
  writeFileSync(config, readFileSync(config, 'utf8').replace("testDir: 'e2e',", "testDir: 'e2e',\n  testMatch: '**/*.spec.ts',"));
  writeFileSync(join(dir, 'unit.test.ts'), "throw new Error('a vitest file, never a Playwright test');\n");
  const r = qa(dir, env, 'run');
  assert.equal(r.code, 0, r.stderr);
  const tests = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'results.json'), 'utf8')));
  assert.deepEqual(tests.filter((t) => /unit\.test/.test(t.file ?? '')), [], 'the vitest file is not run');
  assert.doesNotMatch(r.stderr, /a vitest file, never a Playwright test/);
  assert.deepEqual(r.json.replayed, { passed: ['AC1.1', 'AC1.2'], failing: [], none: ['AC1.3', 'AC2.1'] }, 'the repo\'s e2e tests ran');
});

// #931: `ui: off` turns qa-web's UI layer off, for a repo whose pages reach a service only its own suite mocks. The
// repo's suite still runs; no UI check opens a page, and no screenshot baseline is written.
test('dry run: ui: off turns the UI checks off, each layer saying why; the repo suite still runs', { skip, timeout: 300_000 }, async () => {
  const dir = sandbox();
  const env = { PORT: String(await freePort()) };
  const req = join(dir, 'qa', 'requirements.md');
  writeFileSync(req, readFileSync(req, 'utf8').replace(/^pages: .*$/m, 'ui: off'));
  // Provisional baselines from a run before ui: off are not reported while it is off: --rebaseline is refused then.
  mkdirSync(join(dir, '.qa-web'), { recursive: true });
  writeFileSync(join(dir, '.qa-web', 'provisional.json'), JSON.stringify({ date: '2026-12-01', failing: 1, serverErrors: 0 }));
  const r = qa(dir, env, 'run');
  assert.equal(r.code, 0, r.stderr);
  const tests = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'results.json'), 'utf8')));
  assert.deepEqual(tests.filter((t) => /^qa-web-/.test(t.project)).map((t) => t.title), [], 'no UI check ran');
  assert.equal(r.json.summary.baseline, 0);
  assert.ok(!existsSync(join(dir, 'qa', 'qa-web-ui.spec.mjs-snapshots')), 'no baseline written');
  assert.deepEqual(r.json.replayed, { passed: ['AC1.1', 'AC1.2'], failing: [], none: ['AC1.3', 'AC2.1'] });
  const body = qa(dir, env, 'report').json.body;
  assert.match(body, /\| Regression e2e \| 2 pass, 1 fail \|/);
  for (const row of ['UI: screenshots vs last good', 'UI: accessibility', 'Performance \\(Lighthouse\\)']) assert.match(body, new RegExp(`\\| ${row} \\| not run: ui: off in the requirements`), row);
  assert.doesNotMatch(body, /provisional/);
  for (const flag of ['--accept-ui', '--rebaseline']) assert.match(qa(dir, env, 'run', flag).json.message, /ui: off in the requirements: there are no UI checks/, flag);
});

// The pilot's faults, end to end: signed-in pages, the server's environment through `env:` and the repo's own test
// command, a page with an id, a mask, a hidden moving line and a fixed clock, a server error that makes the baselines provisional and a
// --rebaseline that clears them, bug tests in a run of their own, and one that depends on another's data.
test('dry run: sign-in, environment, page values, masks, hide and clock, provisional baselines, bug tests apart', { skip, timeout: 600_000 }, async () => {
  const dir = sandbox();
  const env = { PORT: String(await freePort()) };
  const today = new Date().toLocaleDateString('sv-SE');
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
  const bug = (n, slug, body) => {
    writeFileSync(join(dir, 'qa', 'bugs', `BUG-${n}-${slug}.qa.mjs`), `import { expect, test } from '@playwright/test';\n${body}\n`);
    writeFileSync(join(dir, 'qa', 'bugs', `BUG-${n}-${slug}.md`), ['---', 'qa-web-bug: 1', `id: BUG-${n}`, `title: ${slug}`, 'severity: low', 'status: open', 'criteria: [AC1.2]',
      `found: ${today}`, `test: qa/bugs/BUG-${n}-${slug}.qa.mjs`, '---', '## Steps', '1. a', '## Expected', 'e', '## Actual', 'a'].join('\n'));
  };
  // BUG-2 changes the shared count; BUG-3 needs it untouched before its check, so it fails early in the full bug run
  // (one worker, file order) and at its check alone.
  bug(2, 'bump', "test('BUG-2 AC1.2 a bump is not counted', async ({ request }) => {\n  await request.get('/bump');\n  await test.step('check', async () => expect(await (await request.get('/count')).text()).toBe('0'));\n});");
  bug(3, 'fresh', "test('BUG-3 AC1.2 a fresh count', async ({ request }) => {\n  expect(await (await request.get('/count')).text(), 'needs an untouched count').toBe('0');\n  await test.step('check', async () => expect('no').toBe('yes'));\n});");

  // First run with a server fault: the broken page's checks fail on a 5xx and the baselines written are provisional.
  const first = qa(dir, { ...env, BROKEN: '1' }, 'run');
  assert.equal(first.code, 0, first.stderr);
  const main = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'results.json'), 'utf8')));
  const of = (re) => main.filter((t) => re.test(t.title) && /^qa-web-/.test(t.project));
  assert.ok(main.some((t) => t.title === 'sign in' && t.status === 'passed'), `the sign-in ran through the test: command\n${why(main.filter((t) => t.title === 'sign in'), first.stderr)}`);
  const account = of(/ \/account$/);
  assert.deepEqual(account.map((t) => t.status).sort(), ['baseline', 'baseline', 'passed', 'passed', 'passed', 'passed', 'passed', 'passed'], `signed in, with the env: greeting\n${why(account, first.stderr)}`);
  assert.equal(of(/^screenshot \/visit\/\{visit\.id\}$/).length, 2);
  assert.ok(of(/\/visit\//).every((t) => t.status !== 'failed'), `the page value filled in /visit/42\n${why(of(/\/visit\//), first.stderr)}`);
  assert.ok(of(/ \/broken$/).every((t) => t.status === 'failed' && /server answered 5xx on \/broken/.test(t.error)));
  assert.equal(first.json.run.serverErrors, 8);
  assert.equal(first.json.run.provisional.serverErrors, 8);
  assert.match(first.json.run.server.servers[0].command, /node server\.mjs/);

  // The bug tests ran apart, after; BUG-3 failed before its check there and at its check alone.
  const bugRun = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'bugs.json'), 'utf8')));
  assert.deepEqual(bugRun.filter((t) => t.layer === 'bugs').map((t) => [t.title.slice(0, 5), t.failedAt]), [['BUG-2', 'check'], ['BUG-3', 'before-check']]);
  assert.ok(!main.some((t) => t.project === 'qa-web-bugs'), 'no bug test in the main run');
  assert.deepEqual(first.json.run.odd.map((o) => [o.id, o.alone]), [['BUG-3', 'fails at its check']]);
  const serverNote = readFileSync(join(dir, '.qa-web', 'server.json'), 'utf8');
  writeFileSync(join(dir, '.qa-web', 'server.json'), '{"mark":1}');
  const alone = qa(dir, env, 'bug-test', 'qa/bugs/BUG-3-fresh.qa.mjs');
  assert.equal(alone.code, 0, alone.stderr);
  assert.deepEqual(alone.json.tests.map((t) => [t.status, t.failedAt]), [['failed', 'check']]);
  assert.equal(readFileSync(join(dir, '.qa-web', 'server.json'), 'utf8'), '{"mark":1}', "a bug-test call writes its own server note, not the run's");
  assert.deepEqual(readdirSync(join(dir, '.qa-web')).filter((f) => f.startsWith('bug-test-')), [], 'it leaves no files behind');
  // Named by a full path through a link to the repo (as /var is to /private/var on macOS), it is still a bug test.
  const link = join(tempDir('onscope-qa-web-link-'), 'repo');
  symlinkSync(dir, link, 'dir');
  const byPath = qa(dir, env, 'bug-test', join(link, 'qa', 'bugs', 'BUG-3-fresh.qa.mjs'));
  assert.deepEqual(byPath.json.tests?.map((t) => [t.status, t.failedAt]), [['failed', 'check']], byPath.stderr);
  writeFileSync(join(dir, '.qa-web', 'server.json'), serverNote);

  const report = qa(dir, env, 'report').json.body;
  assert.match(report, /Ran against the local server at http:\/\/127\.0\.0\.1:\d+ \(`node server\.mjs`\)/);
  assert.match(report, /8 checks failed on a server error/);
  assert.match(report, /baselines written on .* are provisional/);
  assert.match(report, /BUG-3's test .* fails before its check: .*needs an untouched count.* in the full bug run and fails at its check alone/);
  assert.match(report, /\| Bug tests \(fail until fixed\) \| 2 fail \|/);
  assert.match(report, new RegExp(`Screenshot baselines are per OS: this run compared ${process.platform}'s`));

  // The fault fixed: --rebaseline rewrites the baselines and they stop being provisional; the next run compares
  // clean, with the changing number masked, the moving line hidden (#557) and the browser's date fixed.
  const re = qa(dir, env, 'run', '--rebaseline');
  assert.equal(re.code, 0, re.stderr);
  assert.equal(re.json.run.provisional, null);
  const third = qa(dir, env, 'run');
  assert.equal(third.code, 0, third.stderr);
  const shots = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'results.json'), 'utf8'))).filter((t) => t.layer === 'screenshot');
  assert.deepEqual(shots.map((t) => t.status), Array(6).fill('passed'), why(shots, third.stderr));

  // A browser that is not there fails before any test, in one message.
  const none = qa(dir, { ...env, PLAYWRIGHT_BROWSERS_PATH: tempDir('onscope-qa-web-nobrowser-') }, 'run');
  assert.equal(none.code, 3);
  assert.match(none.json.message, /browser is not installed for the version this repo uses\. Installing it is a setup step/);
  assert.ok(!existsSync(join(dir, '.qa-web', 'results.json')) || none.stderr.length < 2000, 'no full run before saying so');
});

test('dry run: a preview address replaces the local server, which is then never started', { skip, timeout: 300_000 }, async () => {
  const dir = sandbox();
  const port = await freePort();
  const child = spawn(process.execPath, ['server.mjs'], { cwd: dir, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  try {
    await new Promise((ok) => setTimeout(ok, 500));
    // The repo's webServer would fail on this port (it is taken and reuseExistingServer is false), so a pass shows the
    // preview run skipped it.
    const r = qa(dir, { PORT: String(port) }, 'run', '--preview', `http://127.0.0.1:${port}`);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.json.run.kind, 'preview');
    assert.equal(r.json.summary.passed + r.json.summary.baseline + r.json.summary.failed, 19);
    assert.doesNotMatch(r.stderr, /is already used/);
  } finally {
    child.kill();
  }
});

// #871: under load, Playwright's trace save at a context close failed ("file data stream has unexpected number of
// bytes") and threw from the test's own page.close(), so a bug test that passes was reported failing. Here the bug
// test makes that save throw on purpose, the way Playwright's runner calls it (tracing.stopChunk inside close).
// #880: its path holds ( ), which Playwright reads as a regular expression unless qa.mjs escapes it.
test('dry run: a trace that cannot be saved never fails a bug test; the run names the trace lost', { skip, timeout: 300_000 }, async () => {
  const dir = sandbox();
  const env = { PORT: String(await freePort()) };
  const today = new Date().toLocaleDateString('sv-SE');
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-7-lost(1).qa.mjs'), [
    "import { expect, test } from '@playwright/test';",
    "test('BUG-7 AC1.2 a count after a second page', async ({ browser, request }) => {",
    '  const a = await browser.newPage();',
    "  await a.goto('/');",
    '  a.context().tracing.stopChunk = async () => { throw new Error(\'file data stream has unexpected number of bytes\'); };',
    '  await a.close();',
    "  await test.step('check', async () => expect(await (await request.get('/count')).text()).toBe('0'));",
    '});',
  ].join('\n'));
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-7-lost.md'), ['---', 'qa-web-bug: 1', 'id: BUG-7', 'title: lost', 'severity: low', 'status: open', 'criteria: [AC1.2]',
    `found: ${today}`, 'test: qa/bugs/BUG-7-lost(1).qa.mjs', '---', '## Steps', '1. a', '## Expected', 'e', '## Actual', 'a'].join('\n'));
  const r = qa(dir, env, 'run');
  assert.equal(r.code, 0, r.stderr);
  const bug = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'bugs.json'), 'utf8'))).find((t) => t.title.startsWith('BUG-7'));
  assert.equal(bug.status, 'failed', 'the recorded run itself failed at the trace save');
  assert.match(bug.error, /file data stream has unexpected number of bytes/);
  assert.deepEqual(r.json.run.traceLost.map((t) => [t.title.slice(0, 5), t.status]), [['BUG-7', 'passed']], why([bug], r.stderr));
  assert.ok(!(r.json.traces ?? []).some((t) => t.title.startsWith('BUG-7')), 'no trace to read for it');
  const report = qa(dir, env, 'report').json.body;
  assert.match(report, /BUG-7 AC1\.2 a count after a second page.* Playwright could not save its trace .* run again with no trace after the other bug tests, it passes\./);
});

// #1131: a webServer that exits at once ran no test, and the run still said ok:true with 0 passed, 0 failed and exit 0.
// qa SKILL rule 4: a product that does not start is "not run", never a pass.
test('dry run: a webServer that exits at once is "not run": ok false, a non-zero exit, its last output in the summary (#1131)', { skip, timeout: 300_000 }, () => {
  const dir = sandbox();
  writeFileSync(join(dir, 'dies.mjs'), "console.log('boot line 1'); console.error('Error: cannot bind port 4173'); process.exit(1);\n");
  writeFileSync(join(dir, 'playwright.config.ts'), readFileSync(join(dir, 'playwright.config.ts'), 'utf8').replace('node server.mjs', 'node dies.mjs'));
  const r = qa(dir, {}, 'run');
  assert.notEqual(r.code, 0, `${r.stdout}\n${r.stderr}`);
  assert.equal(r.json.ok, false, JSON.stringify(r.json));
  assert.equal(r.json.ran, false);
  assert.match(r.json.summary, /^not run: .*server did not start/, r.json.summary);
  assert.match(r.json.summary, /cannot bind port 4173/, 'the last output lines of the server');
});
