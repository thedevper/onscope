// The review log: one JSONL line per finding in <config dir>/onscope/review-log.jsonl (dataDir()).
//   add --repo <name> --depth <0|1|2> [--worker <name>]   (--worker: whose PR was reviewed, #1281; left out, a registered
//                                       worker's own worktree gives its name, except on a row with a cause)
//                                       stdin: [{"check","kind"?,"finding","outcome","cause"?,"dup_of"?,"product_bug"?}, ...]
//                                       product_bug: true marks a bug a QA worker found in the product, not a defect of its own PR
//                                       dup_of: the 1-based index, earlier in this array, of the finding this one repeats; the row keeps
//                                       dup_of: <that finding's check>
//                                       cause (outcome missed only): {repo?, pr?, sha?, depth?} of the change that brought the bug in
//   summary [--since <date>] [--until <date>] [--log <file or folder>]...   (--until: before that date)
//                                       prints {"reviews", "checks": {check: {<each outcome>, real, dups, unique_real, kinds}},
//                                       "escapes": {missed, withCause, checks: {check: {missed, withCause, real, rate}}, depths: {depth: {missed, withCause}}}}
//     --log, repeatable: read these logs instead of this machine's; a folder means its own
//     review-log.jsonl and each one up to two levels below it (<data>/<machine>/ or
//     <data>/machines/<machine>/). A line found in two files counts once.
// Checks, outcomes and their meaning: docs/formats.md (Review log). real = fixed + reported + carded.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { atOrAboveHome, dataDir } from '../../../scripts/lib/paths.mjs';
import { isModel, MODEL_HINT } from '../../../scripts/lib/model.mjs';
import { hasCredential, stripPrivate } from '../../../scripts/lib/redact.mjs';

const OUTCOMES = ['fixed', 'reported', 'carded', 'nit', 'dismissed', 'missed'];
const REAL = ['fixed', 'reported', 'carded'];
const DEPTHS = [0, 1, 2];
// The fixed check names: the lens's 11 lenses (role: a role plugin's own review questions), the bundled reviewers,
// second-reviewer (the master's lens agent on another model at depth 2, #577; its model starts the kind), and 'other'. A name outside
// them and the aliases below (the free text older lines hold) counts as 'other', its text kept as the kind.
const CHECKS = ['destination', 'test-hygiene', 'least-code', 'truthful-report', 'guards', 'ci-and-deploy', 'bugs-on-the-way',
  'weakened-checks', 'real-data-assumption', 'standing-questions', 'role', 'simplify', 'code-review', 'security-review',
  'second-reviewer', 'other'];
// Old names that clearly mean one check, seen in real logs. Matched after lowercasing, with each run
// of spaces, underscores, colons and dashes as one dash (none at either end), and a lens- prefix dropped.
// KIND_CHECKS: kind-like names read as one check, the name kept as the kind: /simplify's own categories
// (also as simplify-<category>), and names that ask one lens's own question (agents/review-lens.md).
// race is lens 10's own example (skills/review/SKILL.md); understanding is lens 1's know-step miss (#659). Names that fit several checks (logic,
// weak-assertion, lost-error) stay under other.
const KIND_CHECKS = { altitude: 'simplify', efficiency: 'simplify', reuse: 'simplify', simplification: 'simplify',
  'guard-bypass': 'guards', 'wrong-recipient': 'standing-questions', 'check-then-act': 'standing-questions',
  race: 'standing-questions', understanding: 'destination' };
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
// summary's count key for a kind: case, each run of spaces, underscores and dashes (one space), and a plural s
// on the last word fold, so "Error_Path" and "error-paths" count once. An s after a, s, u or i stays (alias, loss, status, analysis), as does a lone s.
const kindKey = (kind) => kind.toLowerCase().replace(/[\s_\u2013\u2014-]+/g, ' ').trim().replace(/(?<=[^\sasiu])s$/, '');
const file = join(dataDir(), 'review-log.jsonl');
let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: { repo: { type: 'string' }, depth: { type: 'string' }, since: { type: 'string' }, until: { type: 'string' }, log: { type: 'string', multiple: true }, model: { type: 'string' }, worker: { type: 'string' } },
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

