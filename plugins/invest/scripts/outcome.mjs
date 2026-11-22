#!/usr/bin/env node
// The outcome metric: the portfolio's return after fees, tax and FX against buying and holding a benchmark (such as
// VOO) with the same cash on the same dates. It reads one local CSV ledger the user keeps outside the vault and
// prints the result; it never sends anything (no network, no child process) and writes nothing.
//   outcome.mjs [--ledger <file>] [--at <YYYY-MM-DD>] [--json]
// The ledger (header row first; columns in any order; a # line is a comment):
//   date,kind,amount,bench_price,fx,note
//   kind flow:  money put in (+) or taken out (-), in the base currency (the one you spend), on that date.
//   kind value: what the whole portfolio is worth on that date in the base currency, after every fee paid and every
//               tax owed, as if sold that day (net liquidation value).
//   bench_price: the benchmark's total-return price that day (adjusted close, dividends in) in its own currency.
//   fx:          base currency per one unit of the benchmark's currency that day (1 when they are the same).
// The benchmark buys bench_price*fx worth of units with each flow (sells on a withdrawal) and pays no fee or tax, so
// the hurdle is plain buy-and-hold. The result is read at the last value row, or at --at.
import { readFileSync, realpathSync } from 'node:fs';
import { sep } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { expand, isDate, loadConfig, round } from './lib/config.mjs';

function splitCsv(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q && ch === '"' && line[i + 1] === '"') (cur += '"'), i++;
    else if (ch === '"') q = !q;
    else if (ch === ',' && !q) out.push(cur), (cur = '');
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

// Rows sorted by date, or throws with every problem found.
export function parseLedger(text) {
  const rows = text.split(/\r?\n/).map((l, i) => [l, i + 1]).filter(([l]) => l.trim() && !l.trim().startsWith('#'));
  if (!rows.length) throw new Error('the ledger is empty');
  const head = splitCsv(rows[0][0]).map((h) => h.toLowerCase());
  for (const k of ['date', 'kind', 'amount', 'bench_price', 'fx']) if (!head.includes(k)) throw new Error(`the header has no ${k} column`);
  const problems = [];
  const out = [];
  for (const [l, n] of rows.slice(1)) {
    const cells = splitCsv(l);
    const r = Object.fromEntries(head.map((h, i) => [h, cells[i] ?? '']));
    const p = [];
    if (!isDate(r.date)) p.push('date must be YYYY-MM-DD');
    if (r.kind !== 'flow' && r.kind !== 'value') p.push('kind must be flow or value');
    const num = (k, positive) => {
      const v = Number(r[k]);
      if (r[k] === '' || !Number.isFinite(v) || (positive && v <= 0)) p.push(`${k} must be a ${positive ? 'number above 0' : 'number'}`);
      return v;
    };
    const row = { line: n, date: r.date, kind: r.kind, amount: num('amount', false), bench: num('bench_price', true), fx: num('fx', true) };
    if (r.kind === 'value' && row.amount < 0) p.push('a value cannot be below 0');
    if (p.length) problems.push(`line ${n}: ${p.join('; ')}`);
    else out.push(row);
  }
  if (problems.length) throw new Error(problems.join('\n'));
  // By date, flows before values on one day; the sort is stable, so the last value row of a day is the one written last.
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? 0 : a.kind === 'flow' ? -1 : 1));
}

const years = (a, b) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / (365.25 * 864e5);

