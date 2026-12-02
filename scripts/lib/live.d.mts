// Types for live.mjs, which the master pane loads as plain JS (through mods/lib/live.ts) and worker.mjs --wake loads
// directly, for claude plugin validate --strict (#786).
export type LiveWorker = { name: string; kind?: string; session: string | null; worktree?: string }
export type LiveAgent = { sessionId?: string; name?: string; kind?: string; cwd?: string }
export type Moved = Map<string, readonly [string, string]>

export declare function liveAgents<T extends LiveAgent>(workers: LiveWorker[], agents: T[]): Map<string, T>
// Returns whether `moved` changed.
export declare function remember(moved: Moved, workers: LiveWorker[], found: Map<string, LiveAgent>): boolean
export declare const isPair: (p: unknown) => p is [string, readonly [string, string]]
export declare const lastLive: (moved: Moved, w: LiveWorker) => string | undefined
export declare function othersOf(workers: LiveWorker[], found: Map<string, LiveAgent>, moved: Moved, session: string): Set<string>
export declare const idsOf: (w: LiveWorker, found: Map<string, LiveAgent>, moved: Moved) => string[]
