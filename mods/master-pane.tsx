// Master pane (drafts/master-pane.md, drafts/master-design.md "Approval safety"): the workers'
// pending permission requests as cards with อนุมัติ / ปฏิเสธ, their questions, one row per worker,
// the ON SCOPE strip and the quota header (Svg rings on desktop, text on the terminal).
//
// Only a person's press decides. The one function that writes a decision, decide(), is called only
// from a Button's onPress. No tool is registered, the /master-pane command only opens the pane or sets
// the theme, and no hook or timer writes anything to the queue: tests/mods/master-pane.test.tsx
// and tests/master-pane-writers.test.mjs hold that. Fails closed: a request that cannot be read
// or parsed, or has no valid nonce, gets ปฏิเสธ only; a destructive one gets no primary button and
// its อนุมัติ takes a second press. A question's option, pressed, wakes that background worker with it as
// a user message (answerIn()); "อื่นๆ" puts `@<worker> question → ` in the master's box for the owner's own words.
//
// The mod runs in the engine, not in the master's Bash sandbox, so $.fs reads D/queue although
// the master's shell cannot (docs/formats.md, Master settings). Checked live 2026-11-01: a probe
// mod read a file in a --settings sandbox denyRead folder where Bash `cat` got "Operation not
// permitted", and $.env.get read an env value set by --settings.
//
// Labels are Thai, as master-pane.md draws them; tool and command names stay as they are.
import type { EngineInterface, Next, PromptSubmitInput, Register, RenderChildren, RenderSurface, SessionRateLimit, SessionReceiveInput, Timer } from 'claude-code'

import { desktopCwd, desktopEntry, quote } from '../scripts/lib/master.mjs'
import { isoLocal } from '../scripts/lib/time.mjs'
import { cut as cutAll, flush, lastEvents, note, redactAll, replacePrivate, writePrivate } from './lib/events'
import { answerLine, answerNudge, deliveryLine, PANE_DELIVERIES, PANE_FROM, PANE_PRESSES, paneAnswers, pressLine, readLine } from './lib/pane-delivery.mjs'
import { DECISIONS_FILE, decisionsOf, MAX_DECISIONS } from './lib/decisions'
import { isGate, isReview, MARKS } from './lib/marks.mjs'
import { absDir, configDir, dataDir, keepAt } from './lib/paths'
import { findTool, missingTool, onPath } from './lib/tools'
import { loadReports, markRead, prOf, pruneReports, readsAsReport, reportFor, takeReport } from './lib/reports'
import type { Report } from './lib/reports'
import { addToFeed, feedItems, loadFeed, nameColor, seeFeed, seeWorker } from './lib/feed'
import { judgeDenials, judgeReason } from './lib/judge-reason.mjs'
import type { JudgeDenial } from './lib/judge-reason.mjs'
import { MAX_READY, READY_FILE, readyOf } from './lib/ready'
import { clean, destructive, jobTmp, MAX_SUBJECT, parseRequest, STEM, subject } from './lib/requests'
import type { Request } from './lib/requests'
import { movedIn, ringOf } from './lib/focus'
import { idsOf, isPair, lastLive, liveAgents, othersOf, remember } from './lib/live'
import type { Moved } from './lib/live'
import { editsOf, journalTimes, latestOf, scopeOf } from './lib/scope'
import { scopeGlobs } from '../skills/master/scripts/lib/globs.mjs'
import { APPROVALS_FILE, LATE_MARGIN_MS, RELAY_MS, WAKE_FAILED } from '../skills/master/scripts/lib/approvals.mjs'
import { answersById, ANSWERS_FILE, linesOf, MISSED_FILE, openMissed, QUIET_FILE, REOFFER_MS, TAIL, wholeCall } from '../scripts/lib/missed-rows.mjs'
import type { AnswerLine, MissedLine, OpenMissed } from '../scripts/lib/missed-rows.mjs'
import type { Scope } from './lib/scope'
import { setStatus } from './lib/status'
import { closeTab, inOrca, openInOrca, switchToTab } from './lib/orca'
import { delivered, ENVELOPE, ended, holds, mayBeShell, newerAnswer, peerBody, shellOnly, shellsIn, stateOf, stopAndWake, TAIL_BYTES, transcriptFile as transcriptIn, userMessageIn, withoutMaster } from './lib/wake'
import { PS_TREE, psRows, stallLimitMs } from '../scripts/lib/wake.mjs'
import { hungStep, isHung, outputsOf, refusedLast, treeCpu } from './lib/stall.mjs'
import type { WakeOutcome } from './lib/wake'
import { missedAllowed, missedAskAgain, missedDenied, OPEN_WAKE, pressedMark } from '../scripts/lib/own-texts.mjs'
import { LIMIT_WAKE, limitStop, limitWakeAtOnce, limitWakeAtOnceOk, limitWakesNow } from './lib/limit'
import type { LimitStop } from './lib/limit'
import { checkMark, listThreads, listThreadsChecked, sessionSlug, timedWait, waitingLines } from './lib/threads'
import type { Thread } from './lib/threads'

const PANE = 'onscope-master'
const TITLE = 'onscope master'
const POLL_MS = 1_000
const DEAD_MS = 20 * 60_000 // #1139: no press, hotkey or focus move of the owner's this long while an item waits: the pane adds a hint line
const STALL_MS = 10 * 60_000// #1139: no press for this long while items wait, the pane says how to get it back
const AGENTS_TTL_MS = 5_000
const AGENTS_STALE_MS = 60_000
const REOPEN_HOLD_MS = 60_000 // a reopened session takes a few seconds to show in `claude agents`
const reopened = new Map<string, number>() // session → when its reopen started
const reopening = new Set<string>() // a reopen in flight: a second press waits for it
// เปิด session: a press while one for that worker still runs opens nothing (two presses opened two views, 2026-11-25),
// and so does one within FOCUS_HOLD_MS of an open (its attach takes a few seconds to show). Orca's tab is switched to.
const FOCUS_HOLD_MS = 10_000
const focusing = new Set<string>()
const focusedAt = new Map<string, number>()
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
const RECHECK_MS = 30_000 // the slow change signals (branch head, journal, transcript) are read at most this often per worker

type Card =
  | { stem: string; req: Request; danger?: string; expired: boolean }
  | { stem: string; error: string }
type Question = { worker: string; session: string | null; raw?: string; text: string; options: string[]; approval: boolean; review?: boolean; index: number; count: number; bare?: boolean; loose?: 'live' | 'closed'; askedAt?: number; stamped?: boolean; writtenAt?: number; gone?: boolean; set: string; thread?: string; stale?: string }
// kind "bg": started as a background session (worker.mjs, claude --bg); none: in a cmux workspace or Terminal tab.
type Worker = { name: string; kind?: string; session: string | null; repo?: string; worktree?: string; owns?: string | null; shares?: string; thread?: string; started?: string; reported?: string }
type Agent = { sessionId?: string; id?: string; name?: string; kind?: string; status?: string; state?: string; waitingFor?: string; pid?: number; cwd?: string; startedAt?: number } // spike S7's fields we read
type Status = { state?: string; next?: string }
// waitingFor: what a waiting session waits on, as `claude agents --json` says it ("permission prompt", "input needed").
type Row = { name: string; session: string | null; state: string; waitingFor?: string; threadMs: number; stalled?: number; ownWait?: string; pending: string; asking: boolean; destination: string; check: string; next: string; parked: number; parkedItems: string[]; status: string; startedMs: number; lastAt: number; lastSay: string; unbound: boolean; unreported?: number; report?: Report & { sent: boolean }; limit?: LimitStop; limitWake?: LimitWake; liveSession?: string; bg?: boolean; refused?: { at: number; tool: string } }
type View = 'b' | 'l' | 'm'
type Theme = 'default' | 'amber'

// The colours of each theme. Default: the Mix design's own (owner's pick, artifact KHENe64VkK44QC7Brme2VS):
// amber accent on a near-black warm ground, green working, purple done, warm hairlines.
// Amber (V5 in master-pane.md): one warm hue on every surface, picked with /master-pane theme amber.
const PALETTES = {
  default: { accent: '#FFB547', ok: '#9BE07A', warn: '#FFC857', bad: '#FF8A5C', dim: '#8A8A93', done: '#D9B8FF', idle: '#5A5A63', text: '#E8E6E3', line: '#3A2C17', hot: '#5A4626', track: '#2A2A31', backdrop: '#0F0D0A', hotBg: '#17120B', svg: ['#9BE07A', '#FFC857', '#FF8A5C', '#8A8A93'], names: ['#FFB547', '#9BE07A', '#7CC8FF', '#D9B8FF', '#FF8A5C', '#5FD4C4', '#F2E38B', '#FF9FC8'] },
  amber: { accent: '#FFB000', ok: '#FFB000', warn: '#FF8C00', bad: '#FF5F1F', dim: '#9C6B00', done: '#FFD27F', idle: '#7A5400', text: '#FFD27F', line: '#4A3300', hot: '#7A5400', track: '#2A1E00', backdrop: '#1A1200', hotBg: '#221800', svg: ['#FFB000', '#FF8C00', '#FF5F1F', '#7A5400'], names: ['#FFB000', '#FFD27F', '#FF8C00', '#FFC94D', '#FF5F1F', '#E6A000', '#FFE3A8', '#CC7A00'] },
} as const
const PHONE_COLUMNS = 60 // a pane body this narrow or less draws the phone layout (#966)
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
const inFlight = new Map<string, { since?: number }>() // stems whose press is still being handled -> when it began, once the clock answered (#1139: a drop says how long)
const QUEUED_DENY_MS = 15_000 // #1122: a Deny kept behind a press that has not settled this long is tried anyway
const denyBound = new WeakSet<{ since?: number }>() // presses in flight whose queued-Deny bound is armed (one each)
const boundSpent = new WeakSet<{ since?: number }>() // of those, the ones whose bound has fired: no timer is armed any more
const queued = new Map<string, () => Promise<unknown>>() // a Deny pressed while its card's press was in flight
const deciding = new Set<string>() // stems decide() is writing, marked before its first await
// `${worker}\n${question}` -> the choice sent to that worker, until its question changes. An answered question
// leaves the รอคุณ box. bg: the background worker's session, woken with the answer. seen: true
// delivered, false not yet (a peer message not yet read, a woken answer not in its transcript, or a kept one).
// landed: the time it was delivered, or the transcript time of the entry that held it.
// from: the transcript's size just before the send, where it is looked for (transcriptTail).
// queued: not delivered at the press; the answer waits here, shown as ยังไม่ถึง, and the poll sends it once the worker
// is found again or idle (deliverQueued). held: kept (queued) because that worker was busy; the poll sends it once it
// is idle. Only an approval is held so: any other answer to a busy background worker goes at once as a cross-session
// message (peer), looked for in its transcript from STUCK_MS on (owner 2026-11-06: a worker busy 17 minutes held its
// answer).
// approval: a kept answer carries an [อนุมัติ] one (only a user-role message carries an approval, so it waits for
// stop-then-wake); false when it carries none. One kept by an older pane has no flag and counts as an approval.
// others: a kept answer's question's other choices; a message naming one that reaches the worker meanwhile is a newer
// answer, and the kept one is then never sent (#420, lib/wake.ts newerAnswer). choice: the option pressed for that question (the
// sent text can hold a whole set's answers); only a press of one of the question's own options keeps either.
// said: a kept answer's words with its press time, as first tried (deliverQueued). woken: sent by a wake, looked for in
// its transcript as a message is (#596: a wake says sent before its prompt is written, and one stopped then never ran it).
type Sent = { text: string; at: number; bg?: string; woken?: boolean; seen?: boolean; landed?: number; from?: number; queued?: boolean; held?: boolean; open?: boolean; peer?: boolean; approval?: boolean; others?: string[]; choice?: string; said?: string; inbox?: string; what?: string; pressedAt?: number }
const keptApproval = (s: Sent | undefined) => s?.approval !== false
// answered key -> when its transcript was last read, and how many reads found nothing; kept out of the store,
// which it would rewrite at every read
type Looks = Map<string, { at: number; misses: number }>
const lookedAt: Looks = new Map()
const answered = new Map<string, Sent>()
// worker -> when the pane first saw it on a bare permission prompt (#781): its item takes that place in the queue, so it
// comes in below what the owner is reading, as a new question does. Its last event is older and would move the keys.
const promptSeenAt = new Map<string, number>()
const promptSeen = (worker: string) => promptSeenAt.get(worker) ?? 0
// What was sent, with when each was last looked for.
type Track = { sent: Map<string, Sent>; looks: Looks }
const ANSWERS: Track = { sent: answered, looks: lookedAt }
const forget = (t: Track, k: string) => (t.looks.delete(k), t.sent.delete(k))
// worker -> the answer texts this pane sent it (or tried to), newest last: the dedupe of a kept answer skips them, as
// they answer the worker's other questions (lib/wake.ts newerAnswer). Kept apart from answered, which forgets an
// answer once its question is gone, and in the store, so a reload keeps them; OWN_SENT_MAX per worker.
const ownSent = new Map<string, string[]>()
const OWN_SENT_MAX = 40
const sentOwn = (worker: string, text: string) => ownSent.set(worker, [...(ownSent.get(worker) ?? []).filter(t => t !== text), text].slice(-OWN_SENT_MAX))
// `${worker}\n${question}` -> the choice picked while other questions of that worker are still open:
// all go in one message once every one has its choice (owner 2026-11-03: a worker started on the first
// answer and never waited for the rest). Both maps are kept in the store, so a reload of the master
// neither asks answered questions again nor loses picks.
const drafts = new Map<string, string>()
const ANSWERED_KEY = 'masterPaneAnswered'
const DRAFTS_KEY = 'masterPaneDrafts'
const OWN_SENT_KEY = 'masterPaneOwnSent'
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
// #647: a worker unchanged past the limit that waits on something of its own (ownWait) -> what, and when it was checked.
const ownWaits = new Map<string, { label: string; checked: number }>()
const slow = new Map<string, { at: number; checked: number }>() // newest slow-signal change per worker, and when it was read
let pendingMemo: { sig: string; keys: Set<string> } | undefined // `${session} ${worker}` with a request, per queue listing
let seenLoaded = false
const quotaThisLoad = new Set<string>() // windows with no reset time: toasted once per load, never stored
let quotaChain: Promise<unknown> = Promise.resolve()
let ticking = false
const TICK_STUCK_MS = 2 * 60_000 // one tick running this long is stuck: the next runs anyway
const ALIVE_MS = 10 * 60_000 // poll.alive this often, so a reader of the log sees how long the poll ran
let tickAt = 0 // when the last tick started
let tickGen = 0
let aliveAt = -Infinity
let aliveFor: string | undefined // the session id the last poll.alive carried
const NO_ERROR = { message: '', at: -Infinity, skipped: 0 }
let lastError = NO_ERROR
let pollTroubled = false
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
let paneColumns: number | undefined // the pane body's width as last drawn, in the r incident snapshot (#966)
let phoneMore = false // the phone layout's one fold: board, latest, reports and the rest, opened by o
const phoneDetails = new Set<string>() // #618: request cards whose reason, push why and cwd the phone layout shows, opened by i
const phoneAsks = new Set<string>() // #618: [อนุมัติ] questions (itemId) whose whole text and ไม่ทำ/เก็บไว้ทีหลัง/อื่นๆ the phone shows
let showParked = false // the พักไว้ list, opened from its counter
let lastPressAt = 0 // #1139: when a press (a click or a key) last reached the pane; 0 until one does
let pollNow = 0 // the poll's clock: the draw's own `now` is as old as its last read, and the clock alone redraws nothing
let stallWaiting = false // the last draw had items waiting on the owner
let paneSeenAt = 0 // when the pane was last drawn fresh (first draw, or after x): a stall is counted from here at the earliest
const openFeed = new Set<string>() // ข้อความ rows opened in full, by `${worker}\n${at}`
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
// Question key -> its slot: the lowest free number among its worker's questions when first listed. It names the
// question's item and buttons for as long as it is asked: a set that loses a question keeps the others' keys, so the
// focus ring stays on them. Only keys: the order comes from the thread (waiting_stamps), so a reload keeps it.
// Pruned with seenQuestions, from a full read.
const slots = new Map<string, number>()
const slotOf = (q: Question) => {
  const k = keyOf(q)
  let slot = slots.get(k)
  if (slot === undefined) {
    const taken = new Set([...slots].filter(([key]) => key.startsWith(`${q.worker}\n`)).map(([, v]) => v))
    slot = 0
    while (taken.has(slot)) slot++
    slots.set(k, slot)
  }
  return slot
}
// What the last draw showed, for an incident file: one entry per item, with its actions.
type Drawn = { id: string; kind: string; text: string; actions: string[]; why?: string }
let drawn: Drawn[] = []
const drawnSig = new Map<string, string>() // item id -> its last logged look, so a redraw logs only a change

// The data dir, only in a master session: ONSCOPE_MASTER names it (master-settings.json env), the session runs in
// ONSCOPE_CWD (a master start is refused anywhere else) and no worker claim is set. Any other session draws no card
// and reads no queue. The folder matters: a background session the master's environment reached (Claude Code's
// background service started with it, #465) inherits both variables, but runs in its own worktree.
// It rests only on the env, fixed for the session, so it is worked out once per module copy and again after a
// session.start: each env read is an engine call, and a poll tick used to make 7 of them (#411).
// A desktop master (#591) has no ONSCOPE_MASTER: D/master-session.json records its session id and folder, written
// after the session started and ended by another record. So in a desktop session the record is read again once per
// poll tick, turn and /master-pane (recheckDesktop), never per call, and the answer is worked out again when its text
// changed.
let masterAt: Promise<string | undefined> | undefined
let desktopAt: Promise<boolean> | undefined
let recordSeen: string | undefined
let recordDir: string | undefined // the data dir whose record desktopHome last read, the master's or not
let recheck = false
const recheckDesktop = () => void (recheck = true)
async function masterData($: EngineInterface): Promise<string | undefined> {
  const D = await (masterAt ??= masterDataNow($).catch(err => ((masterAt = undefined), Promise.reject(err))))
  if (!recheck) return D
  recheck = false
  if (!(await isDesktop($))) return D
  if ((await recordText($, recordDir)) === recordSeen) return D
  masterAt = undefined
  return masterData($)
}
const recordText = async ($: EngineInterface, D: string | undefined) => {
  const text = D ? await $.fs.read(`${D}/master-session.json`).catch(() => undefined) : undefined
  return typeof text === 'string' ? text : undefined
}
const isDesktop = ($: EngineInterface) => (desktopAt ??= $.env.get('CLAUDE_CODE_ENTRYPOINT').then(desktopEntry, () => false))
async function desktopHome($: EngineInterface, D: string): Promise<string | undefined> {
  if (!(await isDesktop($))) return undefined
  recordDir = D
  const text = await recordText($, D)
  recordSeen = text
  let r: unknown
  try {
    r = text === undefined ? undefined : JSON.parse(text)
  } catch {
    return undefined
  }
  return absDir(desktopCwd(r, await $.session.id().catch(() => undefined)))
}
async function masterDataNow($: EngineInterface): Promise<string | undefined> {
  const D = await dataDir($)
  const master = absDir(await $.env.get('ONSCOPE_MASTER'))
  const claim = await $.env.get('ONSCOPE_CLAIM')
  if (!D || claim || (master !== D && master)) return undefined
  // ONSCOPE_CWD is the real folder (master-start.mjs compares realpath(cwd) to it); a root reached through a link
  // is resolved once. A root below it is the master after a /cd or a worktree move (the root follows both). A desktop
  // master's folder is its record's (worker.mjs writes the real folder too).
  const home = master === D ? absDir(await $.env.get('ONSCOPE_CWD')) : await desktopHome($, D)
  const root = absDir(await $.session.root())
  if (!home || !root) return undefined
  const inside = (p: string | undefined) => !!p && (p === home || p.startsWith(`${home}/`))
  if (inside(root)) return D
  return inside(absDir((await $.fs.stat(root, { resolve: true }).catch(() => undefined))?.realPath)) ? D : undefined
}

// A file the poll reads every second is read and parsed again only when the folder's listing shows its mtime or
// size changed (#411); the threads have their own such cache (lib/threads.ts), with the same trade: a rewrite of the
// same size within the file system's mtime step is seen at the next change. Without a listing entry (the listing
// failed, or it does not name the file) the file is read as before, and the cache is left for the next listed poll.
type Listed = Awaited<ReturnType<EngineInterface['fs']['list']>>[number]
const parsedAt = new Map<string, { mtimeMs: number; size: number; value: unknown }>()
const unchanged = (path: string, e: Listed | undefined) => {
  const had = e && parsedAt.get(path)
  return had && had.mtimeMs === e.mtimeMs && had.size === e.size ? had : undefined
}
const keepParsed = (path: string, e: Listed | undefined, value: unknown) => {
  if (e) parsedAt.set(path, { mtimeMs: e.mtimeMs, size: e.size, value })
}


// The queue's cards.
async function readCards($: EngineInterface, D: string, clones: Map<string, string | undefined>, now: number): Promise<Card[]> {
  const entries = await $.fs.list(`${D}/queue`).catch(() => [])
  const cards: Card[] = []
  const names = new Set(entries.map(e => e.name))
  for (const e of entries.filter(e => e.name.endsWith('.json') && !e.name.startsWith('.')).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const stem = e.name.slice(0, -5)
    if (e.kind !== 'file') {
      cards.push({ stem, error: 'คำขอไม่ใช่ไฟล์ธรรมดา' })
      continue
    }
    // A request whose mtime and size the listing shows unchanged is not read or parsed again (#411).
    const path = `${D}/queue/${e.name}`
    let req = unchanged(path, e)?.value as ReturnType<typeof parseRequest> | undefined
    if (!req) {
      const text = await $.fs.read(path).catch(() => undefined)
      if (typeof text !== 'string') {
        cards.push({ stem, error: 'อ่านไฟล์คำขอไม่ได้' })
        continue
      }
      keepParsed(path, e, (req = parseRequest(stem, text)))
    }
    if (typeof req === 'string') cards.push({ stem, error: `แสดงคำขอไม่ได้: ${req}` })
    // A request whose .decision is listed beside it is no open card, as approve.mjs queued() reads it: a decided call
    // whose broker left both files behind once it ran (#655) is no wait. A request still waiting has both only for the moment its
    // broker takes to read and remove them. One decided in this pane keeps its card, drawn decided, until it is cleared.
    else if (!decided.has(stem) && names.has(`${stem}.decision`)) continue
    else cards.push({ stem, req, danger: destructive(req, clones.get(`${req.session} ${req.worker}`), jobTmp(configDir(D), req.session)), expired: req.expiresMs <= now })
  }
  return cards
}

