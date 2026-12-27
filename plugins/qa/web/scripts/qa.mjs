#!/usr/bin/env node
// qa-web's mechanical steps. Run from the web app's repo root (or pass --root):
//   qa.mjs requirements [--file qa/requirements.md]  check the requirements file and its folder of feature files (formats.md); exit 2 when missing
//   qa.mjs bugs [--dir qa/bugs]                      check every bug report; print the line that reruns each one's test
//   qa.mjs map                                       check the feature map (qa/feature-map.md); list its stale and broken
//                                                    entries and the checks no entry names
//   qa.mjs init [--refresh]                          write playwright.qa-web.config.mjs and qa/qa-web-ui.spec.mjs if missing;
//                                                    --refresh replaces older ones, keeping each under .qa-web/old/
//   qa.mjs target [--pr N | --preview URL]           where QA runs: preview deploy, else the local dev server
//   qa.mjs run [--pr N | --preview URL] [--accept-ui | --rebaseline]
//                                                    run the repo's Playwright suite plus the UI checks, then the bug tests
//   qa.mjs bug-test <file>… [--repeat-each N]        run bug regression tests alone (an explorer's check); N times each
//   qa.mjs report [--pr N]                           write .qa-web/comment.md (always within GitHub's comment limit;
//                                                    the whole report in .qa-web/report.md when cut); print it and the images to attach
// Every command prints JSON on stdout. A failing check is a finding, never an error: run exits 0 when Playwright ran.
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { loadFeatureMap } from './lib/feature-map.mjs';
import { parseBug, parseRequirements } from './lib/formats.mjs';
import { addHistory, bugTitle, parseHistory, compose, COMMENT_LIMIT, count, flatten, historyEntry, openBugFailure, platforms, replayed, UI_LAYERS } from './lib/report.mjs';
import { loadRequirements, requirementFiles } from '../../scripts/lib/requirements.mjs';
import { REPORT_NAME, scanBugs, skippedSection } from '../../scripts/lib/skipped-bugs.mjs';
import { envFor, findPreview, localTarget, optionalLayers, playwrightAtLeast, playwrightCli, playwrightModule, repoConfig, scriptHint, shellQuote } from './lib/target.mjs';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { positionals, values: opt } = parseArgs({
  allowPositionals: true,
  options: { root: { type: 'string' }, file: { type: 'string' }, dir: { type: 'string' }, pr: { type: 'string' }, preview: { type: 'string' }, 'accept-ui': { type: 'boolean' }, rebaseline: { type: 'boolean' }, refresh: { type: 'boolean' }, 'repeat-each': { type: 'string' } },
});
const root = resolve(opt.root ?? process.cwd());
const out = join(root, '.qa-web');
const print = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
const fail = (code, message, extra = {}) => { print({ ok: false, message, ...extra }); process.exit(code); };
// --repeat-each belongs to bug-test; anywhere else it would be taken and do nothing.
if (opt['repeat-each'] !== undefined && positionals[0] !== 'bug-test') fail(1, '--repeat-each is for bug-test only: qa.mjs bug-test <file>… --repeat-each N');
const plainText = (s) => s.replace(/\u001b\[[0-9;]*m/g, '');
const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD, the local date an explorer writes

const CONFIG = 'playwright.qa-web.config.mjs';
const UI_SPEC = join('qa', 'qa-web-ui.spec.mjs');
// The generated files carry a version on their first line; an older one lacks what this qa-web passes to it.
const VERSION = { [CONFIG]: /qa-web config (\d+)/, [UI_SPEC]: /qa-web UI spec (\d+)/ };
// Each file's own version: the UI spec went to 3 with the optional performance and security layers, and to 4 with the
// page-error check, the wider axe rules, three Lighthouse runs and ui-tolerance, to 5 with settle() failing on a
// closed page or browser and naming it, and to 6 with hide:; the config to 3 with traces, and to 4 with a CommonJS
// repo config unwrapped from its { default } (#930).
const CURRENT = { [CONFIG]: 4, [UI_SPEC]: 6 };
const reqFile = resolve(root, opt.file ?? 'qa/requirements.md');
const hasRequirements = () => requirementFiles(reqFile).length > 0;
const historyFile = join(out, 'history.jsonl');
// The runs so far, oldest first; a line that does not read (a hand edit, a cut write) is left out.
const history = () => (existsSync(historyFile) ? parseHistory(readFileSync(historyFile, 'utf8')) : []);

function requirements() {
  const file = reqFile;
  const set = loadRequirements(file, parseRequirements);
  if (!set) fail(2, `no requirements file at ${file}: ask the user for the requirements and acceptance criteria, then write it in the format of ${join(PLUGIN, 'formats.md')}`);
  const { data, problems } = set;
  // Checked here, not in formats.mjs (kept byte-equal with dev-web's copy): the share of a screenshot's pixels that may
  // differ. Above a tenth, a real change to a page would pass unseen.
  const tol = data.meta?.['ui-tolerance'];
  if (tol !== undefined && !(/^(0|0?\.\d+)$/.test(String(tol)) && Number(tol) <= 0.1)) problems.push(`ui-tolerance "${tol}" must be a share of the pixels from 0 to 0.1, such as 0.01`);
  // ui: off turns the UI checks off (#931): for a site whose pages reach a service that only the repo's own suite mocks.
  const ui = data.meta?.ui;
  if (ui !== undefined && ui !== 'on' && ui !== 'off') problems.push(`ui ${JSON.stringify(ui)} must be on or off`);
  if (ui === 'off' && data.meta.pages !== undefined) problems.push('pages are never visited with ui: off: drop one of them');
  // hide: is a list like mask:, but each selector goes into a stylesheet, so it is CSS: it cannot close or open a rule,
  // and Playwright's own selectors (text=, >>, :has-text()), which mask: takes, mean nothing to the browser there. A
  // page such as /customers/{customer.id} has braces of its own, so only the part after the page is read.
  const hide = data.meta?.hide;
  if (typeof hide === 'string') problems.push('hide must be a list, such as [.now-line]');
  else for (const h of [].concat(hide ?? [])) {
    const css = String(h).startsWith('/') ? String(h).replace(/^\S+\s*/, '') : String(h);
    if (String(h).startsWith('/') && !css) problems.push(`hide "${h}" names a page but no selector: "/page selector"`);
    else if (/[{};]|\/\*/.test(css)) problems.push(`hide "${h}" must be a CSS selector, without { } ; or a comment`);
    else if (/>>|^[\w-]+=|^\/\/|:(has-text|text|text-is|text-matches|visible|nth-match|left-of|right-of|above|below|near)\b/.test(css)) problems.push(`hide "${h}" must be a CSS selector: Playwright's own selectors (text=, >>, :has-text()) work in mask: only`);
  }
  // checks: what a test names in its title and QA tracks one by one, the criteria and the role matrix's cells.
  return { file, ...(set.files.join() !== reqFile && { files: set.files }), ...data, checks: [...data.criteria, ...data.matrix.cells], problems };
}

// formats.mjs's rule for paths in a report (kept byte-equal with dev-web's copy, so not exported from there).
const inRepo = (p) => typeof p === 'string' && p !== '' && !/^[/\\~]|^[a-zA-Z]:|(^|[/\\])\.\.([/\\]|$)/.test(p);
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
    // A report stands on its regression test: an open one naming a test that was never written guards nothing. A fixed
    // or wontfix report may have had its test renamed or dropped since.
    const t = data.meta.test;
    if (t !== undefined && typeof t !== 'string') problems.push('test must be one path, such as qa/bugs/BUG-3-no-phone.qa.ts');
    else if (typeof t === 'string') {
      if (!inRepo(t)) problems.push(`test "${t}" must be a path inside the repo, such as qa/bugs/BUG-3-no-phone.qa.ts`);
      else if (data.meta.status === 'open' && (!existsSync(join(root, t)) || !statSync(join(root, t)).isFile())) problems.push(`test ${t} does not exist: write the regression test (formats.md) before the report, or fix the path`);
    }
    // A video is uploaded with the PR comment like a screenshot: one .webm or .mp4 file inside the repo.
    const v = data.meta.video;
    if (v !== undefined && !(inRepo(v) && /\.(webm|mp4)$/i.test(v))) problems.push('video must be one .webm or .mp4 file inside the repo, such as qa/bugs/BUG-3.webm');
    return { file: join(dir, f), ...data, problems };
  });
}
// The feature map (formats.md), checked against the requirements when there is a file.
const featureMap = () => loadFeatureMap(root, { checks: hasRequirements() ? requirements().checks.map((c) => c.id) : null, today: today(), on: 'site' });
// The reports bugs() does not read, and the next free number over read and unread alike (#1347).
const scan = () => scanBugs(root, resolve(root, opt.dir ?? 'qa/bugs'));

