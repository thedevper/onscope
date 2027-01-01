// What a merge's go reads, as facts: git and GitHub reads, a commit's required checks and how they ended, and the changed
// files whose merge is the owner's (data, infrastructure, what deploys).
import { spawnSync } from 'node:child_process';
import { GIT_SAFE } from '../safety-lines.mjs';
import { clean } from './redact.mjs';
import { cleanEnv } from './tested-trees.mjs';

// Objects as they are: a refs/replace entry, which a worker can write, would show another commit under a merged id.
export const GIT_TRUE = [...GIT_SAFE, '--no-replace-objects', '--literal-pathspecs'];
// One git read that ends by `deadline`; its stdout, or a throw.
export function gitOut(dir, args, { deadline = Infinity } = {}) {
  const timeout = Math.min(30_000, deadline - Date.now());
  if (timeout < 50) throw new Error('no time left');
  const r = spawnSync('git', [...GIT_TRUE, '-C', dir, ...args], { encoding: 'utf8', env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: '0' }, timeout, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.find((a) => !a.startsWith('-'))} ${r.error?.code ?? `exited ${r.status}`}`);
  return r.stdout;
}

// Files npm and pnpm read by themselves, which can change what a script runs.
export const PM_FILES = ['.npmrc', 'pnpm-workspace.yaml', '.pnpmfile.cjs', '.pnpmfile.mjs', '.pnpmfile.js'];

// Files whose change is the owner's in any repo. Data by its folder, data by its name, and what builds, hosts or deploys.
const DATA_DIR = /(^|\/)(migrations?|migrate|alembic|flyway|liquibase|drizzle|prisma|supabase)\//i;
const DATA_NAMES = [
  /(^|\/)[^/]*migration[^/]*$/i,
  /\.(sql|prisma|dbml)$/i,
  /(^|\/)(db|database)\/(.*\/)?(schema|structure)\.[^/]+$/i,
  /(^|\/)schema\.(rb|ts|js|py)$/i,
];
const OWNER_FILES = [
  /\.(tf|tfvars|hcl|bicep)$/i,
  /(^|\/)(infra|infrastructure|terraform|pulumi|ansible|k8s|kubernetes|kustomize|helm|argocd|deploy|deployment|deployments|\.github|\.gitlab|\.circleci|\.buildkite|\.husky|\.vercel|\.platform|\.ebextensions)\//i,
  /(^|\/)[^/]*(dockerfile|containerfile)[^/]*$/i,
  /(^|\/)(docker-)?compose[^/]*\.ya?ml$/i,
  /(^|\/)(amplify|apphosting|heroku|cloudbuild|kustomization|skaffold|chart|pulumi|render|app|serverless|buildspec|appspec|azure-pipelines|bitbucket-pipelines|\.gitlab-ci|\.travis|\.drone|captain-definition)(\.[\w-]+)*\.(ya?ml|json)$/i,
  /(^|\/)(jenkinsfile|procfile|crontab|caddyfile|makefile|nginx\.conf|(vercel|railway|firebase|cdk|now|eas)\.json|(netlify|fly|railway|wrangler|nixpacks)\.(toml|jsonc?)|\.firebaserc|[^/]*\.rules|firestore\.indexes\.json|(vercel|sst\.config)\.[cm]?[jt]s)$/i,
  /(^|\/)(deploy|release|rollback)[^/]*\.(sh|bash|js|cjs|mjs|ts|py|rb)$/i,
  /(^|\/)\.env(?!\.(example|sample|template)$)[^/]*$/i, // those three hold names, no values
  /(^|\/)\.git(modules|attributes)$/i,
];
// Code that reads as data by its path alone (#1288). An edge function: its folder is no data folder, the rest of its path is
// read as any other. A test, by its folder or its name: its own name says nothing of data, and a data folder says nothing
// when a tests folder stands above it and the file is named a test; under a data folder, a migration tool may run it.
const CODE = '\\.(?:[cm]?[jt]sx?|py|rb|go|java|kt|php|rs|exs?|cs|swift|dart)$';
const EDGE = new RegExp(`(^|/)supabase/functions/(?=.*${CODE})`, 'i');
const TEST_DIR = '(?:^|/)(?:tests?|__tests__|specs?|e2e)/';
const TEST_NAME = `[^/]*\\.(?:test|spec)${CODE}`;
const TEST = new RegExp(`${TEST_DIR}.*${CODE}|(?:^|/)${TEST_NAME}`, 'i');
const TEST_ABOVE = new RegExp(`^(?:(?!${DATA_DIR.source}).)*${TEST_DIR}(?:.*/)?${TEST_NAME}`, 'i');
function isData(path) {
  const f = path.replace(EDGE, '$1');
  return (DATA_DIR.test(f) && !TEST_ABOVE.test(f)) || (DATA_NAMES.some((re) => re.test(f)) && !TEST.test(f));
}
// The owner's globs, as a worker's --owns reads them (**/ any folders or none, ** anything, * a name part, ? one character), in any
// letter case. A core file imports nothing of the master, so this is a second reader of that rule.
const GLOB = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };
const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (m) => GLOB[m])}$`, 'is');
export const matches = (list) => {
  const res = list.map(globRe);
  return (f) => res.some((re) => re.test(f));
};
// The changed files that keep the merge with the owner: the built-in list, the owner's globs, the files the pin covers.
// `added`: files that are on the list only as data, left out by a caller that asks what deploys.
export function ownerFiles(changed, d, added = []) {
  const owners = matches(d.owner);
  // In any letter case: macOS opens .NPMRC as .npmrc and Package.json as package.json.
  const pin = [...d.files, ...PM_FILES].map((p) => p.toLowerCase());
  const pinned = (f) => pin.some((p) => f === p || f.startsWith(`${p}/`));
  return changed.filter((f) => (isData(f) && !added.includes(f)) || OWNER_FILES.some((re) => re.test(f)) || owners(f) || pinned(f.toLowerCase()) || (f !== 'package.json' && f.toLowerCase() === 'package.json'));
}

