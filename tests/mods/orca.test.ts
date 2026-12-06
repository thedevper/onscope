import { expect, test } from 'claude-code/testing'

import { inOrca } from '../../mods/lib/orca'

const envOf = (vars: Record<string, string | undefined>) => ({ env: { get: async (k: string) => vars[k] } }) as never

// #913: a pane with no TERM_PROGRAM and a chat or agent mark is an Orca session (the marks worker.mjs reads too); a plain
// terminal, or a tmux that kept the marks but sets its own TERM_PROGRAM, is not.
test('inOrca reads an Orca tab, a chat mark with no TERM_PROGRAM, an agent pane; not a plain terminal', async () => {
  for (const vars of [{ TERM_PROGRAM: 'Orca' }, { CLAUDE_CODE_ENTRYPOINT: 'orca' }, { ORCA_STRUCTURED_SESSION: '1' }, { ORCA_AGENT_PANE: 'pane-1' }])
    expect(await inOrca(envOf(vars)), JSON.stringify(vars)).toBe(true)
  for (const vars of [{}, { TERM_PROGRAM: 'Apple_Terminal' }, { TERM_PROGRAM: 'tmux', CLAUDE_CODE_ENTRYPOINT: 'orca' }])
    expect(await inOrca(envOf(vars)), JSON.stringify(vars)).toBe(false)
})
