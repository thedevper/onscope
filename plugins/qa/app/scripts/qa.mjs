#!/usr/bin/env node
// qa-app's mechanical steps. Run from the app's repo root (or pass --root):
//   qa.mjs requirements [--file qa/requirements.md]  check the requirements file and its folder of feature files (formats.md); exit 2 when missing
//   qa.mjs bugs [--dir qa/bugs]                      check every bug report; print the line that reruns each one's flow
//   qa.mjs map                                       check the feature map (qa/feature-map.md); list its stale and broken
//                                                    entries and the checks no entry names
//   qa.mjs doctor                                    which tools are there, and what to install for each one missing
//   qa.mjs run [--pr N] [--accept-ui]                build, install and run the Maestro suite on the pinned simulator,
//                                                    then the bug flows; writes missing screenshot baselines first
//   qa.mjs bug-test <flow>… [--repeat-each N]        run bug or kept flows alone on the pinned simulator, N times each
//   qa.mjs a11y [--file hierarchy.json] [--min N]    unlabeled controls and small tap targets on the screen now shown
//   qa.mjs report [--pr N]                           write .qa-app/comment.md; print it and the images to attach
// Every command prints JSON on stdout. A failing flow is a finding, never an error: run exits 0 when Maestro ran, and 3
// with "not run: <why>" when a tool or the simulator is missing, never a pass.
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadFeatureMap, mapSection } from './lib/feature-map.mjs';
import { parseBug, parseRequirements } from './lib/formats.mjs';
import { loadRequirements, requirementFiles } from '../../scripts/lib/requirements.mjs';
import { REPORT_NAME, scanBugs, skippedSection } from '../../scripts/lib/skipped-bugs.mjs';
import { a11yFindings, bugId, parseFlow, parseJunit, pickDevice, recordCopy, replayed } from './lib/app.mjs';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { positionals, values: opt } = parseArgs({
  allowPositionals: true,
  options: { root: { type: 'string' }, file: { type: 'string' }, dir: { type: 'string' }, pr: { type: 'string' }, 'accept-ui': { type: 'boolean' }, 'repeat-each': { type: 'string' }, min: { type: 'string' } },
});
const root = resolve(opt.root ?? process.cwd());
const out = join(root, '.qa-app');
const FLOWS = join(root, 'qa', 'app');
const BUG_FLOWS = join(FLOWS, 'bugs');
const PIN = join(FLOWS, 'baseline.json');
const print = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
const fail = (code, message, extra = {}) => { print({ ok: false, message, ...extra }); process.exit(code); };
const parseJson = (s) => { try { return JSON.parse(s); } catch { return null; } };
const readJson = (f) => { try { return parseJson(readFileSync(f, 'utf8')); } catch { return null; } };
const bugNum = (f) => Number(/^BUG-(\d+)/.exec(f)[1]);
const today = () => new Date().toLocaleDateString('sv-SE');
const tail = (s) => String(s ?? '').trim().split('\n').slice(-15).join('\n');
// Maestro's own usage analytics stay off (docs.maestro.dev, environment variables), and so does its AI-analysis notice.
const ENV = { ...process.env, MAESTRO_CLI_NO_ANALYTICS: '1', MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true' };
const sh = (cmd, args, o = {}) => spawnSync(cmd, args, { cwd: root, env: ENV, encoding: 'utf8', maxBuffer: 64 << 20, ...o });
const inRepo = (p) => typeof p === 'string' && p !== '' && !/^[/\\~]|^[a-zA-Z]:|(^|[/\\])\.\.([/\\]|$)/.test(p);

const reqFile = resolve(root, opt.file ?? 'qa/requirements.md');
const hasRequirements = () => requirementFiles(reqFile).length > 0;
function requirements() {
  const file = reqFile;
  const set = loadRequirements(file, parseRequirements);
  if (!set) fail(2, `no requirements file at ${file}: ask the user for what the app must do and its acceptance criteria, then write it in the format of ${join(PLUGIN, 'formats.md')}`);
  const { data, problems } = set;
  // The app's own keys (formats.md, "The app under test"), checked here: formats.mjs stays byte-equal with qa-web's copy.
  const m = data.meta ?? {};
  if (m['app-id'] !== undefined && !/^[A-Za-z][\w-]*(\.[A-Za-z0-9][\w-]*)+$/.test(m['app-id'])) problems.push(`app-id "${m['app-id']}" must be the app's bundle id, such as com.example.booking`);
  if (m.build !== undefined && (typeof m.build !== 'string' || !m.build)) problems.push('build must be one command on one line, such as flutter build ios --simulator --debug');
  if (m['app-path'] !== undefined && !(inRepo(m['app-path']) && /\.app$/.test(m['app-path']))) problems.push(`app-path "${m['app-path']}" must be the built .app inside the repo, such as build/ios/iphonesimulator/Runner.app`);
  if (m['ios-device'] !== undefined && (typeof m['ios-device'] !== 'string' || !m['ios-device'])) problems.push('ios-device must be one simulator name, such as iPhone 16');
  if (m['ios-version'] !== undefined && !/^\d+(\.\d+){0,2}$/.test(m['ios-version'])) problems.push(`ios-version "${m['ios-version']}" must be an iOS version, such as 26.0`);
  for (const p of [].concat(m.platforms ?? [])) if (p !== 'ios') problems.push(`platform "${p}" is not run yet: qa-app runs on the iOS Simulator (Android is planned)`);
  return { file, ...(set.files.join() !== reqFile && { files: set.files }), ...data, checks: [...data.criteria, ...data.matrix.cells].map((c) => c.id), problems };
}

function bugs() {
  const dir = resolve(root, opt.dir ?? 'qa/bugs');
  if (!existsSync(dir)) return [];
  const seen = new Map();
  return readdirSync(dir).filter((f) => REPORT_NAME.test(f)).sort((a, b) => bugNum(a) - bugNum(b) || a.localeCompare(b)).map((f) => {
    const { data, problems } = parseBug(readFileSync(join(dir, f), 'utf8'));
    const { id, test: t, status, device } = data.meta;
    if (id && id !== `BUG-${bugNum(f)}`) problems.push(`id ${id} does not match the file name ${f}`);
    if (id && seen.has(id)) problems.push(`${id} is also used by ${seen.get(id)}`);
    if (id) seen.set(id, f);
    // A report stands on its regression flow: an open one naming a flow never written guards nothing.
    if (t !== undefined && !(inRepo(t) && /\.ya?ml$/.test(t))) problems.push(`test "${t}" must be a Maestro flow inside the repo, such as qa/app/bugs/BUG-3-no-phone.yaml`);
    else if (t && status === 'open' && !(existsSync(join(root, t)) && statSync(join(root, t)).isFile())) problems.push(`test ${t} does not exist: write the bug's flow (formats.md) before the report, or fix the path`);
    // A video goes up with the PR comment like a screenshot: one .mp4 or .mov inside the repo.
    if (data.meta.video !== undefined && !(inRepo(data.meta.video) && /\.(mp4|mov)$/i.test(data.meta.video))) problems.push('video must be one .mp4 or .mov file inside the repo, such as qa/bugs/BUG-3.mp4');
    if (device !== undefined && (typeof device !== 'string' || !device)) problems.push('device must be the simulator it was seen on, such as iPhone 16 (iOS 26.0)');
    const rerun = t ? `node ${JSON.stringify(join(PLUGIN, 'scripts', 'qa.mjs'))} bug-test ${JSON.stringify(t)}` : undefined;
    return { file: join(dir, f), ...data, ...(rerun && { rerun }), problems };
  });
}
// The reports bugs() does not read, and the next free number over read and unread alike (#1347).
const scan = () => scanBugs(root, resolve(root, opt.dir ?? 'qa/bugs'), resolve(root, BUG_FLOWS));

// The feature map (formats.md), shared with qa-web, checked against the requirements when there is a file.
const featureMap = () => loadFeatureMap(root, { checks: hasRequirements() ? requirements().checks : null, today: today(), on: 'app' });

// Each tool qa-app uses, how it is checked, and what to install when it is missing. Nothing is installed here: the
// skill asks the user first.
const TOOLS = [
  { tool: 'xcrun simctl', cmd: ['xcrun', ['simctl', 'help']], need: 'run', for: 'the iOS Simulator', install: 'Xcode from the App Store, opened once so it adds an iOS Simulator runtime' },
  { tool: 'java', cmd: ['java', ['-version']], need: 'run', for: 'Maestro', install: 'Java 17 or newer, such as brew install openjdk@17' },
  { tool: 'maestro', cmd: ['maestro', ['--version']], need: 'run', for: 'the regression suite', install: 'the Maestro CLI: curl -fsSL "https://get.maestro.mobile.dev" | bash (docs.maestro.dev)' },
  { tool: 'agent-device', cmd: ['agent-device', ['--version']], need: 'explore', for: "the explorer's driver (it can use Maestro alone without it)", install: 'npm install -g agent-device (Node 22.12 or newer)' },
];
function doctor() {
  return TOOLS.map(({ cmd, ...t }) => {
    const r = sh(cmd[0], cmd[1]);
    const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    let ok = !r.error && r.status === 0;
    // A quoted version first: `java -version` says "1.8.0_x" for Java 8, "17.0.2" from 9 on, and a bare "27" for a GA release.
    let version = ok ? (/version "([^"]+)"/.exec(text) ?? /(\d+(?:\.\d+)+)/.exec(text))?.[1] ?? null : null;
    // Maestro needs Java 17.
    if (ok && t.tool === 'java') {
      const major = /version "(?:1\.)?(\d+)/.exec(text)?.[1];
      if (!(Number(major) >= 17)) { ok = false; t.install = `Java 17 or newer (found ${version ?? 'an unknown version'}), such as brew install openjdk@17`; }
    }
    return { ...t, ok, version, ...(ok && { install: undefined }) };
  });
}

