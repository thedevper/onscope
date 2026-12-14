import { expect } from 'claude-code/testing'
import { type Files, type W, textOf, AGENTS, BG_WORKERS, CLAUDE_BIN, DATA, IDLE_W3, NOW, START, eventsOfKind, label, pane, test, texts, withStatus, woke, workers, world } from './helpers/master-pane-world'

// #823 item 4: a call denied while the owner was away is offered again in the รอคุณ box; one press answers it in
// D/missed-answers.jsonl and tells the worker, and the row leaves.
const MISSED = `${DATA}/missed.jsonl`
const ANSWERS = `${DATA}/missed-answers.jsonl`
const KEY = 'a'.repeat(64)
const miss = (o: Record<string, unknown> = {}) => JSON.stringify({ at: new Date(NOW - 300_000).toISOString(), worker: 'worker-3', id: '1700000000000-42', what: 'Bash: npm run build', why: 'no answer within 600 s', key: KEY, tool: 'Bash', input: { command: 'npm run build' }, cwd: '/work/shop-demo-web-workers/worker-3', session: 'sess-w3', ...o })
const ledger = (...lines: string[]) => ({ [MISSED]: { text: `${lines.join('\n')}\n`, mtimeMs: NOW - 60_000 } })
const answerLines = (w: { files: Files }) => (textOf(w.files[ANSWERS]) ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l))

for (const allow of [true, false])
  test(`#823: a missed call shows as one row, and ${allow ? 'อนุมัติ' : 'ปฏิเสธ'} answers it once, tells the worker and drops the row`, async ($, on) => {
    // Two misses of one call are one row; a third of a worker no longer in workers.json shows none.
    const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss({ id: '1699999999000-41' }), miss(), miss({ id: '1700000000001-43', worker: 'worker-9' })) }, { agents: [AGENTS[0], IDLE_W3] })
    await $.session.start(START)
    const ui = await $.ui.mount(pane('terminal'))
    const before = await texts(ui)
    expect(before).toMatch(/worker-3 .*npm run build/)
    expect(before).toContain('cwd /work/shop-demo-web-workers/worker-3')
    expect(before).toContain('ขอซ้ำ 2 ครั้ง')
    expect(before).not.toContain('worker-9')
    await ui.press({ key: `missed-${allow ? 'allow' : 'deny'}-1700000000000-42` })
    await land(w)
    await w.clock.advance(5_000)
    expect(answerLines(w).map(l => [l.id, l.decision, l.key, l.by, l.via])).toEqual([
      ['1700000000000-42', allow ? 'allow' : 'deny', KEY, 'owner', 'pane'],
      ['1699999999000-41', 'merged', KEY, 'owner', 'pane'],
    ])
    expect(woke(w).at(-1)).toMatch(allow ? /The owner allowed your call 1700000000000-42 .*Run exactly that call again now, unchanged/ : /The owner denied your call 1700000000000-42 .*Do not run it/)
    await w.clock.advance(5_000)
    expect(await texts(ui)).not.toContain('npm run build')
    await ui.unmount()
  })

test('#823: a missed call of a done thread, or one already answered, shows no row', async ($, on) => {
  const answered = JSON.stringify({ at: new Date(NOW - 60_000).toISOString(), id: '1700000000000-42', worker: 'worker-3', key: KEY, decision: 'deny', by: 'owner', via: 'pane' })
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss()), [ANSWERS]: { text: `${answered}\n`, mtimeMs: NOW - 60_000 } }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('npm run build')
  expect(w.toasts.join('\n')).not.toContain('missed')
  await ui.unmount()
})

// PR #982 review: a call stored without its input (a 9000-character Write) showed only its line, yet two presses wrote a
// keyed allow for the whole call. Its row now only asks the worker to ask again live, where the card shows it whole.
for (const stored of [{ input: undefined, why: 'no input' }, { key: undefined, why: 'no key' }])
  test(`#823: a missed call stored with ${stored.why} offers only ให้ถามใหม่: one press, no allow, the worker asks again live`, async ($, on) => {
    const big = { tool: 'Write', what: 'Write: notes.txt', input: { file_path: 'notes.txt', content: 'x'.repeat(9000) }, ...stored }
    delete (big as { why?: string }).why
    const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss(big)) }, { agents: [AGENTS[0], IDLE_W3] })
    await $.session.start(START)
    const ui = await $.ui.mount(pane('terminal'))
    expect(await label(ui, 'missed-allow-1700000000000-42')).toBe('ให้ถามใหม่')
    expect(await texts(ui)).toContain('อนุมัติจากที่นี่ไม่ได้')
    await ui.press({ key: 'missed-allow-1700000000000-42' })
    await land(w)
    await w.clock.advance(5_000)
    expect(answerLines(w).map(l => [l.decision, l.by, l.via])).toEqual([['ask', 'owner', 'pane']])
    expect(answerLines(w).some(l => l.decision === 'allow')).toBe(false)
    expect(woke(w).at(-1)).toMatch(/asked again\. Run that call again now if you still need it: it asks once more in the pane/)
    await w.clock.advance(5_000)
    expect(await texts(ui)).not.toContain('notes.txt')
    await ui.unmount()
  })

