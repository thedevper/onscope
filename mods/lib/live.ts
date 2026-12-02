// Each worker's live session in one `claude agents --json` listing, its last live id, and a wake's others: one copy in
// scripts/lib/live.mjs, which the pane and worker.mjs --wake both load (the engine loads a plain .mjs with no node
// modules). Their types are in scripts/lib/live.d.mts.
import * as L from '../../scripts/lib/live.mjs'

import type { LiveAgent as A, LiveWorker as W, Moved } from '../../scripts/lib/live.mjs'
export type { Moved }

export const liveAgents: <T extends A>(workers: W[], agents: T[]) => Map<string, T> = L.liveAgents
// Returns whether `moved` changed.
export const remember: (moved: Moved, workers: W[], found: Map<string, A>) => boolean = L.remember
export const lastLive: (moved: Moved, w: W) => string | undefined = L.lastLive
export const isPair: (p: unknown) => p is [string, readonly [string, string]] = L.isPair
export const othersOf: (workers: W[], found: Map<string, A>, moved: Moved, session: string) => Set<string> = L.othersOf
export const idsOf: (w: W, found: Map<string, A>, moved: Moved) => string[] = L.idsOf
