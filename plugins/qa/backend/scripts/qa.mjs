#!/usr/bin/env node
// qa-backend's mechanical steps. Run from the API's repo root (or pass --root):
//   qa.mjs requirements [--file qa/requirements.md]  check the requirements file and its folder of feature files (formats.md); exit 2 when missing
//   qa.mjs bugs [--dir qa/bugs]                      check every bug report; print the line that reruns each API bug's test
//   qa.mjs init                                      make qa/api/ and qa/api/bugs/, keep .qa-backend/ out of git
//   qa.mjs target [--pr N] [--url URL]               where QA runs: --url, else the requirements' api: address
//   qa.mjs run [--pr N] [--url URL]                  run the kept checks, then the bug tests, then the contract layers
//   qa.mjs bug-test <file>… [--url URL] [--repeat N] run API tests alone (an explorer's check); N times each
//   qa.mjs report [--pr N]                           write .qa-backend/comment.md and print it
// Every command prints JSON on stdout. A failing check is a finding, never an error: run exits 0 when Hurl ran.
// Exit 2: no requirements file. Exit 3: Hurl is not installed or the API does not answer, so nothing was checked.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseBug, parseRequirements } from './lib/formats.mjs';
import { loadRequirements, requirementFiles } from '../../scripts/lib/requirements.mjs';
import { REPORT_NAME, scanBugs, skippedSection } from '../../scripts/lib/skipped-bugs.mjs';
import { addHistory, bugOutcome, count, parseHistory, readReport, replayed, requestCount, testIds, trend } from './lib/hurl.mjs';

