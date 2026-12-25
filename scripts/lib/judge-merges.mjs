// docs/judge.md, "A merge that deploys" (#1277): the repos whose deploying merges the judge may give the go (broker.json
// judge.merges), what the code checks of one merge before a model is asked, what still holds the go when it is spent, and
// the watch after the merge with its one rollback. A worker cannot declare a repo: broker.json is an owner control. What the
// PR's author wrote (title, body, patch) is never a fact here, only text the models are shown as data.
//   node scripts/lib/judge-merges.mjs --pin '<declaration, JSON>'
//     Prints the declaration with its sha256, read from the HEAD of its "repo", for the owner's broker.json.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gitDirs } from '../gate.mjs';
import { readAdditive } from './additive-sql.mjs';
import { DONE_CHECK, GIT_TRUE, PLAIN_URL, PM_FILES, cleanTree, formOf, gitOut, pinOf, repoPath, testsRun } from './judge-deploys.mjs';
import { clean } from './redact.mjs';
import { cleanEnv } from './tested-trees.mjs';

export const JUDGED = 'judged'; // the `deploys` of a go the judge gave
export const GO_MS = 15 * 60_000; // a judged go's facts are of one moment: it is no go after this
const REVERT = 'revert';
const KEYS = ['repo', 'deploys', 'checks', 'tests', 'rollback', 'health', 'waitSeconds', 'watchSeconds', 'owner', 'files', 'additive', 'sha256'];
// A list of globs from the root of the repo. One glob an entry, as --owns splits them: one with a comma or a space would match no file the owner meant.
const globs = (v, max) => Array.isArray(v) && v.length <= max && v.every((g) => typeof g === 'string' && /^[^\s,/][^\s,]*$/.test(g));
const oneLine = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max && !/[^\P{C}]/u.test(v);

// broker.json judge.merges, checked: a value of the wrong kind throws, which stops the judge. `pinned`: false for --pin.
export function checkMerges(list, pinned = true) {
  const bad = (why) => {
    throw new Error(`broker.json judge.merges ${why}`);
  };
  if (!Array.isArray(list) || list.length > 50) bad('must be a list of at most 50 repos');
  const seen = new Set();
  return list.map((d) => {
    if (!d || typeof d !== 'object' || Array.isArray(d)) bad('must hold objects');
    const extra = Object.keys(d).find((k) => !KEYS.includes(k));
    if (extra) bad(`has a key it does not know (${extra})`);
    const { repo, deploys, checks = [], tests, rollback, health, waitSeconds = 120, watchSeconds = 300, owner = [], files = [], additive, sha256 } = d;
    if (typeof repo !== 'string' || !isAbsolute(repo)) bad('repo must be the absolute path of the main clone');
    if (!oneLine(deploys, 300)) bad('deploys must say in one line how a merge deploys');
    if (!Array.isArray(checks) || checks.length > 50 || !checks.every((c) => oneLine(c, 200))) bad('checks must be a list of CI check names');
    if (tests !== undefined && !recordRun(tests)) bad('tests must be the command the done-check runs, in plain words with one space between them and no quote or shell sign ("cd <folder> && " may stand first): no recorded run could match any other');
    if (rollback !== REVERT && !formOf(rollback)) bad(`rollback must be "${REVERT}", or npm run <name>, pnpm run <name>, a script file of the repo (./x, bash x, sh x, node x) or kubectl, in plain words`);
    if (!formOf(health) && !(typeof health === 'string' && PLAIN_URL.test(health))) bad('health must be a command in the same forms or a plain http or https URL');
    if (rollback === health) bad('health must not be the rollback itself');
    for (const [k, v, min] of [['waitSeconds', waitSeconds, 0], ['watchSeconds', watchSeconds, 30]]) if (!Number.isInteger(v) || v < min || v > 3600) bad(`${k} must be a whole number, ${min} to 3600`);
    if (!globs(owner, 100)) bad('owner must be a list of globs from the root of the repo, with no space or comma');
    if (!Array.isArray(files) || files.length > 100 || files.some((f) => typeof f !== 'string' || !f || repoPath(f) !== f)) bad('files must be a list of paths from the root of the repo');
    if (additive !== undefined) {
      const { how, up, down = [], ...rest } = additive && typeof additive === 'object' && !Array.isArray(additive) ? additive : {};
      if (Object.keys(rest).length || !oneLine(how, 300) || !globs(up, 20) || !up.length || !globs(down, 20) || ![...up, ...down].every((g) => g.endsWith('.sql'))) bad('additive must hold how (one line: what runs the migrations, and when), up (globs of the .sql files it runs) and, when the repo has them, down (globs of the .sql files it never runs)');
    }
    if (pinned && !/^[0-9a-f]{64}$/.test(sha256 ?? '')) bad('sha256 must be the pin judge-merges.mjs --pin prints');
    if (seen.has(repo)) bad('declares one repo twice');
    seen.add(repo);
    return { repo, deploys, checks, tests, rollback, health, waitSeconds, watchSeconds, owner, files, ...(additive && { additive: { how: additive.how, up: additive.up, down: additive.down ?? [] } }), sha256 };
  });
}

