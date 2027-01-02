// `orca plugin test plugins/orca-bridge/panel` runs this in Node with Orca's own runtime and checks (#617). It is .jsx, not
// .tsx: onscope's mod-test kit runs every *.test.ts(x) in the repo, and this file needs Orca's `orca/testing`.
// The worker's rules are tested in tests/orca-bridge/panel.test.mjs; this checks what the panel draws.
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

const STATE = {
  ok: true,
  workers: [
    {
      name: 'worker-1',
      state: 'busy',
      check: '⏳ tests',
      next: 'write the tests',
      questions: [
        { kind: 'approval', text: '[อนุมัติ] Push to main? [yes | no]' },
        { kind: 'review', text: '[รีวิว] Kept the old name [keep | rename]' }
      ]
    }
  ],
  requests: [{ worker: 'worker-1', tool: 'Bash', subject: 'npm publish', cwd: '/w', expiresMs: Date.now() + 60_000, expired: false }],
  decisions: ['choose a host'],
  more: 0,
  messages: [{ from: 'worker-1', at: '2026-11-25T10:00:00Z', text: 'PR opened', read: false }]
}

test('draws the master pane\'s parts, read-only: no button, each request answered at the master', async () => {
  const host = mockHost({ requests: { refresh: () => ({ ok: true }) } })
  const view = await mount(panel, { host })
  await view.post('state', STATE)
  for (const words of ['npm publish', '[อนุมัติ] Push to main? [yes | no]', '• choose a host', 'write the tests', 'PR opened', 'worker-1: [รีวิว] Kept the old name [keep | rename]', 'พิมพ์ตอบที่แท็บ master'])
    assert.ok(view.find({ text: new RegExp(words.replace(/[[\]|?.]/g, '\\$&')) }), words)
  assert.deepEqual(view.findAll({ role: 'button' }), [], 'the panel only shows (owner, 2026-11-25)')
  await view.post('state', { ...STATE, requests: [{ ...STATE.requests[0], expired: true }, { error: 'คำขอไม่มี nonce ที่ถูกต้อง' }] })
  assert.ok(view.find({ text: /คำขอไม่มี nonce ที่ถูกต้อง/ }))
  // The expired card asks for no typed answer: a yes cannot revive a request denied unanswered.
  assert.equal(view.findAll({ text: 'หมดเวลาแล้ว worker ต้องขอใหม่' }).length, 1)
  assert.equal(view.findAll({ text: 'พิมพ์ตอบที่แท็บ master ก่อนหมดเวลา' }).length, 1, 'only before the end')
  assert.equal(view.findAll({ text: /^พิมพ์ตอบที่แท็บ master$/ }).length, 1, 'the unreadable card')
  assert.deepEqual(view.findAll({ role: 'button' }), [])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('says why when onscope is not set up', async () => {
  const host = mockHost({ requests: { refresh: () => ({ ok: true }) } })
  const view = await mount(panel, { host })
  await view.post('state', { ok: false, why: 'ยังไม่ได้ตั้ง onscope master บนเครื่องนี้' })
  assert.ok(view.find({ text: /ยังไม่ได้ตั้ง onscope master/ }))
  assert.deepEqual(view.findAll({ role: 'button' }), [])
  await view.unmount()
})