const seconds = (deadline, max) => {
  const left = Math.min(max, deadline - Date.now());
  if (left < 50) throw new Error('no time left');
  return left;
};
// One GitHub read by gh, as JSON, or a throw. The path names the repo, so GH_REPO and GH_HOST must not move it.
const NO_RULES = /Upgrade to GitHub Pro or make this repository public/;
export function ghRead(path, { deadline = Infinity, pages = false, none } = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GH_(REPO|HOST)$/.test(k)));
  const r = spawnSync('gh', ['api', '--method', 'GET', '--hostname', 'github.com', ...(pages ? ['--paginate', '--slurp'] : []), path], { encoding: 'utf8', env, timeout: seconds(deadline, 30_000), maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) {
    if (none?.test(`${r.stdout}${r.stderr}`)) return undefined;
    throw new Error(`GitHub could not be read (${path.split('?')[0]}: ${r.error?.code ?? (clean(String(r.stderr).trim().split('\n')[0]).slice(0, 160) || `gh exited ${r.status}`)})`);
  }
  return JSON.parse(r.stdout);
}
const list = (v, what) => {
  if (!Array.isArray(v)) throw new Error(`GitHub's answer holds no ${what}`);
  return v;
};

// The checks the repo requires of its default branch, with no admin right (both reads need read access alone): classic
// protection on the branch itself, and the rulesets. [{ name, app }], app an id or null for any.
export function requiredChecks(repo, branch, deadline, read = ghRead) {
  const at = encodeURIComponent(branch);
  const b = read(`repos/${repo}/branches/${at}`, { deadline });
  if (typeof b?.protected !== 'boolean' || (b.protected && !b.protection)) throw new Error('GitHub\'s answer does not say whether the default branch requires checks');
  const need = b.protection?.required_status_checks;
  // A private repo on a plan with no rulesets has none, and GitHub says so with this 403; any other failure is a throw.
  const rules = read(`repos/${repo}/rules/branches/${at}?per_page=100`, { deadline, pages: true, none: NO_RULES });
  return [
    ...(need?.contexts ?? []).filter((c) => !(need.checks ?? []).some((x) => x.context === c)).map((name) => ({ name, app: null })),
    ...(need?.checks ?? []).map((c) => ({ name: c.context, app: c.app_id ?? null })),
    ...(rules === undefined ? [] : list(rules, 'rules').flat()).filter((r) => r.type === 'required_status_checks').flatMap((r) => list(r.parameters?.required_status_checks, 'required checks')).map((c) => ({ name: c.context, app: c.integration_id ?? null })),
  ];
}

