// Shared by tests/mods/master-pane-*.test.tsx: the world() fake, the test() wrapper with its budgets, and the helpers
// more than one part uses. The pane's tests are split into parts so each file stays well under the kit's 600 s
// per-file wall on a loaded machine (#388).
import { mock, test as kitTest } from 'claude-code/testing'
import type { TestBody, TestOptions } from 'claude-code/testing'
import type { On, PromptSubmitInput } from 'claude-code'
import { WALL_BASE_MS } from './wall'
import { MASTER_VAR, WITHOUT_MASTER } from '../../../scripts/lib/wake.mjs'
import { ORCA_CLI } from '../../../skills/master/scripts/lib/orca.mjs'
import realEvents from '../../fixtures/real/pane-events'
import realPeer from '../../fixtures/real/peer-message'
import realLimit from '../../fixtures/real/usage-limit'


// The engine beneath the master pane: a data dir of invented files in the docs/formats.md shapes
// (the broker queue, workers.json, threads), `claude agents --json`, `/bin/link`, the store, toasts.
export const CONFIG = '/fake-config'
export const DATA = `${CONFIG}/onscope`
export const QUEUE = `${DATA}/queue`
export const NOW = new Date(2026, 10, 1, 10, 15).getTime()
export const NONCE = '0123456789abcdef0123456789abcdef'
export const CLONE = '/work/shop-demo-api-workers/worker-2'
export const MASTER_ENV = { CLAUDE_CONFIG_DIR: CONFIG, ONSCOPE_MASTER: DATA, ONSCOPE_CWD: '/work/master', PATH: '/usr/local/bin' }
const PANE = 'onscope-master'

// Each mocked second runs a master-pane poll (about 0.7 ms here, several times that on a loaded CI runner), so what a
// test costs follows the mocked time it advances, not what it checks: one that advanced 47 minutes took 2 s here and
// timed out at the kit's 5 s on CI. world()'s clock adds up what each test advances and fails the test past its
// budget, naming it and the time used, so a long timeline fails here with its cause instead of at random on CI. A
// test whose check needs a longer wait (a pane constant it must wait out) says so with { mockedBudgetMs }.
export const MOCKED_BUDGET_MS = 5 * 60_000
// Its wall-clock limit is WALL_BASE_MS plus 15 ms per mocked second of that budget. Measured 2026-11-18 at load average
// 63 on 8 cores: 1-5 ms per mocked second, flat through a test, so the two tests that wait out LIMIT_RETRY_MAX_MS (13
// and 17 minutes) took 5.0 s and timed out. Measured 2026-11-19 at load average 100-130 on 8 cores (other suites
// running, issue #312): most of a test's wall time is a cost of its own that follows the load, not its mocked time:
// tests that advance 0-6 mocked seconds took 3.0-3.6 s and two of 33 and 66 s took 7.1-7.2 s, so the kit's 5 s failed
// 6 tests in one run and 2 in the next, a different set each time. The mocked budget stays the check on a long
// timeline; the wall limit only ends a test that hangs.
const WALL_MS_PER_MOCKED_S = 15
// The test now running: a new record per test. A test past its wall limit is reported but its body runs on, so
// world()'s clock charges the record it was made under, and refuses to move once a later test has started.
export let running = { name: '', budgetMs: MOCKED_BUDGET_MS, usedMs: 0 }
const ended = new WeakSet<object>()
export const registered = new Map<string, TestOptions>() // each test's options as given to the kit
export function test(name: string, ...rest: readonly [body: TestBody] | readonly [options: TestOptions & { mockedBudgetMs?: number }, body: TestBody]) {
  const [{ mockedBudgetMs = MOCKED_BUDGET_MS, ...options } = {}, body] = rest.length === 1 ? [undefined, rest[0]] : rest
  const given = { ...options, timeoutMs: options.timeoutMs ?? WALL_BASE_MS + (mockedBudgetMs / 1000) * WALL_MS_PER_MOCKED_S }
  registered.set(name, given)
  kitTest(name, given, ($, on) => {
    ended.add(running)
    running = { name, budgetMs: mockedBudgetMs, usedMs: 0 }
    return body($, on)
  })
}

// grepKilled: a grep on this file is killed by a signal, which the engine reports as exit 1 with what it printed so far.
export type Files = Record<string, { text: string; mtimeMs: number; grepKilled?: true } | { unreadable: true; mtimeMs: number }>
// A fake file's text, or undefined when there is none or it is unreadable.
export const textOf = (f: Files[string] | undefined) => (f && 'text' in f ? f.text : undefined)

export const request = (o: Partial<Record<string, unknown>> = {}, stem = '1793471160963-31327') => ({
  [`${QUEUE}/${stem}.json`]: {
    text: JSON.stringify({
      id: stem,
      nonce: NONCE,
      tool: 'Bash',
      input: { command: 'npm test -- --watch=false', description: 'Run the tests' },
      cwd: CLONE,
      session: 'sess-w2',
      worker: 'worker-2',
      created: new Date(NOW - 120_000).toISOString(),
      expires: new Date(NOW + 480_000).toISOString(),
      ...o,
    }),
    mtimeMs: NOW - 120_000,
  },
})

export const workers = (list = [
  { name: 'worker-2', kind: 'bg', session: 'sess-w2', repo: 'shop-demo-api', worktree: CLONE, owns: 'handlers/refunds/**', thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() },
  { name: 'worker-3', kind: 'bg', session: 'sess-w3', repo: 'shop-demo-web', worktree: '/work/shop-demo-web-workers/worker-3', owns: null, thread: 'thread:checkout', started: new Date(NOW - 1_800_000).toISOString() },
] as { name: string; kind?: string; session: string | null; [k: string]: unknown }[]) => ({ [`${DATA}/workers.json`]: { text: JSON.stringify({ version: 1, workers: list }), mtimeMs: NOW - 600_000 } })

