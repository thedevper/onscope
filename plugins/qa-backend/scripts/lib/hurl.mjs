// What a Hurl run says, read from its JSON report (hurl --report-json <dir> writes <dir>/report.json: one object per
// file, { filename, success, entries: [{ index, line, asserts: [{ line, success, message }], calls }] }), and what
// that means for each check, bug and criterion. Pure functions: qa.mjs runs Hurl, these only read.

// The ids a test checks: the AC<n>.<m> criteria, P<n>/<role> role cells and BUG-<n> ids in its `# qa:` comment lines,
// and the AC and BUG ids in its file name (formats.md, "API tests"). A role cell is read from `# qa:` only: a role
// may hold a dash (front-desk), so a name such as P1.front-desk-refund cannot say where the role ends.
const ID = /\b(AC\d+\.\d+|P\d+\/[\w-]+|BUG-\d+)\b/g;
const NAME_ID = /\b(AC\d+\.\d+|BUG-\d+)\b/g;
export function testIds(file, text) {
  const tagged = text.split(/\r?\n/).filter((l) => /^\s*#\s*qa:/.test(l)).join(' ');
  const name = file.split(/[/\\]/).pop();
  return [...new Set([...[...name.matchAll(NAME_ID)], ...tagged.matchAll(ID)].map((m) => m[1]))];
}

// The requests in a Hurl file: each starts on a line with a method and a URL.
export const requestCount = (text) => (text.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT|QUERY)\s+\S/gm) ?? []).length;

// One file's result. Hurl stops a file at its first failing request, so failedAt is `check` when the request that
// failed is the file's last (the one that asserts the behaviour, formats.md: `requests` is the file's count),
// `before` when an earlier one did (its setup broke: a sign-in, a record it makes), `run` when Hurl could not run it
// (a parse error, no server: no failing assert at all).
export function fileResult(r, requests) {
  const entries = Array.isArray(r?.entries) ? r.entries : [];
  const failed = entries.filter((e) => (e.asserts ?? []).some((a) => a.success === false));
  const status = r?.success === true ? 'passed' : 'failed';
  // A request with [Options] retry is one entry per try, all with its index: every failing entry is the last request.
  const atLast = Number.isInteger(requests) && failed.every((e) => e.index === requests);
  const failedAt = status === 'passed' ? null : !failed.length ? 'run' : atLast ? 'check' : 'before';
  const error = failed.flatMap((e) => (e.asserts ?? []).filter((a) => a.success === false).map((a) => a.message ?? '')).join('\n').split('\n').slice(0, 8).join('\n');
  return { file: r?.filename, status, failedAt, error };
}

// The report's files; `requestsOf(file)` gives each file's request count.
export const readReport = (json, requestsOf) => (Array.isArray(json) ? json.map((r) => fileResult(r, requestsOf(r?.filename))) : []);

// A bug test asserts the right behaviour, so it fails while the bug is there. Its report's status says what that
// failure means (Hurl has no expected-to-fail mark):
//   open + fails at its check      -> known: the bug is still there, reported already
//   open + passes                  -> resolved: looks fixed; a judge or the developer confirms, then status: fixed
//   open + fails before its check  -> broken: the test's own setup broke; fix the test, it shows nothing now
//   fixed + passes                 -> passed
//   fixed + fails at its check     -> regressed: the bug came back, a failure
//   fixed + fails before its check -> broken: its setup broke, so it shows nothing about the bug
//   wontfix                        -> not run (its test is gone, or left out)
export function bugOutcome(result, bug) {
  const status = bug?.meta?.status;
  if (!result) return 'not run';
  if (status === 'wontfix') return 'not run';
  if (result.status === 'passed') return status === 'fixed' ? 'passed' : 'resolved';
  if (result.failedAt !== 'check') return 'broken';
  return status === 'fixed' ? 'regressed' : 'known';
}

// The run's summary. failed: the kept checks that failed plus the bugs that came back and the bug tests that broke,
// what the done-check reads ("failed 0"). An open bug still there is known, never a pass and never a new failure.
export function count(checks, bugTests) {
  const c = { passed: 0, failed: 0, known: 0, resolved: 0, regressed: 0, broken: 0 };
  for (const t of checks) c[t.status === 'passed' ? 'passed' : 'failed']++;
  for (const b of bugTests) {
    if (b.outcome === 'passed') c.passed++;
    else if (b.outcome in c) c[b.outcome]++;
  }
  c.failed += c.regressed + c.broken;
  return c;
}

// What the suite did of each criterion and role cell: passed (every test naming it passed), failing (one failed, or a
// known bug names it), none (no test names it).
export function replayed(checkIds, checks, bugTests) {
  const out = { passed: [], failing: [], none: [] };
  for (const id of checkIds) {
    const mine = checks.filter((t) => t.ids.includes(id));
    const bad = mine.some((t) => t.status !== 'passed') || bugTests.some((b) => b.ids.includes(id) && ['known', 'regressed', 'broken'].includes(b.outcome));
    out[bad ? 'failing' : mine.length ? 'passed' : 'none'].push(id);
  }
  return out;
}

// history.jsonl: one line per commit and PR (a rerun replaces its line), the last 100 kept.
export const parseHistory = (text) => text.split('\n').flatMap((l) => {
  try {
    const v = JSON.parse(l);
    return v && typeof v === 'object' ? [v] : [];
  } catch {
    return [];
  }
});
export function addHistory(list, entry) {
  const same = (e) => e.sha === entry.sha && String(e.pr ?? '') === String(entry.pr ?? '');
  return [...list.filter((e) => !same(e)), entry].slice(-100);
}
export function trend(list) {
  if (list.length < 2) return '';
  const [a, b] = list.slice(-2);
  const rate = (e) => (e.passed + e.failed ? Math.round((100 * e.passed) / (e.passed + e.failed)) : 0);
  return `Pass rate ${rate(a)}% → ${rate(b)}%, known bugs ${a.known} → ${b.known}, checks with no test ${a.untested} → ${b.untested} (against ${a.sha?.slice(0, 7) ?? 'the run before'}).`;
}
