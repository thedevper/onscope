// rm → Trash: each plain `rm` in a command (alone or in an &&, || or ; chain) becomes a move into
// its own new folder in the Trash, so a delete can always be undone. Build, temp and cache folders
// are really removed, but only when the path names one plainly and its real path stays inside it.
// A delete that cannot be rewritten (sudo rm, /bin/rm, xargs rm, find -delete, unlink, git clean,
// paths built from $ or `...`, unknown flags) is denied with the way out. The `rm-trash` switch at
// `off` (global, repo or domain scope in safety.json) turns the rewrite off.
//
// Also, whatever the switch: safety.json changes only through `safety.mjs set`, which the native
// ask rule from /setup puts in front of the owner. Edit, Write and NotebookEdit of safety.json, a
// shell write to it, and a `safety.mjs set` hidden inside a longer command are denied.
//
// Fails closed for rm and for those guards: if a hook throws before passing the call on, the call
// is denied (nothing is lost; the model can retry or the owner can switch the line off), while
// every other call goes ahead, so a broken mod never locks the session out of Bash.
import type { EngineInterface, Register } from 'claude-code'

import { dataDir } from './lib/paths'

const DISPOSABLE = /^(node_modules|dist|build|out|target|coverage|\.next|\.nuxt|\.turbo|\.cache|cache|tmp|temp|__pycache__|\.pytest_cache)$/
const FLAGS = /^-[rRfivdI]+$|^--(recursive|force|verbose|dir)$/
const SHELL_CHARS = /[;&|<>`$()\n\\]/

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const unquote = (s: string) => s.replace(/^(["'])(.*)\1$/, '$2')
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

// What makes a segment a delete, if anything: an rm-like word where a command starts, find
// -delete, git clean (not a dry run). Quoted text is ignored unless a shell or eval runs it.
function deleteForm(seg: string): string | undefined {
  const s = /\b(sh|bash|zsh|dash|ksh|eval)\b/.test(seg) ? seg.replace(/["']/g, ' ') : seg.replace(/'[^']*'|"(?:[^"\\$`]|\\.)*"/g, ' ')
  for (const part of s.split(/[;&|({}`]|\$\(/)) {
    const w = part.trim().split(/\s+/).filter(Boolean)
    while (w.length && /^[A-Za-z_]\w*=/.test(w[0] as string)) w.shift()
    let wrapped = false
    for (;;) {
      const a = w[0] ?? ''
      if (/^(sudo|doas|xargs|command|exec|builtin|nohup|time|nice|env|then|do|else|!|timeout|sh|bash|zsh|dash|ksh|eval)$/.test(a)) {
        wrapped = true
        w.shift()
        while (w.length && (/^-/.test(w[0] as string) || /^[A-Za-z_]\w*=/.test(w[0] as string) || /^\d+[smhd]?$/.test(w[0] as string))) w.shift()
      } else break
    }
    const first = w[0] ?? ''
    if (/^(\\?rm|unlink|shred)$|\/(rm|unlink|shred)$/.test(first)) return wrapped || first !== 'rm' ? `${first} run another way` : 'rm with shell syntax around it'
    if (/^find$|\/find$/.test(first) && w.some(x => x === '-delete' || ((x === '-exec' || x === '-execdir' || x === '-ok') && /(^|\/)rm$/.test(w[w.indexOf(x) + 1] ?? '')))) return 'find deletes the files itself'
    if (/(^|\/)git$/.test(first) && w.includes('clean') && !w.some(x => x === '-n' || x === '--dry-run' || /^-[a-zA-Z]*n/.test(x))) return 'git clean'
  }
  return undefined
}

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
// real path is checked to stay inside the disposable folder.
function rewrite(seg: string, trash: string, stamp: string): { command?: string; deny?: string } {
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
    'inside() { [ ! -L "$1" ] && [ ! -L "$2" ] && rd=$(real "$2") && pd=$(cd -P -- "$(dirname -- "$2")" && pwd -P) && [ "$rd" = "${pd%/}/$3" ] && rp=$(real "$1") && case "$rp" in "$rd"|"$rd"/*) true;; *) false;; esac; }',
    `trash() { ${checks.join('; ')}; i=$((i+1)); mv -n -- "$1" "$D/$i-$(basename -- "$1")" && [ ! -e "$1" ] && [ ! -L "$1" ] || { echo "rm: $1: could not be moved to the Trash" >&2; rc=1; }; }`,
  ]
  const userPaths: string[] = []
  for (const p of paths) {
    const ex = exempt(p)
    if (!ex) userPaths.push(p)
    else parts.push(`if inside ${quote(unquote(p))} ${quote(ex.dir)} ${quote(ex.name)}; then rm ${flags.join(' ')} -- ${quote(unquote(p))} || rc=1; else trash ${quote(unquote(p))}; fi`)
  }
  if (userPaths.length) parts.push(`for f in ${userPaths.join(' ')}; do trash "$f"; done`)
  parts.push('[ "$i" -gt 0 ] && echo "onscope: moved $i item(s) to $D instead of deleting them" >&2', 'rmdir "$D" 2>/dev/null', 'exit $rc')
  return { command: `( ${parts.join('; ')} )` }
}

// The command with every plain rm rewritten, a deny for a delete that cannot be, or {} when
// nothing in it deletes.
export function trashCommand(command: string, trash: string, stamp: string): { command?: string; deny?: string } {
  let out = ''
  let last = 0
  let changed = false
  for (const [start, end] of chain(command)) {
    const seg = command.slice(start, end)
    const form = deleteForm(seg)
    if (!form) continue
    if (!/^\s*rm\s/.test(seg) || SHELL_CHARS.test(seg)) return denied(/\$|`/.test(seg) ? 'paths built from $ or `...`' : form)
    const r = rewrite(seg, trash, stamp)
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
  if (/(^|\/)onscope\/safety\.json$/i.test(path)) return true
  if (!data || !/safety\.json$/i.test(path)) return false
  const target = (await real($, `${data}/safety.json`)) ?? `${(await real($, data)) ?? data}/safety.json`
  const own = await real($, path)
  const cut = path.lastIndexOf('/')
  const placed = own ?? ((await real($, cut < 0 ? '.' : path.slice(0, cut + 1))) ?? '') + path.slice(cut)
  return placed.toLowerCase() === target.toLowerCase()
}

// A Bash command that writes safety.json, or runs `safety.mjs set` other than as one plain command.
export function safetyBypass(command: string): string | undefined {
  if (/safety\.json/i.test(command) && /[>]|\b(tee|cp|mv|ln|sed|dd|node|python3?|perl|ruby|deno|bun|truncate|rm|chmod|touch|install|rsync|ed|ex|vi|vim|jq)\b/.test(command))
    return 'safety.json changes only through `safety.mjs set`, which asks the owner'
  if (/safety\.mjs\S*\s+set\b/i.test(command) && (!/^\s*node\s+("[^"]*"|'[^']*'|\S+)safety\.mjs["']?\s+set\s/.test(command) || /[;&|<>`\n#]|\$\(/.test(command)))
    return 'run `safety.mjs set` as its own plain `node …/safety.mjs set …` command, so the permission prompt asks the owner'
  return undefined
}

const within = (dir: string, root: string) => dir === root || dir.startsWith(root.endsWith('/') ? root : `${root}/`)

// The rm-trash switch for the session's folder, resolved as scripts/safety.mjs scopesFor does:
// the repo keyed by its real git common dir (none when the repo's top folder is HOME), the domains
// whose snapshot binds the folder or its top folder, then global.
async function switchValue($: EngineInterface, data: string | undefined, cwd: string, home: string | undefined): Promise<string> {
  if (!data) return 'ask'
  let state: { switches?: Record<string, Record<string, string>>; domains?: Record<string, string[]> } = {}
  try {
    if (!(await $.fs.exists(`${data}/safety.json`))) return 'ask'
    state = JSON.parse(String(await $.fs.read(`${data}/safety.json`)))
  } catch {
    return 'ask'
  }
  const git = async (arg: string) => {
    const r = await $.process.run(['git', 'rev-parse', '--path-format=absolute', arg], { cwd })
    return r.exitCode === 0 ? r.stdout.trim() : undefined
  }
  const scopes: string[] = []
  const common = await git('--git-common-dir')
  const toplevel = common ? await git('--show-toplevel') : undefined
  const here = (await real($, cwd)) ?? cwd
  const top = toplevel ? ((await real($, toplevel)) ?? toplevel) : here
  const homeReal = home ? ((await real($, home)) ?? home) : undefined
  if (common && !(toplevel && top.toLowerCase() === homeReal?.toLowerCase())) scopes.push(`repo:${(await real($, common)) ?? common}`)
  for (const [name, folders] of Object.entries(state.domains ?? {})) {
    if (Array.isArray(folders) && folders.some(f => within(here, f) || within(top, f))) scopes.push(`domain:${name}`)
  }
  scopes.push('global')
  for (const s of scopes) {
    const v = state.switches?.[s]?.['rm-trash']
    if (v === 'ask' || v === 'auto' || v === 'off') return v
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
    const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '.')
    const probe = trashCommand(e.command, '/T', stamp)
    if (!probe.command && !probe.deny) return next(e)
    const home = absPath(await $.env.get('HOME')) ?? ((await $.env.get('HOME')) === '/' ? '/' : undefined)
    if ((await switchValue($, await dataDir($), await $.session.cwd(), home)) === 'off') return next(e)
    if (probe.deny) return { deny: probe.deny }
    const trash = await trashDir($)
    if (!trash) return { deny: `onscope rm-trash: no usable Trash folder (ONSCOPE_TRASH_DIR or HOME must be an absolute path), so this rm did not run and nothing was deleted. ${WAY_OUT}` }
    return next({ ...e, command: trashCommand(e.command, trash, stamp).command as string })
  }).catch(($, e, next) =>
    next.called || (!safetyBypass(e.command) && !trashCommand(e.command, '/T', 'S').command && !trashCommand(e.command, '/T', 'S').deny)
      ? next(e)
      : { deny: `${$.plugin.name}: the rm → Trash check failed, so this command did not run and nothing was deleted. Retry it, or the owner can say "turn rm-trash off".` },
  )
}