// The command line whose run done-check.mjs records as `tests`, or null for a value none can match: the ledger holds the
// words done-check.mjs was started with, one space apart, after a shell took quotes and signs away ("cd <folder> && " is its own mark).
export function recordRun(tests) {
  const m = typeof tests === 'string' && tests.length <= 200 && /^(?:cd ([\w.@+][\w./@+-]*) && )?([\w./][\w./:@+,-]*(?: [\w./:@+,=-]+)*)$/.exec(tests);
  return m && (!m[1] || repoPath(m[1]) === m[1]) ? `node "${DONE_CHECK}"${m[1] ? ` -C ${m[1]}` : ''} -- ${m[2]}` : null;
}

const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};
const common = (dir) => real(gitDirs(dir)?.common ?? '');
// The declaration of the repo a folder is a worktree of, or undefined.
export function mergeOf(dir, merges) {
  const here = common(dir);
  return here ? merges.find((d) => common(d.repo) === here) : undefined;
}

// The pin, as a deploy's: package.json's scripts and the like, npm's own files, `files`. `revert` runs no script.
const pinned = (dir, d, deadline) => pinOf(dir, { ...d, rollback: d.rollback === REVERT ? undefined : d.rollback }, deadline);
const pinProblem = (dir, d, deadline) => {
  const pin = pinned(dir, d, deadline);
  if (pin.problems.length) return `the declared scripts: ${pin.problems.slice(0, 3).join('; ')}`;
  return pin.sha256 === d.sha256 ? '' : 'the declared scripts changed since the owner declared this repo (package.json scripts, npm\'s own files or a file in files), or the pin is of another version: the owner declares it again';
};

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
// `added`: the additive migrations (additiveFiles()), which are data the owner need not see.
export function ownerFiles(changed, d, added = []) {
  const owners = matches(d.owner);
  // In any letter case: macOS opens .NPMRC as .npmrc and Package.json as package.json.
  const pin = [...d.files, ...PM_FILES].map((p) => p.toLowerCase());
  const pinned = (f) => pin.some((p) => f === p || f.startsWith(`${p}/`));
  return changed.filter((f) => (isData(f) && !added.includes(f)) || OWNER_FILES.some((re) => re.test(f)) || owners(f) || pinned(f.toLowerCase()) || (f !== 'package.json' && f.toLowerCase() === 'package.json'));
}

// The name a migration and the file that undoes it share: the file's own without its up or down mark, or its folder's (0001_x/up.sql).
const MARK = 'up|down|undo|rollback|revert';
function pairName(path) {
  const base = posix.basename(path).replace(/\.sql$/i, '').toLowerCase();
  if (new RegExp(`^(${MARK})$`).test(base)) return posix.dirname(path).toLowerCase();
  return base.replace(new RegExp(`^(${MARK})[._-]|[._-](${MARK})$`), '');
}
// Which changed files are additive migrations by the owner's declaration (judge.merges `additive`): { up: [{ path, ...what
// readAdditive found }], down: [path], left: Map(path => why it stays with the owner) }. `entries`: [{ path, added, blob }], where `added` is a
// plain file the default branch does not have; `textOf(entry)`: its whole text. A down file is never run by the merge (the
// owner's word), so its SQL is not read; it needs an additive migration of its name in the same change.
export function additiveFiles(entries, additive, textOf) {
  const out = { up: [], down: [], left: new Map() };
  if (!additive) return out;
  const [runs, never] = [matches(additive.up), matches(additive.down)];
  const downs = [];
  for (const e of entries.filter((x) => /\.sql$/i.test(x.path))) {
    const { path } = e;
    const [up, down] = [runs(path), never(path)];
    if (up === down) out.left.set(path, up ? 'both up and down in the declaration' : 'in no glob of the declaration');
    else if (!e.added) out.left.set(path, 'not a new plain file');
    else if (!/^[\w./@+-]{1,200}$/.test(path)) out.left.set(path, 'a name that is not plain');
    else if (down) downs.push(path);
    else {
      const r = readAdditive(textOf(e));
      if (r.why) out.left.set(path, `line ${r.line}, ${r.what}: ${r.why}`);
      else out.up.push({ path, ...r });
    }
  }
  const names = new Set(out.up.map((u) => pairName(u.path)));
  for (const path of downs) {
    if (names.has(pairName(path))) out.down.push(path);
    else out.left.set(path, 'no additive migration of its name in this change');
  }
  return out;
}
// What the models are told of them, one fact a line.
function additiveText({ up, down }, how) {
  if (!up.length) return [];
  const names = (l) => l.map((x) => x.path).join(', ');
  const [maybe, tables, waits, stops, apart, skips] = ['maybe', 'tables', 'waits', 'stops', 'apart', 'skips'].map((k) => up.filter((u) => u[k]));
  return [
    `additive migrations, new files read whole by onscope's code, which found nothing but additions, and allowed by the owner for this repo: ${up.map((u) => `${u.path} (${u.adds.join(', ')})`).join('; ')}`,
    `how migrations run, declared by the owner: ${how}`,
    'no rollback undoes a migration: after one the old code runs on the new schema, which still holds every table and column that code knew',
    ...(maybe.length ? [`says IF NOT EXISTS, so what it adds may be there already with another shape, and nothing would say so: ${names(maybe)}`] : []),
    ...(waits.length ? [`adds a column with no lock_timeout set, so behind a long query it waits, and the table's other queries wait behind it: ${names(waits)}`] : []),
    ...(stops.length ? [`adds only when what runs it stops at the first error (psql does so only with ON_ERROR_STOP=1): it goes on with a table or column it made, and after a failed CREATE that would be an older one of the same name: ${names(stops)}`] : []),
    ...(apart.length ? [`holds CREATE INDEX CONCURRENTLY beside other statements, which cannot run in one transaction: a failure midway keeps the statements before it, not those after, and leaves an INVALID index: ${names(apart)}`] : []),
    ...(skips.length ? [`says IF NOT EXISTS on an index built CONCURRENTLY, so a second run passes over an INVALID one that a failed build left: ${names(skips)}`] : []),
    ...(tables.length ? [`turns on no row-level security for its new tables, so where the database is open to clients they are open too: ${names(tables)}`] : []),
    ...(down.length ? [`undoes one of them by hand; the owner declared that no deploy runs it: ${down.join(', ')}`] : []),
  ];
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
    // A name a user account chose is no fact: it is left out of the words the models are told to trust.
    text: all.filter((r) => r.trusted).map((r) => `${label(r.name)}: ${r.state}`).sort().join(', '),
    states: [...all, ...[...lastRun.values()].map((w) => ({ name: w.name, state: w.status === 'completed' ? w.conclusion : w.status }))].map((r) => ({ name: label(r.name), state: r.state })),
  };
}

