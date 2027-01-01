// The morning report (skills/master/scripts/morning-report.mjs): each source's rows, and a failed read shown as FAIL, never "none".
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { deniedOnTimeout, github, leftBehind, main, prState, queuedQuiet, readable, redRuns, render, settledRows, stalls, workerRows } from '../skills/master/scripts/morning-report.mjs';
import { git, gitDeadline, judge, worktreeList } from '../skills/master/scripts/lib/worktrees.mjs';
import { ROOT, tempDir } from './helpers.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { which } from '../scripts/lib/tools.mjs';

const NOW = Date.parse('2026-12-06T00:30:00Z');
const SINCE = Date.parse('2026-12-05T00:30:00Z');
const lines = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
const report = (from, at) => ({ id: `m-${from}-${at}`, at, from, text: 'done' }); // an inbox message as inbox.mjs writes it

// A registered repo the report can read: main reads each with git before the rest (#1013).
function gitRepo() {
  const dir = tempDir();
  execFileSync('git', ['-C', dir, 'init', '-q'], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  return dir;
}

function data({ threads = {}, events = [], reports = [] } = {}) {
  const D = tempDir();
  mkdirSync(join(D, 'domains', 'onscope', 'threads'), { recursive: true });
  mkdirSync(join(D, 'inbox'), { recursive: true });
  for (const [name, fm] of Object.entries(threads)) writeFileSync(join(D, 'domains', 'onscope', 'threads', `${name}.md`), `---\nid: thread:${name}\n${Object.entries(fm).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n# ${name}\n`);
  writeFileSync(join(D, 'pane-events.jsonl'), lines(events));
  writeFileSync(join(D, 'inbox', '.master.jsonl'), lines(reports));
  return D;
}

test('a stall drawn by the pane stays until it is undrawn, the worker reports after it, or the pane starts again', () => {
  const drawn = (name, at) => ({ at, kind: 'item.drawn', id: `stall-${name}`, item: 'stalled' });
  const events = [drawn('a', '2026-12-05T10:00:00Z'), drawn('b', '2026-12-05T10:00:00Z'), drawn('c', '2026-12-05T10:00:00Z'), { at: '2026-12-05T10:05:00Z', kind: 'item.undrawn', id: 'stall-c' }];
  const reports = [report('a', '2026-12-05T09:00:00Z'), report('b', '2026-12-05T11:00:00Z')];
  assert.deepEqual([...stalls(events, reports).keys()], ['a']);
  assert.deepEqual([...stalls([...events, { at: '2026-12-05T12:00:00Z', kind: 'pane.open' }], []).keys()], []);
  assert.deepEqual([...stalls([...events, { at: '2026-12-05T12:00:00Z', kind: 'poll.start' }, drawn('d', '2026-12-05T12:01:00Z')], []).keys()], ['d']);
});

test("a worker of a recorded session that reported in that session's box is not listed as stalled", () => {
  const owner = '7a1b2c3d-0000-4000-8000-0000000a0001';
  const drawn = (name) => ({ at: '2026-12-05T23:00:00Z', kind: 'item.drawn', id: `stall-${name}` });
  const D = data({ threads: Object.fromEntries(['told', 'silent'].map((n) => [n, { status: 'in-progress', updated: '2026-12-06T00:20', waiting_on_owner: 'null' }])), events: [drawn('told'), drawn('silent')] });
  mkdirSync(join(D, 'masters'));
  writeFileSync(join(D, 'masters', `${owner}.json`), JSON.stringify({ sessionId: owner, session: true }));
  writeFileSync(join(D, 'inbox', `master.${owner}.jsonl`), lines([report('told', '2026-12-05T23:30:00Z')]));
  const reg = ['told', 'silent'].map((name) => ({ name, kind: 'bg', session: `s-${name}`, thread: `thread:${name}`, master: owner }));
  const { rows } = workerRows(D, { reg, agents: reg.map((w) => ({ sessionId: w.session, name: w.name, kind: 'background', status: 'busy' })), now: NOW, prOf: () => '' });
  assert.deepEqual(rows, ['silent: ค้าง (pane เห็นล่าสุด 23:00 UTC)']);
});

test('workers: approvals and questions counted apart, stalled, blocked, done but not ended, idle; a busy, fresh or reported one is not listed', () => {
  const ws = ['ask', 'stuck', 'over', 'idle', 'busy', 'fresh', 'blocked', 'nodate', 'came-back', 'lost'].map((name) => ({ name, kind: 'bg', session: `s-${name}` }));
  ws.push({ name: 'fix-login', kind: 'bg', session: 's-fix', thread: 'thread:login-bug' }); // a thread named apart from its worker
  const t = (status, updated = '2026-12-05T10:00', waiting = 'null') => ({ status, updated, waiting_on_owner: waiting });
  const D = data({
    threads: {
      ask: t('waiting', undefined, '[อนุมัติ] push? [yes | no] ;; [รีวิว] name? [a (แนะนำ) | b] ;; [รีวิว] x? [a | b]'),
      stuck: t('in-progress', '2026-12-06T00:20'),
      over: t('done'),
      idle: t('in-progress'),
      busy: t('in-progress'),
      fresh: t('in-progress', '2026-12-06T00:00'),
      blocked: t('in-progress'),
      nodate: t('in-progress', ''),
      'came-back': t('in-progress', '2026-12-06T00:20'),
      'login-bug': t('waiting', undefined, '[อนุมัติ] deploy? [yes | no]'),
      'fix-login': t('done'), // a thread of the worker's name that is not its thread
    },
    events: [{ at: '2026-12-05T23:00:00Z', kind: 'item.drawn', id: 'stall-stuck' }, { at: '2026-12-05T23:00:00Z', kind: 'item.drawn', id: 'stall-came-back' }],
    reports: [report('came-back', '2026-12-05T23:30:00Z')],
  });
  // A file of that name in a domain read first, whose id is another thread's: passed over.
  mkdirSync(join(D, 'domains', 'aaa', 'threads'), { recursive: true });
  writeFileSync(join(D, 'domains', 'aaa', 'threads', 'login-bug.md'), '---\nid: thread:other\nstatus: done\n---\n');
  // Shapes seen in claude agents --json on 2026-12-05: interactive {status}, background {state} with or without status;
  // readLive lists a background session's own file first (kind bg, no state).
  const agents = [
    { sessionId: 's-blocked', kind: 'bg', status: 'busy' },
    { sessionId: 's-idle', kind: 'background', status: 'idle', state: 'done' },
    { sessionId: 's-busy', kind: 'background', state: 'working' },
    { sessionId: 's-fresh', kind: 'background', status: 'idle' },
    { sessionId: 's-blocked', kind: 'background', status: 'waiting', state: 'blocked' },
    { sessionId: 's-nodate', kind: 'background', status: 'idle' },
  ];
  const r = workerRows(D, { reg: ws, agents, now: Date.parse('2026-12-06T00:30') });
  assert.deepEqual(r.rows, ['ask: รออนุมัติ 1, รอคำตอบ 2', 'stuck: ค้าง (pane เห็นล่าสุด 23:00 UTC)', 'over: เสร็จแล้ว ยังไม่ปิด worker', 'idle: ว่าง (thread ไม่ขยับ 15 ชม.)', 'blocked: รอการอนุญาต (session blocked)', 'lost: FAIL: อ่าน thread ไม่ได้', 'fix-login: รออนุมัติ 1']);
  assert.deepEqual(r.notes, []);
});

test('workers: a session list that failed says idle was not judged, and lists no one as idle', () => {
  const D = data({ threads: { idle: { status: 'in-progress', updated: '2026-12-05T01:00' } } });
  const r = workerRows(D, { reg: [{ name: 'idle', session: 's' }], agents: { error: 'claude agents --json could not be read (not signed in)' }, now: NOW });
  assert.deepEqual(r.rows, []);
  assert.deepEqual(r.notes, ['idle not judged (claude agents --json could not be read (not signed in))']);
  assert.match(render({ ...empty(), workers: r }, { since: SINCE, now: NOW }), /FAIL: idle not judged/);
});

test('denied on timeout: only those since the mark; no ledger is none, an unreadable one is FAIL', () => {
  const D = data();
  writeFileSync(join(D, 'missed.jsonl'), lines([{ at: '2026-12-04T00:00:00Z', worker: 'old', id: '1', what: 'Bash: x', why: 'no answer within 600 s' }, { at: '2026-12-05T20:00:00Z', worker: 'w', id: '2', what: 'Bash: git push', why: 'no answer within 600 s' }]) + 'not json\n');
  // #1122: a torn line is counted, as pane-events.jsonl's are, never dropped without a word.
  assert.deepEqual(deniedOnTimeout(D, SINCE), { rows: ['w: Bash: git push (no answer within 600 s)'], notes: ['missed.jsonl: 1 line could not be read and was skipped'] });
  assert.match(render({ ...empty(), denied: deniedOnTimeout(D, SINCE) }, { since: SINCE, now: NOW }), /- FAIL: missed\.jsonl: 1 line could not be read/);
  writeFileSync(join(D, 'missed.jsonl'), lines([{ at: '2026-12-05T20:00:00Z', worker: 'w', id: '2', what: 'Bash: git push', why: 'no answer within 600 s' }]));
  assert.deepEqual(deniedOnTimeout(D, SINCE), { rows: ['w: Bash: git push (no answer within 600 s)'] });
  assert.deepEqual(deniedOnTimeout(data(), SINCE), { rows: [] });
  chmodSync(join(D, 'missed.jsonl'), 0o000);
  assert.match(deniedOnTimeout(D, SINCE).fail ?? '', /^missed\.jsonl: /);
});

test('queued in quiet hours: one block of those since the mark; none, a torn line and an unreadable ledger said', () => {
  const D = data();
  writeFileSync(join(D, 'quiet-queued.jsonl'), lines([
    { at: '2026-12-04T19:00:00Z', kind: 'queued-quiet', worker: 'old', id: '1', what: 'Bash: x' },
    { at: '2026-12-05T18:10:00Z', kind: 'queued-quiet', worker: 'w', id: '2', what: 'Bash: npm publish' },
    { at: '2026-12-05T19:00:00Z', kind: 'other', worker: 'w', id: '3', what: 'Bash: y' },
  ]) + 'not json\n');
  const hhmm = new Date('2026-12-05T18:10:00Z').toTimeString().slice(0, 5); // local, as the window is
  const r = queuedQuiet(D, SINCE);
  assert.deepEqual(r.rows, [`${hhmm} w: Bash: npm publish`]);
  assert.deepEqual(r.notes, ['quiet-queued.jsonl: 1 line could not be read and was skipped']);
  assert.match(render({ ...empty(), quiet: r }, { since: SINCE, now: NOW }), /## คำขอที่ถูกปฏิเสธเพราะไม่มีคนตอบ\n- ไม่มี\n## คำขอที่รอช่วงเวลาเงียบ [^\n]*\(1\)\n- \d\d:\d\d w: Bash: npm publish\n- FAIL: quiet-queued/);
  assert.deepEqual(queuedQuiet(data(), SINCE), { rows: [] });
  chmodSync(join(D, 'quiet-queued.jsonl'), 0o000);
  assert.match(queuedQuiet(D, SINCE).fail ?? '', /^quiet-queued\.jsonl: /);
});

test('PR state: draft, red, running, behind, conflict, changes requested, else waiting for review', () => {
  assert.equal(prState({ isDraft: true, statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }], mergeStateStatus: 'BEHIND' }), 'draft, CI แดง, ตามหลัง main');
  assert.equal(prState({ statusCheckRollup: [{ status: 'IN_PROGRESS' }, { status: 'COMPLETED', conclusion: 'SUCCESS' }], mergeStateStatus: 'DIRTY', reviewDecision: 'CHANGES_REQUESTED' }), 'CI กำลังรัน, conflict, ถูกขอแก้');
  assert.equal(prState({ statusCheckRollup: [{ state: 'ERROR' }] }), 'CI แดง');
  assert.equal(prState({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }], mergeStateStatus: 'CLEAN' }), 'รอรีวิว/merge');
});

