// #439: the terminal Pane (Claude Code 2.1.329) holds its focus by place in the ring (the Buttons, Inputs and Selects
// a drawing holds, in order), not by key, and keeps the held one in view. A button drawn or gone above the held one
// moves the selection onto another item, and the view with it. The pane keeps each drawing's ring and, when the held
// key's place moved, puts the focus back on that key.

const FOCUSABLE = new Set(['Button', 'Input', 'Select'])

// The keys of a drawn tree's focus ring, in document order, as the engine builds it.
export const ringOf = (n: unknown): string[] => {
  if (Array.isArray(n)) return n.flatMap(ringOf)
  if (!n || typeof n !== 'object') return []
  const el = n as { type?: unknown; props?: { key?: unknown; children?: unknown }; children?: unknown }
  if (typeof el.type === 'string' && FOCUSABLE.has(el.type)) return typeof el.props?.key === 'string' ? [el.props.key] : []
  return ringOf(el.children ?? el.props?.children)
}

// The held key to focus again after a drawing: it was in the last ring and is in this one, at another place.
// A key gone is left alone (the engine's place then falls on what came in after it).
export const movedIn = (was: string[], now: string[], held: string | undefined): string | undefined => {
  if (held === undefined) return undefined
  const i = was.indexOf(held), j = now.indexOf(held)
  return i >= 0 && j >= 0 && i !== j ? held : undefined
}