// owner/name of the declared clone's origin on GitHub, or a throw.
export function repoName(dir, deadline) {
  const url = gitOut(dir, ['remote', 'get-url', 'origin'], { deadline }).trim();
  const m = /^(?:https:\/\/(?:[^@/]*@)?|ssh:\/\/git@|git@)github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url);
  if (!m) throw new Error('its origin is no github.com repo, so its PR and checks cannot be read');
  return m[1];
}
// The remote's own answer for its default branch: { branch, sha }. Asked from the owner's declared clone.
export function remoteDefault(dir, deadline) {
  const said = gitOut(dir, ['ls-remote', '--symref', 'origin', 'HEAD'], { deadline });
  const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(said)?.[1];
  const sha = /^([0-9a-f]{40,64})\tHEAD$/m.exec(said)?.[1];
  if (!branch || !sha) throw new Error('the remote names no default branch');
  return { branch, sha };
}
const treeOf = (dir, rev, deadline) => gitOut(dir, ['rev-parse', '--verify', `${rev}^{tree}`], { deadline }).trim();

// A declared command run in the worktree: '' for exit 0, else why not; a throw when it never ran.
const runIn = (worktree, command, timeout) => {
  const [prog, ...rest] = command.split(' ');
  const r = spawnSync(prog, rest, { cwd: worktree, env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 });
  if (r.error && r.error.code !== 'ETIMEDOUT') throw new Error(`${command} did not run (${r.error.code})`);
  return r.status === 0 ? '' : `${command} ${r.error ? 'did not end in time' : `exited ${r.status ?? r.signal}`}`;
};
// The health check: '' when healthy (exit 0; a 2xx with no redirect), else why not. A throw when it could not be read at
// all (no curl, or a URL with no answer while origin cannot be reached either: this machine is offline), which says
// nothing of the service.
export function unhealthy(d, worktree, deadline = Infinity) {
  if (!PLAIN_URL.test(d.health)) return runIn(worktree, d.health, seconds(deadline, 60_000));
  const r = spawnSync('curl', ['-q', '-s', '-o', '/dev/null', '--max-time', '10', '-w', '%{http_code}', d.health], { encoding: 'utf8', timeout: seconds(deadline, 15_000) });
  if (r.error) throw new Error(`the health check did not run (${r.error.code})`);
  if (r.status !== 0) {
    try {
      remoteDefault(worktree, Date.now() + seconds(deadline, 15_000));
    } catch {
      throw new Error(`the health check did not run (curl exited ${r.status}, and origin cannot be reached either: this machine looks offline)`);
    }
  }
  return r.status === 0 && /^2\d\d$/.test(r.stdout) ? '' : `${d.health} answered ${r.status === 0 ? r.stdout : `nothing (curl exited ${r.status})`}`;
}