// The generated files older than this qa-web writes.
const older = () => Object.entries(VERSION).flatMap(([file, re]) => {
  const p = join(root, file);
  if (!existsSync(p)) return [];
  const v = Number(re.exec(readFileSync(p, 'utf8').slice(0, 300))?.[1] ?? 1);
  return v < CURRENT[file] ? [{ file, version: v }] : [];
});

function init() {
  const qa = join(root, 'qa');
  mkdirSync(qa, { recursive: true });
  // init --refresh: an older generated file moves to .qa-web/old/v<its version>/ (kept to read its hand edits from) and
  // is written anew. Only init refreshes: a run must stop at an older file, so its hand edits are moved first.
  const replaced = opt.refresh && positionals[0] === 'init' && older().map(({ file, version }) => {
    const old = join(out, 'old', `v${version}`, file);
    mkdirSync(dirname(old), { recursive: true });
    renameSync(join(root, file), old);
    return { file: join(root, file), old };
  });
  const written = [];
  const config = join(root, CONFIG);
  if (!existsSync(config)) {
    const base = repoConfig(root);
    // With a repo config, a missing testDir means Playwright's default, the config's own folder; without one, a guess.
    const e2e = base ? '.' : ['e2e', 'tests/e2e', 'qa/e2e'].find((d) => existsSync(join(root, d))) ?? 'qa/e2e';
    const text = readFileSync(join(PLUGIN, 'templates', 'qa-web.config.mjs'), 'utf8')
      .replace('/*BASE_IMPORT*/', base ? `import repoConfig from ${JSON.stringify(`./${base}`)};\nconst base = repoConfig.default ?? repoConfig;` : 'const base = {};')
      .replace('/*E2E_DIR*/', JSON.stringify(e2e));
    writeFileSync(config, text);
    written.push(config);
  }
  const spec = join(qa, 'qa-web-ui.spec.mjs');
  if (!existsSync(spec)) { copyFileSync(join(PLUGIN, 'templates', 'qa-web-ui.spec.mjs'), spec); written.push(spec); }
  mkdirSync(join(qa, 'e2e'), { recursive: true });
  const ignore = join(root, '.gitignore');
  const cur = existsSync(ignore) ? readFileSync(ignore, 'utf8') : '';
  if (!/^\/?\.qa-web\/?$/m.test(cur)) {
    appendFileSync(ignore, `${cur && !cur.endsWith('\n') ? '\n' : ''}.qa-web/\n`);
    written.push(ignore);
  }
  // A refresh to bug-tests' places (config 3) leaves an open bug's test kept elsewhere, such as e2e/bug-<n>-*.spec.ts
  // marked test.fail(), to the repo's own suite: said here, and by the run when it then runs nowhere (#534).
  const mode = replaced?.length && hasRequirements() ? requirements().meta['bug-tests'] ?? 'own' : null;
  const elsewhere = mode === 'own' ? bugs().filter((b) => b.meta.status === 'open' && typeof b.meta.test === 'string' && !ownPlace(b.meta.test)).map((b) => b.meta.test) : [];
  const notes = elsewhere.length ? [`${elsewhere.length} open bug test${elsewhere.length === 1 ? ' is' : 's are'} outside qa/bugs/ (${elsewhere.slice(0, 3).join(', ')}${elsewhere.length > 3 ? ', …' : ''}). With \`bug-tests: own\` (the default) the bug run takes only qa/bugs/*.qa.ts, so ${elsewhere.length === 1 ? 'it runs' : 'they run'} only where the repo's own suite picks ${elsewhere.length === 1 ? 'it' : 'them'} up. For specs marked test.fail() in the repo's e2e folder, set \`bug-tests: expected-fail\` in the requirements front matter; or for each, ${MOVE}. \`qa.mjs run\` names any open bug whose test ran nowhere (run.notRun).`] : [];
  const { skipped } = scan();
  return { written, ...(replaced && { replaced }), baseConfig: repoConfig(root), ...(notes.length && { notes }), ...(skipped.length && { skipped }) };
}

