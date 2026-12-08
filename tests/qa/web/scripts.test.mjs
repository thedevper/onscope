// qa-web's scripts without a browser: the two file formats, where QA runs, the report, and the CLI's refusals.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { frontMatter, parseBug, parseRequirements } from '../../../plugins/qa/web/scripts/lib/formats.mjs';
import { compose, count, flatten, historyEntry, openBugFailure, replayed, untested } from '../../../plugins/qa/web/scripts/lib/report.mjs';
import { findPreview, localTarget, playwrightAtLeast, playwrightCli, repoConfig } from '../../../plugins/qa/web/scripts/lib/target.mjs';
import { run, tempDir } from '../../helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(HERE, '..', '..', '..', 'plugins', 'qa', 'web');
const SAMPLE = join(HERE, 'fixtures', 'sample-app');
const tmp = () => tempDir('onscope-qa-web-');

test('front matter: key: value, lists, comments outside quotes; a bad line is named, never guessed', () => {
  const { meta, body, problems } = frontMatter('---\na: 1 # note\nb: [x, "y z", ]\nc: "#not a comment"\nd: []\nnot a pair\n---\nbody');
  assert.deepEqual(meta, { a: '1', b: ['x', 'y z'], c: '#not a comment', d: [] });
  assert.equal(body, 'body');
  assert.match(problems[0], /line 6 is not "key: value": not a pair/);
  assert.match(frontMatter('no block').problems[0], /must start with a --- line/);
  assert.match(frontMatter('---\na: 1\n').problems[0], /not closed/);
});

test('the sample requirements file reads clean: ids, struck criteria skipped, a checkbox ignored, pages a list', () => {
  const { data, problems } = parseRequirements(readFileSync(join(SAMPLE, 'qa', 'requirements.md'), 'utf8'));
  assert.deepEqual(problems, []);
  assert.deepEqual(data.meta.pages, ['/', '/book']);
  assert.deepEqual(data.requirements.map((r) => r.id), ['R1', 'R2']);
  assert.deepEqual(data.criteria.map((c) => c.id), ['AC1.1', 'AC1.2', 'AC1.3', 'AC2.1']);
  assert.equal(data.criteria[3].text, 'The home page links to /book.');
});

