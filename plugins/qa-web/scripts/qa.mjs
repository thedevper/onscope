#!/usr/bin/env node
// qa-web's mechanical steps. Run from the web app's repo root (or pass --root):
//   qa.mjs requirements [--file qa/requirements.md]  check the requirements file (formats.md); exit 2 when missing
//   qa.mjs bugs [--dir qa/bugs]                      check every bug report
//   qa.mjs init                                      write playwright.qa-web.config.mjs and qa/qa-web-ui.spec.mjs if missing
//   qa.mjs target [--pr N | --preview URL]           where QA runs: preview deploy, else the local dev server
//   qa.mjs run [--pr N | --preview URL] [--accept-ui] run the repo's Playwright suite plus the UI checks
//   qa.mjs report [--pr N]                           write .qa-web/comment.md; print it and the images to attach
// Every command prints JSON on stdout. A failing check is a finding, never an error: run exits 0 when Playwright ran.
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseBug, parseRequirements } from './lib/formats.mjs';
import { compose, count, flatten } from './lib/report.mjs';
import { findPreview, localTarget, playwrightAtLeast, playwrightCli, repoConfig } from './lib/target.mjs';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { positionals, values: opt } = parseArgs({
  allowPositionals: true,
  options: { root: { type: 'string' }, file: { type: 'string' }, dir: { type: 'string' }, pr: { type: 'string' }, preview: { type: 'string' }, 'accept-ui': { type: 'boolean' } },
});
const root = resolve(opt.root ?? process.cwd());
const out = join(root, '.qa-web');
const print = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
const fail = (code, message, extra = {}) => { print({ ok: false, message, ...extra }); process.exit(code); };
const today = () => new Date().toISOString().slice(0, 10);

const CONFIG = 'playwright.qa-web.config.mjs';
const reqFile = resolve(root, opt.file ?? 'qa/requirements.md');

function requirements() {
  const file = reqFile;
  if (!existsSync(file)) fail(2, `no requirements file at ${file}: ask the user for the requirements and acceptance criteria, then write it in the format of ${join(PLUGIN, 'formats.md')}`);
  const { data, problems } = parseRequirements(readFileSync(file, 'utf8'));
  return { file, ...data, problems };
}

function bugs() {
  const dir = resolve(root, opt.dir ?? 'qa/bugs');
  if (!existsSync(dir)) return [];
  const num = (f) => Number(/^BUG-(\d+)/.exec(f)[1]);
  const seen = new Map();
  return readdirSync(dir).filter((f) => /^BUG-\d+.*\.md$/.test(f)).sort((a, b) => num(a) - num(b) || a.localeCompare(b)).map((f) => {
    const { data, problems } = parseBug(readFileSync(join(dir, f), 'utf8'));
    const id = data.meta.id;
    if (id && id !== `BUG-${num(f)}`) problems.push(`id ${id} does not match the file name ${f}`);
    if (id && seen.has(id)) problems.push(`${id} is also used by ${seen.get(id)}`);
    if (id) seen.set(id, f);
    return { file: join(dir, f), ...data, problems };
  });
}
// The next free bug number, from the file names (a report with a broken front matter still holds its number).
const nextBug = (list) => Math.max(0, ...list.map((b) => Number(/BUG-(\d+)/.exec(b.file.split(/[/\\]/).pop())[1]))) + 1;

