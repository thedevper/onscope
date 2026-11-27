// #689: a worker's "waiting for approval: deferred <id>" note (the broker's deferredText asks for it) is a รอคุณ item
// only while its request is still open in D/queue; one gone from the queue (past its day) or decided is no wait.
import { expect } from 'claude-code/testing'
import { DEFERRED_NOTE_WORDS } from '../../mods/lib/requests'
import { type Ui, AGENTS, BG_WORKERS, BUSY_W3, CLAUDE_BIN, NOW, QUEUE, asking, eventsOf, pane, request, test, workers, world, START, texts } from './helpers/master-pane-world'

const STEM = '1793471160963-31327'
// The broker's words (tests/pane-delivery.test.mjs holds broker.mjs to them), so a reword there fails here too.
const NOTE = `${DEFERRED_NOTE_WORDS} ${STEM} (git push of fix/demo)`
const W3 = { session: 'sess-w3', worker: 'worker-3', cwd: '/work/shop-demo-web-workers/worker-3', input: { command: 'git push origin fix/demo' }, deferred: new Date(NOW - 3_600_000).toISOString() }
const lane = async (ui: Ui, col: string) => (await ui.findAll({ key: `col-${col}` }))[0]?.text ?? ''
const shown = async (ui: Ui) => (await texts(ui)).includes(NOTE)

test('a deferred note whose request is still open in the queue stays a รอคุณ item', async ($, on) => {
  world(on, { ...workers(), ...asking(NOTE), ...request(W3) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await shown(ui)).toBe(true)
  expect(await lane(ui, 'รอคุณ')).toContain('worker-3')
  await ui.unmount()
})

test('a deferred note whose request is gone from the queue is no รอคุณ item', async ($, on) => {
  world(on, { ...workers(), ...asking(NOTE) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await shown(ui)).toBe(false)
  expect(await lane(ui, 'รอคุณ')).not.toContain('worker-3')
  await ui.unmount()
})

test('a deferred note whose request is decided (a .decision beside it) is no รอคุณ item', async ($, on) => {
  world(on, { ...workers(), ...asking(NOTE), ...request(W3), [`${QUEUE}/${STEM}.decision`]: { text: `allow ${'0'.repeat(32)}`, mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await shown(ui)).toBe(false)
  expect(await lane(ui, 'รอคุณ')).not.toContain('worker-3')
  await ui.unmount()
})

test('a question that only quotes a deferred note stays, its request gone or not', async ($, on) => {
  const quoting = `ลบโน้ต "${NOTE}" ออกจาก thread ได้ไหม? [ลบ | เก็บไว้]`
  world(on, { ...workers(), ...asking(quoting) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('ลบโน้ต')
  expect(await lane(ui, 'รอคุณ')).toContain('worker-3')
  await ui.unmount()
})

test('a queue listing that fails keeps the deferred note shown: a failed read is not "none found"', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(NOTE), ...request(W3) })
  w.live.failPaths.add(QUEUE)
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await shown(ui)).toBe(true)
  expect(await lane(ui, 'รอคุณ')).toContain('worker-3')
  await ui.unmount()
})

test('an approval-marked deferred note goes once its request is gone, and stays while it is open', async ($, on) => {
  const marked = `[อนุมัติ] ${NOTE}`
  const w = world(on, { ...workers(), ...asking(marked), ...request(W3) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await shown(ui)).toBe(true)
  delete w.files[`${QUEUE}/${STEM}.json`]
  await w.clock.advance(1_000)
  expect(await shown(ui)).toBe(false)
  await ui.unmount()
})

// The owner, 2026-11-27: a request past its expires waits on in the queue until the broker's sweep removes it.
test('a deferred note whose request is past its expires, its file not yet swept, stays', async ($, on) => {
  world(on, { ...workers(), ...asking(NOTE), ...request({ ...W3, expires: new Date(NOW - 60_000).toISOString() }) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await shown(ui)).toBe(true)
  await ui.unmount()
})

test('a deferred note goes once the owner denies its request in the pane', async ($, on) => {
  world(on, { ...workers(), ...asking(NOTE), ...request(W3) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await shown(ui)).toBe(true)
  await ui.press({ key: `deny-${STEM}` })
  expect(await shown(ui)).toBe(false)
  await ui.unmount()
})

// The owner's case: the worker has ended (gone from workers.json), so its thread's note is a loose, closed question.
test('an ended worker\'s deferred note shows while its request is open and goes once the request is gone', async ($, on) => {
  const only2 = () => workers([{ name: 'worker-2', kind: 'bg', session: 'sess-w2', thread: 'thread:refund-flow' }])
  const w = world(on, { ...only2(), ...asking(NOTE), ...request(W3) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await shown(ui)).toBe(true)
  delete w.files[`${QUEUE}/${STEM}.json`]
  await w.clock.advance(1_000)
  expect(await shown(ui)).toBe(false)
  await ui.unmount()
})

// Master review of #696: hiding the item dropped the owner's queued answer on it unsaid.
const KEY = `worker-3\n${NOTE}`
const DECIDED = { [`${QUEUE}/${STEM}.decision`]: { text: `allow ${'0'.repeat(32)}`, mtimeMs: NOW - 60_000 } }
test('a deferred note the owner answered, the answer still queued, stays until that answer is sent', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(NOTE), ...request(W3), ...DECIDED })
  w.store.set('masterPaneAnswered', [[KEY, { text: 'รอได้', at: NOW - 60_000, seen: false, queued: true, approval: false }]])
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await shown(ui)).toBe(true)
  for (let i = 0; i < 3; i++) await w.clock.advance(5_000)
  expect(w.sends).toEqual([{ to: 'sess-w3', text: expect.stringMatching(/the owner answered your question in the master pane/) }])
  await ui.unmount()
})

test('a deferred note with the owner\'s pick held on it stays, its request decided', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(NOTE), ...request(W3), ...DECIDED })
  w.store.set('masterPaneDrafts', [[KEY, 'รอได้']])
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await shown(ui)).toBe(true)
  await ui.unmount()
})

