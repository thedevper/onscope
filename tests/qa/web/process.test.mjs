// qa-web's test-process parts without a browser: the role x action matrix, vague criteria, the trend across runs and
// the optional layers (performance, security) that run only when their tool or target is there.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseRequirements } from '../../../plugins/qa/web/scripts/lib/formats.mjs';
import { addHistory, compose, historyEntry, parseHistory, replayed, trend, untested } from '../../../plugins/qa/web/scripts/lib/report.mjs';
import { optionalLayers } from '../../../plugins/qa/web/scripts/lib/target.mjs';
import { tempDir } from '../../helpers.mjs';

const REQ = (body) => `---\nqa-web: 1\n---\n## R1 Pay\n- AC1.1 A patient pays a booking.\n${body}`;
const ROLES = [
  '## Roles',
  'Who may do what; QA tests every cell, allowed and refused.',
  '',
  '| Action | admin | staff | patient |',
  '|---|:---:|---|---|',
  '| P1 refund a payment (AC1.1) | yes | no | no |',
  '| P2 see every booking | yes | yes | no |',
].join('\n');

test('matrix: a ## Roles table gives one cell per role and action, allowed and refused, each with its own id', () => {
  const { data, problems } = parseRequirements(REQ(ROLES));
  assert.deepEqual(problems, []);
  assert.deepEqual(data.matrix.roles, ['admin', 'staff', 'patient']);
  assert.deepEqual(data.matrix.actions.map((a) => [a.id, a.text]), [['P1', 'refund a payment (AC1.1)'], ['P2', 'see every booking']]);
  assert.deepEqual(data.matrix.cells.map((c) => [c.id, c.allowed, c.text]), [
    ['P1/admin', true, 'admin can refund a payment (AC1.1)'],
    ['P1/staff', false, 'staff cannot refund a payment (AC1.1)'],
    ['P1/patient', false, 'patient cannot refund a payment (AC1.1)'],
    ['P2/admin', true, 'admin can see every booking'],
    ['P2/staff', true, 'staff can see every booking'],
    ['P2/patient', false, 'patient cannot see every booking'],
  ]);
  // The acceptance criteria are untouched by the table; a file without one has an empty matrix.
  assert.deepEqual(data.criteria.map((c) => c.id), ['AC1.1']);
  assert.deepEqual(parseRequirements(REQ('')).data.matrix, { roles: [], actions: [], cells: [] });
  // A requirement after the table is still a requirement, and its table is no part of the matrix.
  const after = parseRequirements(REQ(`${ROLES}\n\n## R2 Refund\n- AC2.1 A refund is shown.\n| P9 not a role row | yes | no | no |\n`));
  assert.deepEqual(after.problems, []);
  assert.deepEqual(after.data.criteria.map((c) => c.id), ['AC1.1', 'AC2.1']);
  assert.deepEqual(after.data.matrix.actions.map((a) => a.id), ['P1', 'P2']);
  // A criterion written under ## Roles is still read, under the requirement before it; only table lines are the matrix.
  const inside = parseRequirements(REQ(`${ROLES}\n- AC1.2 A refund over the paid amount is refused.\n`));
  assert.deepEqual(inside.problems, []);
  assert.deepEqual(inside.data.criteria.map((c) => c.id), ['AC1.1', 'AC1.2']);
  // A second ## Roles is refused, never read as rows of the first table.
  const twice = parseRequirements(REQ(`${ROLES}\n\n## Roles\n| Action | nurse |\n|---|---|\n| P3 x | no |\n`));
  assert.deepEqual(twice.problems.filter((p) => /Roles/.test(p)), ['## Roles is used twice: one table holds every role and action']);
});

