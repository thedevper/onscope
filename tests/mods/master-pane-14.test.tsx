import { expect } from 'claude-code/testing'
import { type Files, textOf, AGENTS, BG_WORKERS, CLAUDE_BIN, DATA, IDLE_W3, NOW, START, label, pane, test, texts, withStatus, woke, world } from './helpers/master-pane-world'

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
  await w.clock.advance(5_000)
  expect(await texts(ui)).toMatch(/worker-2 .*npm run build/)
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
