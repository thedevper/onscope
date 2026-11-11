// An answer to a background worker: stop-then-wake (claude stop, then claude --resume <id> --bg "<text>"), never a
// second process on a running session, a forked copy found and stopped. The rules and their measurements are in
// scripts/lib/wake.mjs, one copy that the pane loads through this file and the master's worker.mjs --wake loads
// directly (the engine loads a plain .mjs that imports no node modules). Here only the types.
import * as W from '../../scripts/lib/wake.mjs'

export type Listed = { pid?: number; sessionId?: string; id?: string; kind?: string; name?: string; cwd?: string; status?: string; state?: string; waitingFor?: string; startedAt?: number }
// sent: woken with the text. busy: not idle, nothing done. open: the session is open in a terminal (not background),
// nothing done. unreached: not sent (a listing, the stop or the wake failed); safe to try again. forked: Claude Code
// started a copy instead (stopped again here), and the one retry here forked too or could not run; not retried.
// unconfirmed: the session is up again but its transcript does not show the answer (the owner may have resumed it);
// not retried, since it may have gone.
export type WakeOutcome = 'sent' | 'busy' | 'open' | 'unreached' | 'forked' | 'unconfirmed'
export type Run = (argv: string[], timeoutMs: number) => Promise<{ exitCode: number; stdout: string; stderr: string } | undefined>
export type WakeOptions = {
  tries?: number
  // waits between the listings after the first three (the session usually leaves at the first, measured)
  pause?: (ms: number) => Promise<void>
  now?: () => Promise<number>
  // whether the session's transcript holds the text as a user message stamped since `since`
  landed?: (since: number) => Promise<boolean>
  // the same for a background session new since the wake: true makes it a copy of this wake, which is stopped
  copied?: (a: Listed, since: number) => Promise<boolean>
  // sessions that are never a copy: other registered workers (one may wake at the same time with the same answer)
  others?: ReadonlySet<string>
  // The owner's press only (หยุด shell แล้วส่ง): a session's status in its <config>/sessions/<pid>.json, read fresh. One
  // that is shellOnly at both listings is stopped as an idle one is and its background shells ended; one that reads
  // anything else is held as busy, as without it.
  status?: (pid: number) => Promise<string | undefined>
}
type Shell = { pid: number; command: string }

export const stateOf: (a: Listed | undefined) => string = W.stateOf
export const wakeText: (text: string) => string = W.wakeText
export const ended: (a: Listed) => boolean = W.ended
export const holds: (a: Listed) => boolean = W.holds
export const mayBeShell: (a: Listed | undefined) => a is Listed & { pid: number } = W.mayBeShell
export const shellOnly: (a: Listed | undefined, sessionStatus: unknown) => boolean = W.shellOnly
export const shellsIn: (stdout: string, pid: number) => Shell[] = W.shellsIn
// shellsLeft: at the press, a background shell may still run after the stop (the kill failed, or ps could not tell).
export const stopAndWake: (run: Run, claude: string, session: string, text: string, o?: WakeOptions) => Promise<{ outcome: WakeOutcome; detail: string; shellsLeft?: boolean }> = W.stopAndWake
export const transcriptFile: (cfg: string | null | undefined, session: string | undefined, cwd: string | undefined) => string | null = W.transcriptFile
export const ENVELOPE: RegExp = W.ENVELOPE
export const peerBody: (origin: { body?: unknown } | undefined, text: string) => string | undefined = W.peerBody
export const delivered: (tail: string | null | undefined, s: { text: string; at: number }, peers?: boolean) => number | undefined = W.delivered
export const TAIL_BYTES: number = W.TAIL_BYTES
export const userMessageIn: (run: Run, cfg: string | null | undefined, text: string) => (id: string | undefined, dir: string | undefined, since: number) => Promise<boolean> = W.userMessageIn
