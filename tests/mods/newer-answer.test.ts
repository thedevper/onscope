import { expect, test } from 'claude-code/testing'

import { newerAnswer } from '../../mods/lib/wake'

// The pane kept a pressed answer at AT; the worker's transcript then got these lines (#420).
const AT = Date.parse('2026-11-01T10:15:00Z')
const prompt = (content: unknown, at = AT + 60_000, extra = {}) => JSON.stringify({ type: 'user', timestamp: new Date(at).toISOString(), ...extra, message: { role: 'user', content } })
const queued = (content: string, at = AT + 60_000) => JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date(at).toISOString(), content })
const tail = (...lines: string[]) => `${lines.join('\n')}\n`

test('a message that names another choice on its own is a newer answer', () => {
  expect(newerAnswer(tail(prompt('ตอบ: ไม่ push (final, supersedes push)')), { choice: 'push', at: AT }, ['ไม่ push'])).toEqual({ at: AT + 60_000, text: 'ตอบ: ไม่ push (final, supersedes push)' })
  expect(newerAnswer(tail(queued('ไม่')), { choice: 'ใช่', at: AT }, ['ไม่'])?.text).toBe('ไม่')
  // The worker's recommendation mark is not part of the choice as the owner writes it.
  expect(newerAnswer(tail(prompt('B')), { choice: 'A', at: AT }, ['B (แนะนำ)'])?.text).toBe('B')
})

