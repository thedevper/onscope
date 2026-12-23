#!/usr/bin/env node
// Score the reviewer reports against the known bugs: node score.mjs [bugs.json] [results.json]
// Matching a report's finding to a bug id is a hand judgement, written in results.json; this only counts.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function score(bugs, runs) {
  const known = new Map(bugs.heads.map((h) => [h.id, new Set(h.bugs.map((b) => b.id))]));
  const seen = new Set();
  for (const r of runs) {
    const ids = known.get(r.head);
    if (!ids) throw new Error(`unknown head ${r.head}`);
    const key = `${r.reviewer} on ${r.head}`;
    if (seen.has(key)) throw new Error(`two runs of ${key}`);
    seen.add(key);
    for (const b of r.caught) if (!ids.has(b)) throw new Error(`unknown bug ${b} in ${key}`);
  }
  const rows = new Map();
  for (const r of runs) {
    const row = rows.get(r.reviewer) ?? { reviewer: r.reviewer, heads: 0, caught: 0, of: 0, only: 0, false: 0, unjudged: 0, tokens: 0, minutes: 0, noCost: 0 };
    rows.set(r.reviewer, row);
    row.heads += 1;
    row.caught += new Set(r.caught).size;
    row.of += known.get(r.head).size;
    const others = runs.filter((o) => o.head === r.head && o !== r);
    row.only += [...new Set(r.caught)].filter((b) => !others.some((o) => o.caught.includes(b))).length;
    if (r.false === null) row.unjudged += 1;
    else row.false += r.false;
    if (r.tokens === null) row.noCost += 1;
    else {
      row.tokens += r.tokens;
      row.minutes += r.minutes;
    }
  }
  return [...rows.values()];
}

// The heads every reviewer ran on: only there do the reviewers' totals compare.
export function commonHeads(runs) {
  const all = new Set(runs.map((r) => r.reviewer));
  return [...new Set(runs.map((r) => r.head))].filter((h) => runs.filter((r) => r.head === h).length === all.size);
}

// What a set of reviewers catches together, on the heads each of them ran on.
export function union(bugs, runs, reviewers) {
  const out = { reviewers: reviewers.join(' + '), heads: 0, caught: 0, of: 0, tokens: 0 };
  for (const h of bugs.heads) {
    const mine = runs.filter((r) => r.head === h.id && reviewers.includes(r.reviewer));
    if (mine.length !== reviewers.length) continue;
    out.heads += 1;
    out.of += h.bugs.length;
    out.caught += new Set(mine.flatMap((r) => r.caught)).size;
    out.tokens += mine.reduce((n, r) => n + (r.tokens ?? 0), 0);
  }
  return out;
}

// What the chosen runs catch between them, over every head, and the bugs none of them caught.
export function coverage(bugs, runs, pick) {
  const out = { caught: 0, of: 0, missed: [] };
  for (const h of bugs.heads) {
    const got = new Set(runs.filter((r) => r.head === h.id && pick(r)).flatMap((r) => r.caught));
    const missed = h.bugs.filter((b) => !got.has(b.id)).map((b) => b.id);
    out.of += h.bugs.length;
    out.caught += h.bugs.length - missed.length;
    if (missed.length) out.missed.push(`${h.id} ${missed.join(', ')}`);
  }
  return out;
}

// Gemini and the blind runs are never led; a recorded Claude review only when its row says so.
export const unprompted = (r) => r.source === 'blind' || r.reviewer === 'gemini' || r.unprompted === true;

export function table(rows) {
  const cost = (r, v) => (r.heads === r.noCost ? '-' : `${v} (n=${r.heads - r.noCost})`);
  return [
    '| Reviewer | Heads | Bugs caught | Only it caught | False findings | Tokens | Minutes |',
    '|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.reviewer} | ${r.heads} | ${r.caught} of ${r.of} | ${r.only} | ${r.heads === r.unjudged ? '-' : `${r.false} (n=${r.heads - r.unjudged})`} | ${cost(r, `${Math.round(r.tokens / 1000)}k`)} | ${cost(r, r.minutes.toFixed(1))} |`),
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = dirname(fileURLToPath(import.meta.url));
  const [bugs, results] = [process.argv[2] ?? join(here, 'bugs.json'), process.argv[3] ?? join(here, 'results.json')]
    .map((f) => JSON.parse(readFileSync(f, 'utf8')));
  const { runs } = results;
  const common = commonHeads(runs);
  console.log(`All runs\n\n${table(score(bugs, runs))}`);
  console.log(`\nHeads every reviewer ran on: ${common.join(', ')}\n\n${table(score(bugs, runs.filter((r) => common.includes(r.head))))}`);
  const names = [...new Set(runs.map((r) => r.reviewer))];
  const sets = names.flatMap((a, i) => [[a], ...names.slice(i + 1).map((b) => [a, b])]);
  console.log(`\nOne or two reviewers together, heads ${common.join(', ')}\n\n| Reviewers | Bugs caught | Tokens |\n|---|---|---|`);
  for (const u of sets.map((s) => union(bugs, runs.filter((r) => common.includes(r.head)), s)).sort((a, b) => b.caught - a.caught || a.tokens - b.tokens))
    console.log(`| ${u.reviewers} | ${u.caught} of ${u.of} | ${Math.round(u.tokens / 1000)}k |`);
  for (const [name, pick] of [['Without leading questions', unprompted], ['Blind runs alone', (r) => r.source === 'blind']]) {
    const c = coverage(bugs, runs, pick);
    console.log(`\n${name}: ${c.caught} of ${c.of}; not caught: ${c.missed.join('; ')}`);
  }
}
