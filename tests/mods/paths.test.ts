import { expect, test } from 'claude-code/testing'

import { keepAt } from '../../mods/lib/paths'

// Master review 6: the pane's transcript cache dropped its oldest key whenever it was full, a key already kept included.
test('keepAt drops the oldest key only for a new key past the limit; a kept key takes its new value alone', () => {
  const m = new Map([['a', 1], ['b', 2], ['c', 3]])
  keepAt(m, 'b', 20, 3)
  expect([...m]).toEqual([['a', 1], ['b', 20], ['c', 3]])
  keepAt(m, 'd', 4, 3)
  expect([...m]).toEqual([['b', 20], ['c', 3], ['d', 4]])
  keepAt(m, 'e', 5, 5)
  expect(m.size).toBe(4)
})
