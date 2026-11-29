// Scores the root-cause vs none run by PLAN.md: node score.mjs <out dir> (the folder run.sh wrote).
// Grades every run's kept folder with its case's hidden grader (grade.mjs), then prints the per-case table,
// each arm's pass rate with a Wilson interval, D with a cluster-bootstrap CI (the method and seed of
// scripts/golden-report.mjs), the fire rate, cost, turns and tokens, and the verdict by PLAN.md's rule.
// Writes <out dir>/scores.json too. Report only: exits 0 whatever the verdict, 2 when an input is unreadable.
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gradeFolder, isMain } from './grade.mjs';

const B = 10000;
const SEED = 1;

// mulberry32, as in scripts/golden-report.mjs.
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

export function bootstrap(d) {
  const n = d.length;
  const next = rng(SEED);
  const means = new Float64Array(B);
  for (let i = 0; i < B; i++) {
    let s = 0;
    for (let k = 0; k < n; k++) s += d[Math.floor(next() * n)];
    means[i] = s / n;
  }
  means.sort();
  return { D: mean(d), lo: means[Math.floor(0.025 * B)], hi: means[Math.ceil(0.975 * B) - 1] };
}

export function wilson(k, n, z = 1.96) {
  if (!n) return [NaN, NaN];
  const p = k / n;
  const c = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return [c - h, c + h];
}

// PLAN.md's verdict rule, in points (D, lo) and a fire rate in 0..1.
export function verdict({ D, lo }, fire) {
  if (lo > 0 && D >= 5) return 'keep';
  if ((D > 5 && lo <= 0) || fire < 0.5) return 'tune';
  return 'retire';
}

// The run's own folder: <root>/home/cwd, where fixture.sh ran; its trace is <root>/out/trace.jsonl (Claude Code 2.1.332).
export function workDir(run) {
  if (!run?.tracePath) return null;
  const root = dirname(dirname(run.tracePath));
  // --keep-temp seals home/ and tmp/ in <root>/sealed (mode 000); the eval's own note says to open them with chmod 700.
  // Only the copy grade.mjs makes (without .git) is run, never anything inside the kept folder.
  const sealed = join(root, 'sealed');
  try { chmodSync(root, 0o700); } catch {}
  if (existsSync(sealed)) try { chmodSync(sealed, 0o700); } catch {}
  for (const d of [join(sealed, 'home', 'cwd'), join(root, 'home', 'cwd'), root]) if (existsSync(join(d, 'package.json'))) return d;
  return null;
}