test('the example in formats.md is itself a valid requirements file and a valid bug report', () => {
  const blocks = [...readFileSync(join(PLUGIN, 'formats.md'), 'utf8').matchAll(/```markdown\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(blocks.length, 3); // the requirements file, the feature map (feature-map.test.mjs), the bug report
  const req = parseRequirements(blocks[0].replace('- AC2.1 …', '- AC2.1 A visitor signs in.'));
  assert.deepEqual(req.problems, []);
  assert.equal(req.data.meta.start, 'npm run dev');
  assert.deepEqual(req.data.matrix.cells.map((c) => `${c.id} ${c.allowed}`), ['P1/admin true', 'P1/staff false', 'P1/patient false', 'P2/admin true', 'P2/staff true', 'P2/patient false']);
  assert.deepEqual(parseBug(blocks[2]).problems, []);
});

test('requirements problems are plain sentences: version, numbering, duplicates, empty requirement, bad page and url', () => {
  const text = ['---', 'qa-web: 2', 'pages: /book', 'url: localhost', '---', '- AC1.1 orphan', '## R1 One', '- AC2.1 wrong number', '- AC1.1', '## R1 Again', '## R2 Empty'].join('\n');
  const p = parseRequirements(text).problems.join('\n');
  for (const want of [/qa-web: 1/, /pages must be a list/, /not an http\(s\) address/, /AC1\.1 comes before any/, /AC2\.1 sits under R1/, /AC1\.1 has no text/, /R1 is used twice/, /R2 has no acceptance criteria/]) assert.match(p, want);
  for (const bad of ['book', '//evil.example/x', '/\\evil.example', 'https://evil.example/']) {
    assert.match(parseRequirements(`---\nqa-web: 1\npages: [${bad}]\n---\n## R1 x\n- AC1.1 y`).problems.join(), /must be a path on the site/, bad);
  }
  assert.deepEqual(parseRequirements('---\nqa-web: 1\npages: [/, /book?x=1, /a/b/]\n---\n## R1 x\n- AC1.1 y').problems, []);
  assert.match(parseRequirements('---\nqa-web: 1\n---\n').problems.join(), /no requirements/);
  assert.match(parseRequirements('---\nqa-web: 1\npages: []\n---\n## R1 x\n- AC1.1 y').problems.join(), /pages must be a list of one page or more/);
});

test('requirements: Windows line ends read the same; a heading inside a code block is an example, not a requirement', () => {
  const crlf = parseRequirements('---\r\nqa-web: 1\r\npages: [/]\r\n---\r\n## R1 One\r\n- AC1.1 works\r\n');
  assert.deepEqual([crlf.problems, crlf.data.criteria], [[], [{ id: 'AC1.1', text: 'works' }]]);
  const fenced = parseRequirements('---\nqa-web: 1\n---\n## R1 One\n- AC1.1 x\n```markdown\n## R9 an example\n- AC9.1 shown, not asked\n```\n');
  assert.deepEqual(fenced.problems, []);
  assert.deepEqual(fenced.data.requirements.map((r) => r.id), ['R1']);
});

test('a bug report needs its keys, known values and the three sections, Steps numbered', () => {
  assert.deepEqual(parseBug(readFileSync(join(SAMPLE, 'qa', 'bugs', 'BUG-1-empty-phone.md'), 'utf8')).problems, []);
  const bad = parseBug('---\nqa-web-bug: 1\nid: bug3\nseverity: huge\nstatus: done\nviewport: tv\ncriteria: AC1.1\n---\n## Steps\nclick it\n## Expected\nok\n').problems.join('\n');
  for (const want of [/needs title/, /id "bug3"/, /severity must be/, /status must be/, /viewport must be/, /criteria must be a list/, /"## Actual" section/, /numbered list/]) assert.match(bad, want);
  // Screenshots are uploaded with the comment, so a path that leaves the repo is refused.
  const shot = (s) => parseBug(`---\nqa-web-bug: 1\nid: BUG-1\ntitle: t\nseverity: low\nstatus: open\nscreenshots: [${s}]\n---\n## Steps\n1. a\n## Expected\ne\n## Actual\na\n`).problems;
  for (const bad of ['../secret.png', 'qa/../../x.png', '/etc/passwd', '~/x.png', 'C:/x.png', 'qa\\..\\x.png']) assert.match(shot(bad).join(), /must be a path inside the repo/, bad);
  for (const good of ['qa/bugs/BUG-1-1.png', 'qa/bugs/a..b.png']) assert.deepEqual(shot(good), [], good);
});

test('preview: the newest successful deployment of the PR head with an address; none gives just the sha', () => {
  const sha = 'a'.repeat(40);
  const calls = [];
  const fake = (deployments, statuses) => (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'pr') return JSON.stringify({ headRefOid: sha });
    if (/statuses/.test(args[1])) return JSON.stringify(statuses[/deployments\/(\d+)/.exec(args[1])[1]] ?? []);
    return JSON.stringify(deployments);
  };
  const deps = [{ id: 1, created_at: '2026-11-15T00:00:00Z', environment: 'Preview' }, { id: 2, created_at: '2026-11-16T00:00:00Z', environment: 'Preview' }];
  const found = findPreview(42, '.', fake(deps, { 1: [{ state: 'success', environment_url: 'https://old.example.dev' }], 2: [{ state: 'failure', environment_url: 'https://new.example.dev' }] }));
  assert.deepEqual(found, { url: 'https://old.example.dev', sha, environment: 'Preview' });
  assert.equal(calls[0], 'pr view 42 --json headRefOid');
  assert.match(calls[1], new RegExp(`deployments\\?sha=${sha}`));
  assert.deepEqual(findPreview('7', '.', fake([], {})), { sha });
  // Statuses come newest first: a preview torn down after it succeeded is not used.
  assert.deepEqual(findPreview(7, '.', fake(deps.slice(0, 1), { 1: [{ state: 'inactive' }, { state: 'success', environment_url: 'https://gone.example.dev' }] })), { sha });
  for (const bad of ['7; rm -rf /', '0', '-1', '7.5', ' 7', '']) assert.throws(() => findPreview(bad, '.', fake([], {})), /pull request number/, bad);
  assert.throws(() => findPreview(7, '.', () => '{}'), /no head commit/);
  assert.throws(() => findPreview(7, '.', fake({ message: 'Not Found' }, {})), /did not return a list of deployments/);
});

test('local target: requirements first; a repo config keeps its own; else localhost:3000 and the dev or start script', () => {
  const dir = tmp();
  assert.deepEqual(localTarget(dir, { url: 'http://127.0.0.1:5000', start: 'make serve' }), { url: 'http://127.0.0.1:5000', start: 'make serve' });
  assert.deepEqual(localTarget(dir), { url: 'http://localhost:3000', start: null });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { start: 'node s.js' } }));
  assert.equal(localTarget(dir).start, 'npm start');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { start: 'node s.js', dev: 'vite' } }));
  assert.equal(localTarget(dir).start, 'npm run dev');
  assert.equal(repoConfig(dir), null);
  writeFileSync(join(dir, 'playwright.config.ts'), 'export default {}');
  assert.equal(repoConfig(dir), 'playwright.config.ts');
  assert.deepEqual(localTarget(dir), { url: null, start: null });
  assert.equal(playwrightCli(dir), null, 'no Playwright installed in the repo');
  const pkg = (name) => {
    mkdirSync(join(dir, 'node_modules', name), { recursive: true });
    writeFileSync(join(dir, 'node_modules', name, 'package.json'), JSON.stringify({ name, bin: { playwright: 'cli.js' }, exports: { './package.json': './package.json' } }));
  };
  pkg('playwright');
  assert.equal(playwrightCli(dir), null, 'playwright alone is not enough: the config and the UI spec import @playwright/test');
  pkg('@playwright/test');
  assert.equal(playwrightCli(dir), join(realpathSync(dir), 'node_modules', '@playwright', 'test', 'cli.js'));
  assert.equal(playwrightAtLeast(dir, 1, 50), false, 'no version: cannot tell, so the older flag');
  const version = (v) => writeFileSync(join(dir, 'node_modules', '@playwright', 'test', 'package.json'), JSON.stringify({ name: '@playwright/test', version: v, exports: { './package.json': './package.json' } }));
  for (const [v, want] of [['1.49.1', false], ['1.50.0', true], ['1.64.0-alpha', true], ['2.0.0', true], ['0.99.0', false]]) { version(v); assert.equal(playwrightAtLeast(dir, 1, 50), want, v); }
});

