// Master pane (drafts/master-pane.md, drafts/master-design.md "Approval safety"): the workers'
// pending permission requests as cards with Allow / Deny, one row per worker, the quota header.
//
// Only a person's press decides. The one function that writes a decision, decide(), is called only
// from a Button's onPress. No tool is registered, the /master command only opens the pane, and no
// hook or timer writes anything to the queue: tests/mods/master-pane.test.tsx and
// tests/master-pane-writers.test.mjs hold that. Fails closed: a request that cannot be read or
// parsed, or has no valid nonce, gets Deny only; a destructive one gets no primary button and its
// Allow takes a second press.
//
// The mod runs in the engine, not in the master's Bash sandbox, so $.fs reads D/queue although
// the master's shell cannot (docs/formats.md, Master settings: `D/queue` unreadable to Bash).
//
// ## Deferred
// - Thai labels from the persona language: v1 draws English labels.
// - Question badges, "open session", the desktop Svg rings and the amber theme.
// - ON SCOPE strip (needs the "destination files" thread line, V4-24).
import type { EngineInterface, Register, SessionRateLimit, Timer } from 'claude-code'

import { absDir, dataDir } from './lib/paths'
import { destructive, parseRequest, STEM, subject } from './lib/requests'
import type { Request } from './lib/requests'
import { checkMark, listThreads } from './lib/threads'
import type { Thread } from './lib/threads'

const PANE = 'onscope-master'
const POLL_MS = 1_000
const AGENTS_TTL_MS = 5_000
const QUOTA_KEY = 'masterPaneQuotaToasts'
const WINDOWS: Record<string, string> = { five_hour: '5-hour', seven_day: 'weekly' }

type Card =
  | { stem: string; req: Request; danger?: string; expired: boolean }
  | { stem: string; error: string }
type Worker = { name: string; session: string | null; worktree?: string; thread?: string; started?: string }
type Agent = { sessionId?: string; name?: string; status?: string; state?: string; waitingFor?: string }
type Status = { state?: string; next?: string }
type Row = { name: string; state: string; waitingFor: string; destination: string; thread: string; check: string; next: string; startedMs: number }
type View = 't' | 'b' | 'l'

// Module state: a reload starts it over, which only forgets a view choice, an armed confirm (so a
// destructive Allow needs two presses again) and decisions already written (their files remain).
let view: View = 't'
const armed = new Set<string>() // `${stem} ${nonce}` of destructive requests pressed once
const decided = new Map<string, 'allowed' | 'denied'>()
const statuses = new Map<string, Status>()
const seenStatus = new Set<string>()
const toastedRequests = new Set<string>()
let quota: SessionRateLimit[] = []
let agents: { at: number; list: Agent[]; error?: string } | undefined
let poll: Timer | undefined
let shownQueue = ''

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
      cards.push({ stem, error: 'the request is not a plain file' })
      continue
    }
    const text = await $.fs.read(`${D}/queue/${e.name}`).catch(() => undefined)
    if (typeof text !== 'string') {
      cards.push({ stem, error: 'the request file cannot be read' })
      continue
    }
    const req = parseRequest(stem, text)
    if (typeof req === 'string') cards.push({ stem, error: `the request cannot be shown: ${req}` })
    else cards.push({ stem, req, danger: destructive(req, clones.get(`${req.session} ${req.worker}`)), expired: req.expiresMs <= now })
  }
  return cards
}

async function readWorkers($: EngineInterface, D: string): Promise<Worker[] | string> {
  const text = await $.fs.read(`${D}/workers.json`).catch(() => undefined)
  if (text === undefined) return []
  try {
    const reg = JSON.parse(text) as { workers?: unknown }
    if (!Array.isArray(reg.workers)) return 'workers.json is malformed'
    return reg.workers.filter((w): w is Worker => Boolean(w) && typeof (w as Worker).name === 'string')
  } catch {
    return 'workers.json is not JSON'
  }
}

async function readAgents($: EngineInterface, now: number) {
  if (agents && now - agents.at < AGENTS_TTL_MS) return agents
  const configured = absDir(await $.env.get('ONSCOPE_CLAUDE'))
  try {
    const r = await $.process.run([configured ?? 'claude', 'agents', '--json'], { timeoutMs: 5_000 })
    const list = r.exitCode === 0 ? (JSON.parse(r.stdout) as unknown) : undefined
    agents = Array.isArray(list) ? { at: now, list: list as Agent[] } : { at: now, list: [], error: 'claude agents --json failed' }
  } catch {
    agents = { at: now, list: [], error: 'claude agents --json failed' }
  }
  return agents
}

