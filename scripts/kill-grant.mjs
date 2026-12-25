#!/usr/bin/env node
// #1025: the master's kill grant (lib/kill-grant.mjs). Run by the master, through its shim <onscope data>/bin/kill-grant.mjs:
//   kill-grant.mjs --ask <pid>     reads the live process and prints the grant's id; nothing is granted yet
//   kill-grant.mjs --grant <id>    records it, only on the owner's own typed yes in the master transcript (ownerProof,
//                                  as push-grant.mjs --grant), with the id in that prompt or in the master's reply just
//                                  before it
//   kill-grant.mjs --list          the grants that stand now
// Only the master session asks or grants. The kill guard then lets the master's next `kill [-<signal>] <pid>` of exactly
// that process through once, within 10 minutes of the grant.
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readJson } from './lib/io.mjs';
import { grantRefusal } from './lib/master.mjs';
import { configDir, dataDir } from './lib/paths.mjs';
import { withLock } from './lib/lock.mjs';
import { transcriptFile } from './lib/wake.mjs';
import { GRANTS_FILE, GRANT_MS, grantsOf, killGrantId, liveGrants, neverWhy, openAsk, openAsks, processOf, record, sameProcess } from './lib/kill-grant.mjs';
import { grantsOf as pushGrantsOf, openAsks as pushAsks } from './lib/push-grant.mjs';
import { entries, ownerProof, queued } from '../skills/master/scripts/lib/approve.mjs';
import { textOf } from './safety-confirm.mjs';

const fail = (msg, code = 1) => {
  process.stderr.write(`kill-grant: ${msg}\n`);
  process.exit(code);
};

let o, rest;
try {
  ({ values: o, positionals: rest } = parseArgs({ options: { ask: { type: 'string' }, grant: { type: 'string' }, list: { type: 'boolean' } }, allowPositionals: true }));
} catch (err) {
  fail(err.message);
}
const modes = ['ask', 'grant', 'list'].filter((k) => o[k] !== undefined);
if (modes.length !== 1 || rest.length) fail('give one of --ask <pid>, --grant <id>, --list');

const real = (dir, what) => {
  try {
    return realpathSync.native(dir);
  } catch (err) {
    return fail(`the onscope ${what} folder ${dir} cannot be read (${err.code ?? err.message})`);
  }
};
const D = real(dataDir(), 'data');
const file = join(D, GRANTS_FILE);
const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
const ends = (r) => hhmm(Date.parse(r.at) + GRANT_MS);
const label = (r) => `pid ${r.pid} (uid ${r.uid}, started ${r.start} UTC): ${r.command.slice(0, 200)}`;

const masterSid = () => {
  // Any session: a recorded session is told so, not to restart a master it is not.
  const no = grantRefusal(D, process.env, readJson);
  if (no) fail(no);
  const sid = readJson(join(D, 'master-session.json'))?.sessionId;
  if (typeof sid !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(sid)) fail(`the master has not recorded its session id (${join(D, 'master-session.json')}): restart the master, then run this again`);
  return sid;
};
// Only the master's own session asks or grants: a worker's or another session's kill-grant.mjs is refused.
// Limit (#1122): a sub-agent of the master passes too. Its Bash gets the master's environment unchanged (the same
// CLAUDE_CODE_SESSION_ID and CLAUDE_PID, no agent variable; measured on Claude Code 2.1.352), so this CLI cannot tell
// it apart. It still needs the owner's typed yes naming the id for --grant, and the kill guard never lets a sub-agent
// spend a grant (the hook's agent_id).
const masterOnly = () => {
  const sid = masterSid();
  if (process.env.CLAUDE_CODE_SESSION_ID !== sid) fail('only the onscope master session asks for or records a kill grant; a worker asks the master in its thread. Nothing was asked');
  return sid;
};

if (o.ask !== undefined) {
  masterOnly();
  if (!/^[1-9]\d{0,9}$/.test(o.ask)) fail(`--ask takes one process id, a positive number: "${o.ask.slice(0, 40)}"`);
  let p;
  try {
    p = processOf(Number(o.ask));
  } catch (err) {
    fail(`${err.message}. Nothing was asked`);
  }
  if (!p) fail(`no process has pid ${o.ask}. Nothing was asked`);
  const never = neverWhy(p);
  if (never) fail(`${never}: never killed, grant or not. Nothing was asked`);
  const { pid, uid, start, command } = p;
  const id = killGrantId(p);
  const ask = withLock(file, () => {
    const open = openAsk(grantsOf(D), id);
    if (open) return open;
    const rec = { at: new Date().toISOString(), kind: 'ask', id, pid, uid, start, command };
    record(D, rec);
    return rec;
  });
  process.stdout.write(`${id} kill grant: one kill of ${label(ask)}, by the master's next kill <pid> or kill -<signal> <pid>, within 10 minutes of the grant.\nShow the owner this line with the id ${id} and ask for a yes typed here; on the yes, run kill-grant.mjs --grant ${id}. Open until ${ends(ask)}.\n`);
  process.exit(0);
}

