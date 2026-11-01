// Invented thread and journal files in the docs/formats.md shapes, laid out under a fake data dir.
// `files` maps an absolute path to its text and modification time; directories are implied.

// The config dir the tests point CLAUDE_CONFIG_DIR at, and the onscope data dir inside it.
export const CONFIG = '/fake-config'
export const DATA = `${CONFIG}/onscope`
export const SESSION = 'sess-a'

// Local times, so the expected `HH:MM` does not depend on the zone the tests run in.
export const NOW = new Date(2026, 9, 31, 15, 0).getTime()
export const SAVED = new Date(2026, 9, 31, 14, 5).getTime()
export const YESTERDAY_SAVED = new Date(2026, 9, 30, 18, 0).getTime()
export const OTHER_SAVED = new Date(2026, 9, 31, 14, 30).getTime() // another session, later than ours

export const thread = (o: { session: string; dest: string; check: string; parked: string[] }) => `---
id: thread:refund-flow
domain: shop-demo
status: in-progress        # in-progress | waiting | done | parked
session: ${o.session}
nodes: [table:orders, service:payment]
updated: 2026-10-31T14:02
waiting_on_owner: null
---
# Refund flow
**Destination:** ${o.dest}
**Check:** ${o.check}

## Next
- Add the approve button in admin.
- Wire it to the refunds endpoint.

## Parked
${o.parked.map(p => `- ${p}`).join('\n')}

## Blockers
- none
`

export type Files = Record<string, { text: string; mtimeMs: number }>

export const LONG_DEST = 'a customer can request a refund, and admin approves it in one click'

export const threadsIn = (data: string): Files => ({
  [`${data}/domains/shop-demo/threads/refund-flow.md`]: {
    text: thread({
      session: SESSION,
      dest: LONG_DEST,
      check: '⏳',
      parked: ['Partial refunds (card: abcd)', 'Refund by store credit'],
    }),
    mtimeMs: NOW - 60_000,
  },
  [`${data}/domains/shop-demo/threads/checkout.md`]: {
    text: thread({ session: 'sess-other', dest: 'new checkout page', check: '✅', parked: [] }),
    mtimeMs: NOW - 30_000,
  },
  // Journal files are per session: journal/<date>-<sessionSlug>.md (scripts/journal.mjs in M2).
  [`${data}/domains/shop-demo/journal/2026-10-30-${SESSION}.md`]: { text: '18:00 end\n', mtimeMs: YESTERDAY_SAVED },
  [`${data}/domains/shop-demo/journal/2026-10-31-${SESSION}.md`]: { text: '14:05 commit  a1b2c3d add approve button\n', mtimeMs: SAVED },
  [`${data}/domains/shop-demo/journal/2026-10-31-sess-other.md`]: { text: '14:30 prompt  other work\n', mtimeMs: OTHER_SAVED },
})

export const base = (): Files => threadsIn(DATA)
