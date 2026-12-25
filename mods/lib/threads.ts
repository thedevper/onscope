// The one thread reader: the band and the master pane both read threads through it.
// Formats: docs/formats.md (Thread, Journal). Reads only; hooks and mods never write threads.
import type { EngineInterface } from 'claude-code'

import { dataDir } from './paths'

export type Thread = {
  path: string
  domainDir: string
  id: string
  title: string
  domain: string
  status: string
  session: string
  updated: string
  nodes: string[]
  waitingOnOwner: string | null
  waitingAt: number // when waiting_on_owner was last written (map.mjs waiting_at), 0 when not recorded
  waitingSet: string // the open question set's id (map.mjs waiting_set), '' when none or not recorded
  // One stamp per question of waitingLines(waitingOnOwner), in its order: when that question was first asked in its
  // words (map.mjs waiting_stamps). A question with no usable stamp (an older thread, a stamps line whose count does
  // not match the questions or whose waiting_stamps_at is not waiting_at, an unreadable stamp) takes waitingAt. Empty with no question.
  waitingStamps: number[]
  // Per question, in waitingStamps' order: true when its stamp is its own (read from waiting_stamps), false when it took
  // waitingAt (an unreadable stamp among readable ones stays false: waiting_at moves with every write of the line).
  waitingStamped: boolean[]
  destination: string
  check: string
  next: string
  parked: number
  parkedItems: string[]
  mtimeMs: number
  size: number
}

// The questions of a waiting_on_owner line (map.mjs joins them with ` ;; `), and the stamps of waiting_stamps the same way.
export const waitingLines = (line: string | null | undefined) => (line ?? '').split(/\s+;;\s+/).filter(Boolean)

