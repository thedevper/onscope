import { expect, test } from 'claude-code/testing'

import { countLine, header, oneLine, status, STORE_KEY, summary } from '../../mods/compact-tools'
import { tick } from './helpers/tick'

// A Bash call as the terminal hands its row and its result to the mod; `engine` stands for what the engine draws.
const INPUT = { command: 'npm test -- --grep "cart total"\nnpm run lint', description: 'Run the cart tests' }
const OUTPUT = { stdout: 'ok 1 cart total\nok 2 cart tax', stderr: '', interrupted: false }
let ids = 0
const id = () => `toolu_${++ids}`
const use = (p: Record<string, unknown> = {}) => ({ tool_use_id: id(), tool: 'Bash', input: INPUT, isRunning: false, isErrored: false, isInterrupted: false, isExpanded: false, output: OUTPUT, ...p })
const result = (p: Record<string, unknown> = {}) => ({ tool_use_id: id(), tool: 'Bash', output: OUTPUT, isErrored: false, isExpanded: false, ...p })

// `store.get` answers from `stored`, or as `get` says when given (a read that never lands, or lands later); `redraws`
// counts the mod's ui.invalidate calls.
let redraws = 0
function engine(on: any, stored: Map<string, unknown> = new Map(), get?: () => unknown) {
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{`ENGINE ${e.component}`}</Text>
  })
  on('store.get', (_: any, e: any) => (get ? get() : { value: stored.get(e.key) }))
  on('store.set', (_: any, e: any) => (stored.set(e.key, e.value), { value: undefined }))
  on('ui.invalidate', () => (redraws++, { value: undefined }))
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
  await tick()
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
  await tick()
  expect(await draw($, 'ToolUse')).toEqual(['ENGINE ToolUse'])
  expect(await draw($, 'ToolResult')).toEqual(['ENGINE ToolResult'])
})

test('ctrl+o and --verbose (expanded, or a surface that does not say) draw the engine row and output in full', async ($, on) => {
  engine(on)
  await settle($)
  for (const p of [{ isExpanded: true }, { isExpanded: undefined }]) {
    expect(await draw($, 'ToolUse', p)).toEqual(['ENGINE ToolUse'])
    expect(await draw($, 'ToolUse', { ...p, isErrored: true, output: 'Error: Exit code 1' })).toEqual(['ENGINE ToolUse'])
    expect(await draw($, 'ToolResult', { ...p, isErrored: true })).toEqual(['ENGINE ToolResult'])
  }
})

// The texts as a 2.1.333 session hands them over (measured: a settings PreToolUse hook's deny, a Bash exit 1).
const REFUSED = 'Error: PreToolUse:Bash hook error: shop guard: deploys go through the release job\nsecond line of the reason\nthird line'

test('a refused, failed or interrupted call draws one dim line with its status, and its result nothing', async ($, on) => {
  engine(on)
  await settle($)
  const ui = await mount($, 'ToolUse', { isErrored: true, output: REFUSED })
  const line = await ui.find({ type: 'Text' })
  expect(line?.text).toBe(`${ROW} · refused: shop guard: deploy…`)
  expect(line?.props.dimColor).toBe(true)
  await ui.unmount()
  expect(await draw($, 'ToolUse', { isErrored: true, output: 'Error: Exit code 1' })).toEqual([`${ROW} · failed (exit 1)`])
  expect(await draw($, 'ToolUse', { isInterrupted: true })).toEqual([`${ROW} · interrupted`])
  expect(await draw($, 'ToolUse', { output: { ...OUTPUT, interrupted: true } })).toEqual([`${ROW} · interrupted`])
  expect(await draw($, 'ToolResult', { isErrored: true, output: REFUSED })).toEqual([])
  expect(await draw($, 'ToolResult', { output: { ...OUTPUT, interrupted: true } })).toEqual([])
})

// A run of calls the engine folds into one count line; `ENGINE ToolGroup` stands for that line and its tree.
const call = (p: Record<string, unknown> = {}) => ({ tool_use_id: id(), tool: 'Bash', input: INPUT, isRunning: false, isErrored: false, isInterrupted: false, output: OUTPUT, ...p })
const group = ($: any, calls: unknown[], p: Record<string, unknown> = {}, surface = 'terminal') =>
  $.ui.mount({ plugin: 'onscope', surface, component: 'ToolGroup', requestId: 'g', props: { calls, isActive: false, isExpanded: false, isCallsOnly: false, ...p }, viewport: { columns: 100, rows: 30 } })
