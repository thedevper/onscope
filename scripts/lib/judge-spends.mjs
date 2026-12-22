// docs/judge.md, the money row: the spends the owner declared (broker.json judge.spends) and the month's count of them.
// The count is approvals.jsonl itself: each allowed spend is one line that carries its cents, its number in the local
// month and the month's total, so one append, under that file's lock, is both the reservation and the record. A worker
// cannot declare a spend: broker.json is an owner control.
//   node scripts/lib/judge-spends.mjs --pin '<declaration, JSON, without sha256>'
//     Prints the declaration with its sha256, read from the HEAD of its "repo", for the owner's broker.json.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gateOf } from '../gate.mjs';
import { cleanTree, formOf, gitOut, isFolder, pinOf, repoPath } from './judge-deploys.mjs';
import { centsOf, usdText } from './usd.mjs';

const KEYS = ['repo', 'command', 'maxUsd', 'files', 'sha256'];
// broker.json judge.spends, checked: a value of the wrong kind throws, which stops the judge. `pinned`: false for --pin.
export function checkSpends(list, pinned = true) {
  const bad = (why) => {
    throw new Error(`broker.json judge.spends ${why}`);
  };
  if (!Array.isArray(list) || list.length > 50) bad('must be a list of at most 50 spends');
  const seen = new Set();
  return list.map((d) => {
    if (!d || typeof d !== 'object' || Array.isArray(d)) bad('must hold objects');
    const extra = Object.keys(d).find((k) => !KEYS.includes(k));
    if (extra) bad(`has a key it does not know (${extra})`);
    const { repo, command, maxUsd, files = [], sha256 } = d;
    if (typeof repo !== 'string' || !isAbsolute(repo)) bad('repo must be the absolute path of the main clone');
    if (!formOf(command)) bad('command must be npm run <name>, pnpm run <name>, a script file of the repo (./x, bash x, sh x, node x) or kubectl, in plain words');
    if (!centsOf(maxUsd)) bad('maxUsd must be the most one run can cost, in US dollars, above 0 (5 or 2.50)');
    if (!Array.isArray(files) || files.length > 100 || files.some((f) => typeof f !== 'string' || !f || repoPath(f) !== f)) bad('files must be a list of paths from the root of the repo');
    const folder = files.find((f) => isFolder(join(repo, f)));
    if (folder) bad(`files must name files, not a folder (${folder}): a call that names one of them is known by its name`);
    if (pinned && !/^[0-9a-f]{64}$/.test(sha256 ?? '')) bad('sha256 must be the pin judge-spends.mjs --pin prints');
    const key = `${repo}\n${command}`;
    if (seen.has(key)) bad(`declares ${command} twice for one repo`);
    seen.add(key);
    return { repo, command, maxUsd, files, sha256 };
  });
}

