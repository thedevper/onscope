// The plugin's one status line, shared: $.ui.status keeps one line per plugin and each call
// replaces it, so the band's save mark and the master pane's waiting count are parts of one line,
// joined in a fixed order. Each mod sets only its own part; the line is written only when it changed.
import type { EngineInterface } from 'claude-code'

const ORDER = ['goal', 'save', 'master'] as const
type Part = (typeof ORDER)[number]

const parts = new Map<Part, string>()
let shown: string | null = null // nothing written since this load: the first call always writes

// One part, or several at once (one write, no half-updated line in between).
export function setStatus($: Pick<EngineInterface, 'ui'>, part: Part | Partial<Record<Part, string | undefined>>, text?: string) {
  for (const [p, t] of Object.entries(typeof part === 'string' ? { [part]: text } : part) as [Part, string | undefined][]) {
    if (t) parts.set(p, t)
    else parts.delete(p)
  }
  const line = ORDER.map(p => parts.get(p)).filter(Boolean).join(' · ')
  if (line === shown) return
  shown = line
  $.ui.status(line || undefined)
}