// Workers registered by onscope 0.3.10 or before: no kind (terminal workers), so a worker not listed is not running.
export const oldWorkers = () => {
  const f = workers()
  const path = `${DATA}/workers.json`
  const reg = JSON.parse(f[path]!.text) as { workers: Record<string, unknown>[] }
  for (const x of reg.workers) delete x.kind
  return { [path]: { ...f[path]!, text: JSON.stringify(reg) } }
}

export const thread = (id: string, dest: string, waiting = 'null') => `---
id: ${id}
domain: shop-demo
status: in-progress
session: sess-x
updated: 2026-11-01T10:00
waiting_on_owner: ${waiting}
---
# ${id}
**Destination:** ${dest}
**Check:** ⏳

## Next
- Wire the approve button.
`

export const threads = () => ({
  [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: thread('thread:refund-flow', 'admin approves a refund in one click'), mtimeMs: NOW - 60_000 },
  [`${DATA}/domains/shop-demo/threads/checkout.md`]: { text: thread('thread:checkout', 'new checkout page'), mtimeMs: NOW - 60_000 },
})

export const AGENTS = [
  { pid: 11, id: 'a1', cwd: CLONE, kind: 'background', startedAt: NOW - 600_000, sessionId: 'sess-w2', name: 'worker-2', status: 'blocked', state: 'waiting' },
  { pid: 12, id: 'a2', cwd: '/work/shop-demo-web-workers/worker-3', kind: 'background', startedAt: NOW - 1_800_000, sessionId: 'sess-w3', name: 'worker-3', status: 'busy', state: 'working' },
]

export const bytes = (t: string) => new TextEncoder().encode(t)

type Entry = { name: string; kind: 'file' | 'dir'; size: number; mtimeMs: number; isLink: boolean }

