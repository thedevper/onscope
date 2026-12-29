// Scores a run of run.sh: node score.mjs <out dir> [arm]. With one arm (a pilot) it prints that arm only.
// Each run's kept folder is graded by its case's hidden grader, which gets the folder and never the arm. The Wilson
// interval, the cluster bootstrap over cases, the kept folder's place and the token count come from ../root-cause-vs-none.
// Writes <out dir>/scores.json. Report only: exits 0 whatever the verdict, 2 when an input is unreadable.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMain } from '../root-cause-vs-none/grade.mjs';
import { bootstrap, tokens, wilson, workDir } from '../root-cause-vs-none/score.mjs';
import { gradeFolder } from './grade.mjs';

const CEILING = 0.85;
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// The rule meant for a scored run, never applied: the pilots left nothing to score (RESULTS.md).
// D and lo in points, the off arm's pass rate and the fire rate in 0..1.
export function verdict({ D, lo }, off, fire) {
  if (off >= CEILING) return 'no verdict (off arm near its ceiling)';
  if (fire < 0.5) return 'no verdict (skill used in under half its runs)';
  if (D < 5) return 'retire';
  return lo > 0 ? 'keep' : 'shorten';
}

function load(path) {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8'));
    if (!Array.isArray(j?.cases)) throw new Error('no cases list');
    return j;
  } catch (e) { console.error(`${path}: ${e.message}`); process.exit(2); }
}

function readArm(out, arm) {
  const j = load(join(out, `${arm}.json`));
  const cases = {};
  for (const c of j.cases) {
    cases[c.name] = (c.arms?.with ?? []).map((r) => {
      const dir = workDir(r);
      const g = dir ? gradeFolder(c.name, dir) : { pass: false, failed: ['no folder'], out: '' };
      return {
        pass: g.pass, failed: g.pass ? [] : g.failed, error: r.error ?? null,
        fired: (r.graders ?? []).some((x) => x.name === 'skill-fired' && x.passed === true),
        costUsd: r.costUsd ?? 0, turns: r.turns ?? 0, seconds: r.durationSeconds ?? null, tokens: tokens(r.tracePath), dir, tracePath: r.tracePath ?? null,
      };
    });
  }
  return { evalCostUsd: j.costUsd, partial: j.partial ?? null, cases };
}

function summarize(runs) {
  const k = runs.filter((r) => r.pass).length;
  const cost = runs.reduce((s, r) => s + r.costUsd, 0);
  const tok = {};
  for (const r of runs) for (const [x, n] of Object.entries(r.tokens ?? {})) tok[x] = (tok[x] ?? 0) + n;
  return {
    pass: k, runs: runs.length, rate: k / runs.length, wilson: wilson(k, runs.length), fired: runs.filter((r) => r.fired).length,
    costUsd: cost, costPerRun: cost / runs.length, costPerPass: k ? cost / k : null, turnsMean: mean(runs.map((r) => r.turns)),
    secondsMedian: median(runs.map((r) => r.seconds ?? 0)), secondsMax: Math.max(...runs.map((r) => r.seconds ?? 0)),
    errors: runs.filter((r) => r.error).length, noFolder: runs.filter((r) => !r.dir).length, tokens: tok,
  };
}

function main(out, only) {
  const names = only ? [only] : ['on', 'off'];
  const arms = Object.fromEntries(names.map((a) => [a, readArm(out, a)]));
  const all = [...new Set(names.flatMap((a) => Object.keys(arms[a].cases)))].sort();
  const full = Math.max(...names.flatMap((a) => Object.values(arms[a].cases).map((r) => r.length)));
  // Only cases with every run in every arm: a cost cap can cut one short.
  const cases = all.filter((c) => names.every((a) => arms[a].cases[c]?.length === full));
  const count = (a, c) => `${arms[a].cases[c].filter((r) => r.pass).length}/${full}`;
  const rate = (a, c) => mean(arms[a].cases[c].map((r) => (r.pass ? 100 : 0)));
  const d = only ? [] : cases.map((c) => rate('on', c) - rate('off', c));
  for (const [i, c] of cases.entries()) {
    console.log(`${c}: ${names.map((a) => `${a} ${count(a, c)}`).join(', ')}${only ? '' : `, d ${d[i].toFixed(1)}`}`);
    for (const a of names) for (const r of arms[a].cases[c]) if (!r.pass || r.error) console.log(`   ${a} ${r.pass ? 'pass' : 'FAIL'}${r.error ? ` [${r.error}]` : ''} ${r.failed.slice(0, 6).join(' | ').slice(0, 400)}`);
  }
  const summary = Object.fromEntries(names.map((a) => [a, summarize(cases.flatMap((c) => arms[a].cases[c]))]));
  for (const a of names) console.log(`${a}: ${JSON.stringify(summary[a])}`);
  const left = all.filter((c) => !cases.includes(c));
  if (left.length) console.log(`left out (runs missing in an arm): ${left.join(', ')}`);
  const result = { head: existsSync(join(out, 'head.txt')) ? readFileSync(join(out, 'head.txt'), 'utf8').trim() : null, cases, left, summary };
  if (!only) {
    const effect = bootstrap(d);
    const fire = summary.on.fired / summary.on.runs;
    Object.assign(result, { d, effect, fire, verdict: verdict(effect, summary.off.rate, fire) });
    console.log(`D = ${effect.D.toFixed(1)} points, 95% CI ${effect.lo.toFixed(1)} to ${effect.hi.toFixed(1)}; fire rate ${(100 * fire).toFixed(0)}%\nverdict: ${result.verdict}`);
  }
  writeFileSync(join(out, 'scores.json'), `${JSON.stringify({ ...result, detail: Object.fromEntries(names.map((a) => [a, arms[a].cases])) }, null, 1)}\n`);
}

if (isMain(import.meta.url)) {
  if (!process.argv[2]) { console.error('usage: node score.mjs <out dir> [arm]'); process.exit(2); }
  main(process.argv[2], process.argv[3]);
}
