import { expect } from 'claude-code/testing'
import { parseRequest } from '../../mods/lib/requests'
import type { Request } from '../../mods/lib/requests'
import { QUEUE, NOW, NONCE, START, request, workers, threads, world, texts, pane, test } from './helpers/master-pane-world'

// #571: a deferred request the owner answered (its .decision beside it) waits in the queue for its worker's rerun; the
// pane draws no card for it, so the owner never presses a decided request again.
const DEFERRED = { deferred: new Date(NOW - 60_000).toISOString(), expires: new Date(NOW + 86_000_000).toISOString() }
const queue = () => ({ ...request(DEFERRED), ...request({ input: { command: 'npm run lint' } }, '1793471170000-4242'), ...workers(), ...threads() })

test('a request is read as deferred only when the broker wrote its deferred time', async () => {
  const parse = (o = {}) => parseRequest('1793471160963-31327', Object.values(request(o))[0].text) as Request
  expect(parse(DEFERRED).deferred).toBe(true)
  expect(parse().deferred).toBeUndefined()
  expect(parse({ deferred: true }).deferred).toBeUndefined()
})

test('the pane draws a deferred request the owner has not answered', async ($, on) => {
  world(on, queue())
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = await texts(ui)
  expect(all).toContain('npm test -- --watch=false')
  expect(all).toContain('npm run lint')
  await ui.unmount()
})

// #655: a .decision beside a request means decided, deferred or not (one not deferred: master-pane-8.test.tsx).
test('the pane draws no card for a deferred request already decided, and still draws the open one', async ($, on) => {
  world(on, { ...queue(), [`${QUEUE}/1793471160963-31327.decision`]: { text: `allow ${NONCE}`, mtimeMs: NOW } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = await texts(ui)
  expect(all).not.toContain('npm test -- --watch=false')
  expect(all).toContain('npm run lint')
  await ui.unmount()
})

// #679: a push the switch would let run but the own-branch checks refused shows why on its card.
test('a request the broker queued with pushAsks shows the reason on its card; one without shows none', async ($, on) => {
  const parse = (o = {}) => parseRequest('1793471160963-31327', Object.values(request(o))[0].text) as Request
  expect(parse({ pushAsks: 'x' }).pushAsks).toBe('x')
  expect(parse({ pushAsks: 7 }).pushAsks).toBeUndefined()
  expect(parse({ pushAsks: 'a\u009b2Jb' }).pushAsks).toBe('a2Jb')
  world(on, { ...request({ input: { command: 'git push origin fix/demo' }, pushAsks: 'branch fix/demo tracks origin/main (upstream of another name): run git branch --unset-upstream' }), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = await texts(ui)
  expect(all).toContain('ทำไมถาม push: branch fix/demo tracks origin/main (upstream of another name): run git branch --unset-upstream')
  await ui.unmount()
})
