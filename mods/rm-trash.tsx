// rm → Trash: each plain `rm` in a command (alone or in an &&, || or ; chain) becomes a move into
// its own new folder in the Trash, so a delete can always be undone. Build, temp and cache folders
// are really removed, but only inside the session repo's top folder, when the path names one
// plainly and its real path stays inside it. Anything else that deletes and cannot be rewritten is
// denied with the way out: rm spelled with quotes, backslashes, a path or a wrapper; a shell fed
// a -c string, a pipe or a here-document that deletes; find -delete/-exec/-ok; rsync --delete;
// git clean other than a dry run; unlink, shred; interpreter code that reads from a pipe; shell
// here-documents that delete, and an unquoted here-document's $( ) or `…` that deletes; osascript `do shell script`
// with rm; a plain rm whose glob covers the top-level entries of / or home (rm -rf ~/*), by its spelling or where it
// lands when it runs (#586). A $NAME assigned literally earlier in the line goes to the Trash; one below $TMPDIR, $CLAUDE_JOB_DIR/tmp,
// or /tmp when TMPDIR is empty, is removed after a run-time check.
// Passes on as written, for Claude Code's own dangerous-rm check (2.1.330 on, #522): a line of plain rm commands, each
// naming the root, a top-level folder, home, or a folder holding the project and the shell's folder (nativeGuarded).
// Runs as written, nothing moved (owner 2026-11-19, about 300-430 refusals on a user Mac, none a real catch): an rm
// whose paths are built from $ or `…` and cannot be read, interpreter code (a here-document or one-liner) that
// deletes, and a program name built at run time ($(…), `…`, ${X}m, a bare $NAME in a line that deletes, a glob,
// xargs or parallel {}). Such a run is still denied when one of its shell words is /, ~, $HOME or the repo root
// ($PWD, $(pwd), git rev-parse --show-toplevel, the session's top folder), or everything in one, or its parent, or a
// name the same line sets to one; a built program given -r on such a word, or on . or a glob after a cd to one; a bare $NAME the line sets to rm anywhere, read as rm; a shell named at run time ($SHELL, "$(which bash)")
// whose script deletes, read as sh -c is: a -c string (after -- or options), a here-document or here-string, /dev/stdin,
// <(…), < <(…) or a pipe that only echoes plain words, and one fed what it cannot read when the line names a delete;
// and, for any line it cannot read exactly (a program built at run time, a shell fed a pipe, file, <(…) or $(…),
// interpreter code that deletes, an rm with a $ glob), a tripwire: denied when its raw text holds both a delete word and
// /, ~, $HOME, $PWD, $OLDPWD, pwd, dirname, realpath, the home folder (Path.home(), homedir()), the repo root or a
// switch file; a harmless line holding both is denied too. A recursive line built from $ or `…`, or one naming a
// delete, that the first probe lets run is probed again with the repo's top folder.
// The `rm-trash` switch at `off`, as the plugin's own `scripts/safety.mjs show --json` reports it
// for the session folder (that script owns the scopes and the owner's yes), turns the rewrite off;
// if it fails or answers anything else, the rewrite stays on. Not covered: git checkout -- ., git reset
// --hard, git rm -r, truncate and scripts in files (the auto-mode rules are the line there).
//
// Also, whatever the switch, three narrow checks that never matched an ordinary command:
// - Edit, Write and NotebookEdit of a switch file (safety*.json, workers.json, setup-state.json in the
//   onscope data folder, by resolved path) are denied (isSafetyFile).
// - `node …/safety.mjs …` runs only with the plugin's own file (plainSafety, ownScript).
// - While a switch change waits for the owner's yes (safety.pending.json holds a live entry, or
//   cannot be read), a nested `claude -p`, `--continue` or `--resume` is denied; one that skips
//   permissions always is.
// Owner decision (2026-11-02): the text guard on the data folder, the config-folder git checks and
// the runner check are gone. They blocked ordinary commands far more often than they caught anything
// (rule 7), and a text guard cannot hold the same user anyway. Lines are read through
// scripts/shell-words.mjs with sh/bash -c strings, eval and here-strings opened up (segments).
//
// Fails closed for rm and for those checks: if a hook throws before passing the call on, the call
// is denied (nothing is lost; the model can retry or the owner can switch the line off), while
// every other call goes ahead, so a broken mod never locks the session out of Bash.
import type { EngineInterface, Register } from 'claude-code'

