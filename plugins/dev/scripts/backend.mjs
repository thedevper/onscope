#!/usr/bin/env node
// dev's mechanical steps for the backend surface. Run from the server's repo root (or pass --root):
//   backend.mjs check [--timeout <minutes per step>] [--base <ref>] [--changed <ref>] [--rollback <dir>]  the repo's own lint, typecheck, build and tests in every
//       ecosystem it has (package.json, go.mod, pyproject.toml, composer.json, Cargo.toml), then the migrations step below.
//       Each Go module below the root (a Go monorepo) runs in its own folder too. A failed
//       step prints its tail, its failure lines (go test's --- FAIL, FAIL<tab>package and panic) and, when the output is
//       longer than the tail, the path of a file with all of it. It changes no environment outside its worktree: a uv
//       environment linked from elsewhere fails the check, and pnpm's install-before-run is off for a linked node_modules.
//       --changed <ref>: of the Go modules, only those changed since <ref> and those depending on them (lib/touched.mjs);
//       the others are listed as `skipped: not touched`. A change outside every module checks everything, but for a
//       document (Markdown, qa/requirements/), which is listed in leftOut, or belongs to the root module when there is one; an unreadable <ref> fails, and the other ecosystems (their
//       dependents cannot be told) always run whole
//   backend.mjs migrations [--base <ref> | --all] [--rollback <dir>]  each migration changed since the default branch (or
//       every one with --all) has a down step (a heuristic: it does not prove the step reverses the change), a reverse
//       script in the repo's rollback folder (rollback/, rollbacks/, down/ anywhere, and --rollback <dir>), or a comment
//       `forward-only: <why>`
// Each prints JSON on stdout. check exits 0 when every step found passed, 1 when one failed (or a project file cannot be
// read), 2 when the root has a stack it does not automate (Java, Kotlin, .NET, Ruby, Elixir) and nothing failed: its
// checks are run by hand (migrations are still checked), 3 when no ecosystem has a test step or every test step ran no
// tests (nothing proves the change). migrations exits 0 or 1.
// A wrong option exits 64.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { pickBase } from './lib/base.mjs';
import { outside, pmEnv } from './lib/linked.mjs';
import { takeSlot } from './lib/slot.mjs';
import { changedBase, touchedModules } from './lib/touched.mjs';

const TAIL = 30;
const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
const has = (root, ...files) => files.some((f) => existsSync(join(root, f)));

// The script names each step answers to in package.json or composer.json, first found wins.
const NODE_STEPS = [['lint', ['lint']], ['typecheck', ['typecheck', 'type-check', 'check-types', 'types', 'tsc']], ['build', ['build']], ['test', ['test', 'test:unit', 'test:ci']]];
const PHP_STEPS = [['lint', ['lint', 'cs', 'phpcs', 'cs:check']], ['typecheck', ['phpstan', 'analyse', 'analyze', 'stan', 'psalm']], ['test', ['test', 'tests', 'phpunit', 'pest']]];
// npm init's placeholder test script fails by design: it is no test.
const PLACEHOLDER = /no test specified/;
const pick = (scripts, names) => names.find((n) => (typeof scripts?.[n] === 'string' ? scripts[n].trim() && !(n === 'test' && PLACEHOLDER.test(scripts[n])) : Array.isArray(scripts?.[n]) && scripts[n].length));