for (const status of ['done', 'parked', 'in-progress'])
  test(`#823: a missed call of a worker whose thread is ${status} ${status === 'in-progress' ? 'shows its row' : 'shows no row'}`, async ($, on) => {
    world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...withStatus('checkout', status), ...ledger(miss()) }, { agents: [AGENTS[0], IDLE_W3] })
    await $.session.start(START)
    const ui = await $.ui.mount(pane('terminal'))
    if (status === 'in-progress') expect(await texts(ui)).toMatch(/worker-3 .*npm run build/)
    else expect(await texts(ui)).not.toContain('npm run build')
    await ui.unmount()
  })

test('#823: a call the worker asked again itself (the broker\'s reasked line) shows no row', async ($, on) => {
  const reasked = JSON.stringify({ at: new Date(NOW - 60_000).toISOString(), id: '1700000000000-42', worker: 'worker-3', decision: 'reasked', by: 'broker' })
  world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss()), [ANSWERS]: { text: `${reasked}\n`, mtimeMs: NOW - 60_000 } }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('npm run build')
  await ui.unmount()
})

test('#823: the row shows the whole recorded call as a live card does, not the 200-character ledger line', async ($, on) => {
  const long = `echo ${'a'.repeat(300)} ; gh gist create notes.txt`
  world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss({ what: `Bash: ${long.slice(0, 200)}`, input: { command: long } })) }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('gh gist create notes.txt')
  await ui.unmount()
})

test('#823: a miss from before the worker started (a name reused after --end) shows no row', async ($, on) => {
  world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss({ at: new Date(NOW - 7_200_000).toISOString() })) }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('npm run build')
  await ui.unmount()
})

test('#823: an answer that reaches no worker is withdrawn, so the row shows again', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss({ worker: 'worker-2', session: 'sess-w2' })) }, { agents: [] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'missed-allow-1700000000000-42' })
  await w.clock.advance(5_000)
  expect(answerLines(w).map(l => l.decision)).toEqual(['allow', 'withdrawn'])
  // worker-2 is a terminal worker from before 0.3.11 (no kind): the toast says so, as every other caller's does.
  expect(w.toasts.join('\n')).toContain('worker-2 เป็น worker แบบ terminal จาก onscope รุ่นก่อน 0.3.11')
  await w.clock.advance(5_000)
  expect(await texts(ui)).toMatch(/worker-2 .*npm run build/)
  await ui.unmount()
})

test('#1124: an answer to a worker with no session bound is withdrawn, and the toast says its session was not found', async ($, on) => {
  const unbound = workers([{ name: 'worker-3', kind: 'bg', session: null, repo: 'shop-demo-web', worktree: '/work/shop-demo-web-workers/worker-3', owns: null, thread: 'thread:checkout', started: new Date(NOW - 1_800_000).toISOString() }])
  const w = world(on, { ...BG_WORKERS(), ...unbound, ...CLAUDE_BIN, ...ledger(miss()) }, { agents: [AGENTS[0]] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'missed-allow-1700000000000-42' })
  await w.clock.advance(5_000)
  expect(answerLines(w).map(l => l.decision)).toEqual(['allow', 'withdrawn'])
  expect(w.toasts.join('\n')).toContain('หา session ของ worker-3 ไม่เจอ')
  await ui.unmount()
})

// #1111: the worker declined an allow (it had done the work another way), the allow lapsed unused after 30 minutes and
// the row came back, so each new press sent "Run exactly that call again" once more, five times over hours.
test('AC7.11 an allow the worker let lapse unused is delivered once: its row never comes back, after a reload too', { mockedBudgetMs: 35 * 60_000 /* REOFFER_MS */ }, async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss()) }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'missed-allow-1700000000000-42' })
  await land(w)
  await w.clock.advance(5_000)
  const told = () => woke(w).filter(t => /The owner allowed your call 1700000000000-42/.test(t ?? '')).length
  expect(told()).toBe(1)
  await w.clock.advance(31 * 60_000)
  expect(await texts(ui)).not.toContain('npm run build')
  await ui.unmount()
  const again = await $.ui.mount(pane('terminal'))
  expect(await texts(again)).not.toContain('npm run build')
  expect(told()).toBe(1)
  await again.unmount()
})