if (o.grant !== undefined) {
  const sid = masterOnly();
  const id = o.grant;
  const recs = grantsOf(D);
  const ask = openAsk(recs, id);
  if (!ask) fail(`no open kill-grant ask ${id} (asked over 10 minutes ago, granted already, or never): run --ask again`);
  let p;
  try {
    p = processOf(ask.pid);
  } catch (err) {
    fail(`${err.message}. Nothing was granted`);
  }
  if (!sameProcess(ask, p)) fail(`pid ${ask.pid} is no longer the process asked for (${p ? 'another start time or command: the pid was reused' : 'it has ended'}). Nothing was granted`);
  const tf = transcriptOf(sid);
  if (!tf) fail(`no transcript of the master's session ${sid} under ${join(configDir(), 'projects')}. Nothing was granted`);
  const rows = entries(tf);
  // Every other id that waits now: the broker's requests, the open push-grant asks and the other kill-grant asks, so a
  // yes that names one of them, or follows a reply that showed several, is no yes for this one.
  const others = [...queued(D).map((r) => r.id), ...pushAsks(pushGrantsOf(D)).map((r) => r.id), ...openAsks(recs).map((r) => r.id)].filter((x) => x !== id);
  const name = `kill-${ask.pid}`;
  const proof = ownerProof(rows, id, name, Date.now(), { others });
  if (!proof.ok) fail(`not granted: ${proof.why}. Nothing was recorded`);
  if (!(Date.parse(proof.entry.timestamp) >= Date.parse(ask.at))) fail(`not granted: the owner's yes is from before this ask of ${id} (${hhmm(ask.at)}): show the owner the --ask line again and run this on their new yes. Nothing was recorded`);
  if (!idShown(rows, proof, id, ask.at)) fail(`not granted: the owner's yes ("${proof.text.slice(0, 80)}") does not name ${id}, nor does your reply just before it show it alone: show the owner the --ask line with ${id}, then run this again on their yes. Nothing was recorded`);
  const { pid, uid, start, command } = ask;
  const rec = { at: new Date().toISOString(), kind: 'grant', id, pid, uid, start, command, by: 'owner', via: 'master', master: sid, prompt: proof.text.slice(0, 200), promptAt: proof.entry.timestamp };
  const done = withLock(file, () => Boolean(openAsk(grantsOf(D), id)) && (record(D, rec), true));
  if (!done) fail(`${id} was granted meanwhile: nothing changed`);
  process.stdout.write(`granted ${id}: the master's next kill <pid> or kill -<signal> <pid> of ${label(ask)} runs once, as that one command alone, until ${ends(rec)}. Any other kill, pkill or killall, a changed process or a later kill still meets the kill guard as before.\n`);
  process.exit(0);
}

const lines = liveGrants(grantsOf(D)).map((g) => `${g.id} granted at ${hhmm(g.at)}, until ${ends(g)}: ${label(g)}`);
process.stdout.write(lines.length ? `${lines.join('\n')}\n` : 'no kill grant stands\n');
process.exit(0);

// The master's transcript: <config>/projects/<its cwd's folder>/<session>.jsonl, else any folder, as push-grant.mjs finds it.
function transcriptOf(sid) {
  const CFG = configDir();
  const own = transcriptFile(CFG, sid, process.cwd());
  if (own && existsSync(own)) return own;
  const dir = join(CFG, 'projects');
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {}
  for (const d of names) {
    const f = join(dir, d, `${sid}.jsonl`);
    if (existsSync(f)) return f;
  }
  return null;
}

// Whether the owner's yes is for this grant: it names the id, or the master's last reply with text before it (written
// after the ask, not after the yes was typed) shows the id and no other id (a-<8 hex> or a request's <n>-<n>). A
// "kill-<pid> yes" is no yes unless the id was shown alone.
function idShown(all, proof, id, since) {
  const whole = (t) => new RegExp(`(?<![\\w-])${id}(?![\\w-])`).test(t);
  if (!(proof.at >= 0)) return false;
  if (whole(proof.text)) return true;
  const typed = Date.parse(proof.entry.timestamp);
  const reply = all.slice(0, proof.at).findLast((x) => x?.type === 'assistant' && textOf(x.message?.content).trim() && !(Date.parse(x.timestamp) > typed));
  const text = reply && Date.parse(reply.timestamp) >= Date.parse(since) ? textOf(reply.message.content) : '';
  const ids = text.match(/(?<![\w-])(?:a-[0-9a-f]{8}|[0-9]{1,16}-[0-9]{1,10})(?![\w-])/g) ?? [];
  return whole(text) && ids.every((x) => x === id);
}
