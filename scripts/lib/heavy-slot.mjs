// Heavy-check slots (#481): at most `limit` heavy checks (a full test suite, a build) run at once on the machine; the
// rest wait in a first-come queue and say what they wait for. Eight workers once ran ~6 full suites and builds at once:
// load 40-68 on 8 cores, the desktop froze and one check was reaped for low memory.
// One file, <config>/onscope/heavy-slots.json, read and written under its lock (lock.mjs withLock):
//   { "limit": 2, "holders": [entry…], "waiting": [entry…] }, entry = { id, pid, start, label, cwd, since, seen }
// A holder or waiter whose process is gone, or whose pid now runs another process (its ps start time differs), is
// dropped at the next look, so a killed check frees its slot; a waiter whose last look ("seen", epoch ms) is over 30 s
// old loses its place and queues again at the back when it looks next. The limit: ONSCOPE_HEAVY_SLOTS (this process only), else
// the file's "limit", else 2; 0 turns the queue off. Run as a script: `heavy-slot.mjs` shows the slots,
// `heavy-slot.mjs limit <n>` sets the machine's limit.
// Memory (#1133): a worker ran two speech-recognition jobs of 6-7 GB at once on a 16 GB Mac and swap froze the desktop.
// So any heavy command queues too, with `heavy-slot.mjs run [--label <text>] [--low-wait <minutes>] -- <command> [args…]`,
// and a free slot is taken only while free memory is at or above the floor (ONSCOPE_HEAVY_FLOOR, else the file's
// "floor", else 15 percent;
// 0 turns it off; `heavy-slot.mjs floor <n>` sets it), and not within SETTLE_MS of the newest holder's start, whose
// memory is not in yet (two jobs started together would both pass the check). A job with no holder ahead to wait for
// runs after LOW_WAIT_MS of low memory and says so, so another app's memory never holds the queue shut for good.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, freemem, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, writeJsonAtomic } from './io.mjs';
import { withLock } from './lock.mjs';
import { dataDir, real } from './paths.mjs';
import { sameStart } from './proc.mjs';
import { alive, quiet, readStarts } from './sessions.mjs';

export const DEFAULT_LIMIT = 2;
const MAX_LIMIT = 64;
const STALE_WAIT_MS = 30_000; // 15 missed polls at the default 2 s
export const slotFile = () => join(dataDir(), 'heavy-slots.json');

export const DEFAULT_FLOOR = 15; // percent free; the frozen Mac of #1133 was at 8
const SETTLE_MS = 20_000;
const LOW_WAIT_MS = 10 * 60_000;

const validLimit = (v) => /^\d+$/.test(String(v)) && Number(v) <= MAX_LIMIT;
const validFloor = (v) => /^\d+$/.test(String(v)) && Number(v) <= 100;

// Free memory in percent, or null when it cannot be read (then the floor holds nothing back). On macOS the kernel's
// own figure, which memory_pressure prints as "free percentage": os.freemem() there counts only unused pages and read
// 1.6 of 16 GB on a Mac at 82% free. Elsewhere os.freemem(), which is MemAvailable on Linux.
export function freePct() {
  if (process.platform === 'darwin') {
    const r = spawnSync('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level'], { encoding: 'utf8', timeout: 5000 });
    const n = Number(String(r.stdout ?? '').trim());
    return r.status === 0 && /^\d+$/.test(String(r.stdout).trim()) && n <= 100 ? n : null;
  }
  const total = totalmem();
  return total > 0 ? Math.round((freemem() / total) * 100) : null;
}
const list = (v) => (Array.isArray(v) ? v.filter((e) => e && typeof e.id === 'string' && Number.isInteger(e.pid)) : []);

const raw = (file) => quiet(() => readJson(file), null);

// The file's state with every gone entry dropped. A file that is not JSON counts as empty, so a torn or hand-broken
// file never holds the queue shut. `starts` (ps start times) is read before the lock is taken, so a slow ps under load
// never holds the lock; an entry added since is judged by its pid alone until the next look.
function load(file, starts) {
  const r = raw(file);
  const st = {
    limit: validLimit(r?.limit) ? Number(r.limit) : undefined,
    floor: validFloor(r?.floor) ? Number(r.floor) : undefined,
    holders: list(r?.holders),
    waiting: list(r?.waiting),
  };
  const live = (e) => alive(e.pid) && sameStart(e.pid, e.start, starts) !== false;
  // A waiter that stopped looking (a paused process) loses its place, or it would hold the queue shut while alive.
  const looking = (e) => !(Number.isFinite(e.seen) && Date.now() - e.seen > STALE_WAIT_MS);
  st.holders = st.holders.filter(live);
  st.waiting = st.waiting.filter((e) => live(e) && looking(e));
  return st;
}
// fn(state) under the file's lock, the start times of the pids it names read first, outside the lock.
function locked(file, fn) {
  const r = raw(file);
  const starts = readStarts([...new Set([...list(r?.holders), ...list(r?.waiting)].map((e) => e.pid))]);
  return withLock(file, () => fn(load(file, starts)));
}

