import { expect, test } from 'claude-code/testing'

import { ended, holds, shellOnly, stateOf, stopAndWake } from '../../mods/lib/wake'
import realAgents from '../fixtures/real/claude-agents'
import realShell from '../fixtures/real/session-shell'

// A live background worker blocked on a question to the owner (tests/fixtures/real/claude-agents.ts): a pid, status idle.
const LIVE = realAgents.find(a => a.kind === 'background' && a.state === 'blocked')!
// The same worker once its process has ended (Claude Code 2.1.319, seen 2026-11-06; a live listing's pid-less entries
// carry the same keys less pid and status): no pid, no status, state blocked.
const { pid: _pid, status: _status, ...ENDED } = LIVE

const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' })
const WOKE = `note: woke session ${ENDED.id} with its saved options (--name).\n`
// Each `claude agents --json` gives the next listing (the last one repeats); each wake the next of `wakes`.
// Each `ps -axo` gives the next of `trees`; `kill` exits as `killExit`.
const replay = (listings: object[][], wakes: { exitCode: number; stdout: string; stderr: string }[] = [ok(WOKE)], trees: string[] = [], killExit = 0) => {
  const calls: string[] = []
  let i = 0
  let w = 0
  let t = 0
  const run = async (argv: string[]) => {
    const tree = argv[0] === '/usr/bin/env' && argv.includes('pid=,ppid=,pgid=,time=,lstart=,command=')
    calls.push(argv[0] === '/bin/kill' ? `kill ${argv[1]} ${argv[3]}` : tree ? 'ps tree' : argv[0] === '/bin/ps' ? `ps ${argv[2]}` : argv.slice(1).join(' '))
    if (argv[0] === '/bin/kill') return { exitCode: killExit, stdout: '', stderr: '' }
    if (tree) return t < trees.length ? ok(trees[t++]) : { exitCode: 1, stdout: '', stderr: '' }
    if (argv[0] === '/bin/ps') return { exitCode: 1, stdout: '', stderr: '' }
    if (argv[1] === 'agents') return ok(JSON.stringify(listings[Math.min(i++, listings.length - 1)]))
    if (argv[1] === 'stop') return ok()
    return wakes[Math.min(w++, wakes.length - 1)]!
  }
  return { run, calls }
}

test('a background session whose process has ended on a question is woken with no stop, and reads blocked, the pane’s รอคุณ', async () => {
  expect(ended(ENDED)).toBe(true)
  expect(holds(ENDED)).toBe(false)
  const { run, calls } = replay([[ENDED]])
  expect(await stopAndWake(run, 'c', ENDED.sessionId, 'ถ่ายใหม่')).toEqual({ outcome: 'sent', detail: '' })
  // Two listings (the second right before the wake), then the wake itself: no stop, no ps.
  expect(calls).toEqual(['agents --json', 'agents --json', `--resume ${ENDED.sessionId} --bg ถ่ายใหม่`])
  // The pane reads its state as blocked, which it draws under รอคุณ (tests/mods/master-pane.test.tsx, 'views: b board').
  expect(stateOf(ENDED)).toBe('blocked')
})

test('a blocked session that still runs is stopped first; one with a pid and no status is held; one resumed since is held', async () => {
  // Still running (pid, status idle): the usual stop, the wait for its pid, then the wake.
  const live = replay([[LIVE], [LIVE], []])
  expect((await stopAndWake(live.run, 'c', LIVE.sessionId, 'x')).outcome).toBe('sent')
  expect(live.calls.slice(0, 3)).toEqual(['agents --json', 'agents --json', `stop ${LIVE.id}`])
  expect(live.calls).toContain(`ps ${LIVE.pid}`)
  // A pid with no status: something runs it, so nothing is stopped or woken.
  const { status: _, ...pidOnly } = LIVE
  expect(ended(pidOnly)).toBe(false)
  const held = replay([[pidOnly]])
  expect(await stopAndWake(held.run, 'c', LIVE.sessionId, 'x')).toEqual({ outcome: 'busy', detail: 'blocked' })
  expect(held.calls).toEqual(['agents --json'])
  // Ended at the first listing, running again (a new pid) at the second: someone resumed it, so it is left alone.
  const resumed = replay([[ENDED], [{ ...LIVE, status: 'busy', state: 'working' }]])
  expect((await stopAndWake(resumed.run, 'c', ENDED.sessionId, 'x')).outcome).toBe('busy')
  expect(resumed.calls).toEqual(['agents --json', 'agents --json'])
  // Not background (the owner's own terminal): never ended, whatever its state.
  expect(ended({ ...ENDED, kind: 'interactive' })).toBe(false)
})

