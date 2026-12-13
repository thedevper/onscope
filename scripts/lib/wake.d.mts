// Types for wake.mjs, which the master pane loads as plain JS (through mods/lib/wake.ts) and worker.mjs --wake loads
// directly, for claude plugin validate --strict (#786). The types were in mods/lib/wake.ts, which now re-exports them.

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
  // #1115: how long (ms) to read `landed` after Claude Code says it woke the session; not shown by then, the wake is
  // unconfirmed rather than sent. Unset (the pane, which checks the transcript itself after): those words are sent.
  confirm?: number
  // the same for a background session new since the wake: true makes it a copy of this wake, which is stopped
  copied?: (a: Listed, since: number) => Promise<boolean>
  // sessions that are never a copy: other registered workers (one may wake at the same time with the same answer)
  others?: ReadonlySet<string>
  // The owner's press only (หยุด shell แล้วส่ง): a session's status in its <config>/sessions/<pid>.json, read fresh. One
  // that is shellOnly at both listings is stopped as an idle one is and its background shells ended; one that reads
  // anything else is held as busy, as without it.
  status?: (pid: number) => Promise<string | undefined>
  // The pid of a live process that holds `session` (its <config>/sessions/<pid>.json), read when the listing says it
  // has ended or does not list it: waited for before the wake, and held as busy while it runs (#423). With the file's
  // procStart, a pid now running a process started at another time (the pid given out again) is not waited for.
  pidOf?: (session: string) => Promise<number | { pid: number; procStart?: string } | undefined>
}
export type Shell = { pid: number; start: string; command: string }
export type PsRow = { pid: number; ppid: number; pgid: number; cpu: number; start: string; command: string }

export declare function transcriptFile(cfg: string | null | undefined, session: string | undefined, cwd: string | undefined): string | null
export declare const ENVELOPE: RegExp
export declare const peerBody: (origin: { body?: unknown } | undefined, text: string) => string | undefined
export declare function delivered(tail: string | null | undefined, s: { text: string; at: number }, peers?: boolean): number | undefined
export declare const TAIL_BYTES: number
export declare const userMessageIn: (run: Run, cfg: string | null | undefined, text: string) => (id: string | undefined, dir: string | undefined, since: number) => Promise<boolean>
export declare const stateOf: (a: Listed | undefined) => string
export declare const wakeText: (text: string) => string
export declare const ended: (a: Listed) => boolean
// A background entry listed working with no pid and no status: died mid-turn, or only starting (#924).
export declare const stalled: (a: Listed) => boolean
// How long such an entry must stay so before stopAndWake reads it dead.
export declare const STALL_SETTLE_MS: number
export declare const holds: (a: Listed) => boolean
export declare const mayBeShell: (a: Listed | undefined) => a is Listed & { pid: number }
export declare const shellOnly: (a: Listed | undefined, sessionStatus: unknown) => boolean
export declare const MASTER_VAR: RegExp
export declare const WITHOUT_MASTER: string
export declare const withoutMaster: (argv: string[]) => string[]
export declare function listAgents(run: Run, claude: string): Promise<Listed[] | undefined>
// shellsLeft: at the press, a background shell may still run after the stop (the kill failed, or ps could not tell).
export declare function stopAndWake(run: Run, claude: string, session: string, text: string, o?: WakeOptions): Promise<{ outcome: WakeOutcome; detail: string; shellsLeft?: boolean }>
export declare function stallLimitMs(minutes: unknown): number
export declare const PS_TREE: string[]
export declare const cpuSeconds: (t: unknown) => number
export declare const psRows: (stdout: unknown) => PsRow[]
export declare const shellsIn: (stdout: string, pid: number) => Shell[]
export declare const isClaude: (command: unknown) => boolean
export declare const GRACE_MS: number
export declare const GRACE_STEP_MS: number
