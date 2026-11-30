// Compact tool rows (owner 2026-11-30): in the terminal's transcript each tool call draws as one dim line, the
// tool's name and a short summary of its input (a Bash call's description, a Read's path), and its output is hidden,
// as the desktop app shows them. The ctrl+o transcript and --verbose (isExpanded) draw every row in full, and so does
// a call that errored, was refused or was interrupted, and an AskUserQuestion or ExitPlanMode call, whose result is
// the answer itself (ANSWER_TOOLS), in the engine's own colours. A permission dialog is not one of
// these sites and is never touched. ToolGroup (the engine's `Read 3 files` count line) is one line already and is
// left to the engine. Other surfaces (desktop, vscode, mobile) fold tool rows themselves and are left as they are.
//
// Probed on Claude Code 2.1.332 (a mod loaded with --plugin-dir in a real session): a ToolResult hook answering an
// empty Box draws nothing under the row, and with ctrl+o isExpanded is true.
//
// The switch: `/compact-tools off` (or `on`), kept in the plugin's $.store under STORE_KEY across sessions; on by
// default. docs/formats.md, "Compact tool rows".
import type { EngineInterface, Register } from 'claude-code'

export const STORE_KEY = 'compactTools'
const COMMAND = 'compact-tools'

// The module's copy of the switch, a plain value so a draw never waits on $.store: undefined until the read started
// at session.start (or the first draw) lands, and rows draw as the engine draws them until then. A read that hangs
// keeps it so; one that fails is tried again at the next draw. /compact-tools sets it once its write is stored, and a
// read that lands after that is ignored. A reload starts over; another session's /compact-tools reaches this one at
// its next reload.
let off: boolean | undefined
let reading = false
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

// What a call's one line says after the tool's name: the field that names the call best, else the first text field.
export function summary(tool: string, input: unknown): string {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const pick =
    tool === 'Bash' ? str(i.description) ?? str(i.command)
    : str(i.description) ?? str(i.file_path) ?? str(i.notebook_path) ?? str(i.pattern) ?? str(i.path) ?? str(i.url) ?? str(i.query) ?? str(i.skill) ?? str(i.prompt)
  return pick ?? Object.values(i).map(str).find(Boolean) ?? ''
}

// The first line of `text`, its spaces folded, cut to `width` characters with an ellipsis.
// Cut by code points so an emoji is never split; the Text's truncate-end keeps a line of wide characters on one row.
export function oneLine(text: string, width: number): string {
  const line = [...((text.split('\n').find(l => l.trim()) ?? '').replace(/\s+/g, ' ').trim())]
  const max = Math.max(1, width)
  return line.length > max ? `${line.slice(0, max - 1).join('')}…` : line.join('')
}

// The row's one line: `⏺ Bash · Print probe lines` (`◌` while it runs), fitted to the viewport (2 columns kept for
// the edge).
export function header(tool: string, input: unknown, columns = 80, running = false): string {
  const rest = summary(tool, input)
  const dot = running ? '◌' : '⏺'
  return oneLine(rest ? `${dot} ${tool} · ${oneLine(rest, columns)}` : `${dot} ${tool}`, columns - 2)
}

// Tools whose result is the answer the owner reads (the questions and their picks, the plan): always drawn in full.
export const ANSWER_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode'])

// Calls whose row or result said errored or interrupted, by id, so the other half is drawn in full too (ToolResult has
// no isInterrupted; a cut Bash call's output says interrupted). Recorded whatever the view, so a call seen loud under
// ctrl+o stays full after it. The last 200 are kept.
const loud = new Set<string>()
type RowProps = { tool_use_id: string; tool: string; isExpanded?: boolean; isErrored?: boolean; isInterrupted?: boolean; output?: unknown }
// Whether the engine draws the row as it would without the mod: not the terminal, ctrl+o or --verbose (or a surface
// that does not say), an answer tool, an error, an interrupt, or the switch off or not yet read.
function engineDraws($: EngineInterface, surface: string, p: RowProps): boolean {
  if (p.isErrored === true || p.isInterrupted === true || (p.output as { interrupted?: unknown } | undefined)?.interrupted === true) {
    loud.add(p.tool_use_id)
    if (loud.size > 200) loud.delete(loud.values().next().value!)
    return true
  }
  if (surface !== 'terminal' || p.isExpanded !== false || ANSWER_TOOLS.has(p.tool) || loud.has(p.tool_use_id)) return true
  load($)
  return off !== false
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
    if (engineDraws($, e.surface, e.props)) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box marginTop={1}>
        <Text dimColor wrap="truncate-end">{header(e.props.tool, e.props.input, e.viewport?.columns, e.props.isRunning)}</Text>
      </Box>
    )
  })

  on('ui.render', { component: 'ToolResult' }, ($, e, next) => {
    if (engineDraws($, e.surface, e.props)) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
}
