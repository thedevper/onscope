// Compact tool rows (owner 2026-11-30): in the terminal's transcript each tool call draws as one dim line, the
// tool's name and a short summary of its input (a Bash call's description, a Read's path), and its output is hidden,
// as the desktop app shows them. A call that failed, was refused or did not run is one line too, its status after the
// summary (owner 2026-12-01: `⏺ Bash · Start the worker · refused: <reason>`), and so is a ToolGroup (the engine's
// `Ran 6 shell commands` count line) that holds one: the engine draws that group's errors as a tree with the whole
// reason under the count line, so the mod draws the group itself, a count line for its other calls and a status line
// for each that failed. A group with no error is one line already; it is redrawn without the blank row the engine
// puts above it (so is the tool row, and a peer message or task notification), when it holds only calls. The ctrl+o transcript
// and --verbose (isExpanded) draw every row in full, and so does an AskUserQuestion or ExitPlanMode call, whose
// result is the answer itself (ANSWER_TOOLS), in the engine's own colours. A permission dialog is not one of these
// sites and is never touched. Other surfaces (desktop, vscode, mobile) fold tool rows themselves and are left as
// they are. The person's prompt, a reply's first block and the turn line keep the engine's drawing, pulled up over the
// blank row above them (tight). Rendering only: what the model reads is unchanged.
//
// Probed on Claude Code 2.1.332 (a mod loaded with --plugin-dir in a real session): a ToolResult hook answering an
// empty Box draws nothing under the row, and with ctrl+o isExpanded is true. On 2.1.333: a ToolGroup hook's own tree
// replaces the group's `1 action not run · permission denied` tree and its `Reason:` lines too (unlike a hook's
// message rows, #795), and an errored call's `output` there is the text the model read, `Error: <text>`.
//
// The switch: `/compact-tools off` (or `on`), kept in the plugin's $.store under STORE_KEY across sessions; on by
// default. docs/formats.md, "Compact tool rows".
import type { EngineInterface, Register } from 'claude-code'
import { REFUSAL } from './lib/stall.mjs'

export const STORE_KEY = 'compactTools'
const COMMAND = 'compact-tools'

// The module's copy of the switch, a plain value so a draw never waits on $.store: undefined until the read started
// at session.start (or the first draw) lands, and rows draw as the engine draws them until then. A read that hangs
// keeps it so; one that fails is tried again at the next draw. /compact-tools sets it once its write is stored, and a
// read that lands after that is ignored. A reload starts over; another session's /compact-tools reaches this one at
// its next reload.
let off: boolean | undefined
let reading = false
// The terminal's view as the last row that says drew it: false the plain transcript, true ctrl+o or --verbose,
// undefined until a row says. Measured on 2.1.337: in ctrl+o the engine draws a reply under a header row (its time and
// model) where the plain view has the blank row, so a reply pulled up there would land on that header.
let view: boolean | undefined
let followed = false
// What a row that says no view uses for isExpanded: `view`, noting that it was read.
const follow = (): boolean | undefined => ((followed = true), view)
// Set from the props the engine defines as ctrl+o or --verbose alone: ToolResult's, TurnDuration's and ToolGroup's (a
// group unfolds only through a hook's rewrite, which this mod never makes; ToolUse and UserMessage set theirs for other
// reasons too). A change redraws only when a row that follows `view` read
// the old one since the last change, so a toggle costs at most one more pass.
function see($: EngineInterface, surface: string, isExpanded: boolean | undefined): void {
  if (surface !== 'terminal' || typeof isExpanded !== 'boolean' || isExpanded === view) return
  if (followed) $.ui.invalidate('ui.render')
  followed = false
  view = isExpanded
}
function load($: EngineInterface): void {
  if (off !== undefined || reading) return
  reading = true
  $.store.get(STORE_KEY).then(
    v => {
      reading = false
      if (off !== undefined) return
      off = v === 'off'
      $.ui.invalidate('ui.render')
    },
    () => (reading = false),
  )
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)

// What a call's one line says after the tool's name: the field that names the call best (a SendMessage's summary
// before its recipient), else the first text field.
export function summary(tool: string, input: unknown): string {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const pick =
    tool === 'Bash' ? str(i.description) ?? str(i.command)
    : str(i.description) ?? str(i.summary) ?? str(i.file_path) ?? str(i.notebook_path) ?? str(i.pattern) ?? str(i.path) ?? str(i.url) ?? str(i.query) ?? str(i.skill) ?? str(i.prompt)
  return pick ?? Object.values(i).map(str).find(Boolean) ?? ''
}

