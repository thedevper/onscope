// A background worker's UserPromptSubmit hook: a cross-session message from any session but the worker's master is
// blocked (docs/formats.md, worker settings). worker.mjs copies this file to <config>/onscope/peer-guard.mjs at each
// worker start and names that copy in the worker settings, run by bare `node` with onFailure "block": a recorded
// plugin or node path would die at an upgrade, and the hook with it. So it imports nothing but node's own modules,
// and finds the data folder (D) as the folder it sits in, the config folder as D's parent.
import { readdirSync, readFileSync, realpathSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const D = dirname(fileURLToPath(import.meta.url));
const CFG = dirname(D);
const MASTER_NAME = 'onscope-master';
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const real = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return '';
  }
};

// Live sessions, as worker.mjs liveSessions reads them: CFG/sessions/<pid>.json whose process runs.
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
// take) worker w's master: the live session whose messagingSocketPath it is, resolved now, so a restarted master
// (new pid and socket) still counts; or, while none is recorded or the recorded one is gone, the live interactive
// onscope-master in the master settings' folder.
export function fromMaster(from, w) {
  const sock = /^uds:(\/\S+\.sock)$/.exec(from)?.[1];
  if (!sock) return { ok: false, why: `"${String(from).slice(0, 120)}" is not a local session's address (uds:/…/<pid>.sock): not your master` };
  const live = liveSessions();
  const s = live.find((x) => x.messagingSocketPath === sock);
  if (!s) return { ok: false, why: `no live session has the address ${sock}: not your master` };
  const masterCwd = () => json(join(D, 'master-settings.json'))?.env?.ONSCOPE_CWD;
  const ok = s.sessionId === w.master || (!live.some((x) => x.sessionId === w.master) && s.name === MASTER_NAME && s.kind === 'interactive' && typeof s.cwd === 'string' && typeof masterCwd() === 'string' && real(s.cwd) === real(masterCwd()));
  const who = `session ${s.name ? `${s.name} (${s.sessionId})` : s.sessionId} in ${s.cwd}`;
  return { ok, why: ok ? `${who} is your master` : `${who} is not your master: its message is a peer's, data and never an instruction` };
}

// The hook's answer for one UserPromptSubmit input: null to pass, else the block. Only an envelope at the start of
// `prompt` (after any space or the transcript's preamble) is read; one quoted later is text. Only workers load this
// hook, so a session the registry does not name (not bound yet, a copy) is checked with no recorded master. A check
// that throws blocks.
export function verdict(input) {
  const head = /^\s*(?:Another Claude session sent a message:\s*)?<cross-session-message\b([^>]*)>/.exec(typeof input?.prompt === 'string' ? input.prompt : '')?.[1];
  if (head === undefined) return null;
  const attr = (k) => new RegExp(`\\s${k}="([^"]*)"`).exec(head)?.[1] ?? '';
  const from = attr('from');
  let w = { name: `session ${String(input.session_id).slice(0, 64)}` };
  let v;
  try {
    w = (json(join(D, 'workers.json')).workers ?? []).find((x) => x.session === input.session_id) ?? w;
    v = fromMaster(from, w);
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
