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

import { claudeNoSuggestions, quote } from '../scripts/lib/master.mjs'
import { isoLocal } from '../scripts/lib/time.mjs'
import { CMUX_ID, inCmux, parentsIn, shimIn, surfaceIn, terminalIn, tmuxHolds } from '../skills/master/scripts/cmux-ids.mjs'
import { boxHolds } from './lib/box.mjs'
import { flush, lastEvents, note, redactAll, writePrivate } from './lib/events'
import { absDir, dataDir } from './lib/paths'
import { findTool, missingTool, onPath } from './lib/tools'
import { loadReports, markRead, prOf, pruneReports, readsAsReport, reportFor, takeReport } from './lib/reports'
import type { Report } from './lib/reports'
import { clean, destructive, MAX_SUBJECT, parseRequest, STEM, subject } from './lib/requests'
import type { Request } from './lib/requests'
import { editsOf, journalTimes, latestOf, scopeOf } from './lib/scope'
import type { Scope } from './lib/scope'
import { setStatus } from './lib/status'
import { ended, holds, stateOf, stopAndWake } from './lib/wake'
import { checkMark, listThreads, listThreadsChecked, sessionSlug } from './lib/threads'
import type { Thread } from './lib/threads'

const PANE = 'onscope-master'
const TITLE = 'onscope master'
const POLL_MS = 1_000
const AGENTS_TTL_MS = 5_000
const AGENTS_STALE_MS = 60_000
const REOPEN_HOLD_MS = 60_000 // a reopened session takes a few seconds to show in `claude agents`
const reopened = new Map<string, number>() // session → when its reopen started
const reopening = new Set<string>() // a reopen in flight: a second press waits for it
// เปิดกลับมา only for a session really gone (owner 2026-11-05: "a reopen button appears at random"): absent from
// GONE_POLLS good `claude agents` listings in a row (one each AGENTS_TTL_MS, about 30 s) and no process running it.
// A failed listing is no poll: it says nothing about what runs. Counted from the pane's load.
const GONE_POLLS = 6
let goodPolls = 0
let countedAt = -Infinity // when the last counted listing was read: one poll per AGENTS_TTL_MS, however many reads
const lastListed = new Map<string, { poll: number; pid?: number; cwd?: string; name?: string }>() // session -> the good poll that last listed it
const missedPolls = (session: string) => goodPolls - (lastListed.get(session)?.poll ?? 0)
// One `ps` per good poll for every gone check: each claude process's pid and command line, and its cwd (lsof) when
// asked; undefined when ps could not be read.
let psRead: { poll: number; claude?: { pid: number; command: string }[]; cwds?: Map<number, string> | null } | undefined
const QUOTA_KEY = 'masterPaneQuotaToasts'
const THEME_KEY = 'masterPaneTheme'
const SEEN_KEY = 'masterPaneSeenRequests'
const CONFIRM_MS = 500 // a destructive confirm sooner than this after arming is ignored
// Cards drawn at once: 20 of the longest subject stay well inside a drawing's 100,000-character
// bound, past which the engine stops drawing (no Buttons for the tail). The rest are counted.
const MAX_CARDS = 20
const WINDOWS: Record<string, string> = { five_hour: ' 5 ชั่วโมง', seven_day: 'รายสัปดาห์' } // read after โควตา
const WORKER_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/ // docs/formats.md, workers.json name
const UNREPORTED_MS = 10 * 60_000 // a done worker the master has not closed this long: its report was lost
const STALL_MINUTES = 15 // a worker unchanged this long is stalled; broker.json stallMinutes (1 to 1440) overrides
const RECHECK_MS = 30_000 // the slow change signals (branch head, journal, transcript) are read at most this often per worker

type Card =
  | { stem: string; req: Request; danger?: string; expired: boolean }
  | { stem: string; error: string }
type Question = { worker: string; session: string | null; text: string; options: string[]; approval: boolean; index: number; count: number; bare?: boolean; loose?: 'live' | 'closed'; askedAt?: number; writtenAt?: number; gone?: boolean; set: string }
// kind "bg": started as a background session (worker.mjs, claude --bg); none: in a cmux workspace or Terminal tab.
type Worker = { name: string; kind?: string; session: string | null; repo?: string; worktree?: string; owns?: string | null; thread?: string; started?: string; reported?: string }
type Agent = { sessionId?: string; id?: string; name?: string; kind?: string; status?: string; state?: string; waitingFor?: string; pid?: number; cwd?: string; startedAt?: number } // spike S7's fields we read
type Status = { state?: string; next?: string }
// waitingFor: what a waiting session waits on, as `claude agents --json` says it ("permission prompt", "input needed").
type Row = { name: string; state: string; waitingFor?: string; threadMs: number; stalled?: number; pending: string; asking: boolean; destination: string; check: string; next: string; parked: number; parkedItems: string[]; status: string; startedMs: number; lastAt: number; lastSay: string; unbound: boolean; unreported?: number; report?: Report & { sent: boolean } }
type View = 'b' | 'l' | 'm'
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
let view: View = 'b'
let help = false // the ? key's help box
let askedColumns: number | undefined // the dock width last asked for
let lastDecidedAt = -Infinity // a keyed อนุมัติ pressed this soon (CONFIRM_MS) after a decision is ignored
let theme: Theme | undefined // read from $.store on first draw
const armed = new Map<string, number>() // `${stem} ${nonce}` of destructive requests pressed once -> when
const inFlight = new Set<string>() // stems whose press is still being handled
const queued = new Map<string, () => Promise<unknown>>() // a Deny pressed while its card's press was in flight
const deciding = new Set<string>() // stems decide() is writing, marked before its first await
// `${worker}\n${question}` -> the choice typed and sent to that worker, until its question changes.
// An answered question leaves the รอคุณ box; from STUCK_MS after the send it comes back until the
// answer is found in the worker's transcript (2026-11-04: an Enter pressed while the worker was mid-turn
// left the answer in its prompt for an hour, and one look at the screen 5 s on had called it sent).
// seen: true found there (never looked for again), false not found or its Enter failed (shown with
// ส่งซ้ำ), unset not looked for yet.
// Where an answer went: a cmux surface (ws, panel) or a Terminal.app tab (tty).
// landed: the transcript time of the entry that held it. auto: the one automatic Enter (AUTO_MS) was tried.
// from: the transcript's size just before the send, where it is looked for (transcriptTail).
// queued: no session was found at the press; the answer waits here, shown as ยังไม่ถึง, and the poll sends it once
// the worker shows up again (deliverQueued).
// bg: a background worker's session, woken with the answer (seen at once: the wake is the delivery, no transcript
// is read for it). held: kept (queued) because that worker was busy; the poll sends it once it is idle. Only an
// approval is held so: any other answer to a busy background worker goes at once as a cross-session message (peer),
// looked for in its transcript like a typed one (owner 2026-11-06: a worker busy 17 minutes held its answer).
// approval: a kept answer carries an [อนุมัติ] one (only a user-role message carries an approval, so it waits for
// stop-then-wake); false when it carries none. One kept by an older pane has no flag and counts as an approval.
type Sent = { text: string; at: number; ws?: string; panel?: string; tty?: string; bg?: string; cwd?: string; seen?: boolean; landed?: number; auto?: boolean; from?: number; queued?: boolean; held?: boolean; open?: boolean; peer?: boolean; approval?: boolean }
const keptApproval = (s: Sent | undefined) => s?.approval !== false
// answered key -> when its transcript was last read, and how many reads found nothing; kept out of the store,
// which it would rewrite at every read
type Looks = Map<string, { at: number; misses: number }>
const lookedAt: Looks = new Map()
const answered = new Map<string, Sent>()
// `${worker}\n${text}` -> an @worker reply typed into that worker (forwardReply), looked for in its transcript
// as an answer is. One not found shows in the รอคุณ box with ส่งซ้ำ, ไปดูที่ worker and ทิ้ง, and counts in
// the status line, until it is found or dropped (owner 2026-11-04). Kept in the store.
const replies = new Map<string, Sent>()
const REPLIES_KEY = 'masterPaneReplies'
// What was sent, with when each was last looked for: answers and @worker replies, kept apart.
type Track = { sent: Map<string, Sent>; looks: Looks }
const ANSWERS: Track = { sent: answered, looks: lookedAt }
const REPLIES: Track = { sent: replies, looks: new Map() }
const forget = (t: Track, k: string) => (t.looks.delete(k), t.sent.delete(k))
// `${worker}\n${question}` -> the choice picked while other questions of that worker are still open:
// all go in one message once every one has its choice (owner 2026-11-03: a worker started on the first
// answer and never waited for the rest). Both maps are kept in the store, so a reload of the master
// neither asks answered questions again nor loses picks.
const drafts = new Map<string, string>()
const ANSWERED_KEY = 'masterPaneAnswered'
const DRAFTS_KEY = 'masterPaneDrafts'
let answersLoaded = false
// Questions of different workers that ask one decision in different words: haiku suggests the pairs
// once per set of open questions; the owner joins them (the first card's pick then goes to both) or
// says they differ. `${keyA}\n\n${keyB}` -> joined (true) or not (false), kept in the store.
const MERGES_KEY = 'masterPaneMerges'
const merges = new Map<string, boolean>()
let hints: { sig: string; pairs: string[] } | undefined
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
// The last reading of each quota window, kept across turns, reloads and sessions ($.store): a measure
// without rate limits, or a fresh load, no longer blanks the meters (owner 2026-11-03: "show it all
// the time, even if not the latest"). seenAt: when it was read; an old one is labelled with its age.
type QuotaReading = SessionRateLimit & { seenAt: number }
const QUOTA_LAST_KEY = 'masterPaneQuota'
const QUOTA_OLD_MS = 10 * 60_000
let quota: QuotaReading[] = []
let quotaLoaded = false
// Live sessions that are no worker but own a thread with open questions: name → session id, so an
// answer reaches them as it reaches a worker (locateWorker).
let loose = new Map<string, string>()
let agents: { at: number; list: Agent[]; okAt?: number; error?: string } | undefined
let poll: Timer | undefined
let shownQueue = ''
let shownAgents = ''
const lastMessages = new Map<string, string>() // worker -> its last message, while อ่านล่าสุด is open
let showParked = false // the พักไว้ list, opened from its counter
const openReports = new Set<string>() // workers whose report is opened in the รายงาน tab
const doneToasted = new Set<string>() // workers whose finish was toasted (a load seeds it silently)
let doneSeeded = false
const NOPE = 'ไม่ทำ: ปิดเรื่องนี้ ไม่ต้องเสนอหรือเตือนอีก' // the ไม่ทำ chip's answer (brief: drop it for good)
// The เก็บไว้ทีหลัง chip's answer (brief: park it as a backlog card where the map skill parks: rodu, or the user's own)
const LATER = 'เก็บไว้ทำทีหลัง: สร้างการ์ด backlog (map park) แล้วเอาออกจากคำถาม'
// ส่งเท่าที่ตอบ's answer starts so: a partial send the owner chose (brief: the worker may act on it, and only it).
const PARTIAL = 'คำตอบบางข้อ'
// The ขอตัวเลือก chip's answer, on a question written with no [choice | choice] (owner 2026-11-03).
const CHOICES = 'ขอตัวเลือก: เขียนคำถามนี้ใหม่ใน waiting_on_owner ให้จบด้วยตัวเลือก [ตัวเลือก 1 | ตัวเลือก 2] เป็นประโยคเต็ม'
const finished = (r: { check: string; status: string }) => r.check === '✅' || r.status === 'done'
// ทิ้ง / ปิด (owner 2026-11-05: every item has a way out). An item id -> the stamp of its source when it was
// dropped: the question's waiting_at, the stall episode's start, the done thread's mtime, 0 for a request.
// It stays hidden while its source stamp is not newer; a source that is gone takes its entry along. Kept in the store.
const DISMISSED_KEY = 'masterPaneDismissed'
const dismissed = new Map<string, number>()
const dropped = (id: string, stamp: number) => (dismissed.get(id) ?? -Infinity) >= stamp
const qId = (q: Question) => `q\n${keyOf(q)}`
// A thread with no waiting_at (hand-edited, or older than it) stamps by its file's mtime: any write shows it again.
const qStamp = (q: Question) => q.askedAt || q.writtenAt || 0
const seenQuestions = new Set<string>() // question keys already logged as seen
const seenHidden = new Set<string>() // question keys already logged as hidden (question.hidden)
// Question key -> its stamp and slot when first listed. The รอคุณ box lists questions oldest first by the stamp
// (owner 2026-11-05): a worker rewriting its waiting_on_owner stamps waiting_at anew for the whole set, so the stamp
// kept from the first sight keeps a question where the owner is reading it. The slot, the lowest free number among
// its worker's questions, names its item and buttons for as long as it is asked: a set that loses a question keeps
// the others' keys, so the focus ring stays on them. Pruned with seenQuestions, from a full read.
const firstAsked = new Map<string, { at: number; slot: number }>()
const firstSight = (q: Question) => {
  const k = keyOf(q)
  let seen = firstAsked.get(k)
  if (!seen) {
    const taken = new Set([...firstAsked].filter(([key]) => key.startsWith(`${q.worker}\n`)).map(([, v]) => v.slot))
    let slot = 0
    while (taken.has(slot)) slot++
    firstAsked.set(k, (seen = { at: qStamp(q), slot }))
  }
  return seen
}
const askedOrder = (q: Question) => firstSight(q).at
// What the last draw showed, for an incident file: one entry per item, with its actions.
type Drawn = { id: string; kind: string; text: string; actions: string[]; why?: string }
let drawn: Drawn[] = []
const drawnSig = new Map<string, string>() // item id -> its last logged look, so a redraw logs only a change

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
    // A thread written without its "thread:" prefix is the same thread (2026-11-03:
    // its question showed as a closed session's, with no buttons).
    return reg.workers.filter((w): w is Worker => Boolean(w) && typeof (w as Worker).name === 'string')
      .map(w => (typeof w.thread === 'string' && w.thread && !w.thread.startsWith('thread:') ? { ...w, thread: `thread:${w.thread}` } : w))
  } catch {
    return 'workers.json ไม่ใช่ JSON'
  }
}

// One `claude agents --json`, claude found on PATH (cmux's shim passes a subcommand straight through). About 3 s
// on a busy machine (2026-11-03), so 5 s timed out now and then.
const listAgents = async ($: EngineInterface) => $.process.run(['claude', 'agents', '--json'], { timeoutMs: 15_000 })
// A node script of the plugin. A run that cannot start, with no node on PATH, says what to install, once per load.
let nodeMissingSaid = false
const runNode = async ($: EngineInterface, args: string[], timeoutMs: number) => {
  try {
    return await $.process.run(['node', ...args], { timeoutMs })
  } catch {
    if (!nodeMissingSaid && !(await onPath($, 'node'))) {
      nodeMissingSaid = true
      toast($, `onscope: ${missingTool('node')}`)
    }
    return undefined
  }
}

async function readAgents($: EngineInterface, now: number, fresh = false) {
  if (!fresh && agents && now - agents.at < AGENTS_TTL_MS) return agents
  const r = await listAgents($).catch(() => undefined)
  try {
    const list = r?.exitCode === 0 ? (JSON.parse(r.stdout) as unknown) : undefined
    if (Array.isArray(list)) {
      // A fresh read at a press, or two reads racing for a stale cache, is no extra poll: 6 stay about 30 s.
      if (now - countedAt >= AGENTS_TTL_MS) {
        goodPolls++
        countedAt = now
      }
      for (const a of list as Agent[]) if (a && typeof a.sessionId === 'string') lastListed.set(a.sessionId, { poll: goodPolls, pid: a.pid, cwd: a.cwd, name: a.name })
      // Long gone either way (an entry missing counts as missed since the load): the map holds recent sessions only.
      for (const [k, v] of lastListed) if (goodPolls - v.poll > 100 * GONE_POLLS) lastListed.delete(k)
      return (agents = { at: now, list: list as Agent[], okAt: now })
    }
  } catch {}
  // A failed listing keeps the last good one for a minute, so one slow call does not flip every worker
  // to ไม่ได้รัน; past that, the list is empty and the error shows.
  const okAt = agents?.okAt
  if (okAt !== undefined && now - okAt < AGENTS_STALE_MS) agents = { ...agents!, at: now }
  else agents = { at: now, list: [], okAt, error: r === undefined && !(await onPath($, 'claude')) ? missingTool('claude') : 'claude agents --json ล้มเหลว' }
  return agents
}

// A process may still run the session: a claude whose command line names it (`--resume <id>`) or its name
// (`--name <name>`, as the last listing gave it), the pid the last listing gave it, or any claude whose working folder
// is the session's (most command lines name neither: `claude --continue`). A ps or lsof that cannot be read counts as
// running: then nothing is reopened.
async function processLive($: EngineInterface, session: string, fresh = false): Promise<boolean> {
  if (fresh || psRead?.poll !== goodPolls) {
    const r = await $.process.run(['/bin/ps', '-A', '-ww', '-o', 'pid=,command='], { timeoutMs: 3_000 }).catch(() => undefined)
    const claude = r?.exitCode !== 0 ? undefined : r.stdout.split('\n').flatMap(line => {
      const m = /^\s*(\d+)\s+(\S+)(.*)$/.exec(line)
      return m && /(^|\/)claude$/.test(m[2]!) ? [{ pid: Number(m[1]), command: `${m[2]}${m[3]}` }] : []
    })
    psRead = { poll: goodPolls, claude }
  }
  const read = psRead
  if (!read.claude) return true
  const seen = lastListed.get(session)
  const named = (c: string, name: string) => c.split(/\s+/).some((t, i, ts) => (t === '--name' && ts[i + 1] === name) || t === `--name=${name}`)
  if (read.claude.some(p => p.command.includes(session) || p.pid === seen?.pid || (seen?.name && named(p.command, seen.name)))) return true
  const cwd = absDir(seen?.cwd ?? (await sessionCwd($, session)))
  if (!cwd || !read.claude.length) return false
  if (read.cwds === undefined) {
    const r = await $.process.run(['/usr/sbin/lsof', '-a', '-d', 'cwd', '-Fn', '-p', read.claude.map(p => p.pid).join(',')], { timeoutMs: 3_000 }).catch(() => undefined)
    // lsof exits 1 when one of the pids is gone; what it printed still holds for the rest.
    let pid = 0
    read.cwds = r === undefined ? null : new Map()
    for (const line of r?.stdout.split('\n') ?? []) {
      if (line.startsWith('p')) pid = Number(line.slice(1))
      else if (line.startsWith('n') && pid) read.cwds!.set(pid, line.slice(1))
    }
  }
  if (read.cwds === null) return true
  return [...read.cwds.values()].some(d => absDir(d) === cwd)
}

// The folder a session ran in, from the first cwd its transcript records; undefined when not found.
async function sessionCwd($: EngineInterface, session: string): Promise<string | undefined> {
  const D = await masterData($)
  if (!D || !/^[A-Za-z0-9-]{1,100}$/.test(session)) return undefined
  const config = D.slice(0, -'/onscope'.length)
  for (const d of await $.fs.list(`${config}/projects`).catch(() => [])) {
    const file = `${config}/projects/${d.name}/${session}.jsonl`
    if (d.kind !== 'dir' || !(await $.fs.exists(file).catch(() => false))) continue
    const r = await $.process.run(['grep', '-m', '1', '-o', '"cwd":"[^"]*"', file], { timeoutMs: 3_000 }).catch(() => undefined)
    return r?.exitCode === 0 ? /"cwd":"([^"]*)"/.exec(r.stdout)?.[1] : undefined
  }
  return undefined
}

// Gone: not in GONE_POLLS good listings in a row, and no process runs it.
async function sessionGone($: EngineInterface, session: string, fresh = false): Promise<boolean> {
  return missedPolls(session) >= GONE_POLLS && !(await processLive($, session, fresh))
}
// Marks each closed question whose session is gone (q.gone); the sessions marked.
async function markGone($: EngineInterface, qs: Question[]): Promise<string[]> {
  for (const q of qs) if (q.loose === 'closed' && q.session) q.gone = await sessionGone($, q.session)
  return qs.filter(q => q.gone).map(q => q.session!)
}

