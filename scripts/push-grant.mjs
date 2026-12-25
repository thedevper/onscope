#!/usr/bin/env node
// #737: the master's push grant for one worker (lib/push-grant.mjs). Run by the master, through its shim
// <onscope data>/bin/push-grant.mjs:
//   push-grant.mjs --ask <worker> <branch>…    names the grant and prints its id; nothing is granted yet
//   push-grant.mjs --grant <worker> <id>       records it, only on the owner's own typed yes in the master transcript
//                                              (ownerProof, as worker.mjs --approve), with the id in that prompt or
//                                              in the master's reply just before it
//   push-grant.mjs --revoke <worker> [<id>]    ends one grant, or all of the worker's (needs no proof: it only narrows)
//   push-grant.mjs --list [<worker>]           the grants that stand now
// The broker lets a granted worker's plain `git push origin HEAD:<branch>` through for exactly those branches until
// the worker ends (--end removes its entry; a grant names the worker's `started`, so a new worker of the name has none).
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readJson } from './lib/io.mjs';
import { grantRefusal } from './lib/master.mjs';
import { configDir, dataDir } from './lib/paths.mjs';
import { withLock } from './lib/lock.mjs';
import { transcriptFile } from './lib/wake.mjs';
import { GRANTS_FILE, MAX_BRANCHES, branchWhy, grantId, grantsOf, liveGrants, openAsk, openAsks, record, startedOk, askEnds } from './lib/push-grant.mjs';
import { entries, ownerProof, queued } from '../skills/master/scripts/lib/approve.mjs';
import { textOf } from './safety-confirm.mjs';

const fail = (msg, code = 1) => {
  process.stderr.write(`push-grant: ${msg}\n`);
  process.exit(code);
};

let o, rest;
try {
  ({ values: o, positionals: rest } = parseArgs({ options: { ask: { type: 'string' }, grant: { type: 'string' }, revoke: { type: 'string' }, list: { type: 'boolean' } }, allowPositionals: true }));
} catch (err) {
  fail(err.message);
}
const modes = ['ask', 'grant', 'revoke', 'list'].filter((k) => o[k] !== undefined);
if (modes.length !== 1) fail('give one of --ask <worker> <branch>…, --grant <worker> <id>, --revoke <worker> [<id>], --list [<worker>]');

const real = (dir, what) => {
  try {
    return realpathSync.native(dir);
  } catch (err) {
    return fail(`the onscope ${what} folder ${dir} cannot be read (${err.code ?? err.message})`);
  }
};
const D = real(dataDir(), 'data');
const CFG = real(configDir(), 'config');
const workers = () => {
  const reg = readJson(join(D, 'workers.json'));
  if (!reg || !Array.isArray(reg.workers)) fail(`${join(D, 'workers.json')} cannot be read as {"workers": [...]}`);
  return reg.workers.filter((w) => w && typeof w === 'object');
};
const workerOf = (name) => {
  const w = workers().find((x) => x.name === name);
  if (!w) fail(`no worker named ${name} (an ended worker's grants are void)`);
  if (!startedOk(w)) fail(`${name}'s started in workers.json is not an ISO time, so no grant can name it`);
  return w;
};
const file = join(D, GRANTS_FILE);
const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);

// Any session (docs/design/any-session.md): a grant is proved in the one master's transcript, so a recorded session is
// told it cannot ask for or give one yet, before anything is written, not to restart a master it is not.
if (o.ask !== undefined || o.grant !== undefined) {
  const no = grantRefusal(D, process.env, readJson);
  if (no) fail(no);
}
if (o.ask !== undefined) {
  const w = workerOf(o.ask);
  if (!rest.length) fail('--ask takes the worker and the branches: --ask <worker> <branch>…');
  if (rest.length > MAX_BRANCHES) fail(`at most ${MAX_BRANCHES} branches in one grant`);
  const bad = rest.map(branchWhy).filter(Boolean);
  if (bad.length) fail(`${bad.join('; ')}. Nothing was asked`);
  const branches = [...new Set(rest)].sort();
  const id = grantId(w.name, w.started, branches);
  const ask = withLock(file, () => {
    const open = openAsk(grantsOf(D), w, id);
    if (open) return open;
    const rec = { at: new Date().toISOString(), kind: 'ask', id, worker: w.name, started: w.started, branches };
    record(D, rec);
    return rec;
  });
  process.stdout.write(`${w.name} ${id} push grant: plain pushes (no force, no +, no delete) of git push origin HEAD:<branch> to ${branches.join(', ')}, until ${w.name} ends; main and tags never.\nShow the owner this line with the id ${id} and ask for a yes typed here; on the yes, run push-grant.mjs --grant ${w.name} ${id}. Open until ${hhmm(askEnds(ask))}.\n`);
  process.exit(0);
}

