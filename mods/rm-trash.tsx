// rm → Trash: each plain `rm` in a command (alone or in an &&, || or ; chain) becomes a move into
// its own new folder in the Trash, so a delete can always be undone. Build, temp and cache folders
// are really removed, but only inside the session repo's top folder, when the path names one
// plainly and its real path stays inside it. Anything else that deletes and cannot be rewritten is
// denied with the way out: rm spelled with quotes, backslashes, a path or a wrapper; a shell fed
// a -c string, a pipe or a here-document that deletes; find -delete/-exec/-ok; rsync --delete;
// git clean other than a dry run; unlink, shred; interpreter one-liners that delete or shell out
// to a delete, or that read their code from a pipe or here-document; osascript `do shell script`
// with rm; a command name built from $ in a line naming rm; paths built from $ or `...`.
// The `rm-trash` switch at `off`, as the plugin's own `scripts/safety.mjs show --json` reports it
// for the session folder (that script owns the scopes and the owner's yes), turns the rewrite off;
// if it fails or answers anything else, the rewrite stays on. Not covered: git checkout -- ., git reset
// --hard, git rm -r, truncate and scripts in files (the auto-mode rules are the line there).
//
// Also, whatever the switch, the switch files are guarded by resolved path (text and real path):
// safety*.json and workers.json in the onscope data folder, and the plugin's own scripts/safety.mjs.
// skills/safety/SKILL.md says what this guards and its known limits; each rule's details are at
// its function below.
// - Edit, Write and NotebookEdit of a switch file are denied (isSafetyFile).
// - In the data folder (the shell folder, or git -C / tar -C / unzip -d there) only the read set
//   runs (READ, reads). Elsewhere a command outside it is denied when a word or redirect resolves
//   into the data folder or onto the plugin's safety.mjs, after known variables expand; so is a
//   $-built word or pattern that may name it, find -exec or xargs near it, and an extraction or
//   recursive copy into a folder above it (guard). git log, diff and the other reads pass, and
//   so do the plain words of the `claude plugin` subcommands that take a plugin or marketplace
//   name (PLUGIN_NAMES). A `for x in …` header's words are paths, without the NAMES pattern rule.
// - In the config folder, git may not bring in a tree that has onscope/ (gitInConfig).
// - The plugin's own worker.mjs and map.mjs do not run with a substitution in their words (runnerCode).
// - `safety.mjs set` runs only as one plain `node …/safety.mjs …` command of the plugin's own
//   file; inline code naming the switch files is denied (plainSafety, safetyBypass).
// - While a switch change waits for the owner's yes (safety.pending.json exists), a nested
//   `claude -p`, `--continue` or `--resume` is denied; one that skips permissions always is.
// Lines are read through scripts/shell-words.mjs with sh/bash -c strings, eval and here-strings
// opened up (segments). Every git call starts with GIT_SAFE. Known limit: code run another way by
// the same user can still write the files; only an OS sandbox closes that.
//
// Fails closed for rm and for those guards: if a hook throws before passing the call on, the call
// is denied (nothing is lost; the model can retry or the owner can switch the line off), while
// every other call goes ahead, so a broken mod never locks the session out of Bash.
import type { EngineInterface, Register } from 'claude-code'

import { GIT_SAFE, LINES } from '../scripts/safety-lines.mjs'
import { shellWords } from '../scripts/shell-words.mjs'
import { dataDir } from './lib/paths'

