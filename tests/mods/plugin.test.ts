import { expect, mock, test } from 'claude-code/testing'

import { WALL_BASE_MS } from './helpers/wall'

// The other mod tests each load one mod alone (helpers/roots.mjs, #383); this one loads the plugin as it ships, its hooks
// module mods/index.tsx registering every mod, so a mod that index.tsx no longer registers, or that no longer loads
// beside the others, fails here: master-pane's command is registered and rm-trash denies a nested claude that skips permissions.
// band shows beside master-pane in status-line.test.tsx, which also loads the plugin as it ships. A module that does
// not load fails the first call on `$` with the engine's HooksError.
test('the plugin as it ships loads every mod: master-pane registers its command, rm-trash guards Bash', { timeoutMs: WALL_BASE_MS }, async ($, on) => {
  const commands: string[] = []
  const ran: string[] = []
  on('env.get', () => ({ value: undefined })) // no data dir: each mod starts with nothing to read
  mock.clock(on, { now: 0 })
  on('session.id', () => ({ value: 'sess-plugin' }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('session.cwd', () => ({ value: '/work/shop-demo-api' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('command.register', (_, e) => { commands.push(e.name); return { value: { command: e.name } } })
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify({ cwd: '/work/shop-demo-api', top: '/work/shop-demo-api', lines: { 'rm-trash': { value: 'ask', scope: 'global' } } }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('tool.call', (_, e: any) => { ran.push(e.command); return { result: {} } })
  await $.session.start({ cwd: '/work/shop-demo-api', surface: 'terminal', isInteractive: true })
  expect(commands).toContain('master-pane')
  expect(JSON.stringify(await $.tool.call({ tool: 'Bash', command: 'claude --dangerously-skip-permissions -p hi' }))).toContain('a nested claude may not skip permissions')
  expect(ran).toEqual([])
})
