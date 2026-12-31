#!/usr/bin/env node
// The morning report (owner 2026-12-05): what got stuck since the last report, written by this script alone (no model,
// no quota) into one short file the owner and the master read: <data>/morning-report.md. It reads only: the local
// onscope data (workers.json, threads, pane-events.jsonl, missed.jsonl, quiet-queued.jsonl, the inboxes workers report to), git worktree lists, and gh
// read calls (pr list, run list) per registered repo (broker.json repos). It never sends anything off the machine and
// never changes a repo's files or branches; the worktree judge it shares with worker.mjs --sweep runs `git fetch origin`
// per repo, which updates only the remote-tracking refs. The one write besides the report is its own mark
// (<data>/morning-report.json, the time of this report), so the next report starts there; a failed read of a section
// that lists the window (merged PRs, denied requests, learn) keeps the mark where it was. A read that fails prints FAIL
// and why, never "none".
// The launchd job scripts/morning-report.plist runs it at 07:30, after the 07:00 learn run; the owner installs it.
//   node morning-report.mjs [--since <ISO time>] [--out <file>]
// --since reports from that time, --out writes elsewhere; either one is a preview and leaves the mark alone.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { readJson, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { boxOf, MASTER_BOX, messages } from '../../../scripts/lib/inbox.mjs';
import { liveAgents } from '../../../scripts/lib/live.mjs';
import { linesOf, MISSED_FILE } from '../../../scripts/lib/missed-rows.mjs';
import { configDir, dataDir, real } from '../../../scripts/lib/paths.mjs';
import { QUIET_FILE, quietSince } from '../../../scripts/lib/quiet-hours.mjs';
import { pendingRuns, settleIfDue } from '../../../scripts/lib/skill-usage.mjs';
import { githubRepo } from './lib/inbox-watch.mjs';
import { git, gitDeadline, gitTimeout, liveIn, readLive, registeredRepos, sweep } from './lib/worktrees.mjs';
import { frontmatter } from '../../map/scripts/store.mjs';

const DAY = 24 * 3600_000;
const IDLE_MS = 2 * 3600_000; // an in-progress thread untouched this long, its session not busy, is idle
const STALE_MS = DAY; // an idle worker this long is a leftover (#1167)
const OLD_PR_MS = 3 * DAY; // a worker registered this long whose PR is merged or closed is a leftover
const MARK = 'morning-report.json';
const GIT_MS = 20_000; // each git call's limit (#1013); a fetch keeps its own 60 s
const TOTAL_MS = 300_000; // every git call together (#1014): after it no git call starts, and each read says so
const OUT = 'morning-report.md';
const first = (err) => String(err?.stderr || err?.message || err).trim().split('\n')[0].slice(0, 200);
// The rows of a jsonl text; `torn` counts the lines that did not parse (a write cut short), never dropped without a word.
const jsonl = (text) => {
  let torn = 0;
  const rows = String(text ?? '').split('\n').flatMap((l) => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { torn++; return []; } });
  return { rows, torn };
};
const after = (at, since) => Date.parse(at) >= since;
const ago = (ms) => (ms >= 3600_000 ? `${Math.round(ms / 3600_000)} ชม.` : `${Math.max(1, Math.round(ms / 60_000))} นาที`);
const realOr = (p) => { try { return real(p); } catch { return p; } };

// ---- each source: { rows } on a read that worked (rows may be empty), { fail } when it did not ----

