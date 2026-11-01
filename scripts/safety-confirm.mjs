// The owner's yes for loosening a safety switch, carried by hooks Claude Code already runs:
//   1. arm: the PreToolUse Bash hook (secret-scan.mjs) sees `safety.mjs preview` run and records
//      the session it runs in (safety.pending.json).
//   2. propose: preview names the request (scope, line, value, id) on that pending entry.
//   3. confirmPrompt: the UserPromptSubmit hook (journal.mjs) reads the owner's next prompt in that
//      session. A short yes adds a mark to safety.confirmed.json; any prompt clears the pending entry.
//   4. takeMark: `set --yes` for auto or off needs an unused, recent mark for exactly that request.
// Only Claude Code writes UserPromptSubmit input, from what a person typed; a tool result, a file or
// a subagent never reaches it. Same-user code can still write these files (the known limit).
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readJson, writeJsonAtomic } from './lib/io.mjs';
import { dataDir } from './lib/paths.mjs';

export const pendingPath = () => join(dataDir(), 'safety.pending.json');
export const marksPath = () => join(dataDir(), 'safety.confirmed.json');
const WINDOW = 15 * 60 * 1000;
const read = (path) => {
  try {
    const v = readJson(path);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};
export const readMarks = () => (Array.isArray(read(marksPath()).marks) ? read(marksPath()).marks : []);
const write = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeJsonAtomic(path, value);
};
const same = (a, b) => a?.scope === b.scope && a?.line === b.line && a?.to === b.to;

export function arm(input) {
  const command = input?.tool_input?.command;
  if (!input?.session_id || typeof command !== 'string' || !/safety\.mjs['"]?\s+preview\s/.test(command)) return;
  write(pendingPath(), { session: input.session_id, armed: Date.now() });
}

// True when a session armed this preview in the last minute, so the owner's next yes can confirm it.
export function propose(request) {
  const p = read(pendingPath());
  if (!p.session || !(Date.now() - p.armed < 60_000)) return false;
  write(pendingPath(), { ...p, request, at: Date.now() });
  return true;
}

const YES = new Set(['yes', 'y', 'yep', 'yeah', 'ok', 'okay', 'sure', 'confirm', 'confirmed', 'apply', 'apply it', 'do it', 'go ahead', 'yes please', 'ใช่', 'ยืนยัน', 'ตกลง', 'โอเค', 'ได้', 'ได้เลย', 'เอา', 'เอาเลย']);
export const isYes = (prompt) => YES.has(String(prompt ?? '').toLowerCase().replace(/(ครับ|ค่ะ|คะ|จ้า|นะ)+/g, '').replace(/[\s.!,]+$/u, '').trim());

export function confirmPrompt(input) {
  const p = read(pendingPath());
  if (!p.request || p.session !== input?.session_id) return;
  rmSync(pendingPath(), { force: true });
  if (!(Date.now() - p.at < WINDOW) || !isYes(input.prompt)) return;
  write(marksPath(), { marks: [...readMarks(), { ...p.request, at: new Date().toISOString() }].slice(-200) });
}

// The unused mark for this request, marked used; waits up to 3 s while a matching request is
// still pending (the UserPromptSubmit hook runs async). Undefined when the owner did not say yes.
export function takeMark(request) {
  const until = Date.now() + 3000;
  for (;;) {
    const marks = readMarks();
    const k = marks.findIndex((m) => same(m, request) && !m.used && Date.now() - Date.parse(m.at) < WINDOW);
    if (k >= 0) {
      marks[k] = { ...marks[k], used: true };
      write(marksPath(), { marks });
      return marks[k];
    }
    if (Date.now() > until || !same(read(pendingPath()).request, request)) return undefined;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
}

// Whether a log entry's request carries the owner's yes.
export const marked = (entry, marks = readMarks()) => marks.some((m) => m.request === entry.request && same(m, entry));
