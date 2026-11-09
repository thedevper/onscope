// Each worker's live session in one `claude agents --json` listing, resolved once per listing so every per-worker read
// (its row, its stall check, its last message, its limit stop) uses the same one. A worker's session can change while
// workers.json keeps the old id (a restart, a resume under a new id): it is then found by its name, then by its
// worktree. Those two match only a background session for a background worker, one no other worker's registry session
// claims, and only when exactly one matches (and, by worktree, only one worker has that worktree): an interactive
// claude in the worktree may be the owner's own, and a wrong row is worse than none.
import { absDir } from './paths'

type W = { name: string; kind?: string; session: string | null; worktree?: string }
type A = { sessionId?: string; name?: string; kind?: string; cwd?: string }

// The last result, for the same listing (the same array, as the pane's cache hands it out) and the same registry.
let last: { agents: unknown; sig: string; out: Map<string, unknown> } | undefined

export function liveAgents<T extends A>(workers: W[], agents: T[]): Map<string, T> {
  const sig = JSON.stringify(workers.map(w => [w.name, w.kind, w.session, w.worktree]))
  if (last?.agents === agents && last.sig === sig) return last.out as Map<string, T>
  const out = new Map<string, T>()
  for (const w of workers) {
    const a = w.session ? agents.find(x => x.sessionId === w.session) : undefined
    if (a) out.set(w.name, a)
  }
  const claimed = new Set(out.values())
  const free = agents.filter(a => !claimed.has(a) && a.kind === 'background' && typeof a.sessionId === 'string')
  const one = <X>(hits: X[]) => (hits.length === 1 ? hits[0] : undefined)
  const dirOf = (w: W) => absDir(w.worktree)
  const sameTree = (w: W) => one(workers.filter(x => dirOf(x) === dirOf(w))) === w
  // Every name first, then every worktree: a worktree match never takes the session another worker's name finds.
  for (const by of [(w: W, x: T) => x.name === w.name, (w: W, x: T) => Boolean(dirOf(w)) && sameTree(w) && absDir(x.cwd) === dirOf(w)]) {
    for (const w of workers) {
      if (out.has(w.name) || w.kind !== 'bg') continue
      const a = one(free.filter(x => by(w, x)))
      if (a) (out.set(w.name, a), free.splice(free.indexOf(a), 1))
    }
  }
  last = { agents, sig, out }
  return out
}
