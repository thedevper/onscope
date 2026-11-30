import { expect } from 'claude-code/testing'
import { AGENTS, ASK_PUSH, BG_WORKERS, BUSY_W3, CLAUDE_BIN, DATA, IDLE_W3, NOW, START, asking, asks, eventsOfKind, pane, peerEntry, iso, test, thread, threads, woke, workers, world } from './helpers/master-pane-world'

// #693: a press held for a busy worker lived only in the pane until the worker was idle, so the worker's --approved
// said NOT APPROVED meanwhile. The pane writes each [อนุมัติ] press to pane-presses.jsonl when pressed (worker.mjs reads
// it), and a withdraw line when the owner takes the held answer back.
const PRESSES = `${DATA}/pane-presses.jsonl`
const lines = (w: { files: Record<string, { text: string } | undefined> }) => (w.files[PRESSES]?.text ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l))

test('a held approval press is written to pane-presses.jsonl when pressed; ยกเลิกคำตอบ writes its withdraw line', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(w.live.wakes).toEqual([])
  expect(lines(w)).toEqual([{ at: expect.any(String), worker: 'worker-3', what: ASK_PUSH, choice: 'ไม่ push', text: 'ไม่ push', by: 'pane' }])
  await ui.press({ key: 'unqueue-worker-3' })
  expect(lines(w).at(-1)).toEqual({ at: expect.any(String), worker: 'worker-3', what: ASK_PUSH, withdrawn: true, by: 'pane' })
  await ui.unmount()
})

// #781: a worker stopped on a permission prompt in its own terminal (no request card, no question) showed as ทำงาน,
// so nobody went to answer it. It waits on someone at that terminal: รอคุณ, with เปิด session.
const PROMPTED = { ...AGENTS[0]!, waitingFor: 'permission prompt' }

test('a worker on a bare permission prompt is in รอคุณ, counted, with a line saying someone must answer at its terminal', async ($, on) => {
  world(on, { ...workers(), ...threads() }, { agents: [PROMPTED, AGENTS[1]] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = (await ui.findAll({})).map(n => n.text).join('\n')
  expect((await ui.findAll({ key: 'count-รอคุณ' }))[0]?.text).toBe('รอคุณ1')
  expect((await ui.findAll({ key: 'col-รอคุณ' }))[0]?.text).toMatch(/worker-2/)
  expect(all).toMatch(/worker-2 ติด permission prompt/)
  expect(await ui.findAll({ key: 'open-worker-2' })).not.toHaveLength(0)
  await ui.unmount()
})

test('a worker waiting with no permission prompt (on the master, #764) stays in ทำงาน', async ($, on) => {
  world(on, { ...workers(), ...threads() }, { agents: [{ ...AGENTS[0]!, waitingFor: 'input needed' }, AGENTS[1]] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'count-รอคุณ' }))[0]?.text).toBe('รอคุณ0')
  expect((await ui.findAll({ key: 'col-ทำงาน' }))[0]?.text).toMatch(/worker-2/)
  await ui.unmount()
})

// Review of #693: a held press dropped because a newer answer reached the worker first (#420) must not stand in
// pane-presses.jsonl, or --approved would take the old pick over the owner's newer one.
test('a held press superseded by a newer answer gets its withdraw line', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  w.live.transcript = `${peerEntry('ตอบ: push (final, supersedes ไม่ push)', NOW + 1_000)}\n`
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(eventsOfKind(w, 'delivery').filter(e => e.outcome === 'superseded')).toMatchObject([{ worker: 'worker-3' }])
  expect(lines(w).at(-1)).toEqual({ at: expect.any(String), worker: 'worker-3', what: ASK_PUSH, withdrawn: true, by: 'pane' })
  await ui.unmount()
})

// Review of #693: the worker's --approved may take a held press before the owner withdraws it. That decision stands, so
// the pane says so instead of only "answer it again".
test('withdrawing a held press the worker already took says it was used', async ($, on) => {
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  files[`${DATA}/approvals.jsonl`] = { text: `${JSON.stringify({ at: new Date(NOW + 1_000).toISOString(), worker: 'worker-3', id: 'a-00000000', kind: 'question', what: ASK_PUSH, decision: 'deny', choice: 'ไม่ push', by: 'owner', via: 'pane', promptSource: 'pane-press' })}\n`, mtimeMs: NOW + 1_000 }
  await ui.press({ key: 'unqueue-worker-3' })
  expect(w.toasts.some(t => /worker-3 ใช้คำตอบ .* ไปแล้ว/.test(t))).toBe(true)
  await ui.unmount()
})