// Requests no one answered in time, so the broker denied them (missed.jsonl, scripts/missed.mjs).
export function deniedOnTimeout(D, since) {
  let text;
  try {
    text = readFileSync(join(D, MISSED_FILE), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { rows: [] };
    return { fail: `${MISSED_FILE}: ${first(err)}` };
  }
  const { torn } = jsonl(text); // #1122: counted as pane-events.jsonl's are; linesOf skips them without a word
  return {
    rows: linesOf(text).filter((r) => after(r.at, since)).map((r) => `${r.worker}: ${String(r.what ?? '').slice(0, 120)} (${r.why ?? 'denied'})`),
    ...(torn && { notes: [`${MISSED_FILE}: ${torn} line${torn === 1 ? '' : 's'} could not be read and ${torn === 1 ? 'was' : 'were'} skipped`] }),
  };
}

// Requests the broker answered at once inside quiet hours (quiet-queued.jsonl, scripts/lib/quiet-hours.mjs), for the
// master to ask the owner together. The time is local, as the window is.
export function queuedQuiet(D, since) {
  let r;
  try {
    r = quietSince(D, since);
  } catch (err) {
    return { fail: `${QUIET_FILE}: ${first(err)}` };
  }
  const hhmm = (at) => new Date(at).toTimeString().slice(0, 5);
  return {
    rows: r.rows.map((q) => `${hhmm(q.at)} ${q.worker}: ${String(q.what ?? '').slice(0, 120)}`),
    ...(r.torn && { notes: [`${QUIET_FILE}: ${r.torn} line${r.torn === 1 ? '' : 's'} could not be read and ${r.torn === 1 ? 'was' : 'were'} skipped`] }),
  };
}

// The text of the thread whose id is `thread` (thread:<name>, the registry's w.thread) in any domain, or ''.
function threadText(D, thread) {
  const name = String(thread ?? '').replace(/^thread:/, '');
  let domains = [];
  try {
    domains = readdirSync(join(D, 'domains'));
  } catch {}
  for (const d of name && !name.includes('/') ? domains : []) {
    try {
      const text = readFileSync(join(D, 'domains', d, 'threads', `${name}.md`), 'utf8');
      if (frontmatter(text).id === `thread:${name}`) return text;
    } catch {}
  }
  return '';
}

// The last stall the master pane drew for each worker (item stall-<name>), dropped once the pane undrew it, the worker
// reported to the master after it, or the pane started again (its stall state lives in memory only, so a pane that
// restarts never undraws: it draws a stall again while it holds). A heuristic.
export function stalls(events, reports) {
  const last = new Map();
  for (const e of events) {
    if (e.kind === 'pane.open' || e.kind === 'poll.start') last.clear();
    const m = /^stall-(.+)$/.exec(String(e.id ?? ''));
    if (!m) continue;
    if (e.kind === 'item.drawn') last.set(m[1], e);
    else if (e.kind === 'item.undrawn') last.delete(m[1]);
  }
  for (const r of reports) if (last.has(r.from) && Date.parse(r.at) > Date.parse(last.get(r.from).at)) last.delete(r.from);
  return last;
}

// Each registered worker (`reg`, workers.json's list) that is stuck: an approval or question open, a permission prompt
// waiting, stalled, idle, or done but not ended. `agents`: the live sessions (readLive), or { error }.
// A branch's PR state ('merged', 'closed') by gh read, or '' when it has none open or none at all; throws on a failed read.
const branchPr = (w) => {
  const slug = slugOf(w.repoPath);
  if (!slug || !w.branch) return '';
  const l = ghCall(['pr', 'list', '-R', slug, '--head', w.branch, '--state', 'all', '--limit', '5', '--json', 'state']);
  return l.some((p) => p.state === 'OPEN') ? '' : l.some((p) => p.state === 'MERGED') ? 'merged' : l.length ? 'closed' : '';
};

export function workerRows(D, { reg, agents, now, prOf = branchPr }) {
  let st = new Map();
  let stallFail = '';
  let torn = 0;
  try {
    const ev = jsonl(readFileSync(join(D, 'pane-events.jsonl'), 'utf8'));
    torn = ev.torn;
    // Each worker's reports are in its owner's box: the master's, or that of the session that started it.
    st = stalls(ev.rows, [...new Set([MASTER_BOX, ...reg.map((w) => boxOf(D, w))])].flatMap((box) => messages(D, box)));
  } catch (err) {
    if (err.code !== 'ENOENT') stallFail = `stalls not read (${first(err)})`;
  }
  const listed = Array.isArray(agents);
  // By session id, else a resumed one by name or worktree. readLive lists a background session twice, its session file
  // (kind bg, no state) first, then claude agents' row (kind background, with state): only the latter tells blocked.
  const sessions = listed ? liveAgents(reg, agents.filter((a) => a.kind !== 'bg')) : new Map();
  const rows = [];
  const prFail = [];
  for (const w of reg) {
    const text = threadText(D, w.thread ?? `thread:${w.name}`);
    const fm = frontmatter(text);
    // Read raw: frontmatter() takes a value in [ ] for a YAML list, and a question starts with [อนุมัติ] or [รีวิว].
    const waiting = /^waiting_on_owner:(.*)$/m.exec((/^---\r?\n[\s\S]*?\n---/.exec(text.replace(/^﻿/, ''))?.[0] ?? '').replace(/\r/g, ''))?.[1].trim() ?? '';
    const asks = waiting === 'null' || waiting === '[]' ? [] : waiting.split(' ;; ').filter((q) => q.trim());
    const approvals = asks.filter((q) => q.includes('[อนุมัติ]')).length;
    const says = [];
    if (approvals) says.push(`รออนุมัติ ${approvals}`);
    if (asks.length - approvals) says.push(`รอคำตอบ ${asks.length - approvals}`);
    if (st.has(w.name)) says.push(`ค้าง (pane เห็นล่าสุด ${String(st.get(w.name).at).slice(11, 16)} UTC)`);
    const s = sessions.get(w.name);
    // claude agents --json: a background session waiting on a permission prompt is state blocked (status waiting or none).
    if (s?.state === 'blocked') says.push('รอการอนุญาต (session blocked)');
    if (fm.status === 'done') says.push('เสร็จแล้ว ยังไม่ปิด worker');
    else if (!says.length && fm.status === 'in-progress' && listed) {
      const quiet = now - Date.parse(fm.updated);
      const busy = s && (s.status === 'busy' || s.state === 'working');
      if (!busy && quiet >= IDLE_MS) says.push(`ว่าง (thread ไม่ขยับ ${ago(quiet)}${s ? '' : ', ไม่มี session'})${quiet >= STALE_MS ? ` ค้างเกิน 24 ชม.: ปิดด้วย worker.mjs --end ${w.name} (หรือ --sweep)` : ''}`);
    }
    // Registered more than 3 days with a merged or closed PR: its work is over, so the step is --end (#1167).
    if (now - Date.parse(w.started) >= OLD_PR_MS && fm.status !== 'done') {
      try {
        const pr = prOf(w);
        if (pr) says.push(`ลงทะเบียนเกิน 3 วัน PR ${pr} แล้ว: ปิดด้วย worker.mjs --end ${w.name} (หรือ --sweep)`);
      } catch (err) {
        prFail.push(`${w.name}: PR อ่านไม่ได้ (${first(err)})`);
      }
    }
    if (!fm.status) says.push('FAIL: อ่าน thread ไม่ได้');
    if (says.length) rows.push(`${w.name}: ${says.join(', ')}`);
  }
  const notes = [stallFail, ...prFail, torn ? `pane-events.jsonl: ${torn} line${torn === 1 ? '' : 's'} could not be read and ${torn === 1 ? 'was' : 'were'} skipped, so a stall may be missing` : '', listed ? '' : `idle not judged (${agents?.error ?? 'live sessions not read'})`].filter(Boolean);
  return { rows, notes };
}

// Worktrees Claude Code made that no registered worker or live session holds: the sweep's own judge, run dry.
export function leftBehind({ repos, live, workers, run = sweep }) {
  if (!Array.isArray(live)) return { fail: live?.error ?? 'live sessions not read' };
  const held = new Set(workers.map((w) => typeof w.worktree === 'string' && realOr(w.worktree)));
  const rows = [];
  const fails = [];
  for (const r of run(repos, { dryRun: true, live, workers, sizes: false })) {
    if (r.error) fails.push(`${r.repo}: ${r.error}`);
    else if (!held.has(realOr(r.path)) && !liveIn(live, realOr(r.path))) rows.push(`${basename(r.repo)}/${basename(r.path)} (${r.branch ?? 'detached'}): ${r.may ? `รวมแล้ว สะอาด ลบได้ด้วย worker.mjs --sweep${r.stale ? ` (fetch origin ไม่ได้: ${r.stale}; ตัดสินจาก ref ที่ fetch ครั้งก่อน)` : ''}` :String(r.keep).split('; ')[0].replace(/ \(.*/s, '')}`);
  }
  return fails.length ? { rows, fail: fails.join('; ') } : { rows };
}

// ---- GitHub, read only ----
const RED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR']);
export function prState(p) {
  const checks = Array.isArray(p.statusCheckRollup) ? p.statusCheckRollup : [];
  const s = [];
  if (p.isDraft) s.push('draft');
  if (checks.some((c) => RED.has(c.conclusion) || RED.has(c.state))) s.push('CI แดง');
  else if (checks.some((c) => (c.status && c.status !== 'COMPLETED') || c.state === 'PENDING')) s.push('CI กำลังรัน');
  if (p.mergeStateStatus === 'BEHIND') s.push('ตามหลัง main');
  if (p.mergeStateStatus === 'DIRTY') s.push('conflict');
  if (p.reviewDecision === 'CHANGES_REQUESTED') s.push('ถูกขอแก้');
  if (!s.length) s.push('รอรีวิว/merge');
  return s.join(', ');
}

// The latest finished run of each workflow on the default branch that ended red. A cancelled run is passed over: on
// main it is mostly one a newer run replaced (concurrency cancel-in-progress), so the run before it decides.
export function redRuns(runs) {
  const seen = new Set();
  const red = [];
  for (const r of runs) {
    const end = String(r.conclusion).toUpperCase();
    if (r.status !== 'completed' || end === 'CANCELLED' || seen.has(r.workflowName)) continue;
    seen.add(r.workflowName);
    if (RED.has(end)) red.push(`${r.workflowName}: ${r.conclusion} ${r.url ?? ''}`.trim());
  }
  return red;
}

// SIGKILL on a timeout, so a child that ignores SIGTERM still ends (#1013).
const ghCall = (args) => JSON.parse(execFileSync('gh', args, { encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] }));

