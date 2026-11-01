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
// - Edit, Write and NotebookEdit of a switch file are denied.
// - In the data folder (the shell folder, or git -C / tar -C / unzip -d there) only the read set
//   runs: cat, less, head, tail, ls, stat, wc, grep, diff, file, jq (no -i), with no redirect.
// - Elsewhere, a command outside the read set is denied when a word or redirect resolves into the
//   data folder or onto the plugin's own safety.mjs, or is built from $ and names onscope,
//   claude, home, safety.* or workers.json; also an extraction (tar -x, unzip) or recursive copy
//   (cp -r, rsync, ditto) into a folder above the data folder.
// - In the config folder, git may not bring in a tree that has onscope/ (each revision is
//   checked with ls-tree; a pull or merge from a path or URL, another --git-dir or --work-tree,
//   git config of core.fsmonitor, core.hooksPath or core.sshCommand, and a patch naming onscope/
//   are denied; git that cannot tell is denied).
// - `safety.mjs set` runs only as one plain `node …/safety.mjs …` command of the plugin's own
//   file; inline code naming the switch files is denied.
// Lines are read through scripts/shell-words.mjs with sh/bash -c strings, eval and here-strings
// opened up (segments). While a switch change waits for the owner's yes (safety.pending.json
// exists), a nested `claude -p`, `--continue` or `--resume` is denied (also as a program word built
// from $, $0 or {}); a nested claude that skips permissions is always denied. Every git call
// starts with GIT_SAFE. Known limit: code run another way by the same user can still write the
// files; only an OS sandbox closes that.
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

