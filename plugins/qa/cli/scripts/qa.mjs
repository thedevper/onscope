#!/usr/bin/env node
// qa-cli's mechanical steps. Run from the tool's repo root (or pass --root):
//   qa.mjs requirements [--file qa/requirements.md]  check the requirements file and its folder of feature files (formats.md); exit 2 when missing
//   qa.mjs bugs [--dir qa/bugs]                      check every bug report; print the line that reruns each bug's test
//   qa.mjs init                                      make qa/cli/ and qa/cli/bugs/, keep .qa-cli/ out of git
//   qa.mjs sandbox                                   make a throwaway sandbox for probing by hand and print its env
//   qa.mjs run [--pr N]                              run the kept checks, then the bug tests, each in a fresh sandbox
//   qa.mjs bug-test <file>… [--repeat N]             run scenarios alone (an explorer's or a judge's check)
//   qa.mjs report [--pr N]                           write .qa-cli/comment.md and print it
// With cli-plugin set, sandbox, run and bug-test can start paid sessions: each refuses (exit 4) and prints the most it
// can spend unless --yes-spend <USD> covers that figure, passed only after the owner said yes to it.
// Every command prints JSON on stdout. A failing check is a finding, never an error: run exits 0 when the suite ran.
// Exit 2: no requirements file. Exit 3: cli-setup failed, so nothing was checked. Exit 4: spending not approved.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseBug, parseRequirements } from './lib/formats.mjs';
import { takeSlot } from '../../scripts/lib/slot.mjs';
import { loadRequirements, requirementFiles } from '../../scripts/lib/requirements.mjs';
import { REPORT_NAME, scanBugs, skippedSection } from '../../scripts/lib/skipped-bugs.mjs';
import { addHistory, bugOutcome, count, markWatch, parseHistory, replayed, scenarioResult, testIds, trend, usedSessions } from './lib/suite.mjs';

const SELF = fileURLToPath(import.meta.url);
const PLUGIN = resolve(dirname(SELF), '..');
const { positionals, values: opt } = parseArgs({
  allowPositionals: true,
  options: { root: { type: 'string' }, file: { type: 'string' }, dir: { type: 'string' }, pr: { type: 'string' }, repeat: { type: 'string' }, 'yes-spend': { type: 'string' } },
});
const root = resolve(opt.root ?? process.cwd());
const out = join(root, '.qa-cli');
const print = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
const fail = (code, message, extra = {}) => {
  print({ ok: false, message, ...extra });
  process.exit(code);
};
if (opt.repeat !== undefined && positionals[0] !== 'bug-test') fail(1, '--repeat is for bug-test only: qa.mjs bug-test <file>… --repeat N');
if (opt['yes-spend'] !== undefined && !['run', 'bug-test', 'sandbox'].includes(positionals[0])) fail(1, '--yes-spend is for run, bug-test and sandbox only');
const today = () => new Date().toLocaleDateString('sv-SE');
const reqFile = resolve(root, opt.file ?? 'qa/requirements.md');
const hasRequirements = () => requirementFiles(reqFile).length > 0;
const historyFile = join(out, 'history.jsonl');
const history = () => (existsSync(historyFile) ? parseHistory(readFileSync(historyFile, 'utf8')) : []);
const shellQuote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
// formats.mjs's rule for paths (kept byte-equal with qa-web's copy, so not exported from there).
const inRepo = (p) => typeof p === 'string' && p !== '' && !/^[/\\~]|^[a-zA-Z]:|(^|[/\\])\.\.([/\\]|$)/.test(p);
const isFile = (p) => existsSync(p) && statSync(p).isFile();
const CLI_DIR = join('qa', 'cli');
const BUG_DIR = join('qa', 'cli', 'bugs');
// A scenario is a shell script or a Node script; a name starting with _ is a helper the scenarios share, not a test.
const SCENARIO = /^[^_.][^/\\]*\.(sh|mjs)$/;
// A bug's regression test: a scenario under qa/cli/bugs/.
const isBugTest = (p) => normalize(p).startsWith(BUG_DIR + sep) && SCENARIO.test(basename(p));
// Names a scenario's environment sets itself (sandbox() sets them over any cli-env value); cli-env is refused them,
// so the requirements never ask for a value the tool would not see.
const CLAUDE_SIGN_IN = new Set(['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']);
const RESERVED = /^(PATH|HOME|TMPDIR|PWD|LANG|TERM|NO_COLOR|CLAUDE_CONFIG_DIR|XDG_\w+|GIT_\w+|QA_\w+|NODE_OPTIONS)$/;
// Each number setting: its default, its range, and whether it is whole.
const SETTINGS = { 'cli-timeout': { def: 120, lo: 1, hi: 1800, whole: true }, 'cli-sessions': { def: 10, lo: 0, hi: 200, whole: true }, 'cli-budget-usd': { def: 0.5, lo: 0.01, hi: 20, whole: false } };
// The line that reruns a bug's test as qa-cli does (a fresh sandbox), for a developer's check.
// `qa` is the script as the reader should see it: this one's path, or `<qa>/scripts/qa.mjs cli` (qa's entry script) where others read it.
const rerunLine = (test, qa = shellQuote(SELF)) => `node ${qa} bug-test ${shellQuote(test)}`;

