// Master pane (drafts/master-pane.md, drafts/master-design.md "Approval safety"): the workers'
// pending permission requests as cards with อนุมัติ / ปฏิเสธ, their questions, one row per worker,
// the ON SCOPE strip and the quota header (Svg rings on desktop, text on the terminal).
//
// Only a person's press decides. The one function that writes a decision, decide(), is called only
// from a Button's onPress. No tool is registered, the /master-pane command only opens the pane or sets
// the theme, and no hook or timer writes anything to the queue: tests/mods/master-pane.test.tsx
// and tests/master-pane-writers.test.mjs hold that. Fails closed: a request that cannot be read
// or parsed, or has no valid nonce, gets ปฏิเสธ only; a destructive one gets no primary button and
// its อนุมัติ takes a second press. A question's option, pressed, is typed into that worker's own
// prompt box and sent there (answerIn()); "อื่นๆ" takes the owner to the worker to type their own.
//
// The mod runs in the engine, not in the master's Bash sandbox, so $.fs reads D/queue although
// the master's shell cannot (docs/formats.md, Master settings). Checked live 2026-11-01: a probe
// mod read a file in a --settings sandbox denyRead folder where Bash `cat` got "Operation not
// permitted", and $.env.get read an env value set by --settings.
//
// Labels are Thai, as master-pane.md draws them; tool and command names stay as they are.
import type { EngineInterface, Next, PromptSubmitInput, Register, RenderSurface, SessionRateLimit, SessionReceiveInput, Timer } from 'claude-code'

import { absDir, dataDir } from './lib/paths'
import { clean, destructive, MAX_SUBJECT, parseRequest, STEM, subject } from './lib/requests'
import type { Request } from './lib/requests'
import { editsOf, journalTimes, scopeOf } from './lib/scope'
import type { Scope } from './lib/scope'
import { setStatus } from './lib/status'
import { checkMark, listThreads, listThreadsChecked, sessionSlug } from './lib/threads'
import type { Thread } from './lib/threads'

const PANE = 'onscope-master'
const TITLE = 'onscope master'
const POLL_MS = 1_000
const AGENTS_TTL_MS = 5_000
const QUOTA_KEY = 'masterPaneQuotaToasts'
const THEME_KEY = 'masterPaneTheme'
const SEEN_KEY = 'masterPaneSeenRequests'
const CONFIRM_MS = 500 // a destructive confirm sooner than this after arming is ignored
// Cards drawn at once: 20 of the longest subject stay well inside a drawing's 100,000-character
// bound, past which the engine stops drawing (no Buttons for the tail). The rest are counted.
const MAX_CARDS = 20
const WINDOWS: Record<string, string> = { five_hour: ' 5 ชั่วโมง', seven_day: 'รายสัปดาห์' } // read after โควตา
const WORKER_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/ // docs/formats.md, workers.json name
const STALL_MINUTES = 15 // a worker unchanged this long is stalled; broker.json stallMinutes (1 to 1440) overrides
const RECHECK_MS = 30_000 // the slow change signals (branch head, journal, transcript) are read at most this often per worker

type Card =
  | { stem: string; req: Request; danger?: string; expired: boolean }
  | { stem: string; error: string }
type Question = { worker: string; session: string | null; repo: string; text: string; options: string[]; approval: boolean; index: number; count: number }
type Worker = { name: string; session: string | null; repo?: string; worktree?: string; owns?: string | null; thread?: string; started?: string }
type Agent = { sessionId?: string; name?: string; status?: string; state?: string; pid?: number; cwd?: string } // spike S7's fields we read
type Status = { state?: string; next?: string }
type Row = { name: string; domain: string; waitSince?: number; state: string; stalled?: number; pending: string; asking: boolean; destination: string; thread: string; check: string; next: string; parked: number; parkedItems: string[]; status: string; startedMs: number }
type View = 't' | 'b' | 'l'
type Theme = 'default' | 'amber'

// The colours of each theme. Default: the Mix design's own (owner's pick, artifact KHENe64VkK44QC7Brme2VS):
// amber accent on a near-black warm ground, green working, purple done, warm hairlines.
// Amber (V5 in master-pane.md): one warm hue on every surface, picked with /master-pane theme amber.
const PALETTES = {
  default: { accent: '#FFB547', ok: '#9BE07A', warn: '#FFC857', bad: '#FF8A5C', dim: '#8A8A93', done: '#D9B8FF', idle: '#5A5A63', text: '#E8E6E3', line: '#3A2C17', hot: '#5A4626', track: '#2A2A31', backdrop: '#0F0D0A', hotBg: '#17120B', svg: ['#9BE07A', '#FFC857', '#FF8A5C', '#8A8A93'] },
  amber: { accent: '#FFB000', ok: '#FFB000', warn: '#FF8C00', bad: '#FF5F1F', dim: '#9C6B00', done: '#FFD27F', idle: '#7A5400', text: '#FFD27F', line: '#4A3300', hot: '#7A5400', track: '#2A1E00', backdrop: '#1A1200', hotBg: '#221800', svg: ['#FFB000', '#FF8C00', '#FF5F1F', '#7A5400'] },
} as const
const DOCK_SHARE = 0.4 // the pane's share of the terminal when docked (owner's design: ~40%, right side)
const DOCK_FRAME = 2 // the dock's frame and separator, in columns

// Module state: a reload starts it over, which only forgets a view choice, an armed confirm (so a
// destructive อนุมัติ needs two presses again) and decisions already written (their files remain).
let view: View = 't'
let help = false // the ? key's help box
let askedColumns: number | undefined // the dock width last asked for
let lastDecidedAt = -Infinity // a keyed อนุมัติ pressed this soon (CONFIRM_MS) after a decision is ignored
let theme: Theme | undefined // read from $.store on first draw
const armed = new Map<string, number>() // `${stem} ${nonce}` of destructive requests pressed once -> when
const inFlight = new Set<string>() // stems whose press is still being handled
const queued = new Map<string, () => Promise<unknown>>() // a Deny pressed while its card's press was in flight
const deciding = new Set<string>() // stems decide() is writing, marked before its first await
// `${worker}\n${question}` -> the choice typed and sent to that worker, until its question changes.
// An answered question leaves the รอคุณ box; it comes back when the answer is found still sitting in
// the worker's prompt (a hook there held the Enter), checked once STUCK_MS after the send.
type Sent = { text: string; at: number; ws: string; panel: string; stuck?: boolean; checked?: boolean }
const answered = new Map<string, Sent>()
const STUCK_MS = 5_000
const decided = new Map<string, 'อนุมัติแล้ว' | 'ปฏิเสธแล้ว'>()
const statuses = new Map<string, Status>()
const seenStatus = new Set<string>()
const toastedRequests = new Set<string>()
const stalls = new Map<string, number>() // stalled worker -> its last change when the episode began (toasted once)
const slow = new Map<string, { at: number; checked: number }>() // newest slow-signal change per worker, and when it was read
let pendingMemo: { sig: string; keys: Set<string> } | undefined // `${session} ${worker}` with a request, per queue listing
let seenLoaded = false
const quotaThisLoad = new Set<string>() // windows with no reset time: toasted once per load, never stored
let quotaChain: Promise<unknown> = Promise.resolve()
let ticking = false
let quota: SessionRateLimit[] = []
let agents: { at: number; list: Agent[]; error?: string } | undefined
let poll: Timer | undefined
let shownQueue = ''
let shownAgents = ''
const lastMessages = new Map<string, string>() // worker -> its last message, while อ่านล่าสุด is open
let showParked = false // the พักไว้ list, opened from its counter
const doneToasted = new Set<string>() // workers whose finish was toasted (a load seeds it silently)
let doneSeeded = false
const NOPE = 'ไม่ทำ: ปิดเรื่องนี้ ไม่ต้องเสนอหรือเตือนอีก' // the ไม่ทำ chip's answer (brief: drop it for good)
// The เก็บไว้ทีหลัง chip's answer (brief: park it as a backlog card where the map skill parks: rodu, or the user's own)
const LATER = 'เก็บไว้ทำทีหลัง: สร้างการ์ด backlog (map park) แล้วเอาออกจากคำถาม'
const finished = (r: { check: string; status: string }) => r.check === '✅' || r.status === 'done'

// The data dir, only in a master session: ONSCOPE_MASTER names it (master-settings.json env) and
// no worker claim is set. Any other session draws no card and reads no queue.
async function masterData($: EngineInterface): Promise<string | undefined> {
  const D = await dataDir($)
  const master = absDir(await $.env.get('ONSCOPE_MASTER'))
  const claim = await $.env.get('ONSCOPE_CLAIM')
  return D && master === D && !claim ? D : undefined
}

async function readCards($: EngineInterface, D: string, clones: Map<string, string | undefined>, now: number): Promise<Card[]> {
  const entries = await $.fs.list(`${D}/queue`).catch(() => [])
  const cards: Card[] = []
  for (const e of entries.filter(e => e.name.endsWith('.json') && !e.name.startsWith('.')).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const stem = e.name.slice(0, -5)
    if (e.kind !== 'file') {
      cards.push({ stem, error: 'คำขอไม่ใช่ไฟล์ธรรมดา' })
      continue
    }
    const text = await $.fs.read(`${D}/queue/${e.name}`).catch(() => undefined)
    if (typeof text !== 'string') {
      cards.push({ stem, error: 'อ่านไฟล์คำขอไม่ได้' })
      continue
    }
    const req = parseRequest(stem, text)
    if (typeof req === 'string') cards.push({ stem, error: `แสดงคำขอไม่ได้: ${req}` })
    else cards.push({ stem, req, danger: destructive(req, clones.get(`${req.session} ${req.worker}`)), expired: req.expiresMs <= now })
  }
  return cards
}

async function readWorkers($: EngineInterface, D: string): Promise<Worker[] | string> {
  const path = `${D}/workers.json`
  // Only a file that is not there is an empty registry: one that cannot be read is a problem, so
  // nothing is pruned on its account.
  const text = await $.fs.read(path).catch(async () => ((await $.fs.exists(path).catch(() => true)) ? null : undefined))
  if (text === undefined) return []
  if (text === null) return 'อ่าน workers.json ไม่ได้'
  try {
    const reg = JSON.parse(text) as { workers?: unknown }
    if (!Array.isArray(reg.workers)) return 'workers.json เสียรูป'
    return reg.workers.filter((w): w is Worker => Boolean(w) && typeof (w as Worker).name === 'string')
  } catch {
    return 'workers.json ไม่ใช่ JSON'
  }
}

