export type MissedLine = { at: string; id: string; worker: string; what?: string; why?: string; key?: string; tool?: string; cwd?: string; session?: string; input?: Record<string, unknown>; kind?: string; until?: string }
export type AnswerLine = { at: string; id: string; worker?: string; key?: string; decision?: string; by?: string; via?: string; used?: boolean }
export type OpenMissed = MissedLine & { older: string[]; quiet?: true }
export const MISSED_FILE: string
export const ANSWERS_FILE: string
export const QUIET_FILE: string
export const REOFFER_MS: number
export const TAIL: number
export function linesOf<T extends { at: string; id: string } = MissedLine>(text: string | null | undefined): T[]
export function answersById(answers: AnswerLine[]): Map<string, AnswerLine>
export function wholeCall<T extends MissedLine>(r: T): r is T & { tool: string; key: string; input: Record<string, unknown> }
export function openMissed(missed: MissedLine[], answers: AnswerLine[], live: Map<string, number>, now: number, quiet?: MissedLine[]): OpenMissed[]
export function allowFor(missed: MissedLine[], answers: AnswerLine[], worker: string, key: string, now: number, since?: number): (AnswerLine & { id: string }) | undefined
