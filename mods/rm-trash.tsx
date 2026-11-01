// rm → Trash: each plain `rm` in a command (alone or in an &&, || or ; chain) becomes a move into
// its own new folder in the Trash, so a delete can always be undone. Build, temp and cache folders
// are really removed, but only inside the session repo's top folder, when the path names one
// plainly and its real path stays inside it. Anything else that deletes and cannot be rewritten is
// denied with the way out: rm spelled with quotes, backslashes, a path or a wrapper; a shell fed
// a -c string, a pipe or a here-document that deletes; find -delete/-exec/-ok; rsync --delete;
// git clean other than a dry run; unlink, shred; interpreter one-liners that delete or shell out
// to a delete, or that read their code from a pipe or here-document; osascript `do shell script`
// with rm; a command name built from $ in a line naming rm; paths built from $ or `...`.
// The `rm-trash` switch at `off` (global, repo or domain scope in safety.json, its log line
// carrying the owner's yes mark) turns the rewrite off. Not covered: git checkout -- ., git reset
// --hard, git rm -r, truncate and scripts in files (the auto-mode rules are the line there).
//
// Also, whatever the switch: safety.json changes only through the plugin's own scripts/safety.mjs
// (by real path) run as one plain `node …/safety.mjs …` command, which the native ask rule from
// /setup puts in front of the owner. Edit, Write and NotebookEdit of safety.json or its side files,
// a shell write to them (redirect, sponge, tar, unzip, git checkout), moving or copying the onscope
// folder or safety.*, inline code naming them, and `safety.mjs set` in any other spelling or copy
// are denied. Known limit: code run another way by the same user can still write the files.
//
// Fails closed for rm and for those guards: if a hook throws before passing the call on, the call
// is denied (nothing is lost; the model can retry or the owner can switch the line off), while
// every other call goes ahead, so a broken mod never locks the session out of Bash.
import type { EngineInterface, Register } from 'claude-code'

import { LINES } from '../scripts/safety-lines.mjs'
import { dataDir } from './lib/paths'

const DISPOSABLE = /^(node_modules|dist|build|out|target|coverage|\.next|\.nuxt|\.turbo|\.cache|cache|tmp|temp|__pycache__|\.pytest_cache)$/
const FLAGS = /^-[rRfivdI]+$|^--(recursive|force|verbose|dir)$/
const SHELL_CHARS = /[;&|<>`$()\n\\]/
const SHELLS = /^(sh|bash|zsh|dash|ksh|mksh|ash|yash|fish|csh|tcsh)$/
const INTERP = /^(node|nodejs|bun|deno|tsx|python[\d.]*|perl|ruby|php|osascript)$/
// Wrappers that run their argument as the command, with the flags that take a value.
const WRAPPERS: Record<string, RegExp | null> = { sudo: /^-[ugChpU]$/, doas: /^-[uC]$/, xargs: /^-[IinPLdEsa]$/, command: null, exec: /^-a$/, builtin: null, nohup: null, time: null, nice: /^-n$/, env: /^-[uCS]$/, timeout: /^-[sk]$/, caffeinate: /^-[tw]$/, stdbuf: /^-[ioe]$/, xcrun: /^--(sdk|toolchain)$/, ionice: /^-[cn]$/, chrt: null, taskset: null, busybox: null, watch: /^-[n]$/, parallel: /^-[jS]$/, script: /^-[Ft]$/, rtk: null }
// The files of the safety switches: safety.json, its side files, and the script that writes them.
const SAFETY_NAME = /^safety\.(mjs|[\w.]*json)$/i
const DELETES_IN_CODE = /os\.remove|\.unlink\(|\bunlink\s*[("'$]|rmtree|rmSync|unlinkSync|rm_r|rmdir|File\.(delete|unlink)|FileUtils\.rm/
const KEYWORDS = /^(then|do|else|elif|if|while|until|!|\{|\})$/

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const unquote = (s: string) => s.replace(/^(["'])(.*)\1$/, '$2')
const base = (s: string) => s.slice(s.lastIndexOf('/') + 1)
const WAY_OUT = 'Use a plain `rm <paths>` (on its own, or joined with && or ;), or the owner can say "turn rm-trash off".'
const denied = (why: string) => ({ deny: `onscope rm-trash: this delete cannot be moved to the Trash (${why}), so it did not run and nothing was deleted. ${WAY_OUT}` })

// Top-level &&, || and ; or newline cuts, outside quotes, $( ), ` ` and ( ): [start, end) spans.
function chain(command: string): [number, number][] {
  const spans: [number, number][] = []
  let start = 0
  let q = ''
  let depth = 0
  for (let k = 0; k < command.length; k++) {
    const c = command[k] as string
    if (q) {
      if (c === '\\' && q === '"') k++
      else if (c === q) q = ''
      continue
    }
    if (c === '\\') k++
    else if (c === "'" || c === '"' || (c === '`' && depth === 0)) q = c === '`' ? '`' : c
    else if (c === '(') depth++
    else if (c === ')') depth = Math.max(0, depth - 1)
    else if (depth === 0 && (c === ';' || c === '\n' || ((c === '&' || c === '|') && command[k + 1] === c))) {
      spans.push([start, k])
      if (c !== ';' && c !== '\n') k++
      start = k + 1
    }
  }
  spans.push([start, command.length])
  return spans
}

