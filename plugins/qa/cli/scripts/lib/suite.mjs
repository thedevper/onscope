// What a scenario run says, and what that means for each check, bug and criterion. qa.mjs runs the scenarios;
// these only read their results (usedSessions reads one folder, the rest are pure). bugOutcome, count, replayed and
// the history functions follow qa-backend's lib/hurl.mjs: a change to the outcome rules belongs in both.
import { existsSync, readdirSync } from 'node:fs';

// The marker a scenario prints on a line of its own just before its last assertion (formats.md, "CLI tests"). A
// failure after it is the behaviour the test checks; a failure before it is the test's own setup.
const MARK = 'QA-CHECK';

// Whether a stream printed the marker line, fed chunk by chunk (a line may be split across two chunks).
export function markWatch() {
  let tail = '';
  let seen = false;
  return {
    feed(d) {
      const lines = (tail + d).split(/\r?\n/);
      tail = lines.pop().slice(-64);
      seen ||= lines.some((l) => l.trim() === MARK);
    },
    get seen() {
      return seen || tail.trim() === MARK;
    },
  };
}

// The ids a test checks: the AC<n>.<m> criteria, P<n>/<role> role cells and BUG-<n> ids on its `qa:` comment lines
// (`# qa:` in a shell scenario, `// qa:` in a node one), and the AC and BUG ids in its file name. A role cell is read
// from the comment only: a role may hold a dash, so a file name cannot say where it ends.
const ID = /\b(AC\d+\.\d+|P\d+\/[\w-]+|BUG-\d+)\b/g;
const NAME_ID = /\b(AC\d+\.\d+|BUG-\d+)\b/g;
export function testIds(file, text) {
  const tagged = text.split(/\r?\n/).filter((l) => /^\s*(#|\/\/)\s*qa:/.test(l)).join(' ');
  const name = file.split(/[/\\]/).pop();
  return [...new Set([...[...name.matchAll(NAME_ID)], ...tagged.matchAll(ID)].map((m) => m[1]))];
}

// One scenario's result from its process: { code, signal, stdout, stderr, timedOut, spawnError, marked }; marked is
// markWatch's answer when the output was streamed, else read from stdout.
//   passed  exit 0
//   failed  check   it printed the marker, then failed (or hung past its time)
//           before  it failed before the marker: its setup broke, it shows nothing about the behaviour
//           run     it could not run at all (no interpreter, a spawn error)
// A scenario that exits 0 without the marker still passed, but `marked` says so: a bug test must print it.
export function scenarioResult(p) {
  const out = String(p.stdout ?? '');
  const marked = p.marked ?? out.split(/\r?\n/).some((l) => l.trim() === MARK);
  if (p.spawnError) return { status: 'failed', failedAt: 'run', marked, error: String(p.spawnError) };
  if (p.code === 0 && !p.timedOut) return { status: 'passed', failedAt: null, marked, error: '' };
  const why = p.timedOut ? 'timed out' : p.signal ? `killed by ${p.signal}` : `exit ${p.code}`;
  // stderr last: it is where a failure says why, and a long stdout must not push it out.
  const tail = `${out}\n${p.stderr ?? ''}`.split(/\r?\n/).filter((l) => l.trim() && l.trim() !== MARK).slice(-6).join('\n');
  return { status: 'failed', failedAt: marked ? 'check' : 'before', marked, error: `${why}${tail ? `\n${tail}` : ''}` };
}

// A bug test asserts the right behaviour, so it fails while the bug is there. Its report's status says what that
// failure means (no runner here has an expected-to-fail mark that survives a fix):
//   open + fails at its check      -> known: still there, reported already
//   open + passes                  -> resolved: looks fixed; the developer confirms, then status: fixed
//   open + fails before its check  -> broken: the test's own setup broke; fix the test
//   fixed + passes                 -> passed
//   fixed + fails at its check     -> regressed: the bug came back, a failure
//   fixed + fails before its check -> broken: its setup broke (not signed in, the session cap, a timeout), so it shows
//                                     nothing about the bug (#778)
// A wontfix report's test is not run (qa.mjs leaves it out).
export function bugOutcome(result, bug) {
  if (result.status === 'passed') return bug.meta.status === 'fixed' ? 'passed' : 'resolved';
  if (result.failedAt !== 'check') return 'broken';
  return bug.meta.status === 'fixed' ? 'regressed' : 'known';
}

// The run's summary. failed: kept checks that failed, bugs that came back and bug tests that broke, what the
// done-check reads ("failed 0"). An open bug still there is known, never a pass and never a new failure.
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

// What the suite did of each criterion and role cell: passed, failing (a test failed, or a known bug names it), none.
export function replayed(checkIds, checks, bugTests) {
  const out = { passed: [], failing: [], none: [] };
  for (const id of checkIds) {
    const mine = checks.filter((t) => t.ids.includes(id));
    const bad = mine.some((t) => t.status !== 'passed') || bugTests.some((b) => b.ids.includes(id) && ['known', 'regressed', 'broken'].includes(b.outcome));
    out[bad ? 'failing' : mine.length ? 'passed' : 'none'].push(id);
  }
  return out;
}

// How many headless sessions the claude shim let start: one file each in its sessions folder, claimed atomically. qa.mjs
// reports the cost with it.
export const usedSessions = (dir) => (dir && existsSync(dir) ? readdirSync(dir).length : 0);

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
  return `Pass rate ${rate(a)}% → ${rate(b)}%, known bugs ${a.known} → ${b.known}, checks with no test ${a.untested} → ${b.untested}, headless sessions ${a.sessions ?? 0} → ${b.sessions ?? 0} (against ${a.sha?.slice(0, 7) ?? 'the run before'}).`;
}