test('red CI on main: the latest finished run of each workflow, red only', () => {
  const runs = [
    { workflowName: 'ci', status: 'in_progress', conclusion: '' },
    { workflowName: 'ci', status: 'completed', conclusion: 'failure', url: 'u1' },
    { workflowName: 'ci', status: 'completed', conclusion: 'success' },
    { workflowName: 'lint', status: 'completed', conclusion: 'success' },
    { workflowName: 'lint', status: 'completed', conclusion: 'failure' },
    { workflowName: 'deploy', status: 'completed', conclusion: 'cancelled' }, // replaced by a newer run: the one before decides
    { workflowName: 'deploy', status: 'completed', conclusion: 'success' },
  ];
  assert.deepEqual(redRuns(runs), ['ci: failure u1']);
});

test('github: merged since the mark only; a repo whose read fails is a FAIL beside the other repo\'s rows', () => {
  const calls = [];
  const gh = (args) => {
    calls.push(args.join(' '));
    if (args.includes('o/bad')) throw Object.assign(new Error('x'), { stderr: 'HTTP 404: Not Found\nmore' });
    if (args[1] === 'list' && args.includes('merged')) return [{ number: 2, title: 'new', mergedAt: '2026-12-05T12:00:00Z' }, { number: 1, title: 'old', mergedAt: '2026-12-05T00:00:00Z' }];
    if (args[0] === 'pr') return [{ number: 3, title: 'open', isDraft: true, statusCheckRollup: [] }];
    return [];
  };
  const r = github(['/r/good', '/r/bad', '/r/local'], SINCE, { gh, slug: (d) => ({ '/r/good': 'o/good', '/r/bad': 'o/bad' })[d] ?? '', base: () => 'main' });
  assert.deepEqual(r.merged, { rows: ['o/good #2 new'], fail: 'o/bad: HTTP 404: Not Found' });
  assert.deepEqual(r.open.rows, ['o/good #3 open: draft']);
  assert.deepEqual(r.red, { rows: [], fail: 'o/bad: HTTP 404: Not Found' });
  assert.ok(calls.some((c) => c.includes('merged:>=2026-12-05')));
  assert.ok(calls.every((c) => /^(pr list|run list) /.test(c)), 'read calls only');
});