// owner/name of a repo's GitHub origin, or '' for an origin elsewhere; throws when the origin cannot be read. Through
// worktrees.mjs's git(), so the report's one git limit holds here too.
const slugOf = (dir) => githubRepo(git(['-C', dir, 'remote', 'get-url', 'origin'])) ?? '';
function defaultBranch(dir) {
  try {
    return git(['-C', dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).replace(/^origin\//, '');
  } catch {
    return 'main';
  }
}

// { merged, open, red } sections for every repo; each repo's failed read is a FAIL row of its own.
export function github(repos, since, { gh = ghCall, slug = slugOf, base = defaultBranch } = {}) {
  const out = { merged: { rows: [], fails: [] }, open: { rows: [], fails: [] }, red: { rows: [], fails: [] } };
  const day = new Date(since).toISOString().slice(0, 10);
  for (const dir of repos) {
    let s;
    try {
      s = slug(dir);
    } catch (err) {
      for (const v of Object.values(out)) v.fails.push(`${dir}: origin อ่านไม่ได้ (${first(err)})`);
      continue;
    }
    if (!s) continue; // not on GitHub: nothing to read
    const read = (sec, args, fn) => {
      try {
        out[sec].rows.push(...fn(gh(args)).map((l) => `${s} ${l}`));
      } catch (err) {
        out[sec].fails.push(`${s}: ${first(err)}`);
      }
    };
    read('merged', ['pr', 'list', '-R', s, '--state', 'merged', '--search', `merged:>=${day}`, '--limit', '100', '--json', 'number,title,mergedAt'], (l) => l.filter((p) => after(p.mergedAt, since)).map((p) => `#${p.number} ${p.title}`));
    read('open', ['pr', 'list', '-R', s, '--state', 'open', '--limit', '100', '--json', 'number,title,isDraft,reviewDecision,mergeStateStatus,statusCheckRollup'], (l) => l.map((p) => `#${p.number} ${p.title}: ${prState(p)}`));
    read('red', ['run', 'list', '-R', s, '--branch', base(dir), '--limit', '30', '--json', 'workflowName,status,conclusion,url'], redRuns);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.fails.length ? { rows: v.rows, fail: v.fails.join('; ') } : { rows: v.rows }]));
}