const DISPOSABLE = /^(node_modules|dist|build|out|target|coverage|\.next|\.nuxt|\.turbo|\.cache|cache|tmp|temp|__pycache__|\.pytest_cache)$/
const FLAGS = /^-[rRfivdI]+$|^--(recursive|force|verbose|dir)$/
const SHELL_CHARS = /[;&|<>`$()\n\\]/
const SHELLS = /^(sh|bash|zsh|dash|ksh|mksh|ash|yash|fish|csh|tcsh)$/
export const INTERP = /^(node|nodejs|bun|deno|tsx|python[\d.]*|perl|ruby|php|osascript)$/
// Wrappers that run their argument as the command, with the flags that take a value.
const WRAPPERS: Record<string, RegExp | null> = { sudo: /^-[ugChpU]$/, doas: /^-[uC]$/, xargs: /^-[IinPLdEsa]$/, command: null, exec: /^-a$/, builtin: null, nohup: null, time: null, nice: /^-n$/, env: /^-[uCS]$/, timeout: /^-[sk]$/, caffeinate: /^-[tw]$/, stdbuf: /^-[ioe]$/, xcrun: /^--(sdk|toolchain)$/, ionice: /^-[cn]$/, chrt: null, taskset: null, busybox: null, watch: /^-[n]$/, parallel: /^-[jS]$/, script: /^-[Ft]$/, rtk: null }
// The files of the safety switches: safety.json, its side files, the script that writes them, and
// the worker registry (a session listed there never confirms a switch).
const SAFETY_NAME = /^(safety\.(mjs|[\w.]*json)|workers\.json)$/i
const DELETES_IN_CODE = /os\.remove|\.unlink\(|\bunlink\s*[("'$]|rmtree|rmSync|unlinkSync|rm_r|rmdir|File\.(delete|unlink)|FileUtils\.rm/
const KEYWORDS = /^(then|do|else|elif|if|while|until|!|\{|\})$/

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const unquote = (s: string) => s.replace(/^(["'])(.*)\1$/, '$2')
const base = (s: string) => s.slice(s.lastIndexOf('/') + 1)
const WAY_OUT = 'Use a plain `rm <paths>` (on its own, or joined with && or ;), or the owner can say "turn rm-trash off".'
const denied = (why: string) => ({ deny: `onscope rm-trash: this delete cannot be moved to the Trash (${why}), so it did not run and nothing was deleted. ${WAY_OUT}` })

type Word = { t: string; dyn: boolean; sub?: boolean; glob?: boolean; br?: boolean; rest?: string }
type Cmd = { w: Word[]; out: Word[]; piped: boolean; here: boolean; raw: string; start: number; end: number; depth: number }

// The simple commands of a shell line (scripts/shell-words.mjs, shared with the secret scan).
export const commands = (command: string): Cmd[] => shellWords(command) as Cmd[]

// Assignments, keywords and wrappers (with their flags) removed from the front of a command.
export function bare(words: Word[]): { w: Word[]; wrapped: boolean; inner?: string } {
  const w = words.filter(x => !KEYWORDS.test(x.t))
  let wrapped = false
  for (;;) {
    const a = w[0]?.t ?? ''
    if (/^[A-Za-z_]\w*=/.test(a)) w.shift()
    else if (Object.hasOwn(WRAPPERS, base(a))) {
      const val = WRAPPERS[base(a)]
      wrapped = true
      w.shift()
      while (w.length && (/^-/.test(w[0]?.t ?? '') || /^[A-Za-z_]\w*=/.test(w[0]?.t ?? '') || /^\d+[smhd]?$/.test(w[0]?.t ?? ''))) {
        const f = w.shift() as Word
        if (f.t === '-S' && base(a) === 'env') return { w, wrapped, inner: w.map(x => x.t).join(' ') }
        if (val?.test(f.t)) w.shift()
      }
      if (base(a) === 'script') w.shift()
      if (base(a) === 'rtk' && w[0]?.t === 'proxy') w.shift()
    } else return wrapped && /\s/.test(w[0]?.t ?? '') ? { w, wrapped, inner: w.map(x => x.t).join(' ') } : { w, wrapped }
  }
}

// What makes one simple command a delete, if anything.
function form(c: Cmd, whole: string): string | undefined {
  const { w, wrapped, inner } = bare(c.w)
  if (inner !== undefined) return deleteForm(inner)
  if (w[0]?.dyn && /\b(rm|unlink|shred)\b/.test(whole)) return 'a command name built from $ in a line that deletes'
  const name = base(w[0]?.t ?? '')
  const args = w.slice(1).map(x => x.t)
  const code = () => {
    const k = args.findIndex(a => /^(-[a-zA-Z]*[ceE]|-p|--eval|--print|-r)$/.test(a))
    return k < 0 ? '' : args.slice(k + 1).join(' ')
  }
  if (/^(rm|unlink|shred|srm)$/.test(name)) return wrapped || w[0]?.t !== 'rm' ? `${name} run another way` : 'rm with shell syntax around it'
  if (SHELLS.test(name) || name === 'eval') {
    if (c.piped || c.here) return 'a shell reading commands from a pipe or here-document'
    const k = name === 'eval' ? 0 : args.findIndex(a => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a))
    return k < 0 ? undefined : deleteForm(args.slice(name === 'eval' ? 0 : k + 1).join(' ')) && `${name} runs a string that deletes`
  }
  if (name === 'osascript') return /do shell script/i.test(code()) && /\b(rm|unlink|shred)\b/.test(code()) ? 'osascript runs a shell delete' : undefined
  if (INTERP.test(name)) {
    const src = code()
    if (!src && (c.piped || c.here) && !args.some(a => !a.startsWith('-'))) return `${name} reading code from a pipe or here-document`
    const strings = [...src.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`([^`]*)`/g)].map(m => m[1] ?? m[2] ?? m[3] ?? '')
    return DELETES_IN_CODE.test(src) || strings.some(t => deleteForm(t)) ? `a ${name} one-liner that deletes` : undefined
  }
  if (name === 'find') {
    if (args.includes('-delete')) return 'find -delete'
    for (let k = 0; k < args.length; k++) {
      if (!/^-(exec|execdir|ok|okdir)$/.test(args[k] as string)) continue
      const end = args.findIndex((a, j) => j > k && (a === ';' || a === '+'))
      const run = args.slice(k + 1, end < 0 ? undefined : end)
      const prog = base(run[0] ?? '')
      if (/^(rm|unlink|shred|srm|mv)$/.test(prog) || SHELLS.test(prog) || INTERP.test(prog) || deleteForm(run.join(' '))) return 'find runs a delete for each file'
    }
  }
  if (name === 'rsync' && args.some(a => /^--(delete|remove-source-files)/.test(a))) return 'rsync --delete'
  if (name === 'git') {
    let k = 0
    while (k < args.length && args[k]?.startsWith('-')) k += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[k] as string) ? 2 : 1
    if (args[k] !== 'clean') return undefined
    let dry = false
    for (let j = k + 1; j < args.length; j++) {
      const a = args[j] as string
      if (a === '-e' || a === '--exclude') j++
      else if (a === '-n' || a === '--dry-run' || (/^-[a-zA-Z]+$/.test(a) && a.includes('n') && !a.includes('e'))) dry = true
    }
    return dry ? undefined : 'git clean'
  }
  return undefined
}

const deleteForm = (seg: string, whole = seg): string | undefined => commands(seg).map(c => form(c, whole)).find(Boolean)

// A path rm may really remove: no `..`, glob or ~, and its first or last segment a disposable
// name. Answers the disposable folder and its name, for the real-path check at run time.
function exempt(word: string): { dir: string; name: string } | undefined {
  const p = unquote(word)
  if (/[*?[\]{}~]/.test(p) || /(^|\/)\.\.(\/|$)/.test(p)) return undefined
  const segs = p.split('/').filter(s => s && s !== '.')
  const lead = p.startsWith('/') ? '/' : ''
  if (!segs.length) return undefined
  if (DISPOSABLE.test(segs[0] as string)) return { dir: lead + segs[0], name: segs[0] as string }
  if (DISPOSABLE.test(segs.at(-1) as string)) return { dir: lead + segs.join('/'), name: segs.at(-1) as string }
  return undefined
}