test('worktrees: a failed session read is a FAIL; a registered worker\'s or a live session\'s worktree is not left behind', () => {
  assert.deepEqual(leftBehind({ repos: [], live: { error: 'claude agents --json could not be read' }, workers: [], run: () => assert.fail('no sweep') }), { fail: 'claude agents --json could not be read' });
  let opts;
  const run = (repos, o) => {
    opts = o;
    return [
      { repo: '/r/app', path: '/r/app/.claude/worktrees/w1', branch: 'feat/w1', may: false, keep: 'worker w1 is registered for it' },
      { repo: '/r/app', path: '/r/app/.claude/worktrees/live', branch: 'fix/live', may: false, keep: 'session x works in it' },
      { repo: '/r/app', path: '/r/app/.claude/worktrees/done', branch: 'fix/done', may: true },
      { repo: '/r/app', path: '/r/app/.claude/worktrees/old', branch: 'fix/old', may: false, keep: 'it holds 2 ignored files (.env, tmp/) that no install gives back; 1 commit holds changes main lacks' },
      { repo: '/r/gone', error: 'cannot list its worktrees (not a git repo)' },
    ];
  };
  const r = leftBehind({ repos: ['/r/app'], live: [{ cwd: '/r/app/.claude/worktrees/live' }], workers: [{ name: 'w1', worktree: '/r/app/.claude/worktrees/w1' }], run });
  assert.equal(opts.dryRun, true, 'never removes');
  assert.equal(opts.sizes, false, 'no du: the report prints no size (#1013)');
  assert.deepEqual(r, { rows: ['app/done (fix/done): รวมแล้ว สะอาด ลบได้ด้วย worker.mjs --sweep', 'app/old (fix/old): it holds 2 ignored files'], fail: '/r/gone: cannot list its worktrees (not a git repo)' });
});

