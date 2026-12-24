import { expect, test } from 'claude-code/testing'

import { MAX_READY_LINE, readyOf } from '../../mods/lib/ready'

const held = (ready: object) => JSON.stringify({ version: 1, tasks: [{ id: 'a-1' }, { id: 'a-2', ready }] })
const refund = { worker: 'refund', pr: 12, repo: 'demo-api', line: 'a customer can ask for a refund', at: '2026-01-02T12:00:00.000Z' }

test('a row with a finished PR is one line; a row without one is none', () => {
  expect(readyOf(held(refund))).toEqual(['refund PR #12 demo-api: a customer can ask for a refund (รอตั้งแต่ 2026-01-02)'])
  expect(readyOf('{"tasks":[]}')).toEqual([])
})

test('its text is cleaned and cut, never inside an emoji', () => {
  expect(readyOf(held({ ...refund, line: 'a\u202e\n\u001b[31m refund' }))![0]).not.toMatch(/[\u202e\n\u001b]/)
  const [line] = readyOf(held({ ...refund, line: '😀'.repeat(400), at: 'x' }))!
  expect([...line!].length).toBe(MAX_READY_LINE)
  expect(line!.endsWith('😀…')).toBe(true)
})

test('a file that is not the one --hold writes is undefined, never an empty list', () => {
  for (const text of ['', '{', '[]', '{}', '{"tasks":1}', '{"tasks":[null]}']) expect(readyOf(text)).toBe(undefined)
})
