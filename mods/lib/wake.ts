// An answer to a background worker (claude --bg, card D1-A). Measured in docs/spikes/worker-event-stream.md:
// the one path that reaches a background session as the owner's own message, not a peer's, is
// `claude --resume <sessionId> --bg "<text>"` on a session that is stopped (1e). On one that runs it starts a
// copy (1d), and so does any flag passed with it (1f), so: `claude stop <job>`, then `claude agents --json`
// until the session is no longer listed and the pid it was listed with has ended (stop returns before the process
// is gone, 1l, and the listing drops the session before its process ends too: measured 2026-11-06, a wake in that
// gap forked a copy), then the wake with the text alone. A wake that forks anyway, whose copy Claude Code names and
// is stopped at once, is tried once more by itself after the same wait; never a second time. Only an idle background session is stopped: busy
// is a turn, or a background job that outlives its turn (status busy, state done; measured 2026-11-06), which a stop
// would kill (stopped only at the owner's own press, when the job is a background shell after its turn ended: shellOnly);
// waiting is a dialog; and the same session listed as anything but background is the owner's own
// terminal (`claude --resume <id>`), whose draft a stop would lose. One still listed whose process has ended (state
// blocked, no pid) is woken with nothing to stop. The caller holds the answer meanwhile. No
// imports: the pane runs in the engine, which loads no node modules.

export type Listed = { pid?: number; sessionId?: string; id?: string; kind?: string; name?: string; cwd?: string; status?: string; state?: string; waitingFor?: string; startedAt?: number }
// sent: woken with the text. busy: not idle, nothing done. open: the session is open in a terminal (not background),
// nothing done. unreached: not sent (a listing, the stop or the wake failed); safe to try again. forked: Claude Code
// started a copy instead (stopped again here), and the one retry here forked too or could not run; not retried.
// unconfirmed: the session is up again but its transcript does not show the answer (the owner may have resumed it);
// not retried, since it may have gone.
export type WakeOutcome = 'sent' | 'busy' | 'open' | 'unreached' | 'forked' | 'unconfirmed'
export type Run = (argv: string[], timeoutMs: number) => Promise<{ exitCode: number; stdout: string; stderr: string } | undefined>
export type WakeOptions = {
  tries?: number
  // waits between the listings after the first three (the session usually leaves at the first, measured)
  pause?: (ms: number) => Promise<void>
  now?: () => Promise<number>
  // whether the session's transcript holds the text as a user message stamped since `since`
  landed?: (since: number) => Promise<boolean>
  // the same for a background session new since the wake: true makes it a copy of this wake, which is stopped
  copied?: (a: Listed, since: number) => Promise<boolean>
  // sessions that are never a copy: other registered workers (one may wake at the same time with the same answer)
  others?: ReadonlySet<string>
  // The owner's press only (หยุด shell แล้วส่ง): a session's status in its <config>/sessions/<pid>.json, read fresh. One
  // that is shellOnly at both listings is stopped as an idle one is and its background shells ended; one that reads
  // anything else is held as busy, as without it.
  status?: (pid: number) => Promise<string | undefined>
}

// A session's state for the pane: `status` first. A background session's `state` reads done from its turn's end
// even while a background job keeps it busy; an interactive one has only `status`.
export const stateOf = (a: Listed | undefined) => a?.status ?? a?.state ?? 'unknown'

// claude's argv takes a leading - as a flag: such an answer gets a space in front.
export const wakeText = (text: string) => (/^\s*-/.test(text) ? ` ${text.trim()}` : text.trim())

// Held, not woken: not a background session (the owner opened it in a terminal), busy, or waiting on a permission
// prompt (the broker's card in the pane answers it, and a stop would drop it). Waiting for input is woken: the
// worker waits for this very answer (a stop interrupts that call, 1k).
// A background session whose process has ended after a turn that asked the owner: state blocked, no pid, no status
// (Claude Code 2.1.319 retires a session settled on a question; seen 2026-11-06). Nothing runs, so it is woken with no
// stop. One that still runs keeps its pid and reads status idle, and is stopped first as any idle one.
export const ended = (a: Listed) => a.kind === 'background' && a.state === 'blocked' && a.pid == null && a.status == null
export const holds = (a: Listed) => {
  const state = stateOf(a)
  return a.kind !== 'background' || (!ended(a) && state !== 'idle' && !(state === 'waiting' && a.waitingFor === 'input needed'))
}
// A background session whose turn has ended while a background shell still runs (a Bash task, a wait loop):
// `claude agents --json` lists it busy (state blocked, done or working), and only its <config>/sessions/<pid>.json says
// status 'shell'; mid-turn that file reads busy (measured 2026-11-08, tests/fixtures/real/session-shell.ts). Held as busy
// all the same, since the stop ends that shell, unless the owner presses for it (WakeOptions.status).
// mayBeShell: what the listing alone can say, so the file is read only for such a session.
export const mayBeShell = (a: Listed | undefined): a is Listed & { pid: number } => Boolean(a && a.kind === 'background' && Number.isInteger(a.pid) && a.pid! > 1 && stateOf(a) === 'busy')
export const shellOnly = (a: Listed | undefined, sessionStatus: unknown) => mayBeShell(a) && sessionStatus === 'shell'
const heldAs = (a: Listed) => (a.kind !== 'background'
  ? { outcome: 'open' as const, detail: `listed as ${a.kind ?? 'no kind'}` }
  : { outcome: 'busy' as const, detail: stateOf(a) })