export function world(on: On, files: Files, o: { env?: Record<string, string>; agents?: unknown; storeHangs?: boolean; hideDecisions?: boolean; draft?: string; undelivered?: boolean; idle?: boolean; termOpen?: number; cmuxHangs?: boolean; cmux?: boolean; olderTarget?: boolean } = {}) {
  // missing: programs that cannot start (not on PATH); the engine's run then rejects.
  // procs: what `ps -A -ww -o pid=,command=` lists (no process by default); psFails: that ps exits 1.
  // git: what `git -C <tree> status --porcelain` and `git -C <tree> log --oneline HEAD --not --remotes` print; null: git fails.
  // onGit / onStat / onRead: run at each git call / each fs.stat / each fs.read (a change landing mid-way); cwds: lsof's pid -> cwd.
  const live = { onGit: undefined as (() => void) | undefined, onStat: undefined as ((path: string) => Promise<void>) | undefined, onRead: undefined as ((path: string) => void | Promise<void>) | undefined, cwds: {} as Record<string, string>, git: { status: '', unpushed: '' } as { status: string; unpushed: string } | null, checkIgnore: undefined as ((paths: string[]) => { exitCode: number; stdout: string; stderr: string }) | undefined, ignoreAsks: [] as string[][], procs: '', ptree: '', psFails: false, agents: o.agents ?? (o.idle ? [AGENTS[0], { ...AGENTS[1], status: 'idle', state: 'done' }] : AGENTS), listFails: false, failPaths: new Set<string>(), transcript: undefined as string | undefined, endExit: 0, missing: new Set<string>(), stops: [] as string[], wakes: [] as string[][], stopLag: 0, leaving: new Map<object, number>(), wakeOut: undefined as string | undefined, wakeOuts: [] as string[], woken: undefined as Record<string, unknown> | undefined, dieLag: 0, dying: new Map<string, { pid: number; left: number }>(), transcriptAt: undefined as Record<string, string> | undefined, trees: [] as string[], tree: '', outs: {} as Record<string, string>, lsofFails: false, kills: [] as string[][], notInstalled: false, shimHangs: false, viewLag: 0, remotes: {} as Record<string, string>, prs: {} as Record<string, string>, gitCommon: '', orca: { repos: [] as { path: string; externalWorktreeVisibility: string }[], tabs: new Map<string, boolean>(), calls: [] as string[][], refuse: '', hangs: false, noSwitch: false, n: 0 }, skew: 0, wakeHangs: false, onNow: undefined as (() => void | Promise<void>) | undefined }
  if (!('/usr/local/bin/claude' in files)) files['/usr/local/bin/claude'] = { text: '#!/bin/sh', mtimeMs: NOW }
  const fillModes: (string | undefined)[] = []
  let invalidates = 0
  const env: Record<string, string> = o.env ?? MASTER_ENV
  const writes: { path: string; text: string }[] = []
  const runs: string[][] = []
  const toasts: string[] = []
  const tools: string[] = []
  const listed: string[] = []
  const reads: string[] = []
  const stats: string[] = []
  const statuses: (string | undefined)[] = []
  const fills: string[] = []
  const sends: { to: unknown; text: string }[] = []
  // What the target session's onscope took from a handover (`ONSCOPE-ANSWER <nonce>`): its record, taken at the send,
  // as that session's takeAnswer does; none with o.olderTarget (an onscope that takes no handover).
  const handed: { to: unknown; text: string }[] = []
  const delivered: string[] = [] // what reached a worker, in order: each wake's text and each cross-session message
  const copies: string[] = []
  const store = new Map<string, unknown>()
  // live.skew: ms the pane's clock reads behind the kit's (which never runs backwards): a test sets it to model a clock
  // set back, and waits go on by the kit's own time (#1027).
  // live.onNow: runs at each clock read after its time is taken; a promise holds that answer back (a late answer, #1122).
  const skewed = ((ev: string, ...a: unknown[]) => {
    const hook = a.at(-1) as (...x: unknown[]) => Promise<{ value: number }> | { value: number }
    return ev === 'clock.now' ? (on as (...x: unknown[]) => unknown)(ev, ...a.slice(0, -1), async (...x: unknown[]) => { const value = (await hook(...x)).value - live.skew; await live.onNow?.(); return { value } }) : (on as (...x: unknown[]) => unknown)(ev, ...a)
  }) as typeof on
  const kitClock = mock.clock(skewed, { now: NOW })
  const mine = running
  const spend = (move: (ms: number) => Promise<void>) => async (ms: number) => {
    if (ended.has(mine)) throw new Error(`mocked time: "${mine.name}" has ended (past its timeout?); its clock no longer moves`)
    const before = kitClock.now()
    await move(ms)
    mine.usedMs += kitClock.now() - before
    if (mine.usedMs > mine.budgetMs) throw new Error(`mocked time: "${mine.name}" advanced ${mine.usedMs / 1000} s, over its budget of ${mine.budgetMs / 1000} s (each mocked second runs a pane poll; shorten the timeline, or give the test { mockedBudgetMs } naming the pane constant it waits out)`)
  }
  const clock = { ...kitClock, advance: spend(kitClock.advance), set: spend(kitClock.set) }
  on('env.get', (_, e) => ({ value: env[e.name] }))
  // this master's session id (a test moves it as /clear or /resume does) and the folder it runs in
  // links: a folder the session's root may name through a link, and where it lands
  const self = { id: 'sess-master', root: '/work/master', links: {} as Record<string, string> }
  on('session.id', () => ({ value: self.id }))
  on('session.root', () => ({ value: self.root }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => e)
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.receive', (_, e) => ({ text: e.text }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('command.register', () => ({ value: undefined }) as never)
  on('tool.register', (_, e) => {
    tools.push(e.name)
    return { value: undefined } as never
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', (_, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  on('prompt.fill', (_, e) => {
    fills.push(e.text)
    fillModes.push(e.mode)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  // #628: a nudge to read the inbox reaches the worker as the words of the line it names, as its --inbox reads them.
  const inboxWords = (text: string) => {
    const m = / message (m-\d+-[0-9a-f]{6}) in your inbox: read it now with \S+ \S+ --inbox ([a-z0-9-]+) /.exec(text)
    const box = m && files[`${DATA}/inbox/${m[2]}.jsonl`]
    const line = box && 'text' in box ? box.text.split('\n').find(l => l.includes(`"id":"${m![1]}"`)) : undefined
    return line ? (JSON.parse(line) as { text: string }).text : undefined
  }
  on('session.send', (_, e) => {
    sends.push({ to: e.to, text: e.text })
    if (live.wakeHangs) return new Promise(() => {}) as never // a send that never settles (live.wakeHangs)
    const nonce = /^ONSCOPE-ANSWER (\S+)/.exec(e.text)?.[1]
    const rec = nonce && files[`${DATA}/deliveries/${nonce}.json`]
    if (!o.undelivered && !o.olderTarget && rec && 'text' in rec) {
      const r = JSON.parse(rec.text) as { to: string; text: string }
      delete files[`${DATA}/deliveries/${nonce}.json`]
      handed.push({ to: r.to, text: r.text })
      delivered.push(r.text)
    } else if (!o.undelivered) delivered.push(inboxWords(e.text) ?? e.text)
    return o.undelivered ? { isDelivered: false, reason: 'gone' } : { isDelivered: true }
  })
  on('prompt.read', () => ({ value: { text: o.draft ?? '', cursor: (o.draft ?? '').length } }) as never)
  on('ui.invalidate', (_, e, next) => {
    invalidates++
    return next(e)
  })
  on('ui.copy', (_, e) => {
    copies.push(e.text)
    return { value: { isCopied: true } } as never
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
  on('store.get', async (_, e) => {
    if (o.storeHangs) await new Promise(() => undefined)
    return { value: store.get(e.key) }
  })
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    store.delete(e.key)
    return { value: undefined }
  })
  on('fs.read', async (_, e) => {
    reads.push(e.path)
    await live.onRead?.(e.path) // a promise that never settles: a read that hangs
    const f = files[e.path]
    if (!f || 'unreadable' in f) throw new Error(`EACCES ${e.path}`)
    return { value: f.text }
  })
  on('fs.stat', async (_, e) => {
    stats.push(e.path)
    await live.onStat?.(e.path)
    if (e.path in self.links) return { value: { kind: 'dir', size: 0, mtimeMs: NOW, isLink: true, realPath: self.links[e.path] } } as never
    const f = files[e.path]
    // A running worker's transcript (live.transcript): its size in bytes, for the offset an answer is read from.
    if (!f && /\/projects\/[^/]+\/[^/]+\.jsonl$/.test(e.path) && live.transcript !== undefined) return { value: { kind: 'file', size: bytes(live.transcript).length, mtimeMs: NOW, isLink: false } } as never
    if (!f) throw new Error(`ENOENT ${e.path}`)
    return { value: { kind: 'file', size: 'text' in f ? f.text.length : 1, mtimeMs: f.mtimeMs, isLink: false } } as never
  })
  on('fs.exists', (_, e) => ({ value: !(o.hideDecisions && e.path.endsWith('.decision')) && (e.path in files || Object.keys(files).some(p => p.startsWith(`${e.path}/`))) }))
  on('fs.write', (_, e) => {
    writes.push({ path: e.path, text: e.text })
    files[e.path] = { text: e.text, mtimeMs: NOW }
    return { value: undefined }
  })
  const under = (dir: string) => Object.entries(files).filter(([p]) => p.startsWith(`${dir}/`))
  on('fs.list', (_, e) => {
    listed.push(e.path)
    if (live.listFails || live.failPaths.has(e.path)) throw new Error(`EIO ${e.path}`)
    const seen = new Map<string, Entry>()
    for (const [path, f] of under(e.path)) {
      const [name, ...rest] = path.slice(e.path.length + 1).split('/')
      if (!name) continue
      seen.set(name, rest.length ? { name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false } : { name, kind: 'file', size: 'text' in f ? f.text.length : 1, mtimeMs: f.mtimeMs, isLink: false })
    }
    if (!seen.size && e.path !== QUEUE) throw new Error(`ENOENT ${e.path}`) // the broker keeps its queue folder
    return { value: [...seen.values()] }
  })
  // Each claude the pane runs, with the environment it starts with: the session's, less the master's variables when
  // the run goes through withoutMaster (`/bin/sh -c <WITHOUT_MASTER> sh <argv…>`, unwrapped here to its command).
  const claudeEnvs: { argv: string[]; env: Record<string, string> }[] = []
  on('process.run', (_, raw): never => {
    const bare = raw.argv[0] === '/bin/sh' && raw.argv[1] === '-c' && raw.argv[2] === WITHOUT_MASTER && raw.argv[3] === 'sh'
    const e = bare ? { ...raw, argv: raw.argv.slice(4) } : raw
    if (/(^|\/)claude$/.test(e.argv[0] ?? '')) claudeEnvs.push({ argv: [...e.argv], env: Object.fromEntries(Object.entries(env).filter(([k]) => !bare || !MASTER_VAR.test(k))) })
    runs.push([...e.argv])
    if (live.missing.has(e.argv[0] ?? '')) throw new Error(`spawn ${e.argv[0]} ENOENT`)
    // Orca's CLI, run through `/usr/bin/env -i HOME USER PATH <cli> … --json` (lib/orca.ts), as Orca answered when
    // probed (2026-11-25): live.orca.repos its projects, a tab opening only in a project's own folder (`orca worktree
    // list` named no .claude/worktrees folder as a card, shown or not); tabs: each tab it opened, true while connected. refuse: every
    // call fails with that message; hangs: terminal create is cut off by its timeout; noSwitch: terminal switch fails.
    if (e.argv[0] === '/usr/bin/env' && e.argv[5] === ORCA_CLI) {
      const a = e.argv.slice(6, -1)
      const O = live.orca
      O.calls.push(a)
      const ok = (result: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '' } }) as never
      const fail = (code: string, message: string) => ({ value: { exitCode: 1, stdout: JSON.stringify({ ok: false, error: { code, message } }), stderr: '' } }) as never
      if (O.refuse) return fail('runtime_unavailable', O.refuse)
      const at = (flag: string) => a[a.indexOf(flag) + 1] ?? ''
      if (a[0] === 'terminal' && a[1] === 'create') {
        if (O.hangs) throw new Error('timed out')
        const dir = at('--worktree').slice('path:'.length)
        if (!O.repos.some(r => r.path === dir)) return fail('selector_not_found', `No worktree matches path:${dir}`)
        const handle = `term_${++O.n}`
        O.tabs.set(handle, true)
        return ok({ terminal: { handle, title: at('--title') } })
      }
      const handle = at('--terminal')
      if (a[0] === 'terminal' && !O.tabs.has(handle)) return fail('terminal_handle_stale', `Terminal handle ${handle} is stale`)
      if (a[0] === 'terminal' && a[1] === 'show') return ok({ terminal: { handle, connected: O.tabs.get(handle) } })
      if (a[0] === 'terminal' && a[1] === 'switch' && O.noSwitch) return fail('runtime_error', 'switch failed')
      if (a[0] === 'terminal' && a[1] === 'close') O.tabs.delete(handle)
      if (a[0] === 'repo' && a[1] === 'list') return ok({ repos: O.repos })
      if (a[0] === 'repo' && a[1] === 'add') O.repos.push({ path: at('--path'), externalWorktreeVisibility: 'hide' })
      if (a[0] === 'repo' && a[1] === 'set') for (const r of O.repos) if (`path:${r.path}` === at('--repo')) r.externalWorktreeVisibility = at('--external-worktree-visibility')
      return ok({})
    }
    // `git -C <dir> rev-parse --git-common-dir`: live.gitCommon, or not a repository.
    if (e.argv[0] === 'git' && e.argv[3] === 'rev-parse') return { value: live.gitCommon ? { exitCode: 0, stdout: `${live.gitCommon}\n`, stderr: '' } : { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository' } } as never
    if (e.argv[0] === '/bin/link') {
      // link(2): refuses any existing target, a file or a directory, so a decision is never
      // overwritten or dropped inside a folder (ln would put the link inside a directory, exit 0).
      const [, from, to] = e.argv
      const f = from === undefined ? undefined : files[from]
      const taken = to !== undefined && (to in files || Object.keys(files).some(p => p.startsWith(`${to}/`)))
      if (!f || !to || taken || e.argv.length !== 3) return { value: { exitCode: 1, stdout: '', stderr: 'link: File exists' } } as never
      files[to] = f
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    }
    // events.ts writePrivate: `sh -c 'umask 077 && mkdir -p … && cat >> "$1"' sh <path>`, stdin the text.
    if (e.argv[0] === '/bin/sh' && /cat (>>|>) "\$1"/.test(e.argv[2] ?? '')) {
      const path = e.argv[4] ?? ''
      if (live.failPaths.has(path)) return { value: { exitCode: 1, stdout: '', stderr: 'EACCES' } } as never
      const before = files[path] && 'text' in files[path] ? (files[path] as { text: string }).text : ''
      files[path] = { text: (e.argv[2]!.includes('>>') ? before : '') + (e.init?.stdin ?? ''), mtimeMs: NOW }
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    }
    if (e.argv[0] === '/bin/mv') {
      const [from, to] = e.argv.slice(-2)
      if (from && to && files[from]) (files[to] = files[from], delete files[from])
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    }
    if (e.argv[0] === '/bin/rm') {
      for (const target of e.argv.slice(1).filter(a => !a.startsWith('-'))) delete files[target]
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    }
    // A shim in D/bin (docs/formats.md, The shims) with no installed onscope to run: a dev checkout (live.notInstalled).
    if (e.argv[0] === 'node' && e.argv[1]?.startsWith(`${DATA}/bin/`) && live.shimHangs) throw new Error('timed out')
    if (e.argv[0] === 'node' && e.argv[1]?.startsWith(`${DATA}/bin/`) && live.notInstalled) return { value: { exitCode: 1, stdout: '', stderr: `onscope: onscope is not installed in ${CONFIG} (no onscope@… entry in ${CONFIG}/plugins/installed_plugins.json whose folder holds it). Install or enable the onscope plugin, then open the master again.\n` } } as never
    if (e.argv[0] === 'node' && e.argv[1]?.endsWith('/terminal.mjs')) return { value: { exitCode: o.termOpen ?? 1, stdout: '', stderr: '' } } as never
    // `lsof -a -p <pid>,<pid>… -d 1 -Fn`: each background shell's output file, live.outs[pid] (none: lsof finds nothing).
    if (e.argv[0] === '/usr/sbin/lsof' && e.argv[e.argv.indexOf('-d') + 1] === '1') {
      if (live.lsofFails) throw new Error('timed out')
      const pids = (e.argv[e.argv.indexOf('-p') + 1] ?? '').split(',').filter(p => live.outs[p])
      return { value: pids.length ? { exitCode: 0, stdout: pids.map(p => `p${p}\nf1\nn${live.outs[p]}\n`).join(''), stderr: '' } : { exitCode: 1, stdout: '', stderr: '' } } as never
    }
    if (e.argv[0] === '/usr/sbin/lsof') return { value: { exitCode: 0, stdout: Object.entries(live.cwds).map(([pid, d]) => `p${pid}\nfcwd\nn${d}\n`).join(''), stderr: '' } } as never
    // `git -C <dir> remote get-url origin`: live.remotes[dir]; `gh pr view <n> -R <slug> --json state -q .state`: live.prs[`slug#n`].
    if (e.argv[0] === 'git' && e.argv[3] === 'remote') {
      const url = live.remotes[e.argv[2] ?? '']
      return { value: url ? { exitCode: 0, stdout: `${url}\n`, stderr: '' } : { exitCode: 2, stdout: '', stderr: 'error: No such remote' } } as never
    }
    if (e.argv[0] === 'gh' && e.argv[1] === 'pr' && e.argv[2] === 'view') {
      const state = live.prs[`${e.argv[e.argv.indexOf('-R') + 1]}#${e.argv[3]}`]
      return { value: state ? { exitCode: 0, stdout: `${state}\n`, stderr: '' } : { exitCode: 1, stdout: '', stderr: 'no pull requests found' } } as never
    }
    if (e.argv[0] === 'git') live.onGit?.()
    if (e.argv[0] === 'git' && e.argv[3] === 'check-ignore' && live.checkIgnore) return (live.ignoreAsks.push((e.init?.stdin ?? '').split('\0').filter(Boolean)), { value: live.checkIgnore((e.init?.stdin ?? '').split('\0').filter(Boolean)) }) as never
    if (e.argv[0] === 'git') return { value: !live.git ? { exitCode: 128, stdout: '', stderr: 'not a repository' } : { exitCode: 0, stdout: e.argv[3] === 'status' ? live.git.status : live.git.unpushed, stderr: '' } } as never
    // wake.mjs PS_TREE (`env TZ=UTC0 LC_ALL=C ps -axo pid=,ppid=,pgid=,time=,lstart=,command=`): the next of live.trees,
    // then live.tree while it is set (none: ps fails); write each line with psLine. `kill`: recorded.
    if (e.argv[0] === '/usr/bin/env' && e.argv[3] === '/bin/ps' && e.argv[4] === '-axo') return { value: live.trees.length ? { exitCode: 0, stdout: live.trees.shift()!, stderr: '' } : live.tree ? { exitCode: 0, stdout: live.tree, stderr: '' } : { exitCode: 1, stdout: '', stderr: '' } } as never
    if (e.argv[0] === '/bin/kill') return (live.kills.push(e.argv.slice(1)), { value: { exitCode: 0, stdout: '', stderr: '' } }) as never
    // `ps -A -o pid=,ppid=,comm=`: live.ptree, the process tree a worker's own background task is found in (#647).
    if (e.argv[0] === '/bin/ps' && e.argv[1] === '-A' && e.argv[2] === '-o') return { value: { exitCode: live.psFails ? 1 : 0, stdout: live.ptree, stderr: '' } } as never
    if (e.argv[0] === '/bin/ps' && e.argv[1] === '-A' && e.argv[2] === '-ww') return { value: { exitCode: live.psFails ? 1 : 0, stdout: live.procs, stderr: '' } } as never
    if (e.argv[0] === 'cmux' && e.argv[1] === 'new-workspace' && o.cmuxHangs) throw new Error('timed out')
    // viewLag: the mocked ms a cmux workspace takes to open. The hook waits on the clock the test moves; it never moves
    // the clock itself: a second advance nested in the test's own raced it, and the pane's step after the open could
    // land after the test's last tick (#449).
    if (e.argv[0] === 'cmux' && e.argv[1] === 'new-workspace' && o.cmux && live.viewLag) return kitClock.sleep(live.viewLag).then(() => ({ value: { exitCode: 0, stdout: 'OK workspace:7\n', stderr: '' } })) as never
    if (e.argv[0] === 'cmux' && o.cmux) return { value: { exitCode: 0, stdout: e.argv[1] === 'new-workspace' ? 'OK workspace:7\n' : 'OK', stderr: '' } } as never
    if (e.argv[0] === 'grep') {
      const f = files[e.argv.at(-1) ?? '']
      // -m 1: the first match only; else every one, a line each.
      const all = f && 'text' in f ? [...f.text.matchAll(/"cwd":"[^"]*"/g)].map(m => m[0]) : []
      const out = e.argv.includes('-m') ? all.slice(0, 1) : all
      if (f && 'grepKilled' in f) return { value: { exitCode: 1, stdout: `${out.join('\n')}\n`, stderr: '' } } as never
      return { value: out.length ? { exitCode: 0, stdout: `${out.join('\n')}\n`, stderr: '' } : { exitCode: 1, stdout: '', stderr: '' } } as never
    }
    if (e.argv[0] === '/bin/dd') {
      const arg = (k: string) => e.argv.find(a => a.startsWith(`${k}=`))?.slice(k.length + 1) ?? ''
      const bs = Number(arg('bs'))
      const out = live.transcript === undefined ? undefined : bytes(live.transcript).slice(Number(arg('skip')) * bs, (Number(arg('skip')) + Number(arg('count'))) * bs)
      return { value: out === undefined ? { exitCode: 1, stdout: '', stderr: 'No such file' } : { exitCode: 0, stdout: new TextDecoder().decode(out), stderr: '' } } as never
    }
    if (e.argv[0] === '/usr/bin/tail') {
      const t = live.transcriptAt ? live.transcriptAt[e.argv.at(-1) ?? ''] : live.transcript
      return { value: t === undefined ? { exitCode: 1, stdout: '', stderr: 'No such file' } : { exitCode: 0, stdout: new TextDecoder().decode(bytes(t).slice(-Number(e.argv[2]))), stderr: '' } } as never
    }
    if (e.argv[0] === 'node' && e.argv.includes('--bind')) return { value: { exitCode: 0, stdout: 'bound', stderr: '' } } as never
    if (e.argv[0] === 'node' && e.argv.includes('--end')) return { value: { exitCode: live.endExit, stdout: '', stderr: live.endExit ? 'no worker named x' : '' } } as never
    // A background worker, as Claude Code 2.1.318 did when measured: `claude stop <job>` returns at once and the
    // session leaves the listing only live.stopLag listings later; `claude --resume <id> --bg <text>` wakes a
    // stopped one (back busy) and starts a copy of one still listed. live.wakeOut overrides what the wake prints
    // (live.wakeOuts first, one per wake). As 2.1.319 did (2026-11-06): the stopped session's process runs on for
    // live.dieLag `ps -p` reads after it leaves the listing, and a wake meanwhile starts a copy too.
    if (e.argv[0] === '/bin/ps' && e.argv[1] === '-p') {
      const pid = Number(e.argv[2])
      const d = [...live.dying.values()].find(x => x.pid === pid)
      const up = (live.agents as { pid?: number }[]).some(x => x.pid === pid) || Boolean(d && d.left-- > 0)
      return { value: up ? { exitCode: 0, stdout: `${pid}\n`, stderr: '' } : { exitCode: 1, stdout: '', stderr: '' } } as never
    }
    if (e.argv[0] === '/usr/local/bin/claude' && e.argv[1] === 'stop') {
      live.stops.push(e.argv[2] ?? '')
      const a = (live.agents as { id?: string; pid?: number; sessionId?: string }[]).find(x => x.id === e.argv[2])
      if (a) live.leaving.set(a, live.stopLag)
      if (a?.pid && a.sessionId) live.dying.set(a.sessionId, { pid: a.pid, left: live.dieLag })
      return { value: { exitCode: 0, stdout: `stopped ${e.argv[2]}\n`, stderr: '' } } as never
    }
    if (e.argv[0] === '/usr/local/bin/claude' && e.argv[1] === '--resume') {
      live.wakes.push(e.argv.slice(1))
      const id = e.argv[2] ?? ''
      // An entry still listed whose process has ended (no pid, no status) wakes as the real claude does: no copy.
      type Row = { sessionId?: string; pid?: number; status?: string }
      const listed = (live.agents as Row[]).some(x => x.sessionId === id && (x.pid != null || x.status != null)) || (live.dying.get(id)?.left ?? 0) > 0
      const out = live.wakeOuts.shift() ?? live.wakeOut ?? (listed ? `note: session ${id.slice(0, 8)} is already running in the background, so this started a copy as 7af02a54.\n` : `note: woke session ${id.slice(0, 8)} with its saved options (--name, --effort, --permission-mode, --settings, --model).\nbackgrounded · ${id.slice(0, 8)} · x\n`)
      if (out.includes('woke session')) delivered.push(e.argv.at(-1) ?? '')
      if (!listed && live.woken && !out.includes('started a copy')) live.agents = [...(live.agents as Row[]).filter(x => x.sessionId !== id), { ...live.woken, status: 'busy', state: 'working' }]
      return { value: { exitCode: 0, stdout: out, stderr: '' } } as never
    }
    if (e.argv.includes('agents')) {
      for (const [a, n] of live.leaving) {
        if (n > 0) live.leaving.set(a, n - 1)
        else (live.leaving.delete(a), (live.agents = (live.agents as object[]).filter(x => x !== a)))
      }
      return { value: { exitCode: 0, stdout: JSON.stringify(live.agents), stderr: '' } } as never
    }
    return { value: { exitCode: 127, stdout: '', stderr: 'not found' } } as never
  })
  // What landed in the queue as a decision, by file name.
  const decisions = () => Object.fromEntries(Object.entries(files).filter(([p]) => p.endsWith('.decision')).map(([p, f]) => [p.slice(QUEUE.length + 1), 'text' in f ? f.text : '']))
  return { claudeEnvs, delivered, clock, writes, runs, toasts, tools, listed, reads, stats, store, decisions, files, statuses, fills, sends, handed, copies, fillModes, live, self, invalidates: () => invalidates }
}

// The answers that reached a background worker: each wake's text, in order.
export const woke = (w: { live: { wakes: string[][] } }) => w.live.wakes.map(x => x.at(-1))

export const pane = (surface: 'terminal' | 'desktop', bodyColumns = 140) =>
  ({
    plugin: 'onscope',
    component: 'Pane',
    requestId: PANE,
    surface,
    props: { title: 'onscope master', isFocused: true, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  }) as const

export const SURFACES = ['terminal', 'desktop'] as const
export const START = { cwd: '/work/master', surface: 'terminal', isInteractive: true } as const
// A prompt the owner typed at the master's prompt box, as the engine raises it: Enter, not queued.
export const typed = (text: string): PromptSubmitInput => ({ text, wait: false, origin: { kind: 'composer' } })
export const MASTER_CMD = { command: 'master-pane', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 160 } } as const
export type Ui = { findAll: (q: { type?: string; key?: string; text?: string | RegExp }) => Promise<{ key?: string; text: string; props: Record<string, unknown> }[]> }
export const texts = async (ui: Ui) => (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
export const buttons = async (ui: Ui) => (await ui.findAll({ type: 'Button' })).filter(b => /^(allow|deny)-/.test(b.key ?? ''))
export const label = async (ui: Ui, key: string) => (await ui.findAll({ key }))[0]?.text

export const asking = (waiting: string) => ({
  ...threads(),
  [`${DATA}/domains/shop-demo/threads/checkout.md`]: { text: thread('thread:checkout', 'new checkout page', waiting), mtimeMs: NOW - 60_000 },
})

// Question sets (owner 2026-11-05): a set's picks are held until every question of it is answered, then sent once.
export const CHECKOUT = `${DATA}/domains/shop-demo/threads/checkout.md`
export const inSet = (waiting: string, set: string, at: number, session = 'sess-x') =>
  thread('thread:checkout', 'new checkout page', waiting).replace('waiting_on_owner:', `waiting_at: ${new Date(at).toISOString()}\nwaiting_set: ${set}\nwaiting_on_owner:`).replace('session: sess-x', `session: ${session}`)
export const SET = '2026-11-05T10:00:00.000Z'
export const sends = (w: { delivered: string[] }) => w.delivered

// A closed session whose transcript names its folder, which still exists.
export function closedSession(cwd: string): Files {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const old = thread('thread:old', 'old work', 'keep the old bucket? [keep it | delete it]').replace('session: sess-x', 'session: sess-gone')
  return { ...workers(list), ...threads(),
    [`${DATA}/domains/shop-demo/threads/old.md`]: { text: old, mtimeMs: NOW - 60_000 },
    [`${CONFIG}/projects/-work-old/sess-gone.jsonl`]: { text: `{"type":"user","cwd":"${cwd}"}\n`, mtimeMs: NOW - 60_000 },
    // Its folder is still there (เปิดกลับมา checks it): a worktree's .git file.
    [`${cwd}/.git`]: { text: 'gitdir: /work/repo/.git/worktrees/old', mtimeMs: NOW - 60_000 },
    '/usr/local/bin/claude': { text: '#!/bin/sh', mtimeMs: NOW },
  }
}

// The poll misses a closed session's listing GONE_POLLS times (one good `claude agents` each 5 s) before เปิดกลับมา shows.
export const missPolls = async (w: { clock: { advance: (ms: number) => Promise<unknown> } }, n = 7) => {
  for (let i = 0; i < n; i++) await w.clock.advance(5_000)
}

// Issue #351: a closed session's question asked `days` ago (its waiting_at), its thread's Decisions lines given.
export const DAY = 86_400_000
export const flat = async (ui: Ui) => (await texts(ui)).replace(/\s+/g, ' ')
export const WAKE_FAILS = 'error: could not resume\n'

export const journal = (slug: string, lines: string[]) => ({ [`${DATA}/domains/shop-demo/journal/2026-11-01-${slug}.md`]: { text: `${lines.join('\n')}\n`, mtimeMs: NOW - 30_000 } })

// Stalled workers (owner rule 2026-11-01): idle or working, but thread, journal and branch head
// unchanged for the limit (broker.json stallMinutes, default 15), with nothing waiting for the owner.
export const OLD = NOW - 20 * 60_000
export const stale = (o: Files = {}): Files => ({
  ...workers(),
  [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: { text: thread('thread:refund-flow', 'admin approves a refund in one click'), mtimeMs: OLD },
  [`${DATA}/domains/shop-demo/threads/checkout.md`]: { text: thread('thread:checkout', 'new checkout page'), mtimeMs: OLD },
  ...o,
})
export const rowOf = async (ui: Ui, name: string) => (await ui.findAll({ key: `row-${name}` }))[0]?.text ?? ''
export const stallToasts = (w: { toasts: string[] }) => w.toasts.filter(t => t.includes('ค้าง'))
export const withStatus = (k: string, status: string) => ({ [`${DATA}/domains/shop-demo/threads/${k}.md`]: { text: thread(`thread:${k}`, 'x').replace('status: in-progress', `status: ${status}`), mtimeMs: OLD } })

// The รายงาน tab (owner 2026-11-05): each worker's latest report only.
// A peer message as the engine delivers it (Claude Code 2.1.318, as the master's transcript shows it): text has the
// preamble and the trailer around the envelope; origin has the envelope's name and body and the kernel-checked pid of
// the connecting process. A worker's own session runs as the pid `claude agents` lists for it (AGENTS: 11, 12).
export const PID: Record<string, number> = { 'worker-2': 11, 'worker-3': 12 }
export const said = (from: string, text: string) => `Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/cc-socks/501.sock" from-name="${from}" from-mode="bypass">\n${text}\n</cross-session-message>\n\nThis came from another Claude session — not typed by your user, but very likely working on their behalf.`
export const peer = (from: string, text: string, pid: number | null | undefined = PID[from]) =>
  ({ origin: { kind: 'peer', from: 'uds:/tmp/cc-socks/501.sock', name: from, body: text, ...(pid == null ? {} : { verifiedPeerPid: pid }) }, text: said(from, text) }) as never
export const stored = (w: ReturnType<typeof world>) => new Map(w.store.get('masterPaneReports') as [string, { text: string; read: boolean; note?: { text: string } }][] | undefined)
export const DONE = 'ONSCOPE-STATUS {"id":"r1","worker":"worker-3","state":"idle","next":"wait"}\nเสร็จแล้ว PR https://github.com/acme/shop/pull/55\ncoverage: ทุกข้อ'
export type W = ReturnType<typeof world>
export type Act = (w: W, $: Parameters<TestBody>[0]) => Promise<void>
export const none: Act = async () => {}

// PR #55's merge approval sat in a done thread and never showed (owner 2026-11-05): an approval always shows; another
// question shows when written after the pane saw the thread turn done; one open before the done stays cleared, logged.
export const doneAsking = (id: string, waiting: string, at?: number) =>
  thread(id, 'x', waiting).replace('status: in-progress', 'status: done').replace('waiting_on_owner:', `${at ? `waiting_at: ${new Date(at).toISOString()}\n` : ''}waiting_on_owner:`)

// The event log and รายงานปัญหา (owner 2026-11-05: a pane symptom could not be traced afterwards).
export const eventsOf = (w: W) => {
  const f = w.files[`${DATA}/pane-events.jsonl`]
  return (f && 'text' in f ? f.text : '').split('\n').filter(Boolean).map(l => JSON.parse(l) as { kind: string; [k: string]: unknown })
}

// The รอคุณ box, oldest question first (owner 2026-11-05): worker-2 is listed first in workers.json, but
// worker-3 asked first. `asks`: each thread's waiting_on_owner, the minutes ago it was written and, as map.mjs writes
// them, the minutes ago each question was first asked (waiting_stamps; left out: an older thread without them).
export const asks = (o: { refund?: [string, number, number[]?]; checkout?: [string, number, number[]?] }) => {
  const iso = (ago: number) => new Date(NOW - ago * 60_000).toISOString()
  const at = (id: string, dest: string, [q, ago, stamps]: [string, number, number[]?]) => ({
    text: thread(id, dest, q).replace('waiting_on_owner:', `waiting_at: ${iso(ago)}\n${stamps ? `waiting_stamps: ${stamps.map(iso).join(' ;; ')}\n` : ''}waiting_on_owner:`),
    mtimeMs: NOW - ago * 60_000,
  })
  return {
    ...threads(),
    ...(o.refund ? { [`${DATA}/domains/shop-demo/threads/refund-flow.md`]: at('thread:refund-flow', 'admin approves a refund in one click', o.refund) } : {}),
    ...(o.checkout ? { [`${DATA}/domains/shop-demo/threads/checkout.md`]: at('thread:checkout', 'new checkout page', o.checkout) } : {}),
  }
}
export const before = (all: string, a: string, b: string) => all.indexOf(a) >= 0 && all.indexOf(b) > all.indexOf(a)

// Background workers (card D1-A, docs/spikes/worker-event-stream.md): an answer is stop, wait until the listing
// drops the session, then a wake with the text alone (lib/wake.ts).
export const BG_WORKERS = () => workers([
  { name: 'worker-2', session: 'sess-w2', repo: 'shop-demo-api', worktree: CLONE, owns: 'handlers/refunds/**', thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() },
  { name: 'worker-3', kind: 'bg', session: 'sess-w3', repo: 'shop-demo-web', worktree: '/work/shop-demo-web-workers/worker-3', owns: null, thread: 'thread:checkout', started: new Date(NOW - 1_800_000).toISOString() },
] as never)
export const REAL_EVENTS = realEvents.trim().split('\n').map(l => JSON.parse(l))
export const CLAUDE_BIN = { '/usr/local/bin/claude': { text: '#!/bin/sh', mtimeMs: NOW } }
export const IDLE_W3 = { ...AGENTS[1]!, status: 'idle', state: 'done' }
export const bgRuns = (w: { runs: string[][] }) => w.runs.filter(r => r[0] === '/usr/local/bin/claude').map(r => r.slice(1).join(' '))
export const ASK_CLIP = 'ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? [คลิปเดิม | ถ่ายใหม่]'

// Held answers (owner 2026-11-06: a worker busy 17 minutes held its answer, and six ส่งซ้ำ did nothing).
export const ASK_PUSH = '[อนุมัติ] push branch ขึ้น origin? [push | ไม่ push]'
export const BUSY_W3 = { ...AGENTS[1]!, status: 'busy', state: 'done' }
export const eventsOfKind = (w: W, kind: string) => eventsOf(w).filter(e => e.kind === kind)
// A cross-session message as a worker's transcript keeps it: a user entry with the peer origin (tests/fixtures/real).
export const peerEntry = (body: string, at: number) => JSON.stringify({ type: 'user', timestamp: new Date(at).toISOString(), origin: { ...realPeer.origin, name: 'onscope-master', body }, message: { role: 'user', content: realPeer.text.replace(realPeer.origin.body, body) } })

// A worker whose turn ended on the usage limit (lib/limit.ts): the real limit entry (tests/fixtures/real/usage-limit.ts)
// moved onto this clock. Incident 2026-11-08: the owner's answer woke the worker, its turn hit the limit a second later,
// the listing kept it busy, and nothing woke it after the reset.
export const [REAL_ANSWER, REAL_LIMIT, REAL_DURATION] = realLimit as Record<string, unknown>[]
export const iso = (ms: number) => new Date(ms).toISOString()
export const limitLine = (at: number, resetAt?: number, text?: string) => {
  const e = JSON.parse(JSON.stringify(REAL_LIMIT)) as Record<string, any>
  e.timestamp = iso(at)
  if (resetAt === undefined) (delete e.apiErrorParams, delete e.quotaLimits)
  else e.apiErrorParams.rate_limit_info.resetsAt = e.quotaLimits.resetsAt = resetAt / 1000
  if (text !== undefined) e.message.content = [{ type: 'text', text }]
  return `${JSON.stringify(e)}\n${JSON.stringify({ ...REAL_DURATION, timestamp: iso(at + 50) })}`
}
// One line of wake.mjs PS_TREE: pid, ppid, pgid, CPU time, start (UTC, C locale), command.
export const psLine = (pid: number, ppid: number, pgid: number, command: string, cpu = '0:00.02', start = 'Sun Nov  1 09:00:00 2026') => `${String(pid).padStart(5)} ${String(ppid).padStart(5)} ${String(pgid).padStart(5)} ${cpu.padStart(9)} ${start} ${command}`
