// #572: what the broker's watch (scripts/broker.mjs --watch) says about the inboxes (lib/inbox.mjs), as [key, line]
// pairs; the watch prints each key once. Every line names what the master runs next.
// - A report waiting in the master's inbox past the grace: the master reads it (--inbox master).
// - A background worker whose session ended, or is listed no more, with a message in its inbox unread past the grace:
//   the master wakes it (--nudge), and the worker reads its inbox first. Not for a PR event the PR watch still holds (#1362).
// - A background worker whose session ended with its branch pushed, an open PR on it and no report in the master's
//   inbox since its last commit: the master wakes it to send the report.
// The listing of sessions (claude agents --json) and gh run only when a worker could be one of these, so an idle
// master costs a file read. A listing that fails is never read as "none ended", and is said once it has
// failed for FAIL_WAKE_MS (failStreaks).
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, writeJsonAtomic } from '../../../../scripts/lib/io.mjs';
import { asksFresh, boxOf, heldUntil, HOLD_MS, inboxFile, isQuiet, MASTER_BOX, messages, send, unread } from '../../../../scripts/lib/inbox.mjs';
import { liveAgents } from '../../../../scripts/lib/live.mjs';
import { ended, listAgents, stalled } from '../../../../scripts/lib/wake.mjs';
import { sessionBox } from '../../../../scripts/lib/master.mjs';
import { adapterRuns, supervisorRuns } from './harness-start.mjs';
import { git } from './worktrees.mjs';
const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);

// #1362: the PR watch's (pr-watch.mjs) state file, its sender name, and that file's entry for unread events, { <worker>:
// { id, since, woke?, line? } }: the newest event's id, since when one has waited, when a wake last landed, and the
// master's line once it is due (after UNREAD_MS at the latest). Here, since pr-watch.mjs imports this file.
export const PR_STATE = 'pr-watch.json';
export const FROM = 'onscope-pr-watch';
export const HELD = '#held';
export const UNREAD_MS = 3_600_000;

export const RETRY_MS = 30_000; // a failed read is read again after 30 s, doubling up to everyMs
export const FAIL_WAKE_MS = 900_000; // a read that keeps failing this long is said, once
// #1080, #1122: a transient failure is no wake. Each read's failing streak ({ last, failed, key, msg }) is saved in `file`,
// since every --once is a new process; its line shows only once its reads have failed for FAIL_WAKE_MS, under the
// streak's first key, so the broker's seen ids keep it to one wake until a read works and ends the streak. `failed`
// counts only time a watch saw failing: a gap of more than `maxGap` (two polls, `everyMs`, by default) with no read adds
// nothing, so an old saved streak never wakes on one failure, and ends nothing. A read made once per --once (a
// session listing) passes FAIL_WAKE_MS as its maxGap, so short runs with long master turns between still add up and
// a listing that never works is said (master review of #1173).
export function failStreaks(file, everyMs) {
  const s = {};
  try {
    for (const [d, v] of Object.entries(readJson(file) ?? {})) if (Number.isFinite(v?.last) && Number.isFinite(v.failed) && typeof v.key === 'string' && typeof v.msg === 'string') s[d] = v;
  } catch {} // missing or damaged: no streak yet
  let dirty = false;
  return {
    // One read of `id` at `t`: `fail` its [key, line] when it failed, else nothing. Returns the wait before the next read.
    step(id, fail, t, maxGap = 2 * everyMs) {
      dirty ||= Boolean(fail || s[id]);
      if (!fail) {
        delete s[id];
        return everyMs;
      }
      let v = s[id];
      if (!v || v.last > t) v = s[id] = { last: t, failed: 0, key: fail[0] };
      const gap = t - v.last;
      if (gap <= maxGap) v.failed += gap;
      Object.assign(v, { last: t, msg: fail[1] });
      return Math.min(everyMs, Math.max(RETRY_MS, v.failed));
    },
    line(id) {
      const v = s[id];
      return v && v.failed >= FAIL_WAKE_MS ? [[v.key, `${v.msg} (every read failed for ${Math.round(v.failed / 60_000)} min, still retried)`]] : [];
    },
    // Saves the streaks whose id `keep` accepts, when one changed; an unwritable folder keeps them in this process only.
    save(keep) {
      if (!dirty) return;
      dirty = false;
      try {
        writeJsonAtomic(file, Object.fromEntries(Object.entries(s).filter(([d]) => keep(d))));
      } catch {}
    },
  };
}

