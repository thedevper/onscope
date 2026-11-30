import { expect, test } from 'claude-code/testing'

import { header, oneLine, STORE_KEY, summary } from '../../mods/compact-tools.tsx'

// A Bash call as the terminal hands its row and its result to the mod; `engine` stands for what the engine draws.
const INPUT = { command: 'npm test -- --grep "cart total"\nnpm run lint', description: 'Run the cart tests' }
const OUTPUT = { stdout: 'ok 1 cart total\nok 2 cart tax', stderr: '', interrupted: false }
let ids = 0
const id = () => `toolu_${++ids}`
const use = (p: Record<string, unknown> = {}) => ({ tool_use_id: id(), tool: 'Bash', input: INPUT, isRunning: false, isErrored: false, isInterrupted: false, isExpanded: false, output: OUTPUT, ...p })
const result = (p: Record<string, unknown> = {}) => ({ tool_use_id: id(), tool: 'Bash', output: OUTPUT, isErrored: false, isExpanded: false, ...p })

// `store.get` answers from `stored`, or as `get` says when given (a read that never lands, or lands later).
function engine(on: any, stored: Map<string, unknown> = new Map(), get?: () => unknown) {
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{`ENGINE ${e.component}`}</Text>
  })
  on('store.get', (_: any, e: any) => (get ? get() : { value: stored.get(e.key) }))
  on('store.set', (_: any, e: any) => (stored.set(e.key, e.value), { value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  return stored
}

const texts = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((t: any) => t.text)
const mount = ($: any, component: 'ToolUse' | 'ToolResult', props: Record<string, unknown>, surface = 'terminal') =>
  $.ui.mount({ plugin: 'onscope', surface, component, requestId: 'r', props: (component === 'ToolUse' ? use : result)(props), viewport: { columns: 60, rows: 30 } })
const draw = async ($: any, component: 'ToolUse' | 'ToolResult', props: Record<string, unknown> = {}, surface?: string) => {
  const ui = await mount($, component, props, surface)
  const out = await texts(ui)
  await ui.unmount()
  return out
}
// The first draw starts the switch's read and draws as the engine does; the rows after it lands are the mod's.
const settle = async ($: any) => {
  await draw($, 'ToolUse')
  await new Promise(r => setTimeout(r, 0))
}
const ROW = '⏺ Bash · Run the cart tests'

test('a finished call draws one dim line: the tool and its description, not the command', async ($, on) => {
  engine(on)
  await settle($)
  const ui = await mount($, 'ToolUse', {})
  const line = await ui.find({ type: 'Text' })
  expect(line?.text).toBe(ROW)
  expect(line?.props.dimColor).toBe(true)
  expect(await texts(ui)).toEqual([ROW])
  await ui.unmount()
})

test("the call's output draws nothing", async ($, on) => {
  engine(on)
  await settle($)
  expect(await draw($, 'ToolResult')).toEqual([])
})

test('a store read that never answers holds no draw: rows draw as the engine draws them', async ($, on) => {
  engine(on, new Map(), () => new Promise(() => {}))
  expect(await draw($, 'ToolUse')).toEqual(['ENGINE ToolUse'])
  await new Promise(r => setTimeout(r, 0))
  expect(await draw($, 'ToolUse')).toEqual(['ENGINE ToolUse'])
  expect(await draw($, 'ToolResult')).toEqual(['ENGINE ToolResult'])
})

test('ctrl+o (expanded), an error and an interrupt draw the engine row and output in full', async ($, on) => {
  engine(on)
  await settle($)
  for (const p of [{ isExpanded: true }, { isExpanded: undefined }, { isErrored: true }, { isInterrupted: true }])
    expect(await draw($, 'ToolUse', p)).toEqual(['ENGINE ToolUse'])
  for (const p of [{ isExpanded: true }, { isExpanded: undefined }, { isErrored: true }, { output: { ...OUTPUT, interrupted: true } }])
    expect(await draw($, 'ToolResult', p)).toEqual(['ENGINE ToolResult'])
})

test('an interrupted call of a tool whose output does not say so still draws its result', async ($, on) => {
  engine(on)
  await settle($)
  const props = { tool_use_id: 'toolu_web', tool: 'WebFetch', input: { url: 'https://example.com' }, output: 'partial page' }
  expect(await draw($, 'ToolResult', props)).toEqual([])
  expect(await draw($, 'ToolUse', { ...props, isInterrupted: true })).toEqual(['ENGINE ToolUse'])
  expect(await draw($, 'ToolResult', props)).toEqual(['ENGINE ToolResult'])
})

test('a call seen errored under ctrl+o stays in full once ctrl+o is closed', async ($, on) => {
  engine(on)
  await settle($)
  const props = { tool_use_id: 'toolu_err', tool: 'Read', input: { file_path: '/work/shop-demo-api/a.ts' }, output: 'no such file' }
  expect(await draw($, 'ToolUse', { ...props, isExpanded: true, isErrored: true })).toEqual(['ENGINE ToolUse'])
  expect(await draw($, 'ToolUse', props)).toEqual(['ENGINE ToolUse'])
  expect(await draw($, 'ToolResult', props)).toEqual(['ENGINE ToolResult'])
})

test("the questions and picks of an AskUserQuestion, and an ExitPlanMode's plan, are drawn in full", async ($, on) => {
  engine(on)
  await settle($)
  for (const tool of ['AskUserQuestion', 'ExitPlanMode']) {
    expect(await draw($, 'ToolUse', { tool, input: { plan: 'Add a cart total' } })).toEqual(['ENGINE ToolUse'])
    expect(await draw($, 'ToolResult', { tool, output: 'answered' })).toEqual(['ENGINE ToolResult'])
  }
})

test('a running call is marked as running', async ($, on) => {
  engine(on)
  await settle($)
  expect(await draw($, 'ToolUse', { isRunning: true })).toEqual(['◌ Bash · Run the cart tests'])
})

test('other surfaces keep their own tool rows', async ($, on) => {
  engine(on)
  await settle($)
  for (const surface of ['desktop', 'vscode', 'mobile']) {
    expect(await draw($, 'ToolUse', {}, surface)).toEqual(['ENGINE ToolUse'])
    expect(await draw($, 'ToolResult', {}, surface)).toEqual(['ENGINE ToolResult'])
  }
})

test('the switch kept off in the store draws the engine rows', async ($, on) => {
  engine(on, new Map([[STORE_KEY, 'off']]))
  await settle($)
  expect(await draw($, 'ToolUse')).toEqual(['ENGINE ToolUse'])
  expect(await draw($, 'ToolResult')).toEqual(['ENGINE ToolResult'])
})

test('a slow first read that lands after /compact-tools on does not undo it', async ($, on) => {
  let answer: (v: unknown) => void = () => {}
  engine(on, new Map(), () => new Promise(r => (answer = r)))
  expect(await draw($, 'ToolUse')).toEqual(['ENGINE ToolUse'])
  await $.command.run({ command: 'compact-tools', args: 'on', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  answer({ value: 'off' })
  await new Promise(r => setTimeout(r, 0))
  expect(await draw($, 'ToolUse')).toEqual([ROW])
})

test('/compact-tools off turns it off and keeps it; on turns it back', async ($, on) => {
  const stored = engine(on)
  const cmd = { command: 'compact-tools', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
  expect((await $.command.run({ ...cmd, args: 'off' })).text).toMatch(/ปิดแล้ว/)
  expect(stored.get(STORE_KEY)).toBe('off')
  expect(await draw($, 'ToolUse')).toEqual(['ENGINE ToolUse'])
  expect((await $.command.run({ ...cmd, args: 'on' })).text).toMatch(/เปิดแล้ว/)
  expect(stored.get(STORE_KEY)).toBe('on')
  expect(await draw($, 'ToolUse')).toEqual([ROW])
  expect((await $.command.run({ ...cmd, args: 'maybe' })).text).toMatch(/เปิดอยู่/)
  expect(stored.get(STORE_KEY)).toBe('on')
})

test('the summary: the field that names the call, one line, cut to the width', () => {
  expect(summary('Bash', { command: 'ls -la\nwc -l' })).toBe('ls -la\nwc -l')
  expect(summary('Read', { file_path: '/work/shop-demo-api/src/cart.ts', limit: 20 })).toBe('/work/shop-demo-api/src/cart.ts')
  expect(summary('Grep', { pattern: 'TODO', path: 'src' })).toBe('TODO')
  expect(summary('mcp__notes__find', { text: 'groceries' })).toBe('groceries')
  expect(summary('Bash', null)).toBe('')
  expect(header('Bash', { command: 'ls -la\nwc -l' })).toBe('⏺ Bash · ls -la')
  expect(header('TodoWrite', {})).toBe('⏺ TodoWrite')
  expect(oneLine('  first   line  \nsecond', 80)).toBe('first line')
  expect(oneLine('x'.repeat(30), 10)).toBe(`${'x'.repeat(9)}…`)
  expect(header('Bash', { description: 'y'.repeat(200) }, 40)).toHaveLength(38)
  expect(oneLine('🚀🚀🚀🚀', 3)).toBe('🚀🚀…')
})
