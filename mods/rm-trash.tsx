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
// Also, whatever the switch: safety.json changes only through the plugin's own scripts/safety.mjs
// (by real path) run as one plain `node …/safety.mjs …` command, which the native ask rule from
// /setup puts in front of the owner. Edit, Write and NotebookEdit of safety.json or its side files,
// a shell write to them (redirect, sponge, tar, unzip, git checkout), moving or copying the onscope
// folder or safety.*, inline code naming them, and `safety.mjs set` in any other spelling or copy
// are denied, and so is a writer (cp, mv, tar, unzip, rsync, ln, install, ditto, git that writes
// files) run in the data folder or a folder above it, following cd, pushd and popd. While a switch
// change waits for the owner's yes (safety.pending.json exists), a nested `claude -p`, `--continue`
// or `--resume` is denied; a nested claude that skips permissions is always denied.
// Known limit: code run another way by the same user can still write the files.
//
// Fails closed for rm and for those guards: if a hook throws before passing the call on, the call
// is denied (nothing is lost; the model can retry or the owner can switch the line off), while
// every other call goes ahead, so a broken mod never locks the session out of Bash.
import type { EngineInterface, Register } from 'claude-code'

import { LINES } from '../scripts/safety-lines.mjs'
import { shellWords } from '../scripts/shell-words.mjs'
import { dataDir } from './lib/paths'

const DISPOSABLE = /^(node_modules|dist|build|out|target|coverage|\.next|\.nuxt|\.turbo|\.cache|cache|tmp|temp|__pycache__|\.pytest_cache)$/
const FLAGS = /^-[rRfivdI]+$|^--(recursive|force|verbose|dir)$/
const SHELL_CHARS = /[;&|<>`$()\n\\]/
const SHELLS = /^(sh|bash|zsh|dash|ksh|mksh|ash|yash|fish|csh|tcsh)$/
const INTERP = /^(node|nodejs|bun|deno|tsx|python[\d.]*|perl|ruby|php|osascript)$/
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

type Word = { t: string; dyn: boolean }
type Cmd = { w: Word[]; out: Word[]; piped: boolean; here: boolean; raw: string; start: number; end: number; depth: number }

// The simple commands of a shell line (scripts/shell-words.mjs, shared with the secret scan).
export const commands = (command: string): Cmd[] => shellWords(command) as Cmd[]

// Assignments, keywords and wrappers (with their flags) removed from the front of a command.
function bare(words: Word[]): { w: Word[]; wrapped: boolean; inner?: string } {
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
async function isSafetyFile($: EngineInterface, data: string | undefined, path: string): Promise<boolean> {
  if (/(^|\/)onscope\/(safety\.[\w.]*|workers\.)json$/i.test(path)) return true
  const cut = path.lastIndexOf('/')
  const name = path.slice(cut + 1)
  if (!data || !SAFETY_NAME.test(name) || /\.mjs$/i.test(name)) return false
  const target = `${(await real($, data)) ?? data}/${name}`
  const own = await real($, path)
  const placed = own ?? ((await real($, cut < 0 ? '.' : path.slice(0, cut + 1))) ?? '') + path.slice(cut)
  return placed.toLowerCase() === target.toLowerCase()
}

// The script word of the one plain form `node <path>/safety.mjs …` (which the native ask rule
// `Bash(node *safety.mjs* set *)` matches), or undefined. The hook then allows it only when that
// path is the plugin's own scripts/safety.mjs by real path.
export function plainSafety(command: string): string | undefined {
  const cs = commands(command)
  if (cs.length !== 1 || cs[0]?.w.some(x => x.dyn) || /[;&|<>`\n#\\]|\$\(/.test(command)) return undefined
  return /^\s*node\s+("[^"]*safety\.mjs"|'[^']*safety\.mjs'|[^\s"']*safety\.mjs)(\s|$)/.test(command) ? cs[0]?.w[1]?.t : undefined
}

