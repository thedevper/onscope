// Compares two golden runs: node scripts/golden-report.mjs [--free] <old.json> <new.json>, each the --json file of a
// `claude plugin eval` run (old = the last release, new = the change). Prints each case's pass rate in both and the
// difference d, then the mean paired difference D over the cases in both, a 95% CI from a cluster bootstrap by case
// (B = 10000, fixed seed, so the same files print the same report), MDE80 = 2.95 * sd(d) / sqrt(n), a verdict, the
// gate-tier cases that dropped from 1.0 (tiers in evals/TIERS-golden.json) and each grader whose pass rate changed.
// A judge grader whose call failed is not scored and is listed apart, never a fail.
// Report only: exits 0 whatever the verdict, 2 when an input cannot be read. Method: evals/PLAN-golden.md.
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readJsonStrict } from './lib/io.mjs';

const B = 10000;
const SEED = 1;
const MDE_K = 2.95;

// Graders that call no judge. With free, a run passes when it has a free grader verdict and every one passed: the
// per-PR smoke's score (the eval has no flag that skips judges, so they run and are left out here).
const FREE = new Set(['regex', 'tool_used', 'tool_order', 'file_exists']);

// A judge grader whose call failed (the 0.4.3 run: "grader threw: judge call failed: API Error: … safeguards …") has
// no verdict on the code: it is not scored and is listed apart, never counted as a fail.
const threw = (g, type) => type.get(g?.name) === 'llm' && g?.passed !== true && /\bjudge call failed\b/.test(g?.explanation ?? '');

function load(path, free) {
  const j = readJsonStrict(path);
  if (j === undefined) throw new Error(`${path} does not exist`);
  if (!j || !Array.isArray(j.cases)) throw new Error(`${path}: not a claude plugin eval --json result (no cases list)`);
  const cases = new Map();
  const left = [];
  const allThrew = [];
  const unjudged = new Map();
  for (const c of j.cases) {
    const runs = c?.arms?.with;
    if (typeof c?.name !== 'string' || !Array.isArray(runs)) throw new Error(`${path}: case ${JSON.stringify(c?.name)} has no runs in arms.with`);
    const type = new Map((c.graders ?? []).map((g) => [g.name, g.type]));
    // No runs (a cut-off result), or under free no judge-free grader: nothing to score, so the case is left out
    // (unpaired) rather than scored as all fails or all passes.
    if (!runs.length || (free && ![...type.values()].some((t) => FREE.has(t)))) {
      left.push(c.name);
      continue;
    }
    const kept = (r) => (r?.graders ?? []).filter((g) => !free || FREE.has(type.get(g.name)));
    const graders = new Map();
    const lost = new Set();
    let pass = 0;
    let scored = 0;
    for (const r of runs) {
      const all = kept(r);
      const real = all.filter((g) => !threw(g, type));
      for (const g of all) if (!real.includes(g)) {
        const k = `${c.name}/${g.name}`;
        unjudged.set(k, (unjudged.get(k) ?? 0) + 1);
        lost.add(g.name);
      }
      // A run whose only failures are judges that threw has no verdict: it is left out of the case's runs and of
      // every grader's rate. One with a real failure besides fails as it stands, scored on its real graders.
      if (real.length < all.length && real.every((g) => g.passed === true)) continue;
      scored++;
      // The eval's own verdict, as the RESULTS files count it: a run that hit max turns but left a passing fix passes.
      // A run kept here with a judge that threw has a real failure, so it fails either way.
      if (free ? all.length > 0 && all.every((g) => g.passed === true) : r?.passed === true) pass++;
      for (const g of real) {
        const t = graders.get(g.name) ?? { pass: 0, runs: 0 };
        t.runs++;
        if (g.passed === true) t.pass++;
        graders.set(g.name, t);
      }
    }
    if (!scored) {
      allThrew.push(c.name);
      continue;
    }
    cases.set(c.name, { pass, runs: scored, graders, lost });
  }
  const runs = [...cases.values()].reduce((s, c) => s + c.runs, 0);
  // A capped or cut-off run is not comparable as it stands: say so on the report.
  const skipped = j.cases.flatMap((c) => c?.arms?.with ?? []).filter((r) => r?.skippedPaidGraders).length;
  const warn = [j.partial && 'partial result (cut off before every run finished)', skipped && !free && `${skipped} runs had their judges skipped by the cost cap`].filter(Boolean);
  const plugin = j.suite?.plugins?.find((p) => p?.name === 'onscope')?.version ?? '?';
  return { path, claude: j.claudeVersion ?? '?', plugin, cases, runs, left, allThrew, unjudged, warn };
}

function tiers() {
  const path = fileURLToPath(new URL('../evals/TIERS-golden.json', import.meta.url));
  const t = readJsonStrict(path);
  if (t === undefined) throw new Error(`${path} does not exist`);
  if (!Array.isArray(t?.gate) || !Array.isArray(t?.capability)) throw new Error(`${path}: needs a gate and a capability list`);
  return (name) => (t.capability.includes(name) ? 'capability' : t.gate.includes(name) ? 'gate' : 'gate*');
}

// mulberry32: a small seeded generator, enough for resampling indexes.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;