type Snapshot = { cards: Card[]; rows: Row[]; problems: string[]; working: number }

async function snapshot($: EngineInterface, D: string): Promise<Snapshot> {
  const now = await $.clock.now()
  const reg = await readWorkers($, D)
  const list = typeof reg === 'string' ? [] : reg
  const clones = new Map(list.map(w => [`${w.session} ${w.name}`, w.worktree]))
  const [cards, live, threads] = await Promise.all([readCards($, D, clones, now), readAgents($, now), listThreads($).catch(() => [] as Thread[])])
  const rows = list.map((w): Row => {
    const agent = live.list.find(a => w.session && a.sessionId === w.session)
    const thread = threads.find(t => w.thread && t.id === w.thread)
    const status = statuses.get(w.name)
    const pending = cards.find(c => 'req' in c && c.req.session === w.session && c.req.worker === w.name)
    return {
      name: w.name,
      state: agent ? (agent.state ?? agent.status ?? 'unknown') : 'not running',
      waitingFor: pending && 'req' in pending ? `approval: ${pending.req.tool}` : (agent?.waitingFor ?? thread?.waitingOnOwner ?? ''),
      destination: thread?.destination ?? '',
      thread: w.thread ?? '',
      check: thread ? checkMark(thread.check) : '⏳',
      next: status?.next ?? thread?.next ?? '',
      startedMs: Date.parse(w.started ?? '') || now,
    }
  })
  const problems = [typeof reg === 'string' ? reg : '', live.error ?? ''].filter(Boolean)
  return { cards, rows, problems, working: rows.filter(r => r.state === 'working' || agentBusy(r.state)).length }
}

const agentBusy = (state: string) => state === 'busy' || state === 'running'

// The only writer of a decision file. Called from onPress alone. The text goes to a temp file in
// the queue folder, then a rename (mv in one folder is rename(2)), so the broker never reads half
// a decision. Nothing is written for a request that is gone or already decided.
async function decide($: EngineInterface, stem: string, text: string): Promise<boolean> {
  const D = await masterData($)
  if (!D || !STEM.test(stem) || decided.has(stem)) return false
  const queue = `${D}/queue`
  const target = `${queue}/${stem}.decision`
  if (!(await $.fs.exists(`${queue}/${stem}.json`)) || (await $.fs.exists(target))) return false
  const tmp = `${queue}/.${stem}.${(await $.clock.now()).toString(36)}${Math.random().toString(36).slice(2, 10)}.tmp`
  await $.fs.write(tmp, text)
  const moved = await $.process.run(['/bin/mv', '-f', tmp, target], { timeoutMs: 5_000 })
  if (moved.exitCode !== 0) throw new Error(moved.stderr.trim() || `mv exited ${moved.exitCode}`)
  decided.set(stem, text === 'deny' ? 'denied' : 'allowed')
  return true
}

async function pressAllow($: EngineInterface, stem: string, nonce: string) {
  const D = await masterData($)
  if (!D) return
  // Read the request again: what is allowed is what is on disk now, with the nonce that was drawn.
  const text = await $.fs.read(`${D}/queue/${stem}.json`).catch(() => undefined)
  const req = typeof text === 'string' ? parseRequest(stem, text) : 'gone'
  const now = await $.clock.now()
  if (typeof req === 'string' || req.nonce !== nonce || req.expiresMs <= now) {
    $.ui.toast('onscope: the request changed, expired or is gone; not allowed')
    return
  }
  const reg = await readWorkers($, D)
  const clone = typeof reg === 'string' ? undefined : reg.find(w => w.session === req.session && w.name === req.worker)?.worktree
  if (destructive(req, clone) && !armed.has(`${stem} ${nonce}`)) {
    armed.add(`${stem} ${nonce}`)
    return
  }
  await decide($, stem, `allow ${nonce}`)
}

function onPress($: EngineInterface, work: () => Promise<unknown>) {
  return () =>
    void work()
      .catch(err => $.ui.toast(`onscope: the decision was not written (${err instanceof Error ? err.message : String(err)})`))
      .finally(() => $.ui.invalidate('ui.render'))
}

