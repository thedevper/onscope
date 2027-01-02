// UserPromptSubmit hook of the master (issue #415; #823: it also shows the missed ledger, scripts/missed.mjs): a master whose mods were unloaded (a Claude Code update installed in
// the background, a lost mod host) has no pane and runs no mod code, so the pane's own life log (#402) cannot say so.
// This hook can: only the mod writes D/pane-events.jsonl (mods/master-pane.tsx), poll.start when its poll starts and
// poll.alive every 10 minutes after, so a newest line older than STALE_MS means the mod stopped. Then one line of
// context tells the master to tell the owner the way back. Silent in any other session, and when the pane is alive.
// Any line counts, not only poll.alive and poll.start: each proves the mod ran then, and a pane from before the
// heartbeat (0.4.5, which logs no poll lines) still counts while it logs anything.
// In a session that hands work to workers by its own record it says that session's news instead (scripts/session-notice.mjs).
// Cheap: hooks.json runs node only when ONSCOPE_MASTER is set, in a session with its own record, or in a desktop session on a machine whose
// master-session.json is a desktop master's (#591: it has no ONSCOPE_MASTER; masterSince tells it apart by id), and
// only each file's last TAIL bytes are read.
// Two live masters write the one log (#457), so the pane stamps its heartbeat with its session id (`master`): only this
// master's own newest stamped line counts, and another master's fresh lines never hide this one's lost pane. An
// unstamped line counts only for a caller that names no session: a stray older master's pane, from before the stamps,
// once kept a dead pane looking alive (#753). The pane this hook ships with always stamps.
// A Mac waking from sleep can see a stale log for the seconds before the pane's next tick writes; the line says to
// ignore it when the pane is on screen.
import { closeSync, fstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readStdin, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { isOrcaNotice } from '../../../scripts/lib/own-texts.mjs';
import { configDir, dataDir, pluginRoot } from '../../../scripts/lib/paths.mjs';
import { inOrca, inOrcaSession } from './lib/orca.mjs';

const ALIVE_MIN = 10; // ALIVE_MS in mods/master-pane.tsx: the poll logs poll.alive this often
export const STALE_MS = (ALIVE_MIN + 5) * 60_000; // and 5 to spare
export const GRACE_MS = 60_000; // a master just started: its pane has not logged poll.start yet
const TAIL = 1024 * 1024; // the real log wrote at most about 120 KB in 15 minutes (2026-11-21); a line is a few KB at most
const FILES = ['pane-events.jsonl', 'pane-events.1.jsonl']; // EVENTS and OLD_EVENTS of mods/lib/events.ts, newest first

// 'alive' when the line that judges the pane is from the last STALE_MS, 'stale' when older or no log at all, 'unknown'
// when the newest file has bytes but no line in its tail parses (never a notice on a log it cannot judge). The line
// that judges: this master's (`session`) newest stamped line; with no `session`, the newest line. 'never' when a
// `session` is named and no line of the tails is stamped with it: its pane never ran in this session (its mods did not
// load), so a restart is no cure. A pane that stamped and then went quiet for hours behind another master's busy log
// reads 'never' too, the safe side: the owner is told, nothing restarts.
export function paneState(D, now = Date.now(), session) {
  let newest;
  for (const name of FILES) {
    const lines = tailLines(join(D, name));
    if (lines === null && newest === undefined) return 'unknown';
    for (const l of lines ?? []) {
      newest ??= l.at;
      if (session && l.master === session) return l.at >= now - STALE_MS ? 'alive' : 'stale';
    }
  }
  if (session) return 'never';
  return newest >= now - STALE_MS ? 'alive' : 'stale';
}

// The whole lines in the file's final TAIL bytes that parse with a time, newest first ({ at, master }); undefined when
// missing or empty, null when it has bytes but none of them parse. Any other open error (a permission, a folder) is
// thrown: the hook logs it, no notice.
function tailLines(path) {
  let fd;
  try {
    fd = openSync(path, 'r');
  } catch (err) {
    if (err.code === 'ENOENT') return undefined; // missing: the older file, or none
    throw err;
  }
  try {
    const size = fstatSync(fd).size;
    if (size === 0) return undefined; // just turned over
    const len = Math.min(TAIL, size);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const out = [];
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const e = JSON.parse(lines[i]);
        const at = Date.parse(e.at);
        if (Number.isFinite(at)) out.push({ at, master: e.master });
      } catch {} // blank, torn by an append in flight, or cut by the tail (a line cut mid-way never parses)
    }
    return out.length ? out : null;
  } finally {
    closeSync(fd);
  }
}

