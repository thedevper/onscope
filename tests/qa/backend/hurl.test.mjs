// plugins/qa/backend/scripts/lib/hurl.mjs: reading Hurl's JSON report, and what each result means for a bug.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addHistory, bugOutcome, count, fileResult, parseHistory, readReport, replayed, requestCount, testIds, trend } from '../../../plugins/qa/backend/scripts/lib/hurl.mjs';

// A Hurl report entry: index is 1-based, as Hurl 8.1.0 writes it.
const entry = (index, ok = true) => ({ index, line: index * 5, asserts: [{ line: index * 5 + 1, success: ok, ...(!ok && { message: `Assert status code\nactual value is <200> (request ${index})` }) }] });
const file = (filename, n, failAt) => ({ filename, success: !failAt, entries: Array.from({ length: failAt ?? n }, (_, i) => entry(i + 1, i + 1 !== failAt)) });

test('testIds: criteria, role cells and bug ids from the file name and the # qa: lines only', () => {
  const text = '# qa: BUG-4 AC2.2 bob cannot read it\n# not AC9.9 here\nGET {{base_url}}/x\nHTTP 200\n';
  assert.deepEqual(testIds('qa/api/bugs/BUG-4-other.hurl', text), ['BUG-4', 'AC2.2']);
  // A role cell comes from the # qa: line only: a role may hold a dash, so the name cannot say where it ends.
  assert.deepEqual(testIds('qa/api/P1.front-desk-refund.hurl', ''), []);
  assert.deepEqual(testIds('qa/api/P1.front-desk-refund.hurl', '# qa: P1/front-desk cannot refund'), ['P1/front-desk']);
  assert.deepEqual(testIds('qa/api/AC1.1-sign-in.hurl', '# qa: AC1.1 P2/admin'), ['AC1.1', 'P2/admin']);
  assert.deepEqual(testIds('qa/api/smoke.hurl', 'GET {{base_url}}/\n'), []);
});

test('requestCount: one per line that starts with a method and a URL', () => {
  assert.equal(requestCount('POST {{base_url}}/login\n{"a": 1}\nHTTP 200\n\n# GET in a comment\nGET {{base_url}}/x\nHTTP 404\n'), 2);
  assert.equal(requestCount('{"note": "GET"}\n'), 0);
});

test('fileResult: a failure at the last request is the check; earlier is the setup; none is a run fault', () => {
  assert.deepEqual(fileResult(file('a.hurl', 4), 4), { file: 'a.hurl', status: 'passed', failedAt: null, error: '' });
  const atCheck = fileResult(file('b.hurl', 4, 4), 4);
  assert.equal(atCheck.failedAt, 'check');
  assert.match(atCheck.error, /request 4/);
  assert.equal(fileResult(file('c.hurl', 4, 2), 4).failedAt, 'before');
  // Hurl could not run it: a parse error, no server. No failing assert at all.
  assert.equal(fileResult({ filename: 'd.hurl', success: false, entries: [] }, 4).failedAt, 'run');
  // A retried check is one entry per try, each with the same index: still the check.
  const retried = { filename: 'r.hurl', success: false, entries: [entry(1), entry(2, false), entry(2, false)] };
  assert.equal(fileResult(retried, 2).failedAt, 'check');
  // An unknown request count never reads as the check.
  assert.equal(fileResult(file('e.hurl', 1, 1), undefined).failedAt, 'before');
  // The error is cut to 8 lines.
  const long = { filename: 'f.hurl', success: false, entries: [{ index: 1, asserts: [{ success: false, message: Array(20).fill('x').join('\n') }] }] };
  assert.equal(fileResult(long, 1).error.split('\n').length, 8);
});

