// An answer to a background worker (claude --bg, card D1-A). Measured in docs/spikes/worker-event-stream.md:
// the one path that reaches a background session as the owner's own message, not a peer's, is
// `claude --resume <sessionId> --bg "<text>"` on a session that is stopped (1e). On one that runs it starts a
// copy (1d), and so does any flag passed with it (1f), so: `claude stop <job>`, then `claude agents --json`
// until the session is no longer listed (stop returns before the process is gone, 1l), then the wake with the
// text alone. Only an idle background session is stopped: busy is a turn, or a background job that outlives its
// turn (status busy, state done; measured 2026-11-06), which a stop would kill; waiting is a dialog; and the same
// session listed as anything but background is the owner's own terminal (`claude --resume <id>`), whose draft a
// stop would lose. The caller holds the answer meanwhile. No imports: the pane runs in the engine, which loads no
// node modules.

export type Listed = { pid?: number; sessionId?: string; id?: string; kind?: string; name?: string; cwd?: string; status?: string; state?: string; waitingFor?: string }
// sent: woken with the text. busy: not idle, nothing done. open: the session is open in a terminal (not background),
// nothing done. unreached: not sent (a listing, the stop or the wake failed); safe to try again. forked: Claude Code
// started a copy instead (stopped again here); not retried. unconfirmed: the session is up again but its transcript
// does not show the answer (the owner may have resumed it); not retried, since it may have gone.
export type WakeOutcome = 'sent' | 'busy' | 'open' | 'unreached' | 'forked' | 'unconfirmed'
export type Run = (argv: string[], timeoutMs: number) => Promise<{ exitCode: number; stdout: string; stderr: string } | undefined>
export type WakeOptions = {
  tries?: number
  // waits between the listings after the first three (the session usually leaves at the first, measured)
  pause?: (ms: number) => Promise<void>
  // the worker's name and worktree: a background session of either that shows up with the wake is a copy
  name?: string
  cwd?: string
  now?: () => Promise<number>
  // whether the session's transcript holds the text as a user message stamped since `since`
  landed?: (since: number) => Promise<boolean>
}

// A session's state for the pane: `status` first. A background session's `state` reads done from its turn's end
// even while a background job keeps it busy; an interactive one has only `status`.
export const stateOf = (a: Listed | undefined) => a?.status ?? a?.state ?? 'unknown'

// claude's argv takes a leading - as a flag: such an answer gets a space in front.
export const wakeText = (text: string) => (/^\s*-/.test(text) ? ` ${text.trim()}` : text.trim())

// Held, not woken: not a background session (the owner opened it in a terminal), busy, or waiting on a permission
// prompt (the broker's card in the pane answers it, and a stop would drop it). Waiting for input is woken: the
// worker waits for this very answer (a stop interrupts that call, 1k).
export const holds = (a: Listed) => {
  const state = stateOf(a)
  return a.kind !== 'background' || (state !== 'idle' && !(state === 'waiting' && a.waitingFor === 'input needed'))
}
const heldAs = (a: Listed) => (a.kind !== 'background'
  ? { outcome: 'open' as const, detail: `listed as ${a.kind ?? 'no kind'}` }
  : { outcome: 'busy' as const, detail: stateOf(a) })

export async function stopAndWake(run: Run, claude: string, session: string, text: string, o: WakeOptions = {}): Promise<{ outcome: WakeOutcome; detail: string }> {
  const { tries = 40, pause } = o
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
  let last = await list()
  if (!last) return failed
  const a = of(last)
  if (a) {
    if (holds(a)) return heldAs(a)
    // Read again right before the stop: a press or a job may have made it busy since, or the owner opened it.
    last = await list()
    if (!last) return failed
    const b = of(last)
    if (b && holds(b)) return heldAs(b)
    if (b && b.pid !== a.pid) return { outcome: 'busy', detail: 'another process since the first listing' }
    if (b) {
      const stop = await run([claude, 'stop', b.id || session.slice(0, 8)], 15_000)
      if (stop?.exitCode !== 0) return { outcome: 'unreached', detail: `claude stop failed${stop?.stderr ? `: ${stop.stderr.trim().split('\n')[0]}` : ''}` }
      let gone = false
      for (let i = 0; i < tries && !gone; i++) {
        if (i >= 3) await pause?.(250)
        const l = await list()
        if (l) last = l
        gone = Boolean(l && !of(l))
      }
      if (!gone) return { outcome: 'unreached', detail: 'still listed after claude stop' }
    }
  }
  const before = new Set(last.map(x => x.sessionId))
  const since = (await o.now?.()) ?? Date.now()
  const r = await run([claude, '--resume', session, '--bg', wakeText(text)], 30_000)
  const out = `${r?.stdout ?? ''}\n${r?.stderr ?? ''}`
  const copy = /started a copy as ([0-9a-f]{8,})/.exec(out)?.[1]
  if (copy) {
    await run([claude, 'stop', copy], 15_000)
    return { outcome: 'forked', detail: copy }
  }
  if (r?.exitCode === 0 && out.includes(`woke session ${session.slice(0, 8)}`)) return { outcome: 'sent', detail: '' }
  // Not the words looked for, or no answer in time. A background session of this worker new since the wake is a copy
  // however it was worded: stopped, and not retried (a retry would send the answer twice).
  const after = await list()
  const copies = (after ?? []).filter(x => x.kind === 'background' && x.sessionId !== session && !before.has(x.sessionId) && ((o.name && x.name === o.name) || (o.cwd && x.cwd === o.cwd)))
  if (copies.length) {
    for (const c of copies) await run([claude, 'stop', c.id || (c.sessionId ?? '').slice(0, 8)], 15_000)
    return { outcome: 'forked', detail: copies.map(c => c.id ?? c.sessionId).join(' ') }
  }
  // Listed again: it woke, or something else (the owner) resumed it. Sent only when its transcript shows the text.
  if (after && of(after)) {
    return (await o.landed?.(since).catch(() => false))
      ? { outcome: 'sent', detail: 'listed after the wake, the answer in its transcript' }
      : { outcome: 'unconfirmed', detail: 'listed after the wake, the answer not in its transcript' }
  }
  return { outcome: 'unreached', detail: out.trim().split('\n').find(Boolean)?.slice(0, 200) ?? 'claude --resume failed' }
}