// The poll reads the queue on its own: it logs a gone request's note hidden from its own listing, and none when it fails.
test('the poll logs a gone request\'s note as hidden', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(NOTE) })
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(1_000)
  expect(eventsOf(w).filter(e => e.kind === 'question.hidden')).toEqual([expect.objectContaining({ worker: 'worker-3', why: 'its deferred request is gone from the queue or decided' })])
})

test('a failed poll listing logs no deferred note as hidden', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(NOTE) })
  w.live.failPaths.add(QUEUE)
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await w.clock.advance(1_000)
  expect(eventsOf(w).filter(e => e.kind === 'question.hidden')).toEqual([])
})

// Only a line that is the note alone, its "(…)" and an empty "[]" after it at most, with its id whole: anything else stays.
const GONE = '1793471170000-4242' // no request in the queue
for (const [what, line] of [
  ['its id followed by more -digits', `${DEFERRED_NOTE_WORDS} ${GONE}-9 (git push of fix/demo)`],
  ['an 11-digit pid', `${DEFERRED_NOTE_WORDS} 1793471170000-12345678901`],
  ['another letter case than the broker writes', `${DEFERRED_NOTE_WORDS.toUpperCase()} ${GONE}`],
  ['a second id, still open', `${DEFERRED_NOTE_WORDS} ${GONE}, deferred ${STEM}`],
  ['a real question after it', `${DEFERRED_NOTE_WORDS} ${GONE}; may I also delete the old bucket? [yes | no]`],
  ['text before it', `ลบได้ไหม ${DEFERRED_NOTE_WORDS} ${GONE}`],
  ['a question in its "(…)"', `${DEFERRED_NOTE_WORDS} ${GONE} (or cancel?)`],
  ['choices after it', `${DEFERRED_NOTE_WORDS} ${GONE} (git push of fix/demo) [รอ | ยกเลิก]`],
  ['one choice after it', `${DEFERRED_NOTE_WORDS} ${GONE} [รอได้]`],
  ['choices in the real item form', `${DEFERRED_NOTE_WORDS} ${GONE} (git push of chore/demo-trim) [รอ | ยกเลิก]`],
  ['an approval choice and another', `${DEFERRED_NOTE_WORDS} ${GONE} (git push of fix/demo) [allow | ยกเลิก]`],
  ['a question in its comma tail', `${DEFERRED_NOTE_WORDS} ${GONE}, push it again?`],
  ['a full-width question mark in its comma tail', `${DEFERRED_NOTE_WORDS} ${GONE}, push it again？`],
  ['a word, not a comma or "(", after the id', `${DEFERRED_NOTE_WORDS} ${GONE} then delete the branch`],
] as const) test(`a note with ${what} stays, a request it names gone`, async ($, on) => {
  world(on, { ...workers(), ...asking(line), ...request(W3) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain(line.split(/[;,(\[]/)[0]!.trim())
  await ui.unmount()
})

for (const [what, id, tail, mark = ''] of [
  ['a longer id', '17934711609631-31327', ' (git push of fix/demo)'],
  ['one level of parens in its "(…)"', GONE, ' (git push of feat(x))'],
  ['a full stop after it', GONE, ' (git push of fix/demo).'],
  // The owner's stuck item as a worker writes it (#689, master review round 3): an empty "[]" ends it.
  ['an empty "[]" after it, the real item form', GONE, ' (git push of chore/demo-trim) []'],
  ['an empty "[ ]" and no "(…)"', GONE, ' [ ]'],
  // Master review round 4: forms workers wrote, from the transcripts (mockup ids and branches).
  ['a comma tail, the real lease-push form', GONE, ', the lease push of fix/demo at 0a1b2c3 []'],
  ['a comma tail and an approval mark', GONE, ', the lease push of fix/demo at 0a1b2c3 []', '[อนุมัติ] '],
  ['approval choices, as map.mjs makes workers add', GONE, ' (git push of fix/demo) [allow | deny]', '[อนุมัติ] '],
  ['Thai approval choices in another order', GONE, ' (git push of fix/demo) [รอ | ปฏิเสธ | อนุญาต]'],
  ['approval choices in other letter cases', GONE, ' [Approve | HOLD | Deny]'],
  ['a full stop after its empty "[]"', GONE, ' (git push of fix/demo) [].'],
  ['a full stop before its empty "[]"', GONE, ' (git push of fix/demo). []'],
] as const) test(`a note with ${what} whose request is gone goes`, async ($, on) => {
  world(on, { ...workers(), ...asking(`${mark}${DEFERRED_NOTE_WORDS} ${id}${tail}`), ...request(W3) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain(`${DEFERRED_NOTE_WORDS} ${id}`)
  await ui.unmount()
})

// Master review round 2: a typed @worker reply reads the queue too, so a hidden approval note is no open approval.
for (const open of [true, false]) test(`a typed reply to a busy worker ${open ? 'is' : 'is not'} told of an approval-marked deferred note whose request is ${open ? 'open' : 'gone'}`, async ($, on) => {
  const w = world(on, { ...BG_WORKERS(), ...CLAUDE_BIN, ...asking(`[อนุมัติ] ${NOTE}`), ...(open ? request(W3) : {}) }, { agents: [AGENTS[0], BUSY_W3] })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await $.prompt.submit({ text: '@worker-3 เช็ค CI ด้วย' })
  if (open) expect(w.toasts.at(-1)).toMatch(/มีคำขออนุมัติค้างอยู่/)
  else expect(w.toasts.join('\n')).not.toMatch(/มีคำขออนุมัติค้างอยู่/)
  await ui.unmount()
})

// Master review round 2: the owner's dismissal of a note hidden as done is kept, so a failed listing does not draw it again.
test('a dismissed deferred note stays dismissed through its hiding and a later failed queue listing', async ($, on) => {
  const w = world(on, { ...workers(), ...asking(NOTE) })
  w.store.set('masterPaneDismissed', [[`q\n${KEY}`, NOW + 60_000]])
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  for (let i = 0; i < 3; i++) await w.clock.advance(1_000)
  w.live.failPaths.add(QUEUE)
  for (let i = 0; i < 2; i++) await w.clock.advance(1_000)
  expect(await shown(ui)).toBe(false)
  expect(JSON.stringify(w.store.get('masterPaneDismissed'))).toContain(STEM)
  await ui.unmount()
})