// #1281: the registered worker whose worktree this review runs in, else undefined (a person's own session, a master's
// review, a registry that cannot be read).
function ownWorker() {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (r.status !== 0) return undefined;
  try {
    const top = realpathSync(r.stdout.trim());
    return JSON.parse(readFileSync(join(dataDir(), 'workers.json'), 'utf8')).workers.find((w) => typeof w.worktree === 'string' && existsSync(w.worktree) && realpathSync(w.worktree) === top)?.name;
  } catch {
    return undefined;
  }
}

const oneLine = (s) => stripPrivate(String(s)).trim().replace(/\r?\n/g, ' ⏎ ').slice(0, 300);

// A missed finding's cause: the PR or commit that brought the bug in, and that PR's review depth when known.
// Only on outcome missed; each field optional, at least one given; anything else refuses the whole add.
const CAUSE_KEYS = ['repo', 'pr', 'sha', 'depth'];
function asCause(c, outcome, n) {
  const bad = (why) => fail(`finding ${n}: cause ${why}`);
  if (outcome !== 'missed') bad('is kept only on outcome missed');
  if (typeof c !== 'object' || Array.isArray(c)) bad('must be an object {repo, pr, sha, depth}');
  const extra = Object.keys(c).filter((k) => !CAUSE_KEYS.includes(k));
  if (extra.length) bad(`has unknown field(s) ${extra.join(', ')} (fields: ${CAUSE_KEYS.join(', ')})`);
  const out = {};
  if (c.repo != null) {
    const repo = typeof c.repo === 'string' ? oneLine(c.repo).slice(0, 100) : '';
    if (!repo) bad('repo must be a non-empty string');
    out.repo = repo;
  }
  if (c.pr != null) {
    if (!Number.isSafeInteger(c.pr) || c.pr < 1) bad('pr must be a positive whole number');
    out.pr = c.pr;
  }
  if (c.sha != null) {
    if (typeof c.sha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(c.sha)) bad('sha must be 7 to 40 hex characters');
    out.sha = c.sha.toLowerCase();
  }
  if (c.depth != null) {
    if (!DEPTHS.includes(c.depth)) bad('depth must be 0, 1 or 2');
    out.depth = c.depth;
  }
  if (!Object.keys(out).length) bad(`needs at least one of ${CAUSE_KEYS.join(', ')}`);
  return out;
}

