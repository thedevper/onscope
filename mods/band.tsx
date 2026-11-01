// Destination band above the prompt (drafts/destination-band.md) and the 💾 save mark as this
// plugin's status line. It only reads the thread and journal files: no hook output, no model call.
//
// ## Deferred
// - The expanded band (drafts/destination-band.md: the whole destination plus what "done" means)
//   is not drawn; v1 shows the one-line band only.
// - The "(changed HH:MM)" suffix after a destination change is not shown; it needs the thread's
//   Decisions entry for the change, which v1 does not read.
//
// ## Integration (applied by the integrator; M3 owns none of these files)
// - mods/index.tsx, the one hooks module:
//     // The plugin's one hooks module (hooks/hooks.json names it under "modules"). Each mod exports
//     // its own register; this file only calls them in turn.
//     import type { Register } from 'claude-code'
//
//     import { register as band } from './band'
//
//     export const register: Register = (on, options) => {
//       band(on, options)
//     }
// - hooks/hooks.json, a top-level key beside "hooks": "modules": ["../mods/index.tsx"]
// - package.json "scripts": "test:mods": "claude plugin test ."
// - mods/lib/paths.ts and M4's mods/lib/data-dir.ts hold the same dataDir rule, to be merged into
//   one file; threads.ts imports { dataDir } from './paths'.
import type { EngineInterface, Register, Timer } from 'claude-code'

import { checkMark, clockTime, latestThreadForSession, savedAt } from './lib/threads'

type Band = { destination: string; parked: number; check: '⏳' | '✅' | '⚠️'; domainDir: string }

const NARROW = 80 // below this many columns, only 🎯 and ~40 characters
const CUT = 40
const POLL_MS = 5_000
const CHECK_COLOR = { '⏳': 'subtle', '✅': 'success', '⚠️': 'warning' } as const // theme keys: follow the user's theme

const cut = (text: string, n: number) => {
  const chars = [...text]
  return chars.length > n ? `${chars.slice(0, Math.max(0, n - 1)).join('')}…` : text
}
// Terminal cells, roughly: emoji take two, a variation selector none.
const cells = (text: string) =>
  [...text].reduce((sum, ch) => sum + (ch === '\uFE0F' ? 0 : (ch.codePointAt(0) ?? 0) >= 0x2300 ? 2 : 1), 0)

// What the band draws, read from the files each time (the reader caches by mtime), so a reload
// of the mod loses nothing. No $.state: that would need a types contract in plugin.json.
async function current($: EngineInterface, session: string): Promise<Band | null> {
  const thread = await latestThreadForSession($, session)
  if (!thread) return null
  return { destination: thread.destination, parked: thread.parked, check: checkMark(thread.check), domainDir: thread.domainDir }
}

let shownBand = 'null'
let shownMark: string | undefined
let poll: Timer | undefined // one per module load; a reload drops it and the next draw starts it again
let interactive: boolean | undefined // from session.start; unknown after a reload
let busy = false

// Redraws the band and re-pins the save mark only when either changed. Never two at once.
async function refresh($: EngineInterface) {
  if (busy) return
  busy = true
  try {
    await refreshNow($)
  } finally {
    busy = false
  }
}

async function refreshNow($: EngineInterface) {
  const session = await $.session.id()
  const shown = await current($, session)
  if (JSON.stringify(shown) !== shownBand) {
    shownBand = JSON.stringify(shown)
    $.ui.invalidate('ui.render')
  }
  const saved = await savedAt($, session, shown?.domainDir)
  const mark = saved === undefined ? undefined : `💾 ${clockTime(saved)}`
  if (mark !== shownMark) {
    shownMark = mark
    $.ui.status(mark)
  }
}

// Started from session.start in an interactive session, or from the first band drawn (after a
// reload no session.start comes). Never in a non-interactive session: one session.start said so,
// or, after a reload, the session draws on no surface (a -p run or the SDK).
function startPolling($: EngineInterface) {
  poll ??= $.clock.every(POLL_MS, () => void refresh($).catch(() => undefined))
}

async function startPollingIfInteractive($: EngineInterface) {
  if (poll || interactive === false) return
  if (interactive || (await $.session.surfaces()).length > 0) startPolling($)
}

export const register: Register = on => {
  on('session.start', ($, e, next) => {
    interactive = e.isInteractive
    if (e.isInteractive) startPolling($)
    void refresh($).catch(() => undefined)
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    void refresh($).catch(() => undefined)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    await startPollingIfInteractive($).catch(() => undefined)
    const shown = await $.session.id().then(session => current($, session)).catch(() => null)
    if (!shown || e.props.hasSurvey) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    if (e.props.bodyColumns < NARROW) {
      return (
        <Box>
          <Text wrap="truncate-end">🎯 {cut(shown.destination, CUT)}</Text>
        </Box>
      )
    }
    return (
      <Box>
        <Text wrap="truncate-end">
          🎯 {cut(shown.destination, e.props.bodyColumns - cells(`🎯  · 🅿 ${shown.parked} · ${shown.check}`))}
          <Text color="subtle"> · 🅿 {shown.parked} · </Text>
          <Text color={CHECK_COLOR[shown.check]}>{shown.check}</Text>
        </Text>
      </Box>
    )
  })
}
