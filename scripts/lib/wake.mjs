// An answer to a background worker (claude --bg, card D1-A). Measured in docs/spikes/worker-event-stream.md:
// the one path that reaches a background session as the owner's own message, not a peer's, is
// `claude --resume <sessionId> --bg "<text>"` on a session that is stopped (1e). On one that runs it starts a
// copy (1d), and so does any flag passed with it (1f), so: `claude stop <job>`, then `claude agents --json`
// until the session is no longer listed and the pid it was listed with has ended (stop returns before the process
// is gone, 1l, and the listing drops the session before its process ends too: measured 2026-11-06, a wake in that
// gap forked a copy), then the wake with the text alone. A wake that forks anyway, whose copy Claude Code names and
// is stopped at once, is tried once more by itself after the same wait; never a second time. Only an idle background session is stopped: busy
// is a turn, or a background job that outlives its turn (status busy, state done; measured 2026-11-06), which a stop
// would kill (stopped only at the owner's own press, when the job is a background shell after its turn ended: shellOnly);
// waiting is a dialog; and the same session listed as anything but background is the owner's own
// terminal (`claude --resume <id>`), whose draft a stop would lose. One still listed whose process has ended (state
// blocked, no pid) is woken with nothing to stop. The caller holds the answer meanwhile. No node imports (proc.mjs
// has none): the pane runs in the engine, which loads no node modules. One copy for the pane (mods/lib/wake.ts, which
// holds the types and what each outcome means) and for the master's worker.mjs --wake.
import { parseStarts, psStartArgv, sameStart, startWords } from './proc.mjs'

// The transcript of `session` run in `cwd`, under the config dir `cfg`: <cfg>/projects/<cwd with every other
// character a dash>/<session>.jsonl; null for an id or folder that cannot be one.
export function transcriptFile(cfg, session, cwd) {
  if (!cfg || !session || !/^[A-Za-z0-9-]{1,100}$/.test(session) || !cwd?.startsWith('/')) return null
  return `${cfg}/projects/${cwd.replace(/[^A-Za-z0-9]/g, '-')}/${session}.jsonl`
}

// A cross-session message's body: the origin's (Claude Code 2.1.318: `body`, the envelope stripped), else the text
// inside its envelope; undefined when it is no peer message. A real text is "Another Claude session sent a
// message:\n<cross-session-message …>…" with a trailer, so the envelope is looked for anywhere in it.
export const ENVELOPE = /<cross-session-message\b[^>]*\bfrom-name="([^"]*)"[^>]*>\n?([\s\S]*?)\n?<\/cross-session-message>/
export const peerBody = (origin, text) => (typeof origin?.body === 'string' ? origin.body : ENVELOPE.exec(text)?.[2])

// Whether a transcript tail holds `s.text` as a message the session got: a user message, or one queued while the
// worker was busy (a queued one is written at once as an enqueue), as the whole message stamped since `s.at` (read
// before the send). A tool result that quotes it (the worker reading its thread, whose choices hold the same words)
// does not count. The time of the entry that holds it, or undefined. peers: false leaves cross-session messages out
// (an approval is never carried by one, so another session's message of the same words must not count as it).
export function delivered(tail, s, peers = true) {
  if (!tail) return undefined
  const raw = JSON.stringify(s.text.trim()).slice(1, -1) // as the transcript's JSON writes it
  for (const line of tail.split('\n')) {
    if (!line.includes(raw)) continue
    let e
    try {
      e = JSON.parse(line)
    } catch {
      continue
    }
    const stamped = Date.parse(e?.timestamp ?? '')
    if (!(stamped >= s.at)) continue
    const c = e.type === 'queue-operation' && e.operation === 'enqueue' ? e.content : e.type === 'user' ? e.message?.content : undefined
    const whole = typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : ''
    // A cross-session message (peerSend) is the origin's body, or the text inside its envelope (preamble and trailer
    // around it, tests/fixtures/real/peer-message.ts).
    const peer = peerBody(e.origin, whole)
    if (peer !== undefined && !peers) continue
    const text = peer ?? whole
    // A long paste is kept wrapped: `<pasted_content id="…">\n…\n</pasted_content id="…">` (a queued one is not).
    const unwrapped = text.trim().replace(/^<pasted_content id="[^"]*">\n?([\s\S]*?)\n?<\/pasted_content id="[^"]*">$/, '$1')
    if (unwrapped.trim() === s.text.trim()) return stamped // the whole message: a bare `push` is not `ไม่ push`
  }
  return undefined
}