function target(meta) {
  if (opt.preview) {
    if (!/^https?:\/\/\S+$/.test(opt.preview)) fail(1, `--preview needs an http(s) address, got "${opt.preview}"`);
    return { kind: 'preview', url: opt.preview, pr: opt.pr };
  }
  let sha;
  if (opt.pr) {
    try {
      const p = findPreview(opt.pr, root);
      if (p.url) return { kind: 'preview', url: p.url, sha: p.sha, pr: opt.pr, environment: p.environment };
      sha = p.sha;
    } catch (e) {
      process.stderr.write(`qa-web: could not look up a preview deploy (${e.message.split('\n')[0]}); using the local dev server\n`);
    }
  }
  // A local run tests what is checked out here, so that is the commit it names.
  const head = /^[0-9a-f]{40}$/.exec(spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout?.trim() ?? '')?.[0];
  if (sha && head && sha !== head) process.stderr.write(`qa-web: PR ${opt.pr}'s head is ${sha.slice(0, 7)} but ${head.slice(0, 7)} is checked out here; QA tests what is checked out (gh pr checkout ${opt.pr})\n`);
  return { kind: 'local', ...localTarget(root, meta), sha: head, ...(sha && sha !== head && { prHead: sha }), pr: opt.pr };
}

// The settings the generated config and UI spec read (QA_WEB_SETTINGS), from the requirements front matter.
const settings = (meta, layers = {}) => ({
  auth: meta.auth,
  storageState: meta['storage-state'],
  values: meta.values && join(root, meta.values),
  mask: meta.mask && [].concat(meta.mask),
  hide: meta.hide && [].concat(meta.hide),
  clock: meta.clock,
  ...(meta['ui-tolerance'] !== undefined && { uiTolerance: Number(meta['ui-tolerance']) }),
  bugTests: meta['bug-tests'] ?? 'own',
  ...(meta.ui === 'off' && { uiOff: true }),
  serverFile: join(out, 'server.json'),
  layers: Object.fromEntries(Object.entries(layers).map(([k, v]) => [k, v.on])),
});

// Everything run and bug-test share: the checked requirements, Playwright, current generated files, the target, the
// environment, and a browser that starts.
function prepare() {
  const req = requirements();
  if (req.problems.length) fail(1, 'the requirements file has problems; fix them first', { problems: req.problems });
  const cli = playwrightCli(root);
  if (!cli) fail(3, 'Playwright is not installed in this repo. Adding it is a new dependency: ask the user, then `npm i -D @playwright/test` and `npx playwright install chromium`.');
  init();
  // A version 1 config seen on a real project had a sign-in project and a bug project added by hand, both of which the
  // front matter now covers: the refusal says what replaces each and the one command that refreshes the files.
  const stale = older();
  if (stale.length) {
    const { file, version } = stale[0];
    fail(1, `${file} was written by an older qa-web (version ${version}; this one writes ${CURRENT[file]}). Run \`qa.mjs init --refresh\`: it writes the current files and keeps the old ones under .qa-web/old/. Then move each hand edit of the old file into the requirements front matter (formats.md, "How QA runs"): a sign-in setup project or storageState → auth: and storage-state:; a project or folder for bug tests → bug-tests: (e2e/bug-<n>-*.spec.ts marked test.fail() → bug-tests: expected-fail); environment or webServer env → env: or env-file:; a wrapper command → test:; covered, hidden or frozen content → mask:, hide: and clock:. Commit the new files with the QA changes: they are QA's files.`, { older: stale });
  }
  const where = target(req.meta);
  if (where.kind === 'local' && !where.start && !repoConfig(root)) fail(1, 'no way to start the dev server: add "start:" to the requirements front matter or a "dev" script to package.json');
  let env;
  try { env = envFor(root, req.meta, process.env); } catch (e) { fail(1, e.message); }
  const uiOff = req.meta.ui === 'off';
  const rewrite = Boolean(opt['accept-ui'] || opt.rebaseline);
  env.QA_WEB_PAGES = JSON.stringify(req.meta.pages ?? ['/']);
  if (where.kind === 'preview') env.QA_WEB_PREVIEW_URL = where.url;
  else {
    if (where.url) env.QA_WEB_URL = where.url;
    if (where.start) env.QA_WEB_START = where.start;
  }
  mkdirSync(out, { recursive: true });
  preflight(env);
  // The UI spec holds the performance and security looks too, so ui: off turns them off with it.
  const layers = uiOff
    ? Object.fromEntries(UI_LAYERS.map((k) => [k, { on: false, why: 'ui: off in the requirements; the repo\'s own suite, with its mocks, covers the pages' }]))
    : optionalLayers(root, where.url, { rewrite });
  return { req, meta: req.meta, cli, where, env, layers, qa: settings(req.meta, layers) };
}