const result = (projectName, title, status, error, attachments = []) => ({ title, tests: [{ projectName, status, results: [{ error: error && { message: error }, attachments }] }] });
const RESULTS = {
  suites: [{ file: 'e2e/a.spec.ts', specs: [result('regression', 'AC1.1 works', 'expected'), result('regression', 'BUG-2 AC1.2 breaks', 'unexpected', '\u001b[31mError: nope\u001b[39m\n  - Expected\n  + Received\n    at foo (x.js:1)')] },
    { file: 'qa/qa-web-ui.spec.mjs', specs: [], suites: [{ specs: [
      result('qa-web-desktop', 'screenshot /', 'unexpected', "A snapshot doesn't exist at /x/home.png, writing actual."),
      result('qa-web-mobile', 'screenshot /', 'unexpected', 'Screenshot comparison failed', [{ name: 'home-diff.png', contentType: 'image/png', path: '/repo/.qa-web/r/home-diff.png' }, { name: 'trace', contentType: 'application/zip', path: '/repo/t.zip' }]),
      result('qa-web-mobile', 'accessibility /', 'flaky'),
      result('qa-web-mobile', 'layout /', 'skipped')] }] }],
};

test('flatten: layers from the project and title, a missing first screenshot counts as a new baseline, colours stripped', () => {
  const t = flatten(RESULTS);
  assert.deepEqual(t.map((x) => [x.layer, x.status]), [['regression', 'passed'], ['regression', 'failed'], ['screenshot', 'baseline'], ['screenshot', 'failed'], ['accessibility', 'flaky'], ['layout', 'skipped']]);
  assert.equal(t[1].error.startsWith('Error: nope'), true);
  assert.deepEqual(t[3].images, [{ name: 'home-diff.png', path: '/repo/.qa-web/r/home-diff.png' }]);
  // The trace is kept apart from the pictures: it is read, not attached.
  assert.equal(t[3].trace, '/repo/t.zip');
  assert.equal('trace' in t[1], false);
  // The page-error check is a layer of its own, by its title.
  const errors = flatten({ suites: [{ file: 'qa/qa-web-ui.spec.mjs', specs: [result('qa-web-desktop', 'errors /book', 'unexpected', 'uncaught script errors on /book')] }] });
  assert.deepEqual(errors.map((x) => [x.layer, x.status]), [['errors', 'failed']]);
  assert.match(compose({ run: { kind: 'local' }, tests: errors, criteria: [], bugs: [], root: '/repo' }).body, /\| UI: no script errors \| 1 fail \|/);
  assert.deepEqual(flatten({}), []);
  // stderr is the last attempt's, text and base64 buffer entries joined (where DEBUG=pw:browser logs how the browser ended); none is ''.
  const retried = flatten({ suites: [{ specs: [{ title: 'AC1.1 works', tests: [{ projectName: 'regression', status: 'flaky', results: [
    { stderr: [{ text: 'first try\n' }] }, { stderr: [{ text: 'pw:browser <process did exit: ' }, { buffer: Buffer.from('exitCode=null, signal=SIGKILL>\n').toString('base64') }] }] }] }] }] });
  assert.equal(retried[0].stderr, 'pw:browser <process did exit: exitCode=null, signal=SIGKILL>\n');
  assert.equal(t[0].stderr, '');
});

test('untested: a criterion counts as tested only when a regression title names its exact id', () => {
  const crit = [{ id: 'AC1.1' }, { id: 'AC1.2' }, { id: 'AC1.10' }, { id: 'AC3.1' }];
  const tests = [{ layer: 'regression', title: 'AC1.1 works' }, { layer: 'regression', title: 'BUG-2 AC1.2 breaks' }, { layer: 'accessibility', title: 'AC3.1 in a UI title' }];
  assert.deepEqual(untested(crit, tests).map((c) => c.id), ['AC1.10', 'AC3.1']);
});

test('replayed: a criterion is replayed only when every suite test naming it passed; bug tests and UI checks never count', () => {
  const crit = [{ id: 'AC1.1' }, { id: 'AC1.2' }, { id: 'AC1.3' }, { id: 'AC2.1' }, { id: 'AC2.10' }];
  const tests = [
    { layer: 'regression', title: 'AC1.1 shows slots', status: 'passed' },
    { layer: 'regression', title: 'AC1.2 books', status: 'passed' },
    { layer: 'regression', title: 'AC1.2 books on mobile', status: 'flaky' },
    { layer: 'regression', title: 'AC1.3 refuses', status: 'skipped' },
    { layer: 'regression', title: 'AC1.1 shows slots (skipped on one browser)', status: 'skipped' },
    { layer: 'bugs', title: 'BUG-4 AC2.1 signs in', status: 'passed' },
    { layer: 'regression', title: 'BUG-5 AC2.1 keeps the name (expected to fail, in the repo suite)', status: 'passed' },
    { layer: 'accessibility', title: 'AC2.10 in a UI title', status: 'passed' },
  ];
  assert.deepEqual(replayed(crit, tests), { passed: ['AC1.1'], failing: ['AC1.2', 'AC1.3'], none: ['AC2.1', 'AC2.10'] });
});

