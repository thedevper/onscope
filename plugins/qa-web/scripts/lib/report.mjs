// Turns one QA run into the pull request comment: Playwright's JSON results, the requirements, the bug reports and
// the review notes. The comment reports; it never blocks a merge.
import { existsSync, readdirSync } from 'node:fs';
import { relative } from 'node:path';
import { SEVERITY } from './formats.mjs';

const LAYERS = ['regression', 'screenshot', 'accessibility', 'layout', 'bugs'];
const LAYER_NAME = { regression: 'Regression e2e', screenshot: 'UI: screenshots vs last good', accessibility: 'UI: accessibility', layout: 'UI: fits the screen', bugs: 'Bug tests (fail until fixed)' };
const NEW_BASELINE = /A snapshot doesn't exist at/;
// Terminal colour codes in Playwright's error text.
const plain = (s = '') => s.replace(/\u001b\[[0-9;]*m/g, '');

// Where a failed test failed: 'check' when its step titled "check" failed (the bug itself), else 'before-check' (its
// setup, which may depend on data other tests changed). formats.md: a bug's test wraps its assertion in that step.
const failedAt = (steps = []) => (function hit(list) { return list.some((s) => (s.title === 'check' && s.error) || hit(s.steps ?? [])); })(steps) ? 'check' : 'before-check';

// Every test of a Playwright JSON report, flat: { title, file, project, layer, status, error, images, failedAt? }.
// status: passed | failed | flaky | skipped | baseline (a first screenshot was written, nothing to compare yet).
export function flatten(results) {
  const out = [];
  const walk = (suite, file) => {
    for (const spec of suite.specs ?? []) for (const t of spec.tests ?? []) {
      const last = t.results?.at(-1) ?? {};
      const error = plain(last.error?.message ?? last.errors?.[0]?.message ?? '');
      const ui = /^qa-web-(desktop|mobile)$/.test(t.projectName ?? '');
      const layer = ui ? LAYERS.find((l) => spec.title.startsWith(`${l} `)) ?? 'layout' : t.projectName === 'qa-web-bugs' ? 'bugs' : 'regression';
      let status = { expected: 'passed', unexpected: 'failed', flaky: 'flaky', skipped: 'skipped' }[t.status] ?? 'failed';
      if (status === 'failed' && layer === 'screenshot' && NEW_BASELINE.test(error)) status = 'baseline';
      const images = (last.attachments ?? []).filter((a) => a.path && /^image\//.test(a.contentType ?? '')).map((a) => ({ name: a.name, path: a.path }));
      out.push({ title: spec.title, file: spec.file ?? file, project: t.projectName, layer, status, error, images, ...(status === 'failed' && { failedAt: failedAt(last.steps) }) });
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
  const titles = tests.filter((t) => t.layer === 'regression' || t.layer === 'bugs').map((t) => t.title);
  return criteria.filter((c) => !titles.some((t) => names(c.id, t)));
}
const names = (id, title) => new RegExp(`(^|\\W)${id.replace('.', '\\.')}(\\W|$)`).test(title);

// What the regression suite (the repo's tests and the checks qa-web kept) replayed of each criterion this run:
// passed = every test naming it that ran passed (one skipped on a browser is no failure), so a person need not check
// it again by hand unless it changed; failing = one failed or was flaky, or every one was skipped; none = no test
// names it, so it is checked by hand. Bug tests do not count: they fail until a fix, and pass only for the bug they
// guard; expected-fail ones sit in the repo's suite, known by their BUG-<n> title (formats.md).
export function replayed(criteria, tests) {
  const out = { passed: [], failing: [], none: [] };
  const suite = tests.filter((t) => t.layer === 'regression' && !/(^|\W)BUG-\d+\b/.test(t.title));
  for (const c of criteria) {
    const mine = suite.filter((t) => names(c.id, t.title));
    const ran = mine.filter((t) => t.status !== 'skipped');
    out[!mine.length ? 'none' : ran.length && ran.every((t) => t.status === 'passed') ? 'passed' : 'failing'].push(c.id);
  }
  return out;
}

// The OSes that have screenshot baselines in a -snapshots folder (Playwright ends each name with -<platform>.png).
export function platforms(dir) {
  if (!existsSync(dir)) return [];
  return [...new Set(readdirSync(dir).map((f) => /-(darwin|linux|win32)\.png$/.exec(f)?.[1]).filter(Boolean))].sort();
}

// What answered: the preview, or the command that started the local server and what kind it is when the command says.
function answered(run) {
  if (run.kind === 'preview') return `the preview deploy ${run.url}`;
  const url = run.server?.baseURL ?? run.url ?? "(the address in the repo's Playwright config)";
  const cmd = run.server?.servers?.find((s) => s.command)?.command;
  if (!cmd) return `the server already running at ${url}`;
  const kind = /\b(dev|develop|watch)\b|\bvite\s*$|\bvite\s+(--|serve)/.test(cmd) ? 'dev server'
    : /\b(next|nuxt|remix|astro)\s+start\b|\bpreview\b|\bserve\s+-s\b|\bbuild\b/.test(cmd) ? 'production build' : 'server';
  // With reuse, a server already on that address answers instead, and the command never runs.
  const reused = run.server.servers.find((s) => s.command === cmd).reuse ? ', or a server already running there' : '';
  return `the local ${kind} at ${url} (\`${cmd}\`${reused})`;
}

// run: { kind: 'preview' | 'local', url, sha?, pr?, date?, server?, platform?, provisional?, serverErrors?, odd? };
// snapshots: the OSes with baselines (platforms()); bugs: [{ file, meta, sections }]; review and explore: the
// reviewer's and the explorer's notes, markdown or ''.
// Returns { body, attach, missing }: attach lists the image files the body references, for `gh pr comment --attach`;
// missing, the ones named that are not on disk (left out of the body).
export function compose({ run, tests, criteria, bugs, review, explore, root, snapshots = [], maxImages = 10, exists = () => true }) {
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
  // An open bug's own test failing at its check is that bug, reported under Bugs. Failing before it is a setup fault,
  // and a fixed bug's test failing is the bug back: both are failing checks.
  const open = bugs.filter((b) => b.meta.status === 'open');
  const openTests = new Set(open.map((b) => b.meta.test));
  const failed = tests.filter((t) => t.status === 'failed' && !(t.layer === 'bugs' && t.failedAt === 'check' && openTests.has(t.file)));
  const gaps = untested(criteria, tests);
  // Bugs and failing checks are counted apart: a bug's own regression test fails until it is fixed, so one sum would
  // count that bug twice.
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const found = [open.length && plural(open.length, 'open bug'), failed.length && plural(failed.length, 'failing check')].filter(Boolean);
  const head = found.length
    ? `## qa-web: ❌ ${found.join(', ')} (this comment does not block the merge)`
    : '## qa-web: ✅ no problems found';
  const where = `Ran against ${answered(run)}${run.sha ? ` at ${run.sha.slice(0, 7)}` : ''}, judged against the requirements, not the code.`;

  const rows = LAYERS.filter((l) => l !== 'bugs' || tests.some((t) => t.layer === 'bugs')).map((l) => {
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

  if (run.serverErrors) out.push('', `${plural(run.serverErrors, 'check')} failed on a server error (5xx). That is a site bug or a setup fault (a missing \`env:\` or \`env-file:\` in the requirements); a setup fault is fixed before these are read as bugs.`);
  for (const o of run.odd ?? []) out.push('', `${o.id}'s test (\`${o.test}\`) ${o.full} in the full bug run and ${o.alone} alone${o.alone === 'fails at its check' ? ': it depends on data the other bug tests change' : ''}.`);

  const shots = tests.filter((t) => t.layer === 'screenshot');
  const baselines = shots.filter((t) => t.status === 'baseline');
  if (baselines.length && baselines.length === shots.length) out.push('', `First run: no screenshot was compared. Baselines were written for ${plural(baselines.length, 'page view')}; the next run compares against them. Commit the \`-snapshots\` folder.`);
  else if (baselines.length) out.push('', `New screenshot baselines were written for ${plural(baselines.length, 'page view')}; commit the \`-snapshots\` folder so the next run compares against them.`);
  if (run.provisional) out.push('', `⚠️ The baselines written on ${run.provisional.date} are provisional: ${plural(run.provisional.failing, 'regression check')} failed and ${plural(run.provisional.serverErrors, 'server error')} came up in that run, so they may show a broken page. Once that is fixed, QA runs again with \`--rebaseline\`.`);
  if (shots.length && run.platform) {
    const others = snapshots.filter((p) => p !== run.platform);
    out.push('', `Screenshot baselines are per OS: this run compared ${run.platform}'s${others.length ? `; baselines for ${others.join(', ')} are kept apart` : ''}. A run on another OS (a Linux CI) writes its own baselines the first time; those are not failures.`);
  }
  if (gaps.length) out.push('', '### Acceptance criteria with no test yet', '', ...gaps.map((c) => `- ${c.id} ${c.text}`));
  if (explore?.trim()) out.push('', '<details><summary>What exploratory QA covered</summary>', '', explore.trim(), '', '</details>');
  if (review?.trim()) out.push('', '### Review against the requirements', '', review.trim());
  out.push('', '<sub>qa-web reads the requirements and tests the running site; it does not read the code or the diff.</sub>');
  return { body: out.join('\n') + '\n', attach, missing };
}