// The GitHub owner/repo of a remote URL (https, ssh or scp form), or null.
export const githubRepo = (url) => /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(String(url).trim())?.[1] ?? null;

// The branch, head, head's commit time and the upstream's GitHub owner/repo (or null) of a worktree whose branch has an
// upstream, or null (detached, no upstream, gone). worktrees.mjs's git: no hooks, no fsmonitor, no system config, as
// every master read of a worker's tree.
export function pushed(dir) {
  try {
    const [ref] = git(['-C', dir, 'rev-parse', '--symbolic-full-name', 'HEAD', '@{u}'], false, 10_000).split('\n');
    const [head, ct] = git(['-C', dir, 'log', '-1', '--format=%H %ct'], false, 10_000).split(' ');
    if (!ref.startsWith('refs/heads/') || !/^[0-9a-f]{40}$/.test(head ?? '')) return null;
    const branch = ref.slice(11);
    let repo = null;
    try {
      const remote = git(['-C', dir, 'config', '--get', `branch.${branch}.remote`], false, 10_000).trim();
      repo = githubRepo(git(['-C', dir, 'config', '--get', `remote.${remote}.url`], false, 10_000));
    } catch {} // no remote URL: gh is not asked
    return { branch, head, time: Number(ct) * 1000, repo };
  } catch {
    return null;
  }
}

// The open PR on `branch` of GitHub `repo`, read with gh through the watch's runner: { url }, { none: true }, or
// { error } when gh failed. gh runs with -R in the data folder, never in the worktree: a worker's tree may hold a git
// config (core.fsmonitor and the like) that gh's own git calls would run.
async function openPr(run, D, repo, branch) {
  if (!repo) return { error: 'its upstream is not a GitHub repo onscope can name, so gh was not asked' };
  const r = await run(['gh', 'pr', 'list', '-R', repo, '--head', branch, '--state', 'open', '--json', 'url', '--limit', '1'], 20_000, D);
  if (!r || r.exitCode !== 0) return { error: (r ? String(r.stderr).trim().split('\n')[0].slice(0, 160) || `exit ${r.exitCode}` : 'gh did not run or ran past 20 s') };
  try {
    const l = JSON.parse(r.stdout);
    return Array.isArray(l) && l[0]?.url ? { url: String(l[0].url) } : { none: true };
  } catch {
    return { error: 'gh printed no JSON list' };
  }
}

export { asksFresh, HOLD_MS };
// What the master does instead for an adopted worker that asks (#1136): the owner's own open session is never restarted.
export const adoptedFresh = (name) => `${name} is an adopted session, which --fresh never restarts: tell it to carry on; Claude Code compacts its context itself`;

// #1278: --report --kind, the message's own `kind` field (lib/inbox.mjs), never read from its words; none is done. A plan
// or note needs no answer, so the watch holds it for up to HOLD_MS for the next event (lib/inbox.mjs heldUntil).
export const KINDS = ['plan', 'done', 'blocked', 'note'];

