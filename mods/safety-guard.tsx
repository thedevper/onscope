// The onscope safety checks on tool calls that no permission rule can hold, kept from the rm-trash mod when its rm
// rewrite went (#702: a plain rm is now Claude Code's own, with its rm approval and onscope's Bash(rm *) deny rule;
// user files go to the Trash with `trash`). Four narrow checks that never matched an ordinary command:
// - Edit, Write and NotebookEdit of a switch file (safety*.json, workers.json, setup-state.json in the
//   onscope data folder, by resolved path) are denied (isSafetyFile), and so is a Bash write to one (switchDeny).
// - `node …/safety.mjs …` runs only with the plugin's own file (plainSafety, ownScript).
// - While a switch change waits for the owner's yes (safety.pending.json holds a live entry, or
//   cannot be read), a nested `claude -p`, `--continue` or `--resume` is denied; one that skips
//   permissions always is.
// - A folder tree deleted by an interpreter's inline code (python3 -c "shutil.rmtree(…)", node -e "fs.rmSync(…,
//   {recursive: true})", os.system('rm -rf …')) is denied (interpDelete, #830): no rm approval sees it.
// Lines are read through scripts/shell-words.mjs with sh/bash -c strings, eval and here-strings opened up (segments).
//
// Fails closed for those checks: if a hook throws before passing the call on, a call one of them names is denied
// (nothing is lost; the model can retry), while every other call goes ahead, so a broken mod never locks the session
// out of Bash.
import type { EngineInterface, Register } from 'claude-code'

import { bare, base, commands, interpDelete, readings, segments, switchDeny } from '../scripts/delete-match.mjs'
import { dataDir } from './lib/paths'
import { isWin, toolPath, winSlash } from './lib/win-path.mjs'

// The matcher lives in scripts/delete-match.mjs; mods/lib/requests.ts still reads these from here.
export { bare, INTERP, readings, segments } from '../scripts/delete-match.mjs'

// The files Edit and Write may not touch in the data folder: safety.json, its side files, the
// worker registry (a session listed there never confirms a switch; the contract in docs/formats.md,
// "The master's data the core reads"), and /setup's record setup-state.json (/setup and the session-start
// push ask migration, safety migratePushAsk(), trust it to say which settings entries are onscope's to remove).
const SAFETY_NAME = /^(safety\.[\w.]*json|workers\.json|setup-state\.json)$/i

// Whether a path's own name is a switch file's, for when the guard fails before it can read the folder.
export const namesSwitch = (path: string, win: boolean) => SAFETY_NAME.test(base(toolPath(path, win)))

type Word = { t: string; dyn: boolean }

// Path checks for the safety.json guard. Compares fold case: on a case-insensitive volume a
// stat may keep the spelling's case, and over-guarding a same-named file elsewhere costs nothing.
// A real path of Windows comes back with / between its parts, as dataDir() gives the data folder.
async function real($: EngineInterface, path: string): Promise<string | undefined> {
  const found = (await $.fs.stat(path, { resolve: true }).catch(() => undefined))?.realPath
  return found && isWin(found) ? winSlash(found) : found
}
// Denied when the file's own folder is the data folder (even if the file is a link elsewhere) or
// the file resolves to a switch file there.
async function isSafetyFile($: EngineInterface, data: string | undefined, given: string): Promise<string | undefined> {
  if (!data) return undefined
  const win = isWin(data)
  // ~ is the home folder to the tool. On Windows HOME may name another one than USERPROFILE: each is tried.
  const homes = [await $.env.get('HOME'), win ? await $.env.get('USERPROFILE') : undefined]
  for (const path of new Set(homes.map(home => toolPath(given, win, home)))) {
    const found = await switchFileAt($, data, path)
    if (found) return found
  }
  return undefined
}
// The same for one path from toolPath().
async function switchFileAt($: EngineInterface, data: string, path: string): Promise<string | undefined> {
  const cut = path.lastIndexOf('/')
  const name = path.slice(cut + 1)
  const own = await real($, path)
  // The resolved name counts too (#926): a link named notes.json to safety.json is that switch file.
  const ownName = own?.slice(own.lastIndexOf('/') + 1)
  // Each name that is a switch file's is tried, so a link named safety.json to workers.json is stopped too.
  const names = [name, ownName].filter((n): n is string => n !== undefined && SAFETY_NAME.test(n))
  if (!names.length) return undefined
  const dir = (await real($, data)) ?? data
  const parent = cut < 0 ? '.' : path.slice(0, cut + 1)
  const placed = ((await real($, parent)) ?? parent).replace(/\/$/, '') + '/' + name
  return names.map(n => `${dir}/${n}`).find(target => [placed, own].some(p => p?.toLowerCase() === target.toLowerCase()))
}

