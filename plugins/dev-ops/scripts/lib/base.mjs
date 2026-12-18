// The ref a branch's changed lines are counted against (#1160). Shared by app.mjs (format on changed lines) and
// backend.mjs (changed migrations), so both pick the same base.
import { spawnSync } from 'node:child_process';

export const BASE_CANDIDATES = ['origin/HEAD', 'origin/main', 'origin/master', 'origin/develop', 'main', 'master', 'develop'];

// { ref, mergeBase } for the base to charge against, or null. An explicit base is the only candidate. Otherwise,
// among the candidates that exist, the one whose merge base with HEAD is nearest HEAD (fewest commits
// merge-base..HEAD): a branch cut from develop is charged against develop, though origin/HEAD names main.
// The checked-out branch (on a detached HEAD, a local branch at HEAD) is never its own base (a local main with unpushed commits, checked out, would charge only
// uncommitted lines and leave the unpushed commits unchecked); it is used only when nothing else exists. A tie keeps
// the candidates' order. A git read that fails drops that candidate.
export function pickBase(root, explicit, minutes = 10) {
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: minutes * 60_000 });
  const cur = git('symbolic-ref', '--quiet', '--short', 'HEAD');
  const current = cur.status === 0 ? cur.stdout.trim() : null;
  // A detached HEAD has no current branch, so a local branch (not origin/...) that sits at HEAD counts as the checked-out one.
  const headRead = current === null ? git('rev-parse', 'HEAD') : null;
  const head = headRead?.status === 0 ? headRead.stdout.trim() : null;
  let best = null;
  let self = null;
  for (const ref of explicit ? [explicit] : BASE_CANDIDATES) {
    const tip = git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
    if (tip.status !== 0) continue;
    const mb = git('merge-base', 'HEAD', ref);
    if (mb.status !== 0) continue;
    const mergeBase = mb.stdout.trim();
    const n = git('rev-list', '--count', `${mergeBase}..HEAD`);
    const found = { ref, mergeBase, distance: n.status === 0 ? Number(n.stdout) : Infinity };
    if (!explicit && (ref === current || (head && !ref.startsWith('origin/') && tip.stdout.trim() === head))) self ??= found;
    else if (!best || found.distance < best.distance) best = found;
  }
  const pick = best ?? self;
  return pick && { ref: pick.ref, mergeBase: pick.mergeBase };
}
