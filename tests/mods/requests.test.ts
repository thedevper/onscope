import { expect } from 'claude-code/testing'
import { parseRequest } from '../../mods/lib/requests'
import type { Request } from '../../mods/lib/requests'
import { QUEUE, NOW, NONCE, START, request, workers, threads, world, texts, pane, test } from './helpers/master-pane-world'

// #679: a push the switch would let run but the own-branch checks refused shows why on its card.
test('a request the broker queued with pushAsks shows the reason on its card; one without shows none', async ($, on) => {
  const parse = (o = {}) => parseRequest('1793471160963-31327', Object.values(request(o))[0]!.text) as Request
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