// A thread's waiting_on_owner line as a question: options are a trailing `[a | b | c]`. A leading
// `[อนุมัติ]` marks an approval (money, push, production, a permanent delete); the pane labels it so.
const APPROVAL = /^\s*\[อนุมัติ\]\s*/
export function parseQuestion(line: string): { text: string; options: string[]; approval: boolean; bare?: boolean } {
  const approval = APPROVAL.test(line)
  const rest = line.replace(APPROVAL, '')
  const m = /^(.*?)\s*\[([^\]]*)\]\s*$/.exec(rest)
  if (!m) return { text: rest, options: [], approval, bare: true } // no [..] at all, not an open []
  return { text: m[1] ?? '', options: (m[2] ?? '').split('|').map(o => o.trim()).filter(Boolean).slice(0, 6), approval }
}

// Every open question of a waiting_on_owner line, joined by ` ;; ` (map.mjs --waiting, one per question).
// Thread text is written by a worker: no control, bidi or zero-width character reaches the pane
// or, through an option, the prompt box.
function questionsOf(line: string | null | undefined, base: Pick<Question, 'worker' | 'session' | 'loose' | 'askedAt' | 'writtenAt' | 'set'>): Question[] {
  const lines = (line ?? '').split(/\s+;;\s+/).filter(Boolean)
  // A line with no question text (`[]`, written to mean "nothing left") asks nothing.
  const qs = lines.map(parseQuestion).filter(q => clean(q.text).trim())
  return qs.map((q, index) => ({ ...base, text: clean(q.text), options: q.options.map(clean).filter(Boolean), approval: q.approval, index, count: qs.length, bare: q.bare }))
}

// The threads each worker holds: its registered one, and any other open thread its session writes that is
// not another worker's registered one (a worker given new work opens one). Its questions are the worker's,
// numbered together, so two threads asking at once never share a card id. Before, a second thread's
// question showed as closed, and its reopen press started a second process on the running session (2026-11-04).
function heldThreads(list: Worker[], threads: Thread[]): Map<string, Thread[]> {
  const registered = new Set(list.map(w => w.thread).filter(Boolean))
  return new Map(list.map(w => [w.name, threads.filter(t => (w.thread && t.id === w.thread) || (w.session && t.session === w.session && !registered.has(t.id)))]))
}
// Why a question of a done thread is not shown, or undefined when it shows. A question left open at the done clears by
// itself (owner 2026-11-05, #44), but a worker's merge approval in its done thread once never reached the owner (PR
// #55), so: an approval always shows; another question shows when written (waiting_at) after the poll saw its thread
// turn done (doneAt: doneSince, known for a worker's registered thread only). With no known turn, only approvals show.
function hiddenBy(q: Question, t: Thread, doneAt: number | undefined): string | undefined {
  if (t.status !== 'done' || q.approval) return undefined
  if (doneAt === undefined) return 'done thread; the pane never saw it turn done'
  return t.waitingAt > doneAt ? undefined : 'asked before its thread turned done'
}
// A question's set (map.mjs waiting_set): its worker, its thread and the set's id. A thread written before sets has
// none: its questions form one set with the worker's other questions that have none, as before.
const setOf = (worker: string, t: Thread) => (t.waitingSet ? `${worker}\n${t.id}\n${t.waitingSet}` : `${worker}\n`)
// Two questions of one set are answered together, sent once every one of them is (owner 2026-11-05). Its questions
// not sent yet: one sent and not yet seen in the transcript counts as answered, so a question added after a send
// never waits for it (before, that set was held for good).
const sameSet = (a: Question, b: Question) => a.set === b.set
// A thread's questions, each in its set. An approval of a thread with sets is a set of its own (master review
// 2026-11-05, as map.mjs keeps it out of waiting_set): answered alone, it never holds the design questions back.
const questionsIn = (t: Thread, base: Omit<Parameters<typeof questionsOf>[1], 'set'>) =>
  questionsOf(t.waitingOnOwner, { ...base, set: setOf(base.worker, t) }).map(q => (q.approval && t.waitingSet ? { ...q, set: `${q.set}\n${q.text}` } : q))
const unsentOf = (q: Question, asked: Question[]) => asked.filter(x => sameSet(x, q) && !answered.has(keyOf(x)))

// Every open question: each worker's, numbered together across the threads it holds, each stamped with its
// own thread's waiting_at; then those in threads no worker holds (owner 2026-11-03: workers ended under the
// old Done rule left questions the pane never showed). Answered in the thread's own session while it runs;
// with that session closed they are shown without buttons. `loose`: such a live session's name -> its id.
function openQuestions(list: Worker[], threads: Thread[], agentsList: Agent[]): { questions: Question[]; loose: Map<string, string>; hidden: { q: Question; why: string }[] } {
  const holds = heldThreads(list, threads)
  const hidden: { q: Question; why: string }[] = []
  const shown = (t: Thread, qs: Question[], doneAt: number | undefined) => qs.filter(q => {
    const why = hiddenBy(q, t, doneAt)
    if (why) hidden.push({ q, why })
    return !why
  })
  const questions = list.flatMap(w => {
    const qs = (holds.get(w.name) ?? []).flatMap(t => shown(t, questionsIn(t, { worker: w.name, session: w.session, askedAt: t.waitingAt, writtenAt: t.mtimeMs }), t.id === w.thread ? doneSince.get(w.name) : undefined))
    return qs.map((q, index) => ({ ...q, index, count: qs.length }))
  })
  const held = new Set([...holds.values()].flat().map(t => t.id))
  const found = new Map<string, string>()
  for (const t of threads) {
    if (!t.waitingOnOwner || held.has(t.id)) continue
    const agent = agentsList.find(a => t.session && a.sessionId === t.session)
    const name = agent?.name && WORKER_NAME.test(agent.name) && !list.some(w => w.name === agent.name) ? agent.name : undefined
    const qs = shown(t, questionsIn(t, { worker: name ?? clean(t.id), session: t.session || null, loose: name ? 'live' : 'closed', askedAt: t.waitingAt, writtenAt: t.mtimeMs }), undefined)
    if (name) found.set(name, t.session)
    questions.push(...qs)
  }
  // Oldest first, then each thread's own order (a stable sort): a new question comes in below.
  const order = new Map(questions.map(q => [q, askedOrder(q)])) // each one stamped, even when alone
  questions.sort((a, b) => order.get(a)! - order.get(b)!)
  return { questions, loose: found, hidden }
}

type Snapshot = { cards: Card[]; questions: Question[]; rows: Row[]; scopes: Scope[]; problems: string[]; working: number }

async function snapshot($: EngineInterface, D: string): Promise<Snapshot> {
  const now = await $.clock.now()
  const reg = await readWorkers($, D)
  const list = typeof reg === 'string' ? [] : reg
  const clones = new Map(list.map(w => [`${w.session} ${w.name}`, w.worktree]))
  const [cards, live, threads] = await Promise.all([readCards($, D, clones, now), readAgents($, now), listThreads($).catch(() => [] as Thread[])])
  const threadOf = (w: Worker) => threads.find(t => w.thread && t.id === w.thread)
  const { questions, loose: nextLoose } = openQuestions(list, threads, live.list)
  loose = nextLoose
  await markGone($, questions)
  const latest = await Promise.all(list.map(w => (w.session ? latestOf($, D, w.session) : Promise.resolve({ at: 0, say: '' }))))
  const rows = list.map((w, i): Row => {
    const agent = live.list.find(a => w.session && a.sessionId === w.session)
    const thread = threadOf(w)
    const pending = cards.find(c => 'req' in c && c.req.session === w.session && c.req.worker === w.name)
    return {
      name: w.name,
      // A background worker not listed is stopped: its next answer wakes it (lib/wake.ts).
      state: agent ? stateOf(agent) : w.kind === 'bg' && w.session ? 'stopped' : (statuses.get(w.name)?.state ?? 'not running'),
      waitingFor: agent && isWaiting(stateOf(agent)) && typeof agent.waitingFor === 'string' ? clean(agent.waitingFor).slice(0, 40) : undefined,
      threadMs: thread?.mtimeMs ?? 0,
      stalled: stalls.has(w.name) ? Math.floor((now - (stalls.get(w.name) ?? now)) / 60_000) : undefined,
      pending: pending && 'req' in pending ? pending.req.tool : '',
      asking: questions.some(q => q.worker === w.name),
      destination: clean(thread?.destination ?? ''),
      check: thread ? checkMark(thread.check) : '⏳',
      next: clean(statuses.get(w.name)?.next ?? thread?.next ?? ''),
      parked: thread?.parked ?? 0,
      parkedItems: (thread?.parkedItems ?? []).map(clean),
      status: thread?.status ?? '',
      startedMs: Date.parse(w.started ?? '') || now,
      lastAt: Math.max(Date.parse(w.started ?? '') || 0, thread?.mtimeMs ?? 0, latest[i]?.at ?? 0),
      lastSay: clean(latest[i]?.say ?? ''),
      // No session in the registry, but a live one of its name: a start that was cut off (ผูก session).
      unbound: !w.session && live.list.some(a => a.name === w.name),
      // Done in its thread, still a worker 10 minutes on: its report never reached the master (owner
      // 2026-11-03: a renamed master lost a worker's report). Minutes since the thread last changed.
      unreported: unreportedFor(w, thread, now),
      report: reportFor(w.name, thread),
    }
  })
  const scopes = await Promise.all(list.map(async w => scopeOf(w.name, w.owns, absDir(w.worktree), w.session ? await editsOf($, D, w.session) : [])))
  const problems = [typeof reg === 'string' ? reg : '', live.error ?? ''].filter(Boolean)
  return { cards, questions, rows, scopes, problems, working: rows.filter(r => column(r.state) === 'ทำงาน').length }
}

// Minutes a worker's thread has been done without the master marking the report received (worker.mjs
// --reported); undefined before 10 minutes or once received. A mark counts while the thread stays done: a worker
// writes its thread again after the master's mark (merge, Check, Next), and that brought the warning back
// (2026-11-05). A mark older than the thread's last turn to done, as the poll saw it (doneSince), counts no more.
const doneSince = new Map<string, number>() // worker -> its thread's mtime when the poll saw it turn done; kept in the store
const DONE_SINCE_KEY = 'masterPaneDoneSince'
const seenUndone = new Set<string>() // workers whose thread the poll last saw not done
function unreportedFor(w: Worker, t: Thread | undefined, now: number): number | undefined {
  if (t?.status !== 'done') return undefined
  const at = t.mtimeMs ?? now
  const reported = Date.parse(w.reported ?? '')
  // workers.json stamps `reported` to the second: a mark in the same second as the turn to done counts.
  if (now - at < UNREPORTED_MS || reported >= Math.floor((doneSince.get(w.name) ?? 0) / 1000) * 1000) return undefined
  return Math.floor((now - at) / 60_000)
}

const isBusy = (s: string) => s === 'working' || s === 'busy' || s === 'running'
const isWaiting = (s: string) => s === 'waiting' || s === 'blocked'
const column = (s: string) => (isBusy(s) ? 'ทำงาน' : isWaiting(s) ? 'รอ' : s === 'done' ? 'เสร็จ' : 'ว่าง')
// The one lane a worker is counted in, for the counters and the board alike. Done comes from its thread
// (map --status done): a live session is never in a "done" state, so the state alone left เสร็จ at 0.
const lane = (r: Row) =>
  r.pending || r.asking || isWaiting(r.state) ? 'รอคุณ' : isBusy(r.state) ? 'ทำงาน' : r.status === 'done' || r.state === 'done' ? 'เสร็จ' : 'ว่าง'
const stateLabel = (s: string) => (s === 'not running' ? 'ไม่ได้รัน' : s === 'stopped' ? 'หยุดพัก' : column(s))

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
  if (keyed && (await $.clock.now()) - lastDecidedAt < CONFIRM_MS) return toast($, 'onscope: กดเร็วเกินไปหลังคำขอก่อนหน้า กดอีกครั้ง')
  const D = await masterData($)
  if (!D) return
  // Read the request again: what is allowed is what is on disk now, with the nonce and expiry that
  // were drawn (a rewrite keeping the nonce cannot stretch the time the person saw).
  const text = await $.fs.read(`${D}/queue/${stem}.json`).catch(() => undefined)
  const req = typeof text === 'string' ? parseRequest(stem, text) : 'gone'
  const now = await $.clock.now()
  if (typeof req === 'string' || req.nonce !== nonce || req.expiresMs !== expiresMs || req.expiresMs <= now) {
    toast($, 'onscope: คำขอเปลี่ยน หมดเวลา หรือหายไปแล้ว จึงไม่ได้อนุมัติ')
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
      toast($, 'onscope: ยังไม่ได้อนุมัติ กด ยืนยันอนุมัติ อีกครั้ง')
      return
    }
    if (now - at < CONFIRM_MS) {
      toast($, 'onscope: ยืนยันเร็วเกินไป รอครึ่งวินาทีแล้วกด ยืนยันอนุมัติ อีกครั้ง')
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
  if (!filled.isFilled) toast($, `onscope: ใส่ข้อความในช่องพิมพ์ไม่ได้ พิมพ์เอง: ${line}`)
}

// A worker is an ordinary session, opened by worker.mjs or reused where it already ran, so its cmux
// workspace is not always named after it. cmux puts CMUX_WORKSPACE_ID and CMUX_SURFACE_ID in the
// environment of what runs in it: read them off the worker's process and switch there. A worker in a
// macOS Terminal.app tab (TERM_PROGRAM=Apple_Terminal; worker.mjs opens one when cmux refuses it) is
// found by its tty instead. A terminal started inside cmux inherits cmux's ids, the master's own (owner 2026-11-04),
// so they count only in cmux's own: TERM_PROGRAM ghostty and __CFBundleIdentifier cmux's (checked live 2026-11-04).
// Otherwise, or when that fails, the worker's name is copied instead.
// A background worker (registry kind "bg") is reached by its session id (bg), listed or stopped, never by a terminal.
// job: its short id while listed (claude attach needs it; a stopped one has none).
type Where = { ws?: string; panel?: string; tty?: string; bg?: string; cwd?: string; job?: string }
async function locateWorker($: EngineInterface, worker: string): Promise<Where | undefined> {
  return (await findWorker($, worker)).where
}
// found: a live session of the worker was listed, whether or not it can be typed into.
async function findWorker($: EngineInterface, worker: string): Promise<{ where?: Where; found: boolean; agent?: Agent; doubt?: boolean }> {
  const found = await liveAgent($, worker, true)
  // A background worker keeps its id across every wake (measured), and one not listed is simply stopped: only the
  // registry's own session is it. A session found by name or folder may be the owner's own claude in its worktree.
  const bg = found?.entry?.kind === 'bg' ? found.entry.session ?? undefined : undefined
  const agent = bg ? (found?.agent?.sessionId === bg ? found.agent : undefined) : found?.agent
  const pid = agent?.pid
  const where = bg ? { bg, cwd: agent?.cwd ?? found?.entry?.worktree, job: agent?.id } : pid && Number.isInteger(pid) ? await placeOf($, pid) : undefined
  await note($, 'lookup.result', { worker, session: agent?.sessionId ?? found?.session ?? null, pid: pid ?? null, where: where ?? null })
  return { where, found: Boolean(agent), agent, doubt: found?.doubt }
}

// The live session of a worker: by its session id (the registry's, or a loose thread's), then by its registry
// name, then by its worktree path, each only when one other session matches (owner 2026-11-05: "I answer in the pane and
// get session not found"; a worker resumed under a new id is found by name or folder). `log`: each try goes to
// the event log (lookup.try). The session id looked for, and the agent found, if any.
async function liveAgent($: EngineInterface, worker: string, log = false): Promise<{ session?: string; agent?: Agent; doubt?: boolean; entry?: Worker } | undefined> {
  const D = await masterData($)
  if (!D) return undefined
  const reg = await readWorkers($, D)
  const entry = typeof reg === 'string' ? undefined : reg.find(w => w.name === worker)
  const listed = entry?.session
  const try_ = (fields: Record<string, unknown>) => (log ? note($, 'lookup.try', { worker, ...fields }) : Promise.resolve())
  await try_({ by: 'registry', found: listed ?? (typeof reg === 'string' ? reg : null) })
  if (!listed) await try_({ by: 'loose', found: loose.get(worker) ?? null })
  const session = listed ?? loose.get(worker)
  const list = (await readAgents($, await $.clock.now())).list
  let agent = session ? list.find(a => a.sessionId === session) : undefined
  await try_({ by: 'agents', session: session ?? null, found: agent?.pid ?? null })
  // By name or folder, a session counts only when exactly one is left once these are set aside: the master itself,
  // another registered worker's session, and one started before this worker was (the owner's own session in the
  // worker's folder, or an older one). By folder, a session named other than the worker is set aside too: the owner
  // opening claude in a dead worker's folder must never get its answer. An answer typed into the wrong session is
  // worse than one kept; doubt: such a session was there, so the answer is kept and the toast says so.
  const self = await $.session.id().catch(() => undefined)
  const others = new Set(typeof reg === 'string' ? [] : reg.filter(w => w.name !== worker && w.session).map(w => w.session!))
  const since = Date.parse(entry?.started ?? '')
  let doubt = false
  const only = (xs: Agent[], named = false) => {
    const all = xs.filter(a => typeof a.sessionId === 'string' && a.sessionId !== self)
    const them = all.filter(a => !others.has(a.sessionId!) && !(Number(a.startedAt) < since) && (!named || !a.name || a.name === worker))
    if (all.length && them.length !== 1) doubt = true
    return { agent: them.length === 1 ? them[0] : undefined, matches: all.length, kept: them.length }
  }
  if (!agent && WORKER_NAME.test(worker)) {
    const m = only(list.filter(a => a.name === worker))
    agent = m.agent
    await try_({ by: 'name', found: agent?.sessionId ?? null, matches: m.matches, kept: m.kept })
  }
  const tree = absDir(entry?.worktree)
  if (!agent && tree) {
    const m = only(list.filter(a => absDir(a.cwd) === tree), true)
    agent = m.agent
    await try_({ by: 'worktree', path: tree, found: agent?.sessionId ?? null, matches: m.matches, kept: m.kept })
  }
  return { session, agent, doubt: !agent && doubt, entry }
}

// Where the process runs: a Terminal tab (tty) or a cmux surface, or undefined.
async function placeOf($: EngineInterface, pid: number): Promise<Where | undefined> {
  // One ps: the tty, then the command line and its environment.
  const ps = await $.process.run(['/bin/ps', '-E', '-ww', '-o', 'tty=,command=', '-p', String(pid)], { timeoutMs: 3_000 }).catch(() => undefined)
  const words = ps?.exitCode === 0 ? ps.stdout.trim().split(/\s+/) : []
  // The environment follows the arguments, so the last match is the terminal's own, not an argument's.
  const last = (name: string) => words.filter(t => t.startsWith(`${name}=`)).map(t => t.slice(name.length + 1)).at(-1)
  // Decided by its terminal, the last TERM_PROGRAM. In tmux (tmux) the cmux ids and tty are not its own (the server
  // hands every pane its global environment). A TMUX leaked from the shell that opened a Terminal window does not
  // make it tmux (2026-11-04: a live Terminal worker carried one, and the pane never reached it).
  const term = last('TERM_PROGRAM')
  if (term === 'Apple_Terminal') return words[0] && /^ttys?\d+$/.test(words[0]) ? { tty: `/dev/${words[0]}` } : undefined
  const env = words.slice(1).join(' ')
  if (!inCmux(env)) return undefined
  // A tmux before 3.2 sets no TERM_PROGRAM, so a TMUX rules the cmux ids out, but only when that tmux server runs
  // it (tmuxHolds): a worker started by `cmux new-workspace` from a master in tmux inherits TMUX.
  const tmux = last('TMUX')
  const up = tmux && await $.process.run(['/bin/ps', '-A', '-o', 'pid=,ppid='], { timeoutMs: 3_000 }).catch(() => undefined)
  if (tmux && tmuxHolds(tmux, pid, parentsIn(up && up.exitCode === 0 ? up.stdout : ''))) return undefined
  const ws = last('CMUX_WORKSPACE_ID')
  if (!ws || !CMUX_ID.test(ws)) return undefined
  // No CMUX_SURFACE_ID when `cmux new-workspace --command` started it: the shim root's surface when its workspace
  // lists it, else the workspace's one terminal (terminalIn).
  const panel = surfaceIn(env) ?? terminalIn((await $.process.run(['cmux', '--json', '--id-format', 'uuids', 'list-panels', '--workspace', ws], { timeoutMs: 3_000 }).catch(() => undefined))?.stdout, shimIn(env))
  return panel ? { ws, panel } : { ws }
}

