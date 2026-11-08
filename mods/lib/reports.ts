// The master pane's รายงาน tab (docs/formats.md, Master pane): each worker's latest report only, so the owner reads
// one row per worker instead of scrolling the master's chat (owner 2026-11-05). A report is the last message a worker
// sent the master that has a PR link or reads as done (readsAsReport); a newer one replaces it. Any other message is
// kept as the row's one-line ล่าสุด note and replaces nothing (master review 2026-11-05: "PR #53 merged" wiped a done
// report). A worker that sent no report shows its thread's Check and Next instead. Kept in $.store under REPORTS_KEY:
// one entry per worker, the text redacted as the event log is and cut to MAX_REPORT characters. An entry holds the
// session that wrote it: it is the row of that session only, so a new worker registered under a just-closed worker's
// name never shows the old one's report, even before the next poll prunes it (master review of #55). A worker gone
// from workers.json (ปิด worker), or registered again with another session, takes its entry along. Who may write a row is checked by the pane (keepReport).
import type { EngineInterface } from 'claude-code'

import { clean as redact } from '../../scripts/lib/redact.mjs'

export const REPORTS_KEY = 'masterPaneReports'
export const MAX_REPORT = 4_000
export type Note = { text: string; at: number }
// text '' is no report yet (only a note).
export type Report = { text: string; at: number; read: boolean; session?: string; note?: Note }

const reports = new Map<string, Report>()
let loading: Promise<void> | undefined
let loaded = false // the store was read: only then is it written, so a failed read never wipes what it holds

const PR = 'https://github\\.com/[\\w.-]+/[\\w.-]+/pull/\\d+'
// The link right after "PR" (`PR https://…`, `PR #55: https://…`), else the last pull link in the text.
export const prOf = (text: string) =>
  new RegExp(`\\bPR\\b[^\\S\\n]*(?:#\\d+)?[^\\S\\n]*[:(-]?[^\\S\\n]*(${PR})`).exec(text)?.[1] ?? text.match(new RegExp(PR, 'g'))?.at(-1)
// A report: a PR link, or done in words (done, เสร็จ) or in its STATUS state.
export const readsAsReport = (text: string, state?: unknown) => Boolean(prOf(text)) || /\bdone\b|เสร็จ/i.test(text) || state === 'done'

// What is kept of a message: redacted (private spans, credential lines), then cut.
export function keepable(text: string): string {
  const kept = redact(text).trim()
  const chars = [...kept]
  return chars.length > MAX_REPORT ? `${chars.slice(0, MAX_REPORT - 1).join('')}…` : kept
}

async function save($: EngineInterface) {
  if (loaded) await $.store.set(REPORTS_KEY, [...reports]).catch(() => undefined)
}

// One load, shared by every caller: a report taken while the store is still being read waits for it, so its save
// never writes over what the store held; a failed read is tried again at the next call. Stored text is redacted again
// on load, so a newer redact rule covers it too.
export function loadReports($: EngineInterface): Promise<void> {
  return (loading ??= $.store.get(REPORTS_KEY).then(raw => {
    loaded = true
    for (const p of Array.isArray(raw) ? raw : []) {
      const [k, v] = Array.isArray(p) ? (p as [unknown, Partial<Report> | undefined]) : []
      if (typeof k !== 'string' || reports.has(k) || typeof v?.text !== 'string' || typeof v.at !== 'number') continue
      const n = v.note
      const note = n && typeof n.text === 'string' && typeof n.at === 'number' ? { text: keepable(n.text), at: n.at } : undefined
      const session = typeof v.session === 'string' ? { session: v.session } : {}
      reports.set(k, { text: keepable(v.text), at: v.at, read: v.read === true, ...session, ...(note ? { note } : {}) })
    }
  }, () => {
    loading = undefined
  }))
}

// A worker's message: a report replaces its old one (and the note older than it); anything else only becomes the
// note. The same text again (one message can arrive twice) changes nothing. An entry of another session is replaced.
export async function takeReport($: EngineInterface, worker: string, session: string, text: string, at: number, report: boolean) {
  await loadReports($)
  const kept = keepable(text)
  if (!kept) return
  const old = mine(worker, session)
  if (report) {
    if (old?.text === kept) return
    reports.set(worker, { text: kept, at, read: false, session })
  } else {
    if (old?.note?.text === kept) return
    reports.set(worker, { ...(old ?? { text: '', at: 0, read: true }), session, note: { text: kept, at } })
  }
  await save($)
}

export async function markRead($: EngineInterface, worker: string, session: string | null | undefined) {
  const r = mine(worker, session)
  if (!r || r.read) return
  reports.set(worker, { ...r, read: true })
  await save($)
}

// The entry of a worker written by this session; undefined for none, or for one a session no longer registered wrote.
// An entry stored before entries held their session (onscope 0.3.24 and before) is the registered worker's, so an
// upgrade loses no report; the next write or poll stamps the session on it.
const mine = (worker: string, session: string | null | undefined) => {
  const r = reports.get(worker)
  return r && (r.session === undefined || (session && r.session === session)) ? r : undefined
}

// Only entries of the workers still registered, with the session that wrote them, stay (ปิด worker, one gone from
// workers.json, or its name registered again). `sessionOf`: a registered worker's session (null before its start
// bound one), undefined when it is not registered. An entry with no session takes the registered one.
export async function pruneReports($: EngineInterface, sessionOf: (worker: string) => string | null | undefined) {
  await loadReports($)
  let changed = false
  for (const [k, r] of [...reports]) {
    const session = sessionOf(k)
    if (session === undefined || (r.session !== undefined && r.session !== session)) {
      reports.delete(k)
      changed = true
    } else if (r.session === undefined && session) {
      reports.set(k, { ...r, session })
      changed = true
    }
  }
  if (changed) await save($)
}

// The row of one worker: its report, else its thread's Check and Next (never unread: nothing was sent), with its note.
// A Check that is only a mark (⏳, a bare ✅) says nothing and is left out.
export function reportFor(worker: string, session: string | null | undefined, thread: { check: string; next: string; mtimeMs: number } | undefined): Report & { sent: boolean } {
  const r = mine(worker, session)
  if (r?.text) return { ...r, sent: true }
  const check = thread?.check && !/^[\s✅⏳⚠️]*$/u.test(thread.check) ? `Check: ${thread.check}` : ''
  const text = keepable([check, thread?.next && `Next: ${thread.next}`].filter(Boolean).join('\n'))
  return { text, at: text ? thread?.mtimeMs ?? 0 : NaN, read: true, sent: false, ...(r?.note ? { note: r.note } : {}) }
}
