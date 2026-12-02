// Destination band above the prompt (drafts/destination-band.md) and the 💾 save mark as this
// plugin's status line. It only reads the thread and journal files: no hook output, no model call.
//
// ## Deferred
// - The expanded band (drafts/destination-band.md: the whole destination plus what "done" means)
//   is not drawn; v1 shows the one-line band only.
// - The "(changed HH:MM)" suffix after a destination change is not shown; it needs the thread's
//   Decisions entry for the change, which v1 does not read.
import type { EngineInterface, Register, Timer } from 'claude-code'

import { setStatus } from './lib/status'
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

let shownValue: Band | null = null // what the draw shows: read by refresh, never by the draw (#753)
let poll: Timer | undefined // one per module load; a reload drops it and the next draw starts it again
let interactive: boolean | undefined // from session.start; unknown after a reload
let busyAt: number | undefined // when the refresh that runs started
let gen = 0
// #778: a refresh running this long is stuck (a read that never answers): the next one runs anyway, and the stuck one,
// should it answer later, changes nothing.
const BUSY_STUCK_MS = 2 * 60_000

// Redraws the band and re-pins the save mark only when either changed. Never two at once, unless one is stuck.
async function refresh($: EngineInterface) {
  const now = await $.clock.now()
  if (busyAt !== undefined && now - busyAt < BUSY_STUCK_MS) return
  busyAt = now
  const mine = ++gen
  try {
    const session = await $.session.id()
    const shown = await current($, session)
    if (mine !== gen) return
    if (JSON.stringify(shown) !== JSON.stringify(shownValue)) {
      shownValue = shown
      $.ui.invalidate('ui.render')
    }
    const saved = await savedAt($, session, shown?.domainDir)
    const mark = saved === undefined ? undefined : `💾 ${clockTime(saved)}`
    // Every refresh: the shared line writes only on a change, and always on its first call after a
    // load, so a reload clears a stale mark (mods/lib/status.ts).
    if (mine === gen) setStatus($, 'save', mark)
  } finally {
    if (mine === gen) busyAt = undefined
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
    // #778: another session's band (a /clear) is not drawn while this one's first read runs.
    // A refresh still reading the old session's files is superseded: its gen is no longer the last.
    busyAt = undefined
    gen++
    if (shownValue) {
      shownValue = null
      $.ui.invalidate('ui.render')
    }
    if (e.isInteractive) startPolling($)
    void refresh($).catch(() => undefined)
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    void refresh($).catch(() => undefined)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // #753: the draw awaits no engine call. Claude Code stalls every call for tens of seconds while it loads a big
    // transcript on resume; a draw held through it ran past its signal, and two such overruns unloaded the plugin.
    void startPollingIfInteractive($).catch(() => undefined)
    if (!shownValue || !poll) void refresh($).catch(() => undefined) // else the poll and turn.complete keep it current
    const shown = shownValue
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