// #1278: a worker past its context limit soon after its start is told so once, in its own inbox, by the watch. Nobody has
// to wake it for that note: unread, it is no reason for the master to act.
const CARRY_ON = 'Your context passed the limit soon after your start. Do not ask for a fresh restart: carry on (Claude Code compacts your context itself) and keep reads small: grep or a line range, no whole files, short command output, few screenshots.';
export const isCarryOn = (m) => m.kind === 'carry-on';
// A note covers the crossing it was sent for: once the worker is seen below its limit, D/carry-on-over.json names the note
// ({ <worker>: <message id> }) and the next crossing is a new one.
const OVER = 'carry-on-over.json';
const lastNote = (D, name) => messages(D, name).findLast(isCarryOn)?.id;
const overOf = (D) => {
  try {
    const v = readJson(join(D, OVER));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {}; // damaged: every note still covers
  }
};
export const toldCarryOn = (D, name) => {
  const id = lastNote(D, name);
  return id !== undefined && overOf(D)[name] !== id;
};
export function carryOnOver(D, name) {
  if (toldCarryOn(D, name)) writeJsonAtomic(join(D, OVER), { ...overOf(D), [name]: lastNote(D, name) });
}
export const tellCarryOn = (D, name) => void send(D, name, { from: 'onscope-watch', text: CARRY_ON, kind: 'carry-on' });

// #1278: the running watch's heartbeat, D/watch-live.json: { pid, session, claude, at (its start), beat }. A report made
// while the recorded master's own watch runs needs no nudge, since that watch wakes the master for it. Every doubt (no
// file, a dead pid, an old beat, another session's watch, a dead Claude Code above it) is "no watch": the worker nudges.
const LIVE = 'watch-live.json';
export const BEAT_MS = 10_000;
const alive = (pid) => {
  try {
    return Number.isInteger(pid) && pid > 1 && process.kill(pid, 0);
  } catch (err) {
    return err.code === 'EPERM';
  }
};
export function watchBeat(D, { env = process.env, now = Date.now } = {}) {
  const file = join(D, LIVE);
  const own = { pid: process.pid, session: env.CLAUDE_CODE_SESSION_ID ?? null, claude: Number(env.CLAUDE_PID) || null, at: now() };
  let last = -Infinity;
  return {
    at: own.at,
    beat() {
      if (now() - last < BEAT_MS) return;
      last = now();
      try {
        writeJsonAtomic(file, { ...own, beat: last });
      } catch {} // unwritten: workers nudge, as with no watch
    },
    stop() {
      last = Infinity; // no beat after the stop
      try {
        if (readJson(file)?.pid === own.pid) rmSync(file, { force: true });
      } catch {} // left behind: its beat grows old
    },
  };
}
export function watchRuns(D, now = Date.now()) {
  try {
    const v = readJson(join(D, LIVE));
    const master = readJson(join(D, 'master-session.json'))?.sessionId;
    return Boolean(v && master && v.session === master && now - v.beat >= 0 && now - v.beat < 3 * BEAT_MS && alive(v.pid) && (v.claude === null || alive(v.claude)));
  } catch {
    return false;
  }
}

// #1278: which of the watch's lines ([key, line, held until?]) to print now, in order. A held line wakes nobody: it goes out
// with a line that does (`waking`: one already did in this run), or once its time is up. The stall watch's off line is said
// at once and wakes nobody either (#844). `wake`: this pass ends a --once.
export function due(lines, waking, now = Date.now()) {
  const held = ([, , until]) => until > now;
  const wake = waking || lines.some((l) => l[0] !== 'agent-stall-off' && !held(l));
  return { wake, print: lines.filter((l) => wake || !held(l)) };
}