// Only a transcript's tail is read: it runs to many MB (and the pane's $.fs.read stops at 4 MiB).
export const TAIL_BYTES = 3_000_000
// For a wake's landed and copied checks: whether session `id`'s transcript (run in `dir`) holds `text` as a user
// message stamped since `since`. A wake is a user message: a cross-session message of the same words never confirms it.
export const userMessageIn = (run, cfg, text) => async (id, dir, since) => {
  const path = transcriptFile(cfg, id, dir)
  const tail = path ? await run(['/usr/bin/tail', '-c', String(TAIL_BYTES), path], 5_000) : undefined
  return tail?.exitCode === 0 && delivered(tail.stdout, { text, at: since }, false) !== undefined
}

// A session's state for the pane: `status` first. A background session's `state` reads done from its turn's end
// even while a background job keeps it busy; an interactive one has only `status`.
export const stateOf = (a) => a?.status ?? a?.state ?? 'unknown'

// claude's argv takes a leading - as a flag: such an answer gets a space in front.
export const wakeText = (text) => (/^\s*-/.test(text) ? ` ${text.trim()}` : text.trim())

// Held, not woken: not a background session (the owner opened it in a terminal), busy, or waiting on a permission
// prompt (the broker's card in the pane answers it, and a stop would drop it). Waiting for input is woken: the
// worker waits for this very answer (a stop interrupts that call, 1k).
// A background session whose process has ended after a turn that asked the owner: state blocked, no pid, no status
// (Claude Code 2.1.319 retires a session settled on a question; seen 2026-11-06). Nothing runs, so it is woken with no
// stop. One that still runs keeps its pid and reads status idle, and is stopped first as any idle one. The same with
// state done (its turn ended with no question; the master's SendMessage to such a worker reached nothing, 2026-11-11):
// with no pid and no status nothing runs it either.
const noProcess = (a) => a.kind === 'background' && a.pid == null && a.status == null
export const ended = (a) => noProcess(a) && (a.state === 'blocked' || a.state === 'done')
// The same with state working: a session whose process died mid-turn, or whose restart (after a usage limit reset)
// never came up, stays listed so for good (#924; measured 2026-12-04, tests/fixtures/real/claude-agents-stalled.ts).
// A session starting or resuming lists the same shape for its first ~2 s, before its pid, so `ended` and `holds` keep
// reading it as running (a worktree check, the pane's stop and open, --send); only stopAndWake, which waits
// STALL_SETTLE_MS and lists it again first, and the inbox watch's --nudge line, whose --nudge comes here, read it dead.
export const stalled = (a) => noProcess(a) && a.state === 'working'
// How long a working entry with no pid must stay so before it reads dead: the start window measured 1.7 s (a new
// --bg) and 2.2 s (a --resume --bg) before the pid showed, on Claude Code 2.1.336. A start slower than this still
// reads dead, and a wake then forks a copy, which the fork handling stops (its known limit).
export const STALL_SETTLE_MS = 10_000
export const holds = (a) => {
  const state = stateOf(a)
  return a.kind !== 'background' || (!ended(a) && state !== 'idle' && !(state === 'waiting' && a.waitingFor === 'input needed'))
}
// A background session whose turn has ended while a background shell still runs (a Bash task, a wait loop):
// `claude agents --json` lists it busy (state blocked, done or working), and only its <config>/sessions/<pid>.json says
// status 'shell'; mid-turn that file reads busy (measured 2026-11-08, tests/fixtures/real/session-shell.ts). Held as busy
// all the same, since the stop ends that shell, unless the owner presses for it (WakeOptions.status).
// mayBeShell: what the listing alone can say, so the file is read only for such a session.
export const mayBeShell = (a) => Boolean(a && a.kind === 'background' && Number.isInteger(a.pid) && a.pid > 1 && stateOf(a) === 'busy')
export const shellOnly = (a, sessionStatus) => mayBeShell(a) && sessionStatus === 'shell'
const heldAs = (a) => (a.kind !== 'background'
  ? { outcome: 'open', detail: `listed as ${a.kind ?? 'no kind'}` }
  : { outcome: 'busy', detail: stateOf(a) })

