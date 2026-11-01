// The one thread reader: the band and the master pane both read threads through it.
// Formats: docs/formats.md (Thread, Journal). Reads only; hooks and mods never write threads.
import type { EngineInterface } from 'claude-code'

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
  destination: string
  check: string
  next: string
  parked: number
  mtimeMs: number
  size: number
}

const unquote = (v: string) => (/^(["']).*\1$/.test(v) ? v.slice(1, -1) : v)
const PLACEHOLDER = /^(none|ไม่มี|-)?$/i

// The parts of a thread file the views need. Missing parts read as empty strings.
export function parseThread(raw: string): Omit<Thread, 'path' | 'domainDir' | 'mtimeMs' | 'size'> {
  const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
  const field = (key: string) =>
    unquote(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(fm)?.[1]?.replace(/\s+#.*$/, '').trim() ?? '')
  const line = (label: string) => new RegExp(`^\\*\\*${label}:\\*\\*[ \\t]*(.*)$`, 'm').exec(text)?.[1]?.trim() ?? ''
  const bullets = (heading: string) =>
    (new RegExp(`^## ${heading}[ \\t]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(text)?.[1] ?? '')
      .split('\n')
      .filter(l => l.startsWith('- '))
      .map(l => l.slice(2).trim())
  const body = fm ? text.slice(text.indexOf('\n---', 3) + 4) : text
  const waiting = field('waiting_on_owner')
  return {
    id: field('id'),
    title: /^# (.+)$/m.exec(body)?.[1]?.trim() ?? '',
    domain: field('domain'),
    status: field('status'),
    session: field('session'),
    updated: field('updated'),
    nodes: field('nodes').replace(/^\[|\]$/g, '').split(',').map(n => unquote(n.trim())).filter(Boolean),
    waitingOnOwner: waiting === '' || waiting === 'null' ? null : waiting,
    destination: line('Destination'),
    check: line('Check'),
    next: bullets('Next')[0] ?? '',
    parked: bullets('Parked').filter(b => !PLACEHOLDER.test(b)).length,
  }
}

// The check mark alone: ⏳, ✅ or ⚠️ (a gap's text is left to the thread).
export function checkMark(check: string): '⏳' | '✅' | '⚠️' {
  if (check.startsWith('✅')) return '✅'
  if (check.startsWith('⚠')) return '⚠️'
  return '⏳'
}

type Fs = Pick<EngineInterface, 'fs' | 'env'>

function list($: Fs, dir: string) {
  return $.fs.list(dir).catch(() => [])
}

// The plugin data dir. CLAUDE_PLUGIN_DATA reaches hook, MCP and LSP processes only, so in a mod
// it is normally unset and the real path is <config dir>/plugins/data/onscope-<marketplace>
// (onscope-onscope installed, onscope-inline under --plugin-dir, or another marketplace's
// suffix). Of those, only a dir holding domains/ has anything to show; when several do (two
// installs over time), the one whose domains/ changed last is the one the hooks write now.
// Ties go to the name, so the pick never depends on listing order.
export async function dataDir($: Fs): Promise<string | undefined> {
  const set = await $.env.get('CLAUDE_PLUGIN_DATA')
  if (set) return set
  const configDir = await $.env.get('CLAUDE_CONFIG_DIR')
  const home = await $.env.get('HOME')
  if (!configDir && !home) return undefined
  const data = `${configDir || `${home}/.claude`}/plugins/data`
  let best: { dir: string; mtimeMs: number } | undefined
  for (const entry of await list($, data)) {
    if (entry.kind !== 'dir' || !entry.name.startsWith('onscope-')) continue
    const dir = `${data}/${entry.name}`
    const stat = await $.fs.stat(`${dir}/domains`).catch(() => undefined)
    if (stat?.kind !== 'dir') continue
    if (!best || stat.mtimeMs > best.mtimeMs || (stat.mtimeMs === best.mtimeMs && dir < best.dir)) {
      best = { dir, mtimeMs: stat.mtimeMs }
    }
  }
  return best?.dir
}

// Parsed threads by path, kept while mtime and size match; paths gone from the last scan drop out.
const cache = new Map<string, Thread>()

// Every thread under every domain of the data dir.
export async function listThreads($: Fs): Promise<Thread[]> {
  const root = await dataDir($)
  const threads: Thread[] = []
  if (root) {
    for (const domain of await list($, `${root}/domains`)) {
      if (domain.kind !== 'dir') continue
      const domainDir = `${root}/domains/${domain.name}`
      for (const entry of await list($, `${domainDir}/threads`)) {
        if (entry.kind !== 'file' || !entry.name.endsWith('.md')) continue
        const path = `${domainDir}/threads/${entry.name}`
        let thread = cache.get(path)
        if (thread?.mtimeMs !== entry.mtimeMs || thread.size !== entry.size) {
          const text = await $.fs.read(path).catch(() => undefined)
          if (typeof text !== 'string') continue
          thread = { ...parseThread(text), path, domainDir, mtimeMs: entry.mtimeMs, size: entry.size }
          cache.set(path, thread)
        }
        threads.push(thread)
      }
    }
  }
  const seen = new Set(threads.map(t => t.path))
  for (const path of cache.keys()) if (!seen.has(path)) cache.delete(path)
  return threads
}

// The thread this session last wrote, or undefined: no thread, no band.
export async function latestThreadForSession($: Fs, session: string): Promise<Thread | undefined> {
  const mine = (await listThreads($)).filter(t => t.session === session && t.destination)
  return mine.sort((a, b) => b.mtimeMs - a.mtimeMs)[0]
}

const pad = (n: number) => String(n).padStart(2, '0')
export const clockTime = (ms: number) => {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// The save mark: the newest journal file's mtime, in the thread's domain (or _unsorted while the
// domain is unknown); with no thread, in any domain.
export async function savedAt($: Fs, domainDir: string | undefined): Promise<number | undefined> {
  const root = await dataDir($)
  if (!root) return undefined
  const dirs = domainDir
    ? [domainDir, `${root}/domains/_unsorted`]
    : (await list($, `${root}/domains`)).filter(d => d.kind === 'dir').map(d => `${root}/domains/${d.name}`)
  let newest: number | undefined
  for (const dir of dirs) {
    for (const file of await list($, `${dir}/journal`)) {
      if (file.kind === 'file' && file.name.endsWith('.md') && (newest === undefined || file.mtimeMs > newest)) newest = file.mtimeMs
    }
  }
  return newest
}