// shellsLeft: at the press, a background shell may still run after the stop (the kill failed, or ps could not tell).
export async function stopAndWake(run: Run, claude: string, session: string, text: string, o: WakeOptions = {}): Promise<{ outcome: WakeOutcome; detail: string; shellsLeft?: boolean }> {
  const shells = { note: '', left: false }
  const r = await stopThenWake(run, claude, session, text, o, shells)
  return shells.note ? { ...r, detail: [shells.note, r.detail].filter(Boolean).join('; '), ...(shells.left ? { shellsLeft: true } : {}) } : r
}
const PS_TREE = ['/bin/ps', '-axo', 'pid=,ppid=,pgid=,command=']

// A session's background shells: its child processes that lead their own process group and run Claude Code's Bash
// wrapper (`<shell> -c source <config>/shell-snapshots/snapshot-…`, measured 2026-11-08), from
// `ps -axo pid=,ppid=,pgid=,command=`. A helper such as caffeinate stays in the session's group; any other child (an
// MCP server, say) is never ended here.
type Shell = { pid: number; command: string }
const psRows = (stdout: string) => stdout.split('\n').flatMap(line => {
  const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s(.*)$/.exec(line)
  return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), command: m[4]! }] : []
})
export const shellsIn = (stdout: string, pid: number): Shell[] =>
  psRows(stdout).filter(x => x.ppid === pid && x.pgid === x.pid && x.pid > 1 && / -c source \S*\/shell-snapshots\/snapshot-/.test(x.command)).map(({ pid, command }) => ({ pid, command }))