async function readAgents($: EngineInterface, now: number) {
  if (agents && now - agents.at < AGENTS_TTL_MS) return agents
  const configured = absDir(await $.env.get('ONSCOPE_CLAUDE'))
  try {
    const r = await $.process.run([configured ?? 'claude', 'agents', '--json'], { timeoutMs: 5_000 })
    const list = r.exitCode === 0 ? (JSON.parse(r.stdout) as unknown) : undefined
    agents = Array.isArray(list) ? { at: now, list: list as Agent[] } : { at: now, list: [], error: 'claude agents --json ล้มเหลว' }
  } catch {
    agents = { at: now, list: [], error: 'claude agents --json ล้มเหลว' }
  }
  return agents
}

// A thread's waiting_on_owner line as a question: options are a trailing `[a | b | c]`. A leading
// `[อนุมัติ]` marks an approval (money, push, production, a permanent delete); the pane labels it so.
const APPROVAL = /^\s*\[อนุมัติ\]\s*/
export function parseQuestion(line: string): { text: string; options: string[]; approval: boolean } {
  const approval = APPROVAL.test(line)
  const rest = line.replace(APPROVAL, '')
  const m = /^(.*?)\s*\[([^\]]*)\]\s*$/.exec(rest)
  if (!m) return { text: rest, options: [], approval }
  return { text: m[1] ?? '', options: (m[2] ?? '').split('|').map(o => o.trim()).filter(Boolean).slice(0, 6), approval }
}

type Snapshot = { cards: Card[]; questions: Question[]; rows: Row[]; scopes: Scope[]; problems: string[]; working: number }

async function snapshot($: EngineInterface, D: string): Promise<Snapshot> {
  const now = await $.clock.now()
  const reg = await readWorkers($, D)
  const list = typeof reg === 'string' ? [] : reg
  const clones = new Map(list.map(w => [`${w.session} ${w.name}`, w.worktree]))
  const [cards, live, threads] = await Promise.all([readCards($, D, clones, now), readAgents($, now), listThreads($).catch(() => [] as Thread[])])
  const threadOf = (w: Worker) => threads.find(t => w.thread && t.id === w.thread)
  const questions = list.flatMap((w): Question[] => {
    const line = threadOf(w)?.waitingOnOwner
    if (!line) return []
    // Every open question of a worker, joined by ` ;; ` (map.mjs --waiting, one per question).
    // Thread text is written by a worker: no control, bidi or zero-width character reaches the pane
    // or, through an option, the prompt box.
    const lines = line.split(/\s+;;\s+/).filter(Boolean)
    return lines.map((l, index) => {
      const q = parseQuestion(l)
      return { worker: w.name, session: w.session, repo: clean(w.repo ?? ''), text: clean(q.text), options: q.options.map(clean).filter(Boolean), approval: q.approval, index, count: lines.length }
    })
  })
  const rows = list.map((w): Row => {
    const agent = live.list.find(a => w.session && a.sessionId === w.session)
    const thread = threadOf(w)
    const pending = cards.find(c => 'req' in c && c.req.session === w.session && c.req.worker === w.name)
    return {
      name: w.name,
      domain: clean(thread?.domain ?? ''),
      waitSince: pending && 'req' in pending ? pending.req.createdMs : undefined,
      state: agent ? (agent.state ?? agent.status ?? 'unknown') : (statuses.get(w.name)?.state ?? 'not running'),
      stalled: stalls.has(w.name) ? Math.floor((now - (stalls.get(w.name) ?? now)) / 60_000) : undefined,
      pending: pending && 'req' in pending ? pending.req.tool : '',
      asking: Boolean(thread?.waitingOnOwner),
      destination: clean(thread?.destination ?? ''),
      thread: clean(w.thread ?? ''),
      check: thread ? checkMark(thread.check) : '⏳',
      next: clean(statuses.get(w.name)?.next ?? thread?.next ?? ''),
      parked: thread?.parked ?? 0,
      parkedItems: (thread?.parkedItems ?? []).map(clean),
      status: thread?.status ?? '',
      startedMs: Date.parse(w.started ?? '') || now,
    }
  })
  const scopes = await Promise.all(list.map(async w => scopeOf(w.name, w.owns, absDir(w.worktree), w.session ? await editsOf($, D, w.session) : [])))
  const problems = [typeof reg === 'string' ? reg : '', live.error ?? ''].filter(Boolean)
  return { cards, questions, rows, scopes, problems, working: rows.filter(r => column(r.state) === 'ทำงาน').length }
}

const isBusy = (s: string) => s === 'working' || s === 'busy' || s === 'running'
const isWaiting = (s: string) => s === 'waiting' || s === 'blocked'
const column = (s: string) => (isBusy(s) ? 'ทำงาน' : isWaiting(s) ? 'รอ' : s === 'done' ? 'เสร็จ' : 'ว่าง')
const stateLabel = (s: string) => (s === 'not running' ? 'ไม่ได้รัน' : column(s))

// The only writer of a decision file. Called from onPress alone. The text goes to a temp file in
// the queue folder, then link(2) puts it at the decision path whole, so the broker never reads half
// a decision. Nothing is written for a request that is gone or already decided.
async function decide($: EngineInterface, stem: string, text: string): Promise<boolean> {
  if (!STEM.test(stem) || decided.has(stem) || deciding.has(stem)) return false
  deciding.add(stem) // before the first await: a second call for this stem stops above
  try {
    const D = await masterData($)
    if (!D) return false
    const queue = `${D}/queue`
    const target = `${queue}/${stem}.decision`
    if (!(await $.fs.exists(`${queue}/${stem}.json`)) || (await $.fs.exists(target))) return false
    const tmp = `${queue}/.${stem}.${(await $.clock.now()).toString(36)}${Math.random().toString(36).slice(2, 10)}.tmp`
    await $.fs.write(tmp, text)
    try {
      // link(2) puts the whole file in place at once and refuses any target already there, so a
      // decision written meanwhile (another press, another master) is never overwritten. Not ln:
      // given a directory as the target, ln exits 0 and leaves the link inside it.
      const linked = await $.process.run(['/bin/link', tmp, target], { timeoutMs: 5_000 })
      if (linked.exitCode !== 0) throw new Error(linked.stderr.trim() || `link exited ${linked.exitCode}`)
    } finally {
      await $.process.run(['/bin/rm', '-f', tmp], { timeoutMs: 5_000 }).catch(() => undefined)
    }
    decided.set(stem, text === 'deny' ? 'ปฏิเสธแล้ว' : 'อนุมัติแล้ว')
    lastDecidedAt = await $.clock.now()
    return true
  } finally {
    deciding.delete(stem)
  }
}

// `drawnArmed` and `drawnDanger` are what the pressed Button showed: only a Button drawn as the
// confirm can allow a destructive request, and a request drawn destructive stays so at the press.
async function pressAllow($: EngineInterface, stem: string, nonce: string, expiresMs: number, drawnArmed: boolean, drawnDanger: boolean, keyed = false) {
  // A keyed อนุมัติ pressed within CONFIRM_MS of the last decision is ignored: a key pressed twice as one
  // card leaves would otherwise land on the next card under the same key.
  if (keyed && (await $.clock.now()) - lastDecidedAt < CONFIRM_MS) return $.ui.toast('onscope: กดเร็วเกินไปหลังคำขอก่อนหน้า กดอีกครั้ง')
  const D = await masterData($)
  if (!D) return
  // Read the request again: what is allowed is what is on disk now, with the nonce and expiry that
  // were drawn (a rewrite keeping the nonce cannot stretch the time the person saw).
  const text = await $.fs.read(`${D}/queue/${stem}.json`).catch(() => undefined)
  const req = typeof text === 'string' ? parseRequest(stem, text) : 'gone'
  const now = await $.clock.now()
  if (typeof req === 'string' || req.nonce !== nonce || req.expiresMs !== expiresMs || req.expiresMs <= now) {
    $.ui.toast('onscope: คำขอเปลี่ยน หมดเวลา หรือหายไปแล้ว จึงไม่ได้อนุมัติ')
    return
  }
  const reg = await readWorkers($, D)
  const clone = typeof reg === 'string' ? undefined : reg.find(w => w.session === req.session && w.name === req.worker)?.worktree
  if (drawnDanger || destructive(req, clone)) {
    const at = armed.get(`${stem} ${nonce}`)
    if (at === undefined) {
      armed.set(`${stem} ${nonce}`, now) // the Button now reads ยืนยันอนุมัติ
      return
    }
    if (!drawnArmed) {
      $.ui.toast('onscope: ยังไม่ได้อนุมัติ กด ยืนยันอนุมัติ อีกครั้ง')
      return
    }
    if (now - at < CONFIRM_MS) {
      $.ui.toast('onscope: ยืนยันเร็วเกินไป รอครึ่งวินาทีแล้วกด ยืนยันอนุมัติ อีกครั้ง')
      return
    }
  }
  await decide($, stem, `allow ${nonce}`)
}

// Puts one line in the prompt box (an answer the pane could not send, "อื่นๆ", or the n key's new-worker
// line); the person still sends it.
async function answer($: EngineInterface, line: string) {
  const box = await $.prompt.read()
  const draft = box.text.trim() !== ''
  const filled = await $.prompt.fill({ text: `${draft ? '\n' : ''}${line}`, mode: draft ? 'append' : 'replace' })
  if (!filled.isFilled) $.ui.toast(`onscope: ใส่ข้อความในช่องพิมพ์ไม่ได้ พิมพ์เอง: ${line}`)
}