function add() {
  const depth = Number(values.depth);
  if (!DEPTHS.includes(depth) || values.depth?.trim() === '') fail('--depth must be 0, 1 or 2');
  const repo = (values.repo || repoName()).trim();
  // --model (#659): the reviewing session's model, so the log can tell reviews by model apart (workers run on sonnet by default since #956).
  // One it cannot read is said and left off the rows: the findings are never lost over it.
  let model = values.model?.trim();
  if (values.model !== undefined && !isModel(model)) {
    console.error(`review log: --model must be ${MODEL_HINT}; the rows are written without it`);
    model = undefined;
  }
  const given = values.worker?.trim();
  if (values.worker !== undefined && !/^[a-z0-9][a-z0-9-]{0,39}$/.test(given)) fail('--worker must be a worker name (lowercase letters, digits and dashes)');
  const own = given ? undefined : ownWorker();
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
  const checkOf = []; // each written finding's check, so a later dup_of can point at it
  for (const [i, f] of findings.entries()) {
    if (!f || typeof f.check !== 'string' || !f.check.trim()) fail(`finding ${i + 1}: check is missing`);
    if (f.kind != null && typeof f.kind !== 'string') fail(`finding ${i + 1}: kind must be a string`);
    if (typeof f.finding !== 'string' || !f.finding.trim()) fail(`finding ${i + 1}: finding is missing`);
    if (!OUTCOMES.includes(f.outcome)) fail(`finding ${i + 1}: outcome must be one of ${OUTCOMES.join(', ')}`);
    if (f.product_bug !== undefined && typeof f.product_bug !== 'boolean') fail(`finding ${i + 1}: product_bug must be true or false`);
    const cause = f.cause == null ? undefined : asCause(f.cause, f.outcome, i + 1);
    const named = asCheck(oneLine(f.check), oneLine(f.kind ?? ''));
    if (f.dup_of != null && (!Number.isSafeInteger(f.dup_of) || f.dup_of < 1)) fail(`finding ${i + 1}: dup_of must be a positive whole number (the 1-based index of an earlier finding)`);
    if (f.dup_of != null && f.dup_of >= i + 1) fail(`finding ${i + 1}: dup_of ${f.dup_of} must point at an earlier finding, not ${f.dup_of === i + 1 ? 'itself' : f.dup_of > findings.length ? 'past the last' : 'a later one'}`);
    // Checked on the raw text (a cut could leave half a key) and on the final row (removing a
    // <private> span could join a key back together).
    // A cause row is a bug linked back to an older change, so the worktree it is logged from does not own it.
    const worker = given || (cause ? undefined : own);
    const row = { date, repo, depth, ...(model && { model }), ...(worker && { worker }), check: named.check, ...(named.kind && { kind: named.kind }), finding: oneLine(f.finding), outcome: f.outcome, ...(cause && { cause }), ...(f.product_bug && { product_bug: true }), ...(f.dup_of != null && { dup_of: checkOf[f.dup_of - 1] }) };
    if ([repo, f.check, f.kind ?? '', f.finding, f.cause?.repo ?? '', JSON.stringify(row)].some(hasCredential)) dropped++;
    else {
      rows.push(row);
      checkOf[i] = named.check;
      // The finding it repeats was dropped: this one is the first of the defect, and a later repeat points here.
      if (f.dup_of != null) checkOf[f.dup_of - 1] ??= named.check;
      if (!named.known && oneLine(f.check)) unknown.add(oneLine(f.check));
    }
  }
  if (unknown.size) console.error(`review log: logged as check 'other', the name kept as kind: ${[...unknown].join(', ')} (checks: ${CHECKS.join(', ')})`);
  // A miss under 'other' hides which lens should have caught it: the 14-day logs hold more of them than of any lens.
  const missedOther = rows.filter((r) => r.outcome === 'missed' && r.check === 'other').length;
  if (missedOther) console.error(`review log: ${missedOther} missed finding(s) logged under check 'other': ${missedOther > 1 ? 'these rows are' : 'this row is'} kept; next time name the check that should have caught it (${CHECKS.filter((c) => c !== 'other').join(', ')})`);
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

// The logs summary reads: each --log file; each --log folder's own review-log.jsonl and those up to
// two levels below it (bounded, so a broad or looping tree is never walked; one level missed a
// data repo's machines/<machine>/ logs and silently summed only its stale top file); or, with none given, this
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
      const isDir = (d) => {
        try {
          return statSync(d).isDirectory(); // follows a symlinked machine folder
        } catch {
          return false;
        }
      };
      const dirsIn = (d) => readdirSync(d).map((n) => join(d, n)).filter(isDir);
      const one = dirsIn(p); // the folder given must itself be readable
      const subdirs = (d) => {
        try {
          return dirsIn(d);
        } catch {
          return []; // an unreadable subfolder is skipped, not an error
        }
      };
      found = [p, ...one, ...one.flatMap(subdirs)].map((d) => join(d, 'review-log.jsonl')).filter(isFile);
    } catch (err) {
      fail(`--log ${p}: ${err.code === 'ENOENT' ? 'no such file or folder' : err.code || err.message}`);
    }
    if (!found.length) fail(`--log ${p}: no review-log.jsonl in this folder`);
    return found;
  });
}