// The mounted volume a repo is on (/Volumes/<name>), or undefined for the startup disk.
const volumeOf = (dir) => /^\/Volumes\/[^/]+/.exec(realOr(dir))?.[0];

// The repos git can read, and one line for each it cannot (#1013): a read that fails or times out leaves that repo out
// of the GitHub and worktree reads instead of holding up the report. Every later git call has the same limit.
// #1458: a volume whose first read spends the whole limit (`limit`, not a shorter end of the total budget) is most
// likely held by macOS's privacy check, which asks per program path (a node upgrade is a new one): its other repos are
// not tried, and it gets one line naming the program and the settings page. `held` lists those volumes.
export function readable(repos, limit = GIT_MS) {
  const ok = [];
  const unread = [];
  const answered = new Set();
  const held = new Map();
  const hung = `git timed out after ${Math.ceil(limit / 1000)} s`;
  for (const dir of repos) {
    const vol = volumeOf(dir);
    if (held.has(vol)) {
      held.get(vol).push(dir);
      continue;
    }
    try {
      git(['-C', dir, 'rev-parse', '--git-common-dir']);
      ok.push(dir);
      answered.add(vol);
    } catch (err) {
      if (vol && !answered.has(vol) && err.reason === hung) held.set(vol, [dir]);
      else unread.push(`${dir}: could not read (${first(err.reason || err)})`);
    }
  }
  for (const [vol, dirs] of held) unread.push(`${vol}: ${hung} จึงข้ามทั้ง volume (${dirs.join(', ')}). น่าจะยังไม่ได้สิทธิ์ของโปรแกรม ${process.execPath}: กด Allow ถ้า macOS ถามค้างอยู่ หรือเปิด System Settings > Privacy & Security > Files & Folders > node > Removable Volumes (ดิสก์ในเครือข่าย: Network Volumes) หรือให้ Full Disk Access; อัปเกรด node แล้วอาจต้องให้ใหม่ ถ้าให้สิทธิ์แล้ว ให้ตรวจว่าดิสก์ยังตอบ`);
  return { ok, unread, held: new Set(held.keys()) };
}