// The requirements file, with qa-cli's own front matter keys checked (formats.md, "How CLI QA runs").
function requirements() {
  const set = loadRequirements(reqFile, parseRequirements);
  if (!set) fail(2, `no requirements file at ${reqFile}: ask the user what the tool must do and its acceptance criteria, then write it in the format of ${join(PLUGIN, 'formats.md')}`);
  const { data, problems, text } = set;
  const m = data.meta;
  // formats.mjs drops a value's outer quotes; a command that starts and ends with a quoted word keeps them.
  for (const k of ['cli', 'cli-setup']) {
    const line = new RegExp(`^${k}:[ \\t]*(.*)$`, 'm').exec(text)?.[1] ?? '';
    const q = line[0];
    // Only a line whose first word is a whole quoted word followed by a space; `"node "$X/y.mjs""` quotes the value.
    if ((q === '"' || q === "'") && typeof m[k] === 'string' && new RegExp(`^${q}[^${q}]*${q}[ \\t]`).test(line) && line.startsWith(q + m[k] + q)) m[k] = q + m[k] + q;
  }
  for (const k of ['cli', 'cli-setup']) if (m[k] !== undefined && (typeof m[k] !== 'string' || !m[k])) problems.push(`${k} must be one command on one line, such as ${k === 'cli' ? 'node "$QA_ROOT/bin/tool.mjs"' : 'npm ci'}`);
  if (m['cli-plugin'] !== undefined) {
    if (!inRepo(m['cli-plugin'])) problems.push(`cli-plugin "${m['cli-plugin']}" must be one folder inside the repo, such as . or plugins/example`);
    else if (!isFile(join(root, m['cli-plugin'], '.claude-plugin', 'plugin.json'))) problems.push(`cli-plugin ${m['cli-plugin']} has no .claude-plugin/plugin.json: name the folder that holds the plugin`);
  }
  if (m['cli-env'] !== undefined) {
    if (!Array.isArray(m['cli-env']) || !m['cli-env'].every((n) => /^[A-Z_][A-Z0-9_]*$/.test(n))) problems.push('cli-env must be a list of environment variable names, such as [CLAUDE_CODE_OAUTH_TOKEN]');
    else for (const n of m['cli-env']) {
      if (RESERVED.test(n)) problems.push(`cli-env cannot pass ${n}: the sandbox sets it, so the tool never sees the real one`);
      // Only the shim caps a session and only cli-plugin installs it: a Claude sign-in without it spends uncapped.
      else if (CLAUDE_SIGN_IN.has(n) && m['cli-plugin'] === undefined) problems.push(`cli-env passes ${n} only with cli-plugin set: without it no session is capped or gated by --yes-spend`);
    }
  }
  for (const [k, { lo, hi, whole }] of Object.entries(SETTINGS)) {
    if (m[k] === undefined) continue;
    const n = Number(m[k]);
    if (typeof m[k] !== 'string' || !/^\d+(\.\d+)?$/.test(m[k]) || (whole && !Number.isInteger(n)) || n < lo || n > hi) problems.push(`${k} must be ${whole ? 'a whole number' : 'a number'} from ${lo} to ${hi}, got ${JSON.stringify(m[k])}`);
  }
  return { file: reqFile, ...(set.files.join() !== reqFile && { files: set.files }), ...data, checks: [...data.criteria, ...data.matrix.cells], problems };
}
const setting = (meta, k) => (meta[k] === undefined ? SETTINGS[k].def : Number(meta[k]));
// The most a command can spend: `times` sandboxes, each with cli-sessions sessions of cli-budget-usd. A command that can
// spend starts nothing unless --yes-spend covers it; the requirements (a PR head's own file) set the figure, so only the
// owner's yes to it, passed as the flag, lets it run.
function spendGate(meta, times) {
  if (meta['cli-plugin'] === undefined) return;
  const sessions = setting(meta, 'cli-sessions');
  const each = setting(meta, 'cli-budget-usd');
  // Rounded up to the cent (after a float fix), so a figure that covers it covers every session's cap.
  const most = Math.ceil(Math.round(times * sessions * each * 1e6) / 1e4) / 100;
  const yes = opt['yes-spend'];
  if (!most || (yes !== undefined && /^\d+(\.\d+)?$/.test(yes) && Number(yes) >= most)) return;
  const why = `${times > 1 ? `${times} repeats × ` : ''}cli-sessions ${sessions} × cli-budget-usd $${each}`;
  fail(4, `this can spend up to $${most} on headless Claude Code sessions (${why}), and ${yes === undefined ? 'no --yes-spend was given' : `--yes-spend ${yes} does not cover it`}; nothing ran. Tell the owner the figure; after their yes, run it again with --yes-spend ${most}`, { atMostUsd: most });
}