// A Bash command that could change the safety switches other than through that plain form.
// Words are read with quotes, backslashes and $( ) taken apart first.
export function safetyBypass(command: string): string | undefined {
  const FILE = 'safety.json changes only through `safety.mjs set`, which asks the owner'
  const SET = 'run `safety.mjs set` as its own plain `node …/safety.mjs set …` command, so the owner is asked'
  if (plainSafety(command)) return undefined
  const cs = commands(command)
  const text = cs.map(c => c.w.map(x => x.t).join(' ')).join(' ; ')
  const lineWord = new RegExp(`(^|\\s)(${LINES.join('|')})(\\s|$)`)
  if (/safety\.mjs/i.test(text) && /(^|\s)set(\s|$)/.test(text)) return SET
  if (cs.some(c => c.w.some(x => x.dyn)) && /safety|onscope/i.test(command.replace(/["'\\]/g, ''))) return SET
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
// it. No redirect, and jq without -i.
const READ = /^(cat|less|head|tail|ls|stat|wc|grep|diff|file|jq)$/
const READ_LIST = 'cat, less, head, tail, ls, stat, wc, grep, diff, file and jq'
const reads = (c: Cmd, name: string, args: Word[]) => READ.test(name) && !c.out.length && !(name === 'jq' && args.some(a => /^(-i|--in-place)$/.test(a.t)))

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

// The commands of a line with the folder each runs in, following cd, pushd and popd from `cwd` as
// the secret scan does. `at` is where it works (git -C, tar -C, unzip -d). undefined stands for a
// folder that cannot be known (cd to an expansion, cd -).
type Step = { c: Cmd; name: string; args: Word[]; dir: string | undefined; at: string | undefined }
export function steps(command: string, cwd: string | undefined, home: string | undefined): Step[] {
  let dir = cwd
  const stack: (string | undefined)[] = []
  const out: Step[] = []
  for (const c of segments(command)) {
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
    const t = args.map(x => x.t)
    const valueOf = (re: RegExp) => {
      const k = t.findIndex(a => re.test(a))
      if (k < 0) return null
      const v = t[k]?.includes('=') ? t[k]?.slice(t[k].indexOf('=') + 1) : t[k + 1]
      return v === undefined || args[k + 1]?.dyn ? undefined : reach(dir, v, home)
    }
    let at: string | undefined | null = null
    if (name === 'git') {
      for (let k = 0; k < t.length && t[k]?.startsWith('-'); k += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(t[k] as string) ? 2 : 1) {
        if (t[k] === '-C') at = args[k + 1]?.dyn ? undefined : reach(at ?? dir, t[k + 1] ?? '', home)
      }
    } else if (/tar$/.test(name)) at = valueOf(/^(-C|--directory)(=|$)/)
    else if (name === 'unzip') at = valueOf(/^-d$/)
    out.push({ c, name, args, dir, at: at === null ? dir : at })
  }
  return out
}

// git subcommands that bring a tree into the working folder.
const GIT_TREE = /^(checkout|switch|merge|pull|reset|rebase|cherry-pick|restore|read-tree|am|apply|stash|worktree)$/

// Why a git command run in the config folder (a repo there, such as dotclaude) could write the
// switch files, or undefined. Every revision it may bring in is checked with ls-tree for onscope/;
// anything git cannot tell is a reason.
async function gitInConfig($: EngineInterface, dir: string, args: Word[], line: string, home: string | undefined): Promise<string | undefined> {
  const t = args.map(a => a.t)
  if (/(^|[\s;&|(])GIT_(DIR|WORK_TREE)=/.test(line) || t.some(a => /^--(git-dir|work-tree)(=|$)/.test(a))) return 'git with another --git-dir or --work-tree in the config folder'
  let k = 0
  while (k < t.length && t[k]?.startsWith('-')) k += /^(-C|-c|--namespace)$/.test(t[k] as string) ? 2 : 1
  const sub = t[k] ?? ''
  const rest = args.slice(k + 1)
  const r = rest.map(a => a.t)
  if (sub === 'config') {
    const key = r.find(a => /^core\.(fsmonitor|hookspath|sshcommand)$/i.test(a))
    return key && !r.some(a => /^(--get.*|--list|-l|get|list|--show-origin)$/.test(a)) ? `git config writes ${key} in the config folder` : undefined
  }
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
  }
  if (sub === 'pull' || sub === 'merge') ['@{u}', 'FETCH_HEAD'].forEach(v => revs.add(v))
  if (sub === 'pull' && pos.length >= 2) revs.add(`${pos[0]?.t}/${pos[1]?.t}`)
  if (sub === 'stash') {
    const entry = r.find(a => /^stash@\{\d+\}$|^\d+$/.test(a)) ?? 'stash@{0}'
    const e = /^\d+$/.test(entry) ? `stash@{${entry}}` : entry
    revs.add(e)
    revs.add(`${e}^3`)
  }
  const git = (...a: string[]) => $.process.run(['git', ...GIT_SAFE, ...a], { cwd: dir }).catch(() => undefined)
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
// A path built from $ that may stand for the data folder, the plugin or a switch file.
const NAMES = /onscope|claude|home|xdg|~|safety\.|workers\.json/i
const onlyReads = (command: string) =>
  segments(command).every(c => {
    const { w } = bare(c.w)
    const name = base(w[0]?.t ?? '')
    return /^(cd|pushd|popd)$/.test(name) || (!w.length && !c.out.length) || reads(c, name, w.slice(1))
  })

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
  for (const { c, name, args, dir, at } of steps(command, await $.session.cwd(), home)) {
    if (reads(c, name, args)) continue
    const what = `\`${name || 'a redirect'}\``
    if (dir === undefined || at === undefined) {
      if (/onscope|claude|home|xdg|~/i.test(command)) return `${what} runs in a folder that cannot be known, on a line that names onscope, claude or home`
    } else {
      for (const d of new Set([dir, at])) {
        const r = await hit(d)
        if (r && datas.some(x => under(r, x))) return `${what} runs in the onscope data folder ${data}, where only ${READ_LIST} run`
      }
    }
    for (const word of [...args, ...c.out]) {
      if (word.dyn) {
        if (NAMES.test(word.t)) return `${what} has a path built from $ that may name the onscope data folder (${word.t})`
        continue
      }
      for (const v of new Set([word.t, word.t.slice(word.t.indexOf('=') + 1)])) {
        const p = reach(dir, v, home)
        const r = p && (await hit(p))
        if (r) return `${what} touches ${r}, a switch file or the onscope data folder; outside \`safety.mjs set\` only ${READ_LIST} may`
      }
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
  for (const tool of ['Edit', 'Write', 'NotebookEdit'] as const) {
    on('tool.call', { tool }, async ($, e, next) => {
      const path = String((e as { file_path?: string; notebook_path?: string }).file_path ?? (e as { notebook_path?: string }).notebook_path ?? '')
      const file = await isSafetyFile($, await dataDir($), path)
      return file ? SAFETY_DENY(`${file} is an onscope switch file; it changes only through \`safety.mjs set\`, which asks the owner`) : next(e)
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
    const script = plainSafety(e.command)
    if (script && !(await ownScript($, script, await $.session.cwd()))) return SAFETY_DENY(`only the plugin's own ${$.plugin.root}/scripts/safety.mjs may run here, not ${script}`)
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
    next.called || (!safetyBypass(e.command) && !plainSafety(e.command) && !nestedClaude(e.command) && (onlyReads(e.command) || !NAMES.test(e.command)) && !trashCommand(e.command, '/T', 'S').command && !trashCommand(e.command, '/T', 'S').deny)
      ? next(e)
      : { deny: `${$.plugin.name}: the rm → Trash check failed, so this command did not run and nothing was deleted. Retry it, or the owner can say "turn rm-trash off".` },
  )
}