// #425: what the master recorded for an [อนุมัติ] question (worker.mjs --approve: the owner's answer in the master chat),
// keyed `<worker>\n<its waiting_on_owner line>` as --approve writes it. Its pane row closes at once, read-only, so the
// owner never answers one decision twice. Only the master's records: a press here already shows as this pane's own.
// unsent: --approve recorded it but could not wake the worker (a wake line after it, WAKE_FAILED): the words it
// carried, which ส่งซ้ำ sends again, never a new answer.
type ChatDecision = { decision: string; choice?: string; at: number; unsent?: string }
const NO_DECISIONS = new Map<string, ChatDecision>()
let chatDecided = NO_DECISIONS
let chatReadAt = 0 // the poll's clock when chatDecided was read, for the checks made outside a drawing
// The judge's deny lines in approvals.jsonl (docs/judge.md): shown under a waiting request as its reason. Display only.
let judged: JudgeDenial[] = []
// Both come from one read of approvals.jsonl per change (#1245).
type Approvals = { chat: Map<string, ChatDecision>; judged: JudgeDenial[] }
async function readApprovals($: EngineInterface, D: string, listed?: Listed): Promise<Approvals> {
  const path = `${D}/${APPROVALS_FILE}`
  if (!listed) return { chat: NO_DECISIONS, judged }
  const had = unchanged(path, listed)
  if (had) return had.value as Approvals
  const text = await $.fs.read(path).catch(() => undefined)
  if (text === undefined) return { chat: chatDecided, judged } // unreadable says nothing: keep what was read last
  const map = new Map<string, ChatDecision>()
  for (const line of text.split('\n')) {
    try {
      const r = JSON.parse(line) as { worker?: unknown; what?: unknown; kind?: unknown; via?: unknown; decision?: unknown; choice?: unknown; at?: unknown; of?: unknown; text?: unknown }
      const at = Date.parse(String(r.at))
      if (typeof r.worker !== 'string' || typeof r.what !== 'string') continue
      const k = `${r.worker}\n${r.what.trim()}`
      if (r.kind === 'question' && r.via === 'master' && typeof r.decision === 'string' && Number.isFinite(at))
        map.set(k, { decision: r.decision, ...(typeof r.choice === 'string' ? { choice: r.choice } : {}), at })
      // A failed wake marks the record it follows, and only that one: a newer record of the same question stands alone.
      const of = map.get(k)
      if (r.kind === WAKE_FAILED && of && typeof r.text === 'string' && Date.parse(String(r.of)) === of.at) map.set(k, { ...of, unsent: r.text })
    } catch {
      // a torn or foreign line decides nothing
    }
  }
  const out = { chat: map, judged: judgeDenials(text) }
  keepParsed(path, listed, out)
  return out
}
const judgeLine = (req: Request) => judgeReason(judged, { id: req.id, worker: req.worker, createdMs: req.createdMs, tool: req.tool, input: req.input })
// A record counts for this ask only: written after a stamped question was asked, else within the hour (RELAY_MS, as
// approve.mjs reads it: an id that is its text's hash needs it, the same words asked again later being a new ask).
// One whose wake failed counts for the hour only: after that --approved refuses it, so the question is open again.
const chatDecisionOf = (q: Question, now: number) => {
  const r = q.approval && q.raw ? chatDecided.get(`${q.worker}\n${q.raw}`) : undefined
  if (r?.unsent !== undefined && now - r.at >= RELAY_MS) return undefined
  return r && (q.stamped && q.askedAt ? r.at >= q.askedAt : now - r.at < RELAY_MS) ? r : undefined
}
// Decided in the master's chat: answered, for the set's send and the focus as for the drawing, so a pick held in the
// pane never sends that decision a second time and a set never waits on a row with no buttons.
const chatClosed = (q: Question) => chatDecisionOf(q, chatReadAt) !== undefined
// listed: workers.json's entry in this poll's listing of D, so an unchanged registry is not read again (#411).
async function readWorkers($: EngineInterface, D: string, listed?: Listed): Promise<Worker[] | string> {
  const path = `${D}/workers.json`
  const had = unchanged(path, listed)
  if (had) return had.value as Worker[] | string
  // Only a file that is not there is an empty registry: one that cannot be read is a problem, so
  // nothing is pruned on its account.
  const text = await $.fs.read(path).catch(async () => ((await $.fs.exists(path).catch(() => true)) ? null : undefined))
  if (text === undefined) return []
  if (text === null) return 'อ่าน workers.json ไม่ได้'
  const reg = parseWorkers(text)
  keepParsed(path, listed, reg)
  return reg
}
function parseWorkers(text: string): Worker[] | string {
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
// Without the master's variables too: should a listing ever start the background service, it starts clean (#465).
const listAgents = async ($: EngineInterface) => $.process.run(withoutMaster(['claude', 'agents', '--json']), { timeoutMs: 15_000 })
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
// worker.mjs or terminal.mjs as the master runs it: the shim D/bin/<name> (docs/formats.md, The shims), which runs the
// installed onscope's copy. $.plugin.root is the version this pane loaded with: after a plugin update it stays in the
// cache until the master restarts (or is gone), and a worker.mjs that is not the installed version refuses in a
// master. The plugin root's copy runs when there is no shim (a master opened before the version that wrote it, or it
// was removed) or the shim finds no installed onscope (a dev checkout: the plugin root is the only copy there is).
const NOT_INSTALLED = /^onscope: onscope is not installed in /
const runScript = async ($: EngineInterface, name: 'worker.mjs' | 'terminal.mjs', args: string[], timeoutMs: number) => {
  const D = await masterData($)
  const shim = D && `${D}/bin/${name}`
  const own = () => runNode($, [`${$.plugin.root}/skills/master/scripts/${name}`, ...args], timeoutMs)
  if (!shim || (await $.fs.stat(shim).catch(() => undefined))?.kind !== 'file') return own()
  // A shim run cut off by its timeout may have done its work (a window opened, the registry written): never run again.
  const r = await runNode($, [shim, ...args], timeoutMs)
  return r?.exitCode === 1 && NOT_INSTALLED.test(r.stderr) ? own() : r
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

// The folder a session ran in: of the cwds its transcript records, the one whose project folder holds it, else the
// last; undefined when not found. Not the first: an adopted session that entered its worktree has its transcript moved
// under the worktree's folder, so its first cwd is the checkout, where `claude --resume` finds no such conversation
// (master review 9).
// Read once per transcript and kept while its size and mtime stay (#465): a closed worker's question asks it at every
// poll, and its transcript (22 MB, measured) does not change. A grep that fails is not kept.
const cwdRead = new Map<string, { size: number; mtimeMs: number; cwd: string | undefined }>()
async function sessionCwd($: EngineInterface, session: string): Promise<string | undefined> {
  const D = await masterData($)
  const config = D ? configDir(D) : undefined
  const file = config ? await transcriptById($, config, session) : undefined
  if (!file) return undefined
  const st = await $.fs.stat(file).catch(() => undefined)
  const had = st && cwdRead.get(file)
  if (had && had.size === st.size && had.mtimeMs === st.mtimeMs) return had.cwd
  const r = await $.process.run(['grep', '-o', '"cwd":"[^"]*"', file], { timeoutMs: 3_000 }).catch(() => undefined)
  // grep exits 1 when no line matches: a transcript that names no folder, kept as such. Exit 1 with output (a
  // signal), any other code or a cut output is not kept: the next poll reads it again.
  if (!r || r.isStdoutTruncated || !(r.exitCode === 0 || (r.exitCode === 1 && !r.stdout && !r.stderr))) return undefined
  const cwds = [...r.stdout.matchAll(/"cwd":"([^"]*)"/g)].map(m => m[1]!)
  const cwd = cwds.find(c => transcriptIn(config, session, c) === file) ?? cwds.at(-1)
  if (st) keepAt(cwdRead, file, { size: st.size, mtimeMs: st.mtimeMs, cwd }, 50)
  return cwd
}

// Gone: not in GONE_POLLS good listings in a row, and no process runs it.
async function sessionGone($: EngineInterface, session: string, fresh = false): Promise<boolean> {
  return missedPolls(session) >= GONE_POLLS && !(await processLive($, session, fresh))
}
// Issue #351: a closed session's questions pile up for weeks after their step happened another way. Such a question asked
// OLD_MS ago or more, or one whose answer is already visible (q.stale), is folded into its own old group, with its age.
// Only a closed session's, gone as เปิดกลับมา reads it (markGone): a live session records decisions while it waits (brief:
// take the recommended choice and carry on) and its answer goes to it, so neither rule is read for it. Marked, never dropped: the owner's ทิ้ง still decides.
const OLD_MS = 3 * 86_400_000
const PR_TTL_MS = 10 * 60_000 // an open PR (or a failed look) is looked up again this often; a merged or closed one never
const prLooks = new Map<string, { state?: string; at: number; busy?: boolean }>() // `${session}\n${slug}\n${n}` -> its look
const decisionDays = new Map<string, { mtimeMs: number; days: string[] }>() // thread path -> its Decisions lines' dates
const dayOf = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
// The newest Decisions line dated after the day the question was asked (map.mjs dates a decision by day only, so a
// decision the same day is not taken as later), or undefined. The lines map.mjs writes itself (a take-over, a destination
// change) answer nothing.
async function decisionAfter($: EngineInterface, q: Question): Promise<string | undefined> {
  if (!q.thread || !qStamp(q)) return undefined
  let got = decisionDays.get(q.thread)
  if (!got || got.mtimeMs !== q.writtenAt) {
    const text = await $.fs.read(q.thread).catch(() => undefined)
    if (typeof text !== 'string') return undefined
    const section = /^## Decisions[ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text.replace(/\r\n?/g, '\n'))?.[1] ?? ''
    const own = /: (?:\S+ took the thread over from \S+|destination changed\. Was: .*)$/
    got = { mtimeMs: q.writtenAt ?? 0, days: [...section.matchAll(/^- (\d{4}-\d{2}-\d{2})\b.*$/gm)].filter(m => !own.test(m[0])).map(m => m[1]!) }
    decisionDays.set(q.thread, got)
  }
  const asked = dayOf(qStamp(q))
  const last = got.days.filter(d => d > asked).sort().at(-1)
  return last && `thread บันทึกการตัดสินใจไว้หลังถาม (${last})`
}
// The one PR a question names (`PR #12`, or a github.com pull link with its repo); none when it names two or more.
function prOfQuestion(text: string): { n: string; slug?: string } | undefined {
  const links = [...text.matchAll(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g)].map(m => ({ n: m[2]!, slug: m[1]! }))
  const bare = [...text.matchAll(/\bPR\s*#(\d+)\b/gi)].map(m => ({ n: m[1]! }))
  return new Set([...links, ...bare].map(x => x.n)).size === 1 ? (links[0] ?? bare[0]) : undefined
}
// The PR's state as last looked up; a missing or due look starts in the background (gh pr view, the repo from the
// link or from the session's folder's origin remote) and redraws when it lands.
function prStale($: EngineInterface, q: Question, now: number): string | undefined {
  const pr = q.session ? prOfQuestion(q.text) : undefined
  if (!pr) return undefined
  const key = `${q.session}\n${pr.slug ?? ''}\n${pr.n}`
  const look = prLooks.get(key)
  const final = look?.state === 'MERGED' || look?.state === 'CLOSED'
  if (!look?.busy && !final && (!look || now - look.at >= PR_TTL_MS)) {
    prLooks.set(key, { ...look, at: now, busy: true })
    void (async () => {
      let slug = pr.slug
      if (!slug) {
        const dir = await sessionCwd($, q.session!)
        const r = dir ? await $.process.run(['git', '-C', dir, 'remote', 'get-url', 'origin'], { timeoutMs: 3_000 }).catch(() => undefined) : undefined
        slug = r?.exitCode === 0 ? /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(r.stdout.trim())?.[1] : undefined
      }
      const r = slug ? await $.process.run(['gh', 'pr', 'view', pr.n, '-R', slug, '--json', 'state', '-q', '.state'], { timeoutMs: 15_000 }).catch(() => undefined) : undefined
      const state = r?.exitCode === 0 ? r.stdout.trim() : undefined
      prLooks.set(key, { state, at: now })
      if (state !== look?.state) $.ui.invalidate('ui.render')
    })().catch(() => prLooks.set(key, { at: now }))
  }
  return look?.state === 'MERGED' ? `PR #${pr.n} merge แล้ว` : look?.state === 'CLOSED' ? `PR #${pr.n} ปิดไปแล้ว (ไม่ได้ merge)` : undefined
}
// Marks each closed question whose answer looks already given (q.stale, with why); the marks, for the redraw signature.
async function markStale($: EngineInterface, qs: Question[], now: number): Promise<string> {
  for (const q of qs) if (closedAsk(q)) q.stale = (await decisionAfter($, q)) ?? prStale($, q, now)
  const threads = new Set(qs.map(q => q.thread)), sessions = new Set(qs.map(q => q.session))
  for (const k of decisionDays.keys()) if (!threads.has(k)) decisionDays.delete(k)
  for (const k of prLooks.keys()) if (!sessions.has(k.split('\n')[0]!)) prLooks.delete(k)
  return qs.map(q => (isOld(q, now) ? 'o' : '') + (q.stale ?? '')).join('|')
}
const closedAsk = (q: Question) => q.loose === 'closed' && !q.review && (q.gone === true || !q.session)
const isOld = (q: Question, now: number) => closedAsk(q) && (q.stale !== undefined || (qStamp(q) > 0 && now - qStamp(q) >= OLD_MS))
let showOld = false // the old group, folded until opened

// Marks each closed question whose session is gone (q.gone); the sessions marked.
async function markGone($: EngineInterface, qs: Question[]): Promise<string[]> {
  for (const q of qs) if (q.loose === 'closed' && q.session) q.gone = await sessionGone($, q.session)
  return qs.filter(q => q.gone).map(q => q.session!)
}

// A thread's waiting_on_owner line as a question: options are a trailing `[a | b | c]`. A leading
// `[อนุมัติ]` marks an approval (money, push, production, a permanent delete); the pane labels it so.
// A leading `[รีวิว]` marks a review item (brief.md): already acted on, its ตัดสินเอง recorded, so it holds no step.
// It shows apart, as รีวิวทีหลัง, and never puts its worker in รอคุณ or keeps it from a stall (owner 2026-11-16).
// The marks (lib/marks.mjs, shared with map.mjs): a gate whatever mark comes first; every leading mark is stripped,
// doubled ones too, so the text reads clean.
export function parseQuestion(line: string): { text: string; options: string[]; approval: boolean; review: boolean; bare?: boolean } {
  const approval = isGate(line)
  const review = isReview(line)
  const rest = line.replace(MARKS, '')
  const m = /^(.*?)\s*\[([^\]]*)\]\s*$/.exec(rest)
  if (!m) return { text: rest, options: [], approval, review, bare: true } // no [..] at all, not an open []
  return { text: m[1] ?? '', options: (m[2] ?? '').split('|').map(o => o.trim()).filter(Boolean).slice(0, 6), approval, review }
}

// Every open question of a waiting_on_owner line, joined by ` ;; ` (map.mjs --waiting, one per question). `stamps`:
// the thread's waitingStamps, one per line (the reader settles the waiting_at fallback); a 0 leaves base.askedAt.
// Thread text is written by a worker: no control, bidi or zero-width character reaches the pane
// or, through an option, the prompt box.
function questionsOf(line: string | null | undefined, base: Pick<Question, 'worker' | 'session' | 'loose' | 'askedAt' | 'writtenAt' | 'set' | 'thread'>, stamps: number[] = []): Question[] {
  const lines = waitingLines(line)
  // A line with no question text (`[]`, written to mean "nothing left") asks nothing.
  const qs = lines.map((l, i) => ({ ...parseQuestion(l), raw: l.trim(), at: stamps[i] })).filter(q => clean(q.text).trim())
  return qs.map((q, index) => ({ ...base, raw: q.raw, askedAt: q.at || base.askedAt, ...(q.at ? { stamped: true } : {}), text: clean(q.text), options: q.options.map(clean).filter(Boolean), approval: q.approval, review: q.review, index, count: qs.length, bare: q.bare }))
}

// The threads each worker holds: its registered one, and any other open thread its session writes that is
// not another worker's registered one (a worker given new work opens one). Its questions are the worker's,
// numbered together, so two threads asking at once never share a card id. Before, a second thread's
// question showed as closed, and its reopen press started a second process on the running session (2026-11-04).
// Its session is the registry's, the live one listed for it now (lib/live.ts liveAgents) and the last one listed
// under another id (lastLive): a worker resumed under a new id writes its threads under that one, and before, their
// questions showed nowhere (not the worker's, and never loose, its live session bearing a registered worker's name).
function heldThreads(list: Worker[], threads: Thread[], agentsList: Agent[]): Map<string, Thread[]> {
  const registered = new Set(list.map(w => w.thread).filter(Boolean))
  const found = liveAgents(list, agentsList)
  return new Map(list.map(w => {
    const ids = new Set(idsOf(w, found, lastLiveIds))
    return [w.name, threads.filter(t => (w.thread && t.id === w.thread) || (ids.has(t.session) && !registered.has(t.id)))]
  }))
}
// Why a question of a done thread is not shown, or undefined when it shows. A question left open at the done clears by
// itself (owner 2026-11-05, #44), but a worker's merge approval in its done thread once never reached the owner (PR
// #55), so: an approval always shows; another question shows when written (waiting_at) after the poll saw its thread
// turn done (doneAt: doneSince, known for a worker's registered thread only). With no known turn, only approvals show, and the review items of a thread a worker holds.
// A review item of a done thread a worker holds shows whether or not the poll saw it turn done (map.mjs lets a thread be
// done with one open, for the owner to review later): a worker that wrote two into its done thread after its session
// restarted, the turn to done unseen by any pane, showed neither (#818). A loose (`held` false) done thread's review
// items stay hidden, as no turn is known for it, so old ones never show for the polls a reload takes to find its
// session gone. `live`: false for a
// thread no worker holds whose session is gone (goneLoose: GONE_POLLS good listings in a row without it, so one failed
// or missed listing never hides them, and no process runs it), or that has no session: its review items hide whatever its status, since a worker ended with
// its thread still waiting or in-progress left them in รีวิวทีหลัง for good (#736); its gates still show.
function hiddenBy(q: Question, t: Thread, doneAt: number | undefined, live = true, held = true): string | undefined {
  if (q.review && !live) return 'review item of a thread no worker holds, its session not live'
  if (t.status !== 'done' || q.approval || (q.review && held)) return undefined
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
// A thread's questions, each in its set. An approval or a review item of a thread with sets is a set of its own (master
// review 2026-11-05, as map.mjs keeps both out of waiting_set): answered alone, neither holds another question back.
const questionsIn = (t: Thread, base: Omit<Parameters<typeof questionsOf>[1], 'set'>) =>
  questionsOf(t.waitingOnOwner, { ...base, set: setOf(base.worker, t) }, t.waitingStamps.map((ms, i) => (t.waitingStamped[i] ? ms : 0))).map(q => ((q.approval || q.review) && t.waitingSet ? { ...q, set: `${q.set}\n${q.text}` } : q))
const unsentOf = (q: Question, asked: Question[]) => asked.filter(x => sameSet(x, q) && !answered.has(keyOf(x)) && !chatClosed(x))

// Every open question: each worker's, numbered together across the threads it holds, each stamped by its own
// thread's waiting_stamps (else its waiting_at); then those in threads no worker holds (owner 2026-11-03: workers ended under the
// old Done rule left questions the pane never showed). Answered in the thread's own session while it runs;
// with that session closed they are shown without buttons. `loose`: such a live session's name -> its id.
// The sessions of loose waiting threads that are gone (sessionGone: GONE_POLLS missed listings and no process runs it),
// for openQuestions' sync hide rule. ps and lsof are read once per poll (processLive's psRead), not per thread.
async function goneLoose($: EngineInterface, threads: Thread[]): Promise<Set<string>> {
  const gone = new Set<string>()
  for (const t of threads) if (t.waitingOnOwner && t.session && missedPolls(t.session) >= GONE_POLLS && (await sessionGone($, t.session))) gone.add(t.session)
  return gone
}

function openQuestions(list: Worker[], threads: Thread[], agentsList: Agent[], gone: Set<string>): { questions: Question[]; loose: Map<string, string>; hidden: { q: Question; why: string }[] } {
  const holds = heldThreads(list, threads, agentsList)
  const hidden: { q: Question; why: string }[] = []
  const shown = (t: Thread, qs: Question[], doneAt: number | undefined, live = true, held = true) => qs.filter(q => {
    const why = hiddenBy(q, t, doneAt, live, held)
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
    const qs = shown(t, questionsIn(t, { worker: name ?? clean(t.id), session: t.session || null, loose: name ? 'live' : 'closed', askedAt: t.waitingAt, writtenAt: t.mtimeMs, thread: t.path }), undefined, Boolean(agent) || (Boolean(t.session) && !gone.has(t.session)), false)
    if (name) found.set(name, t.session)
    questions.push(...qs)
  }
  // Oldest first by each question's own stamp, then each thread's own order (a stable sort): a new question comes in
  // below, and one a worker writes again word for word keeps its stamp (map.mjs waiting_stamps) and its place.
  for (const q of questions) slotOf(q) // every one keyed, a twin drawn once too, in the threads' order as first listed
  questions.sort((a, b) => qStamp(a) - qStamp(b))
  return { questions, loose: found, hidden }
}

type Snapshot = { cards: Card[]; questions: Question[]; rows: Row[]; scopes: Scope[]; problems: string[]; working: number; decisions: string[]; ready: string[]; missed: Missed[] }
// #823 item 4: a call denied while the owner was away, offered again; `req` and `danger` as a live card reads them.
// `askOnly`: the ledger line holds no full input (over 8000 characters) or no key, so the owner never sees the whole
// call here: the row shows its summary line and its press only wakes the worker to ask it again live, never an allow.
type Missed = OpenMissed & { danger?: string; req?: Request; askOnly?: boolean }
const missedPressed = new Set<string>() // ids answered in this pane, hidden until the next read shows the answer
const armedMissed = new Map<string, number>() // re-offer rows pressed once (destructive) -> when; the queue's prune never reads it
// An arm lasts as long as a live card's can (the broker's wait): a row has no expiry of its own, so a confirm pressed
// later arms it again instead of allowing on a stale arm (PR #982 code-review).
const MISSED_ARM_MS = 600_000
const MISSED_CONFIRM_MS = 15_000 // a missed answer's wake is sent once the worker's transcript shows it this soon (#1124)
const armedFresh = (id: string, now: number) => now - (armedMissed.get(id) ?? -Infinity) < MISSED_ARM_MS
// The open re-offer rows of the workers still wanting them (in workers.json, thread neither done nor parked), each read
// as its live card would be. Each file is read and parsed again only when D's listing shows it changed: neither is
// ever cut short, and the poll runs every second.
async function readMissed($: EngineInterface, D: string, list: Worker[], threads: Thread[]): Promise<Missed[]> {
  // A listing that failed reads both files as before, uncached: rows never vanish for a failed listing.
  const listed = await $.fs.list(D).catch(() => undefined)
  const read = async <T,>(f: string): Promise<T[]> => {
    const path = `${D}/${f}`
    const e = listed?.find(x => x.name === f)
    const known = unchanged(path, e)
    if (known) return known.value as T[]
    const text = e || !listed ? await $.fs.read(path).catch(() => undefined) : ''
    if (typeof text !== 'string') return []
    const lines = linesOf(text.slice(-TAIL)) as unknown as T[]
    keepParsed(path, e, lines)
    return lines
  }
  const [missed, answered, quiet] = await Promise.all([read<MissedLine>(MISSED_FILE), read<AnswerLine>(ANSWERS_FILE), read<MissedLine>(QUIET_FILE)])
  // Name -> start: a name reused after --end never gets the earlier worker's misses (a missing start offers none).
  const startOf = (w: Worker) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(w.started ?? '') ? Date.parse(w.started!) : NaN)
  const wanting = new Map(list.filter(w => WORKER_NAME.test(w.name) && !['done', 'parked'].includes(threads.find(t => w.thread && t.id === w.thread)?.status ?? '')).map(w => [w.name, startOf(w)]))
  for (const id of [...missedPressed]) if (answered.some(a => a.id === id)) missedPressed.delete(id)
  const open = openMissed(missed, answered, wanting, await $.clock.now(), quiet) // #1122: calls held for quiet hours too
  for (const id of [...armedMissed.keys()]) if (!open.some(m => m.id === id)) armedMissed.delete(id)
  return open.map(m => {
    if (m.quiet || !wholeCall(m)) return { ...m, askOnly: true } // #1122: a quiet row is never allowed here (allowFor reads missed.jsonl only)
    const req: Request = { stem: m.id, id: m.id, nonce: '', tool: m.tool, input: m.input, cwd: String(m.cwd ?? ''), session: String(m.session ?? ''), worker: m.worker, createdMs: Date.parse(m.at), expiresMs: 0 }
    const clone = list.find(w => w.name === m.worker)?.worktree
    return { ...m, req, danger: destructive(req, clone, jobTmp(configDir(D), req.session)) }
  })
}

// #545: the owner's open decisions the master keeps (lib/decisions.ts). A missing file is none; one that is there but
// cannot be read is a problem line, never an empty list.
async function readDecisions($: EngineInterface, D: string): Promise<string[] | string> {
  const path = `${D}/${DECISIONS_FILE}`
  const text = await $.fs.read(path).catch(async () => ((await $.fs.exists(path).catch(() => true)) ? null : undefined))
  if (text === undefined) return []
  if (text === null) return `อ่าน ${DECISIONS_FILE} ไม่ได้`
  return decisionsOf(text)
}

// #1327: the PRs held for the owner's word (lib/ready.ts): no file is none, and one that cannot be read is a problem line.
async function readReady($: EngineInterface, D: string): Promise<string[] | string> {
  const path = `${D}/${READY_FILE}`
  const text = await $.fs.read(path).catch(async () => ((await $.fs.exists(path).catch(() => true)) ? null : undefined))
  if (text === undefined) return []
  return (text === null ? undefined : readyOf(text)) ?? `อ่าน ${READY_FILE} ไม่ได้`
}

// The edits less the review skill's scratch files (#764): a path under the clone's tmp/ that git ignores there
// (tmp/pr.md, tmp/review-findings.json) is no work outside owns. Only tmp/ is asked: any other ignored edit (.env, a
// local config) still counts. Each path is asked of git once (`check-ignore -z`, so a name git would quote still
// matches) and its answer kept, so a poll asks only about new paths; a git that fails (not a repository) ignores
// nothing.
// #778: a clone's answers are kept IGNORED_TTL_MS, so a path later un-ignored or force-added shows again.
const IGNORED_TTL_MS = 10 * 60_000
const ignoredCache = new Map<string, { at: number; known: Map<string, boolean> }>()
async function notIgnored($: EngineInterface, clone: string | undefined, edits: string[]): Promise<string[]> {
  if (!clone) return edits
  const now = await $.clock.now()
  let kept = ignoredCache.get(clone)
  if (!kept || now - kept.at >= IGNORED_TTL_MS) ignoredCache.set(clone, (kept = { at: now, known: new Map<string, boolean>() }))
  const known = kept.known
  const ask = edits.filter(e => e.startsWith(`${clone}/tmp/`) && !known.has(e))
  const check = (paths: string[]) => $.process.run(['git', '-C', clone, 'check-ignore', '-z', '--stdin'], { stdin: `${paths.join('\0')}\0`, timeoutMs: 5_000 }).catch(() => undefined)
  // check-ignore exits 0 when some path is ignored, 1 when none is; anything else is a failure.
  // Kept only from an answer: a failed or timed-out run is asked again at the next read.
  const keep = (paths: string[], ran: Awaited<ReturnType<typeof check>>) => {
    if (ran?.exitCode !== 0 && ran?.exitCode !== 1) return false
    const ignored = new Set(ran.exitCode === 0 ? ran.stdout.split('\0') : [])
    for (const e of paths) known.set(e, ignored.has(e))
    return true
  }
  const ran = ask.length ? await check(ask) : undefined
  // 128 for the whole batch when one path lies beyond a symbolic link (`fatal: pathspec … is beyond a symbolic
  // link`), so each is asked alone; one that still gets 128 is not ignored, and kept so git is not rerun every poll.
  if (ask.length && !keep(ask, ran) && ran?.exitCode === 128) {
    await Promise.all(ask.map(async e => {
      const one = await check([e])
      if (!keep([e], one) && one?.exitCode === 128) known.set(e, false)
    }))
  }
  return edits.filter(e => !known.get(e))
}

async function snapshot($: EngineInterface, D: string): Promise<Snapshot> {
  const now = await $.clock.now()
  const reg = await readWorkers($, D)
  const list = typeof reg === 'string' ? [] : reg
  const clones = new Map(list.map(w => [`${w.session} ${w.name}`, w.worktree]))
  const [cards, live, threads, ownerDecisions, held] = await Promise.all([readCards($, D, clones, now), readAgents($, now), listThreads($).catch(() => [] as Thread[]), readDecisions($, D), readReady($, D)])
  const threadOf = (w: Worker) => threads.find(t => w.thread && t.id === w.thread)
  const missedRead = readMissed($, D, list, threads).catch(() => [] as Missed[]) // read beside the rest of the poll
  const { questions, loose: nextLoose } = openQuestions(list, threads, live.list, await goneLoose($, threads))
  loose = nextLoose
  await markGone($, questions)
  await markStale($, questions, now)
  const found = liveAgents(list, live.list)
  const agents = list.map(w => found.get(w.name))
  // The live session, and the registry's too when it changed: the worker's journal and edits span both. Stopped since
  // it moved, also its last live id, the one it is woken at (lib/live.ts lastLive).
  const sessions = list.map((w, i) => [...new Set([agents[i]?.sessionId, w.session, agents[i] ? undefined : lastLive(lastLiveIds, w)].filter((s): s is string => Boolean(s)))])
  const latest = await Promise.all(sessions.map(async ss => (await Promise.all(ss.map(s => latestOf($, D, s)))).reduce((a, b) => (b.at > a.at ? b : a), { at: 0, say: '' })))
  await loadLimitWoken($)
  const limits = await Promise.all(list.map((w, i) => limitOf($, D, w, agents[i], now)))
  if (limits.some(Boolean)) await accountPass($, now) // a row's relogin reads the account (#743), at a reload's first draw too
  // #742: the last tool call refused, read from the same tail as the limit stop (limitOf).
  const refusals = list.map((w, i) => limitRead.get(agents[i]?.sessionId ?? w.session ?? w.name)?.refused)
  const rows = list.map((w, i): Row => {
    const agent = agents[i]
    const thread = threadOf(w)
    // A request this pane decided is no wait (#655), though its card stays until the broker clears it.
    const pending = cards.find(c => 'req' in c && !decided.has(c.stem) && sessions[i]!.includes(c.req.session) && c.req.worker === w.name)
    return {
      name: w.name,
      // A background worker not listed is stopped: its next answer wakes it (lib/wake.ts).
      // Its turn ended on the usage limit (lib/limit.ts): state limit, whatever the listing says. An adopted session not
      // listed is closed: not running, whatever status it last sent (master review 7).
      state: limits[i] ? 'limit' : agent ? stateOf(agent) : w.kind === 'bg' && w.session ? 'stopped' : w.kind === 'adopted' ? 'not running' : (statuses.get(w.name)?.state ?? 'not running'),
      waitingFor: agent && isWaiting(stateOf(agent)) && typeof agent.waitingFor === 'string' ? clean(agent.waitingFor).slice(0, 40) : undefined,
      threadMs: thread?.mtimeMs ?? 0,
      stalled: stalls.has(w.name) ? Math.floor((now - (stalls.get(w.name) ?? now)) / 60_000) : undefined,
      ownWait: stalls.has(w.name) ? undefined : ownWaits.get(w.name)?.label,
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
      report: reportFor(w.name, w.session, thread),
      session: w.session,
      ...(limits[i] ? { limit: limits[i], limitWake: limitWakeOf(w, limits[i]!, thread?.status, agent), ...(agent?.sessionId ? { liveSession: agent.sessionId } : {}) } : {}),
      // Not while it runs: a busy worker is past the refused call, its next call not in the tail yet. Only a listed live
      // worker whose thread is still open: a done, parked, ended or unlisted one keeps its old last call for good.
      ...(refusals[i] && agent && !ended(agent) && thread?.status !== 'done' && thread?.status !== 'parked' && !(pending && 'req' in pending) && !limits[i] && !isBusy(stateOf(agent)) ? { refused: refusals[i] } : {}),
      bg: w.kind === 'bg',
    }
  })
  const scopes = await Promise.all(list.map(async (w, i) => {
    const clone = absDir(w.worktree)
    const edits = [...new Set((await Promise.all(sessions[i]!.map(s => editsOf($, D, s)))).flat())]
    return scopeOf(w.name, scopeGlobs(w), clone, await notIgnored($, clone, edits))
  }))
  const problems = [typeof reg === 'string' ? reg : '', live.error ?? '', typeof ownerDecisions === 'string' ? ownerDecisions : '', typeof held === 'string' ? held : ''].filter(Boolean)
  const missed = await missedRead
  return { cards, questions, rows, scopes, problems, working: rows.filter(r => column(r.state) === 'ทำงาน').length, decisions: typeof ownerDecisions === 'string' ? [] : ownerDecisions, ready: typeof held === 'string' ? [] : held, missed }
}

// Minutes a worker's thread has been done without the master marking the report received (worker.mjs
// --reported); undefined before 10 minutes or once received. A mark counts while the thread stays done: a worker
// writes its thread again after the master's mark (merge, Check, Next), and that brought the warning back
// (2026-11-05). A mark older than the thread's last turn to done, as the poll saw it (doneSince), counts no more.
const doneSince = new Map<string, number>() // worker -> its thread's mtime when the poll saw it turn done; kept in the store
const DONE_SINCE_KEY = 'masterPaneDoneSince'
// worker -> [its registry id, the last live id listed under another] (lib/live.ts remember); kept in the store
const lastLiveIds: Moved = new Map()
const LAST_LIVE_KEY = 'masterPaneLastLive'
// Each worker's live session in this listing, its last live id remembered (and kept, when it changed). Only from a
// good listing: a failed one would forget every remembered live id.
async function liveFound<T extends Agent>($: EngineInterface, reg: Worker[], listing: { list: T[]; error?: unknown }, now: number, listed?: Listed | null) {
  const found = liveAgents(reg, listing.list)
  if (listing.error) return found
  if (remember(lastLiveIds, reg, found)) await keepAnswers($)
  await writeLastLive($, now, listed)
  return found
}
// The same pairs in D/last-live.json, for worker.mjs --wake (docs/formats.md): the store is the pane's alone. Written
// whenever the file differs from them (pairs loaded from the store at a pane's start too), replaced whole so a reader
// never sees half of it. A failed write is logged and tried again a minute on, not every poll. One write at a time,
// each taking the pairs when its turn comes: two overlapping ones could otherwise land older pairs last.
let lastLiveWrite = Promise.resolve()
let lastLiveFailedAt = -Infinity
// listed: the file's entry in this poll's listing of D; an unchanged file is not read again (#411). null: the listing
// shows no such file, which only this pane writes, so it is not read either.
function writeLastLive($: EngineInterface, now: number, listed?: Listed | null) {
  return (lastLiveWrite = lastLiveWrite.then(async () => {
    const D = await masterData($)
    if (!D || now - lastLiveFailedAt < 60_000) return
    const path = `${D}/last-live.json`
    const text = JSON.stringify([...lastLiveIds])
    const known = listed ? unchanged(path, listed) : undefined
    const had = listed === null ? undefined : known ? (known.value as string) : await $.fs.read(path).catch(() => undefined)
    if (listed !== null && !known && had !== undefined) keepParsed(path, listed, had)
    if (had === text || (had === undefined && !lastLiveIds.size)) return // no file is no pair: none written for nothing
    // What this write puts there is newer than any listing taken before it: the next poll reads it again.
    parsedAt.delete(path)
    await replacePrivate($, path, text).catch(err => ((lastLiveFailedAt = now), note($, 'lastlive.write', { error: String(err).slice(0, 200) })))
  }).catch(() => undefined))
}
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
// A worker stopped at the usage limit (state limit) is ว่าง while the pane wakes it, รอคุณ when only the owner can.
// A session blocked with no request or question for the owner waits on the master (its PR's review, #764): ทำงาน.
// #781: one stopped on a permission prompt in its own terminal (no card or question here) waits on someone at that
// terminal: รอคุณ. A peer message held for approval shows the same waitingFor, and also needs that terminal.
const onPrompt = (r: Row) => r.waitingFor === 'permission prompt' && !r.pending && !r.asking
const lane = (r: Row) =>
  r.pending || r.asking || ownerFix(r.limitWake) || onPrompt(r) ? 'รอคุณ' : isBusy(r.state) || isWaiting(r.state) ? 'ทำงาน' : r.status === 'done' || r.state === 'done' ? 'เสร็จ' : 'ว่าง'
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
    // #625: read before the decision lands, since the broker removes the request once it answers. An allow whose nonce
    // is not the request's is a deny to the broker, so it is recorded as one, with no request named; an allow on a
    // request gone or unreadable meanwhile (the broker answered it, or it was rewritten) is recorded as unknown.
    const parsed = parseRequest(stem, (await $.fs.read(`${queue}/${stem}.json`).catch(() => '')) ?? '')
    const req = typeof parsed === 'string' || (text !== 'deny' && text !== `allow ${parsed.nonce}`) ? undefined : parsed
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
    const deny = text === 'deny'
    decided.set(stem, deny ? 'ปฏิเสธแล้ว' : 'อนุมัติแล้ว')
    lastDecidedAt = await $.clock.now()
    // #625: a press on a request left no record of who decided it or when (worker.mjs --approve records its own).
    // Into this D's log, flushed at once; the decision is in place, so a log that fails never fails the press.
    const decision = deny ? 'deny' : typeof parsed === 'string' ? 'unknown' : req ? 'allow' : 'deny'
    await note($, 'request.decided', { id: stem, decision, by: 'owner', via: 'pane', worker: req?.worker ?? null, tool: req?.tool ?? null, what: req ? subject(req) : null })
      .then(() => flush($, D)).catch(() => undefined)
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
  if (drawnDanger || destructive(req, clone, jobTmp(configDir(D), req.session))) {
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

// #823 item 4: the owner's press on a re-offer row. The answer is appended to D/missed-answers.jsonl first (the broker
// allows the worker's re-run of that exact call on it, once, docs/formats.md Timeout), then the worker is told in the
// owner's words, as a question's answer goes. A message that reaches no one withdraws the answer, so the row shows
// again. A destructive call, as a live card, takes a second press (ยืนยันอนุมัติ). An askOnly row records `ask`, no
// allow: the worker's re-run asks live, with the whole call on its card.
async function answerMissed($: EngineInterface, m: Missed, allow: boolean, drawnArmed: boolean, keyed: boolean) {
  const now = await $.clock.now()
  // As pressAllow: a key pressed twice as the row above leaves never lands on this one.
  if (keyed && now - lastDecidedAt < CONFIRM_MS) return toast($, 'onscope: กดเร็วเกินไปหลังคำขอก่อนหน้า กดอีกครั้ง')
  if (allow && m.danger) {
    const at = armedMissed.get(m.id)
    if (at === undefined || !armedFresh(m.id, now)) return void armedMissed.set(m.id, now)
    if (!drawnArmed || now - at < CONFIRM_MS) return toast($, 'onscope: ยังไม่ได้อนุมัติ รอครึ่งวินาทีแล้วกด ยืนยันอนุมัติ อีกครั้ง')
  }
  const D = await masterData($)
  if (!D || missedPressed.has(m.id)) return
  // As a live card reads its request again at the press: a row answered or closed since it was drawn (the worker asked
  // the call again and a live card or a switch answered it, reasked, or reported it done another way, #1111) takes no
  // answer; an allow then would run it twice. Limit (#1111): an allow line stays an answer even unused, so a pane that
  // dies between writing it and sending the message below hides the row for good, with no message sent; the worker's
  // own re-ask of the call (it was told the call timed out) then asks live.
  const fresh = await $.fs.read(`${D}/${ANSWERS_FILE}`).catch(() => '')
  if (typeof fresh === 'string' && ['reasked', 'done'].includes(answersById(linesOf(fresh.slice(-TAIL))).get(m.id)?.decision ?? '')) {
    missedPressed.add(m.id)
    $.ui.invalidate('ui.render')
    return toast($, `onscope: ${m.worker} ตอบหรือขอใหม่ไปแล้ว คำขอนี้จึงไม่ได้ตอบซ้ำ`)
  }
  const decision = !allow ? 'deny' : m.askOnly ? 'ask' : 'allow'
  const line = (id: string, d: string) => `${JSON.stringify({ at: new Date(now).toISOString(), id, worker: m.worker, ...(m.key ? { key: m.key } : {}), decision: d, by: 'owner', via: 'pane' })}\n`
  const file = `${D}/${ANSWERS_FILE}`
  await writePrivate($, file, [line(m.id, decision), ...m.older.map(id => line(id, 'merged'))].join(''), true)
  missedPressed.add(m.id)
  armedMissed.delete(m.id)
  lastDecidedAt = now
  await note($, 'missed.answered', { id: m.id, worker: m.worker, decision, what: m.what ?? null })
  $.ui.invalidate('ui.render')
  const call = `${m.id} (${m.what ?? m.tool ?? 'call'})`
  const why = m.quiet ? 'which was held for quiet hours' : 'which timed out while the owner was away'
  const said = !allow
    ? missedDenied(call, why)
    : !m.askOnly
      ? missedAllowed(call, why, REOFFER_MS / 60_000, `node ${D}/bin/worker.mjs --missed-done ${m.worker} ${m.id}`)
      : missedAskAgain(call, why)
  const { where, agent, found, old, adopted } = await findWorker($, m.worker)
  // #1124: no item ever checks a missed answer's landing after, so its wake is sent only once the worker's transcript
  // shows it (MISSED_CONFIRM_MS, as worker.mjs --wake, #1115); Claude Code's "woke session" words alone were logged
  // sent for a session that had ended, and the allow then stood with no message read.
  const t = targetAt($, where)
  const target = t && { ...t, send: (text: string, stopShell?: boolean) => t.send(text, stopShell, MISSED_CONFIRM_MS) }
  const sent = await sendAnswer($, m.worker, [`missed\n${m.id}`], said, where, target, agent, { missed: m.id }, undefined, false)
  if (sent.outcome === 'sent' || ('peer' in sent && sent.peer)) return toast($, `onscope: ${!allow ? 'ปฏิเสธ' : m.askOnly ? 'ให้ถามใหม่สำหรับ' : 'อนุมัติ'}คำขอที่หมดเวลาของ ${m.worker} แล้ว และบอก ${m.worker} แล้ว`)
  // The session woke but its transcript does not show the text: it may still land. A deny stands (nothing runs on it,
  // and a re-ask of the call asks live), so the owner can close the row; an allow or ask is withdrawn, never left to run
  // on a message nobody saw arrive (master review of PR #1125).
  const late = sent.outcome === 'unconfirmed'
  if (late && !allow) return toast($, `onscope: ปฏิเสธคำขอที่หมดเวลาของ ${m.worker} แล้ว แต่ยังไม่เห็นข้อความใน transcript ของ ${m.worker} ภายใน ${MISSED_CONFIRM_MS / 1000} วินาที อาจถึงช้า ถ้า ${m.worker} ขอใหม่จะถามสดในการ์ด`)
  await writePrivate($, file, [m.id, ...m.older].map(id => line(id, 'withdrawn')).join(''), true).catch(() => undefined)
  missedPressed.delete(m.id)
  $.ui.invalidate('ui.render')
  if (late) return toast($, `onscope: ปลุก ${m.worker} แล้วแต่ยังไม่เห็นข้อความใน transcript ภายใน ${MISSED_CONFIRM_MS / 1000} วินาที จึงถอนคำตอบไว้ก่อน (ถ้าข้อความถึงช้าแล้ว ${m.worker} รันซ้ำ จะถามสดในการ์ด) แถวนี้ยังอยู่ อาจถึงช้า ตรวจที่ ${m.worker} ก่อนกดอีกครั้ง`)
  toast($, `onscope: ส่งถึง ${m.worker} ไม่ได้ (${whyNot(sent.outcome === 'dropped' ? 'unreached' : sent.outcome, m.worker, where, { found, old, adopted })}) จึงยังไม่ได้ตอบ แถวนี้ยังอยู่ กดอีกครั้งเมื่อ worker กลับมา`)
}

// Puts one line in the prompt box (an answer the pane could not send, "อื่นๆ", or the n key's new-worker
// line); the person still sends it.
async function answer($: EngineInterface, line: string) {
  const box = await $.prompt.read()
  const draft = box.text.trim() !== ''
  const filled = await $.prompt.fill({ text: `${draft ? '\n' : ''}${line}`, mode: draft ? 'append' : 'replace' })
  if (!filled.isFilled) toast($, `onscope: ใส่ข้อความในช่องพิมพ์ไม่ได้ พิมพ์เอง: ${line}`)
}

// A worker is a Claude Code background session (registry kind "bg"), reached by its session id: listed, stopped and
// woken, never typed into. A registry entry without kind "bg" is a terminal worker from onscope 0.3.10 or before
// (old): the pane no longer reaches it. One of kind "adopted" is an open session of the owner's that worker.mjs --adopt
// registered (adopted): never woken nor stopped, answered as a loose thread's session is. A live session that is no worker but owns a thread with open questions (loose)
// is never woken: an answer with no approval in it goes to it as a cross-session message (sendAnswer), and an
// approval, or an answer that message did not reach, is copied for the owner to give there.
// job: a listed background session's short id (claude attach needs it; a stopped one has none).
type Where = { bg: string; cwd?: string; job?: string }
async function locateWorker($: EngineInterface, worker: string): Promise<Where | undefined> {
  return (await findWorker($, worker)).where
}
// found: a live session of the worker was listed, whether or not it can be reached.
async function findWorker($: EngineInterface, worker: string): Promise<{ where?: Where; found: boolean; agent?: Agent; old: boolean; adopted: boolean; session?: string }> {
  const found = await liveAgent($, worker, true)
  // A background worker keeps its id across every wake (measured), and one not listed is simply stopped: woken under
  // the last live id listed for it (lib/live.ts remember), else the registry's. One listed is reached under its live
  // id, which differs once it was resumed under a new one.
  const agent = found?.agent
  const bg = found?.entry?.kind === 'bg' && found.entry.session ? found.session : undefined
  const where = bg ? { bg, cwd: agent?.cwd ?? found?.entry?.worktree, job: agent?.id } : undefined
  const adopted = found?.entry?.kind === 'adopted'
  const old = Boolean(found?.entry && found.entry.kind !== 'bg' && !adopted)
  await note($, 'lookup.result', { worker, session: found?.session ?? null, pid: agent?.pid ?? null, where: where ?? null, ...(old ? { old } : {}), ...(adopted ? { adopted } : {}) })
  return { where, found: Boolean(agent), agent, old, adopted, session: found?.session }
}

// The live session of a worker: a bound worker's as the rows find it (lib/live.ts: the registry's id, else one
// background session by its name, then its worktree, that no other worker claims), so a worker resumed under a new id
// is answered, woken, watched and believed under that one; else a loose thread's, by its id only. An unbound worker
// (session null) is found by nothing: binding it to a session of its name is the owner's press (ผูก session).
// Resolved here, not written back to workers.json: that file is worker.mjs's (locked, written by its own commands),
// and the listing finds the live session again on every read. `log`: each try goes to the event log (lookup.try).
// The session id to reach (the live one when listed), and the agent found, if any.
async function liveAgent($: EngineInterface, worker: string, log = false): Promise<{ session?: string; agent?: Agent; entry?: Worker } | undefined> {
  const D = await masterData($)
  if (!D) return undefined
  const reg = await readWorkers($, D)
  const entry = typeof reg === 'string' ? undefined : reg.find(w => w.name === worker)
  const listed = entry?.session
  const try_ = (fields: Record<string, unknown>) => (log ? note($, 'lookup.try', { worker, ...fields }) : Promise.resolve())
  await try_({ by: 'registry', found: listed ?? (typeof reg === 'string' ? reg : null) })
  if (!listed) await try_({ by: 'loose', found: loose.get(worker) ?? null })
  const looked = listed ?? loose.get(worker)
  const at = await $.clock.now()
  const listing = await readAgents($, at)
  const list = listing.list
  await loadAnswers($)
  const agent = listed && typeof reg !== 'string' ? (await liveFound($, reg, listing, at)).get(worker) : looked ? list.find(a => a.sessionId === looked) : undefined
  // Not listed: a bound worker resumed under a new id and stopped since is woken at the last live id seen.
  // Only from a good listing: one that failed says nothing of where it runs (the owner may have resumed the registry id).
  const remembered = !agent && entry && !listing.error ? lastLive(lastLiveIds, entry) : undefined
  if (remembered) await try_({ by: 'remembered', found: remembered })
  const session = agent?.sessionId ?? remembered ?? looked
  await try_({ by: 'agents', session: looked ?? null, found: agent?.pid ?? null, ...(session !== looked ? { live: session } : {}) })
  return { session, agent, entry }
}

// Runs `line` in `dir` where the owner sees it (เปิด session, เปิดกลับมา): from a master in Orca (TERM_PROGRAM Orca), a
// new Orca tab under the master's own card in Orca's sidebar, going into `dir`, titled `title` (lib/orca.ts; cmux,
// running unseen behind Orca, took the press and the owner saw nothing, 2026-11-25). Orca refusing: what follows, with `orca` its reason;
// an Orca call cut off by its timeout opens nothing else (`cut`), as with cmux. Else a new cmux workspace, else a new
// Terminal.app window (skills/master/scripts/terminal.mjs open). cmux takes commands only from processes it started, so a master
// in cmux's local-tmux is refused. The window opens only when cmux answered and refused: a run cut off by its
// timeout may still open the workspace, and a second one would run the same session twice. `why`: cmux's first line.
// close (เปิด session): the view goes when `line` ends. cmux types the line into the login shell and closes the
// workspace when that shell exits, so `; exit` is added; Terminal.app leaves the window open on its default profile
// (shellExitAction unset, measured 2026-11-16), so terminal.mjs --close adds it and closes the window. `ref`: cmux's workspace:N,
// or orca:<the tab's terminal handle>.
type Opened = { opened?: 'orca' | 'cmux' | 'terminal'; why: string; ref?: string; orca?: string; cut?: true }
async function openView($: EngineInterface, dir: string, line: string, close: boolean, title: string): Promise<Opened> {
  let orca: string | undefined
  if (await inOrca($)) {
    const t = await openInOrca($, dir, line, close, title)
    if (t.handle !== undefined) return { opened: 'orca', why: '', ...(t.handle ? { ref: `orca:${t.handle}` } : {}) }
    if (t.cut) return { why: t.why, cut: true }
    orca = t.why
  }
  const r = await $.process.run(['cmux', 'new-workspace', '--cwd', dir, '--command', close ? `${line}; exit` : line, '--focus', 'true'], { timeoutMs: 5_000 }).catch(() => undefined)
  if (r?.exitCode === 0) return { opened: 'cmux', why: '', ref: r.stdout.match(/\bworkspace:\d+\b/)?.[0], orca }
  const why = clean(r?.stderr || r?.stdout || '').trim().split('\n')[0]?.slice(0, 120) ?? ''
  const window = r !== undefined && (await runScript($, 'terminal.mjs', ['open', dir, line, ...(close ? ['--close'] : [])], 20_000))?.exitCode === 0
  return { opened: window ? 'terminal' : undefined, why, orca }
}
// Orca's refusal, said before where the view opened instead (or that it did not).
const orcaRefused = (o: Opened) => (o.orca !== undefined ? `Orca ไม่ยอมเปิดแท็บ${o.orca ? ` (${o.orca})` : ''} ` : '')
// The cmux workspaces and Orca tabs เปิด session opened, per worker: ปิด worker closes them (an Orca tab: orca terminal
// close --tab) (cmux close-workspace --force: cmux asks
// for --force while a process runs there, the attach the pane opened). One its attach already left has closed
// itself; closing it again only fails. Kept for this load of the pane.
const views = new Map<string, string[]>()

// How a send ended: sent (the worker was woken with it), or not delivered: unreached (no background session to wake,
// or its wake failed), busy (not idle: the answer is held until it is), open (the owner has its session open in a
// terminal: held until it is closed), forked (Claude Code started a copy of the session instead of waking it: the copy
// is stopped when found by its words or its transcript, a suspect left running is named in the wake event; with every
// copy stopped the wake is tried once more by itself, and this is what is left when that one fails too; not retried)
// and unconfirmed (the session is up again but its transcript does not show the answer: not retried).
// Why a send was not delivered, for every caller's toast. `old`: a terminal worker from before 0.3.11; `found`: a live
// session that is no background worker (a loose thread's); `adopted`: the owner's own open session, adopted as a worker.
function whyNot(o: WakeOutcome, worker: string, at: Where | undefined, { old = false, found = false, approval = false, adopted = false } = {}): string {
  if (adopted) return !found ? `${worker} เป็น session ของคุณที่ master รับเป็น worker และตอนนี้ปิดอยู่ เปิดกลับมาแล้วตอบที่นั่น ถ้า session นั้นยังเปิดอยู่แต่ได้ id ใหม่ (หลัง /clear) บอก master ให้ผูก ${worker} กับ id ใหม่ (--bind ${worker} --adopt <id>)` : `ส่งคำตอบเป็นข้อความถึง ${worker} (session ของคุณที่ master รับเป็น worker) ไม่สำเร็จ ตอบใน session นั้นเอง`
  if (old) return `${worker} เป็น worker แบบ terminal จาก onscope รุ่นก่อน 0.3.11 ซึ่ง pane ส่งให้ไม่ได้แล้ว ตอบใน tab ของมันเอง แล้วกด ปิด worker`
  if (o === 'busy') return `${worker} กำลังทำงานอยู่`
  if (o === 'open') return `${worker} เปิดอยู่ใน terminal`
  if (o === 'forked') return 'Claude Code เปิดสำเนาของ session แทนการปลุก จึงไม่ส่งอีก (ลองปลุกซ้ำได้ไม่เกินครั้งเดียว ดูว่าลองหรือไม่ และ session ที่หยุดและที่ปล่อยไว้ ใน wake ของ pane-events)'
  if (o === 'unconfirmed') return `session ของ ${worker} กลับมาแล้วแต่ไม่พบคำตอบใน transcript จึงไม่ส่งซ้ำ`
  if (at) return `ปลุก session ของ ${worker} ไม่สำเร็จ`
  if (found) return approval ? `${worker} ไม่ใช่ background worker และคำตอบอนุมัติส่งเป็นข้อความข้าม session ไม่ได้ ตอบใน session นั้นเอง` : `${worker} ไม่ใช่ background worker ซึ่ง pane ส่งให้ได้ ตอบใน session นั้นเอง`
  return `หา session ของ ${worker} ไม่เจอ`
}

// A background worker: send is stop-then-wake (lib/wake.ts), with claude found on PATH, never cmux's shim (its
// --session-id and --settings make every wake fork a copy, spike). One wake per session at a time: a second press
// meanwhile is held as busy. focus opens `claude attach <job>` in a new cmux workspace, else a Terminal window, for
// the owner to watch; a stopped worker has nothing to attach to, so เปิด session wakes it first (wakeToOpen).
// confirm (ms): sent only once the woken session's transcript shows the text within it, else unconfirmed (#1124).
type Target = { send: (text: string, stopShell?: boolean, confirm?: number) => Promise<WakeOutcome>; focus: (worker: string) => Promise<boolean> }
const targetAt = ($: EngineInterface, at: Where | undefined): Target | undefined => (at ? bgTarget($, at.bg, at.cwd, at.job) : undefined)
const waking = new Set<string>()
// Why an answer is kept (queued), in the toast at the press and on its question alike. shell: its session's turn has
// ended and only a background shell keeps it busy (shellHeld).
const keptWhy = (worker: string, s: Pick<Sent, 'held' | 'open' | 'bg'>, shell = false) =>
  s.open ? `${worker} เปิดอยู่ใน terminal จะส่งให้เองเมื่อปิด` : s.held && shell ? `${worker} จบเทิร์นแล้ว เหลือแค่ shell เบื้องหลังที่ยังรันอยู่ จึงยังไม่ว่าง จะส่งให้เองเมื่อว่าง หรือกด หยุด shell แล้วส่ง` : s.held ? `${worker} กำลังทำงานอยู่ จะส่งให้เองเมื่อว่าง` : s.bg ? 'ยังปลุก session ไม่สำเร็จ จะลองส่งให้อีกเอง' : `หา session ไม่เจอ จะส่งให้เองเมื่อ ${worker} กลับมา`
// Workers whose kept answer is held as busy while their session's turn has ended and only a background shell runs
// (lib/wake.ts shellOnly), as the poll last read them. Read each good listing; the item says why it waits
// and offers หยุด shell แล้วส่ง, which only the owner's press runs (incident 2026-11-08: held 40 minutes as busy).
const shellHeld = new Set<string>()
// #697: a held worker's background shells that may be hung (lib/stall.mjs). Each is looked at once a HUNG_LOOK_MS: its
// tree's CPU (ps) and its output file (lsof fd 1, then its size and mtime). Hung once neither moved for the stall limit
// (broker.json stallMinutes, 15 by default) for every shell of it; the kept answer's item says so and recommends หยุด
// shell แล้วส่ง, whose kill is wake.mjs endGroups. Only a sign: nothing is stopped without the owner's press.
const HUNG_LOOK_MS = 60_000
const hungLooks = new Map<string, { cpu: number; out: string; since: number }>() // `${worker} ${pid} ${start}` -> its last change
const hungLooked = new Map<string, number>() // worker -> when its shells were last looked at
const hungOf = new Map<string, number>() // worker -> since when every shell of it is hung
function forgetHung($: EngineInterface, worker: string) {
  hungLooked.delete(worker)
  for (const k of [...hungLooks.keys()]) if (k.startsWith(`${worker} `)) hungLooks.delete(k)
  if (hungOf.delete(worker)) $.ui.invalidate('ui.render')
}
// #760: run off the tick (not awaited there), one look per worker at a time. A look that lands after its worker was
// forgotten is cleared by the next tick's forgetHung, as any other worker no longer held.
// #866: a look that never settles (a stat that never answers) is taken over once it ran HUNG_STUCK_MS; the old one, should
// it resume, writes nothing (lookOnce checks it is still the worker's look before it writes).
const HUNG_STUCK_MS = 5 * 60_000
const hungBusy = new Map<string, number>() // worker -> when its running look started
async function lookForHung($: EngineInterface, D: string | undefined, worker: string, pid: number, now: number) {
  if (!D || now - (hungBusy.get(worker) ?? -Infinity) < HUNG_STUCK_MS || now - (hungLooked.get(worker) ?? 0) < HUNG_LOOK_MS) return
  hungLooked.set(worker, now)
  hungBusy.set(worker, now)
  try {
    await lookOnce($, D, worker, pid, now)
  } finally {
    if (hungBusy.get(worker) === now) hungBusy.delete(worker)
  }
}
async function lookOnce($: EngineInterface, D: string, worker: string, pid: number, now: number) {
  const ps = await $.process.run(PS_TREE, { timeoutMs: 5_000 }).catch(() => undefined)
  if (ps?.exitCode !== 0) return // not read: as it was, looked at again later
  const rows = psRows(ps.stdout)
  const shells = shellsIn(ps.stdout, pid)
  const limitMs = await readStallLimit($, D)
  const keep = new Set<string>()
  const looks: [string, { cpu: number; out: string }][] = []
  const lsof = shells.length ? await $.process.run(['/usr/sbin/lsof', '-a', '-p', shells.map(x => x.pid).join(','), '-d', '1', '-Fn'], { timeoutMs: 5_000 }).catch(() => undefined) : undefined
  if (shells.length && !lsof) return // not read: as it was (a clock reset would hide a hang), looked at again later
  const outputs = outputsOf(lsof?.stdout)
  for (const sh of shells) {
    const k = `${worker} ${sh.pid} ${sh.start}`
    keep.add(k)
    const path = outputs.get(sh.pid)
    const st = path ? await $.fs.stat(path).catch(() => undefined) : undefined
    looks.push([k, { cpu: treeCpu(rows, sh.pid), out: st ? `${st.size} ${st.mtimeMs}` : '' }])
  }
  if (hungBusy.get(worker) !== now) return // taken over by a newer look while this one waited
  const stepped = looks.map(([k, look]) => {
    const step = hungStep(hungLooks.get(k), look, now)
    hungLooks.set(k, step)
    return step
  })
  for (const k of [...hungLooks.keys()]) if (k.startsWith(`${worker} `) && !keep.has(k)) hungLooks.delete(k)
  const was = hungOf.has(worker)
  if (stepped.length && stepped.every(l => isHung(l, now, limitMs))) {
    const since = Math.max(...stepped.map(l => l.since))
    hungOf.set(worker, since)
    if (!was) await note($, 'shell.hung', { worker, pid, shells: shells.map(x => x.pid), since: new Date(since).toISOString() })
  } else hungOf.delete(worker)
  if (was !== hungOf.has(worker)) $.ui.invalidate('ui.render')
}
// The status in a session's <config>/sessions/<pid>.json ('shell', 'busy', 'idle' …), or undefined when it cannot be read
// or is another session's (a file left by an ended process whose pid was given out again).
async function sessionStatus($: EngineInterface, pid: unknown, session: string | undefined): Promise<string | undefined> {
  const D = await masterData($)
  if (!D || !session || typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return undefined
  const text = await $.fs.read(`${configDir(D)}/sessions/${pid}.json`).catch(() => undefined)
  try {
    const file = typeof text === 'string' ? (JSON.parse(text) as { status?: unknown; sessionId?: unknown }) : undefined
    return file?.sessionId === session && typeof file.status === 'string' ? file.status : undefined
  } catch {
    return undefined
  }
}
// The pid in a <config>/sessions/<pid>.json that names `session` (an interactive or background one), for stopAndWake's
// pidOf: the listing drops a pid before its process ends, and a wake then starts a copy (#423). Whether it still runs,
// and is still that process (procStart), is stopAndWake's to read. Two files may name it (one left by a process that
// ended, its pid given out again, and the resumed one): the newest start is the one that may still run, as
// liveSessions sorts them in worker.mjs.
async function sessionPid($: EngineInterface, session: string): Promise<{ pid: number; procStart?: string } | undefined> {
  const D = await masterData($)
  if (!D) return undefined
  const dir = `${configDir(D)}/sessions`
  let best: { pid: number; procStart?: string; at: number } | undefined
  for (const f of await $.fs.list(dir).catch(() => [])) {
    if (!f.name.endsWith('.json')) continue
    const text = await $.fs.read(`${dir}/${f.name}`).catch(() => undefined)
    try {
      const s = typeof text === 'string' ? (JSON.parse(text) as { sessionId?: unknown; kind?: unknown; pid?: unknown; procStart?: unknown; startedAt?: unknown }) : undefined
      if (s?.sessionId !== session || (s.kind !== 'interactive' && s.kind !== 'bg') || typeof s.pid !== 'number' || !Number.isInteger(s.pid) || s.pid <= 1) continue
      const at = typeof s.startedAt === 'number' && Number.isFinite(s.startedAt) ? s.startedAt : 0
      if (!best || at > best.at) best = { pid: s.pid, procStart: typeof s.procStart === 'string' ? s.procStart : undefined, at }
    } catch {
      // a torn or foreign file names no session
    }
  }
  return best && { pid: best.pid, procStart: best.procStart }
}
// A background worker whose wake failed (unreached) is tried again after 1, 2, 4 … good listings, at most 32 (about
// 2.5 minutes): worker -> the listing it may be tried at, and the misses so far. A sent wake clears it.
const wakeBackoff = new Map<string, { at: number; misses: number }>()
// #596, #597: `claude --resume --bg` says "woke session" before the prompt is in the transcript, and for about a second
// after it the listing reads the session idle, so a second stop-then-wake right then stopped it and its first answer
// never ran (probed on Claude Code 2.1.331). The next wake of a session says busy while its last woken answer (in
// answered, kept in the store, so a pane reload keeps the hold) is not in its transcript, for at most WOKEN_HOLD_MS
// (lost: its item says it never arrived, and ส่งซ้ำ, the owner's word that it was lost, keeps it again, which lifts the
// hold, and sends it). Busy keeps an approval; any other answer goes as a message to the running session, which stops
// nothing (sendAnswer). A session whose transcript cannot be named (no worktree known) is not held: its wake goes as
// before #596.
const WOKEN_HOLD_MS = 120_000
// A claude the pane runs to stop or wake a worker runs without the master's variables (withoutMaster): with no
// background service running, that `claude --resume --bg` starts one, and every background session it starts after
// would inherit them (#465; worker.mjs's own runs drop them the same way, #401).
const runBare = ($: EngineInterface, claude: string) => (argv: string[], timeoutMs: number) =>
  $.process.run(argv[0] === claude ? withoutMaster(argv) : argv, { timeoutMs }).catch(() => undefined)
function bgTarget($: EngineInterface, session: string, cwd: string | undefined, job: string | undefined): Target {
  return {
    send: async (text, stopShell = false, confirm) => {
      if (waking.has(session)) return 'busy'
      const claude = await findTool($, 'claude')
      if (!claude) return 'unreached'
      const run = runBare($, claude)
      waking.add(session)
      try {
        const pause = (ms: number) => new Promise<void>(resolve => {
          const t: Timer = $.clock.every(ms, () => (t.cancel(), resolve()))
        })
        // When the wake's own words are missing: sent only if its transcript shows the answer since the wake, and a
        // background session new since the wake is a copy only if its own transcript (in its own folder) does.
        const D = await masterData($)
        const at = await $.clock.now()
        const woke = [...answered.values()].filter(v => v.bg === session && v.woken && !v.seen && at - v.at < WOKEN_HOLD_MS).sort((a, b) => b.at - a.at)[0]
        if (woke && transcriptFile(D, session, cwd) && !(await userMessageIn(run, D ? configDir(D) : null, woke.text)(session, cwd, woke.at))) {
          await note($, 'wake', { session, outcome: 'held', detail: 'last woken answer not in its transcript yet' })
          return 'busy'
        }
        const reg = D ? await readWorkers($, D) : []
        const hasAnswer = userMessageIn(run, D ? configDir(D) : null, text)
        const r = await stopAndWake(run, claude, session, text, {
          pause,
          now: () => $.clock.now(),
          landed: since => hasAnswer(session, cwd, since),
          copied: (a, since) => hasAnswer(a.sessionId, a.cwd, since),
          others: new Set([...waking, ...(typeof reg === 'string' ? [] : othersOf(reg, liveAgents(reg, (await readAgents($, await $.clock.now())).list), lastLiveIds, session))]),
          // The owner's press only: its session file read fresh at each listing, so a turn begun since is never stopped.
          ...(stopShell ? { status: (pid: number) => sessionStatus($, pid, session) } : {}),
          pidOf: sid => sessionPid($, sid),
          ...(confirm ? { confirm } : {}),
        })
        await note($, 'wake', { session, outcome: r.outcome, detail: r.detail, ...(stopShell ? { stopShell } : {}) })
        // A shell the stop left running (kill failed, or ps could not list them) is the owner's to know: it may loop for good.
        if (r.shellsLeft) toast($, `onscope: shell เบื้องหลังของ session ${session.slice(0, 8)} อาจยังรันอยู่หลังหยุด (${r.detail.split('; ').find(c => !c.startsWith('background shells ended')) ?? r.detail}) ดูด้วย ps แล้วหยุดเองถ้ายังอยู่`)
        return r.outcome
      } finally {
        waking.delete(session)
      }
    },
    focus: async worker => {
      // A second press while the first still opens, or just after it opened: nothing more (an Orca tab still open
      // is switched to first, at any time).
      if (focusing.has(worker)) return toast($, `onscope: กำลังเปิด ${worker} อยู่ รอสักครู่`), true
      focusing.add(worker)
      try {
        const tab = (views.get(worker) ?? []).filter(r => r.startsWith('orca:')).at(-1)
        const switched = tab && (await inOrca($)) ? await switchToTab($, tab.slice('orca:'.length)) : 'gone'
        if (switched === 'switched') return true
        if (switched === 'refused') return toast($, `onscope: ${worker} เปิดอยู่ในแท็บ Orca แล้ว แต่ Orca ไม่ยอมสลับไปให้ ลองกดที่แท็บ ${worker} ใน Orca เอง`), true
        const now = await $.clock.now()
        if (now - (focusedAt.get(worker) ?? -Infinity) < FOCUS_HOLD_MS) return toast($, `onscope: เพิ่งเปิด ${worker} ไป รอสักครู่ให้มันขึ้นก่อน`), true
        const claude = await findTool($, 'claude')
        if (!claude || !job) return false
        const o = await openView($, absDir(cwd) ?? '/', `${quote(claude)} attach ${quote(job)}`, true, worker)
        if (o.ref) views.set(worker, [...(views.get(worker) ?? []), o.ref])
        if (o.opened || o.cut) focusedAt.set(worker, now)
        if (o.cut) return toast($, `onscope: ${o.why} อาจยังเปิด ${worker} อยู่ จึงไม่เปิดที่อื่นซ้ำ`), true
        if (o.opened && o.opened !== 'orca' && o.orca !== undefined) toast($, `onscope: ${orcaRefused(o)}จึงเปิด ${worker} ${o.opened === 'cmux' ? 'ใน cmux' : 'ในหน้าต่าง Terminal ใหม่'} แทน`)
        return Boolean(o.opened)
      } finally {
        focusing.delete(worker)
      }
    },
  }
}

async function focusWorker($: EngineInterface, worker: string): Promise<boolean> {
  return (await targetAt($, await locateWorker($, worker))?.focus(worker)) ?? false
}

// Every toast is logged too: it is what the owner was told.
function toast($: EngineInterface, text: string) {
  void note($, 'toast', { text }).catch(() => undefined)
  return $.ui.toast(text)
}

const methodOf = (at: Where | undefined) => (at ? 'background' : 'none')

// A review item's key carries its mark, so a gate and a review item with the same words never share an answer.
const REVIEW_KEY = '[รีวิว] '
const keyOf = (q: Question) => `${q.worker}\n${q.review ? REVIEW_KEY : ''}${q.text}`
const workerOf = (key: string) => key.slice(0, key.indexOf('\n')) // the worker of a keyOf key
const textOf = (key: string) => key.slice(key.indexOf('\n') + 1).replace(REVIEW_KEY, '') // the words of a keyOf key, as q.text

// Answers to questions gone are dropped, and so are picks. An answered question whose own stamp (waiting_stamps:
// new when the worker took it out and asked it again, or reworded it) is newer than the answer's landing in the
// transcript is asked again (owner 2026-11-04). A worker writing its other questions, or this one word for word,
// keeps its stamp, so the answer stands. A thread without waiting_stamps stamps every question by waiting_at, as
// before. This narrows the owner's 2026-11-04 rule (the same words written anew are a new ask) to a new stamp, by the
// board card that asked for waiting_stamps. An answer stored by an older pane (no landed time) is never asked again.
// True when one went.
const reaskedKept: { worker: string; text: string }[] = [] // kept answers pruneAnswers dropped, for the poll to tell
const prunedPresses: { worker: string; what: string }[] = [] // held presses pruneAnswers dropped, for the poll to withdraw
function pruneAnswers(questions: Question[]): boolean {
  const live = new Map(questions.map(q => [keyOf(q), q]))
  let gone = false
  for (const [k, s] of answered) {
    const q = live.get(k)
    // A kept answer (not sent yet) to a question asked anew since the press answered the old ask: never sent, and the
    // owner is told (#420). Only by the question's own stamp: waiting_at moves whenever the worker rewrites its line.
    // The set's other questions go with it: the set's one text holds this question's old answer.
    const reasked = q && s.queued && q.stamped && (q.askedAt ?? 0) > s.at
    // A woken answer not found in its transcript lands at its wake, as every woken answer did before #596.
    const landed = s.seen ? s.landed : s.woken ? s.at : undefined
    if (q && !(landed !== undefined && (q.askedAt ?? 0) > landed) && !reasked) continue
    if (reasked) {
      reaskedKept.push({ worker: q.worker, text: s.text })
      for (const [o, t] of answered) if (o !== k && t.queued && t.text === s.text && workerOf(o) === q.worker) {
        if (t.what) prunedPresses.push({ worker: q.worker, what: t.what })
        forget(ANSWERS, o)
      }
    }
    if (s.queued && s.what) prunedPresses.push({ worker: workerOf(k), what: s.what })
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
  await Promise.all(([[ANSWERED_KEY, answered], [DRAFTS_KEY, drafts], [MERGES_KEY, merges], [DISMISSED_KEY, dismissed], [DONE_SINCE_KEY, doneSince], [LAST_LIVE_KEY, lastLiveIds], [OWN_SENT_KEY, ownSent]] as const)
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
    const keep = kind === 'req' ? !stems || stems.has(rest) : live.has(id) && live.get(id)! <= at && (kind === 'q' || workers.some(w => w.name === rest))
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
  for (const [k, v] of await pairs(OWN_SENT_KEY)) if (!ownSent.has(k) && Array.isArray(v)) ownSent.set(k, v.filter((t): t is string => typeof t === 'string').slice(-OWN_SENT_MAX))
  for (const [k, v] of await pairs(MERGES_KEY)) if (!merges.has(k) && typeof v === 'boolean') merges.set(k, v)
  for (const [k, v] of await pairs(DISMISSED_KEY)) if (!dismissed.has(k) && typeof v === 'number') dismissed.set(k, v)
  for (const [k, v] of await pairs(DONE_SINCE_KEY)) if (!doneSince.has(k) && typeof v === 'number') doneSince.set(k, v)
  for (const p of await pairs(LAST_LIVE_KEY)) if (isPair(p) && !lastLiveIds.has(p[0])) lastLiveIds.set(p[0], [p[1][0], p[1][1]])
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
    hints.pairs = found.flatMap(p => {
      const [a, b] = Array.isArray(p) ? [qs[p[0]], qs[p[1]]] : []
      return a && b && a.worker !== b.worker ? [`${keyOf(a)}\n\n${keyOf(b)}`] : []
    })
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
  // A twin whose own answer was already sent (not yet seen), or that the master's chat decided, is not answered twice.
  const targets = [q, ...twins.filter(t => !answered.has(keyOf(t)))].filter(x => !chatClosed(x))
  if (!targets.length) await note($, 'press.dropped', { stem: `answer:${keyOf(q)}`, why: 'every target already answered or decided in the master chat' })
  for (const x of targets) await answerOne($, x, x.text === q.text ? option : `${aboutOf(q)} → ${option}`, surface, asked)
}

// A question's item id in the pane, by its slot (slotOf): Button keys must be unique per question.
const itemId = (q: Question) => {
  const slot = slotOf(q)
  return slot ? `${q.worker}-${slot}` : q.worker
}
// The pane's focus ring, as ui.focus last moved it (the owner's Tab, arrows or click, or focusNext).
let focusAt: string | undefined
// #439 (lib/focus): each drawing's focus ring is kept, and when the held key's place in it moved, the focus is put
// back on that key once the drawing is in (a timer: a drawing's own hook cannot wait on it).
let ringKeys: string[] = []
function keepFocus($: EngineInterface, tree: unknown) {
  const was = ringKeys
  ringKeys = ringOf(tree)
  const key = movedIn(was, ringKeys, focusAt)
  if (key === undefined) return
  $.clock.after(0, () => {
    if (focusAt !== key) return // the owner moved it meanwhile
    void $.ui.focus({ requestId: PANE, key })
      .catch((err: unknown) => ({ deny: err instanceof Error ? err.message : String(err) }))
      .then((r: { deny?: unknown } | undefined) => note($, 'focus.kept', { key, from: was.indexOf(key), to: ringKeys.indexOf(key), ...(r?.deny ? { deny: r.deny } : {}) }))
      .catch(() => undefined)
  })
}

// After an answer lands (sent or held for its set), the focus goes to the next question still open: the same
// worker's set first (the ones after it, then before it), then the oldest of the rest
// (owner 2026-11-05). It lands on the first choice, or on อื่นๆ (which sends nothing) for an approval or a question
// with no choices, so a habitual Enter never approves or answers ไม่ทำ. `shown`: the questions drawn, oldest first. A pane not holding the keys refuses, and the move
// is no part of the answer, so neither a refusal nor a failure toasts: both are logged (focus.next) with the key.
// ทิ้ง moves it the same way (a dropped question is never the next one); เปลี่ยน moves it to that question's own first
// choice, open again to be picked (the เปลี่ยน chip itself is gone).
// Called at the press, it keeps where the focus was then and returns the step to run once the answer is done:
// when the owner moved the focus meanwhile (a send can take seconds), it stays where the owner put it.
// `again`: เปลี่ยน, so the search starts at the question itself, which is open again.
const focusNext = ($: EngineInterface, q: Question, shown: Question[], again = false) => {
  const ring = focusAt
  return () => moveFocus($, q, shown, ring, again)
}
async function moveFocus($: EngineInterface, q: Question, shown: Question[], ring: string | undefined, again: boolean) {
  const pending = (x: Question) => !answered.has(keyOf(x)) && !drafts.has(keyOf(x)) && !dropped(qId(x), qStamp(x)) && !chatClosed(x)
  const mine = shown.filter(x => sameSet(x, q))
  // Landed: sent, dropped, or held while others of its set are open. A set whose send failed keeps its picks held: stay.
  if (!again && !answered.has(keyOf(q)) && !dropped(qId(q), qStamp(q)) && !(drafts.has(keyOf(q)) && mine.some(pending))) return
  if (focusAt !== undefined && focusAt !== ring) return note($, 'focus.next', { worker: q.worker, skipped: 'owner moved', ring: focusAt })
  const at = Math.max(0, mine.indexOf(q))
  // An approval: a key of it that sends nothing, as the last draw's ring holds it: อื่นๆ, or on the phone, where อื่นๆ
  // folds, รายละเอียด (#618). One with neither drawn (a twin drawn under another's id) is passed over, since a refused
  // focus would stay by ring place, maybe on a choice.
  const keyFor = (x: Question) => x.approval ? [`ans-${itemId(x)}-other`, `details-q-${itemId(x)}`].find(k => ringKeys.includes(k)) : !x.options.length ? `ans-${itemId(x)}-other` : `ans-${itemId(x)}-0`
  const next = [...mine.slice(at),...mine.slice(0, at), ...shown.filter(x => !sameSet(x, q))].find(x => WORKER_NAME.test(x.worker) && pending(x) && keyFor(x))
  if (!next) return
  const key = keyFor(next)!
  const r:{ deny?: unknown } | undefined = await $.ui.focus({ requestId: PANE, key }).catch((err: unknown) => ({ deny: err instanceof Error ? err.message : String(err) }))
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
  if (!batch.length) return note($, 'press.dropped', { stem: `answer:${keyOf(q)}`, why: 'no picked question left to send' })
  // The owner answers this worker: its ข้อความ rows are seen (here, not in sendAnswer, which a limit wake uses too).
  await seeWorker($, q.worker)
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
  // sessions as a peer's, and workers refused or second-guessed those (2026-11-02). So the background worker is woken
  // with it as a user message (stop-then-wake), in the background: the owner stays in the master (owner decisions
  // 2026-11-02: the press is the owner's answer, approvals too).
  const { where: at, found, agent, old, adopted, session } = await findWorker($, q.worker)
  const target = targetAt($, at)
  // An adopted worker's live session and a loose thread's (no worker) is reached by its live id, as a message only: the questions' own
  // session, never another live one that shares its name (found by name, the last such thread wins; two such
  // threads' questions can share a set, so every one in the message must be that session's).
  const looseAt = adopted ? agent?.sessionId : !at && !old && q.loose === 'live' && q.session && agent?.sessionId === q.session && batch.every(x => x.session === q.session) ? q.session : undefined
  const { outcome, text, peer, peerFailed, older, handed, plain, replaced, boxed } = await sendAnswer($, q.worker, keys, said, at, target, agent, {}, undefined, approval, false, looseAt)
  if ((at || peer) && outcome === 'sent') {
    for (const k of keys) drafts.delete(k)
    // A woken answer may be sent again (ส่งซ้ำ): its question's other choices go with it, as a kept answer's do (#420).
    if (!peer) for (const x of batch) {
      const s = answered.get(keyOf(x))
      const choice = answerOf(x)
      const others = x.options.includes(choice) ? x.options.filter(o => o !== choice) : []
      if (s?.woken && others.length) answered.set(keyOf(x), { ...s, others, choice })
    }
    await keepAnswers($)
    $.ui.invalidate('ui.render')
    toast($, `${handed ? `onscope: ส่งคำตอบถึง ${q.worker} แล้ว เข้าเป็นข้อความของคุณใน session นั้น (${adopted ? 'session ของคุณที่ master รับเป็น worker' : 'session นั้นไม่ใช่ background worker'}): ${text}` : peer && !at ? `onscope: ส่งคำตอบเป็นข้อความถึง ${q.worker} แล้ว (${plain ? `${OLDER(q.worker)} จึงส่งเป็นข้อความธรรมดา` : adopted ? 'session ของคุณที่ master รับเป็น worker' : 'session นั้นไม่ใช่ background worker'}): ${text}` : peer && boxed ? `onscope: ${q.worker} กำลังทำงานอยู่ คำตอบอยู่ใน inbox ของมันแล้ว และส่งข้อความบอกให้อ่าน (อ่านได้ระหว่างงาน ถ้าตอบใหม่ก่อนมันอ่าน จะใช้คำตอบใหม่แทน): ${text}` : peer ? `onscope: ${q.worker} กำลังทำงานอยู่ ส่งคำตอบเป็นข้อความถึงมันแล้ว (เขียน inbox ไม่ได้ จึงถอนหรือแทนไม่ได้): ${text}` : `onscope: ตอบ ${q.worker} แล้ว: ${text}`}${replacedNote(q.worker, replaced)}`)
    return
  }
  // No session found, or a background worker busy (or its wake failed and can be tried again): the answer is kept,
  // not lost, and sent by the poll when the worker shows up again or is idle. A background worker is never stopped
  // mid-turn, nor while a background job runs (lib/wake.ts). A loose thread's question is keyed by its session's
  // name only while that runs, and an old terminal worker is never reached: neither is kept.
  // An adopted worker's closed session: reopened with the answer as its first prompt (reopen). Not opened: reopen said
  // why, and the answer is in the command it copied when it could not open a view; the question stays open. (A loose
  // thread's closed session draws no choices: its เปิดกลับมา reopens it first.)
  const shut = outcome === 'unreached' && adopted && !found && !peerFailed && !older ? session : undefined
  const D = shut && (await masterData($))
  if (shut && D) {
    // Read before the reopen: the resumed session may write the answer while openView still runs (seconds, with the
    // Terminal fallback), and an answer is looked for from `at` on.
    const now = await $.clock.now()
    if (!(await reopen($, D, shut, surface, { text, approval }))) return
    sentOwn(q.worker, text)
    for (const k of keys) (answered.set(k, { text, at: now, bg: shut, peer: true, approval }), drafts.delete(k))
    await keepAnswers($)
    $.ui.invalidate('ui.render')
    return
  }
  const open = outcome === 'open'
  const held = outcome === 'busy' || open
  if ((held || (outcome === 'unreached' && (!found || at))) && !q.loose && !old && !adopted) {
    const now = await $.clock.now()
    // from: where the transcript ended when it was kept, so the dedupe reads on from there however long it waits.
    const from = await transcriptSize($, q.worker, agent)
    const rows: { worker: string; what: string; choice: string; text: string }[] = []
    for (const x of batch) {
      const k = keyOf(x)
      const choice = answerOf(x)
      if (approval && x.approval && x.raw) rows.push({ worker: x.worker, what: x.raw, choice, text: said })
      const others = x.options.includes(choice) ? x.options.filter(o => o !== choice) : []
      answered.set(k, { text: said, at: now, seen: false, queued: true, approval, ...(x.approval && x.raw ? { what: x.raw } : {}), ...(others.length ? { others, choice } : {}), ...(from !== undefined ? { from } : {}), ...(held ? { held } : {}), ...(open ? { open } : {}), ...(at ? { bg: at.bg } : {}) })
      drafts.delete(k)
    }
    // #693: a held [อนุมัติ] press is on file now, so the worker's --approved sees it before it is delivered (one sent,
    // reopened or copied to paste proves itself in the worker's transcript). Each row carries its own question's
    // choice, read above before its draft went.
    await pressed($, rows)
    if (peerFailed) wakeBackoff.set(q.worker, { at: goodPolls + 1, misses: 1 })
    await note($, 'answer.queued', { worker: q.worker, text: said, ...(held ? { held } : {}), ...(open ? { open } : {}), approval })
    await keepAnswers($)
    $.ui.invalidate('ui.render')
    toast($, peerFailed
      ? `onscope: ส่งคำตอบเป็นข้อความถึง ${q.worker} ไม่สำเร็จ เก็บไว้แล้ว จะลองส่งอีกเอง หรือส่งเมื่อมันว่าง`
      : held || at
      ? `onscope: เก็บคำตอบไว้แล้ว ${keptWhy(q.worker, { held, open, bg: at?.bg })}`
      : `onscope: ยังหา session ของ ${q.worker} ไม่เจอ เก็บคำตอบไว้แล้ว จะส่งให้เองเมื่อ ${q.worker} กลับมา`)
    return
  }
  const copied = await $.ui.copy({ text, surface })
  toast($, `onscope: ${older ? OLDER(q.worker) : peerFailed ? `ส่งคำตอบเป็นข้อความถึง ${q.worker} ไม่สำเร็จ` : whyNot(outcome === 'dropped' ? 'unreached' : outcome, q.worker, at, { old, found, approval, adopted })}${copied.isCopied ? ' คัดลอกคำตอบแล้ว วางแล้วกด Enter ที่นั่น' : ` พิมพ์เองที่นั่น: ${text}`}`)
}

// The one case a reachable session's answer is still copied: its onscope takes no handover (handOver).
const OLDER = (worker: string) => `session ของ ${worker} ใช้ onscope รุ่นเก่าที่ยังรับคำตอบจาก pane ไม่ได้ (ไม่มีการตอบรับภายใน ${HANDOVER_ACK_MS / 1000} วินาที)`

// Wakes the background worker found at `at` with an answer; once delivered it is recorded under each of `keys`.
// A press and a queued answer's later send both go through here.
// still: for a kept answer, whether a key is still kept (not dropped with ทิ้ง meanwhile): read right before the send,
// which sends nothing when none is ('dropped'), and again after it, so a dropped key is never written back.
// A background worker that is busy gets an answer with no approval in it at once by a cross-session message (peerSend),
// which reaches a busy session in order (spike 1g): the brief takes the master's message as the owner's instruction.
// An approval waits for stop-then-wake: only a user-role message carries one, and a peer's never does.
// loose: an adopted worker's or a loose thread's live session (no background worker, so no `at`): any answer, an
// approval too, is handed over (handOver), and that session's onscope submits it as the owner's own prompt. One whose
// onscope is older takes no handover: an answer with no approval in it then goes as a plain message, and an approval
// is left unreached (older) for the caller to copy.
async function sendAnswer($: EngineInterface, worker: string, keys: string[], said: string, at: Where | undefined, target: Target | undefined, agent: Agent | undefined, logged: Record<string, unknown> = {}, still?: (k: string) => boolean, approval = true, stopShell = false, loose?: string) {
  const text = said.trim()
  const now = await $.clock.now()
  if (still && !keys.some(still)) {
    await note($, 'delivery', { what: 'answer', ...logged, worker, method: methodOf(at), outcome: 'dropped', text })
    return { outcome: 'dropped' as const, text }
  }
  sentOwn(worker, text)
  let box: Box | undefined
  // Where a woken answer is looked for from (lookNow): its transcript's size before the wake.
  let from = at?.bg ? await transcriptSize($, worker, agent) : undefined
  let outcome: WakeOutcome = target ? await target.send(text, stopShell) : 'unreached'
  // Not while this pane stops and wakes that session itself (waking): the message would reach a process being stopped.
  const to = outcome === 'busy' && at && !waking.has(at.bg) ? at.bg : outcome === 'unreached' && !at ? loose : undefined
  const hand = Boolean(to && !at && (!still || keys.some(still)))
  const byPeer = hand || Boolean(to && !approval && (!still || keys.some(still)))
  // With nothing to wake, only the message is a delivery: one line for it, not an 'unreached' before it (master review 6).
  if (target || !byPeer) await note($, 'delivery', { what: 'answer', ...logged, worker, method: methodOf(at), outcome, text })
  let peer = false
  let peerFailed = false
  let older = false
  let handed = false
  if (to && byPeer) {
    from ??= await transcriptSize($, worker, agent)
    // #628: a busy background worker's answer is first a line in its inbox, and the message only the nudge naming it,
    // never the words: a later answer then replaces this one unread. Written only here, where the nudge goes: an
    // answer woken with its words, or kept for a later wake, leaves no line; a loose or adopted session's goes by
    // handover (hand: a loose session has no `at`), as before.
    if (!hand && keys.length) box = await inboxAnswer($, worker, keys, text)
    let r: PeerSent = hand ? await handOver($, to, text) : await peerSend($, to, box?.nudge ?? text)
    // A nudge that did not go: its new line is withdrawn (the pane's read line), so the kept answer, or the one the
    // owner then cancels, never reaches the worker unasked.
    if (box?.fresh && !hand && !r.isDelivered) {
      await writePrivate($, box.file, readLine({ id: box.id, at: await $.clock.now() }), true).catch(() => undefined)
      box = undefined
    }
    const taken = !hand || r.taken === true
    handed = hand && taken && r.isDelivered
    await note($, 'delivery', { what: 'answer', ...logged, worker, method: hand ? 'handover' : 'peer', outcome: r.isDelivered && taken ? 'sent' : 'unreached', text, ...(r.reason ? { reason: r.reason } : {}), ...(r.isDelivered && !taken ? { older: true } : {}) })
    // Delivered, yet no onscope there took it: an older onscope. No approval in it: the answer as a plain message.
    if (r.isDelivered && !taken) {
      older = true
      r = approval ? { isDelivered: false } : await peerSend($, to, text)
      if (!approval) await note($, 'delivery', { what: 'answer', ...logged, worker, method: 'peer', outcome: r.isDelivered ? 'sent' : 'unreached', text, ...(r.reason ? { reason: r.reason } : {}) })
    }
    if (r.isDelivered) {
      outcome = 'sent'
      peer = true
    } else if (!older || !approval) peerFailed = true
  }
  // A peer message is queued at the worker, not yet read; a woken answer may not have run (#596): both are looked for
  // in its transcript.
  const state: Partial<Sent> = peer ? { peer, ...(box && !handed ? { inbox: box.id } : {}) } : { woken: true }
  const bg = peer ? to : at?.bg
  // A kept answer's others and choice stay with it, for a ส่งซ้ำ's newer-answer check (#420).
  if (bg && outcome === 'sent') for (const k of still ? keys.filter(still) : keys) {
    const was = answered.get(k)
    answered.set(k, { text, at: now, from, bg, ...state, approval, ...(was?.others ? { others: was.others, choice: was.choice } : {}), ...(was?.what ? { what: was.what } : {}), ...(was ? { pressedAt: was.pressedAt ?? was.at } : {}) })
  }
  return { outcome, text, peer, peerFailed, older: older && approval, handed, plain: older && peer, replaced: box?.replaced, boxed: Boolean(box) }
}

// #628: the inbox line of an answer (mods/lib/pane-delivery.mjs answerLine), before its nudge is sent. The same words
// for the same questions, still unread and superseded by no later line (a ส่งซ้ำ), keep their line. replaced: an
// earlier answer to these questions the worker already read (not one the pane withdrew), which this one cannot
// replace. fresh: the line was written now. Undefined when the line cannot be written: the answer then goes as before,
// its words in the message.
type Box = { id: string; file: string; nudge: string; fresh?: boolean; replaced?: { text: string; read: string } }
const inboxPath = (D: string, worker: string) => `${D}/inbox/${worker}.jsonl`
async function inboxAnswer($: EngineInterface, worker: string, keys: string[], text: string): Promise<Box | undefined> {
  const D = await dataDir($)
  if (!D || !WORKER_NAME.test(worker)) return undefined
  const file = inboxPath(D, worker)
  const before = paneAnswers(await $.fs.read(file).catch(() => ''))
  const nudge = (id: string) => answerNudge(`node ${D}/bin/worker.mjs`, worker, id)
  const last = before.findLast(a => a.question.length === keys.length && keys.every(k => a.question.includes(k)))
  const covered = last && before.slice(before.indexOf(last) + 1).some(a => last.question.every(k => a.question.includes(k)))
  if (last && last.read === null && last.text === text && !covered) return { id: last.id, file, nudge: nudge(last.id) }
  const old = before.findLast(a => a.text !== text && a.question.length > 0 && a.question.every(k => keys.includes(k)))
  const now = await $.clock.now()
  const id = `m-${now}-${crypto.randomUUID().slice(0, 6)}`
  try {
    await writePrivate($, file, answerLine({ id, at: now, text, question: keys }), true)
  } catch {
    return undefined
  }
  return { id, file, nudge: nudge(id), fresh: true, ...(old?.read && old.readBy !== PANE_FROM ? { replaced: { text: old.text, read: old.read } } : {}) }
}
// When the worker read a nudged answer's inbox line (epoch ms), from that worker's inbox text; undefined while unread.
const readAt = (box: string | null | undefined, id: string) => {
  const r = paneAnswers(box ?? '').find(a => a.id === id)?.read
  const t = r ? Date.parse(r) : NaN
  return Number.isFinite(t) ? t : undefined
}
// The pane's plain words for an earlier answer the worker read before a new one (#628).
const replacedNote = (worker: string, r: { text: string; read: string } | undefined) =>
  r ? ` · คำตอบเดิม "${clean(r.text).slice(0, 60)}" ${worker} อ่านไปแล้วเมื่อ ${clock(Date.parse(r.read))} จึงอาจทำตามคำตอบเดิมไปแล้ว` : ''

// The answer as a cross-session message to a background session, from the pane (the master's own session).
type PeerSent = { isDelivered: boolean; reason?: string; taken?: boolean }
async function peerSend($: EngineInterface, session: string, text: string): Promise<PeerSent> {
  return $.session.send({ to: { sessionId: session }, text }).catch((err: unknown) => ({ isDelivered: false, reason: err instanceof Error ? err.message : String(err) }))
}

// A handover (owner 2026-11-16: an answer through the master is the owner's own, approvals too): a cross-session
// message is a peer's, which never carries an approval, and Claude Code 2.1.325 stamps no sender a receiver could
// trust (no verifiedPeerPid, probed). So the answer is written to a single-use record in onscope's data folder, a
// file only this user writes, as the other file gates are, and only `ONSCOPE-ANSWER <nonce>` goes as the message.
// The onscope in the session it names takes the record (takeAnswer) and submits its text as the owner's own prompt.
// The record (its format sent to master-approvals for docs/formats.md, Handover records):
//   <data>/deliveries/<nonce>.json  {"v":1,"to":"<session id>","text":"<the answer>","at":<epoch ms>,"by":"master-pane"}
// renamed to <nonce>.taken by the receiver (that is the pane's ack), deleted once its prompt is submitted; void
// HANDOVER_TTL_MS after `at`. No ack within HANDOVER_ACK_MS: an older onscope there, and the record is withdrawn
// (taken: false); one taken meanwhile counts as taken. Just before the submit the receiver appends its pane delivery
// line (docs/formats.md), which safety-confirm needs to count the answer as the owner's yes.
const HANDOVER = 'deliveries'
const HANDOVER_ACK_MS = 5_000
const HANDOVER_TTL_MS = 60_000
const HANDOVER_LINE = /ONSCOPE-ANSWER ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/
// A record for `session`, as `<nonce><end>`: `.json` to be taken, `.taken` for an answer that session gets as its
// first prompt (เปิดกลับมา with an answer). Its nonce and path.
async function writeHandover($: EngineInterface, session: string, text: string, end: '.json' | '.taken') {
  const D = await dataDir($)
  if (!D) throw new Error('no onscope data folder')
  const nonce = crypto.randomUUID()
  const path = `${D}/${HANDOVER}/${nonce}${end}`
  await replacePrivate($, path, JSON.stringify({ v: 1, to: session, text, at: await $.clock.now(), by: 'master-pane' }))
  return { nonce, path }
}
// The one mover of handover records, inside <data>/deliveries only: renamed to `to`, or removed with none. True when
// it ran (a rename fails once the other side moved the record first).
async function moveRecord($: EngineInterface, from: string, to?: string): Promise<boolean> {
  if (![from, to ?? from].every(p => p.includes(`/${HANDOVER}/`) && !p.includes('..'))) return false
  const r = await $.process.run(to ? ['/bin/mv', from, to] : ['/bin/rm', '-f', from], { timeoutMs: 5_000 }).catch(() => undefined)
  return r?.exitCode === 0
}
async function handOver($: EngineInterface, session: string, text: string): Promise<PeerSent> {
  let nonce: string, path: string
  try {
    ;({ nonce, path } = await writeHandover($, session, text, '.json'))
  } catch (err) {
    return { isDelivered: false, reason: err instanceof Error ? err.message : String(err) }
  }
  const r = await peerSend($, session, `ONSCOPE-ANSWER ${nonce} (an answer from the onscope master pane, taken by onscope in this session)`)
  if (!r.isDelivered) return (await moveRecord($, path), r)
  for (let waited = 0; ; waited += 250) {
    if (!(await $.fs.exists(path).catch(() => true))) return { isDelivered: true, taken: true }
    if (waited >= HANDOVER_ACK_MS) break
    await $.clock.sleep(250)
  }
  // Withdrawn by a rename, which fails when the receiver took it first.
  if (!(await moveRecord($, path, `${path}.void`))) return { isDelivered: true, taken: true }
  await moveRecord($, `${path}.void`)
  return { isDelivered: true, taken: false }
}

// The receiver, in every session (the session.receive hook): `ONSCOPE-ANSWER <nonce>` from a peer whose record names
// this session and is in its window is taken (renamed, so it is used once) and its text submitted as the owner's own
// prompt; the line is consumed. Anything else is not taken (undefined) and goes on untouched: the pane then withdraws
// the record and copies the answer.
async function takeAnswer($: EngineInterface, e: SessionReceiveInput): Promise<{ consumed: string } | undefined> {
  if (e.origin.kind !== 'peer' && e.origin.kind !== 'peer-send-message') return undefined
  const m = HANDOVER_LINE.exec(peerBody(e.origin as PeerOrigin, e.text) ?? e.text)
  const D = m && (await dataDir($))
  if (!m || !D) return undefined
  const path = `${D}/${HANDOVER}/${m[1]}.json`
  const rec = await $.fs.read(path).then(t => JSON.parse(t) as { to?: unknown; text?: unknown; at?: unknown }, () => undefined)
  const age = (await $.clock.now()) - (typeof rec?.at === 'number' ? rec.at : -Infinity)
  if (!rec || rec.to !== (await $.session.id()) || typeof rec.text !== 'string' || !rec.text || !(age >= 0 && age <= HANDOVER_TTL_MS)) return undefined
  const taken = `${D}/${HANDOVER}/${m[1]}.taken`
  if (!(await moveRecord($, path, taken))) return undefined
  // The gate's proof that this prompt is the pane's delivery, naming this session's worker (null for a loose one). A
  // failed write still submits: the answer arrives, and an approval in it just does not count, so its question stays open.
  const reg = await readWorkers($, D)
  const worker = Array.isArray(reg) ? (reg.find(w => w.session === rec.to)?.name ?? null) : null
  const line = deliveryLine({ at: await $.clock.now(), session: rec.to, text: rec.text, worker })
  await writePrivate($, `${D}/${PANE_DELIVERIES}`, line, true).catch(() => undefined)
  // Not awaited: it resolves once the prompt has run, and this hook would hold the delivery that long.
  void $.prompt.submit({ text: rec.text, asUser: true }).catch(() => undefined).finally(() => moveRecord($, taken))
  return { consumed: 'onscope: an answer from the master pane, submitted as the owner\'s prompt' }
}

// An answer not yet seen in its worker's transcript (a cross-session message not yet read) is looked for STUCK_MS
// after the send, by the poll too (a closed pane still brings its question back), each miss doubling the wait up to
// LOOK_MAX_MS, one read per worker a pass. True when one changed.
const LOOK_MAX_MS = 60_000
const lookGap = (misses: number) => Math.min(LOOK_MAX_MS, STUCK_MS * 2 ** misses)
// One pass at a time: the poll and a draw both call it.
let looking: Promise<boolean> | undefined
const lookForAnswers = ($: EngineInterface): Promise<boolean> => (looking ??= lookNow($).finally(() => (looking = undefined)))
async function lookNow($: EngineInterface): Promise<boolean> {
  if (!ANSWERS.sent.size) return false // nothing sent to look for: no clock read on a quiet poll (#411)
  const now = await $.clock.now()
  let changed = false
  // What is due. Each worker's tail is read once, all at the same time.
  const t = ANSWERS
  const due = [...t.sent].flatMap(([k, s]) => {
    const last = t.looks.get(k)
    const regular = now - (last?.at ?? s.at) >= (last ? lookGap(last.misses) : STUCK_MS)
    return !s.seen && !s.queued && regular ? [{ k, s, last, worker: workerOf(k) }] : []
  })
  const workers = [...new Set(due.map(d => d.worker))]
  const tails = new Map(workers.map((w, i) => [w, i]))
  // From the earliest send due for that worker; any send without an offset (stored by an older pane) reads the tail.
  const fromOf = (w: string) => {
    const froms = due.filter(d => d.worker === w).map(d => d.s.from)
    return froms.every(f => f !== undefined) ? Math.min(...(froms as number[])) : undefined
  }
  const read = await Promise.all(workers.map(w => transcriptTail($, w, fromOf(w))))
  // #628: a nudged answer is in the worker's inbox; it is seen once the worker marked its line read.
  const D = due.some(d => d.s.inbox) ? await dataDir($) : undefined
  const boxes = new Map(await Promise.all([...new Set(due.filter(d => d.s.inbox).map(d => d.worker))].map(async w => [w, D ? await $.fs.read(inboxPath(D, w)).catch(() => null) : null] as const)))
  for (const { k, s, last, worker } of due) {
    const tail = read[tails.get(worker)!]
    const landed = s.inbox ? readAt(boxes.get(worker), s.inbox) : delivered(tail, s, s.approval !== true && !s.woken) // an approval or a woken answer only as a user message
    const seen = landed !== undefined
    await note($, 'transcript.check', { what: 'answer', worker, text: s.text, found: seen, transcript: tail === null ? 'no running session' : tail === undefined ? 'unreadable' : 'read', misses: seen ? 0 : (last?.misses ?? 0) + 1 })
    t.looks.set(k, { at: now, misses: seen ? 0 : (last?.misses ?? 0) + 1 })
    if (seen === s.seen) continue
    // Written over what is there now: a send during the read changed it, and that wins.
    const cur = t.sent.get(k)
    if (cur?.at !== s.at || cur.text !== s.text) continue
    t.sent.set(k, { ...cur, ...(seen ? { seen, landed } : { seen }) })
    changed = true
  }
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
// stop-shell: the owner pressed หยุด shell แล้วส่ง on a held answer: as ส่งซ้ำ, and a session whose turn has ended with
// only a background shell running is stopped first (lib/wake.ts shellOnly).
async function deliverQueued($: EngineInterface, worker: string, trigger: 'poll' | 'resend' | 'stop-shell'): Promise<boolean> {
  if (delivering.has(worker)) {
    if (trigger === 'stop-shell') toast($, `onscope: กำลังส่งคำตอบที่ค้างไว้ให้ ${worker} อยู่ ยังไม่ได้หยุดอะไร กดอีกครั้งเมื่อเสร็จ`)
    return false
  }
  delivering.add(worker)
  try {
    queuedTried.set(worker, goodPolls)
    const waiting = () => [...answered].filter(([k, s]) => s.queued && workerOf(k) === worker)
    if (!waiting().length) return false
    const { where: at, found, agent, old, adopted } = await findWorker($, worker)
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
      // A kept answer goes with the time it was pressed, so a worker that got another answer meanwhile can order them
      // (#420); an approval goes word for word, as safety-confirm and the worker's approval check match its text.
      // The words are fixed at the first try and kept: a retry after midnight sends, and looks for, the same words.
      const said = approval ? text : (keys.map(k => answered.get(k)!.said).find(Boolean) ?? text + pressedMark(clockOn(since, await $.clock.now())))
      if (!approval) for (const k of keys) answered.set(k, { ...answered.get(k)!, said })
      const landed = delivered(tail, { text, at: since }, !approval) ?? (approval ? undefined : delivered(tail, { text: said, at: since }, true))
      if (landed !== undefined) {
        for (const k of keys) answered.set(k, { ...answered.get(k)!, queued: undefined, held: undefined, open: undefined, seen: true, landed })
        await note($, 'delivery', { what: 'answer', queued: true, trigger, worker, method: methodOf(at), outcome: 'already there', text })
        landedHere = true
        continue
      }
      // A newer answer for each question of it reached the worker meanwhile: this one is dropped, never sent after
      // them, and its questions are open again in the pane. Each question is read on its own, with its own choice; a
      // set with one question still unanswered goes, with its press time.
      const mine = [...(ownSent.get(worker) ?? []), ...[...answered].filter(([k]) => workerOf(k) === worker).map(([, s]) => s.text)]
      const newers = keys.map(k => answered.get(k)!).map(s => (s.others?.length && s.choice ? newerAnswer(tail, { choice: s.choice, at: s.at }, s.others, mine) : undefined))
      const newer = newers.every(n => n) ? newers.at(-1) : undefined
      if (newer) {
        await withdraw($, worker, keys)
        for (const k of keys) forget(ANSWERS, k)
        await note($, 'delivery', { what: 'answer', queued: true, trigger, worker, method: methodOf(at), outcome: 'superseded', text, newer: newer.text })
        await keepAnswers($)
        $.ui.invalidate('ui.render')
        toast($, `onscope: ไม่ส่งคำตอบ "${text}" ที่ค้างไว้ให้ ${worker} เพราะมีคำตอบใหม่กว่าถึงแล้ว (${clock(newer.at)}: ${aboutOf(newer)}) ถ้ายังต้องการคำตอบเดิม กดตอบใหม่ได้`)
        continue
      }
      // #1159 review: a kept [อนุมัติ] answer pressed over an hour ago approves nothing any more (worker.mjs --approved
      // refuses it): it is withdrawn and its question is open again, never delivered late to read as a press made now.
      // Round 5: it stops LATE_MARGIN_MS before the hour, so the woken session's prompt still lands inside the hour
      // worker.mjs reads as this press's late delivery, never past it as a new press.
      const pressedAt = Math.min(...keys.map(k => answered.get(k)!.pressedAt ?? answered.get(k)!.at))
      if (approval && (await $.clock.now()) - pressedAt >= RELAY_MS - LATE_MARGIN_MS) {
        await withdraw($, worker, keys)
        for (const k of keys) forget(ANSWERS, k)
        await note($, 'delivery', { what: 'answer', queued: true, trigger, worker, method: methodOf(at), outcome: 'expired', text })
        await keepAnswers($)
        $.ui.invalidate('ui.render')
        toast($, `onscope: ไม่ส่งคำตอบอนุมัติ "${text}" ที่ค้างไว้ให้ ${worker} เพราะกดไว้เกือบหนึ่งชั่วโมงแล้ว ส่งไปตอนนี้จะหมดอายุก่อนใช้ได้ คำถามเปิดให้กดตอบใหม่แล้ว`)
        continue
      }
      const { outcome, peerFailed, older } = await sendAnswer($, worker, keys, said, at, target, agent, { queued: true, trigger }, k => answered.get(k)?.queued === true && answered.get(k)!.text === text, approval, trigger === 'stop-shell', adopted ? agent?.sessionId : undefined)
      if (outcome === 'dropped') continue
      if ((outcome === 'busy' || outcome === 'open') && !waits) waits = { why: keptWhy(worker, { held: true, open: outcome === 'open' }, outcome === 'busy' && shellHeld.has(worker) && trigger !== 'stop-shell'), since }
      if (at && outcome === 'sent') (sent++, wakeBackoff.delete(worker), shellHeld.delete(worker))
      // An adopted worker's open session took it as a message, as a press sends it (sendAnswer keeps it as sent).
      else if (adopted && outcome === 'sent') sent++
      else if (outcome === 'busy' || outcome === 'open' || (at && outcome === 'unreached')) {
        // A background worker busy again or open in a terminal, or a wake to try again: still kept, tried at a later poll.
        for (const k of keys) {
          const s = answered.get(k)
          if (s?.queued) answered.set(k, { ...s, held: outcome !== 'unreached' || undefined, open: outcome === 'open' || undefined, ...(at ? { bg: at.bg } : {}) })
        }
        // A failed wake, or a cross-session message refused: tried again after fewer and fewer listings.
        if (outcome === 'unreached' || peerFailed) {
          const misses = (wakeBackoff.get(worker)?.misses ?? 0) + 1
          wakeBackoff.set(worker, { at: goodPolls + Math.min(32, 2 ** (misses - 1)), misses })
        }
      } else if (found || at || old || adopted) {
        // Not to be retried (a copy forked, a wake unconfirmed), or found but no background worker (a loose thread's
        // session, an old terminal worker, an adopted one open or closed): as a press there does, the answer is copied
        // for the owner to paste, and it is kept no more, so the poll never retries it unseen. What is pasted proves itself.
        await withdraw($, worker, keys)
        for (const k of keys) forget(ANSWERS, k)
        await keepAnswers($)
        $.ui.invalidate('ui.render')
        const copied = await $.ui.copy({ text, surface: lastSurface })
        toast($, `onscope: ${older ? OLDER(worker) : whyNot(outcome, worker, at, { old, found, adopted, approval })}${copied.isCopied ? ' คัดลอกคำตอบที่ค้างไว้แล้ว วางแล้วกด Enter ที่นั่น' : ` พิมพ์เองที่นั่น: ${text}`}`)
      }
    }
    if (size !== undefined && tail !== undefined && !landedHere) dedupeAt.set(worker, size)
    if (sent || landedHere) {
      await keepAnswers($)
      $.ui.invalidate('ui.render')
      toast($, sent ? `onscope: ส่งคำตอบที่ค้างไว้ให้ ${worker} แล้ว` : `onscope: คำตอบที่ค้างไว้ถึง ${worker} แล้ว ไม่ส่งซ้ำ`)
    } else if (trigger === 'stop-shell' && waits) {
      // Pressed, yet not stopped: it reads mid-turn (or open) now, and a turn is never stopped.
      shellHeld.delete(worker)
      $.ui.invalidate('ui.render')
      toast($, `onscope: ไม่ได้หยุด ${worker} เพราะตอนนี้ไม่ได้เหลือแค่ shell เบื้องหลังแล้ว (${waits.why}) คำตอบยังเก็บไว้ตั้งแต่ ${clock(waits.since)}`)
    } else if (trigger === 'stop-shell') {
      // Pressed, nothing sent and no reason above (the stop or the wake failed, or no session found): never silent.
      toast($, `onscope: ยังส่งให้ ${worker} ไม่ได้ (${found || at ? `ปลุก session ของ ${worker} ไม่สำเร็จ` : `หา session ของ ${worker} ไม่เจอ`}) คำตอบยังเก็บไว้ จะลองส่งให้อีกเอง`)
    } else if (trigger === 'resend' && waits) {
      // ส่งซ้ำ on a held answer (an approval to a busy worker): it says why it waits, never a silent press.
      toast($, `onscope: ยังไม่ส่ง เก็บไว้ตั้งแต่ ${clock(waits.since)} เพราะ ${waits.why}${waiting().some(([, s]) => keptApproval(s)) ? ' (คำตอบอนุมัติต้องรอ worker ว่างก่อน)' : ''}`)
    } else if (trigger === 'resend' && !found) toast($, `onscope: ยังหา session ของ ${worker} ไม่เจอ คำตอบยังเก็บไว้ จะส่งให้เองเมื่อ ${worker} กลับมา`)
    return sent > 0
  } finally {
    delivering.delete(worker)
  }
}

// ส่งซ้ำ on a decision the master's chat recorded but could not deliver (#425): its recorded words are kept as an
// approval answer and sent the way a kept answer is (deliverQueued: word for word, and never twice when they are
// already in the worker's session).
// at: the record's own time, so the dedupe also finds the first wake's words had they landed after all.
async function resendRecorded($: EngineInterface, q: Question, chat: ChatDecision) {
  const key = keyOf(q)
  if (answered.has(key) || chat.unsent === undefined) return
  answered.set(key, { text: chat.unsent, at: chat.at, seen: false, queued: true, approval: true })
  await note($, 'answer.resend-recorded', { worker: q.worker, question: q.text })
  await keepAnswers($)
  $.ui.invalidate('ui.render')
  await deliverQueued($, q.worker, 'resend')
}

// ส่งซ้ำ on a woken answer not seen in its transcript: it and the questions it answered are kept again and go now. The
// owner's press says that wake was lost: kept, not woken, it no longer holds the session's next wake.
async function requeue($: EngineInterface, key: string) {
  const s = answered.get(key)
  if (!s?.woken || s.seen !== false) return
  const worker = workerOf(key)
  for (const [k, v] of [...answered]) if (v.woken && v.seen === false && v.text === s.text && workerOf(k) === worker) answered.set(k, { ...v, woken: undefined, queued: true })
  await note($, 'answer.resend-woken', { worker, text: s.text })
  await keepAnswers($)
  $.ui.invalidate('ui.render')
  await deliverQueued($, worker, 'resend')
}
// #693: the owner's [อนุมัติ] presses (a choice) or their withdrawal (none) in pane-presses.jsonl, which worker.mjs
// --approved reads. A failed write loses nothing the pane holds: the press still counts once delivered.
async function pressed($: EngineInterface, rows: { worker: string; what: string; choice?: string; text?: string }[]) {
  const D = rows.length ? await masterData($) : undefined
  if (!D) return
  const at = await $.clock.now()
  return writePrivate($, `${D}/${PANE_PRESSES}`, rows.map(r => pressLine({ at, ...r })).join(''), true).then(() => true, () => false)
}
// A held [อนุมัติ] press dropped unsent (dropped, superseded, re-asked, or handed to the owner to paste) is withdrawn
// too. A withdraw line that cannot be written leaves the press valid for the hour: the owner is told to tell the worker.
async function withdrawn($: EngineInterface, rows: { worker: string; what: string }[]) {
  if (!rows.length || (await pressed($, rows)) !== false) return
  for (const worker of new Set(rows.map(r => r.worker))) {
    await note($, 'answer.withdraw-failed', { worker })
    toast($, `onscope: ถอนคำตอบของ ${worker} ไม่สำเร็จ บอก ${worker} ตรงๆ`)
  }
}
const withdraw = ($: EngineInterface, worker: string, keys: string[]) =>
  withdrawn($, keys.flatMap(k => { const what = answered.get(k)?.what; return what ? [{ worker, what }] : [] }))
// ทิ้ง on a queued answer: it is not sent, and its question can be answered again.
async function dropQueued($: EngineInterface, key: string) {
  const s = answered.get(key)
  if (!s?.queued && !s?.peer) return
  const worker = workerOf(key)
  const gone = [...answered].filter(([k, v]) => (v.queued || v.peer) && !v.seen && v.text === s.text && workerOf(k) === worker)
  for (const [k] of gone) forget(ANSWERS, k)
  const whats = gone.flatMap(([, v]) => (v.what ? [v.what] : []))
  await withdrawn($, whats.map(what => ({ worker, what })))
  // The worker's --approved may have taken the press already (#693): that decision stands, so the owner is told. Read
  // against each withdrawn row's own press time: a send since moved `at` to the delivery, the worker may have taken it
  // while busy, and rows of the same words can be presses on different questions at different times.
  // #820: a file that is there but cannot be read is not "not used": the owner is told it could not be checked. Limit:
  // a record the worker writes after this read (it read the press just before the withdraw line) is used unseen here.
  const M = whats.length ? await masterData($) : undefined
  const approvals = M && `${M}/approvals.jsonl`
  const text = approvals ? await $.fs.read(approvals).catch(() => null) : ''
  const unread = text === null ? await $.fs.exists(approvals!).catch(() => true) : false
  const used = (text ?? '').split('\n').some(l => { try { const r = JSON.parse(l); return r?.worker === worker && r.promptSource === 'pane-press' && gone.some(([, v]) => v.what && v.what === r.what && Date.parse(r.at) >= (v.pressedAt ?? v.at)) } catch { return false } })
  if (used) toast($, `onscope: ${worker} ใช้คำตอบ "${clean(s.text).slice(0, 60)}" ไปแล้ว (--approved บันทึกแล้ว) ถอนไม่ได้ ถ้าจะเปลี่ยนใจ บอก ${worker} ตรงๆ`)
  else if (unread) toast($, `onscope: ถอนแล้ว แต่ตรวจไม่ได้ว่า ${worker} รับคำตอบ "${clean(s.text).slice(0, 60)}" ไปก่อนหรือยัง (อ่าน approvals.jsonl ไม่ได้) ถ้าจะเปลี่ยนใจ บอก ${worker} ตรงๆ`)
  await note($, 'answer.unqueued', { worker, text: s.text, ...(s.peer ? { peer: true } : {}) })
  const D = s.peer && s.inbox ? await dataDir($) : undefined
  const readMs = D && s.inbox ? readAt(await $.fs.read(inboxPath(D, worker)).catch(() => null), s.inbox) : undefined
  if (s.peer && s.inbox && readMs === undefined) toast($, `onscope: ตอบข้อนี้ใหม่ได้แล้ว ${worker} ยังไม่ได้อ่านคำตอบเดิมใน inbox คำตอบใหม่ที่ตอบครบทุกข้อของคำตอบเดิมจะใช้แทน และมันจะอ่านแค่คำตอบใหม่`)
  else if (s.peer && readMs !== undefined) toast($, `onscope: ตอบข้อนี้ใหม่ได้แล้ว แต่ ${worker} อ่านคำตอบเดิม "${clean(s.text).slice(0, 60)}" ไปแล้วเมื่อ ${clock(readMs)} ถอนไม่ได้ ถ้าจะเปลี่ยนใจ บอกในคำตอบใหม่ว่าใช้แทนข้อเดิม`)
  else if (s.peer) toast($, `onscope: ตอบข้อนี้ใหม่ได้แล้ว ข้อความเดิมส่งถึง ${worker} ไปแล้วและถอนไม่ได้ ถ้าจะเปลี่ยนใจ บอกในคำตอบใหม่ว่าใช้แทนข้อเดิม`)
  await keepAnswers($)
  $.ui.invalidate('ui.render')
}

// The question an answer names: its first 80 characters.
const aboutOf = (q: Pick<Question, 'text'>) => ([...q.text].length > 80 ? `${[...q.text].slice(0, 79).join('')}…` : q.text).replace(/[\r\n]+/g, ' ')

// อื่นๆ: a background worker has no prompt box the pane types into, so `@<worker> question → ` goes into the master's
// own box, and what the owner types after it is sent as a reply (forwardReply: stop-then-wake), tied to its question
// (owner 2026-11-03: with several questions open, a bare reply did not say which it answered). Any other session (a
// loose thread's, an old terminal worker) gets the line copied, to paste there.
// The choices already picked for the other questions of its set go in first, so nothing picked is lost.
async function otherIn($: EngineInterface, q: Question, surface: RenderSurface, asked: Question[]) {
  const picked = asked.filter(x => sameSet(x, q) && x !== q && drafts.has(keyOf(x)))
  const line = [...picked.map(x => `${aboutOf(x)} → ${drafts.get(keyOf(x))}`), `${aboutOf(q)} → `].join(' ;; ')
  // An adopted worker is answered as answerOne answers it: open, the reply goes through the master's box and the pane
  // hands it over (forwardReply), an approval too; a closed session is copied, with why.
  const { where: at, adopted, found } = await findWorker($, q.worker)
  const approval = [q, ...picked].some(x => Boolean(x.approval))
  const box = Boolean(at) || (adopted && found)
  if (box) await answer($, `@${q.worker} ${line}`)
  await note($, 'delivery', { what: 'other', worker: q.worker, method: methodOf(at), outcome: box ? 'master-box' : 'copied', text: line, ...(adopted ? { adopted } : {}) })
  if (box && picked.length) {
    for (const x of picked) drafts.delete(keyOf(x))
    await keepAnswers($)
  }
  if (box) return
  const copied = await $.ui.copy({ text: line, surface })
  if (adopted) return void toast($, `onscope: ${whyNot('unreached', q.worker, undefined, { adopted, found, approval })}${copied.isCopied ? ` คัดลอก "${line}" แล้ว วางที่ session นั้นก่อนพิมพ์คำตอบ` : ` พิมพ์ที่ session นั้น: ${line}`}`)
  toast($, copied.isCopied ? `onscope: pane ส่งถึง ${q.worker} ไม่ได้ (ไม่ใช่ background worker หรือยังไม่ได้ผูก session) คัดลอก "${line}" แล้ว วางที่ session ของมันก่อนพิมพ์คำตอบ` : `onscope: pane ส่งถึง ${q.worker} ไม่ได้ (ไม่ใช่ background worker หรือยังไม่ได้ผูก session) พิมพ์ที่ session ของมัน: ${line}`)
}

// เปิดกลับมา: a question whose session is closed. The session is resumed in a new cmux workspace in its
// own folder (the cwd its transcript records), in bypassPermissions like the owner's sessions; once it
// runs, its question can be answered in that session (it is no background worker the pane wakes), and a pressed
// choice goes to it as a message (an approval is copied to paste there).
// answer: a choice pressed on a closed session's question (answerOne): the session is reopened with it as its first
// prompt, the owner's own words in the owner's own terminal; an approval's goes with a `.taken` handover record
// (writeHandover), for that session's confirm gate to tell it from text the session made up (the gate's side is
// master-approvals' part: until it reads the record, the record is left in place). Found running after
// all, it is handed over instead. True when the answer went (opened, or handed over).
type Reopened = { text: string; approval: boolean }
async function reopen($: EngineInterface, D: string, session: string, surface: RenderSurface, answer?: Reopened): Promise<boolean> {
  // Never a second process on a session that still runs: both would write the same transcript. The claim
  // is taken before the first await, so a double press cannot pass it twice.
  await note($, 'reopen.pressed', { session, busy: reopening.has(session), ...(answer ? { answer: answer.text } : {}) })
  if (reopening.has(session)) return false
  reopening.add(session)
  try {
    return await reopenOnce($, D, session, surface, answer)
  } finally {
    reopening.delete(session)
  }
}

async function reopenOnce($: EngineInterface, D: string, session: string, surface: RenderSurface, answer?: Reopened): Promise<boolean> {
  const toast$ = (text: string, went = false) => (toast($, text), went)
  const now = await $.clock.now()
  for (const [k, at] of reopened) if (now - at >= REOPEN_HOLD_MS) reopened.delete(k)
  // A session reopened in the last minute may not show in `claude agents` yet.
  if (reopened.has(session)) return toast$(`onscope: เพิ่งสั่งเปิด session ${session.slice(0, 8)} ไป รอสักครู่ให้มันขึ้นก่อน`)
  // A list that could not be read now (an error, or the last good one kept from before) says nothing about
  // what runs: refuse rather than guess.
  const agentsNow = await readAgents($, now, true) // fresh: one cached for 5 s may predate its return
  if (agentsNow.error || agentsNow.okAt !== agentsNow.at) return toast$('onscope: อ่านรายการ session ไม่ได้ เลยยังไม่เปิดซ้ำ ลองใหม่อีกครั้ง')
  const running = agentsNow.list.find(a => a.sessionId === session)
  if (running && answer) {
    const r = await handOver($, session, answer.text)
    await note($, 'delivery', { what: 'answer', method: 'handover', session, outcome: r.isDelivered && r.taken ? 'sent' : 'unreached', text: answer.text, reopen: 'running' })
    if (r.isDelivered && r.taken) return toast$(`onscope: session ${session.slice(0, 8)} เปิดอยู่แล้ว ส่งคำตอบเข้าไปเป็นข้อความของคุณแล้ว: ${answer.text}`, true)
  }
  if (running) {
    const focused = Boolean(running.name) && (await focusWorker($, running.name!))
    // Its answer did not go (an older onscope there, or the send failed): copied, never dropped behind a focus.
    if (answer) {
      const copied = await $.ui.copy({ text: answer.text, surface })
      return toast$(`onscope: session ${session.slice(0, 8)} เปิดอยู่แล้วแต่รับคำตอบจาก pane ไม่ได้${copied.isCopied ? ' คัดลอกคำตอบแล้ว วางแล้วกด Enter ที่นั่น' : ` พิมพ์เองที่นั่น: ${answer.text}`}`)
    }
    if (focused) return false
    return toast$(`onscope: session ${session.slice(0, 8)} เปิดอยู่แล้ว${running.name ? ` (${running.name})` : ''} ตอบใน session นั้นได้เลย`)
  }
  // Gone for GONE_POLLS listings and no process running it, ps read again now: a button drawn earlier may be stale.
  if (!(await sessionGone($, session, true))) {
    await note($, 'reopen.refused', { session, missed: missedPolls(session), needed: GONE_POLLS })
    return toast$(`onscope: session ${session.slice(0, 8)} อาจยังเปิดอยู่ เลยยังไม่เปิดซ้ำ`)
  }
  const cwd = await sessionCwd($, session)
  // A folder that is gone (a removed worktree): the tab's cd would fail and the tab die at once (2026-11-25), so
  // nothing opens. A check that cannot run says nothing: the open goes ahead.
  if (cwd && !(await $.fs.exists(cwd).catch(() => true))) {
    await note($, 'reopen.refused', { session, cwd, missing: true })
    return toast$(`onscope: โฟลเดอร์ของ session ${session.slice(0, 8)} ไม่มีแล้ว (${cwd}) อาจเป็น worktree ที่ลบไปแล้ว จึงไม่เปิดกลับมา`)
  }
  // Prompt suggestions as the owner has them: the pane no longer types into a reopened session (0.3.11). claude found on
  // PATH now, written absolute, not cmux's shim. None there: the owner is told what to install instead.
  const claude = await findTool($, 'claude')
  if (!claude) return toast$(`onscope: ${missingTool('claude')}`)
  // The line runs in the owner's shell, maybe fish, which reads \\ and \' as escapes even inside single quotes: an
  // answer (a worker's own choice text) with a backslash could end its quote there (noBackslash, scripts/lib/master.mjs).
  // One that starts with - would be read by claude as a flag.
  if (answer && (answer.text.includes('\\') || answer.text.startsWith('-'))) return toast$(`onscope: คำตอบนี้${answer.text.startsWith('-') ? 'ขึ้นต้นด้วย - ซึ่ง claude อ่านเป็นตัวเลือกคำสั่ง' : 'มี \\ ซึ่ง shell บางตัว (fish) อ่านเป็นคำสั่งได้'} เลยไม่เปิด session ${session.slice(0, 8)} พร้อมคำตอบนี้ กด เปิดกลับมา แล้วตอบที่นั่น`)
  if (answer?.approval) {
    try {
      await writeHandover($, session, answer.text, '.taken')
    } catch (err) {
      return toast$(`onscope: เขียนบันทึกคำตอบอนุมัติไม่ได้ (${err instanceof Error ? err.message : String(err)}) เลยยังไม่เปิด session ${session.slice(0, 8)}`)
    }
  }
  const line = `${quote(claude)} --permission-mode bypassPermissions --resume ${quote(session)}${answer ? ` ${quote(answer.text)}` : ''}`
  const o: Opened = cwd ? await openView($, cwd, line, false, session.slice(0, 8)) : { why: '' }
  const { opened, why } = o
  if (opened || o.cut) reopened.set(session, now)
  const withIt = answer ? ' พร้อมคำตอบของคุณ' : ''
  // Cut off: Orca may still open it, so nothing is copied for the owner to run a second time.
  if (o.cut) return toast$(`onscope: ${why} อาจยังเปิด session ${session.slice(0, 8)} อยู่ จึงไม่เปิดที่อื่นซ้ำ`)
  if (opened === 'orca') return toast$(`onscope: เปิด session ${session.slice(0, 8)} กลับมาแล้ว${withIt}ในแท็บ Orca ใหม่ (${cwd})`, true)
  if (opened === 'cmux') return toast$(`onscope: ${orcaRefused(o) ? `${orcaRefused(o)}จึง` : ''}เปิด session ${session.slice(0, 8)} กลับมาแล้ว${withIt}ใน ${o.orca !== undefined ? 'cmux ' : ''}${cwd}`, true)
  if (opened === 'terminal') return toast$(`onscope: ${orcaRefused(o)}cmux ไม่ยอมเปิด${why ? ` (${why})` : ''} จึงเปิด session ${session.slice(0, 8)} กลับมา${withIt}ในหน้าต่าง Terminal ใหม่ (${cwd})`, true)
  const copied = await $.ui.copy({ text: cwd ? `cd ${quote(cwd)} && ${line}` : line, surface })
  return toast$(`onscope: เปิด session กลับมาเองไม่ได้${cwd ? '' : ' (หาโฟลเดอร์ของมันไม่เจอ)'}${copied.isCopied ? ` คัดลอกคำสั่ง${answer ? 'ที่มีคำตอบอยู่ด้วย' : ''}แล้ว` : ''}`)
}

// เปิด session on a background worker whose session has ended (no job listed, or listed as ended: an idle worker
// ends by itself, 2026-11-25, and the press opened nothing): woken as an answer wakes it (stop-then-wake, its saved
// options and settings kept, lib/wake.ts), then attached as a running one is, so the owner always gets a live session.
async function wakeToOpen($: EngineInterface, worker: string, at: Where) {
  toast($, `onscope: ${worker} หยุดพักอยู่ กำลังปลุกแล้วเปิดให้ดู`)
  const o = await targetAt($, at)!.send(OPEN_WAKE)
  await note($, 'open.wake', { worker, session: at.bg, outcome: o })
  if (o !== 'sent') return toast($, `onscope: เปิด ${worker} ไม่ได้: ${whyNot(o, worker, at)}`)
  await readAgents($, await $.clock.now(), true) // the listing cached before the wake has no job for it
  const { where: woke, agent } = await findWorker($, worker)
  // A view opened before the session ended is attached to nothing: never switched to, nor held as just opened.
  views.set(worker, (views.get(worker) ?? []).filter(r => !r.startsWith('orca:')))
  focusedAt.delete(worker)
  // Only a job that runs: a listing read just after the wake can still hold the ended entry.
  if (woke?.job && !(agent && ended(agent)) && (await targetAt($, woke)!.focus(worker))) return
  toast($, `onscope: ปลุก ${worker} แล้วแต่เปิดให้ดูไม่ได้ (claude attach) กด เปิด session อีกครั้ง`)
}

async function openSession($: EngineInterface, worker: string, surface: RenderSurface) {
  const { where: at, adopted, agent } = await findWorker($, worker)
  if (at) {
    if (!at.job || (agent && ended(agent))) {
      // No job in a list that could not be read says nothing about what runs: a running worker would be stopped.
      const listing = await readAgents($, await $.clock.now(), true)
      if (listing.error || listing.okAt !== listing.at) return void toast($, `onscope: อ่านรายการ session ไม่ได้ เลยยังไม่ปลุก ${worker} ลองใหม่อีกครั้ง`)
      const fresh = await findWorker($, worker)
      if (fresh.where?.job && !(fresh.agent && ended(fresh.agent))) return void ((await targetAt($, fresh.where)!.focus(worker)) || toast($, `onscope: เปิด ${worker} ให้ดูไม่ได้ (claude attach)`))
      return wakeToOpen($, worker, fresh.where ?? at)
    }
    if (await targetAt($, at)!.focus(worker)) return
    return void toast($, `onscope: เปิด ${worker} ให้ดูไม่ได้ (claude attach)`)
  }
  // An adopted worker is the owner's own session, under its own name (or id): the pane never opens it.
  if (adopted) {
    const session = agent?.name || agent?.sessionId || registry?.find(w => w.name === worker)?.session || worker
    const copied = await $.ui.copy({ text: session, surface })
    return void toast($, `onscope: ${worker} เป็น session ของคุณที่ master รับเป็น worker ชื่อ ${session}${agent ? '' : ' (ตอนนี้ปิดอยู่ หรือได้ id ใหม่หลัง /clear: บอก master ให้ผูกใหม่ด้วย --bind)'} ไปที่ session นั้นเอง${copied.isCopied ? ' (คัดลอกชื่อแล้ว)' : ''}`)
  }
  const copied = await $.ui.copy({ text: worker, surface })
  toast($, `onscope: เปิด ${worker} ให้ไม่ได้ (ไม่ใช่ background worker หรือยังไม่ได้ผูก session) ไปที่ session ของมันเอง${copied.isCopied ? ' (คัดลอกชื่อแล้ว)' : ''}`)
}

// The worker's last message, from the tail of its transcript (<config>/projects/<cwd slug>/<session>.jsonl;
// the folder name is the session's cwd with every other character a dash). Only the tail is read: a
// transcript runs to many MB and $.fs.read stops at 4 MiB. A message is the text blocks of the last
// assistant entry that has text, joined with the earlier blocks of that same message (its last TAIL_BYTES,
// lib/wake.ts).
// An answer is looked for from the transcript's size at the send, at most SINCE_BYTES on, with dd from the block holding
// it (a cut first line does not parse): a busy worker adds 1.2 MB in 10 minutes, past a 3 MB tail (2026-11-04).
const SINCE_BYTES = 8_000_000
const BLOCK = 65_536
// A running worker's transcript: null with no running session. `entry`: its registry entry, when the caller holds it.
async function transcriptPath($: EngineInterface, worker: string, found?: Agent, entry?: Worker): Promise<string | null> {
  const D = await masterData($)
  const live = found ? undefined : await liveAgent($, worker)
  const agent = found ?? live?.agent
  // A background worker that is stopped still has its transcript: the session it is woken at (its last live id, else
  // the registry's) in its worktree.
  const stopped = !agent && live?.entry?.kind === 'bg' ? live.entry : undefined
  const session = agent?.sessionId ?? (stopped?.session ? live?.session : undefined)
  const path = transcriptFile(D, session, agent?.cwd ?? stopped?.worktree)
  if (!path || !D || !session || (await $.fs.stat(path).then(() => true, () => false))) return path
  // Not under its cwd's folder: an adopted session that entered its worktree (EnterWorktree, as its brief says) has its
  // whole transcript moved under the worktree's folder (measured 2026-11-16), so it is found by its id. Only an adopted
  // one: every other worker starts in its worktree, and the scan reads every project folder.
  const reg = entry ? [entry] : live?.entry ? [live.entry] : await readWorkers($, D)
  if (typeof reg === 'string' || reg.find(w => w.name === worker)?.kind !== 'adopted') return path
  return (await transcriptById($, configDir(D), session)) ?? path
}
// <config>/projects/*/<session>.jsonl, the newest when two folders hold one. Kept per session id: the poll reads an
// adopted worker's transcript this way every time, and a Mac can hold hundreds of project folders (master review 5).
// Scanned again only once the kept file is gone. A session with no transcript yet is scanned again only after
// MISS_MS (master review 7).
const byIdFound = new Map<string, string>()
const byIdMissed = new Map<string, number>()
const MISS_MS = 30_000
async function transcriptById($: EngineInterface, config: string, session: string): Promise<string | undefined> {
  if (!/^[A-Za-z0-9-]{1,100}$/.test(session)) return undefined
  const kept = byIdFound.get(`${config}\n${session}`)
  if (kept && (await $.fs.stat(kept).then(() => true, () => false))) return kept
  const now = await $.clock.now()
  const missed = byIdMissed.get(`${config}\n${session}`)
  if (!kept && missed !== undefined && now - missed < MISS_MS) return undefined
  let best: { path: string; at: number } | undefined
  for (const d of await $.fs.list(`${config}/projects`).catch(() => [])) {
    if (d.kind !== 'dir') continue
    const path = `${config}/projects/${d.name}/${session}.jsonl`
    const at = await $.fs.stat(path).then(st => st.mtimeMs, () => undefined)
    if (at !== undefined && (!best || at > best.at)) best = { path, at }
  }
  if (best) {
    // A kept key found again (its file moved) only takes the new path (master review 6).
    keepAt(byIdFound, `${config}\n${session}`, best.path, 50)
    byIdMissed.delete(`${config}\n${session}`)
  } else {
    byIdFound.delete(`${config}\n${session}`)
    keepAt(byIdMissed, `${config}\n${session}`, now, 50)
  }
  return best?.path
}
const transcriptFile = (D: string | null | undefined, session: string | undefined, cwd: string | undefined): string | null => (D ? transcriptIn(configDir(D), session, cwd) : null)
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

// A reply typed in the master as `@<worker> <text>` wakes that background worker with it, as the owner's own words
// (answerIn's reason), and never reaches the master model. Only a prompt the owner typed (composer, or the Remote
// Control bridge) and only a name in workers.json; anything else, a worker that is no background one, or a busy one,
// enters the master as typed, so the master can still pass it on; but a busy one's reply to its open approval is held
// for stop-then-wake, never passed on. One that names no question while the worker has an open approval is passed on
// with a toast: the master's message cannot carry that approval.
const REPLY = /^@([a-z0-9][a-z0-9-]{0,39})\s+([\s\S]+)$/
async function forwardReply($: EngineInterface, e: PromptSubmitInput, next: Next<'prompt.submit'>) {
  recheckDesktop()
  const m = REPLY.exec(e.text.trim())
  // The engine stamps every origin (PromptSubmitInput.origin); one missing is no proof of the owner's hand, so it is
  // passed on as typed, never forwarded as the owner's words (#889: fail closed).
  const origin = (e.origin as { kind?: string } | undefined)?.kind
  if (!m || e.command || e.isMeta) return next(e)
  // Passed on as typed, never dropped; the origin is logged (not the text), so a kind the engine adds later and the owner
  // sees go unforwarded can be found in pane-events.jsonl (#926).
  if (origin !== 'composer' && origin !== 'bridge') {
    await note($, 'reply.not-forwarded', { worker: m[1], origin: origin ?? null })
    return next(e)
  }
  const [, worker = '', text = ''] = m
  const D = await masterData($)
  const reg = D ? await readWorkers($, D) : []
  if (typeof reg === 'string' || !reg.some(w => w.name === worker)) return next(e)
  // The owner answered this worker: its messages are no longer new, however the reply goes on (#548).
  await seeWorker($, worker)
  const { where: at, old, agent, adopted } = await findWorker($, worker)
  const body = text.trim()
  const outcome = at ? await targetAt($, at)!.send(body) : 'unreached'
  // An open adopted session's reply is logged once, by sendAnswer below, which sends it (master review 6).
  const bySend = Boolean(adopted && !at && agent?.sessionId)
  if (!bySend) await note($, 'delivery', { what: 'reply', worker, method: methodOf(at), outcome, text: body })
  // A reply that answers an open approval of that worker, busy or open in a terminal (อื่นๆ puts `question → ` in the
  // box), is held, as a press holds one (answerOne), and goes by stop-then-wake once it is idle or closed: the master's SendMessage is a peer's
  // message, which never carries an approval, so forwarded it would stall the approval.
  let approvalOpen = false
  if (at && (outcome === 'busy' || outcome === 'open')) {
    const { keys, open } = await approvalsAnswered($, reg, worker, body)
    approvalOpen = open
    if (keys.length) {
      const now = await $.clock.now()
      const from = await transcriptSize($, worker, agent)
      for (const k of keys) {
        answered.set(k, { text: body, at: now, seen: false, queued: true, held: true, approval: true, bg: at.bg, ...(outcome === 'open' ? { open: true } : {}), ...(from !== undefined ? { from } : {}) })
        drafts.delete(k)
      }
      await note($, 'answer.queued', { worker, text: body, held: true, ...(outcome === 'open' ? { open: true } : {}), approval: true, reply: true })
      await keepAnswers($)
      $.ui.invalidate('ui.render')
      clearSent($, e.text)
      return { drop: `onscope: เก็บคำตอบไว้แล้ว ${keptWhy(worker, { held: true, open: outcome === 'open' })} (คำตอบอนุมัติต้องรอ worker ว่างก่อน)` }
    }
  }
  // Any other reply to a busy background worker enters the master: the master forwards it with SendMessage, which
  // reaches a busy worker in order (spike 1g). One whose wake failed does not: the master's SendMessage cannot reach a
  // stopped session. It is dropped from the master and the engine puts it back in the box (clearSent's reason), for
  // the owner to send again.
  // Forked or unconfirmed, it may have reached the worker (whyNot says the pane does not send it again): look first.
  if (at && (outcome === 'unconfirmed' || outcome === 'forked')) return { drop: `onscope: ไม่แน่ใจว่าข้อความถึง ${worker} แล้วหรือยัง (${outcome === 'forked' ? 'Claude Code เปิดสำเนาของ session แทนการปลุก' : 'session กลับมาแล้วแต่ไม่พบข้อความใน transcript'}) ข้อความยังอยู่ในช่องพิมพ์ ดูที่ ${worker} ก่อน ถ้ายังไม่ถึงค่อยกด Enter ส่งอีกครั้ง` }
  if (at && outcome !== 'sent' && outcome !== 'busy') return { drop: `onscope: ส่งให้ ${worker} ไม่ได้ (${whyNot(outcome, worker, at)}) ข้อความยังอยู่ในช่องพิมพ์ ส่งใหม่อีกครั้ง` }
  if (approvalOpen) {
    toast($, `onscope: ${worker} กำลังทำงานและมีคำขออนุมัติค้างอยู่ ข้อความนี้ไม่ได้ระบุคำถาม จึงให้ master ส่งต่อเป็นข้อความ ซึ่งใช้อนุมัติไม่ได้ จะตอบคำขออนุมัติ กด อื่นๆ ของคำถามนั้น หรือกดตัวเลือก`)
    return next(e)
  }
  // An adopted worker's open session: the reply is handed over (handOver), as a press sends one (answerOne), and
  // enters that session as the owner's own prompt, so it answers an open approval too, and the questions it names are
  // answered. A closed one, or a send that fails, goes to the master with the toast below (master review 5), except an
  // approval: the master's SendMessage never carries one, so that reply stays in the box, as one an older onscope
  // there takes no handover of does.
  if (adopted) {
    const { keys, open } = await approvalsAnswered($, reg, worker, body)
    if (agent?.sessionId) {
      const r = await sendAnswer($, worker, keys, body, undefined, undefined, agent, { what: 'reply' }, undefined, keys.length > 0, false, agent.sessionId)
      if (r.outcome === 'sent') {
        for (const k of keys) drafts.delete(k)
        if (keys.length) await keepAnswers($)
        lastMessages.delete(worker)
        $.ui.invalidate('ui.render')
        clearSent($, e.text)
        // Sent as a plain message (an older onscope there): it cannot answer the open approval it does not name.
        return { drop: `onscope: ส่งให้ ${worker} แล้ว${r.plain && open ? ` แต่ ${OLDER(worker)} จึงส่งเป็นข้อความธรรมดา ซึ่งใช้อนุมัติคำขอที่ค้างอยู่ไม่ได้` : ''}` }
      }
      if (r.older) return { drop: `onscope: ${OLDER(worker)} คำตอบอนุมัติจึงต้องตอบใน session นั้นเอง ข้อความยังอยู่ในช่องพิมพ์` }
    }
    const why = whyNot('unreached', worker, undefined, { adopted, found: Boolean(agent), approval: true })
    if (keys.length) return { drop: `onscope: ${why} ข้อความยังอยู่ในช่องพิมพ์` }
    // One toast: the one below would replace this warning at once.
    if (open) {
      toast($, `onscope: ${worker} มีคำขออนุมัติค้างอยู่ ${why} ข้อความนี้ให้ master ส่งต่อเป็นข้อความ ซึ่งใช้อนุมัติไม่ได้`)
      return next(e)
    }
  }
  if (outcome !== 'sent') {
    toast($, `onscope: ส่งตรงเข้า ${worker} ไม่ได้ (${old ? `${worker} เป็น worker แบบ terminal จาก onscope รุ่นก่อน 0.3.11` : adopted ? `${worker} เป็น session ของคุณที่ master รับเป็น worker ซึ่ง pane ไม่ปลุก` : whyNot(outcome, worker, at)}) ให้ master ส่งต่อแทน`)
    return next(e)
  }
  lastMessages.delete(worker)
  $.ui.invalidate('ui.render')
  clearSent($, e.text)
  return { drop: `onscope: ส่งให้ ${worker} แล้ว` }
}

// keys: the worker's open questions, not yet answered, that a reply names as `<question> → ` (the line อื่นๆ puts in
// the box, with the picks of its set before it), when one of them is an approval; else none. open: the reply names
// none of them and the worker has an open approval. Read from the threads now: the poll's last read may predate it.
async function approvalsAnswered($: EngineInterface, reg: Worker[], worker: string, body: string): Promise<{ keys: string[]; open: boolean }> {
  const [threads, live] = await Promise.all([listThreads($).catch(() => [] as Thread[]), readAgents($, await $.clock.now())])
  const mine = openQuestions(reg, threads, live.list, await goneLoose($, threads)).questions.filter(q => q.worker === worker && !answered.has(keyOf(q)))
  const named = body.includes(' →') ? mine.filter(q => body.includes(`${aboutOf(q)} →`)) : []
  return { keys: named.some(q => q.approval) ? named.map(keyOf) : [], open: !named.length && mine.some(q => q.approval) }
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
  const r = await runScript($, 'worker.mjs', ['--bind', worker], 10_000)
  toast($, r?.exitCode === 0 ? `onscope: ผูก ${worker} กับ session ที่รันอยู่แล้ว` : `onscope: ผูก ${worker} ไม่สำเร็จ${r?.stderr ? `: ${clean(r.stderr).slice(0, 160)}` : ''}`)
  $.ui.invalidate('ui.render')
}

// ปิด worker: stops a background worker's session, then takes it out of workers.json and removes its marker
// (worker.mjs --end), then closes the cmux workspaces its เปิด session opened. Found before the end: the registry names it. An adopted worker and an old terminal worker (no
// kind bg) are only taken out: an adopted session stays open as the owner's own, an old one's tab is the owner's to close.
// Pressed by the owner only, from the ว่าง box, once the worker's thread is done.
async function endWorker($: EngineInterface, worker: string) {
  if (!WORKER_NAME.test(worker)) return
  const D = await masterData($)
  const reg = D ? await readWorkers($, D) : []
  const entry = typeof reg === 'string' ? undefined : reg.find(w => w.name === worker) // gone from it after --end
  const tree = absDir(entry?.worktree)
  const listing = await readAgents($, await $.clock.now(), true) // its state now, not up to 5 s old: the stop waits on idle
  const { where: at, agent } = await findWorker($, worker)
  // A background worker is stopped first and leaves the registry only once it is: one taken out while it runs would
  // have no row. Not listed, or listed with its process ended, counts as stopped only in a listing
  // read just now (a failed read keeps the last good one for a minute).
  if (at) {
    const why = listing.error || listing.okAt !== listing.at ? 'อ่านรายการ session ไม่ได้' : !agent ? undefined : await stopBg($, agent, tree)
    if (why === undefined) {
      const r = await runScript($, 'worker.mjs', ['--end', worker], 10_000)
      if (r?.exitCode !== 0) return toast($, `onscope: หยุด ${worker} แล้ว แต่เอาออกจากรายการไม่สำเร็จ${r?.stderr ? `: ${clean(r.stderr).slice(0, 160)}` : ''}`)
      for (const ref of views.get(worker) ?? []) {
        if (ref.startsWith('orca:')) await closeTab($, ref.slice('orca:'.length))
        else await $.process.run(['cmux', 'close-workspace', '--workspace', ref, '--force'], { timeoutMs: 5_000 }).catch(() => undefined)
      }
      views.delete(worker)
    }
    lastMessages.delete(worker)
    $.ui.invalidate('ui.render')
    await note($, 'worker.closed', { worker, where: at, closed: why === undefined, why: why ?? null })
    return toast($, why === undefined ? `onscope: ปิด ${worker} แล้ว (หยุด session และออกจากรายการ; worktree ยังอยู่)` : `onscope: ยังไม่ปิด ${worker} (${why}) ยังอยู่ในรายการ`)
  }
  const r = await runScript($, 'worker.mjs', ['--end', worker], 10_000)
  lastMessages.delete(worker)
  $.ui.invalidate('ui.render')
  if (r?.exitCode !== 0) return toast($, `onscope: ปิด ${worker} ไม่สำเร็จ${r?.stderr ? `: ${clean(r.stderr).slice(0, 160)}` : ''}`)
  await note($, 'worker.closed', { worker, where: null, closed: true, why: null })
  toast($, `onscope: เอา ${worker} ออกจากรายการแล้ว${entry?.kind === 'adopted' ? ' (session ที่รับมายังเปิดอยู่ เป็นของคุณตามเดิม ไม่ได้หยุดอะไร)' : entry?.kind !== 'bg' ? ' (worker แบบ terminal รุ่นเก่า: ปิด tab ของมันเอง)' : ''}`)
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
  return (await runBare($, claude)([claude, 'stop', now.id || agent.sessionId!.slice(0, 8)], 15_000))?.exitCode === 0 ? undefined : 'claude stop ไม่สำเร็จ'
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
// its own answer state, each text in the last two redacted, then cut as the event log cuts it. Written for this user only (the log
// holds the owner's answers); the toast names the path. Kept 30 days (lib/events.ts pruneIncidents).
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
    threads: threads.map(t => ({ id: t.id, domain: t.domain, status: t.status, session: t.session, waiting_at: t.waitingAt ? new Date(t.waitingAt).toISOString() : null, waiting_set: t.waitingSet || null, waiting_stamps: t.waitingStamps.map((ms, i) => (ms && t.waitingStamped[i] ? new Date(ms).toISOString() : null)), waiting_on_owner: t.waitingOnOwner })),
    drawn: cutAll(redactAll(drawn)),
    pane: cutAll(redactAll({ columns: paneColumns, answered: [...answered], drafts: [...drafts], dismissed: [...dismissed], stalls: [...stalls], loose: [...loose] })),
  }
  const path = `${D}/incidents/${name}.json`
  await writePrivate($, path, JSON.stringify(redactAll(incident), null, 1))
  await note($, 'report.written', { path })
  await flush($, D)
  const copied = await $.ui.copy({ text: path, surface }).catch(() => ({ isCopied: false }))
  toast($, `onscope: บันทึกรายงานปัญหาแล้ว ${path}${copied.isCopied ? ' (คัดลอก path แล้ว)' : ''}`)
}

// #1139: every press, a click or a hotkey, stamps the time, so the pane can tell that nothing has reached it for a while.
function stamp($: EngineInterface) {
  void $.clock.now().then(n => { lastPressAt = n }).catch(() => undefined)
}

// x: draw the pane again (closed, then opened with the keys). The way out of a pane that no longer answers the mouse
// without quitting the host app; the slash command /master-pane does the same open from the prompt.
async function redrawPane($: EngineInterface) {
  // The locks still held are logged, never freed: their work may still be sending, and freeing one would let a second
  // answer through (#1139).
  await note($, 'pane.redraw', { sinceLastPress: lastPressAt ? 'known' : 'never', locksHeld: [...inFlight.keys()] })
  paneSeenAt = 0
  await $.ui.close({ id: PANE }).catch(() => undefined)
  await openPane($, await currentTheme($), true, 'x')
  $.ui.invalidate('ui.render')
}

// #1122: the bound of a Deny queued behind a press in flight (`held`). The press settled meanwhile: its own end ran
// the Deny. Else the Deny is tried now, and the toast and log say what it did: denied, decided first, gone (the
// request left the queue or was decided elsewhere: nothing to deny), failed (the try threw), or still writing (the
// earlier press holds decide). A failed or still-writing Deny is kept, so that press's end runs it or says it lost.
async function tryQueuedDeny($: EngineInterface, stem: string, held: { since?: number }) {
  const next = queued.get(stem)
  if (!next || inFlight.get(stem) !== held) return
  queued.delete(stem)
  const writing = deciding.has(stem) // decide() returns false at once while another press holds it
  let error: string | undefined
  const ok = await next().catch(err => ((error = err instanceof Error ? err.message : String(err)), false))
  const done = decided.get(stem)
  const outcome = ok === true ? 'denied' : done ? 'decided first' : error !== undefined ? 'failed' : writing ? 'still writing' : 'gone'
  void note($, 'press.queued-ran', { stem, boundSecs: QUEUED_DENY_MS / 1000, outcome, ...(error !== undefined ? { error: error.slice(0, 200) } : {}) }).catch(() => undefined)
  if (outcome === 'denied') toast($, `onscope: คำสั่งก่อนหน้าของคำขอนี้ค้างเกิน ${QUEUED_DENY_MS / 1000} วินาที จึงปฏิเสธเลย`)
  else if (done) toast($, `onscope: คำขอนี้${done}ก่อน จึงไม่ได้ปฏิเสธ`)
  else if (outcome === 'gone') toast($, 'onscope: คำขอนี้ไม่อยู่ในคิวแล้ว (ตอบไปแล้วหรือหมดเวลา) จึงไม่ได้ปฏิเสธ')
  else if (inFlight.get(stem) === held) {
    if (!queued.has(stem)) queued.set(stem, next)
    toast($, outcome === 'failed' ? `onscope: ปฏิเสธไม่สำเร็จ (${error}) จะลองอีกครั้งทันทีที่คำสั่งก่อนหน้าเสร็จ` : 'onscope: คำสั่งก่อนหน้าของคำขอนี้ยังเขียนอยู่ จึงยังปฏิเสธไม่ได้ จะปฏิเสธต่อทันทีที่เสร็จ')
  } else {
    if (outcome === 'failed') toast($, `onscope: ปฏิเสธไม่สำเร็จ (${error}) คำสั่งก่อนหน้าเสร็จแล้ว จึงลองอีกครั้งเลย`)
    onPress($, next, stem, true)() // the earlier press ended meanwhile without a decision: the Deny goes now
  }
  $.ui.invalidate('ui.render')
}

// One press per card at a time. A Deny pressed meanwhile waits and runs after the press in flight
// (its own Button's work, nothing else); any other press meanwhile is refused with a toast.
function onPress($: EngineInterface, work: () => Promise<unknown>, stem?: string, waits = false): () => void {
  return () => {
    stamp($)
    // A press that reaches the plugin leaves a line, so a press that does nothing shows whether it arrived at all.
    void note($, 'press', { stem: stem ?? null }).catch(() => undefined)
    if (stem !== undefined) {
      const held = inFlight.get(stem)
      if (held !== undefined) {
        // How long the earlier press has run, so a send that never settles shows in the log (and the toast says so).
        // The clock itself, not the poll's: the poll's stands still while polls stall (#1122, PR #1154), the time the log is read for.
        // #1122: a press whose clock has not answered yet has no start: unknown, never the poll's time.
        if (waits) queued.set(stem, work)
        // #1122: a Deny kept behind a press that never settles is tried once QUEUED_DENY_MS has passed, past that
        // press's own timeouts (its link and rm, 5 s each). One timer per press in flight; it tries whichever Deny is
        // queued then. A decision is first-wins (link refuses an existing target), so the try says what it did.
        if (waits && !denyBound.has(held)) {
          denyBound.add(held)
          $.clock.after(QUEUED_DENY_MS, () => (boundSpent.add(held), void tryQueuedDeny($, stem, held)))
        }
        // A Deny pressed once that press's bound has fired has no timer left: its toast promises no time (#1122).
        const within = waits && !boundSpent.has(held)
        void $.clock.now().catch(() => NaN).then(n => {
          const secs = held.since === undefined || !Number.isFinite(n) ? null : Math.max(0, Math.round((n - held.since) / 1000))
          void note($, 'press.dropped', { stem, why: waits ? 'lock held, kept to run after' : 'lock held', heldSecs: secs }).catch(() => undefined)
          toast($, `${waits ? `onscope: คำสั่งก่อนหน้าของคำขอนี้ยังทำอยู่ จะปฏิเสธต่อทันทีที่เสร็จ${within ? ` หรือภายใน ${QUEUED_DENY_MS / 1000} วินาที` : ''}` :'onscope: คำสั่งก่อนหน้าของคำขอนี้ยังทำอยู่ กดอีกครั้งเมื่อเสร็จ'}${secs !== null && secs >= 60 ? ` (ค้างมา ${secs} วินาทีแล้ว ถ้ายังไม่เสร็จ บอก master)` : ''}`)
        })
        return
      }
      // Set at once (the lock cannot wait), its start from the clock as soon as it answers: this press's own holder,
      // so a late answer of a press already finished never writes a newer press's start (#1122).
      const mine: { since?: number } = {}
      inFlight.set(stem, mine)
      void $.clock.now().then(n => { mine.since = n }).catch(() => undefined)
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
// How a decision the master's chat recorded reads on its row.
const chatSaid = (c: ChatDecision) => `ตอบแล้วใน chat ของ master: ${c.decision === 'allow' ? 'อนุมัติ' : 'ไม่อนุมัติ'}${c.choice ? ` "${c.choice}"` : ''} (${clock(c.at)})`
// The clock, with the day and month when `ms` is not on the same day as `now`.
const clockOn = (ms: number, now: number) => (new Date(ms).toDateString() === new Date(now).toDateString() ? clock(ms) : `${new Date(ms).getDate()}/${new Date(ms).getMonth() + 1} ${clock(ms)}`)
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

async function readStallLimit($: EngineInterface, D: string): Promise<number> {
  const text = await $.fs.read(`${D}/broker.json`).catch(() => undefined)
  let n: unknown
  try {
    n = typeof text === 'string' ? (JSON.parse(text) as { stallMinutes?: unknown }).stallMinutes : undefined
  } catch {}
  return stallLimitMs(n) // a worker unchanged this long is stalled (wake.mjs: 1 to 1440 minutes, else 15)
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
async function stallPass($: EngineInterface, D: string, list: Worker[], threads: Thread[], threadsComplete: boolean, live: { list: Agent[]; error?: string }, found: Map<string, Agent>, stems: Set<string>, now: number, asking: Set<string>) {
  let limitMs: number | undefined
  const limit = async () => (limitMs ??= await readStallLimit($, D))
  let journals: Map<string, number> | undefined
  let procs: Promise<ProcTable | undefined> | undefined
  const { keys: pending, complete } = await pendingOf($, D, stems)
  const config = configDir(D)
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
    // #647: a wait of its own holds for this pass only: set again below when it still holds, kept as it was only while
    // its recheck is not due.
    const waited = ownWaits.get(w.name)
    ownWaits.delete(w.name)
    // A clock set back: the times kept with a worker's slow read and its own wait are ahead of now, so their rechecks run
    // from now and not from the old clock (#1037 item 3, as limitOf's read does).
    if (waited && now < waited.checked) waited.checked = now
    const slowed = slow.get(w.name)
    if (slowed && now < slowed.checked) slowed.checked = now
    const thread = threads.find(t => w.thread && t.id === w.thread)
    // Its live session (lib/live.ts): the registry's, or the one found by its name or worktree after a restart.
    const agent = found.get(w.name)
    const session = agent?.sessionId ?? w.session
    // A worker stopped at the usage limit is no stall: its row says so, and the pane wakes it after the reset.
    if (!session || !WORKER_NAME.test(w.name) || asking.has(w.name) || (await limitStalls($, D, w, agent, thread?.status, now)) || thread?.status === 'done' || thread?.status === 'parked' || pending.has(`${session} ${w.name}`) || pending.has(`${w.session} ${w.name}`)) {
      stalls.delete(w.name)
      continue
    }
    let last = Math.max(Date.parse(w.started ?? '') || 0, thread?.mtimeMs ?? 0)
    const began = stalls.get(w.name)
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
    if (!complete || (w.thread && !thread && !threadsComplete)) continue
    if (!(state === 'idle' || isBusy(state)) || now - last < (await limit())) continue
    // #647: a wait of its own is looked at again at most every RECHECK_MS, as the slow signals are.
    if (waited && now - waited.checked < RECHECK_MS) {
      ownWaits.set(w.name, waited)
      continue
    }
    const s = slow.get(w.name)
    if (s && now - s.checked < RECHECK_MS && now - Math.max(last, s.at) < (await limit())) continue
    last = Math.max(last, (await slowRead(w, session)).at)
    if (now - last < (await limit())) continue
    const until = timedWait(thread?.next ?? '', thread?.mtimeMs ?? 0, now)
    const label = until ? clean(until).slice(0, 80) : ownTask(w, await (procs ??= procTable($)))
    if (label) {
      ownWaits.set(w.name, { label, checked: now })
      continue
    }
    stalls.set(w.name, last)
    toast($, `⚠ onscope: ${w.name} ค้าง ${Math.floor((now - last) / 60_000)} นาที ไม่มีอะไรเปลี่ยน (/master)`)
  }
  for (const k of [...stalls.keys(), ...slow.keys(), ...ownWaits.keys()]) if (!list.some(w => w.name === k)) (stalls.delete(k), slow.delete(k), ownWaits.delete(k))
}

// #647: a task of the worker's own still running, as `รองานเบื้องหลัง: <program>`, else undefined: a process whose working
// folder is in its worktree, other than a claude, a non-shell child of a claude (an MCP server, the caffeinate it
// starts) and all under it, or the parent of a claude (the pane's shell it was started from). A background Bash call
// is a shell under the worker's claude; a script started with nohup lives on under launchd. A ps or lsof that fails
// finds none: the stall mark stays, as before. Any such process holds the wait for as long as it runs (a server left
// up in the worktree too): a known limit; the stall pass looks again every RECHECK_MS.
const SHELL = /^-?(sh|bash|zsh|dash|fish)$/
// A claude process: a background session's shows as `claude bg-spare` (its host `claude bg-pty-host`).
const CLAUDE = /^claude(\s|$)/
type ProcTable = { procs: Map<number, { ppid: number; name: string }>; cwds: [number, string][]; parents: Set<number> }
// Every process and its working folder, read once per stall pass however many workers it asks for; undefined when ps
// fails.
async function procTable($: EngineInterface): Promise<ProcTable | undefined> {
  const [ps, r] = await Promise.all([
    $.process.run(['/bin/ps', '-A', '-o', 'pid=,ppid=,comm='], { timeoutMs: 3_000 }).catch(() => undefined),
    $.process.run(['/usr/sbin/lsof', '-a', '-d', 'cwd', '-Fn'], { timeoutMs: 5_000 }).catch(() => undefined),
  ])
  if (ps?.exitCode !== 0) return undefined
  const procs = new Map<number, { ppid: number; name: string }>()
  for (const line of ps.stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line)
    if (m) procs.set(Number(m[1]), { ppid: Number(m[2]), name: m[3]!.split('/').at(-1)! })
  }
  // lsof exits 1 when a process is gone while it reads; what it printed still holds.
  const cwds: [number, string][] = []
  let pid = 0
  for (const line of r?.stdout.split('\n') ?? []) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n') && pid) cwds.push([pid, line.slice(1)])
  }
  const parents = new Set([...procs.values()].filter(p => CLAUDE.test(p.name)).map(p => p.ppid))
  return { procs, cwds, parents }
}
// The process is an MCP server, a non-shell child of a claude, or runs under one (npx's sh and node, uvx's python).
function underServer(table: ProcTable, pid: number): boolean {
  for (let q = pid, n = 0; q > 1 && n < 64; n++) {
    const p = table.procs.get(q)
    const parent = p && table.procs.get(p.ppid)
    if (!p || !parent) return false
    if (CLAUDE.test(parent.name)) return !SHELL.test(p.name)
    q = p.ppid
  }
  return false
}
function ownTask(w: Worker, table: ProcTable | undefined): string | undefined {
  const root = absDir(w.worktree)
  if (!root || !table) return undefined
  for (const [pid, cwd] of table.cwds) {
    const dir = absDir(cwd)
    const p = table.procs.get(pid)
    if (!p || !dir || !(dir === root || dir.startsWith(`${root}/`)) || CLAUDE.test(p.name)) continue
    if (underServer(table, pid)) continue
    // The shell the worker's claude was started from (its pane's) waits on that claude, not on a task.
    if (table.parents.has(pid)) continue
    return `รองานเบื้องหลัง: ${clean(p.name).slice(0, 30)}`
  }
  return undefined
}

// Workers stopped at the usage limit (lib/limit.ts; incident 2026-11-08: six workers sat idle past the reset, listed
// as busy, one on the owner's merge answer for half an hour). Read from the last LIMIT_TAIL bytes of each worker's
// transcript, at most every RECHECK_MS (a slow signal, as for stalls) and again only once its size or mtime changed. A background one is woken once per reset, LIMIT_GRACE_MS after
// it, with LIMIT_WAKE through the wake an answer takes (stop-then-wake; a cross-session message when it is listed busy,
// as for an answer that is no approval). The wake answers nothing: no question's answer is written or changed. A turn
// that hits the limit again before the next reset carries the same reset, so it is not woken again; one with no
// readable reset is never woken: its row says so and ตอบ wakes it by hand.
const LIMIT_TAIL = 65_536
const LIMIT_GRACE_MS = 60_000
const LIMIT_RETRY_MAX_MS = 10 * 60_000
const LIMIT_WOKEN_KEY = 'masterPaneLimitWoken'
const limitRead = new Map<string, { sig: string; checked: number; stop?: LimitStop; refused?: { at: number; tool: string } }>() // session -> its transcript as last read, when, and the stop it ends on
const limitWoken = new Set<string>() // `${session}\n${resetAt}`: woken for that reset (kept in the store)
let limitLoaded = false
const limitTried = new Map<string, { at: number; misses: number }>() // worker -> its last wake not delivered (busy, open, unreached)
// Tried again later, each time twice as long after (RECHECK_MS first, LIMIT_RETRY_MAX_MS at most).
const limitRetryWait = (misses: number) => Math.min(LIMIT_RETRY_MAX_MS, RECHECK_MS * 2 ** (misses - 1))
async function loadLimitWoken($: EngineInterface) {
  if (limitLoaded) return
  const raw = await $.store.get(LIMIT_WOKEN_KEY).catch(() => undefined)
  for (const k of Array.isArray(raw) ? raw : []) if (typeof k === 'string') limitWoken.add(k)
  limitLoaded = true
}
// What the pane does about a stop: auto (it wakes it after the reset, under its live session: liveAgent), woken (it
// did, for this reset), manual (no wake it can make: no readable reset, or no bound background worker; the owner's
// ตอบ), none (its thread is done or parked).
type LimitWake = 'auto' | 'woken' | 'manual' | 'relogin' | 'none'
// `agent`: the worker's live listing entry; its process started before the account changed runs on the old login
// (a stopped one is woken into a new process, which reads the new login: inferred from #743, where a respawn did).
const limitWakeOf = (w: Worker, s: LimitStop, status: string | undefined, agent?: Agent): LimitWake =>
  status === 'done' || status === 'parked' ? 'none'
    : w.kind === 'bg' && w.session && account.changedAt !== undefined && typeof agent?.startedAt === 'number' && agent.startedAt < account.changedAt ? 'relogin'
    : !s.resetAt || w.kind !== 'bg' || !w.session || limitApproving.has(w.name) ? 'manual'
    : limitWoken.has(`${w.session}\n${s.resetAt}`) ? 'woken' : 'auto'
// No stall while a wake is still to come (up to its last retry) or the row asks the owner; once woken, a worker that
// did not resume stalls as any other (the wake may not have reached it).
// Only the owner moves it on: no readable reset, no background worker, or on the old login (#743).
const ownerFix = (k: LimitWake | undefined) => k === 'manual' || k === 'relogin'
const limitHoldsStall = (w: Worker, s: LimitStop, status: string | undefined, now: number, agent?: Agent) => {
  const k = limitWakeOf(w, s, status, agent)
  return ownerFix(k) || (k === 'auto' && (limitQueued.has(w.name) || now < s.resetAt! + LIMIT_GRACE_MS + LIMIT_RETRY_MAX_MS))
}
// #743: a background session keeps the login it started with; a usage-limit error never makes it read the credential
// again (measured in #743's transcripts). So after the owner's /login to another account in the master, a worker
// stopped at the limit before that runs on the old account: a wake only hits the same limit; a respawn starts it on the
// new one. The account is oauthAccount.accountUuid in Claude Code's global config (<CLAUDE_CONFIG_DIR>/.claude.json,
// else ~/.claude.json; the field measured 2026-12-02, that /login rewrites it inferred), read at most once a minute and
// parsed only when its mtime moved. The first read is no change. Kept in the store across reloads.
const ACCOUNT_KEY = 'masterPaneAccount'
const ACCOUNT_EVERY_MS = 60_000
const account: { uuid?: string; changedAt?: number; loaded?: boolean; readAt: number; mtimeMs?: number } = { readAt: 0 }
async function accountPass($: EngineInterface, now: number) {
  if (!account.loaded) {
    const kept = (await $.store.get(ACCOUNT_KEY).catch(() => undefined)) as { uuid?: unknown; changedAt?: unknown } | undefined
    if (typeof kept?.uuid === 'string') account.uuid = kept.uuid
    if (typeof kept?.changedAt === 'number') account.changedAt = kept.changedAt
    account.loaded = true
  }
  if (now - account.readAt < ACCOUNT_EVERY_MS) return
  account.readAt = now
  // As dataDir reads them (lib/paths.ts): a relative or root CLAUDE_CONFIG_DIR is no config dir.
  const dir = absDir(await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)) ?? absDir(await $.env.get('HOME').catch(() => undefined), true)
  if (!dir) return
  const path = `${dir}/.claude.json`
  const st = await $.fs.stat(path).catch(() => undefined)
  if (!st || st.mtimeMs === account.mtimeMs) return
  let uuid: unknown
  try {
    uuid = (JSON.parse((await $.fs.read(path)) ?? '') as { oauthAccount?: { accountUuid?: unknown } })?.oauthAccount?.accountUuid
  } catch {
    return // being written, or unreadable: read again at the next look
  }
  account.mtimeMs = st.mtimeMs
  if (typeof uuid !== 'string' || !uuid || uuid === account.uuid) return
  const was = account.uuid
  account.uuid = uuid
  if (was !== undefined) {
    // When the file was written, not when this look noticed it (#866): a look runs once a minute, so `now` can be up to a
    // minute after the login, and a worker started in between read as still on the old login. Never later than now.
    account.changedAt = Math.min(st.mtimeMs, now)
    await note($, 'account.changed', { at: new Date(now).toISOString() })
    $.ui.invalidate('ui.render')
  }
  await $.store.set(ACCOUNT_KEY, { uuid, ...(account.changedAt !== undefined ? { changedAt: account.changedAt } : {}) }).catch(() => undefined)
}
// #743 and #742: the row names the fix (worker.mjs --wake; the master never `claude stop`s a worker). A sign only:
// the pane never stops or wakes for it.
const limitFix = (r: Row) => (r.limitWake === 'relogin' ? `แก้: claude respawn ${r.liveSession ?? r.session ?? r.name} แล้ว worker.mjs --wake ${r.name}` : `แก้: worker.mjs --wake ${r.name}`)
const refusedLabel = (r: Row) => `⚠ tool call ล่าสุด (${r.refused?.tool ?? '?'}) ถูกยกเลิก ไม่มีคำขออนุมัติค้าง (ถ้าไม่ใช่คุณกดยกเลิก) · แก้: worker.mjs --wake ${r.name} (ยังเปิดอยู่: ส่ง nudge ที่มันพิมพ์)`
const limitLabel = (s: LimitStop, k: LimitWake) =>
  k === 'relogin' ? '⏸ หยุดที่ usage limit · บัญชีเปลี่ยนแล้ว (/login) แต่ worker นี้ยังใช้ login เดิม ปลุกเฉยๆ จะติด limit เดิม ต้อง respawn'
  : `⏸ หยุดที่ usage limit · ${!s.resetAt ? 'อ่านเวลารีเซ็ตไม่ได้ จึงไม่ปลุกเอง' : `รีเซ็ต ${clock(s.resetAt)}`}${k === 'auto' ? ' จะปลุกเองหลังรีเซ็ต' : k === 'woken' ? ' · ปลุกแล้วหลังรีเซ็ต' : k === 'manual' ? `${s.resetAt ? ' ·' : ''} กด ตอบ เพื่อสั่งให้ทำต่อ` : ''}`
// fresh: read now, whenever it was last read (right before a wake: the owner may have resumed it since).
async function limitOf($: EngineInterface, D: string, w: Worker, agent: Agent | undefined, now: number, fresh = false): Promise<LimitStop | undefined> {
  // Keyed by the session read: a worker that moved to a new session is never answered from the old one's stop.
  const session = agent?.sessionId ?? w.session ?? undefined
  const id = session ?? w.name
  const had = limitRead.get(id)
  if (had && now < had.checked) had.checked = now // a clock set back: the next read is due RECHECK_MS from now (#1027)
  if (had && !fresh && now - had.checked < RECHECK_MS) return had.stop
  // A running one's as อ่านล่าสุด finds it: an adopted session's moved under its worktree's folder (master review 8).
  const path = agent ? await transcriptPath($, w.name, agent, w) : transcriptFile(D, session, w.worktree)
  const st = path ? await $.fs.stat(path).catch(() => undefined) : undefined
  if (!path || !st) return (limitRead.set(id, { sig: '', checked: now }), undefined)
  const sig = `${path} ${st.size} ${st.mtimeMs}`
  if (had?.sig === sig) return (had.checked = now), had.stop
  const r = await $.process.run(['/usr/bin/tail', '-c', String(LIMIT_TAIL), path], { timeoutMs: 5_000 }).catch(() => undefined)
  if (r?.exitCode !== 0) return fresh ? undefined : had?.stop // not read: as it was (none when it must be fresh), tried again later
  const stop = limitStop(r.stdout)
  const refused = refusedLast(r.stdout)
  limitRead.set(id, { sig, checked: now, stop, ...(refused ? { refused: { at: refused.at, tool: refused.tool } } : {}) })
  if (refused && refused.at !== had?.refused?.at) await note($, 'refused.seen', { worker: w.name, session: session ?? null, at: new Date(refused.at).toISOString(), tool: refused.tool })
  if (stop && stop.at !== had?.stop?.at) await note($, 'limit.seen', { worker: w.name, session: session ?? null, at: new Date(stop.at).toISOString(), resetAt: stop.resetAt ? new Date(stop.resetAt).toISOString() : null, text: stop.text })
  return stop
}
async function limitStalls($: EngineInterface, D: string, w: Worker, agent: Agent | undefined, status: string | undefined, now: number) {
  await loadLimitWoken($)
  const stop = await limitOf($, D, w, agent, now)
  return Boolean(stop && limitHoldsStall(w, stop, status, now, agent))
}
// Limit wakes in flight, and when the last batch started (lib/limit.ts limitWakesNow: a few at a time, spaced).
// limitQueued: due but waiting for a later batch (no stall meanwhile); limitApproving: held for an open [อนุมัติ]
// question (its row asks the owner). Both as the last limitPass left them.
const limitWaking = new Set<string>()
let limitBatchAt: number | undefined
let limitQueued = new Set<string>()
let limitApproving = new Set<string>()
async function readLimitWakeAtOnce($: EngineInterface, D: string): Promise<number> {
  const text = await $.fs.read(`${D}/broker.json`).catch(() => undefined)
  let n: unknown
  let problem: string | undefined
  try {
    if (text !== undefined) n = (JSON.parse(text) as { limitWakeAtOnce?: unknown }).limitWakeAtOnce
  } catch {
    problem = 'broker.json ไม่ใช่ JSON ที่อ่านได้'
  }
  if (n !== undefined && !limitWakeAtOnceOk(n)) problem = `limitWakeAtOnce ใน broker.json (${(JSON.stringify(n) ?? String(n)).slice(0, 40)}) ต้องเป็นจำนวนเต็ม 1 ถึง 10`
  // A bad value or file gives the default, and the owner is told once per distinct problem (#988 item 2).
  if (text === undefined) return limitWakeAtOnce(undefined) // not read this time: what was told stays told
  if (problem !== atOnceTold) {
    atOnceTold = problem
    if (problem) toast($, `onscope: ${problem} จึงปลุก worker ที่ติด usage limit ทีละ ${limitWakeAtOnce(undefined)} แทน`)
  }
  return limitWakeAtOnce(n)
}
let atOnceTold: string | undefined
// A worker whose thread is done or parked is not woken (as it raises no stall): the owner closes or picks it up. One
// the owner ended left the registry (--end), so it is not in `list`. One with an [อนุมัติ] question still open or a
// permission request in the queue (`approving`) waits for that answer, which wakes it.
async function limitPass($: EngineInterface, D: string, list: Worker[], found: Map<string, Agent>, threads: Thread[], now: number, approving: Set<string>) {
  await loadLimitWoken($)
  // Each minute, stop or not: a change seen before any stop keeps its own time, so a worker started after it is not
  // marked (#743). A stat a minute; a parse only when the file moved.
  await accountPass($, now)
  limitApproving = approving
  const due: { w: Worker; stop: LimitStop & { resetAt: number }; key: string; tried?: { at: number; misses: number } }[] = []
  for (const w of list) {
    const status = threads.find(t => w.thread && t.id === w.thread)?.status
    if (w.kind !== 'bg' || !w.session || status === 'done' || status === 'parked') continue
    const agent = found.get(w.name)
    const stop = await limitOf($, D, w, agent, now)
    if (!stop) limitTried.delete(w.name)
    if (approving.has(w.name) || !stop?.resetAt || now < stop.resetAt + LIMIT_GRACE_MS || limitWakeOf(w, stop, status, agent) === 'relogin') continue
    const key = `${w.session}\n${stop.resetAt}`
    const tried = limitTried.get(w.name)
    if (tried && tried.at - now > limitRetryWait(tried.misses)) tried.at = now + limitRetryWait(tried.misses) // a clock set back: the wait runs from now (#1027)
    if (limitWoken.has(key) || waking.has(agent?.sessionId ?? w.session) || delivering.has(w.name) || (tried && now < tried.at)) continue
    // A kept answer about to go wakes it with the owner's own words: never a second wake beside it.
    if ([...answered].some(([k, s]) => s.queued && !s.held && workerOf(k) === w.name)) continue
    due.push({ w, stop: { ...stop, resetAt: stop.resetAt }, key, tried })
  }
  // The batch rule first (no read), broker.json only when a batch may start.
  if (limitBatchAt !== undefined && now < limitBatchAt) limitBatchAt = now // a clock set back: the batch started just now
  const slots = due.length && limitWakesNow(limitWaking.size, limitBatchAt, now) ? await readLimitWakeAtOnce($, D) : 0
  if (slots) limitBatchAt = now
  limitQueued = new Set(due.slice(slots).map(d => d.w.name))
  for (const { w, stop, key, tried } of due.slice(0, slots)) {
    // Off the tick, as kept answers go (a stop-then-wake takes seconds), and as one of them: no kept answer of this
    // worker goes while it runs.
    delivering.add(w.name)
    limitWaking.add(w.name)
    void limitWake($, D, w, stop, key, tried, now).catch(() => undefined).finally(() => {
      delivering.delete(w.name)
      limitWaking.delete(w.name)
    })
  }
}
async function limitWake($: EngineInterface, D: string, w: Worker, stop: LimitStop & { resetAt: number }, key: string, tried: { misses: number } | undefined, now: number) {
  const { where: at, agent } = await findWorker($, w.name)
  // The same stop still ends its transcript, read now: one resumed since gets no wake.
  const still = await limitOf($, D, w, agent, await $.clock.now(), true)
  const later = () => {
    const misses = (tried?.misses ?? 0) + 1
    limitTried.set(w.name, { at: now + limitRetryWait(misses), misses })
  }
  // Not read (then later), or resumed since (then its stop is gone and nothing comes again).
  if (still?.at !== stop.at || still.resetAt !== stop.resetAt) return later()
  // The answer's own path with no question keys (so no answer is written) and no approval in it (so a busy one gets it
  // as a cross-session message).
  const r = await sendAnswer($, w.name, [], LIMIT_WAKE, at, targetAt($, at), agent, { what: 'limit-wake' }, undefined, false)
  const outcome: WakeOutcome = r.outcome === 'dropped' || r.peerFailed ? 'unreached' : r.outcome
  await note($, 'limit.wake', { worker: w.name, session: w.session, resetAt: new Date(stop.resetAt).toISOString(), method: r.peer ? 'peer' : methodOf(at), outcome })
  if (outcome === 'busy' || outcome === 'open' || outcome === 'unreached') return later()
  // Sent, or it may have reached the session (a copy forked, a wake unconfirmed): never again for this reset.
  limitTried.delete(w.name)
  limitRead.delete(agent?.sessionId ?? w.session!) // read afresh at the next draw: the woken turn moves its transcript on
  limitWoken.add(key)
  await $.store.set(LIMIT_WOKEN_KEY, [...limitWoken].slice(-100)).catch(() => undefined)
  $.ui.invalidate('ui.render')
  toast($, outcome === 'sent' ? `onscope: usage limit รีเซ็ตแล้ว ปลุก ${w.name} ให้ทำต่อแล้ว` : `onscope: usage limit รีเซ็ตแล้ว แต่ปลุก ${w.name} ไม่แน่ชัด (${whyNot(outcome, w.name, at)}) ดูที่ ${w.name}`)
}

// Background work: a queue listing each second and the agents listing on its own TTL; a change
// redraws the pane, a new request raises one toast, and the status line part counts what waits.
// Issue #402: the pane's own life is logged (pane.open, pane.closed, poll.start, poll.error, poll.stuck, and poll.alive
// every ALIVE_MS), so a pane that stops leaves a trace; poll.start and poll.alive carry this session's id (`master`),
// as two live masters share the log and pane-watch.mjs reads only its own (#457), and a tick that finds the id
// changed (/clear, /resume go on under another id with no new poll.start) writes poll.alive at once; the life events are written at once, not at the next tick's
// flush. A tick that throws is logged with its message; the same message again within ALIVE_MS is counted, and the
// count written (as `skipped`) when another message, a good tick or ALIVE_MS ends the run. One tick that never settles
// no longer wedges every later one: past TICK_STUCK_MS the next runs, and the stuck one, should it resume, stops at its
// next `current()` and leaves `ticking` alone.
async function tick($: EngineInterface) {
  recheckDesktop()
  if (ticking) {
    const now = await $.clock.now()
    if (!ticking || now - tickAt < TICK_STUCK_MS) return // one at a time: a slow listing never stacks up ticks
    const since = tickAt
    tickAt = now // taken over: ticks fired while this one logs see a fresh start and wait
    void noteNow($, 'poll.stuck', { since: new Date(since).toISOString() })
    pollTrouble($, `ค้างอยู่ที่รอบเดียวมา ${Math.round((now - since) / 60_000)} นาที เริ่มรอบใหม่แล้ว`)
  }
  const gen = ++tickGen
  ticking = true // set before the first await, so a tick fired meanwhile sees it
  let now = tickAt
  try {
    now = tickAt = await $.clock.now()
    // #778: a read started before the first tick took tickAt 0 as its start: it starts now, not "long ago" (stuck).
    if (preparing && preparingAt === 0) preparingAt = now
    const master = (await $.session.id().catch(() => undefined)) ?? aliveFor // a failed read keeps the last stamp
    if (now - aliveAt >= ALIVE_MS || master !== aliveFor) {
      aliveAt = now
      aliveFor = master
      // #1139: the age of the last press, hotkey or focus move of the owner's the pane received (null: none yet), so the next incident shows
      // whether input reaches the pane while drawing and polling go on.
      await note($, 'poll.alive', { ms: POLL_MS, master, lastInputAgoS: lastPressAt ? Math.max(0, Math.round((now - lastPressAt) / 1000)) : null })
    }
    await tickNow($, () => { if (gen !== tickGen) throw SUPERSEDED }, now)
    pollTroubled = false
    if (lastError.skipped) void noteNow($, 'poll.error', { message: lastError.message, skipped: lastError.skipped })
    lastError = NO_ERROR
  } catch (err) {
    if (err === SUPERSEDED) return
    const message = errText(err)
    if (message === lastError.message && now - lastError.at < ALIVE_MS) lastError = { ...lastError, skipped: lastError.skipped + 1 }
    else {
      if (lastError.skipped) await note($, 'poll.error', { message: lastError.message, skipped: lastError.skipped })
      await note($, 'poll.error', { message })
      lastError = { message, at: now, skipped: 0 }
    }
    const D = await masterData($)
    if (D) await flush($, D) // the tick's own flush never ran: what it noted before the throw is written now
  } finally {
    if (gen === tickGen) ticking = false
  }
}
const SUPERSEDED = new Error('superseded by a newer tick')

// Noted and written at once: never awaited by a tick, so a write that hangs holds nothing.
async function noteNow($: EngineInterface, kind: string, data: Record<string, unknown>) {
  await note($, kind, data)
  const D = await masterData($)
  if (D) await flush($, D)
}

// Told once per trouble (cleared by the next good tick): the owner's way back is /master-pane, else saying restart: the
// master restarts itself with restart.mjs --self on every plan (#511; /restart is missing on Team and Enterprise, #507)
// and keeps its --settings and --name, which /exit and a plain `claude --continue` would drop.
function pollTrouble($: EngineInterface, why: string) {
  if (pollTroubled) return
  pollTroubled = true
  toast($, `onscope: master pane ${why} ถ้า pane ยังไม่อัปเดต พิมพ์ /master-pane ถ้า Claude Code ไม่รู้จัก /master-pane บอก Claude ว่า "restart master"`)
}

const errText = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err))

// Display columns of one character: 0 for a combining mark (a Thai vowel above or below, a tone mark) or a format character, 2 for an East
// Asian wide character or an emoji, else 1. Close to wcwidth for what a command or a question holds, not all of it.
const COMBINING = /^[\p{M}\p{Cf}]$/u
const cellsOf = (ch: string): number => {
  if (COMBINING.test(ch)) return 0
  const c = ch.codePointAt(0)!
  return (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1f64f) || (c >= 0x1f650 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd) ? 2 : 1
}
const cellWidth = (s: string): number => [...s].reduce((n, ch) => n + cellsOf(ch), 0)

// `current` throws SUPERSEDED once a newer tick took over (the stuck one resumed): called after each long read, so a
// tick never writes answers, toasts or the status from reads made minutes before.
// `now` is the tick's one clock read, used for every age and TTL the tick compares: each read is an engine call, and
// a quiet tick used to make 12 of them (#411). A tick that was stuck and resumes compares against its start, so an
// age reads short and a stall shows a poll later, never early; `current()` still stops its writes.
async function tickNow($: EngineInterface, current: () => void, now: number) {
  const D = await masterData($)
  if (!D) return
  await loadAnswers($) // before any prune or write: a write before the load would drop what the store holds
  let listed = true
  // D's own listing gives workers.json's and last-live.json's mtime and size, so neither is read when unchanged (#411).
  const [entries, top] = await Promise.all([
    $.fs.list(`${D}/queue`).catch(() => ((listed = false), [])),
    $.fs.list(D).catch(() => undefined),
  ])
  // Only a plain file's entry is trusted; any other kind (a link) is read as before.
  const inD = (name: string) => { const e = top?.find(x => x.name === name); return e?.kind === 'file' && !e.isLink ? e : undefined }
  const files = entries.filter(e => e.name.endsWith('.json') && !e.name.startsWith('.'))
  const stems = new Set(files.map(e => e.name.slice(0, -5)))
  // The requests still open (#655): not decided here, and no .decision beside them (answered in the chat, or a call the
  // broker ran and left behind). Decided ones stay in stems, which only prunes what is gone.
  const queuedNames = new Set(entries.map(e => e.name))
  const waiting = (k: string) => !decided.has(k) && !queuedNames.has(`${k}.decision`)
  // A stem whose files are gone is forgotten: decided, armed and toasted hold only the live queue.
  // A listing that failed says nothing about what is gone, so it prunes nothing: a decided card
  // must not get its buttons back on the next good tick.
  if (listed) {
    for (const k of [...decided.keys()]) if (!stems.has(k)) decided.delete(k)
    for (const k of [...armed.keys()]) if (!stems.has(k.slice(0, k.indexOf(' ')))) armed.delete(k)
    for (const k of [...toastedRequests]) if (!stems.has(k)) toastedRequests.delete(k)
    for (const k of [...phoneDetails]) if (!stems.has(k)) phoneDetails.delete(k)
    const queue = `${D}/queue/`
    for (const k of [...parsedAt.keys()]) if (k.startsWith(queue) && !stems.has(k.slice(queue.length, -5))) parsedAt.delete(k)
  }
  const live = await readAgents($, now)
  // Threads are parsed again only when a file's mtime or size changed (lib/threads.ts cache).
  const reg = await readWorkers($, D, inD('workers.json'))
  if (top) {
    const was = chatDecided
    const wasJudged = judged
    ;({ chat: chatDecided, judged } = await readApprovals($, D, inD(APPROVALS_FILE)))
    chatReadAt = now
    if (chatDecided !== was || judged !== wasJudged) $.ui.invalidate('ui.render')
  }
  // A worker gone from workers.json loses its STATUS, so the same name registered again starts clean. The STATUS and
  // report taker reads this registry (registry).
  // A registry that cannot be read says nothing about who left, so it prunes nothing.
  if (typeof reg !== 'string') registry = reg
  if (typeof reg !== 'string') {
    const names = new Set(reg.map(w => w.name))
    for (const k of [...statuses.keys()]) if (!names.has(k)) statuses.delete(k)
    for (const k of [...seenStatus]) if (!names.has(k.slice(0, k.indexOf(' ')))) seenStatus.delete(k)
    // ปิด worker (worker.mjs --end) takes it out of workers.json, so its report goes here too.
    const sessions = new Map(reg.map(w => [w.name, w.session]))
    await pruneReports($, k => sessions.get(k))
    for (const k of [...openReports]) if (!names.has(k)) openReports.delete(k)
  }
  const { threads, complete: threadsComplete } = await listThreadsChecked($).catch(() => ({ threads: [] as Thread[], complete: false }))
  current()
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
  const looseGone = await goneLoose($, threads)
  const { questions: qs, hidden } = openQuestions(list, threads, live.list, looseGone)
  // A failed queue listing or registry read says nothing about requests or workers: the stalls stand.
  // Each worker's live session, resolved once for this poll: the stall and limit passes read the same one.
  const found = typeof reg !== 'string' ? await liveFound($, reg, live, now, top && (top.some(e => e.name === 'last-live.json') ? inD('last-live.json') : null)) : liveAgents(list, live.list)
  const openStems = new Set(files.filter(e => e.kind === 'file').map(e => e.name.slice(0, -5)).filter(waiting))
  if (listed && typeof reg !== 'string') await stallPass($, D, reg, threads, threadsComplete, live, found, openStems, now, new Set(qs.filter(q => !q.review).map(q => q.worker)))
  current()
  // Every second, not only at a draw: a question gone for one write and asked again is asked again. Only from
  // a full read (registry, threads, agents), which alone says what is gone.
  if (typeof reg !== 'string' && threadsComplete && !live.error) {
    let gone = pruneAnswers(qs)
    const warned = new Map(reg.flatMap(w => {
      const t = threads.find(t => w.thread && t.id === w.thread)
      return [
        ...(stalls.has(w.name) ? [[`stall\n${w.name}`, stalls.get(w.name)!] as [string, number]] : []),
        ...(unreportedFor(w, t, now) !== undefined ? [[`done\n${w.name}`, t?.mtimeMs ?? 0] as [string, number]] : []),
      ]
    }))
    if (pruneDismissed(qs, reg, listed ? stems : undefined, warned)) gone = true
    if (gone) await keepAnswers($)
    await withdrawn($, prunedPresses.splice(0))
    for (const d of reaskedKept.splice(0)) {
      await note($, 'delivery', { what: 'answer', queued: true, worker: d.worker, outcome: 'asked again', text: d.text })
      toast($, `onscope: ไม่ส่งคำตอบ "${d.text}" ที่ค้างไว้ให้ ${d.worker} เพราะคำถามถูกถามใหม่หลังกด กดตอบใหม่ได้`)
    }
    for (const q of qs) if (!seenQuestions.has(keyOf(q))) {
      seenQuestions.add(keyOf(q))
      await note($, 'question.seen', { worker: q.worker, session: q.session, question: q.text, options: q.options.length, approval: q.approval, bare: Boolean(q.bare), loose: q.loose ?? null, askedAt: q.askedAt ? new Date(q.askedAt).toISOString() : null })
    }
    const asked = new Set(qs.map(keyOf))
    for (const k of [...seenQuestions]) if (!asked.has(k)) {
      seenQuestions.delete(k)
      await note($, 'question.gone', { worker: workerOf(k), question: textOf(k) })
    }
    for (const k of [...slots.keys()]) if (!asked.has(k)) slots.delete(k)
    if (phoneAsks.size) { const ids = new Set(qs.map(itemId)); for (const k of [...phoneAsks]) if (!ids.has(k)) phoneAsks.delete(k) } // #618: a question gone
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
  current()
  // Queued answers: tried once per good listing, only when the worker's session shows in it; a background worker's
  // when it shows idle, or not at all (stopped: the answer wakes it), or busy with an answer that is no approval (a
  // cross-session message reaches it now).
  const keptFor = new Set([...answered].filter(([, v]) => v.queued).map(([k]) => workerOf(k)))
  for (const worker of [...shellHeld]) if (!keptFor.has(worker)) shellHeld.delete(worker)
  for (const worker of new Set([...hungOf.keys(), ...hungLooked.keys()])) if (!shellHeld.has(worker)) forgetHung($, worker)
  for (const worker of keptFor) {
    if (queuedTried.get(worker) === goodPolls || delivering.has(worker) || (wakeBackoff.get(worker)?.at ?? 0) > goodPolls) continue
    queuedTried.set(worker, goodPolls)
    const f = await liveAgent($, worker)
    const own = f?.agent // its live session (liveAgent)
    // Held as busy with only a background shell after its turn: the item says so and offers the owner's stop.
    const shell = f?.entry?.kind === 'bg' && mayBeShell(own) && shellOnly(own, await sessionStatus($, own.pid, own.sessionId))
    if (shell !== shellHeld.has(worker)) {
      if (shell) shellHeld.add(worker)
      else shellHeld.delete(worker)
      await note($, 'held.shell', { worker, session: own?.sessionId ?? null, pid: own?.pid ?? null, shell })
      $.ui.invalidate('ui.render')
    }
    if (shell && own?.pid) void lookForHung($, D, worker, own.pid, now).catch(() => undefined)
    else forgetHung($, worker)
    const peerable = [...answered].some(([k, v]) => v.queued && workerOf(k) === worker && !keptApproval(v))
    // An old terminal worker's answer, kept by a pane before 0.3.11, is tried too: it is copied once and kept no more.
    if (f?.entry?.kind === 'bg' ? f.entry.session && (!own || !holds(own) || (peerable && own.kind === 'background')) : f?.entry || f?.agent) void deliverQueued($, worker, 'poll').catch(() => undefined)
  }
  // Workers with an [อนุมัติ] question still open or a permission request in the queue: that answer wakes them, never a
  // limit wake beside it. Only from complete reads (queue, every request, threads): a read that failed may hide either.
  if (typeof reg !== 'string' && !live.error && listed && threadsComplete) {
    const { keys: pending, complete } = await pendingOf($, D, openStems)
    const held = new Set(qs.filter(q => q.approval && !answered.has(keyOf(q)) && !chatClosed(q) && !dropped(qId(q), qStamp(q))).map(q => q.worker))
    for (const w of reg) if (pending.has(`${found.get(w.name)?.sessionId ?? w.session} ${w.name}`) || pending.has(`${w.session} ${w.name}`)) held.add(w.name)
    if (complete) await limitPass($, D, reg, found, threads, now, held)
  }
  current()
  // A worker counts while one of its gates is open: not answered, or answered and not yet seen. Per question, not per
  // worker (master review of #260, ตัดสินเอง): one answered gate no longer hides its worker's other open gate. A
  // review item never counts.
  const seen = (q: Question) => { const s = answered.get(keyOf(q)); return s !== undefined && s.seen !== false }
  const shownQs = qs.filter(q => !dropped(qId(q), qStamp(q)))
  const asking = list.filter(w => shownQs.some(q => q.worker === w.name && !q.review && !seen(q))).length
  current()
  const unreported = (typeof reg === 'string' ? [] : reg).filter(w => unreportedFor(w, threads.find(t => w.thread && t.id === w.thread), now) !== undefined).length
  const open = [...stems].filter(k => waiting(k) && !dropped(`req\n${k}`, 0)).length
  // A worker whose thread turns done or ✅ is toasted once; the workers already done at load are not.
  if (typeof reg !== 'string' && threadsComplete) {
    for (const w of reg) {
      const t = threads.find(t => w.thread && t.id === w.thread)
      if (!t || !finished({ check: checkMark(t.check), status: t.status }) || doneToasted.has(w.name)) continue
      doneToasted.add(w.name)
      if (doneSeeded) toast($, `✅ onscope: ${w.name} เสร็จแล้ว master ปิดให้เองเมื่อ PR merge แล้ว`)
    }
    doneSeeded = true
  }
  setStatus($, 'master', open + asking ? `🔔 ${open + asking} รอคุณ` : undefined)
  if (!seenLoaded) {
    const raw = await $.store.get(SEEN_KEY).catch(() => undefined)
    for (const k of Array.isArray(raw) ? raw : []) if (typeof k === 'string' && stems.has(k)) toastedRequests.add(k)
    seenLoaded = true
  }
  const fresh = [...stems].filter(k => !toastedRequests.has(k) && waiting(k))
  if (fresh.length) {
    for (const k of fresh) toastedRequests.add(k)
    toast($, `🔔 onscope: มีคำขออนุมัติใหม่ ${fresh.length} (/master)`)
    await $.store.set(SEEN_KEY, [...toastedRequests].slice(-200)).catch(() => undefined)
  }
  // Stalls count by name only: like a row's age, the minutes shown refresh at the next redraw.
  // A closed question's session turning gone (GONE_POLLS missed, its process ended) redraws too: that is when its
  // เปิดกลับมา shows, and when a loose thread's review items hide (looseGone). The ps behind it runs once per good listing, and only for such a session.
  const gone = await markGone($, qs)
  const stale = await markStale($, qs, now)
  current()
  // #545: the master writing owner-decisions.md redraws too, so a decision it adds shows within a poll.
  const owned = [DECISIONS_FILE, READY_FILE].map(n => top?.find(x => x.name === n))
  pollNow = now
  const stallDue = stallWaiting && paneSeenAt > 0 && now - Math.max(lastPressAt, paneSeenAt) >= STALL_MS // #1139: crossing 10 minutes redraws once
  const deadDue = stallWaiting && paneSeenAt > 0 && now - Math.max(lastPressAt, paneSeenAt) >= DEAD_MS // crossing 20 minutes redraws once
  const sig = `${stallDue}${deadDue}#` + files.map(e => `${e.name}:${e.mtimeMs}`).sort().join('|') + `#${asking}#${unreported}#${[...stalls.keys()].join()}#${gone}#${[...looseGone].join()}#${stale}#${owned.map(x => (x ? `${x.mtimeMs}:${x.size}` : '')).join()}#${open}#${[...ownWaits.values()].map(v => v.label).join()}`
  const agentSig = JSON.stringify(live.list) + (live.error ?? '')
  if (sig !== shownQueue || agentSig !== shownAgents) {
    shownQueue = sig
    shownAgents = agentSig
    $.ui.invalidate('ui.render')
  }
  await flush($, D)
}

// Started once per copy of the module: by session.start, else by the master's next draw, turn or /master-pane (a hot
// reload, or a lost hooks worker, gives a fresh copy whose timers are gone; within one copy `every` runs until
// cancelled). tick catches its own errors; anything that still escapes is logged too.
function startPolling($: EngineInterface, by: string) {
  if (poll) return
  poll = $.clock.every(POLL_MS, () => void tick($).catch(err => note($, 'poll.error', { message: errText(err) }).catch(() => undefined)))
  void $.session.id().catch(() => undefined).then(master => noteNow($, 'poll.start', { by, ms: POLL_MS, master })).catch(() => undefined)
}

async function openPane($: EngineInterface, t: Theme, focus: boolean, by: string) {
  const r = await $.ui.open({ id: PANE, title: TITLE, ...(focus ? { focus: true as const } : {}), backgroundColor: PALETTES[t].backdrop })
  void noteNow($, 'pane.open', { by, placed: r.isPlaced, ...(r.isPlaced ? {} : { reason: r.reason }) }).catch(() => undefined)
  return r
}

// The peer-message taker behind the session.receive hook (see there): a worker's STATUS line and its latest report.
// The sender and body come from the engine's peer origin (Claude Code 2.1.318: `name`, and `body` with the envelope
// stripped); a real e.text is "Another Claude session sent a message:\n<cross-session-message …>…" with a trailer, so
// the envelope is looked for anywhere in it only when the origin has none.
type PeerOrigin = { name?: unknown; body?: unknown; verifiedPeerPid?: unknown }
let registry: Worker[] | undefined // workers.json as the last poll (or the first message) read it
async function takeStatus($: EngineInterface, e: SessionReceiveInput, next: Next<'session.receive'>) {
  if (e.origin.kind !== 'peer' && e.origin.kind !== 'peer-send-message') return next(e)
  const o = e.origin as PeerOrigin
  const wrap = ENVELOPE.exec(e.text)
  const sender = typeof o.name === 'string' && o.name ? o.name : wrap?.[1]
  const body = peerBody(o, e.text) ?? ''
  const found = /^ONSCOPE-STATUS (\{.*\})[ \t]*$/m.exec(body)
  const line = found?.[1]
  if (!sender) return next(e)
  const D = await masterData($)
  if (!D) return next(e)
  if (!registry) {
    const reg = await readWorkers($, D)
    if (typeof reg !== 'string') registry = reg
  }
  // An adopted worker's session keeps the owner's name for it (worker.mjs --adopt), so it is found by the
  // kernel-checked pid of its live session instead, and first: its own name may be another worker's. Never by name: any
  // session can be named after an adopted worker (master review 4).
  const lookup = async () => (await adoptedBy($, registry, o.verifiedPeerPid)) ?? (WORKER_NAME.test(sender) ? registry?.find(w => w.name === sender && w.kind !== 'adopted') : undefined)
  let entry = await lookup()
  // A worker registered since the registry was kept (an adoption, a start) is missed by it: read it fresh once
  // (master review 6).
  if (!entry) {
    const reg = await readWorkers($, D)
    if (typeof reg !== 'string') {
      registry = reg
      entry = await lookup()
    }
  }
  if (!entry) return next(e)
  const worker = entry.name
  let s: { id?: unknown; worker?: unknown; state?: unknown; next?: unknown } | undefined
  try {
    s = line ? JSON.parse(line) : undefined
  } catch {}
  // Any other text is the worker's report or its ล่าสุด note (the รายงาน tab); the master model still gets it. A
  // failure here never keeps the message from the master.
  const rest = (found ? body.replace(found[0], '') : body).trim()
  if (rest) await keepReport($, registry!, entry, rest, o.verifiedPeerPid, readsAsReport(rest, s?.worker === worker ? s?.state : undefined)).catch(() => undefined)
  if (!found || !s || s.worker !== worker) return next(e)
  // Deduped by sender and message id; a STATUS without an id is taken every time (its body may
  // repeat an earlier one legitimately: A, B, A).
  const id = typeof s.id === 'string' && s.id ? `${worker} ${s.id}` : undefined
  if (!id || !seenStatus.has(id)) {
    if (id) seenStatus.add(id)
    if (seenStatus.size > 500) seenStatus.delete(seenStatus.values().next().value as string)
    statuses.set(worker, { state: typeof s.state === 'string' ? s.state : undefined, next: typeof s.next === 'string' ? s.next : undefined })
    $.ui.invalidate('ui.render')
  }
  if (!rest) return { consumed: 'onscope master pane: worker status' }
  return next({ ...e, text: e.text.replace(`${found[0]}\n`, '').replace(found[0], '') })
}

// The adopted worker whose live session is the process `pid` (kernel-checked), if any.
async function adoptedBy($: EngineInterface, reg: Worker[] | undefined, pid: unknown): Promise<Worker | undefined> {
  const adopted = (reg ?? []).filter(w => w.kind === 'adopted')
  if (typeof pid !== 'number' || !adopted.length) return undefined
  const live = liveAgents(reg!, (await readAgents($, await $.clock.now())).list)
  return adopted.find(w => live.get(w.name)?.pid === pid)
}

// A row is written only by the worker's own session: the kernel-checked pid of the connecting process
// (origin.verifiedPeerPid) must be the pid `claude agents` lists for the worker's live session (lib/live.ts, as
// liveAgent finds it: the registry's when listed, else one unclaimed background session of its name or worktree), in
// `reg`, the registry `w` came from. A message with no verified pid, or from any other session (an interactive one
// named like the worker included), writes nothing. The report stays keyed by the registry's session: that names this
// registration of the worker.
async function keepReport($: EngineInterface, reg: Worker[], w: Worker, text: string, pid: unknown, report: boolean) {
  if (typeof pid !== 'number' || !w.session) return
  if (liveAgents(reg, (await readAgents($, await $.clock.now())).list).get(w.name)?.pid !== pid) return
  const at = await $.clock.now()
  await takeReport($, w.name, w.session, text, at, report)
  await addToFeed($, w.name, text, at)
  $.ui.invalidate('ui.render')
}

// What the pane draws from (#753): read here, never in the draw. One read at a time; a draw starts one, and a read
// whose result differs from the last redraws. The draw that shows a read's result starts none: it would find the same.
// A read running past TICK_STUCK_MS by the poll's clock is stuck: the next draw starts another, and the stuck one, should
// it resume, is dropped (as tick does).
type Prepared = { D: string | undefined; now: number; snap: Snapshot; theme: Theme }
const EMPTY_SNAPSHOT: Snapshot = { cards: [], questions: [], rows: [], scopes: [], problems: [], working: 0, decisions: [], ready: [], missed: [] }
let prepared: Prepared | undefined
let preparing = false
let preparingAt = 0
let prepareGen = 0
let preparedSig = ''
let preparedFresh = false // a read's result not drawn yet: the draw its invalidate brings starts no read (a sig with a
// clock-derived field, such as startedMs, would otherwise read and redraw without end)
let prepareAgain = false // a draw came while a read ran, maybe after a write that read did not see: read once more
function preparePane($: EngineInterface) {
  if (preparedFresh) return void (preparedFresh = false)
  if (preparing && tickAt - preparingAt < TICK_STUCK_MS) return void (prepareAgain = true)
  const gen = ++prepareGen
  preparing = true
  preparingAt = tickAt
  void (async () => {
    const D = await masterData($).catch(() => undefined)
    if (D) startPolling($, 'draw') // before the slow reads: the poll's clock is what finds a stuck one
    const now = await $.clock.now()
    let next: Prepared = { D, now, snap: EMPTY_SNAPSHOT, theme: 'default' }
    if (D) {
      await loadQuota($)
      await loadAnswers($)
      await loadReports($)
      await loadFeed($)
      const snap = await snapshot($, D)
      await lookForAnswers($)
      next = { D, now, snap, theme: await currentTheme($) }
    }
    if (gen !== prepareGen) return // taken over while stuck: the newer read draws
    const sig = JSON.stringify({ ...next, now: 0 }) // the clock alone redraws nothing, as before: the poll's tick does
    prepared = next
    if (sig !== preparedSig) {
      preparedSig = sig
      preparedFresh = true
      $.ui.invalidate('ui.render')
    }
  })().catch(err => note($, 'prepare.error', { message: errText(err) }).catch(() => undefined)).finally(() => {
    if (gen !== prepareGen) return
    preparing = false
    if (prepareAgain) {
      prepareAgain = false
      preparePane($)
    }
  })
}

export const register: Register = on => {
  // Matched on isInteractive: the band holds the module's one unmatched session.start hook.
  on('session.start', { isInteractive: true }, async ($, e, next) => {
    // Before the hooks next() runs, so none of them gets the last session's data dir or files.
    masterAt = undefined
    desktopAt = recordSeen = recordDir = undefined
    parsedAt.clear()
    prepared = undefined
    preparedSig = ''
    preparedFresh = prepareAgain = preparing = false
    prepareGen++ // a read still running for the last session draws nothing
    atOnceTold = undefined // #1122: a new session in the same loaded module is told of a bad broker.json again
    const started = await next(e)
    await $.command.register({ name: 'master-pane', description: 'เปิด onscope master pane: การอนุมัติ คำถาม workers โควตา (/master-pane theme amber|default)', argumentHint: '[theme amber|default]' })
    const D = await masterData($)
    if (D) {
      // masterPaneReplies: typed @worker replies (the owner's words) a pane before 0.3.11 kept; nothing reads it now.
      void Promise.resolve().then(() => $.store.delete('masterPaneReplies')).catch(() => undefined)
      startPolling($, 'session.start')
      void currentTheme($).then(t => openPane($, t, true, 'session.start')).catch(() => undefined)
    }
    return started
  })

  // Opens the pane, or sets the theme. Nothing else: no argument decides a request.
  on('command.run', { command: 'master-pane' }, async ($, e) => {
    recheckDesktop()
    if (!(await masterData($))) return { text: 'onscope: session นี้ไม่ใช่ master (เริ่มด้วยบรรทัดที่ /setup พิมพ์ให้)' }
    startPolling($, 'command')
    const words = e.args.trim().split(/\s+/)
    if (words[0] === 'theme') {
      if (words[1] !== 'amber' && words[1] !== 'default') return { text: 'onscope: ใช้ /master-pane theme amber หรือ /master-pane theme default' }
      theme = words[1]
      await $.store.set(THEME_KEY, theme)
      await openPane($, theme, true, 'command')
      $.ui.invalidate('ui.render')
      return { text: `onscope: master pane ใช้ธีม ${theme}` }
    }
    paneSeenAt = 0 // #1139: opening it again starts a new 10 minutes before the stall line
    await openPane($, await currentTheme($), true, 'command')
    return { text: 'onscope: เปิด master pane แล้ว' }
  })

  on('session.measure', ($, e, next) => {
    if (e.rateLimits?.length) void keepQuota($, e.rateLimits).catch(() => undefined)
    void quotaToasts($, e.rateLimits).catch(() => undefined) // never awaited: a toast never holds the turn
    $.ui.invalidate('ui.render')
    if (!poll) void masterData($).then(D => D && startPolling($, 'turn')).catch(() => undefined)
    return next(e)
  })

  // A close the pane's hooks hear (the owner's or a plugin's; an unload is gone before any hook runs).
  on('ui.close', { id: PANE }, async ($, e, next) => {
    void noteNow($, 'pane.closed', { origin: e.origin?.kind }).catch(() => undefined)
    return next(e)
  })

  // A worker's `ONSCOPE-STATUS {json}` line from a peer is taken here, so the master model never
  // spends tokens on it. Deduped by its id (spike S6: one message can arrive twice).
  // The sender is the outer <cross-session-message from-name="..."> the harness wraps a peer's
  // message in; a STATUS line counts only when its worker is that sender and is in workers.json.
  // A message that is only the STATUS line is consumed; any other text is passed on without it.
  // A failure anywhere in it hands the message on unchanged: the model still gets it.
  // First an answer the master pane handed over to this session (takeAnswer): every session runs this mod.
  on('session.receive', async ($, e, next) => (await takeAnswer($, e)) ?? takeStatus($, e, next)).catch(($, e, next) => next(e))

  // `@<worker> <text>` typed in the master goes to that worker (forwardReply); a failure enters it as typed.
  on('prompt.submit', ($, e, next) => forwardReply($, e, next)).catch(($, e, next) => next(e))

  // A focus move the person makes (Tab, an arrow, a click; origin person) is an input that reached the pane (#1139);
  // one the pane makes itself (keepFocus, focusNext; origin plugin) is not.
  on('ui.focus', { requestId: PANE }, ($, e, next) => {
    if (e.origin.kind === 'person') stamp($)
    focusAt = e.element
    return next(e)
  })
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button } = elements
    const Svg = 'Svg' in elements ? elements.Svg : undefined // desktop, vscode and mobile draw Svg; the terminal keeps text
    // #753: the draw awaits no engine call. It draws what the last read prepared and starts the next read, which
    // redraws once what it read changed: a draw held through Claude Code's own stall (tens of seconds while it loads a
    // big transcript on resume) ran past its signal, and two such overruns unloaded the whole plugin as a runaway.
    preparePane($)
    const ready = prepared
    if (!ready) return <Text dimColor>onscope: กำลังโหลด master pane…</Text>
    const { D, snap } = ready
    const now = Math.max(ready.now, tickAt) // ages move with the poll's clock, a read or not
    if (!D) return <Text dimColor>onscope: session นี้ไม่ใช่ master จึงไม่แสดงการอนุมัติ</Text>
    startPolling($, 'draw')
    const P = PALETTES[ready.theme]
    lastSurface = e.surface
    const desktop = e.surface === 'desktop' && Svg !== undefined
    const width = e.props.bodyColumns
    paneColumns = width
    const cut = (s: string, n = width - 6) => ([...s].length > n ? `${[...s].slice(0, Math.max(1, n - 1)).join('')}…` : s)
    // #618: what the phone shows of a command or an approval to read: up to three lines, and a longer one says how much is
    // cut and where the rest is, never a bare ellipsis (security review: a tail past the edge would be approved unseen).
    // lead: what stands before it on the same line (the worker, the tool); the notice's own length is kept out of the room.
    // The room is counted in display columns, not characters (#986 item 3): a wide character takes two, a Thai vowel or
    // tone mark none. The notice counts the characters cut.
    const phoneCut = (s: string, lead = 0) => {
      const room = 3 * Math.max(20, width - 6) - lead
      const chars = [...s]
      if (cellWidth(s) <= room) return s
      const told = (n: number) => ` … (ตัดไป ${n} ตัวอักษร ดูทั้งหมดใน รายละเอียด)`
      // The notice is sized for the most it could count: cutting more only makes its number longer.
      const left = Math.max(0, room - cellWidth(told(chars.length)))
      let keep = 0
      for (let used = 0; keep < chars.length; keep++) {
        used += cellsOf(chars[keep]!)
        if (used > left) break
      }
      return `${chars.slice(0, keep).join('')}${told(chars.length - keep)}`
    }
    // An answered question leaves the box (owner 2026-11-02: answered from the master, gone from it),
    // until its answer is seen not to have reached the worker. Answers to questions gone are dropped.
    // Pruned in the poll alone, from a full read: the last read's snapshot hides questions it could not read.
    const asked = snap.questions.filter(q => (answered.get(keyOf(q))?.seen === false || !answered.has(keyOf(q))) && !dropped(qId(q), qStamp(q)))
    // #439: a request a newer one of the same worker session asks again (the same tool and input) is superseded and
    // leaves the list, so it stays short; only the newest of them still open is drawn. One the broker still waits on
    // comes back once the newer is decided or dropped: a press decides the one request it shows, never a hidden one.
    const newest = new Map<string, Card & { req: Request }>()
    for (const c of snap.cards) {
      if (!('req' in c) || decided.has(c.stem) || dropped(`req\n${c.stem}`, 0)) continue
      const k = `${c.req.session}\n${c.req.worker}\n${c.req.tool}\n${JSON.stringify(c.req.input)}`
      const o = newest.get(k)
      if (!o || c.req.createdMs > o.req.createdMs || (c.req.createdMs === o.req.createdMs && c.stem > o.stem)) newest.set(k, c)
    }
    const kept = new Set<Card>(newest.values())
    const cards = snap.cards.filter(c => !dropped(`req\n${c.stem}`, 0) && (!('req' in c) || decided.has(c.stem) || kept.has(c)))
    // Every item drawn, with its actions: for the incident file, and logged when its look changes.
    // item() opens an entry and every chip drawn until shut() records its label there, so the actions logged
    // are the buttons drawn. An item function calls item() before its first chip and returns shut(<its Box>).
    const items: Drawn[] = []
    let open: Drawn | undefined
    const item = (id: string, kind: string, text: string, why?: string) => void items.push((open = { id, kind, text, actions: [], ...(why ? { why } : {}) }))
    const shut = <T,>(drawnBox: T): T => ((open = undefined), drawnBox)
    const done = new Set(snap.questions.filter(q => !asked.some(a => a.worker === q.worker && !a.review)).map(q => q.worker))
    for (const r of snap.rows) if (done.has(r.name)) r.asking = false
    const exact = (a: Question, b: Question) => a.worker !== b.worker && a.text === b.text && a.options.join('|') === b.options.join('|')
    const joined = (a: Question, b: Question) => merges.get(`${keyOf(a)}\n\n${keyOf(b)}`) === true
    // Never across the old group (#351): a live question is never folded in, or dropped, as an old one's twin.
    const same = (a: Question, b: Question) => isOld(a, now) === isOld(b, now) && (exact(a, b) || joined(a, b))
    const shown = asked.filter((q, i) => !asked.slice(0, i).some(p => same(p, q)))
    suggestMerges($, shown)
    const suggested = (q: Question) => (hints?.sig === shown.map(keyOf).join('\n\n') ? hints.pairs : []).filter(p => p.startsWith(`${keyOf(q)}\n\n`) && !merges.has(p))
      .map(p => ({ pair: p, other: shown.find(x => p === `${keyOf(q)}\n\n${keyOf(x)}`) })).filter(s => s.other)
    // Review items ([รีวิว]) hold no step: they go in their own box below, never counted as waiting on the owner.
    const reviews = shown.filter(q => q.review)
    // A closed session's old or already-answered question waits apart, folded (issue #351), never counted as waiting.
    const olds = shown.filter(q => isOld(q, now))
    const gates = shown.filter(q => !q.review && !isOld(q, now))
    const focusable = shown.filter(q => showOld || !isOld(q, now)) // a folded old question is not drawn
    // What the รอคุณ box shows, and a worker stopped at the usage limit that only a press of ตอบ wakes (#764).
    const prompted = snap.rows.filter(onPrompt)
    for (const w of [...promptSeenAt.keys()]) if (!prompted.some(r => r.name === w)) promptSeenAt.delete(w)
    for (const r of prompted) if (!promptSeenAt.has(r.name)) promptSeenAt.set(r.name, now)
    const missedRows = snap.missed.filter(m => !missedPressed.has(m.id)) // a press since the last read hides its row at once
    const waiting = cards.length + gates.length + missedRows.length + snap.rows.filter(r => !r.pending && !r.asking && lane(r) === 'รอคุณ').length
    // #545: with open decisions below, nothing waiting here is only no request or question, not nothing at all.
    const empty = <Text color={P.dim}>{snap.decisions.length > 0 ? 'ไม่มีคำขอหรือคำถามรอคุณ' : 'ไม่มีอะไรรอคุณ ✨'} {snap.working} sessions กำลังทำงาน</Text>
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
    let infoKeyFree = true // #618: i opens the first phone request card's details

    const wide = width >= 90
    // #966: Orca mobile gives the pane 60 columns or fewer: one column, the รอคุณ box first, a one-line quota and counters,
    // everything else folded behind o. Drawing only: the buttons and their press paths are the same.
    // The engine seats a pane inline only when the terminal is too narrow to dock (under 110 columns): a phone, or a small
    // window. A pane docked beside a desk transcript is 40% of the terminal and may be 60 columns or fewer: that stays the desk's.
    const phone = e.props.placement === 'inline' && width <= PHONE_COLUMNS
    // The inner width of a cockpit box: three in a row when wide, two side by side when docked.
    const boxInner = Math.max(10, Math.floor((width - (wide ? 4 : 2)) / (wide ? 4 : 2)) - 4)
    // #779: in the wide row the counters keep their own width (flexShrink 0) and ON SCOPE starts from none (width 0,
    // the basis a Box grows from, as Box takes no flexBasis), so it takes what the row leaves, never under its 18
    // columns, and its long warning lines cut there instead of sizing the row and squeezing the counters until their
    // labels wrap a letter a line. Docked, beside the quota, it keeps its own width.
    const box = (key: string, children: RenderChildren, grow = 1, fit: { flexShrink?: number; width?: number; minWidth?: number } = {}) => (
      <Box key={key} borderStyle="round" borderColor={P.line} flexDirection="column" paddingX={1} flexGrow={grow} minWidth={18} {...fit}>{children}</Box>
    )
    const meters = ['five_hour', 'seven_day'].map(kind => {
      const r = quota.find(q => q.kind === kind)
      const name = kind === 'five_hour' ? '5h' : '7d'
      // A window with no figure says why (#764): no reading yet, or Claude Code's readings never carried it.
      if (!r) return <Text key={`meter-${name}`} color={P.dim}>{name} – {quota.length ? 'Claude Code ไม่ได้ส่งค่านี้' : 'ยังไม่มีค่า'}</Text>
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
        {counter('รอคุณ', waiting, P.accent)}
        {counter('ทำงาน', count('ทำงาน'), P.ok)}
        {counter('ว่าง', count('ว่าง'), P.dim)}
        {counter('เสร็จ', count('เสร็จ'), P.done)}
        <Box key="count-parked" flexDirection="column">
          <Button key="parked" plain hotkey="p" onPress={() => { stamp($); showParked = !showParked; $.ui.invalidate('ui.render') }}><Text color={P.dim}>{showParked ? 'พักไว้ ▴' : 'พักไว้ ▾'}</Text></Button>
          <Text bold color={P.text}>{parked}</Text>
        </Box>
      </Box>
    ), 2, { flexShrink: 0 })
    const scopeBox = box('onscope-strip', [
      <Box key="scope-head" flexDirection="row" justifyContent="space-between">
        <Text color={P.dim}>ON SCOPE</Text>
        <Text color={outside ? P.warn : P.ok}>{edited.length ? `${inside}/${edited.length}` : '–'}</Text>
      </Box>,
      <Text key="scope-bars" wrap="truncate-end">{snap.scopes.map(s => <Text key={`seg-${s.name}`} color={!s.owns || !s.edited ? P.track : s.outside.length ? P.bad : P.ok}>{'━'.repeat(Math.max(3, Math.floor(boxInner / Math.max(1, snap.scopes.length)) - 1))} </Text>)}</Text>,
      problemsInScope.length ? null : <Text key="scope-ok" color={P.dim}>{snap.scopes.length ? 'ทุก worker อยู่ใน owns' : 'ยังไม่มี worker'}</Text>,
      ...problemsInScope.map(s =>
        !s.owns
          ? <Text key={`scope-${s.name}`} color={P.dim} wrap="truncate-end">{s.name} ไม่มี owns</Text>
          : <Text key={`scope-${s.name}`} color={P.warn} wrap="truncate-end">⚠ {s.name} {s.inside}/{s.edited} นอก owns: {s.outside.slice(0, 2).join(', ')}{s.outside.length > 2 ? ` +${s.outside.length - 2}` : ''}</Text>),
    ], 1, wide ? { width: 0 } : {})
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
    const chip = (key: string, text: string, press: () => void, tone: Tone = 'normal', hotkey?: string, grow?: boolean) => {
      open?.actions.push(text)
      const fill = tone === 'primary'
      // A quiet one reads as a link (owner 2026-11-03: dim text did not look pressable): accent, underlined.
      const button = <Button key={key} plain hotkey={hotkey} label={text} onPress={press}><Text wrap="wrap" bold={fill} underline={tone === 'quiet'} color={fill ? P.backdrop : tone === 'quiet' ? P.accent : P.text}>{text}</Text></Button>
      if (tone === 'quiet') return <Box key={`${key}-chip`}>{button}</Box>
      // #618: on the phone a request's two buttons share the row, each half of it, so a thumb finds them.
      return <Box key={`${key}-chip`} borderStyle="round" borderColor={fill ? P.accent : P.hot} backgroundColor={fill ? P.accent : undefined} paddingX={1} flexShrink={1} flexGrow={grow ? 1 : undefined} justifyContent={grow ? 'center' : undefined}>{button}</Box>
    }

    // #618: the phone's รายละเอียด fold of a request card or an [อนุมัติ] question; i goes to the first one still open.
    const foldChip = (key: string, open: Set<string>, id: string, waits: boolean) => (
      chip(key, open.has(id) ? 'ซ่อนรายละเอียด ▴' : 'รายละเอียด ▾', () => { stamp($); if (!open.delete(id)) open.add(id); $.ui.invalidate('ui.render') }, 'quiet', waits && infoKeyFree ? ((infoKeyFree = false), 'i') : undefined)
    )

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
      // #618: the phone draws a plain request short, its buttons first; a destructive one keeps the full card.
      const compact = phone && 'req' in c && !c.danger
      const deny = STEM.test(c.stem) && !done && (
        chip(`deny-${c.stem}`, 'ปฏิเสธ', onPress($, () => decide($, c.stem, 'deny'), c.stem, true), 'normal', denyKey, compact)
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
      const judgeWhy = done ? undefined : judgeLine(req)
      // #618 (owner 2026-12-05, phone: "ปุ่มเล็กไป ต้องเลื่อนจอเยอะ"): on the phone a plain request is the worker and
      // its command (up to three lines), how long it waits, why push asks (a warning is read before อนุมัติ, as at the
      // desk), then the two buttons, each half the row; the reason, the cwd, the whole command and เปิด session fold
      // behind รายละเอียด (key i on the first card). The press paths are the same.
      if (compact) {
        const more = phoneDetails.has(c.stem)
        const tool = `${req.tool}${req.tool === 'Bash' ? ' $' : ''}`
        // The head stays as it was when รายละเอียด opens: the whole command is drawn below the buttons, so they do not
        // move under the finger (#986 item 2). the details draw `full`, not the capped `shown` (a long command of short lines passes the raw MAX_SUBJECT test and is longer once its newlines read as ⏎).
        const brief = phoneCut(full, cellWidth(`${req.worker} ${tool} `))
        return shut(
          <Box key={`card-${c.stem}`} flexDirection="column">
            <Text bold wrap="wrap">{req.worker} <Text color={P.dim}>{tool}</Text> {brief}</Text>
            <Text color={P.dim}>{age(now - req.createdMs)} ที่แล้ว · {c.expired ? 'หมดเวลา' : `เหลือ ${left(req.expiresMs - now)}`}</Text>
            {req.pushAsks && <Text color={P.warn} wrap="wrap">ทำไมถาม push: {clean(req.pushAsks)}</Text>}
            {judgeWhy && <Text color={P.warn} wrap="wrap">เหตุผลที่ judge ไม่อนุมัติ: {clean(judgeWhy)}</Text>}
            {done ? (
              <Box flexDirection="row" gap={2}><Text color={P.dim}>{done} รอ worker</Text>{hide}</Box>
            ) : (
              <Box flexDirection="row" gap={1}>
                {!c.expired && chip(`allow-${c.stem}`, 'อนุมัติ', onPress($, () => pressAllow($, c.stem, req.nonce, req.expiresMs, isArmed, false, Boolean(allowKey)), c.stem), 'primary', allowKey, true)}
                {deny}
                {hide}
              </Box>
            )}
            {foldChip(`details-${c.stem}`, phoneDetails, c.stem, !done && !c.expired)}
            {more && (
              <Box flexDirection="column">
                {brief !== full && <Text wrap="wrap">{full}</Text>}
                {reason && <Text color={P.dim} wrap="wrap">เหตุผล: {cut(clean(reason))}</Text>}
                <Text color={P.dim} wrap="wrap">cwd {clean(req.cwd)}</Text>
                {!done && openButton(req.worker)}
              </Box>
            )}
          </Box>
        )
      }
      // A destructive request gets no key (it takes two presses). A keyed อนุมัติ ignores a press within
      // CONFIRM_MS of the last decision, so a key pressed twice as one card leaves does not land on the next.
      return shut(
        <Box key={`card-${c.stem}`} flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Text bold wrap="wrap">{req.worker} <Text color={P.dim}>{req.tool}{req.tool === 'Bash' ? ' $' : ''}</Text> {shown}</Text>
            <Text color={P.dim}>{age(now - req.createdMs)} ที่แล้ว · {c.expired ? 'หมดเวลา' : `เหลือ ${left(req.expiresMs - now)}`}</Text>
          </Box>
          {reason && <Text color={P.dim}>  เหตุผล: {cut(clean(reason))}</Text>}
          {judgeWhy && <Text color={P.warn} wrap="wrap">  เหตุผลที่ judge ไม่อนุมัติ: {clean(judgeWhy)}</Text>}
          {req.pushAsks && <Text color={P.warn} wrap="wrap">  ทำไมถาม push: {clean(req.pushAsks)}</Text>}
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
    const question = (q: Question) => {
      const key = keyOf(q)
      const sent = answered.get(key)?.text
      const picked = drafts.get(key)
      const id = itemId(q)
      const mine = asked.filter(x => sameSet(x, q))
      const unsent = unsentOf(q, asked)
      const held = unsent.filter(x => drafts.has(keyOf(x))).length
      const twins = asked.filter(x => same(q, x))
      // One press per question at a time: a handover waits up to HANDOVER_ACK_MS for its ack, and a second press
      // meanwhile would hand over a second owner's prompt.
      const pick = (o: string) => onPress($, () => answerIn($, q, o, e.surface, asked, twins).then(focusNext($, q, focusable)), `answer:${key}`)
      const like = suggested(q)
      // A pick held here and then decided in the chat: the chat's decision stands, and the held pick is not sent.
      // Twins: the buttons go only once every one of them is decided (in the chat, or sent from here); a press then
      // answers only the ones still open (answerIn).
      const decidedIn = [q, ...twins].map(x => ({ x, chat: chatDecisionOf(x, now) }))
      const undecided = decidedIn.filter(({ x, chat }) => !chat && !answered.has(keyOf(x)))
      const inChat = sent === undefined ? decidedIn.filter(d => d.chat) : []
      const chat = undecided.length ? undefined : inChat[0]?.chat
      const answerable = sent === undefined && picked === undefined && undecided.length > 0
      const live = WORKER_NAME.test(q.worker) && !q.loose
      const queued = answered.get(key)?.queued === true
      const peered = answered.get(key)?.peer === true
      const woken = answered.get(key)?.woken === true
      const shelled = queued && answered.get(key)?.held === true && !answered.get(key)?.open && shellHeld.has(q.worker)
      const hung = shelled ? hungOf.get(q.worker) : undefined // since when; #697: its shells used no CPU and wrote nothing for the stall limit
      const state = q.loose === 'closed' ? 'closed-session' : !WORKER_NAME.test(q.worker) ? 'buttonless' : queued ? 'answer-queued' : sent !== undefined ? 'answer-not-arrived' : picked !== undefined ? 'picked' : q.bare ? 'no-choices' : 'open'
      const reopenable = q.loose === 'closed' && q.gone === true && Boolean(q.session) && Boolean(D)
      // Why a reopen is offered goes with the item's draw (item.drawn, and the incident's drawn list).
      item(`q-${id}`, `question:${state}`, `${q.worker}: ${q.text}`, reopenable ? `reopen offered: session ${q.session} not in ${missedPolls(q.session!)} good claude agents --json listings in a row (${GONE_POLLS} needed), no process runs it, and no worker holds the thread` : undefined)
      const drop = chip(`close-q-${id}`, 'ทิ้ง', onPress($, () => dropQuestion($, q, twins, `question:${state}`, live, asked, e.surface).then(focusNext($, q, focusable))), 'quiet')
      // #618: on the phone an [อนุมัติ] question is its text (up to three lines, a longer one cut with a notice), then its
      // choices grown like the request card's buttons (two share the row, more take a row each); the whole text and
      // ไม่ทำ, เก็บไว้ทีหลัง, อื่นๆ fold behind รายละเอียด (key i on the first item still to answer). Same answer path.
      const compact = phone && q.approval === true
      const more = compact && phoneAsks.has(id)
      const short = compact ? phoneCut(q.text, cellWidth(`${[q.worker, ...twins.map(x => x.worker)].join(', ')} อนุมัติ `)) : q.text
      const brief = short // the whole text is drawn below the choices once รายละเอียด opens, so they do not move (#986 item 2)
      const choices = answerable && q.options.length > 0 && WORKER_NAME.test(q.worker) // the quiet answers fold on the phone
      const quiet = answerable && WORKER_NAME.test(q.worker) && (!compact || more || !choices) // ไม่ทำ … อื่นๆ drawn
      const folds = compact && (short !== q.text || choices) // รายละเอียด drawn
      return shut(
      <Box key={`item-q-${id}`} flexDirection="column">
        {(unsent.length > 1 || held > 0) && mine.find(x => shown.includes(x)) === q && (
          <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
            <Text color={P.accent}>{q.worker} ถาม {mine.length} ข้อ: ตอบครบแล้วส่งให้ทีเดียว (ตอบแล้ว {mine.length - unsent.length + held}/{mine.length})</Text>
            {/* ส่งเท่าที่ตอบ: a deliberate partial send of the picks held so far; the rest stays open. Also the way out for
                picks left held when the worker took the set's other questions out: then it sends them as the whole set. */}
            {held > 0 && WORKER_NAME.test(q.worker) && chip(`send-part-${id}`, held < unsent.length ? `ส่งเท่าที่ตอบ (${held})` : `ส่งคำตอบ (${held})`, onPress($, () => {
              const first = unsent.find(x => drafts.has(keyOf(x)))!
              return answerOne($, first, '', e.surface, asked, true).then(focusNext($, first, focusable))
            }), 'quiet')}
          </Box>
        )}
        {q.loose && <Text color={P.dim}>{q.loose === 'live' ? 'ไม่ได้เป็น worker แล้ว ตอบใน session นี้ได้' : q.gone ? 'session ของคำถามนี้ปิดอยู่ เปิดกลับมาก่อนจึงจะตอบได้' : q.session && missedPolls(q.session) === 0 ? 'session ของคำถามนี้ยังเปิดอยู่ (ไม่ได้เป็น worker) ตอบใน session นั้นได้เลย' : 'session ของคำถามนี้ไม่ได้อยู่ในรายการ กำลังตรวจว่าปิดไปจริงไหม'}</Text>}
        {q.loose === 'closed' && qStamp(q) > 0 && <Text color={P.dim}>ถามไว้ {ago(now - qStamp(q))}</Text>}
        {q.stale && <Text color={P.warn} wrap="wrap">อาจไม่ต้องตอบแล้ว: {q.stale} ตรวจแล้วกด ทิ้ง ได้</Text>}
        {reopenable && <Box paddingLeft={2}>{chip(`reopen-${id}`, 'เปิดกลับมา', onPress($, () => reopen($, D, q.session!, e.surface)), 'normal', nextKey())}</Box>}
        <Text wrap="wrap"><Text bold>{[q.worker, ...twins.map(x => x.worker)].join(', ')}</Text> {q.approval ? <Text bold color={P.warn}>อนุมัติ</Text> : q.review ? <Text color={P.dim}>รีวิวทีหลัง</Text> : <Text color={P.accent}>?</Text>} <Text color={sent ? P.dim : P.text}>{brief}</Text></Text>
        {sent !== undefined && WORKER_NAME.test(q.worker) && (
          <Box flexDirection="row" flexWrap="wrap" gap={2} paddingLeft={2}>
            {hung && <Text color={P.warn} wrap="wrap">⚠ hung: ไม่มี CPU และไม่มี output ใหม่มา {Math.max(1, Math.floor((now - hung) / 60_000))} นาที แนะนำ หยุด shell แล้วส่ง</Text>}
            <Text color={P.warn} wrap="wrap">⚠ คำตอบ "{sent}" ยังไม่ถึง {q.worker} {queued ? `${keptWhy(q.worker, answered.get(key) ?? {}, shelled)}${shelled ? ` (พักไว้ ${Math.max(0, Math.floor((now - (answered.get(key)?.at ?? now)) / 60_000))} นาที)` : ''}` : peered ? (answered.get(key)?.inbox ? '(อยู่ใน inbox ของมันแล้ว รอ worker อ่าน จึงไม่ส่งซ้ำ)' : '(ส่งเป็นข้อความไปแล้ว รอ worker อ่าน จึงไม่ส่งซ้ำ)') : woken ? '(ปลุก worker ด้วยคำตอบนี้แล้ว แต่ยังไม่เห็นใน transcript ของมัน)' : '(อาจค้างอยู่ในช่องพิมพ์)'}</Text>
            {/* One ทิ้ง per item (the question's, below): a kept answer's own discard is ยกเลิกคำตอบ, which drops the
                answer and lets the question be answered again (owner 2026-11-06: two ทิ้ง read as the same). */}
            {queued
              ? [
                  // Only when its turn has ended and a background shell alone keeps it busy: the owner's press stops that
                  // session (ending the shell) and wakes it with the answer. Never offered mid-turn.
                  // No number key: it ends the worker's background job, so it is never one stray digit away (as a
                  // destructive request's อนุมัติ…), and the keys of ส่งซ้ำ and the items below stay as they were.
                  ...(shelled ? [chip(`stopshell-${id}`, hung ? 'หยุด shell แล้วส่ง (แนะนำ)' : 'หยุด shell แล้วส่ง', onPress($, () => deliverQueued($, q.worker, 'stop-shell')), 'normal')] : []),
                  chip(`resend-${id}`, 'ส่งซ้ำ', onPress($, () => deliverQueued($, q.worker, 'resend')), 'normal', nextKey()),
                  chip(`unqueue-${id}`, 'ยกเลิกคำตอบ', onPress($, () => dropQueued($, key)), 'quiet'),
                ]
              : peered
                // Sent as a message, not read yet: no second send. ตอบใหม่ lets the question be answered again; the message
                // already sent cannot be taken back, so the label says so and the worker may get both.
                // A loose session is no background worker: เปิด session has nothing to open, so it gets ตอบใหม่ only.
                ? [...(q.loose ? [] : [chip(`ans-${id}-other`, 'ไปดูที่ worker', onPress($, () => openSession($, q.worker, e.surface)), 'quiet')]), chip(`unqueue-${id}`, answered.get(key)?.inbox ? 'ตอบใหม่ (ใช้แทนคำตอบเดิมถ้ายังไม่อ่าน)' : 'ตอบใหม่ (ข้อความเดิมถอนไม่ได้)', onPress($, () => dropQueued($, key)), 'quiet')]
                // Woken and not found in its transcript: kept again and sent as a kept answer is (one already there is
                // not sent twice, deliverQueued).
                : woken
                ? [chip(`resend-${id}`, 'ส่งซ้ำ', onPress($, () => requeue($, key)), 'normal', nextKey()), chip(`ans-${id}-other`, 'ไปดูที่ worker', onPress($, () => openSession($, q.worker, e.surface)), 'quiet')]
                // Typed into a terminal by a pane before 0.3.11 and not found since.
                : [chip(`ans-${id}-other`, 'ไปดูที่ worker', onPress($, () => openSession($, q.worker, e.surface)), 'quiet')]}
          </Box>
        )}
        {sent === undefined && picked !== undefined && (
          <Box flexDirection="row" flexWrap="wrap" columnGap={2} paddingLeft={2}>
            <Text color={P.ok} wrap="wrap">✓ {picked === NOPE ? 'ไม่ทำ' : picked === LATER ? 'เก็บไว้ทีหลัง' : picked === CHOICES ? 'ขอตัวเลือก' : picked}</Text>
            {chip(`ans-${id}-change`, 'เปลี่ยน', onPress($, () => unpick($, key).then(focusNext($, q, focusable, true))), 'quiet')}
          </Box>
        )}
        {chat && !chat.unsent && <Text color={P.ok} wrap="wrap">  ✓ {chatSaid(chat)} รอ {q.worker} รับ</Text>}
        {/* Recorded by --approve, not delivered: ส่งซ้ำ sends the recorded words, and no new answer is offered. Each
            twin's own record, whatever the others' state. */}
        {inChat.filter(d => d.chat!.unsent !== undefined).map(({ x, chat: c }) => (
          <Box key={`unsent-${x.worker}`} flexDirection="row" flexWrap="wrap" columnGap={2} paddingLeft={2}>
            <Text color={P.warn} wrap="wrap">⚠ {chatSaid(c!)} แต่ปลุก {x.worker} ไม่สำเร็จ คำตอบยังไม่ถึง</Text>
            {WORKER_NAME.test(x.worker) && chip(x === q ? `resend-chat-${id}` : `resend-chat-${id}-${x.worker}`, 'ส่งซ้ำ', onPress($, () => resendRecorded($, x, c!)), 'normal', nextKey())}
          </Box>
        ))}
        {undecided.length > 0 && inChat.length > 0 && <Text color={P.ok} wrap="wrap">  ✓ ตอบแล้วใน chat ของ master: {inChat.map(d => d.x.worker).join(', ')} กดที่นี่ตอบเฉพาะ {undecided.map(d => d.x.worker).join(', ')}</Text>}
        {choices && (
          <Box key={`choices-${id}`} {...(compact ? { flexDirection: q.options.length <= 2 ? 'row' : 'column', columnGap: 1 } as const : { flexDirection: 'column', alignItems: 'flex-start', paddingLeft: 2 } as const)}>
            {q.options.map((o, k) => chip(`ans-${id}-${k}`, o, pick(o), k === 0 ? 'primary' : 'normal', nextKey(), compact))}
          </Box>
        )}
        {folds && foldChip(`details-q-${id}`, phoneAsks, id, answerable)}
        {quiet && (
          <Box flexDirection="row" flexWrap="wrap" columnGap={3} paddingLeft={3}>
            {chip(`ans-${id}-no`, 'ไม่ทำ', pick(NOPE), 'quiet')}
            {chip(`ans-${id}-later`, 'เก็บไว้ทีหลัง', pick(LATER), 'quiet')}
            {q.bare && chip(`ans-${id}-choices`, 'ขอตัวเลือก', pick(CHOICES), 'normal', nextKey())}
            {chip(`ans-${id}-other`, 'อื่นๆ (พิมพ์คำตอบเอง)', onPress($, () => otherIn($, q, e.surface, asked)), 'quiet')}
          </Box>
        )}
        {more && short !== q.text && <Text wrap="wrap">{q.text}</Text>}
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
    // #781: nothing to press here; the owner opens its session and answers the prompt there.
    const promptItem = (r: Row) => {
      const said = `${r.name} ติด permission prompt ต้องมีคนตอบที่ terminal ของมัน`
      item(`prompt-${r.name}`, 'permission-prompt', said)
      return shut(
        <Box key={`prompt-${r.name}`} flexDirection="column">
          <Text bold wrap="wrap">{said}</Text>
          <Box flexDirection="row">{openButton(r.name)}</Box>
        </Box>
      )
    }
    // #823 item 4: a call denied while the owner was away, offered again: one press answers it (a destructive one two).
    const missedItem = (m: Missed) => {
      // As a live card: the whole call up to MAX_SUBJECT with its cut said, and its folder; without the input, the line.
      const full = clean(m.req ? subject(m.req) : (m.what ?? m.tool ?? ''))
      const what = full.length > MAX_SUBJECT ? `${full.slice(0, MAX_SUBJECT)} … (ตัดไป ${full.length - MAX_SUBJECT} ตัวอักษร)` : full
      item(`missed-${m.id}`, m.danger ? 'missed-destructive' : 'missed', `${m.worker} ${what}`, m.danger)
      const isArmed = armedFresh(m.id, now)
      const allowKey = m.danger ? undefined : nextKey()
      const denyKey = m.danger ? undefined : nextKey()
      return shut(
        <Box key={`missed-${m.id}`} flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Text bold wrap="wrap">{m.worker} <Text color={P.dim}>{m.req?.tool ?? ''}{m.req?.tool === 'Bash' ? ' $' : ''}</Text> {what}</Text>
            <Text color={P.dim}>{m.quiet ? 'พักไว้ช่วงเวลาเงียบ' : 'หมดเวลา'}ไป {age(now - Date.parse(m.at))} ที่แล้ว</Text>
          </Box>
          {m.req && typeof m.req.input.description === 'string' && <Text color={P.dim}>  เหตุผล: {cut(clean(m.req.input.description))}</Text>}
          {m.req && <Text color={P.dim} wrap="wrap">  cwd {clean(m.req.cwd)}</Text>}
          <Text color={P.dim} wrap="wrap">  {m.quiet ? 'มาช่วงเวลาเงียบ จึงยังไม่ได้รันและไม่ได้ถามคุณ' : 'ไม่มีใครตอบตอนคุณไม่อยู่ จึงถูกปฏิเสธ'}{m.older.length ? ` (ขอซ้ำ ${m.older.length + 1} ครั้ง)` : ''} · {m.askOnly ? `บันทึกไม่มีคำขอเต็ม จึงอนุมัติจากที่นี่ไม่ได้: ให้ถามใหม่ แล้ว ${m.worker} จะขอใหม่พร้อมคำขอเต็ม` : `อนุมัติแล้ว ${m.worker} จะรันคำสั่งเดิมนี้อีกครั้งครั้งเดียว`}</Text>
          {m.danger && <Text color={P.bad}>  ⚠ อันตราย: {m.danger}</Text>}
          <Box flexDirection="row" gap={2} justifyContent="flex-end">
            {chip(`missed-allow-${m.id}`, m.askOnly ? 'ให้ถามใหม่' : !m.danger ? 'อนุมัติ' : isArmed ? 'ยืนยันอนุมัติ' : 'อนุมัติ…', onPress($, () => answerMissed($, m, true, isArmed, Boolean(allowKey)), `missed ${m.id}`), m.danger ? 'normal' : 'primary', allowKey)}
            {chip(`missed-deny-${m.id}`, 'ปฏิเสธ', onPress($, () => answerMissed($, m, false, false, Boolean(denyKey)), `missed ${m.id}`), 'normal', denyKey)}
            {openButton(m.worker)}
          </Box>
        </Box>
      )
    }
    const queue = [...missedRows.map(m => ({ at: Date.parse(m.at), draw: () => missedItem(m) })), ...cards.slice(0, MAX_CARDS).map(c => ({ at: arrived(c), draw: () => card(c) })),...gates.map(q => ({ at: qStamp(q), draw: () => question(q) })), ...prompted.map(r => ({ at: promptSeen(r.name), draw: () => promptItem(r) }))].sort((a, b) => a.at - b.at)
    // A hairline between items, so each one reads on its own.
    const ruled = (drawn: RenderChildren[]) => drawn.flatMap((item, i) => i === 0 ? [item] : [<Text key={`sep-${i}`} color={P.line}>{'─'.repeat(Math.max(8, width - 6))}</Text>, item])
    const waitBox = waiting ? (
      <Box key="waiting" borderStyle="round" borderColor={P.hot} backgroundColor={P.hotBg} flexDirection="column" paddingX={1} gap={phone ? 0 : 1}>
        <Box flexDirection="row" justifyContent="space-between" flexWrap={phone ? 'wrap' : undefined}>
          <Text bold color={P.accent}>▲ รอคุณ {waiting}</Text>
          <Box flexDirection="row" gap={2}>
            {restore}
            <Text color={P.dim}>1-8 กดตอบ</Text>
          </Box>
        </Box>
        {ruled(queue.map(x => x.draw()))}
        {cards.length > MAX_CARDS && <Text key="more-cards" dimColor>อีก {cards.length - MAX_CARDS} คำขอ ขึ้นมาเมื่อคำขอด้านบนออกจากคิว</Text>}
      </Box>
    ) : (
      <Box key="waiting" borderStyle="round" borderColor={P.line} paddingX={1} flexDirection="row" justifyContent="space-between">{empty}{restore}</Box>
    )

    // #545: the owner's open decisions, as the master keeps them in D/owner-decisions.md: one place the owner finds them
    // again, so the master's chat names one only when it is added or answered. Read only: the owner answers in the chat.
    const decisionsBox = snap.decisions.length > 0 && (
      <Box key="decisions" borderStyle="round" borderColor={P.accent} flexDirection="column" paddingX={1}>
        <Text bold color={P.accent}>รอคุณตัดสิน {snap.decisions.length} <Text color={P.dim}>master จดไว้ ตอบใน chat ของ master</Text></Text>
        {snap.decisions.slice(0, MAX_DECISIONS).map((d, i) => <Text key={`decision-${i}`} wrap="wrap" color={P.text}>{i + 1}. {d}</Text>)}
        {snap.decisions.length > MAX_DECISIONS && <Text key="more-decisions" dimColor>อีก {snap.decisions.length - MAX_DECISIONS} เรื่องในไฟล์ {DECISIONS_FILE}</Text>}
      </Box>
    )

    // #1327: the finished PRs held for the owner's word. Read only: they go out on the owner's own typed order in the master's chat.
    const readyBox = snap.ready.length > 0 && (
      <Box key="ready" borderStyle="round" borderColor={P.accent} flexDirection="column" paddingX={1}>
        <Text bold color={P.accent}>พร้อมขึ้น production {snap.ready.length} <Text color={P.dim}>สั่งใน chat ของ master เช่น {'ship <ชื่อ>'}</Text></Text>
        {snap.ready.slice(0, MAX_READY).map((r, i) => <Text key={`ready-${i}`} wrap="wrap" color={P.text}>{i + 1}. {r}</Text>)}
        {snap.ready.length > MAX_READY && <Text key="more-ready" dimColor>อีก {snap.ready.length - MAX_READY} PR ในไฟล์ {READY_FILE}</Text>}
      </Box>
    )

    // Review items: already acted on (each a ตัดสินเอง), answered whenever the owner likes; an answer can still change one.
    const reviewBox = reviews.length > 0 && (
      <Box key="reviews" borderStyle="round" borderColor={P.line} flexDirection="column" paddingX={1} gap={1}>
        <Text bold color={P.text}>รีวิวทีหลัง {reviews.length} <Text color={P.dim}>ทำไปแล้ว ไม่ได้รอคุณ</Text></Text>
        {ruled(reviews.map(q => question(q)))}
      </Box>
    )

    // A message's whole text, opened from its row (ข้อความ, รายงาน).
    const textBox = (key: string, text: string) => (
      <Box flexDirection="column" borderStyle="single" borderColor={P.line} paddingX={1}>
        {text.split('\n').map((l, k) => <Text key={`${key}-${k}`} wrap="wrap" color={P.text}>{clean(l) || ' '}</Text>)}
      </Box>
    )
    // ข้อความ (#548): the last worker messages, newest first; the worker's name in its own colour (nameColor, as on
    // every tab), its time, the first line, and ● until the owner pressed the row or answered that worker. A press
    // opens the whole text. Drawn after the review box, so it never moves the review items' number keys.
    const fed = feedItems()
    const fresh = fed.filter(f => !f.seen).length
    const feedBox = fed.length > 0 && (
      <Box key="feed" borderStyle="round" borderColor={fresh ? P.accent : P.line} flexDirection="column" paddingX={1}>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          <Text bold color={fresh ? P.accent : P.text}>ข้อความ{fresh ? ` ${fresh} ใหม่` : ''} <Text color={P.dim}>จาก worker ใหม่สุดก่อน</Text></Text>
          {fresh > 0 && chip('feed-seen', 'อ่านแล้วทั้งหมด', onPress($, async () => { await seeFeed($); $.ui.invalidate('ui.render') }), 'quiet')}
        </Box>
        {fed.map(f => {
          const k = `${f.worker}\n${f.at}`
          return (
            <Box key={`feed-${f.worker}-${f.at}`} flexDirection="column">
              <Button key={`feed-open-${f.worker}-${f.at}`} plain onPress={onPress($, async () => { if (!openFeed.delete(k)) openFeed.add(k); await seeFeed($, x => x.worker === f.worker && x.at === f.at); $.ui.invalidate('ui.render') })}>
                <Text wrap="truncate-end">{f.seen ? ' ' : <Text color={P.accent}>●</Text>} <Text bold color={nameColor(f.worker, P.names)}>{f.worker}</Text> <Text color={P.dim}>{clockOn(f.at, now)}</Text>  <Text color={f.seen ? P.dim : P.text}>{clean(f.text.split('\n').find(l => l.trim()) ?? '')}</Text></Text>
              </Button>
              {openFeed.has(k) && textBox(`feed-text-${f.worker}-${f.at}`, f.text)}
            </Box>
          )
        })}
      </Box>
    )

    // Drawn after the review box, so opening it never moves the review items' number keys.
    const oldBox = olds.length > 0 && (
      <Box key="old-questions-box" borderStyle="round" borderColor={P.line} flexDirection="column" paddingX={1} gap={1}>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          <Text bold color={P.text}>คำถามเก่า {olds.length} ข้อ <Text color={P.dim}>session ปิดไปแล้ว ถามไว้เกิน {OLD_MS / 86_400_000} วัน หรือดูเหมือนตอบไปแล้ว</Text></Text>
          {chip('old-questions', showOld ? 'ซ่อน' : 'ดู', () => { stamp($); showOld = !showOld; $.ui.invalidate('ui.render') }, 'quiet')}
        </Box>
        {showOld && ruled(olds.map(q => question(q)))}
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
      r.pending ? ['◐', P.accent] : r.asking ? ['?', P.accent] : r.limit ? ['⏸', P.warn] : isBusy(r.state) ? ['●', P.ok] : isWaiting(r.state) ? ['◐', P.accent] : r.state === 'done' ? ['✓', P.done] : r.state === 'not running' ? ['✕', P.bad] : ['○', P.idle]
    const statusOf = (r: Row) =>
      r.unbound
        ? <Text color={P.warn}>⚠ ยังไม่ได้ผูก session ที่รันอยู่ (กด ผูก session)</Text>
        : r.pending ? <Text color={P.accent}>⚠ รออนุมัติ: {r.pending}</Text>
        : r.asking ? <Text color={P.accent}>? คำถาม {Math.max(1, snap.questions.filter(q => q.worker === r.name && !q.review).length)} ข้อ รอคำตอบ</Text>
        : r.limit ? <Text color={P.warn}>{limitLabel(r.limit, r.limitWake ?? 'none')} · {age(now - r.limit.at)}{ownerFix(r.limitWake) && r.bg ? ` · ${limitFix(r)}` : ''}</Text>
        : r.refused ? <Text color={P.warn}>{refusedLabel(r)} · {age(now - r.refused.at)}</Text>
        : r.ownWait ? <Text color={P.dim}>⏳ {r.ownWait} · {age(now - r.startedMs)}</Text>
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
          <Text wrap="truncate-end"><Text color={c}>{g}</Text> <Text bold color={nameColor(r.name, P.names)}>{r.name}</Text>  <Text color={P.dim}>ขยับ {ago(now - r.lastAt)}</Text></Text>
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
      // Columns: รอคุณ first, then ทำงาน, then ว่าง, เสร็จ last (owner 2026-11-19, replacing ว่าง, ทำงาน of 2026-11-03);
      // the questions themselves are in the รอคุณ box above.
      // An empty column is not drawn.
      const cols4: [string, (r: Row) => boolean][] = ['รอคุณ', 'ทำงาน', 'ว่าง', 'เสร็จ'].map(col => [col, (r: Row) => lane(r) === col])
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
      body = (
        <Box flexDirection="column" gap={1}>
          {listed.flatMap((r, i) => {
            const rep = r.report ?? { text: '', at: NaN, read: true, sent: false }
            const note = rep.note
            const pr = prOf(rep.text)
            const last = lastMessages.get(r.name)
            const row = (
              <Box key={`report-${r.name}`} flexDirection="column">
                <Button key={`report-open-${r.name}`} plain onPress={() => { stamp($); if (!openReports.delete(r.name)) openReports.add(r.name); $.ui.invalidate('ui.render') }}>
                  <Text wrap="truncate-end">{rep.read ? ' ' : <Text color={P.accent}>●</Text>} <Text bold color={nameColor(r.name, P.names)}>{r.name}</Text>  <Text color={P.dim}>{rep.text ? `${clock(rep.at)} · ${ago(now - rep.at)}${rep.sent ? '' : ' · จาก thread'}` : 'ยังไม่มีรายงาน'}</Text>  {clean(rep.text.split('\n')[0] ?? '')}</Text>
                </Button>
                {pr ? <Text color={P.accent} wrap="wrap">  {pr}</Text> : null}
                {note && note.at > (rep.at || 0) ? <Text color={P.dim} wrap="truncate-end">  ล่าสุด {clock(note.at)}: {clean(note.text.split('\n')[0] ?? '')}</Text> : null}
                {openReports.has(r.name) && rep.text && textBox(`report-${r.name}`, rep.text)}
                {WORKER_NAME.test(r.name) && (
                  <Box flexDirection="row" flexWrap="wrap" columnGap={3} paddingLeft={2}>
                    {!rep.read && chip(`read-${r.name}`, 'อ่านแล้ว', onPress($, async () => { await markRead($, r.name, r.session); $.ui.invalidate('ui.render') }), 'quiet')}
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
                  <Text wrap="truncate-end"><Text color={c}>{g}</Text> <Text bold color={nameColor(r.name, P.names)}>{r.name}</Text>  {statusOf(r)}</Text>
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
      <Button key={`view-${v}`} plain hotkey={v} dimColor={view !== v} onPress={() => { stamp($); view = v; $.ui.invalidate('ui.render') }}>{view === v ? <Text bold underline color={P.accent}>{label}</Text> : label}</Button>
    )

    drawn = items
    for (const it of items) {
      const look = `${it.kind}|${it.text}|${it.actions.join('|')}`
      if (drawnSig.get(it.id) === look) continue
      drawnSig.set(it.id, look)
      void note($, 'item.drawn', { id: it.id, item: it.kind, text: it.text, actions: it.actions, ...(it.why ? { why: it.why } : {}) }).catch(() => undefined)
    }
    const ids = new Set(items.map(it => it.id))
    for (const id of [...drawnSig.keys()]) if (!ids.has(id)) {
      drawnSig.delete(id)
      void note($, 'item.undrawn', { id }).catch(() => undefined)
    }
    const open_ = !phone || phoneMore // the board, latest and reports tabs and the boxes after the decisions
    // #966: the phone's one-line quota and counters, and the one key that opens the rest.
    const pct = (kind: string, name: string) => { const r = quota.find(q => q.kind === kind); return `${name} ${r ? `${Math.round(r.percentUsed)}%` : '–'}` }
    const summary = (
      <Text key="summary" wrap="wrap" color={P.dim}>{pct('five_hour', '5h')} · {pct('seven_day', '7d')} · รอคุณ <Text bold color={P.accent}>{waiting}</Text> · ทำงาน {count('ทำงาน')} · ว่าง {count('ว่าง')} · เสร็จ {count('เสร็จ')}</Text>
    )
    // What waits behind o is counted on its label, so a folded review item or message is not lost; พักไว้ keeps its p key.
    // A limit-stopped worker has no card or question: only the board's ตอบ wakes it, yet รอคุณ counts it (#764).
    const onBoard = snap.rows.filter(r => !r.pending && !r.asking && !onPrompt(r) && lane(r) === 'รอคุณ').length
    const hidden = [onBoard ? `รอคุณในบอร์ด ${onBoard}` : '', reviews.length ? `รีวิว ${reviews.length}` : '', fresh ? `ข้อความใหม่ ${fresh}` : '', olds.length ? `คำถามเก่า ${olds.length}` : ''].filter(Boolean).join(' · ')
    const foldKey = (
      <Box key="phone-keys" flexDirection="row" flexWrap="wrap" columnGap={2}>
        <Button key="phone-more" plain hotkey="o" onPress={() => { stamp($); phoneMore = !phoneMore; $.ui.invalidate('ui.render') }}><Text color={P.accent} underline>{phoneMore ? 'o  ซ่อนบอร์ด ล่าสุด รายงาน ▴' : `o  บอร์ด ล่าสุด รายงาน${hidden ? ` · ${hidden}` : ''} ▾`}</Text></Button>
        {(parked > 0 || showParked) && <Button key="parked" plain hotkey="p" onPress={() => { stamp($); showParked = !showParked; $.ui.invalidate('ui.render') }}><Text color={P.accent} underline>{showParked ? 'p  พักไว้ ▴' : `p  พักไว้ ${parked} ▾`}</Text></Button>}
      </Box>
    )
    // ON SCOPE's warnings are the only place a worker outside its owns shows: the phone keeps them as lines.
    if (!paneSeenAt) paneSeenAt = now
    stallWaiting = waiting > 0
    const stallAt = Math.max(now, pollNow)
    const stalled = waiting > 0 && stallAt - Math.max(lastPressAt, paneSeenAt) >= STALL_MS
    const stallLine = stalled ? <Text key="stalled" wrap="wrap" color={P.warn}>⚠ มีรายการรอคุณ แต่ไม่มีการกดเข้า pane มา {Math.floor((stallAt - Math.max(lastPressAt, paneSeenAt)) / 60_000)} นาทีแล้ว ถ้ากดไม่ติด กด x หรือพิมพ์ /master-pane ใน master เพื่อวาด pane ใหม่ (ไม่ต้องปิด Orca)</Text> : null
    const deadLine = waiting > 0 && stallAt - Math.max(lastPressAt, paneSeenAt) >= DEAD_MS ? <Text key="dead" wrap="wrap" color={P.warn}>ปุ่มไม่ตอบ? ลองกดคีย์ลัด หรือปิดเปิด Orca</Text> : null
    const scopeWarn = problemsInScope.map(s => <Text key={`phone-scope-${s.name}`} wrap="wrap" color={s.owns ? P.warn : P.dim}>{s.owns ? `⚠ ${s.name} นอก owns ${s.inside}/${s.edited}: ${s.outside.slice(0, 2).join(', ')}${s.outside.length > 2 ? ` +${s.outside.length - 2}` : ''}` : `${s.name} ไม่มี owns`}</Text>)
    const rows = e.props.scroll?.bodyRows
    const tree = (
      <Box flexDirection="column" gap={phone ? 0 : 1} minHeight={rows && rows > 20 ? rows - 1 : undefined}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold color={P.accent}>onscope <Text color={P.dim}>// master</Text></Text>
          <Text color={P.dim}>{clock(now)}</Text>
        </Box>
        {phone ? summary : cockpit}
        {stallLine}
        {deadLine}
        {!phone && parkedBox}
        {waitBox}
        {decisionsBox}
        {readyBox}
        {phone && scopeWarn}
        {phone && foldKey}
        {phone && parkedBox}
        {open_ && oldBox}
        {open_ && reviewBox}
        {open_ && feedBox}
        {snap.problems.map(p => <Text key={`problem-${p}`} color={P.warn}>⚠ {p}</Text>)}
        {open_ && <Box flexDirection="column">
          <Box flexDirection="row" gap={2}>
            {tab('b', 'บอร์ด')}
            {tab('l', 'ล่าสุด')}
            {tab('m', `รายงาน${unread ? ` ${unread}` : ''}`)}
            <Text color={P.dim}>Sessions {snap.rows.length}</Text>
          </Box>
          <Text color={P.line}>{'─'.repeat(Math.max(1, width))}</Text>
          {snap.rows.length ? body : <Text color={P.dim}>ยังไม่มี worker: สั่งงานใน master แล้ว worker จะขึ้นที่นี่</Text>}
        </Box>}
        <Box flexGrow={1} />
        <Box flexDirection="row" gap={2} flexWrap={phone ? 'wrap' : undefined}>
          <Button key="new-worker" plain hotkey="n" onPress={onPress($, () => answer($, 'เริ่ม worker ใหม่: '))}>worker ใหม่</Button>
          <Button key="help" plain hotkey="h" onPress={() => { stamp($); help = !help; $.ui.invalidate('ui.render') }}>ช่วย</Button>
          <Button key="report" plain hotkey="r" onPress={onPress($, () => reportProblem($, D, e.surface))}>รายงานปัญหา</Button>
          <Button key="redraw" plain hotkey="x" onPress={onPress($, () => redrawPane($))}>วาดใหม่</Button>
        </Box>
        {help && (
          <Box key="help-box" flexDirection="column" borderStyle="round" borderColor={P.dim} paddingX={1}>
            <Text>1-8  ตอบปุ่มในกล่องรอคุณตามลำดับ (คำขออันตรายไม่มีเลข ต้องกดอนุมัติสองครั้ง)</Text>
            <Text>b l m  สลับ บอร์ด / ล่าสุด / รายงาน (รายงานล่าสุดของแต่ละ worker; จอแคบกด o ก่อน) · p  รายการพักไว้</Text>
            <Text>@ชื่อ worker ข้อความ  พิมพ์ใน master แล้วส่งเข้า worker นั้นตรงๆ (ปุ่ม ตอบ ใส่ @ชื่อ ให้)</Text>
            <Text>o  (จอแคบ ≤60 คอลัมน์) เปิด/ซ่อน บอร์ด ล่าสุด รายงาน</Text>
            <Text>i  (จอแคบ) เปิด/ซ่อน รายละเอียดของคำขอหรือคำถาม [อนุมัติ] แรกที่ยังรอตอบ: เหตุผล cwd ข้อความเต็ม และ ไม่ทำ/อื่นๆ</Text>
            <Text>n  ใส่ "เริ่ม worker ใหม่:" ในช่องพิมพ์ แล้วพิมพ์งานต่อ</Text>
            <Text>r  รายงานปัญหา: เก็บสิ่งที่ pane เห็นและทำล่าสุดลงไฟล์ใน incidents/ ไว้ให้ตามรอยได้</Text>
            <Text>ทิ้ง / ปิด  ซ่อนรายการนั้นจนกว่าต้นทางจะเปลี่ยน · คืนที่ทิ้งไว้  เอากลับมาทั้งหมด</Text>
            <Text>x  วาด pane ใหม่ (ใช้เมื่อกดหรือเลือกข้อความใน pane ไม่ได้) · ถ้าคีย์ก็ไม่ติด พิมพ์ /master-pane ในช่องพิมพ์ของ master</Text>
            <Text>Tab  เดินไปตามปุ่ม · Esc  คืนคีย์บอร์ดให้ช่องพิมพ์</Text>
          </Box>
        )}
      </Box>
    )
    keepFocus($, tree)
    return tree
  })
}