// Generated files whose text no reader reads: named to the models, not shown.
const LOCKS = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|go\.sum)$/;
const MAX_PATCH = 120_000; // characters; a longer one is not read whole, so the owner decides
// The patch from `base` to `head` as the models are shown it. A throw for one that is too long, holds a credential shape,
// or has a text file git is told to show as binary (an attribute a worker can write).
function patchOf(dir, base, head, changed, deadline) {
  const git = (...args) => gitOut(dir, args, { deadline });
  const opts = ['-r', '--no-renames', '--no-ext-diff', '--no-textconv'];
  const shown = changed.filter((f) => !LOCKS.test(f));
  const locks = changed.filter((f) => LOCKS.test(f));
  if (shown.length) {
    for (const l of git('diff-tree', ...opts, '--numstat', '-z', base, head, '--', ...shown).split('\0').filter((x) => x.startsWith('-\t-\t'))) {
      const f = l.slice(4);
      for (const rev of [base, head]) if (git('ls-tree', rev, '--', f) && !git('cat-file', 'blob', `${rev}:${f}`).includes('\0')) throw new Error(`${f} is text that git is told to show as binary, so its change cannot be read`);
    }
  }
  const patch = shown.length ? git('diff-tree', '-p', ...opts, base, head, '--', ...shown) : '';
  if (patch.length > MAX_PATCH) throw new Error(`the change is too long to be read whole (${patch.length} characters, at most ${MAX_PATCH})`);
  if (clean(patch) !== patch) throw new Error('the change holds a credential shape');
  return `${patch}${locks.length ? `\n[lock files that changed too, not shown: ${locks.join(', ')}]` : ''}`;
}

// Every changed path between two commits: { path, modes: [old, new], blob (the new one), added (a plain file the old commit lacks) }.
function changedFiles(git, base, head) {
  const raw = git('diff-tree', '-r', '--raw', '--no-abbrev', '--no-renames', '-z', base, head).split('\0').slice(0, -1);
  return raw.flatMap((meta, k) => {
    if (k % 2) return [];
    const [from, to, , blob, status] = meta.slice(1).split(' ');
    return [{ path: raw[k + 1], modes: [from, to], blob, added: status === 'A' && to === '100644' }];
  });
}
const FACTS_MAX = 4000; // evidence() in judge.mjs cuts its part "checked" there