test('worktrees: a registered worktree named through a link is still the worker\'s', () => {
  const top = tempDir();
  mkdirSync(join(top, 'wt'));
  symlinkSync(top, join(top, 'link'));
  const run = () => [{ repo: top, path: join(top, 'wt'), branch: 'feat/w', may: true }];
  assert.deepEqual(leftBehind({ repos: [top], live: [], workers: [{ name: 'w', worktree: join(top, 'link', 'wt') }], run }), { rows: [] });
});

test('main: writes the report and moves the mark; a failed merged read keeps it; --since and --out leave it; a damaged mark is the last day; an unreadable workers.json fails workers and worktrees', (t) => {
  const config = tempDir();
  const D = join(config, 'onscope');
  mkdirSync(D, { recursive: true });
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  t.after(() => (was === undefined ? delete process.env.CLAUDE_CONFIG_DIR : (process.env.CLAUDE_CONFIG_DIR = was)));
  t.mock.method(process.stdout, 'write', () => true);
  const calls = [];
  const ok = (args) => (calls.push(args), []);
  const deps = (gh, now) => ({ now, repos: [gitRepo()], live: [], gh, slug: () => 'o/app' });
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [] }));
  const mark = () => JSON.parse(readFileSync(join(D, 'morning-report.json'), 'utf8')).lastAt;
  const report = () => readFileSync(join(D, 'morning-report.md'), 'utf8');

  writeFileSync(join(D, 'morning-report.json'), '{');
  main([], deps(ok, NOW));
  assert.equal(mark(), new Date(NOW).toISOString());
  assert.equal(statSync(join(D, 'morning-report.md')).mode & 0o777, 0o600);
  assert.ok(calls.some((a) => a.includes(`merged:>=${new Date(NOW - 24 * 3600_000).toISOString().slice(0, 10)}`)), 'a damaged mark reads the last day');

  const later = NOW + 3600_000;
  main([], deps((args) => { if (args.includes('merged')) throw new Error('HTTP 401'); return []; }, later));
  assert.equal(mark(), new Date(NOW).toISOString(), 'kept: the merged rows of this window were not read');
  assert.match(report(), /FAIL: o\/app: HTTP 401[\s\S]*รายงานถัดไปเริ่มจากเวลาเดิมอีกครั้ง/);

  main(['--since', '2026-12-01T00:00:00Z'], deps(ok, later));
  assert.equal(mark(), new Date(NOW).toISOString(), '--since leaves the mark');
  main(['--out', join(config, 'preview.md')], deps(ok, later));
  assert.equal(mark(), new Date(NOW).toISOString(), '--out leaves the mark');
  assert.match(readFileSync(join(config, 'preview.md'), 'utf8'), /^# รายงานเช้า /);
  assert.throws(() => main(['--since', 'yesterday'], deps(ok, later)), /is not a time/);

  writeFileSync(join(D, 'workers.json'), '{');
  main(['--out', join(config, 'bad.md')], deps(ok, later));
  assert.match(readFileSync(join(config, 'bad.md'), 'utf8'), /## worker ที่ติด[^\n]*\n- FAIL: workers\.json: [\s\S]*## worktree ที่ค้างไว้\n- FAIL: workers\.json: /);
});

