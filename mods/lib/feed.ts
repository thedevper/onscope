// The master pane's ข้อความ box (#548): the last messages workers sent the master, newest first, each new until the
// owner has seen it (pressed its row, or อ่านแล้วทั้งหมด) or answered its worker (a pane answer or an `@worker` reply).
// Every message the pane takes as a worker's own (keepReport: the kernel-checked pid of the worker's live session)
// goes in, report or not; a worker's STATUS-only message does not. Kept in $.store under FEED_KEY, the text redacted
// and cut as a report is (keepable), at most FEED_MAX entries: the rows the box shows, so its new count is what it shows. Unlike a report, an entry outlives its worker: it is a
// message that was sent, so a closed worker's last word stays until newer ones push it out.
import type { EngineInterface } from 'claude-code'

import { keepable } from './reports'

export const FEED_KEY = 'masterPaneFeed'
export const FEED_MAX = 5
export type FeedItem = { worker: string; text: string; at: number; seen: boolean }

let feed: FeedItem[] = [] // newest first
let loading: Promise<void> | undefined
let loaded = false // the store was read: only then is it written, so a failed read never wipes what it holds

async function save($: EngineInterface) {
  if (loaded) await $.store.set(FEED_KEY, feed).catch(() => undefined)
}

const valid = (v: Partial<FeedItem> | undefined): v is FeedItem =>
  typeof v?.worker === 'string' && typeof v.text === 'string' && typeof v.at === 'number' && Number.isFinite(v.at)

// One load shared by every caller, as loadReports; stored text is redacted again, so a newer redact rule covers it.
export function loadFeed($: EngineInterface): Promise<void> {
  // A read or a stored entry that fails leaves `loaded` false (nothing is written over the store) and is tried again.
  return (loading ??= Promise.resolve()
    .then(() => $.store.get(FEED_KEY))
    .then(raw => {
      const old = (Array.isArray(raw) ? raw : []).filter(valid).map(v => ({ ...v, text: keepable(v.text), seen: v.seen === true })).filter(v => v.text)
      feed = [...feed, ...old].sort((a, b) => b.at - a.at).slice(0, FEED_MAX)
      loaded = true
    })
    .catch(() => {
      loading = undefined
    }))
}

// A worker's message. The same text as that worker's newest entry changes nothing (one message can arrive twice).
export async function addToFeed($: EngineInterface, worker: string, text: string, at: number) {
  await loadFeed($)
  const kept = keepable(text)
  if (!kept || feed.find(f => f.worker === worker)?.text === kept) return
  feed = [{ worker, text: kept, at, seen: false }, ...feed].sort((a, b) => b.at - a.at).slice(0, FEED_MAX) // two messages may land out of order
  await save($)
}

// Marks seen every entry `which` picks (all when none is given): its row was pressed, or its worker answered.
export async function seeFeed($: EngineInterface, which: (f: FeedItem) => boolean = () => true) {
  await loadFeed($)
  if (!feed.some(f => !f.seen && which(f))) return
  feed = feed.map(f => (!f.seen && which(f) ? { ...f, seen: true } : f))
  await save($)
}

// The owner answered `worker` (a pane answer or an `@worker` reply): its messages are seen.
// Never throws: it runs before the answer is sent, and a failure here must not stop the answer.
export async function seeWorker($: EngineInterface, worker: string) {
  await seeFeed($, f => f.worker === worker).catch(() => undefined)
}

export const feedItems = (): readonly FeedItem[] => feed

// A worker's own colour in the pane: picked from the theme's `names` by its name, so it stays the same on every
// draw, after a reload and in every box that names it.
export function nameColor(name: string, names: readonly string[]): string {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return names[h % names.length]!
}