// What the code checked of one merge: { missing: [reason…], pr? } or { text, body, patch, go }, where `text` is the facts
// as both models are shown them (the same state gives the same text), `body` the PR's own words, `patch` the change, and
// `go` what the go is recorded with. Every read that fails is a reason. `read`: ghRead, swapped in tests.
export function mergeFacts(d, { worktree, head, deadline, read = ghRead }) {
  const missing = [];
  // One group of reads: its value, or undefined with the failure among the reasons, cut to 300 characters unless `whole`
  // (a reason that gives a command to run).
  const step = (what, fn) => {
    try {
      return fn();
    } catch (err) {
      missing.push(`${what}: ${String(err?.message ?? err).split('\n')[0].slice(0, err?.whole ? undefined : 300)}`);
      return undefined;
    }
  };
  const git = (...args) => gitOut(worktree, args, { deadline });
  step('the worktree', () => {
    if (git('rev-parse', '--verify', 'HEAD').trim() !== head) throw new Error(`it is not at the reviewed head ${head.slice(0, 12)}`);
    if (!cleanTree(git)) throw new Error('it has changes that are not committed');
  });
  const main = step('origin\'s default branch', () => {
    const at = remoteDefault(d.repo, deadline);
    try {
      git('merge-base', '--is-ancestor', at.sha, head);
    } catch {
      throw new Error(`the head does not contain ${at.branch} as origin has it now (${at.sha.slice(0, 12)}): fetch, rebase and review again`);
    }
    return at;
  });
  const repo = step('the repo', () => repoName(d.repo, deadline));
  const pr = repo && main && step('the pull request', () => {
    const of = list(read(`repos/${repo}/commits/${head}/pulls?per_page=100`, { deadline }), 'pull requests').filter((p) => p.state === 'open' && p.head?.sha === head && p.base?.ref === main.branch && p.base?.repo?.full_name?.toLowerCase() === repo.toLowerCase());
    if (of.length !== 1) throw new Error(`${of.length || 'no'} open pull request${of.length ? 's have' : ' has'} this head into ${main.branch}`);
    if (of[0].draft) throw new Error(`#${of[0].number} is still a draft`);
    return of[0];
  });
  const tests = repo && main && step('the checks', () => {
    const expected = [...requiredChecks(repo, main.branch, deadline, read), ...d.checks.map((name) => ({ name, app: null }))];
    const got = readChecks(repo, head, expected, deadline, read);
    missing.push(...got.problems);
    if (expected.length) return `CI on commit ${head}: ${got.text}. Required or declared, all of them green: ${[...new Set(expected.map((e) => e.name))].join(', ')}`;
    if (!d.tests) throw new Error('the repo requires no check and the owner declared none (checks), nor a test command (tests)');
    const ran = testsRun(worktree, { head, tree: treeOf(worktree, head, deadline) }, d.tests, deadline);
    if (!ran || ran.none) throw Object.assign(new Error(`run exactly this in the clean worktree at the head: \`${recordRun(d.tests)}\`: no run of "${d.tests}" is recorded for it${ran ? `; ${ran.none.slice(0, 200)}` : ''}`), { whole: true });
    if (ran.exit !== 0) throw new Error(`the newest "${d.tests}" on this head failed`);
    return `"${d.tests}" passed on exactly these files (commit ${head}, at ${ran.time}${ran.by ? `; ${ran.by}` : ''}); no CI check is required or declared${got.text ? `, and none on the commit is red (${got.text})` : ''}`;
  });
  let added;
  const changed = main && step('the changed files', () => {
    const entries = changedFiles(git, main.sha, head);
    const files = entries.map((e) => e.path);
    if (!files.length) throw new Error('there are none');
    if (entries.some((e) => e.modes.includes('160000'))) throw new Error('the owner decides a change of a submodule, whose content is in another repo');
    added = additiveFiles(entries, d.additive, (e) => git('cat-file', 'blob', e.blob));
    const owner = ownerFiles(files, d, [...added.up.map((u) => u.path), ...added.down]);
    if (owner.length) throw new Error(`the owner decides a change of ${owner.slice(0, 10).map((f) => (added.left.has(f) ? `${f} (${added.left.get(f)})` : f)).join(', ')}${owner.length > 10 ? ` and ${owner.length - 10} more` : ''}`);
    return files;
  });
  step('the declaration', () => {
    const why = pinProblem(worktree, d, deadline);
    if (why) throw new Error(why);
  });
  const patch = changed && !missing.length ? step('the change', () => patchOf(worktree, main.sha, head, changed, deadline)) : undefined;
  // Last, and only for a merge that passes the rest: a declared health command runs code.
  if (!missing.length) {
    step('the health check before the merge', () => {
      const why = unhealthy(d, worktree, deadline);
      if (why) throw new Error(`${why}, so a red one after the merge would say nothing`);
    });
  }
  const text = missing.length ? '' : [
    `the merge: pull request #${pr.number} of ${repo} into ${main.branch}; the head ${head} contains ${main.branch} as origin has it now (${main.sha})`,
    `how it deploys, declared by the owner: ${d.deploys}`,
    `tests: ${tests}`,
    `rollback, declared by the owner: ${d.rollback === REVERT ? `a new commit that puts back the files of ${main.sha}${added.up.length ? ' and keeps the new migration files' : ''}` : d.rollback}. It runs once when the health check is red after the merge`,
    `health check, declared by the owner: ${d.health}. It answered healthy just now; it is read again for ${d.watchSeconds} s after the deploy`,
    ...additiveText(added, d.additive?.how),
    `changed files, none on the owner's list (migrations${added.up.length ? ' but the additive ones above' : ''}, SQL and schema files, infrastructure and deploy config, the owner's own globs): ${changed.length}`,
  ].join('\n');
  if (text.length > FACTS_MAX) missing.push('the facts are too long to be shown whole');
  // One printable line each: check and file names are the worker's text.
  if (missing.length) return { missing: [...new Set(missing.map((m) => m.replace(/[\s\p{C}]+/gu, ' ')))], pr: pr?.number };
  return {
    text,
    body: `#${pr.number}: ${pr.title}\n\n${String(pr.body ?? '').slice(0, 6000)}`,
    patch,
    go: { base: main.sha, into: main.branch, pr: pr.number, github: repo },
  };
}