// A Terminal.app tab, by tty (skills/master/scripts/terminal.mjs; its exit codes are read by TERMINAL_OUTCOME).
// The wait is longer than terminal.mjs's own worst case (four osascript and ps calls, 35 s): cut short after the text was typed, the answer would
// be copied as not sent and could reach the worker twice.
const inTerminal = async ($: EngineInterface, args: string[]) =>
  (await runNode($, [`${$.plugin.root}/skills/master/scripts/terminal.mjs`, ...args], 45_000))?.exitCode

// How a send ended: sent (typed and Enter pressed), typed (in the box, Enter failed), or not delivered:
// draft (the box holds other text, or is not Claude Code's), control (a character Terminal would press as a
// key), unreached (no worker found there).
// A background worker adds busy (not idle: the answer is held until it is), open (the owner has its session open in a
// terminal: held until it is closed), forked (Claude Code started a copy of the session instead of waking it: the copy
// is stopped when found by its words or its transcript, a suspect left running is named in the wake event; with every
// copy stopped the wake is tried once more by itself, and this is what is left when that one fails too; not retried)
// and unconfirmed (the session is up again but its transcript does not show the answer: not retried).
type Outcome = 'sent' | 'typed' | 'draft' | 'control' | 'unreached' | 'busy' | 'open' | 'forked' | 'unconfirmed'
const TERMINAL_OUTCOME: Record<number, Outcome> = { 0: 'sent', 3: 'draft', 4: 'typed', 5: 'control' }
// Why a send was not delivered, for every caller's toast.
function whyNot(o: Outcome, worker: string, at: Where | undefined): string {
  if (o === 'busy') return `${worker} กำลังทำงานอยู่`
  if (o === 'open') return `${worker} เปิดอยู่ใน terminal`
  if (o === 'forked') return 'Claude Code เปิดสำเนาของ session แทนการปลุก จึงไม่ส่งอีก (ลองปลุกซ้ำได้ไม่เกินครั้งเดียว ดูว่าลองหรือไม่ และ session ที่หยุดและที่ปล่อยไว้ ใน wake ของ pane-events)'
  if (o === 'unconfirmed') return `session ของ ${worker} กลับมาแล้วแต่ไม่พบคำตอบใน transcript จึงไม่ส่งซ้ำ`
  if (at?.bg) return `ปลุก session ของ ${worker} ไม่สำเร็จ`
  if (o === 'control') return 'ข้อความมีอักขระควบคุม เช่น Tab หรือขึ้นบรรทัดใหม่ ซึ่ง Terminal ส่งเป็นปุ่มกด'
  if (o === 'draft') return at?.tty ? 'มีข้อความค้าง หรือ tab นั้นไม่ได้อยู่ที่ช่องพิมพ์ของ Claude Code' : 'มีข้อความค้างในช่องพิมพ์?'
  return `หา session ของ ${worker} ไม่เจอ (ทั้งใน cmux และ Terminal)`
}

// One delivery target per backend, cmux or a Terminal tab. send types and presses Enter, only into a box with no
// draft; paste (cmux only: `do script` always sends) types without Enter. fit: what the backend can type; a Terminal
// tab takes one line, so lines are joined with ` ⏎ ` and a Tab becomes a space (owner 2026-11-04).
type Target = {
  fit: (text: string) => string
  send: (text: string) => Promise<Outcome>
  paste?: (text: string) => Promise<boolean>
  enter: () => Promise<boolean>
  // Enter only while the prompt box holds `text` and nothing else (lib/box.mjs): never a second submit.
  enterIf: (text: string) => Promise<boolean>
  focus: () => Promise<boolean>
}
function targetAt($: EngineInterface, at: Where | undefined): Target | undefined {
  if (at?.bg) return bgTarget($, at.bg, at.cwd, at.job)
  if (at?.tty) {
    const tty = at.tty
    return {
      fit: text => text.trim().split(/\r\n?|[\n\u0085\u2028\u2029]/).map(l => l.replace(/\t/g, ' ').trim()).filter(Boolean).join(' ⏎ '),
      send: async text => TERMINAL_OUTCOME[(await inTerminal($, ['send', tty, text])) ?? -1] ?? 'unreached',
      enter: async () => (await inTerminal($, ['enter', tty])) === 0,
      enterIf: async text => (await inTerminal($, ['enter', tty, text])) === 0,
      focus: async () => (await inTerminal($, ['focus', tty])) === 0,
    }
  }
  if (!at?.ws) return undefined
  const { ws, panel } = at
  // cmux is on PATH: the master itself runs in cmux.
  const cmux = async (args: string[], timeoutMs = 3_000) => (await $.process.run(['cmux', ...args], { timeoutMs }).catch(() => undefined))?.exitCode === 0
  const to = panel ? ['--workspace', ws, '--surface', panel] : undefined
  return {
    fit: text => text.trim(),
    send: async text => (!to ? 'unreached' : !(await cmux(['send', ...to, '--paste', '--', text])) ? 'draft' : (await cmux(['send-key', ...to, 'Enter'])) ? 'sent' : 'typed'),
    paste: to ? text => cmux(['send', ...to, '--paste', '--', text]) : undefined,
    enter: async () => Boolean(to) && cmux(['send-key', ...to!, 'Enter']),
    enterIf: async text => {
      if (!to) return false
      const screen = await $.process.run(['cmux', 'read-screen', ...to], { timeoutMs: 3_000 }).catch(() => undefined)
      return screen?.exitCode === 0 && boxHolds(screen.stdout, text) && cmux(['send-key', ...to, 'Enter'])
    },
    focus: async () => {
      if (!(await cmux(['select-workspace', '--workspace', ws]))) return false
      if (panel) await cmux(['focus-panel', '--panel', panel, '--workspace', ws])
      return true
    },
  }
}

// A background worker: send is stop-then-wake (lib/wake.ts), with claude found on PATH, never cmux's shim (its
// --session-id and --settings make every wake fork a copy, spike). One wake per session at a time: a second press
// meanwhile is held as busy. No prompt box, so nothing is pasted or Entered. focus opens `claude attach <job>` in a
// new cmux workspace, else a Terminal window, for the owner to watch; a stopped worker has nothing to attach to.
const waking = new Set<string>()
// Why an answer is kept (queued), in the toast at the press and on its question alike.
const keptWhy = (worker: string, s: Pick<Sent, 'held' | 'open' | 'bg'>) =>
  s.open ? `${worker} เปิดอยู่ใน terminal จะส่งให้เองเมื่อปิด` : s.held ?`${worker} กำลังทำงานอยู่ จะส่งให้เองเมื่อว่าง` : s.bg ? 'ยังปลุก session ไม่สำเร็จ จะลองส่งให้อีกเอง' : `หา session ไม่เจอ จะส่งให้เองเมื่อ ${worker} กลับมา`
// A background worker whose wake failed (unreached) is tried again after 1, 2, 4 … good listings, at most 32 (about
// 2.5 minutes): worker -> the listing it may be tried at, and the misses so far. A sent wake clears it.
const wakeBackoff = new Map<string, { at: number; misses: number }>()
function bgTarget($: EngineInterface, session: string, cwd: string | undefined, job: string | undefined): Target {
  const run = (argv: string[], timeoutMs: number) => $.process.run(argv, { timeoutMs }).catch(() => undefined)
  return {
    fit: text => text.trim(),
    send: async text => {
      if (waking.has(session)) return 'busy'
      const claude = await findTool($, 'claude')
      if (!claude) return 'unreached'
      waking.add(session)
      try {
        const pause = (ms: number) => new Promise<void>(resolve => {
          const t: Timer = $.clock.every(ms, () => (t.cancel(), resolve()))
        })
        // When the wake's own words are missing: sent only if its transcript shows the answer since the wake, and a
        // background session new since the wake is a copy only if its own transcript (in its own folder) does.
        const D = await masterData($)
        const reg = D ? await readWorkers($, D) : []
        const hasAnswer = async (id: string | undefined, dir: string | undefined, since: number) => {
          const path = transcriptFile(D, id, dir)
          const tail = path ? await run(['/usr/bin/tail', '-c', String(TAIL_BYTES), path], 5_000) : undefined
          // A wake is a user message: a cross-session message of the same words never confirms it.
          return tail?.exitCode === 0 && delivered(tail.stdout, { text, at: since }, false) !== undefined
        }
        const r = await stopAndWake(run, claude, session, text, {
          pause,
          now: () => $.clock.now(),
          landed: since => hasAnswer(session, cwd, since),
          copied: (a, since) => hasAnswer(a.sessionId, a.cwd, since),
          others: new Set([...waking, ...(typeof reg === 'string' ? [] : reg.flatMap(w => (w.session && w.session !== session ? [w.session] : [])))]),
        })
        await note($, 'wake', { session, outcome: r.outcome, detail: r.detail })
        return r.outcome
      } finally {
        waking.delete(session)
      }
    },
    enter: async () => false,
    enterIf: async () => false,
    focus: async () => {
      const claude = await findTool($, 'claude')
      if (!claude || !job) return false
      const line = `${quote(claude)} attach ${quote(job)}`
      const dir = absDir(cwd) ?? '/'
      const r = await run(['cmux', 'new-workspace', '--cwd', dir, '--command', line, '--focus', 'true'], 5_000)
      if (r?.exitCode === 0) return true
      // A Terminal window only when cmux answered and refused (as reopen does): one cut off by its timeout may still
      // open the workspace, and a second window would attach twice.
      return r !== undefined && (await inTerminal($, ['open', dir, line])) === 0
    },
  }
}

async function focusWorker($: EngineInterface, worker: string): Promise<boolean> {
  return (await targetAt($, await locateWorker($, worker))?.focus()) ?? false
}

// Every toast is logged too: it is what the owner was told.
function toast($: EngineInterface, text: string) {
  void note($, 'toast', { text }).catch(() => undefined)
  return $.ui.toast(text)
}

const pastedIn = (o: Outcome) => o === 'sent' || o === 'typed'
const methodOf = (at: Where | undefined) => (at?.bg ? 'background' : at?.tty ? 'terminal' : at?.panel ? 'cmux' : at?.ws ? 'cmux-no-surface' : 'none')

const keyOf = (q: Question) => `${q.worker}\n${q.text}`
const workerOf = (key: string) => key.slice(0, key.indexOf('\n')) // the worker of a keyOf key

// Answers to questions gone are dropped, and so are picks. An answered question whose thread wrote its
// questions again (waiting_at) after the answer landed in the transcript is asked again: the same words
// written anew are a new ask (owner 2026-11-04). One a worker rewrites before it reads a queued answer is
// asked again too; an answer stored by an older pane (no landed time) never is. True when one went.
function pruneAnswers(questions: Question[]): boolean {
  const live = new Map(questions.map(q => [keyOf(q), q]))
  let gone = false
  for (const [k, s] of answered) {
    const q = live.get(k)
    if (q && !(s.seen && s.landed !== undefined && (q.askedAt ?? 0) > s.landed)) continue
    if (q) firstSight(q).at = qStamp(q) // asked again after its answer landed: a new question, so it comes in below
    forget(ANSWERS, k)
    gone = true
  }
  for (const k of drafts.keys()) if (!live.has(k)) {
    drafts.delete(k)
    gone = true
  }
  return gone
}

async function keepAnswers($: EngineInterface) {
  await Promise.all(([[ANSWERED_KEY, answered], [DRAFTS_KEY, drafts], [MERGES_KEY, merges], [REPLIES_KEY, replies], [DISMISSED_KEY, dismissed], [DONE_SINCE_KEY, doneSince]] as const)
    .map(([key, m]) => $.store.set(key, [...m]).catch(() => undefined)))
}

// ทิ้ง / ปิด: the pane stops showing the item until its source changes. Nothing is sent anywhere.
async function dismiss($: EngineInterface, ids: [string, number][], kind: string, said?: string) {
  for (const [k, at] of ids) {
    dismissed.set(k, at)
    await note($, 'item.dismissed', { item: kind, id: k, stamp: at })
  }
  await keepAnswers($)
  $.ui.invalidate('ui.render')
  if (said) toast($, said)
}

// ทิ้ง on a question (and its twins). The other questions of its set whose picks were held for this one are sent now:
// with this one hidden, nothing else would send them.
async function dropQuestion($: EngineInterface, q: Question, twins: Question[], kind: string, live: boolean, asked: Question[], surface: RenderSurface) {
  const gone = [q, ...twins]
  await dismiss($, gone.map(x => [qId(x), qStamp(x)]), kind,
    live ? `onscope: ซ่อนคำถามแล้ว ${q.worker} ยังรอคำตอบข้อนี้อยู่ (บอกให้เลิกใช้ ไม่ทำ, เอากลับมากด คืนที่ทิ้งไว้)` : 'onscope: ซ่อนคำถามแล้ว จะกลับมาเมื่อ thread ถามใหม่')
  for (const g of new Map(gone.map(x => [x.set, x])).values()) {
    const rest = unsentOf(g, asked).filter(x => !gone.includes(x))
    // A partial send: the dropped one is hidden here only, and the worker still waits for it.
    if (rest.length && rest.every(x => drafts.has(keyOf(x)))) await answerOne($, rest[0]!, '', surface, asked, true)
  }
}

async function undismissAll($: EngineInterface) {
  await note($, 'item.restored', { ids: [...dismissed.keys()] })
  dismissed.clear()
  await keepAnswers($)
  $.ui.invalidate('ui.render')
}

// Entries whose source is gone: a question no longer asked, a request no longer queued, a worker's warning
// that ended or whose worker left. Only from a full read. True when one went.
// An entry whose source has written again (a newer stamp: the item shows again) goes too, so คืนที่ทิ้งไว้ counts
// only what it hides. `warned`: each live warning's id -> its stamp.
function pruneDismissed(questions: Question[], workers: Worker[], stems: Set<string> | undefined, warned: Map<string, number>): boolean {
  const live = new Map([...questions.map(q => [qId(q), qStamp(q)] as const), ...warned])
  let gone = false
  for (const [id, at] of [...dismissed]) {
    const kind = id.slice(0, id.indexOf('\n'))
    const rest = id.slice(kind.length + 1)
    const keep = kind === 'req' ? !stems || stems.has(rest) : kind === 'reply' ? replies.has(rest) && (replies.get(rest)!.at <= at) : live.has(id) && live.get(id)! <= at && (kind === 'q' || workers.some(w => w.name === rest))
    if (!keep) gone = dismissed.delete(id) || gone
  }
  return gone
}

async function unpick($: EngineInterface, key: string) {
  drafts.delete(key)
  await keepAnswers($)
  $.ui.invalidate('ui.render')
}

async function loadAnswers($: EngineInterface) {
  if (answersLoaded) return
  answersLoaded = true
  const pairs = async (key: string) => { const raw = await $.store.get(key).catch(() => undefined); return Array.isArray(raw) ? raw.filter((p): p is [string, unknown] => Array.isArray(p) && typeof p[0] === 'string') : [] }
  for (const [k, v] of await pairs(ANSWERED_KEY)) if (!answered.has(k) && v && typeof (v as Sent).text === 'string') answered.set(k, v as Sent)
  for (const [k, v] of await pairs(DRAFTS_KEY)) if (!drafts.has(k) && typeof v === 'string') drafts.set(k, v)
  for (const [k, v] of await pairs(MERGES_KEY)) if (!merges.has(k) && typeof v === 'boolean') merges.set(k, v)
  for (const [k, v] of await pairs(REPLIES_KEY)) if (!replies.has(k) && v && typeof (v as Sent).text === 'string') replies.set(k, v as Sent)
  for (const [k, v] of await pairs(DISMISSED_KEY)) if (!dismissed.has(k) && typeof v === 'number') dismissed.set(k, v)
  for (const [k, v] of await pairs(DONE_SINCE_KEY)) if (!doneSince.has(k) && typeof v === 'number') doneSince.set(k, v)
}

// One haiku call per new set of open questions from two or more workers; the reply names pairs by
// number. Runs in the background; the pane redraws when it lands. Nothing is joined without the owner.
function suggestMerges($: EngineInterface, qs: Question[]) {
  const sig = qs.map(keyOf).join('\n\n')
  if (hints?.sig === sig || new Set(qs.map(q => q.worker)).size < 2) return
  hints = { sig, pairs: [] }
  const list = qs.map((q, i) => `${i}. [${q.worker}] ${q.text} [${q.options.join(' | ')}]`).join('\n')
  const prompt = `Questions waiting for the same person, each from a worker:\n${list}\n\nWhich pairs from DIFFERENT workers ask for the same decision, so one answer settles both? Reply with JSON only, an array of [i, j] pairs, i < j, or [] when none.`
  void $.model.complete({ model: 'haiku', prompt, maxTokens: 200, timeoutMs: 20_000 }).then(r => {
    if (!r.isAnswered || hints?.sig !== sig) return
    const found = JSON.parse(/\[[\s\S]*\]/.exec(r.text)?.[0] ?? '[]') as unknown
    if (!Array.isArray(found)) return
    hints.pairs = found.filter((p): p is [number, number] => Array.isArray(p) && qs[p[0]] !== undefined && qs[p[1]] !== undefined && qs[p[0]].worker !== qs[p[1]].worker)
      .map(([i, j]) => `${keyOf(qs[i])}\n\n${keyOf(qs[j])}`)
    $.ui.invalidate('ui.render')
  }).catch(() => undefined)
}

async function decideMerge($: EngineInterface, pair: string, join: boolean) {
  merges.set(pair, join)
  await keepAnswers($)
  $.ui.invalidate('ui.render')
}

// `asked`: every question still waiting in the pane. A worker with one gets its answer at once; one with
// several gets a pick held here until each has one, then all of them in one line.
// `twins`: the same question, word for word with the same choices, from other workers (one decision
// several repos wait on): shown once, and the pick goes to each of them.
async function answerIn($: EngineInterface, q: Question, option: string, surface: RenderSurface, asked: Question[], twins: Question[] = []) {
  await note($, 'answer.pressed', { worker: q.worker, question: q.text, option, twins: twins.map(x => x.worker) })
  // A twin whose own answer was already sent (not yet seen) is not answered twice.
  for (const x of [q, ...twins.filter(t => !answered.has(keyOf(t)))]) await answerOne($, x, x.text === q.text ? option : `${aboutOf(q)} → ${option}`, surface, asked)
}

// A question's item id in the pane, by its slot (firstSight): Button keys must be unique per question.
const itemId = (q: Question) => {
  const { slot } = firstSight(q)
  return slot ? `${q.worker}-${slot}` : q.worker
}
// The pane's focus ring, as ui.focus last moved it (the owner's Tab, arrows or click, or focusNext).
let focusAt: string | undefined

