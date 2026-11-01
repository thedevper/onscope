// Destination band above the prompt (drafts/destination-band.md) and the 💾 save mark as this
// plugin's status line. It only reads the thread and journal files: no hook output, no model call.
import type { EngineInterface, Register } from 'claude-code'

import { checkMark, clockTime, savedAt, sessionThread } from './lib/threads'

type Band = { destination: string; parked: number; check: '⏳' | '✅' | '⚠️'; domainDir: string }

const NARROW = 80 // below this many columns, only 🎯 and ~40 characters
const CUT = 40
const POLL_MS = 5_000
const CHECK_COLOR = { '⏳': 'subtle', '✅': 'success', '⚠️': 'warning' } as const // theme keys: follow the user's theme

const cut = (text: string, n: number) => {
  const chars = [...text]
  return chars.length > n ? `${chars.slice(0, n - 1).join('')}…` : text
}

// What the band draws, read from the files each time (the reader caches by mtime), so a reload
// of the mod loses nothing. No $.state: that would need a types contract in plugin.json.
async function current($: EngineInterface): Promise<Band | null> {
  const thread = await sessionThread($, await $.session.id())
  if (!thread) return null
  return { destination: thread.destination, parked: thread.parked, check: checkMark(thread.check), domainDir: thread.domainDir }
}

let shownBand = 'null'
let shownMark: string | undefined

// Polled: redraws the band and re-pins the save mark only when either changed.
async function refresh($: EngineInterface) {
  const shown = await current($)
  if (JSON.stringify(shown) !== shownBand) {
    shownBand = JSON.stringify(shown)
    $.ui.invalidate('ui.render')
  }
  const saved = await savedAt($, shown?.domainDir, await $.clock.now())
  const mark = saved === undefined ? undefined : `💾 ${clockTime(saved)}`
  if (mark !== shownMark) {
    shownMark = mark
    $.ui.status(mark)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await refresh($).catch(() => undefined)
    $.clock.every(POLL_MS, () => refresh($).catch(() => undefined))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    await refresh($).catch(() => undefined)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const shown = await current($).catch(() => null)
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
          🎯 {shown.destination}
          <Text color="subtle"> · 🅿 {shown.parked} · </Text>
          <Text color={CHECK_COLOR[shown.check]}>{shown.check}</Text>
        </Text>
      </Box>
    )
  })
}