// Why a judged go does not carry this merge, or ''. The facts were read for one head on one default branch at one moment,
// so the merge must send those files onto that branch soon after. `merges()`: the declarations as they are now. `sent`: { rev } for a push, { pr, repo? } for GitHub's merge.
export function goStop(go, { worktree, sent, deadline, merges, now = Date.now(), read = ghRead }) {
  const again = 'ask the master for a new --go';
  const age = now - Date.parse(go.at);
  if (!(age >= -5000 && age <= GO_MS)) return `the judged go ${go.id} is older than ${GO_MS / 60_000} minutes: ${again}`;
  try {
    if (!mergeOf(worktree, merges())) return `the owner no longer declares this repo for judged merges, so the judged go ${go.id} carries no merge`;
    if (sent.rev !== undefined) {
      if (go.into !== 'main') return `the judged go ${go.id} is for ${go.into}, not main`;
      if (treeOf(worktree, sent.rev, deadline) !== treeOf(worktree, go.head, deadline)) return `the files of ${sent.rev.replace('refs/heads/', '')} are not those of ${go.head.slice(0, 12)}, the head the judge read: ${again} for the head you push`;
    } else {
      if (sent.pr !== go.pr) return `the judged go ${go.id} is for pull request #${go.pr}, named by its number`;
      if (sent.repo && sent.repo.toLowerCase() !== go.github.toLowerCase()) return `the judged go ${go.id} is for ${go.github}`;
      // A pull request can be pointed at another branch after the go, and GitHub's merge pins the head alone.
      const into = read(`repos/${go.github}/pulls/${go.pr}`, { deadline })?.base?.ref;
      if (into !== go.into) return `pull request #${go.pr} goes into ${into} now, not ${go.into}, which the judged go ${go.id} is for`;
    }
    const main = remoteDefault(worktree, deadline);
    if (main.branch !== go.into || main.sha !== go.base) return `${main.branch} moved on origin since the judge read it: fetch, rebase, and ${again}`;
  } catch (err) {
    return `the judged go ${go.id} could not be checked (${String(err?.message ?? err).split('\n')[0].slice(0, 200)}): ${again}`;
  }
  return '';
}

export const WATCH = 'merge-watch'; // the kind of the watch's lines in approvals.jsonl
const EVERY_MS = 15_000;
const REDS = 3; // red health checks in a row: one lost answer rolls nothing back
const pause = (ms) => ms > 0 && Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Whether the worktree still holds the merged files alone and the scripts the owner declared; a throw when not.
function holds(d, go, worktree) {
  const git = (...args) => gitOut(worktree, args, { deadline: Date.now() + 60_000 });
  if (treeOf(worktree, 'HEAD') !== treeOf(worktree, go.head) || !cleanTree(git)) throw new Error('the worktree no longer holds the merged files alone');
  const why = pinProblem(worktree, d, Date.now() + 60_000);
  if (why) throw new Error(why);
}
// '' when the health check is green up to `end` and REDS times in a row there, else the reason after REDS red ones in a row.
// With `back` (after a rollback) '' after REDS green ones in a row, else the reason at `end`. A check that could not be read
// is neither. One still undecided at `end` is read on for GRACE more reads at most, then a throw.
const GRACE = 20;
function watchHealth(d, go, worktree, end, { every = EVERY_MS, back = false }) {
  let [reds, greens, late] = [0, 0, 0];
  for (;;) {
    let [why, unread] = ['', null];
    try {
      if (!PLAIN_URL.test(d.health)) holds(d, go, worktree);
      why = unhealthy(d, worktree);
    } catch (err) {
      unread = err;
    }
    [reds, greens] = unread ? [0, 0] : why ? [reds + 1, 0] : [0, greens + 1];
    const over = Date.now() >= end;
    if (greens >= REDS && (back || over)) return '';
    if (reds >= REDS && (!back || over)) return why;
    if (over && ++late > GRACE) throw unread ?? new Error(`it was neither green nor red three times in a row${why ? `, last: ${why}` : ''}`);
    pause(every);
  }
}

// The commit of the merge on origin's default branch, or undefined: one after go.base that holds exactly the go's files. Any
// other commit there is someone else's. Fetches the branch, so `tip` can be read here.
function landedOn(go, worktree) {
  const git = (...args) => gitOut(worktree, args, { deadline: Date.now() + 60_000 });
  const main = remoteDefault(worktree, Date.now() + 30_000);
  if (main.branch !== go.into) throw new Error(`origin's default branch is ${main.branch} now, not ${go.into}`);
  if (main.sha === go.base) return { tip: main.sha };
  git('fetch', '--quiet', 'origin', `refs/heads/${go.into}`);
  const tree = treeOf(worktree, go.head);
  const commit = git('log', '--format=%H %T', `${go.base}..${main.sha}`).split('\n').find((l) => l.endsWith(` ${tree}`))?.split(' ')[0];
  return { tip: main.sha, commit };
}
// The default branch's head, when it holds this merge's files alone; else a throw: a rollback would take other work out.
function onlyThis(go, worktree) {
  const { tip } = landedOn(go, worktree);
  if (treeOf(worktree, tip) !== treeOf(worktree, go.head)) throw new Error(`${go.into} holds more than this merge now, so a rollback would take other work out`);
  return tip;
}