const num = (f) => Number(/^BUG-(\d+)/.exec(f)[1]);
function bugs() {
  const dir = resolve(root, opt.dir ?? 'qa/bugs');
  if (!existsSync(dir)) return [];
  const seen = new Map();
  return readdirSync(dir).filter((f) => REPORT_NAME.test(f)).sort((a, b) => num(a) - num(b) || a.localeCompare(b)).map((f) => {
    const { data, problems } = parseBug(readFileSync(join(dir, f), 'utf8'));
    const id = data.meta.id;
    if (id && id !== `BUG-${num(f)}`) problems.push(`id ${id} does not match the file name ${f}`);
    if (id && seen.has(id)) problems.push(`${id} is also used by ${seen.get(id)}`);
    if (id) seen.set(id, f);
    const t = data.meta.test;
    const before = problems.length;
    if (t !== undefined && typeof t !== 'string') problems.push('test must be one path, such as qa/cli/bugs/BUG-3-empty-config.sh');
    else if (typeof t === 'string') {
      if (!inRepo(t)) problems.push(`test "${t}" must be a path inside the repo, such as qa/cli/bugs/BUG-3-empty-config.sh`);
      else if (data.meta.status !== 'wontfix' && !isFile(join(root, t))) problems.push(`test ${t} does not exist: write the regression test (formats.md) before the report, or fix the path`);
    }
    return { file: join(dir, f), ...data, cli: typeof t === 'string' && isBugTest(t), testOk: problems.length === before, problems };
  });
}
// The reports bugs() does not read, and the next free number over read and unread alike (#1347).
const scan = () => scanBugs(root, resolve(root, opt.dir ?? 'qa/bugs'), resolve(root, BUG_DIR));

