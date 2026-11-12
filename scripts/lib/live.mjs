// Each worker's live session in one `claude agents --json` listing, resolved once per listing so every per-worker read
// (its row, its stall check, its last message, its limit stop) uses the same one. A worker's session can change while
// workers.json keeps the old id (a restart, a resume under a new id): it is then found by its name, then by its
// worktree. Those two match only a background session for a background worker, one no other worker's registry session
// claims, and only when exactly one matches (and, by worktree, only one worker has that worktree): an interactive
// claude in the worktree may be the owner's own, and a wrong row is worse than none.
import { absDir } from './posix.mjs'

// The last result, for the same listing (the same array, as the pane's cache hands it out) and the same registry.
let last

export function liveAgents(workers, agents) {
  const sig = JSON.stringify(workers.map(w => [w.name, w.kind, w.session, w.worktree]))
  if (last?.agents === agents && last.sig === sig) return last.out
  const out = new Map()
  for (const w of workers) {
    const a = w.session ? agents.find(x => x.sessionId === w.session) : undefined
    if (a) out.set(w.name, a)
  }
  const claimed = new Set(out.values())
  const free = agents.filter(a => !claimed.has(a) && a.kind === 'background' && typeof a.sessionId === 'string')
  const one = (hits) => (hits.length === 1 ? hits[0] : undefined)
  const dirOf = (w) => absDir(w.worktree)
  const sameTree = (w) => one(workers.filter(x => dirOf(x) === dirOf(w))) === w
  // Every name first, then every worktree: a worktree match never takes the session another worker's name finds.
  for (const by of [(w, x) => x.name === w.name, (w, x) => Boolean(dirOf(w)) && sameTree(w) && absDir(x.cwd) === dirOf(w)]) {
    for (const w of workers) {
      if (out.has(w.name) || w.kind !== 'bg') continue
      const a = one(free.filter(x => by(w, x)))
      if (a) (out.set(w.name, a), free.splice(free.indexOf(a), 1))
    }
  }
  last = { agents, sig, out }
  return out
}

// A worker resumed under a new id and then stopped is no longer listed, so liveAgents cannot find its live id, and
// the registry still names the start-time one, whose wake resumes the history from before the move. The pane keeps,
// per worker, [the registry id, the last live id listed under another id] (store key masterPaneLastLive), and wakes
// that one while the registry still names the same id. Forgotten once the registry id is listed again (that is its
// live session), the registry names another session (a new binding), or the worker leaves the registry.
// Returns whether `moved` changed.
export function remember(moved, workers, found) {
  let changed = false
  for (const [name, [reg]] of moved) if (!workers.some(w => w.name === name && w.session === reg)) changed = moved.delete(name) || changed
  for (const w of workers) {
    const live = found.get(w.name)?.sessionId
    if (!w.session || !live) continue
    if (live === w.session) changed = moved.delete(w.name) || changed
    else if (moved.get(w.name)?.[1] !== live) (moved.set(w.name, [w.session, live]), (changed = true))
  }
  return changed
}
// One kept [worker, [registry id, last live id]] pair (the store's and D/last-live.json's shape), as read back.
export const isPair = (p) => Array.isArray(p) && typeof p[0] === 'string' && Array.isArray(p[1]) && p[1].length === 2 && p[1].every(x => typeof x === 'string' && x)
export const lastLive = (moved, w) => {
  const m = moved.get(w.name)
  return m && m[0] === w.session ? m[1] : undefined
}

// The sessions a wake of `session` never takes for its copy: every other registered worker's, by the registry, as
// listed now (liveAgents) and as last listed (lastLive). A moved worker woken at the same time with the same answer
// comes back under its live id, which the registry does not name.
export function othersOf(workers, found, moved, session) {
  const ids = workers.flatMap(w => idsOf(w, found, moved))
  return new Set(ids.filter((s) => s !== session))
}
// A worker's sessions: the registry's, the one listed for it now (liveAgents), the last one listed under another id.
export const idsOf = (w, found, moved) => [w.session, found.get(w.name)?.sessionId, lastLive(moved, w)].filter(Boolean)