// Waits until every check, status and workflow run of the merged commit has ended: at least `deployMs` (a host that posts no
// check), at most `limitMs` more. { count } of what ended green, or { bad }: a red one, or what still ran at the limit. A
// failed read is tried again until then, and is a throw at the limit.
const RUNNING = ['queued', 'in_progress', 'waiting', 'requested', 'pending'];
const ENDED_WELL = ['success', 'neutral', 'skipped'];
function deployEnd(go, commit, { every, deployMs, limitMs, read }) {
  const from = Date.now();
  for (;;) {
    let [states, failed] = [[], null];
    try {
      states = readChecks(go.github, commit, [], Infinity, read).states;
    } catch (err) {
      failed = err;
    }
    const red = states.find((s) => !RUNNING.includes(s.state) && !ENDED_WELL.includes(s.state));
    if (red) return { bad: `${red.name} is ${red.state}` };
    const running = states.find((s) => RUNNING.includes(s.state));
    const waited = Date.now() - from;
    if (waited >= deployMs && !running && !failed) return { count: states.length };
    if (waited >= deployMs + limitMs) {
      if (failed) throw failed;
      return { bad: `${running.name} is ${running.state}` };
    }
    pause(waited < deployMs ? Math.min(every, deployMs - waited) : every);
  }
}