type Word = { t: string; dyn: boolean }
type Cmd = { w: Word[]; piped: boolean; here: boolean }

// The simple commands of a shell line with quotes and backslashes removed: each word's text, and
// whether it holds an expansion. $( ), ` ` and <( ) bodies come out as commands of their own.
export function commands(command: string): Cmd[] {
  const out: Cmd[] = []
  const subs: string[] = []
  let cur: Cmd = { w: [], piped: false, here: false }
  let word: Word | null = null
  let q = ''
  let delimiter = false
  const at = () => (word ??= { t: '', dyn: false })
  // The word after << or <<< is the here-document's delimiter or the here-string: input, not an argument.
  const end = () => {
    if (word && !delimiter) cur.w.push(word)
    if (word) delimiter = false
    word = null
  }
  const cut = (piped: boolean) => {
    end()
    if (cur.w.length || cur.here) out.push(cur)
    cur = { w: [], piped, here: false }
  }
  for (let k = 0; k < command.length; k++) {
    const c = command[k] as string
    if (q === "'") {
      if (c === "'") q = ''
      else at().t += c
      continue
    }
    if (c === '\\' && k + 1 < command.length) {
      if (q === '"' && !'"\\$`'.includes(command[k + 1] as string)) at().t += c
      at().t += command[++k]
      continue
    }
    if (c === '`' || ((c === '$' || c === '<' || c === '>') && command[k + 1] === '(')) {
      let depth = 0
      let j = k + (c === '`' ? 1 : 2)
      for (; j < command.length; j++) {
        if (c === '`' ? command[j] === '`' : command[j] === ')' && depth-- === 0) break
        if (command[j] === '(') depth++
      }
      subs.push(command.slice(k + (c === '`' ? 1 : 2), j))
      at().dyn = true
      k = j
      continue
    }
    if (q === '"') {
      if (c === '"') q = ''
      else {
        if (c === '$') at().dyn = true
        at().t += c
      }
      continue
    }
    if (c === "'" || c === '"') {
      at()
      q = c
    } else if (c === '|' && command[k + 1] !== '|') cut(true)
    else if (/[;&|\n()]/.test(c)) {
      cut(false)
      if (command[k + 1] === c) k++
    } else if (c === '<' && command[k + 1] === '<') {
      end()
      cur.here = true
      delimiter = true
      while (command[k + 1] === '<' || command[k + 1] === '-') k++
    } else if (/\s/.test(c)) end()
    else {
      if (c === '$') at().dyn = true
      at().t += c
    }
  }
  cut(false)
  return [...out, ...subs.flatMap(commands)]
}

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
  for (const [start, end] of chain(command)) {
    const seg = command.slice(start, end)
    const found = deleteForm(seg, command)
    if (!found) continue
    if (!/^\s*rm\s/.test(seg) || SHELL_CHARS.test(seg)) return denied(/\$|`/.test(seg) ? 'paths built from $ or `...`' : found)
    const r = rewrite(seg, trash, stamp, top)
    if (r.deny) return r
    if (!r.command) continue
    out += command.slice(last, start) + r.command
    last = end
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
  if (/(^|\/)onscope\/safety\.[\w.]*json$/i.test(path)) return true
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
    const names = args.some(a => SAFETY_NAME.test(base(a))) || /safety\.[\w.]*json/i.test(line)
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

const within = (dir: string, root: string) => {
  const [d, r] = [dir.toLowerCase(), root.toLowerCase()]
  return d === r || d.startsWith(r.endsWith('/') ? r : `${r}/`)
}

type Repo = { common?: string; top?: string; here: string }

// The session folder's repo, as scripts/safety.mjs scopesFor resolves it: the real git common dir
// and top folder; neither when the repo's top folder is HOME (a dotfiles repo).
async function repoOf($: EngineInterface, cwd: string, home: string | undefined): Promise<Repo> {
  const git = async (arg: string) => {
    const r = await $.process.run(['git', 'rev-parse', '--path-format=absolute', arg], { cwd })
    return r.exitCode === 0 ? r.stdout.trim() : undefined
  }
  const here = (await real($, cwd)) ?? cwd
  const common = await git('--git-common-dir')
  const toplevel = common ? await git('--show-toplevel') : undefined
  if (!common || !toplevel) return { here }
  const top = (await real($, toplevel)) ?? toplevel
  const homeReal = home ? ((await real($, home)) ?? home) : undefined
  if (top.toLowerCase() === homeReal?.toLowerCase()) return { here }
  return { common: (await real($, common)) ?? common, top, here }
}

// The rm-trash switch for the session's folder: the repo scope, the domains whose snapshot binds
// the folder or its top folder, then global. Keys match whatever their case, and a loosening value
// counts only when its log line's request carries the owner's yes mark (safety.confirmed.json).
async function switchValue($: EngineInterface, data: string | undefined, repo: Repo): Promise<string> {
  if (!data) return 'ask'
  type Entry = { scope?: string; line?: string; to?: string; request?: string }
  let state: { switches?: Record<string, Record<string, string>>; domains?: Record<string, string[]>; log?: Entry[] } = {}
  let marks: Entry[] = []
  try {
    if (!(await $.fs.exists(`${data}/safety.json`))) return 'ask'
    state = JSON.parse(String(await $.fs.read(`${data}/safety.json`)))
    const m = (await $.fs.exists(`${data}/safety.confirmed.json`)) ? JSON.parse(String(await $.fs.read(`${data}/safety.confirmed.json`))) : {}
    marks = Array.isArray(m?.marks) ? m.marks : []
  } catch {
    return 'ask'
  }
  const keys = new Map(Object.keys(state.switches ?? {}).map(k => [k.toLowerCase(), k]))
  const scopes: string[] = []
  if (repo.common) scopes.push(`repo:${repo.common}`)
  for (const [name, folders] of Object.entries(state.domains ?? {})) {
    if (Array.isArray(folders) && folders.some(f => within(repo.here, f) || (repo.top && within(repo.top, f)))) scopes.push(`domain:${name}`)
  }
  scopes.push('global')
  for (const s of scopes) {
    const key = keys.get(s.toLowerCase())
    const v = key ? state.switches?.[key]?.['rm-trash'] : undefined
    if (v === 'ask') return v
    if (v === 'auto' || v === 'off') {
      const last = [...(Array.isArray(state.log) ? state.log : [])].reverse().find(e => e?.scope === key && e?.line === 'rm-trash')
      if (last?.to === v && marks.some(m => m?.request === last.request && m.scope === key && m.line === 'rm-trash' && m.to === v)) return v
    }
  }
  return 'ask'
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

export const register: Register = on => {
  for (const tool of ['Edit', 'Write', 'NotebookEdit'] as const) {
    on('tool.call', { tool }, async ($, e, next) => {
      const path = String((e as { file_path?: string; notebook_path?: string }).file_path ?? (e as { notebook_path?: string }).notebook_path ?? '')
      return (await isSafetyFile($, await dataDir($), path)) ? SAFETY_DENY('safety.json changes only through `safety.mjs set`, which asks the owner') : next(e)
    }).catch(($, e, next) => {
      const path = String((e as { file_path?: string; notebook_path?: string }).file_path ?? (e as { notebook_path?: string }).notebook_path ?? '')
      return next.called || !/safety\.json$/i.test(path) ? next(e) : SAFETY_DENY('the safety.json guard failed')
    })
  }

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const bypass = safetyBypass(e.command)
    if (bypass) return SAFETY_DENY(bypass)
    const script = plainSafety(e.command)
    if (script && !(await ownScript($, script, await $.session.cwd()))) return SAFETY_DENY(`only the plugin's own ${$.plugin.root}/scripts/safety.mjs may run here, not ${script}`)
    const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '.')
    const probe = trashCommand(e.command, '/T', stamp)
    if (!probe.command && !probe.deny) return next(e)
    const home = absPath(await $.env.get('HOME')) ?? ((await $.env.get('HOME')) === '/' ? '/' : undefined)
    const repo = await repoOf($, await $.session.cwd(), home)
    if ((await switchValue($, await dataDir($), repo)) === 'off') return next(e)
    if (probe.deny) return { deny: probe.deny }
    const trash = await trashDir($)
    if (!trash) return { deny: `onscope rm-trash: no usable Trash folder (ONSCOPE_TRASH_DIR or HOME must be an absolute path), so this rm did not run and nothing was deleted. ${WAY_OUT}` }
    return next({ ...e, command: trashCommand(e.command, trash, stamp, repo.top).command as string })
  }).catch(($, e, next) =>
    next.called || (!safetyBypass(e.command) && !plainSafety(e.command) && !trashCommand(e.command, '/T', 'S').command && !trashCommand(e.command, '/T', 'S').deny)
      ? next(e)
      : { deny: `${$.plugin.name}: the rm → Trash check failed, so this command did not run and nothing was deleted. Retry it, or the owner can say "turn rm-trash off".` },
  )
}
