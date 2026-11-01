// The one thread reader: the band and the master pane both read threads through it.
// Formats: docs/formats.md (Thread, Journal). Reads only; hooks and mods never write threads.
import type { EngineInterface } from 'claude-code'

export type Thread = {
  path: string
  domainDir: string
  id: string
  domain: string
  status: string
  session: string
  updated: string
  destination: string
  check: string
  parked: number
  mtimeMs: number
}

// The parts of a thread file the views need. Missing parts read as empty strings.
export function parseThread(text: string): Omit<Thread, 'path' | 'domainDir' | 'mtimeMs'> {
  const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
  const field = (key: string) =>
    new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(fm)?.[1]?.replace(/\s+#.*$/, '').trim() ?? ''
  const line = (label: string) => new RegExp(`^\\*\\*${label}:\\*\\*[ \\t]*(.*)$`, 'm').exec(text)?.[1]?.trim() ?? ''
  const parkedSection = /^## Parked[ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text)?.[1] ?? ''
  return {
    id: field('id'),
    domain: field('domain'),
    status: field('status'),
    session: field('session'),
    updated: field('updated'),
    destination: line('Destination'),
    check: line('Check'),
    parked: parkedSection.split('\n').filter(l => /^- /.test(l)).length,
  }
}

// The check mark alone: ⏳, ✅ or ⚠️ (a gap's text is left to the thread).
export function checkMark(check: string): '⏳' | '✅' | '⚠️' {
  if (check.startsWith('✅')) return '✅'
  if (check.startsWith('⚠')) return '⚠️'
  return '⏳'
}

type Fs = Pick<EngineInterface, 'fs' | 'env'>

// The plugin data dir, as docs/formats.md resolves it: CLAUDE_PLUGIN_DATA, else
// <config dir>/plugins/data/onscope-onscope; a --plugin-dir run keeps it under onscope-inline.
export async function dataDirs($: Fs): Promise<string[]> {
  const set = await $.env.get('CLAUDE_PLUGIN_DATA')
  if (set) return [set]
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) || `${await $.env.get('HOME')}/.claude`
  return [`${config}/plugins/data/onscope-onscope`, `${config}/plugins/data/onscope-inline`]
}

function list($: Fs, dir: string) {
  return $.fs.list(dir).catch(() => [])
}

// Parsed threads by path, kept while the file's mtime is the same (lost on reload, which is fine).
const cache = new Map<string, Thread>()

// Every thread under every domain of the data dir.
export async function readThreads($: Fs): Promise<Thread[]> {
  const threads: Thread[] = []
  for (const root of await dataDirs($)) {
    for (const domain of await list($, `${root}/domains`)) {
      if (domain.kind !== 'dir') continue
      const domainDir = `${root}/domains/${domain.name}`
      for (const entry of await list($, `${domainDir}/threads`)) {
        if (entry.kind !== 'file' || !entry.name.endsWith('.md')) continue
        const path = `${domainDir}/threads/${entry.name}`
        let thread = cache.get(path)
        if (thread?.mtimeMs !== entry.mtimeMs) {
          const text = await $.fs.read(path).catch(() => undefined)
          if (typeof text !== 'string') continue
          thread = { ...parseThread(text), path, domainDir, mtimeMs: entry.mtimeMs }
          cache.set(path, thread)
        }
        threads.push(thread)
      }
    }
  }
  return threads
}

// The thread this session last wrote, or undefined: no thread, no band.
export async function sessionThread($: Fs, session: string): Promise<Thread | undefined> {
  const mine = (await readThreads($)).filter(t => t.session === session && t.destination)
  return mine.sort((a, b) => b.mtimeMs - a.mtimeMs)[0]
}

const pad = (n: number) => String(n).padStart(2, '0')
const day = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export const clockTime = (ms: number) => {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// The save mark: the newest mtime of today's journal, in the thread's domain (or _unsorted
// while the domain is unknown); with no thread, in any domain.
export async function savedAt($: Fs, domainDir: string | undefined, now: number): Promise<number | undefined> {
  const name = `${day(now)}.md`
  const dirs: string[] = []
  for (const root of await dataDirs($)) {
    if (domainDir) dirs.push(domainDir, `${root}/domains/_unsorted`)
    else for (const d of await list($, `${root}/domains`)) if (d.kind === 'dir') dirs.push(`${root}/domains/${d.name}`)
  }
  let newest: number | undefined
  for (const dir of dirs) {
    const file = (await list($, `${dir}/journal`)).find(e => e.kind === 'file' && e.name === name)
    if (file && (newest === undefined || file.mtimeMs > newest)) newest = file.mtimeMs
  }
  return newest
}