// The unread reports of the master's inbox as watch lines, of its messages `box`: past the grace, or sent since `since`.
// `of`: the recorded session, gone now, whose inbox `box` is instead.
function reportLines(D, box, { t, graceMs, since = Infinity, of = '' }) {
  let all = [];
  try {
    all = readJson(join(D, 'workers.json'))?.workers ?? [];
  } catch {} // a registry being rewritten: the lines name no --fresh
  // A report asking for a fresh restart (brief.md) names --fresh too; --inbox verifies who sent it first (#996 item 4).
  // An adopted worker's never (#1136): --fresh does not restart the owner's own open session.
  const fresh = (m) => {
    if (m.note || !asksFresh(m.text)) return '';
    if (all.some((w) => w?.name === m.from && w.kind === 'adopted')) return `; ${adoptedFresh(m.from)}`;
    return `; it asks for a fresh restart: once --inbox shows it verified, run worker.mjs --fresh ${m.from}`;
  };
  return box
    .filter((m) => m.read === null && (t - Date.parse(m.at) >= graceMs || Date.parse(m.at) >= since))
    .map((m) => [`inbox:${m.id}`, `report ${m.id} from ${m.from} waits in ${of ? `the inbox of session ${of}, which started it and is gone,` : "the master's inbox"} (sent ${hhmm(m.at)}): read it now with worker.mjs --inbox ${of ? sessionBox(of) : MASTER_BOX}${fresh(m)}`, ...(heldUntil(m) ? [heldUntil(m)] : [])]);
}
// #1278: a watch's last read, after its heartbeat ended: a report told "send no nudge" since the read before is still named.
export const lastReports = (D, opts) => reportLines(D, messages(D, MASTER_BOX), { t: Date.now(), ...opts });