// One Chromium launch before the run: a missing browser fails here in a second, not once per test after a full run.
function preflight(env) {
  const mod = playwrightModule(root);
  // The launch error's message goes to stdout: stderr starts with whatever came first, such as a DEBUG=pw:* line or
  // Node's banner for an uncaught error, not the error itself.
  const code = `try { const m = await import(${JSON.stringify(pathToFileURL(mod).href)}); const b = await (m.chromium ?? m.default.chromium).launch(); await b.close(); } catch (e) { process.stdout.write(String(e?.message ?? e)); process.exit(1); }`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, env, encoding: 'utf8', timeout: 120_000 });
  if (r.status === 0) return;
  const why = (r.stdout || r.stderr || r.error?.message || '').split('\n').find((l) => /\S/.test(l) && !/^\s+at /.test(l))?.trim() ?? `exit ${r.status}`;
  if (/Executable doesn't exist/.test(`${r.stdout}${r.stderr}`)) {
    fail(3, 'Playwright\'s browser is not installed for the version this repo uses. Installing it is a setup step like `npm ci`: run `npx playwright install chromium`, then run QA again.', { error: why });
  }
  fail(3, `Chromium does not start, so no check can run: ${why}`, { error: why });
}

// One Playwright run of the qa-web config. Phase main runs the repo's suite and the UI checks; bugs the bug tests.
// The repo's own test command (`test:` in the requirements) runs it when given, so whatever that command sets up
// (an env file, a wrapper) is there.
// optional: a run that writes no results returns null instead of stopping qa.mjs.
function playwright({ cli, env, qa, meta }, { phase, name, args = [], serverFile = qa.serverFile, optional = false }) {
  const results = join(out, `${name}.json`);
  const output = join(out, name === 'results' ? 'test-results' : name);
  rmSync(results, { force: true });
  const more = ['--config', join(root, CONFIG), ...args];
  const e = { ...env, QA_WEB_SETTINGS: JSON.stringify({ ...qa, phase, results, output, serverFile }) };
  // `test:` is a command that already runs `playwright test` and takes more arguments, such as `npm run e2e --`.
  const r = meta.test
    ? spawnSync(`${meta.test} ${more.map(shellQuote).join(' ')}`, { cwd: root, env: e, stdio: ['ignore', 2, 'pipe'], shell: true })
    : spawnSync(process.execPath, [cli, 'test', ...more], { cwd: root, env: e, stdio: ['ignore', 2, 'pipe'] });
  // stderr is passed on once the run ends, and its tail kept: a webServer that never came up says why only there (#1131).
  const stderr = r.stderr?.toString() ?? '';
  process.stderr.write(stderr);
  if (!existsSync(results)) {
    if (optional) return null;
    fail(1, `Playwright wrote no results for the ${phase} run (exit ${r.status}); its output is above`);
  }
  return { exitCode: r.status, results, stderr: plainText(stderr).slice(-4000), tests: flatten(JSON.parse(readFileSync(results, 'utf8'))) };
}