// A worker is an ordinary session, opened by worker.mjs or reused where it already ran, so its cmux
// workspace is not always named after it. cmux puts CMUX_WORKSPACE_ID and CMUX_SURFACE_ID in the
// environment of what runs in it: read them off the worker's process and switch there. Outside cmux,
// or when that fails, the worker's name is copied instead.
const CMUX_ID = /^[0-9A-Fa-f-]{36}$/
async function locateWorker($: EngineInterface, worker: string): Promise<{ ws: string; panel?: string } | undefined> {
  const D = await masterData($)
  const reg = D ? await readWorkers($, D) : []
  const session = typeof reg === 'string' ? undefined : reg.find(w => w.name === worker)?.session
  const pid = session ? (await readAgents($, await $.clock.now())).list.find(a => a.sessionId === session)?.pid : undefined
  if (!pid || !Number.isInteger(pid)) return undefined
  const ps = await $.process.run(['/bin/ps', '-E', '-ww', '-o', 'command=', '-p', String(pid)], { timeoutMs: 3_000 }).catch(() => undefined)
  // The environment follows the arguments, so the last match is cmux's own, not an argument's.
  const last = (name: string) => ps?.stdout.split(/\s+/).filter(t => t.startsWith(`${name}=`)).map(t => t.slice(name.length + 1)).at(-1)
  const ws = last('CMUX_WORKSPACE_ID')
  const panel = last('CMUX_SURFACE_ID')
  if (!ws || !CMUX_ID.test(ws)) return undefined
  return panel && CMUX_ID.test(panel) ? { ws, panel } : { ws }
}

// cmux is on PATH: the master itself runs in cmux.
async function focusWorker($: EngineInterface, worker: string): Promise<boolean> {
  const at = await locateWorker($, worker)
  if (!at) return false
  const selected = await $.process.run(['cmux', 'select-workspace', '--workspace', at.ws], { timeoutMs: 3_000 }).catch(() => undefined)
  if (selected?.exitCode !== 0) return false
  if (at.panel) await $.process.run(['cmux', 'focus-panel', '--panel', at.panel, '--workspace', at.ws], { timeoutMs: 3_000 }).catch(() => undefined)
  return true
}

// An answer is the owner's own message in the worker's own session: Claude Code labels a message
// sent across sessions as a peer's, and workers refused or second-guessed those (2026-11-02). So a
// pressed choice is pasted into the worker's prompt box and Enter pressed there, in the background:
// the owner stays in the master (owner decisions 2026-11-02: the press is the owner's answer,
// approvals too; no jump to the worker). `cmux send --paste` keeps the text as is (no \n becomes
// Enter) and refuses a prompt holding a draft; then nothing is sent and the choice is copied.
// Pastes text into a worker's prompt box and presses Enter there. `pasted` is false when the worker
// was not found in cmux or its prompt holds a draft (cmux send --paste refuses one).
async function typeInto($: EngineInterface, worker: string, text: string) {
  const at = await locateWorker($, worker)
  const to = at?.panel ? ['--workspace', at.ws, '--surface', at.panel] : undefined
  const pasted = to ? await $.process.run(['cmux', 'send', ...to, '--paste', '--', text], { timeoutMs: 3_000 }).catch(() => undefined) : undefined
  const sent = to && pasted?.exitCode === 0 ? await $.process.run(['cmux', 'send-key', ...to, 'Enter'], { timeoutMs: 3_000 }).catch(() => undefined) : undefined
  return { at, to, pasted: Boolean(to && pasted?.exitCode === 0), sent: sent?.exitCode === 0 }
}

async function answerIn($: EngineInterface, q: Question, option: string, surface: RenderSurface) {
  // With several questions open, the answer names its question, so the worker knows which one it is.
  // ไม่ทำ and เก็บไว้ทีหลัง always name it: the worker must know what to drop or park.
  const about = [...q.text].length > 80 ? `${[...q.text].slice(0, 79).join('')}…` : q.text
  const text = (q.count > 1 || option === NOPE || option === LATER ? `${about} → ${option}` : option).replace(/[\r\n]+/g, ' ')
  const { at, to, pasted, sent: entered } = await typeInto($, q.worker, text)
  const sent = { exitCode: entered ? 0 : 1 }
  if (at?.panel && pasted) {
    answered.set(`${q.worker}\n${q.text}`, { text, at: await $.clock.now(), ws: at.ws, panel: at.panel, stuck: sent?.exitCode !== 0, checked: sent?.exitCode !== 0 })
    $.ui.invalidate('ui.render')
    $.ui.toast(sent?.exitCode === 0 ? `onscope: ตอบ ${q.worker} แล้ว: ${text}` : `onscope: ใส่คำตอบในช่องพิมพ์ของ ${q.worker} แล้ว แต่กด Enter ไม่ได้ กด ส่งซ้ำ`)
    return
  }
  const copied = await $.ui.copy({ text, surface })
  $.ui.toast(`onscope: ${to ? 'ใส่คำตอบในช่องพิมพ์ของ worker ไม่ได้ (มีข้อความค้างอยู่?)' : `หา session ของ ${q.worker} ใน cmux ไม่เจอ`}${copied.isCopied ? ' คัดลอกคำตอบแล้ว วางแล้วกด Enter ที่ worker' : ` พิมพ์เองที่ worker: ${text}`}`)
}

// Is the answer still in the worker's prompt box (the `❯` line)? A long one wraps, so its start is enough.
async function stillInPrompt($: EngineInterface, s: Sent): Promise<boolean> {
  const r = await $.process.run(['cmux', 'read-screen', '--workspace', s.ws, '--surface', s.panel], { timeoutMs: 3_000 }).catch(() => undefined)
  const prompt = r?.exitCode === 0 ? r.stdout.split('\n').filter(l => l.startsWith('❯')).at(-1) : undefined
  return Boolean(prompt?.includes(s.text.slice(0, 20)))
}

// Enter again in the worker's prompt: a hook there (cache-tax asks for a second send) can hold the first.
async function resend($: EngineInterface, key: string, worker: string) {
  const s = answered.get(key)
  const sent = s ? await $.process.run(['cmux', 'send-key', '--workspace', s.ws, '--surface', s.panel, 'Enter'], { timeoutMs: 3_000 }).catch(() => undefined) : undefined
  if (s && sent?.exitCode === 0) answered.set(key, { ...s, at: await $.clock.now(), stuck: false, checked: false })
  $.ui.invalidate('ui.render')
  $.ui.toast(sent?.exitCode === 0 ? `onscope: กด Enter ที่ ${worker} อีกครั้งแล้ว` : `onscope: หา session ของ ${worker} ไม่เจอ`)
}

async function openSession($: EngineInterface, worker: string, surface: RenderSurface) {
  if (await focusWorker($, worker)) return
  const copied = await $.ui.copy({ text: worker, surface })
  $.ui.toast(`onscope: สลับไป ${worker} ไม่ได้ หา workspace ของ ${worker} เอง${copied.isCopied ? ' (คัดลอกชื่อแล้ว)' : ''}`)
}

// The worker's last message, from the tail of its transcript (<config>/projects/<cwd slug>/<session>.jsonl;
// the folder name is the session's cwd with every other character a dash). Only the tail is read: a
// transcript runs to many MB and $.fs.read stops at 4 MiB. A message is the text blocks of the last
// assistant entry that has text, joined with the earlier blocks of that same message.
const TAIL_BYTES = 3_000_000
async function lastMessage($: EngineInterface, worker: string): Promise<string> {
  const D = await masterData($)
  const reg = D ? await readWorkers($, D) : []
  const session = typeof reg === 'string' ? undefined : reg.find(w => w.name === worker)?.session
  const agent = session ? (await readAgents($, await $.clock.now())).list.find(a => a.sessionId === session) : undefined
  if (!D || !session || !/^[A-Za-z0-9-]{1,100}$/.test(session) || !agent?.cwd?.startsWith('/')) return 'อ่านไม่ได้: ไม่พบ session ของ worker นี้ที่ยังรันอยู่'
  const path = `${D.slice(0, -'/onscope'.length)}/projects/${agent.cwd.replace(/[^A-Za-z0-9]/g, '-')}/${session}.jsonl`
  const r = await $.process.run(['/usr/bin/tail', '-c', String(TAIL_BYTES), path], { timeoutMs: 5_000 }).catch(() => undefined)
  if (r?.exitCode !== 0) return 'อ่านไม่ได้: ไม่พบ transcript ของ worker นี้'
  let id: string | undefined
  const parts: string[] = []
  for (const line of r.stdout.split('\n').reverse()) {
    let entry: { type?: string; message?: { id?: string; content?: unknown } }
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry.type !== 'assistant' || !Array.isArray(entry.message?.content)) continue
    if (id !== undefined && entry.message?.id !== id) break
    const texts = (entry.message.content as { type?: string; text?: unknown }[]).filter(b => b.type === 'text' && typeof b.text === 'string').map(b => b.text as string)
    if (!texts.length) continue
    id ??= entry.message?.id ?? ''
    parts.unshift(texts.join('\n'))
    if (!id) break
  }
  return parts.join('\n').trim() || 'ยังไม่มีข้อความจาก worker นี้'
}

async function toggleLast($: EngineInterface, worker: string) {
  if (lastMessages.delete(worker)) return $.ui.invalidate('ui.render')
  lastMessages.set(worker, 'กำลังอ่าน…')
  $.ui.invalidate('ui.render')
  lastMessages.set(worker, await lastMessage($, worker))
  $.ui.invalidate('ui.render')
}

// A reply typed in the master as `@<worker> <text>` goes into that worker's own prompt, as the owner's
// own words (answerIn's reason), and never reaches the master model. Only a prompt the owner typed
// (composer, or the Remote Control bridge) and only a name in workers.json; anything else, or a send
// that fails, enters the master as typed, so the master can still pass it on.
const REPLY = /^@([a-z0-9][a-z0-9-]{0,39})\s+([\s\S]+)$/
async function forwardReply($: EngineInterface, e: PromptSubmitInput, next: Next<'prompt.submit'>) {
  const m = REPLY.exec(e.text.trim())
  // The engine stamps every origin; one left unstamped (the test kit) is read as the owner's own.
  const from = (e.origin as { kind?: string } | undefined)?.kind
  if (!m || e.command || e.isMeta || (from !== undefined && from !== 'composer' && from !== 'bridge')) return next(e)
  const [, worker = '', text = ''] = m
  const D = await masterData($)
  const reg = D ? await readWorkers($, D) : []
  if (typeof reg === 'string' || !reg.some(w => w.name === worker)) return next(e)
  const { pasted, sent } = await typeInto($, worker, text.trim())
  if (!pasted) {
    $.ui.toast(`onscope: ส่งตรงเข้า ${worker} ไม่ได้ (หาไม่เจอ หรือมีข้อความค้างในช่องพิมพ์) ให้ master ส่งต่อแทน`)
    return next(e)
  }
  lastMessages.delete(worker)
  $.ui.invalidate('ui.render')
  return { drop: sent ? `onscope: ส่งให้ ${worker} แล้ว` : `onscope: ใส่ข้อความในช่องพิมพ์ของ ${worker} แล้ว แต่กด Enter ไม่ได้ ไปกด Enter ที่ worker` }
}

