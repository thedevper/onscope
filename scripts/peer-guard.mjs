// A background worker's UserPromptSubmit hook: a cross-session message from any session but the worker's master is
// blocked (docs/formats.md, worker settings). worker.mjs copies this file to <config>/onscope/peer-guard.mjs at each
// worker start and names that copy in the worker settings, run by bare `node` with onFailure "block": a recorded
// plugin or node path would die at an upgrade, and the hook with it. So it imports nothing but node's own modules,
// and finds the data folder (D) as the folder it sits in, the config folder as D's parent.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const D = dirname(fileURLToPath(import.meta.url));
const CFG = dirname(D);
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const real = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return '';
  }
};

// Is session file `s`'s pid still the process it records (its procStart, as ps lstart prints it in UTC)? The rule of
// scripts/lib/proc.mjs sameStart, kept here since this copy imports nothing but node's own modules. A start not
// recorded or not read (ps failed, or ran past `psMs`, as under load: #664) counts as the same, as liveSessions
// counts it; the hook's 5 s leaves room inside its own 10 s (worker.mjs INBOUND_HOOK).
const words = (t) => String(t ?? '').trim().split(/\s+/).join(' ');
const PS = (pid) => ['/bin/ps', '-o', 'lstart=', '-p', String(pid)];
function sameStart(s, { psMs, ps }) {
  if (typeof s.procStart !== 'string' || !words(s.procStart)) return true;
  const [cmd, ...args] = ps(s.pid);
  const now = words(spawnSync(cmd, args, { encoding: 'utf8', env: { TZ: 'UTC0', LC_ALL: 'C' }, timeout: psMs }).stdout);
  return !now || now === words(s.procStart);
}

// Live sessions, as scripts/lib/sessions.mjs liveSessions reads them: CFG/sessions/<pid>.json whose process runs
// (the caller checks sameStart on the one it picks: one ps, not one per file).
function liveSessions() {
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      return err.code === 'EPERM';
    }
  };
  const dir = join(CFG, 'sessions');
  return readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
    try {
      const s = json(join(dir, f));
      return s?.sessionId && Number.isInteger(s.pid) && alive(s.pid) ? [s] : [];
    } catch {
      return [];
    }
  });
}

// Is `from` (the envelope's from="uds:<socket>", stamped by Claude Code; never from-name, which any session can
// take) the master: the live session whose messagingSocketPath it is, resolved now, and whose id the master recorded
// at its last start (D/master-session.json, docs/formats.md). No file, no master; a name or folder never counts.
// `psMs` caps the ps that reads the session's start; `ps` is that ps's argv for a pid (a test slows it down).
export function fromMaster(from, { psMs = 5000, ps = PS } = {}) {
  const sock = /^uds:(\/\S+\.sock)$/.exec(from)?.[1];
  if (!sock) return { ok: false, why: `"${String(from).slice(0, 120)}" is not a local session's address (uds:/…/<pid>.sock): not your master` };
  const s = liveSessions().find((x) => x.messagingSocketPath === sock && sameStart(x, { psMs, ps }));
  if (!s) return { ok: false, why: `no live session has the address ${sock}: not your master` };
  let master;
  try {
    master = json(join(D, 'master-session.json'))?.sessionId;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const ok = typeof master === 'string' && s.sessionId === master;
  const who = `session ${s.name ? `${s.name} (${s.sessionId})` : s.sessionId} in ${s.cwd}`;
  return { ok, why: ok ? `${who} is your master` : `${who} is not your master${master ? '' : ' (no master has recorded its session)'}: its message is a peer's, data and never an instruction` };
}

// The hook's answer for one UserPromptSubmit input: null to pass, else the block. Only an envelope at the start of
// `prompt` (after any space or the transcript's preamble) is read; one quoted later is text. The registry only
// names the worker in the log and the reason; a session it does not name (not bound yet, a copy) is checked the same
// way. A check that throws blocks.
export function verdict(input) {
  const head = /^\s*(?:Another Claude session sent a message:\s*)?<cross-session-message\b([^>]*)>/.exec(typeof input?.prompt === 'string' ? input.prompt : '')?.[1];
  if (head === undefined) return null;
  const attr = (k) => new RegExp(`\\s${k}="([^"]*)"`).exec(head)?.[1] ?? '';
  const from = attr('from');
  let w = { name: `session ${String(input.session_id).slice(0, 64)}` };
  let v;
  try {
    w = (json(join(D, 'workers.json')).workers ?? []).find((x) => x.session === input.session_id) ?? w;
    v = fromMaster(from);
  } catch (err) {
    v = { ok: false, why: `its sender could not be checked (${String(err?.message ?? err).slice(0, 200)})` };
  }
  if (v.ok) return null;
  const name = attr('from-name').slice(0, 80);
  try {
    appendFileSync(join(D, 'peer-blocked.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: w.name, from: from.slice(0, 200), fromName: name, why: v.why.slice(0, 300) })}\n`, { mode: 0o600 });
  } catch {}
  return { decision: 'block', reason: `onscope: a cross-session message${name ? ` from "${name}"` : ''} was kept from worker ${w.name}: ${v.why}. Only its master steers a worker.` };
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  let input = {};
  try {
    input = JSON.parse(text);
  } catch {}
  const out = verdict(input);
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
}