const SERVER_ERROR = /server answered 5xx|\b5\d\d (Internal Server Error|Bad Gateway|Service Unavailable)|status(?: code)?:? 5\d\d/i;
// A trace save that failed: the zip written at a context close (yazl) or read back (yauzl) when the runner joins them.
// Only as the error's own first line, and never at the check step: a check that quotes the phrase is a real failure.
const TRACE_SAVE = /file data stream has unexpected number of bytes|End of central directory record signature not found/;
// A test marked test.fail() that lost its trace is a known bug by that throw alone, so known-bug counts too.
const traceSaveFailure = (t) => (t.status === 'failed' || t.status === 'known-bug') && t.failedAt !== 'check' && TRACE_SAVE.test(t.error.split('\n')[0]);
// Which tests a lost trace is rerun for: the bug run's, and under `bug-tests: expected-fail` the main run's bug tests
// (a BUG-<n> title in the repo's suite, as replayed() knows them). bug-test reruns any test it was given but the sign-in.
const rerunFor = { bugs: (t) => t.layer === 'bugs', main: (t) => t.layer === 'regression' && bugTitle(t.title) };
// Each test that failed on a trace save, replaced by its result in the run with no trace when that run has as many
// tests of the same file, title path and project as the traced run (one, or one per --repeat-each, which Playwright's
// JSON lists in the same order): the one at its place among them. Else the traced failure stays.
const withoutTrace = (tests, untraced, which) => tests.map((t) => {
  if (!which(t) || !traceSaveFailure(t)) return t;
  const key = (x) => x.file === t.file && x.path === t.path && x.project === t.project;
  const mine = tests.filter(key);
  const same = untraced.filter(key);
  return same.length === mine.length ? same[mine.indexOf(t)] : t;
});
// Playwright reads each file argument as a regular expression on the file's absolute path (forceRegExp in its
// createFiltersFromArguments), so a path holding ( ) + [ ] would not match itself (#880): each is passed escaped, from
// a folder boundary to the end of the path.
const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fileArg = (f) => `(?:^|[\\\\/])${reEscape(f)}$`;
// Playwright saves a test's trace inside each context close, and a save that fails there (#871: a trace file still
// growing under load) throws from the test's own close(). Each test of `r` that failed so is run again with no trace:
// that result is its own (after the other tests' writes, like any rerun), and its trace is named lost. A rerun that
// wrote no results (a Playwright with no --trace flag) leaves the failure as it was, named not run again. `r.tests` is
// replaced by the results that stand; returns the rerun (or null) and the traces lost. No run `r`: nothing lost.
function retrace(ctx, r, { phase, name, which, args = [], serverFile }) {
  const lost = !r ? [] : r.tests.filter((t) => which(t) && traceSaveFailure(t));
  if (!lost.length) return { again: null, traceLost: [] };
  // Only the lost tests run again, not every test of their files: --grep matches the end of each one's title, which Playwright follows with the test's tags (@a @b) in its grep text.
  const titles = [...new Set(lost.map((t) => reEscape(t.title)))];
  const again = playwright(ctx, { phase, name, args: ['--trace', 'off', ...new Set(lost.map((t) => fileArg(t.file))), '--grep', `(?:^|\\s)(?:${titles.join('|')})(?:\\s@\\S+)*$`, ...args], optional: true, ...(serverFile && { serverFile }) });
  const traced = r.tests;
  r.tests = withoutTrace(traced, again?.tests ?? [], which);
  const traceLost = lost.map((t) => {
    const now = r.tests[traced.indexOf(t)];
    return { title: t.path, file: t.file, project: t.project, phase, error: t.error.split('\n')[0].slice(0, 200), status: now === t ? 'not run' : now.status };
  });
  return { again, traceLost };
}
const OWN_BUG = /\.qa\.[cm]?[jt]sx?$/; // the bug project's testMatch in qa/bugs/ (templates/qa-web.config.mjs)
const ownBugTests = () => existsSync(join(root, 'qa', 'bugs')) && readdirSync(join(root, 'qa', 'bugs')).some((f) => OWN_BUG.test(f));