function init() {
  const written = [];
  for (const d of [CLI_DIR, BUG_DIR]) {
    if (!existsSync(join(root, d))) {
      mkdirSync(join(root, d), { recursive: true });
      written.push(join(root, d));
    }
  }
  // .qa-cli/ holds what scenarios printed, which may echo a path or a value of the machine: never committed.
  const ignore = join(root, '.gitignore');
  const cur = existsSync(ignore) ? readFileSync(ignore, 'utf8') : '';
  if (!/^\/?\.qa-cli\/?$/m.test(cur)) {
    appendFileSync(ignore, `${cur && !cur.endsWith('\n') ? '\n' : ''}.qa-cli/\n`);
    written.push(ignore);
  }
  return { ok: true, written };
}

// The real claude on the PATH qa.mjs was started with, or null.
function realClaude() {
  // Inside a sandbox (a hand probe's shell), the first claude on PATH is that sandbox's shim: take the real one it uses.
  if (process.env.QA_REAL_CLAUDE !== undefined) return process.env.QA_REAL_CLAUDE || null;
  for (const d of (process.env.PATH ?? '').split(delimiter)) {
    const p = d && join(d, 'claude');
    if (p && isFile(p)) return realpathSync(p);
  }
  return null;
}

// A throwaway sandbox: its own HOME, Claude Code config dir, XDG dirs, git config and a fresh git repo as the working
// folder, so nothing a scenario or a hand probe does reaches the user's real ~/.claude, ~/.config or ~/.gitconfig. The
// environment holds PATH, a few terminal settings, the QA_ names and the cli-env names, nothing else of the caller's.
// `sessions` is the folder the claude shim claims headless sessions in, one file each (one per run, or the sandbox's own).
function sandbox(meta, sessions) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'qa-cli-')));
  const home = join(dir, 'home');
  // Real paths, as dir is: a home reached through a symbolic link (macOS's /var/folders is /private/var/folders) is the same home.
  const real = [homedir(), process.env.HOME].filter(Boolean).map((h) => (existsSync(h) ? realpathSync(h) : resolve(h)));
  if (real.some((h) => home === h || h.startsWith(home + '/') || home.startsWith(join(h, '.claude')))) fail(1, `the sandbox ${dir} would be the real home, hold it, or sit in its .claude: set TMPDIR to a folder outside the real home`);
  const paths = { home, config: join(home, '.claude'), xdgConfig: join(home, '.config'), xdgData: join(home, '.local', 'share'), xdgCache: join(home, '.cache'), xdgState: join(home, '.local', 'state'), tmp: join(dir, 'tmp'), repo: join(dir, 'repo'), bin: join(dir, 'bin') };
  for (const p of Object.values(paths)) mkdirSync(p, { recursive: true });
  writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = QA Sandbox\n\temail = qa@example.test\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n');
  const plugin = meta['cli-plugin'] !== undefined ? join(root, meta['cli-plugin']) : null;
  const env = {
    ...Object.fromEntries([].concat(meta['cli-env'] ?? []).filter((n) => process.env[n] !== undefined).map((n) => [n, process.env[n]])),
    PATH: [paths.bin, process.env.PATH ?? '/usr/bin:/bin'].join(delimiter),
    HOME: home,
    TMPDIR: paths.tmp,
    CLAUDE_CONFIG_DIR: paths.config,
    XDG_CONFIG_HOME: paths.xdgConfig,
    XDG_DATA_HOME: paths.xdgData,
    XDG_CACHE_HOME: paths.xdgCache,
    XDG_STATE_HOME: paths.xdgState,
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    // ssh finds its home from the user database, not HOME, so git over ssh would read the real ~/.ssh (config, keys,
    // known_hosts): git's ssh gets none of it. A tool that runs ssh itself is not covered (formats.md, limits).
    GIT_SSH_COMMAND: `ssh -F /dev/null -o IdentityFile=none -o IdentitiesOnly=yes -o IdentityAgent=none -o UserKnownHostsFile="${join(home, 'known_hosts')}" -o GlobalKnownHostsFile=/dev/null`,
    LANG: process.env.LANG ?? 'C.UTF-8',
    TERM: 'dumb',
    NO_COLOR: '1',
    QA_ROOT: root,
    QA_SANDBOX: dir,
  };
  if (meta.cli) {
    // QA_CLI is one path, so `$QA_CLI add` works unquoted in bash and in a Node exec; the cli: line runs in sh with
    // QA_ROOT set, from the scenario's own folder.
    env.QA_CLI = join(paths.bin, 'qa-cli-tool');
    writeFileSync(env.QA_CLI, `#!/bin/sh\nexec sh -c ${shellQuote(`${meta.cli} "$@"`)} qa-cli-tool "$@"\n`);
    chmodSync(env.QA_CLI, 0o755);
  }
  if (plugin) {
    // Headless sessions go through the shim: the plugin loaded, a budget per session and a cap per run.
    Object.assign(env, { QA_PLUGIN_DIR: plugin, QA_BUDGET_USD: String(setting(meta, 'cli-budget-usd')), QA_SESSIONS_MAX: String(setting(meta, 'cli-sessions')), QA_SESSIONS_DIR: sessions ?? join(dir, 'sessions'), QA_REAL_CLAUDE: realClaude() ?? '' });
    writeFileSync(join(paths.bin, 'claude'), `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(join(PLUGIN, 'scripts', 'claude-shim.mjs'))} "$@"\n`);
    chmodSync(join(paths.bin, 'claude'), 0o755);
  }
  const git = spawnSync('git', ['init', '-q', paths.repo], { env, encoding: 'utf8' });
  if (git.status !== 0) fail(1, `git init in the sandbox failed: ${git.stderr || git.error?.message}`);
  return { dir, ...paths, env };
}

