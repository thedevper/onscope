// Turns one QA run into the pull request comment: Playwright's JSON results, the requirements, the bug reports and
// the review notes. The comment reports; it never blocks a merge.
import { existsSync, readdirSync } from 'node:fs';
import { relative } from 'node:path';
import { mapSection } from './feature-map.mjs';
import { SEVERITY } from './formats.mjs';

const LAYERS = ['regression', 'screenshot', 'accessibility', 'layout', 'errors', 'performance', 'security', 'bugs'];
// The layers the UI spec runs: all off with ui: off.
export const UI_LAYERS = LAYERS.filter((l) => l !== 'regression' && l !== 'bugs');
const LAYER_NAME = { regression: 'Regression e2e', screenshot: 'UI: screenshots vs last good', accessibility: 'UI: accessibility', layout: 'UI: fits the screen', errors: 'UI: no script errors', performance: 'Performance (Lighthouse)', security: 'Basic security (headers, cookies)', bugs: 'Bug tests (fail until fixed)' };
// The layers that run only when their tool or target is there (target.mjs optionalLayers). A run.json from before
// them has no `layers`, and their rows stay out.
const OPTIONAL = ['performance', 'security'];
const NEW_BASELINE = /A snapshot doesn't exist at/;
// Terminal colour codes in Playwright's error text.
const plain = (s = '') => s.replace(/\u001b\[[0-9;]*m/g, '');

// Where a failed test failed: 'check' when its step titled "check" failed (the bug itself), else 'before-check' (its
// setup, which may depend on data other tests changed). formats.md: a bug's test wraps its assertion in that step.
const failedAt = (steps = []) => (function hit(list) { return list.some((s) => (s.title === 'check' && s.error) || hit(s.steps ?? [])); })(steps) ? 'check' : 'before-check';

// An open bug's own test failing at its check: that bug, reported under Bugs. Any other failure is a failing check (a
// fixed bug's test failing is the bug back).
export const openBugFailure = (t, bugs) => t.layer === 'bugs' && t.failedAt === 'check' && bugs.some((b) => b.meta.status === 'open' && b.meta.test === t.file);

// Every test of a Playwright JSON report, flat: { title, path, file, project, layer, status, error, stderr, images,
// failedAt?, trace? }. path: its describe titles and its own title, joined by ' › ' (two tests of a file may share a title). stderr: what the last attempt wrote there (with DEBUG=pw:browser, how its browser process ended).
// status: passed | failed | flaky | skipped | baseline (a first screenshot was written, nothing to compare yet) |
// known-bug (marked expected-to-fail, test.fail(), and it failed: Playwright's `expected` is no pass then).
export function flatten(results) {
  const out = [];
  const walk = (suite, file, describes) => {
    for (const spec of suite.specs ?? []) for (const t of spec.tests ?? []) {
      const last = t.results?.at(-1) ?? {};
      const error = plain(last.error?.message ?? last.errors?.[0]?.message ?? '');
      const stderr = (last.stderr ?? []).map((e) => e.text ?? (e.buffer ? Buffer.from(e.buffer, 'base64').toString() : '')).join('');
      const ui = /^qa-web-(desktop|mobile)$/.test(t.projectName ?? '');
      const layer = ui ? LAYERS.find((l) => spec.title.startsWith(`${l} `)) ?? 'layout' : t.projectName === 'qa-web-bugs' ? 'bugs' : 'regression';
      let status = { expected: 'passed', unexpected: 'failed', flaky: 'flaky', skipped: 'skipped' }[t.status] ?? 'failed';
      if (status === 'failed' && layer === 'screenshot' && NEW_BASELINE.test(error)) status = 'baseline';
      if (status === 'passed' && t.expectedStatus === 'failed') status = 'known-bug';
      const images = (last.attachments ?? []).filter((a) => a.path && /^image\//.test(a.contentType ?? '')).map((a) => ({ name: a.name, path: a.path }));
      const trace = (last.attachments ?? []).find((a) => a.name === 'trace' && a.path)?.path;
      out.push({ title: spec.title, path: [...describes, spec.title].join(' › '), file: spec.file ?? file, project: t.projectName, layer, status, error, stderr, images, ...((status === 'failed' || status === 'known-bug') && { failedAt: failedAt(last.steps) }), ...(trace && { trace }) });
    }
    for (const s of suite.suites ?? []) walk(s, s.file ?? file, [...describes, s.title]);
  };
  for (const s of results?.suites ?? []) walk(s, s.file, []);
  return out;
}

// Tests per status, every status present: { passed, failed, flaky, baseline, skipped, known-bug }.
const STATUS_WORD = { passed: 'pass', failed: 'fail', flaky: 'flaky', baseline: 'new baseline', skipped: 'skipped', 'known-bug': 'known bug (expected to fail)' };
export const count = (tests) => Object.fromEntries(Object.keys(STATUS_WORD).map((s) => [s, tests.filter((t) => t.status === s).length]));

// The criteria no regression test names in its title (formats.md: tests name the criteria they check).
export function untested(criteria, tests) {
  const titles = tests.filter((t) => t.layer === 'regression' || t.layer === 'bugs').map((t) => t.title);
  return criteria.filter((c) => !titles.some((t) => names(c.id, t)));
}
// A role cell's role may hold a dash (P1/staff-lead), so after a cell id a dash goes on the name.
const names = (id, title) => new RegExp(`(^|\\W)${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${id.includes('/') ? '(?![\\w-])' : '(\\W|$)'}`).test(title);

// A bug's test in the repo's suite (bug-tests: expected-fail) is known by its BUG-<n> title.
export const bugTitle = (title) => /(^|\W)BUG-\d+\b/.test(title);

// What the regression suite (the repo's tests and the checks qa-web kept) replayed of each criterion this run:
// passed = every test naming it that ran passed (one skipped on a browser is no failure), so a person need not check
// it again by hand unless it changed; failing = one failed, was flaky or is a known bug (expected to fail), or every
// one was skipped; none = no test names it, so it is checked by hand. Bug tests do not count otherwise: they fail
// until a fix, and pass only for the bug they guard; expected-fail ones sit in the repo's suite, known by their
// BUG-<n> title (formats.md).
export function replayed(criteria, tests) {
  const out = { passed: [], failing: [], none: [] };
  const suite = tests.filter((t) => t.layer === 'regression' && (t.status === 'known-bug' || !bugTitle(t.title)));
  for (const c of criteria) {
    const mine = suite.filter((t) => names(c.id, t.title));
    const ran = mine.filter((t) => t.status !== 'skipped');
    out[!mine.length ? 'none' : ran.length && ran.every((t) => t.status === 'passed') ? 'passed' : 'failing'].push(c.id);
  }
  return out;
}

// One line of .qa-web/history.jsonl for a run: the pass rate over the suite and the UI checks (bug tests fail until
// their fix by design; a new baseline or a skip ran nothing), the flaky tests, and the criteria and role cells no test
// names (checks: the criteria plus the matrix cells).
export function historyEntry(run, tests, checks) {
  const counted = tests.filter((t) => t.layer !== 'bugs' && ['passed', 'failed', 'flaky'].includes(t.status));
  return {
    date: run.date, sha: run.sha ?? null, pr: run.pr ?? null, url: run.url ?? null,
    passed: counted.filter((t) => t.status === 'passed').length, ran: counted.length,
    flaky: tests.filter((t) => t.status === 'flaky').map((t) => t.title),
    untested: untested(checks, tests).map((c) => c.id),
  };
}

// history.jsonl's text to its runs: a line that does not read, or reads as something other than a run (another
// version's shape, a hand edit), is left out, never a crash of the report.
export function parseHistory(text) {
  const run = (e) => e && typeof e.ran === 'number' && typeof e.passed === 'number' && Array.isArray(e.flaky) && Array.isArray(e.untested);
  return text.split('\n').flatMap((l) => { try { const e = l.trim() && JSON.parse(l); return run(e) ? [e] : []; } catch { return []; } });
}

// The same commit and PR again (the rerun after exploring) replaces its line, so the trend compares runs of different
// code, not the two runs of one QA pass. A run with no commit (a preview deploy) is known by its address instead.
export function addHistory(history, entry, keep = 100) {
  const last = history.at(-1);
  const key = (e) => e?.sha ?? e?.url ?? null;
  const same = key(last) !== null && key(last) === key(entry) && String(last.pr ?? '') === String(entry.pr ?? '');
  return [...(same ? history.slice(0, -1) : history), entry].slice(-keep);
}

// The trend section: this run (the last entry) against the one before. '' with no history. checks: the criteria and
// role cells the requirements hold now, so one struck since the last run is not counted as newly tested.
export function trend(history, checks = null) {
  const now = history.at(-1);
  const prev = history.at(-2);
  if (!now) return '';
  const rate = (e) => (e.ran ? Math.round((100 * e.passed) / e.ran) : null);
  const pct = (e) => (rate(e) === null ? 'nothing ran' : `${rate(e)}% (${e.passed} of ${e.ran})`);
  if (!prev) return `### Trend\n\nPass rate ${pct(now)}, ${now.flaky.length} flaky, ${now.untested.length} criteria and role cells with no test. First run with a history: the next run compares against this one.`;
  const diff = (a, b, unit = '') => (a === null || b === null ? '' : a === b ? 'same' : `${a > b ? '+' : ''}${a - b}${unit}`);
  const out = ['### Trend', '', `Against the last run: ${prev.date}${prev.sha ? ` at ${prev.sha.slice(0, 7)}` : ''}${prev.pr ? ` (PR ${prev.pr})` : ''}.`, '',
    '| | This run | Last run | Change |', '|---|---|---|---|',
    `| Pass rate | ${pct(now)} | ${pct(prev)} | ${diff(rate(now), rate(prev), ' points')} |`,
    `| Flaky tests | ${now.flaky.length} | ${prev.flaky.length} | ${diff(now.flaky.length, prev.flaky.length)} |`,
    `| Criteria and role cells with no test | ${now.untested.length} | ${prev.untested.length} | ${diff(now.untested.length, prev.untested.length)} |`];
  const again = now.flaky.filter((f) => prev.flaky.includes(f));
  const fresh = now.flaky.filter((f) => !prev.flaky.includes(f));
  const current = checks && new Set(checks.map((c) => c.id));
  const tested = prev.untested.filter((id) => !now.untested.includes(id) && (!current || current.has(id)));
  const notes = [again.length && `Flaky again: ${again.join(', ')}.`, fresh.length && `Newly flaky: ${fresh.join(', ')}.`, tested.length && `Newly tested: ${tested.join(', ')}.`].filter(Boolean);
  if (notes.length) out.push('', notes.join(' '));
  return out.join('\n');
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

// run: { kind: 'preview' | 'local', url, sha?, pr?, date?, server?, platform?, provisional?, serverErrors?, odd?, traceLost? };
// snapshots: the OSes with baselines (platforms()); bugs: [{ file, meta, sections }]; review and explore: the
// reviewer's and the explorer's notes, markdown or ''; history: the lines of .qa-web/history.jsonl, this run last;
// proposed: the explorer's proposed acceptance criteria (.qa-web/proposed.md), markdown or ''.
// map: the feature map's broken entries [{ name, broken }] and the problems in the file (featureMap() in qa.mjs).
// changed: the bug report files changed on this branch or in the working tree (absolute paths); blob: the address a
// repo path is linked under (https://github.com/<owner>/<repo>/blob/<sha>/), or null.
// Returns { body, attach, missing, full?, warnings }: attach lists the image files the body references, for `gh pr
// comment --attach`; missing, the ones named that are not on disk (left out of the body). GitHub refuses a comment
// over 65,536 characters (#539): over it, the open bugs neither new this run nor changed are one line each, and if it
// is still over, the body is cut with a note; full is then the whole report, and warnings say what was shortened.
export function compose(args) {
  const { limit = COMMENT_LIMIT } = args;
  const whole = build(args, false);
  const { older, ...plain } = whole;
  if (fits(whole, limit)) return { ...plain, warnings: [] };
  const brief = build(args, true);
  const over = `the full comment is ${whole.body.length} characters, more than one GitHub comment holds (${COMMENT_LIMIT}, less room for the attached files' addresses)`;
  // No older bug (every open one new or changed): nothing was made a line, so only the cut is said.
  const warnings = brief.older ? [`${over}: ${plural(brief.older, 'older open bug')} ${brief.older === 1 ? 'is' : 'are'} one line each`] : [];
  if (fits(brief, limit)) return { body: brief.body, attach: brief.attach, missing: brief.missing, full: whole.body, warnings };
  // Still over: cut at a line, and keep only the files the kept part still names. A cut inside a bug's <details> is
  // closed first, so the note is shown and not folded away with the steps.
  const note = `\n\n⚠️ **Truncated**: this report is ${whole.body.length} characters, more than one comment holds. The whole report is \`.qa-web/report.md\` in the QA run.\n`;
  const room = limit - note.length - CLOSE.length - ATTACH_LINK * brief.attach.length;
  let kept = brief.body.slice(0, brief.body.lastIndexOf('\n', room));
  if (kept.split('<details>').length > kept.split('</details>').length) kept += CLOSE;
  const attach = brief.attach.filter((f) => kept.includes(`./${f}`) || kept.includes(`\`${f.split(/[/\\]/).pop()}\``));
  warnings.push(`${brief.older ? `still ${brief.body.length} characters with those one-liners` : over}: cut at ${kept.length}, the rest is only in .qa-web/report.md`);
  return { body: kept + note, attach, missing: brief.missing, full: whole.body, warnings };
}

// GitHub's limit for one issue or pull request comment. gh's --attach turns each `./file` link into an uploaded file's
// address, longer than the path: ATTACH_LINK characters are kept free for each.
export const COMMENT_LIMIT = 65536;
const ATTACH_LINK = 120;
const CLOSE = '\n\n</details>';
const fits = (r, limit) => r.body.length + ATTACH_LINK * r.attach.length <= limit;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The comment's text. brief: the open bugs neither new this run nor changed are one line each, with no pictures.
function build({ map = { broken: [], problems: [] }, run, tests, criteria, bugs, review, explore, root, snapshots = [], maxImages = 10, exists = () => true, history = [], proposed = '', changed = [], blob = null }, brief) {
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
  // Attached, not linked in the body (gh puts it at the end); true when it will be there.
  const attachOnly = (path) => Boolean(img(path, ''));
  // An open bug's own test failing at its check is that bug, reported under Bugs. Failing before it is a setup fault,
  // and a fixed bug's test failing is the bug back: both are failing checks.
  const open = bugs.filter((b) => b.meta.status === 'open');
  const failed = tests.filter((t) => t.status === 'failed' && !openBugFailure(t, bugs));
  const gaps = untested(criteria, tests);
  // Bugs and failing checks are counted apart: a bug's own regression test fails until it is fixed, so one sum would
  // count that bug twice.
  // A test marked expected-to-fail is its criterion's known bug: not a pass. One that is an open report's test (its
  // `test:` file, as openBugFailure reads it, or its BUG-<n> in the title) is that bug, already counted.
  const known = tests.filter((t) => t.status === 'known-bug');
  const unreported = known.filter((t) => !open.some((b) => b.meta.test === t.file || names(b.meta.id, t.title)));
  const found = [open.length && plural(open.length, 'open bug'), failed.length && plural(failed.length, 'failing check'), unreported.length && plural(unreported.length, 'known bug')].filter(Boolean);
  const head = found.length
    ? `## qa-web: ❌ ${found.join(', ')} (this comment does not block the merge)`
    : '## qa-web: ✅ no problems found';
  const where = `Ran against ${answered(run)}${run.sha ? ` at ${run.sha.slice(0, 7)}` : ''}, judged against the requirements, not the code.`;

  const rows = LAYERS.filter((l) => (l !== 'bugs' || tests.some((t) => t.layer === 'bugs')) && (!OPTIONAL.includes(l) || run.layers?.[l])).map((l) => {
    if (run.layers?.[l] && !run.layers[l].on) return `| ${LAYER_NAME[l]} | not run: ${run.layers[l].why} |`;
    const n = count(tests.filter((t) => t.layer === l));
    const parts = Object.entries(STATUS_WORD).filter(([s]) => n[s]).map(([s, w]) => `${n[s]} ${w}`);
    return `| ${LAYER_NAME[l]} | ${parts.length ? parts.join(', ') : 'not run'} |`;
  });
  const isFresh = (b) => (run.pr && String(b.meta.pr) === String(run.pr)) || (run.date && b.meta.found === run.date);
  const fresh = open.filter(isFresh).length;
  rows.push(`| Exploratory QA | ${explore?.trim() ? `${fresh} new bug${fresh === 1 ? '' : 's'}` : 'not run'} |`);

  let older = [];
  const out = [head, '', where, '', '| Layer | Result |', '|---|---|', ...rows];

  if (open.length) {
    out.push('', '### Bugs');
    const sorted = [...open].sort((x, y) => SEVERITY.indexOf(x.meta.severity) - SEVERITY.indexOf(y.meta.severity));
    // brief: a bug new this run or whose report changed is in full; the others, already reported, one line each.
    const inFull = brief ? sorted.filter((b) => isFresh(b) || changed.includes(b.file)) : sorted;
    older = sorted.filter((b) => !inFull.includes(b));
    for (const b of inFull) {
      const crit = [].concat(b.meta.criteria ?? []).join(', ');
      out.push('', `**${b.meta.id} (${b.meta.severity})** ${b.meta.title}${crit ? ` · breaks ${crit}` : ''}${b.meta.viewport ? ` · ${b.meta.viewport}` : ''} · \`${relative(root, b.file)}\``);
      out.push('', `<details><summary>Steps, expected, actual</summary>`, '', b.sections.steps, '', `**Expected:** ${b.sections.expected}`, '', `**Actual:** ${b.sections.actual}`, '', '</details>');
      const shots = [].concat(b.meta.screenshots ?? []).map((s) => img(`${root}/${s}`, `${b.meta.id} screenshot`)).filter(Boolean);
      if (shots.length) out.push('', shots.join(' '));
      // A video (formats.md, video:) shows a flow a still cannot. gh rewrites only the links in the body; an attached
      // file the body does not link goes at the end of the comment, where GitHub shows a video as a player.
      if (typeof b.meta.video === 'string' && attachOnly(`${root}/${b.meta.video}`)) out.push('', `Video: \`${b.meta.video.split(/[/\\]/).pop()}\`, at the end of this comment.`);
    }
    if (older.length) {
      out.push('', `**Older open bugs** (${older.length}), one line each to keep this comment within GitHub's size limit; each report has the steps:`, '');
      for (const b of older) {
        const path = relative(root, b.file).split(/[/\\]/).join('/');
        out.push(`- **${b.meta.id} (${b.meta.severity})** ${b.meta.title} · ${blob ? `[\`${path}\`](${blob}${path})` : `\`${path}\``}`);
      }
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

  const mapLines = mapSection(map, 'site');
  if (mapLines.length) out.push('', ...mapLines);

  if (known.length) {
    out.push('', '### Known bugs (expected to fail)', '', 'Each test is marked expected-to-fail, so the criteria it names count as failing, not passed. Once the code passes, remove the mark; change nothing else in the test.', '');
    for (const t of known) {
      const crit = criteria.filter((c) => names(c.id, t.title)).map((c) => c.id);
      out.push(`- **${t.title}** (${t.project}) \`${t.file}\`${crit.length ? `: ${crit.join(', ')} fails` : ''}`);
    }
  }

  if (run.serverErrors) out.push('', `${plural(run.serverErrors, 'check')} failed on a server error (5xx). That is a site bug or a setup fault (a missing \`env:\` or \`env-file:\` in the requirements); a setup fault is fixed before these are read as bugs.`);
  // An open bug whose test ran in neither run guards nothing (#534: a spec no project of the qa-web config matches).
  for (const n of run.notRun ?? []) out.push('', `⚠️ ${n.id}'s test (\`${n.test}\`) did not run: ${n.why}`);
  for (const o of run.odd ?? []) out.push('', `${o.id}'s test (\`${o.test}\`) ${o.full} in the full bug run and ${o.alone} alone${o.alone === 'fails at its check' ? ': it depends on data the other bug tests change' : ''}.`);
  // #871: a trace that could not be saved is lost; the bug test's result is from the run with no trace (#880: of the
  // main run's bug tests too, under bug-tests: expected-fail).
  const HOW = { passed: 'passes', failed: 'fails', flaky: 'is flaky', skipped: 'is skipped', 'known-bug': 'is a known bug (expected to fail)' };
  for (const l of run.traceLost ?? []) out.push('', `⚠️ **${l.title}** (\`${l.file}\`): Playwright could not save its trace (${l.error}), so the trace is lost; ${l.status === 'not run' ? 'it could not be run again with no trace, so its failure above may be only that' : `run again with no trace after ${l.phase === 'main' ? 'the rest of the suite' : 'the other bug tests'}, it ${HOW[l.status] ?? l.status}`}.`);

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
  if (proposed?.trim()) out.push('', '### Proposed acceptance criteria', '', 'QA met behaviour that no criterion covers, or one too vague to check; instead of guessing what is expected, it proposes a wording. Add each one you agree with to the requirements file.', '', proposed.trim());
  const tr = trend(history, criteria);
  if (tr) out.push('', tr);
  if (explore?.trim()) out.push('', '<details><summary>What exploratory QA covered</summary>', '', explore.trim(), '', '</details>');
  if (review?.trim()) out.push('', '### Review against the requirements', '', review.trim());
  out.push('', '<sub>qa-web reads the requirements and tests the running site; it does not read the code or the diff.</sub>');
  return { body: out.join('\n') + '\n', attach, missing, older: older.length };
}