test('matrix: cells are tracked like criteria: a test names P1/staff, replayed and untested see it', () => {
  const { cells } = parseRequirements(REQ(ROLES)).data.matrix;
  const tests = [
    { layer: 'regression', title: 'P1/staff refund is refused', status: 'passed' },
    { layer: 'regression', title: 'P1/admin refunds', status: 'failed' },
    { layer: 'regression', title: 'P1/patientx refunds', status: 'passed' },
  ];
  const r = replayed(cells, tests);
  assert.deepEqual([r.passed, r.failing], [['P1/staff'], ['P1/admin']]);
  assert.deepEqual(untested(cells, tests).map((c) => c.id), ['P1/patient', 'P2/admin', 'P2/staff', 'P2/patient']);
  // A role may hold a dash, so a test for staff-lead is no test of staff.
  const two = parseRequirements(REQ('## Roles\n| Action | staff | staff-lead |\n|---|---|---|\n| P1 refund | no | yes |')).data.matrix.cells;
  assert.deepEqual(untested(two, [{ layer: 'regression', title: 'P1/staff-lead refunds', status: 'passed' }]).map((c) => c.id), ['P1/staff']);
  // A role the parser flags still becomes a cell, and an id with regex characters never crashes the report.
  assert.deepEqual(untested([{ id: 'P1/c++' }, { id: 'P2/a(b' }], [{ layer: 'regression', title: 'P1/c++ refunds', status: 'passed' }]).map((c) => c.id), ['P2/a(b']);
});