// Quota toasts: once at 90% and once at 100% per window (the window known by its reset time),
// remembered in $.store so a reload or another master session does not repeat them.
async function quotaToasts($: EngineInterface, limits: SessionRateLimit[]) {
  if (!(await masterData($))) return
  const raw = await $.store.get(QUOTA_KEY)
  const done = Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []
  const add: string[] = []
  for (const r of limits) {
    const label = WINDOWS[r.kind]
    if (!label) continue
    const hit = [100, 90].filter(t => r.percentUsed >= t)
    const keys = hit.map(t => `${r.kind} ${t} ${r.resetsAt ?? ''}`)
    if (!keys.length || keys.every(k => done.includes(k) || add.includes(k))) continue
    if (!done.includes(keys[0] as string)) $.ui.toast(`onscope: ${label} limit at ${hit[0]}%${r.resetsAt ? ` (resets ${clock(Date.parse(r.resetsAt))})` : ''}`)
    add.push(...keys.filter(k => !done.includes(k)))
  }
  if (add.length) await $.store.set(QUOTA_KEY, [...done, ...add].slice(-40))
}

const pad = (n: number) => String(n).padStart(2, '0')
const clock = (ms: number) => (Number.isFinite(ms) ? `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}` : '?')
const age = (ms: number) => (ms < 60_000 ? `${Math.max(0, Math.floor(ms / 1000))}s` : ms < 3_600_000 ? `${Math.floor(ms / 60_000)}m` : `${Math.floor(ms / 3_600_000)}h`)
const left = (ms: number) => `${Math.floor(Math.max(0, ms) / 60_000)}:${pad(Math.floor((Math.max(0, ms) % 60_000) / 1000))}`
const bar = (pct: number) => {
  const n = Math.max(0, Math.min(10, Math.round(pct / 10)))
  return `${'▰'.repeat(n)}${'▱'.repeat(10 - n)}`
}
const meterColor = (pct: number) => (pct >= 90 ? 'error' : pct >= 70 ? 'warning' : 'success')
const STATE_GLYPH = (s: string) => (s === 'working' || agentBusy(s) ? ['●', 'success'] : s === 'waiting' || s === 'blocked' ? ['◐', 'permission'] : s === 'done' ? ['✓', 'merged'] : s === 'not running' || s === 'failed' ? ['✕', 'error'] : ['○', 'inactive']) as [string, string]
const column = (s: string) => (s === 'working' || agentBusy(s) ? 'Working' : s === 'waiting' || s === 'blocked' ? 'Waiting' : s === 'done' ? 'Done' : 'Idle')

// Background work: a queue listing each second and the agents listing on its own TTL; a change
// redraws the pane and a new request raises one toast. Reads only.
async function tick($: EngineInterface) {
  const D = await masterData($)
  if (!D) return
  const entries = await $.fs.list(`${D}/queue`).catch(() => [])
  const names = entries.filter(e => e.name.endsWith('.json') && !e.name.startsWith('.')).map(e => `${e.name}:${e.mtimeMs}`)
  const before = agents?.at
  await readAgents($, await $.clock.now())
  const sig = names.sort().join('|')
  if (sig !== shownQueue || agents?.at !== before) {
    for (const n of names) {
      const stem = n.slice(0, n.indexOf('.json'))
      if (!toastedRequests.has(stem) && !decided.has(stem)) {
        toastedRequests.add(stem)
        $.ui.toast('🔔 onscope: a worker is waiting for your approval (/master)')
      }
    }
    shownQueue = sig
    $.ui.invalidate('ui.render')
  }
}

function startPolling($: EngineInterface) {
  poll ??= $.clock.every(POLL_MS, () => void tick($).catch(() => undefined))
}