// New learn proposals: the items of learn.md's sections whose window ends after `since`. No rows when there is no file.
export function learnCount(file, since) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { rows: [] };
    return { fail: `learn.md: ${first(err)}` };
  }
  let n = 0;
  for (const sec of text.split(/^## /m).slice(1)) {
    const m = /<!-- learn \S+ since=\S+ until=(\S+?)(?: failed=\S+)? -->/.exec(sec);
    if (m && Date.parse(m[1]) > since) n += (sec.match(/^\d+\. \*\*L-/gm) ?? []).length;
  }
  return { rows: [`${n} ข้อเสนอใหม่ (บอก master ว่า "yes L-…" ต่อข้อ)`] };
}

// Skill-usage signals (#1167): the report settles them itself first (settleIfDue, no model call: the Skill hook runs
// right after a run is logged, so the last run before a quiet day is only settled by a later start). FAIL only when that
// settle throws or still leaves a run older than 24 h without a signal.
export function settledRows(now, { settle = settleIfDue, pending = pendingRuns } = {}) {
  try {
    settle({ now: new Date(now), force: true }); // #1122: a settle stamp under 20 h old must not leave a run past 24 h
  } catch (err) {
    return { rows: [], fail: `skill-usage settle ไม่สำเร็จ: ${first(err)}` };
  }
  const { overdue } = pending(new Date(now));
  return overdue ? { rows: [], fail: `skill-usage มี ${overdue} run เก่าเกิน 24 ชม. ที่ยังไม่ settle หลังรัน settle แล้ว: ดู node scripts/skill-usage.mjs settle --force` } : { rows: [] };
}