// What a commit's checks say: { problems, text, states, passed }, where `passed` counts the check runs that ended in success and `states` ([{ name, state }]) adds the workflow runs themselves. `expected`: the required and declared ones, each of which must
// have ended in success; every other one must not be red or still running. Of several runs of one check the newest decides,
// per workflow and event (a draft's skipped run and the run after it), so a red one of another workflow is never hidden.
export function readChecks(repo, head, expected, deadline, read = ghRead) {
  const pages = (path, key) => list(read(`repos/${repo}/${path}${path.includes('?') ? '&' : '?'}per_page=100`, { deadline, pages: true }), 'pages').flatMap((p) => list(key ? p?.[key] : p, key ?? 'list'));
  const label = (v) => String(v).replace(/[\s\p{C}]+/gu, ' ').slice(0, 100);
  const flowRuns = pages(`actions/runs?head_sha=${head}`, 'workflow_runs');
  const flowOf = (w) => `${w.workflow_id}/${w.event}`;
  const flows = new Map(flowRuns.map((w) => [w.check_suite_id, flowOf(w)]));
  const lastRun = new Map([...flowRuns].sort((a, b) => a.id - b.id).map((w) => [flowOf(w), w]));
  const newest = new Map();
  for (const r of pages(`commits/${head}/check-runs`, 'check_runs')) {
    const key = JSON.stringify([r.app?.id ?? null, flows.get(r.check_suite?.id) ?? (r.app?.slug === 'github-actions' ? r.check_suite?.id : ''), r.name]);
    if (!(newest.get(key)?.id > r.id)) newest.set(key, { id: r.id, name: r.name, app: r.app?.id ?? null, state: r.status === 'completed' ? r.conclusion : r.status, trusted: true, run: true });
  }
  // A commit status can be posted by any account that may push, a worker's too: only an app's (a bot) is evidence.
  for (const s of pages(`commits/${head}/statuses`)) {
    const key = JSON.stringify(['status', s.context]);
    if (!(newest.get(key)?.id > s.id)) newest.set(key, { id: s.id, name: s.context, app: null, state: s.state, trusted: s.creator?.type === 'Bot' });
  }
  const all = [...newest.values()];
  const problems = [];
  for (const e of expected) {
    const of = all.filter((r) => r.name === e.name);
    // An app the repo names must be the one that ran it; a status names no app id, so it cannot stand for one.
    const by = of.filter((r) => e.app === null || e.app === -1 || r.app === e.app);
    if (!by.length) problems.push(`the check ${e.name} is missing on this head${of.length ? ' from the app the repo requires' : ''}`);
    else if (by.some((r) => r.state !== 'success')) problems.push(`the check ${e.name} is ${by.find((r) => r.state !== 'success').state}`);
    else if (by.some((r) => !r.trusted)) problems.push(`the check ${e.name} is a status set by a user account, which proves nothing`);
  }
  for (const r of all) if (!expected.some((e) => e.name === r.name) && !['success', 'neutral', 'skipped'].includes(r.state)) problems.push(`the check ${r.name} is ${r.state}`);
  return {
    problems: [...new Set(problems)],
    passed: all.filter((r) => r.run && r.state === 'success').length,
    // A name a user account chose is no fact: it is left out of the text.
    text: all.filter((r) => r.trusted).map((r) => `${label(r.name)}: ${r.state}`).sort().join(', '),
    states: [...all, ...[...lastRun.values()].map((w) => ({ name: w.name, state: w.status === 'completed' ? w.conclusion : w.status }))].map((r) => ({ name: label(r.name), state: r.state })),
  };
}