// The script word of the one plain form `node <path>/safety.mjs …` (which the native ask rule
// `Bash(node *safety.mjs* set *)` matches), or undefined. The hook then allows it only when that
// path is the plugin's own scripts/safety.mjs by real path. On Windows a quoted path may hold \ too.
export function plainSafety(typed: string, win = false): string | undefined {
  const command = win ? typed.replace(/"[^"]*"|'[^']*'/g, q => q.replace(/\\/g, '/')) : typed
  const cs = commands(command)
  if (cs.length !== 1 || cs[0]?.w.some(x => x.dyn) || /[;&|<>`\n#\\]|\$\(/.test(command)) return undefined
  return /^\s*node\s+("[^"]*safety\.mjs"|'[^']*safety\.mjs'|[^\s"']*safety\.mjs)(\s|$)/.test(command) ? cs[0]?.w[1]?.t : undefined
}

// Whether a script word names the plugin's own scripts/safety.mjs, by real path.
async function ownScript($: EngineInterface, word: string, cwd: string): Promise<boolean> {
  const win = isWin($.plugin.root)
  const at = win ? winSlash(word) : word
  const path = at.startsWith('/') || (win && isWin(at)) ? at : `${cwd}/${at}`
  const own = `${$.plugin.root}/scripts/safety.mjs`
  return ((await real($, path)) ?? path).toLowerCase() === ((await real($, own)) ?? own).toLowerCase()
}

// A nested claude that would carry a prompt into a session (-p, --continue, --resume).
const NESTED = /^(-p|--print|-c|--continue|-r|--resume|--session-id|--fork-session)(=|$)/
// claude by name, an installed version (…/claude/versions/<v>), or the npm package run by npx,
// bunx or pnpm dlx.
const CLAUDE = (t: string) => /^claude(-code)?$/.test(base(t)) || /(^|\/)claude\/versions\/[^/]+$/.test(t) || /^@anthropic-ai\/claude-code(@[^/]*)?$/.test(t)
// 'bypass' for a nested claude that skips permissions, 'nested' for one that carries a prompt into
// a session (-p, --continue, --resume), else undefined. The strictest answer of the line's readings (#1315).
export function nestedClaude(command: string): 'bypass' | 'nested' | undefined {
  const found = readings(command).map(nestedIn)
  return found.includes('bypass') ? 'bypass' : found.find(Boolean)
}
function nestedIn(cs: ReturnType<typeof segments>): 'bypass' | 'nested' | undefined {
  let found: 'nested' | undefined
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
  // Both path fields, whichever tool: a NotebookEdit carrying a stray file_path beside its notebook_path is checked on
  // each (#889), as nothing here shows the engine drops the stray one. As given: toolPath() reads them.
  const pathsOf = (e: unknown) => {
    const { file_path: f, notebook_path: n } = e as { file_path?: unknown; notebook_path?: unknown }
    return [f, n].filter(p => p !== undefined && p !== null).map(String)
  }
  on('tool.call', { tool: ['Edit', 'Write', 'NotebookEdit'] }, async ($, e, next) => {
    const data = await dataDir($)
    for (const p of pathsOf(e)) {
      const file = await isSafetyFile($, data, p)
      if (!file) continue
      const how = /setup-state\.json$/i.test(file) ? '`/setup`, run by the owner' : '`safety.mjs set`, which asks the owner'
      return SAFETY_DENY(`${file} is an onscope switch file; it changes only through ${how}`)
    }
    return next(e)
  }).catch(($, e, next) => (next.called || !pathsOf(e).some(p => namesSwitch(p, isWin($.plugin.root))) ? next(e) : SAFETY_DENY('the safety.json guard failed')))

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const data = await dataDir($)
    const nested = nestedClaude(e.command)
    if (nested === 'bypass') return SAFETY_DENY('a nested claude may not skip permissions')
    const waits = nested && (!data || (await switchWaits($, data)))
    if (waits === 'unreadable') return SAFETY_DENY(`${data}/safety.pending.json could not be read, so a switch change may be waiting for the owner's yes and a nested claude may not run; ask the owner to check that file`)
    if (waits) return SAFETY_DENY('a switch change waits for the owner\'s own yes, and a nested claude prompt is not the owner\'s message; ask the owner first')
    const script = plainSafety(e.command, isWin($.plugin.root))
    if (script && !(await ownScript($, script, await $.session.cwd()))) return SAFETY_DENY(`only the plugin's own ${$.plugin.root}/scripts/safety.mjs may run here, not ${script}`)
    const deny = switchDeny(e.command) ?? interpDelete(e.command)
    if (deny) return deny
    return next(e)
  }).catch(($, e, next) =>
    next.called || (!plainSafety(e.command, isWin($.plugin.root)) && !nestedClaude(e.command) && !switchDeny(e.command) && !interpDelete(e.command))
      ? next(e)
      : { deny: `${$.plugin.name}: the safety check failed, so this command did not run and nothing was changed. Retry it.` },
  )
}