const drawGroup = async (...a: Parameters<typeof group>) => {
  const ui = await group(...a)
  const out = await texts(ui)
  await ui.unmount()
  return out
}

test('a group holding a refused or failed call draws a count line for the rest and one line for each that failed', async ($, on) => {
  engine(on)
  await settle($)
  const calls = [
    call(),
    call({ input: { command: 'ls', description: 'List the folder' } }),
    call({ tool: 'Read', input: { file_path: '/work/shop-demo-api/a.ts' }, output: 'x' }),
    call({ input: { command: 'deploy', description: 'Deploy the shop' }, isErrored: true, output: REFUSED }),
    call({ input: { command: 'false', description: 'Check the build' }, isErrored: true, output: 'Error: Exit code 1' }),
  ]
  expect(await drawGroup($, calls)).toEqual([
    '⏺ 3 calls · Bash ×2, Read',
    '⏺ Bash · Deploy the shop · refused: shop guard: deploys go through the release job',
    '⏺ Bash · Check the build · failed (exit 1)',
  ])
  expect(await drawGroup($, [calls[3]!])).toEqual(['⏺ Bash · Deploy the shop · refused: shop guard: deploys go through the release job'])
  expect(await drawGroup($, [call({ isRunning: true }), calls[4]!])).toEqual(['◌ 1 call · Bash', '⏺ Bash · Check the build · failed (exit 1)'])
})