function init() {
  const qa = join(root, 'qa');
  mkdirSync(qa, { recursive: true });
  const written = [];
  const config = join(root, CONFIG);
  if (!existsSync(config)) {
    const base = repoConfig(root);
    // With a repo config, a missing testDir means Playwright's default, the config's own folder; without one, a guess.
    const e2e = base ? '.' : ['e2e', 'tests/e2e', 'qa/e2e'].find((d) => existsSync(join(root, d))) ?? 'qa/e2e';
    const text = readFileSync(join(PLUGIN, 'templates', 'qa-web.config.mjs'), 'utf8')
      .replace('/*BASE_IMPORT*/', base ? `import base from ${JSON.stringify(`./${base}`)};` : 'const base = {};')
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
  return { written, baseConfig: repoConfig(root) };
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

function run() {
  const req = requirements();
  if (req.problems.length) fail(1, 'the requirements file has problems; fix them first', { problems: req.problems });
  const cli = playwrightCli(root);
  if (!cli) fail(3, 'Playwright is not installed in this repo. qa-web uses the repo\'s own: ask the user, then `npm i -D @playwright/test` and `npx playwright install chromium`.');
  init();
  const where = target(req.meta);
  if (where.kind === 'local' && !where.start && !repoConfig(root)) fail(1, 'no way to start the dev server: add "start:" to the requirements front matter or a "dev" script to package.json');
  mkdirSync(out, { recursive: true });
  // Nothing from an earlier run may pass for this one: its results always, its notes when it was for another PR.
  const before = existsSync(join(out, 'run.json')) ? JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')) : null;
  rmSync(join(out, 'results.json'), { force: true });
  if (before && String(before.pr ?? '') !== String(where.pr ?? '')) for (const f of ['review.md', 'explore.md']) rmSync(join(out, f), { force: true });
  const env ={ ...process.env, QA_WEB_PAGES: JSON.stringify(req.meta.pages ?? ['/']) };
  if (where.kind === 'preview') env.QA_WEB_PREVIEW_URL = where.url;
  else {
    if (where.url) env.QA_WEB_URL = where.url;
    if (where.start) env.QA_WEB_START = where.start;
  }
  const args = [cli, 'test', '--config', join(root, CONFIG)];
  // Accepting a UI change rewrites only qa-web's own baselines, never a screenshot the repo's e2e suite compares.
  // "=changed" came in Playwright 1.50; before it, a bare --update-snapshots rewrote the failing ones, much the same.
  if (opt['accept-ui']) args.push(playwrightAtLeast(root, 1, 50) ? '--update-snapshots=changed' : '--update-snapshots', '--project', 'qa-web-desktop', '--project', 'qa-web-mobile');
  const r = spawnSync(process.execPath, args, { cwd: root, env, stdio: ['ignore', 2, 2] });
  const record = { ...where, date: today(), exitCode: r.status, results: join(out, 'results.json') };
  writeFileSync(join(out, 'run.json'), JSON.stringify(record, null, 2));
  if (!existsSync(record.results)) fail(1, `Playwright wrote no results (exit ${r.status}); its output is above`, { run: record });
  const tests = flatten(JSON.parse(readFileSync(record.results, 'utf8')));
  // No browser is a setup fault, not a site bug: report it as one instead of a comment full of false failures. The UI
  // checks always launch Chromium, so one test that could not is enough to know.
  if (tests.some((t) => t.status === 'failed' && /browserType\.launch: Executable doesn't exist/.test(t.error))) {
    fail(3, 'Playwright\'s browser is not installed for the version this repo uses: ask the user, then run `npx playwright install chromium`', { run: record });
  }
  return { ok: true, run: record, summary: count(tests) };
}


function report() {
  const runFile = join(out, 'run.json');
  if (!existsSync(runFile)) fail(1, 'no QA run yet: run `qa.mjs run` first');
  const record = JSON.parse(readFileSync(runFile, 'utf8'));
  if (opt.pr && record.pr && String(record.pr) !== String(opt.pr)) fail(1, `the last QA run was for PR ${record.pr}, not ${opt.pr}: run \`qa.mjs run --pr ${opt.pr}\` first`);
  if (opt.pr) record.pr = opt.pr;
  const tests = existsSync(record.results) ? flatten(JSON.parse(readFileSync(record.results, 'utf8'))) : [];
  const read = (f) => (existsSync(join(out, f)) ? readFileSync(join(out, f), 'utf8') : '');
  const all = bugs();
  const { body, attach, missing } = compose({ run: record, tests, criteria: requirements().criteria, bugs: all.filter((b) => !b.problems.length), review: read('review.md'), explore: read('explore.md'), root, exists: existsSync });
  const file = join(out, 'comment.md');
  writeFileSync(file, body);
  return { ok: true, comment: file, attach, missingImages: missing, invalidBugs: all.filter((b) => b.problems.length).map((b) => ({ file: b.file, problems: b.problems })), summary: count(tests), body };
}

const commands = {
  requirements: () => { const r = requirements(); return { ok: !r.problems.length, ...r }; },
  bugs: () => { const b = bugs(); return { ok: b.every((x) => !x.problems.length), next: `BUG-${nextBug(b)}`, bugs: b.map(({ file, meta, problems }) => ({ file, id: meta.id, status: meta.status, problems })) }; },
  init,
  target: () => target(existsSync(reqFile) ? requirements().meta : {}),
  run,
  report,
};
const cmd = commands[positionals[0]];
if (!cmd) fail(1, `usage: qa.mjs ${Object.keys(commands).join('|')} [options]; see the top of ${fileURLToPath(import.meta.url)}`);
const result = cmd();
print(result);
if (result.ok === false) process.exitCode = 1;