// The master's own variables, which no worker gets (worker.mjs workerEnv, #401): a `claude --resume --bg` that starts
// Claude Code's background service gives it its environment, and every background session the service starts after
// takes it, so each one would read as a master and run the pane's poll (#465). CLAUDE_PROJECT_DIR, which a hook has: a
// worker's Bash commands would inherit it, and --end would take each for a hook's job (leftovers.mjs, #1390).
const MASTER_PREFIXES = ['ONSCOPE', 'CMUX'];
const MASTER_NAMES = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_PROJECT_DIR'];
export const MASTER_VAR = new RegExp(`^(${MASTER_PREFIXES.join('|')})_|^(${MASTER_NAMES.join('|')})$`);
// The same names dropped from a command's environment where the caller cannot set it, only add to it (the pane:
// `$.process.run`'s env is laid over the host's): `/bin/sh -c` unsets them, then execs the command, so ps shows it as
// itself. A variable name holds only [A-Za-z0-9_]; a line of a multi-line value that looks like one unsets nothing set.
export const WITHOUT_MASTER = `for v in $(env | grep -oE '^(${MASTER_PREFIXES.join('|')})_[A-Za-z0-9_]*='); do unset "\${v%=}"; done; unset ${MASTER_NAMES.join(' ')}; exec "$@"`;
export const withoutMaster = (argv) => ['/bin/sh', '-c', WITHOUT_MASTER, 'sh', ...argv]

// `claude agents --json`, its entries that are objects; undefined when it cannot be run or read. `run` as stopAndWake's.
export async function listAgents(run, claude) {
  const r = await run([claude, 'agents', '--json'], 15_000)
  try {
    const l = r?.exitCode === 0 ? JSON.parse(r.stdout) : undefined
    return Array.isArray(l) ? l.filter(x => x && typeof x === 'object') : undefined
  } catch {
    return undefined
  }
}

// shellsLeft: at the press, a background shell may still run after the stop (the kill failed, or ps could not tell).
export async function stopAndWake(run, claude, session, text, o = {}) {
  const shells = { note: '', left: false }
  const r = await stopThenWake(run, claude, session, text, o, shells)
  return shells.note ? { ...r, detail: [shells.note, r.detail].filter(Boolean).join('; '), ...(shells.left ? { shellsLeft: true } : {}) } : r
}
// The stall rule's limit (#866: one source): broker.json's stallMinutes, a number from 1 to 1440, else 15, as ms. The
// master pane's stalled and hung signs read it here; it lives in stall-limit.mjs, which scripts/lib/agent-stall.mjs also imports.
export { stallLimitMs } from './stall-limit.mjs'

// Every process with its group, cumulative CPU time and start time, in UTC with the C locale as proc.mjs reads a start
// (so a start read here compares with one read later, and with a sessions file's procStart).
export const PS_TREE = ['/usr/bin/env', 'TZ=UTC0', 'LC_ALL=C', '/bin/ps', '-axo', 'pid=,ppid=,pgid=,time=,lstart=,command=']

// A session's background shells: its child processes that lead their own process group and run Claude Code's Bash
// wrapper (`<shell> -c source <config>/shell-snapshots/snapshot-…`, measured 2026-11-08), from PS_TREE. A helper such
// as caffeinate stays in the session's group; any other child (an MCP server, say) is never ended here.

// ps's `time`: [[dd-]hh:]mm:ss[.cc], as seconds; NaN when it is no time.
export const cpuSeconds = (t) => {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(String(t ?? '').trim())
  return m ? Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3_600 + Number(m[3]) * 60 + Number(m[4]) : NaN
}
export const psRows = (stdout) => String(stdout ?? '').split('\n').flatMap(line => {
  const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d{1,2}:\d{2}:\d{2}\s+\d{4})\s+(.*)$/.exec(line)
  return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), cpu: cpuSeconds(m[4]), start: startWords(m[5]), command: m[6] }] : []
})
const SNAPSHOT = / -c source \S*\/shell-snapshots\/snapshot-/
export const shellsIn = (stdout, pid) =>
  psRows(stdout).filter(x => x.ppid === pid && x.pgid === x.pid && x.pid > 1 && SNAPSHOT.test(x.command)).map(({ pid, start, command }) => ({ pid, start, command }))