test('a group with no error, an expanded group, an answer tool, another surface and the switch off keep the engine group', async ($, on) => {
  const stored = engine(on)
  await settle($)
  const bad = [call(), call({ isErrored: true, output: REFUSED })]
  expect(await drawGroup($, [call(), call({ isRunning: true })])).toEqual(['ENGINE ToolGroup'])
  expect(await drawGroup($, bad, { isExpanded: true })).toEqual(['ENGINE ToolGroup'])
  expect(await drawGroup($, [call(), call({ tool: 'ExitPlanMode', input: { plan: 'Ship the cart' }, isErrored: true, output: "The user doesn't want to proceed with this tool use." })])).toEqual(['ENGINE ToolGroup'])
  for (const surface of ['desktop', 'vscode', 'mobile']) expect(await drawGroup($, bad, {}, surface)).toEqual(['ENGINE ToolGroup'])
  await $.command.run({ command: 'compact-tools', args: 'off', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  expect(stored.get(STORE_KEY)).toBe('off')
  expect(await drawGroup($, bad)).toEqual(['ENGINE ToolGroup'])
})

test('the status: what became of the call, from the text the model read, on one line', () => {
  expect(status(REFUSED)).toBe('refused: shop guard: deploys go through the release job')
  expect(status('Error: PreToolUse:Bash hook error: [node ${CLAUDE_PLUGIN_ROOT}/hooks/guard.mjs]: onscope: kill only your own')).toBe('refused: onscope: kill only your own')
  expect(status('Error: Exit code 2\nsome stderr')).toBe('failed (exit 2)')
  expect(status("The user doesn't want to proceed with this tool use. The tool use was rejected.")).toBe('refused')
  expect(status('Permission to use Bash has been denied. Reason: the deploy rule')).toBe('refused: the deploy rule')
  expect(status("The user doesn't want to take this action right now. STOP what you are doing.")).toBe('not run')
  expect(status('Error: request cancelled by upstream, 500')).toBe('failed: request cancelled by upstream, 500')
  expect(status('Permission to use Bash with command cat /work/shop-demo-api/a.txt has been denied.\nReason: the deploy rule')).toBe('refused: the deploy rule')
  expect(status('Error: PreToolUse:Bash hook error: [guard.sh]: \nBlocked: deploys go through the release job')).toBe('refused: Blocked: deploys go through the release job')
  expect(status('Error: PreToolUse:Bash hook error: [[ -f x ] && run.sh]: the shop is frozen')).toBe('refused: the shop is frozen')
  expect(status('Error: PostToolUse:Bash hook error: [guard.sh]: line 3: jq: command not found')).toBe('hook error: line 3: jq: command not found')
  expect(status('Error: PreToolUse:Bash hook error: [guard.sh]: ')).toBe('refused')
  expect(status(`Permission to use Bash with command echo ${'x'.repeat(3000)} has been denied. Reason: the deploy rule`)).toBe('refused: the deploy rule')
  expect(status('Permission to use Bash with command echo Reason: none has been denied. Reason: the deploy rule')).toBe('refused: the deploy rule')
  expect(status('Permission to use Bash with command echo Reason: none has been denied.')).toBe('refused')
  expect(status('Permission to use Bash has been denied. Reason: access was denied by the shop policy')).toBe('refused: access was denied by the shop policy')
  expect(status("The user doesn't want to proceed with this tool use. Reason: not now")).toBe('refused: not now')
  expect(status("The user doesn't want to proceed with this tool use. Reason: the deploy was denied by the shop policy")).toBe('refused: the deploy was denied by the shop policy')
  expect(status('[Request interrupted by user for tool use]')).toBe('interrupted')
  expect(status("EACCES: permission denied, open '/work/shop-demo-api/.env'")).toBe("failed: EACCES: permission denied, open '/work/shop-demo-api/.env'")
  expect(status('<tool_use_error>Cancelled: parallel tool call Bash(ls) errored</tool_use_error>')).toBe('not run')
  expect(status('[Tool call not completed: an approval request expired with no answer, so the action did not run.]')).toBe('not run')
  expect(status('File does not exist. Note: your current working directory is /work/shop-demo-api.')).toBe('failed: File does not exist. Note: your current working directory is /work/shop-demo-api.')
  expect(status({ error: 'Error: Exit code 1' })).toBe('failed (exit 1)')
  expect(status(undefined)).toBe('failed')
  expect(status('anything', true)).toBe('interrupted')
  expect(status('Error: Cancelled by the remote server')).toBe('failed: Cancelled by the remote server')
  expect(status('Error: Interrupted system call')).toBe('failed: Interrupted system call')
  expect(status('Request interrupted by proxy 502')).toBe('failed: Request interrupted by proxy 502')
  expect(header('Bash', { description: 'Run it' }, 40, false, 'failed: ' + 'z'.repeat(100))).toHaveLength(38)
  expect(countLine([{ tool: 'Read', isRunning: false }])).toBe('⏺ 1 call · Read')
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
  await tick()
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
  expect(oneLine('Build\u2028and deploy', 80)).toBe('Build') // a line separator ends the line, never glues words
  expect(oneLine('step1\rstep2', 80)).toBe('step1')
  expect(oneLine('x'.repeat(30), 10)).toBe(`${'x'.repeat(9)}…`)
  expect(header('Bash', { description: 'y'.repeat(200) }, 40)).toHaveLength(38)
  expect(oneLine('🚀🚀🚀🚀', 3)).toBe('🚀🚀…')
})

test('a long summary is cut before the status, so a failed call never reads as a finished one', async () => {
  const line = header('Bash', { description: `Rebuild the shop ${'and its cart '.repeat(10)}` }, 60, false, 'failed (exit 1)')
  expect(line.endsWith(' · failed (exit 1)')).toBe(true)
  expect([...line].length).toBeLessThanOrEqual(58)
  expect(header('Bash', { description: 'Rebuild the shop' }, 60, false, `refused: ${'the shop is frozen '.repeat(6)}`)).toMatch(/^⏺ Bash · Rebuild the shop · refused: the shop is frozen .*…$/)
})

test("a SendMessage row names its summary, not only the recipient (#778)", () => {
  expect(summary('SendMessage', { to: 'worker-a', summary: 'Rebase on main', message: 'Please rebase the cart branch on main.' })).toBe('Rebase on main')
})

test('the line drops bidi and zero-width characters, as the master pane does (#778)', () => {
  expect(oneLine('Run ‮tset‬ the ⁦cart⁩ te​sts⁧⁨', 80)).toBe('Run tset the cart tests')
  expect(header('Bash', { description: 'Deploy‮ the shop' }, 80, false, 'refused: ⁦frozen​')).toBe('⏺ Bash · Deploy the shop · refused: frozen')
})

test('the row and the group are cut to the viewport the engine hands over (#778)', async ($, on) => {
  engine(on)
  await settle($)
  const long = { description: `Rebuild the shop ${'and its cart '.repeat(20)}` }
  const [row] = await draw($, 'ToolUse', { input: long })
  expect([...row!].length).toBe(58)
  const [, bad] = await drawGroup($, [call(), call({ input: long, isErrored: true, output: 'Error: Exit code 1' })])
  expect([...bad!].length).toBe(98)
})

test('the switch read landing, and /compact-tools, redraw the rows; session.start registers the command (#778)', async ($, on) => {
  redraws = 0
  const commands: string[] = []
  engine(on)
  on('command.register', (_: any, e: any) => (commands.push(e.name), { value: { command: e.name } }))
  on('env.get', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'sess-compact' }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('session.cwd', () => ({ value: '/work/example-app' }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'none', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.session.start({ cwd: '/work/example-app', surface: 'terminal', isInteractive: true })
  expect(commands).toContain('compact-tools')
  await tick()
  expect(redraws).toBe(1)
  await $.command.run({ command: 'compact-tools', args: 'off', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  expect(redraws).toBe(2)
})

// Rows carry no blank row above them (owner 2026-12-05: a busy master's terminal is still long).
test('a tool row, a calls-only group and a failed group draw with no blank row above them', async ($, on) => {
  engine(on)
  await settle($)
  const row = await mount($, 'ToolUse', {})
  expect((await row.find({ type: 'Box' }))?.props.marginTop).toBeUndefined()
  await row.unmount()
  const only = await group($, [call(), call({ tool: 'Read', input: { file_path: '/work/shop-demo-api/a.ts' }, output: 'x' })], { isCallsOnly: true })
  expect(await texts(only)).toEqual(['⏺ 2 calls · Bash, Read'])
  expect((await only.find({ type: 'Box' }))?.props.marginTop).toBeUndefined()
  await only.unmount()
  const bad = await group($, [call({ isErrored: true, output: REFUSED })])
  expect((await bad.find({ type: 'Box' }))?.props.marginTop).toBeUndefined()
  await bad.unmount()
  // a group with more than calls (memory, hook timing), or an expanded one, keeps the engine's drawing
  expect(await drawGroup($, [call()], { isCallsOnly: false })).toEqual(['ENGINE ToolGroup'])
  expect(await drawGroup($, [call()], { isCallsOnly: true, isExpanded: true })).toEqual(['ENGINE ToolGroup'])
})

const message = ($: any, p: Record<string, unknown>, surface = 'terminal') =>
  $.ui.mount({ plugin: 'onscope', surface, component: 'UserMessage', requestId: 'm', props: { text: 'hi', origin: { kind: 'composer' }, isExpanded: false, ...p }, viewport: { columns: 60, rows: 30 } })
const drawMessage = async ($: any, p: Record<string, unknown>, surface?: string) => {
  const ui = await message($, p, surface)
  const out = await texts(ui)
  await ui.unmount()
  return out
}

test("another session's message and a task notification are one dim line; the person's prompt, ctrl+o and other surfaces stay as they are", async ($, on) => {
  engine(on)
  await settle($)
  const peer = { text: 'Review the cart PR please\nsecond line\nthird line', origin: { kind: 'peer' }, from: { name: 'cart-worker' } }
  expect(await drawMessage($, peer)).toEqual(['› cart-worker: Review the cart PR please'])
  const note = { text: 'Agent "Say hi" finished', origin: { kind: 'task-notification' }, task: { id: 'a1', status: 'completed', durationMs: 6200 } }
  expect(await drawMessage($, note)).toEqual(['⏺ Agent "Say hi" finished · 6s'])
  expect(await drawMessage($, { text: 'ok go' })).toEqual(['ENGINE UserMessage'])
  expect(await drawMessage($, { ...peer, isExpanded: true })).toEqual(['ENGINE UserMessage'])
  expect(await drawMessage($, peer, 'desktop')).toEqual(['ENGINE UserMessage'])
  const ui = await message($, peer)
  expect((await ui.find({ type: 'Text' }))?.props.dimColor).toBe(true)
  expect((await ui.find({ type: 'Box' }))?.props.marginTop).toBeUndefined()
  await ui.unmount()
})

test('the run-in-background pill draws nothing; the switch off keeps it', async ($, on) => {
  const stored = engine(on)
  await settle($)
  const pill = ($$: any) => $$.ui.mount({ plugin: 'onscope', surface: 'terminal', component: 'ToolProgress', requestId: 'p', props: { tool_use_id: 'toolu_1', kind: 'background_hint', hint: '(ctrl+b to run in background)' }, viewport: { columns: 60, rows: 30 } })
  const hidden = await pill($)
  expect(await texts(hidden)).toEqual([])
  await hidden.unmount()
  await $.command.run({ command: 'compact-tools', args: 'off', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  expect(stored.get(STORE_KEY)).toBe('off')
  const kept = await pill($)
  expect(await texts(kept)).toEqual(['ENGINE ToolProgress'])
  await kept.unmount()
})

test('a long notification summary is cut before its duration; a row with no origin and another progress kind stay the engine', async ($, on) => {
  engine(on)
  await settle($)
  const long = { text: `Agent "${'x'.repeat(100)}" finished`, origin: { kind: 'task-notification' }, task: { durationMs: 6200 } }
  const [line] = await drawMessage($, long)
  expect(line!.endsWith('… · 6s')).toBe(true)
  expect([...line!].length).toBeLessThanOrEqual(58)
  expect(await drawMessage($, { origin: undefined })).toEqual(['ENGINE UserMessage'])
  const other = await $.ui.mount({ plugin: 'onscope', surface: 'terminal', component: 'ToolProgress', requestId: 'p2', props: { tool_use_id: 'toolu_1', kind: 'other', hint: 'x' } as never, viewport: { columns: 60, rows: 30 } })
  expect(await texts(other)).toEqual(['ENGINE ToolProgress'])
  await other.unmount()
})

// The engine's own rows pulled up over their blank row (owner 2026-12-05): the engine's text stays whole, under a Box
// with marginTop -1; anywhere the engine draws as it would, no Box is added.
const pulled = async ($: any, component: string, props: Record<string, unknown>, surface = 'terminal') => {
  const ui = await $.ui.mount({ plugin: 'onscope', surface, component, requestId: `t-${component}`, props, viewport: { columns: 60, rows: 30 } })
  const out = { texts: await texts(ui), marginTop: (await ui.find({ type: 'Box' }))?.props.marginTop }
  await ui.unmount()
  return out
}
const REPLY = { text: 'The cart total is fixed.', isFirstOfReply: true }
const TURN = { word: 'Baked', durationMs: 3000, isExpanded: false }
const PROMPT = { text: 'fix the cart total', origin: { kind: 'composer' }, isExpanded: false }
const MORE = { calls: [call()], isActive: false, isExpanded: false, isCallsOnly: false }

test("a reply's first block, the turn line and the person's prompt keep the engine's text with no blank row; a group with more than calls keeps its own", async ($, on) => {
  engine(on)
  await settle($)
  expect(await pulled($, 'TurnDuration', TURN)).toEqual({ texts: ['ENGINE TurnDuration'], marginTop: -1 })
  expect(await pulled($, 'TurnDuration', { ...TURN, waitingFor: { agents: [{ id: 'a1', agentType: 'general-purpose', tool_use_id: 'toolu_1' }], workflows: 0 } })).toEqual({ texts: ['ENGINE TurnDuration'], marginTop: -1 })
  expect(await pulled($, 'AssistantMessage', REPLY)).toEqual({ texts: ['ENGINE AssistantMessage'], marginTop: -1 })
  expect(await pulled($, 'UserMessage', PROMPT)).toEqual({ texts: ['ENGINE UserMessage'], marginTop: -1 })
  // a message with a sender is that sender's one line, never the person's prompt
  expect((await pulled($, 'UserMessage', { ...PROMPT, from: { name: 'cart-worker' } })).texts).toEqual(['› cart-worker: fix the cart total'])
  expect(await pulled($, 'ToolGroup', MORE)).toEqual({ texts: ['ENGINE ToolGroup'], marginTop: undefined })
})

test('a reply, which says no view, follows the last turn line or tool result: pulled in the plain transcript only', async ($, on) => {
  engine(on)
  const pull = { texts: ['ENGINE AssistantMessage'], marginTop: -1 }
  const plain = { texts: ['ENGINE AssistantMessage'], marginTop: undefined }
  await settle($)
  await pulled($, 'ToolResult', result())
  expect(await pulled($, 'AssistantMessage', REPLY)).toEqual(pull)
  const before = redraws
  // a row whose isExpanded can mean something else (a prompt under a speaker label) leaves the view as it was
  await pulled($, 'UserMessage', { ...PROMPT, isExpanded: true })
  expect(redraws).toBe(before)
  expect(await pulled($, 'AssistantMessage', REPLY)).toEqual(pull)
  expect(await pulled($, 'TurnDuration', { ...TURN, isExpanded: true })).toEqual({ texts: ['ENGINE TurnDuration'], marginTop: undefined })
  expect(redraws).toBe(before + 1)
  expect(await pulled($, 'AssistantMessage', REPLY)).toEqual(plain)
  await pulled($, 'TurnDuration', TURN)
  expect(redraws).toBe(before + 2)
  expect(await pulled($, 'AssistantMessage', REPLY)).toEqual(pull)
  // a change no reply read in between costs no redraw
  await pulled($, 'TurnDuration', { ...TURN, isExpanded: true })
  await pulled($, 'TurnDuration', TURN)
  expect(redraws).toBe(before + 3)
})

test('a ctrl+o view with a tool group and replies but no turn line or tool result moves the reply off the plain view (#999 item 2)', async ($, on) => {
  engine(on)
  const pull = { texts: ['ENGINE AssistantMessage'], marginTop: -1 }
  const plain = { texts: ['ENGINE AssistantMessage'], marginTop: undefined }
  await settle($)
  await pulled($, 'TurnDuration', TURN)
  expect(await pulled($, 'AssistantMessage', REPLY)).toEqual(pull)
  const before = redraws
  // the group is the only row of the ctrl+o view that says so: the reply read the old view, so one redraw follows
  await pulled($, 'ToolGroup', { ...MORE, isExpanded: true })
  expect(redraws).toBe(before + 1)
  expect(await pulled($, 'AssistantMessage', REPLY)).toEqual(plain)
  await pulled($, 'ToolGroup', MORE)
  expect(await pulled($, 'AssistantMessage', REPLY)).toEqual(pull)
})

test('a reply drawn before any row said its view, or with no text, keeps its blank row', async ($, on) => {
  engine(on)
  await settle($)
  expect(await pulled($, 'AssistantMessage', REPLY)).toEqual({ texts: ['ENGINE AssistantMessage'], marginTop: undefined })
  await pulled($, 'TurnDuration', TURN)
  expect(await pulled($, 'AssistantMessage', { ...REPLY, text: ' \n' })).toEqual({ texts: ['ENGINE AssistantMessage'], marginTop: undefined })
  expect(await pulled($, 'AssistantMessage', REPLY)).toEqual({ texts: ['ENGINE AssistantMessage'], marginTop: -1 })
})

test("a reply's later block, ctrl+o, another origin, other surfaces and the switch off add no pull", async ($, on) => {
  const stored = engine(on)
  await settle($)
  const plain = (component: string) => ({ texts: [`ENGINE ${component}`], marginTop: undefined })
  // The view is the plain transcript first: only then would a later block be pulled, were the isFirstOfReply guard gone (#999 item 1).
  await pulled($, 'TurnDuration', TURN)
  expect(await pulled($, 'AssistantMessage', { ...REPLY, isFirstOfReply: false })).toEqual(plain('AssistantMessage'))
  expect(await pulled($, 'TurnDuration', { ...TURN, isExpanded: true })).toEqual(plain('TurnDuration'))
  expect(await pulled($, 'TurnDuration', { ...TURN, isExpanded: undefined })).toEqual(plain('TurnDuration'))
  expect(await pulled($, 'UserMessage', { ...PROMPT, isExpanded: true })).toEqual(plain('UserMessage'))
  expect(await pulled($, 'UserMessage', { ...PROMPT, origin: { kind: 'unclassified' } })).toEqual(plain('UserMessage'))
  expect(await pulled($, 'ToolGroup', { ...MORE, isExpanded: true })).toEqual(plain('ToolGroup'))
  expect(await pulled($, 'ToolGroup', { ...MORE, calls: [] })).toEqual(plain('ToolGroup'))
  for (const surface of ['desktop', 'vscode', 'mobile']) {
    expect(await pulled($, 'AssistantMessage', REPLY, surface)).toEqual(plain('AssistantMessage'))
    expect(await pulled($, 'UserMessage', PROMPT, surface)).toEqual(plain('UserMessage'))
  }
  await $.command.run({ command: 'compact-tools', args: 'off', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  expect(stored.get(STORE_KEY)).toBe('off')
  for (const [component, props] of [['AssistantMessage', REPLY], ['TurnDuration', TURN], ['UserMessage', PROMPT], ['ToolGroup', MORE]] as const)
    expect(await pulled($, component, props)).toEqual(plain(component))
})
