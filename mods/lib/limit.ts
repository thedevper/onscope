// A worker whose turn ended on Claude Code's usage limit (incident 2026-11-08: six workers hit it at once, `claude
// agents` kept listing them busy, and nothing woke them after the reset). Claude Code 2.1.319 writes the limit as a
// synthetic assistant entry in the session's transcript (tests/fixtures/real/usage-limit.ts): `isApiErrorMessage`,
// `apiError: "usage_limit_reached"`, the reset as epoch seconds in `apiErrorParams.rate_limit_info.resetsAt` (and
// `quotaLimits.resetsAt`), and its text "You've hit your 5-hour limit · resets 2:40am (Asia/Bangkok)". Only system and
// bookkeeping lines follow it until the next message. No imports: the pane runs in the engine.

// at: the entry's time; resetAt: when the limit resets (epoch ms), undefined when it cannot be read.
export type LimitStop = { at: number; text: string; resetAt?: number }

// What the pane sends a worker once its limit has reset. It answers nothing: the owner's answers stay as they were.
export const LIMIT_WAKE = 'the usage limit has reset: continue from where you stopped; an owner answer you got just before stays as it was'

// Limit wakes go a few at a time, spaced, never all at once: Orca #56795 reports a host crashing when a resume started
// many sessions (about 150) in one go. A batch of up to `atOnce` starts once the one before ended and LIMIT_WAKE_GAP_MS
// passed since its start. The gap is a guess, kept short: a stop-then-wake takes seconds, and a worker's own pace is its
// turn. Known limit: the cap bounds how many wakes START together, not how many woken workers run at once; each batch
// leaves its workers running, so after many batches they all do.
export const LIMIT_WAKE_AT_ONCE = 2
export const LIMIT_WAKE_GAP_MS = 30_000
// broker.json's limitWakeAtOnce: a whole number from 1 to 10, else LIMIT_WAKE_AT_ONCE.
export const limitWakeAtOnceOk = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 10
export const limitWakeAtOnce = (n: unknown): number => (limitWakeAtOnceOk(n) ? n : LIMIT_WAKE_AT_ONCE)
// A batch still running this long after its start no longer holds the next: one wake that never settles must not keep
// every other worker asleep.
export const LIMIT_WAKE_HOLD_MS = 5 * 60_000
// How many limit wakes may start now: none while the last batch still runs (up to LIMIT_WAKE_HOLD_MS) or within the
// gap after it started. A clock set back past the last start counts as a start just now (the caller moves its mark to now), so the gap
// and the hold both run from there and no batch starts beside a running wake (#988).
export const limitWakesNow = (running: number, lastBatchAt: number | undefined, now: number, atOnce = LIMIT_WAKE_AT_ONCE): number => {
  const since = lastBatchAt === undefined ? Infinity : Math.max(0, now - lastBatchAt)
  return since < LIMIT_WAKE_GAP_MS || (running > 0 && since < LIMIT_WAKE_HOLD_MS) ? 0 : atOnce
}

type Entry = { type?: unknown; isMeta?: unknown; isSidechain?: unknown; timestamp?: unknown; isApiErrorMessage?: unknown; apiError?: unknown; apiErrorParams?: { rate_limit_info?: { resetsAt?: unknown } }; quotaLimits?: { resetsAt?: unknown }; message?: { content?: unknown } }

const textOf = (e: Entry) => {
  const c = e.message?.content
  if (typeof c === 'string') return c
  return Array.isArray(c) ? c.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text as string).join('\n') : ''
}
const LIMIT_TEXT = /\bhit your\b.*\blimit\b/i

// The limit stop the transcript ends on: its last user or assistant entry (a user entry after it is a new turn).
// A cut first line, or any other line that does not parse, is skipped.
export function limitStop(tail: string | null | undefined): LimitStop | undefined {
  if (!tail) return undefined
  const lines = tail.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    let e: Entry
    try {
      e = JSON.parse(lines[i]!) as Entry
    } catch {
      continue
    }
    if (!e || (e.type !== 'user' && e.type !== 'assistant') || e.isMeta === true || e.isSidechain === true) continue
    const text = textOf(e)
    if (e.type !== 'assistant' || !(e.apiError === 'usage_limit_reached' || (e.isApiErrorMessage === true && LIMIT_TEXT.test(text)))) return undefined
    const at = Date.parse(typeof e.timestamp === 'string' ? e.timestamp : '')
    if (!Number.isFinite(at)) return undefined
    const secs = [e.apiErrorParams?.rate_limit_info?.resetsAt, e.quotaLimits?.resetsAt].find(x => typeof x === 'number' && Number.isFinite(x) && x > 0) as number | undefined
    const resetAt = secs !== undefined ? secs * 1000 : resetFromText(text, at)
    return { at, text: text.trim(), ...(resetAt !== undefined ? { resetAt } : {}) }
  }
  return undefined
}

// "resets 2:40am (Asia/Bangkok)", "resets 11pm", "resets 14:05": the next such wall time after `at`, in the zone named,
// else the machine's own. A date ("resets Nov 12, 9am"), an unknown zone or no time at all is unreadable: undefined.
export function resetFromText(text: string, at: number): number | undefined {
  const m = /\bresets\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?![\w:])(?:\s*\(([^)]+)\))?/i.exec(text)
  if (!m || (!m[2] && !m[3])) return undefined
  let h = Number(m[1])
  const min = Number(m[2] ?? 0)
  const half = m[3]?.toLowerCase()
  if (min > 59 || (half ? h < 1 || h > 12 : h > 23)) return undefined
  if (half) h = (h % 12) + (half === 'pm' ? 12 : 0)
  const wall = wallClock(m[4]?.trim())
  if (!wall) return undefined
  const day = wall(at)
  for (const add of [0, 1]) {
    const t = toEpoch(wall, day.y, day.mo, day.d + add, h, min)
    if (t !== undefined && t > at) return t
  }
  return undefined
}

type Wall = (t: number) => { y: number; mo: number; d: number; h: number; mi: number; s: number }
// A zone's wall clock for an instant: the machine's own with no zone, else Intl's; undefined for a zone it does not know.
function wallClock(zone: string | undefined): Wall | undefined {
  if (!zone) return t => { const x = new Date(t); return { y: x.getFullYear(), mo: x.getMonth(), d: x.getDate(), h: x.getHours(), mi: x.getMinutes(), s: x.getSeconds() } }
  let f: Intl.DateTimeFormat
  try {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
  } catch {
    return undefined
  }
  return t => {
    const p = Object.fromEntries(f.formatToParts(t).map(x => [x.type, Number(x.value)]))
    return { y: p.year!, mo: p.month! - 1, d: p.day!, h: p.hour! % 24, mi: p.minute!, s: p.second! }
  }
}
// The instant a wall time names in that clock: the UTC reading less the zone's offset, the offset read again at the
// guess so a change of offset (summer time) between them is followed. A wall time that does not exist reads undefined.
function toEpoch(wall: Wall, y: number, mo: number, d: number, h: number, mi: number): number | undefined {
  const want = Date.UTC(y, mo, d, h, mi)
  const offset = (t: number) => { const w = wall(t); return Date.UTC(w.y, w.mo, w.d, w.h, w.mi, w.s) - Math.floor(t / 1000) * 1000 }
  let t = want - offset(want)
  t = want - offset(t)
  const w = wall(t)
  return Date.UTC(w.y, w.mo, w.d, w.h, w.mi) === want ? t : undefined
}
