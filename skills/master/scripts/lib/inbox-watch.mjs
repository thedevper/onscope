// #572: what the broker's watch (scripts/broker.mjs --watch) says about the inboxes (lib/inbox.mjs), as [key, line]
// pairs; the watch prints each key once. Every line names what the master runs next.
// - A report waiting in the master's inbox past the grace: the master reads it (--inbox master).
// - A background worker whose session ended, or is listed no more, with a message in its inbox unread past the grace:
//   the master wakes it (--nudge), and the worker reads its inbox first.
// - A background worker whose session ended with its branch pushed, an open PR on it and no report in the master's
//   inbox since its last commit: the master wakes it to send the report.
// The listing of sessions (claude agents --json) and gh run only when a worker could be one of these, so an idle
// master costs a file read. A listing that fails is never read as "none ended", and is said once it has
// failed for FAIL_WAKE_MS (failStreaks).
import { join } from 'node:path';
import { readJson, writeJsonAtomic } from '../../../../scripts/lib/io.mjs';
import { inboxFile, MASTER_BOX, messages, unread } from '../../../../scripts/lib/inbox.mjs';
import { liveAgents } from '../../../../scripts/lib/live.mjs';
import { ended, listAgents, stalled } from '../../../../scripts/lib/wake.mjs';
import { git } from './worktrees.mjs';
const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);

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

// A report that asks for a fresh restart (brief.md): `restart me fresh` alone or ending it after `:`, `;`, `.` or `,`,
// so a report that only mentions the words (an Understanding quoting the brief) asks nothing (#1130, the master).
export const asksFresh = (text) => /(?:^|[:;.,]\s*)restart me fresh\s*[.!]?\s*$/i.test(String(text ?? '').trim());
// What the master does instead for an adopted worker that asks (#1136): the owner's own open session is never restarted.
export const adoptedFresh = (name) => `${name} is an adopted session, which --fresh never restarts: tell it to carry on; Claude Code compacts its context itself`;

// One watcher: `inboxLines()` returns the pairs now. `claude` is the found claude (or null), `run` stopAndWake's runner
// (argv, timeout, cwd). `pr` is cached per worker and head, so gh runs once per commit, not once a pass; a "no PR"
// only for 10 minutes, so a PR opened later on the same head is still seen, and a failed read not at all.
export function inboxWatch({ D, claude, run, graceMs = 90_000, everyMs = 30_000, now = Date.now, gh = (repo, branch) => openPr(run, D, repo, branch) }) {
  const prs = new Map();
  const streaks = failStreaks(join(D, 'inbox-watch-reads.json'), everyMs); // #1122: the listing's failures
  return async function inboxLines() {
    const t = now();
    const old = (m) => t - Date.parse(m.at) >= graceMs;
    const out = [];
    let box = [];
    let boxRead = true; // unread, no worker counts as unreported: its report may be in there
    try {
      box = messages(D, MASTER_BOX);
    } catch (err) {
      boxRead = false;
      out.push([`inbox-unread:${err.code ?? 'error'}`, `the master's inbox could not be read (${String(err.message).split('\n')[0].slice(0, 160)}): reports may wait there unseen; check ${inboxFile(D, MASTER_BOX)}`]);
    }
    let all = [];
    try {
      all = (readJson(join(D, 'workers.json'))?.workers ?? []).filter((w) => w && typeof w.name === 'string');
    } catch {} // a registry being rewritten: the next pass reads it
    // A report asking for a fresh restart (brief.md) names --fresh too; --inbox verifies who sent it first (#996 item 4).
    // An adopted worker's never (#1136): --fresh does not restart the owner's own open session.
    const fresh = (m) => {
      if (m.note || !asksFresh(m.text)) return '';
      if (all.some((w) => w.name === m.from && w.kind === 'adopted')) return `; ${adoptedFresh(m.from)}`;
      return `; it asks for a fresh restart: once --inbox shows it verified, run worker.mjs --fresh ${m.from}`;
    };
    for (const m of box) if (m.read === null && old(m)) out.push([`inbox:${m.id}`, `report ${m.id} from ${m.from} waits in the master's inbox (sent ${hhmm(m.at)}): read it now with worker.mjs --inbox ${MASTER_BOX}${fresh(m)}`]);
    const workers = all.filter((w) => w.kind === 'bg');
    const cands = [];
    for (const w of workers) {
      let mine = [];
      try {
        mine = unread(D, w.name).filter(old);
      } catch {} // a name no inbox can have: it has no inbox
      const p = boxRead && typeof w.worktree === 'string' ? pushed(w.worktree) : null;
      const reported = p && box.some((m) => m.from === w.name && Date.parse(m.at) >= p.time);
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
      if (pr.url) out.push([key, `${w.name}'s session ${gone} with its PR open (${pr.url}) and no report in the master's inbox since its last commit ${p.head.slice(0, 8)}: wake it now with worker.mjs --nudge ${w.name}`]);
      else if (pr.error) out.push([`noreport-unread:${w.name}:${p.head}`, `${w.name}'s session ${gone} with branch ${p.branch} pushed and no report since ${p.head.slice(0, 8)}, but gh could not read its PR (${pr.error}): check it, and if a PR is open, wake it with worker.mjs --nudge ${w.name}`]);
    }
    return out;
  };
}