export function nodeManager(root, pkg) {
  const declared = /^(npm|pnpm|yarn|bun)@/.exec(pkg.packageManager ?? '')?.[1];
  if (declared) return declared;
  for (const [file, pm] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun']]) if (existsSync(join(root, file))) return pm;
  return 'npm';
}

// Python tools run through the project's own runner when its lockfile says which, else from .venv, else from PATH.
function pyRun(root, tool) {
  if (has(root, 'uv.lock')) return ['uv', 'run', tool];
  if (has(root, 'poetry.lock')) return ['poetry', 'run', tool];
  if (has(root, 'pdm.lock')) return ['pdm', 'run', tool];
  const venv = join(root, '.venv', 'bin', tool);
  return [existsSync(venv) ? venv : tool];
}

// `uv run` syncs its environment first, so one that lives outside the worktree would be rewritten to this tree (#1292).
// Not --no-sync: the shared environment's editable install is the other clone's code, so the wrong tree would be tested.
function sharedUvEnv(root, found) {
  if (!found.some((e) => e.ecosystem === 'python' && e.steps?.some((s) => s.command?.[0] === 'uv'))) return null;
  const set = process.env.UV_PROJECT_ENVIRONMENT;
  const real = outside(root, set || '.venv');
  if (!real) return null;
  const [what, fix] = set ? ['UV_PROJECT_ENVIRONMENT points', 'unset it'] : ['.venv leads', 'remove the .venv link (only the link)'];
  return `${what} to ${real}, outside this worktree, and \`uv run\` would sync that environment to this tree: nothing was run; ${fix}, run \`uv sync\` for a venv of this worktree's own, then check again`;
}

// Each ecosystem at the root, and the command for each of its steps (null: the repo has none for that step).
// A step is found from the repo's own config, never invented: a tool the repo does not configure is not run. The one
// exception is a toolchain's own checker that needs no config (go vet, cargo clippy). configDirs: the folders a tool
// that walks up to its config would also search (a Go module's parents up to the repo root).
export function findEcosystems(root, configDirs = [root]) {
  const out = [];
  if (has(root, 'package.json')) {
    let pkg = null;
    try { pkg = JSON.parse(read(join(root, 'package.json'))); } catch (e) { out.push({ ecosystem: 'node', error: `package.json cannot be read: ${e.message}` }); }
    if (pkg) {
      const pm = nodeManager(root, pkg);
      // node --test passes with "tests 0" when it finds no files; Jest, Vitest and Mocha fail on their own.
      const ranNone = (o) => /^(?:#|ℹ) tests 0\s*$/m.test(o);
      out.push({ ecosystem: 'node', steps: NODE_STEPS.map(([step, names]) => { const s = pick(pkg.scripts, names); return { step, command: s ? [pm, 'run', s] : null, ...(step === 'test' ? { ranNone } : {}) }; }) });
    }
  }
  if (has(root, 'go.mod')) {
    // golangci-lint finds its config in the folder it runs in or a parent: a monorepo keeps one at its top.
    const golangci = configDirs.some((d) => has(d, '.golangci.yml', '.golangci.yaml', '.golangci.toml', '.golangci.json'));
    out.push({ ecosystem: 'go', steps: [
      { step: 'lint', command: golangci ? ['golangci-lint', 'run'] : ['go', 'vet', './...'] },
      { step: 'build', command: ['go', 'build', './...'] },
      // `go test ./...` passes with only "[no test files]" or "[no tests to run]": that proves nothing. Output it does not
      // recognise counts as tests run.
      { step: 'test', command: ['go', 'test', './...'], failures: goFailures, ranNone: (out) => /\[no (?:test files|tests to run)\]/.test(out) && !out.split('\n').some((l) => /^ok\s/.test(l) && !/\[no tests to run\]/.test(l)) },
    ] });
  }
  // A Django app often has only requirements.txt beside manage.py; a plain service has it beside a pytest marker.
  // A tests folder counts only with a .py file in it: a Node repo keeps requirements.txt for docs tooling and tests/ for Playwright.
  const pyTests = ['tests', 'test'].some((d) => { try { return readdirSync(join(root, d)).some((f) => f.endsWith('.py')); } catch { return false; } });
  if (has(root, 'pyproject.toml', 'setup.py', 'setup.cfg') || (has(root, 'requirements.txt') && (has(root, 'manage.py', 'pytest.ini', 'conftest.py') || pyTests))) {
    const cfg = ['pyproject.toml', 'setup.cfg', 'tox.ini'].map((f) => read(join(root, f))).join('\n');
    const lint = /^\[tool\.ruff\b/m.test(cfg) || has(root, 'ruff.toml', '.ruff.toml') ? pyRun(root, 'ruff').concat('check', '.')
      : /^\[flake8\]/m.test(cfg) || has(root, '.flake8') ? pyRun(root, 'flake8') : null;
    const typecheck = /^\[(tool\.)?mypy\b/m.test(cfg) || has(root, 'mypy.ini', '.mypy.ini') ? pyRun(root, 'mypy').concat('.')
      : /^\[tool\.pyright\b/m.test(cfg) || has(root, 'pyrightconfig.json') ? pyRun(root, 'pyright') : null;
    const test = /^\[(tool\.pytest|tool:pytest)\b/m.test(cfg) || has(root, 'pytest.ini', 'conftest.py', 'tests', 'test') ? pyRun(root, 'pytest')
      : has(root, 'manage.py') ? pyRun(root, 'python').concat('manage.py', 'test') : null;
    // pytest exits 5 when it collected no tests; unittest (manage.py test) prints "Ran 0 tests".
    out.push({ ecosystem: 'python', steps: [{ step: 'lint', command: lint }, { step: 'typecheck', command: typecheck }, { step: 'test', command: test, noneCode: 5, ranNone: (o) => /^Ran 0 tests\b/m.test(o) }] });
  }
  if (has(root, 'composer.json')) {
    let c = null;
    try { c = JSON.parse(read(join(root, 'composer.json'))); } catch (e) { out.push({ ecosystem: 'php', error: `composer.json cannot be read: ${e.message}` }); }
    if (c) {
      const bin = (t) => (existsSync(join(root, 'vendor', 'bin', t)) ? [join('vendor', 'bin', t)] : null);
      const steps = PHP_STEPS.map(([step, names]) => { const s = pick(c.scripts, names); return { step, command: s ? ['composer', 'run-script', s] : null }; });
      // No composer script for a step, but the tool is installed and configured: run it directly.
      if (!steps[1].command && has(root, 'phpstan.neon', 'phpstan.neon.dist', 'phpstan.dist.neon') && bin('phpstan')) steps[1].command = [...bin('phpstan'), 'analyse'];
      if (!steps[2].command && has(root, 'phpunit.xml', 'phpunit.xml.dist', 'phpunit.dist.xml')) steps[2].command = bin('pest') ?? bin('phpunit');
      steps[2].ranNone = (o) => /No tests executed!/.test(o);
      out.push({ ecosystem: 'php', steps });
    }
  }
  if (has(root, 'Cargo.toml')) {
    out.push({ ecosystem: 'rust', steps: [
      { step: 'lint', command: ['cargo', 'clippy', '--all-targets', '--', '-D', 'warnings'] },
      { step: 'build', command: ['cargo', 'build'] },
      // `cargo test` passes with "running 0 tests" for every target (doc-tests included): that proves nothing.
      { step: 'test', command: ['cargo', 'test'], ranNone: (out) => { const n = [...out.matchAll(/running (\d+) tests?/g)]; return n.length > 0 && n.every((m) => m[1] === '0'); } },
    ] });
  }
  return out;
}

// The lines of a failed `go test` that name the failure, wherever they are in the output: each `--- FAIL:` with the
// indented test output under it, each `FAIL<tab><package>`, and each `panic:` with its trace (up to the next package
// result, at most 20 lines).
const FAIL_LINES = 60;
let logDir; // one folder per run for the full output of failed steps
export function goFailures(out) {
  const keep = [];
  let follow = 0; // trace lines still to keep after a panic
  let indented = false; // inside the indented output of a --- FAIL
  for (const l of out.split('\n')) {
    if (/^\s*--- FAIL:/.test(l)) { keep.push(l); indented = true; follow = 0; continue; }
    if (/^FAIL\t/.test(l)) { keep.push(l); indented = false; follow = 0; continue; }
    if (/^panic:/.test(l)) { keep.push(l); indented = false; follow = 20; continue; }
    if (follow > 0 && !/^(?:ok|FAIL|\?)\s|^(?:---|===) |^FAIL$|^exit status /.test(l)) { keep.push(l); follow--; continue; }
    follow = 0;
    if (indented && /^\s{4,}\S/.test(l)) { keep.push(l); continue; }
    indented = false;
  }
  return keep.filter((l, i) => i < FAIL_LINES || /^FAIL\t/.test(l)).join('\n'); // every failed package, past the cap too
}

function runStep(root, ecosystem, { step, command, ranNone, noneCode, failures }, minutes, dir) {
  const t = Date.now();
  // CI=1 makes watch-by-default runners (vitest, jest under some configs) run once.
  const r = spawnSync(command[0], command.slice(1), { cwd: join(root, dir ?? ''), env: { ...process.env, CI: '1', ...pmEnv(join(root, dir ?? ''), command[0]) }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: minutes * 60_000, shell: process.platform === 'win32' });
  // Each stream's own tail: joined first, a long stderr would push the real error on stdout out of view.
  const tail = (s) => (s ?? '').trimEnd().split('\n').slice(-TAIL).join('\n');
  const why = r.error?.code === 'ENOENT' ? `${command[0]} not found: install the repo's tools (its own setup step) and run again`
    : r.error?.code === 'ETIMEDOUT' ? `timed out after ${minutes} min` : r.error ? r.error.message : r.signal ? `killed by ${r.signal}` : undefined;
  // A step that timed out, was killed or did not start never passed: a runner can exit 0 on the timeout's SIGTERM (#479).
  const ran = !r.error && !r.signal;
  const none = ran && noneCode !== undefined && r.status === noneCode;
  const entry = { ecosystem, dir, step, command: command.join(' '), status: ran && (r.status === 0 || none) ? 'passed' : 'failed', code: r.status, seconds: Math.round((Date.now() - t) / 100) / 10 };
  if (why) entry.why = why;
  if (none || (entry.status === 'passed' && ranNone?.(`${r.stdout}\n${r.stderr}`))) entry.tests = 0;
  if (entry.status === 'failed') {
    const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
    const f = failures?.(all);
    if (f) entry.failures = f;
    entry.tail = [tail(r.stdout), tail(r.stderr)].filter(Boolean).join('\n--- stderr ---\n');
    // The whole output, for a failure the tail and the failure lines do not show (a rerun may pass).
    if ([r.stdout, r.stderr].some((s) => (s ?? '').trimEnd().split('\n').length > TAIL)) {
      try {
        const log = join(logDir ??= mkdtempSync(join(tmpdir(), 'dev-backend-')), `${[ecosystem, dir, step].filter(Boolean).join('-').replace(/[^\w.-]+/g, '_')}.log`);
        writeFileSync(log, all);
        entry.log = log;
      } catch { /* no temp folder: the tail and failure lines still stand */ }
    }
  }
  return entry;
}

const NO_TESTS = 'nothing proves the change; add the repo\'s tests and its test command (dev is test first), then run check again';

function migrationStep(root, base, rollback) {
  const m = migrations(root, base, false, rollback);
  return { ecosystem: 'migrations', step: 'reversible', status: m.problems.length ? 'failed' : m.files.length ? 'passed' : 'none', files: m.files.length, ...(m.problems.length ? { problems: m.problems } : {}), ...(m.note ? { note: m.note } : {}) };
}

// The stacks check does not automate, by their project files. A Ruby app is a Gemfile with a Rack or Rails app beside
// it (a Gemfile alone is often only tooling, such as fastlane).
export function manualStacks(root) {
  const names = readdirSafe(root);
  return [
    ['java or kotlin', names.some((n) => /^(?:pom\.xml|build\.gradle(?:\.kts)?)$/.test(n))],
    ['.net', names.some((n) => /\.(?:csproj|fsproj|sln)$/.test(n))],
    ['ruby', has(root, 'Gemfile') && has(root, 'config.ru', join('config', 'application.rb'))],
    ['elixir', has(root, 'mix.exs')],
  ].filter(([, on]) => on).map(([n]) => n);
}
const BY_HAND = 'run the checks for this stack by hand, as the dev skill\'s references/backend.md lists, and report each one with its result';

// Each Go module below the root (services/api/go.mod, libs/auth/go.mod), as folders from the root. A nested module is
// its own: `go test ./...` in its parent does not reach it. Skipped as the go tool skips them: _folders, testdata (and
// NOT_OURS); a go.mod deleted but still in the index is gone.
export function goModules(root) {
  return repoFiles(root).filter((f) => basename(f) === 'go.mod' && f !== 'go.mod' && !f.split('/').slice(0, -1).some((d) => NOT_OURS.test(d) || d.startsWith('_')) && existsSync(join(root, f))).map(dirname).sort();
}

// An ecosystem or step by name, with its module folder in a monorepo: `go (services/api)`.
const label = (e) => (e.dir ? `${e.ecosystem} (${e.dir})` : e.ecosystem);

// What to try when a Go monorepo's tests fail for what the branch did not do (#1444).
const monoHint = (changed) => `${changed === undefined ? 'in a monorepo, --changed <base> (the PR\'s base branch) checks only the modules the branch touches and their dependents; ' : ''}when a service's packages share one test database and its CI runs go test -p 1, run this check with GOFLAGS=-p=1`;

function check(root, minutes, base, rollback, changed) {
  let found = findEcosystems(root);
  const manual = manualStacks(root);
  // Go modules below the root (its own go.mod, if any, is the root ecosystem): a Go monorepo with no go.mod at its top,
  // a root package.json kept for tooling beside Go services, or a root module with nested ones.
  found = found.concat(goModules(root).map((dir) => ({ ...findEcosystems(join(root, dir), dir.split('/').map((_, i, p) => join(root, ...p.slice(0, i + 1))).concat(root)).find((e) => e.ecosystem === 'go'), dir })));
  // --changed narrows the Go modules only; scope says what was narrowed, or why nothing was.
  let narrowed = {};
  let documentsOnly = false;
  if (changed !== undefined) {
    let t;
    try {
      const dirs = found.filter((e) => e.ecosystem === 'go').map((e) => e.dir ?? '.');
      t = dirs.length ? touchedModules(root, changed, dirs, repoFiles(root)) : { ...changedBase(root, changed), all: 'no Go module to narrow by' };
    } catch (e) {
      return done(1, { ok: false, failed: 1, steps: [{ step: 'base', status: 'failed', why: e.message }], message: e.message });
    }
    const off = t.covered ? found.filter((e) => e.ecosystem === 'go' && !t.covered.has(e.dir ?? '.')) : [];
    found = found.filter((e) => !off.includes(e));
    const whole = found.filter((e) => e.ecosystem !== 'go').map((e) => e.ecosystem);
    const left = t.leftOut?.length ? t.leftOut : null;
    documentsOnly = Boolean(left) && !t.covered.size;
    narrowed = {
      scope: t.all ? `everything checked: ${t.all}` : `Go modules changed since ${t.ref} and those depending on them${whole.length ? `; ${whole.join(', ')} checked whole (dependents cannot be told)` : ''}${left ? `; left out, documents outside every module: ${left.join(', ')}` : ''}`,
      ...(left ? { leftOut: left } : {}),
      skipped: off.map((e) => `${label(e)}: skipped: not touched`),
    };
    base ??= changed;
  }
  // Only documents changed in a repo of Go modules: there is no code to prove, and no other ecosystem to run.
  if (!found.length && documentsOnly && !manual.length) {
    const step = migrationStep(root, base, rollback);
    const failed = step.status === 'failed' ? 1 : 0;
    return done(failed, { ok: !failed, ecosystems: [], ...narrowed, failed, missing: [], steps: [step], message: 'only documents changed: no Go module is touched, so none was built or tested' });
  }
  if (!found.length) {
    // Its migrations (Rails) are still checked; one that fails is a failure to fix, as anywhere.
    const step = migrationStep(root, base, rollback);
    const message = `stack not automated (${manual.length ? manual.join(', ') : 'no package.json, go.mod, pyproject.toml, composer.json or Cargo.toml'} at ${root}): ${BY_HAND}; if the server is in a subfolder, pass --root`;
    if (step.status === 'failed') return done(1, { ok: false, automated: false, ecosystems: [], failed: 1, steps: [step], message: `a migration has no way back (fix it first); then ${message}` });
    return done(2, { ok: false, automated: false, steps: [step], message });
  }
  const broken = found.filter((e) => e.error);
  if (broken.length) return done(1, { ok: false, ecosystems: found.map(label), failed: broken.length, steps: broken.map((e) => ({ ecosystem: e.ecosystem, step: 'read', status: 'failed', why: e.error })), message: `${broken.map((e) => e.error).join('; ')}: fix the file and run check again` });
  const shared = sharedUvEnv(root, found);
  if (shared) return done(1, { ok: false, ecosystems: found.map(label), failed: 1, steps: [{ ecosystem: 'python', step: 'env', status: 'failed', why: shared }], message: shared });
  const missing = found.flatMap((e) => e.steps.filter((s) => !s.command).map((s) => `${label(e)}:${s.step}`));
  if (!found.some((e) => e.steps.some((s) => s.step === 'test' && s.command))) {
    return done(3, { ok: false, ecosystems: found.map(label), ...narrowed, failed: 0, missing, message: `no test step in any ecosystem: ${NO_TESTS}` });
  }
  const steps = [];
  for (const e of found) for (const s of e.steps) steps.push(s.command ? runStep(root, e.ecosystem, s, minutes, e.dir) : { ecosystem: e.ecosystem, dir: e.dir, step: s.step, status: 'missing' });
  steps.push(migrationStep(root, base, rollback));
  for (const s of steps) if (s.tests === 0) missing.push(`${label(s)}:test (ran no tests)`);
  const failed = steps.filter((s) => s.status === 'failed').length;
  const hint = steps.some((s) => s.ecosystem === 'go' && s.step === 'test' && s.status === 'failed') && found.some((e) => e.dir);
  const value = { ok: !failed, ecosystems: found.map(label), ...narrowed, failed, ...(hint ? { hint: monoHint(changed) } : {}), missing, steps };
  // A test step that passed with no tests in it (go's "[no test files]", cargo's "running 0 tests") counts as none.
  if (!failed && !steps.some((s) => s.step === 'test' && s.status === 'passed' && s.tests !== 0)) {
    const what = narrowed.skipped?.length ? `the modules --changed covers (${found.map(label).join(', ')}) have no test that ran, and the skipped modules' tests do not count` : 'the test steps ran no tests';
    return done(3, { ...value, ok: false, message: `${what}: ${NO_TESTS}` });
  }
  // A Rails or Java app with a package.json for its assets: the automated part passed, the server's own checks did not run.
  if (!failed && manual.length) return done(2, { ...value, ok: false, automated: false, manual, message: `${manual.join(', ')} not automated: ${BY_HAND}` });
  return done(failed ? 1 : 0, value);
}

// ---- migrations ----

// Folders migration tools write to: Rails db/migrate, Laravel database/migrations, Django <app>/migrations,
// Alembic alembic/versions or migrations/versions, Prisma prisma/migrations, Drizzle drizzle/, golang-migrate, goose,
// dbmate, Knex, TypeORM, Sequelize and Flyway (db/migration, sql/migrations and the like).
// golang-migrate's <name>.up.sql / <name>.down.sql pair counts in any folder (db/pending/ for files a release numbers
// later, db/schema/): the suffix is the tool's own.
const MIGRATION_PATH = /(?:(?:^|\/)(?:migrations?|migrate|alembic\/versions|drizzle)\/(?:.*\/)?[^/]+\.(?:sql|py|php|js|cjs|mjs|ts|rb|go)|\.(?:up|down)\.sql)$/;
// Folders that are not the repo's own code: dot-folders (.venv, .git), installed packages, build output and Go's
// testdata fixtures.
const NOT_OURS = /^(?:\..+|node_modules|vendor|site-packages|target|dist|build|__pycache__|testdata)$/;
const NOT_MIGRATION = /(?:^|\/)(?:__init__\.py|.*\.(?:test|spec|d)\.[jt]s)$/;
export const isMigration = (path) => MIGRATION_PATH.test(path) && !NOT_MIGRATION.test(path) && !path.split('/').slice(0, -1).some((d) => NOT_OURS.test(d));
// The escape is the comment form the message asks for, `forward-only: <why>`, on a line of its own: after a comment
// mark (-- # // /* or a docblock's *) that starts the line, or alone on a line inside a block comment or docstring.
// A mere mention ("NOT forward-only") or a line of code (a string literal, a trailing comment) is none.
const FORWARD_ONLY = /^[ \t]*(?:(?:--|#|\/\/|\/\*|\*)[^\n]*?)?\bforward[- ]only\s*:/im;

// The body of a brace-delimited block starting at the first { at or after i, without comments.
function braceBody(text, i) {
  const open = text.indexOf('{', i);
  if (open < 0) return null;
  let depth = 0;
  for (let j = open; j < text.length; j++) {
    if (text[j] === '{') depth++;
    else if (text[j] === '}' && --depth === 0) return text.slice(open + 1, j).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?:\/\/|#)[^\n]*/g, '').trim();
  }
  return null;
}

// The body of a Python def starting on the line at i: the indented lines after it, without comments, docstrings or pass.
function pyBody(text, i) {
  const lines = text.slice(i).split('\n');
  const own = /^\s*/.exec(lines[0])[0].length;
  const body = [];
  for (const l of lines.slice(1)) {
    if (l.trim() && /^\s*/.exec(l)[0].length <= own) break;
    body.push(l);
  }
  return body.join('\n').replace(/("""|''')[\s\S]*?\1/g, '').replace(/#[^\n]*/g, '').replace(/^\s*pass\s*$/gm, '').trim();
}

// The text of each call to fn(…), balanced parentheses.
function calls(text, fn) {
  const out = [];
  for (const m of text.matchAll(new RegExp(`\\b${fn}\\s*\\(`, 'g'))) {
    let depth = 0;
    for (let j = m.index + m[0].length - 1; j < text.length; j++) {
      if (text[j] === '(') depth++;
      else if (text[j] === ')' && --depth === 0) { out.push(text.slice(m.index + m[0].length, j)); break; }
    }
  }
  return out;
}
// A call's argument text split at its top-level commas.
const topArgs = (args) => {
  const out = [''];
  let d = 0;
  let q = null; // the quote of the string literal we are in
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (q) {
      if (c === '\\') { out[out.length - 1] += c + (args[++i] ?? ''); continue; }
      if (c === q) q = null;
    } else if ('\'"`'.includes(c)) q = c;
    else if ('([{'.includes(c)) d++;
    else if (')]}'.includes(c)) d--;
    if (c === ',' && d === 0 && !q) out.push(''); else out[out.length - 1] += c;
  }
  return out.map((a) => a.trim()).filter(Boolean);
};
// The reverse argument of a Django RunPython or RunSQL call: the keyword, else the second positional argument.
const reverseOf = (args, kw) => {
  const all = topArgs(args);
  const named = all.find((a) => new RegExp(`^${kw}\\s*=`).test(a));
  if (named) return named.replace(/^\w+\s*=\s*/, '');
  return all[1] && !/^\w+\s*=(?!=)/.test(all[1]) ? all[1] : null;
};

// A repo whose runner applies every *.sql in its folder keeps reverse scripts elsewhere (#419): in a folder named
// rollback(s) or down(s), and in the one passed with --rollback. A non-empty script directly in one counts for a plain
// .up.sql or .sql migration by its full name (0001_a) or only its version (0001): 0001_a.rollback.sql, 0001.down.sql,
// 0001_a.sql. Prisma's migration.sql goes by its folder's name.
const ROLLBACK_DIR = /^(?:rollbacks?|downs?)$/i;
const reverseName = (f) => basename(f).replace(/(?:\.(?:rollback|down|undo))?\.sql$/i, '');
// dir: the --rollback folder from the root. A named folder counts only when it is the repo's own.
const isRollback = (f, dir) => /\.sql$/i.test(f) && (dirname(f) === dir || (ROLLBACK_DIR.test(basename(dirname(f))) && !f.split('/').slice(0, -1).some((d) => NOT_OURS.test(d))));
const segments = (d) => (d === '.' ? [] : d.split('/'));
// The names of the reverse scripts that serve a migration: all of the --rollback folder's, and those of the named
// folders around it. A named folder serves the parent of the folder holding it (svc2/ for svc2/docs/rollback/, the root
// for docs/rollback/ and docs/team/rollback/: what is under a docs folder is cut off, but for the folders that hold a
// migration beside it: docs/svc1/rollback/ serves svc1/), so another service's never counts; of those, only the nearest (svc1/db/rollback/ over a
// top-level docs/rollback/).
function reverseNames(rollbacks, migration, dir, all) {
  const own = segments(dirname(migration));
  const near = (f) => {
    let holding = segments(dirname(dirname(f)));
    const docs = holding.findIndex((d) => /^docs?$/i.test(d)); // docs/team/rollback serves what holds docs/ (#1210)
    if (docs >= 0) {
      const served = [...holding.slice(0, docs), ...holding.slice(docs + 1)];
      while (served.length > docs && !all.some((m) => m.startsWith(`${served.join('/')}/`))) served.pop();
      holding = [...served, 'docs'];
    }
    if (!holding.slice(0, -1).every((d, i) => own[i] === d)) return -1;
    let n = 0;
    while (n < holding.length && holding[n] === own[n]) n++;
    return n;
  };
  const named = rollbacks.filter((f) => dirname(f) !== dir).map((f) => ({ f, n: near(f) })).filter(({ n }) => n >= 0);
  const best = Math.max(-1, ...named.map(({ n }) => n));
  return new Set([...rollbacks.filter((f) => dirname(f) === dir), ...named.filter(({ n }) => n === best).map(({ f }) => f)].map(reverseName));
}
const SQL_RUNNER = 'a .down.sql beside it is only safe when the runner skips it (one that applies every *.sql runs it as an up step): keep the reverse script in docs/rollback/<name>.rollback.sql (Prisma: the migration folder name), or a folder passed with --rollback <dir>';

// Why a migration has no way back, or null when it has one (or says it is forward-only). reversed: the names of the
// reverse scripts in the repo's rollback folder.
export function migrationProblem(path, text, exists = (p) => existsSync(p), reversed = new Set()) {
  if (FORWARD_ONLY.test(text)) return null;
  const name = basename(path);
  const say = (what) => `${what}; write the reverse step, or a comment \`forward-only: <why>\` when there can be none`;
  if (name.endsWith('.sql')) {
    if (/\.down\.sql$/.test(name) || /^U\d/.test(name)) return null; // the reverse files themselves
    if (/^R__/.test(name)) return null; // Flyway repeatable: rerun whole on each change, no version to undo
    if (/\+goose\s+Up/i.test(text)) return /\+goose\s+Down[\s\S]*?^\s*(?!--)\S/im.test(text) ? null : say('its `-- +goose Down` section is missing or empty');
    if (/--\s*migrate:up/i.test(text)) return /--\s*migrate:down[\s\S]*?^\s*(?!--)\S/im.test(text) ? null : say('its `-- migrate:down` section is missing or empty');
    const flyway = /^V([\d._]+)__/.exec(name);
    if (flyway) return readdirSafe(dirname(path)).some((f) => f.startsWith(`U${flyway[1]}__`)) ? null : say(`no U${flyway[1]}__ undo file beside it`);
    const stem = name === 'migration.sql' ? basename(dirname(path)) : name.replace(/(?:\.up)?\.sql$/, '');
    const version = /^\d+/.exec(stem)?.[0];
    if (reversed.has(stem) || (version && reversed.has(version))) return null;
    const none = `no reverse script in a rollback folder; ${SQL_RUNNER}`;
    if (/\.up\.sql$/.test(name)) return exists(join(dirname(path), `${stem}.down.sql`)) ? null : say(`no ${stem}.down.sql beside it and ${none}`);
    // Prisma (migration.sql in its own folder), Drizzle and plain SQL have no down step of their own.
    return exists(join(dirname(path), 'down.sql')) || exists(join(dirname(path), `${stem}.down.sql`)) ? null : say(`plain SQL with no down step (Prisma and Drizzle generate none): no down.sql or ${stem}.down.sql beside it and ${none}`);
  }
  if (name.endsWith('.py')) {
    const up = /^[ \t]*def\s+upgrade\s*\(/m.exec(text);
    if (up) {
      const down = /^[ \t]*def\s+downgrade\s*\(/m.exec(text);
      const body = down && pyBody(text, down.index);
      if (!body) return say('downgrade() is missing or empty');
      return /^raise\b[^\n]*(?:\([\s\S]*\))?$/.test(body) ? say('downgrade() only raises') : null;
    }
    if (/class\s+Migration\b/.test(text)) {
      const none = (r) => !r || r === 'None';
      if (calls(text, 'RunPython').some((a) => none(reverseOf(a, 'reverse_code')))) return say('RunPython without reverse_code');
      if (calls(text, 'RunSQL').some((a) => none(reverseOf(a, 'reverse_sql')))) return say('RunSQL without reverse_sql');
    }
    return null; // Django's other operations reverse themselves
  }
  if (name.endsWith('.rb')) {
    if (/IrreversibleMigration/.test(text)) return say('it raises IrreversibleMigration');
    if (/^\s*def\s+change\b/m.test(text)) return railsChange(text, say);
    return /^\s*def\s+down\b/m.test(text) ? null : say('def up with no def down');
  }
  if (name.endsWith('.go')) return /AddMigration\w*\(\s*[\w.]+\s*,\s*nil\s*\)/.test(text) ? say('its down function is nil') : null;
  // PHP (Laravel, Phinx), JS and TS (Knex, TypeORM, Sequelize, node-pg-migrate): an up needs a down with a body.
  if (!/\bup\s*[(:=]/.test(text)) return null;
  if (/^\s*(?:public\s+)?function\s+change\s*\(/m.test(text)) return null; // Phinx's reversible change()
  const down = /\b(?:function\s+down|exports\.down\s*=|(?:async\s+)?down\s*[(:=])/.exec(text);
  if (!down) return say('no down step');
  if (/\bdown\s*[:=]\s*(?:null|undefined)\b/.test(text)) return say('its down step is empty');
  // An arrow with an expression body (`down = (knex) => knex.schema.dropTable('t')`) has no braces of its own.
  if (/^[^{;]*?=>\s*(?!\{)\S/.test(text.slice(down.index + down[0].length))) return null;
  const body = braceBody(text, down.index);
  return body === null || body ? null : say('its down step is empty');
}

// Rails cannot reverse these inside change: raw SQL outside a reversible or up_only block, a column removed without its
// type, a table dropped with nothing to rebuild it from, or a column changed in place.
function railsChange(text, say) {
  const lines = text.split('\n');
  // A call's arguments: the rest of its line without parentheses or a trailing comment.
  const argsOf = (l, fn) => topArgs(l.replace(new RegExp(`^\\s*${fn}\\b\\(?`), '').replace(/\s#[^'"]*$/, '').replace(/\)\s*$/, ''));
  const isType = (a) => /^:?type\s*(?::|=>)/.test(a);
  const positional = (args) => args.filter((a) => !/^:?\w+\s*(?::\s|=>)/.test(a));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const block = /^(\s*)(?:reversible|up_only)\b/.exec(l);
    if (block) {
      // Skip the block: to the `end` at its own indent, or only its line when it closes there.
      if (/\bdo\b/.test(l) && !/\bend\s*$/.test(l)) while (i + 1 < lines.length && !new RegExp(`^${block[1]}end\\b`).test(lines[i + 1])) i++;
      continue;
    }
    if (/^\s*execute\b/.test(l)) return say('def change runs execute outside a reversible or up_only block');
    if (/^\s*remove_column\b/.test(l)) {
      const a = argsOf(l, 'remove_column');
      if (positional(a).length < 3 && !a.some(isType)) return say('def change calls remove_column without the column type');
    }
    if (/^\s*remove_columns\b/.test(l) && !argsOf(l, 'remove_columns').some(isType)) return say('def change calls remove_columns without type:');
    if (/^\s*drop_table\b/.test(l) && argsOf(l, 'drop_table').length < 2 && !/\b(?:do|\{)/.test(l.replace(/^\s*drop_table\b/, ''))) return say('def change calls drop_table with no block or options to rebuild it from');
    if (/^\s*change_column\b/.test(l)) return say('def change calls change_column');
  }
  return null;
}

function readdirSafe(dir, options) {
  try { return readdirSync(dir, options); } catch { return []; }
}

const git = (root, ...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
// A path list from git: -z keeps non-ASCII names unquoted; a failed or cut-off list is an error, never a short list.
const gitPaths = (root, ...args) => {
  const r = git(root, ...args, '-z');
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.error?.message ?? r.stderr).trim()}`);
  return r.stdout.split('\0').filter(Boolean);
};

// The migration files to check: those changed against the merge base with the default branch (committed, staged,
// unstaged and untracked), or all of them when there is no git or no default branch, or when asked.
// Every file below root: git's own list when there is git (it honours .gitignore), else a walk that prunes the folders
// that are not the repo's own; callers drop those from git's list too. Dirents never follow a symlink.
const inGit = (root) => git(root, 'rev-parse', '--git-dir').status === 0;
function repoFiles(root, git_ = inGit(root)) {
  const walk = (d, rel = '') => readdirSafe(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
    ? (NOT_OURS.test(e.name) ? [] : walk(join(d, e.name), `${rel}${e.name}/`)) : [`${rel}${e.name}`]));
  return git_ ? gitPaths(root, 'ls-files', '--cached', '--others', '--exclude-standard') : walk(root);
}

function migrationFiles(root, base, all) {
  const g = inGit(root);
  const list = (files) => [...new Set(files)].filter(isMigration).sort(); // ls-files lists a conflicted path once per stage
  if (!all && g) {
    const picked = pickBase(root, base);
    if (picked) {
      const { ref, mergeBase } = picked;
      // --relative: a root below the repo's top (services/api in a monorepo) gets paths from itself, only its own.
      const changed = gitPaths(root, 'diff', '--relative', '--name-only', '--diff-filter=AMR', mergeBase);
      return { files: list([...changed, ...gitPaths(root, 'ls-files', '--others', '--exclude-standard')]), against: ref };
    }
    if (base) return { files: [], note: `base ${base} not found` };
    // A shallow CI clone, or a default branch named otherwise (trunk, develop): say why old migrations are checked too.
    return { files: list(repoFiles(root, g)), against: 'all', note: 'no default branch found (origin/HEAD, origin/main, origin/master, origin/develop, main, master, develop): every migration was checked; pass --base <ref> to check only the changed ones' };
  }
  return { files: list(repoFiles(root, g)), against: 'all' };
}

// rollback: the --rollback folder, relative to root (rollbackDir).
export function migrations(root, base, all, rollback) {
  const { files: found, against, note } = migrationFiles(root, base, all);
  // A reverse script in the rollback folder is no migration of its own (migrations/rollback/0001_a.sql).
  const files = found.filter((f) => !isRollback(f, rollback));
  // git's list keeps a file deleted but not staged: a missing or empty script (read gives '') is no way back.
  const rollbacks = found.some((f) => f.endsWith('.sql')) ? repoFiles(root).filter((f) => isRollback(f, rollback) && read(join(root, f)).trim()) : [];
  // Every migration of the repo, not only the changed ones: a folder that holds one is what a docs/<name>/rollback/ serves.
  const every = rollbacks.length ? repoFiles(root).filter((f) => isMigration(f) && !isRollback(f, rollback)) : [];
  const problems = [];
  for (const f of files) {
    const p = join(root, f);
    if (!existsSync(p)) continue;
    const why = migrationProblem(p, read(p), undefined, reverseNames(rollbacks, f, rollback, every));
    if (why) problems.push({ file: f, problem: why });
  }
  return { against, files, problems, ...(note ? { note } : {}) };
}

// --rollback as a folder from the root (./docs/rollback/, or an absolute path inside the root, through any symlink), or
// null for the root itself or a folder outside it.
export function rollbackDir(root, dir) {
  const real = (p) => { try { return realpathSync(p); } catch { return p; } };
  const rel = relative(real(root), real(resolve(root, dir)));
  return !rel || rel.startsWith('..') || isAbsolute(rel) ? null : rel.split(sep).join('/');
}

function done(code, value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
  process.exitCode = code;
}

const USAGE = 'usage: backend.mjs check [--root <dir>] [--timeout <minutes>] [--base <ref>] [--changed <ref>] [--rollback <dir>] | backend.mjs migrations [--root <dir>] [--base <ref> | --all] [--rollback <dir>]\n';

// realpath: an install path through a symlink (/tmp on macOS, a linked ~/.claude) must still run the CLI.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  let positionals = [];
  let o = {};
  let tokens = [];
  try {
    ({ positionals, values: o, tokens } = parseArgs({ allowPositionals: true, tokens: true, options: { root: { type: 'string' }, timeout: { type: 'string' }, base: { type: 'string' }, changed: { type: 'string' }, all: { type: 'boolean' }, rollback: { type: 'string' } } }));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
  }
  const root = resolve(o.root ?? process.cwd());
  const minutes = Number(o.timeout ?? 20);
  const rollback = o.rollback === undefined ? undefined : rollbackDir(root, o.rollback);
  const since = tokens.filter((t) => t.kind === 'option' && t.name === 'changed').length;
  if (rollback === null) {
    process.stderr.write(`--rollback ${o.rollback}: name a folder inside the root (${root}), not the root itself\n`);
    process.exitCode = 64;
  } else if (positionals[0] === 'check' && Number.isFinite(minutes) && minutes > 0 && o.changed !== '' && since < 2) {
    await takeSlot('dev-backend check', root);
    check(root, minutes, o.base, rollback, o.changed);
  } else if (positionals[0] === 'migrations' && !since) {
    const m = migrations(root, o.base, o.all, rollback);
    done(m.problems.length ? 1 : 0, { ok: !m.problems.length, ...m });
  } else {
    process.stderr.write(USAGE);
    process.exitCode = 64;
  }
}
