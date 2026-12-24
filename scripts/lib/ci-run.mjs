// #1323: a full green run of the suite on GitHub's CI, read for `done-check.mjs --ci` and again for `--tested`.
// What counts as one: a pull_request run of GATE.workflow for exactly this head, whose job "test" and every part 1..n
// ended in success and whose artifact tested-tree-<tree> names the head's own tree (a PR run tests the merge commit: its
// tree is the head's only when the head holds the base). A run by hand (workflow_dispatch) may be narrowed, so it never counts.
// What CI did not run is read, never listed by hand: each skip in the parts' logs, placed in its test file through the
// test names of that same tree, and each test that branches on macOS or Linux with no skip (CI drops its macOS lines
// without a word). A skip that has no place, or a log whose skips do not add up to its own totals, is a refusal.
// Not seen: product code that branches on the platform under a test that does not; that ran on CI's platform alone.
// Every function throws an Error whose message says why; a throw is never a pass.
import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { git } from './tested-trees.mjs';

export const GATE = { workflow: '.github/workflows/test.yml', job: 'test', command: 'npm test', runner: 'tests/lib/isolated.mjs' };
const exec = promisify(execFile);

async function gh(...args) {
  try {
    return (await exec('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 120_000 })).stdout;
  } catch (e) {
    throw new Error(`cannot read GitHub (gh ${args.slice(0, 2).join(' ')}: ${String(e.stderr || e.message).trim().split('\n')[0]})`);
  }
}
const api = async (path) => {
  const text = await gh('api', path);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`cannot read GitHub (gh api ${path}: no JSON)`);
  }
};