test('readReport: one result per report object, each with its own request count', () => {
  const counts = { 'a.hurl': 2, 'b.hurl': 3 };
  const got = readReport([file('a.hurl', 2), file('b.hurl', 3, 3)], (f) => counts[f]);
  assert.deepEqual(got.map((r) => [r.file, r.status, r.failedAt]), [['a.hurl', 'passed', null], ['b.hurl', 'failed', 'check']]);
  assert.deepEqual(readReport({ not: 'a list' }, () => 1), []);
});

test("bugOutcome: the report's status is the expected-to-fail mark", () => {
  const passed = { status: 'passed', failedAt: null };
  const atCheck = { status: 'failed', failedAt: 'check' };
  const before = { status: 'failed', failedAt: 'before' };
  const bug = (status) => ({ meta: { status } });
  assert.equal(bugOutcome(atCheck, bug('open')), 'known');
  assert.equal(bugOutcome(passed, bug('open')), 'resolved');
  assert.equal(bugOutcome(before, bug('open')), 'broken');
  assert.equal(bugOutcome({ status: 'failed', failedAt: 'run' }, bug('open')), 'broken');
  assert.equal(bugOutcome(passed, bug('fixed')), 'passed');
  assert.equal(bugOutcome(atCheck, bug('fixed')), 'regressed');
  assert.equal(bugOutcome(before, bug('fixed')), 'broken');
  assert.equal(bugOutcome({ status: 'failed', failedAt: 'run' }, bug('fixed')), 'broken');
  assert.equal(bugOutcome(atCheck, bug('wontfix')), 'not run');
  assert.equal(bugOutcome(undefined, bug('open')), 'not run');
});

test('count: failed holds failed checks, regressions and broken bug tests; a known bug is no failure', () => {
  const checks = [{ status: 'passed' }, { status: 'failed' }];
  const bugTests = ['known', 'resolved', 'regressed', 'broken', 'passed', 'not run'].map((outcome) => ({ outcome }));
  assert.deepEqual(count(checks, bugTests), { passed: 2, failed: 3, known: 1, resolved: 1, regressed: 1, broken: 1 });
  assert.deepEqual(count([], [{ outcome: 'known' }]), { passed: 0, failed: 0, known: 1, resolved: 0, regressed: 0, broken: 0 });
});

test('replayed: passed only when every test naming it passed and no open bug names it', () => {
  const checks = [{ ids: ['AC1.1'], status: 'passed' }, { ids: ['AC1.2'], status: 'passed' }, { ids: ['AC1.2', 'P1/user'], status: 'failed' }];
  const bugTests = [{ ids: ['BUG-1', 'AC2.1'], outcome: 'known' }, { ids: ['BUG-2', 'AC2.2'], outcome: 'passed' }];
  assert.deepEqual(replayed(['AC1.1', 'AC1.2', 'P1/user', 'AC2.1', 'AC2.2', 'AC3.1'], checks, bugTests), { passed: ['AC1.1'], failing: ['AC1.2', 'P1/user', 'AC2.1'], none: ['AC2.2', 'AC3.1'] });
});

test('history: a rerun on the same commit and PR replaces its line; the trend compares the last two', () => {
  const a = { sha: 'a'.repeat(40), pr: '7', passed: 3, failed: 1, known: 2, untested: 4 };
  const b = { sha: 'b'.repeat(40), pr: '7', passed: 4, failed: 0, known: 1, untested: 2 };
  let list = addHistory([], a);
  list = addHistory(list, { ...a, passed: 2 });
  assert.equal(list.length, 1);
  assert.equal(list[0].passed, 2);
  list = addHistory(list, b);
  assert.equal(trend(list.slice(0, 1)), '');
  assert.equal(trend(list), 'Pass rate 67% → 100%, known bugs 2 → 1, checks with no test 4 → 2 (against aaaaaaa).');
  assert.deepEqual(parseHistory(`${JSON.stringify(a)}\nnot json\n\n42\n`), [a]);
  assert.equal(addHistory(Array.from({ length: 120 }, (_, i) => ({ sha: String(i) })), b).length, 100);
});