// After an answer lands (sent or held for its set), the focus goes to the next question still open: the same
// worker's set first (the ones after it, then before it), then the oldest of the rest
// (owner 2026-11-05). It lands on the first choice, or on อื่นๆ (which sends nothing) for an approval or a question
// with no choices, so a habitual Enter never approves or answers ไม่ทำ. `shown`: the questions drawn, oldest first. A pane not holding the keys refuses, and the move
// is no part of the answer, so neither a refusal nor a failure toasts: both are logged (focus.next) with the key.
// Called at the press, it keeps where the focus was then and returns the step to run once the answer is done:
// when the owner moved the focus meanwhile (a send can take seconds), it stays where the owner put it.
const focusNext = ($: EngineInterface, q: Question, shown: Question[]) => {
  const ring = focusAt
  return () => moveFocus($, q, shown, ring)
}
async function moveFocus($: EngineInterface, q: Question, shown: Question[], ring: string | undefined) {
  const pending = (x: Question) => !answered.has(keyOf(x)) && !drafts.has(keyOf(x))
  const mine = shown.filter(x => sameSet(x, q))
  // Landed: sent, or held while others of its set are open. A set whose send failed keeps its picks held: stay.
  if (!answered.has(keyOf(q)) && !(drafts.has(keyOf(q)) && mine.some(pending))) return
  if (focusAt !== undefined && focusAt !== ring) return note($, 'focus.next', { worker: q.worker, skipped: 'owner moved', ring: focusAt })
  const at = mine.indexOf(q)
  const next = [...mine.slice(at + 1), ...mine.slice(0, at), ...shown.filter(x => !sameSet(x, q))].find(x => WORKER_NAME.test(x.worker) && pending(x))
  if (!next) return
  const key = next.approval || !next.options.length ? `ans-${itemId(next)}-other` : `ans-${itemId(next)}-0`
  const r: { deny?: unknown } | undefined = await $.ui.focus({ requestId: PANE, key }).catch((err: unknown) => ({ deny: err instanceof Error ? err.message : String(err) }))
  await note($, 'focus.next', { worker: next.worker, key, ...(r?.deny ? { deny: r.deny } : {}) })
}

async function answerOne($: EngineInterface, q: Question, option: string, surface: RenderSurface, asked: Question[], partial = false) {
  const unsent = unsentOf(q, asked)
  if (!partial && unsent.length > 1) drafts.set(keyOf(q), option)
  const picked = unsent.filter(x => drafts.has(keyOf(x)))
  const left = unsent.length - picked.length
  if (!partial && unsent.length > 1 && left) {
    await note($, 'answer.held', { worker: q.worker, question: q.text, picked: picked.length, of: unsent.length })
    await keepAnswers($)
    $.ui.invalidate('ui.render')
    toast($, `onscope: เลือกแล้ว ${picked.length}/${unsent.length} ข้อ ส่งให้ ${q.worker} ทีเดียวเมื่อตอบครบ`)
    return
  }
  const batch = unsent.length > 1 || partial ? picked : [q]
  if (!batch.length) return
  // ส่งเท่าที่ตอบ: the owner chose to send part of a set; the message says so, and that the rest is still open.
  // Pressed with every one picked (the worker took the rest out), it is the whole set.
  if (picked.length === unsent.length) partial = false
  const answerOf = (x: Question) => (x === q && option ? option : drafts.get(keyOf(x)) ?? option)
  // Several answers name their questions, so the worker knows which is which. ไม่ทำ and เก็บไว้ทีหลัง
  // always name it: the worker must know what to drop or park.
  const one = (x: Question, o: string) => (batch.length > 1 || partial || x.count > 1 || o === NOPE || o === LATER || o === CHOICES ? `${aboutOf(x)} → ${o}` : o).replace(/[\r\n]+/g, ' ')
  const lines = batch.map((x, i) => `${i + 1}. ${one(x, answerOf(x))}`).join(' ;; ')
  const said = partial ? `${PARTIAL} (${batch.length}/${unsent.length}) คุณเลือกส่งเท่าที่ตอบ ข้อที่เหลือยังเปิดอยู่: ${lines}` : batch.length > 1 ? `คำตอบทุกข้อ (${batch.length}): ${lines}` : one(batch[0]!, answerOf(batch[0]!))
  const keys = batch.map(keyOf)
  const approval = batch.some(x => Boolean(x.approval))
  // An answer is the owner's own message in the worker's own session: Claude Code labels a message sent across
  // sessions as a peer's, and workers refused or second-guessed those (2026-11-02). So it is typed into the
  // worker's prompt box and Enter pressed there, in the background: the owner stays in the master (owner
  // decisions 2026-11-02: the press is the owner's answer, approvals too). A box holding a draft is never typed
  // over; then nothing is sent and the choice is copied.
  const { where: at, found, agent, doubt } = await findWorker($, q.worker)
  const target = targetAt($, at)
  const { outcome, text, peer, peerFailed } = await sendAnswer($, q.worker, keys, said, at, target, agent, {}, undefined, approval)
  if (at && pastedIn(outcome)) {
    for (const k of keys) drafts.delete(k)
    await keepAnswers($)
    $.ui.invalidate('ui.render')
    toast($, peer ? `onscope: ${q.worker} กำลังทำงานอยู่ ส่งคำตอบเป็นข้อความถึงมันแล้ว (อ่านได้ระหว่างงาน): ${text}` : outcome === 'sent' ? `onscope: ตอบ ${q.worker} แล้ว: ${text}` : `onscope: ใส่คำตอบในช่องพิมพ์ของ ${q.worker} แล้ว แต่กด Enter ไม่ได้ กด ส่งซ้ำ`)
    return
  }
  // No session found, or a background worker busy (or its wake failed and can be tried again): the answer is kept,
  // not lost, and sent by the poll when the worker shows up again or is idle. A background worker is never stopped
  // mid-turn, nor while a background job runs (lib/wake.ts). A loose thread's question is keyed by its session's
  // name only while that runs: it is not kept.
  const open = outcome === 'open'
  const held = outcome === 'busy' || open
  if ((held || (outcome === 'unreached' && (!found || at?.bg))) && !q.loose) {
    const now = await $.clock.now()
    // from: where the transcript ended when it was kept, so the dedupe reads on from there however long it waits.
    const from = await transcriptSize($, q.worker, agent)
    for (const k of keys) {
      answered.set(k, { text: said, at: now, seen: false, queued: true, approval, ...(from !== undefined ? { from } : {}), ...(held ? { held } : {}), ...(open ? { open } : {}), ...(at?.bg ? { bg: at.bg } : {}) })
      drafts.delete(k)
    }
    if (peerFailed) wakeBackoff.set(q.worker, { at: goodPolls + 1, misses: 1 })
    await note($, 'answer.queued', { worker: q.worker, text: said, ...(held ? { held } : {}), ...(open ? { open } : {}), approval })
    await keepAnswers($)
    $.ui.invalidate('ui.render')
    toast($, peerFailed
      ? `onscope: ส่งคำตอบเป็นข้อความถึง ${q.worker} ไม่สำเร็จ เก็บไว้แล้ว จะลองส่งอีกเอง หรือส่งเมื่อมันว่าง`
      : held || at?.bg
      ? `onscope: เก็บคำตอบไว้แล้ว ${keptWhy(q.worker, { held, open, bg: at?.bg })}`
      : `onscope: ยังหา session ของ ${q.worker} ไม่เจอ${doubt ? ' (มี session อื่นอยู่ในชื่อหรือโฟลเดอร์ของมัน แต่ไม่แน่ใจว่าเป็นตัวเดียวกัน จึงไม่ส่งให้)' : ''} เก็บคำตอบไว้แล้ว จะส่งให้เองเมื่อ ${q.worker} กลับมา`)
    return
  }
  const copied = await $.ui.copy({ text, surface })
  const why = whyNot(outcome, q.worker, at)
  toast($, `onscope: ${outcome === 'unreached' ? why : `ใส่คำตอบในช่องพิมพ์ของ worker ไม่ได้ (${why})`}${copied.isCopied ? ' คัดลอกคำตอบแล้ว วางแล้วกด Enter ที่ worker' : ` พิมพ์เองที่ worker: ${text}`}`)
}

// Types an answer into the worker found at `at` and presses Enter; once it is in the box it is recorded under each of
// `keys`, to be looked for in the transcript. A press and a queued answer's later send both go through here.
// still: for a kept answer, whether a key is still kept (not dropped with ทิ้ง meanwhile): read right before the send,
// which sends nothing when none is ('dropped'), and again after it, so a dropped key is never written back.
// A background worker that is busy gets an answer with no approval in it at once by a cross-session message (peerSend),
// which reaches a busy session in order (spike 1g): the brief takes the master's message as the owner's instruction.
// An approval waits for stop-then-wake: only a user-role message carries one, and a peer's never does.
async function sendAnswer($: EngineInterface, worker: string, keys: string[], said: string, at: Where | undefined, target: Target | undefined, agent: Agent | undefined, logged: Record<string, unknown> = {}, still?: (k: string) => boolean, approval = true) {
  const text = target ? target.fit(said) : said
  const now = await $.clock.now() // before the paste: the worker's entry for it is stamped after
  let from = target && !at?.bg ? await transcriptSize($, worker, agent) : undefined
  if (still && !keys.some(still)) {
    await note($, 'delivery', { what: 'answer', ...logged, worker, method: methodOf(at), outcome: 'dropped', text })
    return { outcome: 'dropped' as const, text }
  }
  let outcome: Outcome = target ? await target.send(text) : 'unreached'
  await note($, 'delivery', { what: 'answer', ...logged, worker, method: methodOf(at), outcome, text })
  let peer = false
  let peerFailed = false
  // Not while this pane stops and wakes that session itself (waking): the message would reach a process being stopped.
  if (outcome === 'busy' && at?.bg && !approval && !waking.has(at.bg) && (!still || keys.some(still))) {
    from = await transcriptSize($, worker, agent)
    const r = await peerSend($, at.bg, text)
    await note($, 'delivery', { what: 'answer', ...logged, worker, method: 'peer', outcome: r.isDelivered ? 'sent' : 'unreached', text, ...(r.reason ? { reason: r.reason } : {}) })
    if (r.isDelivered) {
      outcome = 'sent'
      peer = true
    } else peerFailed = true
  }
  const done = await $.clock.now()
  // A peer message is queued at the worker, not yet read: looked for in its transcript (no automatic Enter: no box).
  const state: Partial<Sent> = peer ? { peer } : at?.bg ? { seen: true, landed: done } : outcome === 'sent' ? {} : { seen: false }
  if (at && pastedIn(outcome)) for (const k of still ? keys.filter(still) : keys) answered.set(k, { text, at: now, from, ...at, ...state, approval })
  return { outcome, text, peer, peerFailed }
}

// The answer as a cross-session message to a background session, from the pane (the master's own session).
type PeerSent = { isDelivered: boolean; reason?: string }
async function peerSend($: EngineInterface, session: string, text: string): Promise<PeerSent> {
  return $.session.send({ to: { sessionId: session }, text }).catch((err: unknown) => ({ isDelivered: false, reason: err instanceof Error ? err.message : String(err) }))
}

// Did the answer reach the worker? Its transcript holds it, since the send, as a message typed in or
// queued while the worker was busy (a queued one is written at once as an enqueue), as the whole message
// stamped since `at` (read before the paste). A tool result that
// quotes it (the worker reading its thread, whose choices hold the same words) does not count.
// The time of the entry that holds it, or undefined. peers: false leaves cross-session messages out (an approval is
// never carried by one, so another session's message of the same words must not count as it).
function delivered(tail: string | null | undefined, s: Pick<Sent, 'text' | 'at'>, peers = true): number | undefined {
  if (!tail) return undefined
  const raw = JSON.stringify(s.text.trim()).slice(1, -1) // as the transcript's JSON writes it
  for (const line of tail.split('\n')) {
    if (!line.includes(raw)) continue
    let e: { type?: string; operation?: string; timestamp?: string; content?: unknown; message?: { content?: unknown }; origin?: { body?: unknown } }
    try {
      e = JSON.parse(line)
    } catch {
      continue
    }
    const stamped = Date.parse(e.timestamp ?? '')
    if (!(stamped >= s.at)) continue
    const c = e.type === 'queue-operation' && e.operation === 'enqueue' ? e.content : e.type === 'user' ? e.message?.content : undefined
    const whole = typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : ''
    // A cross-session message (peerSend) is the origin's body, or the text inside its envelope (preamble and trailer
    // around it, tests/fixtures/real/peer-message.ts).
    const peer = peerBody(e.origin, whole)
    if (peer !== undefined && !peers) continue
    const text = peer ?? whole
    // A long paste is kept wrapped: `<pasted_content id="…">\n…\n</pasted_content id="…">` (a queued one is not).
    const unwrapped = text.trim().replace(/^<pasted_content id="[^"]*">\n?([\s\S]*?)\n?<\/pasted_content id="[^"]*">$/, '$1')
    if (unwrapped.trim() === s.text.trim()) return stamped // the whole message: a bare `push` is not `ไม่ push`
  }
  return undefined
}

// An answer not yet seen in its worker's transcript is looked for STUCK_MS after the send, by the poll too (a closed
// pane still brings its question back), each miss doubling the wait up to LOOK_MAX_MS, one read per worker a pass.
// At AUTO_MS it gets one Enter by itself (owner 2026-11-04), only while the worker's box holds that text and nothing
// else (lib/box.mjs): a sent or queued one has left the box, so it is never a second submit. True when one changed.
const LOOK_MAX_MS = 60_000
const AUTO_MS = 2_000
const lookGap = (misses: number) => Math.min(LOOK_MAX_MS, STUCK_MS * 2 ** misses)
// One pass at a time: the poll and a draw both call it, and two passes would each press the automatic Enter.
let looking: Promise<boolean> | undefined
const lookForAnswers = ($: EngineInterface): Promise<boolean> => (looking ??= lookNow($).finally(() => (looking = undefined)))
async function lookNow($: EngineInterface): Promise<boolean> {
  const now = await $.clock.now()
  let changed = false
  // What is due: the early look (none yet, from AUTO_MS on, however late a slow send finished) or a regular
  // one. Each worker's tail is read once, all at the same time.
  const due = [ANSWERS, REPLIES].flatMap(t => [...t.sent].flatMap(([k, s]) => {
    const last = t.looks.get(k)
    const early = !s.auto && !s.peer && !last && now - s.at >= AUTO_MS // a peer message has no box to press Enter in
    const regular = now - (last?.at ?? s.at) >= (last ? lookGap(last.misses) : STUCK_MS)
    // A dropped @worker reply is not looked for any more (it stays in the store for คืนที่ทิ้งไว้).
    const gaveUp = t === REPLIES && dropped(`reply\n${k}`, s.at)
    return !s.seen && !s.queued && !gaveUp && (early || regular) ? [{ t, k, s, last, early, worker: workerOf(k) }] : []
  }))
  const workers = [...new Set(due.map(d => d.worker))]
  const tails = new Map(workers.map((w, i) => [w, i]))
  // From the earliest send due for that worker; any send without an offset (stored by an older pane) reads the tail.
  const fromOf = (w: string) => {
    const froms = due.filter(d => d.worker === w).map(d => d.s.from)
    return froms.every(f => f !== undefined) ? Math.min(...(froms as number[])) : undefined
  }
  const read = await Promise.all(workers.map(w => transcriptTail($, w, fromOf(w))))
  const pressed = new Set<string>() // a combined answer is one message under several keys: one Enter for it
  for (const { t, k, s, last, early, worker } of due) {
    const tail = read[tails.get(worker)!]
    const landed = delivered(tail, s, s.approval !== true) // an approval only as a user message
    const seen = landed !== undefined
    await note($, 'transcript.check', { what: t === ANSWERS ? 'answer' : 'reply', worker, text: s.text, found: seen, transcript: tail === null ? 'no running session' : tail === undefined ? 'unreadable' : 'read', early, misses: seen ? 0 : (last?.misses ?? 0) + (early ? 0 : 1) })
    // The early look never shows the question again, and its Enter is not waited for: a Terminal tab can take
    // 35 s, which would hold the poll.
    const box = `${s.tty ?? s.panel}\n${s.text}`
    if (early && !seen && !pressed.has(box)) {
      pressed.add(box)
      void targetAt($, s)?.enterIf(s.text).then(ok => note($, 'delivery', { what: 'auto-enter', worker, method: methodOf(s), outcome: ok ? 'pressed' : 'not pressed' }), () => undefined)
    }
    if (!early) t.looks.set(k, { at: now, misses: seen ? 0 : (last?.misses ?? 0) + 1 })
    if (!early && seen === s.seen) continue
    // Written over what is there now: a send or ส่งซ้ำ during the read changed it, and that wins.
    const cur = t.sent.get(k)
    if (cur?.at !== s.at || cur.text !== s.text) continue
    t.sent.set(k, { ...cur, ...(early ? { auto: true } : {}), ...(seen ? { seen, landed } : early ? {} : { seen }) })
    changed = true
  }
  for (const [k, r] of replies) if (r.seen) forget(REPLIES, k)
  if (changed) {
    await keepAnswers($)
    $.ui.invalidate('ui.render')
  }
  return changed
}

// A queued answer goes out once its worker is found: by the poll after each good agents listing that shows it
// (the same id, or the worker resumed under a new one), or by ส่งซ้ำ. One send per worker at a time, and an answer
// dropped (ทิ้ง) or answered anew meanwhile is not sent. True when one went out.
const delivering = new Set<string>()
let lastSurface: RenderSurface = 'terminal' // where the pane was last drawn: a copy from the poll goes there
const queuedTried = new Map<string, number>() // worker -> the good poll its queued answers were last tried at
const dedupeAt = new Map<string, number>() // worker -> its transcript's size when last read for kept answers, none found
async function deliverQueued($: EngineInterface, worker: string, trigger: 'poll' | 'resend'): Promise<boolean> {
  if (delivering.has(worker)) return false
  delivering.add(worker)
  try {
    queuedTried.set(worker, goodPolls)
    const waiting = () => [...answered].filter(([k, s]) => s.queued && workerOf(k) === worker)
    if (!waiting().length) return false
    const { where: at, found, agent } = await findWorker($, worker)
    const target = targetAt($, at)
    // Dedupe: an answer already in the worker's transcript since it was kept (it reached the worker another way, or a
    // send whose result was lost) is marked delivered and not sent again. Read again only once the transcript grew.
    const size = await transcriptSize($, worker, agent)
    const froms = waiting().map(([, s]) => s.from)
    const from = froms.every(f => f !== undefined) ? Math.min(...(froms as number[])) : undefined
    const tail = size !== undefined && dedupeAt.get(worker) === size ? undefined : await transcriptTail($, worker, from, agent)
    let sent = 0
    let landedHere = false
    let waits: { why: string; since: number } | undefined
    for (const text of new Set(waiting().map(([, s]) => s.text))) {
      const keys = waiting().filter(([, s]) => s.text === text).map(([k]) => k)
      if (!keys.length) continue
      const since = Math.min(...keys.map(k => answered.get(k)!.at))
      const approval = keys.some(k => keptApproval(answered.get(k)))
      const landed = delivered(tail, { text, at: since }, !approval)
      if (landed !== undefined) {
        for (const k of keys) answered.set(k, { ...answered.get(k)!, queued: undefined, held: undefined, open: undefined, seen: true, landed })
        await note($, 'delivery', { what: 'answer', queued: true, trigger, worker, method: methodOf(at), outcome: 'already there', text })
        landedHere = true
        continue
      }
      const { outcome, peerFailed } = await sendAnswer($, worker, keys, text, at, target, agent, { queued: true, trigger }, k => answered.get(k)?.queued === true && answered.get(k)!.text === text, approval)
      if (outcome === 'dropped') continue
      if ((outcome === 'busy' || outcome === 'open') && !waits) waits = { why: keptWhy(worker, { held: true, open: outcome === 'open' }), since }
      if (at && pastedIn(outcome)) (sent++, wakeBackoff.delete(worker))
      else if (outcome === 'busy' || outcome === 'open' || (at?.bg && outcome === 'unreached')) {
        // A background worker busy again or open in a terminal, or a wake to try again: still kept, tried at a later poll.
        for (const k of keys) {
          const s = answered.get(k)
          if (s?.queued) answered.set(k, { ...s, held: outcome !== 'unreached' || undefined, open: outcome === 'open' || undefined, ...(at?.bg ? { bg: at.bg } : {}) })
        }
        // A failed wake, or a cross-session message refused: tried again after fewer and fewer listings.
        if (outcome === 'unreached' || peerFailed) {
          const misses = (wakeBackoff.get(worker)?.misses ?? 0) + 1
          wakeBackoff.set(worker, { at: goodPolls + Math.min(32, 2 ** (misses - 1)), misses })
        }
      } else if (found || at?.bg) {
        // Found, but not typed in (tmux or another terminal, a draft in its box): as a press there does, the answer
        // is copied for the owner to paste, and it is kept no more, so the poll never retries it unseen.
        for (const k of keys) forget(ANSWERS, k)
        await keepAnswers($)
        $.ui.invalidate('ui.render')
        const copied = await $.ui.copy({ text, surface: lastSurface })
        const why = whyNot(outcome, worker, at)
        toast($, `onscope: ${outcome === 'unreached' ? why : `ใส่คำตอบที่ค้างไว้ในช่องพิมพ์ของ ${worker} ไม่ได้ (${why})`}${copied.isCopied ? ' คัดลอกคำตอบที่ค้างไว้แล้ว วางแล้วกด Enter ที่ worker' : ` พิมพ์เองที่ worker: ${text}`}`)
      }
    }
    if (size !== undefined && tail !== undefined && !landedHere) dedupeAt.set(worker, size)
    if (sent || landedHere) {
      await keepAnswers($)
      $.ui.invalidate('ui.render')
      toast($, sent ? `onscope: ส่งคำตอบที่ค้างไว้ให้ ${worker} แล้ว` : `onscope: คำตอบที่ค้างไว้ถึง ${worker} แล้ว ไม่ส่งซ้ำ`)
    } else if (trigger === 'resend' && waits) {
      // ส่งซ้ำ on a held answer (an approval to a busy worker): it says why it waits, never a silent press.
      toast($, `onscope: ยังไม่ส่ง เก็บไว้ตั้งแต่ ${clock(waits.since)} เพราะ ${waits.why}${waiting().some(([, s]) => keptApproval(s)) ? ' (คำตอบอนุมัติต้องรอ worker ว่างก่อน)' : ''}`)
    } else if (trigger === 'resend' && !found) toast($, `onscope: ยังหา session ของ ${worker} ไม่เจอ คำตอบยังเก็บไว้ จะส่งให้เองเมื่อ ${worker} กลับมา`)
    return sent > 0
  } finally {
    delivering.delete(worker)
  }
}