function run() {
  if (opt['accept-ui'] && opt.rebaseline) fail(1, '--accept-ui and --rebaseline are two different reasons; pass one');
  const provisional = join(out, 'provisional.json');
  // ui: off is read first: with no UI checks, neither flag has baselines to rewrite.
  if ((opt['accept-ui'] || opt.rebaseline) && hasRequirements() && requirements().meta.ui === 'off') fail(1, 'ui: off in the requirements: there are no UI checks, so no screenshot baselines to rewrite');
  if (opt.rebaseline && !existsSync(provisional)) fail(1, 'no provisional baselines here: --rebaseline only replaces baselines written in a run with failing checks or server errors. For an intended change, use --accept-ui after the user confirms it.');
  const ctx = prepare();
  const { where, qa } = ctx;
  // Only the UI screenshots read hide:, and an older toHaveScreenshot ignores stylePath without a word, so the content
  // would be compared after all. A Playwright that cannot be read from the repo root is named as such.
  if (!qa.uiOff && qa.hide?.length && !playwrightAtLeast(root, 1, 41)) fail(3, 'hide: needs Playwright 1.41 or newer (toHaveScreenshot\'s stylePath), and the @playwright/test found from the repo root is older or could not be read; update it, or use mask: for now.');
  // Nothing from an earlier run may pass for this one: its results always, its notes when it was for another PR.
  const before = existsSync(join(out, 'run.json')) ? JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')) : null;
  for (const f of ['run.json', 'results.json', 'results-notrace.json', 'bugs.json', 'bugs-alone.json', 'bugs-alone-notrace.json', 'bugs-notrace.json', 'server.json']) rmSync(join(out, f), { force: true });
  if (before && String(before.pr ?? '') !== String(where.pr ?? '')) for (const f of ['review.md', 'explore.md', 'proposed.md']) rmSync(join(out, f), { force: true });

  // Accepting a UI change rewrites only qa-web's own baselines, never a screenshot the repo's e2e suite compares.
  // "=changed" and "=all" came in Playwright 1.50; before it, a bare --update-snapshots rewrote the ones it compared.
  const modern = playwrightAtLeast(root, 1, 50);
  const update = opt['accept-ui'] ? (modern ? '--update-snapshots=changed' : '--update-snapshots')
    : opt.rebaseline ? (modern ? '--update-snapshots=all' : '--update-snapshots') : null;
  const main = playwright(ctx, { phase: 'main', name: 'results', args: update ? [update, '--project', 'qa-web-desktop', '--project', 'qa-web-mobile'] : [] });
  // expected-fail keeps the bug tests in the repo's suite: one that lost its trace there is run again too.
  const mainRetrace = retrace(ctx, !update && qa.bugTests === 'expected-fail' ? main : null, { phase: 'main', name: 'results-notrace', which: rerunFor.main });
  // The bug tests run on their own, after: a failure in one run never skips the other, and their writes never reach
  // the repo's suite or the screenshots. expected-fail keeps them in the repo's suite, so there is no second run.
  const bugRun = !update && qa.bugTests !== 'expected-fail' && (qa.bugTests === 'tagged' || ownBugTests())
    ? playwright(ctx, { phase: 'bugs', name: 'bugs', args: ['--pass-with-no-tests'] })
    : null;
  const bugRetrace = retrace(ctx, bugRun, { phase: 'bugs', name: 'bugs-notrace', which: rerunFor.bugs });
  const traceLost = [...mainRetrace.traceLost, ...bugRetrace.traceLost];

  // A new bug's test that passes in the full bug run, or fails there before its check step, is run again alone: if it
  // then fails at its check, it depends on data the other bug tests changed.
  const known = bugs().filter((b) => !b.problems.length);
  const fresh = known.filter((b) => b.meta.status === 'open' && b.meta.test && (b.meta.found === today() || (where.pr && String(b.meta.pr) === String(where.pr))));
  const how = (t) => (!t ? 'not run' : t.status === 'passed' ? 'passes' : t.status !== 'failed' ? t.status : t.failedAt === 'check' ? 'fails at its check' : 'fails before its check');
  const odd = !bugRun ? [] : fresh.flatMap((b) => {
    const off = bugRun.tests.find((t) => t.file === b.meta.test && (t.status === 'passed' || (t.status === 'failed' && t.failedAt !== 'check')));
    return off ? [{ id: b.meta.id, test: b.meta.test, full: off.status === 'passed' ? how(off) : `${how(off)}: ${off.error.split('\n')[0].slice(0, 200)}` }] : [];
  });
  if (odd.length) {
    const alone = playwright(ctx, { phase: 'bugs', name: 'bugs-alone', args: [...new Set(odd.map((o) => fileArg(o.test)))] });
    // A test whose trace was lost in the full bug run and again alone is one lost trace: the first entry stands.
    const listed = (a) => traceLost.some((l) => l.phase === a.phase && l.file === a.file && l.title === a.title && l.project === a.project);
    traceLost.push(...retrace(ctx, alone, { phase: 'bugs', name: 'bugs-alone-notrace', which: rerunFor.bugs }).traceLost.filter((a) => !listed(a)));
    for (const o of odd) o.alone = how(alone.tests.find((x) => x.file === o.test));
  }

  const all = [...main.tests, ...(bugRun?.tests ?? []).filter((t) => t.layer === 'bugs')];
  // No test ran (#1131): Playwright's webServer never came up, or the config matched nothing. That is "not run", never a
  // pass with 0 and 0 (qa SKILL rule 4); the run's own errors say why, the server's last output lines among them.
  if (!update && !all.some((t) => ['passed', 'failed', 'flaky', 'known-bug', 'baseline'].includes(t.status))) {
    const errors = [...(JSON.parse(readFileSync(main.results, 'utf8')).errors ?? []).map((e) => plainText(e.message ?? e.stack ?? '')), main.stderr].filter(Boolean).join('\n');
    const lines = [...new Set(errors.split('\n').map((l) => l.trim()).filter(Boolean))].slice(-8).join(' | ');
    const server = /webServer|\[WebServer\]/.test(errors) ? 'the web server did not start, so no test ran' : 'no test ran';
    const { skipped } = scan();
    return { ok: false, ran: false, ...(skipped.length && { skipped }), summary: `not run: ${server}${lines ? `. Last output: ${lines}` : ' (Playwright reported no error: check that the config finds tests)'}`, pr: where.pr ?? null, date: today(), exitCode: main.exitCode };
  }
  // An open bug whose test ran in neither run guards nothing: named in the run and the report, never dropped unseen
  // (#534). A run that only rewrites baselines runs no test of the suite.
  const ran = new Set(all.map((t) => t.file));
  const notRun = update ? [] : known.filter((b) => b.meta.status === 'open' && b.meta.test && !ran.has(b.meta.test)).map((b) => ({ id: b.meta.id, test: b.meta.test, why: notRunWhy(b.meta.test, qa.bugTests) }));
  const serverError = (t) => t.status === 'failed' && SERVER_ERROR.test(t.error);
  const serverErrors = all.filter(serverError).length;
  const written = main.tests.filter((t) => t.status === 'baseline').length;
  const failing = main.tests.filter((t) => t.layer === 'regression' && t.status === 'failed').length;
  // Baselines written while the site was failing may show a broken state: provisional until a --rebaseline run with no
  // server error (it runs only the UI checks). A bug test failing on a 500 is that bug, not a broken setup.
  const mainErrors = main.tests.filter(serverError).length;
  if (opt.rebaseline && !mainErrors) rmSync(provisional, { force: true });
  else if (!update && written && (failing || mainErrors)) writeFileSync(provisional, JSON.stringify({ date: today(), baselines: written, failing, serverErrors: mainErrors }, null, 2));

  const server = existsSync(join(out, 'server.json')) ? JSON.parse(readFileSync(join(out, 'server.json'), 'utf8')) : null;
  const record = {
    ...where, date: today(), platform: process.platform, server, exitCode: main.exitCode, results: main.results,
    ...(bugRun && { bugResults: bugRun.results, bugExitCode: bugRun.exitCode }),
    ...(mainRetrace.again && { noTraceResults: mainRetrace.again.results }), ...(bugRetrace.again && { bugNoTraceResults: bugRetrace.again.results }), traceLost,
    bugTests: qa.bugTests, layers: ctx.layers, serverErrors,
    // Baselines left provisional by a run before ui: off stay on disk for when it is on again, unreported while off.
    provisional: !qa.uiOff && existsSync(provisional) ? JSON.parse(readFileSync(provisional, 'utf8')) : null, odd, notRun,
  };
  writeFileSync(join(out, 'run.json'), JSON.stringify(record, null, 2));
  // The trend across runs (report): one line per commit and PR, never for a run that only rewrote baselines.
  if (!update) writeFileSync(historyFile, addHistory(history(), historyEntry(record, all, ctx.req.checks)).map((e) => JSON.stringify(e)).join('\n') + '\n');
  const hint = ctx.meta.test || ctx.meta['env-file'] ? null : scriptHint(root);
  // The explorer checks by hand only what the suite did not replay (replayed.none), what failed (replayed.failing),
  // and what is new or changed since.
  // Each failed test's trace, to read before calling it a bug or a flake (an open bug's test failing at its check is
  // that bug, already reported).
  const traces = all.filter((t) => t.status === 'failed' && t.trace && !openBugFailure(t, known)).map(({ title, project, trace }) => ({ title, project, trace }));
  const { skipped } = scan();
  return { ok: true, ...(skipped.length && { skipped }), run: record, summary: count(all), ...(!update && { replayed: replayed(ctx.req.checks, main.tests) }), ...(traces.length && { traces }), ...(hint && { notes: [hint] }) };
}