test('AC7.11 an allow already lapsed in the answers file, read by a fresh pane, shows no row', async ($, on) => {
  const lapsed = JSON.stringify({ at: new Date(NOW - 31 * 60_000).toISOString(), id: '1700000000000-42', worker: 'worker-3', key: KEY, decision: 'allow', by: 'owner', via: 'pane' })
  // A worker started two hours ago, its miss 40 minutes ago: a fresh pane (no press in its memory) reads only the files.
  const early = workers([{ name: 'worker-3', kind: 'bg', session: 'sess-w3', repo: 'shop-demo-web', worktree: '/work/shop-demo-web-workers/worker-3', owns: null, thread: 'thread:checkout', started: new Date(NOW - 7_200_000).toISOString() }])
  world(on, { ...BG_WORKERS(), ...early, ...CLAUDE_BIN, ...ledger(miss({ at: new Date(NOW - 40 * 60_000).toISOString() })), [ANSWERS]: { text: `${lapsed}\n`, mtimeMs: NOW - 60_000 } }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('npm run build')
  await ui.unmount()
})

// #1111: the worker did the work another way and said so (worker.mjs --missed-done writes a done line): the row leaves,
// and a press on the row as drawn before that line writes no allow.
test('AC7.12 a missed call the worker reported done another way shows no row', async ($, on) => {
  const done = JSON.stringify({ at: new Date(NOW - 60_000).toISOString(), id: '1700000000000-42', worker: 'worker-3', decision: 'done', by: 'worker' })
  world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss()), [ANSWERS]: { text: `${done}\n`, mtimeMs: NOW - 60_000 } }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('npm run build')
  await ui.unmount()
})

test('AC7.12 a press on a row the worker reported done since it was drawn writes no allow and wakes no one', async ($, on) => {
  const files: Files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss()) }
  const w = world(on, files, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/worker-3 .*npm run build/)
  files[ANSWERS] = { text: `${JSON.stringify({ at: new Date(NOW + 500).toISOString(), id: '1700000000000-42', worker: 'worker-3', decision: 'done', by: 'worker' })}\n`, mtimeMs: NOW + 500 }
  await ui.press({ key: 'missed-allow-1700000000000-42' })
  await w.clock.advance(1_000)
  expect(answerLines(w).map(l => l.decision)).toEqual(['done'])
  expect(woke(w).some(t => /1700000000000-42/.test(t ?? ''))).toBe(false)
  await ui.unmount()
})

test('AC7.12 the allow message tells the worker how to report the work done another way instead of running it', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss()) }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'missed-allow-1700000000000-42' })
  await w.clock.advance(5_000)
  expect(woke(w).at(-1)).toMatch(/already done another way.*--missed-done worker-3 1700000000000-42/)
  await ui.unmount()
})

// PR #982 code-review: a destructive row stayed armed until it left the list, so a ยืนยันอนุมัติ hours later allowed it
// on a stale arm. An arm lasts as long as a live card's can (the broker's 10-minute wait), then the next press arms again.
test('#823: a destructive row armed and left for over 10 minutes is armed again by the next press, not allowed', { mockedBudgetMs: 12 * 60_000 /* MISSED_ARM_MS */ }, async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss({ what: 'Bash: rm -rf build/cache', input: { command: 'rm -rf build/cache' } })) }, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await label(ui, 'missed-allow-1700000000000-42')).toBe('อนุมัติ…')
  await ui.press({ key: 'missed-allow-1700000000000-42' })
  await w.clock.advance(1_000)
  expect(await label(ui, 'missed-allow-1700000000000-42')).toBe('ยืนยันอนุมัติ')
  // The clock alone redraws nothing, so the drawn label may still read ยืนยันอนุมัติ: the press must not allow on it.
  await w.clock.advance(11 * 60_000)
  await ui.press({ key: 'missed-allow-1700000000000-42' })
  await w.clock.advance(1_000)
  expect(answerLines(w)).toEqual([])
  expect(await label(ui, 'missed-allow-1700000000000-42')).toBe('ยืนยันอนุมัติ')
  await ui.press({ key: 'missed-allow-1700000000000-42' })
  await w.clock.advance(5_000)
  expect(answerLines(w).map(l => l.decision)).toEqual(['allow'])
  await ui.unmount()
})