export const register: Register = on => {
  // Matched on isInteractive: the band holds the module's one unmatched session.start hook.
  on('session.start', { isInteractive: true }, async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: 'master', description: 'Open the onscope master pane: approvals, workers, quota' })
    if (await masterData($)) {
      startPolling($)
      void $.ui.open({ id: PANE, title: 'onscope master' }).catch(() => undefined)
    }
    return started
  })

  // Opens the pane, nothing else: arguments are ignored, so no typed or model-run command decides.
  on('command.run', { command: 'master' }, async $ => {
    if (!(await masterData($))) return { text: 'onscope: this is not a master session (start one with the line /setup prints).' }
    startPolling($)
    await $.ui.open({ id: PANE, title: 'onscope master', focus: true })
    return { text: 'onscope master pane opened.' }
  })

  on('session.measure', ($, e, next) => {
    quota = e.rateLimits
    void quotaToasts($, e.rateLimits).catch(() => undefined) // never awaited: a toast never holds the turn
    $.ui.invalidate('ui.render')
    return next(e)
  })

  // A worker's `ONSCOPE-STATUS {json}` line from a peer is taken here, so the master model never
  // spends tokens on it. Deduped by its id (spike S6: one message can arrive twice).
  on('session.receive', async ($, e, next) => {
    if (e.origin.kind !== 'peer' && e.origin.kind !== 'peer-send-message') return next(e)
    const line = /^ONSCOPE-STATUS (\{.*\})[ \t]*$/m.exec(e.text)?.[1]
    if (!line || !(await masterData($))) return next(e)
    let s: { id?: unknown; worker?: unknown; state?: unknown; next?: unknown }
    try {
      s = JSON.parse(line)
    } catch {
      return next(e)
    }
    if (!s || typeof s.worker !== 'string') return next(e)
    const id = typeof s.id === 'string' && s.id ? `id ${s.id}` : `text ${line}`
    if (!seenStatus.has(id)) {
      seenStatus.add(id)
      if (seenStatus.size > 500) seenStatus.delete(seenStatus.values().next().value as string)
      statuses.set(s.worker, { state: typeof s.state === 'string' ? s.state : undefined, next: typeof s.next === 'string' ? s.next : undefined })
      $.ui.invalidate('ui.render')
    }
    return { consumed: 'onscope master pane: worker status' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const D = await masterData($).catch(() => undefined)
    if (!D) return <Text dimColor>onscope: not a master session, so no approvals are shown here.</Text>
    startPolling($)
    const now = await $.clock.now()
    const snap = await snapshot($, D)
    const width = e.props.bodyColumns
    const cut = (s: string, n = width - 6) => ([...s].length > n ? `${[...s].slice(0, Math.max(1, n - 1)).join('')}…` : s)
    const empty = <Text dimColor>Nothing waiting for you ✨ {snap.working} sessions working</Text>
    if (!snap.cards.length && !snap.rows.length && !snap.problems.length) return <Box flexDirection="column">{empty}</Box>

    const meters = ['five_hour', 'seven_day'].map(kind => {
      const r = quota.find(q => q.kind === kind)
      const name = kind === 'five_hour' ? '5h' : '7d'
      if (!r) return <Text color="subtle">{name} –</Text>
      return (
        <Text>
          {name} <Text color={meterColor(r.percentUsed)}>{width >= 110 ? `${bar(r.percentUsed)} ` : ''}{Math.round(r.percentUsed)}%</Text>
          {r.resetsAt ? <Text color="subtle"> ↻{clock(Date.parse(r.resetsAt))}</Text> : ''}
        </Text>
      )
    })
    const count = (s: string) => snap.rows.filter(r => column(r.state) === s).length
    const header = (
      <Box flexDirection="row" justifyContent="space-between">
        <Text bold>onscope · master <Text color="subtle">● {count('Working')} ◐ {count('Waiting')} ✓ {count('Done')}</Text></Text>
        <Text>{meters[0]}<Text color="subtle"> · </Text>{meters[1]}</Text>
      </Box>
    )

    const card = (c: Card, first: boolean) => {
      const done = decided.get(c.stem)
      const deny = STEM.test(c.stem) && !done && (
        <Button key={`deny-${c.stem}`} hotkey={first && 'req' in c && !c.danger ? '2' : undefined} onPress={onPress($, () => decide($, c.stem, 'deny'))}>Deny</Button>
      )
      if ('error' in c) {
        return (
          <Box key={`card-${c.stem}`} flexDirection="column">
            <Text color="error">┃ ✕ {c.stem}: {c.error}</Text>
            {done ? <Text color="subtle">┃   {done}</Text> : <Box flexDirection="row">{deny}</Box>}
          </Box>
        )
      }
      const { req } = c
      const isArmed = armed.has(`${c.stem} ${req.nonce}`)
      return (
        <Box key={`card-${c.stem}`} flexDirection="column">
          <Text color="permission">┃ ⚠ {req.worker} · {req.tool} <Text color="subtle">{age(now - req.createdMs)} ago · {c.expired ? 'expired' : `${left(req.expiresMs - now)} left`}</Text></Text>
          <Text>┃   {cut(subject(req))}</Text>
          <Text color="subtle">┃   cwd {cut(req.cwd)}</Text>
          {c.danger && <Text color="error">┃   ⚠ destructive: {c.danger}</Text>}
          {done ? (
            <Text color="subtle">┃   {done}, waiting for the worker</Text>
          ) : (
            <Box flexDirection="row" gap={2}>
              {!c.expired && (c.danger ? (
                <Button key={`allow-${c.stem}`} variant="secondary" onPress={onPress($, () => pressAllow($, c.stem, req.nonce))}>
                  {isArmed ? 'Confirm allow' : 'Allow…'}
                </Button>
              ) : (
                <Button key={`allow-${c.stem}`} variant="primary" hotkey={first ? '1' : undefined} onPress={onPress($, () => pressAllow($, c.stem, req.nonce))}>Allow</Button>
              ))}
              {deny}
            </Box>
          )}
          {c.danger && !done && !c.expired && <Text color="subtle">┃   destructive: Allow takes a second press</Text>}
        </Box>
      )
    }

    const rowText = (r: Row) => {
      const [glyph, color] = STATE_GLYPH(r.state)
      return (
        <Box key={`row-${r.name}`}>
        <Text wrap="truncate-end">
          <Text color={color}>{glyph}</Text> {r.name} <Text color="subtle">{r.state}</Text>
          {r.waitingFor ? <Text color="permission"> · {r.waitingFor}</Text> : ''}
          {r.destination ? ` 🎯 ${r.destination} ${r.check}` : ''}
          <Text color="subtle"> {r.thread}{r.next ? ` · next: ${r.next}` : ''}</Text>
        </Text>
        </Box>
      )
    }
    let body
    if (view === 'b') {
      body = ['Working', 'Waiting', 'Idle', 'Done'].map(col => {
        const in_ = snap.rows.filter(r => column(r.state) === col)
        return (
          <Box key={`col-${col}`} flexDirection="column">
            <Text bold>{col} {in_.length}</Text>
            {in_.map(rowText)}
          </Box>
        )
      })
    } else if (view === 'l') {
      const span = Math.max(1, ...snap.rows.map(r => now - r.startedMs))
      body = snap.rows.map(r => (
        <Box key={`line-${r.name}`} flexDirection="column">
          {rowText(r)}
          <Text color="subtle">  {bar(((now - r.startedMs) / span) * 100)} started {clock(r.startedMs)} · {age(now - r.startedMs)}</Text>
        </Box>
      ))
    } else {
      const groups = new Map<string, Row[]>()
      for (const r of snap.rows) groups.set(r.destination || '(no destination)', [...(groups.get(r.destination || '(no destination)') ?? []), r])
      body = [...groups].map(([dest, rows]) => (
        <Box key={`dest-${dest}`} flexDirection="column">
          <Text bold>🎯 {dest}</Text>
          {rows.map(r => <Box key={`in-${r.name}`} paddingLeft={2}>{rowText(r)}</Box>)}
        </Box>
      ))
    }
    const viewButton = (v: View, label: string) => (
      <Button key={`view-${v}`} plain hotkey={v} dimColor={view !== v} onPress={() => { view = v; $.ui.invalidate('ui.render') }}>{label}</Button>
    )

    return (
      <Box flexDirection="column" gap={1}>
        {header}
        {snap.cards.length ? (
          <Box flexDirection="column" gap={1}>
            <Text bold color="permission">Waiting for you {snap.cards.length}</Text>
            {snap.cards.map((c, k) => card(c, k === 0))}
          </Box>
        ) : empty}
        {snap.problems.map(p => <Text key={`problem-${p}`} color="warning">⚠ {p}</Text>)}
        <Box flexDirection="column">
          <Box flexDirection="row" gap={2}>
            <Text bold>Workers {snap.rows.length}</Text>
            {viewButton('t', 'tree')}
            {viewButton('b', 'board')}
            {viewButton('l', 'timeline')}
          </Box>
          {body}
        </Box>
      </Box>
    )
  })
}