test('matrix problems are plain sentences: no table, no id, a duplicate id, a cell not yes or no, a short row, a bad role', () => {
  const p = (t) => parseRequirements(REQ(`## Roles\n${t}`)).problems.join('\n');
  assert.match(p('Admins do everything.'), /## Roles has no table/);
  assert.match(p('| Action | admin |\n|---|---|\n| refund | yes |'), /row "refund" must start with an action id, such as "P1 refund a payment"/);
  assert.match(p('| Action | admin |\n|---|---|\n| P1 a | yes |\n| P1 b | no |'), /P1 is used twice/);
  assert.match(p('| Action | admin |\n|---|---|\n| P1 a | maybe |'), /P1\/admin must be yes or no, found "maybe"/);
  assert.match(p('| Action | admin | staff |\n|---|---|---|\n| P1 a | yes |'), /P1 has 1 cell for 2 roles/);
  assert.match(p('| Action | front desk |\n|---|---|\n| P1 a | yes |'), /role "front desk" must be one word/);
  assert.match(p('| Action |\n|---|\n| P1 a |'), /no roles/);
  assert.match(p('| Action | staff | staff |\n|---|---|---|\n| P1 a | yes | no |'), /role "staff" is used twice/);
});

test('vague criteria: a criterion with words no test can check is listed, with the words; a file with them still reads clean', () => {
  const text = '---\nqa-web: 1\n---\n## R1 x\n- AC1.1 The booking page loads fast and is user-friendly.\n- AC1.2 A booking with no phone is refused.\n- AC1.3 Errors are handled properly.';
  const { data, problems } = parseRequirements(text);
  assert.deepEqual(problems, []);
  assert.deepEqual(data.vague, [{ id: 'AC1.1', words: ['fast', 'user-friendly'] }, { id: 'AC1.3', words: ['properly'] }]);
  assert.deepEqual(parseRequirements(REQ('')).data.vague, []);
  // A word inside another is not vague: "breakfast" is not "fast".
  assert.deepEqual(parseRequirements('---\nqa-web: 1\n---\n## R1 x\n- AC1.1 The breakfast menu lists 3 items.').data.vague, []);
});

const t = (title, status, layer = 'regression') => ({ title, status, layer });

test('history entry: pass rate over the suite and UI checks (bug tests fail by design, baselines and skips are not run), flaky titles, untested ids', () => {
  const tests = [t('AC1.1 a', 'passed'), t('AC1.2 b', 'failed'), t('AC1.3 c', 'flaky'), t('screenshot /', 'baseline', 'screenshot'), t('layout /', 'skipped', 'layout'), t('BUG-1 AC1.2', 'failed', 'bugs'), t('accessibility /', 'passed', 'accessibility')];
  const e = historyEntry({ date: '2026-11-17', sha: 'a'.repeat(40), pr: '9', kind: 'local' }, tests, [{ id: 'AC1.1' }, { id: 'AC2.1' }, { id: 'P1/staff' }]);
  assert.deepEqual(e, { date: '2026-11-17', sha: 'a'.repeat(40), pr: '9', url: null, passed: 2, ran: 4, flaky: ['AC1.3 c'], untested: ['AC2.1', 'P1/staff'] });
});

test('trend: this run against the last one of another commit or PR; a rerun of the same commit replaces its line', () => {
  const e = (sha, passed, ran, flaky = [], untested = []) => ({ date: '2026-11-1' + sha, sha: sha.repeat(40), pr: '9', passed, ran, flaky, untested });
  assert.equal(trend([]), '');
  assert.match(trend([e('1', 9, 10)]), /First run with a history: the next run compares against this one\./);
  const lines = trend([e('1', 8, 10, ['AC1.3 c'], ['AC2.1', 'AC3.1']), e('2', 9, 10, ['AC1.3 c', 'AC1.4 d'], ['AC2.1'])]);
  assert.match(lines, /\| Pass rate \| 90% \(9 of 10\) \| 80% \(8 of 10\) \| \+10 points \|/);
  assert.match(lines, /\| Flaky tests \| 2 \| 1 \| \+1 \|/);
  assert.match(lines, /\| Criteria and role cells with no test \| 1 \| 2 \| -1 \|/);
  assert.match(lines, /last run: 2026-11-11 at 1111111/);
  assert.match(lines, /Flaky again: AC1\.3 c\. Newly flaky: AC1\.4 d\./);
  assert.match(lines, /Newly tested: AC3\.1\./);
  // The rerun after exploring has the same commit and PR: it replaces the first run's line, never compares with it.
  const h = addHistory([e('1', 8, 10), e('2', 9, 10)], e('2', 10, 10));
  assert.deepEqual(h.map((x) => [x.sha[0], x.passed]), [['1', 8], ['2', 10]]);
  assert.equal(addHistory(h, { ...e('2', 10, 10), pr: '10' }).length, 3, 'another PR on the same commit is a run of its own');
  assert.equal(addHistory(Array.from({ length: 100 }, (_, i) => e(String(i % 10), 1, 1)), e('x', 1, 1)).length, 100, 'kept to the last 100 runs');
  // A preview deploy has no commit: its rerun is known by its address; another address is another run.
  const pv = (url, passed) => ({ date: '2026-11-17', sha: null, pr: '9', url, passed, ran: 10, flaky: [], untested: [] });
  assert.deepEqual(addHistory([pv('https://pr-9.example.dev', 8)], pv('https://pr-9.example.dev', 10)).map((x) => x.passed), [10]);
  assert.equal(addHistory([pv('https://pr-9.example.dev', 8)], pv('https://pr-9b.example.dev', 10)).length, 2);
  assert.equal(addHistory([pv(null, 8)], pv(null, 10)).length, 2, 'nothing to know a run by: never merged');
  // A criterion struck from the requirements since the last run is not newly tested.
  const struck = trend([e('1', 8, 10, [], ['AC2.1', 'AC3.1']), e('2', 9, 10, [], [])], [{ id: 'AC3.1' }]);
  assert.match(struck, /Newly tested: AC3\.1\./);
  assert.doesNotMatch(struck, /AC2\.1/);
});

test('history file: a line that does not read, or is not a run, is left out', () => {
  const ok = { date: '2026-11-17', sha: null, pr: null, passed: 1, ran: 1, flaky: [], untested: [] };
  assert.deepEqual(parseHistory(['{}', 'not json', JSON.stringify({ ...ok, flaky: 'x' }), '', JSON.stringify(ok), '[1]'].join('\n')), [ok]);
  assert.equal(trend(parseHistory('{}\n{"ran":1}\n')), '', 'no run read: no trend, no crash');
});

test('compose: the trend and proposed criteria show in the comment; optional layers that did not run say why', () => {
  const run = { kind: 'local', layers: { performance: { on: false, why: 'lighthouse is not installed in this repo' }, security: { on: true } } };
  const body = compose({ run, tests: [t('security /', 'passed', 'security')], criteria: [], bugs: [], root: '/repo', history: [{ date: '2026-11-17', sha: 'a'.repeat(40), passed: 1, ran: 1, flaky: [], untested: [] }], proposed: '- AC1.4 (new) A refund over the paid amount is refused.' }).body;
  assert.match(body, /\| Performance \(Lighthouse\) \| not run: lighthouse is not installed in this repo \|/);
  assert.match(body, /\| Basic security \(headers, cookies\) \| 1 pass \|/);
  assert.match(body, /### Trend/);
  assert.match(body, /### Proposed acceptance criteria\n\nQA met behaviour[^\n]*\n\n- AC1\.4 \(new\) A refund over the paid amount is refused\./);
  // An older run.json has no layers: their rows stay out.
  assert.doesNotMatch(compose({ run: { kind: 'local' }, tests: [], criteria: [], bugs: [], root: '/repo' }).body, /Performance|security|### Trend|Proposed/);
});

test('optional layers: performance only when the repo has lighthouse, security only against an https deploy; never installed', () => {
  const dir = tempDir('onscope-qa-web-layers-');
  const off = optionalLayers(dir, 'http://localhost:3000');
  assert.equal(off.performance.on, false);
  assert.match(off.performance.why, /lighthouse is not installed in this repo; qa-web never installs it: ask the user before `npm i -D lighthouse`/);
  assert.equal(off.security.on, false);
  assert.match(off.security.why, /the site under test is not served over https/);
  mkdirSync(join(dir, 'node_modules', 'lighthouse'), { recursive: true });
  writeFileSync(join(dir, 'node_modules', 'lighthouse', 'package.json'), JSON.stringify({ name: 'lighthouse', version: '12.0.0' }));
  const on = optionalLayers(dir, 'https://pr-9.example.dev');
  assert.deepEqual([on.performance.on, on.security.on], [true, true]);
  assert.equal(optionalLayers(dir, null).security.on, false, 'no address known: no security layer');
  // A run that only rewrites baselines (--accept-ui, --rebaseline) runs neither.
  const rewrite = optionalLayers(dir, 'https://pr-9.example.dev', { rewrite: true });
  assert.deepEqual([rewrite.performance.on, rewrite.security.on], [false, false]);
  assert.match(rewrite.performance.why, /only rewrote screenshot baselines/);
});

// #557: hide: picks its selectors per page as mask: does; hidden() writes them into one stylesheet for stylePath.
test('UI spec hide: a selector for every page or one page, one visibility:hidden rule each with its children; none means no stylePath', () => {
  const src = readFileSync(new URL('../../../plugins/qa/web/templates/qa-web-ui.spec.mjs', import.meta.url), 'utf8');
  const from = src.indexOf('const forPage');
  const body = src.slice(from, src.indexOf('\n}\n', src.indexOf('function hidden', from)) + 3).replace(/^const masks.*$/m, '');
  const written = {};
  const make = (hide) => new Function('qa', 'writeFileSync', `${body}; return { forPage, hidden };`)({ hide }, (f, t) => { written[f] = t; });
  const hide = ['.ad', '/app .now-line, .clock', '/book .x'];
  const { forPage, hidden } = make(hide);
  assert.deepEqual(forPage(hide, '/app'), ['.ad', '.now-line, .clock']);
  assert.deepEqual(forPage(undefined, '/app'), []);
  const info = { outputPath: (n) => `/out/${n}` };
  assert.deepEqual(hidden('/app', info), { stylePath: '/out/qa-web-hide.css' });
  // One forgiving :is() rule per entry, children included: a selector the browser cannot read drops alone.
  assert.equal(written['/out/qa-web-hide.css'], ':is(.ad), :is(.ad) * { visibility: hidden !important; }\n:is(.now-line, .clock), :is(.now-line, .clock) * { visibility: hidden !important; }\n');
  assert.deepEqual(make(['/book .x']).hidden('/app', info), {}, 'no stylesheet for a page with nothing to hide');
});

// The UI spec runs only inside Playwright; its plain helpers (security look, site errors, Lighthouse's middle run) are
// taken from the template and run here.
function templateSecurity() {
  const src = readFileSync(new URL('../../../plugins/qa/web/templates/qa-web-ui.spec.mjs', import.meta.url), 'utf8');
  const from = src.indexOf('const sessionLike');
  const body = src.slice(from, src.indexOf('// The selectors of a mask', from));
  return new Function(`${body}; return { sessionLike, securityFindings, siteErrors, middleRun };`)();
}

test('UI spec security look: headers, HSTS on https only, session cookies by name, never a CSRF token or a word holding sid', async () => {
  const { sessionLike, securityFindings } = templateSecurity();
  for (const n of ['sessionid', 'connect.sid', 'PHPSESSID', 'auth_token', 'access-token', 'next-auth.session-token', 'jwt', 'sid']) assert.ok(sessionLike(n), n);
  for (const n of ['csrftoken', 'XSRF-TOKEN', 'sidebar_state', 'author', 'theme', 'consider']) assert.ok(!sessionLike(n), n);
  const look = (url, headers, cookies) => securityFindings({ url: () => url, context: () => ({ cookies: async () => cookies }) }, { allHeaders: async () => headers });
  const good = { 'x-content-type-options': 'nosniff', 'content-security-policy': "frame-ancestors 'none'", 'strict-transport-security': 'max-age=1' };
  assert.deepEqual(await look('https://a.dev/', good, [{ name: 'sessionid', httpOnly: true, secure: true, sameSite: 'Lax' }, { name: 'csrftoken', httpOnly: false, secure: true, sameSite: 'Lax' }]), []);
  assert.deepEqual(await look('https://a.dev/', {}, [{ name: 'auth_token', httpOnly: false, secure: false, sameSite: 'None' }]), [
    'no "X-Content-Type-Options: nosniff" header',
    'no X-Frame-Options or CSP frame-ancestors: any site can frame this page',
    'no Strict-Transport-Security header',
    'cookie auth_token looks like a session and page scripts can read it (no HttpOnly)',
    'cookie auth_token looks like a session and is not Secure',
    'cookie auth_token is SameSite=None without Secure',
  ]);
  // Over http, HSTS and Secure are not asked for.
  assert.deepEqual(await look('http://a.dev/', { ...good, 'strict-transport-security': undefined }, [{ name: 'sessionid', httpOnly: true, secure: false, sameSite: 'Lax' }]), []);
});

test('UI spec errors: an error from the site or with no URL counts; one naming only other hosts is left out, a CDN too', () => {
  const { siteErrors } = templateSecurity();
  const err = (name, stack) => ({ name, stack });
  const errors = [
    err('own', 'TypeError: x\n    at render (https://a.dev/_next/app.js:1:2)'),
    err('widget', 'Error: y\n    at send (https://chat.example/w.js:3:4)'),
    err('mixed', 'Error: z\n    at cb (https://chat.example/w.js:3:4)\n    at main (https://a.dev/app.js:9:9)'),
    err('bare', 'Script error.'),
    err('cdn', 'Error: c\n    at f (https://cdn.a-dev.net/app.js:1:1)'),
  ];
  assert.deepEqual(siteErrors(errors, 'https://a.dev').map((e) => e.name), ['own', 'mixed', 'bare']);
  assert.deepEqual(siteErrors(['thrown string'], 'https://a.dev'), ['thrown string']);
});

test('UI spec Lighthouse: the middle score of three runs, the lower of two when one fails, the last error when all fail', async () => {
  const { middleRun } = templateSecurity();
  const lhr = (score) => ({ categories: { performance: { score } } });
  const runner = (outcomes) => { let i = 0; return async () => { const o = outcomes[i++]; if (o instanceof Error) throw o; return lhr(o); }; };
  const three = await middleRun(runner([0.9, 0.1, 0.5]));
  assert.equal(three.lhr.categories.performance.score, 0.5);
  assert.deepEqual(three.runs.map((r) => r.categories.performance.score), [0.9, 0.1, 0.5]);
  const two = await middleRun(runner([new Error('slow start'), 0.8, 0.3]));
  assert.equal(two.runs.length, 2);
  assert.equal(two.lhr.categories.performance.score, 0.3);
  const one = await middleRun(runner([new Error('a'), 0.7, new Error('b')]));
  assert.equal(one.lhr.categories.performance.score, 0.7);
  await assert.rejects(middleRun(runner([new Error('a'), new Error('b'), new Error('last')])), /last/);
});
