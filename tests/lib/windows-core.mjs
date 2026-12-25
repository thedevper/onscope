// The core tests on Windows (.github/workflows/windows.yml): node tests/lib/windows-core.mjs
// [--group=<name> | files]. It runs on any OS, but the list of exceptions is Windows' own. Every named file runs whole. A top-level test that
// fails, or that skips itself or a part of itself (skip, todo), is accepted only when docs/windows.md lists it with its cause; a listed test that passes, or that did not run,
// fails the run too, so the page cannot go stale.
// Not isolated.mjs: its leftover check reads ps or /proc, which Windows lacks. The job's machine is thrown away instead.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { run } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');

// node flags under which a script takes this machine for Windows, for what a guard reads from the words alone.
export const AS_WINDOWS = ['--import', "data:text/javascript,Object.defineProperties(process, Object.getOwnPropertyDescriptors({ platform: 'win32' }))"];

// The env under which a hooks.json entry takes this machine for Windows: its sh wrapper by OS, node by NODE_OPTIONS.
export const WINDOWS_ENV = { OS: 'Windows_NT', NODE_OPTIONS: `--import="${AS_WINDOWS[1]}"` };

// The groups run side by side in CI, one job each.
export const GROUPS = {
  start: ['session-start', 'hook-load', 'hooks', 'missing-script-exemption', 'secret-scan-wiring'],
  map: ['map', 'map-store', 'map-lock'],
  safety: ['safety-switches', 'safety-show'],
  scan: ['secret-scan', 'secret-scan-followups', 'secret-scan-property', 'secret-scan-release'],
  'scan-forms': ['secret-scan-bypass', 'secret-scan-bypass-mode', 'secret-scan-readings', 'secret-scan-unfinished', 'secret-scan-unfinished-cap'],
  guards: ['delete-match', 'heredoc-guard', 'property-guards', 'shell-words', 'skill-shell-guard', 'powershell-guard', 'windows-programs'],
  // file locks (map-lock too), paths, process checks
  system: ['io', 'io-append', 'io-stdin', 'paths', 'sessions', 'kill-guard', 'kill-guard-windows'],
};
const inGroup = (g) => GROUPS[g].map((n) => `tests/${n}.test.mjs`);

// The rows `| <file> | <test name> | <cause> |` of docs/windows.md, as "<file> › <test name>" to cause. A | inside a
// cell is written \|, as Markdown wants it.
export function listed(text) {
  const rows = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\| `(tests\/[\w./-]+)` \| (.+?) (?<!\\)\| (.+?) \|$/.exec(line);
    if (m) rows.set(`${m[1]} › ${m[2].replaceAll('\\|', '|')}`, m[3]);
  }
  return rows;
}

// What is wrong with a run: `ran` is a Map of "<file> › <test name>" to 'passed', 'failed' or 'skipped', `known` is listed()'s rows.
export function verdict(ran, known) {
  const bad = [];
  for (const [key, how] of ran) if (how !== 'passed' && !known.has(key)) bad.push(`${how.toUpperCase()}, not listed in docs/windows.md: ${key}`);
  for (const key of known.keys()) {
    if (ran.get(key) === 'passed') bad.push(`listed in docs/windows.md but passed, take it off: ${key}`);
    else if (!ran.has(key)) bad.push(`listed in docs/windows.md but did not run: ${key}`);
  }
  return bad;
}

async function main(asked) {
  const group = /^--group=(.*)$/.exec(asked[0] ?? '')?.[1];
  if (group !== undefined && (!Object.hasOwn(GROUPS, group) || asked.length > 1)) throw new Error(`one --group of ${Object.keys(GROUPS).join(', ')}, and no file beside it`);
  const slash = (f) => relative(ROOT, resolve(ROOT, f)).split('\\').join('/');
  const files = (group ? inGroup(group) : asked.length ? asked : Object.keys(GROUPS).flatMap(inGroup)).map(slash);
  // The real path: TEMP on a Windows runner holds the short name RUNNER~1, and the code under test gives long ones back.
  const home = mkdtempSync(join(realpathSync.native(tmpdir()), 'onscope-suite-'));
  const tmp = join(home, 'tmp');
  for (const d of ['.claude', 'tmp']) mkdirSync(join(home, d));
  for (const k of Object.keys(process.env)) if (k.startsWith('ONSCOPE_')) delete process.env[k];
  Object.assign(process.env, { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), TMPDIR: tmp, TEMP: tmp, TMP: tmp, ONSCOPE_HEAVY_SLOTS: '0' });

  const ran = new Map();
  const say = (s) => process.stdout.write(`${s}\n`);
  const short = (e) => String(e?.cause?.message ?? e?.message ?? e).split('\n').slice(0, 12).join('\n').slice(0, 900);
  // Of one name used twice in a file the worse result counts. A subtest's skip or todo counts for its test, which node
  // reports after it, one file's tests in order.
  const RANK = ['passed', 'skipped', 'failed'];
  const partly = new Set();
  const note = (t, how) => {
    const file = slash(t.file ?? t.name);
    if (t.skip !== undefined || t.todo !== undefined) how = 'skipped';
    if (t.nesting) return how === 'skipped' && partly.add(file);
    if (partly.delete(file) && how === 'passed') how = 'skipped';
    // A file that runs no test is reported as one passed test, named by the file: that is no pass.
    if (how === 'passed' && slash(t.name) === file) return;
    const key = `${file} › ${t.name}`;
    if (RANK.indexOf(how) > RANK.indexOf(ran.get(key))) ran.set(key, how);
  };
  const stream = run({ files: files.map((f) => resolve(ROOT, f)), concurrency: true, timeout: 600e3 });
  stream.on('test:fail', (t) => {
    if (t.details.error?.failureType !== 'subtestsFailed') say(`✖ ${slash(t.file ?? t.name)}:${t.line ?? 0} ${'  '.repeat(t.nesting)}${t.name}\n${short(t.details.error)}\n`);
    note(t, 'failed');
  });
  stream.on('test:pass', (t) => note(t, 'passed'));
  stream.on('test:stderr', (t) => process.stderr.write(t.message));
  await new Promise((done, fail) => stream.on('end', done).on('error', fail).resume());

  const all = listed(readFileSync(join(ROOT, 'docs/windows.md'), 'utf8'));
  const known = new Map([...all].filter(([key]) => files.includes(key.split(' › ')[0])));
  const bad = verdict(ran, known);
  for (const f of files) if (![...ran.keys()].some((k) => k.startsWith(`${f} › `))) bad.push(`ran no test: ${f}`);
  const count = (how) => [...ran.values()].filter((x) => x === how).length;
  say(`\n${files.length} files, ${ran.size} tests: ${count('passed')} passed, ${count('failed')} failed, ${count('skipped')} skipped, ${known.size} listed in docs/windows.md`);
  for (const line of bad) say(line);
  return bad.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main(process.argv.slice(2)));