test('main: a mark after now is a FAIL line, the last day is read and the mark stays', (t) => {
  const config = tempDir();
  const D = join(config, 'onscope');
  mkdirSync(D, { recursive: true });
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  t.after(() => (was === undefined ? delete process.env.CLAUDE_CONFIG_DIR : (process.env.CLAUDE_CONFIG_DIR = was)));
  t.mock.method(process.stdout, 'write', () => true);
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [] }));
  const future = new Date(NOW + 3 * 24 * 3600_000).toISOString();
  writeFileSync(join(D, 'morning-report.json'), JSON.stringify({ lastAt: future }));
  const calls = [];
  main([], { now: NOW, repos: [gitRepo()], live: [], gh: (args) => (calls.push(args), []), slug: () => 'o/app' });
  assert.equal(JSON.parse(readFileSync(join(D, 'morning-report.json'), 'utf8')).lastAt, future, 'the mark stays');
  const text = readFileSync(join(D, 'morning-report.md'), 'utf8');
  assert.match(text, /- FAIL: เวลาในบันทึกครั้งก่อนอยู่ในอนาคต/);
  assert.match(text, /รายงานถัดไปเริ่มจากเวลาเดิมอีกครั้ง/);
  assert.ok(calls.some((a) => a.includes(`merged:>=${new Date(NOW - 24 * 3600_000).toISOString().slice(0, 10)}`)), 'the last day is read');
});

test('main: broker.json missing, empty or not JSON fails the GitHub and worktree sections, keeps the mark and writes the rest', (t) => {
  const config = tempDir();
  const D = join(config, 'onscope');
  mkdirSync(D, { recursive: true });
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  t.after(() => (was === undefined ? delete process.env.CLAUDE_CONFIG_DIR : (process.env.CLAUDE_CONFIG_DIR = was)));
  t.mock.method(process.stdout, 'write', () => true);
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [] }));
  const markAt = new Date(NOW - 3600_000).toISOString();
  const gh = () => assert.fail('no repo, no gh call');
  for (const [why, broker, fail] of [
    ['missing', undefined, /ไม่มี repo ที่ลงทะเบียนไว้/],
    ['empty', '{"repos":[]}', /ไม่มี repo ที่ลงทะเบียนไว้/],
    ['not JSON', '{', /broker\.json: .*not valid JSON/],
  ]) {
    writeFileSync(join(D, 'morning-report.json'), JSON.stringify({ lastAt: markAt }));
    if (broker !== undefined) writeFileSync(join(D, 'broker.json'), broker);
    main([], { now: NOW, live: [], gh });
    const text = readFileSync(join(D, 'morning-report.md'), 'utf8');
    for (const h of ['PR ที่ merge แล้ว', 'PR ที่เปิดอยู่', 'CI แดงบน main', 'worktree ที่ค้างไว้']) {
      assert.match(text, new RegExp(`## ${h}\\n- FAIL: ${fail.source}`), `${why}: ${h}`);
    }
    assert.match(text, /## worker ที่ติด[^\n]*\n- ไม่มี worker ติด/, `${why}: the rest is still written`);
    assert.equal(JSON.parse(readFileSync(join(D, 'morning-report.json'), 'utf8')).lastAt, markAt, `${why}: the mark stays`);
  }
});

test('github: a repo whose origin cannot be read is a FAIL row naming it; an origin off GitHub is skipped', () => {
  const slug = (dir) => {
    if (dir === '/r/broken') throw new Error("fatal: No such remote 'origin'");
    return dir === '/r/gitlab' ? '' : 'o/app';
  };
  const out = github(['/r/broken', '/r/gitlab', '/r/app'], SINCE, { gh: () => [], slug, base: () => 'main' });
  for (const k of ['merged', 'open', 'red']) {
    assert.match(out[k].fail, /^\/r\/broken: origin อ่านไม่ได้ \(fatal: No such remote 'origin'\)$/, k);
    assert.deepEqual(out[k].rows, []);
  }
});

// #1013: under launchd, git on a repo on an external volume the job has no privacy grant for blocks in open() with no
// error. A fake git that sleeps on one repo, deaf to SIGTERM so only the SIGKILL ends it, stands in for it: the report is written within the timeout, that repo is one
// line, the other repo is still read, and the mark stays (its merged PRs were not read).
test('main: a repo whose git read hangs is one could-not-read line within the timeout; the rest of the report is written', () => {
  const config = tempDir();
  const D = join(config, 'onscope');
  mkdirSync(D, { recursive: true });
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [] }));
  const hang = join(tempDir(), 'stuck-app');
  mkdirSync(hang);
  const ok = gitRepo();
  const bin = tempDir();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *stuck-app*) trap '' TERM; exec sleep 60;; esac\nexec ${which('git')} "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const script = `import { main } from ${JSON.stringify(join(ROOT, 'skills/master/scripts/morning-report.mjs'))};