test('an ended session still listed is no proof of a wake, and no bar to the retry after a fork', async () => {
  // The wake fails: the old blocked entry still listed reads as not woken (unreached, retried by the pane), not as a
  // session that came back without the answer.
  const failed = replay([[ENDED]], [{ exitCode: 1, stdout: '', stderr: 'error: no such session\n' }])
  expect(await stopAndWake(failed.run, 'c', ENDED.sessionId, 'x', { landed: async () => false })).toEqual({ outcome: 'unreached', detail: 'error: no such session' })
  // The wake forks a copy, stopped at once: the retry runs, since the ended entry runs nothing.
  const COPY = `note: session ${ENDED.id} is already running in the background, so this started a copy as 7af02a54.\n`
  const forked = replay([[ENDED]], [ok(COPY), ok(WOKE)])
  expect(await stopAndWake(forked.run, 'c', ENDED.sessionId, 'x', { landed: async () => false })).toEqual({ outcome: 'sent', detail: 'retried once after copy 7af02a54' })
  expect(forked.calls.filter(c => c.startsWith('--resume') || c.startsWith('stop'))).toEqual([`--resume ${ENDED.sessionId} --bg x`, 'stop 7af02a54', `--resume ${ENDED.sessionId} --bg x`])
  // Idle at the first listing, ended at the second: no stop, the wait for its old pid, then the wake.
  const ending = replay([[LIVE], [ENDED]])
  expect(await stopAndWake(ending.run, 'c', ENDED.sessionId, 'x')).toEqual({ outcome: 'sent', detail: '' })
  expect(ending.calls).toEqual(['agents --json', 'agents --json', 'agents --json', `ps ${LIVE.pid}`, `--resume ${ENDED.sessionId} --bg x`])
  // A listing that sends null for the missing fields is the same entry.
  expect(ended({ ...ENDED, pid: null, status: null } as never)).toBe(true)
})

// Incident 2026-11-11: the master's SendMessage reached nothing for a worker listed state done with no pid, as for
// blocked: nothing runs it, so it is woken with no stop. Any other state with no pid, or done with a pid, is not.
test('a background session listed done with no pid and no status has ended too, and is woken with no stop', async () => {
  const DONE = { ...ENDED, state: 'done' }
  expect(ended(DONE)).toBe(true)
  const { run, calls } = replay([[DONE]])
  expect(await stopAndWake(run, 'c', DONE.sessionId, 'x')).toEqual({ outcome: 'sent', detail: '' })
  expect(calls).toEqual(['agents --json', 'agents --json', `--resume ${DONE.sessionId} --bg x`])
  expect(ended({ ...DONE, pid: 4242 })).toBe(false)
  expect(ended({ ...DONE, status: 'busy' })).toBe(false)
  expect(ended({ ...ENDED, state: 'working' })).toBe(false)
})

