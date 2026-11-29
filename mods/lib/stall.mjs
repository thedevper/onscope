// Stall signs (#697, #742, #743): read only, never a kill. A transcript sign reads the tail of a worker's session
// transcript; a hung sign reads ps and the output file of each background shell. Modelled on ECC's loop-status.js
// (affaan-m/ECC 4adeee6, scripts/loop-status.js: pair each tool_use with its tool_result by id) and gstack's supervisor
// (garrytan/gstack 4b8c700, lib/pregate/supervise.ts: stalled only when the log has not grown AND the process tree used
// no CPU). No node imports: the pane loads this file in the engine.

// Claude Code's own cancel text, shown as a tool result when a turn is aborted while the call ran (#742: a claude.ai
// connector that connects late aborts the first call; no hook and no broker writes it). Not its reject text ("…doesn't
// want to proceed with this tool use"), which can be the owner's own no: the row says the cancel was not the owner's.
export const REFUSAL = /^The user doesn't want to take this action right now\b/

const resultText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : '')

// The last tool call in a transcript tail when its result is that refusal: { at, tool, id }, else undefined. Each
// tool_use (an assistant entry's block) is paired with its tool_result (a user entry's block, by tool_use_id); a call
// whose result is not in the tail yet, or any other result, is no refusal. A cut first line, or one that does not
// parse, is skipped; side chains (a subagent's calls) are not the worker's own.
export function refusedLast(tail) {
  if (!tail) return undefined
  const uses = []
  const results = new Map()
  let n = 0
  let talked = 0
  for (const line of String(tail).split('\n')) {
    let e
    try {
      e = JSON.parse(line)
    } catch {
      continue
    }
    if (!e || e.isSidechain === true || (e.type !== 'assistant' && e.type !== 'user')) continue
    n++
    const content = e.message?.content
    // Any turn after the call (the worker's text, a message to it) is past the refusal; Claude Code's own
    // "[Request interrupted …]" line that follows a cancel is not.
    if (typeof content === 'string' ? !content.startsWith('[Request interrupted') : Array.isArray(content) && content.some(b => b?.type === 'text' && !String(b.text).startsWith('[Request interrupted'))) talked = n
    if (!Array.isArray(content)) continue
    for (const b of content) {
      if (e.type === 'assistant' && b?.type === 'tool_use' && typeof b.id === 'string') uses.push({ id: b.id, tool: typeof b.name === 'string' ? b.name : '?', n })
      if (e.type === 'user' && b?.type === 'tool_result' && typeof b.tool_use_id === 'string') results.set(b.tool_use_id, { b, at: Date.parse(e.timestamp ?? ''), n })
    }
  }
  const last = uses.at(-1)
  const r = last && results.get(last.id)
  if (!r || talked > r.n || !REFUSAL.test(resultText(r.b.content).trim()) || !Number.isFinite(r.at)) return undefined
  return { at: r.at, tool: last.tool, id: last.id }
}

// The CPU seconds a shell's process tree has used: its group and every descendant (a child that left the group too),
// from wake.mjs PS_TREE rows.
export function treeCpu(rows, pid) {
  const kids = new Map()
  for (const r of rows) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r])
  const seen = new Set()
  const todo = rows.filter(r => r.pid === pid || r.pgid === pid)
  let sum = 0
  while (todo.length) {
    const r = todo.pop()
    if (seen.has(r.pid)) continue
    seen.add(r.pid)
    if (Number.isFinite(r.cpu)) sum += r.cpu
    todo.push(...(kids.get(r.pid) ?? []))
  }
  return Math.round(sum * 100) / 100
}

// One look at a shell: its tree's CPU and its output file's size and mtime (`out`, '' when it could not be read). The
// last look that changed either is `since`; the shell is hung once neither changed for `limitMs`. A first look starts
// the clock (CPU cannot be dated back), so a hang shows `limitMs` after the pane first saw it.
export function hungStep(prev, look, now) {
  return prev && prev.cpu === look.cpu && prev.out === look.out && look.out !== '' ? prev : { cpu: look.cpu, out: look.out, since: now }
}
export const isHung = (s, now, limitMs) => Boolean(s && now - s.since >= limitMs)

// The output file each background shell writes (its stdout, fd 1), from one `lsof -a -p <pid>,<pid>… -d 1 -Fn`: pid ->
// path; a pid with no such file is not in it, nor a device (a tty, /dev/null): its size never proves a write.
export function outputsOf(stdout) {
  const out = new Map()
  let pid
  for (const l of String(stdout ?? '').split('\n')) {
    if (l.startsWith('p')) pid = Number(l.slice(1))
    else if (l.startsWith('n/') && !l.startsWith('n/dev/') && Number.isInteger(pid) && !out.has(pid)) out.set(pid, l.slice(1))
  }
  return out
}