// One scenario in a fresh sandbox, its process group stopped at cli-timeout. The sandbox is removed after.
// A sandbox removed, even one a scenario left read-only (Go's module cache is); a failure is said, never thrown, so it
// costs no result.
function removeBox(dir) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    spawnSync('chmod', ['-R', 'u+w', dir]);
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      process.stderr.write(`qa-cli: could not remove the sandbox ${dir}: ${e.message}\n`);
    }
  }
}

// The scenario running now: a signal ends node without its exit handlers, and the scenario is in a group of its own, so
// it ran on, its sandbox left behind (#1201).
let stopScenario = () => {};
let armed = false;
function stopOnSignal() {
  if (armed) return;
  armed = true;
  process.on('exit', () => stopScenario());
  for (const [sig, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) process.once(sig, () => process.exit(code));
}

function runScenario(meta, file, sessions) {
  stopOnSignal();
  const box = sandbox(meta, sessions);
  const cmd = file.endsWith('.sh') ? 'bash' : process.execPath;
  const ms = setting(meta, 'cli-timeout') * 1000;
  return new Promise((done) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    // The last 64 KB of each stream: the error is at the end. The marker is watched as the output passes, since a
    // long output pushes it out of what is kept.
    const keep = (s, d) => (s + d).slice(-65_536);
    const mark = markWatch();
    const child = spawn(cmd, [join(root, file)], { cwd: box.repo, env: box.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const kill = () => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
    };
    stopScenario = () => {
      kill();
      removeBox(box.dir);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, ms);
    child.stdout.on('data', (d) => {
      mark.feed(String(d));
      stdout = keep(stdout, d);
    });
    child.stderr.on('data', (d) => (stderr = keep(stderr, d)));
    const end = (p) => {
      stopScenario = () => {};
      removeBox(box.dir);
      const r = scenarioResult({ ...p, stdout, stderr, timedOut, marked: mark.seen });
      done({ file, ...r, ids: testIds(file, readFileSync(join(root, file), 'utf8')), output: `${stdout}${stderr}`.slice(-4000) });
    };
    child.on('error', (e) => end({ spawnError: `${cmd} did not start: ${e.message}` }));
    // A child the scenario left running (a daemon) holds its pipes open, and close waits for them: when the scenario's
    // own process exits, its group is killed, and a child that left the group (setsid, detached) loses the pipes a
    // second later, so close comes. Only a scenario still running at its time is timed out.
    child.on('exit', () => {
      clearTimeout(timer);
      kill();
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, 1000).unref();
    });
    child.on('close', (code, signal) => end({ code, signal }));
  });
}