// ---- the file ----
function section(title, r, empty = 'ไม่มี', count = true) {
  const lines = [`## ${title}${count && r.rows?.length ? ` (${r.rows.length})` : ''}`];
  for (const row of r.rows ?? []) lines.push(`- ${row}`);
  if (r.fail) lines.push(`- FAIL: ${r.fail}`);
  else if (!r.rows?.length) lines.push(`- ${empty}`);
  for (const n of r.notes ?? []) lines.push(`- FAIL: ${n}`);
  return lines.join('\n');
}

export function render(s, { since, now }) {
  const t = (ms) => new Date(ms).toLocaleString('sv-SE', { hour12: false }).slice(0, 16);
  return [
    `# รายงานเช้า ${t(now)}`,
    `ช่วง ${t(since)} ถึง ${t(now)}. อ่านอย่างเดียว ไม่มี model; FAIL = อ่านไม่ได้ ไม่ใช่ "ไม่มี".`,
    ...(s.markFail ? [`- FAIL: ${s.markFail}`] : []),
    ...(s.unread ?? []).map((l) => `- FAIL: ${l}`),
    '',
    section('PR ที่ merge แล้ว', s.merged),
    section('PR ที่เปิดอยู่', s.open),
    section('CI แดงบน main', s.red),
    section('worker ที่ติด (ค้าง อ่านจาก pane events เป็นการเดา)', s.workers, 'ไม่มี worker ติด'),
    section('คำขอที่ถูกปฏิเสธเพราะไม่มีคนตอบ', s.denied),
    // Owner 2026-12-11: one block, so the master asks them together when the owner is back.
    section('คำขอที่รอช่วงเวลาเงียบ (master ถามเจ้าของรวมกันทีเดียว worker ขอใหม่หลังเวลาเงียบ)', s.quiet),
    section('worktree ที่ค้างไว้', s.worktrees),
    section('learn', s.learn, 'ไม่มี learn.md บนเครื่องนี้', false),
    ...(s.settled?.fail ? [section('skill-usage settle', s.settled, 'ok', false)] : []),
    '',
  ].join('\n');
}

// The sections that list what happened in the window: one that failed keeps the mark where it was, so the next report
// covers that window again instead of losing its rows.
const WINDOWED = ['merged', 'denied', 'quiet', 'learn'];