function dateOption(name) {
  const given = values[name];
  // A date alone (YYYY, YYYY-MM or YYYY-MM-DD) means local midnight; new Date('2026-11-01') is UTC.
  const ymd = /^(\d{4})(?:-(\d\d))?(?:-(\d\d))?$/.exec(given ?? '');
  const [y, m, d] = ymd ? [+ymd[1], +(ymd[2] ?? 1), +(ymd[3] ?? 1)] : [];
  const at = ymd ? new Date(y, m - 1, d) : given ? new Date(given) : null;
  if (at && Number.isNaN(at.getTime())) fail(`--${name} must be a date`);
  // Date rolls 2026-13 or 2026-02-31 over into the next month; a round trip catches it.
  if (ymd && (at.getFullYear() !== y || at.getMonth() !== m - 1 || at.getDate() !== d)) fail(`--${name} ${given} is not a real date`);
  return at;
}

function summary() {
  const since = dateOption('since');
  const until = dateOption('until');
  const reviews = new Set();
  const counts = () => Object.fromEntries([...OUTCOMES, 'real'].map((o) => [o, 0]));
  const checks = Object.create(null); // a check named 'constructor' or '__proto__' is a plain key
  // A line counts as often as it appears in the one file holding it most: a row copied into two
  // machines' logs counts once, while two equal findings of one review in one log still count twice.
  const escapes = { missed: 0, withCause: 0, checks: Object.create(null), depths: Object.create(null) };
  const withCause = Object.create(null); // per check; its missed and real come from checks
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
    if ((since && at < since) || (until && at >= until)) continue;
    // shortcut: a review is one add call (a shared date + repo), so a review with no findings is
    // not counted; log a review id if the 30-review tune trigger turns out to need it.
    // A row with a cause is a bug linked later (root-cause), not a review: it never counts as one.
    if (r.cause == null) reviews.add(`${r.date}|${r.repo}`);
    const { check, kind: given } = asCheck(r.check, typeof r.kind === 'string' ? r.kind : '', CHECKS.includes(r.check) ? JOINED : CUT);
    const kind = kindKey(given); // the log keeps the text as given; the count folds case, separators and a plural s
    checks[check] ??= { ...counts(), dups: 0, unique_real: 0, kinds: Object.create(null) };
    const bump = (c) => {
      c[r.outcome]++;
      if (REAL.includes(r.outcome)) c.real++;
    };
    bump(checks[check]);
    // dup_of: a finding that repeats another reviewer's of the same review; a real one that did not is unique.
    if (typeof r.dup_of === 'string' && r.dup_of) checks[check].dups++;
    else if (REAL.includes(r.outcome)) checks[check].unique_real++;
    if (kind) bump((checks[check].kinds[kind] ??= counts()));
    if (r.outcome === 'missed') {
      // A cause object names the introducing PR's depth; a cause without one is 'unknown'; a line with no
      // cause (older ones) keeps its own depth, the depth that change got.
      const cause = r.cause && typeof r.cause === 'object' && !Array.isArray(r.cause) ? r.cause : null;
      const at = cause ? cause.depth : r.depth;
      const depth = DEPTHS.includes(at) ? String(at) : 'unknown';
      const d = (escapes.depths[depth] ??= { missed: 0, withCause: 0 });
      escapes.missed++;
      d.missed++;
      if (cause) {
        escapes.withCause++;
        d.withCause++;
        withCause[check] = (withCause[check] ?? 0) + 1;
      }
    }
  }
  // Escape rate per check: missed / (missed + real caught) over the window; null when the check has neither.
  for (const [check, { missed, real }] of Object.entries(checks)) {
    const seen = missed + real;
    escapes.checks[check] = { missed, withCause: withCause[check] ?? 0, real, rate: seen ? Math.round((missed / seen) * 1000) / 1000 : null };
  }
  console.log(JSON.stringify({ reviews: reviews.size, checks, escapes }));
}

if (values.model !== undefined && positionals[0] !== 'add') fail('--model is read only by add');
if (values.worker !== undefined && positionals[0] !== 'add') fail('--worker is read only by add');
if (positionals[0] === 'add') add();
else if (positionals[0] === 'summary') summary();
else fail('usage: log.mjs add --repo <name> --depth <0|1|2> < findings.json | log.mjs summary [--since <date>] [--until <date>] [--log <file or folder>]...');