import { bare, base, commands, holdsDeleteWord, SHELLS, trashCommand, WAY_OUT } from '../scripts/delete-match.mjs'
import { absDir } from '../scripts/lib/posix.mjs'
import { dataDir } from './lib/paths'
import { readVars } from './lib/rm-vars.mjs'

// The matcher lives in scripts/delete-match.mjs; mods/lib/requests.ts still reads these two from here.
export { bare, INTERP } from '../scripts/delete-match.mjs'

// The files Edit and Write may not touch in the data folder: safety.json, its side files, the
// worker registry (a session listed there never confirms a switch; the contract in docs/formats.md,
// "The master's data the core reads"), and /setup's record setup-state.json (/setup and safety
// defaults() trust it to say which settings entries are onscope's to remove).
const SAFETY_NAME = /^(safety\.[\w.]*json|workers\.json|setup-state\.json)$/i

type Word = { t: string; dyn: boolean; sub?: boolean; glob?: boolean; br?: boolean; rest?: string }
type Cmd = { w: Word[]; out: Word[]; piped: boolean; here: boolean; raw: string; start: number; end: number; depth: number; body?: string }

// Path checks for the safety.json guard. Compares fold case: on a case-insensitive volume a
// stat may keep the spelling's case, and over-guarding a same-named file elsewhere costs nothing.
async function real($: EngineInterface, path: string): Promise<string | undefined> {
  return (await $.fs.stat(path, { resolve: true }).catch(() => undefined))?.realPath
}
// Denied when the file's own folder is the data folder (even if the file is a link elsewhere) or
// the file resolves to a switch file there.
async function isSafetyFile($: EngineInterface, data: string | undefined, path: string): Promise<string | undefined> {
  const cut = path.lastIndexOf('/')
  const name = path.slice(cut + 1)
  if (!data || !SAFETY_NAME.test(name)) return undefined
  const target = `${(await real($, data)) ?? data}/${name}`
  const parent = cut < 0 ? '.' : path.slice(0, cut + 1)
  const placed = ((await real($, parent)) ?? parent).replace(/\/$/, '') + '/' + name
  const own = await real($, path)
  return [placed, own].some(p => p?.toLowerCase() === target.toLowerCase()) ? target : undefined
}