// `deps` stand in for the outside reads in tests: repos, live (readLive), gh, slug, now. Only the scheduled form (no
// --since, no --out) writes the default file's mark; a preview never moves it.
export function main(argv = process.argv.slice(2), deps = {}) {
  const { values: o } = parseArgs({ args: argv, options: { since: { type: 'string' }, out: { type: 'string' } } });
  const now = deps.now ?? Date.now();
  const D = dataDir();
  if (o.since !== undefined && !Number.isFinite(Date.parse(o.since))) throw new Error(`--since "${o.since.slice(0, 40)}" is not a time`);
  let mark;
  try {
    mark = readJson(join(D, MARK))?.lastAt;
  } catch {} // a damaged mark: the last day, as with none
  let since = o.since !== undefined ? Date.parse(o.since) : Number.isFinite(Date.parse(mark)) ? Date.parse(mark) : now - DAY;
  // A mark after now (the clock moved back): the last day instead, and the mark stays for a report to explain.
  let markFail = '';
  if (o.since === undefined && since > now) {
    markFail = `เวลาในบันทึกครั้งก่อนอยู่ในอนาคต (${String(mark).slice(0, 40)}): ใช้ 24 ชม.ล่าสุดแทน`;
    since = now - DAY;
  }
  // No registered repo to read is a FAIL, never "none": an empty or missing broker.json, or one that cannot be read.
  let repos = deps.repos;
  let repoFail = '';
  if (!repos) {
    try {
      repos = registeredRepos();
    } catch (err) {
      repos = [];
      repoFail = `broker.json: ${first(err)}`;
    }
  }
  if (!repoFail && !repos.length) repoFail = 'ไม่มี repo ที่ลงทะเบียนไว้ (broker.json repos ว่างหรือไม่มีไฟล์)';
  gitTimeout(deps.gitTimeout ?? GIT_MS);
  gitDeadline(Date.now() + (deps.totalMs ?? TOTAL_MS)); // the real clock: deps.now is a test's stand-in for the report's time
  let s;
  try {
    const { ok, unread, held } = readable(repos, deps.gitTimeout);
    const skipped = repos.length - ok.length;
    repos = ok;
    // A worker's repo on a held volume would spend the limit again.
    const prOf = (w) => {
      const vol = volumeOf(w.repoPath ?? '');
      if (held.has(vol)) throw new Error(`ข้าม ${vol}: ดูบรรทัด FAIL ด้านบน`);
      return branchPr(w);
    };
    let workers;
    let regFail = '';
    try {
      workers = readJson(join(D, 'workers.json'))?.workers ?? [];
    } catch (err) {
      regFail = `workers.json: ${first(err)}`;
    }
    const live = deps.live ?? readLive(); // its claude agents rows also judge idle and blocked
    const pick = (k) => (deps[k] ? { [k]: deps[k] } : {});
    const noRepos = { fail: repoFail };
    s = {
      ...(repoFail ? { merged: noRepos, open: noRepos, red: noRepos } : github(repos, since, { ...pick('gh'), ...pick('slug') })),
      // Without the registry a registered worktree would read as left behind, and could be offered for the sweep.
      workers: regFail ? { fail: regFail } : workerRows(D, { reg: workers, agents: live, now, prOf }),
      denied: deniedOnTimeout(D, since),
      quiet: queuedQuiet(D, since),
      worktrees: regFail || repoFail ? { fail: regFail || repoFail } : leftBehind({ repos, live, workers }),
      learn: learnCount(join(configDir(), 'skills', 'onscope-audit', 'runs', 'learn.md'), since),
      settled: settledRows(now, deps.settled),
      markFail,
      unread,
    };
    // A section that left a repo out says so, never "none"; its merged PRs unread also keep the mark.
    if (unread.length) for (const k of ['merged', 'open', 'red', 'worktrees']) s[k] = { ...s[k], fail: [s[k].fail, `${skipped} repo อ่านไม่ได้ (บรรทัด FAIL ด้านบน)`].filter(Boolean).join('; ') };
  } finally {
    gitDeadline(undefined); // #1122: a throw never leaves the deadline set for an in-process caller
  }
  const scheduled = o.since === undefined && o.out === undefined;
  const keep = !!markFail || WINDOWED.some((k) => s[k].fail);
  let text = render(s, { since, now });
  if (keep && scheduled) text += `\nบางส่วนอ่านไม่ได้: รายงานถัดไปเริ่มจากเวลาเดิมอีกครั้ง\n`;
  const file = o.out ?? join(D, OUT);
  // Whole or not at all: a reader never sees half a report; a new file is 0600 whatever the old one was.
  const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.tmp`);
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
  if (scheduled && !keep) writeJsonAtomic(join(D, MARK), { lastAt: new Date(now).toISOString() });
  process.stdout.write(`${file}\n`);
}

// argv[1] by its real path: node loads the module by its real one, and the launchd job names it through the install
// record's path, which may run through a link (gemini review of #1014: a linked path ran nothing and exited 0).
if (import.meta.url === pathToFileURL(realOr(process.argv[1] ?? '')).href) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`morning-report: FAIL ${first(err)}\n`);
    process.exit(1);
  }
}
