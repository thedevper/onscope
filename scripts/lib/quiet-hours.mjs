// Quiet hours for approvals (owner 2026-12-11; measured: 14 of 67 requests timed out, most between 00:00 and 03:00
// while the owner slept). broker.json `quietHours`, "HH:MM-HH:MM" in the machine's local time, or "off" (the default:
// onscope is a public plugin and its users' nights differ, so a machine turns it on, such as "00:00-08:00"). A worker's
// request that would wait for the owner inside it is answered at once with the time the owner is back and appended to
// D/quiet-queued.jsonl as kind "queued-quiet", never to missed.jsonl; the morning report lists them in one block. It
// approves nothing: every allow path of the broker runs before it, as outside quiet hours.
// Node built-ins and missed-rows.mjs (no imports) only: the broker loads this file.
import { appendFileSync, closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { linesOf } from './missed-rows.mjs';

export const QUIET_FILE = 'quiet-queued.jsonl';
const KIND = 'queued-quiet';
const SPEC = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

// The window as minutes from local midnight, { start, end, text }, or null for "off" or no key. Anything else throws,
// as a bad timeoutSeconds does, so the broker denies with the reason instead of guessing a window.
export function quietWindow(value = 'off') {
  if (value === 'off') return null;
  const m = typeof value === 'string' ? SPEC.exec(value) : null;
  if (!m) throw new Error('broker.json quietHours must be "HH:MM-HH:MM" (local time, 24-hour) or "off"');
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = Number(m[3]) * 60 + Number(m[4]);
  if (start === end) throw new Error('broker.json quietHours must start and end at different times ("off" turns it off)');
  return { start, end, text: value };
}

// Whether `date` (local time) is inside the window: from start up to but not including end; a window whose end is
// before its start runs across midnight.
export function inQuiet(win, date) {
  if (!win) return false;
  const t = date.getHours() * 60 + date.getMinutes();
  return win.start < win.end ? t >= win.start && t < win.end : t >= win.start || t < win.end;
}

// The window's next end after `date`, as a Date in local time (the day's end, or tomorrow's when it has passed).
export function quietEnd(win, date) {
  const end = new Date(date.getFullYear(), date.getMonth(), date.getDate(), Math.floor(win.end / 60), win.end % 60);
  if (end <= date) end.setDate(end.getDate() + 1);
  return end;
}

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
// #1181: the held call's ref, from its exact-call key (missed.mjs callKey: tool, folder and input), so an owner's yes on
// a question naming it lets that call through and no other (broker.mjs quietYes).
export const callRef = (key) => `q-${String(key).slice(0, 12)}`;
export const quietAnswer = (win, ref) => `The owner is away until ${hhmm(win.end)} (quiet hours ${win.text}), so this call did not run and was not shown to the owner; it is no timeout and no deny by the owner. Put it in your thread's waiting_on_owner, naming the call, carry on with other work that does not need it, and ask again after ${hhmm(win.end)}. The master asks the queued calls together when the owner is back. ${ref ? 'A yes the owner types in your own session lets this call through only once worker.mjs --approved records it on an [อนุมัติ] question naming its ref (below)' : 'If the owner types a yes in your own session, it does not let this call through'}: the broker cannot tell the owner's words from any other text in a worker session. Tell the master in one line, naming the call; the master records the owner's yes (a push: a push grant, push-grant.mjs --grant, then run it as git push origin HEAD:<branch>; any other call: the master's --ask and the owner's answer), and then run the same call again.${ref ? ` The owner's yes on an [อนุมัติ] question lets this call through only when the question names its ref, (call ${ref}), such as "[อนุมัติ] <what the call does> (call ${ref}) [yes | not yet]" in your waiting_on_owner (the pane shows it; the owner may be awake) or in the master's --ask: once that yes is recorded (a pane press read with --approved, or the master's --approve), run the same call again, unchanged, within the hour; it runs once.` : ''}`;

// One line; a last line torn by a crash is ended first, so it never glues onto this record.
export const recordQuiet = (D, rec) => appendLine(join(D, QUIET_FILE), { ...rec, kind: KIND });
// #1181: approvals.jsonl's quiet-yes use goes through it too: glued onto a torn line it would not parse, and the yes
// would read as unused.
export function appendLine(file, rec) {
  let last;
  let fd;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    if (size) {
      const b = Buffer.alloc(1);
      readSync(fd, b, 0, 1, size - 1);
      last = b[0];
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  appendFileSync(file, `${last !== undefined && last !== 10 ? '\n' : ''}${JSON.stringify(rec)}\n`, { mode: 0o600 });
}

// The ledger's rows of kind queued-quiet since `since` (ms), and how many lines did not parse; a missing file is none,
// any other read error throws (the morning report says FAIL, never "none").
export function quietSince(D, since) {
  let text;
  try {
    text = readFileSync(join(D, QUIET_FILE), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { rows: [], torn: 0 };
    throw err;
  }
  // A line that does not parse, or has no id or time, is torn; one before the last row older than `since` was said by
  // an earlier report, so only those after it count (the ledger is append-only and never trimmed).
  const lines = text.split('\n').filter((l) => l.trim()).map((l) => linesOf(l)[0]);
  const old = lines.findLastIndex((r) => r && Date.parse(r.at) < since);
  // #1122: a call asked again inside the window was queued again: one row per call (worker and what), the newest.
  const rows = lines.filter((r) => r?.kind === KIND && Date.parse(r.at) >= since);
  const newest = new Map(rows.map((r) => [`${r.worker}\n${r.what}`, r]));
  return { rows: rows.filter((r) => newest.get(`${r.worker}\n${r.what}`) === r), torn: lines.slice(old + 1).filter((r) => !r).length };
}