// Incident 2026-11-08: a worker's turn ended while a background wait loop ran; the listing said busy (state blocked) and
// only its session file said 'shell' (tests/fixtures/real/session-shell.ts). Held as busy, unless the owner presses.
const SHELL = realShell.agents
const MID = { ...SHELL, ...realShell.midTurn.agents }
// wake.mjs PS_TREE around the session (`ps -axo pid=,ppid=,pgid=,time=,lstart=,command=` in UTC, the shape measured on
// the probe, 2026-11-08 and 2026-11-29): each Bash task leads its own group under the session; caffeinate shares the
// session's group. After the stop the shells sit under pid 1.
const AT = 'Sun Nov 29 10:00:00 2026'
const ps = (pid: number | string, ppid: number | string, pgid: number | string, command: string, start = AT) => `${String(pid).padStart(5)} ${String(ppid).padStart(5)} ${String(pgid).padStart(5)}   0:00.02 ${start} ${command}`
const SH = '/bin/zsh -c source /Users/owner/.claude/shell-snapshots/snapshot-zsh-1.sh && eval \'alpha 400\''
// An MCP server in its own group is a child too, and is never ended.
const MCP = 'node /Users/owner/mcp/server.js'
const TREE = [ps(SHELL.pid, 10018, SHELL.pid, 'claude bg-spare --bg-spare /tmp/x.sock'), ps(20001, SHELL.pid, 20001, SH), ps(20002, 20001, 20001, 'sleep 400'), ps(20003, SHELL.pid, 20003, SH), ps(20005, SHELL.pid, SHELL.pid, 'caffeinate -i -t 300'), ps(20007, SHELL.pid, 20007, MCP)].join('\n')
const ORPHANED = [ps(20001, 1, 20001, SH), ps(20002, 20001, 20001, 'sleep 400'), ps(20003, 1, 20003, SH), ps(20005, 1, 20005, 'caffeinate -i -t 300'), ps(20007, 1, 20007, MCP)].join('\n')

test('a session whose turn has ended with only a background shell is shellOnly from its session file; mid-turn is not', () => {
  expect(stateOf(SHELL)).toBe('busy')
  expect(holds(SHELL)).toBe(true)
  expect(shellOnly(SHELL, realShell.session.status)).toBe(true)
  expect(shellOnly(MID, realShell.midTurn.session.status)).toBe(false)
  // The file alone is not enough: the listing must say busy, background, with a pid.
  expect(shellOnly({ ...SHELL, status: 'idle' }, 'shell')).toBe(false)
  expect(shellOnly({ ...SHELL, kind: 'interactive' }, 'shell')).toBe(false)
  const { pid: _p, ...noPid } = SHELL
  expect(shellOnly(noPid, 'shell')).toBe(false)
  expect(shellOnly({ ...SHELL, pid: 1 }, 'shell')).toBe(false) // never launchd's children
  expect(shellOnly(SHELL, undefined)).toBe(false)
})

test('stopAndWake: a shell-only session is held without the press; with it, stopped and woken; mid-turn never stopped', async () => {
  // No press: held as busy, nothing stopped (wake.ts keeps a job that outlives its turn).
  const plain = replay([[SHELL]])
  expect(await stopAndWake(plain.run, 'c', SHELL.sessionId, 'ไม่ push')).toEqual({ outcome: 'busy', detail: 'busy' })
  expect(plain.calls).toEqual(['agents --json'])
  // The press: its session file still reads shell at both listings, so the usual stop, the wait, then the wake.
  const asked: number[] = []
  const status = async (pid: number) => (asked.push(pid), 'shell')
  // `claude stop` leaves each background shell running under pid 1 (measured 2026-11-08), so the press ends them after it.
  const pressed = replay([[SHELL], [SHELL], []], [ok(`note: woke session ${SHELL.id} with its saved options (--model).\n`)], [TREE, ORPHANED, ''])
  expect(await stopAndWake(pressed.run, 'c', SHELL.sessionId, 'ไม่ push', { status })).toEqual({ outcome: 'sent', detail: 'background shells ended after the stop: 20001 20003' })
  // #697: a job 20001 started in a group of its own (job control, `timeout`) is never signalled; outliving the shell's
  // group, it is named, and the pane is told a shell may still run.
  const JOB = ps(20004, 20001, 20004, 'sleep 311')
  const jobs = replay([[SHELL], [SHELL], []], [ok(`note: woke session ${SHELL.id} with its saved options (--model).\n`)], [`${TREE}\n${JOB}`, `${ORPHANED}\n${JOB}`, ps(20004, 1, 20004, 'sleep 311')])
  expect(await stopAndWake(jobs.run, 'c', SHELL.sessionId, 'x', { status: async () => 'shell' })).toEqual({ outcome: 'sent', detail: 'background shells ended after the stop: 20003; jobs of background shells may still run (in groups of their own, not signalled): 20001', shellsLeft: true })
  expect(jobs.calls.filter(c => c.startsWith('kill')).some(c => c.includes('20004'))).toBe(false)
  // Listed before the second listing's fresh read, so no ps sits between that read and the stop.
  expect(pressed.calls.slice(0, 4)).toEqual(['agents --json', 'ps tree', 'agents --json', `stop ${SHELL.id}`])
  // Its groups, after the stop and before the wake; never caffeinate (the session's own group) or the pid reused since.
  // SIGTERM to each group, then a read after the grace finds them gone: no SIGKILL.
  expect(pressed.calls.slice(-5)).toEqual(['ps tree', 'kill -TERM -20001', 'kill -TERM -20003', 'ps tree', `--resume ${SHELL.sessionId} --bg ไม่ push`])
  expect(asked).toEqual([SHELL.pid, SHELL.pid])
  // Pressed, but a turn began before the stop (its file reads busy at the second listing): held, never stopped.
  let reads = 0
  const began = replay([[SHELL], [MID]])
  expect(await stopAndWake(began.run, 'c', SHELL.sessionId, 'x', { status: async () => (reads++ === 0 ? 'shell' : 'busy') })).toEqual({ outcome: 'busy', detail: 'busy' })
  expect(began.calls).toEqual(['agents --json', 'ps tree', 'agents --json'])
  // Pressed on a session whose file says mid-turn: held. A dialog is held whatever the file says.
  const mid = replay([[MID]])
  expect((await stopAndWake(mid.run, 'c', SHELL.sessionId, 'x', { status: async () => 'busy' })).outcome).toBe('busy')
  const dialog = replay([[{ ...SHELL, status: 'waiting', waitingFor: 'permission prompt' }]])
  expect((await stopAndWake(dialog.run, 'c', SHELL.sessionId, 'x', { status: async () => 'shell' })).outcome).toBe('busy')
  expect([...mid.calls, ...dialog.calls].some(c => c.startsWith('stop'))).toBe(false)
})