// One simple `rm [flags] paths` as a shell script: a new folder in the Trash for this call, every
// user path moved there (mv -n, never over another entry), disposable ones removed after their
// real path is checked to stay inside the disposable folder and inside the repo top folder `top`.
function rewrite(seg: string, trash: string, stamp: string, top: string | null | undefined): { command?: string; deny?: string } {
  const words = seg.trim().match(/"[^"]*"|'[^']*'|\S+/g) ?? []
  const flags: string[] = []
  let k = 1
  for (let w = words[k]; w?.startsWith('-'); w = words[++k]) {
    if (w === '--') {
      k++
      break
    }
    if (!FLAGS.test(w)) return denied(`rm flag ${w}`)
    flags.push(w)
  }
  const paths = words.slice(k)
  if (!paths.length) return {}
  const force = flags.some(f => /^-[^-]*f/.test(f) || f === '--force')
  const recursive = flags.some(f => /^-[^-]*[rR]/.test(f) || f === '--recursive')
  const dir = flags.some(f => /^-[^-]*d/.test(f) || f === '--dir')
  const checks = [
    force ? '[ -e "$1" ] || [ -L "$1" ] || return 0' : 'if [ ! -e "$1" ] && [ ! -L "$1" ]; then echo "rm: $1: No such file or directory" >&2; rc=1; return; fi',
    recursive || dir ? '' : 'if [ -d "$1" ] && [ ! -L "$1" ]; then echo "rm: $1: is a directory" >&2; rc=1; return; fi',
  ].filter(Boolean)
  const parts = [
    `T=${quote(trash)}`,
    `mkdir -p "$T" && D=$(mktemp -d "$T/onscope-${stamp}-XXXXXX") || exit 1`,
    'rc=0; i=0',
    'real() { if [ -d "$1" ] && [ ! -L "$1" ]; then (cd -P -- "$1" && pwd -P); else d=$(cd -P -- "$(dirname -- "$1")" && pwd -P) && printf "%s/%s" "${d%/}" "$(basename -- "$1")"; fi; }',
    'inside() { [ ! -L "$1" ] && [ ! -L "$2" ] && rd=$(real "$2") && pd=$(cd -P -- "$(dirname -- "$2")" && pwd -P) && [ "$rd" = "${pd%/}/$3" ] && rp=$(real "$1") && case "$rp" in "$rd"|"$rd"/*) case "$rd" in "$TOP"/*) true;; *) false;; esac;; *) false;; esac; }',
    `trash() { ${checks.join('; ')}; i=$((i+1)); mv -n -- "$1" "$D/$i-$(basename -- "$1")" && [ ! -e "$1" ] && [ ! -L "$1" ] || { echo "rm: $1: could not be moved to the Trash" >&2; rc=1; }; }`,
  ]
  if (top) parts.push(`TOP=${quote(top)}`)
  const userPaths: string[] = []
  for (const p of paths) {
    const ex = top ? exempt(p) : undefined
    if (!ex) userPaths.push(p)
    else parts.push(`if inside ${quote(unquote(p))} ${quote(ex.dir)} ${quote(ex.name)}; then rm ${flags.join(' ')} -- ${quote(unquote(p))} || rc=1; else trash ${quote(unquote(p))}; fi`)
  }
  if (userPaths.length) parts.push(`for f in ${userPaths.join(' ')}; do trash "$f"; done`)
  parts.push('[ "$i" -gt 0 ] && echo "onscope: moved $i item(s) to $D instead of deleting them" >&2', 'rmdir "$D" 2>/dev/null', 'exit $rc')
  return { command: `( ${parts.join('; ')} )` }
}

