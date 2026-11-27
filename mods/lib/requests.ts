// The master pane's reader of the broker queue (docs/formats.md, Broker queue): one request file
// parsed and checked, and whether the request is destructive. Reads only; this file never writes.
// A request that does not parse, or that misses a field, is an error the pane shows with Deny only.
import { bare, INTERP, segments } from '../rm-trash'
import { base } from '../../scripts/delete-match.mjs'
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
  deferred?: boolean // #571: its wait ended unanswered; it stays open for a day
  pushAsks?: string // #679: why push auto asks about this push of the worker's own branch
}

export const NONCE = /^[0-9a-f]{32}$/
// What the card draws of a request: no control, bidi or zero-width characters (they can hide or
// reorder text, or split a word so it reads as another);
// a newline is shown as ⏎. Longer than MAX_SUBJECT, the card shows the head and the request counts
// as destructive, since the person cannot see all of what they would allow.
export const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f\u061c\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g
export const MAX_SUBJECT = 2000 // about 25 rows at 80 columns: still a card the person reads through
export const clean = (s: string) => s.replace(/\r?\n/g, ' ⏎ ').replace(/\t/g, ' ').replace(HIDDEN, '')
// The broker names a request `<epoch ms>-<pid>`; any other name is never written to.
export const STEM = /^[0-9]{1,16}-[0-9]{1,10}$/
// The words a worker notes for a request the broker deferred (scripts/broker.mjs deferredText, lib/approve.mjs), the
// id after them; tests/pane-delivery.test.mjs holds both scripts to them (#689).
export const DEFERRED_NOTE_WORDS = 'waiting for approval: deferred'

// The request, or why it cannot be shown as one. The nonce must be the broker's 32 hex digits,
// so a missing or odd nonce can never be allowed.
export function parseRequest(stem: string, text: string): Request | string {
  let o: unknown
  try {
    o = JSON.parse(text)
  } catch {
    return 'ไฟล์คำขอไม่ใช่ JSON'
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'คำขอไม่ใช่ object'
  const r = o as Record<string, unknown>
  const str = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : undefined)
  if (!NONCE.test(str('nonce') ?? '')) return 'คำขอไม่มี nonce ที่ถูกต้อง'
  if (str('id') !== stem) return 'id ของคำขอไม่ตรงกับชื่อไฟล์'
  for (const k of ['tool', 'cwd', 'session', 'worker', 'created', 'expires']) if (!str(k)) return `คำขอไม่มี ${k}`
  if (!r.input || typeof r.input !== 'object' || Array.isArray(r.input)) return 'คำขอไม่มี input ของ tool'
  const createdMs = Date.parse(str('created') ?? '')
  const expiresMs = Date.parse(str('expires') ?? '')
  if (!Number.isFinite(createdMs) || !Number.isFinite(expiresMs)) return 'อ่านเวลาในคำขอไม่ได้'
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
    ...(typeof r.deferred === 'string' ? { deferred: true } : {}),
    ...(typeof r.pushAsks === 'string' && r.pushAsks ? { pushAsks: r.pushAsks.replace(/[\u0080-\u009f]/g, '') } : {}), // C1 controls too: clean() keeps them
  }
}