main([], { now: ${NOW}, repos: ${JSON.stringify([hang, ok])}, live: [], gh: () => [], slug: () => 'o/app', gitTimeout: 1000 });`;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL', env: { ...process.env, CLAUDE_CONFIG_DIR: config, PATH: `${bin}:${process.env.PATH}` } });
  const took = Date.now() - t0;
  assert.equal(r.status, 0, `the report ends (took ${took} ms, signal ${r.signal}): ${r.stderr}`);
  assert.ok(took < 15_000, `within the timeout, not the fake git's 60 s (took ${took} ms)`);
  const text = readFileSync(join(D, 'morning-report.md'), 'utf8');
  assert.match(text, new RegExp(`- FAIL: ${hang.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: could not read \\(git timed out after 1 s\\)`));
  assert.equal(text.split(hang).length - 1, 1, 'one line for the unreadable repo');
  assert.match(text, /## worker ที่ติด[^\n]*\n- ไม่มี worker ติด/, 'the rest is written');
  for (const h of ['PR ที่ merge แล้ว', 'CI แดงบน main', 'worktree ที่ค้างไว้']) assert.match(text, new RegExp(`## ${h}\\n- FAIL: 1 repo อ่านไม่ได้ \\(บรรทัด FAIL ด้านบน\\)\\n`), `${h}: never "none" with a repo left out`);
  assert.match(text, /รายงานถัดไปเริ่มจากเวลาเดิมอีกครั้ง/);
  assert.throws(() => readFileSync(join(D, 'morning-report.json')), /ENOENT/, 'the mark stays');
});

// #1458: macOS holds every read of a volume the job has no permission for, so after the first repo of a /Volumes volume
// spends the whole git limit the rest of that volume is not tried. The stand-in git answers by path alone, so the paths
// need not exist: *held* sleeps, *fine* succeeds.
test('main: a volume whose first read hangs is one line naming the permission, and its other repos are not read', () => {
  const config = tempDir();
  const D = join(config, 'onscope');
  mkdirSync(D, { recursive: true });
  const [held1, held2, worker] = ['one', 'two', 'work'].map((n) => `/Volumes/disk/held-${n}`);
  const [fine, slow, after] = ['fine', 'held-slow', 'fine-after'].map((n) => `/Volumes/Data/${n}`);
  const [broken, next] = ['broken', 'fine-next'].map((n) => `/Volumes/x/${n}`);
  const started = new Date(NOW - 5 * 24 * 3600_000).toISOString();
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: ['w1', 'w2'].map((name) => ({ name, repoPath: worker, branch: 'fix/x', started })) }));
  const bin = tempDir();
  const calls = join(bin, 'calls.log');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "$*" >> '${calls}'\ncase "$*" in *held*) exec sleep 60;; *fine*) echo .git; exit 0;; esac\nexec ${which('git')} "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const script = `import { main } from ${JSON.stringify(join(ROOT, 'skills/master/scripts/morning-report.mjs'))};
main([], { now: ${NOW}, repos: ${JSON.stringify([held1, held2, fine, slow, after, broken, next])}, live: [], gh: () => [], slug: () => 'o/app', gitTimeout: 1000 });`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL', env: { ...process.env, CLAUDE_CONFIG_DIR: config, PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(join(D, 'morning-report.md'), 'utf8');
  const lines = text.split('\n').filter((l) => l.startsWith('- FAIL: /Volumes/'));
  assert.equal(lines.length, 3, text);
  const [volume] = lines.filter((l) => l.startsWith('- FAIL: /Volumes/disk:'));
  for (const part of ['job นี้อ่านดิสก์ไม่ได้', 'git timed out after 1 s', 'Claude session', 'Privacy & Security', 'Removable Volumes', process.execPath, held1, held2]) assert.ok(volume?.includes(part), `${part} in: ${volume}`);
  // A volume that has answered once is not held back for a later slow repo: that one keeps its own line.
  assert.ok(lines.includes(`- FAIL: ${slow}: could not read (git timed out after 1 s)`), text);
  // A first read that fails at once (the stand-in passes it to real git: no such folder) holds nothing back.
  const ran = readFileSync(calls, 'utf8');
  assert.ok(ran.includes(held1) && ran.includes(after) && ran.includes(next), ran);
  assert.ok(!ran.includes(held2) && !ran.includes(worker), `no git call on the held volume after the first:\n${ran}`);
  assert.match(text, /## PR ที่ merge แล้ว\n- FAIL: 4 repo อ่านไม่ได้/, 'the count is of repos, not lines');
  assert.equal(text.split('PR ของ worker บน /Volumes/disk ไม่ได้อ่าน').length - 1, 1, `one note for the volume, not one per worker:\n${text}`);
});

// #1458: the disk the home folder is on is not another volume, so a slow repo there holds nothing else back.
test('readable: a slow repo on the home folder\'s own volume does not skip that volume', () => {
  const bin = tempDir();
  writeFileSync(join(bin, 'git'), '#!/bin/sh\ncase "$*" in *held*) exec sleep 60;; *) echo .git;; esac\n');
  chmodSync(join(bin, 'git'), 0o755);
  const script = `import { readable } from ${JSON.stringify(join(ROOT, 'skills/master/scripts/morning-report.mjs'))};