// Review of #781: a permission-prompt item takes its place when the pane first sees it, below what is already shown,
// never by the worker's last event (that moved the owner's number keys).
test('a permission prompt seen later comes in below one already shown', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() }, { agents: [AGENTS[0], AGENTS[1]] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  w.live.agents = [AGENTS[0], { ...AGENTS[1]!, status: 'blocked', state: 'waiting', waitingFor: 'permission prompt' }]
  await w.clock.advance(5_000)
  const first = (await ui.findAll({})).map(n => n.text).join('\n')
  expect(first).toMatch(/worker-3 ติด permission prompt/)
  expect(first).not.toMatch(/worker-2 ติด permission prompt/)
  w.live.agents = [{ ...AGENTS[0]!, waitingFor: 'permission prompt' }, { ...AGENTS[1]!, status: 'blocked', state: 'waiting', waitingFor: 'permission prompt' }]
  await w.clock.advance(5_000)
  const all = (await ui.findAll({})).map(n => n.text).join('\n')
  const at = (n: string) => all.indexOf(`${n} ติด permission prompt`)
  expect(at('worker-3')).toBeGreaterThan(-1)
  expect(at('worker-2')).toBeGreaterThan(at('worker-3'))
  await ui.unmount()
})

// Review of #693 on PR #811: each press line carries its own question's choice. The loop dropped each draft before
// the lines were built, so in a batch every line read the last choice: a "no" went on file as the "yes".
test('a batch of two approvals writes each press line with its own choice', async ($, on) => {
  const Q1 = '[อนุมัติ] push the branch? [yes | no]'
  const Q2 = '[อนุมัติ] merge PR #9? [yes | no]'
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [`${Q1} ;; ${Q2}`, 1, [1, 1]] }) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await ui.press({ key: 'ans-worker-3-1-0' })
  expect(lines(w).map(l => [l.what, l.choice])).toEqual([[Q1, 'no'], [Q2, 'yes']])
  await ui.unmount()
})

// A held press the pane drops on its own is withdrawn too, not left valid for the hour: one whose question was asked
// anew, and one sent again (ส่งซ้ำ) after a lost wake and then taken back.
test('a held press dropped because its question was asked anew gets its withdraw line', async ($, on) => {
  const files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_PUSH, 1, [1]] }) }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await w.clock.advance(5_000)
  Object.assign(files, asks({ checkout: [ASK_PUSH, -1, [-1]] }))
  await w.clock.advance(60_000)
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  expect(w.toasts.some(t => /ถูกถามใหม่หลังกด/.test(t))).toBe(true)
  expect(lines(w).map(l => [l.choice ?? null, l.withdrawn ?? false])).toEqual([['push', false], [null, true]])
  await ui.unmount()
})

test('a press sent again after a lost wake and then taken back gets its withdraw line', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_PUSH, 1, [1]] }) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 3 && woke(w).length < 1; i++) await w.clock.advance(5_000)
  w.live.agents = [AGENTS[0], { ...AGENTS[1]!, status: 'idle', state: 'working' }]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  w.live.agents = [AGENTS[0], BUSY_W3]
  await ui.press({ key: 'resend-worker-3' })
  await ui.press({ key: 'unqueue-worker-3' })
  expect(lines(w).at(-1)).toEqual({ at: expect.any(String), worker: 'worker-3', what: ASK_PUSH, withdrawn: true, by: 'pane' })
  await ui.unmount()
})

test('a withdraw line that cannot be written tells the owner to tell the worker', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(ASK_PUSH) }, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  w.live.failPaths.add(PRESSES)
  await ui.press({ key: 'unqueue-worker-3' })
  expect(w.toasts.some(t => /ถอนคำตอบของ worker-3 ไม่สำเร็จ บอก worker-3 ตรงๆ/.test(t))).toBe(true)
  await ui.unmount()
})

// Re-review of PR #811: delivery rewrites the entry's `at` to the send time, but --approved may have taken the held
// press while the worker was busy, before that. The "already used" check reads the press time, kept through each send.
test('withdrawing a delivered press the worker took before delivery still says it was used', async ($, on) => {
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_PUSH, 1, [1]] }) }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  // --approved takes the press while the worker is busy, a second after it.
  files[`${DATA}/approvals.jsonl`] = { text: `${JSON.stringify({ at: new Date(NOW + 1_000).toISOString(), worker: 'worker-3', id: 'a-00000000', kind: 'question', what: ASK_PUSH, decision: 'allow', choice: 'push', by: 'owner', via: 'pane', promptSource: 'pane-press' })}\n`, mtimeMs: NOW + 1_000 }
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 3 && woke(w).length < 1; i++) await w.clock.advance(5_000)
  w.live.agents = [AGENTS[0], { ...AGENTS[1]!, status: 'idle', state: 'working' }]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  w.live.agents = [AGENTS[0], BUSY_W3]
  await ui.press({ key: 'resend-worker-3' })
  await ui.press({ key: 'unqueue-worker-3' })
  expect(w.toasts.some(t => /worker-3 ใช้คำตอบ .* ไปแล้ว/.test(t))).toBe(true)
  await ui.unmount()
})