// ปิด worker: takes it out of workers.json and removes its marker (worker.mjs --end), then closes its
// cmux tab, which ends its session (owner 2026-11-03). Found before the end: the registry names it.
// Pressed by the owner only, from the ว่าง box, once the worker's thread is done.
async function endWorker($: EngineInterface, worker: string) {
  if (!WORKER_NAME.test(worker)) return
  const at = await locateWorker($, worker)
  const r = await $.process.run(['node', `${$.plugin.root}/skills/master/scripts/worker.mjs`, '--end', worker], { timeoutMs: 10_000 }).catch(() => undefined)
  lastMessages.delete(worker)
  $.ui.invalidate('ui.render')
  if (r?.exitCode !== 0) return $.ui.toast(`onscope: ปิด ${worker} ไม่สำเร็จ${r?.stderr ? `: ${clean(r.stderr).slice(0, 160)}` : ''}`)
  const closed = at?.panel ? await $.process.run(['cmux', 'close-surface', '--surface', at.panel, '--workspace', at.ws], { timeoutMs: 5_000 }).catch(() => undefined) : undefined
  $.ui.toast(closed?.exitCode === 0 ? `onscope: ปิด ${worker} แล้ว (ออกจากรายการและปิดแท็บ)` : `onscope: เอา ${worker} ออกจากรายการแล้ว แต่ปิดแท็บไม่ได้ ปิดเองที่ cmux`)
}

// One press per card at a time. A Deny pressed meanwhile waits and runs after the press in flight
// (its own Button's work, nothing else); any other press meanwhile is refused with a toast.
function onPress($: EngineInterface, work: () => Promise<unknown>, stem?: string, waits = false): () => void {
  return () => {
    if (stem !== undefined) {
      if (inFlight.has(stem)) {
        if (waits) queued.set(stem, work)
        $.ui.toast(waits ? 'onscope: คำสั่งก่อนหน้าของคำขอนี้ยังทำอยู่ จะปฏิเสธต่อทันทีที่เสร็จ' : 'onscope: คำสั่งก่อนหน้าของคำขอนี้ยังทำอยู่ กดอีกครั้งเมื่อเสร็จ')
        return
      }
      inFlight.add(stem)
    }
    void work()
      .catch(err => $.ui.toast(`onscope: ทำไม่สำเร็จ (${err instanceof Error ? err.message : String(err)})`))
      .finally(() => {
        const next = stem === undefined ? undefined : queued.get(stem)
        if (stem !== undefined) {
          inFlight.delete(stem)
          queued.delete(stem)
        }
        const done = stem === undefined ? undefined : decided.get(stem)
        if (next && done) $.ui.toast(`onscope: คำขอนี้${done}ก่อน จึงไม่ได้ปฏิเสธ`)
        else if (next) return onPress($, next, stem)()
        $.ui.invalidate('ui.render')
      })
  }
}

// Quota toasts: once at 90% and once at 100% per window (the window known by its reset time),
// remembered in $.store so a reload or another master session does not repeat them.
// A window is known by its reset time to the minute (responses differ by seconds). A window with no
// reset time is toasted once per load and never stored, so it cannot block a later window forever.
// Calls run one after another, so two measurements at once toast once.
function quotaToasts($: EngineInterface, limits: SessionRateLimit[]) {
  quotaChain = quotaChain.then(() => quotaToastsNow($, limits)).catch(() => undefined)
  return quotaChain
}

async function quotaToastsNow($: EngineInterface, limits: SessionRateLimit[]) {
  if (!(await masterData($))) return
  const raw = await $.store.get(QUOTA_KEY)
  const done = Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []
  const add: string[] = []
  for (const r of limits) {
    const label = WINDOWS[r.kind]
    if (!label) continue
    const reset = r.resetsAt ? Date.parse(r.resetsAt) : NaN
    const window = Number.isFinite(reset) ? new Date(Math.floor(reset / 60_000) * 60_000).toISOString().slice(0, 16) : undefined
    const hit = [100, 90].filter(t => r.percentUsed >= t)
    const keys = hit.map(t => `${r.kind} ${t}${window ? ` ${window}` : ''}`)
    const seen = (k: string) => (window ? done.includes(k) || add.includes(k) : quotaThisLoad.has(k))
    if (!keys.length || keys.every(seen)) continue
    if (!seen(keys[0] as string)) $.ui.toast(`onscope: โควตา${label}ใช้ไป ${hit[0]}%${window ? ` (รีเซ็ต ${clock(reset)})` : ''}`)
    for (const k of keys.filter(k => !seen(k))) (window ? add.push(k) : quotaThisLoad.add(k))
  }
  if (add.length) await $.store.set(QUOTA_KEY, [...done, ...add].slice(-40))
}

async function currentTheme($: EngineInterface): Promise<Theme> {
  theme ??= (await $.store.get(THEME_KEY).catch(() => undefined)) === 'amber' ? 'amber' : 'default'
  return theme
}

const pad = (n: number) => String(n).padStart(2, '0')
// Pads to n cells: Thai vowel and tone marks take no cell of their own.
const fit = (t: string, n: number) => t + ' '.repeat(Math.max(0, n - [...t.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '')].length))
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const clock = (ms: number) => (Number.isFinite(ms) ? `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}` : '?')
const age = (ms: number) => (ms < 60_000 ? `${Math.max(0, Math.floor(ms / 1000))}s` : ms < 3_600_000 ? `${Math.floor(ms / 60_000)}m` : `${Math.floor(ms / 3_600_000)}h`)
const left = (ms: number) => `${Math.floor(Math.max(0, ms) / 60_000)}:${pad(Math.floor((Math.max(0, ms) % 60_000) / 1000))}`
// A thin solid bar, as drawn in the design: the used share and the track, in two colours.
const bar = (pct: number, w = 10): [string, string] => {
  const n = Math.max(0, Math.min(w, Math.round((pct / 100) * w)))
  return ['━'.repeat(n), '━'.repeat(w - n)]
}
const level = (pct: number) => (pct >= 90 ? 2 : pct >= 70 ? 1 : 0)