// "not run" is a result of its own, written where the report reads it, so a missing tool never reads as a pass.
function notRun(why, extra = {}, code = 3) {
  mkdirSync(out, { recursive: true });
  const res = { ok: false, ran: false, summary: `not run: ${why}`, pr: opt.pr ?? null, date: today(), ...extra };
  writeFileSync(join(out, 'results.json'), JSON.stringify(res, null, 2));
  print(res);
  process.exit(code);
}

// The pinned simulator: the one the baselines were made on (qa/app/baseline.json), else ios-device / ios-version from
// the requirements, else an iPhone 16 on the newest iOS runtime.
function device(meta) {
  // --accept-ui re-records every baseline, so it may move them: the requirements' device wins and is pinned after.
  const pin = opt['accept-ui'] && (meta['ios-device'] || meta['ios-version']) ? null : readJson(PIN);
  const name = pin?.device ?? meta['ios-device'] ?? 'iPhone 16';
  const os = pin?.os ?? meta['ios-version'];
  const notes = [];
  if (pin && meta['ios-device'] && meta['ios-device'] !== pin.device) notes.push(`ios-device names ${meta['ios-device']}, but the baselines were made on ${pin.device} (qa/app/baseline.json): it stays the pinned device until the user agrees to move the baselines with --accept-ui on the new one`);
  const list = sh('xcrun', ['simctl', 'list', 'devices', 'available', '-j']);
  const dev = list.status === 0 ? pickDevice(parseJson(list.stdout), name, os) : null;
  if (!dev) notRun(`no available simulator named "${name}"${os ? ` on iOS ${os}` : ''}: add it in Xcode (Window > Devices and Simulators), or name another with ios-device${pin ? ' and move the baselines to it with --accept-ui (qa/app/baseline.json pins this one)' : ''}`);
  return { dev, notes };
}