import { gitTimeout } from ${JSON.stringify(join(ROOT, 'skills/master/scripts/lib/worktrees.mjs'))};
gitTimeout(1000);
const r = readable(['/Volumes/Data/me/held', '/Volumes/Data/me/fine'], 1000);
console.log(JSON.stringify([r.ok, [...r.held], r.unread]));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL', env: { ...process.env, HOME: '/Volumes/Data/me', PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [['/Volumes/Data/me/fine'], [], ['/Volumes/Data/me/held: could not read (git timed out after 1 s)']]);
});

// gemini review of #1014: the launchd job names the script through the install record's path, which may run through a
// link; the entry check compared it with node's real path as written, so the job ran nothing and exited 0.
test('morning-report.mjs run through a linked folder still runs', () => {
  const link = join(tempDir(), 'link');
  symlinkSync(ROOT, link);
  const r = spawnSync(process.execPath, [join(link, 'skills/master/scripts/morning-report.mjs'), '--since', 'yesterday'], { encoding: 'utf8' });
  assert.equal(r.status, 1, 'it ran and refused the bad --since');
  assert.match(r.stderr, /morning-report: FAIL --since "yesterday" is not a time/);
});

function empty() {
  const none = { rows: [] };
  return { merged: none, open: none, red: none, workers: none, denied: none, quiet: none, worktrees: none };
}