// The money-weighted annual return (XIRR) of cash flows [{date, cf}] from the investor's side, by bisection; null
// when no rate between -99.99% and +10000% a year gives zero. Money in and nothing ever back (a total loss) is -100%:
// its NPV only reaches zero in the limit r → -1, which bisection never finds.
export function xirr(flows) {
  if (flows.some((f) => f.cf < 0) && !flows.some((f) => f.cf > 0)) return -1;
  const t0 = flows[0].date;
  const npv = (r) => flows.reduce((s, f) => s + f.cf / (1 + r) ** years(t0, f.date), 0);
  let lo = -0.9999;
  let hi = 100;
  let flo = npv(lo);
  if (Math.sign(flo) === Math.sign(npv(hi))) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (Math.sign(fm) === Math.sign(flo)) (lo = mid), (flo = fm);
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function outcome(rows, at) {
  const values = rows.filter((r) => r.kind === 'value' && (!at || r.date === at));
  if (!values.length) throw new Error(at ? `no value row on ${at}` : 'no value row: add one with the portfolio value on the end date');
  const end = values[values.length - 1];
  const flows = rows.filter((r) => r.kind === 'flow' && r.date <= end.date);
  if (!flows.length) throw new Error('no flow row on or before the end date');
  let units = 0;
  for (const f of flows) units += f.amount / (f.bench * f.fx);
  const benchValue = units * end.bench * end.fx;
  const cfs = (endValue) => [...flows.map((f) => ({ date: f.date, cf: -f.amount })), { date: end.date, cf: endValue }];
  const port = xirr(cfs(end.amount));
  const bench = xirr(cfs(benchValue));
  const span = years(flows[0].date, end.date);
  return {
    from: flows[0].date,
    to: end.date,
    years: round(span, 2),
    flows: flows.length,
    netIn: round(flows.reduce((s, f) => s + f.amount, 0), 2),
    portfolioValue: round(end.amount, 2),
    benchmarkValue: round(benchValue, 2),
    gap: round(end.amount - benchValue, 2),
    portfolioAnnual: round(port),
    benchmarkAnnual: round(bench),
    annualGap: port == null || bench == null ? null : round(port - bench),
    note: span < 1 ? 'under a year: annual rates over so short a span are mostly noise' : span < 5 ? 'a few years are still mostly noise; read it as a check, not as proof' : null,
  };
}

function main(argv) {
  const { values } = parseArgs({ args: argv, options: { ledger: { type: 'string' }, at: { type: 'string' }, json: { type: 'boolean' } } });
  const fail = (m) => {
    process.stderr.write(`outcome: ${m}\n`);
    process.exit(1);
  };
  const cfg = loadConfig();
  // A broken config stops here even with --ledger: the vault check reads it.
  if (cfg.error) fail(cfg.error);
  const ledger = expand(values.ledger ?? cfg.config.ledger);
  if (!ledger) fail(`no ledger: pass --ledger or set "ledger" in ${cfg.path}`);
  let real;
  try {
    real = realpathSync.native(ledger);
  } catch (e) {
    fail(`cannot read the ledger ${ledger}: ${e.message}`);
  }
  // The ledger stays outside the vault, so its numbers never ride along with a vault commit.
  if (cfg.config.vault) {
    let vault = null;
    try {
      vault = realpathSync.native(expand(cfg.config.vault));
    } catch {
      // no vault folder: nothing to be inside
    }
    // realpathSync.native returns the case on disk; macOS and Windows folders still compare without case.
    const same = (s) => (process.platform === 'darwin' || process.platform === 'win32' ? s.toLowerCase() : s);
    if (vault && (same(real) === same(vault) || same(real).startsWith(same(vault) + sep))) fail(`the ledger ${ledger} is inside the vault; keep it outside (the vault is committed and synced)`);
  }
  if (values.at && !isDate(values.at)) fail('--at must be YYYY-MM-DD');
  let r;
  try {
    r = outcome(parseLedger(readFileSync(real, 'utf8')), values.at);
  } catch (e) {
    fail(e.message);
  }
  if (values.json) return console.log(JSON.stringify(r));
  const pct = (x) => (x == null ? 'n/a' : `${(x * 100).toFixed(2)}%`);
  console.log([
    `outcome ${r.from} to ${r.to} (${r.years} years, ${r.flows} flows, net in ${r.netIn})`,
    `portfolio value ${r.portfolioValue}, buy-and-hold benchmark ${r.benchmarkValue}, gap ${r.gap}`,
    `money-weighted a year: portfolio ${pct(r.portfolioAnnual)}, benchmark ${pct(r.benchmarkAnnual)}, gap ${r.annualGap == null ? 'n/a' : `${(r.annualGap * 100).toFixed(2)} points`}`,
    ...(r.note ? [r.note] : []),
  ].join('\n'));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
