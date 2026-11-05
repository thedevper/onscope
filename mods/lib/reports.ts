// The master pane's รายงาน tab (docs/formats.md, Master pane): each worker's latest report only, so the owner reads
// one row per worker instead of scrolling the master's chat (owner 2026-11-05). A report is the last message a worker
// sent the master that has a PR link or reads as done (readsAsReport); a newer one replaces it. Any other message is
// kept as the row's one-line ล่าสุด note and replaces nothing (master review 2026-11-05: "PR #53 merged" wiped a done
// report). A worker that sent no report shows its thread's Check and Next instead. Kept in $.store under REPORTS_KEY:
// one entry per worker, the text redacted as the event log is and cut to MAX_REPORT characters. A worker gone from
// workers.json (ปิด worker) takes its entry along. Who may write a row is checked by the pane (keepReport).
import type { EngineInterface } from 'claude-code'

import { clean as redact } from '../../scripts/lib/redact.mjs'

export const REPORTS_KEY = 'masterPaneReports'
export const MAX_REPORT = 4_000
export type Note = { text: string; at: number }
// text '' is no report yet (only a note).
export type Report = { text: string; at: number; read: boolean; note?: Note }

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
      reports.set(k, { text: keepable(v.text), at: v.at, read: v.read === true, ...(note ? { note } : {}) })
    }
  }, () => {
    loading = undefined
  }))
}

// A worker's message: a report replaces its old one (and the note older than it); anything else only becomes the
// note. The same text again (one message can arrive twice) changes nothing.
export async function takeReport($: EngineInterface, worker: string, text: string, at: number, report: boolean) {
  await loadReports($)
  const kept = keepable(text)
  if (!kept) return
  const old = reports.get(worker)
  if (report) {
    if (old?.text === kept) return
    reports.set(worker, { text: kept, at, read: false })
  } else {
    if (old?.note?.text === kept) return
    reports.set(worker, { ...(old ?? { text: '', at: 0, read: true }), note: { text: kept, at } })
  }
  await save($)
}

export async function markRead($: EngineInterface, worker: string) {
  const r = reports.get(worker)
  if (!r || r.read) return
  reports.set(worker, { ...r, read: true })
  await save($)
}

// Only entries of the workers still registered stay (ปิด worker, or one gone from workers.json).
export async function pruneReports($: EngineInterface, keep: (worker: string) => boolean) {
  await loadReports($)
  let gone = false
  for (const k of [...reports.keys()]) if (!keep(k)) gone = reports.delete(k) || gone
  if (gone) await save($)
}

// The row of one worker: its report, else its thread's Check and Next (never unread: nothing was sent), with its note.
// A Check that is only a mark (⏳, a bare ✅) says nothing and is left out.
export function reportFor(worker: string, thread: { check: string; next: string; mtimeMs: number } | undefined): Report & { sent: boolean } {
  const r = reports.get(worker)
  if (r?.text) return { ...r, sent: true }
  const check = thread?.check && !/^[\s✅⏳⚠️]*$/u.test(thread.check) ? `Check: ${thread.check}` : ''
  const text = keepable([check, thread?.next && `Next: ${thread.next}`].filter(Boolean).join('\n'))
  return { text, at: text ? thread?.mtimeMs ?? 0 : NaN, read: true, sent: false, ...(r?.note ? { note: r.note } : {}) }
}
