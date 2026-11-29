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
  // The pid of a live process that holds `session` (its <config>/sessions/<pid>.json), read when the listing says it
  // has ended or does not list it: waited for before the wake, and held as busy while it runs (#423). With the file's
  // procStart, a pid now running a process started at another time (the pid given out again) is not waited for.
  pidOf?: (session: string) => Promise<number | { pid: number; procStart?: string } | undefined>
}
type Shell = { pid: number; start: string; command: string }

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
export const WITHOUT_MASTER: string = W.WITHOUT_MASTER
export const withoutMaster: (argv: string[]) => string[] = W.withoutMaster
export const userMessageIn: (run: Run, cfg: string | null | undefined, text: string) => (id: string | undefined, dir: string | undefined, since: number) => Promise<boolean> = W.userMessageIn

// A newer answer for a kept one (#420): the owner pressed a choice in the pane, the answer was kept (its worker busy
// or not found), and meanwhile another answer to the same question reached the worker, most often the master passing
// on the owner's pick from its own chat ("ตอบ: B (final, supersedes A)"). The kept press must then never follow it.

// A choice as the owner and the master write it: without the worker's own recommendation mark.
export const bareChoice = (o: string) => o.replace(/\s*\((?:แนะนำ|recommended)\)\s*$/i, '').trim()

// A letter, mark or digit of any script: a choice followed by one is part of a longer word ("push" in "pushed",
// "ไม่" in "ไม่ได้"), never the choice itself.
const WORD = /[\p{L}\p{M}\p{N}]/u
// The labels a message names its answer with: "ตอบ:" / "answer:", "Q2:", after an "@worker-3" or not. An "@worker-3"
// alone is only an address: what follows it answers only when it is a whole choice ("@worker-3 B", "@worker-3 B
// (final)"), never prose that starts with one ("@worker-3 push the docs fix after CI"). Any other "<words>:" ("From
// the master: rebase first.") is prose, never a label.
const AT = /^@[^\s:]+[\s:]+/
// What may follow a choice after an "@worker-3" alone: nothing, a stop, or one note in brackets ("@worker-3 B (final,
// supersedes A)"); never more words.
const TAIL = /^\s*[.!]?\s*(?:\([^)]*\))?\s*[.!]?$/
const LABEL = /^(?:ตอบ|answer|Q\d+)\s*:\s*/i
// The pane's own late send ends with the press time (master-pane.tsx deliverQueued).
const PRESSED = /\s*\(กดใน master pane เมื่อ [^)]*\)$/
// The master's --approve relay (scripts/lib/approve.mjs): its last line is "<the [อนุมัติ] question> → <the pick>".
const RELAYED = /^\[อนุมัติ\].*\s→\s(.+)$/

// The choice a message answers with, the longest when one choice starts another ("คลิปเดิม แต่ตัดต้น" over
// "คลิปเดิม"): the whole message when it is only a choice, a line that starts with one after a label ("ตอบ: B (final,
// supersedes A)"), or the pick of the master's approval relay. A choice in prose, at a line's start or mid-sentence
// ("ไม่ต้อง push ตอนนี้", "push the docs fix after CI"), answers nothing: that sends the kept answer, with its press
// time, where reading prose as an answer would drop the owner's press.
function answerIn(text: string, choices: string[]): string | undefined {
  const byLength = choices.filter(Boolean).sort((a, b) => b.length - a.length)
  const whole = text.replace(PRESSED, '').trim()
  const only = byLength.find(o => whole === o)
  if (only !== undefined) return only
  for (const line of text.split('\n')) {
    const t = line.trim()
    const at = AT.exec(t)?.[0] ?? ''
    const rest = t.slice(at.length).trim()
    const label = LABEL.exec(rest)?.[0]
    if (at && !label) {
      const r = rest.replace(PRESSED, '').trim()
      const c = byLength.find(o => r.startsWith(o) && TAIL.test(r.slice(o.length)))
      if (c !== undefined) return c
      continue
    }
    const head = RELAYED.exec(t)?.[1].trim() ?? (label ? rest.slice(label.length).trim() : undefined)
    const c = head === undefined ? undefined : byLength.find(o => head.startsWith(o) && !WORD.test(head[o.length] ?? ' '))
    if (c !== undefined) return c
  }
  return undefined
}

// Only a prompt, a cross-session message (both "user") or one queued while busy can carry an answer; the assistant's
// and tools' lines, most of a transcript's bytes, are skipped before they are parsed.
const MESSAGE = /"type":"(?:user|queue-operation)"/

// The first message the session got since `s.at` (a prompt, one queued while it was busy, or a cross-session message)
// that answers the question with another of its choices than the kept `s.choice`: its time and words, or undefined.
// `mine`: the texts the pane itself sent this worker, which answer their own questions, not this one. A tool result
// (the worker reading its thread, which lists every choice), a hook's meta prompt and a background task's notification
// (its output, prose) do not count.
export function newerAnswer(tail: string | null | undefined, s: { choice: string; at: number }, others: string[], mine: string[] = []): { at: number; text: string } | undefined {
  const kept = bareChoice(s.choice)
  const choices = [...new Set(others.map(bareChoice))].filter(o => o && o !== kept)
  if (!tail || !choices.length) return undefined
  const own = new Set(mine.map(t => t.trim()))
  for (const line of tail.split('\n')) {
    if (!MESSAGE.test(line) || !choices.some(o => line.includes(JSON.stringify(o).slice(1, -1)))) continue
    let e: { type?: string; operation?: string; content?: unknown; timestamp?: string; isMeta?: boolean; origin?: { body?: unknown; kind?: unknown }; message?: { content?: unknown } }
    try {
      e = JSON.parse(line)
    } catch {
      continue
    }
    const stamped = Date.parse(e?.timestamp ?? '')
    if (!(stamped >= s.at) || e.isMeta || e.origin?.kind === 'task-notification') continue
    const c = e.type === 'queue-operation' && e.operation === 'enqueue' ? e.content : e.type === 'user' ? e.message?.content : undefined
    const whole = typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text as string).join('\n') : ''
    const text = (peerBody(e.origin, whole) ?? whole).trim()
    if (own.has(text) || own.has(text.replace(PRESSED, ''))) continue
    const a = answerIn(text, [kept, ...choices])
    if (a !== undefined && a !== kept) return { at: stamped, text }
  }
  return undefined
}