test('the press ends only the shells it listed before the stop, and says when one may still run', async () => {
  const status = async () => 'shell'
  const woke = [ok(`note: woke session ${SHELL.id} with its saved options (--model).\n`)]
  // Ended with the stop after all: nothing killed.
  const gone = replay([[SHELL], [SHELL], []], woke, [TREE, ''])
  expect((await stopAndWake(gone.run, 'c', SHELL.sessionId, 'x', { status })).detail).toBe('background shells ended with the stop: 2')
  expect(gone.calls.some(c => c.startsWith('kill'))).toBe(false)
  // A pid reused since by another command, by the same command started at another time, or still under a live parent:
  // left alone (#697: a pid whose pid, start time and command are not the ones listed is never signalled).
  const reused = replay([[SHELL], [SHELL], []], woke, [TREE, [ps(20001, 1, 20001, '/usr/bin/other'), ps(20003, 777, 20003, SH)].join('\n')])
  expect((await stopAndWake(reused.run, 'c', SHELL.sessionId, 'x', { status })).detail).toBe('background shells ended with the stop: 2')
  expect(reused.calls.some(c => c.startsWith('kill'))).toBe(false)
  const restarted = replay([[SHELL], [SHELL], []], woke, [TREE, [ps(20001, 1, 20001, SH, 'Sun Nov 29 11:00:00 2026'), ps(20003, 1, 20003, SH, 'Sat Nov 28 10:00:00 2026')].join('\n')])
  expect((await stopAndWake(restarted.run, 'c', SHELL.sessionId, 'x', { status })).detail).toBe('background shells ended with the stop: 2')
  expect(restarted.calls.some(c => c.startsWith('kill'))).toBe(false)
  // A leader gone with its group's members still running (a child that ignored the hang-up): the group is ended.
  const leaderless = replay([[SHELL], [SHELL], []], woke, [TREE, [ps(20002, 1, 20001, 'sleep 400'), ps(20003, 1, 20003, '/usr/bin/other')].join('\n'), ''])
  expect((await stopAndWake(leaderless.run, 'c', SHELL.sessionId, 'x', { status })).detail).toBe('background shells ended after the stop: 20001')
  expect(leaderless.calls.filter(c => c.startsWith('kill'))).toEqual(['kill -TERM -20001'])
  // #697: a group that ignores SIGTERM gets SIGKILL after a 5 s grace, and only the groups still the ones listed.
  const waits: number[] = []
  // The grace reads again each 250 ms: still there at each of its 20 reads, then gone at the read after SIGKILL.
  const deaf = replay([[SHELL], [SHELL], []], woke, [TREE, ORPHANED, ...Array<string>(20).fill(ORPHANED), ''])
  expect(await stopAndWake(deaf.run, 'c', SHELL.sessionId, 'x', { status, pause: async (ms: number) => void waits.push(ms) })).toEqual({ outcome: 'sent', detail: 'background shells ended after the stop: 20001 20003 (SIGKILL after 5 s: 20001 20003)' })
  expect(deaf.calls.filter(c => c.startsWith('kill')).join(' ')).toBe('kill -TERM -20001 kill -TERM -20003 kill -KILL -20001 kill -KILL -20003')
  expect(deaf.calls.filter(c => c === 'ps tree').length).toBe(1 + 1 + 20 + 1)
  expect(waits.filter(ms => ms === 250).reduce((a, b) => a + b, 0)).toBe(5_000)
  // Gone at the grace's first read: no SIGKILL, and no wait beyond that read.
  const quick: number[] = []
  const termed = replay([[SHELL], [SHELL], []], woke, [TREE, ORPHANED, ''])
  expect((await stopAndWake(termed.run, 'c', SHELL.sessionId, 'x', { status, pause: async (ms: number) => void quick.push(ms) })).detail).toBe('background shells ended after the stop: 20001 20003')
  expect(quick.filter(ms => ms === 250)).toEqual([250])
  const half = replay([[SHELL], [SHELL], []], woke, [TREE, ORPHANED, [ps(20003, 1, 20003, SH, 'Sun Nov 29 12:00:00 2026')].join('\n'), ''])
  expect((await stopAndWake(half.run, 'c', SHELL.sessionId, 'x', { status })).detail).toBe('background shells ended after the stop: 20001 20003')
  expect(half.calls.filter(c => c.startsWith('kill -KILL'))).toEqual([])
  // A group that holds a claude process (the daemon, its supervisor, a session) or the worker session itself: never
  // signalled, and said so.
  const daemon = [ps(20001, 1, 20001, SH), ps(20009, 20001, 20001, '/Users/owner/.local/bin/claude daemon run'), ps(20003, 1, 20003, SH), ps(SHELL.pid, 1, 20003, 'node /made/up/session')].join('\n')
  const guarded = replay([[SHELL], [SHELL], []], woke, [TREE, daemon])
  expect(await stopAndWake(guarded.run, 'c', SHELL.sessionId, 'x', { status })).toEqual({ outcome: 'sent', detail: 'background shells not signalled (a claude process or the session in its group): 20001 20003', shellsLeft: true })
  expect(guarded.calls.some(c => c.startsWith('kill'))).toBe(false)
  // A kill that fails for a group gone since is no shell left (read again).
  const raced = replay([[SHELL], [SHELL], []], woke, [TREE, ORPHANED, ''], 1)
  expect(await stopAndWake(raced.run, 'c', SHELL.sessionId, 'x', { status })).toEqual({ outcome: 'sent', detail: 'background shells ended after the stop: 20001 20003' })
  // Still running after the stop: not woken, and its shells, never ended, are reported.
  const stuck = replay([[SHELL], [SHELL]], woke, [TREE])
  expect(await stopAndWake(stuck.run, 'c', SHELL.sessionId, 'x', { status, tries: 2 })).toEqual({ outcome: 'unreached', detail: 'background shells not ended: the session still ran after the stop; still listed or running after claude stop', shellsLeft: true })
  // The kill fails, or ps cannot list them: still sent, and the detail says so (the pane toasts it).
  const failed = replay([[SHELL], [SHELL], []], woke, [TREE, ORPHANED, ORPHANED, ORPHANED], 1)
  expect(await stopAndWake(failed.run, 'c', SHELL.sessionId, 'x', { status })).toEqual({ outcome: 'sent', detail: 'background shells may still run (a kill failed, or ps could not tell after SIGTERM): 20001 20003', shellsLeft: true })
  const blind = replay([[SHELL], [SHELL], []], woke, [])
  expect(await stopAndWake(blind.run, 'c', SHELL.sessionId, 'x', { status })).toEqual({ outcome: 'sent', detail: 'background shells not listed before the stop (ps failed)', shellsLeft: true })
  // An idle session, no press: ps is never read.
  const idle = replay([[{ ...SHELL, status: 'idle' }], [{ ...SHELL, status: 'idle' }], []], woke, [TREE])
  expect((await stopAndWake(idle.run, 'c', SHELL.sessionId, 'x', { status })).detail).toBe('')
  expect(idle.calls).not.toContain('ps tree')
})