// The same set as the master pane's HIDDEN (mods/lib/requests.ts): control, bidi and zero-width characters. Kept
// here, since the core never imports a master file (tests/core-imports.test.mjs).
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f\u061c\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g

// The first line of `text`, its spaces folded, its control, bidi and zero-width characters dropped (the master pane's
// HIDDEN), cut to `width` characters with an ellipsis.
// Cut by code points so an emoji is never split; the Text's truncate-end keeps a line of wide characters on one row.
export function oneLine(text: string, width: number): string {
  const line = [...((text.split(/[\n\r\u2028\u2029]/).map(l => l.replace(HIDDEN, '')).find(l => l.trim()) ?? '').replace(/\s+/g, ' ').trim())]
  const max = Math.max(1, width)
  return line.length > max ? `${line.slice(0, max - 1).join('')}…` : line.join('')
}

// What became of a call that errored or was interrupted, from the text the model read (the engine's wording is not
// in the props, so it is read from the text): `failed (exit 1)`, `refused: <the hook's reason>` (a PreToolUse hook;
// another hook's error is `hook error: <reason>`), `refused`, `not run`, `interrupted`, else `failed: <its first line>`.
// The engine's wording is matched from the start of the text, so a tool's own `EACCES: permission denied` stays a
// failure; a reason is read across lines, as it often starts on a line of its own. Only the text's first and last 1000
// characters are read (a Bash error can be 30,000 characters and this runs at every draw; a reason comes last). One line; header() cuts it to the width.
// An interrupt folds to `interrupted` like any other call that did not finish: the owner pressed Esc and knows why it
// stopped, and ctrl+o still shows the partial output.
export function status(output: unknown, isInterrupted = false): string {
  if (isInterrupted) return 'interrupted'
  const raw = typeof output === 'string' ? output : str((output as { error?: unknown } | undefined)?.error) ?? ''
  const ends = raw.length > 2000 ? `${raw.slice(0, 1000)}\n${raw.slice(-1000)}` : raw
  const bare = ends.replace(/<\/?tool_use_error>/g, '').trim()
  // The engine's interrupt and cancel texts, read before an `Error: ` is dropped and only in its own exact words, so a
  // tool's own `Error: Cancelled by the remote server` or `Interrupted system call` stays a failure.
  if (/^\[Request interrupted by user\b/.test(bare)) return 'interrupted'
  if (REFUSAL.test(bare) || /^(?:Cancelled: parallel tool call\b|\[Tool call not completed\b)/.test(bare)) return 'not run'
  const head = bare.replace(/^Error:\s*/, '').trim()
  const flat = head.replace(/\s+/g, ' ')
  const exit = /^Exit code (\d+)/.exec(flat)
  if (exit) return `failed (exit ${exit[1]})`
  const hook = /^(\w+):\S+ hook error:[ \t]*(?:\[.*?\]:(?:\s|$))?([\s\S]*)$/.exec(head)
  if (hook) {
    const said = hook[1] === 'PreToolUse' ? 'refused' : 'hook error'
    const why = oneLine(hook[2] ?? '', 400)
    return why ? `${said}: ${why}` : said
  }
  if (/^(?:The user doesn't want to proceed|Permission\b.*?\b(?:has been|was) denied)/i.test(flat)) {
    // The engine writes `… has been denied. Reason: <why>` after the command: the first such pair, so neither a
    // command that holds `Reason:` nor a reason that says `was denied` is read as the reason.
    const denial = /^Permission\b/i.test(head)
    const reason = (denial ? /^[\s\S]*?\b(?:has been|was) denied\b\.?\s*Reason:([\s\S]*)$/i : /Reason:([\s\S]*)$/i).exec(head)?.[1]
    const why = oneLine(reason ?? '', 400)
    return why ? `refused: ${why}` : 'refused'
  }
  const text = oneLine(head, 400)
  return text ? `failed: ${text}` : 'failed'
}

// The row's one line: `⏺ Bash · Print probe lines` (`◌` while it runs), and for a call that errored or was
// interrupted its status after it, fitted to the viewport (2 columns kept for the edge).
export function header(tool: string, input: unknown, columns = 80, running = false, state?: string): string {
  const rest = summary(tool, input)
  const lead = `${running ? '◌' : '⏺'} ${tool}`
  // The status keeps up to half the width, so a long summary is cut before it is (a cut status would read as success).
  const tail = state ? ` · ${oneLine(state, columns)}` : ''
  const keep = Math.min([...tail].length, Math.max(12, Math.floor(columns / 2)))
  const room = columns - 2 - [...lead].length - 3 - keep
  const line = rest && room > 0 ? `${lead} · ${oneLine(rest, room)}` : lead
  return oneLine(line + tail, columns - 2)
}

// A group's line for its calls that did not error: `⏺ 3 calls · Bash ×2, Read` (`◌` while one runs).
export function countLine(calls: ReadonlyArray<{ tool: string; isRunning: boolean }>, columns = 80): string {
  const by = new Map<string, number>()
  for (const c of calls) by.set(c.tool, (by.get(c.tool) ?? 0) + 1)
  const tools = [...by].map(([t, n]) => (n > 1 ? `${t} ×${n}` : t)).join(', ')
  const dot = calls.some(c => c.isRunning) ? '◌' : '⏺'
  return oneLine(`${dot} ${calls.length} ${calls.length === 1 ? 'call' : 'calls'} · ${tools}`, columns - 2)
}

// Tools whose result is the answer the owner reads (the questions and their picks, the plan): always drawn in full.
export const ANSWER_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode'])

// Whether the engine draws the site as it would without the mod: not the terminal, ctrl+o or --verbose (or a surface
// that does not say), an answer tool, or the switch off or not yet read.
function engineDraws($: EngineInterface, surface: string, isExpanded: boolean | undefined, tool?: string): boolean {
  if (surface !== 'terminal' || isExpanded !== false || (tool !== undefined && ANSWER_TOOLS.has(tool))) return true
  load($)
  return off !== false
}

// A Bash call the owner cut says so in its output (`interrupted: true`) even when the row's isInterrupted does not.
const cut = (c: { isInterrupted: boolean; output?: unknown }) =>
  c.isInterrupted || (!!c.output && typeof c.output === 'object' && (c.output as { interrupted?: unknown }).interrupted === true)
const failed = (c: { isErrored: boolean; isInterrupted: boolean; isRunning: boolean; output?: unknown }) => !c.isRunning && (c.isErrored || cut(c))

// The engine's own row, pulled up over the blank row the engine puts above it (owner 2026-12-05). Measured on 2.1.337
// in fullscreen and on the main screen: a Box with marginTop -1 around next(e) drops that blank row and keeps the
// engine's text whole (a reply's bullet and markdown, `· done 9:56 PM`, `Waiting for 1 background agent to finish`).
// Only for rows measured to carry that blank row, so the pull never lands on the row above.
async function tight($: EngineInterface, e: any, next: (e: any) => unknown) {
  const { Box } = $.ui.resolve(e)
  return <Box marginTop={-1} flexDirection="column">{await next(e)}</Box>
}

export const register: Register = on => {
  on('session.start', { isInteractive: true }, async ($, e, next) => {
    const started = await next(e)
    load($)
    await $.command.register({ name: COMMAND, description: 'onscope: ย่อ tool call เหลือบรรทัดเดียวสีจาง (/compact-tools on|off)', argumentHint: '[on|off]' }).catch(() => undefined)
    return started
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const word = e.args.trim().toLowerCase()
    if (word !== 'on' && word !== 'off') {
      load($)
      const now = off === undefined ? 'ยังอ่านสวิตช์ไม่ได้ (วาดเต็มไว้ก่อน)' : off ? 'ปิดอยู่' : 'เปิดอยู่'
      return { text: `onscope: compact tools ${now} (ใช้ /compact-tools on หรือ /compact-tools off)` }
    }
    await $.store.set(STORE_KEY, word)
    off = word === 'off'
    $.ui.invalidate('ui.render')
    return { text: `onscope: compact tools ${word === 'off' ? 'ปิด' : 'เปิด'}แล้ว` }
  })

  on('ui.render', { component: 'ToolUse' }, ($, e, next) => {
    const p = e.props
    if (engineDraws($, e.surface, p.isExpanded, p.tool)) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const state = failed(p) ? status(p.output, cut(p)) : undefined
    return (
      <Box>
        <Text dimColor wrap="truncate-end">{header(p.tool, p.input, e.viewport?.columns, p.isRunning, state)}</Text>
      </Box>
    )
  })

  // An errored call's result is drawn as its row's status; every result is hidden here, as the row says what it was.
  on('ui.render', { component: 'ToolResult' }, ($, e, next) => {
    see($, e.surface, e.props.isExpanded)
    if (engineDraws($, e.surface, e.props.isExpanded, e.props.tool)) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box />
  })

  // A group with no error is one line already (the engine's `Read 2 files, listed 1 directory`) but sits under a blank
  // row; the mod draws it as a count line without that row, when it holds nothing but calls (isCallsOnly: no recalled
  // memory or hook timing to lose).
  on('ui.render', { component: 'ToolGroup' }, ($, e, next) => {
    // Its isExpanded is documented (plugin API) as true only in --verbose and the ctrl+o transcript (this mod never unfolds a group), so a view of
    // replies and groups with no turn line or result still says its view (#999 item 2; the doc, not a real session, is the source).
    see($, e.surface, e.props.isExpanded)
    const bad = e.props.calls.filter(failed)
    const answer = e.props.calls.some(c => ANSWER_TOOLS.has(c.tool))
    if (answer || engineDraws($, e.surface, e.props.isExpanded)) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const columns = e.viewport?.columns
    if (bad.length === 0) {
      if (e.props.isCallsOnly !== true || e.props.calls.length === 0) return next(e)
      return (
        <Box>
          <Text dimColor wrap="truncate-end">{countLine(e.props.calls, columns)}</Text>
        </Box>
      )
    }
    const rest = e.props.calls.filter(c => !failed(c))
    return (
      <Box flexDirection="column">
        {rest.length > 0 && <Text dimColor wrap="truncate-end">{countLine(rest, columns)}</Text>}
        {bad.map(c => (
          <Text key={c.tool_use_id} dimColor wrap="truncate-end">{header(c.tool, c.input, columns, false, status(c.output, cut(c)))}</Text>
        ))}
      </Box>
    )
  })

  // A message another session sent and a background task's notification: the engine draws one dim line already, under
  // a blank row; the mod draws the same one line without it. The person's own prompt keeps the engine's drawing, pulled
  // up over its blank row.
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => {
    const p = e.props
    const kind = p.origin?.kind
    if (engineDraws($, e.surface, p.isExpanded)) return next(e)
    if (kind !== 'task-notification' && !p.from) return kind === 'composer' ? tight($, e, next) : next(e)
    const { Box, Text } = $.ui.resolve(e)
    const columns = e.viewport?.columns ?? 80
    // The duration is part of the width budget, so a long summary is cut before it is.
    const secs = p.task?.durationMs === undefined ? '' : ` · ${Math.max(1, Math.round(p.task.durationMs / 1000))}s`
    const lead = kind === 'task-notification' ? '⏺ ' : `› ${p.from?.name ?? 'message'}: `
    const room = Math.max(1, columns - 2 - [...lead].length - [...secs].length)
    return (
      <Box>
        <Text dimColor wrap="truncate-end">{`${lead}${oneLine(p.text, room)}${secs}`}</Text>
      </Box>
    )
  })

  // A reply's first block and the line that closes a turn: the engine's own drawing, pulled up over its blank row. A
  // reply's later blocks (isFirstOfReply false) were not measured, so they keep theirs. AssistantMessage has no
  // isExpanded, so it follows `view`: pulled only once a row has said the plain transcript.
  on('ui.render', { component: 'AssistantMessage' }, ($, e, next) =>
    // A block with no text may draw no row, and a pull under it would land on the row above.
    e.props.isFirstOfReply !== true || !e.props.text.trim() || engineDraws($, e.surface, follow()) ? next(e) : tight($, e, next))
  on('ui.render', { component: 'TurnDuration' }, ($, e, next) => {
    see($, e.surface, e.props.isExpanded)
    return engineDraws($, e.surface, e.props.isExpanded) ? next(e) : tight($, e, next)
  })

  // The live `(ctrl+b to run in background)` pill under a running call is a second row for no news.
  on('ui.render', { component: 'ToolProgress' }, ($, e, next) => {
    if (e.props.kind !== 'background_hint' || engineDraws($, e.surface, false)) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
}