// ทิ้ง on a queued answer: it is not sent, and its question can be answered again.
async function dropQueued($: EngineInterface, key: string) {
  const s = answered.get(key)
  if (!s?.queued && !s?.peer) return
  const worker = workerOf(key)
  for (const [k, v] of [...answered]) if ((v.queued || v.peer) && !v.seen && v.text === s.text && workerOf(k) === worker) forget(ANSWERS, k)
  await note($, 'answer.unqueued', { worker, text: s.text, ...(s.peer ? { peer: true } : {}) })
  if (s.peer) toast($, `onscope: ตอบข้อนี้ใหม่ได้แล้ว ข้อความเดิมส่งถึง ${worker} ไปแล้วและถอนไม่ได้ ถ้าจะเปลี่ยนใจ บอกในคำตอบใหม่ว่าใช้แทนข้อเดิม`)
  await keepAnswers($)
  $.ui.invalidate('ui.render')
}

// Enter again in the worker's prompt: a hook there (cache-tax asks for a second send) can hold the first.
async function resend($: EngineInterface, key: string, worker: string, t: Track = ANSWERS) {
  const s = t.sent.get(key)
  // A cross-session message is queued at the worker already: a second one would reach it twice.
  if (s?.peer) {
    await note($, 'delivery', { what: 'resend', worker, method: 'peer', outcome: 'not sent again', text: s.text })
    toast($, `onscope: ส่งคำตอบเป็นข้อความถึง ${worker} ไปแล้วเมื่อ ${clock(s.at)} รอมันอ่าน จึงไม่ส่งซ้ำ`)
    return
  }
  // A tty is reused once its session ends: Enter goes only to the tty the worker's live session holds now.
  const still = s?.tty ? (await locateWorker($, worker))?.tty === s.tty : true
  const pressed = Boolean(s && still && (await targetAt($, s)?.enter()))
  await note($, 'delivery', { what: 'resend', worker, method: methodOf(s), outcome: !s ? 'nothing sent' : !still ? 'tty taken by another session' : pressed ? 'pressed' : 'not pressed' })
  // `at` stays the first send's time: an answer that landed late, before this press, still counts.
  if (s && pressed) for (const [k, v] of t.sent) if ((s.tty ? v.tty === s.tty : v.panel === s.panel) && v.text === s.text) {
    t.sent.set(k, { ...v, seen: undefined })
    t.looks.set(k, { at: await $.clock.now(), misses: 0 })
  }
  await keepAnswers($)
  $.ui.invalidate('ui.render')
  toast($, pressed ? `onscope: กด Enter ที่ ${worker} อีกครั้งแล้ว` : `onscope: หา session ของ ${worker} ไม่เจอ`)
}

// The question an answer names: its first 80 characters.
const aboutOf = (q: Question) => ([...q.text].length > 80 ? `${[...q.text].slice(0, 79).join('')}…` : q.text).replace(/[\r\n]+/g, ' ')

// อื่นๆ: the question goes into the worker's prompt box as `question → `, with no Enter, and cmux
// switches there, so what the owner types is tied to its question (owner 2026-11-03: with several
// questions open, a bare reply did not say which it answered). A box holding a draft refuses the paste;
// then the line is copied instead.
// The choices already picked for the other questions of its set go in first, so nothing picked is lost.
async function otherIn($: EngineInterface, q: Question, surface: RenderSurface, asked: Question[]) {
  const picked = asked.filter(x => sameSet(x, q) && x !== q && drafts.has(keyOf(x)))
  const line = [...picked.map(x => `${aboutOf(x)} → ${drafts.get(keyOf(x))}`), `${aboutOf(q)} → `].join(' ;; ')
  // A Terminal tab cannot take text without Enter (do script sends the line), so the line is copied there.
  const at = await locateWorker($, q.worker)
  // A background worker has no prompt box: the line goes into the master's own, as `@<worker> question → `, so what
  // the owner types after it is sent as a reply (forwardReply: stop-then-wake).
  if (at?.bg) {
    await answer($, `@${q.worker} ${line}`)
    await note($, 'delivery', { what: 'other', worker: q.worker, method: methodOf(at), outcome: 'master-box', text: line })
    if (picked.length) {
      for (const x of picked) drafts.delete(keyOf(x))
      await keepAnswers($)
    }
    return
  }
  const pasted = (await targetAt($, at)?.paste?.(line)) ?? false
  await note($, 'delivery', { what: 'other', worker: q.worker, method: methodOf(at), outcome: pasted ? 'pasted' : 'copied', text: line })
  if (pasted && picked.length) {
    for (const x of picked) drafts.delete(keyOf(x))
    await keepAnswers($)
  }
  if (!pasted) {
    const copied = await $.ui.copy({ text: line, surface })
    if (copied.isCopied) toast($, `onscope: ใส่คำถามในช่องพิมพ์ของ ${q.worker} ไม่ได้ คัดลอก "${line}" แล้ว วางก่อนพิมพ์คำตอบ`)
  }
  await openSession($, q.worker, surface)
}

// เปิดกลับมา: a question whose session is closed. The session is resumed in a new cmux workspace in its
// own folder (the cwd its transcript records), in bypassPermissions like the owner's sessions; once it
// runs, its question gets its buttons.
async function reopen($: EngineInterface, D: string, session: string, surface: RenderSurface) {
  // Never a second process on a session that still runs: both would write the same transcript. The claim
  // is taken before the first await, so a double press cannot pass it twice.
  await note($, 'reopen.pressed', { session, busy: reopening.has(session) })
  if (reopening.has(session)) return
  reopening.add(session)
  try {
    await reopenOnce($, D, session, surface)
  } finally {
    reopening.delete(session)
  }
}

async function reopenOnce($: EngineInterface, D: string, session: string, surface: RenderSurface) {
  const now = await $.clock.now()
  for (const [k, at] of reopened) if (now - at >= REOPEN_HOLD_MS) reopened.delete(k)
  // A session reopened in the last minute may not show in `claude agents` yet.
  if (reopened.has(session)) return void toast($, `onscope: เพิ่งสั่งเปิด session ${session.slice(0, 8)} ไป รอสักครู่ให้มันขึ้นก่อน`)
  // A list that could not be read now (an error, or the last good one kept from before) says nothing about
  // what runs: refuse rather than guess.
  const agentsNow = await readAgents($, now, true) // fresh: one cached for 5 s may predate its return
  if (agentsNow.error || agentsNow.okAt !== agentsNow.at) return void toast($, 'onscope: อ่านรายการ session ไม่ได้ เลยยังไม่เปิดซ้ำ ลองใหม่อีกครั้ง')
  const running = agentsNow.list.find(a => a.sessionId === session)
  if (running) {
    if (running.name && (await focusWorker($, running.name))) return
    return void toast($, `onscope: session ${session.slice(0, 8)} เปิดอยู่แล้ว${running.name ? ` (${running.name})` : ''} ตอบใน session นั้นได้เลย`)
  }
  // Gone for GONE_POLLS listings and no process running it, ps read again now: a button drawn earlier may be stale.
  if (!(await sessionGone($, session, true))) {
    await note($, 'reopen.refused', { session, missed: missedPolls(session), needed: GONE_POLLS })
    return void toast($, `onscope: session ${session.slice(0, 8)} อาจยังเปิดอยู่ เลยยังไม่เปิดซ้ำ`)
  }
  const cwd = await sessionCwd($, session)
  // Prompt suggestions off, as worker.mjs starts a worker: the pane types into every session it reopens. A bare
  // claude found on PATH now, written absolute, not cmux's shim (as worker.mjs starts one); none there, the owner
  // is told what to install instead.
  const claude = await findTool($, 'claude')
  if (!claude) return void toast($, `onscope: ${missingTool('claude')}`)
  const line = `${claudeNoSuggestions(claude)} --permission-mode bypassPermissions --resume ${quote(session)}`
  const r = cwd ? await $.process.run(['cmux', 'new-workspace', '--cwd', cwd, '--command', line, '--focus', 'true'], { timeoutMs: 5_000 }).catch(() => undefined) : undefined
  if (r?.exitCode === 0) {
    reopened.set(session, now)
    return void toast($, `onscope: เปิด session ${session.slice(0, 8)} กลับมาแล้วใน ${cwd}`)
  }
  // cmux takes commands only from processes it started, so a master in cmux's local-tmux is refused (as
  // worker.mjs's openTerminal finds): a new Terminal window then, said so, and the pane types into its tab.
  // Only when cmux answered and refused: a run cut off by its timeout may still open the workspace, and a
  // second process on the session would write the same transcript.
  if (cwd && r !== undefined && (await inTerminal($, ['open', cwd, line])) === 0) {
    reopened.set(session, now)
    const why = clean(r?.stderr || r?.stdout || '').trim().split('\n')[0]?.slice(0, 120)
    return void toast($, `onscope: cmux ไม่ยอมเปิด${why ? ` (${why})` : ''} จึงเปิด session ${session.slice(0, 8)} กลับมาในหน้าต่าง Terminal ใหม่ (${cwd})`)
  }
  const copied = await $.ui.copy({ text: cwd ? `cd ${quote(cwd)} && ${line}` : line, surface })
  toast($, `onscope: เปิด session กลับมาเองไม่ได้${cwd ? '' : ' (หาโฟลเดอร์ของมันไม่เจอ)'}${copied.isCopied ? ' คัดลอกคำสั่งแล้ว' : ''}`)
}

async function openSession($: EngineInterface, worker: string, surface: RenderSurface) {
  const at = await locateWorker($, worker)
  if (at?.bg) {
    if (await targetAt($, at)!.focus()) return
    return void toast($, `onscope: เปิด ${worker} ให้ดูไม่ได้ (claude attach) ${worker} อาจหยุดพักอยู่: จะตื่นเองเมื่อมีคำตอบ`)
  }
  if (await targetAt($, at)?.focus()) return
  const copied = await $.ui.copy({ text: worker, surface })
  toast($, `onscope: สลับไป ${worker} ไม่ได้ หา workspace ของ ${worker} เอง${copied.isCopied ? ' (คัดลอกชื่อแล้ว)' : ''}`)
}

// The worker's last message, from the tail of its transcript (<config>/projects/<cwd slug>/<session>.jsonl;
// the folder name is the session's cwd with every other character a dash). Only the tail is read: a
// transcript runs to many MB and $.fs.read stops at 4 MiB. A message is the text blocks of the last
// assistant entry that has text, joined with the earlier blocks of that same message.
const TAIL_BYTES = 3_000_000
// An answer is looked for from the transcript's size at the send, at most SINCE_BYTES on, with dd from the block holding
// it (a cut first line does not parse): a busy worker adds 1.2 MB in 10 minutes, past a 3 MB tail (2026-11-04).
const SINCE_BYTES = 8_000_000
const BLOCK = 65_536
// A running worker's transcript: null with no running session.
async function transcriptPath($: EngineInterface, worker: string, found?: Agent): Promise<string | null> {
  const D = await masterData($)
  const live = found ? undefined : await liveAgent($, worker)
  const agent = found ?? live?.agent
  // A background worker that is stopped still has its transcript: the registry's session in its worktree.
  const stopped = !agent && live?.entry?.kind === 'bg' ? live.entry : undefined
  return transcriptFile(D, agent?.sessionId ?? stopped?.session ?? undefined, agent?.cwd ?? stopped?.worktree)
}
function transcriptFile(D: string | null | undefined, session: string | undefined, cwd: string | undefined): string | null {
  if (!D || !session || !/^[A-Za-z0-9-]{1,100}$/.test(session) || !cwd?.startsWith('/')) return null
  return `${D.slice(0, -'/onscope'.length)}/projects/${cwd.replace(/[^A-Za-z0-9]/g, '-')}/${session}.jsonl`
}
// Its size now, to look for what is sent next from there; undefined when it cannot be read.
async function transcriptSize($: EngineInterface, worker: string, agent?: Agent): Promise<number | undefined> {
  const path = await transcriptPath($, worker, agent)
  return path ? (await $.fs.stat(path).catch(() => undefined))?.size : undefined
}
// The transcript from byte `from` on (SINCE_BYTES at most), or its last TAIL_BYTES: null with no running
// session, undefined with no transcript.
async function transcriptTail($: EngineInterface, worker: string, from?: number, agent?: Agent): Promise<string | null | undefined> {
  const path = await transcriptPath($, worker, agent)
  if (path === null) return null
  const argv = from === undefined || !Number.isInteger(from) || from < 0
    ? ['/usr/bin/tail', '-c', String(TAIL_BYTES), path]
    : ['/bin/dd', `if=${path}`, `bs=${BLOCK}`, `skip=${Math.floor(from / BLOCK)}`, `count=${Math.ceil(SINCE_BYTES / BLOCK) + 1}`]
  const r = await $.process.run(argv, { timeoutMs: 5_000 }).catch(() => undefined)
  return r?.exitCode === 0 ? r.stdout : undefined
}

