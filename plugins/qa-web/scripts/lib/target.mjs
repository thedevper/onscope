// Where QA runs: the pull request's preview deploy when GitHub knows one, else the local dev server.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';

const gh = (args, cwd) => execFileSync('gh', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// The newest successful deployment of the PR's head commit that has an address (Vercel, Netlify, Cloudflare Pages and
// most hosts report one through GitHub's deployments API). Returns { url, sha, environment } or { sha } when none.
// `run` is gh by default; tests pass a fake.
export function findPreview(pr, cwd, run = gh) {
  if (!/^[1-9]\d*$/.test(String(pr))) throw new Error(`--pr needs a pull request number, got "${pr}"`);
  const sha = JSON.parse(run(['pr', 'view', String(pr), '--json', 'headRefOid'], cwd)).headRefOid;
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error(`gh returned no head commit for PR ${pr}`);
  const deployments = JSON.parse(run(['api', `repos/{owner}/{repo}/deployments?sha=${sha}&per_page=20`], cwd));
  if (!Array.isArray(deployments)) throw new Error(`gh did not return a list of deployments for ${sha.slice(0, 7)}`);
  for (const d of [...deployments].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))) {
    const statuses = JSON.parse(run(['api', `repos/{owner}/{repo}/deployments/${Number(d.id)}/statuses?per_page=5`], cwd));
    // GitHub lists statuses newest first; only the newest counts (a later "inactive" means the preview was torn down).
    const now = [].concat(statuses)[0];
    if (now?.state === 'success' && /^https?:\/\/\S+$/.test(now.environment_url ?? '')) return { url: now.environment_url, sha, environment: d.environment };
  }
  return { sha };
}

// The local dev server: the requirements file's url and start. Without them, a repo with its own Playwright config
// keeps its baseURL and webServer (url and start null); one without gets http://localhost:3000 and the package.json script.
export function localTarget(root, meta = {}) {
  if (!meta.url && !meta.start && repoConfig(root)) return { url: null, start: null };
  let start = meta.start;
  if (!start) {
    const pkg = existsSync(join(root, 'package.json')) ? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) : {};
    start = pkg.scripts?.dev ? 'npm run dev' : pkg.scripts?.start ? 'npm start' : null;
  }
  return { url: meta.url || 'http://localhost:3000', start };
}

// The repo's own Playwright config, when it has one at its root.
export function repoConfig(root) {
  return ['ts', 'mts', 'js', 'mjs', 'cjs', 'cts'].map((e) => `playwright.config.${e}`).find((f) => existsSync(join(root, f))) ?? null;
}

// The Playwright Test CLI the repo installed (@playwright/test, which the config and the UI spec import). qa-web never
// installs it.
export function playwrightCli(root) {
  let pkg;
  try { pkg = createRequire(join(root, 'package.json')).resolve('@playwright/test/package.json'); } catch { return null; } // it exports ./package.json, not cli.js
  const bin = JSON.parse(readFileSync(pkg, 'utf8')).bin?.playwright;
  return bin ? join(dirname(pkg), bin) : null;
}

// The module the repo's @playwright/test resolves to, for the browser pre-flight.
export const playwrightModule = (root) => createRequire(join(root, 'package.json')).resolve('@playwright/test');

// The environment Playwright and the server it starts get: the requirements' env files under the shell's environment
// (as `node --env-file` does), and its `env:` lines over both, so a run is the same whatever the shell holds.
export function envFor(root, meta = {}, base = process.env) {
  const files = {};
  for (const f of [].concat(meta['env-file'] ?? [])) {
    if (!existsSync(join(root, f))) throw new Error(`env-file ${f} named in the requirements does not exist`);
    Object.assign(files, parseEnv(readFileSync(join(root, f), 'utf8')));
  }
  const own = Object.fromEntries([].concat(meta.env ?? []).map((e) => [e.slice(0, e.indexOf('=')), e.slice(e.indexOf('=') + 1)]));
  return { ...files, ...base, ...own };
}

// A package.json script that runs Playwright with its own environment (an env file, dotenv, cross-env): qa-web runs
// Playwright itself, so it would miss that environment. Returns a sentence to show, or null.
export function scriptHint(root) {
  let scripts;
  try { scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {}; } catch { return null; }
  const hit = Object.entries(scripts).find(([, s]) => /\bplaywright\s+test\b/.test(s) && /--env-file|\bdotenv\b|\bcross-env\b|^\s*env\s|\b[A-Z_]{2,}=\S/.test(s));
  return hit ? `the repo's "${hit[0]}" script sets up an environment for Playwright (${hit[1]}); qa-web runs Playwright itself: add "test: npm run ${hit[0]} --" (or env-file: / env:) to the requirements front matter, or setup faults will read as site bugs` : null;
}

// One argument for a POSIX shell.
export const shellQuote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`);

// Whether the repo's @playwright/test is at least major.minor; false when it cannot tell.
export function playwrightAtLeast(root, major, minor) {
  try {
    const v = JSON.parse(readFileSync(createRequire(join(root, 'package.json')).resolve('@playwright/test/package.json'), 'utf8')).version;
    const [a, b] = String(v).split('.').map(Number);
    return a > major || (a === major && b >= minor);
  } catch { return false; }
}

// A package the repo installed, found the way Node would look for it from the repo root (its package.json, whatever
// the package exports).
const installed = (root, name) => (createRequire(join(root, 'package.json')).resolve.paths(name) ?? []).some((d) => existsSync(join(d, name, 'package.json')));

// The layers that run only when what they need is already there, like axe for accessibility: qa-web never installs a
// tool for them. performance: Lighthouse, when the repo has it. security: a passive look at the response headers and
// cookies, only against a site served over https (a local dev server sends none of what the host in front of the real
// site adds, so its findings would be the dev server's). url: where QA runs, null when the repo config decides.
// rewrite: the run only rewrites screenshot baselines (--accept-ui, --rebaseline), so it measures nothing else.
export function optionalLayers(root, url, { rewrite = false } = {}) {
  if (rewrite) return Object.fromEntries(['performance', 'security'].map((k) => [k, { on: false, why: 'this run only rewrote screenshot baselines' }]));
  return {
    performance: installed(root, 'lighthouse') ? { on: true } : { on: false, why: 'lighthouse is not installed in this repo; qa-web never installs it: ask the user before `npm i -D lighthouse`' },
    security: /^https:\/\//.test(url ?? '') ? { on: true } : { on: false, why: 'the site under test is not served over https (a local dev server lacks the headers its host adds); it runs against a preview deploy' },
  };
}