// A Bash command that could change the safety switches other than through that plain form.
// Words are read with quotes, backslashes and $( ) taken apart first.
export function safetyBypass(command: string): string | undefined {
  const FILE = 'safety.json changes only through `safety.mjs set`, which asks the owner'
  const SET = 'run `safety.mjs set` as its own plain `node …/safety.mjs set …` command, so the owner is asked'
  if (plainSafety(command)) return undefined
  const cs = commands(command)
  const text = cs.map(c => c.w.map(x => x.t).join(' ')).join(' ; ')
  const lineWord = new RegExp(`(^|\\s)(${LINES.join('|')})(\\s|$)`)
  const redirects = />/.test(command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, ''))
  if (/safety\.mjs/i.test(text) && /(^|\s)set(\s|$)/.test(text)) return SET
  if (cs.some(c => c.w.some(x => x.dyn)) && /safety|onscope/i.test(command.replace(/["'\\]/g, ''))) return SET
  for (const c of cs) {
    const { w } = bare(c.w)
    const name = base(w[0]?.t ?? '')
    const args = w.slice(1).map(x => x.t)
    const line = args.join(' ')
    const names = args.some(a => SAFETY_NAME.test(base(a))) || /safety\.[\w.]*json|workers\.json/i.test(line)
    // Every redirect target (> >> >| &> &>> n>), whatever the operator.
    if (c.out.some(o => o.dyn || SAFETY_NAME.test(base(o.t)) || /(^|\/)onscope(\/|$)/i.test(o.t))) return FILE
    if (/(^|\s)set\s/.test(line) && lineWord.test(line) && /(^|\s)(off|auto)(\s|$)/.test(line)) return SET
    if (INTERP.test(name) && args.some(a => /^(-[a-zA-Z]*[ceE]|-p|--eval|--print|-r)$/.test(a)) && /safety|writeJsonAtomic|onscope/i.test(line)) return FILE
    if (/^(mv|cp|ln|rsync|install|ditto|tar|zip|unzip|rename|scp)$/.test(name) && args.some(a => /^onscope$/i.test(base(a.replace(/\/+$/, ''))) || SAFETY_NAME.test(base(a)))) return FILE
    if (names && (redirects || /^(tee|sponge|cp|mv|ln|sed|dd|truncate|rm|chmod|touch|install|rsync|ed|ex|vi|vim|nano|jq|tar|unzip|ditto)$/.test(name) || (name === 'git' && args.some(a => /^(checkout|restore|show|apply|am)$/.test(a))))) return FILE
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

// A nested claude that would carry a prompt into a session (-p, --continue, --resume).
const NESTED = /^(-p|--print|-c|--continue|-r|--resume|--session-id|--fork-session)(=|$)/
// claude by name, an installed version (…/claude/versions/<v>), or the npm package run by npx,
// bunx or pnpm dlx.
const CLAUDE = (t: string) => /^claude(-code)?$/.test(base(t)) || /(^|\/)claude\/versions\/[^/]+$/.test(t) || /^@anthropic-ai\/claude-code(@[^/]*)?$/.test(t)
// 'bypass' for a nested claude that skips permissions, 'nested' for one that carries a prompt into
// a session (-p, --continue, --resume), else undefined.
export function nestedClaude(command: string): 'bypass' | 'nested' | undefined {
  let found: 'nested' | undefined
  const cs = commands(command)
  const skips = (args: string[]) => args.some((a, j) => /^--(allow-)?dangerously-skip-permissions$/.test(a) || /^--permission-mode=bypassPermissions$/.test(a) || (a === '--permission-mode' && args[j + 1] === 'bypassPermissions'))
  // A program word built from $ may be claude: a skip flag anywhere on its line counts.
  const dynamic = cs.some(c => bare(c.w).w[0]?.dyn)
  if (dynamic && skips(cs.flatMap(c => c.w.map(x => x.t)))) return 'bypass'
  for (const c of cs) {
    const k = c.w.findIndex(x => CLAUDE(x.t))
    const dyn = bare(c.w).w[0]?.dyn
    if (k < 0 && !dyn) continue
    const args = (k < 0 ? bare(c.w).w.slice(1) : c.w.slice(k + 1)).map(x => x.t)
    if (skips(args)) return 'bypass'
    if (args.some(a => NESTED.test(a) || (k >= 0 && /^-[a-zA-Z]*[pcr][a-zA-Z]*$/.test(a)))) found = 'nested'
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

const FOLDER_WRITERS = /^(cp|mv|tar|unzip|rsync|git|ln|install|ditto|bsdtar|gtar|tee|dd|truncate|rm)$/
// A program that writes files where it runs: those above, and sed or perl editing in place.
const isWriter = (name: string, args: Word[]) => FOLDER_WRITERS.test(name) || (/^(g?sed|perl)$/.test(name) && args.some(a => /^-[a-zA-Z]*i|^--in-place/.test(a.t)))
// git subcommands that write files of the working folder from elsewhere.
const GIT_WRITES = /^(init|pull|clone|checkout|restore|reset|merge|rebase|apply|am|stash|switch|cherry-pick|revert|read-tree|checkout-index|worktree|submodule|bisect)$/

// The folders that writers in the line work in, following cd, pushd and popd from `cwd` (as the
// secret scan does), with tar -C, unzip -d and git -C. undefined stands for a folder that cannot be
// known (cd to an expansion, cd -). Each comes with the writer's words after its name.
type Writer = { name: string; dir: string | undefined; args: Word[] }
export function writerFolders(command: string, cwd: string | undefined, home: string | undefined): Writer[] {
  let dir = cwd
  const stack: (string | undefined)[] = []
  const out: Writer[] = []
  for (const c of commands(command)) {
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
    if (!isWriter(name, args)) continue
    const t = args.map(x => x.t)
    const valueOf = (re: RegExp) => {
      const k = t.findIndex(a => re.test(a))
      if (k < 0) return null
      const v = t[k]?.includes('=') ? t[k]?.slice(t[k].indexOf('=') + 1) : t[k + 1]
      return v === undefined || args[k + 1]?.dyn ? undefined : reach(dir, v, home)
    }
    if (name === 'git') {
      let k = 0
      let at: string | undefined | null = null
      while (k < t.length && t[k]?.startsWith('-')) {
        if (t[k] === '-C') at = args[k + 1]?.dyn ? undefined : reach(at ?? dir, t[k + 1] ?? '', home)
        k += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(t[k] as string) ? 2 : 1
      }
      if (GIT_WRITES.test(t[k] ?? '')) out.push({ name, dir: at === null ? dir : at, args })
      continue
    }
    const at = /tar$/.test(name) ? valueOf(/^(-C|--directory)(=|$)/) : name === 'unzip' ? valueOf(/^-d$/) : null
    out.push({ name, dir: at === null ? dir : at, args })
  }
  return out
}

// An absolute path with `.`/`..` resolved, or undefined (relative, or the root itself).
function absPath(value: string | undefined): string | undefined {
  if (!value?.startsWith('/')) return undefined
  const parts: string[] = []
  for (const p of value.split('/')) {
    if (p === '..') parts.pop()
    else if (p && p !== '.') parts.push(p)
  }
  return parts.length ? `/${parts.join('/')}` : undefined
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
const hasWriter = (command: string) =>
  commands(command).some(c => {
    const { w } = bare(c.w)
    return isWriter(base(w[0]?.t ?? ''), w.slice(1))
  })

// Whether a writer in the line can change the switch files, by text and by real path. In the data
// folder any writer counts. In a folder above it (the config folder, HOME, /):
//   - an extraction into that folder (tar -x, unzip) or a recursive copy or sync whose destination
//     is a folder above the data folder;
//   - a path word that reaches into the data folder (from above the config folder: into the
//     config folder) or names onscope, safety.*, workers.json (from above: also .claude and the
//     config folder's name), or is built from $;
//   - in the config folder, a git write when the repo tracks anything under onscope/ (or git
//     cannot tell), since a pull or checkout would then write the switch files.
// A folder that cannot be known counts when the line names onscope, claude or home.
async function writesNearData($: EngineInterface, command: string, data: string | undefined): Promise<boolean> {
  if (!hasWriter(command)) return false
  // With no data folder known, fail closed for writers other than rm (which goes to the Trash).
  if (!data) return commands(command).some(c => {
    const { w } = bare(c.w)
    const name = base(w[0]?.t ?? '')
    return name !== 'rm' && isWriter(name, w.slice(1))
  })
  const home = absPath(await $.env.get('HOME'))
  const config = data.slice(0, data.lastIndexOf('/')) || '/'
  const both = async (p: string) => [...new Set([p, (await real($, p)) ?? p])].map(x => x.toLowerCase())
  const datas = await both(data)
  const configs = await both(config)
  const under = (d: string, root: string) => d === root || d.startsWith(root.endsWith('/') ? root : `${root}/`)
  const above = new RegExp(`(^|/)(onscope|\\.claude|safety\\.[^/]*|workers\\.json|${config.slice(config.lastIndexOf('/') + 1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(/|$)`, 'i')
  const inside = /(^|\/)(onscope|safety\.[^/]*|workers\.json)(\/|$)/i
  for (const { name, dir, args } of writerFolders(command, await $.session.cwd(), home)) {
    if (dir === undefined) {
      if (/onscope|claude|home|xdg|~/i.test(command)) return true
      continue
    }
    const here = await both(dir)
    if (!here.some(r => datas.some(d => under(d, r)))) continue
    if (here.some(r => datas.includes(r))) return true
    const inConfig = here.some(r => configs.some(c => under(r, c)))
    // -C and -d are already applied to dir.
    const t = args.map(a => a.t)
    const flags = t.filter(a => a.startsWith('-'))
    if (/tar$/.test(name) && (flags.some(f => /^-[a-zA-Z]*x/.test(f) || /^--(extract|get)$/.test(f)) || /^[a-zA-Z]*x[a-zA-Z]*$/.test(t[0] ?? ''))) return true
    if (name === 'unzip' && !flags.some(f => /^-[a-zA-Z]*[lvtzZ]/.test(f))) return true
    if ((name === 'cp' && flags.some(f => /^-[a-zA-Z]*[rRa]/.test(f) || /^--(recursive|archive)$/.test(f))) || name === 'rsync' || name === 'ditto') {
      const k = t.findIndex(a => a === '-t' || a.startsWith('--target-directory'))
      const word = k >= 0 ? (t[k]?.includes('=') ? { t: t[k].slice(t[k].indexOf('=') + 1), dyn: !!args[k]?.dyn } : args[k + 1]) : [...args].reverse().find(a => !a.t.startsWith('-'))
      if (!word || word.dyn) return true
      const dest = reach(dir, word.t, home)
      if (!dest || (await both(dest)).some(r => datas.some(d => under(d, r)))) return true
    }
    if (name === 'git' && inConfig) {
      const rel = data.startsWith(`${dir}/`) ? data.slice(dir.length + 1) : data
      const r = await $.process.run(['git', 'ls-files', '--', rel], { cwd: dir }).catch(() => undefined)
      if (!r || r.exitCode !== 0 || r.stdout.trim()) return true
    }
    const reaches = inConfig ? datas : configs
    for (const a of args) {
      if (a.t.startsWith('-') && !a.t.includes('=')) continue
      const text = a.t.slice(a.t.indexOf('=') + 1)
      if (a.dyn || (inConfig ? inside : above).test(text)) return true
      const to = reach(dir, text, home)
      if (to && (await both(to)).some(r => reaches.some(c => under(r, c)))) return true
    }
  }
  return false
}

export const register: Register = on => {
  for (const tool of ['Edit', 'Write', 'NotebookEdit'] as const) {
    on('tool.call', { tool }, async ($, e, next) => {
      const path = String((e as { file_path?: string; notebook_path?: string }).file_path ?? (e as { notebook_path?: string }).notebook_path ?? '')
      return (await isSafetyFile($, await dataDir($), path)) ? SAFETY_DENY('safety.json changes only through `safety.mjs set`, which asks the owner') : next(e)
    }).catch(($, e, next) => {
      const path = String((e as { file_path?: string; notebook_path?: string }).file_path ?? (e as { notebook_path?: string }).notebook_path ?? '')
      return next.called || !/(safety|workers)\.json$/i.test(path) ? next(e) : SAFETY_DENY('the safety.json guard failed')
    })
  }

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const bypass = safetyBypass(e.command)
    if (bypass) return SAFETY_DENY(bypass)
    const data = await dataDir($)
    const nested = nestedClaude(e.command)
    if (nested === 'bypass') return SAFETY_DENY('a nested claude may not skip permissions')
    if (nested && (!data || (await $.fs.exists(`${data}/safety.pending.json`)))) return SAFETY_DENY('a switch change waits for the owner\'s own yes, and a nested claude prompt is not the owner\'s message; ask the owner first')
    if (await writesNearData($, e.command, data)) return SAFETY_DENY('this writes files in the onscope data folder or a folder above it, where it could replace the safety switches; run it from another folder or name the files one by one elsewhere')
    const script = plainSafety(e.command)
    if (script && !(await ownScript($, script, await $.session.cwd()))) return SAFETY_DENY(`only the plugin's own ${$.plugin.root}/scripts/safety.mjs may run here, not ${script}`)
    const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '.')
    const probe = trashCommand(e.command, '/T', stamp)
    if (!probe.command && !probe.deny) return next(e)
    const here = await shown($, await $.session.cwd())
    if (here.off) return next(e)
    if (probe.deny) return { deny: probe.deny }
    const trash = await trashDir($)
    if (!trash) return { deny: `onscope rm-trash: no usable Trash folder (ONSCOPE_TRASH_DIR or HOME must be an absolute path), so this rm did not run and nothing was deleted. ${WAY_OUT}` }
    return next({ ...e, command: trashCommand(e.command, trash, stamp, here.top).command as string })
  }).catch(($, e, next) =>
    next.called || (!safetyBypass(e.command) && !plainSafety(e.command) && !nestedClaude(e.command) && !hasWriter(e.command) && !trashCommand(e.command, '/T', 'S').command && !trashCommand(e.command, '/T', 'S').deny)
      ? next(e)
      : { deny: `${$.plugin.name}: the rm → Trash check failed, so this command did not run and nothing was deleted. Retry it, or the owner can say "turn rm-trash off".` },
  )
}
