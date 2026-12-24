// #1327: the finished PRs held for the owner's word, drawn in the master pane. worker.mjs --hold writes D/ready.json
// (docs/formats.md, "ready.json"); a row with `ready` is one of them. Whether it still merges cleanly is GitHub's to say, so
// worker.mjs --ready says it, not this box. Hidden and control characters are removed (lib/requests.ts clean), a long line is
// cut, and at most MAX_READY are drawn, the rest counted.
import { clean } from './requests'

export const READY_FILE = 'ready.json'
export const MAX_READY = 20
export const MAX_READY_LINE = 160 // characters drawn of one PR

const text = (v: unknown) => clean(typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim()

// One line per held PR, or undefined for a file that is not the one --hold writes: the pane says so, never "none".
export const readyOf = (file: string): string[] | undefined => {
  try {
    const { tasks } = JSON.parse(file) as { tasks?: unknown }
    if (!Array.isArray(tasks)) return undefined
    return (tasks as { ready?: Record<string, unknown> }[]).flatMap(({ ready: r }) => {
      if (!r) return []
      const at = Date.parse(String(r.at))
      const day = Number.isNaN(at) ? '' : ` (รอตั้งแต่ ${new Date(at).toLocaleDateString('sv')})`
      const line = [...`${text(r.worker)} PR #${Number(r.pr)} ${text(r.repo)}: ${text(r.line)}`]
      return [`${line.length > MAX_READY_LINE ? `${line.slice(0, MAX_READY_LINE - 1).join('')}…` : line.join('')}${day}`]
    })
  } catch {
    return undefined
  }
}