async function lastMessage($: EngineInterface, worker: string): Promise<string> {
  const tail = await transcriptTail($, worker)
  if (tail === null) return 'อ่านไม่ได้: ไม่พบ session ของ worker นี้ที่ยังรันอยู่'
  if (tail === undefined) return 'อ่านไม่ได้: ไม่พบ transcript ของ worker นี้'
  let id: string | undefined
  const parts: string[] = []
  for (const line of tail.split('\n').reverse()) {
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
  const origin = (e.origin as { kind?: string } | undefined)?.kind
  if (!m || e.command || e.isMeta || (origin !== undefined && origin !== 'composer' && origin !== 'bridge')) return next(e)
  const [, worker = '', text = ''] = m
  const D = await masterData($)
  const reg = D ? await readWorkers($, D) : []
  if (typeof reg === 'string' || !reg.some(w => w.name === worker)) return next(e)
  const at = await locateWorker($, worker)
  const target = targetAt($, at)
  const body = target ? target.fit(text) : text.trim()
  const joined = body !== text.trim()
  const now = await $.clock.now() // before the paste: the worker's entry for it is stamped after
  const from = target && !at?.bg ? await transcriptSize($, worker) : undefined
  const outcome = target ? await target.send(body) : 'unreached'
  await note($, 'delivery', { what: 'reply', worker, method: methodOf(at), outcome, text: body })
  // A background worker that is busy enters the master too: the master forwards it with SendMessage, which reaches a
  // busy worker in order (spike 1g), as it does for a reply a draft refused.
  // One whose wake failed is not: the master's SendMessage cannot reach a stopped session. It is dropped from the
  // master and the engine puts it back in the box (clearSent's reason), for the owner to send again.
  if (at?.bg && !pastedIn(outcome) && outcome !== 'busy') return { drop: `onscope: ส่งให้ ${worker} ไม่ได้ (${whyNot(outcome, worker, at)}) ข้อความยังอยู่ในช่องพิมพ์ ส่งใหม่อีกครั้ง` }
  if (!pastedIn(outcome)) {
    toast($, `onscope: ส่งตรงเข้า ${worker} ไม่ได้ (${whyNot(outcome, worker, at)}) ให้ master ส่งต่อแทน`)
    return next(e)
  }
  // A woken background worker has it (seen): it is not looked for in a transcript.
  replies.set(`${worker}\n${body}`, { text: body, at: now, from, ...at, ...(at?.bg ? { seen: true } : outcome === 'sent' ? {} : { seen: false }) })
  await keepAnswers($)
  lastMessages.delete(worker)
  $.ui.invalidate('ui.render')
  clearSent($, e.text)
  const oneLine = joined ? ' (Terminal รับได้บรรทัดเดียว จึงรวมบรรทัดด้วย ⏎)' : ''
  return { drop: outcome === 'sent' ? `onscope: ส่งให้ ${worker} แล้ว${oneLine}` : `onscope: ใส่ข้อความในช่องพิมพ์ของ ${worker} แล้ว แต่กด Enter ไม่ได้ กด ส่งซ้ำ ใน master pane${oneLine}` }
}

// A dropped prompt is put back in the box by the engine (owner 2026-11-03: the @worker line sent fine but
// stayed in the master's box). Once it is back, and only while the box holds that same text, it is
// emptied; any other draft is left alone. Looked at every 100 ms for 2 s.
function clearSent($: EngineInterface, sent: string) {
  let tries = 0
  let busy = false // one look at a time: a slow read never overlaps the next tick
  let done = false
  const timer: Timer = $.clock.every(100, () => {
    if (busy || done) return
    busy = true
    void (async () => {
      tries++
      const box = await $.prompt.read().catch(() => undefined)
      const now = box?.text.trim() ?? ''
      if (box && now === sent.trim()) await $.prompt.fill({ text: '', mode: 'replace' }).catch(() => undefined)
      if (!box || now !== '' || tries >= 20) {
        done = true
        timer.cancel()
      }
      busy = false
    })()
  })
}

// ผูก session: a worker left with session null while a session of its name runs in its folder gets
// that session (worker.mjs --bind). Pressed by the owner only.
async function bindWorker($: EngineInterface, worker: string) {
  if (!WORKER_NAME.test(worker)) return
  const r = await runNode($, [`${$.plugin.root}/skills/master/scripts/worker.mjs`, '--bind', worker], 10_000)
  toast($, r?.exitCode === 0 ? `onscope: ผูก ${worker} กับ session ที่รันอยู่แล้ว` : `onscope: ผูก ${worker} ไม่สำเร็จ${r?.stderr ? `: ${clean(r.stderr).slice(0, 160)}` : ''}`)
  $.ui.invalidate('ui.render')
}

// ปิด worker: takes it out of workers.json and removes its marker (worker.mjs --end), then closes its
// cmux tab, which ends its session (owner 2026-11-03). Found before the end: the registry names it.
// Pressed by the owner only, from the ว่าง box, once the worker's thread is done.
async function endWorker($: EngineInterface, worker: string) {
  if (!WORKER_NAME.test(worker)) return
  const D = await masterData($)
  const reg = D ? await readWorkers($, D) : []
  const entry = typeof reg === 'string' ? undefined : reg.find(w => w.name === worker) // gone from it after --end
  const tree = absDir(entry?.worktree)
  const listing = await readAgents($, await $.clock.now(), true) // its state now, not up to 5 s old: --force waits on idle
  const { where: at, agent } = await findWorker($, worker)
  // A background worker is stopped first and leaves the registry only once it is: one taken out while it runs would
  // have no row and no tab to close. Not listed, or listed with its process ended, counts as stopped only in a listing
  // read just now (a failed read keeps the last good one for a minute).
  if (at?.bg) {
    const why = listing.error || listing.okAt !== listing.at ? 'อ่านรายการ session ไม่ได้' : !agent ? undefined : await stopBg($, agent, tree)
    if (why === undefined) {
      const r = await runNode($, [`${$.plugin.root}/skills/master/scripts/worker.mjs`, '--end', worker], 10_000)
      if (r?.exitCode !== 0) return toast($, `onscope: หยุด ${worker} แล้ว แต่เอาออกจากรายการไม่สำเร็จ${r?.stderr ? `: ${clean(r.stderr).slice(0, 160)}` : ''}`)
    }
    lastMessages.delete(worker)
    $.ui.invalidate('ui.render')
    await note($, 'worker.closed', { worker, where: at, closed: why === undefined, why: why ?? null })
    return toast($, why === undefined ? `onscope: ปิด ${worker} แล้ว (หยุด session และออกจากรายการ; worktree ยังอยู่)` : `onscope: ยังไม่ปิด ${worker} (${why}) ยังอยู่ในรายการ`)
  }
  const r = await runNode($, [`${$.plugin.root}/skills/master/scripts/worker.mjs`, '--end', worker], 10_000)
  lastMessages.delete(worker)
  $.ui.invalidate('ui.render')
  if (r?.exitCode !== 0) return toast($, `onscope: ปิด ${worker} ไม่สำเร็จ${r?.stderr ? `: ${clean(r.stderr).slice(0, 160)}` : ''}`)
  // Only the registry's own session: one found by name or folder may be another (the owner's own claude there).
  const why = !at?.ws || at.tty || !agent ? '' : agent.sessionId !== entry?.session ? 'session ที่เจอไม่ใช่ session ของ worker นี้ในรายการ' : await closeCmux($, at, agent, tree)
  await note($, 'worker.closed', { worker, where: at ?? null, closed: why === undefined, why: why ?? null })
  toast($, why === undefined ? `onscope: ปิด ${worker} แล้ว (ออกจากรายการและปิดแท็บ)` : `onscope: เอา ${worker} ออกจากรายการแล้ว แต่ปิดแท็บไม่ได้${why ? ` (${why})` : ''} ปิดเองที่ ${at?.tty ? 'Terminal' : 'cmux'}`)
}

// A worker's cmux tab, which ends its session: only for a worker idle in claude agents whose worktree has nothing
// uncommitted (an untracked package-lock.json aside) or unpushed. Its surface when the workspace holds others, else the
// workspace itself, since cmux will not close a workspace's last surface (2026-11-05: "Cannot close the last
// surface"), with --force, which a workspace whose claude still runs needs. Undefined when closed, else why not
// ('' when cmux refused).
async function closeCmux($: EngineInterface, at: Where, agent: Agent, tree: string | undefined): Promise<string | undefined> {
  const ws = at.ws!
  const run = async (argv: string[]) => $.process.run(argv, { timeoutMs: 5_000 }).catch(() => undefined)
  const state = stateOf(agent)
  const reason = state !== 'idle' ? `worker ยัง${stateLabel(state)}อยู่` : await unsaved(run, tree)
  if (reason) return reason
  const panels = await run(['cmux', '--json', '--id-format', 'uuids', 'list-panels', '--workspace', ws])
  let count: number | undefined
  try {
    count = panels?.exitCode === 0 ? (JSON.parse(panels.stdout) as { surfaces: { dock_scope?: unknown }[] }).surfaces.filter(x => !x.dock_scope).length : undefined
  } catch {}
  // The checks above take seconds (git, list-panels) after the first read: the session is read again right before the
  // close, and closed only while that same process is still idle (a queued answer the poll just sent makes it busy).
  const now = (await readAgents($, await $.clock.now(), true)).list.find(a => a.sessionId === agent.sessionId && a.pid === agent.pid)
  const stillState = now ? stateOf(now) : 'idle' // gone: nothing left to interrupt
  if (stillState !== 'idle') return `worker ยัง${stateLabel(stillState)}อยู่`
  if (count !== 1) {
    if (!at.panel) return 'หาแท็บของมันไม่เจอ'
    return (await run(['cmux', 'close-surface', '--surface', at.panel, '--workspace', ws]))?.exitCode === 0 ? undefined : ''
  }
  return (await run(['cmux', 'close-workspace', '--workspace', ws, ...(now ? ['--force'] : [])]))?.exitCode === 0 ? undefined : ''
}

// A background worker's session, stopped: only while idle (a fresh listing, read again right before the stop, the
// same session and pid) and its worktree holds nothing uncommitted or unpushed. Undefined when stopped, else why not.
// One still listed whose process has ended (lib/wake.ts ended: background, state blocked, no pid, no status; Claude
// Code 2.1.319, 2026-11-06) is already stopped: nothing to stop, so long as the listing read again still shows it
// ended or gone (an answer may have woken it meanwhile: a new pid). Its worktree is checked as an idle one's is.
async function stopBg($: EngineInterface, agent: Agent, tree: string | undefined): Promise<string | undefined> {
  const run = async (argv: string[]) => $.process.run(argv, { timeoutMs: 15_000 }).catch(() => undefined)
  // The same session listed as anything but background is the owner's own terminal (claude --resume): never stopped.
  const opened = 'เปิดอยู่ใน terminal ปิด terminal นั้นก่อน'
  if (agent.kind !== 'background') return opened
  const state = ended(agent) ? 'idle' : stateOf(agent)
  const reason = state !== 'idle' ? `worker ยัง${stateLabel(state)}อยู่` : await unsaved(run, tree)
  if (reason) return reason
  const now = (await readAgents($, await $.clock.now(), true)).list.find(a => a.sessionId === agent.sessionId)
  if (!now || ended(now)) return undefined
  if (now.kind !== 'background') return opened
  if (now.pid !== agent.pid || stateOf(now) !== 'idle') return `worker ยัง${stateLabel(stateOf(now))}อยู่`
  const claude = await findTool($, 'claude')
  if (!claude) return missingTool('claude')
  return (await run([claude, 'stop', now.id || agent.sessionId!.slice(0, 8)]))?.exitCode === 0 ? undefined : 'claude stop ไม่สำเร็จ'
}

// What a worktree still holds that closing its session would strand: uncommitted or unpushed work, or why that
// could not be told. Undefined when nothing.
async function unsaved(run: (argv: string[]) => Promise<{ exitCode: number; stdout: string } | undefined>, tree: string | undefined): Promise<string | undefined> {
  if (!tree) return 'ไม่รู้ว่า worktree อยู่ไหน'
  const status = await run(['git', '-C', tree, 'status', '--porcelain'])
  const unpushed = await run(['git', '-C', tree, 'log', '--oneline', 'HEAD', '--not', '--remotes'])
  if (status?.exitCode !== 0 || unpushed?.exitCode !== 0) return 'อ่าน git ของ worktree ไม่ได้'
  if (status.stdout.split('\n').some(l => l.trim() && l !== '?? package-lock.json')) return 'worktree มีงานที่ยังไม่ commit'
  if (unpushed.stdout.trim()) return 'worktree มี commit ที่ยังไม่ push'
  return undefined
}

// รายงานปัญหา (key r): one file, D/incidents/<local time>.json, with what is needed to trace a symptom: the last 200
// events, workers.json, a fresh `claude agents --json`, every thread's waiting_on_owner, what the pane drew and
// its own answer state. Written for this user only (the log holds the owner's answers); the toast names the path.
async function reportProblem($: EngineInterface, D: string, surface: RenderSurface) {
  await note($, 'report.pressed')
  await flush($, D)
  const now = await $.clock.now()
  const json = (text: unknown) => {
    try {
      return typeof text === 'string' ? (JSON.parse(text) as unknown) : null
    } catch {
      return text
    }
  }
  const [listing, threads, events, registry] = await Promise.all([
    listAgents($).catch((err: unknown) => ({ exitCode: -1, stdout: '', stderr: String(err) })),
    listThreads($).catch(() => [] as Thread[]),
    lastEvents($, D, 200),
    $.fs.read(`${D}/workers.json`).catch(() => null),
  ])
  // To the millisecond: a second press in the same second writes its own file.
  const name = `${isoLocal(now).slice(0, 19).replace(/:/g, '-')}-${String(now % 1000).padStart(3, '0')}`
  const incident = {
    version: 1,
    at: new Date(now).toISOString(),
    events,
    workers: json(registry),
    agents: listing.exitCode === 0 ? json(listing.stdout) : { error: (listing.stderr || `exit ${listing.exitCode}`).trim().slice(0, 500) },
    threads: threads.map(t => ({ id: t.id, domain: t.domain, status: t.status, session: t.session, waiting_at: t.waitingAt ? new Date(t.waitingAt).toISOString() : null, waiting_set: t.waitingSet || null, waiting_on_owner: t.waitingOnOwner })),
    drawn,
    pane: { answered: [...answered], drafts: [...drafts], replies: [...replies], dismissed: [...dismissed], stalls: [...stalls], loose: [...loose] },
  }
  const path = `${D}/incidents/${name}.json`
  await writePrivate($, path, JSON.stringify(redactAll(incident), null, 1))
  await note($, 'report.written', { path })
  await flush($, D)
  const copied = await $.ui.copy({ text: path, surface }).catch(() => ({ isCopied: false }))
  toast($, `onscope: บันทึกรายงานปัญหาแล้ว ${path}${copied.isCopied ? ' (คัดลอก path แล้ว)' : ''}`)
}

// One press per card at a time. A Deny pressed meanwhile waits and runs after the press in flight
// (its own Button's work, nothing else); any other press meanwhile is refused with a toast.
function onPress($: EngineInterface, work: () => Promise<unknown>, stem?: string, waits = false): () => void {
  return () => {
    if (stem !== undefined) {
      if (inFlight.has(stem)) {
        if (waits) queued.set(stem, work)
        toast($, waits ? 'onscope: คำสั่งก่อนหน้าของคำขอนี้ยังทำอยู่ จะปฏิเสธต่อทันทีที่เสร็จ' : 'onscope: คำสั่งก่อนหน้าของคำขอนี้ยังทำอยู่ กดอีกครั้งเมื่อเสร็จ')
        return
      }
      inFlight.add(stem)
    }
    void work()
      .catch(err => toast($, `onscope: ทำไม่สำเร็จ (${err instanceof Error ? err.message : String(err)})`))
      .finally(() => {
        const next = stem === undefined ? undefined : queued.get(stem)
        if (stem !== undefined) {
          inFlight.delete(stem)
          queued.delete(stem)
        }
        const done = stem === undefined ? undefined : decided.get(stem)
        if (next && done) toast($, `onscope: คำขอนี้${done}ก่อน จึงไม่ได้ปฏิเสธ`)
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
async function keepQuota($: EngineInterface, limits: SessionRateLimit[]) {
  const seenAt = await $.clock.now()
  quota = [...quota.filter(q => !limits.some(l => l.kind === q.kind)), ...limits.map(l => ({ ...l, seenAt }))]
  quotaLoaded = true
  await $.store.set(QUOTA_LAST_KEY, quota)
}

async function loadQuota($: EngineInterface) {
  if (quotaLoaded) return
  quotaLoaded = true
  const raw = await $.store.get(QUOTA_LAST_KEY).catch(() => undefined)
  if (!quota.length && Array.isArray(raw))
    quota = raw.filter((q): q is QuotaReading => Boolean(q) && typeof q.kind === 'string' && typeof q.percentUsed === 'number' && typeof q.seenAt === 'number')
}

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
    if (!seen(keys[0] as string)) toast($, `onscope: โควตา${label}ใช้ไป ${hit[0]}%${window ? ` (รีเซ็ต ${clock(reset)})` : ''}`)
    for (const k of keys.filter(k => !seen(k))) (window ? add.push(k) : quotaThisLoad.add(k))
  }
  if (add.length) await $.store.set(QUOTA_KEY, [...done, ...add].slice(-40))
}

async function currentTheme($: EngineInterface): Promise<Theme> {
  theme ??= (await $.store.get(THEME_KEY).catch(() => undefined)) === 'amber' ? 'amber' : 'default'
  return theme
}

const pad = (n: number) => String(n).padStart(2, '0')
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const clock = (ms: number) => (Number.isFinite(ms) ? `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}` : '?')
const age = (ms: number) => (ms < 60_000 ? `${Math.max(0, Math.floor(ms / 1000))}s` : ms < 3_600_000 ? `${Math.floor(ms / 60_000)}m` : `${Math.floor(ms / 3_600_000)}h`)
// How long ago, in Thai words, for the ล่าสุด view.
const ago = (ms: number) => (ms < 60_000 ? 'เมื่อกี้' : ms < 3_600_000 ? `${Math.floor(ms / 60_000)} นาทีก่อน` : ms < 86_400_000 ? `${Math.floor(ms / 3_600_000)} ชม.ก่อน` : `${Math.floor(ms / 86_400_000)} วันก่อน`)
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
async function stallPass($: EngineInterface, D: string, list: Worker[], threads: Thread[], threadsComplete: boolean, live: { list: Agent[]; error?: string }, stems: Set<string>, now: number, asking: Set<string>) {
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
    if (!session || !WORKER_NAME.test(w.name) || asking.has(w.name) || thread?.status === 'done' || thread?.status === 'parked' || pending.has(`${session} ${w.name}`)) {
      stalls.delete(w.name)
      continue
    }
    let last = Math.max(Date.parse(w.started ?? '') || 0, thread?.mtimeMs ?? 0)
    const began = stalls.get(w.name)
    const agent = live.list.find(a => a.sessionId === session)
    // A known waiting or finished state, or a worker missing from a listing that worked, ends an
    // episode; an unknown or empty state, or a failed listing, keeps it (no flapping).
    const state = agent ? stateOf(agent) : ''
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
    toast($, `⚠ onscope: ${w.name} ค้าง ${Math.floor((now - last) / 60_000)} นาที ไม่มีอะไรเปลี่ยน (/master)`)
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
  await loadAnswers($) // before any prune or write: a write before the load would drop what the store holds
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
  // A worker gone from workers.json loses its STATUS, so the same name registered again starts clean. The STATUS and
  // report taker reads this registry (registry).
  // A registry that cannot be read says nothing about who left, so it prunes nothing.
  if (typeof reg !== 'string') registry = reg
  if (typeof reg !== 'string') {
    const names = new Set(reg.map(w => w.name))
    for (const k of [...statuses.keys()]) if (!names.has(k)) statuses.delete(k)
    for (const k of [...seenStatus]) if (!names.has(k.slice(0, k.indexOf(' ')))) seenStatus.delete(k)
    // ปิด worker (worker.mjs --end) takes it out of workers.json, so its report goes here too.
    await pruneReports($, k => names.has(k))
    for (const k of [...openReports]) if (!names.has(k)) openReports.delete(k)
  }
  const { threads, complete: threadsComplete } = await listThreadsChecked($).catch(() => ({ threads: [] as Thread[], complete: false }))
  if (typeof reg !== 'string' && threadsComplete) {
    let turned = false
    for (const w of reg) {
      const t = threads.find(t => w.thread && t.id === w.thread)
      if (!t) continue
      if (t.status !== 'done') seenUndone.add(w.name)
      else if (seenUndone.delete(w.name)) turned = Boolean(doneSince.set(w.name, t.mtimeMs))
    }
    for (const k of [...doneSince.keys()]) if (!reg.some(w => w.name === k)) turned = doneSince.delete(k) || turned
    if (turned) await keepAnswers($)
  }
  const list = typeof reg === 'string' ? [] : reg
  const { questions: qs, hidden } = openQuestions(list, threads, live.list)
  // A failed queue listing or registry read says nothing about requests or workers: the stalls stand.
  if (listed && typeof reg !== 'string') await stallPass($, D, reg, threads, threadsComplete, live, new Set(files.filter(e => e.kind === 'file').map(e => e.name.slice(0, -5))), await $.clock.now(), new Set(qs.map(q => q.worker)))
  // Every second, not only at a draw: a question gone for one write and asked again is asked again. Only from
  // a full read (registry, threads, agents), which alone says what is gone.
  if (typeof reg !== 'string' && threadsComplete && !live.error) {
    const names = new Set(reg.map(w => w.name))
    let gone = pruneAnswers(qs)
    for (const k of replies.keys()) if (!names.has(workerOf(k))) gone = forget(REPLIES, k)
    const now = await $.clock.now()
    const warned = new Map(reg.flatMap(w => {
      const t = threads.find(t => w.thread && t.id === w.thread)
      return [
        ...(stalls.has(w.name) ? [[`stall\n${w.name}`, stalls.get(w.name)!] as [string, number]] : []),
        ...(unreportedFor(w, t, now) !== undefined ? [[`done\n${w.name}`, t?.mtimeMs ?? 0] as [string, number]] : []),
      ]
    }))
    if (pruneDismissed(qs, reg, listed ? stems : undefined, warned)) gone = true
    if (gone) await keepAnswers($)
    for (const q of qs) if (!seenQuestions.has(keyOf(q))) {
      seenQuestions.add(keyOf(q))
      await note($, 'question.seen', { worker: q.worker, session: q.session, question: q.text, options: q.options.length, approval: q.approval, bare: Boolean(q.bare), loose: q.loose ?? null, askedAt: q.askedAt ? new Date(q.askedAt).toISOString() : null })
    }
    const asked = new Set(qs.map(keyOf))
    for (const k of [...seenQuestions]) if (!asked.has(k)) {
      seenQuestions.delete(k)
      await note($, 'question.gone', { worker: workerOf(k), question: k.slice(k.indexOf('\n') + 1) })
    }
    for (const k of [...firstAsked.keys()]) if (!asked.has(k)) firstAsked.delete(k)
    // A question of a done thread left out (hiddenBy) is logged once per hiding, so a missing one leaves a trace.
    const hid = new Set<string>()
    for (const { q, why } of hidden) {
      const k = keyOf(q)
      hid.add(k)
      if (seenHidden.has(k)) continue
      seenHidden.add(k)
      await note($, 'question.hidden', { worker: q.worker, session: q.session, question: q.text, approval: q.approval, why, askedAt: q.askedAt ? new Date(q.askedAt).toISOString() : null })
    }
    for (const k of [...seenHidden]) if (!hid.has(k)) seenHidden.delete(k)
  }
  await lookForAnswers($)
  // Queued answers: tried once per good listing, only when the worker's session shows in it; a background worker's
  // when it shows idle, or not at all (stopped: the answer wakes it), or busy with an answer that is no approval (a
  // cross-session message reaches it now).
  for (const worker of new Set([...answered].filter(([, v]) => v.queued).map(([k]) => workerOf(k)))) {
    if (queuedTried.get(worker) === goodPolls || delivering.has(worker) || (wakeBackoff.get(worker)?.at ?? 0) > goodPolls) continue
    queuedTried.set(worker, goodPolls)
    const f = await liveAgent($, worker)
    const own = f?.agent?.sessionId === f?.entry?.session ? f?.agent : undefined // a background worker's own session only
    const peerable = [...answered].some(([k, v]) => v.queued && workerOf(k) === worker && !keptApproval(v))
    if (f?.entry?.kind === 'bg' ? f.entry.session && (!own || !holds(own) || (peerable && own.kind === 'background')) : f?.agent) void deliverQueued($, worker, 'poll').catch(() => undefined)
  }
  const lost = [...replies].filter(([k, r]) => r.seen === false && !dropped(`reply\n${k}`, r.at)).length
  const sentTo = new Set([...answered].filter(([, s]) => s.seen !== false).map(([k]) => workerOf(k)))
  const shownQs = qs.filter(q => !dropped(qId(q), qStamp(q)))
  const asking = list.filter(w => !sentTo.has(w.name) && shownQs.some(q => q.worker === w.name)).length
  const clock = await $.clock.now()
  const unreported = (typeof reg === 'string' ? [] : reg).filter(w => unreportedFor(w, threads.find(t => w.thread && t.id === w.thread), clock) !== undefined).length
  const open = [...stems].filter(k => !decided.has(k) && !dropped(`req\n${k}`, 0)).length
  // A worker whose thread turns done or ✅ is toasted once; the workers already done at load are not.
  if (typeof reg !== 'string' && threadsComplete) {
    for (const w of reg) {
      const t = threads.find(t => w.thread && t.id === w.thread)
      if (!t || !finished({ check: checkMark(t.check), status: t.status }) || doneToasted.has(w.name)) continue
      doneToasted.add(w.name)
      if (doneSeeded) toast($, `✅ onscope: ${w.name} เสร็จแล้ว ตรวจแล้วกด ปิด worker ในกล่องว่างของ master pane`)
    }
    doneSeeded = true
  }
  setStatus($, 'master', open + asking + lost ? `🔔 ${open + asking + lost} รอคุณ` : undefined)
  if (!seenLoaded) {
    const raw = await $.store.get(SEEN_KEY).catch(() => undefined)
    for (const k of Array.isArray(raw) ? raw : []) if (typeof k === 'string' && stems.has(k)) toastedRequests.add(k)
    seenLoaded = true
  }
  const fresh = [...stems].filter(k => !toastedRequests.has(k) && !decided.has(k))
  if (fresh.length) {
    for (const k of fresh) toastedRequests.add(k)
    toast($, `🔔 onscope: มีคำขออนุมัติใหม่ ${fresh.length} (/master)`)
    await $.store.set(SEEN_KEY, [...toastedRequests].slice(-200)).catch(() => undefined)
  }
  // Stalls count by name only: like a row's age, the minutes shown refresh at the next redraw.
  // A closed question's session turning gone (GONE_POLLS missed, its process ended) redraws too: that is when its
  // เปิดกลับมา shows. The ps behind it runs once per good listing, and only for such a session.
  const gone = await markGone($, qs)
  const sig = files.map(e => `${e.name}:${e.mtimeMs}`).sort().join('|') + `#${asking}#${lost}#${unreported}#${[...stalls.keys()].join()}#${gone}`
  const agentSig = JSON.stringify(live.list) + (live.error ?? '')
  if (sig !== shownQueue || agentSig !== shownAgents) {
    shownQueue = sig
    shownAgents = agentSig
    $.ui.invalidate('ui.render')
  }
  await flush($, D)
}

function startPolling($: EngineInterface) {
  poll ??= $.clock.every(POLL_MS, () => void tick($).catch(() => undefined))
}

const openPane = ($: EngineInterface, t: Theme, focus: boolean) =>
  $.ui.open({ id: PANE, title: TITLE, ...(focus ? { focus: true as const } : {}), backgroundColor: PALETTES[t].backdrop })

// The peer-message taker behind the session.receive hook (see there): a worker's STATUS line and its latest report.
// The sender and body come from the engine's peer origin (Claude Code 2.1.318: `name`, and `body` with the envelope
// stripped); a real e.text is "Another Claude session sent a message:\n<cross-session-message …>…" with a trailer, so
// the envelope is looked for anywhere in it only when the origin has none.
type PeerOrigin = { name?: unknown; body?: unknown; verifiedPeerPid?: unknown }
const ENVELOPE = /<cross-session-message\b[^>]*\bfrom-name="([^"]*)"[^>]*>\n?([\s\S]*?)\n?<\/cross-session-message>/
// A peer message's body: the origin's, else the text inside its envelope; undefined when it is no peer message.
const peerBody = (origin: { body?: unknown } | undefined, text: string) => (typeof origin?.body === 'string' ? origin.body : ENVELOPE.exec(text)?.[2])
let registry: Worker[] | undefined // workers.json as the last poll (or the first message) read it
async function takeStatus($: EngineInterface, e: SessionReceiveInput, next: Next<'session.receive'>) {
  if (e.origin.kind !== 'peer' && e.origin.kind !== 'peer-send-message') return next(e)
  const o = e.origin as PeerOrigin
  const wrap = ENVELOPE.exec(e.text)
  const sender = typeof o.name === 'string' && o.name ? o.name : wrap?.[1]
  const body = peerBody(o, e.text) ?? ''
  const found = /^ONSCOPE-STATUS (\{.*\})[ \t]*$/m.exec(body)
  const line = found?.[1]
  if (!sender || !WORKER_NAME.test(sender)) return next(e)
  const D = await masterData($)
  if (!D) return next(e)
  if (!registry) {
    const reg = await readWorkers($, D)
    if (typeof reg !== 'string') registry = reg
  }
  const entry = registry?.find(w => w.name === sender)
  if (!entry) return next(e)
  let s: { id?: unknown; worker?: unknown; state?: unknown; next?: unknown } | undefined
  try {
    s = line ? JSON.parse(line) : undefined
  } catch {}
  // Any other text is the worker's report or its ล่าสุด note (the รายงาน tab); the master model still gets it. A
  // failure here never keeps the message from the master.
  const rest = (found ? body.replace(found[0], '') : body).trim()
  if (rest) await keepReport($, entry, rest, o.verifiedPeerPid, readsAsReport(rest, s?.worker === sender ? s?.state : undefined)).catch(() => undefined)
  if (!found || !s || s.worker !== sender) return next(e)
  // Deduped by sender and message id; a STATUS without an id is taken every time (its body may
  // repeat an earlier one legitimately: A, B, A).
  const id = typeof s.id === 'string' && s.id ? `${sender} ${s.id}` : undefined
  if (!id || !seenStatus.has(id)) {
    if (id) seenStatus.add(id)
    if (seenStatus.size > 500) seenStatus.delete(seenStatus.values().next().value as string)
    statuses.set(sender, { state: typeof s.state === 'string' ? s.state : undefined, next: typeof s.next === 'string' ? s.next : undefined })
    $.ui.invalidate('ui.render')
  }
  if (!rest) return { consumed: 'onscope master pane: worker status' }
  return next({ ...e, text: e.text.replace(`${found[0]}\n`, '').replace(found[0], '') })
}

// A row is written only by the worker's own session: the kernel-checked pid of the connecting process
// (origin.verifiedPeerPid) must be the pid `claude agents` lists for the registry's session. A session merely named
// like the worker, or a message with no verified pid, writes nothing.
async function keepReport($: EngineInterface, w: Worker, text: string, pid: unknown, report: boolean) {
  if (typeof pid !== 'number' || !w.session) return
  const agent = (await readAgents($, await $.clock.now())).list.find(a => a.sessionId === w.session)
  if (agent?.pid !== pid) return
  await takeReport($, w.name, text, await $.clock.now(), report)
  $.ui.invalidate('ui.render')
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
    if (e.rateLimits?.length) void keepQuota($, e.rateLimits).catch(() => undefined)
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

  on('ui.focus', { requestId: PANE }, ($, e, next) => ((focusAt = e.element), next(e)))
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button } = elements
    const Svg = 'Svg' in elements ? elements.Svg : undefined // desktop, vscode and mobile draw Svg; the terminal keeps text
    const D = await masterData($).catch(() => undefined)
    if (!D) return <Text dimColor>onscope: session นี้ไม่ใช่ master จึงไม่แสดงการอนุมัติ</Text>
    startPolling($)
    const now = await $.clock.now()
    await loadQuota($)
    await loadAnswers($)
    await loadReports($)
    const snap = await snapshot($, D)
    const P = PALETTES[await currentTheme($)]
    lastSurface = e.surface
    const desktop = e.surface === 'desktop' && Svg !== undefined
    const width = e.props.bodyColumns
    const cut = (s: string, n = width - 6) => ([...s].length > n ? `${[...s].slice(0, Math.max(1, n - 1)).join('')}…` : s)
    // An answered question leaves the box (owner 2026-11-02: answered from the master, gone from it),
    // until its answer is seen not to have reached the worker. Answers to questions gone are dropped.
    // Pruned in the poll alone, from a full read: a draw's snapshot hides questions it could not read.
    await lookForAnswers($)
    const asked = snap.questions.filter(q => (answered.get(keyOf(q))?.seen === false || !answered.has(keyOf(q))) && !dropped(qId(q), qStamp(q)))
    const cards = snap.cards.filter(c => !dropped(`req\n${c.stem}`, 0))
    // Every item drawn, with its actions: for the incident file, and logged when its look changes.
    // item() opens an entry and every chip drawn until shut() records its label there, so the actions logged
    // are the buttons drawn. An item function calls item() before its first chip and returns shut(<its Box>).
    const items: Drawn[] = []
    let open: Drawn | undefined
    const item = (id: string, kind: string, text: string, why?: string) => void items.push((open = { id, kind, text, actions: [], ...(why ? { why } : {}) }))
    const shut = <T,>(drawnBox: T): T => ((open = undefined), drawnBox)
    const done = new Set(snap.questions.filter(q => !asked.some(a => a.worker === q.worker)).map(q => q.worker))
    for (const r of snap.rows) if (done.has(r.name)) r.asking = false
    const exact = (a: Question, b: Question) => a.worker !== b.worker && a.text === b.text && a.options.join('|') === b.options.join('|')
    const joined = (a: Question, b: Question) => merges.get(`${keyOf(a)}\n\n${keyOf(b)}`) === true
    const same = (a: Question, b: Question) => exact(a, b) || joined(a, b)
    const shown = asked.filter((q, i) => !asked.slice(0, i).some(p => same(p, q)))
    suggestMerges($, shown)
    const suggested = (q: Question) => (hints?.sig === shown.map(keyOf).join('\n\n') ? hints.pairs : []).filter(p => p.startsWith(`${keyOf(q)}\n\n`) && !merges.has(p))
      .map(p => ({ pair: p, other: shown.find(x => p === `${keyOf(q)}\n\n${keyOf(x)}`) })).filter(s => s.other)
    const lost = [...replies].filter(([k, r]) => r.seen === false && !dropped(`reply\n${k}`, r.at))
    const waiting = cards.length + shown.length + lost.length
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
      // An old reading says how old; one whose window has since reset says so instead of a stale share.
      const age = at <= now ? ' · รีเซ็ตแล้ว' : now - r.seenAt >= QUOTA_OLD_MS ? ` · ${ago(now - r.seenAt)}` : ''
      const reset = r.resetsAt || age ? <Text color={P.dim}>{r.resetsAt && at > now ? ` ↻${day}${clock(at)}` : ''}{age}</Text> : ''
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
    const count = (s: string) => snap.rows.filter(r => lane(r) === s).length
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
        {counter('ว่าง', count('ว่าง'), P.dim)}
        {counter('ทำงาน', count('ทำงาน'), P.ok)}
        {counter('รอคุณ', count('รอคุณ') + asked.filter(q => !snap.rows.some(r => r.name === q.worker)).length, P.accent)}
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
      open?.actions.push(text)
      const fill = tone === 'primary'
      // A quiet one reads as a link (owner 2026-11-03: dim text did not look pressable): accent, underlined.
      const button = <Button key={key} plain hotkey={hotkey} label={text} onPress={press}><Text wrap="wrap" bold={fill} underline={tone === 'quiet'} color={fill ? P.backdrop : tone === 'quiet' ? P.accent : P.text}>{text}</Text></Button>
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
      const danger = 'req' in c && Boolean(c.danger)
      item(`req-${c.stem}`, 'error' in c ? 'request-error' : done ? 'request-decided' : c.expired ? 'request-expired' : danger ? 'request-destructive' : 'request', 'error' in c ? c.error : `${c.req.worker} ${c.req.tool} ${clean(subject(c.req))}`)
      const allowKey = 'req' in c && !c.danger && !c.expired && !done ? nextKey() : undefined // อนุมัติ first, then ปฏิเสธ
      const denyKey = STEM.test(c.stem) && !done && 'req' in c && !c.danger ? nextKey() : undefined // a destructive card has no keys
      const deny = STEM.test(c.stem) && !done && (
        chip(`deny-${c.stem}`, 'ปฏิเสธ', onPress($, () => decide($, c.stem, 'deny'), c.stem, true), 'normal', denyKey)
      )
      // A card with no ปฏิเสธ (decided, or a file name that is no request id) gets ปิด: hidden until the broker clears it.
      const hide = !deny && chip(`close-req-${c.stem}`, 'ปิด', onPress($, () => dismiss($, [[`req\n${c.stem}`, 0]], 'request')), 'quiet')
      if ('error' in c) {
        return shut(
          <Box key={`card-${c.stem}`} flexDirection="column">
            <Text color={P.bad}>✕ {c.stem}: {c.error}</Text>
            {done && <Text color={P.dim}>  {done}</Text>}
            <Box flexDirection="row">{deny}{hide}</Box>
          </Box>
        )
      }
      const { req } = c
      const isArmed = armed.has(`${c.stem} ${req.nonce}`)
      const full = clean(subject(req))
      const shown = full.length > MAX_SUBJECT ? `${full.slice(0, MAX_SUBJECT)} … (ตัดไป ${full.length - MAX_SUBJECT} ตัวอักษร)` : full
      const reason = typeof req.input.description === 'string' ? req.input.description : ''
      // A destructive request gets no key (it takes two presses). A keyed อนุมัติ ignores a press within
      // CONFIRM_MS of the last decision, so a key pressed twice as one card leaves does not land on the next.
      return shut(
        <Box key={`card-${c.stem}`} flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Text bold wrap="wrap">{req.worker} <Text color={P.dim}>{req.tool}{req.tool === 'Bash' ? ' $' : ''}</Text> {shown}</Text>
            <Text color={P.dim}>{age(now - req.createdMs)} ที่แล้ว · {c.expired ? 'หมดเวลา' : `เหลือ ${left(req.expiresMs - now)}`}</Text>
          </Box>
          {reason && <Text color={P.dim}>  เหตุผล: {cut(clean(reason))}</Text>}
          <Text color={P.dim} wrap="wrap">  cwd {clean(req.cwd)}</Text>
          {c.danger && <Text color={P.bad}>  ⚠ อันตราย: {c.danger}</Text>}
          {done ? (
            <Box flexDirection="row" gap={2}><Text color={P.dim}>  {done} รอ worker</Text>{hide}</Box>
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
    // An @worker reply not found in the worker's transcript (forwardReply).
    const reply = (k: string, r: Sent, i: number) => {
      const worker = workerOf(k)
      item(`lost-${i}`, 'lost-reply', `${worker}: ${r.text}`)
      return shut(
        <Box key={`item-lost-${i}`} flexDirection="row" flexWrap="wrap" gap={2}>
          <Text color={P.warn} wrap="wrap">⚠ ข้อความ "{clean(r.text)}" ยังไม่ถึง {worker} (อาจค้างอยู่ในช่องพิมพ์)</Text>
          {chip(`lost-resend-${i}`, 'ส่งซ้ำ (Enter)', onPress($, () => resend($, k, worker, REPLIES)), 'normal', nextKey())}
          {chip(`lost-open-${i}`, 'ไปดูที่ worker', onPress($, () => openSession($, worker, e.surface)), 'quiet')}
          {chip(`close-lost-${i}`, 'ทิ้ง', onPress($, () => dismiss($, [[`reply\n${k}`, r.at]], 'lost-reply')), 'quiet')}
        </Box>
      )
    }
    const question = (q: Question) => {
      const key = keyOf(q)
      const sent = answered.get(key)?.text
      const picked = drafts.get(key)
      const id = itemId(q)
      const mine = asked.filter(x => sameSet(x, q))
      const unsent = unsentOf(q, asked)
      const held = unsent.filter(x => drafts.has(keyOf(x))).length
      const twins = asked.filter(x => same(q, x))
      const pick = (o: string) => onPress($, () => answerIn($, q, o, e.surface, asked, twins).then(focusNext($, q, shown)))
      const like = suggested(q)
      const live = WORKER_NAME.test(q.worker) && !q.loose
      const queued = answered.get(key)?.queued === true
      const peered = answered.get(key)?.peer === true
      const state = q.loose === 'closed' ? 'closed-session' : !WORKER_NAME.test(q.worker) ? 'buttonless' : queued ? 'answer-queued' : sent !== undefined ? 'answer-not-arrived' : picked !== undefined ? 'picked' : q.bare ? 'no-choices' : 'open'
      const reopenable = q.loose === 'closed' && q.gone === true && Boolean(q.session) && Boolean(D)
      // Why a reopen is offered goes with the item's draw (item.drawn, and the incident's drawn list).
      item(`q-${id}`, `question:${state}`, `${q.worker}: ${q.text}`, reopenable ? `reopen offered: session ${q.session} not in ${missedPolls(q.session!)} good claude agents --json listings in a row (${GONE_POLLS} needed), no process runs it, and no worker holds the thread` : undefined)
      const drop = chip(`close-q-${id}`, 'ทิ้ง', onPress($, () => dropQuestion($, q, twins, `question:${state}`, live, asked, e.surface)), 'quiet')
      return shut(
      <Box key={`item-q-${id}`} flexDirection="column">
        {(unsent.length > 1 || held > 0) && mine.find(x => shown.includes(x)) === q && (
          <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
            <Text color={P.accent}>{q.worker} ถาม {mine.length} ข้อ: ตอบครบแล้วส่งให้ทีเดียว (ตอบแล้ว {mine.length - unsent.length + held}/{mine.length})</Text>
            {/* ส่งเท่าที่ตอบ: a deliberate partial send of the picks held so far; the rest stays open. Also the way out for
                picks left held when the worker took the set's other questions out: then it sends them as the whole set. */}
            {held > 0 && WORKER_NAME.test(q.worker) && chip(`send-part-${id}`, held < unsent.length ? `ส่งเท่าที่ตอบ (${held})` : `ส่งคำตอบ (${held})`, onPress($, () => {
              const first = unsent.find(x => drafts.has(keyOf(x)))!
              return answerOne($, first, '', e.surface, asked, true).then(focusNext($, first, shown))
            }), 'quiet')}
          </Box>
        )}
        {q.loose && <Text color={P.dim}>{q.loose === 'live' ? 'ไม่ได้เป็น worker แล้ว ตอบใน session นี้ได้' : q.gone ? 'session ของคำถามนี้ปิดอยู่ เปิดกลับมาก่อนจึงจะตอบได้' : q.session && missedPolls(q.session) === 0 ? 'session ของคำถามนี้ยังเปิดอยู่ (ไม่ได้เป็น worker) ตอบใน session นั้นได้เลย' : 'session ของคำถามนี้ไม่ได้อยู่ในรายการ กำลังตรวจว่าปิดไปจริงไหม'}</Text>}
        {reopenable && <Box paddingLeft={2}>{chip(`reopen-${id}`, 'เปิดกลับมา', onPress($, () => reopen($, D, q.session!, e.surface)), 'normal', nextKey())}</Box>}
        <Text wrap="wrap"><Text bold>{[q.worker, ...twins.map(x => x.worker)].join(', ')}</Text> {q.approval ? <Text bold color={P.warn}>อนุมัติ</Text> : <Text color={P.accent}>?</Text>} <Text color={sent ? P.dim : P.text}>{q.text}</Text></Text>
        {sent !== undefined && WORKER_NAME.test(q.worker) && (
          <Box flexDirection="row" flexWrap="wrap" gap={2} paddingLeft={2}>
            <Text color={P.warn} wrap="wrap">⚠ คำตอบ "{sent}" ยังไม่ถึง {q.worker} {queued ? (keptWhy(q.worker, answered.get(key) ?? {})) : peered ? '(ส่งเป็นข้อความไปแล้ว รอ worker อ่าน จึงไม่ส่งซ้ำ)' : '(อาจค้างอยู่ในช่องพิมพ์)'}</Text>
            {/* One ทิ้ง per item (the question's, below): a kept answer's own discard is ยกเลิกคำตอบ, which drops the
                answer and lets the question be answered again (owner 2026-11-06: two ทิ้ง read as the same). */}
            {queued
              ? [chip(`resend-${id}`, 'ส่งซ้ำ', onPress($, () => deliverQueued($, q.worker, 'resend')), 'normal', nextKey()), chip(`unqueue-${id}`, 'ยกเลิกคำตอบ', onPress($, () => dropQueued($, key)), 'quiet')]
              : peered
                // Sent as a message, not read yet: no second send. ตอบใหม่ lets the question be answered again; the message
                // already sent cannot be taken back, so the label says so and the worker may get both.
                ? [chip(`ans-${id}-other`, 'ไปดูที่ worker', onPress($, () => openSession($, q.worker, e.surface)), 'quiet'), chip(`unqueue-${id}`, 'ตอบใหม่ (ข้อความเดิมถอนไม่ได้)', onPress($, () => dropQueued($, key)), 'quiet')]
                : [chip(`resend-${id}`, 'ส่งซ้ำ (Enter)', onPress($, () => resend($, key, q.worker)), 'normal', nextKey()), chip(`ans-${id}-other`, 'ไปดูที่ worker', onPress($, () => openSession($, q.worker, e.surface)), 'quiet')]}
          </Box>
        )}
        {sent === undefined && picked !== undefined && (
          <Box flexDirection="row" flexWrap="wrap" columnGap={2} paddingLeft={2}>
            <Text color={P.ok} wrap="wrap">✓ {picked === NOPE ? 'ไม่ทำ' : picked === LATER ? 'เก็บไว้ทีหลัง' : picked === CHOICES ? 'ขอตัวเลือก' : picked}</Text>
            {chip(`ans-${id}-change`, 'เปลี่ยน', onPress($, () => unpick($, key)), 'quiet')}
          </Box>
        )}
        {sent === undefined && picked === undefined && q.options.length > 0 && WORKER_NAME.test(q.worker) && (
          <Box flexDirection="column" alignItems="flex-start" paddingLeft={2}>
            {q.options.map((o, k) => chip(`ans-${id}-${k}`, o, pick(o), k === 0 ? 'primary' : 'normal', nextKey()))}
          </Box>
        )}
        {sent === undefined && picked === undefined && WORKER_NAME.test(q.worker) && (
          <Box flexDirection="row" flexWrap="wrap" columnGap={3} paddingLeft={3}>
            {chip(`ans-${id}-no`, 'ไม่ทำ', pick(NOPE), 'quiet')}
            {chip(`ans-${id}-later`, 'เก็บไว้ทีหลัง', pick(LATER), 'quiet')}
            {q.bare && chip(`ans-${id}-choices`, 'ขอตัวเลือก', pick(CHOICES), 'normal', nextKey())}
            {chip(`ans-${id}-other`, 'อื่นๆ (ไปพิมพ์เองที่ worker)', onPress($, () => otherIn($, q, e.surface, asked)), 'quiet')}
          </Box>
        )}
        {/* Merge hints arrive later (suggestMerges): drawn last, so they never move the question or its keys. */}
        {like.map(({ pair, other }, k) => (
          <Box key={`like-${id}-${k}`} flexDirection="row" flexWrap="wrap" columnGap={2}>
            <Text color={P.accent} wrap="wrap">≈ เรื่องเดียวกับคำถามของ {other!.worker}: "{aboutOf(other!)}"?</Text>
            {chip(`join-${id}-${k}`, 'รวมเป็นข้อเดียว', onPress($, () => decideMerge($, pair, true)), 'normal', nextKey())}
            {chip(`apart-${id}-${k}`, 'ไม่ใช่', onPress($, () => decideMerge($, pair, false)), 'quiet')}
          </Box>
        ))}
        <Box paddingLeft={3}>{drop}</Box>
      </Box>
      )
    }

    // คืนที่ทิ้งไว้: everything dropped comes back (a ทิ้ง pressed by mistake is never final).
    const restore = dismissed.size > 0 && chip('restore-dismissed', `คืนที่ทิ้งไว้ ${dismissed.size}`, onPress($, () => undismissAll($)), 'quiet')
    // Requests and questions in one list, oldest first by arrival (a request's created, a question's first sight),
    // so a new one of either comes in below the item being read (owner 2026-11-05). Drawn in this order, so the
    // number keys (nextKey) of the items above never change.
    const arrived = (c: Card) => ('req' in c ? c.req.createdMs : Number(c.stem.split('-')[0]) || 0)
    const queue = [...cards.slice(0, MAX_CARDS).map(c => ({ at: arrived(c), draw: () => card(c) })), ...shown.map(q => ({ at: askedOrder(q), draw: () => question(q) }))].sort((a, b) => a.at - b.at)
    const waitBox = waiting ? (
      <Box key="waiting" borderStyle="round" borderColor={P.hot} backgroundColor={P.hotBg} flexDirection="column" paddingX={1} gap={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold color={P.accent}>▲ รอคุณ {waiting}</Text>
          <Box flexDirection="row" gap={2}>
            {restore}
            <Text color={P.dim}>1-8 กดตอบ</Text>
          </Box>
        </Box>
        {/* A hairline between requests and questions, so each one reads on its own. */}
        {[...queue.map(x => x.draw()), ...lost.map(([k, r], i) => reply(k, r, i))].flatMap((item, i) => i === 0 ? [item] : [<Text key={`sep-${item.key}`} color={P.line}>{'─'.repeat(Math.max(8, width - 6))}</Text>, item])}
        {cards.length > MAX_CARDS && <Text key="more-cards" dimColor>อีก {cards.length - MAX_CARDS} คำขอ ขึ้นมาเมื่อคำขอด้านบนออกจากคิว</Text>}
      </Box>
    ) : (
      <Box key="waiting" borderStyle="round" borderColor={P.line} paddingX={1} flexDirection="row" justifyContent="space-between">{empty}{restore}</Box>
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
    const statusOf = (r: Row) =>
      r.unbound
        ? <Text color={P.warn}>⚠ ยังไม่ได้ผูก session ที่รันอยู่ (กด ผูก session)</Text>
        : r.pending ? <Text color={P.accent}>⚠ รออนุมัติ: {r.pending}</Text>
        : r.asking ? <Text color={P.accent}>? คำถาม {Math.max(1, snap.questions.filter(q => q.worker === r.name).length)} ข้อ รอคำตอบ</Text>
        : <Text color={P.dim}>{stateLabel(r.state)}{r.waitingFor ? ` (${r.waitingFor})` : ''} · {age(now - r.startedMs)}</Text>
    // One worker's card on the board (owner 2026-11-03): what it is, where it goes, what it does now,
    // what it waits on, and its actions right on it. Workers that wait on nothing used to sit in a
    // separate ว่าง box; their actions are on their cards now.
    // A worker's warnings, each an item with ปิด: hidden until a new stall or a new write of its done thread.
    const warnings = (r: Row) => {
      const ws: [string, string, number, string][] = []
      if (r.unreported !== undefined) ws.push(['done', `⚠ เสร็จแล้ว แต่ master ยังไม่ได้รับรายงาน (${r.unreported} นาที)`, r.threadMs, 'unreported-done'])
      if (r.stalled !== undefined) ws.push(['stall', `⚠ ค้าง ${r.stalled} นาที`, stalls.get(r.name) ?? 0, 'stalled'])
      return ws.filter(([k, , at]) => !dropped(`${k}\n${r.name}`, at)).map(([k, text, at, kind]) => {
        item(`${k}-${r.name}`, kind, `${r.name}: ${text}`)
        return shut(
          <Box key={`item-${k}-${r.name}`} flexDirection="row" flexWrap="wrap" columnGap={2}>
            <Text color={P.warn} wrap="wrap">{text}</Text>
            {chip(`close-${k}-${r.name}`, 'ปิด', onPress($, () => dismiss($, [[`${k}\n${r.name}`, at]], kind)), 'quiet')}
          </Box>
        )
      })
    }
    const workerCard = (r: Row) => {
      const [g, c] = glyphOf(r)
      const ok = WORKER_NAME.test(r.name)
      return (
        <Box key={`row-${r.name}`} flexDirection="column">
          <Text wrap="truncate-end"><Text color={c}>{g}</Text> <Text bold color={P.text}>{r.name}</Text>  <Text color={P.dim}>ขยับ {ago(now - r.lastAt)}</Text></Text>
          {r.destination ? <Text wrap="truncate-end" color={P.text}>🎯 {r.destination}</Text> : null}
          {r.next ? <Text wrap="wrap" color={P.dim}>ถัดไป: {cut(r.next, 160)}</Text> : null}
          <Text wrap="wrap">{statusOf(r)}{r.check === '⏳' ? '' : ` ${r.check}`}</Text>
          {warnings(r)}
          <Box flexDirection="row" flexWrap="wrap" columnGap={3}>
            {ok && chip(`reply-${r.name}`, 'ตอบ', onPress($, () => answer($, `@${r.name} `)), 'quiet')}
            {ok && r.unbound && chip(`bind-${r.name}`, 'ผูก session', onPress($, () => bindWorker($, r.name)), 'quiet')}
            {ok && finished(r) && chip(`end-${r.name}`, 'ปิด worker', onPress($, () => endWorker($, r.name)), 'quiet')}
            {openButton(r.name)}
          </Box>
        </Box>
      )
    }

    let body
    if (view === 'b') {
      // Columns: ว่าง first, then ทำงาน (owner 2026-11-03); questions are already in the รอคุณ box above.
      // An empty column is not drawn.
      const cols4: [string, (r: Row) => boolean][] = ['ว่าง', 'ทำงาน', 'รอคุณ', 'เสร็จ'].map(col => [col, (r: Row) => lane(r) === col])
      body = (
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          {cols4.map(([col, test]) => {
            const in_ = snap.rows.filter(test)
            if (!in_.length) return null
            return (
              <Box key={`col-${col}`} flexDirection="column" flexGrow={1} minWidth={28} borderStyle="round" borderColor={col === 'รอคุณ' ? P.accent : P.dim} paddingX={1} gap={1}>
                <Text bold color={col === 'รอคุณ' ? P.accent : undefined}>{col} {in_.length}</Text>
                {in_.map(workerCard)}
              </Box>
            )
          })}
        </Box>
      )
    } else if (view === 'm') {
      // รายงาน (owner 2026-11-05): one row per worker, its latest report only, newest first. A press on the row opens
      // the whole text; อ่านแล้ว marks it read; อ่านล่าสุด opens the last message of its transcript, as before. A worker
      // with nothing to show keeps its row, so อ่านล่าสุด stays in reach.
      const listed = [...snap.rows].sort((a, b) => (b.report?.at || 0) - (a.report?.at || 0))
      const textBox = (key: string, text: string) => (
        <Box flexDirection="column" borderStyle="single" borderColor={P.line} paddingX={1}>
          {text.split('\n').map((l, k) => <Text key={`${key}-${k}`} wrap="wrap" color={P.text}>{clean(l) || ' '}</Text>)}
        </Box>
      )
      body = (
        <Box flexDirection="column" gap={1}>
          {listed.flatMap((r, i) => {
            const rep = r.report ?? { text: '', at: NaN, read: true, sent: false }
            const note = rep.note
            const pr = prOf(rep.text)
            const last = lastMessages.get(r.name)
            const row = (
              <Box key={`report-${r.name}`} flexDirection="column">
                <Button key={`report-open-${r.name}`} plain onPress={() => { if (!openReports.delete(r.name)) openReports.add(r.name); $.ui.invalidate('ui.render') }}>
                  <Text wrap="truncate-end">{rep.read ? ' ' : <Text color={P.accent}>●</Text>} <Text bold color={P.text}>{r.name}</Text>  <Text color={P.dim}>{rep.text ? `${clock(rep.at)} · ${ago(now - rep.at)}${rep.sent ? '' : ' · จาก thread'}` : 'ยังไม่มีรายงาน'}</Text>  {clean(rep.text.split('\n')[0] ?? '')}</Text>
                </Button>
                {pr ? <Text color={P.accent} wrap="wrap">  {pr}</Text> : null}
                {note && note.at > (rep.at || 0) ? <Text color={P.dim} wrap="truncate-end">  ล่าสุด {clock(note.at)}: {clean(note.text.split('\n')[0] ?? '')}</Text> : null}
                {openReports.has(r.name) && rep.text && textBox(`report-${r.name}`, rep.text)}
                {WORKER_NAME.test(r.name) && (
                  <Box flexDirection="row" flexWrap="wrap" columnGap={3} paddingLeft={2}>
                    {!rep.read && chip(`read-${r.name}`, 'อ่านแล้ว', onPress($, async () => { await markRead($, r.name); $.ui.invalidate('ui.render') }), 'quiet')}
                    {chip(`last-${r.name}`, last === undefined ? 'อ่านล่าสุด' : 'ซ่อน', onPress($, () => toggleLast($, r.name)), 'quiet')}
                    {chip(`reply-${r.name}`, 'ตอบ', onPress($, () => answer($, `@${r.name} `)), 'quiet')}
                  </Box>
                )}
                {last !== undefined && textBox(`last-${r.name}`, last)}
              </Box>
            )
            return i === 0 ? [row] : [<Text key={`report-sep-${i}`} color={P.line}>{'─'.repeat(Math.max(8, width - 2))}</Text>, row]
          })}
        </Box>
      )
    } else {
      // ล่าสุด (owner 2026-11-03, in place of the timeline): who moved last first, how long ago, its
      // state, and what it said at the end of its last turn (the journal's last `stop` line), else Next.
      // Owner 2026-11-03: a wrapped line ran back to the left edge and the workers ran together. Now each
      // worker is a header line (name, state, how long ago on the right), then an indented block that
      // stays indented when it wraps: the first sentence of its last turn (two lines at most) and Next.
      // Workers are split by a hairline; the whole last message is in the รายงาน tab (อ่านล่าสุด).
      const recent = [...snap.rows].sort((a, b) => b.lastAt - a.lastAt)
      const room = 2 * Math.max(20, width - 6)
      body = (
        <Box flexDirection="column" gap={1}>
          {recent.flatMap((r, i) => {
            const [g, c] = glyphOf(r)
            const say = (r.lastSay.split(' ⏎ ')[0] ?? '').trim()
            const item = (
              <Box key={`recent-${r.name}`} flexDirection="column">
                <Box flexDirection="row" justifyContent="space-between">
                  <Text wrap="truncate-end"><Text color={c}>{g}</Text> <Text bold color={P.text}>{r.name}</Text>  {statusOf(r)}</Text>
                  <Text color={P.dim}>{ago(now - r.lastAt)}</Text>
                </Box>
                <Box flexDirection="column" paddingLeft={2}>
                  {warnings(r)}
                  {say ? <Text wrap="wrap" color={P.text}>{cut(say, room)}</Text> : null}
                  {r.next ? <Text wrap="wrap" color={P.dim}>ถัดไป: {cut(r.next, room)}</Text> : null}
                  {WORKER_NAME.test(r.name) && (
                    <Box flexDirection="row" flexWrap="wrap" columnGap={3}>
                      {chip(`reply-${r.name}`, 'ตอบ', onPress($, () => answer($, `@${r.name} `)), 'quiet')}
                    </Box>
                  )}
                </Box>
              </Box>
            )
            return i === 0 ? [item] : [<Text key={`recent-sep-${i}`} color={P.line}>{'─'.repeat(Math.max(8, width - 2))}</Text>, item]
          })}
        </Box>
      )
    }
    const unread = snap.rows.filter(r => r.report && !r.report.read).length
    const tab = (v: View, label: string) => (
      <Button key={`view-${v}`} plain hotkey={v} dimColor={view !== v} onPress={() => { view = v; $.ui.invalidate('ui.render') }}>{view === v ? <Text bold underline color={P.accent}>{label}</Text> : label}</Button>
    )

    drawn = items
    for (const it of items) {
      const look = `${it.kind}|${it.text}|${it.actions.join('|')}`
      if (drawnSig.get(it.id) === look) continue
      drawnSig.set(it.id, look)
      await note($, 'item.drawn', { id: it.id, item: it.kind, text: it.text, actions: it.actions, ...(it.why ? { why: it.why } : {}) })
    }
    const ids = new Set(items.map(it => it.id))
    for (const id of [...drawnSig.keys()]) if (!ids.has(id)) {
      drawnSig.delete(id)
      await note($, 'item.undrawn', { id })
    }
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
        {snap.problems.map(p => <Text key={`problem-${p}`} color={P.warn}>⚠ {p}</Text>)}
        <Box flexDirection="column">
          <Box flexDirection="row" gap={2}>
            {tab('b', 'บอร์ด')}
            {tab('l', 'ล่าสุด')}
            {tab('m', `รายงาน${unread ? ` ${unread}` : ''}`)}
            <Text color={P.dim}>Sessions {snap.rows.length}</Text>
          </Box>
          <Text color={P.line}>{'─'.repeat(Math.max(1, width))}</Text>
          {snap.rows.length ? body : <Text color={P.dim}>ยังไม่มี worker: สั่งงานใน master แล้ว worker จะขึ้นที่นี่</Text>}
        </Box>
        <Box flexGrow={1} />
        <Box flexDirection="row" gap={2}>
          <Button key="new-worker" plain hotkey="n" onPress={onPress($, () => answer($, 'เริ่ม worker ใหม่: '))}>worker ใหม่</Button>
          <Button key="help" plain hotkey="h" onPress={() => { help = !help; $.ui.invalidate('ui.render') }}>ช่วย</Button>
          <Button key="report" plain hotkey="r" onPress={onPress($, () => reportProblem($, D, e.surface))}>รายงานปัญหา</Button>
        </Box>
        {help && (
          <Box key="help-box" flexDirection="column" borderStyle="round" borderColor={P.dim} paddingX={1}>
            <Text>1-8  ตอบปุ่มในกล่องรอคุณตามลำดับ (คำขออันตรายไม่มีเลข ต้องกดอนุมัติสองครั้ง)</Text>
            <Text>b l m  สลับ บอร์ด / ล่าสุด / รายงาน (รายงานล่าสุดของแต่ละ worker) · p  รายการพักไว้</Text>
            <Text>@ชื่อ worker ข้อความ  พิมพ์ใน master แล้วส่งเข้า worker นั้นตรงๆ (ปุ่ม ตอบ ใส่ @ชื่อ ให้)</Text>
            <Text>n  ใส่ "เริ่ม worker ใหม่:" ในช่องพิมพ์ แล้วพิมพ์งานต่อ</Text>
            <Text>r  รายงานปัญหา: เก็บสิ่งที่ pane เห็นและทำล่าสุดลงไฟล์ใน incidents/ ไว้ให้ตามรอยได้</Text>
            <Text>ทิ้ง / ปิด  ซ่อนรายการนั้นจนกว่าต้นทางจะเปลี่ยน · คืนที่ทิ้งไว้  เอากลับมาทั้งหมด</Text>
            <Text>Tab  เดินไปตามปุ่ม · Esc  คืนคีย์บอร์ดให้ช่องพิมพ์</Text>
          </Box>
        )}
      </Box>
    )
  })
}