// #423: the listing says the session has ended (no pid) while its process still runs: a wake then starts a copy. The
// process is found by its session file (pidOf) and waited for; one that runs on is the session running: busy, no wake.
test('an ended listing whose session process still runs is waited for, and held as busy while it runs, never woken', async () => {
  const calls: string[] = []
  let alive = 1_000
  const run = async (argv: string[]) => {
    calls.push(argv[0] === '/bin/ps' ? `ps ${argv[2]}` : argv.slice(1, 3).join(' '))
    if (argv[0] === '/bin/ps') return alive-- > 0 ? ok('777\n') : { exitCode: 1, stdout: '', stderr: '' }
    if (argv[1] === 'agents') return ok(JSON.stringify([ENDED]))
    return ok(`note: session ${ENDED.id} is already running in the background, so this started a copy as 7af02a54.\n`)
  }
  const pidOf = async (s: string) => (s === ENDED.sessionId ? 777 : undefined)
  expect(await stopAndWake(run, 'c', ENDED.sessionId, 'x', { tries: 5, pidOf })).toEqual({ outcome: 'busy', detail: 'its process 777 still runs' })
  expect(calls.some(c => c.startsWith('--resume'))).toBe(false)
  // The process ends while it is waited for (it was settling): then woken, once.
  calls.length = 0
  alive = 2
  const woke = async (argv: string[]) => (argv[1] === '--resume' ? (calls.push('--resume'), ok(WOKE)) : run(argv))
  expect(await stopAndWake(woke, 'c', ENDED.sessionId, 'x', { tries: 5, pidOf })).toEqual({ outcome: 'sent', detail: '' })
  expect(calls.filter(c => c === 'ps 777').length).toBe(3)
  expect(calls.filter(c => c === '--resume').length).toBe(1)
})

