import { expect, test } from 'claude-code/testing'

import { ended, holds, stateOf, stopAndWake } from '../../mods/lib/wake'
import realAgents from '../fixtures/real/claude-agents'

// A live background worker blocked on a question to the owner (tests/fixtures/real/claude-agents.ts): a pid, status idle.
const LIVE = realAgents.find(a => a.kind === 'background' && a.state === 'blocked')!
// The same worker once its process has ended (Claude Code 2.1.319, seen 2026-11-06; a live listing's pid-less entries
// carry the same keys less pid and status): no pid, no status, state blocked.
const { pid: _pid, status: _status, ...ENDED } = LIVE

const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' })
const WOKE = `note: woke session ${ENDED.id} with its saved options (--name).\n`
// Each `claude agents --json` gives the next listing (the last one repeats); each wake the next of `wakes`.
const replay = (listings: object[][], wakes: { exitCode: number; stdout: string; stderr: string }[] = [ok(WOKE)]) => {
  const calls: string[] = []
  let i = 0
  let w = 0
  const run = async (argv: string[]) => {
    calls.push(argv[0] === '/bin/ps' ? `ps ${argv[2]}` : argv.slice(1).join(' '))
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