// The command with every plain rm rewritten, a deny for a delete that cannot be, or {} when
// nothing in it deletes. `top` is the session repo's real top folder: disposable folders are
// exempt only inside it, and with none nothing is exempt.
export function trashCommand(command: string, trash: string, stamp: string, top?: string | null): { command?: string; deny?: string } {
  let out = ''
  let last = 0
  let changed = false
  for (const c of commands(command)) {
    const found = form(c, command)
    if (!found) continue
    // Only a plain top-level rm is rewritten: no pipe in or out, redirect, group or substitution.
    const plain = c.depth === 0 && !c.piped && !c.here && !c.out.length && !/^\s*\|(?!\|)/.test(command.slice(c.end))
    if (!plain || !/^\s*rm\s/.test(c.raw) || SHELL_CHARS.test(c.raw)) return denied(/\$|`/.test(c.raw) ? 'paths built from $ or `...`' : found)
    const r = rewrite(c.raw, trash, stamp, top)
    if (r.deny) return r
    if (!r.command) continue
    out += command.slice(last, c.start) + r.command
    last = c.end
    changed = true
  }
  return changed ? { command: out + command.slice(last) } : {}
}

// Path checks for the safety.json guard. Compares fold case: on a case-insensitive volume a
// stat may keep the spelling's case, and over-guarding a same-named file elsewhere costs nothing.
async function real($: EngineInterface, path: string): Promise<string | undefined> {
  return (await $.fs.stat(path, { resolve: true }).catch(() => undefined))?.realPath
}
async function isSafetyFile($: EngineInterface, data: string | undefined, path: string): Promise<string | undefined> {
  const cut = path.lastIndexOf('/')
  const name = path.slice(cut + 1)
  if (!data || !SAFETY_NAME.test(name) || /\.mjs$/i.test(name)) return undefined
  const target = `${(await real($, data)) ?? data}/${name}`
  const own = await real($, path)
  const parent = cut < 0 ? '.' : path.slice(0, cut + 1)
  const placed = own ?? ((await real($, parent)) ?? parent).replace(/\/$/, '') + '/' + name
  return placed.toLowerCase() === target.toLowerCase() ? target : undefined
}

// The script word of the one plain form `node <path>/safety.mjs …` (which the native ask rule
// `Bash(node *safety.mjs* set *)` matches), or undefined. The hook then allows it only when that
// path is the plugin's own scripts/safety.mjs by real path.
export function plainSafety(command: string): string | undefined {
  const cs = commands(command)
  if (cs.length !== 1 || cs[0]?.w.some(x => x.dyn) || /[;&|<>`\n#\\]|\$\(/.test(command)) return undefined
  return /^\s*node\s+("[^"]*safety\.mjs"|'[^']*safety\.mjs'|[^\s"']*safety\.mjs)(\s|$)/.test(command) ? cs[0]?.w[1]?.t : undefined
}

// Whether a word may name a switch file or the data folder: onscope, safety. or workers. anywhere
// in it, once Claude Code's plugin install paths (plugins/cache/<marketplace>/<plugin>[/<version>],
// plugins/marketplaces/<name>) and the .onscope-source marker are taken out (issue #1). Those
// parts hold no $ and no segment starting with `.`, so a `..` out of them is still read.
const PLUGIN_PATH = /plugins\/cache\/[^/$.][^/$]*\/[^/$.][^/$]*(\/[^/$.][^/$]*)?|plugins\/marketplaces\/[^/$.][^/$]*|\.onscope-source(?![\w$.{-])/gi
const namesSwitch = (t: string) => /onscope|safety\.|workers\./i.test(t.replace(PLUGIN_PATH, ''))

// A Bash command that could change the safety switches other than through that plain form.
// Words are read with quotes, backslashes and $( ) taken apart first.
export function safetyBypass(command: string, env: Env = {}): string | undefined {
  const FILE = 'safety.json changes only through `safety.mjs set`, which asks the owner'
  const SET = 'run `safety.mjs set` as its own plain `node …/safety.mjs set …` command, so the owner is asked'
  if (plainSafety(command)) return undefined
  const cs = commands(command)
  const text = cs.map(c => c.w.map(x => x.t).join(' ')).join(' ; ')
  const lineWord = new RegExp(`(^|\\s)(${LINES.join('|')})(\\s|$)`)
  if (/safety\.mjs/i.test(text) && /(^|\s)set(\s|$)/.test(text)) return SET
  // A word built from $ counts only when it names a switch file or folder itself, not when the
  // line does elsewhere, nor for the plugin's own path or the .onscope-source marker (issue #1).
  const named = cs.flatMap(c => c.w.map(x => expand(x, env, undefined))).find(x => x.dyn && namesSwitch(x.t))
  if (named) return `${named.t} is built from $ and may name an onscope switch file or the data folder; spell the path out, or change a switch with \`safety.mjs set\`, which asks the owner`
  for (const c of cs) {
    const { w } = bare(c.w)
    const name = base(w[0]?.t ?? '')
    const args = w.slice(1).map(x => x.t)
    const line = args.join(' ')
    if (/(^|\s)set\s/.test(line) && lineWord.test(line) && /(^|\s)(off|auto)(\s|$)/.test(line)) return SET
    if (INTERP.test(name) && args.some(a => /^(-[a-zA-Z]*[ceE]|-p|--eval|--print|-r)$/.test(a)) && /safety|writeJsonAtomic|onscope|workers\.json/i.test(line)) return FILE
  }
  return undefined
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

// The `claude plugin` subcommands whose words are plugin names (claude plugin --help, 2.1.316).
const PLUGIN_NAMES = /^(install|i|uninstall|remove|update|enable|disable|configure|details|list|prune|autoremove)$/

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

// A path as the shell would reach it from `dir`: ~ is home, a relative path needs a known dir.
// undefined when it cannot be known.
function reach(dir: string | undefined, p: string, home: string | undefined): string | undefined {
  const full = /^~(\/|$)/.test(p) ? (home ? home + p.slice(1) : undefined) : p.startsWith('/') ? p : dir ? `${dir}/${p}` : undefined
  if (!full) return undefined
  const parts: string[] = []
  for (const x of full.split('/')) {
    if (x === '..') parts.pop()
    else if (x && x !== '.') parts.push(x)
  }
  return `/${parts.join('/')}`
}

// The read set: in the data folder nothing else runs, and elsewhere only these may name a path in
// it. Output only to /dev/null (fd copies are not redirects), no assignment or `script` before it,
// and none of the options that write or run code.
const READ = /^(cat|head|tail|ls|stat|wc|grep|diff|file|jq|echo|printf|test|\[|realpath|readlink|du|tree|rg|sed|find|pwd|true|false|which|type|basename|dirname|export|unset|declare|typeset|readonly|local)$/
const READ_LIST = 'the read set (cat, head, tail, ls, stat, wc, grep, diff, file, jq, echo, printf, test, realpath, readlink, du, tree, rg, sed -n, find, without their write options)'
const SINK = /^\/dev\/(null|stdout|stderr)$/
function reads(c: Cmd, w: Word[]): boolean {
  const name = base(w[0]?.t ?? '')
  if (!READ.test(name) || c.out.some(o => o.dyn || !SINK.test(o.t))) return false
  if (c.w.some(x => !w.includes(x) && (/^[A-Za-z_]\w*=/.test(x.t) || base(x.t) === 'script'))) return false
  const t = w.slice(1).map(a => a.t)
  const has = (re: RegExp) => t.some(a => re.test(a))
  if (name === 'jq') return !has(/^(-i|--in-place)$/)
  if (name === 'tree') return !has(/^(-o|--output)/)
  if (name === 'rg') return !has(/^--(pre|hostname-bin)(=|$)/)
  if (name === 'file') return !has(/^-[a-zA-Z]*C|^--compile/)
  if (name === 'find') return !has(/^-(exec|execdir|ok|okdir|delete|fprint0?|fprintf|fls)$/)
  if (name !== 'sed') return true
  if (has(/^--(in-place|file)|^-[a-zA-Z]*[if]/) || !has(/^--(quiet|silent)$|^-[a-zA-Z]*n/)) return false
  const scripts: string[] = []
  for (let k = 0; k < t.length; k++) {
    const a = t[k] as string
    if (a === '--expression' || /^-[a-zA-Z]*e$/.test(a)) scripts.push(t[++k] ?? '')
    else if (a.startsWith('--expression=')) scripts.push(a.slice(13))
  }
  if (!scripts.length) scripts.push(t.find(a => !a.startsWith('-')) ?? '')
  return !scripts.some(x => /[wWe]/.test(x.replace(/\\./g, '').replace(/\/[^/]*\//g, '')))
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

// A word with HOME, CLAUDE_CONFIG_DIR, CLAUDE_PLUGIN_ROOT, CLAUDE_PROJECT_DIR and PWD (the folder
// the command runs in) expanded. It stays dynamic only while another $ or a substitution remains;
// `rest` is its text without the expanded parts, for the name check.
type Env = Record<string, string | undefined>
async function knownEnv($: EngineInterface): Promise<Env> {
  return {
    HOME: absPath(await $.env.get('HOME')),
    CLAUDE_CONFIG_DIR: absPath(await $.env.get('CLAUDE_CONFIG_DIR')),
    CLAUDE_PLUGIN_ROOT: absPath(await $.env.get('CLAUDE_PLUGIN_ROOT')),
    CLAUDE_PROJECT_DIR: absPath(await $.env.get('CLAUDE_PROJECT_DIR')),
  }
}
function expand(x: Word, env: Env, dir: string | undefined): Word {
  if (!x.dyn) return x
  const value = (n: string) => (n === 'PWD' ? dir : env[n])
  const ref = /\$\{(\w+)\}|\$(\w+)/g
  const t = x.t.replace(ref, (m, a, b) => value(a ?? b) ?? m)
  return { ...x, t, rest: x.t.replace(ref, (m, a, b) => (value(a ?? b) ? '' : m)), dyn: Boolean(x.sub) || t.includes('$') }
}

// The commands of a line with the folder each runs in, following cd, pushd and popd from `cwd` as
// the secret scan does. `at` is where it works (git -C, tar -C, unzip -d). undefined stands for a
// folder that cannot be known (cd to an expansion, cd -). Known variables are expanded first.
type Step = { c: Cmd; w: Word[]; name: string; args: Word[]; dir: string | undefined; at: string | undefined; head?: boolean }
export function steps(command: string, cwd: string | undefined, home: string | undefined, env: Env = {}): Step[] {
  let dir = cwd
  const stack: (string | undefined)[] = []
  const out: Step[] = []
  for (const raw of segments(command)) {
    const c = { ...raw, w: raw.w.map(x => expand(x, env, dir)), out: raw.out.map(x => expand(x, env, dir)) }
    const { w } = bare(c.w)
    const name = base(w[0]?.t ?? '')
    const args = w.slice(1)
    if (name === 'cd' || name === 'pushd') {
      if (name === 'pushd') stack.push(dir)
      const a = args.find(x => !/^-[LPe@]+$/.test(x.t))
      dir = !a ? home : a.dyn || a.t === '-' ? undefined : reach(dir, a.t, home)
      continue
    }
    if (name === 'popd') {
      if (stack.length) dir = stack.pop()
      continue
    }
    if (!w.length && !c.out.length) continue
    // A plain `for x in words` header runs nothing; its words are still checked as paths, since x
    // carries them into the body (issue #1). zsh's short `for x (…) cmd` runs cmd in the same
    // words, so it is no header.
    if (name === 'for' && /^[A-Za-z_]\w*$/.test(args[0]?.t ?? '') && args[1]?.t === 'in' && !c.out.length) {
      out.push({ c, w, name, args: args.slice(2), dir, at: dir, head: true })
      continue
    }
    const t = args.map(x => x.t)
    const valueOf = (re: RegExp) => {
      const k = t.findIndex(a => re.test(a))
      if (k < 0) return null
      const v = t[k]?.includes('=') ? t[k]?.slice(t[k].indexOf('=') + 1) : t[k + 1]
      return v === undefined || args[k + 1]?.dyn ? undefined : reach(dir, v, home)
    }
    let at: string | undefined | null = null
    if (name === 'git') {
      for (let k = 0; k < t.length && t[k]?.startsWith('-'); k += /^(-C|-c|--git-dir|--work-tree|--namespace|--config-env)$/.test(t[k] as string) ? 2 : 1) {
        if (t[k] === '-C') at = args[k + 1]?.dyn ? undefined : reach(at ?? dir, t[k + 1] ?? '', home)
      }
    } else if (/tar$/.test(name)) at = valueOf(/^(-C|--directory)(=|$)/)
    else if (name === 'unzip') at = valueOf(/^-d$/)
    out.push({ c, w, name, args, dir, at: at === null ? dir : at })
  }
  return out
}

// The subcommand of a git command and its index in args.
function gitSub(args: Word[]): { sub: string; k: number } {
  const t = args.map(a => a.t)
  let k = 0
  while (k < t.length && t[k]?.startsWith('-')) k += /^(-C|-c|--git-dir|--work-tree|--namespace|--config-env)$/.test(t[k] as string) ? 2 : 1
  return { sub: t[k] ?? '', k }
}
// git subcommands that only read the work tree: their words are not checked as paths.
const GIT_READS = /^(log|diff|show|grep|status|blame|branch|tag|commit|push|fetch|remote|rev-parse|rev-list|ls-files|ls-tree|describe|shortlog|reflog|cat-file|check-ignore|var|version|help|whatchanged|count-objects)$/
// git config keys that run no program and move no file; the rest are not written in the config
// folder, nor with --global or --system.
const SAFE_KEY = /^(user\.[\w.-]+|branch\.[^\s]+\.description|color\.[\w.-]+|core\.quotepath|init\.defaultbranch|pull\.(rebase|ff)|push\.(default|autosetupremote)|fetch\.prune|log\.(date|decorate|abbrevcommit)|advice\.[\w.-]+|diff\.(algorithm|renames|colormoved)|merge\.conflictstyle|rerere\.enabled)$/i
function configWrite(r: string[]): string | undefined {
  if (r.some(a => /^(--get.*|--list|-l|get|list)$/.test(a))) return undefined
  if (r.some(a => /^(-e|--edit|edit|--remove-section|--rename-section|remove-section|rename-section)$/.test(a))) return 'git config edits or moves a whole section'
  const words: string[] = []
  for (let k = 0; k < r.length; k++) {
    const a = r[k] as string
    if (/^(-f|--file|--blob|--type|--default|--comment|--value)$/.test(a)) k++
    else if (!a.startsWith('-') && !/^(set|unset)$/.test(a)) words.push(a)
  }
  const key = words[0]
  return key && SAFE_KEY.test(key) ? undefined : `git config writes ${key ?? 'a key it does not name'}; only user.*, branch.*.description and display keys may be set here`
}

// git subcommands that bring a tree into the working folder.
const GIT_TREE = /^(checkout|switch|merge|pull|reset|rebase|cherry-pick|revert|restore|read-tree|am|apply|stash|worktree)$/
// Built-in subcommands, which no alias can stand for.
const GIT_BUILTIN = /^(add|rm|mv|config|init|clone|gc|clean|notes|archive|bisect|bundle|format-patch|range-diff|sparse-checkout|submodule|maintenance|prune|repack|fsck|mergetool|difftool|replace|request-pull)$/

// Why a git command run in the config folder (a repo there, such as dotclaude) could write the
// switch files, or undefined. Every revision it may bring in is checked with ls-tree for onscope/;
// anything git cannot tell is a reason. Also a reason: a pull or merge from a path or URL, another
// --git-dir or --work-tree, an alias, -c or a config key outside SAFE_KEY, a patch naming onscope/.
// git config --global or --system keeps the same SAFE_KEY allowlist anywhere (guard calls configWrite).
async function gitInConfig($: EngineInterface, dir: string, args: Word[], line: string, home: string | undefined): Promise<string | undefined> {
  const t = args.map(a => a.t)
  if (/(^|[\s;&|(])GIT_(DIR|WORK_TREE)=/.test(line) || t.some(a => /^--(git-dir|work-tree)(=|$)/.test(a))) return 'git with another --git-dir or --work-tree in the config folder'
  const { sub, k } = gitSub(args)
  const rest = args.slice(k + 1)
  const r = rest.map(a => a.t)
  const git = (...a: string[]) => $.process.run(['git', ...GIT_SAFE, ...a], { cwd: dir }).catch(() => undefined)
  for (let j = 0; j < k; j++) {
    const a = t[j] as string
    const set = /^(-c|--config-env)$/.test(a) ? t[j + 1] ?? '' : /^-c./.test(a) ? a.slice(2) : a.startsWith('--config-env=') ? a.slice(13) : undefined
    const key = set?.split('=')[0] ?? ''
    if (set !== undefined && (args[j + 1]?.dyn || !SAFE_KEY.test(key))) return `git -c ${key} in the config folder (an alias or a program setting)`
  }
  if (args[k]?.dyn) return 'git with a subcommand built from $ in the config folder'
  if (sub && !GIT_TREE.test(sub) && !GIT_READS.test(sub) && !GIT_BUILTIN.test(sub)) {
    const a = await git('config', '--get', `alias.${sub}`)
    if (!a || (a.exitCode !== 0 && a.exitCode !== 1)) return `git cannot tell whether ${sub} is an alias`
    if (a.exitCode === 0) return `git ${sub} is an alias (${a.stdout.trim()}), which is not run in the config folder`
  }
  if (sub === 'config') return configWrite(r)
  if (!GIT_TREE.test(sub) || (sub === 'stash' && !/^(pop|apply)$/.test(r[0] ?? ''))) return undefined
  if (sub === 'am' || sub === 'apply') {
    const files = rest.filter(a => !a.t.startsWith('-'))
    if (!files.length || files.some(a => a.dyn)) return `git ${sub} reads a patch that cannot be checked`
    for (const f of files) {
      const text = await $.fs.read(reach(dir, f.t, home) ?? f.t).catch(() => undefined)
      if (text === undefined || /(^|[\s/])onscope\//.test(String(text))) return `git ${sub} ${f.t} may write onscope/ (or cannot be read)`
    }
    return undefined
  }
  const pos = rest.filter(a => !a.t.startsWith('-'))
  if ((sub === 'pull' || sub === 'merge') && pos.some(a => a.dyn || /:\/\/|^[.~/]|^[^/\s]+:/.test(a.t))) return `git ${sub} from a path or URL in the config folder`
  // Each word git accepts as a commit (and --source=), HEAD, the upstream and FETCH_HEAD for a pull
  // or merge, the remote branch a pull names, and the stash entry with its untracked files.
  const revs = new Set<string>(['HEAD'])
  const end = r.indexOf('--')
  for (const a of end < 0 ? rest : rest.slice(0, end)) {
    if (a.dyn) return `git ${sub} with a revision built from $`
    const v = a.t.startsWith('-') ? (a.t.includes('=') ? a.t.slice(a.t.indexOf('=') + 1) : '') : a.t
    if (v) revs.add(v)
    if (v && sub === 'revert') revs.add(`${v}^`)
  }
  if (rest.some(a => a.t === '-')) revs.add('@{-1}')
  if (sub === 'rebase' && !pos.length) revs.add('@{u}')
  if (sub === 'pull' || sub === 'merge') ['@{u}', 'FETCH_HEAD'].forEach(v => revs.add(v))
  if (sub === 'pull' && pos.length >= 2) revs.add(`${pos[0]?.t}/${pos[1]?.t}`)
  if (sub === 'stash') {
    const entry = r.find(a => /^stash@\{\d+\}$|^\d+$/.test(a)) ?? 'stash@{0}'
    const e = /^\d+$/.test(entry) ? `stash@{${entry}}` : entry
    revs.add(e)
    revs.add(`${e}^3`)
  }
  for (const rev of revs) {
    const v = await git('rev-parse', '--verify', '-q', `${rev}^{commit}`)
    if (!v || (v.exitCode !== 0 && v.exitCode !== 1)) return `git cannot tell what ${rev} brings in`
    if (v.exitCode !== 0) continue
    const ls = await git('ls-tree', '-r', '--name-only', v.stdout.trim(), '--', 'onscope')
    if (!ls || ls.exitCode !== 0) return `git cannot tell what ${rev} brings in`
    if (ls.stdout.trim()) return `${rev} holds ${ls.stdout.trim().split('\n')[0]}, which git ${sub} would write over the switch files`
  }
  return undefined
}

// An absolute path with `.`/`..` resolved, or undefined (relative, or the root itself).
function absPath(value: string | undefined): string | undefined {
  const p = value?.startsWith('/') ? reach(undefined, value, undefined) : undefined
  return p === '/' ? undefined : p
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

const SAFETY_DENY = (why: string) => ({ deny: `onscope: ${why}. Nothing was changed.` })
// A path built from $ that may stand for the data folder, the plugin or a switch file.
const NAMES = /onscope|claude|home|xdg|~|safety\.|workers\.json/i
const onlyReads = (command: string) =>
  segments(command).every(c => {
    const { w } = bare(c.w)
    return /^(cd|pushd|popd)$/.test(base(w[0]?.t ?? '')) || (!w.length && !c.out.length) || reads(c, w)
  })
// The runners of onscope's master and map, which take ids and paths in their words.
const RUNNERS = ['skills/master/scripts/worker.mjs', 'skills/map/scripts/map.mjs']
const RUNNER_NAME = /(^|\/)(worker|map)\.mjs$/i
const runnerNamed = (command: string) => /(worker|map)\.mjs/i.test(segments(command).flatMap(c => c.w.map(x => x.t)).join(' '))
const CODE_IN_LINE = /\$\(|`|<\(|>\(|=\(|\$\{(?!\w+\})|[*?\]]\([^)]*\)|\(#q/

// Why a line runs the plugin's own worker.mjs or map.mjs (by real path) with a word that carries
// a substitution, a process substitution, a ${…} operator or a zsh glob qualifier, or undefined.
async function runnerCode($: EngineInterface, command: string): Promise<string | undefined> {
  if (!runnerNamed(command) || !CODE_IN_LINE.test(command)) return undefined
  const home = absPath(await $.env.get('HOME'))
  const owns = await Promise.all(RUNNERS.map(async r => ((await real($, `${$.plugin.root}/${r}`)) ?? `${$.plugin.root}/${r}`).toLowerCase()))
  const lineCode = /=\(|[*?\]]\([^)]*\)|\(#q/.test(command)
  for (const { c, dir } of steps(command, await $.session.cwd(), home, await knownEnv($))) {
    const code = lineCode || c.w.some(x => x.sub || /\$\{(?!\w+\})/.test(x.t))
    if (!code) continue
    for (const x of c.w) {
      if (!RUNNER_NAME.test(x.t)) continue
      const p = x.dyn ? undefined : reach(dir, x.t, home)
      if (!p) return `${x.t} may be the plugin's own runner, and this command has a substitution in its words`
      if (owns.includes(((await real($, p)) ?? p).toLowerCase())) return `${p} is the plugin's own runner; run it with plain words, without a substitution, process substitution, \${…} operator or glob qualifier`
    }
  }
  return undefined
}

// A glob segment (* ? [..] {a,b}) as a regex for one whole name.
function globRegex(seg: string): RegExp {
  let re = ''
  for (let k = 0; k < seg.length; k++) {
    const c = seg[k] as string
    const close = seg.indexOf(']', k + 2)
    if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else if (c === '[' && close > 0) {
      const body = seg.slice(k + 1, close)
      re += `[${body.startsWith('!') ? `^${body.slice(1)}` : body}]`
      k = close
    } else if (c === '{') re += '('
    else if (c === '}') re += ')'
    else if (c === ',') re += '|'
    else re += c.replace(/[.+^$()|\\]/g, '\\$&')
  }
  try {
    return new RegExp(`^${re}$`, 'i')
  } catch {
    return /^/
  }
}

// Why a Bash line could change the switch files, naming the file or folder it hit, or undefined.
async function guard($: EngineInterface, command: string, data: string | undefined): Promise<string | undefined> {
  if (onlyReads(command)) return undefined
  if (!data) return /onscope|safety\.[\w.]*json|workers\.json/i.test(command) ? 'the onscope data folder is unknown here, so a command naming it cannot be checked' : undefined
  const home = absPath(await $.env.get('HOME'))
  // A path and its real path (or its folder's), compared fold case.
  const resolve = async (p: string) => {
    const r = await real($, p)
    const cut = p.lastIndexOf('/')
    const parent = r ? undefined : cut > 0 ? await real($, p.slice(0, cut)) : undefined
    return [p, ...(r ? [r] : parent ? [parent + p.slice(cut)] : [])]
  }
  const under = (d: string, root: string) => {
    const [a, b] = [d.toLowerCase(), root.toLowerCase()]
    return a === b || a.startsWith(b.endsWith('/') ? b : `${b}/`)
  }
  const datas = await resolve(data)
  const configs = await resolve(data.slice(0, data.lastIndexOf('/')) || '/')
  const owns = await resolve(`${$.plugin.root}/scripts/safety.mjs`)
  const hit = async (p: string) => (await resolve(p)).find(r => datas.some(d => under(r, d)) || owns.some(o => o.toLowerCase() === r.toLowerCase()))
  const above = async (p: string) => (await resolve(p)).some(r => datas.some(d => under(d, r)))
  // The name of the folder below `p` on the way down to the data folder, if p is above it.
  const nextName = async (p: string) => {
    for (const r of await resolve(p)) {
      const root = r.endsWith('/') ? r : `${r}/`
      const d = datas.find(x => x.toLowerCase().startsWith(root.toLowerCase()))
      if (d) return d.slice(root.length).split('/')[0]
    }
    return undefined
  }
  const all = steps(command, await $.session.cwd(), home, await knownEnv($))
  // Every plain path on the line, for find -exec and xargs.
  const paths = all.flatMap(s => s.c.w.filter(x => !x.dyn && !x.glob && (/^[/~.]/.test(x.t) || x.t.includes('/'))).map(x => reach(s.dir, x.t, home)))
  for (const { c, w, name, args, dir, at, head } of all) {
    if (reads(c, w)) continue
    const what = `\`${name || 'a redirect'}\``
    const outs = c.out.filter(o => o.dyn || !SINK.test(o.t))
    if (dir === undefined || at === undefined) {
      const risky = [...args, ...outs].find(x => (x.dyn ? NAMES.test(x.rest ?? x.t) : x.t !== '' && !/^[-/~]/.test(x.t)))
      if (risky) return `${what} runs in a folder that cannot be known, and ${risky.t} could reach the onscope data folder`
    } else {
      for (const d of new Set([dir, at])) {
        const r = await hit(d)
        if (r && datas.some(x => under(r, x))) return `${what} runs in the onscope data folder ${data}, where only ${READ_LIST} runs`
      }
    }
    const viaXargs = c.w.some(x => !w.includes(x) && base(x.t) === 'xargs')
    const findExec = name === 'find' && args.some(a => /^-(exec|execdir|ok|okdir)$/.test(a.t))
    if (viaXargs || findExec) {
      for (const p of [...paths, ...(findExec ? [dir] : [])]) {
        if (p && ((await hit(p)) || (await above(p)))) return `${what} runs a command for each file found, and ${p} is the onscope data folder or a folder above it`
      }
    }
    const gitRead = name === 'git' && GIT_READS.test(gitSub(args).sub) && !args.some(a => /^--output(=|$)/.test(a.t))
    // The `claude plugin` subcommands that take plugin or marketplace names, not paths: there a
    // plain word without / . or ~ is a name (`claude plugin update onscope` in the config folder,
    // issue #1). Only its own arguments: an assignment or a wrapper's words before it stay paths.
    const [s1, s2] = [args[1]?.t ?? '', args[2]?.t ?? '']
    // Only the bare `claude` from PATH, on a line that defines no function or alias of that name.
    const pluginCli = w[0]?.t === 'claude' && !w[0]?.dyn && !/\bclaude\s*\(\s*\)|\bfunction\s+claude\b|\balias\b/.test(command) && args[0]?.t === 'plugin' &&(PLUGIN_NAMES.test(s1) || (s1 === 'marketplace' && /^(update|remove|rm|list)$/.test(s2)))
    const isName = (x: Word) => pluginCli && args.includes(x) && !x.dyn && !x.glob && !x.br && !/^[.~]|\//.test(x.t)
    // A for header has only its words after `in`.
    const own = head ? args : gitRead ? [] : c.w.filter(x => !isName(x))
    for (const word of [...own, ...outs]) {
      const values = (t: string) => [t, ...(t.includes('=') ? [t.slice(t.indexOf('=') + 1)] : [])]
      const literal = async (t: string) => {
        for (const v of values(t)) {
          const p = reach(dir, v, home)
          const r = p && (await hit(p))
          if (r) return `${what} touches ${r}, a switch file or the onscope data folder; outside \`safety.mjs set\` only ${READ_LIST} may`
        }
        return undefined
      }
      if (word.dyn) {
        if (NAMES.test(word.rest ?? word.t)) return `${what} has a path built from $ that may name the onscope data folder (${word.t})`
        for (const v of values(word.t)) {
          const pre = word.sub ? '' : v.slice(0, Math.max(0, v.indexOf('$')))
          const p = /^[/~]/.test(pre) && pre.includes('/') ? reach(dir, pre.slice(0, pre.lastIndexOf('/')) || '/', home) : undefined
          if (p && ((await hit(p)) || (await above(p)))) return `${what} has a path built from $ that starts in ${p}, at or above the onscope data folder`
        }
        continue
      }
      if (word.glob || (word.br && /\{[^{}]*(,|\.\.)[^{}]*\}/.test(word.t))) {
        // A for header's pattern writes nothing itself: only the exact checks below apply, so
        // `for d in ~/.claude/skills/*/` passes while `for d in ~/.claude/*` does not.
        // Only for a pattern globRegex reads as the shell does: no [[:class:]], {a..b}, extglob or \.
        const modeled = !/\[\[?[:=.]|\{[^{}]*\.\.[^{}]*\}|[()\\]/.test(word.t)
        if (!(head && modeled) && NAMES.test(word.t)) return `${what} has a pattern that may name the onscope data folder (${word.t})`
        const m = /\{([^{}]*,[^{}]*)\}/.exec(word.t)
        for (const alt of m ? (m[1] as string).split(',').map(x => word.t.replace(m[0], x)) : [word.t]) {
          const g = alt.search(/[*?[{]/)
          if (g < 0) {
            const why = await literal(alt)
            if (why) return why
            continue
          }
          const pre = alt.slice(0, g)
          const cut = pre.lastIndexOf('/')
          const folder = reach(dir, cut >= 0 ? pre.slice(0, cut) || '/' : '.', home)
          if (!folder) continue
          if (await hit(folder)) return `${what} has a pattern (${word.t}) inside the onscope data folder`
          // The segment that names the next folder down must be able to match its name; the
          // folder right above the data folder counts as well when the pattern stops there.
          const next = await nextName(folder)
          const seg = alt.slice(cut + 1).split('/')[0] as string
          const last = !alt.slice(cut + 1).includes('/')
          if (next && globRegex(seg).test(next) && (!last || datas.some(d => d.toLowerCase().endsWith(`/${next.toLowerCase()}`)))) return `${what} has a pattern (${word.t}) that may match ${folder}/${next}, on the way to the onscope data folder`
        }
        continue
      }
      const why = await literal(word.t)
      if (why) return why
    }
    if (name === 'git') {
      const { sub, k } = gitSub(args)
      const why = sub === 'config' && args.slice(k + 1).some(a => /^--(global|system)$/.test(a.t)) ? configWrite(args.slice(k + 1).map(a => a.t)) : undefined
      if (why) return why
    }
    if (dir === undefined || at === undefined || !(await above(at))) continue
    // A folder above the data folder: an extraction into it, or a recursive copy or sync whose
    // destination is a folder above the data folder.
    const t = args.map(a => a.t)
    const flags = t.filter(a => a.startsWith('-'))
    if (/tar$/.test(name) && (flags.some(f => /^-[a-zA-Z]*x/.test(f) || /^--(extract|get)$/.test(f)) || /^[a-zA-Z]*x[a-zA-Z]*$/.test(t[0] ?? ''))) return `${what} extracts into ${at}, a folder above the onscope data folder`
    if (name === 'unzip' && !flags.some(f => /^-[a-zA-Z]*[lvtzZ]/.test(f))) return `${what} extracts into ${at}, a folder above the onscope data folder`
    if ((name === 'cp' && flags.some(f => /^-[a-zA-Z]*[rRa]/.test(f) || /^--(recursive|archive)$/.test(f))) || name === 'rsync' || name === 'ditto') {
      const k = t.findIndex(a => a === '-t' || a.startsWith('--target-directory'))
      const word = k >= 0 ? (t[k]?.includes('=') ? { t: t[k].slice(t[k].indexOf('=') + 1), dyn: !!args[k]?.dyn } : args[k + 1]) : [...args].reverse().find(a => !a.t.startsWith('-'))
      const dest = word && !word.dyn ? reach(dir, word.t, home) : undefined
      if (!dest || (await above(dest))) return `${what} copies a folder into ${dest ?? 'a folder built from $'}, above the onscope data folder`
    }
    if (name === 'git' && (await resolve(at)).some(r => configs.some(x => under(r, x)))) {
      const why = await gitInConfig($, at, args, command, home)
      if (why) return why
    }
  }
  return undefined
}

export const register: Register = on => {
  const pathOf = (e: unknown) => String((e as { file_path?: string }).file_path ?? (e as { notebook_path?: string }).notebook_path ?? '')
  for (const tool of ['Edit', 'Write', 'NotebookEdit'] as const) {
    on('tool.call', { tool }, async ($, e, next) => {
      const file = await isSafetyFile($, await dataDir($), pathOf(e))
      return file ? SAFETY_DENY(`${file} is an onscope switch file; it changes only through \`safety.mjs set\`, which asks the owner`) : next(e)
    }).catch(($, e, next) => (next.called || !/(safety|workers)\.json$/i.test(pathOf(e)) ? next(e) : SAFETY_DENY('the safety.json guard failed')))
  }

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const bypass = safetyBypass(e.command, await knownEnv($))
    if (bypass) return SAFETY_DENY(bypass)
    const data = await dataDir($)
    const nested = nestedClaude(e.command)
    if (nested === 'bypass') return SAFETY_DENY('a nested claude may not skip permissions')
    if (nested && (!data || (await $.fs.exists(`${data}/safety.pending.json`)))) return SAFETY_DENY('a switch change waits for the owner\'s own yes, and a nested claude prompt is not the owner\'s message; ask the owner first')
    const script = plainSafety(e.command)
    if (script && !(await ownScript($, script, await $.session.cwd()))) return SAFETY_DENY(`only the plugin's own ${$.plugin.root}/scripts/safety.mjs may run here, not ${script}`)
    const runner = await runnerCode($, e.command)
    if (runner) return SAFETY_DENY(runner)
    const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '.')
    const probe = trashCommand(e.command, '/T', stamp)
    const why = script ? undefined : await guard($, e.command, data)
    if (why) return { deny: [probe.deny, SAFETY_DENY(why).deny].filter(Boolean).join(' ') }
    if (!probe.command && !probe.deny) return next(e)
    const here = await shown($, await $.session.cwd())
    if (here.off) return next(e)
    if (probe.deny) return { deny: probe.deny }
    const trash = await trashDir($)
    if (!trash) return { deny: `onscope rm-trash: no usable Trash folder (ONSCOPE_TRASH_DIR or HOME must be an absolute path), so this rm did not run and nothing was deleted. ${WAY_OUT}` }
    return next({ ...e, command: trashCommand(e.command, trash, stamp, here.top).command as string })
  }).catch(($, e, next) =>
    next.called || (!safetyBypass(e.command) && !plainSafety(e.command) && !nestedClaude(e.command) && !(runnerNamed(e.command) && CODE_IN_LINE.test(e.command)) && (onlyReads(e.command) || !NAMES.test(e.command)) && !trashCommand(e.command, '/T', 'S').command && !trashCommand(e.command, '/T', 'S').deny)
      ? next(e)
      : { deny: `${$.plugin.name}: the rm → Trash check failed, so this command did not run and nothing was deleted. Retry it, or the owner can say "turn rm-trash off".` },
  )
}
