import { expect } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import { type Files, DATA, NOW, test, AGENTS, world, START, stallToasts, OLD, CLAUDE_BIN, threads, workers, limitLine, eventsOfKind, thread } from './helpers/master-pane-world'

// Limit wakes in batches (mods/lib/limit.ts) as the pane uses them: what a queued wake does to the stall pass (#988 item 3)
// and what a clock set back does to a batch hold (#1037 item 2). A worker stopped at the limit, its reset past.
const WORKING_W3 = { ...AGENTS[1]!, status: 'busy', state: 'working' }

async function limitWorld(...[$, on, names, files = {}, reset = NOW - 120_000]: [...Parameters<TestBody>, string[], Files?, number?]) {
  const tree = (n: string) => `/work/shop-demo-web-workers/${n}`
  const reg = workers(names.map(n => ({ name: n, kind: 'bg', session: `sess-${n}`, repo: 'shop-demo-web', worktree: tree(n), owns: null, thread: 'thread:checkout', started: new Date(NOW - 1_800_000).toISOString() })))
  const agents = names.map((n, i) => ({ ...WORKING_W3, pid: 30 + i, id: `a-${n}`, cwd: tree(n), sessionId: `sess-${n}`, name: n }))
  const w = world(on, { ...reg, ...CLAUDE_BIN, ...threads(), ...files }, { agents })
  w.live.transcript = `${limitLine(reset - 180_000, reset)}\n`
  await $.session.start(START)
  return { w, woken: () => eventsOfKind(w, 'limit.wake').map(e => e.worker) }
}
// One worker at a time, a stall after one quiet minute, and a thread that has been quiet for long (else nothing stalls).
const AT_ONCE_1 = {
  [`${DATA}/broker.json`]: { text: JSON.stringify({ version: 1, limitWakeAtOnce: 1, stallMinutes: 1 }), mtimeMs: OLD },
  [`${DATA}/domains/shop-demo/threads/checkout.md`]: { text: thread('thread:checkout', 'new checkout page'), mtimeMs: OLD },
}


// #988 item 3: a worker whose limit wake waits for a later batch raises no stall, though its reset is long past (the 10
// minutes after a reset that hold a stall anyway are over): its wake is due, only the batch cap holds it. The first wake
// never settles, so the others wait the 5-minute hold; a stall needs a minute with no change, so it would show by then.
test('a worker queued for a later limit-wake batch raises no stall while it waits', { mockedBudgetMs: 6 * 60_000 }, async ($, on) => {
  const { w } = await limitWorld($, on, ['worker-3', 'worker-4', 'worker-5'], AT_ONCE_1, NOW - 2 * 3_600_000)
  w.live.wakeHangs = true
  for (let i = 0; i < 20 && !w.sends.length; i++) await w.clock.advance(1_000)
  expect(w.sends).toHaveLength(1)
  for (let i = 0; i < 6; i++) await w.clock.advance(30_000) // 3 minutes: worker-4 and worker-5 still queued
  expect(w.sends).toHaveLength(1)
  const stalled = stallToasts(w).map(t => /worker-\d/.exec(t)?.[0])
  expect(stalled).not.toContain('worker-4')
  expect(stalled).not.toContain('worker-5')
})

// #1037 item 2: a wake that never settles holds the next batch for LIMIT_WAKE_HOLD_MS (5 minutes); a clock set back an hour
// while it holds must not stretch the hold to the set-back (the batch mark moves to now, so the hold runs from there).
test('a clock set back an hour while a limit wake never settles: the next batch goes after the 5-minute hold, not after the set-back', { mockedBudgetMs: 12 * 60_000 }, async ($, on) => {
  const { w } = await limitWorld($, on, ['worker-3', 'worker-4'], AT_ONCE_1, NOW - 2 * 3_600_000)
  w.live.wakeHangs = true // every wake starts and never ends
  for (let i = 0; i < 20 && !w.sends.length; i++) await w.clock.advance(1_000)
  expect(w.sends).toHaveLength(1)
  w.live.skew = 3_600_000
  for (let i = 0; i < 8; i++) await w.clock.advance(30_000) // 4 minutes on: still inside the hold
  expect(w.sends).toHaveLength(1)
  for (let i = 0; i < 6 && w.sends.length < 2; i++) await w.clock.advance(30_000) // past 5 minutes: the hold is over
  expect(w.sends).toHaveLength(2)
  expect(await w.clock.now()).toBeLessThan(NOW + 12 * 60_000) // the wake did not wait for the clock to catch up
})