// One quota ring for the desktop surface: a track, an arc for the share used, the number inside.
function ring(pct: number, colors: readonly string[]): string {
  const c = 2 * Math.PI * 15
  const used = (Math.max(0, Math.min(100, pct)) / 100) * c
  return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="none" stroke="${colors[3]}" stroke-opacity="0.35" stroke-width="4"/><circle cx="20" cy="20" r="15" fill="none" stroke="${colors[level(pct)]}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${used.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 20 20)"/><text x="20" y="24" text-anchor="middle" font-size="11" font-family="sans-serif" fill="${colors[level(pct)]}">${Math.round(pct)}</text></svg>`
}

async function stallLimitMs($: EngineInterface, D: string): Promise<number> {
  const text = await $.fs.read(`${D}/broker.json`).catch(() => undefined)
  let n: unknown
  try {
    n = typeof text === 'string' ? (JSON.parse(text) as { stallMinutes?: unknown }).stallMinutes : undefined
  } catch {}
  return (typeof n === 'number' && n >= 1 && n <= 1440 ? n : STALL_MINUTES) * 60_000
}

// The requests in the queue (file entries only) as `${session} ${worker}`, parsed again only when the
// listing changes. `complete` is false, and nothing is kept, while a request cannot be read: whose it
// is stays unknown, so no new stall starts.
async function pendingOf($: EngineInterface, D: string, stems: Set<string>) {
  const sig = [...stems].sort().join()
  if (pendingMemo?.sig === sig) return { keys: pendingMemo.keys, complete: true }
  const keys = new Set<string>()
  let complete = true
  for (const stem of stems) {
    const text = await $.fs.read(`${D}/queue/${stem}.json`).catch(() => undefined)
    if (typeof text !== 'string') {
      complete = false
      continue
    }
    const req = parseRequest(stem, text)
    if (req && typeof req !== 'string') keys.add(`${req.session} ${req.worker}`)
  }
  if (complete) pendingMemo = { sig, keys }
  return { keys, complete }
}

// Stalled workers (docs/formats.md, Master pane). An episode begins when an idle, working, busy or
// running worker has not changed for the limit and nothing of it waits for the owner; it raises one
// toast. It ends only when a change signal moves past the episode's start, a request or question
// appears, the thread is done or parked, or the worker leaves the registry, never because the agents
// state is unknown. The cheap signals (start, thread) are read every tick; the slow ones at most every
// RECHECK_MS, and always afresh before an episode begins.
async function stallPass($: EngineInterface, D: string, list: Worker[], threads: Thread[], threadsComplete: boolean, live: { list: Agent[]; error?: string }, stems: Set<string>, now: number) {
  let limitMs: number | undefined
  const limit = async () => (limitMs ??= await stallLimitMs($, D))
  let journals: Map<string, number> | undefined
  const { keys: pending, complete } = await pendingOf($, D, stems)
  const config = D.slice(0, -'/onscope'.length)
  const slowRead = async (w: Worker, session: string) => {
    const clone = absDir(w.worktree)
    const mtime = (path: string) => $.fs.stat(path).then(st => st.mtimeMs, () => 0)
    // The worker's branch is <type>/<name> since 0.1.24 (onscope/<name> before).
    const head = clone ? Math.max(...(await Promise.all(['feat', 'fix', 'hotfix', 'release', 'chore', 'onscope'].map(t => mtime(`${clone}/.git/refs/heads/${t}/${w.name}`))))) : 0
    const transcript = clone && /^[A-Za-z0-9-]{1,100}$/.test(session) ? await mtime(`${config}/projects/${clone.replace(/[^A-Za-z0-9]/g, '-')}/${session}.jsonl`) : 0
    journals ??= await journalTimes($, D)
    const s = { at: Math.max(head, transcript, journals.get(sessionSlug(session)) ?? 0), checked: now }
    slow.set(w.name, s)
    return s
  }
  for (const w of list) {
    const thread = threads.find(t => w.thread && t.id === w.thread)
    const session = w.session
    if (!session || !WORKER_NAME.test(w.name) || thread?.waitingOnOwner || thread?.status === 'done' || thread?.status === 'parked' || pending.has(`${session} ${w.name}`)) {
      stalls.delete(w.name)
      continue
    }
    let last = Math.max(Date.parse(w.started ?? '') || 0, thread?.mtimeMs ?? 0)
    const began = stalls.get(w.name)
    const agent = live.list.find(a => a.sessionId === session)
    // A known waiting or finished state, or a worker missing from a listing that worked, ends an
    // episode; an unknown or empty state, or a failed listing, keeps it (no flapping).
    const state = agent?.state ?? agent?.status ?? ''
    const over = live.error === undefined && (!agent || isWaiting(state) || state === 'done')
    if (began !== undefined && over) {
      stalls.delete(w.name)
      continue
    }
    if (began !== undefined) {
      const s = slow.get(w.name)
      if (last <= began) last = Math.max(last, (!s || now - s.checked >= RECHECK_MS ? await slowRead(w, session) : s).at)
      if (last > began) stalls.delete(w.name)
      continue
    }
    // A request that cannot be read may be any worker's, and a thread not found in a scan that was not
    // complete (a file or folder that could not be read) may be done, parked or asking: no new stall
    // starts while either holds. A thread missing from a complete scan does not exist yet.
    if (!complete || (w.thread && !thread && !threadsComplete) || !(state === 'idle' || isBusy(state)) || now - last < (await limit())) continue
    const s = slow.get(w.name)
    if (s && now - s.checked < RECHECK_MS && now - Math.max(last, s.at) < (await limit())) continue
    last = Math.max(last, (await slowRead(w, session)).at)
    if (now - last < (await limit())) continue
    stalls.set(w.name, last)
    $.ui.toast(`⚠ onscope: ${w.name} ค้าง ${Math.floor((now - last) / 60_000)} นาที ไม่มีอะไรเปลี่ยน (/master)`)
  }
  for (const k of [...stalls.keys(), ...slow.keys()]) if (!list.some(w => w.name === k)) (stalls.delete(k), slow.delete(k))
}

// Background work: a queue listing each second and the agents listing on its own TTL; a change
// redraws the pane, a new request raises one toast, and the status line part counts what waits.
async function tick($: EngineInterface) {
  if (ticking) return // one at a time: a slow listing never stacks up ticks
  ticking = true
  try {
    await tickNow($)
  } finally {
    ticking = false
  }
}

async function tickNow($: EngineInterface) {
  const D = await masterData($)
  if (!D) return
  let listed = true
  const entries = await $.fs.list(`${D}/queue`).catch(() => ((listed = false), []))
  const files = entries.filter(e => e.name.endsWith('.json') && !e.name.startsWith('.'))
  const stems = new Set(files.map(e => e.name.slice(0, -5)))
  // A stem whose files are gone is forgotten: decided, armed and toasted hold only the live queue.
  // A listing that failed says nothing about what is gone, so it prunes nothing: a decided card
  // must not get its buttons back on the next good tick.
  if (listed) {
    for (const k of [...decided.keys()]) if (!stems.has(k)) decided.delete(k)
    for (const k of [...armed.keys()]) if (!stems.has(k.slice(0, k.indexOf(' ')))) armed.delete(k)
    for (const k of [...toastedRequests]) if (!stems.has(k)) toastedRequests.delete(k)
  }
  const live = await readAgents($, await $.clock.now())
  // Threads are parsed again only when a file's mtime or size changed (lib/threads.ts cache).
  const reg = await readWorkers($, D)
  // A worker gone from workers.json loses its STATUS, so the same name registered again starts clean.
  // A registry that cannot be read says nothing about who left, so it prunes nothing.
  if (typeof reg !== 'string') {
    const names = new Set(reg.map(w => w.name))
    for (const k of [...statuses.keys()]) if (!names.has(k)) statuses.delete(k)
    for (const k of [...seenStatus]) if (!names.has(k.slice(0, k.indexOf(' ')))) seenStatus.delete(k)
  }
  const { threads, complete: threadsComplete } = await listThreadsChecked($).catch(() => ({ threads: [] as Thread[], complete: false }))
  // A failed queue listing or registry read says nothing about requests or workers: the stalls stand.
  if (listed && typeof reg !== 'string') await stallPass($, D, reg, threads, threadsComplete, live, new Set(files.filter(e => e.kind === 'file').map(e => e.name.slice(0, -5))), await $.clock.now())
  const sentTo = new Set([...answered].filter(([, s]) => !s.stuck).map(([k]) => k.slice(0, k.indexOf('\n'))))
  const asking = (typeof reg === 'string' ? [] : reg).filter(w => !sentTo.has(w.name) && threads.some(t => w.thread && t.id === w.thread && t.waitingOnOwner)).length
  const open = [...stems].filter(k => !decided.has(k)).length
  // A worker whose thread turns done or ✅ is toasted once; the workers already done at load are not.
  if (typeof reg !== 'string' && threadsComplete) {
    for (const w of reg) {
      const t = threads.find(t => w.thread && t.id === w.thread)
      if (!t || !finished({ check: checkMark(t.check), status: t.status }) || doneToasted.has(w.name)) continue
      doneToasted.add(w.name)
      if (doneSeeded) $.ui.toast(`✅ onscope: ${w.name} เสร็จแล้ว ตรวจแล้วกด ปิด worker ในกล่องว่างของ master pane`)
    }
    doneSeeded = true
  }
  setStatus($, 'master', open + asking ? `🔔 ${open + asking} รอคุณ` : undefined)
  if (!seenLoaded) {
    const raw = await $.store.get(SEEN_KEY).catch(() => undefined)
    for (const k of Array.isArray(raw) ? raw : []) if (typeof k === 'string' && stems.has(k)) toastedRequests.add(k)
    seenLoaded = true
  }
  const fresh = [...stems].filter(k => !toastedRequests.has(k) && !decided.has(k))
  if (fresh.length) {
    for (const k of fresh) toastedRequests.add(k)
    $.ui.toast(`🔔 onscope: มีคำขออนุมัติใหม่ ${fresh.length} (/master)`)
    await $.store.set(SEEN_KEY, [...toastedRequests].slice(-200)).catch(() => undefined)
  }
  // Stalls count by name only: like a row's age, the minutes shown refresh at the next redraw.
  const sig = files.map(e => `${e.name}:${e.mtimeMs}`).sort().join('|') + `#${asking}#${[...stalls.keys()].join()}`
  const agentSig = JSON.stringify(live.list) + (live.error ?? '')
  if (sig !== shownQueue || agentSig !== shownAgents) {
    shownQueue = sig
    shownAgents = agentSig
    $.ui.invalidate('ui.render')
  }
}

function startPolling($: EngineInterface) {
  poll ??= $.clock.every(POLL_MS, () => void tick($).catch(() => undefined))
}

const openPane = ($: EngineInterface, t: Theme, focus: boolean) =>
  $.ui.open({ id: PANE, title: TITLE, ...(focus ? { focus: true as const } : {}), backgroundColor: PALETTES[t].backdrop })

// The STATUS taker behind the session.receive hook (see there).
async function takeStatus($: EngineInterface, e: SessionReceiveInput, next: Next<'session.receive'>) {
  if (e.origin.kind !== 'peer' && e.origin.kind !== 'peer-send-message') return next(e)
  const wrap = /^<cross-session-message\b[^>]*\bfrom-name="([^"]*)"[^>]*>\n?([\s\S]*?)\n?<\/cross-session-message>\s*$/.exec(e.text)
  const sender = wrap?.[1]
  const body = wrap?.[2] ?? ''
  const found = /^ONSCOPE-STATUS (\{.*\})[ \t]*$/m.exec(body)
  const line = found?.[1]
  if (!sender || !found || !line) return next(e)
  const D = await masterData($)
  if (!D) return next(e)
  let s: { id?: unknown; worker?: unknown; state?: unknown; next?: unknown }
  try {
    s = JSON.parse(line)
  } catch {
    return next(e)
  }
  const reg = await readWorkers($, D)
  if (!s || s.worker !== sender || typeof reg === 'string' || !reg.some(w => w.name === sender)) return next(e)
  // Deduped by sender and message id; a STATUS without an id is taken every time (its body may
  // repeat an earlier one legitimately: A, B, A).
  const id = typeof s.id === 'string' && s.id ? `${sender} ${s.id}` : undefined
  if (!id || !seenStatus.has(id)) {
    if (id) seenStatus.add(id)
    if (seenStatus.size > 500) seenStatus.delete(seenStatus.values().next().value as string)
    statuses.set(sender, { state: typeof s.state === 'string' ? s.state : undefined, next: typeof s.next === 'string' ? s.next : undefined })
    $.ui.invalidate('ui.render')
  }
  const rest = body.replace(found[0], '').trim()
  if (!rest) return { consumed: 'onscope master pane: worker status' }
  return next({ ...e, text: e.text.replace(`${found[0]}\n`, '').replace(found[0], '') })
}