// The scenarios under a folder, as paths from the repo root, sorted; `skip` is a folder left out.
function scenarios(dir, skip) {
  const found = [];
  const walk = (d) => {
    for (const e of existsSync(join(root, d)) ? readdirSync(join(root, d), { withFileTypes: true }) : []) {
      const p = join(d, e.name);
      if (e.isDirectory() && p !== skip && !e.name.startsWith('_')) walk(p);
      else if (e.isFile() && SCENARIO.test(e.name)) found.push(p);
    }
  };
  walk(dir);
  return found.sort();
}

function commit() {
  const git = spawnSync('git', ['rev-parse', '--show-toplevel', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout?.trim().split('\n') ?? [];
  return git[0] && realpathSync(git[0]) === realpathSync(root) ? /^[0-9a-f]{40}$/.exec(git[1] ?? '')?.[0] : undefined;
}

function checkedRequirements() {
  const req = requirements();
  if (req.problems.length) fail(1, 'the requirements file has problems; fix them first', { problems: req.problems });
  return req;
}

// Everything run and bug-test share: checked requirements, then cli-setup (a build) once, in the repo.
function prepare() {
  const req = checkedRequirements();
  init();
  mkdirSync(out, { recursive: true });
  const setup = req.meta['cli-setup'];
  if (setup) {
    const r = spawnSync(setup, { cwd: root, shell: true, stdio: ['ignore', 2, 2] });
    if (r.status !== 0) fail(3, `cli-setup "${setup}" failed (${r.signal ?? `exit ${r.status}`}); its output is above. Nothing was checked.`);
  }
  return req;
}

const cost = (meta, sessions) => (meta['cli-plugin'] === undefined ? { plugin: false } : { plugin: true, sessions, cap: setting(meta, 'cli-sessions'), budgetUsd: setting(meta, 'cli-budget-usd'), atMostUsd: Math.round(sessions * setting(meta, 'cli-budget-usd') * 100) / 100 });

async function run() {
  spendGate(checkedRequirements().meta, 1);
  await takeSlot('qa-cli run', root);
  const req = prepare();
  const before = existsSync(join(out, 'run.json')) ? JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')) : null;
  rmSync(join(out, 'run.json'), { force: true });
  if (before && String(before.pr ?? '') !== String(opt.pr ?? '')) for (const f of ['review.md', 'explore.md', 'proposed.md']) rmSync(join(out, f), { force: true });
  // This run's own session count: a second run in the same repo must not reset it.
  const alive = (pid) => { try { return process.kill(pid, 0), true; } catch (e) { return e.code === 'EPERM'; } };
  const sessions = join(out, `sessions-${process.pid}`);
  // A run killed before its exit handler left its folder: one whose pid no longer runs is removed.
  for (const f of existsSync(out) ? readdirSync(out) : []) {
    const pid = Number(/^sessions-(\d+)$/.exec(f)?.[1]);
    if (pid && pid !== process.pid && !alive(pid)) rmSync(join(out, f), { recursive: true, force: true });
  }
  rmSync(sessions, { recursive: true, force: true });
  process.on('exit', () => rmSync(sessions, { recursive: true, force: true }));
  // One at a time: scenarios share the machine (ports, the session cap), and each has its own sandbox.
  const checks = [];
  for (const f of scenarios(CLI_DIR, BUG_DIR)) checks.push(await runScenario(req.meta, f, sessions));
  const all = bugs();
  const reports = all.filter((b) => !b.problems.length && b.cli && b.meta.status !== 'wontfix');
  // A report with problems is never run, so it would drop out unseen (a fixed bug whose test was deleted): it fails the
  // run as broken until it is fixed. A wontfix report's test is left alone, not an orphan.
  const badReports = all.filter((b) => b.problems.length).map((b) => ({ file: b.file, bug: b.meta.id ?? null, outcome: 'broken', error: b.problems.join('; ') }));
  const named = new Set(all.filter((b) => b.meta.status === 'wontfix' && typeof b.meta.test === 'string').map((b) => normalize(b.meta.test)));
  const byTest = new Map(reports.map((b) => [normalize(b.meta.test), b]));
  const bugFiles = scenarios(BUG_DIR);
  const bugTests = [];
  for (const f of bugFiles.filter((x) => byTest.has(x))) {
    const t = await runScenario(req.meta, f, sessions);
    bugTests.push({ ...t, bug: byTest.get(f).meta.id, outcome: bugOutcome(t, byTest.get(f)) });
  }
  const orphans = bugFiles.filter((f) => !byTest.has(f) && !named.has(f));
  const summary = count(checks, bugTests);
  summary.broken += badReports.length;
  summary.failed += badReports.length;
  const replay = replayed(req.checks.map((c) => c.id), checks, bugTests);
  const spent = cost(req.meta, usedSessions(sessions));
  const record = { root, sha: commit(), pr: opt.pr, date: today(), node: process.version, checks, bugTests, badReports, orphans, cost: spent, summary };
  writeFileSync(join(out, 'run.json'), JSON.stringify(record, null, 2));
  writeFileSync(historyFile, addHistory(history(), { date: record.date, sha: record.sha, pr: record.pr, ...summary, untested: replay.none.length, sessions: spent.sessions ?? 0 }).map((e) => JSON.stringify(e)).join('\n') + '\n');
  const { skipped } = scan();
  return { ok: true, ...(skipped.length && { skipped }), summary, replayed: replay, failing: [...checks.filter((t) => t.status !== 'passed').map(brief), ...bugTests.filter((b) => ['regressed', 'broken', 'resolved'].includes(b.outcome)).map((b) => ({ ...brief(b), bug: b.bug, outcome: b.outcome })), ...badReports], ...(orphans.length && { orphans }), cost: spent };
}

// What a run's or a bug-test's JSON gives of one scenario's result.
const brief = ({ file, ids, status, failedAt, error }) => ({ file, ids, status, failedAt, error });

// An explorer's or a judge's check of scenarios, alone, each run in a fresh sandbox: a bug's test must fail at its
// check every time; a kept check must pass every time.
async function bugTest() {
  const files = positionals.slice(1).map((f) => relative(root, resolve(root, f)) || f);
  if (!files.length) fail(1, 'usage: qa.mjs bug-test <scenario file>…');
  for (const f of files) if (!inRepo(f) || !isFile(join(root, f)) || !SCENARIO.test(f.split(/[/\\]/).pop())) fail(1, `${f} is not a .sh or .mjs scenario inside the repo`);
  const n = opt.repeat;
  if (n !== undefined && !/^([1-9]|1\d|20)$/.test(n)) fail(1, `--repeat takes a count from 1 to 20, got "${n}"`);
  spendGate(checkedRequirements().meta, Number(n ?? 1));
  const req = prepare();
  // Each repeat gets the run's session cap of its own, so a repeat never fails only because the ones before it spent it.
  const caps = [];
  process.on('exit', () => caps.forEach((d) => rmSync(d, { recursive: true, force: true })));
  const tests = [];
  for (let i = 0; i < Number(n ?? 1); i++) {
    caps.push(join(out, `bug-test-${process.pid}-${i}`));
    for (const f of files) tests.push(await runScenario(req.meta, f, caps[i]));
  }
  // A bug test with no marker can never show failedAt "check": say so, since it is the test's fault.
  const unmarked = [...new Set(tests.filter((t) => !t.marked && isBugTest(t.file)).map((t) => t.file))];
  return { ok: true, tests: tests.map((t) => ({ ...brief(t), marked: t.marked })), ...(unmarked.length && { unmarked }), cost: cost(req.meta, caps.reduce((s, d) => s + usedSessions(d), 0)) };
}

// A sandbox for probing by hand, kept until the caller removes it (`rm -rf` of the printed dir, or the Trash).
function handSandbox() {
  const req = checkedRequirements();
  spendGate(req.meta, 1);
  const box = sandbox(req.meta);
  // The cli-env values are the caller's secrets (a token): enter.sh and the printed env name them, never their values;
  // enter.sh takes them from the environment it is started in.
  const secret = new Set([].concat(req.meta['cli-env'] ?? []));
  const line = `cd ${shellQuote(box.repo)} && env -i ${Object.entries(box.env).map(([k, v]) => `${k}=${secret.has(k) ? `"$${k}"` : shellQuote(v)}`).join(' ')} bash`;
  const shown = Object.fromEntries(Object.entries(box.env).map(([k, v]) => [k, secret.has(k) ? '<from your environment>' : v]));
  writeFileSync(join(box.dir, 'enter.sh'), `#!/bin/sh\n${line}\n`, { mode: 0o700 });
  return { ok: true, dir: box.dir, repo: box.repo, env: shown, enter: `sh ${shellQuote(join(box.dir, 'enter.sh'))}` };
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
  const lines = [`## QA (command line) ${r.sha ? `on ${r.sha.slice(0, 7)}` : ''}`.trim(), '', 'Each scenario ran the real tool in a throwaway home, config dir and git repo, judged by the requirements, not the code. Report only: this never blocks the merge.', '', `**${s.passed} passed, ${s.failed} failed**, ${s.known} known bug${s.known === 1 ? '' : 's'} still open, ${s.resolved} that look fixed.`];
  if (r.cost?.plugin) lines.push('', `Cost: ${r.cost.sessions} headless Claude Code session${r.cost.sessions === 1 ? '' : 's'} (cap ${r.cost.cap}), each capped at $${r.cost.budgetUsd}: at most $${r.cost.atMostUsd}.`);
  const t = trend(history());
  if (t) lines.push('', `Trend: ${t}`);
  const bad = r.checks.filter((c) => c.status !== 'passed');
  if (bad.length) lines.push('', '### Failing checks', ...bad.map((c) => `- \`${c.file}\` (${c.ids.join(', ') || 'no criterion'}): ${c.error.split('\n')[0]}${c.failedAt === 'before' ? ', before any QA-CHECK line was printed (its setup broke, or it prints no marker)' : ''}`));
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
      if (rep?.meta.status === 'open' && (rep.meta.found === r.date || (r.pr && String(rep.meta.pr) === String(r.pr)))) lines.push('', `<details><summary>${b.bug} steps</summary>`, '', rep.sections.steps, '', `**Expected:** ${rep.sections.expected}`, '', `**Actual:** ${rep.sections.actual}`, '', `Rerun: \`${rerunLine(rep.meta.test, '<qa>/scripts/qa.mjs cli')}\``, '', '</details>');
    }
  }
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
  bugs: () => {
    const b = bugs();
    const { next, skipped } = scan();
    return { ok: !skipped.length && b.every((x) => !x.problems.length), next: `BUG-${next}`, ...(skipped.length && { skipped }), bugs: b.map(({ file, meta, cli, testOk, problems }) => ({ file, id: meta.id, status: meta.status, problems, ...(cli && testOk && { rerun: rerunLine(meta.test) }) })) };
  },
  init,
  sandbox: handSandbox,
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