const SELF = fileURLToPath(import.meta.url);
const PLUGIN = resolve(dirname(SELF), '..');
const { positionals, values: opt } = parseArgs({
  allowPositionals: true,
  options: { root: { type: 'string' }, file: { type: 'string' }, dir: { type: 'string' }, pr: { type: 'string' }, url: { type: 'string' }, repeat: { type: 'string' } },
});
const root = resolve(opt.root ?? process.cwd());
const out = join(root, '.qa-backend');
const print = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
const fail = (code, message, extra = {}) => {
  print({ ok: false, message, ...extra });
  process.exit(code);
};
if (opt.repeat !== undefined && positionals[0] !== 'bug-test') fail(1, '--repeat is for bug-test only: qa.mjs bug-test <file>… --repeat N');
const today = () => new Date().toLocaleDateString('sv-SE');
const reqFile = resolve(root, opt.file ?? 'qa/requirements.md');
const hasRequirements = () => requirementFiles(reqFile).length > 0;
const historyFile = join(out, 'history.jsonl');
const history = () => (existsSync(historyFile) ? parseHistory(readFileSync(historyFile, 'utf8')) : []);
const shellQuote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
// formats.mjs's rule for paths (kept byte-equal with qa-web's copy, so not exported from there).
const inRepo = (p) => typeof p === 'string' && p !== '' && !/^[/\\~]|^[a-zA-Z]:|(^|[/\\])\.\.([/\\]|$)/.test(p);
const isFile = (p) => existsSync(p) && statSync(p).isFile();
// An http(s) address for api: and --url: a plain host name or [IPv6] and a port, no user:password@ and no backslash,
// so Node's URL (the production check) and curl (Hurl) read the same host.
const HTTP = /^https?:\/\/(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d+)?(?:[/?#]\S*)?$/;
// A host as the production check compares it: lower case, no trailing dot.
const hostKey = (h) => h.toLowerCase().replace(/\.(?=$|:)/, '');
const API_DIR = join('qa', 'api');
const BUG_DIR = join('qa', 'api', 'bugs');

// The requirements file, with qa-backend's own front matter keys checked (formats.md, "How API QA runs").
function requirements() {
  const set = loadRequirements(reqFile, parseRequirements);
  if (!set) fail(2, `no requirements file at ${reqFile}: ask the user what the API must do and its acceptance criteria, then write it in the format of ${join(PLUGIN, 'formats.md')}`);
  const { data, problems } = set;
  const m = data.meta;
  if (m.api !== undefined && !HTTP.test(m.api)) problems.push(`api "${m.api}" is not an http(s) address with a plain host (no user@, no backslash), such as http://localhost:4010`);
  if (m['api-start'] !== undefined && (typeof m['api-start'] !== 'string' || !m['api-start'])) problems.push('api-start must be one command on one line, such as npm run api');
  for (const k of ['contract', 'api-variables']) {
    if (m[k] === undefined) continue;
    if (!inRepo(m[k])) problems.push(`${k} "${m[k]}" must be one path inside the repo, such as ${k === 'contract' ? 'openapi.yaml' : 'qa/api/local.env'}`);
    else if (k === 'contract' && !isFile(join(root, m[k]))) problems.push(`contract ${m[k]} does not exist`);
    // The target is --url or api:, which the production check reads; a base_url in the file would go round it.
    else if (k === 'api-variables' && isFile(join(root, m[k])) && /^\s*base_url\s*[=:]/m.test(readFileSync(join(root, m[k]), 'utf8'))) problems.push(`api-variables ${m[k]} sets base_url: the address comes from api: or --url only, so the production check sees it`);
  }
  if (m.production !== undefined && !(Array.isArray(m.production) && m.production.every((h) => /^[\w.-]+(:\d+)?$/.test(h)))) problems.push('production must be a list of host names, such as [api.example.com]');
  return { file: reqFile, ...(set.files.join() !== reqFile && { files: set.files }), ...data, checks: [...data.criteria, ...data.matrix.cells], problems };
}

function bugs() {
  const dir = resolve(root, opt.dir ?? 'qa/bugs');
  if (!existsSync(dir)) return [];
  const num = (f) => Number(/^BUG-(\d+)/.exec(f)[1]);
  const seen = new Map();
  return readdirSync(dir).filter((f) => REPORT_NAME.test(f)).sort((a, b) => num(a) - num(b) || a.localeCompare(b)).map((f) => {
    const { data, problems } = parseBug(readFileSync(join(dir, f), 'utf8'));
    const id = data.meta.id;
    if (id && id !== `BUG-${num(f)}`) problems.push(`id ${id} does not match the file name ${f}`);
    if (id && seen.has(id)) problems.push(`${id} is also used by ${seen.get(id)}`);
    if (id) seen.set(id, f);
    const t = data.meta.test;
    if (t !== undefined && typeof t !== 'string') problems.push('test must be one path, such as qa/api/bugs/BUG-3-other-order.hurl');
    else if (typeof t === 'string') {
      if (!inRepo(t)) problems.push(`test "${t}" must be a path inside the repo, such as qa/api/bugs/BUG-3-other-order.hurl`);
      else if (data.meta.status === 'open' && !isFile(join(root, t))) problems.push(`test ${t} does not exist: write the regression test (formats.md) before the report, or fix the path`);
    }
    return { file: join(dir, f), ...data, api: typeof t === 'string' && /\.hurl$/.test(t), problems };
  });
}
// The reports bugs() does not read, and the next free number over read and unread alike (#1347).
const scan = () => scanBugs(root, resolve(root, opt.dir ?? 'qa/bugs'), resolve(root, BUG_DIR));

function init() {
  const written = [];
  for (const d of [API_DIR, BUG_DIR]) {
    if (!existsSync(join(root, d))) {
      mkdirSync(join(root, d), { recursive: true });
      written.push(join(root, d));
    }
  }
  // .qa-backend/ holds Hurl's and Schemathesis's reports, which keep response bodies verbatim: never committed.
  const ignore = join(root, '.gitignore');
  const cur = existsSync(ignore) ? readFileSync(ignore, 'utf8') : '';
  if (!/^\/?\.qa-backend\/?$/m.test(cur)) {
    appendFileSync(ignore, `${cur && !cur.endsWith('\n') ? '\n' : ''}.qa-backend/\n`);
    written.push(ignore);
  }
  return { ok: true, written };
}

// Where QA runs: --url, else api:. A host named in production: is read-only: the suite writes, so it never runs there.
function target(meta) {
  const url = opt.url ?? meta.api;
  if (url !== undefined && !HTTP.test(url)) fail(1, `--url needs an http(s) address with a plain host (no user@, no backslash), got "${url}"`);
  const u = url && new URL(url);
  const production = Boolean(u && [].concat(meta.production ?? []).some((h) => [u.host, u.hostname].map(hostKey).includes(hostKey(h))));
  // The commit checked out at the root; a folder inside a bigger repo (or none) names no commit of its own.
  const git = spawnSync('git', ['rev-parse', '--show-toplevel', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout?.trim().split('\n') ?? [];
  const sha = git[0] && realpathSync(git[0]) === realpathSync(root) ? /^[0-9a-f]{40}$/.exec(git[1] ?? '')?.[0] : undefined;
  return { url: url?.replace(/\/+$/, ''), production, start: meta['api-start'], sha, pr: opt.pr };
}

const answers = async (url) => {
  try {
    await fetch(url, { method: 'GET', signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
};

// The API, started with api-start: when it does not answer yet; stopped when the command ends, however it ends.
async function upServer(where) {
  if (await answers(where.url)) return null;
  if (!where.start) fail(3, `the API does not answer at ${where.url} and the requirements have no api-start: to start it: start it, or add api-start:`);
  // A signal ends node without its exit handlers, and the API is in a group of its own, so it ran on (#1201). While Hurl
  // runs (spawnSync) the signal is taken when Hurl ends.
  for (const [sig, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) process.once(sig, () => process.exit(code));
  const child = spawn(where.start, { cwd: root, shell: true, detached: true, stdio: ['ignore', 2, 2] });
  const stop = () => {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {}
  };
  process.on('exit', stop);
  for (const end = Date.now() + 60000; Date.now() < end; ) {
    if (await answers(where.url)) return child;
    if (child.exitCode !== null || child.signalCode !== null) fail(3, `api-start "${where.start}" ended (${child.signalCode ?? `exit ${child.exitCode}`}) before the API answered at ${where.url}; its output is above`);
    await new Promise((ok) => setTimeout(ok, 500));
  }
  fail(3, `the API did not answer at ${where.url} within 60 seconds of api-start "${where.start}"`);
}

const hurlVersion = () => {
  const r = spawnSync('hurl', ['--version'], { encoding: 'utf8' });
  return r.status === 0 ? /hurl (\d+\.\d+\.\d+)/.exec(r.stdout)?.[1] ?? 'unknown' : null;
};

// Everything run and bug-test share: checked requirements, Hurl, a target that is not production, an API that answers.
async function prepare() {
  const req = requirements();
  if (req.problems.length) fail(1, 'the requirements file has problems; fix them first', { problems: req.problems });
  const hurl = hurlVersion();
  if (!hurl) fail(3, 'Hurl is not installed, so no API check can run. It is a free command-line tool (Apache-2.0): install it as a setup step (brew install hurl, or a release from hurl.dev), then run QA again.');
  const where = target(req.meta);
  if (!where.url) fail(1, 'no address to test: add "api: http://localhost:<port>" to the requirements front matter, or pass --url');
  if (where.production) fail(1, `${where.url} is listed under production: the suite creates records, so it never runs there. Run it on a local or staging API; on production only read-only checks by hand (GET, HEAD).`);
  init();
  mkdirSync(out, { recursive: true });
  const server = await upServer(where);
  return { req, meta: req.meta, where, hurl, started: Boolean(server) };
}

// One Hurl run of `files` (paths from the repo root) into .qa-backend/<name>/: their results, each with the ids it names.
function hurlRun(ctx, files, name, extra = []) {
  const dir = join(out, name);
  rmSync(dir, { recursive: true, force: true });
  if (!files.length) return [];
  const vars = ctx.meta['api-variables'];
  const args = ['--test', '--jobs', '1', '--no-color', '--report-json', dir, '--variable', `base_url=${ctx.where.url}`, ...(vars ? ['--variables-file', join(root, vars)] : []), ...extra, ...files];
  const r = spawnSync('hurl', args, { cwd: root, stdio: ['ignore', 2, 2] });
  const report = join(dir, 'report.json');
  if (!existsSync(report)) fail(1, `Hurl wrote no report (exit ${r.status}); its output is above`);
  const texts = new Map(files.map((f) => [f, readFileSync(join(root, f), 'utf8')]));
  const got = readReport(JSON.parse(readFileSync(report, 'utf8')), (f) => requestCount(texts.get(normalize(f)) ?? '')).map((t) => ({ ...t, file: normalize(t.file) }));
  // A file Hurl left out of its report did not run: a failure, never a silent gap in the count.
  const named = new Set(got.map((t) => t.file));
  for (const f of files) if (!named.has(f)) got.push({ file: f, status: 'failed', failedAt: 'run', error: "not in Hurl's report" });
  return got.map((t) => ({ ...t, ids: testIds(t.file, texts.get(t.file) ?? '') }));
}

// The .hurl files under a folder, as paths from the repo root, sorted; `skip` is a folder left out.
function hurlFiles(dir, skip) {
  const found = [];
  const walk = (d) => {
    for (const e of existsSync(join(root, d)) ? readdirSync(join(root, d), { withFileTypes: true }) : []) {
      const p = join(d, e.name);
      if (e.isDirectory() && p !== skip) walk(p);
      else if (e.isFile() && e.name.endsWith('.hurl')) found.push(p);
    }
  };
  walk(dir);
  return found.sort();
}

// The contract layers, each only when its tool is installed (never installed here) and report-only.
function layers(ctx) {
  const contract = ctx.meta.contract;
  const has = (cmd) => spawnSync(cmd, ['--version'], { encoding: 'utf8' }).status === 0;
  const res = {};
  if (!contract) return { breaking: { on: false, why: 'no contract: in the requirements' }, fuzz: { on: false, why: 'no contract: in the requirements' } };
  // Breaking changes against the default branch's contract (oasdiff, Apache-2.0).
  if (!has('oasdiff')) res.breaking = { on: false, why: 'oasdiff is not installed' };
  else {
    const base = spawnSync('git', ['show', `origin/HEAD:./${contract}`], { cwd: root, encoding: 'utf8' });
    if (base.status !== 0) res.breaking = { on: false, why: `no ${contract} on the default branch (origin/HEAD) to compare with` };
    else {
      writeFileSync(join(out, 'contract-base'), base.stdout);
      // --fail-on ERR: exit 1 when a change breaks a client; the text is kept for the report.
      const d = spawnSync('oasdiff', ['breaking', join(out, 'contract-base'), join(root, contract), '--fail-on', 'ERR'], { cwd: root, encoding: 'utf8' });
      writeFileSync(join(out, 'breaking.txt'), `${d.stdout ?? ''}${d.stderr ?? ''}`);
      // Exit 1 is a breaking change; any other failure is oasdiff not running (a spec it cannot read), never "breaks".
      res.breaking = d.status === 0 || d.status === 1 ? { on: true, breaks: d.status === 1, file: relative(root, join(out, 'breaking.txt')) } : { on: false, why: `oasdiff did not run (exit ${d.status ?? d.signal}), see ${relative(root, join(out, 'breaking.txt'))}` };
    }
  }
  // Generated requests from the contract (Schemathesis, MIT): its own checks, auth from the repo's schemathesis.toml.
  if (!has('schemathesis')) res.fuzz = { on: false, why: 'schemathesis is not installed' };
  else {
    const dir = join(out, 'schemathesis');
    const r = spawnSync('schemathesis', ['run', join(root, contract), '--url', ctx.where.url, '--report', 'junit', '--report-dir', dir, '--max-examples', '50'], { cwd: root, stdio: ['ignore', 2, 2] });
    res.fuzz = { on: true, exitCode: r.status, report: relative(root, dir) };
  }
  return res;
}

async function run() {
  const ctx = await prepare();
  const before = existsSync(join(out, 'run.json')) ? JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')) : null;
  rmSync(join(out, 'run.json'), { force: true });
  if (before && String(before.pr ?? '') !== String(ctx.where.pr ?? '')) for (const f of ['review.md', 'explore.md', 'proposed.md']) rmSync(join(out, f), { force: true });
  const checks = hurlRun(ctx, hurlFiles(API_DIR, BUG_DIR), 'checks');
  // Each bug test runs against the report that names it: only open and fixed reports' tests run.
  const reports = bugs().filter((b) => !b.problems.length && b.api && b.meta.status !== 'wontfix');
  const byTest = new Map(reports.map((b) => [normalize(b.meta.test), b]));
  const bugFiles = hurlFiles(BUG_DIR);
  const bugRun = hurlRun(ctx, bugFiles.filter((f) => byTest.has(f)), 'bugs');
  const bugTests = bugRun.map((t) => ({ ...t, bug: byTest.get(t.file).meta.id, outcome: bugOutcome(t, byTest.get(t.file)) }));
  const orphans = bugFiles.filter((f) => !byTest.has(f));
  const contract = layers(ctx);
  const summary = count(checks, bugTests);
  const replay = replayed(ctx.req.checks.map((c) => c.id), checks, bugTests);
  const record = { ...ctx.where, date: today(), hurl: ctx.hurl, started: ctx.started, checks, bugTests, orphans, layers: contract, summary };
  writeFileSync(join(out, 'run.json'), JSON.stringify(record, null, 2));
  writeFileSync(historyFile, addHistory(history(), { date: record.date, sha: record.sha, pr: record.pr, ...summary, untested: replay.none.length }).map((e) => JSON.stringify(e)).join('\n') + '\n');
  const { skipped } = scan();
  return { ok: true, ...(skipped.length && { skipped }), summary, replayed: replay, failing: [...checks.filter((t) => t.status !== 'passed'), ...bugTests.filter((b) => ['regressed', 'broken', 'resolved'].includes(b.outcome))], ...(orphans.length && { orphans }), layers: contract };
}

// An explorer's check of the tests it wrote, alone: a bug's test must fail at its check; a kept check must pass.
async function bugTest() {
  const files = positionals.slice(1).map((f) => relative(root, resolve(root, f)) || f);
  if (!files.length) fail(1, 'usage: qa.mjs bug-test <test file>…');
  for (const f of files) if (!inRepo(f) || !isFile(join(root, f)) || !f.endsWith('.hurl')) fail(1, `${f} is not a .hurl file inside the repo`);
  const n = opt.repeat;
  if (n !== undefined && !/^([1-9]|1\d|20)$/.test(n)) fail(1, `--repeat takes a count from 1 to 20, got "${n}"`);
  const ctx = await prepare();
  // --repeat runs the whole list n times: each result is one file's run, so a test that passes once in five shows.
  // Its report holds response bodies: removed however the command ends (fail() exits).
  const dir = `bug-test-${process.pid}`;
  process.on('exit', () => rmSync(join(out, dir), { recursive: true, force: true }));
  const tests = hurlRun(ctx, files, dir, n ? ['--repeat', n] : []);
  return { ok: true, tests: tests.map(({ file, ids, status, failedAt, error }) => ({ file, ids, status, failedAt, error })) };
}

function report() {
  const runFile = join(out, 'run.json');
  if (!existsSync(runFile)) fail(1, 'no QA run yet: run `qa.mjs run` first');
  const r = JSON.parse(readFileSync(runFile, 'utf8'));
  if (opt.pr && r.pr && String(r.pr) !== String(opt.pr)) fail(1, `the last QA run was for PR ${r.pr}, not ${opt.pr}: run \`qa.mjs run --pr ${opt.pr}\` first`);
  const read = (f) => (existsSync(join(out, f)) ? readFileSync(join(out, f), 'utf8').trim() : '');
  const all = bugs();
  const reports = new Map(all.filter((b) => !b.problems.length).map((b) => [b.meta.id, b]));
  const s = r.summary;
  const lines = [`## QA (API) ${r.sha ? `on ${r.sha.slice(0, 7)}` : ''}`.trim(), '', `Against ${r.url}, from the requirements, not the code. Report only: this never blocks the merge.`, '', `**${s.passed} passed, ${s.failed} failed**, ${s.known} known bug${s.known === 1 ? '' : 's'} still open, ${s.resolved} that look fixed.`];
  const t = trend(history());
  if (t) lines.push('', `Trend: ${t}`);
  const bad = r.checks.filter((c) => c.status !== 'passed');
  if (bad.length) lines.push('', '### Failing checks', ...bad.map((c) => `- \`${c.file}\` (${c.ids.join(', ') || 'no criterion'}): ${c.error.split('\n')[0]}`));
  const open = r.bugTests.filter((b) => b.outcome !== 'passed');
  if (open.length) {
    lines.push('', '### Bugs', '| Bug | Severity | Criteria | Now |', '|---|---|---|---|');
    const word = { known: 'still there', resolved: 'test passes: looks fixed', regressed: '**came back**', broken: 'its test broke before the check' };
    for (const b of open) {
      const m = reports.get(b.bug)?.meta ?? {};
      lines.push(`| ${b.bug} ${m.title ?? ''} | ${m.severity ?? ''} | ${[].concat(m.criteria ?? []).join(', ')} | ${word[b.outcome] ?? b.outcome} |`);
    }
    for (const b of open) {
      const rep = reports.get(b.bug);
      if (rep?.meta.status === 'open' && (rep.meta.found === r.date || (r.pr && String(rep.meta.pr) === String(r.pr)))) lines.push('', `<details><summary>${b.bug} steps</summary>`, '', rep.sections.steps, '', `**Expected:** ${rep.sections.expected}`, '', `**Actual:** ${rep.sections.actual}`, '', '</details>');
    }
  }
  const layer = (k, l) => (l.on ? `- ${k}: ${k === 'breaking' ? `${l.breaks ? '**breaks a client**' : 'no breaking change'} against the default branch's contract (oasdiff, ${l.file})` : `Schemathesis ${l.exitCode === 0 ? 'found nothing' : `found failures (${l.report}); each real one becomes a bug with its own test`}`}` : `- ${k}: not run, ${l.why}`);
  lines.push('', '### Contract', ...Object.entries(r.layers).map(([k, l]) => layer(k, l)));
  for (const [f, title] of [['review.md', 'Against the requirements'], ['explore.md', 'Explored by hand'], ['proposed.md', 'Proposed criteria (for the requirements owner)']]) if (read(f)) lines.push('', `### ${title}`, '', read(f));
  const { skipped } = scan();
  lines.push(...skippedSection(skipped));
  const body = lines.join('\n') + '\n';
  writeFileSync(join(out, 'comment.md'), body);
  return { ok: true, ...(skipped.length && { skipped }), comment: join(out, 'comment.md'), summary: s, invalidBugs: all.filter((b) => b.problems.length).map((b) => ({ file: b.file, problems: b.problems })), body };
}

const commands = {
  requirements: () => {
    const r = requirements();
    return { ok: !r.problems.length, ...r };
  },
  // rerun: the line that runs an API bug's test as qa-backend does (base_url, variables), for a developer's check.
  bugs: () => {
    const b = bugs();
    const { next, skipped } = scan();
    return { ok: !skipped.length && b.every((x) => !x.problems.length), next: `BUG-${next}`, ...(skipped.length && { skipped }), bugs: b.map(({ file, meta, api, problems }) => ({ file, id: meta.id, status: meta.status, problems, ...(api && !problems.some((p) => p.startsWith('test ')) && { rerun: `node ${shellQuote(SELF)} bug-test ${shellQuote(meta.test)}` }) })) };
  },
  init,
  target: () => target(hasRequirements() ? requirements().meta : {}),
  run,
  'bug-test': bugTest,
  report,
};
const cmd = commands[positionals[0]];
if (!cmd) fail(1, `usage: qa.mjs ${Object.keys(commands).join('|')} [options]; see the top of ${SELF}`);
const result = await cmd();
print(result);
if (result.ok === false) process.exitCode = 1;
process.exit();
