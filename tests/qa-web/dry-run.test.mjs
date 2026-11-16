// The dry run: qa-web against the small booking site in fixtures/sample-app, with a real browser. It needs a Playwright
// on this machine (QA_WEB_TEST_PLAYWRIGHT names its `playwright` package folder; else a global @playwright/cli or
// playwright install is used) and its Chromium; without them the test is skipped and says why.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { flatten } from '../../plugins/qa-web/scripts/lib/report.mjs';
import { tempDir } from '../helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const QA = join(HERE, '..', '..', 'plugins', 'qa-web', 'scripts', 'qa.mjs');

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

const qa = (dir, env, ...args) => {
  const r = spawnSync(process.execPath, [QA, ...args], { cwd: dir, env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers, CI: '1', ...env }, encoding: 'utf8', timeout: 240_000 });
  return { code: r.status, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};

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
    assert.equal(r.json.summary.passed + r.json.summary.baseline + r.json.summary.failed, 15);
    assert.doesNotMatch(r.stderr, /is already used/);
  } finally {
    child.kill();
  }
});