// Boot it and hold what changes a screenshot: a fixed status bar, light mode, the default text size.
function prepare(dev) {
  if (dev.state !== 'Booted') sh('xcrun', ['simctl', 'boot', dev.udid]);
  const up = sh('xcrun', ['simctl', 'bootstatus', dev.udid, '-b'], { timeout: 300000 });
  if (up.status !== 0) notRun(`the simulator ${dev.name} did not boot: ${tail(up.stderr) || 'no reason given'}`);
  sh('xcrun', ['simctl', 'status_bar', dev.udid, 'override', '--time', '9:41', '--batteryState', 'charged', '--batteryLevel', '100', '--cellularBars', '4', '--wifiBars', '3']);
  sh('xcrun', ['simctl', 'ui', dev.udid, 'appearance', 'light']);
  sh('xcrun', ['simctl', 'ui', dev.udid, 'content_size', 'large']);
}

// The build command from the requirements, run with a shell (formats.md: only on a branch whose requirements you trust).
function build(meta, dev) {
  const env = { ...ENV, ...Object.fromEntries([].concat(meta.env ?? []).map((e) => [e.slice(0, e.indexOf('=')), e.slice(e.indexOf('=') + 1)])) };
  if (meta.build) {
    const b = spawnSync(meta.build, { cwd: root, env, shell: true, encoding: 'utf8', maxBuffer: 64 << 20 });
    if (b.status !== 0) notRun('the build failed', { build: meta.build, log: tail(b.stderr || b.stdout) });
  }
  if (!meta['app-path']) return 'no app-path: key, so the app already on the simulator is tested as it is';
  const app = join(root, meta['app-path']);
  if (!existsSync(app)) notRun(`app-path ${meta['app-path']} is not there after the build: fix app-path: or build: in the requirements`);
  const i = sh('xcrun', ['simctl', 'install', dev.udid, app]);
  if (i.status !== 0) notRun(`simctl install failed: ${tail(i.stderr)}`);
  return null;
}

const flowFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => /\.ya?ml$/.test(f) && !/^config\.ya?ml$/.test(f) && !f.includes('.qa-app-record.')).sort().map((f) => join(dir, f)) : []);
const envArgs = (meta) => [].concat(meta.env ?? []).flatMap((e) => ['-e', e]);

// One Maestro run of the given flows; its JUnit report, read back. A report Maestro did not write is an error, not a pass.
function maestro(dev, files, name, meta) {
  const xml = join(out, `${name}.xml`);
  const dir = join(out, name);
  rmSync(xml, { force: true });
  rmSync(dir, { recursive: true, force: true });
  const r = sh('maestro', ['--device', dev.udid, 'test', ...files, '--format', 'junit', '--output', xml, '--test-output-dir', dir, ...envArgs(meta)], { timeout: 3600000 });
  if (!existsSync(xml)) notRun(`maestro wrote no report for ${name}: ${tail(r.stderr || r.stdout) || r.error?.message}`);
  const byName = new Map(files.map((f) => [parseFlow(readFileSync(f, 'utf8')).name ?? basename(f).replace(/\.ya?ml$/, ''), relative(root, f)]));
  return parseJunit(readFileSync(xml, 'utf8')).map((c) => ({ ...c, file: byName.get(c.name) ?? null }));
}