// Tokens from a trace: the usage of each assistant message, counted once per message id.
export function tokens(tracePath) {
  const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  if (!tracePath || !existsSync(tracePath)) return null;
  const seen = new Set();
  for (const line of readFileSync(tracePath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    const m = e?.message ?? e;
    const u = m?.usage;
    if (!u) continue;
    const id = m.id ?? `${seen.size}`;
    if (seen.has(id)) continue;
    seen.add(id);
    t.input += u.input_tokens ?? 0;
    t.output += u.output_tokens ?? 0;
    t.cacheRead += u.cache_read_input_tokens ?? 0;
    t.cacheWrite += u.cache_creation_input_tokens ?? 0;
  }
  return t;
}

function load(path) {
  let j;
  try { j = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { console.error(`${path}: ${e.message}`); process.exit(2); }
  // A case the cost cap never started may have no runs; main() reads it as [] and leaves it out (PLAN.md, Budget).
  if (!Array.isArray(j?.cases) || j.cases.some((c) => typeof c?.name !== 'string')) {
    console.error(`${path}: not a claude plugin eval --json result (a cases list, each with a name)`);
    process.exit(2);
  }
  return j;
}

function main(out) {
  const arms = {};
  for (const arm of ['on', 'off']) {
    const j = load(join(out, `${arm}.json`));
    arms[arm] = { partial: j.partial, costUsd: j.costUsd, cases: new Map() };
    for (const c of j.cases) {
      const runs = (c.arms?.with ?? []).map((r) => {
        const dir = workDir(r);
        const g = dir ? gradeFolder(c.name, dir) : { pass: false, out: 'no folder' };
        const fired = (r.graders ?? []).some((x) => x.name === 'skill-fired' && x.passed === true);
        return { pass: g.pass, fired, dir, costUsd: r.costUsd ?? 0, turns: r.turns ?? 0, error: r.error ?? null, tokens: tokens(r.tracePath), why: g.pass ? '' : g.out.slice(-400) };
      });
      arms[arm].cases.set(c.name, runs);
    }
  }
  // Only cases with every run in both arms (PLAN.md, Budget).
  const runsPer = Math.max(...[...arms.on.cases.values(), ...arms.off.cases.values()].map((r) => r.length));
  const names = [...arms.on.cases.keys()].filter((n) => arms.on.cases.get(n)?.length === runsPer && arms.off.cases.get(n)?.length === runsPer).sort();
  const left = [...new Set([...arms.on.cases.keys(), ...arms.off.cases.keys()])].filter((n) => !names.includes(n));

  const rate = (runs) => runs.filter((r) => r.pass).length / runs.length;
  const lines = ['| Case | on | off | d (points) |', '|---|---|---|---|'];
  const d = [];
  for (const n of names) {
    const on = arms.on.cases.get(n);
    const off = arms.off.cases.get(n);
    const dd = 100 * (rate(on) - rate(off));
    d.push(dd);
    lines.push(`| \`${n}\` | ${on.filter((r) => r.pass).length}/${on.length} | ${off.filter((r) => r.pass).length}/${off.length} | ${dd > 0 ? '+' : ''}${dd.toFixed(1)} |`);
  }
  const summary = {};
  for (const arm of ['on', 'off']) {
    const runs = names.flatMap((n) => arms[arm].cases.get(n));
    const k = runs.filter((r) => r.pass).length;
    const tok = runs.reduce((s, r) => { for (const x in r.tokens ?? {}) s[x] = (s[x] ?? 0) + r.tokens[x]; return s; }, {});
    const cost = runs.reduce((s, r) => s + r.costUsd, 0);
    summary[arm] = {
      pass: k, runs: runs.length, rate: k / runs.length, wilson: wilson(k, runs.length),
      fired: runs.filter((r) => r.fired).length, costUsd: cost, evalCostUsd: arms[arm].costUsd, partial: arms[arm].partial,
      costPerRun: cost / runs.length, costPerPassingRun: k ? cost / k : null, turnsMean: mean(runs.map((r) => r.turns)), tokens: tok,
      errors: runs.filter((r) => r.error).length, noFolder: runs.filter((r) => !r.dir).length,
    };
  }
  const effect = d.length > 1 ? bootstrap(d) : { D: NaN, lo: NaN, hi: NaN };
  const fire = summary.on.runs ? summary.on.fired / summary.on.runs : 0;
  const v = verdict(effect, fire);
  const pct = (x) => `${(100 * x).toFixed(1)}%`;
  console.log(lines.join('\n'));
  console.log('');
  for (const arm of ['on', 'off']) {
    const s = summary[arm];
    console.log(`${arm}: ${s.pass}/${s.runs} = ${pct(s.rate)} (95% Wilson ${pct(s.wilson[0])} to ${pct(s.wilson[1])}); skill fired ${s.fired}/${s.runs}; USD ${s.costUsd.toFixed(2)} (eval total ${s.evalCostUsd?.toFixed(2)}), ${s.costPerRun.toFixed(3)}/run, ${s.costPerPassingRun?.toFixed(3) ?? '-'}/pass; turns ${s.turnsMean.toFixed(1)}/run; tokens ${JSON.stringify(s.tokens)}; errors ${s.errors}, no folder ${s.noFolder}${s.partial ? '; PARTIAL' : ''}`);
  }
  console.log(`D = ${effect.D.toFixed(1)} points, 95% CI ${effect.lo.toFixed(1)} to ${effect.hi.toFixed(1)} (cluster bootstrap over ${d.length} cases, B=${B}, seed ${SEED})`);
  if (summary.off.rate >= 0.9) console.log('off arm at 90% or more: near the ceiling (PLAN.md)');
  if (left.length) console.log(`left out (runs missing in an arm): ${left.join(', ')}`);
  console.log(`verdict: ${v} (fire rate ${pct(fire)})`);
  const detail = Object.fromEntries(['on', 'off'].map((arm) => [arm, Object.fromEntries(arms[arm].cases)]));
  writeFileSync(join(out, 'scores.json'), JSON.stringify({ names, left, d, effect, summary, fire, verdict: v, detail }, null, 2));
}

if (isMain(import.meta.url)) {
  if (!process.argv[2]) { console.error('usage: node score.mjs <out dir>'); process.exit(2); }
  main(process.argv[2]);
}