// #296: Playwright reports a test.fail() that fails as status `expected` with expectedStatus `failed`; one whose mark
// outlived the fix (it passes) is `unexpected`.
const xfail = (title, status) => ({ title, tests: [{ projectName: 'chromium', status, expectedStatus: 'failed', results: [{ status: status === 'expected' ? 'failed' : 'passed' }] }] });
const XFAIL = { suites: [{ file: 'e2e/banner.spec.ts', specs: [xfail('AC9.1 the page shows a banner', 'expected'), xfail('BUG-7 AC9.2 the banner closes', 'expected'), xfail('AC9.3 the banner links home', 'unexpected'), result('chromium', 'AC9.4 the banner has a title', 'expected')] }] };

test('an expected-to-fail test is a known bug, never a pass: its criterion fails in replayed, the table and the headline', () => {
  const t = flatten(XFAIL);
  assert.deepEqual(t.map((x) => [x.layer, x.status]), [['regression', 'known-bug'], ['regression', 'known-bug'], ['regression', 'failed'], ['regression', 'passed']]);
  const crit = ['AC9.1', 'AC9.2', 'AC9.3', 'AC9.4'].map((id) => ({ id, text: id }));
  // A BUG-<n> title keeps a passing or plainly failing bug test out, but an expected failure is its criterion's known bug.
  assert.deepEqual(replayed(crit, t), { passed: ['AC9.4'], failing: ['AC9.1', 'AC9.2', 'AC9.3'], none: [] });
  assert.equal(count(t)['known-bug'], 2);
  const { body } = compose({ run: { kind: 'local' }, tests: t, criteria: crit, bugs: [], root: '/repo' });
  assert.match(body, /^## qa-web: ❌ 1 failing check, 2 known bugs \(this comment does not block the merge\)/);
  assert.match(body, /\| Regression e2e \| 1 pass, 1 fail, 2 known bug \(expected to fail\) \|/);
  assert.match(body, /### Known bugs \(expected to fail\)\n\n[^#]*- \*\*AC9\.1 the page shows a banner\*\* \(chromium\) `e2e\/banner\.spec\.ts`: AC9\.1 fails\n- \*\*BUG-7 AC9\.2 the banner closes\*\* \(chromium\) `e2e\/banner\.spec\.ts`: AC9\.2 fails/);
  // Only known bugs, none of them with an open report: still not clean.
  assert.match(compose({ run: { kind: 'local' }, tests: t.slice(0, 1), criteria: crit, bugs: [], root: '/repo' }).body, /^## qa-web: ❌ 1 known bug \(/);
  // One whose open report is already under Bugs is not counted twice in the headline.
  const open = [{ file: '/repo/qa/bugs/BUG-7.md', meta: { id: 'BUG-7', title: 't', severity: 'low', status: 'open', criteria: ['AC9.2'] }, sections: { steps: '1. a', expected: 'e', actual: 'a' } }];
  assert.match(compose({ run: { kind: 'local' }, tests: t.slice(1, 2), criteria: crit, bugs: open, root: '/repo' }).body, /^## qa-web: ❌ 1 open bug \(/);
  // So is one that is the report's test: file, whatever its title.
  const byFile = [{ ...open[0], meta: { ...open[0].meta, id: 'BUG-8', test: 'e2e/banner.spec.ts' } }];
  assert.match(compose({ run: { kind: 'local' }, tests: t.slice(0, 1), criteria: crit, bugs: byFile, root: '/repo' }).body, /^## qa-web: ❌ 1 open bug \(/);
  // The pass rate leaves them out, as it does bug tests.
  const h = historyEntry({ date: 'd' }, t, crit);
  assert.deepEqual([h.passed, h.ran], [1, 2]);
});

test('compose: headline, layer table, bugs by severity, failing checks with pictures to attach, gaps, notes; a clean run says so', () => {
  const bug = (id, severity, extra = {}) => ({ file: `/repo/qa/bugs/${id}.md`, meta: { id, title: `${id} title`, severity, status: 'open', criteria: ['AC1.2'], ...extra }, sections: { steps: '1. go', expected: 'e', actual: 'a' } });
  const bugs = [bug('BUG-1', 'low'), bug('BUG-2', 'critical', { pr: '9', screenshots: ['qa/bugs/BUG-2-1.png'] }), { ...bug('BUG-3', 'high'), meta: { ...bug('BUG-3', 'high').meta, status: 'fixed' } }];
  const { body, attach } = compose({ run: { kind: 'preview', url: 'https://pr-9.example.dev', sha: 'b'.repeat(40), pr: '9' }, tests: flatten(RESULTS), criteria: [{ id: 'AC1.1', text: 'one' }, { id: 'AC2.1', text: 'two' }], bugs, review: '- R2 is not in the PR description', explore: 'Booked twice on mobile.', root: '/repo' });
  assert.match(body, /^## qa-web: ❌ 2 open bugs, 2 failing checks \(this comment does not block the merge\)/);
  assert.match(body, /preview deploy https:\/\/pr-9\.example\.dev at bbbbbbb/);
  assert.match(body, /\| Regression e2e \| 1 pass, 1 fail \|/);
  assert.match(body, /\| UI: screenshots vs last good \| 1 fail, 1 new baseline \|/);
  assert.match(body, /\| UI: accessibility \| 1 flaky \|/);
  assert.match(body, /\| UI: fits the screen \| 1 skipped \|/);
  assert.match(body, /\| Exploratory QA \| 1 new bug \|/);
  assert.ok(body.indexOf('BUG-2 (critical)') < body.indexOf('BUG-1 (low)'), 'critical first');
  assert.doesNotMatch(body, /BUG-3/, 'a fixed bug is not reported again');
  assert.match(body, /- \*\*BUG-2 AC1\.2 breaks\*\* \(regression\) `e2e\/a\.spec\.ts`: Error: nope\n\n  ```\n    - Expected\n    \+ Received\n  ```/);
  assert.doesNotMatch(body, /at foo/, 'stack lines are left out');
  assert.match(body, /### Acceptance criteria with no test yet\n\n- AC2\.1 two/);
  assert.match(body, /What exploratory QA covered[\s\S]*Booked twice on mobile\./);
  assert.match(body, /### Review against the requirements\n\n- R2 is not in the PR description/);
  assert.deepEqual(attach, ['qa/bugs/BUG-2-1.png', '.qa-web/r/home-diff.png']);
  assert.match(body, /!\[BUG-2 screenshot\]\(\.\/qa\/bugs\/BUG-2-1\.png\)/);

  const clean = compose({ run: { kind: 'local', url: 'http://localhost:3000' }, tests: [], criteria: [], bugs: [], root: '/repo' });
  assert.match(clean.body, /^## qa-web: ✅ no problems found/);
  assert.match(clean.body, /\| Regression e2e \| not run \|/);
  assert.match(clean.body, /\| Exploratory QA \| not run \|/);
  assert.deepEqual(clean.attach, []);
  assert.match(compose({ run: { kind: 'local' }, tests: [], criteria: [], bugs: bugs.slice(0, 1), root: '/repo' }).body, /^## qa-web: ❌ 1 open bug \(/);
  assert.equal(compose({ run: { kind: 'local' }, tests: flatten(RESULTS), criteria: [], bugs, root: '/repo', maxImages: 1 }).attach.length, 1);
  // A bug's video is attached and named under its bug, never linked (gh puts an unlinked file at the end, as a player).
  const filmed = compose({ run: { kind: 'local' }, tests: [], criteria: [], bugs: [bug('BUG-4', 'high', { screenshots: ['qa/bugs/BUG-4-1.png'], video: 'qa/bugs/BUG-4.webm' })], root: '/repo' });
  assert.deepEqual(filmed.attach, ['qa/bugs/BUG-4-1.png', 'qa/bugs/BUG-4.webm']);
  assert.match(filmed.body, /!\[BUG-4 screenshot\]\(\.\/qa\/bugs\/BUG-4-1\.png\)\n\nVideo: `BUG-4\.webm`, at the end of this comment\./);
  assert.doesNotMatch(filmed.body, /\]\(\.\/qa\/bugs\/BUG-4\.webm\)/);
  assert.doesNotMatch(compose({ run: { kind: 'local' }, tests: [], criteria: [], bugs: [bug('BUG-4', 'high', { video: 'qa/bugs/BUG-4.webm' })], root: '/repo', exists: () => false }).body, /Video:/, 'no line for a video not on disk');
  // A screenshot named but not on disk is left out and listed: one missing --attach file stops gh posting at all.
  const gone = compose({ run: { kind: 'local' }, tests: flatten(RESULTS), criteria: [], bugs, root: '/repo', exists: (p) => !/BUG-2-1/.test(p) });
  assert.deepEqual([gone.attach, gone.missing], [['.qa-web/r/home-diff.png'], ['qa/bugs/BUG-2-1.png']]);
  assert.doesNotMatch(gone.body, /BUG-2-1\.png/);
});

// #539: with many open bugs the comment went over GitHub's 65,536 characters (309,173 for 120 bugs) and gh could not
// post it. Over the limit, the open bugs new this run or changed are in full and the older ones one line each; if the
// rest is still too long, it is cut with a note; either way the whole report is kept and a warning says so.
test('compose: a comment over GitHub\'s limit keeps new and changed bugs in full, older ones one line each, and fits', () => {
  const long = 'x'.repeat(600);
  const bug = (n, extra = {}) => ({ file: `/repo/qa/bugs/BUG-${n}-thing.md`, meta: { id: `BUG-${n}`, title: `Thing ${n} breaks`, severity: n % 2 ? 'high' : 'low', status: 'open', found: '2026-01-01', screenshots: [`qa/bugs/BUG-${n}-1.png`], ...extra }, sections: { steps: `1. ${long}\n2. ${long}`, expected: long, actual: long } });
  const many = Array.from({ length: 120 }, (_, i) => bug(i + 1, i === 4 ? { pr: '7' } : {}));
  const args = { run: { kind: 'local', pr: '7', date: '2026-11-23' }, tests: [], criteria: [], bugs: many, root: '/repo', changed: ['/repo/qa/bugs/BUG-9-thing.md'], blob: 'https://github.com/o/r/blob/abc/' };
  const r = compose(args);
  assert.ok(r.body.length + 120 * r.attach.length <= 65536, `${r.body.length} characters`);
  assert.match(r.body, /^## qa-web: ❌ 120 open bugs/, 'every open bug is still counted');
  // BUG-5 was found on this PR and BUG-9's report changed: in full, with their screenshots.
  for (const id of ['BUG-5', 'BUG-9']) assert.match(r.body, new RegExp(`\\*\\*${id} \\(high\\)\\*\\* Thing \\d+ breaks · \`qa/bugs/${id}-thing\\.md\`\\n\\n<details>`));
  assert.deepEqual(r.attach, ['qa/bugs/BUG-5-1.png', 'qa/bugs/BUG-9-1.png']);
  assert.match(r.body, /\*\*Older open bugs\*\* \(118\)/);
  assert.match(r.body, /^- \*\*BUG-2 \(low\)\*\* Thing 2 breaks · \[`qa\/bugs\/BUG-2-thing\.md`\]\(https:\/\/github\.com\/o\/r\/blob\/abc\/qa\/bugs\/BUG-2-thing\.md\)$/m);
  assert.doesNotMatch(r.body, /BUG-2-1\.png/);
  assert.equal(r.full, compose({ ...args, limit: Infinity }).body, 'the whole report is kept');
  assert.match(r.warnings[0], /^the full comment is \d+ characters, more than one GitHub comment holds .*118 older open bugs are one line each$/);
  assert.doesNotMatch(r.body, /Truncated/);
  // Without a GitHub address the one-liners name the file.
  assert.match(compose({ ...args, blob: null }).body, /^- \*\*BUG-2 \(low\)\*\* Thing 2 breaks · `qa\/bugs\/BUG-2-thing\.md`$/m);

  // Still over with the one-liners (here a long review): cut at a line, with a note, and only the kept part's files.
  const cut = compose({ ...args, review: 'y'.repeat(70_000) });
  assert.ok(cut.body.length + 120 * cut.attach.length <= 65536, `${cut.body.length} characters`);
  assert.match(cut.body, /\n\n⚠️ \*\*Truncated\*\*: this report is \d+ characters, more than one comment holds\. The whole report is `\.qa-web\/report\.md` in the QA run\.\n$/);
  assert.match(cut.warnings[1], /^still \d+ characters with those one-liners: cut at \d+, the rest is only in \.qa-web\/report\.md$/);
  assert.match(cut.full, /y{70000}/);
  // Long sections of new bugs alone: the screenshots of the bugs cut off are not attached.
  const fresh = Array.from({ length: 60 }, (_, i) => bug(i + 1, { pr: '7' }));
  const shortened = compose({ ...args, bugs: fresh });
  assert.ok(shortened.attach.length < 60 && shortened.attach.every((f) => shortened.body.includes(`./${f}`)), shortened.attach.join());
  assert.ok(shortened.body.length + 120 * shortened.attach.length <= 65536, `${shortened.body.length} characters`);
  // The cut lands inside a bug's <details>: it is closed before the note, so the note is not folded away.
  const beforeNote = shortened.body.slice(0, shortened.body.indexOf('⚠️ **Truncated**'));
  assert.equal(beforeNote.split('<details>').length, beforeNote.split('</details>').length, 'every <details> before the note is closed');
  // No bug was made a line (all new): the warning says only the cut, never "0 older open bugs".
  assert.equal(shortened.warnings.length, 1);
  assert.match(shortened.warnings[0], /^the full comment is \d+ characters, more than one GitHub comment holds .*: cut at \d+, the rest is only in \.qa-web\/report\.md$/);

  // Under the limit nothing changes: every bug in full, no warning, no second copy.
  const small = compose({ ...args, bugs: many.slice(0, 3) });
  assert.deepEqual([small.warnings, small.full, /Older open bugs/.test(small.body)], [[], undefined, false]);
});

// #534: an open bug whose test ran in neither run is named, with why, never dropped unseen.
test('compose: an open bug whose test did not run is named with the reason', () => {
  const body = compose({ run: { kind: 'local', notRun: [{ id: 'BUG-101', test: 'e2e/bug-101-x.spec.ts', why: 'the reason.' }] }, tests: [], criteria: [], bugs: [], root: '/repo' }).body;
  assert.match(body, /\n\n⚠️ BUG-101's test \(`e2e\/bug-101-x\.spec\.ts`\) did not run: the reason\.\n/);
});

test('count: every status present, zero when none', () => {
  assert.deepEqual(count(flatten(RESULTS)), { passed: 1, failed: 2, flaky: 1, baseline: 1, skipped: 1, 'known-bug': 0 });
  assert.deepEqual(count([]), { passed: 0, failed: 0, flaky: 0, baseline: 0, skipped: 0, 'known-bug': 0 });
});

const cli = (cwd, ...args) => {
  const r = run('plugins/qa/web/scripts/qa.mjs', { args, cwd, env: { HOME: tmp() } });
  return { code: r.code, json: JSON.parse(r.stdout), stderr: r.stderr };
};

test('CLI: no requirements file says to ask the user (exit 2); run refuses without Playwright; report needs a run', () => {
  const dir = tmp();
  const none = cli(dir, 'requirements');
  assert.equal(none.code, 2);
  assert.match(none.json.message, /ask the user for the requirements and acceptance criteria/);
  cpSync(join(SAMPLE, 'qa'), join(dir, 'qa'), { recursive: true });
  cpSync(join(SAMPLE, 'e2e'), join(dir, 'e2e'), { recursive: true }); // the sample bug's test
  const ok = cli(dir, 'requirements');
  assert.equal(ok.code, 0);
  assert.equal(ok.json.criteria.length, 4);
  assert.equal(cli(dir, 'bugs').json.ok, true);
  const noPlaywright = cli(dir, 'run');
  assert.equal(noPlaywright.code, 3);
  assert.match(noPlaywright.json.message, /Playwright is not installed in this repo/);
  assert.equal(cli(dir, 'report').code, 1);
  assert.equal(cli(dir, 'run', '--preview', 'not a url').code, 3, 'Playwright is checked before the address');
  assert.equal(cli(dir, 'target', '--preview', 'javascript:alert(1)').code, 1);
  assert.equal(cli(dir, 'target', '--preview', 'https://pr-1.example.dev').json.kind, 'preview');
  assert.equal(cli(dir, 'nope').code, 1);
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-9-x.md'), 'no front matter');
  const bugs = cli(dir, 'bugs');
  assert.equal(bugs.code, 1);
  assert.match(bugs.json.bugs.find((b) => /BUG-9/.test(b.file)).problems[0], /no front matter/);

  // Numbers sort as numbers, so the next free one is past BUG-10; a reused id or one unlike its file name is a problem.
  const sample = readFileSync(join(SAMPLE, 'qa', 'bugs', 'BUG-1-empty-phone.md'), 'utf8');
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-10-a.md'), sample.replace('id: BUG-1', 'id: BUG-10'));
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-10-b.md'), sample.replace('id: BUG-1', 'id: BUG-10'));
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-2-c.md'), sample);
  const more = cli(dir, 'bugs').json;
  assert.equal(more.next, 'BUG-11');
  assert.deepEqual(more.bugs.map((b) => b.file.split('/').pop()), ['BUG-1-empty-phone.md', 'BUG-2-c.md', 'BUG-9-x.md', 'BUG-10-a.md', 'BUG-10-b.md']);
  assert.match(more.bugs[1].problems.join(), /id BUG-1 does not match the file name BUG-2-c\.md/);
  assert.match(more.bugs[4].problems.join(), /BUG-10 is also used by BUG-10-a\.md/);
  assert.deepEqual(more.bugs[3].problems, []);

  // A report for another PR than the last run is refused, never relabelled.
  mkdirSync(join(dir, '.qa-web'), { recursive: true });
  writeFileSync(join(dir, '.qa-web', 'run.json'), JSON.stringify({ kind: 'local', pr: '12', results: join(dir, '.qa-web', 'results.json') }));
  const other = cli(dir, 'report', '--pr', '13');
  assert.equal(other.code, 1);
  assert.match(other.json.message, /last QA run was for PR 12, not 13/);
});

test('the generated config: the repo server\'s address wins over the requirements url; a preview wins over both', () => {
  const dir = tmp();
  // A stand-in for @playwright/test: defineConfig returns the config as is, so it can be read back.
  mkdirSync(join(dir, 'node_modules', '@playwright', 'test'), { recursive: true });
  writeFileSync(join(dir, 'node_modules', '@playwright', 'test', 'package.json'), JSON.stringify({ name: '@playwright/test', type: 'module', exports: './index.js' }));
  writeFileSync(join(dir, 'node_modules', '@playwright', 'test', 'index.js'), "export const defineConfig = (c) => c; export const devices = { 'Desktop Chrome': { d: 1 }, 'Pixel 7': { m: 1 } };\n");
  const config = (repo, env) => {
    writeFileSync(join(dir, 'playwright.config.mjs'), `export default ${JSON.stringify(repo)};`);
    rmSync(join(dir, 'playwright.qa-web.config.mjs'), { force: true });
    cli(dir, 'init');
    const r = spawnSync(process.execPath, ['show.mjs'], { cwd: dir, env: { PATH: process.env.PATH, HOME: tmp(), ...env }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return Object.fromEntries(JSON.parse(r.stdout).projects.map((p) => [p.name, p.use.baseURL ?? null]));
  };
  writeFileSync(join(dir, 'show.mjs'), "const { default: c } = await import('./playwright.qa-web.config.mjs'); process.stdout.write(JSON.stringify(c));\n");
  const served = { webServer: { command: 'serve', url: 'http://127.0.0.1:4173' }, projects: [{ name: 'chromium', use: { baseURL: 'http://127.0.0.1:4173' } }] };
  assert.deepEqual(config(served, { QA_WEB_URL: 'http://localhost:3000' }), { chromium: 'http://127.0.0.1:4173', 'qa-web-desktop': 'http://127.0.0.1:4173', 'qa-web-mobile': 'http://127.0.0.1:4173' }, 'a per-project baseURL reaches the UI checks; the requirements url does not override the repo server');
  assert.deepEqual(config(served, { QA_WEB_PREVIEW_URL: 'https://pr-1.example.dev' }), { chromium: 'https://pr-1.example.dev', 'qa-web-desktop': 'https://pr-1.example.dev', 'qa-web-mobile': 'https://pr-1.example.dev' });
  assert.deepEqual(config({ use: { baseURL: 'http://127.0.0.1:9000' } }, { QA_WEB_URL: 'http://localhost:3000' }), { regression: 'http://localhost:3000', 'qa-web-desktop': 'http://localhost:3000', 'qa-web-mobile': 'http://localhost:3000' }, 'no repo server: the requirements url is used');
});

test('CLI init: the config wrapper beside the repo config (its paths keep their meaning), the UI spec and the ignore line, once', () => {
  const dir = tmp();
  cpSync(SAMPLE, dir, { recursive: true });
  writeFileSync(join(dir, '.gitignore'), 'node_modules/');
  const first = cli(dir, 'init');
  assert.equal(first.json.written.length, 3);
  const config = readFileSync(join(dir, 'playwright.qa-web.config.mjs'), 'utf8');
  assert.match(config, /^import repoConfig from "\.\/playwright\.config\.ts";\nconst base = repoConfig\.default \?\? repoConfig;$/m);
  assert.match(config, /base\.testDir \?\? "\."/, "a repo config without testDir means Playwright's default, its own folder");
  assert.doesNotMatch(config, /\/\*[A-Z_]+\*\//, 'every placeholder is filled');
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), 'node_modules/\n.qa-web/\n');
  assert.deepEqual(cli(dir, 'init').json.written, [], 'a second init changes nothing');
  const bare = tmp();
  cli(bare, 'init');
  const bareConfig = readFileSync(join(bare, 'playwright.qa-web.config.mjs'), 'utf8');
  assert.match(bareConfig, /^const base = \{\};$/m);
  assert.match(bareConfig, /\?\? "qa\/e2e"/);
});

test('CLI bugs: a report whose test: file is not in the tree is refused; each report carries the line that reruns its test', () => {
  const dir = tmp();
  cpSync(join(SAMPLE, 'qa'), join(dir, 'qa'), { recursive: true });
  const sample = readFileSync(join(SAMPLE, 'qa', 'bugs', 'BUG-1-empty-phone.md'), 'utf8');
  // A real run filed reports naming specs it never wrote: a report must not stand without its test.
  const missing = cli(dir, 'bugs');
  assert.equal(missing.code, 1);
  assert.match(missing.json.bugs[0].problems.join(), /test e2e\/booking\.spec\.ts does not exist/);
  mkdirSync(join(dir, 'e2e'), { recursive: true });
  writeFileSync(join(dir, 'e2e', 'booking.spec.ts'), '');
  const there = cli(dir, 'bugs');
  assert.equal(there.code, 0);
  assert.deepEqual(there.json.bugs[0].problems, []);
  // A bug test runs only with qa-web's config and its settings (the bug project, the sign-in); a bare
  // `playwright test <file>` runs the repo's config, and `-c playwright.qa-web.config.mjs` alone lacks the settings.
  assert.match(there.json.bugs[0].rerun, /^node \S.*qa\.mjs'? bug-test e2e\/booking\.spec\.ts$/);
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-2-out.md'), sample.replace('id: BUG-1', 'id: BUG-2').replace('test: e2e/booking.spec.ts', 'test: ../elsewhere.spec.ts'));
  const out = cli(dir, 'bugs').json.bugs[1];
  assert.match(out.problems.join(), /test "\.\.\/elsewhere\.spec\.ts" must be a path inside the repo/);
  assert.equal(out.rerun, undefined, 'no rerun line for a test path that was refused');
  for (const [video, ok] of [['qa/bugs/BUG-2.webm', true], ['qa/bugs/BUG-2.MP4', true], ['qa/bugs/BUG-2.gif', false], ['../BUG-2.webm', false], ['[a.webm, b.webm]', false]]) {
    writeFileSync(join(dir, 'qa', 'bugs', 'BUG-2-out.md'), sample.replace('id: BUG-1', 'id: BUG-2').replace('status: open', `status: open\nvideo: ${video}`));
    assert.equal(/video must be one \.webm or \.mp4 file inside the repo/.test(cli(dir, 'bugs').json.bugs[1].problems.join()), !ok, `video: ${video}`);
  }
  for (const bad of ['.', 'e2e', '[e2e/booking.spec.ts]']) {
    writeFileSync(join(dir, 'qa', 'bugs', 'BUG-2-out.md'), sample.replace('id: BUG-1', 'id: BUG-2').replace('test: e2e/booking.spec.ts', `test: ${bad}`));
    assert.notDeepEqual(cli(dir, 'bugs').json.bugs[1].problems, [], `test: ${bad} is no test file`);
  }
  // A fixed or wontfix report may have had its test renamed or dropped since: only an open one must stand on it.
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-2-out.md'), sample.replace('id: BUG-1', 'id: BUG-2').replace('status: open', 'status: fixed').replace('test: e2e/booking.spec.ts', 'test: e2e/renamed.spec.ts'));
  assert.deepEqual(cli(dir, 'bugs').json.bugs[1].problems, []);
});

test('openBugFailure: only an open bug\'s own test failing at its check is that bug; the run lists a trace for every other failure', () => {
  const t = (failedAt, file = 'qa/bugs/BUG-1.qa.ts', layer = 'bugs') => ({ layer, failedAt, file });
  const bug = (status) => [{ meta: { status, test: 'qa/bugs/BUG-1.qa.ts' } }];
  assert.equal(openBugFailure(t('check'), bug('open')), true);
  assert.equal(openBugFailure(t('check'), bug('fixed')), false, 'a fixed bug failing again is the bug back');
  assert.equal(openBugFailure(t('before-check'), bug('open')), false, 'failing before its check is a setup fault');
  assert.equal(openBugFailure(t('check', 'qa/bugs/BUG-2.qa.ts'), bug('open')), false, 'another file');
  assert.equal(openBugFailure(t('check', 'qa/bugs/BUG-1.qa.ts', 'regression'), bug('open')), false, 'not the bug run');
  assert.equal(openBugFailure(t('check'), []), false);
});