// Why an open bug's test ran in no project, by where bug-tests: says bug tests live.
const ownPlace = (f) => /^qa[/\\]bugs[/\\]/.test(f) && OWN_BUG.test(f);
const MOVE = 'move it to qa/bugs/BUG-<n>-<slug>.qa.ts with no test.fail() and its assertion in `test.step(\'check\', …)`, and point the report\'s `test:` at it (formats.md)';
function notRunWhy(file, mode) {
  if (mode === 'expected-fail') return "with `bug-tests: expected-fail` it runs in the repo's own suite, and the repo's Playwright config does not pick this file up (its testDir, testMatch or testIgnore).";
  if (mode === 'tagged') return 'with `bug-tests: tagged` the bug run takes only tests with @qa-bug in their title: add it to this one\'s title.';
  if (ownPlace(file)) return 'it is in qa/bugs/ but no test in it ran: check that the file holds a test.';
  return `with \`bug-tests: own\` (the default) the bug run takes only qa/bugs/*.qa.ts, and the repo's suite does not pick this file up. For a spec kept in the repo's e2e folder and marked test.fail() (an older qa-web layout), set \`bug-tests: expected-fail\` and let the repo's config run it, or ${MOVE}.`;
}

// An explorer's check of the tests it wrote, alone: each test's status and whether it failed at its check step. A
// bug's test must fail at its check; a kept check of a criterion must pass.
function bugTest() {
  // Each file as a path from the repo root, links resolved: Playwright finds no test by a path through a link, and the
  // bug folder is known by that path.
  const real = (p) => (existsSync(p) ? realpathSync(p) : p);
  const files = positionals.slice(1).map((f) => relative(real(root), real(resolve(root, f))) || f);
  if (!files.length) fail(1, 'usage: qa.mjs bug-test <test file>…');
  // --repeat-each: a new test passes (or fails at its check) every time before it is kept, not only twice.
  const n = opt['repeat-each'];
  if (n !== undefined && !/^([1-9]|1\d|20)$/.test(n)) fail(1, `--repeat-each takes a count from 1 to 20, got "${n}"`);
  const ctx = prepare();
  // A bug's test runs in the bug run; a kept check (a criterion's spec in the repo's suite) in the main run, where it
  // must pass. expected-fail bug tests live in the repo's suite, so everything runs in the main run there.
  // tagged: a file whose text names @qa-bug (the bug project greps titles; a file is one kind or the other).
  const isBug = (f) => (ctx.qa.bugTests === 'tagged'
    ? existsSync(join(root, f)) && /@qa-bug\b/.test(readFileSync(join(root, f), 'utf8'))
    : ownPlace(f));
  const bugFiles = ctx.qa.bugTests === 'expected-fail' ? 0 : files.filter(isBug).length;
  if (bugFiles && bugFiles < files.length) fail(1, 'pass bug tests and kept checks in separate calls: they run in different Playwright runs');
  const phase = bugFiles ? 'bugs' : 'main';
  // Each call has its own results, output and server note, so explorers working side by side never read or write
  // each other's; all three go when it ends, however it ends.
  const name = `bug-test-${process.pid}`;
  const own = [`${name}.json`, `${name}-server.json`, name].map((f) => join(out, f));
  process.on('exit', () => { for (const f of own) rmSync(f, { recursive: true, force: true }); });
  const repeat = n ? ['--repeat-each', n] : [];
  const r = playwright(ctx, { phase, name, args: [...files.map(fileArg), ...repeat], serverFile: own[1] });
  // A test that failed only on its trace save is run again with no trace, as in qa.mjs run (#880).
  const notrace = `${name}-notrace`;
  own.push(...[`${notrace}.json`, notrace].map((f) => join(out, f)));
  // The sign-in the tests depend on runs too; it is not one of them (a failure there shows as their skip).
  const signIn = [ctx.meta.auth, 'qa-web-auth'];
  const { traceLost } = retrace(ctx, r, { phase, name: notrace, which: (t) => !signIn.includes(t.project), args: repeat, serverFile: own[1] });
  // A failed test's trace is copied out of this call's output folder, which goes when the call ends, to read after.
  let kept = 0;
  const keep = (trace) => {
    if (!existsSync(trace)) return undefined;
    const to = join(out, 'traces', `${name}-${++kept}.zip`);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(trace, to);
    return relative(root, to);
  };
  return { ok: true, ...(traceLost.length && { traceLost }), tests: r.tests.filter((t) => !signIn.includes(t.project)).map(({ title, file, project, status, failedAt, error, trace }) => ({ title, file, project, status, failedAt, error: error.split('\n').slice(0, 6).join('\n'), ...((status === 'failed' || status === 'known-bug') && trace && { trace: keep(trace) }) })) };
}

