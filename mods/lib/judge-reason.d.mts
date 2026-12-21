// Types for judge-reason.mjs, which the master pane loads (claude plugin validate --strict, #786).
export declare const MAX_REASON: number
export declare const SWITCH_CHANGED: string
export declare const JUDGE_NEAR_MS: number
export declare function requestWhat(tool: string, input: unknown): string
export type JudgeDenial = { id: string; worker: string; what: string; at: number; reason: string; error: string }
export declare function judgeDenials(file: string | null | undefined): JudgeDenial[]
export declare function judgeReason(denials: JudgeDenial[], req: { id: string; worker: string; createdMs: number; tool: string; input: unknown }): string | undefined