// A claude process (a session, `claude bg-spare`, the daemon and its supervisor), by its program: `claude` in any
// case, the installed binary `…/claude/versions/<version>` (both seen in ps, 2026-11-29), that script run by an
// interpreter (`node …/claude`, `bun --flag …/claude`, `bun run …/claude`, `deno run -A …/claude`, an npm install)
// or by `env [NAME=value…]`. Only the program is read, never its arguments: a shell's command line holds the owner's own text (`-c … cd ~/claude`). ps prints no
// quotes, so a program under a folder with a space (`/Users/a/Application Support/x/claude`) is read on past a space
// while the next word continues the path (no leading /, ~ or -). A wrong yes only refuses a kill (#760): `/usr/bin/vim notes/claude` reads as claude. Limit: an env value with a space (`env A=x y claude`; ps prints no quotes) is not read through.
const CLAUDE_EXE = /(^|\/)claude$|\/claude\/versions\/[^/]+$/i
const SHELL = /(^|\/)(sh|bash|zsh|dash)$/
const RUNTIME = /(^|\/)(node|bun|deno)$/
// deno run's and bun run's own options that take the next word (-c deno.json, --filter x).
const RUN_VALUE = /^(-c|--config|--import-map|--location|--lock|--cert|--filter|--preload|--seed|--inspect-wait)$/
const RUNTIME_VALUE = /^(-r|--require|--import|--loader|--experimental-loader|--cwd|-C|--env-file|--conditions|--title)$/
const programIs = (words, i) => {
  let p = words[i] ?? ''
  if (CLAUDE_EXE.test(p)) return true
  if (!/^[/~]/.test(p)) return false
  for (let j = i + 1; j < words.length && !/^[/~-]/.test(words[j]); j++) if (CLAUDE_EXE.test((p += ` ${words[j]}`))) return true
  return false
}
// The index of the program after `env`: past its options and NAME=value words; -u, -C and -P take the next word.
const pastEnv = (words) => {
  let i = 1
  while (i < words.length && (/^-/.test(words[i]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]))) i += /^-[uCP]$/.test(words[i]) ? 2 : 1
  return i
}
export const isClaude = (command) => {
  const words = String(command).trim().split(/\s+/)
  const i = /(^|\/)env$/.test(words[0] ?? '') ? pastEnv(words) : 0
  const exe = words[i] ?? ''
  if (programIs(words, i)) return true
  if (SHELL.test(exe)) return programIs(words, i + 1) // never past `-c`: its text is the owner's
  if (!RUNTIME.test(exe)) return false
  // The runtime's own flags; those that take a value as the next word (-r, --require, --import, --loader, --cwd …) skip it.
  let j = i + 1
  while (j < words.length && /^-/.test(words[j])) j += RUNTIME_VALUE.test(words[j]) ? 2 : 1
  // bun run and deno run (-A …) name the script after the subcommand and its own flags (#866).
  if (words[j] === 'run' && /(^|\/)(bun|deno)$/.test(exe)) {
    j++
    while (j < words.length && /^-/.test(words[j])) j += RUNTIME_VALUE.test(words[j]) || RUN_VALUE.test(words[j]) ? 2 : 1
  }
  return programIs(words, j)
}
// #697: ends the process groups of `groups` (each a shell as shellsIn lists it, captured before the stop), SIGTERM, then
// SIGKILL to a group still running GRACE_MS on. A group is signalled only while it is still the one captured: its
// leader runs with the same pid, start time and command (o.leader may ask more of it), or, the leader gone, members are
// left in its group (a live group's id is never given to a new process). A group that holds a claude process or one of
// o.spare's pids (the worker session itself) is refused, whatever else holds. `ended`: gone without a signal; `termed`
// and `killed`: gone after that signal; `refused`: found, never signalled; `left`: may still run (a kill failed, or ps
// could not tell, or no o.pause gave it the grace); `strays`: its group gone after a signal, while a job it started
// in a group of its own (job control, `timeout`) still runs: never signalled, only named; `unchecked`: ps failed before
// any signal.
export const GRACE_MS = 5_000
export const GRACE_STEP_MS = 250
export async function endGroups(run, groups, o = {}) {
  const out = { ended: [], termed: [], killed: [], refused: [], left: [], strays: [], unchecked: false }
  // A failed read (ps past its timeout under load, #854) is tried once more; two in a row give up, as before one did.
  const once = async () => { const r = await run(PS_TREE, 5_000); return r?.exitCode === 0 ? psRows(r.stdout) : undefined }
  const read = async () => (await once()) ?? (await once())
  const live = (rows, g) => (rows.some(r => r.pid === g.pid)
    ? rows.some(r => r.pid === g.pid && r.pgid === g.pid && r.start === g.start && r.command === g.command && (o.leader?.(r) ?? true))
    : rows.some(r => r.pgid === g.pid))
  const safe = (rows, g) => Number.isInteger(g.pid) && g.pid > 1 && !rows.some(r => r.pgid === g.pid && (o.spare?.has(r.pid) || isClaude(r.command)))
  if (!groups.length) return out
  const rows = await read()
  if (!rows) return ((out.unchecked = true), (out.left = [...groups]), out)
  const found = groups.filter(g => live(rows, g))
  out.ended = groups.filter(g => !found.includes(g))
  out.refused = found.filter(g => !safe(rows, g))
  let left = found.filter(g => safe(rows, g))
  if (!left.length) return out
  // Each shell's descendants outside its group, as listed before the signal: they outlive it unsignalled.
  const outside = new Map(left.map(g => {
    const seen = new Set([g.pid])
    const jobs = []
    for (let more = true; more; ) {
      more = false
      for (const r of rows) if (seen.has(r.ppid) && !seen.has(r.pid)) ((more = true), seen.add(r.pid), r.pgid !== g.pid && jobs.push(r))
    }
    return [g, jobs]
  }))
  const settle = (now) => {
    for (const k of ['termed', 'killed']) {
      const s = now ? out[k].filter(g => outside.get(g).some(j => now.some(r => r.pid === j.pid && r.start === j.start && r.command === j.command))) : []
      out.strays.push(...s)
      out[k] = out[k].filter(g => !s.includes(g))
    }
    return out
  }
  const signal = (sig, gs) => Promise.all(gs.map(g => run(['/bin/kill', `-${sig}`, '--', `-${g.pid}`], 5_000)))
  await signal('TERM', left)
  // The grace: read again each GRACE_STEP_MS until every group is gone or GRACE_MS has passed (one read without a pause).
  let mid
  for (let waited = 0; ; ) {
    if (o.pause) await o.pause(GRACE_STEP_MS)
    waited += GRACE_STEP_MS
    mid = await read()
    if (!o.pause || !mid || waited >= GRACE_MS || !left.some(g => live(mid, g))) break
  }
  if (!mid) return ((out.left = left), out)
  out.termed = left.filter(g => !live(mid, g))
  left = left.filter(g => live(mid, g))
  const unsafe = left.filter(g => !safe(mid, g))
  out.refused.push(...unsafe)
  left = left.filter(g => !unsafe.includes(g))
  // No pause, no grace: never SIGKILL a group that had no time to end on SIGTERM; it is left.
  if (!o.pause) out.left = left
  if (!left.length || !o.pause) return settle(mid)
  await signal('KILL', left)
  // A killed process is listed until its parent reaps it: read again for up to a second (with a pause) until gone.
  let after
  for (let i = 0; i < 10; i++) {
    const r = await read()
    if (!r) break
    after = r
    if (!o.pause || left.every(g => !r.some(x => x.pgid === g.pid))) break
    await o.pause(100)
  }
  out.killed = after ? left.filter(g => !after.some(r => r.pgid === g.pid)) : []
  out.left = left.filter(g => !out.killed.includes(g))
  return settle(after ?? mid)
}

