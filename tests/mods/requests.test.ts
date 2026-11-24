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

test('a waiting request with a .decision beside it is still drawn: only a deferred one is left out', async ($, on) => {
  world(on, { ...queue(), [`${QUEUE}/1793471170000-4242.decision`]: { text: `allow ${NONCE}`, mtimeMs: NOW } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('npm run lint')
  await ui.unmount()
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

test('the pane draws no card for a deferred request already decided, and still draws the open one', async ($, on) => {
  world(on, { ...queue(), [`${QUEUE}/1793471160963-31327.decision`]: { text: `allow ${NONCE}`, mtimeMs: NOW } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = await texts(ui)
  expect(all).not.toContain('npm test -- --watch=false')
  expect(all).toContain('npm run lint')
  await ui.unmount()
})
