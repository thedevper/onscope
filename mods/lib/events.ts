// The master pane's event log (docs/formats.md, Pane event log): every step the pane takes, one JSON
// line each, in D/pane-events.jsonl, so a reported symptom can be traced afterwards. Events are held in
// memory and appended once per poll by one shell `cat >>` (no append in $.fs, and a rewrite of the file
// each second would be wasteful). The file turns over to pane-events.1.jsonl past FILE_MAX, so the two
// hold 5 MB at most and each stays readable by $.fs (4 MiB); lines older than KEEP_MS are dropped once
// an hour from both files. Text is redacted as every onscope write is (scripts/lib/redact.mjs): a line that holds a
// credential shape is dropped whole.
import type { EngineInterface } from 'claude-code'

import { clean as redact } from '../../scripts/lib/redact.mjs'

export const EVENTS = 'pane-events.jsonl'
export const OLD_EVENTS = 'pane-events.1.jsonl'
export const FILE_MAX = 2_500_000
export const KEEP_MS = 7 * 86_400_000
const PRUNE_MS = 3_600_000
const HELD_MAX = 2_000 // events held while the file cannot be written: the oldest go first

let held: string[] = []
let flushing: Promise<void> = Promise.resolve()
let prunedAt = -Infinity

// Every string in a value, in arrays and objects too, cut to 200 characters (the last an ellipsis); keys and shape kept.
export function cut(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(cut)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x)]))
  const chars = typeof v === 'string' ? [...v] : []
  return chars.length > 200 ? `${chars.slice(0, 199).join('')}…` : v
}

// One step. Each field is redacted as raw text, then cut to 200 characters; the line is redacted again. A field never replaces at or kind.
export async function note($: EngineInterface, kind: string, fields: Record<string, unknown> = {}) {
  const at = new Date(await $.clock.now()).toISOString()
  const line = redact(JSON.stringify({ at, kind, ...Object.fromEntries(Object.entries(fields).filter(([k]) => k !== 'at' && k !== 'kind').map(([k, v]) => [k, cut(redactAll(v))])) }).replace(/[\r\n]+/g, ' '))
  if (!line.trim()) return
  held.push(line)
  if (held.length > HELD_MAX) held = held.slice(-HELD_MAX)
}

// Every string in a value redacted (private spans, credential lines), keys and shape kept.
export function redactAll(v: unknown): unknown {
  if (typeof v === 'string') return redact(v)
  if (Array.isArray(v)) return v.map(redactAll)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactAll(x)]))
  return v
}

// A file only this user reads, written whole or appended to by the shell: the log holds the owner's answers.
export async function writePrivate($: EngineInterface, path: string, text: string, append = false) {
  const r = await $.process.run(['/bin/sh', '-c', `umask 077 && mkdir -p "$(dirname "$1")" && cat ${append ? '>>' : '>'} "$1"`, 'sh', path], { stdin: text, timeoutMs: 5_000 })
  if (r.exitCode !== 0) throw new Error(r.stderr.trim() || `sh exited ${r.exitCode}`)
}

// A file only this user reads, replaced whole: written to a temp file of its own beside it, then moved over it, so a
// reader never sees half of it. On a failure the temp file goes and the error is thrown.
export async function replacePrivate($: EngineInterface, path: string, text: string) {
  const tmp = `${path}.${(await $.clock.now()).toString(36)}${Math.random().toString(36).slice(2, 10)}.tmp`
  try {
    await writePrivate($, tmp, text)
    const r = await $.process.run(['/bin/mv', '-f', tmp, path], { timeoutMs: 5_000 })
    if (r.exitCode !== 0) throw new Error(r.stderr.trim() || `mv exited ${r.exitCode}`)
  } catch (err) {
    await $.process.run(['/bin/rm', '-f', tmp], { timeoutMs: 5_000 }).catch(() => undefined)
    throw err
  }
}

// Appends what is held, one call at a time: a call waits for the one before it and then writes what is held
// by then, so what was noted before a flush is in the file once it resolves. Held events stay held when the write fails.
export function flush($: EngineInterface, D: string): Promise<void> {
  return (flushing = flushing.then(() => flushNow($, D)).catch(() => undefined))
}

async function flushNow($: EngineInterface, D: string) {
  const path = `${D}/${EVENTS}`
  const now = await $.clock.now()
  if (now - prunedAt >= PRUNE_MS) {
    prunedAt = now
    await prune($, D, now).catch(() => undefined)
    await pruneIncidents($, D, now).catch(() => undefined)
  }
  if (!held.length) return
  const lines = held
  held = []
  const chunk = `${lines.join('\n')}\n`
  try {
    const size = (await $.fs.stat(path).catch(() => undefined))?.size ?? 0
    if (size && size + new TextEncoder().encode(chunk).length > FILE_MAX) await $.process.run(['/bin/mv', '-f', path, `${D}/${OLD_EVENTS}`], { timeoutMs: 5_000 })
    await writePrivate($, path, chunk, true)
  } catch {
    held = [...lines, ...held].slice(-HELD_MAX)
  }
}

const atOf = (line: string) => Date.parse(/^\{"at":"([^"]+)"/.exec(line)?.[1] ?? '')

// Lines older than KEEP_MS go: the old file whole once its newest line is that old, the current one
// rewritten without them.
// Both files, the same way; a file left with no line is removed.
async function prune($: EngineInterface, D: string, now: number) {
  for (const name of [OLD_EVENTS, EVENTS]) {
    const path = `${D}/${name}`
    const text = await $.fs.read(path).catch(() => undefined)
    if (typeof text !== 'string') continue
    const lines = text.split('\n').filter(Boolean)
    const kept = lines.filter(l => !(now - atOf(l) > KEEP_MS))
    if (kept.length === lines.length) continue
    if (!kept.length) {
      await $.process.run(['/bin/rm', '-f', path], { timeoutMs: 5_000 })
      continue
    }
    // Written aside, then moved over the log: a write cut short never truncates it.
    await writePrivate($, `${path}.prune`, `${kept.join('\n')}\n`)
    await $.process.run(['/bin/mv', '-f', `${path}.prune`, path], { timeoutMs: 5_000 })
  }
}

// Incidents (D/incidents/*.json, the master pane's รายงานปัญหา) last written more than INCIDENT_KEEP_MS ago are removed:
// each holds the owner's answers. Run with the log's prune: at the first flush and once an hour after.
const INCIDENT_KEEP_MS = 30 * 86_400_000
async function pruneIncidents($: EngineInterface, D: string, now: number) {
  const list = await $.fs.list(`${D}/incidents`).catch(() => [])
  const old = list.filter(f => f.kind === 'file' && f.name.endsWith('.json') && now - f.mtimeMs > INCIDENT_KEEP_MS).map(f => `${D}/incidents/${f.name}`)
  if (old.length) await $.process.run(['/bin/rm', '-f', '--', ...old], { timeoutMs: 5_000 })
}

// The last `n` events written, oldest first, as parsed objects (a line that does not parse is kept as text).
export async function lastEvents($: EngineInterface, D: string, n = 200): Promise<unknown[]> {
  const read = async (p: string) => ((await $.fs.read(`${D}/${p}`).catch(() => '')) as string).split('\n').filter(Boolean)
  let lines = await read(EVENTS)
  if (lines.length < n) lines = [...(await read(OLD_EVENTS)), ...lines]
  return lines.slice(-n).map(l => {
    try {
      return JSON.parse(l) as unknown
    } catch {
      return l
    }
  })
}