// The limit in force and where it comes from: ONSCOPE_HEAVY_SLOTS, else the file, else the default.
function limitOf(st, file) {
  const env = process.env.ONSCOPE_HEAVY_SLOTS;
  if (env !== undefined && env !== '') {
    if (!validLimit(env)) throw new Error(`ONSCOPE_HEAVY_SLOTS must be a whole number from 0 to ${MAX_LIMIT}; got "${env}"`);
    return { n: Number(env), from: 'ONSCOPE_HEAVY_SLOTS' };
  }
  return st.limit === undefined ? { n: DEFAULT_LIMIT, from: 'default' } : { n: st.limit, from: file };
}

// The free-memory floor in force, the same way: ONSCOPE_HEAVY_FLOOR, else the file, else the default.
function floorOf(st, file) {
  const env = process.env.ONSCOPE_HEAVY_FLOOR;
  if (env !== undefined && env !== '') {
    if (!validFloor(env)) throw new Error(`ONSCOPE_HEAVY_FLOOR must be a whole percent from 0 to 100; got "${env}"`);
    return { n: Number(env), from: 'ONSCOPE_HEAVY_FLOOR' };
  }
  return st.floor === undefined ? { n: DEFAULT_FLOOR, from: 'default' } : { n: st.floor, from: file };
}

const ago = (since) => (Number.isFinite(Date.parse(since)) ? `${Math.max(0, Math.round((Date.now() - Date.parse(since)) / 60000))} min` : '? min');
const who = (e) => `pid ${e.pid} ${e.label ?? '?'} in ${e.cwd ?? '?'}, ${ago(e.since)}`;

// Waits for a slot, then holds it until release() (or until this process ends). `say` gets one line when the wait
// starts and again whenever the holders change. Returns release, which is safe to call more than once.
// A holder puts its slot file in ONSCOPE_HEAVY_SLOT_HELD, so a check it runs (a role check whose test step is a suite
// that takes a slot too) runs inside the parent's slot instead of waiting on it forever.
// `freePct`, `settleMs` and `lowWaitMs` are the memory reading and the waits above, for a test to set.
export async function takeSlot({
  label, cwd = process.cwd(), say = (l) => process.stderr.write(`${l}\n`), pollMs = 2000,
  freePct: readFree = freePct, settleMs = SETTLE_MS, lowWaitMs = LOW_WAIT_MS,
} = {}) {
  const file = slotFile();
  if (process.env.ONSCOPE_HEAVY_SLOT_HELD === file) return () => {};
  const me = { id: randomUUID(), pid: process.pid, start: '', label: String(label), cwd, since: new Date().toISOString() };
  let lowSince = null; // when this one, first in line with no holder, began to wait on low memory
  // Why a slot this one's count allows is still held back: the newest holder has not settled, or memory is low.
  const memoryHold = (st, pos) => {
    const floor = floorOf(st, file).n;
    if (floor === 0) return null;
    const newest = Math.max(0, ...st.holders.map((e) => Date.parse(e.since) || 0));
    if (Date.now() - newest < settleMs) return { why: 'settle', text: "waits for the newest job's memory to settle" };
    const pct = readFree();
    if (pct === null || pct >= floor) return null;
    const hold = { why: 'memory', text: `waits for free memory (${pct}% free, floor ${floor}%)` };
    if (st.holders.length || pos > 0) {
      lowSince = null; // a heavy job of ours holds memory, or one ahead goes first: the lone wait starts over after
      return hold;
    }
    lowSince ??= Date.now();
    if (Date.now() - lowSince < lowWaitMs) return hold;
    return { why: 'forced', text: `free memory still ${pct}%, under the ${floor}% floor, with no other heavy job running` };
  };
  // One look under the lock: join the queue (or refresh this waiter's place) and take a slot when it is this one's turn.
  const look = (st) => {
    const limit = limitOf(st, file).n;
    if (limit === 0) {
      // Off: leave the queue if this one was in it; else write nothing (a run with the queue off never makes the file).
      const left = st.waiting.filter((e) => e.id !== me.id);
      if (left.length !== st.waiting.length) writeJsonAtomic(file, { ...st, waiting: left });
      return { off: true };
    }
    me.seen = Date.now();
    let pos = st.waiting.findIndex((e) => e.id === me.id);
    if (pos < 0) pos = st.waiting.push(me) - 1; // first look, or back after losing its place
    else Object.assign(st.waiting[pos], { seen: me.seen, start: me.start });
    let hold = pos < limit - st.holders.length ? memoryHold(st, pos) : null;
    if (!hold) lowSince = null;
    const forced = hold?.why === 'forced' ? hold : null;
    if (forced) hold = null;
    const granted = pos < limit - st.holders.length && !hold;
    if (granted) {
      st.waiting.splice(pos, 1);
      st.holders.push({ ...me, since: new Date().toISOString() });
    }
    writeJsonAtomic(file, st);
    return { granted, st, limit, pos, hold, forced };
  };
  let told = '';
  for (;; await new Promise((res) => setTimeout(res, pollMs))) {
    // No start time yet (ps failed): try again each look, so a pid given out again is still caught once one is read.
    me.start ||= readStarts([process.pid]).get(process.pid) ?? '';
    let r;
    try {
      r = locked(file, look);
    } catch (e) {
      if (!e.locked) throw e;
      continue; // the lock wait ran out under load: look again next time, never fail the check for it
    }
    if (r.off) return () => {};
    if (r.granted) {
      if (r.forced) say(`heavy-check slot taken: ${r.forced.text}; ${label} runs now`);
      else if (told) say(`heavy-check slot taken: ${label} runs now`);
      process.env.ONSCOPE_HEAVY_SLOT_HELD = file;
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        delete process.env.ONSCOPE_HEAVY_SLOT_HELD;
        try {
          locked(file, (st) => {
            st.holders = st.holders.filter((e) => e.id !== me.id);
            st.waiting = st.waiting.filter((e) => e.id !== me.id);
            writeJsonAtomic(file, st);
          });
        } catch (e) {
          say(`heavy-check slot not released (${e.message}); it frees itself once this process ends`);
        }
      };
    }
    const line = `heavy-check slots: ${r.st.holders.length} of ${r.limit} in use (${r.st.holders.map(who).join('; ')}); ${r.pos} ahead of you; ${label} ${r.hold?.text ?? 'waits'}`;
    const key = r.st.holders.map((e) => e.id).join() + `|${r.pos}|${r.hold?.why ?? ''}`;
    if (key !== told) say(line);
    told = key;
  }
}