if (o.grant !== undefined) {
  const w = workerOf(o.grant);
  const [id, ...more] = rest;
  if (!id || more.length) fail('--grant takes the worker and the id --ask printed: --grant <worker> <id>');
  const recs = grantsOf(D);
  const ask = openAsk(recs, w, id);
  if (!ask) fail(`${w.name} has no open push-grant ask ${id} (asked over an hour ago, granted already, asked for an earlier ${w.name}, or never): run --ask again`);
  const sid = readJson(join(D, 'master-session.json'))?.sessionId;
  if (typeof sid !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(sid)) fail(`the master has not recorded its session id (${join(D, 'master-session.json')}): restart the master, then run this again`);
  const tf = transcriptOf(sid);
  if (!tf) fail(`no transcript of the master's session ${sid} under ${join(CFG, 'projects')}. Nothing was granted`);
  const rows = entries(tf);
  // Every other id that waits now: the broker's requests and the other open grant asks, so a yes that names one of
  // them, or follows a reply that showed several, is no yes for this one.
  const reg = workers();
  const reqs = queued(D);
  const asks = openAsks(recs).filter((r) => r.id !== id);
  const pend = [...reqs, ...asks];
  const others = pend.map((r) => r.id);
  const owners = Object.fromEntries(pend.map((r) => [r.id, r.worker]));
  const siblings = others.filter((x) => owners[x] === w.name);
  const proof = ownerProof(rows, id, w.name, Date.now(), { others, siblings, workers: reg.map((x) => x.name), owners });
  if (!proof.ok) fail(`not granted: ${proof.why}. Nothing was recorded`);
  // The same branches for the same worker give the same id, so a yes from before this ask (an earlier round, revoked
  // since) is no yes for it.
  if (!(Date.parse(proof.entry.timestamp) >= Date.parse(ask.at))) fail(`not granted: the owner's yes is from before this ask of ${id} (${hhmm(ask.at)}): show the owner the --ask line again and run this on their new yes. Nothing was recorded`);
  if (!idShown(rows, proof.at, proof.text, proof.entry.timestamp, id, ask.at, ask.branches)) fail(`not granted: the owner's yes ("${proof.text.slice(0, 80)}") does not name ${id}, nor does your reply just before it show it: show the owner the --ask line with ${id}, then run this again on their yes. Nothing was recorded`);
  const rec = { at: new Date().toISOString(), kind: 'grant', id, worker: w.name, started: w.started, branches: ask.branches, by: 'owner', via: 'master', master: sid, prompt: proof.text.slice(0, 200), promptAt: proof.entry.timestamp };
  const fresh = withLock(file, () => Boolean(openAsk(grantsOf(D), w, id)) && (record(D, rec), true));
  if (!fresh) fail(`${id} was granted meanwhile: nothing changed`);
  process.stdout.write(`granted ${w.name} ${id}: its plain git push origin HEAD:<branch> to ${ask.branches.join(', ')} runs without a prompt until ${w.name} ends. Tell ${w.name} with --wake: push as git push origin HEAD:<branch> from its worktree (a bare git push origin <branch>, a force push, main and tags still ask).\n`);
  process.exit(0);
}

if (o.revoke !== undefined) {
  const [id, ...more] = rest;
  if (more.length) fail('--revoke takes the worker and at most one id: --revoke <worker> [<id>]');
  const w = workerOf(o.revoke);
  const ended = withLock(file, () => {
    const live = liveGrants(grantsOf(D), w).filter((g) => !id || g.id === id);
    if (live.length) record(D, { at: new Date().toISOString(), kind: 'revoke', worker: w.name, ...(id ? { id } : {}), by: 'master' });
    return live;
  });
  if (!ended.length) fail(id ? `${w.name} has no live push grant ${id}: nothing revoked (--list shows what stands)` : `${w.name} has no live push grant: nothing revoked`);
  process.stdout.write(`revoked ${ended.map((g) => `${w.name} ${g.id} (${g.branches.join(', ')})`).join('; ')}: its pushes to those branches ask again.\n`);
  process.exit(0);
}

const recs = grantsOf(D);
const lines = workers().filter((w) => !rest[0] || w.name === rest[0]).flatMap((w) => liveGrants(recs, w).map((g) => `${w.name} ${g.id} granted at ${hhmm(g.at)}: ${g.branches.join(', ')}`));
process.stdout.write(lines.length ? `${lines.join('\n')}\n` : 'no push grant stands\n');
process.exit(0);

// The master's transcript: <config>/projects/<its cwd's folder>/<session>.jsonl, else any folder (a session moved by
// EnterWorktree writes under another one), as worker.mjs finds it.
function transcriptOf(sid) {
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

// Whether the owner's yes (`said`, at row `at` of the transcript and typed at `typed`, as ownerProof found it; a reply written after the typing, before a mid-turn yes was absorbed, was not seen) is for this grant: it names the id, or the master's last reply with text before it
// shows the id and no other id, and was written after the ask (a question's a-<8 hex> or a request's <n>-<n>, waiting or not). ownerProof counts only
// the ids it is given as others, and a worker's open questions live in its thread, so a reply that showed one beside the
// grant leaves a plain yes unsaid; "<worker> อนุมัติ" is no yes for a grant either unless the id was shown alone.
function idShown(all, at, said, typed, id, since, branches = []) {
  const whole = (t) => new RegExp(`(?<![\\w-])${id}(?![\\w-])`).test(t);
  if (!(at >= 0)) return false;
  if (whole(said)) return true;
  const reply = all.slice(0, at).findLast((x) => x?.type === 'assistant' && textOf(x.message?.content).trim() && !(Date.parse(x.timestamp) > Date.parse(typed)));
  const text = reply && Date.parse(reply.timestamp) >= Date.parse(since) ? textOf(reply.message.content) : '';
  // A granted branch such as fix/737-1 is no request id: drop each branch where it stands as a whole name (an origin/ or
  // refs/heads/ before it and a sentence's period after it are no part of a name), never inside another word, so a short
  // one ("a", "bad", "1", an id's tail "4242") cannot erase an id beside it.
  const esc = (b) => b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const bare = branches.reduce((t, b) => t.replace(new RegExp(`(?<![\\w./-])(?:origin/|refs/heads/)?${esc(b)}(?![\\w/-]|\\.[\\w/-])`, 'g'), ' '), text);
  const ids = bare.match(/(?<![\w-])(?:a-[0-9a-f]{8}|[0-9]{1,16}-[0-9]{1,10})(?![\w-])/g) ?? [];
  return whole(text) && ids.every((x) => x === id);
}