// A session file its process left behind names a pid given out again since: the process at that pid started at
// another time than the file's procStart, so it is not the session and never held as busy; the same start time is.
test('a session file whose pid now runs a process started at another time is not waited for', async () => {
  const calls: string[] = []
  let lstart = 'Tue Nov 17 09:30:00 2026'
  const run = async (argv: string[]) => {
    const ps = argv.indexOf('/bin/ps')
    if (ps >= 0) {
      calls.push(argv.includes('lstart=') ? `lstart ${argv.at(-1)} ${argv.slice(0, ps).join(' ')}` : `ps ${argv[ps + 2]}`)
      return argv.includes('lstart=') ? ok(`  777 ${lstart}\n`) : ok('777\n')
    }
    if (argv[1] === 'agents') return ok(JSON.stringify([ENDED]))
    calls.push(argv[1] ?? '')
    return ok(WOKE)
  }
  const pidOf = async (s: string) => (s === ENDED.sessionId ? { pid: 777, procStart: 'Fri Nov 20 08:00:00 2026' } : undefined)
  expect(await stopAndWake(run, 'c', ENDED.sessionId, 'x', { tries: 5, pidOf })).toEqual({ outcome: 'sent', detail: '' })
  expect(calls).toContain('lstart 777 /usr/bin/env TZ=UTC0 LC_ALL=C')
  expect(calls.filter(c => c === 'ps 777')).toEqual([])
  calls.length = 0
  lstart = 'Fri Nov 20  08:00:00 2026'
  expect(await stopAndWake(run, 'c', ENDED.sessionId, 'x', { tries: 5, pidOf })).toEqual({ outcome: 'busy', detail: 'its process 777 still runs' })
  expect(calls).not.toContain('--resume')
})