// The repo's GitHub name, when it has a GitHub origin and the gate's workflow and runner in this tree.
export function gateRepo(dir, tree) {
  // As written, then as git's url.<base>.insteadOf reads it: either may be the github.com one.
  const repo = [['config', '--get', 'remote.origin.url'], ['remote', 'get-url', 'origin']].map((args) => {
    try {
      return /github\.com[:/]+([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(git(dir, ...args))?.[1];
    } catch {
      return null; // no origin
    }
  }).find(Boolean);
  if (!repo) throw new Error('this repo has no GitHub origin, so no CI to read');
  for (const f of [GATE.workflow, GATE.runner]) if (!git(dir, 'ls-tree', '--name-only', tree, '--', f)) throw new Error(`no CI gate in this repo (no ${f})`);
  return repo;
}

// The newest PR run of this head that was not cancelled or skipped (closing a PR starts one that is), once it has ended.
// One `gh run watch` waits for it; limitS bounds the whole wait.
export async function endedRun(repo, head, { limitS, say, appearS = 180 }) {
  const until = Date.now() + limitS * 1000, appear = Math.min(until, Date.now() + appearS * 1000);
  let told = false;
  for (;;) {
    const { workflow_runs: all = [] } = await api(`repos/${repo}/actions/runs?head_sha=${head}&event=pull_request&per_page=100`);
    const mine = all.filter((r) => r.head_sha === head && r.path?.split('@')[0] === GATE.workflow).sort((a, b) => b.id - a.id);
    const run = mine.find((r) => !['cancelled', 'skipped'].includes(r.conclusion));
    if (run?.status === 'completed') return run.id;
    const left = (run ? until : appear) - Date.now();
    if (left <= 0) {
      if (run) throw new Error(`CI run ${run.id} had not ended after ${limitS} s`);
      throw new Error(mine.length ? `CI run ${mine[0].id} of this head was ${mine[0].conclusion}` : 'no CI run of a pull request for this head (no open PR, a conflict with the base, or a change the workflow skips)');
    }
    if (run) {
      if (!told) say(`waiting for CI run ${run.id}, at most ${Math.round(left / 60000)} min`);
      told = true;
      // Its exit is not read: the run is read again above, whether the watch ended, failed or ran out of time.
      await exec('gh', ['run', 'watch', String(run.id), '-R', repo, '-i', '30'], { timeout: left, maxBuffer: 256 * 1024 * 1024 }).catch(() => {});
    }
    await sleep(Math.max(0, Math.min(15_000, (run ? until : appear) - Date.now())));
  }
}

// A job's log as `gh run view --log` prints it, without the job, step and time columns, colours or carriage returns.
const plain = (text) => text.split('\n').map((l) => l.replace(/^[^\t]*\t[^\t]*\t\uFEFF?\S+Z ?/, '').replace(/\x1b\[[0-9;]*m|\r$/g, ''));
const RESULT = /^(\s*)([✔✖﹣]) (.*) \([\d.]+ms\)(?: # (.*))?$/;
// The tests a spec reporter's lines name: { name, nested, state, why }. The list of failures at the end repeats some.
export const results = (lines) => lines.flatMap((l) => {
  const m = RESULT.exec(l);
  return m ? [{ name: m[3], nested: m[1] !== '', state: { '✔': 'pass', '✖': 'fail', '﹣': 'skip' }[m[2]], why: m[4] ?? '' }] : [];
});
const sum = (lines, what) => lines.reduce((n, l) => n + Number(new RegExp(`^ℹ ${what} (\\d+)$`).exec(l)?.[1] ?? 0), 0);

// The failed tests of a job's log, name and line, or its last lines when it names none.
export function failures(lines) {
  const out = [];
  lines.forEach((l, i) => {
    const at = /^test at (.+:\d+:\d+)$/.exec(l);
    if (at) out.push(`${at[1]}  ${lines[i + 1]?.replace(/^\s*✖ /, '') ?? ''}`.trim());
    else if (/^\(fail\) /.test(l)) out.push(l);
  });
  if (out.length) return out;
  const end = lines.findIndex((l) => l.startsWith('##[error]'));
  return lines.slice(Math.max(0, end - 5), end + 1).filter((l) => l.trim());
}

// Run `id` as a full green run of `head` on `tree`: { run, attempt, parts, pass, skips }, else a throw. A red run's
// error carries `failed`, its failed tests.
export async function readRun(repo, id, { head, tree }) {
  const [run, { jobs = [], total_count: total }, { artifacts = [] }] = await Promise.all([
    api(`repos/${repo}/actions/runs/${id}`), api(`repos/${repo}/actions/runs/${id}/jobs?per_page=100`), api(`repos/${repo}/actions/runs/${id}/artifacts?per_page=100`)]);
  const no = (why) => {
    throw new Error(`CI run ${id} ${why}`);
  };
  if (run.path?.split('@')[0] !== GATE.workflow) no(`is not of ${GATE.workflow}`);
  if (run.event !== 'pull_request') no(`is a ${run.event} run, which may be narrowed to some files: only a pull request's run counts`);
  if (run.head_sha !== head) no(`ran on head ${String(run.head_sha).slice(0, 7)}, not ${head.slice(0, 7)}`);
  if (run.status !== 'completed') no(`has not ended (${run.status})`);
  const log = async (j) => plain(await gh('run', 'view', '-R', repo, '--job', String(j.id), '--log'));
  const red = jobs.filter((j) => j.conclusion === 'failure' && j.name !== GATE.job);
  if (red.length) {
    const failed = await Promise.all(red.map(async (j) => [`${j.name}:`, ...(await log(j).then(failures, (e) => [e.message])).map((l) => `  ${l}`)]));
    throw Object.assign(new Error(`CI run ${id} failed`), { failed: failed.flat() });
  }
  const parts = jobs.map((j) => ({ j, m: /^part (\d+)\/(\d+)$/.exec(j.name) })).filter((p) => p.m);
  const n = Number(parts[0]?.m[2]);
  const whole = parts.length === n && new Set(parts.map((p) => Number(p.m[1]))).size === n && parts.every((p) => Number(p.m[2]) === n && p.m[1] >= 1 && Number(p.m[1]) <= n);
  if (total !== jobs.length || !whole) no('does not show every part of the suite');
  const gate = jobs.filter((j) => j.name === GATE.job);
  if (gate.length !== 1) no(`has no gate job "${GATE.job}"`);
  const bad = jobs.find((j) => j.conclusion !== 'success');
  if (bad || run.conclusion !== 'success') no(`is no full pass: ${bad ? `"${bad.name}" ended ${bad.conclusion}` : `it ended ${run.conclusion}`}`);
  const trees = artifacts.map((a) => /^tested-tree-([0-9a-f]{40,64})$/.exec(a.name)?.[1]).filter(Boolean);
  if (!trees.length) no('names no tested tree');
  if (trees.some((t) => t !== tree)) no(`tested tree ${trees.find((t) => t !== tree).slice(0, 7)}, not the head's ${tree.slice(0, 7)}: the base has commits the head does not hold; rebase and push`);
  let pass = 0;
  const skips = (await Promise.all(parts.map(async ({ j }) => {
    const lines = await log(j);
    if (!lines.some((l) => /^ℹ tests \d+$|^Ran \d+ tests? across /.test(l))) no(`has a log of "${j.name}" with no test totals`);
    const mine = results(lines).filter((r) => r.state === 'skip');
    // The mod tests' own runner prints "N skip" for a skip and never which file: none is placed, so none may be there.
    if (mine.length !== sum(lines, 'skipped') || sum(lines, 'todo') || lines.some((l) => /^\s*[1-9]\d* (skip|todo)$/.test(l))) no(`has skipped tests in "${j.name}" that its log does not name`);
    pass += sum(lines, 'pass') + lines.reduce((k, l) => k + Number(/^\s*(\d+) pass$/.exec(l)?.[1] ?? 0), 0);
    return mine;
  }))).flat();
  return { run: run.id, attempt: run.run_attempt, parts: n, pass, skips };
}

const escaped = (s) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
const ESCAPES = { n: '\n', t: '\t', r: '\r' };
// The tests a test file declares, { at, top, name }: name is a regex, a template's ${…} standing for any text.
export function declared(source) {
  const out = [];
  for (const m of source.matchAll(/(^|[^\w'"`])((?:t\.)?(?:test|it)(?:\.\w+)?\(\s*)(['"`])/g)) {
    const quote = m[3];
    let i = m.index + m[0].length, name = '';
    for (; i < source.length && source[i] !== quote; i++) {
      if (source[i] === '\\') name += escaped(ESCAPES[source[++i]] ?? source[i]);
      else if (quote === '`' && source.startsWith('${', i)) {
        let depth = 1;
        for (i += 2; i < source.length && depth; i++) depth += { '{': 1, '}': -1 }[source[i]] ?? 0;
        i--; // on the hole's own }
        name += '[\\s\\S]*';
      } else name += escaped(source[i]);
    }
    const at = m.index + m[1].length;
    out.push({ at, top: at === 0 || source[at - 1] === '\n', name: new RegExp(`^${name}$`) });
  }
  return out;
}

const PLATFORM = /process\.platform\s*[!=]==?\s*['"](?:darwin|linux)['"]/g;
// What must run here, from the tree's own files: { whole: [file], named: [file], patterns: [regex source] }. A top-level
// test runs by its name; a file runs whole when the skip is a subtest (a name pattern would not reach it) or when the
// platform is read outside any test (a helper many of its tests may use).
export function neededHere(files, skips) {
  const whole = new Set(), named = new Set(), patterns = new Set();
  const tests = files.map(({ file, source }) => ({ file, source, names: declared(source) }));
  for (const s of skips) {
    const homes = tests.filter((t) => t.names.some((d) => d.name.test(s.name)));
    if (!homes.length) throw new Error(`CI skipped "${s.name}" and no test file of this tree declares it`);
    for (const { file } of homes) (s.nested ? whole : named).add(file);
    if (!s.nested) patterns.add(`^${escaped(s.name)}$`);
  }
  for (const { file, source, names } of tests) {
    for (const m of source.matchAll(PLATFORM)) {
      const d = names.filter((x) => x.top && x.at < m.index).at(-1);
      const end = d ? source.slice(d.at).search(/\n\}/) : -1; // a top-level test ends at the first line that starts with }
      if (d && end > 0 && m.index < d.at + end) {
        named.add(file);
        patterns.add(d.name.source);
      } else whole.add(file);
    }
  }
  for (const f of whole) named.delete(f);
  return { whole: [...whole].sort(), named: [...named].sort(), patterns: [...patterns].sort() };
}
// The test files of a tree, as committed.
export const testSources = (dir, tree) => git(dir, 'ls-tree', '-r', '--name-only', '-z', tree, '--', 'tests/').split('\0').filter((f) => /\.test\.[cm]?js$/.test(f))
  .map((file) => ({ file, source: git(dir, 'show', `${tree}:${file}`) }));

// The runner's arguments, one list per run. Named files take no heavy-check slot (tests/lib/isolated.mjs).
export const localRuns = ({ whole, named, patterns }) => [
  ...(named.length ? [[...patterns.map((p) => `--test-name-pattern=${p}`), ...named]] : []),
  ...(whole.length ? [whole] : []),
];

// Did the runs here show every test CI skipped, and every platform test? { ran, skipped: [name] }, else a throw.
export function shownHere(skips, { patterns }, text) {
  const seen = results(text.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/));
  const missing = [...skips.map((s) => `^${escaped(s.name)}$`), ...patterns].find((p) => !seen.some((r) => new RegExp(p).test(r.name)));
  if (missing) throw new Error(`a test CI skipped did not run here either (${missing})`);
  const skipped = [...new Set(skips.map((s) => s.name))].filter((name) => seen.filter((r) => r.name === name).every((r) => r.state === 'skip'));
  return { ran: new Set(skips.map((s) => s.name)).size - skipped.length, skipped };
}

// Is a --ci record true? Reads GitHub for its run, head and tree again, and compares what CI skipped with the files the
// record says ran here. Throws when not. That those files ran is the record's own word, as in every ledger line.
export async function verify(dir, rec) {
  const repo = gateRepo(dir, rec.tree);
  if (rec.ci.repo !== repo) throw new Error(`the record names a run of ${rec.ci.repo}, not of ${repo}`);
  const ci = await readRun(repo, rec.ci.run, rec);
  const need = neededHere(testSources(dir, rec.tree), ci.skips);
  const here = new Set(rec.ci.files);
  const left = [...need.whole, ...need.named].filter((f) => !here.has(f));
  if (left.length) throw new Error(`the record does not name ${left.join(', ')} as run here, which CI run ${ci.run} skipped in part`);
  return ci;
}