const unquote = (v: string) => (/^(["']).*\1$/.test(v) ? v.slice(1, -1) : v)
const PLACEHOLDER = /^(none|ไม่มี|-)?$/i

// The parts of a thread file the views need. Missing parts read as empty strings.
export function parseThread(raw: string): Omit<Thread, 'path' | 'domainDir' | 'mtimeMs' | 'size'> {
  const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
  // A trailing ` # …` is a comment, except in waiting_on_owner: a question may say "PR #1".
  const field = (key: string, comments = true) =>
    unquote(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(fm)?.[1]?.replace(comments ? /\s+#.*$/ : /$^/, '').trim() ?? '')
  const line = (label: string) => new RegExp(`^\\*\\*${label}:\\*\\*[ \\t]*(.*)$`, 'm').exec(text)?.[1]?.trim() ?? ''
  const bullets = (heading: string) =>
    (new RegExp(`^## ${heading}[ \\t]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(text)?.[1] ?? '')
      .split('\n')
      .filter(l => l.startsWith('- '))
      .map(l => l.slice(2).trim())
  const body = fm ? text.slice(text.indexOf('\n---', 3) + 4) : text
  const waiting = field('waiting_on_owner', false)
  const waitingOnOwner = waiting === '' || waiting === 'null' ? null : waiting
  const waitingAt = Date.parse(field('waiting_at')) || 0
  const asked = waitingLines(waitingOnOwner)
  // waiting_stamps_at is the waiting_at the stamps were written with; one that differs means an older map.mjs rewrote
  // the questions and left the stamps, so they count as missing. No tag (a map.mjs between the two): trusted as before.
  // Compared with any ` # …` kept, as map.mjs compares the raw lines, so both read one file the same way.
  const tag = field('waiting_stamps_at', false)
  const stamps = tag && tag !== field('waiting_at', false) ? [] : waitingLines(field('waiting_stamps'))
  const own = asked.map((_, i) => (stamps.length === asked.length && Date.parse(stamps[i]!)) || 0)
  const waitingStamps = own.map(ms => ms || waitingAt)
  const parked = bullets('Parked').filter(b => !PLACEHOLDER.test(b))
  return {
    id: field('id'),
    title: /^# (.+)$/m.exec(body)?.[1]?.trim() ?? '',
    domain: field('domain'),
    status: field('status'),
    session: field('session'),
    updated: field('updated'),
    nodes: field('nodes').replace(/^\[|\]$/g, '').split(',').map(n => unquote(n.trim())).filter(Boolean),
    waitingOnOwner,
    waitingAt,
    waitingSet: field('waiting_set').replace(/^null$/, ''),
    waitingStamps,
    waitingStamped: own.map(Boolean),
    destination: line('Destination'),
    check: line('Check'),
    next: bullets('Next')[0] ?? '',
    parked: parked.length,
    parkedItems: parked,
  }
}

// The check mark alone: ⏳, ✅ or ⚠️ (a gap's text is left to the thread).
export function checkMark(check: string): '⏳' | '✅' | '⚠️' {
  if (check.startsWith('✅')) return '✅'
  if (check.startsWith('⚠')) return '⚠️'
  return '⏳'
}

type Fs = Pick<EngineInterface, 'fs' | 'env' | 'plugin'>

function list($: Fs, dir: string) {
  return $.fs.list(dir).catch(() => [])
}

// A listing for a scan that says whether it was complete: a folder that does not exist is empty; one
// that exists but cannot be listed marks the scan incomplete.
async function listChecked($: Fs, dir: string, scan: { complete: boolean }) {
  try {
    return await $.fs.list(dir)
  } catch {
    if (await $.fs.exists(dir).catch(() => true)) scan.complete = false
    return []
  }
}

// Parsed threads by path, kept while mtime and size match; paths gone from the last scan drop out.
const cache = new Map<string, Thread>()

// Every thread under every domain of the data dir.
export async function listThreads($: Fs): Promise<Thread[]> {
  return (await listThreadsChecked($)).threads
}

// The same, and whether the scan was complete: false when a folder that exists could not be listed
// or a thread file could not be read (a folder that does not exist is simply empty).
export async function listThreadsChecked($: Fs): Promise<{ threads: Thread[]; complete: boolean }> {
  const root = await dataDir($)
  const threads: Thread[] = []
  const scan = { complete: true }
  if (root) {
    for (const domain of await listChecked($, `${root}/domains`, scan)) {
      if (domain.kind !== 'dir') continue
      const domainDir = `${root}/domains/${domain.name}`
      for (const entry of await listChecked($, `${domainDir}/threads`, scan)) {
        if (entry.kind !== 'file' || !entry.name.endsWith('.md')) continue
        const path = `${domainDir}/threads/${entry.name}`
        let thread = cache.get(path)
        if (thread?.mtimeMs !== entry.mtimeMs || thread.size !== entry.size) {
          const text = await $.fs.read(path).catch(() => undefined)
          if (typeof text !== 'string') {
            scan.complete = false
            continue
          }
          thread = { ...parseThread(text), path, domainDir, mtimeMs: entry.mtimeMs, size: entry.size }
          cache.set(path, thread)
        }
        threads.push(thread)
      }
    }
  }
  const seen = new Set(threads.map(t => t.path))
  for (const path of cache.keys()) if (!seen.has(path)) cache.delete(path)
  return { threads, complete: scan.complete }
}

// The thread this session last wrote, or undefined: no thread, no band.
export async function latestThreadForSession($: Fs, session: string): Promise<Thread | undefined> {
  // M2 writes the thread's session as sessionSlug(id), so both sides go through the slug.
  const slug = sessionSlug(session)
  const mine = (await listThreads($)).filter(t => t.session && sessionSlug(t.session) === slug && t.destination)
  return mine.sort((a, b) => b.mtimeMs - a.mtimeMs)[0]
}

const pad = (n: number) => String(n).padStart(2, '0')
export const clockTime = (ms: number) => {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// The journal file name's session part. Mirrors sessionSlug in M2's skills/map/scripts/store.mjs
// (scripts/journal.mjs writes journal/<date>-<sessionSlug>.md); keep the two identical.
export const sessionSlug = (s: string) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'nosession'

// The save mark: the mtime of this session's newest journal file (any date), in the thread's
// domain (or _unsorted while the domain is unknown); with no thread, in any domain. Another
// session's journal never moves it.
export async function savedAt($: Fs, session: string, domainDir: string | undefined): Promise<number | undefined> {
  const root = await dataDir($)
  if (!root) return undefined
  // The whole name, never a suffix: slug "a" must not match "b-a"'s file <date>-b-a.md.
  const mine = new RegExp(`^\\d{4}-\\d{2}-\\d{2}-${sessionSlug(session)}\\.md$`) // a slug holds only [A-Za-z0-9_-]
  const dirs = domainDir
    ? [domainDir, `${root}/domains/_unsorted`]
    : (await list($, `${root}/domains`)).filter(d => d.kind === 'dir').map(d => `${root}/domains/${d.name}`)
  let newest: number | undefined
  for (const dir of dirs) {
    for (const file of await list($, `${dir}/journal`)) {
      if (file.kind === 'file' && mine.test(file.name) && (newest === undefined || file.mtimeMs > newest)) newest = file.mtimeMs
    }
  }
  return newest
}

// #647: a wait the worker's thread Next states until a clock time still ahead ("รอ script ถึง 19:37", "wait for CI
// until 14:05"): the words from the wait word to the time, as written (the pane cleans them to draw), else undefined. The time is the local day's; one earlier
// than the thread's last write is the next day's (written at 23:50, "until 00:30").
// A wait word: รอ as its own word (Thai has no spaces, so: after a non-Thai letter, or after ต้อง, กำลัง or ยัง that
// start a word; not followed by บ, ง, ด, ย or อ, as in รอบ, รอง, รอด, รอย, การออก), or wait/waits/waiting; neither
// after a no (ไม่…, อย่า…, don't, do not, not, no, never, without, no need to). The time follows in the same clause.
const TIMED_WAIT = /(?:(?:(?<![\u0E00-\u0E7F])|(?<=(?<![\u0E00-\u0E7F])(?:ต้อง|กำลัง|ยัง)))(?<!(?:ไม่|อย่า)[\u0E00-\u0E7F]*\s+)รอ(?![บงดยอ])|(?<!\b(?:don'?t|do\s+not|not|no|never|without|no\s+need\s+to)\s+)\bwait(?:s|ing)?\b)[^\n;,.:]{0,60}?\b([01]?\d|2[0-3]):([0-5]\d)\b/i
export function timedWait(next: string, writtenMs: number, now: number): string | undefined {
  const m = TIMED_WAIT.exec(next)
  if (!m) return undefined
  const d = new Date(writtenMs || now)
  d.setHours(Number(m[1]), Number(m[2]), 0, 0)
  const at = d.getTime() < (writtenMs || now) - 60_000 ? d.getTime() + 86_400_000 : d.getTime()
  // A time up to 12 hours before the write is one gone by ("was waiting on CI, passed 10:15"), not tomorrow's.
  return now < at && at - (writtenMs || now) < 12 * 3_600_000 ? m[0] : undefined
}
