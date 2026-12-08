// qa-web config 4. Written by qa-web (`qa.mjs init`) as playwright.qa-web.config.mjs at the repo root, beside the
// repo's own config, so every relative path in that config (testDir, globalSetup, snapshotDir, webServer.cwd …) means
// what it meant. Importing a playwright.config.ts from this .mjs file works because Playwright's own loader compiles
// TypeScript; load this file only through Playwright. In a package with no "type": "module" that loader compiles the
// repo's config as CommonJS and the import is { default: config }, so the config object is unwrapped (#930). Safe to
// commit; do not edit it by hand: sign-in, environment, masks and the clock come from the requirements front matter
// (formats.md), and qa.mjs refuses a config older than the one it writes. Delete it and run init again to refresh it.
//
// qa.mjs runs it in two separate Playwright runs, so a failure in one never skips the other and the bug tests' writes
// never reach the repo's suite or the screenshots:
//   main: the repo's own projects as the regression suite, plus qa-web's UI checks (qa/qa-web-ui.spec.mjs) at a
//         desktop and a mobile size, signed in when the requirements name an auth setup (the UI projects depend on it),
//         unless the requirements set ui: off;
//   bugs: the regression tests of the bugs qa-web found (qa-web-bugs), after the main run.
// Both aim at the address qa-web picked: the pull request's preview deploy (QA_WEB_PREVIEW_URL) or the local server.
import { defineConfig, devices } from '@playwright/test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
/*BASE_IMPORT*/

const root = dirname(fileURLToPath(import.meta.url));
const at = (p) => resolve(root, p);
const qa = JSON.parse(process.env.QA_WEB_SETTINGS || '{}');
const out = at('.qa-web');
const list = (v) => (v === undefined ? [] : [].concat(v));
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const preview = process.env.QA_WEB_PREVIEW_URL;
// The repo's own server and address win over the requirements file's: tests must go where the started server listens.
const override = preview || (!base.webServer && process.env.QA_WEB_URL);
const repoURL = base.use?.baseURL ?? base.projects?.find((p) => p.use?.baseURL)?.use.baseURL ?? list(base.webServer)[0]?.url;
const baseURL = override || repoURL;
const UI = /qa-web-ui\.spec\.mjs$/;
const BUGS_DIR = new RegExp(`^${escape(at('qa/bugs'))}[/\\\\]`);
const TAG = /@qa-bug\b/;
// A sign-in setup file named by `auth:` (not a repo project) runs only as qa-web-auth, never again in another project
// racing on the signed-in state it writes.
const authFile = qa.auth && !list(base.projects).some((p) => p.name === qa.auth) ? [new RegExp(`^${escape(at(qa.auth))}$`)] : [];

// The repo's projects as the regression suite (or one desktop project), aimed at the same address as the UI checks.
// Bug tests never run here: qa/bugs/ is ignored, and tagged ones are left out by their tag.
const regression = (base.projects?.length ? base.projects : [{ name: 'regression', use: devices['Desktop Chrome'] }]).map((p) => ({
  ...p,
  testDir: at(p.testDir ?? base.testDir ?? /*E2E_DIR*/),
  testIgnore: [UI, BUGS_DIR, ...authFile, ...list(p.testIgnore ?? base.testIgnore)],
  ...(qa.bugTests === 'tagged' && { grepInvert: [TAG, ...list(p.grepInvert ?? base.grepInvert)] }),
  use: { ...p.use, ...(override && { baseURL: override }) },
}));

// Sign-in: a project of the repo's config named by `auth:`, else the setup file it names, run as qa-web-auth.
const repoAuth = qa.auth && regression.find((p) => p.name === qa.auth);
if (qa.auth && !repoAuth && !existsSync(at(qa.auth))) throw new Error(`qa-web: auth "${qa.auth}" in the requirements is neither a project of the repo's Playwright config nor a file`);
const auth = qa.auth && !repoAuth
  ? [{ name: 'qa-web-auth', testDir: at(dirname(qa.auth)), testMatch: new RegExp(`(^|[/\\\\])${escape(basename(qa.auth))}$`), use: { ...devices['Desktop Chrome'], baseURL } }]
  : [];
const dependencies = qa.auth ? [repoAuth ? repoAuth.name : 'qa-web-auth'] : [];
const signedInUse = qa.storageState ? { storageState: at(qa.storageState) } : {};
// qa-web's own projects keep a failed test's trace even when the repo records one only on a retry, which a local run
// with no retries never makes.
const OWN_TRACE = 'retain-on-failure';
const ui = (name, device) => ({ name, testDir: at('qa'), testMatch: UI, dependencies, use: { ...devices[device], baseURL, ...signedInUse, trace: OWN_TRACE } });

// The repo's sign-in project with the projects it needs (setup, teardown), for the bug run.
const withNeeds = (p, seen = new Map()) => {
  if (!p || seen.has(p.name)) return seen;
  seen.set(p.name, p);
  for (const n of [...list(p.dependencies), ...list(p.teardown)]) withNeeds(regression.find((x) => x.name === n), seen);
  return seen;
};

const signIn = repoAuth ? withNeeds(repoAuth) : new Map();

// The bugs qa-web found, with the settings (locale, time zone) of the repo's first project that is not the sign-in
// or a project it needs, and the same sign-in.
const own = qa.bugTests !== 'tagged';
const first = regression.find((p) => !signIn.has(p.name)) ?? regression[0];
const bugs = { name: 'qa-web-bugs', dependencies, testDir: own ? at('qa/bugs') : first.testDir, ...(own ? { testMatch: /\.qa\.[cm]?[jt]sx?$/, testIgnore: authFile } : { grep: TAG, testIgnore: first.testIgnore, ...(first.testMatch && { testMatch: first.testMatch }) }), use: { ...first.use, baseURL, ...signedInUse, trace: OWN_TRACE } };

const server = preview ? [] : list(base.webServer);
if (!preview && !server.length && process.env.QA_WEB_START) {
  server.push({ command: process.env.QA_WEB_START, url: baseURL, reuseExistingServer: true, timeout: 180_000 });
}
// What will answer, for the report: the command that starts the server, or the preview. Written once, by the runner
// (Playwright loads this file again in each worker).
if (qa.serverFile && !process.env.TEST_WORKER_INDEX) {
  mkdirSync(dirname(qa.serverFile), { recursive: true });
  writeFileSync(qa.serverFile, JSON.stringify({ baseURL, preview: preview || null, servers: server.map((s) => ({ command: s.command, url: s.url ?? null, reuse: !!s.reuseExistingServer })) }));
}

export default defineConfig({
  ...base,
  testDir: root, // every project sets its own; this one only makes reported file paths relative to the repo root
  outputDir: qa.output ?? resolve(out, 'test-results'),
  reporter: [['list'], ['json', { outputFile: qa.results ?? resolve(out, 'results.json') }]],
  // A failed test keeps its trace (every step, the page before and after it, its network and console) to read with
  // `npx playwright show-trace`; the repo's own trace setting wins for its own suite.
  use: { ...base.use, baseURL, screenshot: 'only-on-failure', trace: base.use?.trace ?? 'retain-on-failure' },
  projects: qa.phase === 'bugs'
    ? [...(repoAuth ? signIn.values() : auth), bugs]
    // ui: off (the requirements) leaves out the UI checks and the sign-in that only they need.
    : [...regression, ...(qa.uiOff ? [] : [...auth, ui('qa-web-desktop', 'Desktop Chrome'), ui('qa-web-mobile', 'Pixel 7')])],
  webServer: server.length ? server : undefined,
});
