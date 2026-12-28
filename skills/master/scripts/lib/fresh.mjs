// worker.mjs --fresh: ends a background worker that handed off, and starts it again on that handoff.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { frontmatter, sessionSlug } from '../../../map/scripts/store.mjs';
import { quote } from '../../../../scripts/lib/master.mjs';
import { readRegistry, updateRegistry } from '../registry.mjs';
import { quiet } from '../../../../scripts/lib/sessions.mjs';
import { isCarryOn } from './inbox-watch.mjs';
import { lastLive } from '../../../../scripts/lib/live.mjs';
import { freshQaEnv } from './qa.mjs';
import { proposeTier, tierOf, tierRefusal, TIERS } from './model-tier.mjs';
import { unread as unreadInbox } from '../../../../scripts/lib/inbox.mjs';

// What worker.mjs holds and these use, set by the call below: this file never imports worker.mjs back.
let CWD, D, fail, firstLine, handoffLine, lastLiveIds, liveOf, logNumbers, o, pendingOf, reopenAt, runningTasks,
  SELF, splitNotes, startArgs, threadText, turnEnded, WORKER_SH, writeAll;
export const freshWith = (worker) => {
  ({ CWD, D, fail, firstLine, handoffLine, lastLiveIds, liveOf, logNumbers, o, pendingOf, reopenAt, runningTasks,
  SELF, splitNotes, startArgs, threadText, turnEnded, WORKER_SH, writeAll } = worker);
  return fresh;
};