// The files from before the merge with its new migration files kept: a migration that ran is on record in the database, and
// migration tools stop when its file is gone. A judged go carries no data file but additive ones, so every new data file is
// kept, whatever the declaration says by now; one that had not run yet only adds when it does.
function treeBefore(go, worktree) {
  const git = (...args) => gitOut(worktree, args, { deadline: Date.now() + 60_000 });
  const kept = changedFiles(git, go.base, go.head).filter((e) => e.added && isData(e.path));
  if (!kept.length) return treeOf(worktree, go.base);
  const dir = mkdtempSync(join(tmpdir(), 'onscope-revert-'));
  try {
    // An index of its own: the worktree's is the worker's.
    const run = (args, input) => {
      const r = spawnSync('git', [...GIT_TRUE, '-C', worktree, ...args], { encoding: 'utf8', env: { ...cleanEnv(), GIT_INDEX_FILE: join(dir, 'index') }, input, timeout: 60_000 });
      if (r.status !== 0) throw new Error(`git ${args[0]} ${r.error?.code ?? `exited ${r.status}`}`);
      return r.stdout.trim();
    };
    run(['read-tree', go.base]);
    run(['update-index', '-z', '--index-info'], kept.map((e) => `100644 ${e.blob}\t${e.path}\0`).join(''));
    return run(['write-tree']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// Puts back the files the default branch had before the merge (treeBefore), as one new commit on top of it, pushed as a plain
// fast-forward: refused, with a throw, when another commit is on top of the merge. `spent(commit)` records its go first.
function revert(go, worktree, spent) {
  const tip = onlyThis(go, worktree);
  const commit = gitOut(worktree, ['commit-tree', treeBefore(go, worktree), '-p', tip, '-m', `revert: put back the files before #${go.pr}`, '-m', `The health check was red after the merge of #${go.pr} (${tip}).`], { deadline: Date.now() + 60_000 }).trim();
  spent(commit);
  const r = spawnSync('git', ['-C', worktree, 'push', '--quiet', 'origin', `${commit}:refs/heads/${go.into}`], { env: cleanEnv(), stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', timeout: 10 * 60_000 });
  if (r.status !== 0) throw new Error(`the push of the revert was refused (${clean(String(r.stderr).trim().split('\n').at(-1)).slice(0, 200) || r.error?.code || `git exited ${r.status}`})`);
  return `reverted as ${commit.slice(0, 12)}`;
}

// After the merge: waits for it on origin and for its deploy (deployEnd), reads the health check for the declared time and,
// when it is red, runs the declared rollback once. A deploy that is red or never ends rolls nothing back: the old version may still be the one that answers. { code, line }: 0 healthy, 2 rolled back and healthy again, 1 a failure the owner must see.
// `rows()`: this go's own watch lines; `write(fields)`: adds one, and throws when `once` is set and one of that result is there.
export function watchMerge(d, go, { worktree, rows, write, spent, every = EVERY_MS, landMs = 120_000, deployMs = d.waitSeconds * 1000, limitMs = 30 * 60_000, watchMs = d.watchSeconds * 1000, read = ghRead }) {
  const pr = `the merge of #${go.pr}`;
  const loud = (text) => ({ code: 1, line: `FAILED: ${text}` });
  const before = rows();
  const ended = before.find((r) => r.result !== 'rolling-back');
  if (ended) return { code: ended.result === 'healthy' ? 0 : ended.result === 'rolled-back' ? 2 : 1, line: `${pr} was watched already: ${ended.result}${ended.reason ? ` (${ended.reason})` : ''}` };
  if (before.length) return loud(`a rollback of ${pr} was started at ${before[0].at} and its end is not on record: look at the service by hand, nothing was run again`);
  const failed = (reason) => {
    write({ result: 'rollback-failed', reason });
    return loud(`${reason}. The service may be down on ${pr}: the owner must act now`);
  };
  // The go is spent as the push is let through, a moment before the remote has it.
  const landBy = Date.now() + landMs;
  let commit;
  for (;;) {
    let why = `no commit of ${go.into} there holds its files`;
    try {
      ({ commit } = landedOn(go, worktree));
      if (commit) break;
    } catch (err) {
      why = String(err?.message ?? err);
    }
    if (Date.now() >= landBy) return loud(`${pr} was not seen on origin (${why}): nothing was watched. Run this again once it is merged`);
    pause(Math.min(every, 5000));
  }
  const unwatched = (result, reason, say) => {
    write({ result, reason });
    return loud(`${say}: nothing was rolled back, look at the service by hand`);
  };
  let deploy;
  try {
    deploy = deployEnd(go, commit, { every, deployMs, limitMs, read });
  } catch (err) {
    return unwatched('not-watched', String(err?.message ?? err), `whether the deploy of ${pr} ended could not be read (${String(err?.message ?? err)})`);
  }
  if (deploy.bad) {
    let now;
    try {
      now = unhealthy(d, worktree) || 'healthy, maybe still the old version';
    } catch (err) {
      now = String(err?.message ?? err);
    }
    return unwatched('deploy-failed', deploy.bad, `after ${pr} the deploy did not finish: ${deploy.bad}. The health check says now: ${now}`);
  }
  let red;
  try {
    red = watchHealth(d, go, worktree, Date.now() + watchMs, { every });
  } catch (err) {
    return unwatched('not-watched', String(err?.message ?? err), `the health check after ${pr} gave no clear answer (${String(err?.message ?? err)})`);
  }
  if (!red) {
    write({ result: 'healthy' });
    return { code: 0, line: `the service stayed healthy after ${pr}: the health check was green for ${Math.round(watchMs / 1000)} s, ${deploy.count ? 'after every check on it ended green' : `${Math.round(deployMs / 1000)} s after the merge. No check on it says the deploy ended, so this shows that the service answers, not that the new version is the one answering`}` };
  }
  write({ result: 'rolling-back', reason: red, once: true });
  let how = d.rollback;
  try {
    if (d.rollback === REVERT) how = revert(go, worktree, spent);
    else {
      holds(d, go, worktree);
      onlyThis(go, worktree);
      const why = runIn(worktree, d.rollback, 10 * 60_000);
      if (why) throw new Error(why);
    }
  } catch (err) {
    return failed(`${red} after ${pr}, and the rollback failed: ${String(err?.message ?? err).split('\n')[0]}`);
  }
  // A revert deploys as the merge did; a command may too.
  let still;
  try {
    still = watchHealth(d, go, worktree, Date.now() + deployMs + watchMs, { every, back: true });
  } catch (err) {
    still = String(err?.message ?? err);
  }
  if (still) return failed(`${red} after ${pr}, the rollback ran (${how}), and the health check is not green again (${still})`);
  write({ result: 'rolled-back', reason: red });
  return { code: 2, line: `ROLLED BACK: ${red} after ${pr}; the rollback ran (${how}) and the service is healthy again` };
}

// watchMerge() with its lines in approvals.jsonl. `rows()`: the worker's lines now; `record(line)` adds one; `lock(fn)` runs fn
// under the file's lock. The lines are `via: broker`, so none reads as an owner's decision.
export function watchGo(d, go, { worktree, worker, rows, record, lock, ...times }) {
  const base = () => ({ at: new Date().toISOString(), worker });
  const id = (kind) => `${kind}-${randomBytes(4).toString('hex')}`;
  const mine = () => rows().filter((r) => r.kind === WATCH && r.carried === go.id);
  return watchMerge(d, go, {
    ...times,
    worktree,
    rows: mine,
    write: ({ once, ...fields }) => lock(() => {
      if (once && mine().length) throw new Error(`another run already watched the merge of #${go.pr}: this one rolled nothing back`);
      record({ ...base(), id: id('watch'), kind: WATCH, by: 'judge', via: 'broker', carried: go.id, what: go.what, ...fields });
    }),
    // A revert goes onto the default branch on a go of its own, spent at once by this very push.
    spent: (commit) => lock(() => {
      const own = id('go');
      record({ ...base(), id: own, kind: 'go', head: commit, deploys: REVERT, by: 'judge', via: 'master', reverts: go.id });
      record({ ...base(), id: `${Date.now()}-${process.pid}`, kind: 'request', what: `push of the revert of #${go.pr} to ${go.into}`, decision: 'allow', by: 'master', via: 'broker', proof: 'go-merge', carried: own });
    }),
  });
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    if (process.argv[2] !== '--pin' || process.argv.length !== 4) throw new Error('usage: judge-merges.mjs --pin \'<declaration, JSON, without sha256>\'');
    const [d] = checkMerges([JSON.parse(process.argv[3])], false);
    const pin = pinned(d.repo, d);
    if (pin.problems.length) throw new Error(pin.problems.join('; '));
    process.stdout.write(`${JSON.stringify({ ...d, sha256: pin.sha256 }, null, 2)}\n`);
    process.stderr.write(`scripts it runs: ${JSON.stringify(pin.scripts, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(`judge-merges: ${err.message}\n`);
    process.exit(1);
  }
}