function stats(d) {
  const n = d.length;
  const D = mean(d);
  const sd = n > 1 ? Math.sqrt(d.reduce((s, x) => s + (x - D) ** 2, 0) / (n - 1)) : NaN;
  const mde = (MDE_K * sd) / Math.sqrt(n);
  // Cluster bootstrap: a case is the cluster, so whole cases are drawn with replacement (its runs stay together).
  const next = rng(SEED);
  const means = new Float64Array(B);
  for (let i = 0; i < B; i++) {
    let s = 0;
    for (let k = 0; k < n; k++) s += d[Math.floor(next() * n)];
    means[i] = s / n;
  }
  means.sort();
  const lo = means[Math.floor(0.025 * B)];
  const hi = means[Math.ceil(0.975 * B) - 1];
  let verdict;
  if (!(n > 1)) verdict = 'no evidence (fewer than 2 paired cases)';
  else if (lo <= 0 && hi >= 0) verdict = 'no evidence (the CI contains 0)';
  else if (Math.abs(D) < mde) verdict = 'no evidence (|D| is below the MDE)';
  else verdict = D > 0 ? 'improved' : 'regressed';
  return { n, D, sd, mde, lo, hi, verdict };
}

// Rounded first, so float noise (1e-17) prints as 0.00, never +0.00 or -0.00.
const fix = (x, n) => (Number.isFinite(x) ? (Number(x.toFixed(n)) || 0).toFixed(n) : '-');
const f2 = (x) => fix(x, 2);
const f3 = (x) => fix(x, 3);
const signed = (x) => (Number(f2(x)) > 0 ? '+' : '') + f2(x);
const rate = (c) => c.pass / c.runs;
const cell = (c) => (c ? `${c.pass}/${c.runs} ${f2(rate(c))}` : '-');

function report(oldRun, newRun, tierOf, free) {
  const out = [];
  const head = (r) => `${basename(r.path)} (onscope ${r.plugin}, claude ${r.claude}, ${r.runs} runs)`;
  out.push(`old: ${head(oldRun)}`, `new: ${head(newRun)}`);
  if (free) out.push(`scored by the free graders only (--free: ${[...FREE].join(', ')})`);
  for (const r of [oldRun, newRun]) for (const x of r.warn) out.push(`warning: ${basename(r.path)}: ${x}, so its rates are not comparable`);
  for (const r of [oldRun, newRun]) if (r.left.length) out.push(`left out of ${basename(r.path)} (no runs${free ? ', or no judge-free grader' : ''}): ${r.left.join(', ')}`);
  for (const r of [oldRun, newRun]) if (r.allThrew.length) out.push(`left out of ${basename(r.path)} (every run's judge call failed): ${r.allThrew.join(', ')}`);
  for (const r of [oldRun, newRun]) if (r.unjudged.size) out.push(`not scored in ${basename(r.path)} (judge call failed): ${[...r.unjudged].map(([k, n]) => `${k} ${n} run${n === 1 ? '' : 's'}`).join(', ')}`);
  if (oldRun.claude !== newRun.claude) out.push(`note: the Claude Code versions differ (${oldRun.claude} vs ${newRun.claude}), so the harness or model may have changed too`);
  const names = [...new Set([...oldRun.cases.keys(), ...newRun.cases.keys()])].sort();
  const w = Math.max(4, ...names.map((n) => n.length));
  out.push('', `${'case'.padEnd(w)}  ${'tier'.padEnd(10)}  ${'old'.padEnd(10)}  ${'new'.padEnd(10)}  d`);
  const d = [];
  const drops = [];
  const flips = [];
  let unlisted = false;
  for (const name of names) {
    const o = oldRun.cases.get(name);
    const n = newRun.cases.get(name);
    const tier = tierOf(name);
    if (tier === 'gate*') unlisted = true;
    const row = `${name.padEnd(w)}  ${tier.padEnd(10)}  ${cell(o).padEnd(10)}  ${cell(n).padEnd(10)}  `;
    if (!o || !n) {
      out.push(`${row}unpaired`);
      continue;
    }
    const diff = rate(n) - rate(o);
    d.push(diff);
    out.push(row + signed(diff));
    if (tier !== 'capability' && rate(o) === 1 && rate(n) < 1) drops.push(`${name} ${f2(rate(o))} -> ${f2(rate(n))}`);
    for (const g of new Set([...o.graders.keys(), ...n.graders.keys()])) {
      const a = o.graders.get(g);
      const b = n.graders.get(g);
      // A grader with no verdict on one side because every judge call failed there is not scored: no flip.
      if ((!a && o.lost.has(g)) || (!b && n.lost.has(g))) continue;
      if (!a || !b || rate(a) !== rate(b)) flips.push(`${name}/${g}: ${a ? `${a.pass}/${a.runs}` : 'absent'} -> ${b ? `${b.pass}/${b.runs}` : 'absent'}`);
    }
  }
  if (unlisted) out.push('gate*: not in evals/TIERS-golden.json, counted as gate');
  const s = stats(d);
  out.push(
    '',
    `n = ${s.n} paired cases   D = ${signed(s.D)} (${f3(s.D)})   95% CI [${f3(s.lo)}, ${f3(s.hi)}] (cluster bootstrap by case, B = ${B}, seed ${SEED})`,
    `sd(d) = ${f3(s.sd)}   MDE80 = ${MDE_K} * sd(d) / sqrt(n) = ${f3(s.mde)}`,
    `verdict: ${s.verdict}`,
    `gate cases that dropped from 1.0: ${drops.length ? '' : 'none'}`,
    ...drops.map((x) => `  ${x}`),
    `grader flips (pass rate changed): ${flips.length ? '' : 'none'}`,
    ...flips.map((x) => `  ${x}`),
  );
  return out.join('\n');
}

try {
  const { values, positionals } = parseArgs({ options: { free: { type: 'boolean', default: false } }, allowPositionals: true });
  if (positionals.length !== 2) throw new Error('usage: node scripts/golden-report.mjs [--free] <old.json> <new.json>');
  const [a, b] = positionals.map((p) => load(p, values.free));
  process.stdout.write(`${report(a, b, tiers(), values.free)}\n`);
} catch (e) {
  process.stderr.write(`golden-report: ${e.message}\n`);
  process.exit(2);
}