async function stopThenWake(run, claude, session, text, o, shellsEnded) {
  const { tries = 40, pause } = o
  // After the stop: the group of each shell listed before it is ended (endGroups) while it is still that shell, its
  // leader now under pid 1 (`claude stop` leaves it there, measured 2026-11-08; one still under a live parent is not
  // the shell the stop left); never a group holding the session's own process.
  const endShells = async (shells, sessionPid) => {
    if (!shells.length) return ''
    const r = await endGroups(run, shells, { pause, leader: x => x.ppid === 1, spare: new Set([sessionPid]) })
    const ids = (gs) => gs.map(x => x.pid).join(' ')
    if (r.unchecked) return ((shellsEnded.left = true), `background shells not checked after the stop: ${ids(shells)}`)
    const notes = []
    const gone = [...r.termed, ...r.killed]
    if (gone.length) notes.push(`background shells ended after the stop: ${ids(gone)}${r.killed.length ? ` (SIGKILL after ${GRACE_MS / 1000} s: ${ids(r.killed)})` : ''}`)
    if (r.refused.length) notes.push(`background shells not signalled (a claude process or the session in its group): ${ids(r.refused)}`)
    if (r.left.length) notes.push(`background shells may still run (a kill failed, or ps could not tell after SIGTERM): ${ids(r.left)}`)
    if (r.strays.length) notes.push(`jobs of background shells may still run (in groups of their own, not signalled): ${ids(r.strays)}`)
    if (r.refused.length || r.left.length || r.strays.length) shellsEnded.left = true
    return notes.join('; ') || `background shells ended with the stop: ${shells.length}`
  }
  const list = () => listAgents(run, claude)
  const failed = { outcome: 'unreached', detail: 'claude agents --json failed' }
  const of = (l) => l.find(x => x.sessionId === session)
  // Listed with a process: an ended entry stays listed, yet nothing runs it (for the waits and the wake's check alike).
  // Dead here: ended, or working with no process (#924; the settle below tells it from a start).
  const dead = (x) => ended(x) || stalled(x)
  const up = (l) => { const x = of(l); return Boolean(x && !dead(x)) }
  // Gone: not listed, and the pid it was listed with (when known) runs no more; `ps -p` exits 1 for a pid that does
  // not run, and a ps that does not answer counts as still running. Once off the listing, only ps is read.
  let pid
  const gone = async () => {
    let off = false
    for (let i = 0; i < tries; i++) {
      if (i >= 3) await pause?.(250)
      if (!off) {
        const l = await list()
        if (!l) continue
        last = l
        if (up(l)) continue
        off = true
      }
      if (pid === undefined) return true
      const ps = await run(['/bin/ps', '-p', String(pid), '-o', 'pid='], 3_000)
      if (ps && !(ps.exitCode === 0 && ps.stdout.trim())) return true
    }
    return false
  }
  let last = await list()
  if (!last) return failed
  // One wake: the text alone, then a copy looked for by its words, else among the sessions new since it.
  let since = 0
  const wake = async () => {
    const before = new Set(last.map(x => x.sessionId))
    since = (await o.now?.()) ?? Date.now()
    const r = await run([claude, '--resume', session, '--bg', wakeText(text)], 30_000)
    const out = `${r?.stdout ?? ''}\n${r?.stderr ?? ''}`
    const copy = /started a copy as ([0-9a-f]{8,})/.exec(out)?.[1]
    if (copy) {
      // Its entry first (its folder and session, for its transcript), then the stop. A copy whose transcript holds
      // the answer has started on it, so the wake is not retried.
      const entry = (await list())?.find(x => x.id === copy)
      const stopped = (await run([claude, 'stop', copy], 15_000))?.exitCode === 0
      const started = Boolean(entry && (await o.copied?.(entry, since).catch(() => false)))
      return { outcome: 'forked', detail: `${copy}${stopped ? '' : ' (claude stop failed)'}${started ? ' (the answer in its transcript)' : ''}`, clean: stopped && !started }
    }
    // Claude Code prints these words before the text is in the session (#596; 617 ms against ~1.8 s, measured
    // 2026-12-13), and a worker so woken has sat idle with it unread (#1115). With o.confirm (ms), sent only once its
    // transcript shows the text, read each second; else unconfirmed. Without it (the pane), sent: the pane checks after.
    if (r?.exitCode === 0 && out.includes(`woke session ${session.slice(0, 8)}`)) {
      if (!o.confirm) return { outcome: 'sent', detail: '' }
      for (let waited = 0; ; waited += 1_000) {
        if (await o.landed?.(since).catch(() => false)) return { outcome: 'sent', detail: '' }
        if (waited >= o.confirm || !pause) break
        await pause(1_000)
      }
      return { outcome: 'unconfirmed', detail: `Claude Code said it woke the session, the text not in its transcript after ${Math.round(o.confirm / 1000)} s` }
    }
    // Not the words looked for, or no answer in time. A copy runs in the caller's folder under a new name (spike 1d), so
    // every background session new since the wake is a suspect, whatever its folder or name. One whose transcript holds
    // the answer is a copy and is stopped; any other (the owner may have started one just then) is left running and
    // named. Either way not retried: a retry would send the answer twice. Read up to three times, a second apart, until
    // the session or a suspect shows: one not listed yet would read as unreached, and that is retried.
    const isSuspect = (x) => x.kind === 'background' && x.sessionId !== session && !before.has(x.sessionId) && !o.others?.has(x.sessionId ?? '') && !(Number(x.startedAt) < since)
    let after
    for (let i = 0; i < 3 && !(after && (up(after) || after.some(isSuspect))); i++) {
      if (i) await pause?.(1_000)
      after = (await list()) ?? after
    }
    // A copy may not have written the answer yet: its transcript is read up to three times too.
    const copies = []
    let left = (after ?? []).filter(isSuspect)
    for (let i = 0; i < 3 && left.length; i++) {
      if (i) await pause?.(1_000)
      const held = await Promise.all(left.map(x => o.copied?.(x, since).catch(() => false)))
      copies.push(...left.filter((_, j) => held[j]))
      left = left.filter((_, j) => !held[j])
    }
    const stops = await Promise.all(copies.map(c => run([claude, 'stop', c.id || (c.sessionId ?? '').slice(0, 8)], 15_000)))
    const running = left.length ? `left running: ${left.map(x => `${x.id ?? x.sessionId}${x.name ? ` (${x.name})` : ''}`).join(', ')}` : ''
    if (copies.length) return { outcome: 'forked', detail: [copies.map((c, i) => `${c.id ?? c.sessionId}${stops[i]?.exitCode === 0 ? '' : ' (claude stop failed)'}`).join(' '), running].filter(Boolean).join('; ') }
    // Listed again: it woke, or something else (the owner) resumed it. Sent only when its transcript shows the text.
    // One still working with no pid counts as listed (#924): a resumed session reads so for its first ~2 s, and a wake
    // read as unreached would be retried and sent twice; its transcript decides, as for any listed one.
    const listed = Boolean(after && (up(after) || (of(after) && stalled(of(after)))))
    if (listed && (await o.landed?.(since).catch(() => false))) return { outcome: 'sent', detail: `listed after the wake, the answer in its transcript${running && `; ${running}`}` }
    if (running) return { outcome: 'forked', detail: `suspected copy not stopped (the answer not in its transcript); ${running}` }
    if (listed) return { outcome: 'unconfirmed', detail: 'listed after the wake, the answer not in its transcript' }
    return { outcome: 'unreached', detail: out.trim().split('\n').find(Boolean)?.slice(0, 200) ?? 'claude --resume failed' }
  }
  // Held, unless the owner pressed to stop a session that only runs background shells (and it still reads so now).
  // Working with no process is not held here: the settle decides it (#924).
  const held = async (x) => holds(x) && !stalled(x) && !(o.status && mayBeShell(x) && shellOnly(x, await o.status(x.pid).catch(() => undefined)))
  const a = of(last)
  // Pressed for its background shells: those are what holds it, and `claude stop` leaves each one running, moved to pid 1
  // (measured 2026-11-08), so they are listed here, before the second listing's fresh read, and ended after the stop.
  let shells
  let pressed = false
  if (a) {
    if (await held(a)) return heldAs(a)
    if (holds(a) && mayBeShell(a)) {
      pressed = true
      const ps = await run(PS_TREE, 5_000)
      shells = ps?.exitCode === 0 ? shellsIn(ps.stdout, a.pid) : undefined
    }
    // Read again right before the stop: a press or a job may have made it busy since, or the owner opened it.
    last = await list()
    if (!last) return failed
    const b = of(last)
    if (b && (await held(b))) return heldAs(b)
    if (b && b.pid !== a.pid && !dead(b)) return { outcome: 'busy', detail: 'another process since the first listing' }
    // Working with no pid at both reads: dead, or starting (#924). Read once more past the start window; one that got a
    // process meanwhile is running and held, never woken beside it. With no pause it cannot wait, so it is held too.
    if (b && stalled(b)) {
      if (!pause) return { outcome: 'busy', detail: 'working with no process: cannot wait to tell a start from a death' }
      await pause(STALL_SETTLE_MS)
      last = await list()
      if (!last) return failed
      const c = of(last)
      if (c && !dead(c)) return { outcome: 'busy', detail: `started since: ${stateOf(c)}` }
    }
    pid = a.pid
    // Gone between the two listings (its turn ended, or something stopped it), or ended between them (its process ended
    // on a question): its process may still be ending. One ended at both has no pid to wait for.
    if ((!b || (dead(b) && !dead(a))) && !(await gone())) return { outcome: 'unreached', detail: 'running after it left the listing' }
    if (b && !dead(b)) {
      const stop = await run([claude, 'stop', b.id || session.slice(0, 8)], 15_000)
      if (stop?.exitCode !== 0) return { outcome: 'unreached', detail: `claude stop failed${stop?.stderr ? `: ${stop.stderr.trim().split('\n')[0]}` : ''}` }
      if (!(await gone())) {
        // Its shells, not ended: they may run on once its process ends.
        if (pressed) (shellsEnded.note = 'background shells not ended: the session still ran after the stop', (shellsEnded.left = true))
        return { outcome: 'unreached', detail: 'still listed or running after claude stop' }
      }
      if (shells) shellsEnded.note = await endShells(shells, a.pid)
      else if (pressed) (shellsEnded.note = 'background shells not listed before the stop (ps failed)', (shellsEnded.left = true))
    }
  }
  // Listed as ended (or not listed) at both reads, yet a process may still hold the session: the listing drops its pid
  // before the process ends (tests/fixtures/real/wake-fork.ts), and a wake then starts a copy (#423). `pidOf` (its
  // <config>/sessions/<pid>.json, alive) gives that process: waited for as after a stop, and one that runs on is the
  // session running, held as busy for the caller to send by SendMessage, never woken.
  // A file left by a process that ended without removing it may name a pid given out again since: one whose start time
  // differs from the file's procStart (proc.mjs sameStart) is another process, never waited for.
  if (pid === undefined && o.pidOf) {
    const f = await o.pidOf(session).catch(() => undefined)
    const p = typeof f === 'number' ? f : f?.pid
    const reused = async () => typeof f?.procStart === 'string' && sameStart(p, f.procStart, parseStarts((await run(psStartArgv([p]), 3_000))?.stdout)) === false
    if (Number.isInteger(p) && p > 1 && !(await reused())) {
      pid = p
      if (!(await gone())) return { outcome: 'busy', detail: `its process ${p} still runs` }
    }
  }
  const first = await wake()
  if (first.outcome !== 'forked' || !first.clean) return { outcome: first.outcome, detail: first.detail }
  // Claude Code named the copy, it was stopped at once and its transcript holds no answer (the 2026-11-06 copy left
  // none), so the answer reached no one: once more, by itself. A copy found by its transcript already holds the
  // answer and may have acted on it, so that one is never retried. First 5 s (the fork measured settled 2.3 s after
  // the listing dropped it; with no pid to watch it is the only wait), then the same wait as after the stop. A retry
  // that fails is not tried again later (the pane retries unreached): it reads as forked.
  await pause?.(5_000)
  const off = await gone()
  if (await o.landed?.(since).catch(() => false)) return { outcome: 'sent', detail: `copy ${first.detail}; the answer in its transcript, not retried` }
  // Still listed or running: Claude Code said it runs ("already running in the background"), and the copy, stopped with
  // no answer in it, reached no one. So the session runs and has not got the answer: busy, for the caller to send by
  // SendMessage (worker.mjs) or once it is idle (the pane), never "it may have reached it" (#423: that lost an approval).
  if (!off) return { outcome: 'busy', detail: `running: Claude Code started copy ${first.detail} instead, stopped with no answer in it` }
  const second = await wake()
  if (second.outcome === 'sent') return { outcome: 'sent', detail: `retried once after copy ${first.detail}${second.detail && `; ${second.detail}`}` }
  return { outcome: second.outcome === 'unreached' ? 'forked' : second.outcome, detail: `copy ${first.detail}; retried once: ${second.outcome}${second.detail && ` ${second.detail}`}` }
}