// A local calendar month as one number.
const monthOf = (ms) => {
  const d = new Date(ms);
  return d.getFullYear() * 12 + d.getMonth();
};
// Whether a line that does not parse is from before `month`: only when it shows a time and every
// "at" in it is a whole time from before the month. One cut off, or a second line that only starts at its end, can hide a newer time.
const shownOlder = (l, month) => {
  if (/\{\s*(?:"a?t?)?$|"at$/.test(l)) return false;
  const times = [...l.matchAll(/"at"(?:\s*:\s*"([^"]*)")?/g)].map((m) => Date.parse(m[1]));
  return times.length > 0 && times.every((at) => monthOf(at) < month);
};
export const isSpend = (r) => r?.decision === 'allow' && (r.row === 'money' || r.spend !== undefined);

// What the judge allowed in the local month of `now`, as { n, cents }, from the log `file`. A throw, never a low count, when
// the log cannot show the whole month: it cannot be read, starts inside the month (it was turned over or trimmed), holds
// a line of the month that does not parse, or its spends do not number and add up. Not seen: the last lines cut off.
export function spentIn(file, now) {
  const bad = (why) => {
    throw new Error(`this month's spending cannot be counted: ${why}`);
  };
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    bad(`approvals.jsonl cannot be read (${err.code ?? 'failed'})`);
  }
  const month = monthOf(now);
  const out = { n: 0, cents: 0 };
  let older = false; // a line from before the month was seen
  let begun = false; // a line of the month was seen
  let torn = 0; // the first line after an older one that does not parse, with nothing in it to show it is older too
  for (const [i, l] of text.split('\n').entries()) {
    if (!l.trim()) continue;
    let r;
    try {
      r = JSON.parse(l);
    } catch {}
    const at = Date.parse(r?.at);
    if (!Number.isFinite(at)) {
      if (isSpend(r)) bad('a spend has no readable time');
      if (older && (begun || !shownOlder(l, month))) torn ||= i + 1;
      continue;
    }
    if (monthOf(at) < month) {
      older = true;
      continue;
    }
    if (!older) bad('approvals.jsonl does not start before this month');
    begun = true;
    if (!isSpend(r)) continue;
    if (monthOf(at) > month) bad('a spend is dated after this month');
    const { cents, n, total } = r.spend ?? {};
    if (!Number.isInteger(cents) || cents <= 0 || n !== out.n + 1 || total !== out.cents + cents) bad('a spend is missing or changed (their numbers and totals do not follow)');
    out.n = n;
    out.cents = total;
  }
  if (!older) bad('approvals.jsonl does not start before this month');
  if (torn) bad(`its line ${torn} can be of this month and does not parse; while it is there, a later month can be a deny too (docs/judge.md, A spend)`);
  return out;
}
// The `spend` an allow of `cents` at `now` is recorded with, or a throw when it would pass the month's line (`limit`, cents).
export function nextSpend(file, cents, limit, now) {
  if (![cents, limit].every((x) => Number.isSafeInteger(x) && x > 0)) throw new Error('a spend and the month\'s line must be whole cents above 0');
  const had = spentIn(file, now);
  const total = had.cents + cents;
  if (total > limit) throw new Error(`the month's line is $${usdText(limit)}, $${usdText(had.cents)} of it is spent, and this run can cost $${usdText(cents)}`);
  return { cents, n: had.n + 1, total };
}

// What the code checked of a declared spend, in the worktree it runs from: { missing }, or { text }, the facts as both
// models are shown them (no running total in it: another worker's spend meanwhile is counted when this one is recorded).
export function spendFacts(d, worktree, deadline, { file, limit, now = Date.now() }) {
  const git = (...args) => gitOut(worktree, args, { deadline });
  const missing = [];
  if (!limit) missing.push('a monthly line (the owner set none: approvals judge --money <USD>)');
  if (!cleanTree(git)) missing.push('a clean worktree (it has changes that are not committed)');
  const pin = pinOf(worktree, d, deadline);
  if (pin.problems.length) missing.push(`the declared scripts (${pin.problems.slice(0, 3).join('; ')})`);
  else if (pin.sha256 !== d.sha256) missing.push('the declared scripts (they changed since the owner declared this spend)');
  const cents = centsOf(d.maxUsd);
  if (!missing.length) {
    try {
      nextSpend(file, cents, limit, now);
    } catch (err) {
      missing.push(`room in the month's line (${err.message})`);
    }
  }
  if (missing.length) return { missing: `money needs ${missing.join(' and ')}` };
  return {
    text: [
      `a spend the owner declared: ${JSON.stringify(d.command)}, at most $${usdText(cents)} for one run`,
      `the owner's line for this month: $${usdText(limit)}; this run, counted as the full $${usdText(cents)}, fits in what is left of it`,
      `scripts, unchanged since the owner declared the spend: ${JSON.stringify(pin.scripts)}`,
      'the worktree is clean',
    ].join('\n'),
  };
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    if (process.argv[2] !== '--pin' || process.argv.length !== 4) throw new Error('usage: judge-spends.mjs --pin \'<declaration, JSON, without sha256>\'');
    const [d] = checkSpends([JSON.parse(process.argv[3])], false);
    // A command the gate reads as routine runs by the switch in any other spelling, so it would never be counted.
    if (!gateOf({ tool_name: 'Bash', tool_input: { command: d.command }, cwd: d.repo, root: d.repo })) throw new Error(`${d.command} reads as routine work to onscope's gate, so it could run with no count: name its script so that it waits, or let a script file it cannot read do the spend`);
    const pin = pinOf(d.repo, d);
    if (pin.problems.length) throw new Error(pin.problems.join('; '));
    process.stdout.write(`${JSON.stringify({ ...d, sha256: pin.sha256 }, null, 2)}\n`);
    process.stderr.write(`scripts it runs: ${JSON.stringify(pin.scripts, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(`judge-spends: ${err.message}\n`);
    process.exit(1);
  }
}