// One watcher: `inboxLines()` returns the pairs now, a plan or note with a third element, the time it is held until. A
// report sent since `since` (the watch's start) got no nudge (watchRuns), so it is named with no grace. `claude` is the found claude (or null), `run` stopAndWake's runner
// (argv, timeout, cwd). `pr` is cached per worker and head, so gh runs once per commit, not once a pass; a "no PR"
// only for 10 minutes, so a PR opened later on the same head is still seen, and a failed read not at all.
// Any session: `mine(w)` picks the registry entries this watch looks after (all by default), and `box` is the inbox its
// reader reads. A session's own reports come from scripts/session-notice.mjs; the master's are named here, and those in
// the box of each recorded session `gone()` lists, which nobody else reads: a report there also counts as its worker's.
export function inboxWatch({ D, claude, run, graceMs = 90_000, everyMs = 30_000, now = Date.now, since = Infinity, mine: isMine = () => true, box: own = MASTER_BOX, gone: goneSessions = () => [], gh = (repo, branch) => openPr(run, D, repo, branch) }) {
  const prs = new Map();
  const streaks = failStreaks(join(D, 'inbox-watch-reads.json'), everyMs); // #1122: the listing's failures
  return async function inboxLines() {
    const t = now();
    const old = (m) => t - Date.parse(m.at) >= graceMs;
    const out = [];
    // Each box read once a pass. One that cannot be read is null and said once, and stops no other box or worker: none of
    // its own workers counts as unreported then, since the report may be in there.
    const boxes = new Map();
    const read = (name) => {
      if (boxes.has(name)) return boxes.get(name);
      let list = null;
      try {
        list = messages(D, name);
      } catch (err) {
        const whose = name !== own ? `the inbox of session ${name.slice(sessionBox('').length)}, which is gone,` : `${own === MASTER_BOX ? "the master's" : "this session's"} inbox`;
        out.push([`inbox-unread:${name === own ? '' : `${name}:`}${err.code ?? 'error'}`, `${whose} could not be read (${String(err.message).split('\n')[0].slice(0, 160)}): reports may wait there unseen; check ${inboxFile(D, name)}`]);
      }
      boxes.set(name, list);
      return list;
    };
    const box = read(own) ?? [];
    let all = [];
    try {
      all = (readJson(join(D, 'workers.json'))?.workers ?? []).filter((w) => w && typeof w.name === 'string' && isMine(w));
    } catch {} // a registry being rewritten: the next pass reads it
    if (own === MASTER_BOX) out.push(...reportLines(D, box, { t, graceMs, since }));
    for (const sid of goneSessions()) out.push(...reportLines(D, read(sessionBox(sid)) ?? [], { t, graceMs, of: sid }));
    // A worker of a session that is gone left its reports in that session's box, not in the one this watch reads.
    const boxFor = (w) => read(boxOf(D, w));
    // #1240: a headless worker's supervisor reports whatever way its run ends, but not when it is killed outright.
    for (const w of all) {
      if (w.kind !== 'headless' || w.state !== 'running' || !w.supervisor || !boxFor(w) || boxFor(w).some((m) => m.session === w.run) || supervisorRuns(w) !== false) continue;
      boxes.delete(boxOf(D, w));
      if (boxFor(w)?.some((m) => m.session === w.run) ?? true) continue; // it reported since the first read
      out.push([`headless:${w.name}:${w.run}`, `${w.name}'s ${w.harness} ${adapterRuns(w) === false ? `run ended with no report (its supervisor is gone): look at its worktree ${w.worktree}, then --end ${w.name} (it names a process that still works there)` : `supervisor is gone, so no report will come, but its run goes on in ${w.worktree}: --end ${w.name} stops it; look at that worktree`} and start it again`]);
    }
    const workers = all.filter((w) => w.kind === 'bg');
    // #1362: a PR event the PR watch still looks after (no line due) is its to wake for, on its next pass. Bounded, so
    // a PR watch that stopped silences nothing.
    let held = {};
    try {
      held = readJson(join(D, PR_STATE))?.[HELD] ?? {};
    } catch {} // unreadable: nothing counts as held, so the message is named
    const cared = (name, m) => m.from === FROM && held[name] && !held[name].line && t - held[name].since < UNREAD_MS + 600_000;
    const cands = [];
    for (const w of workers) {
      let mine = [];
      try {
        mine = unread(D, w.name).filter((m) => old(m) && !isCarryOn(m) && !cared(w.name, m));
      } catch {} // a name no inbox can have: it has no inbox
      const p = boxFor(w) && typeof w.worktree === 'string' ? pushed(w.worktree) : null;
      const reported = p && boxFor(w).some((m) => m.from === w.name && !isQuiet(m) && Date.parse(m.at) >= p.time);
      if (mine.length || (p && !reported)) cands.push({ w, mine, p: reported ? null : p });
    }
    if (!cands.length) return out;
    const list = claude ? await listAgents(run, claude) : undefined;
    streaks.step('list', list ? undefined : ['inbox-list-failed', `claude agents --json ${claude ? 'failed' : 'was not found'}, so the watch cannot tell which workers' sessions ended with an unread inbox or an unreported PR`], t, FAIL_WAKE_MS);
    streaks.save((id) => id === 'list');
    if (!list) return [...out, ...streaks.line('list')];
    const found = liveAgents(workers, list);
    for (const { w, mine, p } of cands) {
      const a = found.get(w.name);
      // Working with no process counts too (#924): its --nudge holds it busy if it was only starting.
      if (a && !ended(a) && !stalled(a)) continue;
      const gone = a ? 'ended' : 'is listed no more';
      if (mine.length) {
        out.push([`ended:${w.name}:${mine.at(-1).id}`, `${w.name}'s session ${gone} with ${mine.length} unread message${mine.length > 1 ? 's' : ''} in its inbox (the oldest sent ${hhmm(mine[0].at)}): wake it now with worker.mjs --nudge ${w.name}`]);
        continue;
      }
      if (!p) continue;
      const key = `noreport:${w.name}:${p.head}`;
      let pr = prs.get(key);
      if (!pr || (pr.none && t - pr.at >= 600_000)) prs.set(key, (pr = { ...(await gh(p.repo, p.branch)), at: t }));
      if (pr.error) prs.delete(key);
      if (pr.url) out.push([key, `${w.name}'s session ${gone} with its PR open (${pr.url}) and no report in ${own === MASTER_BOX ? "the master's" : "this session's"} inbox since its last commit ${p.head.slice(0, 8)}: wake it now with worker.mjs --nudge ${w.name}`]);
      else if (pr.error) out.push([`noreport-unread:${w.name}:${p.head}`, `${w.name}'s session ${gone} with branch ${p.branch} pushed and no report since ${p.head.slice(0, 8)}, but gh could not read its PR (${pr.error}): check it, and if a PR is open, wake it with worker.mjs --nudge ${w.name}`]);
    }
    return out;
  };
}