const RESTART = join(pluginRoot(), 'skills/master/scripts/restart.mjs');
const GONE = `onscope: the master pane has logged nothing to pane-events.jsonl for ${STALE_MS / 60_000} minutes or more, though its poll logs poll.alive every ${ALIVE_MIN}, so its mods are likely unloaded and no toast, kept answer or wake goes out (a Claude Code update in the background, or a resume of a big transcript). Unless the pane is open and updating:`;
// No /master-pane or /restart for the owner to type (#753): a master that lost its mods gets them back only from a new
// session, and a resume of its big transcript is what lost them, so the master starts a fresh one, once the owner
// says yes (#1239: they may be typing), where restart.mjs --self really starts one (tmux, cmux, an Orca tab whose
// orca-bridge takes --fresh, #1278; elsewhere it skips).
export const NOTICE = `${GONE} tell the owner in one line, before the rest of your reply, that the master's background poll stopped and ask whether to start a fresh master now; only on the owner's yes, write your handoff to your thread (master skill) and run \`node "${RESTART}" --self --thread <that thread>\`, a new session with the mods, not a resume (add \`--owner-asked\`: the owner's last message was that yes; an unsent draft still stops it). Where that skips: ask the owner in one line to quit this master and open a new master session, not a resume of this one.`;
// In an Orca tab with an older orca-bridge, or none, restart.mjs --self cannot start a fresh master (it resumes the
// conversation, or skips), in an Orca chat it cannot restart at all (#864: the shared inOrcaSession reads both), and a
// desktop master has no restart: there only the owner can start a fresh one. Orca counts with a TMUX set too, since a
// TMUX inherited from elsewhere (#669) sends restart.mjs down its Orca way.
export const OWNER_NOTICE = `${GONE} ask the owner in one line, before the rest of your reply, to quit this master and open a new master session, not a resume of this one. Do not run restart.mjs for it: here it cannot start a fresh master (it would resume this conversation, which is what loses the mods, or cannot restart at all).`;
// Never stamped in this session: its mods did not load at all, and a fresh session would fare the same.
export const NEVER_NOTICE = `onscope: the master pane has logged nothing in this session, so this master's mods did not load: no toast, kept answer or wake goes out, and /master-pane does not work. Unless the pane is open and updating: tell the owner so in one line, before the rest of your reply. Do not restart for it: a new session loads the same mods.`;

// The notice for a pane in `state`, in a master with environment `env`; undefined when none is due. `orcaFresh`: whether
// the installed orca-bridge can start a fresh master in an Orca tab (restart.mjs orcaTakesFresh).
export function noticeFor(state, env, orcaFresh = false) {
  if (state === 'never') return NEVER_NOTICE;
  if (state !== 'stale') return undefined;
  return !env.ONSCOPE_MASTER || (inOrcaSession(env) && !(orcaFresh && inOrca(env.TERM_PROGRAM))) ? OWNER_NOTICE : NOTICE;
}
// Read only when it decides the notice: this hook runs at every prompt. What cannot be read is no: the owner is asked.
async function orcaFreshHere(state, env) {
  if (state !== 'stale' || !env.ONSCOPE_MASTER || !inOrca(env.TERM_PROGRAM)) return false;
  try {
    const { orcaScript, orcaTakesFresh, orcaVersion } = await import('./restart.mjs');
    const script = orcaScript(configDir());
    return Boolean(script) && orcaTakesFresh(orcaVersion(script));
  } catch (err) {
    process.stderr.write(`onscope pane-watch: orca-bridge's version could not be read (${err.message})\n`);
    return false;
  }
}

// One notice per master session (#753): a master told to restart that did not (a skip, a refusal) is not told again
// at every prompt, and nothing counts restarts. TOLD records the last session told; a record that cannot be written
// downgrades the notice to the owner's, so a failed write never repeats a restart.
const TOLD = 'pane-watch-told.json';
export function toldAlready(D, session) {
  try {
    return JSON.parse(readFileSync(join(D, TOLD), 'utf8')).session === session;
  } catch {
    return false; // none yet, or torn: tell
  }
}

// When this session became the master, or undefined when it is not the master. The master by its verified key: the
// session id master-start.mjs records in D/master-session.json with the time, only from the foreground claude a
// master start line runs. A session that merely inherits ONSCOPE_MASTER (a worker, a background session, a
// `claude -p` run from the master, issue #401) has another id.
export function masterSince(D, sessionId) {
  if (!sessionId) return undefined;
  let rec;
  try {
    rec = JSON.parse(readFileSync(join(D, 'master-session.json'), 'utf8'));
  } catch {
    return undefined; // no record: no master set up here
  }
  return rec.sessionId === sessionId ? Date.parse(rec.at) : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const input = await readStdin();
  try {
    const D = dataDir();
    const now = Date.now();
    // undefined (not the master) and NaN (a record with no time) both fail the compare: no notice.
    const since = masterSince(D, input.session_id);
    const state = since < now - GRACE_MS && !toldAlready(D, input.session_id) ? paneState(D, now, input.session_id) : undefined;
    let notice = noticeFor(state, process.env, await orcaFreshHere(state, process.env));
    if (notice) {
      try {
        writeJsonAtomic(join(D, TOLD), { session: input.session_id, at: new Date(now).toISOString() });
      } catch (err) {
        process.stderr.write(`onscope pane-watch: ${err.message}\n`);
        if (notice === NOTICE) notice = OWNER_NOTICE;
      }
    }
    // #823: the owner's prompt in the master chat shows the requests denied unanswered since the last one (missed.mjs).
    let missed = '';
    // The master by its recorded id (a record with no time still names it). A task notification and a peer's message reach this hook as prompts too (measured in a master's journal), and so does Orca's mail notice (#1409): only the
    // owner's own prompt shows the block and marks it seen.
    if (since !== undefined && !/^\s*<(?:task-notification|cross-session-message)\b/.test(String(input.prompt ?? '')) && !isOrcaNotice(input.prompt)) {
      try {
        missed = (await import('../../../scripts/missed.mjs')).catchUp(D, writeJsonAtomic);
      } catch (err) {
        process.stderr.write(`onscope pane-watch: the missed ledger could not be read (${err.message})\n`);
      }
    }
    // A session with its own record has no pane: the news of its own workers instead (docs/design/any-session.md, PR 3).
    const own = since === undefined ? (await import('../../../scripts/session-notice.mjs')).noticeText(input, { D }) : '';
    const context = [notice, missed, own].filter(Boolean).join('\n\n');
    if (context) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: context } }));
  } catch (err) {
    process.stderr.write(`onscope pane-watch: ${err.message}\n`); // never fails the prompt
  }
}
