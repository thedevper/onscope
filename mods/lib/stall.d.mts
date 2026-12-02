// Types for stall.mjs, which the master pane and compact-tools load as plain JS (claude plugin validate --strict, #786).
import type { PsRow } from '../../scripts/lib/wake.mjs'

export type Look = { cpu: number; out: string }
export type Stall = Look & { since: number }

export declare const REFUSAL: RegExp
export declare function refusedLast(tail: string | null | undefined): { at: number; tool: string; id: string } | undefined
export declare function treeCpu(rows: readonly PsRow[], pid: number): number
export declare function hungStep(prev: Stall | undefined, look: Look, now: number): Stall
export declare const isHung: (s: Stall | undefined, now: number, limitMs: number) => boolean
export declare function outputsOf(stdout: unknown): Map<number, string>