async function fresh(name) {
  const reg = readRegistry().workers ?? [];
  const w = reg.find((x) => x.name === name);
  if (!w) fail(`no worker named ${name}`);
  const no = (why) => fail(`${name} was not restarted: ${why}. Nothing was changed`);
  if (w.kind !== 'bg') no(`it is ${w.kind === 'adopted' ? "an adopted session, the owner's own" : 'no background worker'}, and only a background worker is restarted fresh${w.kind === 'adopted' ? `; tell ${name} to keep its handoff in its thread and carry on: Claude Code compacts its context itself` : ''}`);
  const type = /^(feat|fix|hotfix|release|chore)\/(.+)$/.exec(w.branch ?? '');
  if (type?.[2] !== name || typeof w.thread !== 'string' || typeof w.repoPath !== 'string') no(`its registry entry does not hold a thread, a repo and a <type>/${name} branch to start it again with`);
  const live = await liveOf(reg);
  if (!live.read) no(`claude agents --json could not be read, so a session ${name} moved to cannot be seen: run --fresh ${name} again once it can`);
  const s = live.of(w);
  // One open in the owner's terminal (claude --resume) stays open through --end, and would hold the thread.
  if (s && s.kind !== 'bg') no(`its session ${s.sessionId} is open as ${s.kind}, which --end leaves running: it is restarted once that session is closed`);
  const tasks = s?.status === 'shell' ? runningTasks(s) : undefined;
  if (s && !turnEnded(s, tasks)) {
    // A wait loop whose condition never holds (#1051: `until grep -q "^# fail" <output>` on a runner that prints no such
    // line) runs for good: named, so the master can have the worker stop it.
    const what = !tasks ? '' : ` (still running: ${tasks.map((t) => `${t?.kind ?? 'task'} ${t?.id ?? '?'} "${String(t?.label ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, 80)}"`).join(', ')}; a wait loop may never end: tell ${name} to stop what it no longer needs with TaskStop)`;
    no(`its session ${s.sessionId} is ${s.status ?? 'running'}${s.waitingFor ? ` (${s.waitingFor})` : ''}${what}, mid-command: run --fresh ${name} again once its turn has ended`);
  }
  // An answer the owner gave that the worker never used is no open approval: its question waits in the thread for the new session.
  const listed = pendingOf(w).filter((l) => !/^\S+ \S+ answered .*, (expired unused|read by the worker with --approved at \d\d:\d\d; use not tracked): /.test(l));
  // #1370: one taken out of its thread can no longer be answered: a notice for the master, never an open approval.
  const dropped = (l) => /^\S+ \S+ taken out of \S+ thread at \d\d:\d\d: dropped before a recorded answer, not approved: /.test(l);
  const pending = listed.filter((l) => !dropped(l));
  if (pending.length) no(`it has approvals listed by --pending:\n${pending.join('\n')}\nRun --fresh ${name} again once none is listed`);
  writeAll(listed.filter(dropped).map((l) => `notice: ${l}\n`).join(''));
  const unread = unreadInbox(D, name).filter((m) => !isCarryOn(m)).length;
  if (unread) no(`its inbox holds ${unread} unread message${unread > 1 ? 's' : ''}: wake it with --nudge ${name} to read ${unread > 1 ? 'them' : 'it'} first`);
  const text = threadText(w.thread).replace(/\r\n?/g, '\n');
  if (!text) no(`its thread ${w.thread} could not be read`);
  const mine = new Set([w.session, s?.sessionId, lastLive(lastLiveIds(), w)].filter(Boolean).map(sessionSlug));
  const notes = splitNotes(text)[1];
  // #1122: after "handoff " free text up to a colon that ends a word ("handoff 2:", "handoff update:", "handoff
  // (context ~160k):"); a colon inside a time (03:05) is text. "handoff blocked on thread:main" is none.
  const own = [...notes.matchAll(/^- (\S+ \S+) ([^\s:]+): (handoff(?::| (?:[^:\n]|(?<=\d):(?=\d{2}))*:(?= |$)))?/gm)].filter((m) => mine.has(sessionSlug(m[2])));
  const domain = frontmatter(text).domain;
  const sid = s?.sessionId ?? w.session;
  if (!own.some((m) => m[3])) no(`its thread ${w.thread} has no handoff note from session ${sid} (a note written with --session ${sid} whose text starts with "handoff:" or "handoff <text>:"): ask it to run \`${handoffLine(domain, w.thread, sid, false)}\`, then run --fresh ${name} again`);
  if (typeof domain !== 'string' || !domain) no(`its thread ${w.thread} names no domain`);
  // #1130: the session's last handoff passes although later notes of its own follow (#996 item 2 refused them); the start
  // names those notes, so what they hold reaches the new session (the master, 2026-12-15).
  const after = own.slice(own.findLastIndex((m) => m[3]) + 1).map((m) => m[1]);
  const tail = `Resume from the handoff in ${w.thread}.${after.length ? ` Read the ${after.length > 1 ? `${after.length} notes` : 'note'} your earlier session wrote after that handoff too (${after.join(', ')}).` : ''}`;
  // The brief's line, rewritten by --rebrief, holds the start's destination in "(at your start: …)" (or none).
  const briefSaid = /^\*\*Destination \(the owner's words\):\*\* (.*)$/m.exec(quiet(() => readFileSync(w.brief, 'utf8'), ''))?.[1].replace(/^the latest Destination line in your thread(?: \(at your start: (.*)\))?$/, '$1');
  const said = (/^\*\*Destination:\*\*[ \t]*(\S.*)$/m.exec(text)?.[1] ?? briefSaid)?.trim();
  if (!said) no(`neither its thread ${w.thread} nor its brief holds a destination`);
  // An earlier restart's line (with its later notes) is replaced in place, never doubled.
  const was = new RegExp(`Resume from the handoff in ${w.thread.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(?: Read the [^()]* too \\([^)]*\\)\\.)?`);
  const destination = was.test(said) ? said.replace(was, () => tail) : `${said} ${tail}`;
  // #1088: the start again reopens its worktree on the work branch it has checked out (stacked PRs) and refuses any
  // other (reopenAt): checked here before --end, so that refusal changes nothing. A missing folder is made again.
  const at = typeof w.worktree === 'string' && existsSync(w.worktree) ? reopenAt(w.repoPath, w.worktree) : undefined;
  if (at?.why) no(`its worktree ${w.worktree} ${at.why}, so a start again would not reopen it: run --fresh ${name} again once it is the worker's worktree on a work branch`);
  // #1281: the model it will run on, given or kept, is held against today's proposal before --end, so a refusal
  // changes nothing: an owned riskiest file is never run below it, and a lower tier given needs --why, as at a start.
  const model = o.model || w.model || 'default';
  const proposal = proposeTier({ owns: w.owns, shares: w.shares, type: type[1], destination, role: w.role });
  const rank = (m) => TIERS.indexOf(tierOf(m));
  const raised = Boolean(o.model) && rank(w.model) >= 0 && rank(o.model) > rank(w.model);
  const lowered = Boolean(o.model) && (rank(w.model) < 0 || rank(o.model) < rank(w.model));
  const refused = tierRefusal({ model, proposal, why: lowered ? o.why : 'kept or raised' });
  if (refused) no(refused);
  // The start again gets a reason whenever its own check needs one, so its printed command works by hand too.
  const why = o.why || (raised ? 'raised at --fresh' : model === (w.model || 'default') ? w.why : undefined) || (tierRefusal({ model, proposal }) ? 'kept at --fresh' : undefined);
  // --now: it takes the place of the session it ends, whose memory comes back, so it never waits in the start queue.
  const args = [...startArgs({ ...w, domain, type: type[1], model, why, keepTools: o['keep-tools'] || w.keepTools }, destination), '--now'];
  // A `reported` mark would let --end mark its thread done (closeEndedThread): the work goes on in the new session. It
  // comes back when --end fails, so a refusal still changes nothing.
  const mark = (reported) => updateRegistry((ws) => ws.map((x) => {
    if (x.name !== name) return x;
    const { reported: _r, ...rest } = x;
    return reported ? { ...rest, reported } : rest;
  }));
  mark(undefined);
  // #1048: the session it leaves, named before --end (the pane may move its last live id once a new one starts).
  const left = s?.sessionId ?? lastLive(lastLiveIds(), w) ?? w.session;
  const child = (a, ms) => spawnSync(process.execPath, [SELF, ...a], { encoding: 'utf8', env: { ...process.env, ...freshQaEnv(w) }, cwd: CWD, timeout: ms, maxBuffer: 10e6 });
  // #1400: a start by hand does not know the QA workers its entry had, so a failure names them.
  const hadQa = w.qa?.length ? `. Its QA workers were ${w.qa.join(', ')}` : '';
  // Each child's stdout, and its stderr (--end's "stop … by hand" warnings), passed on whether it worked or not.
  const pass = (r) => {
    writeAll(r.stdout ?? '');
    if (r.stderr) process.stderr.write(r.stderr);
  };
  // Its work-ledger line says end "fresh": one session's segment of the task, not the task's end.
  const end = spawnSync(process.execPath, [SELF, '--end', name, '--keep-worktree'], { encoding: 'utf8', env: { ...process.env, ONSCOPE_LEDGER_END: 'fresh' }, cwd: CWD, timeout: 120e3, maxBuffer: 10e6 });
  pass(end);
  if (end.status !== 0) {
    const stays = (readRegistry().workers ?? []).some((x) => x.name === name);
    if (stays && w.reported) mark(w.reported);
    fail(stays ? `${name} was not restarted: --end ${name} failed (${firstLine(end)}); it stays registered` : `${name} was not restarted: --end ${name} did not finish (${firstLine(end) || `exit ${end.status ?? end.signal}`}) but removed it from the registry${hadQa}; start it with: node ${WORKER_SH} ${args.map(quote).join(' ')}`);
  }
  // #1048: logged once its session ended, so a start again that fails still counts the restart (its transcript stays).
  await logNumbers([{ w, event: 'fresh', session: left }]);
  const again = child(args, 600e3);
  pass(again);
  if (again.status !== 0) fail(`${name} was ended, but its start again failed (${firstLine(again)}). Its worktree and branch stay${hadQa}; start it with: node ${WORKER_SH} ${args.map(quote).join(' ')}`);
  writeAll(`restarted ${name} fresh: a new session on its handoff in ${w.thread}\n`);
  process.exit(0);
}
