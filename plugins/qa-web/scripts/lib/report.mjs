// Turns one QA run into the pull request comment: Playwright's JSON results, the requirements, the bug reports and
// the review notes. The comment reports; it never blocks a merge.
import { relative } from 'node:path';
import { SEVERITY } from './formats.mjs';

const LAYERS = ['regression', 'screenshot', 'accessibility', 'layout'];
const LAYER_NAME = { regression: 'Regression e2e', screenshot: 'UI: screenshots vs last good', accessibility: 'UI: accessibility', layout: 'UI: fits the screen' };
const NEW_BASELINE = /A snapshot doesn't exist at/;
// Terminal colour codes in Playwright's error text.
const plain = (s = '') => s.replace(/\u001b\[[0-9;]*m/g, '');

// Every test of a Playwright JSON report, flat: { title, file, project, layer, status, error, images }.
// status: passed | failed | flaky | skipped | baseline (a first screenshot was written, nothing to compare yet).
export function flatten(results) {
  const out = [];
  const walk = (suite, file) => {
    for (const spec of suite.specs ?? []) for (const t of spec.tests ?? []) {
      const last = t.results?.at(-1) ?? {};
      const error = plain(last.error?.message ?? last.errors?.[0]?.message ?? '');
      const ui = /^qa-web-(desktop|mobile)$/.test(t.projectName ?? '');
      const layer = ui ? LAYERS.find((l) => spec.title.startsWith(`${l} `)) ?? 'layout' : 'regression';
      let status = { expected: 'passed', unexpected: 'failed', flaky: 'flaky', skipped: 'skipped' }[t.status] ?? 'failed';
      if (status === 'failed' && layer === 'screenshot' && NEW_BASELINE.test(error)) status = 'baseline';
      const images = (last.attachments ?? []).filter((a) => a.path && /^image\//.test(a.contentType ?? '')).map((a) => ({ name: a.name, path: a.path }));
      out.push({ title: spec.title, file: spec.file ?? file, project: t.projectName, layer, status, error, images });
    }
    for (const s of suite.suites ?? []) walk(s, s.file ?? file);
  };
  for (const s of results?.suites ?? []) walk(s, s.file);
  return out;
}

// Tests per status, every status present: { passed, failed, flaky, baseline, skipped }.
const STATUS_WORD = { passed: 'pass', failed: 'fail', flaky: 'flaky', baseline: 'new baseline', skipped: 'skipped' };
export const count = (tests) => Object.fromEntries(Object.keys(STATUS_WORD).map((s) => [s, tests.filter((t) => t.status === s).length]));

// The criteria no regression test names in its title (formats.md: tests name the criteria they check).
export function untested(criteria, tests) {
  const titles = tests.filter((t) => t.layer === 'regression').map((t) => t.title);
  return criteria.filter((c) => !titles.some((t) => new RegExp(`(^|\\W)${c.id.replace('.', '\\.')}(\\W|$)`).test(t)));
}

// run: { kind: 'preview' | 'local', url, sha?, pr?, date? }; bugs: [{ file, meta, sections }]; review and explore: the
// reviewer's and the explorer's notes, markdown or ''.
// Returns { body, attach, missing }: attach lists the image files the body references, for `gh pr comment --attach`;
// missing, the ones named that are not on disk (left out of the body).
export function compose({ run, tests, criteria, bugs, review, explore, root, maxImages = 10, exists = () => true }) {
  const attach = [];
  const missing = []; // named, but not on disk: gh would refuse the whole comment over one missing --attach file
  const img = (path, alt) => {
    if (!path) return '';
    if (!exists(path)) { missing.push(relative(root, path) || path); return ''; }
    if (attach.length >= maxImages) return '';
    const rel = relative(root, path) || path;
    attach.push(rel);
    return `![${alt.replace(/[[\]]/g, '')}](./${rel})`;
  };
  const failed = tests.filter((t) => t.status === 'failed');
  const open = bugs.filter((b) => b.meta.status === 'open');
  const gaps = untested(criteria, tests);
  // Bugs and failing checks are counted apart: a bug's own regression test fails until it is fixed, so one sum would
  // count that bug twice.
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const found = [open.length && plural(open.length, 'open bug'), failed.length && plural(failed.length, 'failing check')].filter(Boolean);
  const head = found.length
    ? `## qa-web: ❌ ${found.join(', ')} (this comment does not block the merge)`
    : '## qa-web: ✅ no problems found';
  const where = `Ran against the ${run.kind === 'preview' ? 'preview deploy' : 'local dev server'} ${run.url ?? '(the address in the repo\'s Playwright config)'}${run.sha ? ` at ${run.sha.slice(0, 7)}` : ''}, judged against the requirements, not the code.`;

  const rows = LAYERS.map((l) => {
    const n = count(tests.filter((t) => t.layer === l));
    const parts = Object.entries(STATUS_WORD).filter(([s]) => n[s]).map(([s, w]) => `${n[s]} ${w}`);
    return `| ${LAYER_NAME[l]} | ${parts.length ? parts.join(', ') : 'not run'} |`;
  });
  const fresh = open.filter((b) => (run.pr && String(b.meta.pr) === String(run.pr)) || (run.date && b.meta.found === run.date)).length;
  rows.push(`| Exploratory QA | ${explore?.trim() ? `${fresh} new bug${fresh === 1 ? '' : 's'}` : 'not run'} |`);

  const out = [head, '', where, '', '| Layer | Result |', '|---|---|', ...rows];

  if (open.length) {
    out.push('', '### Bugs');
    for (const b of [...open].sort((x, y) => SEVERITY.indexOf(x.meta.severity) - SEVERITY.indexOf(y.meta.severity))) {
      const crit = [].concat(b.meta.criteria ?? []).join(', ');
      out.push('', `**${b.meta.id} (${b.meta.severity})** ${b.meta.title}${crit ? ` · breaks ${crit}` : ''}${b.meta.viewport ? ` · ${b.meta.viewport}` : ''} · \`${relative(root, b.file)}\``);
      out.push('', `<details><summary>Steps, expected, actual</summary>`, '', b.sections.steps, '', `**Expected:** ${b.sections.expected}`, '', `**Actual:** ${b.sections.actual}`, '', '</details>');
      const shots = [].concat(b.meta.screenshots ?? []).map((s) => img(`${root}/${s}`, `${b.meta.id} screenshot`)).filter(Boolean);
      if (shots.length) out.push('', shots.join(' '));
    }
  }

  if (failed.length) {
    out.push('', '### Failing checks');
    for (const t of failed) {
      const [first = 'failed', ...rest] = t.error.split('\n').filter((l) => l.trim() && !/^\s+at /.test(l));
      out.push('', `- **${t.title}** (${t.project}) \`${t.file}\`: ${first.trim().slice(0, 300)}`);
      if (rest.length) out.push('', '  ```', ...rest.slice(0, 12).map((l) => `  ${l.slice(0, 200).replace(/```/g, "'''")}`), '  ```');
      const diff = t.images.find((i) => /-diff\.png$/.test(i.name)) ?? t.images.find((i) => /-actual\.png$/.test(i.name)) ?? t.images[0];
      if (diff) out.push(`  ${img(diff.path, `${t.title} (${t.project})`)}`);
    }
  }

  const baselines = tests.filter((t) => t.status === 'baseline');
  if (baselines.length) out.push('', `New screenshot baselines were written for ${baselines.length} page view${baselines.length === 1 ? '' : 's'}; commit the \`-snapshots\` folder so the next run compares against them.`);
  if (gaps.length) out.push('', '### Acceptance criteria with no test yet', '', ...gaps.map((c) => `- ${c.id} ${c.text}`));
  if (explore?.trim()) out.push('', '<details><summary>What exploratory QA covered</summary>', '', explore.trim(), '', '</details>');
  if (review?.trim()) out.push('', '### Review against the requirements', '', review.trim());
  out.push('', '<sub>qa-web reads the requirements and tests the running site; it does not read the code or the diff.</sub>');
  return { body: out.join('\n') + '\n', attach, missing };
}
