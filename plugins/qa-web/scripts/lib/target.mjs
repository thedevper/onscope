// Where QA runs: the pull request's preview deploy when GitHub knows one, else the local dev server.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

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

// Whether the repo's @playwright/test is at least major.minor; false when it cannot tell.
export function playwrightAtLeast(root, major, minor) {
  try {
    const v = JSON.parse(readFileSync(createRequire(join(root, 'package.json')).resolve('@playwright/test/package.json'), 'utf8')).version;
    const [a, b] = String(v).split('.').map(Number);
    return a > major || (a === major && b >= minor);
  } catch { return false; }
}
