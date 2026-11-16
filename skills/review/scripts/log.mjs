// The review log: one JSONL line per finding in <config dir>/onscope/review-log.jsonl (dataDir()).
//   add --repo <name> --depth <0|1|2>   stdin: [{"check","kind"?,"finding","outcome"}, ...]
//   summary [--since <date>] [--log <file or folder>]...
//                                       prints {"reviews", "checks": {check: {<each outcome>, real, kinds}}}
//     --log, repeatable: read these logs instead of this machine's; a folder means its own
//     review-log.jsonl and each subfolder's (one per machine). A line found in two files counts once.
// Checks, outcomes and their meaning: docs/formats.md (Review log). real = fixed + reported + carded.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { atOrAboveHome, dataDir } from '../../../scripts/lib/paths.mjs';
import { hasCredential, stripPrivate } from '../../../scripts/lib/redact.mjs';

const OUTCOMES = ['fixed', 'reported', 'carded', 'dismissed', 'missed'];
const REAL = ['fixed', 'reported', 'carded'];
// The fixed check names: the lens's 11 lenses (role: a role plugin's own review questions), the bundled reviewers, and 'other'. A name outside
// them and the aliases below (the free text older lines hold) counts as 'other', its text kept as the kind.
const CHECKS = ['destination', 'test-hygiene', 'least-code', 'truthful-report', 'guards', 'ci-and-deploy', 'bugs-on-the-way',
  'weakened-checks', 'real-data-assumption', 'standing-questions', 'role', 'simplify', 'code-review', 'security-review', 'other'];
// Old names that clearly mean one check, seen in real logs. Matched after lowercasing, with each run
// of spaces, underscores, colons and dashes as one dash (none at either end), and a lens- prefix dropped.
// KIND_CHECKS: kind-like names read as one check, the name kept as the kind: /simplify's own categories
// (also as simplify-<category>), and names that ask one lens's own question (agents/review-lens.md).
// race is lens 10's own example (skills/review/SKILL.md). Names that fit several checks (logic,
// weak-assertion, lost-error) stay under other.
const KIND_CHECKS = { altitude: 'simplify', efficiency: 'simplify', reuse: 'simplify', simplification: 'simplify',
  'guard-bypass': 'guards', 'wrong-recipient': 'standing-questions', 'check-then-act': 'standing-questions',
  race: 'standing-questions' };
// ALIASES: spelling variants of the lens names, read as the lens.
const ALIASES = { 'real-data-assumptions': 'real-data-assumption', 'real-data': 'real-data-assumption',
  'bug-on-the-way': 'bugs-on-the-way', bugs: 'bugs-on-the-way', bug: 'bugs-on-the-way' };
// Each part of a kind is cut to CUT chars, so a joined 'check / kind' runs to JOINED. summary reads
// a row add wrote (a fixed check name) with cut = JOINED: cutting its kind to CUT again would fold
// different kinds into one key.
const CUT = 80;
const JOINED = 2 * CUT + 3;
const joinKind = (head, kind) => [head.slice(0, CUT), kind.slice(0, CUT)].filter(Boolean).join(' / ');
const asCheck = (check, kind, cut = CUT) => {
  [check, kind] = [check.trim(), kind.trim()];
  const key = check.toLowerCase().replace(/[\s_:\u2013\u2014-]+/g, '-').replace(/^-+|-+$/g, '').replace(/^lens-/, '');
  const simplified = /^simplify-(.+)$/.exec(key)?.[1];
  if (simplified) return { check: 'simplify', kind: joinKind(simplified, kind), known: true };
  if (Object.hasOwn(KIND_CHECKS, key)) return { check: KIND_CHECKS[key], kind: joinKind(key, kind), known: true };
  const name = Object.hasOwn(ALIASES, key) ? ALIASES[key] : key;
  if (CHECKS.includes(name)) return { check: name, kind: kind.slice(0, cut), known: true };
  return { check: 'other', kind: joinKind(check, kind) };
};
const file = join(dataDir(), 'review-log.jsonl');
let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: { repo: { type: 'string' }, depth: { type: 'string' }, since: { type: 'string' }, log: { type: 'string', multiple: true } },
  });
} catch (err) {
  fail(err.message);
}
const { positionals, values } = parsed;

