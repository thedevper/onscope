// The review log: one JSONL line per finding in <config dir>/onscope/review-log.jsonl (dataDir()).
//   add --repo <name> --depth <0|1|2>   stdin: [{"check","finding","outcome"}, ...]
//   summary [--since <date>]            prints {"reviews", "checks": {check: {<each outcome>, real}}}
// Outcomes and their meaning: docs/formats.md (Review log). real = fixed + reported + carded.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { atOrAboveHome, dataDir } from '../../../scripts/lib/paths.mjs';
import { hasCredential, stripPrivate } from '../../../scripts/lib/redact.mjs';

const OUTCOMES = ['fixed', 'reported', 'carded', 'dismissed', 'missed'];
const REAL = ['fixed', 'reported', 'carded'];
const file = join(dataDir(), 'review-log.jsonl');
let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: { repo: { type: 'string' }, depth: { type: 'string' }, since: { type: 'string' } },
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
  for (const [i, f] of findings.entries()) {
    if (!f || typeof f.check !== 'string' || !f.check.trim()) fail(`finding ${i + 1}: check is missing`);
    if (typeof f.finding !== 'string' || !f.finding.trim()) fail(`finding ${i + 1}: finding is missing`);
    if (!OUTCOMES.includes(f.outcome)) fail(`finding ${i + 1}: outcome must be one of ${OUTCOMES.join(', ')}`);
    // Checked on the raw text (a cut could leave half a key) and on the final row (removing a
    // <private> span could join a key back together).
    const row = { date, repo, depth, check: oneLine(f.check).slice(0, 80), finding: oneLine(f.finding), outcome: f.outcome };
    if ([repo, f.check, f.finding, JSON.stringify(row)].some(hasCredential)) dropped++;
    else rows.push(row);
  }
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

function summary() {
  // A date alone (YYYY, YYYY-MM or YYYY-MM-DD) means local midnight; new Date('2026-11-01') is UTC.
  const ymd = /^(\d{4})(?:-(\d\d))?(?:-(\d\d))?$/.exec(values.since ?? '');
  const [y, m, d] = ymd ? [+ymd[1], +(ymd[2] ?? 1), +(ymd[3] ?? 1)] : [];
  const since = ymd ? new Date(y, m - 1, d) : values.since ? new Date(values.since) : null;
  if (since && Number.isNaN(since.getTime())) fail('--since must be a date');
  // Date rolls 2026-13 or 2026-02-31 over into the next month; a round trip catches it.
  if (ymd && (since.getFullYear() !== y || since.getMonth() !== m - 1 || since.getDate() !== d)) fail(`--since ${values.since} is not a real date`);
  const reviews = new Set();
  const checks = Object.create(null); // a check named 'constructor' or '__proto__' is a plain key
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  for (const line of text.split('\n')) {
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
    checks[r.check] ??= Object.fromEntries([...OUTCOMES, 'real'].map((o) => [o, 0]));
    checks[r.check][r.outcome]++;
    if (REAL.includes(r.outcome)) checks[r.check].real++;
  }
  console.log(JSON.stringify({ reviews: reviews.size, checks }));
}

if (positionals[0] === 'add') add();
else if (positionals[0] === 'summary') summary();
else fail('usage: log.mjs add --repo <name> --depth <0|1|2> < findings.json | log.mjs summary [--since <date>]');