// Screenshot baselines: a reference an assertScreenshot names that is not on disk yet (or every one with --accept-ui)
// is recorded from a takeScreenshot copy of its flow, run beside it so its relative paths still hold. All copies go in
// one Maestro run: each start costs the JVM and the simulator's driver, and the shot names carry the flow's index.
const IMAGE = /\.(png|jpe?g)$/i;
function baselines(dev, files, meta) {
  const written = [];
  const skipped = [];
  const copies = [];
  files.forEach((f, i) => {
    const text = readFileSync(f, 'utf8');
    // Maestro's docs give every reference path its extension; whether it adds one is unchecked, so none is guessed.
    const shots = parseFlow(text).shots;
    skipped.push(...shots.filter((p) => !/\$\{/.test(p) && !IMAGE.test(p)).map((p) => ({ flow: relative(root, f), path: p, why: 'write the path with its extension, such as screenshots/home.png' })));
    const want = shots.filter((p) => !/\$\{/.test(p) && IMAGE.test(p) && (opt['accept-ui'] || !existsSync(join(dirname(f), p))));
    if (!want.length) return;
    const copy = recordCopy(text, `qaapp${i + 1}`, want);
    skipped.push(...copy.skipped.map((p) => ({ flow: relative(root, f), path: p, why: 'a path made from a variable is not recorded: write it as a plain path' })));
    copies.push({ f, tmp: f.replace(/\.ya?ml$/, '.qa-app-record.yaml'), copy });
  });
  if (!copies.length) return { written, skipped };
  // notRun exits the process, which skips a finally: the exit hook still removes the copies from the user's repo.
  const clean = () => { for (const c of copies) rmSync(c.tmp, { force: true }); };
  process.once('exit', clean);
  try {
    for (const c of copies) writeFileSync(c.tmp, c.copy.text);
    const cases = maestro(dev, copies.map((c) => c.tmp), 'record', meta);
    const shotsDir = join(out, 'record');
    for (const { f, tmp, copy } of copies) {
      const why = cases.find((c) => c.file === relative(root, tmp))?.message ?? 'the flow stopped before this screen';
      for (const s of copy.shots) {
        const got = findFile(shotsDir, `${s.name}.png`);
        const to = join(dirname(f), s.path);
        if (!inRepo(relative(root, to))) { skipped.push({ flow: relative(root, f), path: s.path, why: 'a baseline is written inside the repo only: write the path without ..' }); continue; }
        if (!got) { skipped.push({ flow: relative(root, f), path: s.path, why }); continue; }
        mkdirSync(dirname(to), { recursive: true });
        copyFileSync(got, to);
        written.push(relative(root, to));
      }
    }
  } finally {
    clean();
    process.off('exit', clean);
  }
  if (written.length && (opt['accept-ui'] || !existsSync(PIN))) writeFileSync(PIN, JSON.stringify({ device: dev.name, os: dev.os, at: today() }, null, 2) + '\n');
  return { written, skipped };
}
function findFile(dir, name) {
  if (!existsSync(dir)) return null;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { const hit = findFile(p, name); if (hit) return hit; } else if (e.name === name) return p;
  }
  return null;
}

function ensureFolders() {
  mkdirSync(BUG_FLOWS, { recursive: true });
  mkdirSync(out, { recursive: true });
  const ignore = join(root, '.gitignore');
  const cur = existsSync(ignore) ? readFileSync(ignore, 'utf8') : '';
  // The record copies sit beside their flows for a moment; a stopped run (Ctrl-C) must not leave them to be committed.
  const add = ['.qa-app/', '*.qa-app-record.yaml'].filter((l) => !cur.split(/\r?\n/).some((x) => x.trim().replace(/^\//, '') === l));
  if (add.length) appendFileSync(ignore, `${cur && !cur.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`);
}

function setup() {
  const req = requirements();
  if (req.problems.length) notRun('the requirements file has problems: run qa.mjs requirements and fix each one', { problems: req.problems }, 1);
  const missing = doctor().filter((t) => t.need === 'run' && !t.ok);
  if (missing.length) notRun(`missing ${missing.map((t) => t.tool).join(', ')}`, { missing: missing.map(({ tool, install }) => ({ tool, install })) });
  if (!req.meta['app-id']) notRun('the requirements need app-id: the bundle id the flows launch, such as com.example.booking (formats.md)', {}, 1);
  ensureFolders();
  const { dev, notes } = device(req.meta);
  prepare(dev);
  return { req, dev, notes };
}

function run() {
  const { req, dev, notes } = setup();
  const meta = req.meta;
  const installNote = build(meta, dev);
  if (installNote) notes.push(installNote);
  const kept = flowFiles(FLOWS);
  const bugFiles = flowFiles(BUG_FLOWS);
  const shots = baselines(dev, kept, meta);
  const suite = kept.length ? maestro(dev, kept, 'suite', meta) : [];
  // Bug flows run after, in a run of their own: a known bug fails there by design and never turns the suite red.
  const bugRun = bugFiles.length ? maestro(dev, bugFiles, 'bugs', meta) : [];
  // Each bug flow joined to its report: a failing flow of a bug marked fixed is a regression, a failure of the run.
  const statusOf = new Map(bugs().filter((b) => typeof b.meta?.test === 'string').map((b) => [b.meta.test, b.meta.status]));
  const bugCases = bugRun.map((c) => ({ ...c, bug: bugId(c.name), status: c.status !== 'failed' ? c.status : statusOf.get(c.file) === 'fixed' ? 'regressed' : 'known-bug' }));
  const regressed = bugCases.filter((c) => c.status === 'regressed').map((c) => c.bug ?? c.name);
  const count = (cs, s) => cs.filter((c) => c.status === s).length;
  const summary = `passed ${count(suite, 'passed')}, failed ${count(suite, 'failed') + regressed.length}${regressed.length ? ` (regressed: ${regressed.join(', ')})` : ''}${count(suite, 'skipped') ? `, skipped ${count(suite, 'skipped')}` : ''}; bug flows: ${count(bugCases, 'known-bug')} still failing, ${count(bugRun, 'passed')} passing`;
  const { skipped } = scan();
  const res = {
    ok: true,
    ...(skipped.length && { skipped }),
    ran: true,
    summary,
    // The failed count in the summary, as a number for qa's entry script, which adds up the surfaces.
    failed: count(suite, 'failed') + regressed.length,
    date: today(),
    pr: opt.pr ?? null,
    device: { name: dev.name, os: dev.os, udid: dev.udid },
    suite,
    bugs: bugCases,
    regressed,
    // A bug flow that passes: the bug is fixed (set status: fixed) or the flow no longer reaches it; check which.
    passingBugs: bugRun.filter((c) => c.status === 'passed').map((c) => bugId(c.name) ?? c.name),
    replayed: replayed(req.checks, suite, bugRun),
    baselines: shots,
    notes,
  };
  if (!kept.length) notes.push('qa/app/ holds no kept flows yet: everything is checked by hand this run');
  writeFileSync(join(out, 'results.json'), JSON.stringify(res, null, 2));
  print(res);
}

function bugTest() {
  const files = positionals.slice(1);
  if (!files.length) fail(1, 'name the flow: qa.mjs bug-test qa/app/bugs/BUG-3-no-phone.yaml');
  for (const f of files) if (!inRepo(f) || !existsSync(join(root, f))) fail(1, `${f} is not a flow inside the repo`);
  const n = Number(opt['repeat-each'] ?? 1);
  if (!Number.isInteger(n) || n < 1 || n > 10) fail(1, '--repeat-each takes a whole number from 1 to 10');
  const { req, dev } = setup();
  const runs = [];
  for (let k = 0; k < n; k++) runs.push(...maestro(dev, files.map((f) => join(root, f)), `bug-test-${k + 1}`, req.meta).map((c) => ({ run: k + 1, ...c })));
  const per = {};
  for (const c of runs) (per[c.file ?? c.name] ??= []).push(c);
  const flows = Object.entries(per).map(([file, rs]) => ({ file, failed: rs.filter((r) => r.status === 'failed').length, of: rs.length, stable: new Set(rs.map((r) => r.status)).size === 1, messages: [...new Set(rs.map((r) => r.message).filter(Boolean))] }));
  print({ ok: true, device: `${dev.name} (iOS ${dev.os})`, flows });
}

function a11y() {
  const min = Number(opt.min ?? 44);
  if (!(min > 0)) fail(1, '--min takes a size, such as 44');
  let tree;
  if (opt.file) {
    tree = readJson(resolve(root, opt.file));
    if (!tree) fail(1, `${opt.file} is not a maestro hierarchy JSON file`);
  } else {
    const { dev } = setup();
    const h = sh('maestro', ['--device', dev.udid, 'hierarchy']);
    tree = parseJson(h.stdout);
    if (!tree) fail(1, `maestro hierarchy gave no JSON: ${tail(h.stderr)}`);
  }
  const findings = a11yFindings(tree, { min });
  print({ ok: true, min, findings, note: 'automated checks find only part of the faults: also go through the screen with VoiceOver order and 200% text by hand' });
}

function report() {
  const last = readJson(join(out, 'results.json'));
  const res = !last ? { ran: false, summary: 'not run: qa.mjs run has not been run' }
    : opt.pr && String(last.pr) !== String(opt.pr) ? { ran: false, summary: `not run: the last run was for ${last.pr ? `#${last.pr}` : 'no PR'}, not #${opt.pr}` } : last;
  const all = bugs();
  const invalid = all.filter((b) => b.problems.length);
  const open = all.filter((b) => !b.problems.length && b.meta.status === 'open');
  const attach = [];
  const missingImages = [];
  const read = (f) => (existsSync(join(out, f)) ? readFileSync(join(out, f), 'utf8').trim() : '');
  const L = [`## QA (qa-app) ${opt.pr ? `for #${opt.pr}` : ''}`.trim(), '', `**${res.summary}**${res.device ? ` on ${res.device.name} (iOS ${res.device.os})` : ''}, ${res.date ?? today()}.`, ''];
  if (open.length) {
    L.push('### Bugs', '', '| Bug | Severity | Criteria | Title |', '|---|---|---|---|');
    for (const b of open) {
      const m = b.meta;
      L.push(`| ${m.id}${opt.pr && m.pr === opt.pr ? ' (new)' : ''} | ${m.severity} | ${[].concat(m.criteria ?? []).join(', ') || '-'} | ${m.title} |`);
      for (const s of [].concat(m.screenshots ?? [], m.video ?? [])) (existsSync(join(root, s)) ? attach : missingImages).push(s);
    }
    L.push('');
    for (const b of open) L.push(`<details><summary>${b.meta.id}: ${b.meta.title}</summary>`, '', `Device: ${b.meta.device ?? 'not given'}`, '', '**Steps**', b.sections.steps, '', '**Expected**', b.sections.expected, '', '**Actual**', b.sections.actual, '', '</details>', '');
  } else L.push('No open bugs.', '');
  const { skipped } = scan();
  if (skipped.length) L.push(...skippedSection(skipped), '');
  if (res.replayed) {
    const r = res.replayed;
    L.push('### Checks', '', `Replayed and passing: ${r.passed.length}. Failing or a known bug: ${r.failing.join(', ') || 'none'}. No flow yet: ${r.none.join(', ') || 'none'}.`, '');
  }
  if (res.regressed?.length) L.push(`**Regressed:** bugs marked fixed whose flow fails again: ${res.regressed.join(', ')}. Reopen each report (status: open) or fix the app.`, '');
  if (res.passingBugs?.length) L.push(`Bug flows that now pass (fixed, or the flow no longer reaches the bug): ${res.passingBugs.join(', ')}.`, '');
  if (res.baselines?.written?.length) L.push(`New screenshot baselines: ${res.baselines.written.length} (commit them with qa/app/baseline.json).`, '');
  const mapLines = mapSection(featureMap(), 'app');
  if (mapLines.length) L.push(...mapLines, '');
  for (const [f, title] of [['review.md', 'Against the requirements'], ['proposed.md', 'Proposed criteria']]) if (read(f)) L.push(`### ${title}`, '', read(f), '');
  const notTested = /^#+\s*Not tested\b[^\n]*\n([\s\S]*?)(?=^#|(?![\s\S]))/m.exec(read('explore.md'))?.[1].trim();
  L.push('### Not tested', '', notTested || '- Nothing listed by the explorer.', '- A simulator cannot show real purchases, push delivery from APNs, the camera, Face ID or Touch ID on real hardware, or real network and battery conditions: check those on a device before release.', '');
  const comment = L.join('\n');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'comment.md'), comment);
  print({ ok: true, ...(skipped.length && { skipped }), comment: join(out, 'comment.md'), attach, missingImages, invalidBugs: invalid.map((b) => ({ file: relative(root, b.file), problems: b.problems })) });
}

const cmd = positionals[0];
if (opt['repeat-each'] !== undefined && cmd !== 'bug-test') fail(1, '--repeat-each is for bug-test only');
if (cmd === 'requirements') {
  const r = requirements();
  print({ ok: !r.problems.length, ...r });
  process.exit(r.problems.length ? 1 : 0);
} else if (cmd === 'bugs') {
  const list = bugs();
  const { next, skipped } = scan();
  const ok = !skipped.length && list.every((b) => !b.problems.length);
  print({ ok, next, ...(skipped.length && { skipped }), bugs: list.map((b) => ({ ...b, file: relative(root, b.file) })) });
  process.exit(ok ? 0 : 1);
} else if (cmd === 'map') {
  const m = featureMap();
  print({ ok: !m.problems.length, ...m });
  process.exit(m.problems.length ? 1 : 0);
} else if (cmd === 'doctor') {
  const tools = doctor();
  print({ ok: tools.every((t) => t.need !== 'run' || t.ok), tools });
  process.exit(tools.every((t) => t.need !== 'run' || t.ok) ? 0 : 3);
} else if (cmd === 'run') run();
else if (cmd === 'bug-test') bugTest();
else if (cmd === 'a11y') a11y();
else if (cmd === 'report') report();
else fail(1, 'usage: qa.mjs requirements | bugs | map | doctor | run [--pr N] [--accept-ui] | bug-test <flow>… [--repeat-each N] | a11y [--file F] [--min N] | report [--pr N]');
