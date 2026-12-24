// The dry run (dry-run-browser.mjs): qa-web against a small booking site with a real browser, one setting or fault a test.
// Its long walks are files of their own (dry-run-site, dry-run-pilot, dry-run-baselines), so that they run side by side (#1201).
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { flatten } from '../../../plugins/qa/web/scripts/lib/report.mjs';
import { endChild, tempDir } from '../../helpers.mjs';
import { HERE, PW, browsers, freePort, qa, sandbox, skip, why } from './dry-run-browser.mjs';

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