// Re-review round 3 of PR #811: the "used" bound and when it holds.
const took = (at: number) => ({ text: `${JSON.stringify({ at: new Date(at).toISOString(), worker: 'worker-3', id: 'a-00000000', kind: 'question', what: ASK_PUSH, decision: 'allow', choice: 'push', by: 'owner', via: 'pane', promptSource: 'pane-press' })}\n`, mtimeMs: at })
const deliver = async (w: ReturnType<typeof world>) => {
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 3 && woke(w).length < 1; i++) await w.clock.advance(5_000)
  w.live.agents = [AGENTS[0], { ...AGENTS[1]!, status: 'idle', state: 'working' }]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  w.live.agents = [AGENTS[0], BUSY_W3]
}
const usedToast = (w: ReturnType<typeof world>) => w.toasts.some(t => /worker-3 ใช้คำตอบ .* ไปแล้ว/.test(t))

// ทิ้ง on the plain sibling of a batch withdraws the approval too, so it reads the same press time.
test('withdrawing the plain row of a delivered batch the worker took before delivery says it was used', async ($, on) => {
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [`${ASK_PUSH} ;; which clip? [old | new]`, 1, [1, 1]] }) }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await ui.press({ key: 'ans-worker-3-1-0' })
  files[`${DATA}/approvals.jsonl`] = took(NOW + 1_000)
  await deliver(w)
  await ui.press({ key: 'resend-worker-3-1' })
  await ui.press({ key: 'unqueue-worker-3-1' })
  expect(usedToast(w)).toBe(true)
  await ui.unmount()
})

// Each send keeps the press time; a second send must not move it to the first delivery.
test('a press sent twice after delivery still reads the press time', async ($, on) => {
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_PUSH, 1, [1]] }) }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  files[`${DATA}/approvals.jsonl`] = took(NOW + 1_000)
  await deliver(w)
  await ui.press({ key: 'resend-worker-3' })
  // The second wake goes out too, so the entry is sent twice before the owner takes it back.
  const sent = () => eventsOfKind(w, 'delivery').filter(e => e.outcome === 'sent').length
  w.live.agents = [AGENTS[0], IDLE_W3]
  for (let i = 0; i < 4 && sent() < 2; i++) await w.clock.advance(5_000)
  expect(sent()).toBe(2)
  w.live.agents = [AGENTS[0], { ...AGENTS[1]!, status: 'idle', state: 'working' }]
  for (let i = 0; i < 4; i++) await w.clock.advance(5_000)
  w.live.agents = [AGENTS[0], BUSY_W3]
  await ui.press({ key: 'resend-worker-3' })
  await ui.press({ key: 'unqueue-worker-3' })
  expect(usedToast(w)).toBe(true)
  await ui.unmount()
})

// An older pane-press record of the same words, from before this press, is not this press being used.
test('a pane-press record older than the press does not say it was used', async ($, on) => {
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...asks({ checkout: [ASK_PUSH, 1, [1]] }), [`${DATA}/approvals.jsonl`]: took(NOW - 60_000) }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await ui.press({ key: 'unqueue-worker-3' })
  expect(usedToast(w)).toBe(false)
  await ui.unmount()
})

// Re-review round 4 of PR #811: ทิ้ง drops every unseen answer of the worker with the same words. An answer names its
// question cut at 79 characters (aboutOf), so two long approvals of one worker, in two threads it holds and two sets,
// pressed at different times, carry the same words. Each withdrawn record is read against its own row's press time.
test('withdrawing a later same-words press also says an earlier one the worker took was used', async ($, on) => {
  const head = '[อนุมัติ] push the release branch to origin and open the pull request for the reviewers, part'
  const Q1 = `${head} one? [push | ไม่ push]`
  const Q2 = `${head} two? [push | ไม่ push]`
  const held = (id: string, q: string, set: string) => ({ text: thread(id, 'a task', q).replace('session: sess-x', 'session: sess-w3').replace('waiting_on_owner:', `waiting_at: ${iso(NOW - 60_000)}\nwaiting_set: ${set}\nwaiting_on_owner:`), mtimeMs: NOW - 60_000 })
  const files: Record<string, { text: string; mtimeMs: number }> = { ...BG_WORKERS(), ...CLAUDE_BIN, ...threads(), [`${DATA}/domains/shop-demo/threads/checkout.md`]: held('thread:checkout', Q1, 'set-a'), [`${DATA}/domains/shop-demo/threads/extra.md`]: held('thread:extra', Q2, 'set-b') }
  const w = world(on, files, { agents: [AGENTS[0], BUSY_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  // --approved takes the first press; the second is pressed later.
  files[`${DATA}/approvals.jsonl`] = { text: `${JSON.stringify({ at: iso(NOW + 1_000), worker: 'worker-3', id: 'a-00000000', kind: 'question', what: Q1, decision: 'allow', choice: 'push', by: 'owner', via: 'pane', promptSource: 'pane-press' })}\n`, mtimeMs: NOW + 1_000 }
  await w.clock.advance(5_000)
  await ui.press({ key: 'ans-worker-3-1-0' })
  const [a, b] = lines(w)
  expect([a.what, b.what, a.text === b.text, Date.parse(b.at) > Date.parse(a.at)]).toEqual([Q1, Q2, true, true])
  await ui.press({ key: 'unqueue-worker-3-1' })
  expect(usedToast(w)).toBe(true)
  await ui.unmount()
})