test('another choice inside a longer word, Thai or Latin, is no answer', () => {
  // "ไม่" in "ยังไม่ได้" (not yet), "ไม่ push" in "ไม่ pushed": the kept answer still goes.
  expect(newerAnswer(tail(prompt('ยังไม่ได้ดูเลย')), { choice: 'ใช่', at: AT }, ['ไม่'])).toBeUndefined()
  expect(newerAnswer(tail(prompt('branch ไม่ pushed yet')), { choice: 'push', at: AT }, ['ไม่ push'])).toBeUndefined()
  // A line that starts with the longer word.
  expect(newerAnswer(tail(prompt('ไม่ได้ดูเลย')), { choice: 'ใช่', at: AT }, ['ไม่'])).toBeUndefined()
  expect(newerAnswer(tail(prompt('pushed it already')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeUndefined()
})

test('a message that only repeats the kept answer names none of the others', () => {
  // "ไม่ push" holds "push", the other choice; it is the kept answer itself.
  expect(newerAnswer(tail(prompt('ไม่ push')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeUndefined()
})

test('a message answers with the choice it starts with, bare or after a short label', () => {
  // Kept "push", the shorter one: "ไม่ push" first is newer, "push" first confirms the kept answer.
  expect(newerAnswer(tail(prompt('ตอบ: ไม่ push (final, supersedes push)')), { choice: 'push', at: AT }, ['ไม่ push'])).toBeDefined()
  expect(newerAnswer(tail(prompt('ตอบ: push (final, supersedes ไม่ push)')), { choice: 'push', at: AT }, ['ไม่ push'])).toBeUndefined()
  // Kept "ไม่ push", the longer one.
  expect(newerAnswer(tail(prompt('ตอบ: push (final, supersedes ไม่ push)')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeDefined()
  expect(newerAnswer(tail(prompt('ตอบ: ไม่ push (final, supersedes push)')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeUndefined()
  // The kept answer at the start of a longer choice is that choice, not the kept answer.
  expect(newerAnswer(tail(prompt('คลิปเดิม แต่ตัดต้น')), { choice: 'คลิปเดิม', at: AT }, ['คลิปเดิม แต่ตัดต้น'])).toBeDefined()
})

test('only a message after the press, from the owner or a peer, counts', () => {
  const s = { choice: 'push', at: AT }
  expect(newerAnswer(tail(prompt('ไม่ push', AT - 1)), s, ['ไม่ push'])).toBeUndefined() // before the press
  expect(newerAnswer(tail(prompt([{ type: 'tool_result', content: 'choices: push | ไม่ push' }])), s, ['ไม่ push'])).toBeUndefined()
  expect(newerAnswer(tail(prompt('ไม่ push', AT + 1, { isMeta: true })), s, ['ไม่ push'])).toBeUndefined()
  expect(newerAnswer(tail(JSON.stringify({ type: 'assistant', timestamp: new Date(AT + 1).toISOString(), message: { content: [{ type: 'text', text: 'ไม่ push' }] } })), s, ['ไม่ push'])).toBeUndefined()
  expect(newerAnswer(undefined, s, ['ไม่ push'])).toBeUndefined()
  expect(newerAnswer(tail(prompt('ไม่ push')), s, [])).toBeUndefined()
  expect(newerAnswer(tail(prompt('ไม่ push')), { choice: ' ', at: AT }, ['ไม่ push'])).toBeDefined() // an empty kept text ends
})

test('a choice only mentioned mid-sentence is no answer', () => {
  // A negation or a passing mention: the kept answer still goes, with its press time.
  expect(newerAnswer(tail(prompt('ไม่ต้อง push ตอนนี้ รอ CI ก่อน')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeUndefined()
  expect(newerAnswer(tail(prompt('ช่วยเช็คก่อนว่าไม่ push ไปแล้วจริงไหม')), { choice: 'push', at: AT }, ['ไม่ push'])).toBeUndefined()
  // On a line of its own, after a mention line, it answers.
  expect(newerAnswer(tail(prompt('คุยกับเจ้าของแล้ว\nตอบ: ไม่ push')), { choice: 'push', at: AT }, ['ไม่ push'])).toBeDefined()
  // A label of an @name and a question number.
  expect(newerAnswer(tail(prompt('@worker-3 Q2: ไม่ push')), { choice: 'push', at: AT }, ['ไม่ push'])).toBeDefined()
})

test('the kept choice is compared bare, and the pane\'s own sends to the worker never count', () => {
  // Kept "B (แนะนำ)": the master's "ตอบ: B" confirms it.
  expect(newerAnswer(tail(prompt('ตอบ: B')), { choice: 'B (แนะนำ)', at: AT }, ['A'])).toBeUndefined()
  // The pane's own answer "ไม่" to another question of the worker, plain or with its press time, answers that one.
  const mine = ['ไม่', 'ใช่']
  expect(newerAnswer(tail(prompt('ไม่')), { choice: 'ใช่', at: AT }, ['ไม่'], mine)).toBeUndefined()
  expect(newerAnswer(tail(prompt('ไม่ (กดใน master pane เมื่อ 10:15)')), { choice: 'ใช่', at: AT }, ['ไม่'], mine)).toBeUndefined()
  expect(newerAnswer(tail(prompt('ตอบ: ไม่')), { choice: 'ใช่', at: AT }, ['ไม่'], mine)).toBeDefined()
})

test('prose lines and a background task\'s notification are no answer, even when a line starts with a choice', () => {
  // A master note whose second line starts with the other choice: the kept "ไม่ push" still goes.
  expect(newerAnswer(tail(prompt('From the master: rebase first.\npush the docs fix after CI')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeUndefined()
  // A prefix ending in a colon that is no label.
  expect(newerAnswer(tail(prompt('Note: push the docs fix after CI')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeUndefined()
  // An @name alone is an address, no answer label: prose after it is no answer; a whole choice after it is one.
  expect(newerAnswer(tail(prompt('@worker-3 push the docs fix after CI')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeUndefined()
  expect(newerAnswer(tail(prompt('@worker-3: push the docs fix after CI')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeUndefined()
  expect(newerAnswer(tail(prompt('@worker-3 push')), { choice: 'ไม่ push', at: AT }, ['push'])?.text).toBe('@worker-3 push')
  expect(newerAnswer(tail(prompt('@worker-3 ตอบ: push (final)')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeDefined()
  // the master's own words after an address: a choice with a stop or a note in brackets still answers
  expect(newerAnswer(tail(prompt('@worker-3 push (final, supersedes ไม่ push)')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeDefined()
  expect(newerAnswer(tail(prompt('@worker-3 push.')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeDefined()
  expect(newerAnswer(tail(prompt('@worker-3 push (final) then rebase')), { choice: 'ไม่ push', at: AT }, ['push'])).toBeUndefined()
  // A task notification (a background job's output) that starts with a choice, or is only one.
  expect(newerAnswer(tail(prompt('ไม่ push จนกว่า CI ผ่าน', AT + 1, { origin: { kind: 'task-notification' } })), { choice: 'push', at: AT }, ['ไม่ push'])).toBeUndefined()
  expect(newerAnswer(tail(prompt('ไม่ push', AT + 1, { origin: { kind: 'task-notification' } })), { choice: 'push', at: AT }, ['ไม่ push'])).toBeUndefined()
  // The same words from the owner, or after a label, are one.
  expect(newerAnswer(tail(prompt('ไม่ push', AT + 1, { origin: { kind: 'human' } })), { choice: 'push', at: AT }, ['ไม่ push'])).toBeDefined()
  expect(newerAnswer(tail(prompt('answer: ไม่ push')), { choice: 'push', at: AT }, ['ไม่ push'])).toBeDefined()
})

test('the master\'s approval relay answers with its pick', () => {
  // worker.mjs --approve: "Not approved: …\n\n[อนุมัติ] <question> → <pick>".
  const relay = (pick: string) => `Not approved: a no from the master chat, recorded by worker.mjs --approve at 10:16, id q-1 (check it: node worker.mjs --approved worker-3 q-1):\n\n[อนุมัติ] push branch fix/x ไป origin? → ${pick}`
  expect(newerAnswer(tail(prompt(relay('ไม่'))), { choice: 'อนุมัติ', at: AT }, ['ไม่'])?.text).toBe(relay('ไม่'))
  expect(newerAnswer(tail(prompt(relay('อนุมัติ'))), { choice: 'อนุมัติ', at: AT }, ['ไม่'])).toBeUndefined()
  // An arrow in prose is no relay.
  expect(newerAnswer(tail(prompt('the flow: build → ไม่')), { choice: 'อนุมัติ', at: AT }, ['ไม่'])).toBeUndefined()
})