// PR #982 master review: the worker asked the call again (the broker wrote reasked and a live card ran it) after the row
// was drawn; a press on the stale row wrote an allow the worker's re-run then ran on, a second time. The press reads the
// answers again and refuses a row answered or closed since it was drawn, as a live card reads its request again.
test('#823: a press on a row the broker closed since it was drawn writes no allow and tells the owner', async ($, on) => {
  const files: Files = { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss()) }
  const w = world(on, files, { agents: [AGENTS[0], IDLE_W3] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/worker-3 .*npm run build/)
  files[ANSWERS] = { text: `${JSON.stringify({ at: new Date(NOW + 500).toISOString(), id: '1700000000000-42', worker: 'worker-3', decision: 'reasked', by: 'broker' })}\n`, mtimeMs: NOW + 500 }
  await ui.press({ key: 'missed-allow-1700000000000-42' })
  await w.clock.advance(1_000)
  expect(answerLines(w).map(l => l.decision)).toEqual(['reasked'])
  expect(woke(w).some(t => /1700000000000-42/.test(t ?? ''))).toBe(false)
  expect(w.toasts.join('\n')).toContain('ตอบหรือขอใหม่ไปแล้ว')
  await ui.unmount()
})

// #1124: the worker's session had ended (not listed, lookup found no live agent). The pane woke it under its registry
// id, Claude Code printed "woke session", and the pane logged the allow `sent` on those words alone; the call never ran.
// A missed answer is sent only once the worker's transcript shows it, as worker.mjs --wake confirms (#1115).
const missedDelivery = (w: W) => eventsOfKind(w, 'delivery').filter(e => e.missed === '1700000000000-42')
// The worker's transcript, as a woken session writes it: once the next wake has run, its text as a user message,
// stamped then. The clock moves half a second at a time until that wake shows (at most 10 s).
async function land(w: W) {
  const before = woke(w).length
  for (let i = 0; i < 20 && woke(w).length === before; i++) await w.clock.advance(500)
  w.live.transcript = `${JSON.stringify({ type: 'user', timestamp: new Date(await w.clock.now()).toISOString(), message: { role: 'user', content: woke(w).at(-1) } })}\n`
}
test('AC7.13 an allow woken into an ended worker session whose transcript never shows it is not logged sent: withdrawn, the toast says why, the row stays', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss()) }, { agents: [AGENTS[0]] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'missed-allow-1700000000000-42' })
  await w.clock.advance(20_000)
  expect(woke(w).at(-1)).toMatch(/The owner allowed your call 1700000000000-42/)
  expect(missedDelivery(w).map(e => e.outcome)).toEqual(['unconfirmed'])
  expect(answerLines(w).map(l => l.decision)).toEqual(['allow', 'withdrawn'])
  // It may still land: the toast says so and asks to check the worker first, never that it will not resend.
  expect(w.toasts.join('\n')).toContain('อาจถึงช้า ตรวจที่ worker-3 ก่อนกดอีกครั้ง')
  expect(w.toasts.join('\n')).not.toContain('จึงไม่ส่งซ้ำ')
  await w.clock.advance(5_000)
  expect(await texts(ui)).toMatch(/worker-3 .*npm run build/)
  await ui.unmount()
})

// PR #1125 master review: every unconfirmed answer was withdrawn, a deny too, so a row whose worker never showed the
// text could not be closed from the pane (deny, withdrawn, deny, withdrawn…). Nothing runs on a deny: it stands.
test('AC7.13 a deny woken into an ended worker session whose transcript never shows it stands: the row closes', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss()) }, { agents: [AGENTS[0]] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'missed-deny-1700000000000-42' })
  await w.clock.advance(20_000)
  expect(missedDelivery(w).map(e => e.outcome)).toEqual(['unconfirmed'])
  expect(answerLines(w).map(l => l.decision)).toEqual(['deny'])
  expect(w.toasts.join('\n')).toContain('อาจถึงช้า')
  await w.clock.advance(5_000)
  expect(await texts(ui)).not.toContain('npm run build')
  await ui.unmount()
})

test('AC7.13 an allow woken into an ended worker session is logged sent once its transcript shows it', async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...ledger(miss()) }, { agents: [AGENTS[0]] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'missed-allow-1700000000000-42' })
  await land(w)
  await w.clock.advance(5_000)
  expect(missedDelivery(w).map(e => e.outcome)).toEqual(['sent'])
  expect(answerLines(w).map(l => l.decision)).toEqual(['allow'])
  expect(w.toasts.join('\n')).toContain('และบอก worker-3 แล้ว')
  await ui.unmount()
})