const EDITS = new Set(['Edit', 'Write', 'NotebookEdit'])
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
// A backstop on the raw text, so a delete inside an interpreter string or a wrapper is still seen.
const RAW: [RegExp, string][] = [
  [/(^|[\s;&|(`'"])(rm|rmdir|unlink|shred)(\s|$)/, 'ลบไฟล์'],
  [/\b(DROP|TRUNCATE)\b/i, 'SQL DROP/TRUNCATE'],
  [/\bDELETE\s+FROM\b/i, 'SQL DELETE'],
  [/\breset\s+(.*\s)?--hard\b/, 'git reset --hard'],
  [/\bpush\b.*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s--delete\b|\s\+\S|\s:\S)/, 'force push หรือลบ branch ปลายทาง'],
  // Sends of files or data out through gh, curl or wget (scripts/egress-scan.mjs gates them too).
  [/\bgh\s+(gist\s+(create|new|edit)\b|repo\s+create\b.*\s--push\b|api\b.*(\s(-X\s*|--method[\s=])(POST|PUT|PATCH|DELETE)\b|\s(-f|-F|--field|--raw-field|--input)[\s=])|(issue|pr)\s+(comment|create|new|edit|review)\b.*\s(--body-file|-F)[\s=])/i, 'ส่งไฟล์หรือข้อมูลออกนอกเครื่อง (gh)'],
  [/\bcurl\b[^|;&\n]*\s(-d|--data[\w-]*|--json|-F|--form|-T|--upload-file)(?=[\s=@]|$)|\bcurl\b[^|;&\n]*\s-[A-Za-z]*[dFT]|\bwget\b[^|;&\n]*\s--(post|body)-(data|file)\b/, 'ส่งไฟล์หรือข้อมูลออกนอกเครื่อง (curl/wget)'],
  [/\bunlink\s*\(/, 'ลบไฟล์'],
  [/(\s|^)(-delete|--delete)(\s|$)/, 'ลบไฟล์'],
  [/\b(prod|production|deploy|publish)\b/i, 'production หรือ publish'],
  [/\b(kubectl\s+delete|terraform\s+destroy|helm\s+uninstall)\b/, 'ลบ infrastructure'],
]

// The worker's own job tmp folder (<config>/jobs/<first 8 of its session id>/tmp), or undefined. A background worker
// writes its logs there; its settings name it CLAUDE_JOB_DIR (owner 2026-11-25: a write there is no write outside).
export const jobTmp = (config: string | undefined, session: string) => (config && /^[0-9a-f]{8}-/.test(session) ? `${config}/jobs/${session.slice(0, 8)}/tmp` : undefined)

// Why the request is destructive, or undefined. Fails toward destructive: a command it cannot
// read, an unknown tool, a write with no worker clone to compare against. `tmp` is the worker's job tmp folder
// (jobTmp), where a write is the worker's own too.
export function destructive(req: Request, clone: string | undefined, tmp?: string): string | undefined {
  const root = absDir(clone)
  const scratch = absDir(tmp)
  const own = (path: string) => inside(path, root) || inside(path, scratch)
  const shown = subject(req)
  HIDDEN.lastIndex = 0
  if (HIDDEN.test(shown)) return 'มีอักขระควบคุมหรือ bidi ซ่อนอยู่'
  if (shown.length > MAX_SUBJECT) return 'คำสั่งยาวเกินแสดงครบ'
  if (EDITS.has(req.tool)) {
    const raw = req.input.file_path ?? req.input.notebook_path
    if (typeof raw !== 'string' || !raw) return 'ไม่มี path ไฟล์'
    return inside(resolve(raw, req.cwd), root) ? undefined : 'เขียนนอก clone ของ worker'
  }
  if (READS.has(req.tool)) return undefined
  if (req.tool !== 'Bash') return 'tool ที่ pane ตัดสินไม่ได้'
  const command = req.input.command
  if (typeof command !== 'string' || !command.trim()) return 'ไม่มีคำสั่ง'
  for (const [re, why] of RAW) if (re.test(command)) return why
  let cmds: ReturnType<typeof segments>
  try {
    cmds = segments(command)
  } catch {
    return 'อ่านคำสั่งไม่ได้'
  }
  for (const c of cmds) {
    const { w, inner } = bare(c.w) // assignments, keywords and wrappers with their options
    if (inner !== undefined) return 'คำสั่งซ้อนใน wrapper ที่ตัดสินไม่ได้'
    const name = base(w[0]?.t ?? '')
    const args = w.slice(1).map(x => x.t)
    if (DELETERS.test(name)) return 'ลบไฟล์'
    if (INTERP.test(name) && (args.some(a => /^(-[a-zA-Z]*[ceEpr]|--eval|--print)$/.test(a)) || args[0] === 'eval')) return 'รันโค้ด inline'
    if (name === 'cd' && args[0] && !/^-/.test(args[0]) && (/^[~$]/.test(args[0]) || !inside(resolve(args[0], req.cwd), root))) return 'ออกนอก clone ของ worker'
    if (name === 'find' && args.some(a => a === '-delete' || a === '-exec' || a === '-execdir' || a === '-ok')) return 'find ลบหรือรันคำสั่ง'
    if (name === 'git') {
      const sub = args.find((a, k) => !a.startsWith('-') && !['-C', '-c'].includes(args[k - 1] ?? ''))
      if (sub === 'clean' && !args.some(a => a === '-n' || a === '--dry-run')) return 'git clean'
      if (sub === 'branch' && args.some(a => a === '-D' || (a === '--delete' && args.includes('--force')))) return 'git branch -D'
      if ((sub === 'checkout' && args.some(a => a === '--' || a === '.' || a === '-f' || a === '--force')) || sub === 'restore') return 'ทิ้งงานที่แก้'
      if (sub === 'switch' && args.some(a => a === '-f' || a === '--force' || a === '--discard-changes')) return 'ทิ้งงานที่แก้'
      if (sub === 'push' && args.some(a => /^[+:]./.test(a))) return 'force push หรือลบ branch ปลายทาง'
      if (sub === 'stash' && args.some(a => a === 'drop' || a === 'clear')) return 'ลบ stash'
    }
    if (c.w.some(x => x.sub)) return 'มี command substitution ที่ตัดสินไม่ได้'
    // Writes outside the clone: redirects, and absolute or home paths given to a writing program.
    // Every non-option argument of a writing program, relative ones resolved against the cwd.
    const targets = [...c.out.map(x => x.t), ...(WRITERS.test(name) ? args.filter(a => !a.startsWith('-') && !a.includes('://')) : [])]
    for (const t of targets) {
      if (/^\/dev\/(null|stdout|stderr)$/.test(t)) continue
      if (/^[~$]/.test(t) || !own(resolve(t, req.cwd))) return 'เขียนนอก clone ของ worker'
    }
  }
  return undefined
}