function fail(msg) {
  console.error(`review log: ${msg}`);
  process.exit(1);
}

// Full ISO time with ms and the local zone (2026-11-01T10:15:00.123+07:00); ms keep two reviews apart.
function now() {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 23);
  const abs = Math.abs(off);
  return `${local}${off < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

// The repository's name. The git common dir is shared by every worktree, so <repo>/.git names
// the repo even from a linked worktree; otherwise the top-level folder, else the current folder.
function repoName() {
  const rev = (arg) => {
    const r = spawnSync('git', ['rev-parse', '--path-format=absolute', arg], { encoding: 'utf8' });
    return r.status === 0 ? r.stdout.trim() : '';
  };
  const common = rev('--git-common-dir');
  const root = basename(common) === '.git' ? dirname(common) : rev('--show-toplevel');
  // A repo at HOME or above it (dotfiles) is not this work's repo: use the folder's own name, and
  // 'unknown' when the folder itself is HOME or above it.
  if (root && !atOrAboveHome(root)) return basename(root);
  return atOrAboveHome(process.cwd()) ? 'unknown' : basename(process.cwd());
}

const oneLine = (s) => stripPrivate(String(s)).trim().replace(/\r?\n/g, ' ⏎ ').slice(0, 300);

function add() {
  const depth = Number(values.depth);
  if (![0, 1, 2].includes(depth) || values.depth?.trim() === '') fail('--depth must be 0, 1 or 2');
  const repo = (values.repo || repoName()).trim();
  let findings;
  try {
    findings = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    fail('stdin must be a JSON array of {check, finding, outcome}');
  }
  if (!Array.isArray(findings)) fail('stdin must be a JSON array of {check, finding, outcome}');
  const date = now();
  const rows = [];
  let dropped = 0;
  const unknown = new Set();
  for (const [i, f] of findings.entries()) {
    if (!f || typeof f.check !== 'string' || !f.check.trim()) fail(`finding ${i + 1}: check is missing`);
    if (f.kind != null && typeof f.kind !== 'string') fail(`finding ${i + 1}: kind must be a string`);
    if (typeof f.finding !== 'string' || !f.finding.trim()) fail(`finding ${i + 1}: finding is missing`);
    if (!OUTCOMES.includes(f.outcome)) fail(`finding ${i + 1}: outcome must be one of ${OUTCOMES.join(', ')}`);
    const named = asCheck(oneLine(f.check), oneLine(f.kind ?? ''));
    // Checked on the raw text (a cut could leave half a key) and on the final row (removing a
    // <private> span could join a key back together).
    const row = { date, repo, depth, check: named.check, ...(named.kind && { kind: named.kind }), finding: oneLine(f.finding), outcome: f.outcome };
    if ([repo, f.check, f.kind ?? '', f.finding, JSON.stringify(row)].some(hasCredential)) dropped++;
    else {
      rows.push(row);
      if (!named.known && oneLine(f.check)) unknown.add(oneLine(f.check));
    }
  }
  if (unknown.size) console.error(`review log: logged as check 'other', the name kept as kind: ${[...unknown].join(', ')} (checks: ${CHECKS.join(', ')})`);
  if (dropped) console.error(`review log: ${dropped} finding(s) dropped: they held a credential shape`);
  if (!rows.length) return;
  try {
    mkdirSync(dataDir(), { recursive: true });
    appendFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  } catch (err) {
    fail(`could not write ${file}: ${err.code || err.message}`);
  }
  console.log(`review log: ${rows.length} finding(s) written to ${file}`);
}

// The logs summary reads: each --log file; each --log folder's own review-log.jsonl and its
// subfolders' (one level, so a broad or looping tree is never walked); or, with none given, this
// machine's log (absent: none yet). A --log path that is missing or not a file or folder is an error.
function logFiles() {
  if (!values.log) return existsSync(file) ? [file] : [];
  const isFile = (f) => {
    try {
      return statSync(f).isFile(); // an unreadable subfolder is skipped, not an error
    } catch {
      return false;
    }
  };
  return values.log.flatMap((p) => {
    let found;
    try {
      const st = statSync(p);
      if (st.isFile()) return [p];
      if (!st.isDirectory()) fail(`--log ${p}: not a file or folder`);
      found = ['.', ...readdirSync(p)].map((d) => join(p, d, 'review-log.jsonl')).filter(isFile);
    } catch (err) {
      fail(`--log ${p}: ${err.code === 'ENOENT' ? 'no such file or folder' : err.code || err.message}`);
    }
    if (!found.length) fail(`--log ${p}: no review-log.jsonl in this folder`);
    return found;
  });
}

function summary() {
  // A date alone (YYYY, YYYY-MM or YYYY-MM-DD) means local midnight; new Date('2026-11-01') is UTC.
  const ymd = /^(\d{4})(?:-(\d\d))?(?:-(\d\d))?$/.exec(values.since ?? '');
  const [y, m, d] = ymd ? [+ymd[1], +(ymd[2] ?? 1), +(ymd[3] ?? 1)] : [];
  const since = ymd ? new Date(y, m - 1, d) : values.since ? new Date(values.since) : null;
  if (since && Number.isNaN(since.getTime())) fail('--since must be a date');
  // Date rolls 2026-13 or 2026-02-31 over into the next month; a round trip catches it.
  if (ymd && (since.getFullYear() !== y || since.getMonth() !== m - 1 || since.getDate() !== d)) fail(`--since ${values.since} is not a real date`);
  const reviews = new Set();
  const counts = () => Object.fromEntries([...OUTCOMES, 'real'].map((o) => [o, 0]));
  const checks = Object.create(null); // a check named 'constructor' or '__proto__' is a plain key
  // A line counts as often as it appears in the one file holding it most: a row copied into two
  // machines' logs counts once, while two equal findings of one review in one log still count twice.
  const most = new Map();
  for (const f of logFiles()) {
    const here = new Map();
    let text;
    try {
      text = readFileSync(f, 'utf8');
    } catch (err) {
      fail(`could not read ${f}: ${err.code || err.message}`);
    }
    for (const line of text.split('\n').map((l) => l.trim())) here.set(line, (here.get(line) ?? 0) + 1);
    for (const [line, n] of here) most.set(line, Math.max(n, most.get(line) ?? 0));
  }
  for (const line of [...most].flatMap(([l, n]) => Array(n).fill(l))) {
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    const at = new Date(r?.date);
    if (!r || !OUTCOMES.includes(r.outcome) || typeof r.check !== 'string' || Number.isNaN(at.getTime())) continue;
    if (since && at < since) continue;
    // shortcut: a review is one add call (a shared date + repo), so a review with no findings is
    // not counted; log a review id if the 30-review tune trigger turns out to need it.
    reviews.add(`${r.date}|${r.repo}`);
    const { check, kind: given } = asCheck(r.check, typeof r.kind === 'string' ? r.kind : '', CHECKS.includes(r.check) ? JOINED : CUT);
    const kind = given.toLowerCase(); // the log keeps the text as given; the count folds case
    checks[check] ??= { ...counts(), kinds: Object.create(null) };
    const bump = (c) => {
      c[r.outcome]++;
      if (REAL.includes(r.outcome)) c.real++;
    };
    bump(checks[check]);
    if (kind) bump((checks[check].kinds[kind] ??= counts()));
  }
  console.log(JSON.stringify({ reviews: reviews.size, checks }));
}

if (positionals[0] === 'add') add();
else if (positionals[0] === 'summary') summary();
else fail('usage: log.mjs add --repo <name> --depth <0|1|2> < findings.json | log.mjs summary [--since <date>] [--log <file or folder>]...');
