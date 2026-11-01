// The master pane's reader of the broker queue (docs/formats.md, Broker queue): one request file
// parsed and checked, and whether the request is destructive. Reads only; this file never writes.
// A request that does not parse, or that misses a field, is an error the pane shows with Deny only.
import { segments } from '../rm-trash'
import { absDir } from './paths'

export type Request = {
  stem: string // the file name without .json: the request's address in the queue
  id: string
  nonce: string
  tool: string
  input: Record<string, unknown>
  cwd: string
  session: string
  worker: string
  createdMs: number
  expiresMs: number
}

export const NONCE = /^[0-9a-f]{32}$/
// The broker names a request `<epoch ms>-<pid>`; any other name is never written to.
export const STEM = /^[0-9]{1,16}-[0-9]{1,10}$/

// The request, or why it cannot be shown as one. The nonce must be the broker's 32 hex digits,
// so a missing or odd nonce can never be allowed.
export function parseRequest(stem: string, text: string): Request | string {
  let o: unknown
  try {
    o = JSON.parse(text)
  } catch {
    return 'the request file is not JSON'
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'the request is not an object'
  const r = o as Record<string, unknown>
  const str = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : undefined)
  if (!NONCE.test(str('nonce') ?? '')) return 'the request has no valid nonce'
  if (str('id') !== stem) return 'the request id does not match its file name'
  for (const k of ['tool', 'cwd', 'session', 'worker', 'created', 'expires']) if (!str(k)) return `the request has no ${k}`
  if (!r.input || typeof r.input !== 'object' || Array.isArray(r.input)) return 'the request has no tool input'
  const createdMs = Date.parse(str('created') ?? '')
  const expiresMs = Date.parse(str('expires') ?? '')
  if (!Number.isFinite(createdMs) || !Number.isFinite(expiresMs)) return 'the request times do not parse'
  return {
    stem,
    id: stem,
    nonce: str('nonce') as string,
    tool: str('tool') as string,
    input: r.input as Record<string, unknown>,
    cwd: str('cwd') as string,
    session: str('session') as string,
    worker: str('worker') as string,
    createdMs,
    expiresMs,
  }
}

const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const READS = new Set(['Read', 'Glob', 'Grep', 'LS', 'WebFetch', 'WebSearch', 'TodoWrite'])

// What the card shows as the request's subject: the command, the file, or the input as JSON.
export function subject(req: Request): string {
  const i = req.input
  if (typeof i.command === 'string') return i.command
  if (typeof i.file_path === 'string') return i.file_path
  if (typeof i.notebook_path === 'string') return i.notebook_path
  if (typeof i.url === 'string') return i.url
  return JSON.stringify(i)
}

const inside = (path: string | undefined, root: string | undefined) => Boolean(path && root && (path === root || path.startsWith(`${root}/`)))
const resolve = (path: string, cwd: string) => absDir(path.startsWith('/') ? path : `${cwd}/${path}`, true)

// Programs that delete or overwrite data, and git subcommands that throw work away.
const DELETERS = /^(rm|rmdir|unlink|shred|srm|truncate|dd|mkfs(\..*)?|wipefs|diskutil|newfs.*)$/
const WRITERS = /^(cp|mv|tee|ln|install|touch|mkdir|chmod|chown|rsync|ditto|tar|unzip|curl|wget)$/
const SKIP = /^(sudo|doas|env|command|exec|nohup|time|nice|xargs|timeout|caffeinate|stdbuf|builtin)$/
const base = (s: string) => s.slice(s.lastIndexOf('/') + 1)
// A backstop on the raw text, so a delete inside an interpreter string or a wrapper is still seen.
const RAW: [RegExp, string][] = [
  [/(^|[\s;&|(`'"])(rm|rmdir|unlink|shred)(\s|$)/, 'deletes files'],
  [/\b(DROP|TRUNCATE)\b/i, 'SQL DROP or TRUNCATE'],
  [/\bDELETE\s+FROM\b/i, 'SQL DELETE'],
  [/\breset\s+(.*\s)?--hard\b/, 'git reset --hard'],
  [/\bpush\b.*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s--delete\b|\s\+\S)/, 'force push or remote delete'],
  [/(\s|^)(-delete|--delete)(\s|$)/, 'deletes files'],
  [/\b(prod|production|deploy|publish)\b/i, 'production or publish'],
  [/\b(kubectl\s+delete|terraform\s+destroy|helm\s+uninstall)\b/, 'deletes infrastructure'],
]

// Why the request is destructive, or undefined. Fails toward destructive: a command it cannot
// read, an unknown tool, a write with no worker clone to compare against.
export function destructive(req: Request, clone: string | undefined): string | undefined {
  const root = absDir(clone)
  if (EDITS.has(req.tool)) {
    const raw = req.input.file_path ?? req.input.notebook_path
    if (typeof raw !== 'string' || !raw) return 'no file path'
    return inside(resolve(raw, req.cwd), root) ? undefined : 'writes outside the worker clone'
  }
  if (READS.has(req.tool)) return undefined
  if (req.tool !== 'Bash') return 'a tool the pane cannot judge'
  const command = req.input.command
  if (typeof command !== 'string' || !command.trim()) return 'no command'
  for (const [re, why] of RAW) if (re.test(command)) return why
  let cmds: ReturnType<typeof segments>
  try {
    cmds = segments(command)
  } catch {
    return 'a command the pane cannot read'
  }
  for (const c of cmds) {
    const w = c.w.filter(x => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(x.t))
    while (w.length > 1 && SKIP.test(base(w[0]?.t ?? ''))) w.shift()
    const name = base(w[0]?.t ?? '')
    const args = w.slice(1).map(x => x.t)
    if (DELETERS.test(name)) return 'deletes files'
    if (name === 'find' && args.some(a => a === '-delete' || a === '-exec' || a === '-execdir' || a === '-ok')) return 'find deletes or runs commands'
    if (name === 'git') {
      const sub = args.find((a, k) => !a.startsWith('-') && !['-C', '-c'].includes(args[k - 1] ?? ''))
      if (sub === 'clean' && !args.some(a => a === '-n' || a === '--dry-run')) return 'git clean'
      if (sub === 'branch' && args.some(a => a === '-D' || (a === '--delete' && args.includes('--force')))) return 'git branch -D'
      if ((sub === 'checkout' && args.includes('--')) || sub === 'restore') return 'discards changes'
      if (sub === 'stash' && args.some(a => a === 'drop' || a === 'clear')) return 'drops stashes'
    }
    if (c.w.some(x => x.sub)) return 'a command substitution the pane cannot judge'
    // Writes outside the clone: redirects, and absolute or home paths given to a writing program.
    const targets = [...c.out.map(x => x.t), ...(WRITERS.test(name) ? args.filter(a => /^[/~$]/.test(a)) : [])]
    for (const t of targets) {
      if (/^\/dev\/(null|stdout|stderr)$/.test(t)) continue
      if (/^[~$]/.test(t) || !inside(resolve(t, req.cwd), root)) return 'writes outside the worker clone'
    }
  }
  return undefined
}