function report() {
  const runFile = join(out, 'run.json');
  if (!existsSync(runFile)) fail(1, 'no QA run yet: run `qa.mjs run` first');
  const record = JSON.parse(readFileSync(runFile, 'utf8'));
  if (opt.pr && record.pr && String(record.pr) !== String(opt.pr)) fail(1, `the last QA run was for PR ${record.pr}, not ${opt.pr}: run \`qa.mjs run --pr ${opt.pr}\` first`);
  if (opt.pr) record.pr = opt.pr;
  // The bug run also ran the sign-in, already counted in the main run.
  const read1 = (f) => (f && existsSync(f) ? flatten(JSON.parse(readFileSync(f, 'utf8'))) : []);
  const tests = [...withoutTrace(read1(record.results), read1(record.noTraceResults), rerunFor.main), ...withoutTrace(read1(record.bugResults), read1(record.bugNoTraceResults), rerunFor.bugs).filter((t) => t.layer === 'bugs')];
  const read = (f) => (existsSync(join(out, f)) ? readFileSync(join(out, f), 'utf8') : '');
  const all = bugs();
  // The reports not read go under the comment, with room kept for them inside GitHub's limit.
  const { skipped } = scan();
  const unread = skippedSection(skipped).map((l) => `${l}\n`).join('');
  const composed = compose({ limit: COMMENT_LIMIT - unread.length, map: featureMap(), run: record, tests, criteria: requirements().checks, bugs: all.filter((b) => !b.problems.length), review: read('review.md'), explore: read('explore.md'), proposed: read('proposed.md'), history: history(), root, snapshots: platforms(join(root, `${UI_SPEC}-snapshots`)), exists: existsSync, changed: changedReports(), blob: blobBase(record.sha) });
  const { attach, missing, warnings } = composed;
  const body = composed.body + unread;
  const full = composed.full && composed.full + unread;
  const file = join(out, 'comment.md');
  writeFileSync(file, body);
  // Over GitHub's limit the comment is shortened (#539); the whole report stays beside it, and an older one goes.
  const whole = join(out, 'report.md');
  if (full) writeFileSync(whole, full);
  else rmSync(whole, { force: true });
  return { ok: true, comment: file, chars: body.length, ...(full && { fullReport: whole }), ...(warnings.length && { warnings }), attach, missingImages: missing, invalidBugs: all.filter((b) => b.problems.length).map((b) => ({ file: b.file, problems: b.problems })), ...(skipped.length && { skipped }), summary: count(tests), body };
}

const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
// The bug reports changed since this branch left the default branch, committed or not: shown in full in a comment
// too long for all of them. Best effort: none when git cannot tell.
function changedReports() {
  const dir = resolve(root, opt.dir ?? 'qa/bugs');
  // The default branch: origin/HEAD is unset in many clones (CI, a clone made before the remote's default was set).
  const ref = ['origin/HEAD', 'origin/main', 'origin/master', 'main', 'master'].find((r) => git('rev-parse', '--verify', '--quiet', `${r}^{commit}`).status === 0);
  const base = ref && git('merge-base', 'HEAD', ref).stdout?.trim();
  // -z: a name with a space or a non-ASCII letter is printed as is, not quoted.
  const names = `${base ? git('diff', '-z', '--name-only', '--relative', base, '--', dir).stdout ?? '' : ''}${git('ls-files', '-z', '--others', '--exclude-standard', '--', dir).stdout ?? ''}`.split('\0');
  return [...new Set(names.filter(Boolean).map((n) => resolve(root, n)))];
}
// Where a repo path is read on GitHub at this commit, for the one-line older bugs; null off GitHub or without a commit.
function blobBase(sha) {
  const repo = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(git('remote', 'get-url', 'origin').stdout?.trim() ?? '')?.[1];
  const prefix = git('rev-parse', '--show-prefix').stdout?.trim() ?? '';
  return repo && /^[0-9a-f]{40}$/.test(sha ?? '') ? `https://github.com/${repo}/blob/${sha}/${prefix}` : null;
}

const SELF = fileURLToPath(import.meta.url);
const commands = {
  requirements: () => { const r = requirements(); return { ok: !r.problems.length, ...r }; },
  // rerun: the line that runs a bug's test as qa-web does (its config, settings, sign-in and bug project), for a
  // developer's done-check; a bare `playwright test <file>`, even with `-c playwright.qa-web.config.mjs`, lacks them.
  bugs: () => { const b = bugs(); const { next, skipped } = scan(); return { ok: !skipped.length && b.every((x) => !x.problems.length), next: `BUG-${next}`, ...(skipped.length && { skipped }), bugs: b.map(({ file, meta, problems }) => ({ file, id: meta.id, status: meta.status, problems, ...(typeof meta.test === 'string' && !problems.some((p) => p.startsWith('test ')) && { rerun: `node ${shellQuote(SELF)} bug-test ${shellQuote(meta.test)}` }) })) }; },
  map: () => { const m = featureMap(); return { ok: !m.problems.length, ...m }; },
  init,
  target: () => target(hasRequirements() ? requirements().meta : {}),
  run,
  'bug-test': bugTest,
  report,
};
const cmd = commands[positionals[0]];
if (!cmd) fail(1, `usage: qa.mjs ${Object.keys(commands).join('|')} [options]; see the top of ${fileURLToPath(import.meta.url)}`);
const result = cmd();
print(result);
if (result.ok === false) process.exitCode = 1;