// The slots as text, for a person.
export function describe() {
  const file = slotFile();
  const st = locked(file, (st) => st);
  const limit = limitOf(st, file);
  const lines = [`heavy-check slots: ${st.holders.length} of ${limit.n} in use (limit: ${limit.from})`];
  for (const e of st.holders) lines.push(`  running: ${who(e)}`);
  for (const e of st.waiting) lines.push(`  waiting: ${who(e)}`);
  const floor = floorOf(st, file);
  const pct = freePct();
  lines.push(`  free memory floor: ${floor.n}% (${floor.from}), now ${pct === null ? 'unknown' : `${pct}%`} free`);
  return lines.join('\n');
}

export function setLimit(n) {
  if (!validLimit(n)) throw new Error(`the limit must be a whole number from 0 to ${MAX_LIMIT} (0 turns the queue off); got "${n}"`);
  const file = slotFile();
  locked(file, (st) => writeJsonAtomic(file, { ...st, limit: Number(n) }));
}

export function setFloor(n) {
  if (!validFloor(n)) throw new Error(`the floor must be a whole percent from 0 to 100 (0 turns it off); got "${n}"`);
  const file = slotFile();
  locked(file, (st) => writeJsonAtomic(file, { ...st, floor: Number(n) }));
}

const USAGE = 'usage: heavy-slot.mjs [limit <n> | floor <percent> | run [--label <text>] [--low-wait <minutes>] -- <command> [args…]]';

// `run [--label <text>] [--low-wait <minutes>] -- <command> [args…]`: waits for a slot (--low-wait: LOW_WAIT_MS for this
// run, for a caller whose own time limit is shorter), runs the command (no shell) with this process's
// input and output, and exits with its code (128 + the signal's number when a signal ended it). A signal sent to this
// process goes on to the command. The slot frees when the command ends, or when this process dies.
async function run(args) {
  let label;
  let low;
  if (args[0] === '--label') [, label, ...args] = args;
  if (args[0] === '--low-wait') [, low, ...args] = args;
  if (args[0] !== '--' || args.length < 2 || (label !== undefined && !label) || (low !== undefined && !/^[1-9]\d*$/.test(low))) throw new Error(USAGE);
  const cmd = args.slice(1);
  const release = await takeSlot({ label: label ?? cmd.join(' ').slice(0, 80), ...(low && { lowWaitMs: Number(low) * 60_000 }) });
  const child = spawn(cmd[0], cmd.slice(1), { stdio: 'inherit' });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => child.kill(sig));
  const code = await new Promise((res) => {
    child.on('error', (e) => {
      process.stderr.write(`heavy-slot: ${cmd[0]} did not start: ${e.message}\n`);
      res(127);
    });
    child.on('exit', (c, sig) => res(c ?? 128 + (constants.signals[sig] ?? 0)));
  });
  release();
  process.exit(code);
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const [cmd, n, ...rest] = process.argv.slice(2);
  try {
    if (cmd === 'run') await run(process.argv.slice(3));
    else if (cmd === 'limit' && n !== undefined && !rest.length) setLimit(n);
    else if (cmd === 'floor' && n !== undefined && !rest.length) setFloor(n);
    else if (cmd !== undefined) throw new Error(USAGE);
    process.stdout.write(`${describe()}\n`);
  } catch (e) {
    process.stderr.write(`heavy-slot: ${e.message}\n`);
    process.exit(1);
  }
}