test('render: an empty section says none, a failed one says FAIL and never none', () => {
  const text = render({ ...empty(), red: { rows: [], fail: 'o/app: HTTP 401' }, merged: { rows: ['o/app #1 x'] } }, { since: SINCE, now: NOW });
  assert.match(text, /## PR ที่ merge แล้ว \(1\)\n- o\/app #1 x\n/);
  assert.match(text, /## CI แดงบน main\n- FAIL: o\/app: HTTP 401\n## /);
  assert.match(text, /## PR ที่เปิดอยู่\n- ไม่มี\n/);
});

// #1000 items 1 and 2: the FAIL paths of the two reads, and a torn line is never dropped without a word.
test('stall reads that fail say FAIL; a torn pane-events line is counted, never dropped silently', () => {
  const D = data();
  rmSync(join(D, 'pane-events.jsonl'));
  mkdirSync(join(D, 'pane-events.jsonl'));
  assert.match(workerRows(D, { reg: [], agents: [], now: NOW }).notes[0], /^stalls not read \(EISDIR/);
  const torn = data({ events: [{ at: '2026-12-05T23:00:00Z', kind: 'item.drawn', id: 'stall-a' }] });
  writeFileSync(join(torn, 'pane-events.jsonl'), `${lines([{ at: '2026-12-05T23:00:00Z', kind: 'item.drawn', id: 'stall-a' }])}{"at":"2026-12-05T23:\n`);
  const r = workerRows(torn, { reg: [{ name: 'a' }], agents: [], now: NOW });
  assert.match(r.rows[0], /^a: .*ค้าง/, 'the intact line still counts');
  assert.deepEqual(r.notes, ['pane-events.jsonl: 1 line could not be read and was skipped, so a stall may be missing']);
});

// #1000 item 3: a worktree judged merged against a ref origin could not refresh says so on its row.
test('worktrees: a row judged against a ref whose fetch failed says so; judge passes the flag up', () => {
  const rows = leftBehind({ repos: ['/r/app'], live: [], workers: [], run: () => [{ repo: '/r/app', path: '/r/app/.claude/worktrees/done', branch: 'fix/done', may: true, stale: 'could not resolve host' }] });
  assert.deepEqual(rows, { rows: ['app/done (fix/done): รวมแล้ว สะอาด ลบได้ด้วย worker.mjs --sweep (fetch origin ไม่ได้: could not resolve host; ตัดสินจาก ref ที่ fetch ครั้งก่อน)'] });
  const repo = gitRepo();
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
  const g = (...a) => execFileSync('git', ['-C', repo, ...a], { env, encoding: 'utf8' });
  g('commit', '-q', '--allow-empty', '-m', 'one');
  const wt = join(repo, '.claude', 'worktrees', 'done');
  g('worktree', 'add', '-q', '-b', 'fix/done', wt);
  const e = worktreeList(repo).find((x) => x.branch === 'refs/heads/fix/done');
  const ref = g('branch', '--show-current').trim();
  assert.deepEqual(judge(repo, e, { base: { ref, failed: '' } }), { remove: true });
  assert.deepEqual(judge(repo, e, { base: { ref, failed: 'offline' } }), { remove: true, stale: 'offline' });
});

// #1014 item 2: every git call together has a budget, so many slow repos cannot add up to minutes.
test('a spent time budget starts no git call; main reads each repo as unreadable', (t) => {
  t.after(() => gitDeadline(undefined));
  gitDeadline(Date.now() - 1);
  assert.throws(() => git(['--version']), /time budget/);
  gitDeadline(undefined);
  assert.match(git(['--version']), /^git version/);
  // A call that starts inside the budget but runs past it is ended at the budget (no per-call limit set here).
  gitDeadline(Date.now() + 300);
  const began = Date.now();
  assert.throws(() => git(['-c', 'alias.slow=!sleep 10', 'slow']), /timed out/);
  assert.ok(Date.now() - began < 5000, 'ended near the budget, not after the 10 s sleep');
  gitDeadline(undefined);
  const config = tempDir();
  mkdirSync(join(config, 'onscope'), { recursive: true });
  writeFileSync(join(config, 'onscope', 'workers.json'), JSON.stringify({ version: 1, workers: [] }));
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  t.after(() => (was === undefined ? delete process.env.CLAUDE_CONFIG_DIR : (process.env.CLAUDE_CONFIG_DIR = was)));
  t.mock.method(process.stdout, 'write', () => true);
  const repo = gitRepo();
  main(['--out', join(config, 'r.md')], { now: NOW, repos: [repo], live: [], gh: () => [], slug: () => 'o/app', totalMs: -1 });
  assert.match(readFileSync(join(config, 'r.md'), 'utf8'), /- FAIL: .*: could not read \(the report's time budget was spent before this read\)/);
  assert.match(git(['--version']), /^git version/, 'main leaves no deadline behind');
  // #1122: nor when it throws after setting it (an in-process caller's next git call would be skipped).
  assert.throws(() => main(['--out', join(config, 'r.md')], { now: NOW, repos: [repo], get live() { throw new Error('agents read threw'); }, gh: () => [], slug: () => 'o/app', totalMs: -1 }), /agents read threw/);
  assert.match(git(['--version']), /^git version/, 'a throwing main leaves no deadline behind');
});

test('workers (#1167): idle over 24 h and a PR merged or closed after 3 days name the step to take', () => {
  const D = data({ threads: { slow: { status: 'in-progress', updated: '2026-12-04T00:00' }, old: { status: 'waiting', updated: '2026-12-06T00:00' }, gone: { status: 'waiting', updated: '2026-12-06T00:00' }, fresh: { status: 'waiting', updated: '2026-12-06T00:00' }, bad: { status: 'waiting', updated: '2026-12-06T00:00' } } });
  const reg = [{ name: 'slow', session: 's1' }, { name: 'old', session: 's2', started: '2026-12-01T00:00:00Z' }, { name: 'gone', session: 's3', started: '2026-12-01T00:00:00Z' }, { name: 'fresh', session: 's4', started: '2026-12-05T00:00:00Z' }, { name: 'bad', session: 's5', started: '2026-12-01T00:00:00Z' }];
  const prOf = (w) => { if (w.name === 'bad') throw new Error('gh: not signed in'); return { old: 'merged', gone: 'closed' }[w.name] ?? ''; };
  const r = workerRows(D, { reg, agents: [], now: NOW, prOf });
  assert.match(r.rows[0], /^slow: ว่าง \(thread ไม่ขยับ \d+ ชม\., ไม่มี session\) ค้างเกิน 24 ชม\.: ปิดด้วย worker\.mjs --end slow \(หรือ --sweep\)$/);
  assert.deepEqual(r.rows.slice(1), ['old: ลงทะเบียนเกิน 3 วัน PR merged แล้ว: ปิดด้วย worker.mjs --end old (หรือ --sweep)', 'gone: ลงทะเบียนเกิน 3 วัน PR closed แล้ว: ปิดด้วย worker.mjs --end gone (หรือ --sweep)']);
  assert.deepEqual(r.notes, ['bad: PR อ่านไม่ได้ (gh: not signed in)']);
});

test('skill-usage settle (#1167): the report settles first; FAIL only when that throws or leaves an overdue run', () => {
  const none = () => ({ runs: 0, overdue: 0 });
  let settled = 0;
  // A quiet day: the settle runs, finds nothing overdue afterwards, no FAIL.
  assert.deepEqual(settledRows(NOW, { settle: () => { settled++; }, pending: none }), { rows: [] });
  assert.equal(settled, 1);
  // #1122: with force, so a settle stamp under its 20 h age never leaves a run past 24 h to read as overdue.
  let args;
  settledRows(NOW, { settle: (a) => { args = a; }, pending: none });
  assert.deepEqual(args, { now: new Date(NOW), force: true });
  assert.match(settledRows(NOW, { settle: () => { throw new Error('EACCES: log'); }, pending: none }).fail, /^skill-usage settle ไม่สำเร็จ: EACCES: log$/);
  const left = settledRows(NOW, { settle: () => {}, pending: () => ({ runs: 3, overdue: 2 }) });
  assert.match(left.fail, /มี 2 run เก่าเกิน 24 ชม\./);
  assert.match(render({ ...empty(), settled: left }, { since: SINCE, now: NOW }), /## skill-usage settle\n- FAIL: skill-usage มี 2 run/);
  assert.doesNotMatch(render({ ...empty(), settled: settledRows(NOW, { settle: () => {}, pending: none }) }, { since: SINCE, now: NOW }), /skill-usage settle/);
});