export const register: Register = on => {
  // Matched on isInteractive: the band holds the module's one unmatched session.start hook.
  on('session.start', { isInteractive: true }, async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: 'master-pane', description: 'เปิด onscope master pane: การอนุมัติ คำถาม workers โควตา (/master-pane theme amber|default)', argumentHint: '[theme amber|default]' })
    if (await masterData($)) {
      startPolling($)
      void currentTheme($).then(t => openPane($, t, true)).catch(() => undefined)
    }
    return started
  })

  // Opens the pane, or sets the theme. Nothing else: no argument decides a request.
  on('command.run', { command: 'master-pane' }, async ($, e) => {
    if (!(await masterData($))) return { text: 'onscope: session นี้ไม่ใช่ master (เริ่มด้วยบรรทัดที่ /setup พิมพ์ให้)' }
    startPolling($)
    const words = e.args.trim().split(/\s+/)
    if (words[0] === 'theme') {
      if (words[1] !== 'amber' && words[1] !== 'default') return { text: 'onscope: ใช้ /master-pane theme amber หรือ /master-pane theme default' }
      theme = words[1]
      await $.store.set(THEME_KEY, theme)
      await openPane($, theme, true)
      $.ui.invalidate('ui.render')
      return { text: `onscope: master pane ใช้ธีม ${theme}` }
    }
    await openPane($, await currentTheme($), true)
    return { text: 'onscope: เปิด master pane แล้ว' }
  })

  on('session.measure', ($, e, next) => {
    quota = e.rateLimits
    void quotaToasts($, e.rateLimits).catch(() => undefined) // never awaited: a toast never holds the turn
    $.ui.invalidate('ui.render')
    return next(e)
  })

  // A worker's `ONSCOPE-STATUS {json}` line from a peer is taken here, so the master model never
  // spends tokens on it. Deduped by its id (spike S6: one message can arrive twice).
  // The sender is the outer <cross-session-message from-name="..."> the harness wraps a peer's
  // message in; a STATUS line counts only when its worker is that sender and is in workers.json.
  // A message that is only the STATUS line is consumed; any other text is passed on without it.
  // A failure anywhere in it hands the message on unchanged: the model still gets it.
  on('session.receive', ($, e, next) => takeStatus($, e, next)).catch(($, e, next) => next(e))

  // `@<worker> <text>` typed in the master goes to that worker (forwardReply); a failure enters it as typed.
  on('prompt.submit', ($, e, next) => forwardReply($, e, next)).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button } = elements
    const Svg = 'Svg' in elements ? elements.Svg : undefined // desktop, vscode and mobile draw Svg; the terminal keeps text
    const D = await masterData($).catch(() => undefined)
    if (!D) return <Text dimColor>onscope: session นี้ไม่ใช่ master จึงไม่แสดงการอนุมัติ</Text>
    startPolling($)
    const now = await $.clock.now()
    const snap = await snapshot($, D)
    const P = PALETTES[await currentTheme($)]
    const desktop = e.surface === 'desktop' && Svg !== undefined
    const width = e.props.bodyColumns
    const cut = (s: string, n = width - 6) => ([...s].length > n ? `${[...s].slice(0, Math.max(1, n - 1)).join('')}…` : s)
    // An answered question leaves the box (owner 2026-11-02: answered from the master, gone from it),
    // unless its answer is still sitting in the worker's prompt. Answers to questions gone are dropped.
    const live = new Set(snap.questions.map(q => `${q.worker}\n${q.text}`))
    for (const k of answered.keys()) if (!live.has(k)) answered.delete(k)
    for (const [k, s] of answered) {
      if (s.checked || now - s.at < STUCK_MS) continue
      answered.set(k, { ...s, checked: true, stuck: await stillInPrompt($, s) })
    }
    const asked = snap.questions.filter(q => answered.get(`${q.worker}\n${q.text}`)?.stuck !== false)
    const done = new Set(snap.questions.filter(q => !asked.some(a => a.worker === q.worker)).map(q => q.worker))
    for (const r of snap.rows) if (done.has(r.name)) r.asking = false
    const waiting = snap.cards.length + asked.length
    const empty = <Text color={P.dim}>ไม่มีอะไรรอคุณ ✨ {snap.working} sessions กำลังทำงาน</Text>
    // Idle or not, the pane keeps its header, quota and Sessions (the owner's design): no one-line early return.

    // The Mix design (owner's pick, design artifact KHENe64VkK44QC7Brme2VS): a cockpit header (quota,
    // counters, ON SCOPE), the รอคุณ box with numbered keys, then tree / board / timeline and a key line.
    // Docked beside a fullscreen transcript it asks for 40% of the terminal (the master runs tui fullscreen).
    // Docked, viewport.columns is the transcript's width beside the pane (checked live 2026-11-02), so the
    // terminal is that plus the pane's body and its frame.
    const cols = e.viewport?.columns
    if (e.props.placement === 'dock' && cols) {
      const want = Math.max(24, Math.round((cols + e.props.bodyColumns + DOCK_FRAME) * DOCK_SHARE))
      if (askedColumns !== want && Math.abs(want - e.props.bodyColumns) > 1) {
        askedColumns = want
        void $.ui.open({ id: PANE, title: TITLE, columns: want }).catch(() => undefined)
      }
    }

    // Keys 1-8 go to the buttons of the รอคุณ box in order, as drawn.
    let keyCount = 0
    const nextKey = () => (keyCount < 8 ? String(++keyCount) : undefined)

    const wide = width >= 90
    // The inner width of a cockpit box: three in a row when wide, two side by side when docked.
    const boxInner = Math.max(10, Math.floor((width - (wide ? 4 : 2)) / (wide ? 4 : 2)) - 4)
    const box = (key: string, children: unknown, grow = 1, color: string = P.line) => (
      <Box key={key} borderStyle="round" borderColor={color} flexDirection="column" paddingX={1} flexGrow={grow} minWidth={18}>{children}</Box>
    )
    const meters = ['five_hour', 'seven_day'].map(kind => {
      const r = quota.find(q => q.kind === kind)
      const name = kind === 'five_hour' ? '5h' : '7d'
      if (!r) return <Text key={`meter-${name}`} color={P.dim}>{name} –</Text>
      const color = [P.ok, P.warn, P.bad][level(r.percentUsed)]
      // 7d also names the day it resets (owner 2026-11-02): ↻SUN 21:00.
      const at = Date.parse(r.resetsAt ?? '')
      const day = kind === 'seven_day' && Number.isFinite(at) ? `${DAYS[new Date(at).getDay()]} ` : ''
      const reset = r.resetsAt ? <Text color={P.dim}> ↻{day}{clock(at)}</Text> : ''
      if (desktop && Svg) {
        return (
          <Box key={`meter-${name}`} flexDirection="row" gap={1}>
            <Svg source={ring(r.percentUsed, P.svg)} alt={`${name} ${Math.round(r.percentUsed)}%`} width={40} height={40} />
            <Text>{name}{reset}</Text>
          </Box>
        )
      }
      const [used, rest] = bar(r.percentUsed, boxInner)
      return (
        <Box key={`meter-${name}`} flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between">
            <Text color={P.text}>{name}{reset}</Text>
            <Text bold color={color}>{Math.round(r.percentUsed)}%</Text>
          </Box>
          <Text><Text color={color}>{used}</Text><Text color={P.track}>{rest}</Text></Text>
        </Box>
      )
    })
    const asking = snap.rows.filter(r => r.pending || r.asking).length
    const count = (s: string) => snap.rows.filter(r => column(r.state) === s && !(r.pending || r.asking)).length
    const parked = snap.rows.reduce((n, r) => n + r.parked, 0)
    const counter = (label: string, n: number, color: string) => (
      <Box key={`count-${label}`} flexDirection="column">
        <Text color={P.dim}>{label}</Text>
        <Text bold color={color}>{n}</Text>
      </Box>
    )
    const edited = snap.scopes.filter(s => s.owns && s.edited)
    const inside = edited.filter(s => !s.outside.length).length
    const outside = edited.find(s => s.outside.length)
    const problemsInScope = snap.scopes.filter(s => !s.owns || s.outside.length)
    const quotaBox = box('quota', [<Text key="quota-title" color={P.dim}>QUOTA</Text>, ...meters])
    const countersBox = box('counters', (
      <Box flexDirection="row" justifyContent="space-between" gap={2}>
        {counter('ทำงาน', count('ทำงาน'), P.ok)}
        {counter('รอคุณ', asking + asked.filter(q => !snap.rows.some(r => r.name === q.worker)).length, P.accent)}
        {counter('เสร็จ', count('เสร็จ'), P.done)}
        <Box key="count-parked" flexDirection="column">
          <Button key="parked" plain hotkey="p" onPress={() => { showParked = !showParked; $.ui.invalidate('ui.render') }}><Text color={P.dim}>{showParked ? 'พักไว้ ▴' : 'พักไว้ ▾'}</Text></Button>
          <Text bold color={P.text}>{parked}</Text>
        </Box>
      </Box>
    ), 2)
    const scopeBox = box('onscope-strip', [
      <Box key="scope-head" flexDirection="row" justifyContent="space-between">
        <Text color={P.dim}>ON SCOPE</Text>
        <Text color={outside ? P.warn : P.ok}>{edited.length ? `${inside}/${edited.length}` : '–'}</Text>
      </Box>,
      <Text key="scope-bars">{snap.scopes.map(s => <Text key={`seg-${s.name}`} color={!s.owns || !s.edited ? P.track : s.outside.length ? P.bad : P.ok}>{'━'.repeat(Math.max(3, Math.floor(boxInner / Math.max(1, snap.scopes.length)) - 1))} </Text>)}</Text>,
      problemsInScope.length ? null : <Text key="scope-ok" color={P.dim}>{snap.scopes.length ? 'ทุก worker อยู่ใน owns' : 'ยังไม่มี worker'}</Text>,
      ...problemsInScope.map(s =>
        !s.owns
          ? <Text key={`scope-${s.name}`} color={P.dim} wrap="truncate-end">{s.name} ไม่มี owns</Text>
          : <Text key={`scope-${s.name}`} color={P.warn} wrap="truncate-end">⚠ {s.name} {s.inside}/{s.edited} นอก owns: {s.outside.slice(0, 2).join(', ')}{s.outside.length > 2 ? ` +${s.outside.length - 2}` : ''}</Text>),
    ])
    // Wide: the three boxes in one row, as drawn. Docked at 40% (about 60 columns): quota and ON SCOPE
    // side by side, the counters under them.
    const cockpit = wide ? (
      <Box key="cockpit" flexDirection="row" gap={1}>{quotaBox}{countersBox}{scopeBox}</Box>
    ) : (
      <Box key="cockpit" flexDirection="column">
        <Box flexDirection="row" gap={1}>{quotaBox}{scopeBox}</Box>
        {countersBox}
      </Box>
    )

    // A button as the Mix design draws it: a rounded frame, the primary one filled. A framed Button only
    // draws `[ label ]`, so the frame is a Box around a plain Button, which draws its key as `1: `.
    // A quiet one (อื่นๆ, เปิด session) is plain text with no frame.
    type Tone = 'primary' | 'normal' | 'quiet'
    const chip = (key: string, text: string, press: () => void, tone: Tone = 'normal', hotkey?: string) => {
      const fill = tone === 'primary'
      const button = <Button key={key} plain hotkey={hotkey} label={text} onPress={press}><Text wrap="wrap" bold={fill} color={fill ? P.backdrop : tone === 'quiet' ? P.dim : P.text}>{text}</Text></Button>
      if (tone === 'quiet') return <Box key={`${key}-chip`}>{button}</Box>
      return <Box key={`${key}-chip`} borderStyle="round" borderColor={fill ? P.accent : P.hot} backgroundColor={fill ? P.accent : undefined} paddingX={1} flexShrink={1}>{button}</Box>
    }

    const opened = new Set<string>() // one เปิด session per worker: Button keys must be unique
    const openButton = (worker: string) => {
      if (!WORKER_NAME.test(worker) || opened.has(worker)) return null
      opened.add(worker)
      return chip(`open-${worker}`, 'เปิด session', onPress($, () => openSession($, worker, e.surface)), 'quiet')
    }

    const card = (c: Card) => {
      const done = decided.get(c.stem)
      const allowKey = 'req' in c && !c.danger && !c.expired && !done ? nextKey() : undefined // อนุมัติ first, then ปฏิเสธ
      const denyKey = STEM.test(c.stem) && !done && 'req' in c && !c.danger ? nextKey() : undefined // a destructive card has no keys
      const deny = STEM.test(c.stem) && !done && (
        chip(`deny-${c.stem}`, 'ปฏิเสธ', onPress($, () => decide($, c.stem, 'deny'), c.stem, true), 'normal', denyKey)
      )
      if ('error' in c) {
        return (
          <Box key={`card-${c.stem}`} flexDirection="column">
            <Text color={P.bad}>✕ {c.stem}: {c.error}</Text>
            {done ? <Text color={P.dim}>  {done}</Text> : <Box flexDirection="row">{deny}</Box>}
          </Box>
        )
      }
      const { req } = c
      const isArmed = armed.has(`${c.stem} ${req.nonce}`)
      const full = clean(subject(req))
      const shown = full.length > MAX_SUBJECT ? `${full.slice(0, MAX_SUBJECT)} … (ตัดไป ${full.length - MAX_SUBJECT} ตัวอักษร)` : full
      const danger = Boolean(c.danger)
      const reason = typeof req.input.description === 'string' ? req.input.description : ''
      // A destructive request gets no key (it takes two presses). A keyed อนุมัติ ignores a press within
      // CONFIRM_MS of the last decision, so a key pressed twice as one card leaves does not land on the next.
      return (
        <Box key={`card-${c.stem}`} flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Text bold wrap="wrap">{req.worker} <Text color={P.dim}>{req.tool}{req.tool === 'Bash' ? ' $' : ''}</Text> {shown}</Text>
            <Text color={P.dim}>{age(now - req.createdMs)} ที่แล้ว · {c.expired ? 'หมดเวลา' : `เหลือ ${left(req.expiresMs - now)}`}</Text>
          </Box>
          {reason && <Text color={P.dim}>  เหตุผล: {cut(clean(reason))}</Text>}
          <Text color={P.dim} wrap="wrap">  cwd {clean(req.cwd)}</Text>
          {c.danger && <Text color={P.bad}>  ⚠ อันตราย: {c.danger}</Text>}
          {done ? (
            <Text color={P.dim}>  {done} รอ worker</Text>
          ) : (
            <Box flexDirection="row" gap={2} justifyContent="flex-end">
              {!c.expired && (
                chip(`allow-${c.stem}`, !danger ? 'อนุมัติ' : isArmed ? 'ยืนยันอนุมัติ' : 'อนุมัติ…', onPress($, () => pressAllow($, c.stem, req.nonce, req.expiresMs, isArmed, danger, Boolean(allowKey)), c.stem), danger ? 'normal' : 'primary', allowKey)
              )}
              {deny}
              {openButton(req.worker)}
            </Box>
          )}
          {c.danger && !done && !c.expired && <Text color={P.dim}>  อันตราย: กดอนุมัติสองครั้ง</Text>}
        </Box>
      )
    }

    // The whole question and every choice, never cut: the owner answers from what is shown here.
    // One choice per row, so a long one wraps under its own key.
    // A choice is answered in the worker's own session (answerIn). An approval ([อนุมัติ]: money, push,
    // production) is labelled so; it is sent the same way, so its choices need reading first.
    const question = (q: Question) => {
      const key = `${q.worker}\n${q.text}`
      const sent = answered.get(key)?.text
      const id = q.index ? `${q.worker}-${q.index}` : q.worker // Button keys must be unique per question
      return (
      <Box key={`q-${id}`} flexDirection="column">
        <Text wrap="wrap"><Text bold>{q.worker}</Text> {q.approval ? <Text bold color={P.warn}>อนุมัติ</Text> : <Text color={P.accent}>?</Text>} <Text color={sent ? P.dim : P.text}>{q.text}</Text></Text>
        {sent !== undefined && WORKER_NAME.test(q.worker) && (
          <Box flexDirection="row" flexWrap="wrap" gap={2} paddingLeft={2}>
            <Text color={P.warn} wrap="wrap">⚠ คำตอบ "{sent}" ค้างอยู่ในช่องพิมพ์ของ {q.worker} ยังไม่ถูกส่ง</Text>
            {chip(`resend-${id}`, 'ส่งซ้ำ (Enter)', onPress($, () => resend($, key, q.worker)), 'normal', nextKey())}
            {chip(`ans-${id}-other`, 'ไปดูที่ worker', onPress($, () => openSession($, q.worker, e.surface)), 'quiet')}
          </Box>
        )}
        {sent === undefined && q.options.length > 0 && WORKER_NAME.test(q.worker) && (
          <Box flexDirection="row" flexWrap="wrap" gap={1} paddingLeft={2}>
            {q.options.map((o, k) => chip(`ans-${id}-${k}`, o, onPress($, () => answerIn($, q, o, e.surface)), k === 0 ? 'primary' : 'normal', nextKey()))}
          </Box>
        )}
        {sent === undefined && WORKER_NAME.test(q.worker) && (
          <Box flexDirection="row" gap={2} paddingLeft={2}>
            {chip(`ans-${id}-no`, 'ไม่ทำ', onPress($, () => answerIn($, q, NOPE, e.surface)))}
            {chip(`ans-${id}-later`, 'เก็บไว้ทีหลัง', onPress($, () => answerIn($, q, LATER, e.surface)))}
            {chip(`ans-${id}-other`, 'อื่นๆ (ไปพิมพ์เองที่ worker)', onPress($, () => openSession($, q.worker, e.surface)), 'quiet')}
          </Box>
        )}
      </Box>
      )
    }

    const waitBox = waiting ? (
      <Box key="waiting" borderStyle="round" borderColor={P.hot} backgroundColor={P.hotBg} flexDirection="column" paddingX={1} gap={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold color={P.accent}>▲ รอคุณ {waiting}</Text>
          <Text color={P.dim}>1-8 กดตอบ</Text>
        </Box>
        {/* A hairline between requests and questions, so each one reads on its own. */}
        {[...snap.cards.slice(0, MAX_CARDS).map(c => card(c)), ...asked.map(question)].flatMap((item, i) => i === 0 ? [item] : [<Text key={`sep-${i}`} color={P.line}>{'─'.repeat(Math.max(8, width - 6))}</Text>, item])}
        {snap.cards.length > MAX_CARDS && <Text key="more-cards" dimColor>อีก {snap.cards.length - MAX_CARDS} คำขอ ขึ้นมาเมื่อคำขอด้านบนออกจากคิว</Text>}
      </Box>
    ) : (
      <Box key="waiting" borderStyle="round" borderColor={P.line} paddingX={1}>{empty}</Box>
    )

    // Workers that wait on nothing and do nothing (owner 2026-11-02: idle workers were hard to follow):
    // one line each, with its Next and its check, and a way into the session.
    const idle = snap.rows.filter(r => !r.asking && !r.pending && ['ว่าง', 'เสร็จ'].includes(column(r.state)))
    const idleBox = idle.length > 0 && (
      <Box key="idle" borderStyle="round" borderColor={P.line} flexDirection="column" paddingX={1}>
        <Text bold color={P.idle}>○ ว่าง {idle.length} ไม่มีคำถาม</Text>
        {idle.map(r => {
          const last = lastMessages.get(r.name)
          const ok = WORKER_NAME.test(r.name)
          return (
            <Box key={`idle-${r.name}`} flexDirection="column">
              <Box flexDirection="row" gap={1} flexWrap="wrap">
                <Text wrap="wrap"><Text color={P.text}>{r.name}</Text> <Text color={P.dim}>{r.check} {r.next || 'ไม่มีถัดไป'}</Text></Text>
                {ok && chip(`last-${r.name}`, last === undefined ? 'อ่านล่าสุด' : 'ซ่อน', onPress($, () => toggleLast($, r.name)), 'quiet')}
                {ok && chip(`reply-${r.name}`, 'ตอบ', onPress($, () => answer($, `@${r.name} `)), 'quiet')}
                {ok && finished(r) && chip(`end-${r.name}`, 'ปิด worker', onPress($, () => endWorker($, r.name)), 'quiet')}
                {openButton(r.name)}
              </Box>
              {last !== undefined && (
                <Box flexDirection="column" borderStyle="single" borderColor={P.line} paddingX={1}>
                  {last.split('\n').map((l, i) => <Text key={`last-${r.name}-${i}`} wrap="wrap" color={P.text}>{clean(l) || ' '}</Text>)}
                  <Text color={P.dim}>ตอบ: กด ตอบ แล้วพิมพ์ต่อจาก @{r.name} ในช่องพิมพ์ของ master</Text>
                </Box>
              )}
            </Box>
          )
        })}
      </Box>
    )

    // The parked ideas of every worker's thread, opened from the พักไว้ counter (p). Each is also a
    // backlog card (rodu, or the repo's .onscope/parked.md) where the map skill parked it.
    const parkedBox = showParked && (
      <Box key="parked-list" borderStyle="round" borderColor={P.line} flexDirection="column" paddingX={1}>
        <Text bold color={P.text}>พักไว้ {parked} <Text color={P.dim}>ไอเดียที่พักไว้ (เป็นการ์ดใน backlog แล้ว) · p ปิด</Text></Text>
        {snap.rows.filter(r => r.parkedItems.length).map(r => (
          <Box key={`parked-${r.name}`} flexDirection="column">
            <Text color={P.accent}>{r.name}</Text>
            {r.parkedItems.map((p, i) => <Text key={`parked-${r.name}-${i}`} wrap="wrap" color={P.dim}>  · {p}</Text>)}
          </Box>
        ))}
        {parked ? null : <Text color={P.dim}>ไม่มีไอเดียที่พักไว้</Text>}
      </Box>
    )

    const glyphOf = (r: Row): [string, string] =>
      r.pending ? ['◐', P.accent] : r.asking ? ['?', P.accent] : isBusy(r.state) ? ['●', P.ok] : isWaiting(r.state) ? ['◐', P.accent] : r.state === 'done' ? ['✓', P.done] : r.state === 'not running' ? ['✕', P.bad] : ['○', P.idle]
    const nameWidth = Math.min(16, Math.max(8, ...snap.rows.map(r => r.name.length + 1)))
    const nextWidth = Math.max(8, Math.min(28, width - nameWidth - 22)) // lead 6, gap 2, status about 14
    const rowText = (r: Row, lead = '') => {
      const [g, c] = glyphOf(r)
      const status = r.stalled !== undefined
        ? <Text color={P.warn}>⚠ ค้าง {r.stalled} นาที</Text>
        : r.pending ? <Text color={P.accent}>⚠ รออนุมัติ: {r.pending}</Text>
        : r.asking ? <Text color={P.accent}>? คำถาม รอคำตอบ</Text>
        : <Text color={P.dim}>{stateLabel(r.state)} · {age(now - r.startedMs)}</Text>
      return (
        <Box key={`row-${r.name}`}>
          <Text wrap="truncate-end">
            <Text color={P.idle}>{lead}</Text><Text color={c}>{g}</Text> <Text color={P.text}>{r.name.padEnd(nameWidth)}</Text><Text color={P.dim}>{fit(cut(r.next, nextWidth), nextWidth + 2)}</Text>{status}
          </Text>
        </Box>
      )
    }

    let body
    if (view === 'b') {
      const cols4: [string, (r: Row) => boolean][] = [
        ['ทำงาน', r => !(r.pending || r.asking) && column(r.state) === 'ทำงาน'],
        ['รอคุณ', r => Boolean(r.pending || r.asking) || column(r.state) === 'รอ'],
        ['ว่าง', r => !(r.pending || r.asking) && column(r.state) === 'ว่าง'],
        ['เสร็จ', r => !(r.pending || r.asking) && column(r.state) === 'เสร็จ'],
      ]
      body = (
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          {cols4.map(([col, test]) => {
            const in_ = snap.rows.filter(test)
            return (
              <Box key={`col-${col}`} flexDirection="column" flexGrow={1} minWidth={14} borderStyle="round" borderColor={col === 'รอคุณ' && in_.length ? P.accent : P.dim} paddingX={1}>
                <Text bold color={col === 'รอคุณ' ? P.accent : undefined}>{col} {in_.length}</Text>
                {in_.map(r => {
                  const [g, c] = glyphOf(r)
                  return (
                    <Box key={`card-${col}-${r.name}`} flexDirection="column">
                      <Text wrap="truncate-end"><Text color={c}>{g}</Text> {r.name}</Text>
                      {r.next ? <Text color={P.dim} wrap="truncate-end">  {r.next}</Text> : null}
                    </Box>
                  )
                })}
              </Box>
            )
          })}
        </Box>
      )
    } else if (view === 'l') {
      // One lane per worker over the same span: ━ working, ┅ waiting for the owner (from the request's time).
      const first = Math.min(now, ...snap.rows.map(r => r.startedMs))
      const span = Math.max(60_000, now - first)
      const lane = Math.max(10, Math.min(40, width - nameWidth - 12))
      const at = (ms: number) => Math.round(((ms - first) / span) * lane)
      body = (
        <Box flexDirection="column">
          <Text color={P.dim}>{''.padEnd(nameWidth + 2)}{clock(first)}{''.padEnd(Math.max(1, lane - 9))}{clock(now)}</Text>
          {snap.rows.map(r => {
            const [g, c] = glyphOf(r)
            const s = at(r.startedMs)
            const w = r.waitSince !== undefined ? Math.max(s, at(r.waitSince)) : lane
            return (
              <Text key={`lane-${r.name}`} wrap="truncate-end">
                <Text color={c}>{g}</Text> {r.name.padEnd(nameWidth)}<Text color={P.dim}>{'·'.repeat(s)}</Text><Text color={c}>{'━'.repeat(Math.max(0, w - s))}</Text><Text color={P.accent}>{'┅'.repeat(Math.max(0, lane - w))}</Text>
              </Text>
            )
          })}
        </Box>
      )
    } else {
      // ต้นไม้ตามปลายทาง: domain → 🎯 destination → worker.
      const domains = new Map<string, Map<string, Row[]>>()
      for (const r of snap.rows) {
        const d = r.domain || '(ไม่มี domain)'
        const dests = domains.get(d) ?? new Map<string, Row[]>()
        const dest = r.destination || '(ไม่มีเป้าหมาย)'
        dests.set(dest, [...(dests.get(dest) ?? []), r])
        domains.set(d, dests)
      }
      body = (
        <Box flexDirection="column" gap={1}>
          {[...domains].map(([d, dests]) => {
            const n = [...dests.values()].reduce((k, rs) => k + rs.length, 0)
            const list = [...dests]
            return (
              <Box key={`dom-${d}`} flexDirection="column">
                <Text><Text bold color={P.accent}>{d}</Text> <Text color={P.dim}>{n} sessions</Text></Text>
                {list.map(([dest, rows], i) => {
                  const lastDest = i === list.length - 1
                  const check = rows.every(r => r.check === '✅') ? '✅' : rows.some(r => r.check === '⚠️') ? '⚠️' : '⏳'
                  const parkedHere = Math.max(0, ...rows.map(r => r.parked))
                  return (
                    <Box key={`dest-${d}-${dest}`} flexDirection="column">
                      <Text wrap="truncate-end"><Text color={P.idle}>{lastDest ? '└─ ' : '├─ '}</Text>🎯 <Text bold color={P.text}>{dest}</Text> {check}{parkedHere ? <Text color={P.dim}> พัก {parkedHere}</Text> : ''}</Text>
                      {rows.map((r, j) => rowText(r, `${lastDest ? '   ' : '│  '}${j === rows.length - 1 ? '└─ ' : '├─ '}`))}
                    </Box>
                  )
                })}
              </Box>
            )
          })}
        </Box>
      )
    }
    const tab = (v: View, label: string) => (
      <Button key={`view-${v}`} plain hotkey={v} dimColor={view !== v} onPress={() => { view = v; $.ui.invalidate('ui.render') }}>{view === v ? <Text bold underline color={P.accent}>{label}</Text> : label}</Button>
    )

    const rows = e.props.scroll?.bodyRows
    return (
      <Box flexDirection="column" gap={1} minHeight={rows && rows > 20 ? rows - 1 : undefined}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold color={P.accent}>onscope <Text color={P.dim}>// master</Text></Text>
          <Text color={P.dim}>{clock(now)}</Text>
        </Box>
        {cockpit}
        {parkedBox}
        {waitBox}
        {idleBox}
        {snap.problems.map(p => <Text key={`problem-${p}`} color={P.warn}>⚠ {p}</Text>)}
        <Box flexDirection="column">
          <Box flexDirection="row" gap={2}>
            {tab('t', 'ต้นไม้ตามปลายทาง')}
            {tab('b', 'บอร์ด')}
            {tab('l', 'ไทม์ไลน์')}
            <Text color={P.dim}>Sessions {snap.rows.length}</Text>
          </Box>
          <Text color={P.line}>{'─'.repeat(Math.max(1, width))}</Text>
          {snap.rows.length ? body : <Text color={P.dim}>ยังไม่มี worker: สั่งงานใน master แล้ว worker จะขึ้นที่นี่</Text>}
        </Box>
        <Box flexGrow={1} />
        <Box flexDirection="row" gap={2}>
          <Button key="new-worker" plain hotkey="n" onPress={onPress($, () => answer($, 'เริ่ม worker ใหม่: '))}>worker ใหม่</Button>
          <Button key="help" plain hotkey="h" onPress={() => { help = !help; $.ui.invalidate('ui.render') }}>ช่วย</Button>
        </Box>
        {help && (
          <Box key="help-box" flexDirection="column" borderStyle="round" borderColor={P.dim} paddingX={1}>
            <Text>1-8  ตอบปุ่มในกล่องรอคุณตามลำดับ (คำขออันตรายไม่มีเลข ต้องกดอนุมัติสองครั้ง)</Text>
            <Text>t b l  สลับต้นไม้ / บอร์ด / ไทม์ไลน์ · p  รายการพักไว้</Text>
            <Text>@ชื่อ worker ข้อความ  พิมพ์ใน master แล้วส่งเข้า worker นั้นตรงๆ (ปุ่ม ตอบ ใส่ @ชื่อ ให้)</Text>
            <Text>n  ใส่ "เริ่ม worker ใหม่:" ในช่องพิมพ์ แล้วพิมพ์งานต่อ</Text>
            <Text>Tab  เดินไปตามปุ่ม · Esc  คืนคีย์บอร์ดให้ช่องพิมพ์</Text>
          </Box>
        )}
      </Box>
    )
  })
}