// The script word of the one plain form `node <path>/safety.mjs …` (which the native ask rule
// `Bash(node *safety.mjs* set *)` matches), or undefined. The hook then allows it only when that
// path is the plugin's own scripts/safety.mjs by real path.
export function plainSafety(command: string): string | undefined {
  const cs = commands(command)
  if (cs.length !== 1 || cs[0]?.w.some(x => x.dyn) || /[;&|<>`\n#\\]|\$\(/.test(command)) return undefined
  return /^\s*node\s+("[^"]*safety\.mjs"|'[^']*safety\.mjs'|[^\s"']*safety\.mjs)(\s|$)/.test(command) ? cs[0]?.w[1]?.t : undefined
}

// Whether a script word names the plugin's own scripts/safety.mjs, by real path.
async function ownScript($: EngineInterface, word: string, cwd: string): Promise<boolean> {
  const path = word.startsWith('/') ? word : `${cwd}/${word}`
  const own = `${$.plugin.root}/scripts/safety.mjs`
  return ((await real($, path)) ?? path).toLowerCase() === ((await real($, own)) ?? own).toLowerCase()
}

// The rm-trash value in force for the session folder and its repo top folder, from the plugin's
// own `safety.mjs show --json`. A failure or an answer it cannot read keeps the rewrite on.
async function shown($: EngineInterface, cwd: string): Promise<{ off: boolean; top: string | null }> {
  try {
    const r = await $.process.run(['node', `${$.plugin.root}/scripts/safety.mjs`, 'show', '--json', '--cwd', cwd], { cwd })
    const j = JSON.parse(r.stdout)
    return { off: r.exitCode === 0 && j?.lines?.['rm-trash']?.value === 'off', top: r.exitCode === 0 && typeof j?.top === 'string' ? j.top : null }
  } catch {
    return { off: false, top: null }
  }
}

// A nested claude that would carry a prompt into a session (-p, --continue, --resume).
const NESTED = /^(-p|--print|-c|--continue|-r|--resume|--session-id|--fork-session)(=|$)/
// claude by name, an installed version (…/claude/versions/<v>), or the npm package run by npx,
// bunx or pnpm dlx.
const CLAUDE = (t: string) => /^claude(-code)?$/.test(base(t)) || /(^|\/)claude\/versions\/[^/]+$/.test(t) || /^@anthropic-ai\/claude-code(@[^/]*)?$/.test(t)
// 'bypass' for a nested claude that skips permissions, 'nested' for one that carries a prompt into
// a session (-p, --continue, --resume), else undefined.
export function nestedClaude(command: string): 'bypass' | 'nested' | undefined {
  let found: 'nested' | undefined
  const cs = segments(command)
  const skips = (args: string[]) => args.some((a, j) => /^--(allow-)?dangerously-skip-permissions$/.test(a) || /^--permission-mode=bypassPermissions$/.test(a) || (a === '--permission-mode' && args[j + 1] === 'bypassPermissions'))
  // A program word built from $ may be claude: a skip flag anywhere on its line counts.
  const dyn = (x?: Word) => Boolean(x && (x.dyn || x.t.includes('{}')))
  const dynamic = cs.some(c => dyn(bare(c.w).w[0]))
  if (dynamic && skips(cs.flatMap(c => c.w.map(x => x.t)))) return 'bypass'
  for (const c of cs) {
    const k = c.w.findIndex(x => CLAUDE(x.t))
    if (k < 0 && !dyn(bare(c.w).w[0])) continue
    const args = (k < 0 ? bare(c.w).w.slice(1) : c.w.slice(k + 1)).map(x => x.t)
    if (skips(args)) return 'bypass'
    if (args.some(a => NESTED.test(a) || /^-[a-zA-Z]*[pcr][a-zA-Z]*$/.test(a))) found = 'nested'
  }
  return found
}

// The commands a line runs, with the strings of sh/bash -c, eval, and here-strings or here-documents
// fed to a shell opened up as commands of their own (xargs and the other wrappers come off in
// bare): the forms trashCommand reads as well.
export function segments(command: string, depth = 0): Cmd[] {
  const out: Cmd[] = []
  for (const c of commands(command)) {
    out.push(c)
    if (depth > 4) continue
    const { w } = bare(c.w)
    const name = base(w[0]?.t ?? '')
    const k = w.findIndex((x, j) => j > 0 && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(x.t))
    if (SHELLS.test(name) && k > 0 && w[k + 1]) out.push(...segments(w[k + 1]?.t ?? '', depth + 1))
    if (name === 'eval') out.push(...segments(w.slice(1).map(x => x.t).join(' '), depth + 1))
    if (SHELLS.test(name) && c.here && c.body) out.push(...segments(c.body, depth + 1))
  }
  return out
}

// An absolute path with `.`/`..` resolved, or undefined (relative, or the root itself).
function absPath(value: string | undefined): string | undefined {
  if (!value?.startsWith('/')) return undefined
  const parts: string[] = []
  for (const x of value.split('/')) {
    if (x === '..') parts.pop()
    else if (x && x !== '.') parts.push(x)
  }
  return parts.length ? `/${parts.join('/')}` : undefined
}

// Claude Code's own dangerous-rm check (measured on 2.1.330, #522) asks before an rm of the root, a top-level folder,
// the home folder, or the working folder or one of its parents, and refuses it where nobody can answer, in
// bypassPermissions too. A rewrite into a move hides the rm from it: a headless bypass session moved its whole working
// folder to the Trash unasked. So a plain rm naming one of those, spelled as an absolute or ~ path, is passed on as
// written for that check. A relative one (., ..) stays a move: this hook cannot tell which folder the shell is in.
// Only a line whose every command is such an rm, with no `$`-built or glob word, passes: a line that also holds another
// command (another rm, a find -delete) keeps the move, so nothing else in it runs as a real delete once someone approves.
// Every path of the rm must be such a path, so no other path in it is really deleted once someone approves. The path
// must be spelled as it resolves (no `.`, `..` or `//` in it), and the rm must be the line's own first word spelled
// `rm` (no wrapper such as timeout or xargs, no \rm or quotes) with no `--`: those were not measured. folders are the session's project root
// ($.session.root()) and the shell's folder ($.session.cwd()); a folder counts only when it holds both, since which of
// the two the native check reads was not measured once a cd moved the shell.
export function nativeGuarded(command: string, home: string | undefined, folders: (string | undefined)[]): boolean {
  const resolved = (value: string | undefined) => absDir(value, true)
  const h = resolved(home)
  const held = folders.map(resolved)
  const all = commands(command)
  return all.length > 0 && all.every(c => {
    const w = c.w
    if (w[0]?.src !== 'rm' || w.some(x => x.dyn || x.glob || x.t === '--')) return false
    const paths = w.slice(1).filter(x => !x.t.startsWith('-'))
    return paths.length > 0 && paths.every(x => {
      const literal = h && /^~(\/|$)/.test(x.t) ? h + x.t.slice(1) : x.t
      const path = resolved(literal)
      if (!path || path !== (literal.replace(/\/+$/, '') || '/')) return false
      const holds = (f: string | undefined) => Boolean(f && (f === path || f.startsWith(`${path}/`)))
      return path === '/' || path.split('/').length === 2 || path === h || held.every(holds)
    })
  })
}

// That check was measured on 2.1.330 only: an older engine, or one that cannot say, keeps the move.
async function hasNativeRmCheck($: EngineInterface): Promise<boolean> {
  try {
    const [major, minor, patch] = (await $.session.version()).version.split(/[.-]/).map(Number)
    return major > 2 || (major === 2 && (minor > 1 || (minor === 1 && patch >= 330)))
  } catch {
    return false
  }
}

// The Trash folder: ONSCOPE_TRASH_DIR when set, else ~/.Trash (macOS) or the freedesktop Trash.
// Only an absolute path that is not / is used; none means the rm is denied, never run as written.
async function trashDir($: EngineInterface): Promise<string | undefined> {
  const set = await $.env.get('ONSCOPE_TRASH_DIR')
  if (set) return absPath(set)
  const raw = await $.env.get('HOME')
  if (!raw?.startsWith('/')) return undefined
  const home = absPath(raw) ?? ''
  return (await $.fs.exists(`${home}/.Trash`)) ? `${home}/.Trash` : `${home}/.local/share/Trash/files`
}

// Whether safety.pending.json holds an entry still alive under the lifetimes in docs/formats.md, the same test as
// pending() in scripts/safety-confirm.mjs (which prunes only on its next write, so a file can outlive its entries:
// a stale preview once denied every nested claude for two days). A proposed request lives 15 minutes, an armed
// preview and a set token 60 s. Missing, empty or unparseable: nothing waits (safety-confirm reads it as empty too).
// A file that exists but cannot be read (EACCES, EPERM) answers 'unreadable': the caller denies, because a hidden
// file may hold a live request, and safety-confirm also refuses to treat it as empty.
async function switchWaits($: EngineInterface, data: string): Promise<boolean | 'unreadable'> {
  const path = `${data}/safety.pending.json`
  const text = await $.fs.read(path).catch(async () => ((await $.fs.exists(path).catch(() => true)) ? null : ''))
  if (text === null) return 'unreadable'
  type Entry = { request?: unknown; at?: unknown; armed?: unknown } | null
  let p: { sessions?: unknown; sets?: unknown } | null
  try {
    p = JSON.parse(text)
  } catch {
    return false
  }
  const now = Date.now()
  // The same comparison as pending(), JS coercion included, so a value it counts live ("123", [123]) counts here too.
  const live = (at: unknown, ms: number) => now - (at as number) < ms
  const all = (o: unknown): Entry[] => (o && typeof o === 'object' ? Object.values(o) : [])
  return all(p?.sessions).some(e => (e?.request ? live(e.at, 15 * 60_000) : live(e?.armed, 60_000))) || all(p?.sets).some(t => live(t?.at, 60_000))
}

const SAFETY_DENY = (why: string) => ({ deny: `onscope: ${why}. Nothing was changed.` })
export const register: Register = on => {
  const pathOf = (e: unknown) => String((e as { file_path?: string }).file_path ?? (e as { notebook_path?: string }).notebook_path ?? '')
  for (const tool of ['Edit', 'Write', 'NotebookEdit'] as const) {
    on('tool.call', { tool }, async ($, e, next) => {
      const file = await isSafetyFile($, await dataDir($), pathOf(e))
      if (!file) return next(e)
      const how = /setup-state\.json$/i.test(file) ? '`/setup`, run by the owner' : '`safety.mjs set`, which asks the owner'
      return SAFETY_DENY(`${file} is an onscope switch file; it changes only through ${how}`)
    }).catch(($, e, next) => (next.called || !SAFETY_NAME.test(base(pathOf(e))) ? next(e) : SAFETY_DENY('the safety.json guard failed')))
  }

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const data = await dataDir($)
    const nested = nestedClaude(e.command)
    if (nested === 'bypass') return SAFETY_DENY('a nested claude may not skip permissions')
    const waits = nested && (!data || (await switchWaits($, data)))
    if (waits === 'unreadable') return SAFETY_DENY(`${data}/safety.pending.json could not be read, so a switch change may be waiting for the owner's yes and a nested claude may not run; ask the owner to check that file`)
    if (waits) return SAFETY_DENY('a switch change waits for the owner\'s own yes, and a nested claude prompt is not the owner\'s message; ask the owner first')
    const script = plainSafety(e.command)
    if (script && !(await ownScript($, script, await $.session.cwd()))) return SAFETY_DENY(`only the plugin's own ${$.plugin.root}/scripts/safety.mjs may run here, not ${script}`)
    const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '.')
    // rm paths built from $ that can be read: literal values put in, temp ones checked when they run (lib/rm-vars).
    // The probe judges the whole line with each temp rm as a plain rm, so the line's other denies still hold.
    const vars = readVars(e.command, stamp)
    let probe = trashCommand(vars.probe, '/T', stamp)
    // A recursive delete built from $ or backticks, or a line naming a delete the guard cannot read exactly, runs as
    // written unless it names the repo root, which only the checkout's top tells (master review: $X -rf /w/repo/* ran;
    // review of 8bc5f4a: python3 -c 'shutil.rmtree("/w/repo")' ran), so that line alone is probed again with the top; the
    // top is an absolute path, so a line naming a delete and no /name (npm rm left-pad) starts no process.
    const rootProbe = !probe.command && !probe.deny &&
      ((/[$`]/.test(e.command) && /\s-\w*[rR]|\s--recursive\b/.test(e.command)) || (holdsDeleteWord(e.command) && /\/[\w.-]/.test(e.command)))
    if (!probe.command && !probe.deny && !rootProbe) return next(e)
    const here = await shown($, await $.session.cwd())
    if (rootProbe) {
      probe = trashCommand(vars.probe, '/T', stamp, here.top ?? undefined)
      if (!probe.command && !probe.deny) return next(e)
    }
    if (here.off) return next(e)
    if (probe.deny) return { deny: probe.deny }
    if ((await hasNativeRmCheck($)) && nativeGuarded(e.command, await $.env.get('HOME'), [await $.session.root(), await $.session.cwd()])) return next(e)
    // With no temp rm, command is the probe, whose rewrite was just read.
    if (vars.temps && !trashCommand(vars.command, '/T', stamp).command) return next({ ...e, command: vars.restore(vars.command) })
    const trash = await trashDir($)
    if (!trash) return { deny: `onscope rm-trash: no usable Trash folder (ONSCOPE_TRASH_DIR or HOME must be an absolute path), so this rm did not run and nothing was deleted. ${WAY_OUT}` }
    return next({ ...e, command: vars.restore(trashCommand(vars.command, trash, stamp, here.top).command as string) })
  }).catch(($, e, next) =>
    next.called || (!plainSafety(e.command) && !nestedClaude(e.command) && !trashCommand(e.command, '/T', 'S').command && !trashCommand(e.command, '/T', 'S').deny)
      ? next(e)
      : { deny: `${$.plugin.name}: the rm → Trash check failed, so this command did not run and nothing was deleted. Retry it, or the owner can say "turn rm-trash off".` },
  )
}
