// The ON SCOPE strip's data: the files a worker session edited (its journal `edit` lines, any
// date, any domain) against the worker's `owns` globs from workers.json. Reads only.
// shortcut: owns stands in for the destination's own file list; when V4-24 adds a "destination
// files" line to threads, compare against that line instead.
import type { EngineInterface } from 'claude-code'

import { sessionSlug } from './threads'

type Fs = Pick<EngineInterface, 'fs'>

// The --owns glob rule of skills/master/scripts/worker.mjs (ownsMatcher), kept identical:
// **/ any folders or none, ** anything, * a name part, ? one character; comma or space separated.
const GLOB: Record<string, string> = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' }
export function ownsMatcher(owns: string): (path: string) => boolean {
  const res = owns
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(g => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, m => GLOB[m] ?? m)}$`))
  return f => res.some(re => re.test(f))
}

type Read = { name: string; mtimeMs: number; size: number; edits: string[]; stop: string }
const cache = new Map<string, Read>()

// The session's journal files, any date, any domain, each read once per change (mtime or size).
async function journalsOf($: Fs, root: string, session: string): Promise<Read[]> {
  const mine = new RegExp(`^\\d{4}-\\d{2}-\\d{2}-${sessionSlug(session)}\\.md$`)
  const out: Read[] = []
  for (const domain of await $.fs.list(`${root}/domains`).catch(() => [])) {
    if (domain.kind !== 'dir') continue
    const dir = `${root}/domains/${domain.name}/journal`
    for (const f of await $.fs.list(dir).catch(() => [])) {
      if (f.kind !== 'file' || !mine.test(f.name)) continue
      const path = `${dir}/${f.name}`
      let hit = cache.get(path)
      if (hit?.mtimeMs !== f.mtimeMs || hit.size !== f.size) {
        const text = await $.fs.read(path).catch(() => undefined)
        if (typeof text !== 'string') continue
        const stops = [...text.matchAll(/^\d\d:\d\d stop\s+(.+)$/gm)]
        hit = { name: f.name, mtimeMs: f.mtimeMs, size: f.size, edits: [...text.matchAll(/^\d\d:\d\d edit\s+(.+)$/gm)].map(m => (m[1] ?? '').trim()), stop: (stops.at(-1)?.[1] ?? '').trim() }
        cache.set(path, hit)
      }
      out.push(hit)
    }
  }
  return out
}

// Every distinct path the session's journal files record as edited.
export async function editsOf($: Fs, root: string, session: string): Promise<string[]> {
  return [...new Set((await journalsOf($, root, session)).flatMap(j => j.edits))]
}

// When the session last wrote its journal, and the summary of its last finished turn (the newest
// `stop` line, from the newest file that has one).
export async function latestOf($: Fs, root: string, session: string): Promise<{ at: number; say: string }> {
  const js = (await journalsOf($, root, session)).sort((a, b) => b.name.localeCompare(a.name) || b.mtimeMs - a.mtimeMs)
  return { at: Math.max(0, ...js.map(j => j.mtimeMs)), say: js.find(j => j.stop)?.stop ?? '' }
}

// The newest modification time of each session's journal files, any date, any domain, keyed by the
// session slug of the file name (lib/threads.ts sessionSlug).
export async function journalTimes($: Fs, root: string): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  for (const domain of await $.fs.list(`${root}/domains`).catch(() => [])) {
    if (domain.kind !== 'dir') continue
    for (const f of await $.fs.list(`${root}/domains/${domain.name}/journal`).catch(() => [])) {
      const slug = f.kind === 'file' ? /^\d{4}-\d{2}-\d{2}-(.+)\.md$/.exec(f.name)?.[1] : undefined
      if (slug) out.set(slug, Math.max(out.get(slug) ?? 0, f.mtimeMs))
    }
  }
  return out
}

export type Scope = { name: string; owns: boolean; edited: number; inside: number; outside: string[] }

// owns as workers.json holds it may mix globs with prose: "/abs/shop/** (new repo only)", "blog
// repo". Only a token with a slash, a wildcard or a file extension names files; prose is skipped, and owns with no such
// token counts as none (owner 2026-11-02: the strip read every worker as outside).
const pathy = (t: string) => (/[/*?]/.test(t) || /\.[A-Za-z0-9]+$/.test(t)) && !/^\(|\)$/.test(t)

// One worker's standing: how many edited files fall inside its owns. An absolute glob is matched
// against the edited path as recorded; a relative one against the path inside the clone. A path
// outside is shown relative to the clone when it is inside it, else whole.
export function scopeOf(name: string, owns: string | null | undefined, clone: string | undefined, edits: string[]): Scope {
  const globs = (owns ?? '').split(/[\s,]+/).filter(pathy).join(' ')
  if (!globs) return { name, owns: false, edited: edits.length, inside: 0, outside: [] }
  const match = ownsMatcher(globs)
  const outside: string[] = []
  for (const e of edits) {
    const rel = clone && e.startsWith(`${clone}/`) ? e.slice(clone.length + 1) : undefined
    if (!match(e) && !(rel && match(rel))) outside.push(rel ?? e)
  }
  return { name, owns: true, edited: edits.length, inside: edits.length - outside.length, outside }
}