async function stopThenWake(run: Run, claude: string, session: string, text: string, o: WakeOptions, shellsEnded: { note: string; left: boolean }): Promise<{ outcome: WakeOutcome; detail: string }> {
  const { tries = 40, pause } = o
  // After the stop: the group of each shell listed before it is ended (TERM, one group at a time, so one that ended
  // meanwhile fails alone) while it still runs: its leader under pid 1 with the same command (not a pid reused since),
  // or, the leader gone, members left in its group (a live group's id is never given to a new process).
  const endShells = async (shells: Shell[]) => {
    if (!shells.length) return ''
    const now = await run(PS_TREE, 5_000)
    if (now?.exitCode !== 0) return ((shellsEnded.left = true), `background shells not checked after the stop: ${shells.map(x => x.pid).join(' ')}`)
    const rows = psRows(now.stdout)
    const left = shells.filter(x => rows.some(r => r.pid === x.pid)
      ? rows.some(r => r.pid === x.pid && r.ppid === 1 && r.pgid === x.pid && r.command === x.command)
      : rows.some(r => r.pgid === x.pid))
    if (!left.length) return `background shells ended with the stop: ${shells.length}`
    const kills = await Promise.all(left.map(x => run(['/bin/kill', '-TERM', '--', `-${x.pid}`], 5_000)))
    // A kill that failed for a group that is gone since is no shell left: read once more.
    const after = kills.every(k => k?.exitCode === 0) ? undefined : await run(PS_TREE, 5_000)
    const stuck = !after ? [] : after.exitCode !== 0 ? left.filter((_, i) => kills[i]?.exitCode !== 0) : left.filter((x, i) => kills[i]?.exitCode !== 0 && psRows(after.stdout).some(r => r.pgid === x.pid))
    if (!stuck.length) return `background shells ended after the stop: ${left.map(x => x.pid).join(' ')}`
    shellsEnded.left = true
    return `background shells left running (kill failed): ${stuck.map(x => x.pid).join(' ')}`
  }
  const list = async (): Promise<Listed[] | undefined> => {
    const r = await run([claude, 'agents', '--json'], 15_000)
    try {
      const l = r?.exitCode === 0 ? (JSON.parse(r.stdout) as unknown) : undefined
      return Array.isArray(l) ? (l as Listed[]).filter(x => x && typeof x === 'object') : undefined
    } catch {
      return undefined
    }
  }
  const failed = { outcome: 'unreached' as const, detail: 'claude agents --json failed' }
  const of = (l: Listed[]) => l.find(x => x.sessionId === session)
  // Listed with a process: an ended entry stays listed, yet nothing runs it (for the waits and the wake's check alike).
  const up = (l: Listed[]) => { const x = of(l); return Boolean(x && !ended(x)) }
  // Gone: not listed, and the pid it was listed with (when known) runs no more; `ps -p` exits 1 for a pid that does
  // not run, and a ps that does not answer counts as still running. Once off the listing, only ps is read.
  let pid: number | undefined
  const gone = async () => {
    let off = false
    for (let i = 0; i < tries; i++) {
      if (i >= 3) await pause?.(250)
      if (!off) {
        const l = await list()
        if (!l) continue
        last = l
        if (up(l)) continue
        off = true
      }
      if (pid === undefined) return true
      const ps = await run(['/bin/ps', '-p', String(pid), '-o', 'pid='], 3_000)
      if (ps && !(ps.exitCode === 0 && ps.stdout.trim())) return true
    }
    return false
  }
  let last = await list()
  if (!last) return failed
  // One wake: the text alone, then a copy looked for by its words, else among the sessions new since it.
  let since = 0
  const wake = async (): Promise<{ outcome: WakeOutcome; detail: string; clean?: boolean }> => {
    const before = new Set(last!.map(x => x.sessionId))
    since = (await o.now?.()) ?? Date.now()
    const r = await run([claude, '--resume', session, '--bg', wakeText(text)], 30_000)
    const out = `${r?.stdout ?? ''}\n${r?.stderr ?? ''}`
    const copy = /started a copy as ([0-9a-f]{8,})/.exec(out)?.[1]
    if (copy) {
      // Its entry first (its folder and session, for its transcript), then the stop. A copy whose transcript holds
      // the answer has started on it, so the wake is not retried.
      const entry = (await list())?.find(x => x.id === copy)
      const stopped = (await run([claude, 'stop', copy], 15_000))?.exitCode === 0
      const started = Boolean(entry && (await o.copied?.(entry, since).catch(() => false)))
      return { outcome: 'forked', detail: `${copy}${stopped ? '' : ' (claude stop failed)'}${started ? ' (the answer in its transcript)' : ''}`, clean: stopped && !started }
    }
    if (r?.exitCode === 0 && out.includes(`woke session ${session.slice(0, 8)}`)) return { outcome: 'sent', detail: '' }
    // Not the words looked for, or no answer in time. A copy runs in the caller's folder under a new name (spike 1d), so
    // every background session new since the wake is a suspect, whatever its folder or name. One whose transcript holds
    // the answer is a copy and is stopped; any other (the owner may have started one just then) is left running and
    // named. Either way not retried: a retry would send the answer twice. Read up to three times, a second apart, until
    // the session or a suspect shows: one not listed yet would read as unreached, and that is retried.
    const isSuspect = (x: Listed) => x.kind === 'background' && x.sessionId !== session && !before.has(x.sessionId) && !o.others?.has(x.sessionId ?? '') && !(Number(x.startedAt) < since)
    let after: Listed[] | undefined
    for (let i = 0; i < 3 && !(after && (up(after) || after.some(isSuspect))); i++) {
      if (i) await pause?.(1_000)
      after = (await list()) ?? after
    }
    // A copy may not have written the answer yet: its transcript is read up to three times too.
    const copies: Listed[] = []
    let left = (after ?? []).filter(isSuspect)
    for (let i = 0; i < 3 && left.length; i++) {
      if (i) await pause?.(1_000)
      const held = await Promise.all(left.map(x => o.copied?.(x, since).catch(() => false)))
      copies.push(...left.filter((_, j) => held[j]))
      left = left.filter((_, j) => !held[j])
    }
    const stops = await Promise.all(copies.map(c => run([claude, 'stop', c.id || (c.sessionId ?? '').slice(0, 8)], 15_000)))
    const running = left.length ? `left running: ${left.map(x => `${x.id ?? x.sessionId}${x.name ? ` (${x.name})` : ''}`).join(', ')}` : ''
    if (copies.length) return { outcome: 'forked', detail: [copies.map((c, i) => `${c.id ?? c.sessionId}${stops[i]?.exitCode === 0 ? '' : ' (claude stop failed)'}`).join(' '), running].filter(Boolean).join('; ') }
    // Listed again: it woke, or something else (the owner) resumed it. Sent only when its transcript shows the text.
    const listed = Boolean(after && up(after))
    if (listed && (await o.landed?.(since).catch(() => false))) return { outcome: 'sent', detail: `listed after the wake, the answer in its transcript${running && `; ${running}`}` }
    if (running) return { outcome: 'forked', detail: `suspected copy not stopped (the answer not in its transcript); ${running}` }
    if (listed) return { outcome: 'unconfirmed', detail: 'listed after the wake, the answer not in its transcript' }
    return { outcome: 'unreached', detail: out.trim().split('\n').find(Boolean)?.slice(0, 200) ?? 'claude --resume failed' }
  }
  // Held, unless the owner pressed to stop a session that only runs background shells (and it still reads so now).
  const held = async (x: Listed) => holds(x) && !(o.status && mayBeShell(x) && shellOnly(x, await o.status(x.pid).catch(() => undefined)))
  const a = of(last)
  // Pressed for its background shells: those are what holds it, and `claude stop` leaves each one running, moved to pid 1
  // (measured 2026-11-08), so they are listed here, before the second listing's fresh read, and ended after the stop.
  let shells: Shell[] | undefined
  let pressed = false
  if (a) {
    if (await held(a)) return heldAs(a)
    if (holds(a) && mayBeShell(a)) {
      pressed = true
      const ps = await run(PS_TREE, 5_000)
      shells = ps?.exitCode === 0 ? shellsIn(ps.stdout, a.pid) : undefined
    }
    // Read again right before the stop: a press or a job may have made it busy since, or the owner opened it.
    last = await list()
    if (!last) return failed
    const b = of(last)
    if (b && (await held(b))) return heldAs(b)
    if (b && b.pid !== a.pid && !ended(b)) return { outcome: 'busy', detail: 'another process since the first listing' }
    pid = a.pid
    // Gone between the two listings (its turn ended, or something stopped it), or ended between them (its process ended
    // on a question): its process may still be ending. One ended at both has no pid to wait for.
    if ((!b || (ended(b) && !ended(a))) && !(await gone())) return { outcome: 'unreached', detail: 'running after it left the listing' }
    if (b && !ended(b)) {
      const stop = await run([claude, 'stop', b.id || session.slice(0, 8)], 15_000)
      if (stop?.exitCode !== 0) return { outcome: 'unreached', detail: `claude stop failed${stop?.stderr ? `: ${stop.stderr.trim().split('\n')[0]}` : ''}` }
      if (!(await gone())) {
        // Its shells, not ended: they may run on once its process ends.
        if (pressed) (shellsEnded.note = 'background shells not ended: the session still ran after the stop', (shellsEnded.left = true))
        return { outcome: 'unreached', detail: 'still listed or running after claude stop' }
      }
      if (shells) shellsEnded.note = await endShells(shells)
      else if (pressed) (shellsEnded.note = 'background shells not listed before the stop (ps failed)', (shellsEnded.left = true))
    }
  }
  const first = await wake()
  if (first.outcome !== 'forked' || !first.clean) return { outcome: first.outcome, detail: first.detail }
  // Claude Code named the copy, it was stopped at once and its transcript holds no answer (the 2026-11-06 copy left
  // none), so the answer reached no one: once more, by itself. A copy found by its transcript already holds the
  // answer and may have acted on it, so that one is never retried. First 5 s (the fork measured settled 2.3 s after
  // the listing dropped it; with no pid to watch it is the only wait), then the same wait as after the stop. A retry
  // that fails is not tried again later (the pane retries unreached): it reads as forked.
  await pause?.(5_000)
  if (!(await gone())) return { outcome: 'forked', detail: `copy ${first.detail}; not retried: still listed or running` }
  if (await o.landed?.(since).catch(() => false)) return { outcome: 'sent', detail: `copy ${first.detail}; the answer in its transcript, not retried` }
  const second = await wake()
  if (second.outcome === 'sent') return { outcome: 'sent', detail: `retried once after copy ${first.detail}${second.detail && `; ${second.detail}`}` }
  return { outcome: second.outcome === 'unreached' ? 'forked' : second.outcome, detail: `copy ${first.detail}; retried once: ${second.outcome}${second.detail && ` ${second.detail}`}` }
}
