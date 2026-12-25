// The job list (docs/design/job-list.md): D/jobs.json holds one row per order of the owner, and only what no other file
// knows. Its state is worked out at each read from the files that hold it (workers.json, start-queue.json, ready.json,
// teammate.json), never stored, so a worker that vanished leaves its job "not started", never "done".
// The session start hook loads this file: it runs no process and reads those small files only.
import { basename, join } from 'node:path';
import { readJsonStrict, writeJsonAtomic } from '../../../../scripts/lib/io.mjs';
import { withLock } from '../../../../scripts/lib/lock.mjs';
import { alive } from '../../../../scripts/lib/sessions.mjs';
import { READY_FILE } from './ship.mjs';
import { PRIORITIES } from './start-gate.mjs';
import { TEAMMATE_FILE } from './teammate.mjs';

export const JOBS_FILE = 'jobs.json';
const VERSION = 1;
const TEXT_MAX = 500;
const SAID_MAX = 300;
const DAY_MS = 86_400_000;
const STARTING_MS = 15 * 60_000; // a start command is over by then (the queue's runner cuts one at 10 min)
const START_ROWS = 5; // jobs named at a session's start; the rest is a count

// Line breaks, tabs and control characters become a space. A zero-width mark stays: Thai text and a joined emoji hold them.
export const oneLine = (s) => String(s ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
// A why or a how as it is stored: a long one says that it was cut, and never ends in half a character.
const CUT = '… (cut)';
const keptSaid = (s) => {
  const said = oneLine(s);
  return said.length > SAID_MAX ? `${said.slice(0, SAID_MAX - CUT.length).replace(/[\uD800-\uDBFF]$/, '')}${CUT}` : said;
};
const listOr = (v) => v === undefined || Array.isArray(v);
const isJob = (j) => j && typeof j === 'object' && /^j\d+$/.test(j.id) && typeof j.repoPath === 'string' && typeof j.text === 'string' && listOr(j.after) && listOr(j.merged);

// A file that is not there holds no rows; one that cannot be read or has another shape is an error with its name, never
// an empty list.
function rowsOf(D, name, key, ok = (x) => x && typeof x === 'object') {
  const file = join(D, name);
  const got = readJsonStrict(file);
  if (got === undefined) return [];
  if (!Array.isArray(got?.[key]) || !got[key].every(ok)) throw new Error(`${file} could not be read as {"${key}": [rows]}`);
  return got[key];
}
// Another version is another onscope's file: its rows may mean something else, so it is refused, and never written over.
export function readJobs(D) {
  const file = join(D, JOBS_FILE);
  const got = readJsonStrict(file);
  if (got !== undefined && got?.version !== VERSION) throw new Error(`${file} could not be read as version ${VERSION} of the job list: its version is ${JSON.stringify(got?.version) ?? 'not given'}`);
  return rowsOf(D, JOBS_FILE, 'jobs', isJob);
}
const change = (D, fn) => withLock(join(D, JOBS_FILE), () => {
  const jobs = readJobs(D);
  const { rows, out } = fn(jobs);
  if (rows) writeJsonAtomic(join(D, JOBS_FILE), { version: VERSION, jobs: rows });
  return out;
});

const openJob = (jobs, id) => {
  const j = jobs.find((x) => x.id === id);
  if (!j) throw new Error(`no job ${oneLine(id).slice(0, 40)}: --jobs lists them`);
  if (j.closed) throw new Error(`${id} is closed already (${j.closed.as} ${j.closed.at}: ${j.closed.how})`);
  return j;
};
export const findJob = (D, id) => openJob(readJobs(D), id);

// Adds one order; the same words for the same project while it is open are the same job.
export function addJob(D, { text, repoPath, priority = 'normal', after = [], why, by, now = new Date() }) {
  const said = oneLine(text);
  if (!said.replace(/\p{C}/gu, '').trim()) throw new Error("--job-add takes the owner's words");
  if (said.length > TEXT_MAX) throw new Error(`--job-add takes the order in at most ${TEXT_MAX} characters, this is ${said.length}: keep the owner's words that say what is wanted`);
  return change(D, (jobs) => {
    const same = jobs.find((j) => !j.closed && j.repoPath === repoPath && j.text === said);
    if (same) return { out: { job: same, was: true } };
    for (const id of after) if (!jobs.some((j) => j.id === id)) throw new Error(`--after names ${oneLine(id).slice(0, 40)}, which is no job: nothing was added`);
    const job = { id: `j${Math.max(0, ...jobs.map((j) => Number(j.id.slice(1)))) + 1}`, repoPath, text: said, priority, ...(after.length ? { after } : {}), ...(oneLine(why) ? { why: keptSaid(why) } : {}), at: now.toISOString(), by: by || null };
    return { rows: [...jobs, job], out: { job, was: false } };
  });
}

// Gives job `id` to worker `name` of the project at `repoPath`, checked and written under one lock, so two sessions never
// start one job. `start`: a start does it before it makes anything, with its own pid, which holds the job until the worker is
// registered or queued; another open job under that name in that project is from an earlier worker and loses its link (it
// reads as not started, never as done with this one's work). Returns { job, needs, undo }: `undo` for a start that failed.
export function claimJob(D, id, { name, repoPath, start = false, now = new Date() }) {
  return change(D, (jobs) => {
    const job = openJob(jobs, id);
    if (job.repoPath !== repoPath) throw new Error(`${id} is an order for ${job.repoPath}, not ${repoPath}: add the part for this project as its own job`);
    const world = readWorld(D);
    const { state, note } = jobState(job, world);
    if (state === 'starts now' || (job.worker !== name && !FREE.includes(state))) throw new Error(`${id} is taken already: ${state} (${note})`);
    // That PR's merge would read as this job's.
    if (start && job.worker !== name && prWaits(world, { name, repoPath })) throw new Error(`a PR of ${name} still waits to be merged: give ${id} another --name`);
    const taken = start ? jobsOf(jobs, { name, repoPath }).filter((j) => j !== job) : [];
    const rows = jobs.map((j) => {
      if (j === job) return { ...unlinked(j), worker: name, linked: j.worker === name && j.linked ? j.linked : now.toISOString(), ...(start ? { starter: { pid: process.pid, at: now.toISOString() } } : {}) };
      return taken.includes(j) ? unlinked(j) : j;
    });
    const undo = () => change(D, (at) => ({ rows: at.map((j) => {
      const was = [job, ...taken].find((x) => x.id === j.id);
      if (!was || j.closed || (was === job ? j.starter?.pid !== process.pid : j.worker)) return j;
      return { ...unlinked(j), ...Object.fromEntries(['worker', 'linked', 'starter'].filter((k) => was[k]).map((k) => [k, was[k]])) };
    }) }));
    return { rows, out: { job, needs: state === 'waits for another job' ? note : '', undo } };
  });
}
// The start's worker is registered or queued by now, and that entry holds the job: the claim goes from the row.
export const claimOver = (D, id) => change(D, (jobs) => ({ rows: jobs.map((j) => {
  if (j.id !== id || j.starter?.pid !== process.pid) return j;
  const { starter: _s, ...rest } = j;
  return rest;
}) }));
// Whether the start that took job `j` still holds it. A time ahead of the clock is no claim, or it would hold for longer.
function startHolds({ starter }) {
  const age = Date.now() - Date.parse(starter?.at);
  return age >= 0 && age < STARTING_MS && alive(starter.pid);
}
const FREE = ['not started', 'waits for another job'];
const unlinked = ({ worker: _w, linked: _l, starter: _s, ...rest }) => rest;

export function closeJob(D, id, as, how, now = new Date()) {
  const said = keptSaid(how);
  if (!said) throw new Error(as === 'done' ? '--job-done takes the job and what shows it is done: --job-done <id> "<how>"' : '--job-drop takes the job and the reason: --job-drop <id> "<why>"');
  return change(D, (jobs) => {
    const job = { ...openJob(jobs, id), closed: { at: now.toISOString(), as, how: said } };
    return { rows: jobs.map((j) => (j.id === id ? job : j)), out: job };
  });
}

// The open jobs worker `name` of that project has. Same name in another project: another task.
export const jobsOf = (jobs, { name, repoPath }) => jobs.filter((j) => !j.closed && j.worker === name && j.repoPath === repoPath);
// Whether job `j` was its worker's by `before`, the time of the go, the done report or the hold: one given to it later is not
// shown done by them.
const linkedBy = (j, before) => Date.parse(j.linked) <= Date.parse(before);
// Whether a PR of job `j` was found merged while the worker in entry `w` ran and had the job: a merge from before its start or
// before it got the job is an earlier worker's.
export const mergeSeen = (j, w) => Date.parse(j.mergeSeen) >= Math.max(Date.parse(w.started), Date.parse(j.linked));
// Closes those as done: { closed, left }, `left` the ones linked after `before`, or with `ended`, the entry of a worker that
// ended, the ones with no merge of their own; they stay open. With `merged`, a PR's number, none is closed and it is kept on
// their rows instead.
export function closeJobsOf(D, w, how, { before, ended, merged, now = new Date() }) {
  if (!jobsOf(readJobs(D), w).length) return { closed: [], left: [] }; // most ends have no job: no lock, no file
  return change(D, (jobs) => {
    const mine = jobsOf(jobs, w);
    const done = mine.filter((j) => (ended ? mergeSeen(j, ended) : linkedBy(j, before)));
    const closed = { at: now.toISOString(), as: 'done', how: keptSaid(how) };
    const set = (j) => (merged ? { ...j, merged: [...new Set([...(j.merged ?? []), merged])], mergeSeen: now.toISOString() } : { ...j, closed });
    return { rows: jobs.map((j) => (done.includes(j) ? set(j) : j)), out: { closed: done, left: mine.filter((j) => !done.includes(j)) } };
  });
}

// What the other files say now, read once for a whole list.
export function readWorld(D) {
  return {
    jobs: readJobs(D),
    workers: rowsOf(D, 'workers.json', 'workers'),
    queue: rowsOf(D, 'start-queue.json', 'entries'),
    ready: rowsOf(D, READY_FILE, 'tasks').filter((x) => x.ready),
    teammate: rowsOf(D, TEAMMATE_FILE, 'rows'),
  };
}
const readyRow = (world, { name, repoPath }) => world.ready.find((x) => x.ready.worker === name && x.repoPath === repoPath)?.ready;
const teammateRow = (world, { name, repoPath }) => world.teammate.find((x) => x.worker === name && x.repoPath === repoPath);
// Whether an ended worker's PR still waits for someone's word or merge.
export const prWaits = (world, w) => Boolean(readyRow(world, w) ?? teammateRow(world, w));

// { state, note, next } of an open job. `asks(w)`: a worker's open questions; `next(w)`: its thread's next step; `runs(w)`:
// whether its session or run is alive, undefined when that could not be read. Without `runs` (a session's start, where no
// process may run) a worker's job is "with a worker", never "runs".
export function jobState(j, world, { asks = () => [], next = () => '', runs } = {}) {
  const at = { name: j.worker, repoPath: j.repoPath };
  const by = `worker ${j.worker}`;
  const pr = j.merged?.length ? `PR ${j.merged.map((n) => `#${n}`).join(', ')} of it is merged` : '';
  if (j.worker) {
    const w = world.workers.find((x) => x.name === j.worker && x.repoPath === j.repoPath);
    // A worker first: the runner takes a queued start's entry out only once its worker is registered.
    if (w) {
      const note = [by, pr].filter(Boolean).join('; ');
      const open = asks(w);
      if (open.length) return { state: 'waits for the owner', note: `${note}: ${cut(oneLine(open[0]), 160)}${open.length > 1 ? ` and ${open.length - 1} more` : ''}`, next: 'the owner answers it' };
      if (linkedBy(j, w.reported)) return { state: 'in review', note, next: `review its PR, then --go and --land ${j.worker}` };
      if (!runs) return { state: 'with a worker', note, next: '' };
      if (!w.session && w.kind !== 'headless') return alive(w.starter) ? { state: 'starts now', note, next: '' } : { state: 'not running', note: `the start of ${j.worker} was cut off`, next: `--end ${j.worker}, then ${startIt(j)}` };
      const up = runs(w);
      if (up === false) return { state: 'not running', note: `its ${note}`, next: w.kind === 'adopted' ? `--who ${j.worker} says how to reach the owner's session` : w.kind === 'headless' ? `read its report and its diff, then --end ${j.worker}` : `--wake ${j.worker} -- "<message>", or --end ${j.worker} and start it again` };
      return { state: 'runs', note: up === undefined ? `${note}; whether it runs could not be read` : note, next: cut(oneLine(next(w)), 160) };
    }
    const q = world.queue.find((x) => x.name === j.worker && (x.repoPath === undefined || x.repoPath === j.repoPath));
    if (q) return { state: 'waits for memory', note: `${by}: ${oneLine(q.why)}${q.repoPath === undefined ? ' (its queue entry names no project)' : ''}`, next: 'starts by itself once there is room' };
    if (startHolds(j)) return { state: 'starts now', note: by, next: '' };
    const r = readyRow(world, at);
    if (r && linkedBy(j, r.at)) return { state: 'ready', note: `PR #${r.pr} of ${j.worker} waits for the owner's word`, next: 'the owner says ship, then --ship' };
    const t = teammateRow(world, at);
    if (t && linkedBy(j, t.at)) return { state: 'ready', note: `PR #${t.pr} of ${j.worker} waits for a teammate's merge`, next: '--teammates' };
  }
  const needs = (j.after ?? []).filter((id) => world.jobs.some((x) => x.id === id && !x.closed));
  if (needs.length) return { state: 'waits for another job', note: needs.join(', '), next: `${startIt(j)} once ${needs.length > 1 ? 'they are' : 'it is'} done` };
  const dropped = (j.after ?? []).filter((id) => world.jobs.find((x) => x.id === id)?.closed?.as === 'dropped');
  const notes = [j.worker ? `${by} is gone, and nothing shows it done` : '', pr, dropped.length ? `it was to come after ${dropped.join(', ')}, which was dropped` : '', j.why ?? ''];
  return { state: 'not started', note: notes.filter(Boolean).join('; '), next: pr ? `look at what that PR did: --job-done ${j.id} '<what shows it>' if nothing is left, else ${startIt(j)}` : startIt(j) };
}
const startIt = (j) => `start it with --job ${j.id}`;

const byPriority = (jobs) => jobs.toSorted((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority)); // stable: first come first
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// --jobs: every open job by project, those closed in the last day, and what runs or waits with no job.
export function listText(world, readers, now = Date.now()) {
  const open = world.jobs.filter((j) => !j.closed);
  const recent = world.jobs.filter((j) => j.closed && now - Date.parse(j.closed.at) < DAY_MS);
  const lines = [open.length ? `${plural(open.length, 'open job')} in ${plural(new Set(open.map((j) => j.repoPath)).size, 'project')}` : 'no open job'];
  for (const repoPath of new Set([...open, ...recent].map((j) => j.repoPath))) {
    lines.push('', `${basename(repoPath)} (${repoPath})`);
    for (const j of byPriority(open.filter((x) => x.repoPath === repoPath))) {
      const { state, note, next } = jobState(j, world, readers);
      lines.push(`  ${j.id} (${j.priority}) ${state}${note ? `: ${note}` : ''}`, `    "${j.text}"`, ...(next ? [`    next: ${next}`] : []));
    }
    for (const j of recent.filter((x) => x.repoPath === repoPath)) lines.push(`  ${j.id} ${j.closed.as}: "${cut(j.text, 100)}" (${j.closed.how})`);
  }
  const named = (name, repoPath) => open.some((j) => j.worker === name && (repoPath === undefined || j.repoPath === repoPath));
  const loose = [...world.workers.filter((w) => !named(w.name, w.repoPath ?? null)).map((w) => `${w.name} (${basename(w.repoPath ?? '') || 'no repo'})`), ...world.queue.filter((q) => !named(q.name, q.repoPath)).map((q) => `${q.name} (waits for memory)`)];
  if (loose.length) lines.push('', `with no job: ${loose.join(', ')}. Add each one's order with --job-add, then --job <id> --worker <name>`);
  return `${lines.join('\n')}\n`;
}

// A few lines for the master at its session's start; '' when no job is open.
export function startText(D) {
  if (!readJobs(D).some((j) => !j.closed)) return '';
  const world = readWorld(D);
  const open = byPriority(world.jobs.filter((j) => !j.closed)).map((j) => ({ j, ...jobState(j, world) }));
  const count = new Map();
  for (const { state } of open) count.set(state, (count.get(state) ?? 0) + 1);
  const idle = open.filter((x) => x.state === 'not started');
  return [
    `Job list: ${plural(open.length, 'open order')} of the owner (${[...count].map(([s, n]) => `${n} ${s}`).join(', ')}). worker.mjs --jobs shows each one with its next step.`,
    ...idle.slice(0, START_ROWS).map(({ j, note }) => `- not started: ${j.id} (${basename(j.repoPath)}, ${j.priority}) "${cut(j.text, 100)}"${note ? `: ${cut(note, 120)}` : ''}`),
    ...(idle.length > START_ROWS ? [`- and ${idle.length - START_ROWS} more not started`] : []),
  ].join('\n');
}
