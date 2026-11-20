import { expect, test } from 'claude-code/testing'

import { movedIn, ringOf } from '../../mods/lib/focus'

// A drawn tree as the pane's ui.render hook returns it: elements carry their key in props and their children in
// children (or props.children); Text and Box hold no stop of the ring.
const el = (type: string, key?: string, ...children: unknown[]) => ({ type, props: key ? { key } : {}, children })

test('the ring is the keys of the Buttons, Inputs and Selects drawn, in document order, wherever they nest', () => {
  const tree = el('Box', undefined,
    el('Text', undefined, 'รอคุณ 2'),
    el('Box', 'q', el('Button', 'ans-worker-2-0'), el('Button', 'ans-worker-2-1'), [el('Input', 'other-worker-2')]),
    { type: 'Box', props: { children: [el('Select', 'view'), el('Text', 'note')] } },
    el('Button', undefined))
  expect(ringOf(tree)).toEqual(['ans-worker-2-0', 'ans-worker-2-1', 'other-worker-2', 'view'])
})

test('the held key is focused again only when a drawing moved its place in the ring', () => {
  const was = ['parked', 'ans-worker-2-0', 'ans-worker-2-1']
  // A request drawn above it: the same index now names allow-…, so the focus goes back to its key.
  expect(movedIn(was, ['parked', 'allow-1', 'deny-1', 'ans-worker-2-0', 'ans-worker-2-1'], 'ans-worker-2-0')).toBe('ans-worker-2-0')
  // One drawn below: its place is the same and nothing moves.
  expect(movedIn(was, [...was, 'allow-1', 'deny-1'], 'ans-worker-2-0')).toBeUndefined()
  // The held key gone (answered, closed) is left to the engine; nothing held, nothing to move.
  expect(movedIn(was, ['parked', 'ans-worker-3-0'], 'ans-worker-2-0')).toBeUndefined()
  expect(movedIn(was, ['allow-1', ...was], undefined)).toBeUndefined()
  // A key first seen in this drawing was never held by place.
  expect(movedIn([], ['allow-1', 'ans-worker-2-0'], 'ans-worker-2-0')).toBeUndefined()
})
