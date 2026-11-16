// Written by qa-web (`qa.mjs init`) as playwright.qa-web.config.mjs at the repo root, beside the repo's own config,
// so every relative path in that config (testDir, globalSetup, snapshotDir, webServer.cwd …) means what it meant.
// Safe to commit. It runs this repo's own Playwright setup as the regression suite, plus qa-web's UI checks
// (qa/qa-web-ui.spec.mjs) at a desktop and a mobile size, against the address qa-web picked: the pull request's
// preview deploy (QA_WEB_PREVIEW_URL) or the local dev server (QA_WEB_URL). Delete it and run init again to refresh it.
import { defineConfig, devices } from '@playwright/test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
/*BASE_IMPORT*/

const root = dirname(fileURLToPath(import.meta.url));
const out = resolve(root, '.qa-web');
const list = (v) => (v === undefined ? [] : [].concat(v));
const preview = process.env.QA_WEB_PREVIEW_URL;
// The repo's own server and address win over the requirements file's: tests must go where the started server listens.
const override = preview || (!base.webServer && process.env.QA_WEB_URL);
const repoURL = base.use?.baseURL ?? base.projects?.find((p) => p.use?.baseURL)?.use.baseURL ?? list(base.webServer)[0]?.url;
const baseURL = override || repoURL;
const UI = /qa-web-ui\.spec\.mjs$/;

// The repo's projects as the regression suite (or one desktop project), aimed at the same address as the UI checks.
const regression = (base.projects?.length ? base.projects : [{ name: 'regression', use: devices['Desktop Chrome'] }]).map((p) => ({
  ...p,
  testDir: resolve(root, p.testDir ?? base.testDir ?? /*E2E_DIR*/),
  testIgnore: [UI, ...list(p.testIgnore ?? base.testIgnore)],
  use: { ...p.use, ...(override && { baseURL: override }) },
}));
const ui = (name, device) => ({ name, testDir: resolve(root, 'qa'), testMatch: UI, use: { ...devices[device], baseURL } });

const server = preview ? [] : list(base.webServer);
if (!preview && !server.length && process.env.QA_WEB_START) {
  server.push({ command: process.env.QA_WEB_START, url: baseURL, reuseExistingServer: true, timeout: 180_000 });
}

export default defineConfig({
  ...base,
  testDir: root, // every project sets its own; this one only makes reported file paths relative to the repo root
  outputDir: resolve(out, 'test-results'),
  reporter: [['list'], ['json', { outputFile: resolve(out, 'results.json') }]],
  use: { ...base.use, baseURL, screenshot: 'only-on-failure' },
  projects: [...regression, ui('qa-web-desktop', 'Desktop Chrome'), ui('qa-web-mobile', 'Pixel 7')],
  webServer: server.length ? server : undefined,
});
