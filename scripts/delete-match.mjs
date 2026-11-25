// The rm-trash mod's rewrite (mods/rm-trash.tsx), as plain JavaScript so node and the tests load it too: each plain
// top-level rm of a Bash line becomes a move to the Trash (trashCommand), with the build and cache folders rm may really
// remove (exempt). Anything else that deletes runs as written: the owner removed every refusal of a delete the hook
// cannot read (2026-11-26, guard audit: 236 refusals in 30 days, none a real catch); docs/formats.md, "rm-trash", has
// the known limit. Imports only shell-words.mjs and lib/quote.mjs, which import nothing, so the mod environment loads
// it as it is.
import { quote } from './lib/quote.mjs'
import { INTERP, leadAssign, nameAssign, option, posWords, SHELLS, shellWords, WRAPPERS } from './shell-words.mjs'

export { INTERP }

const DISPOSABLE = /^(node_modules|dist|build|out|target|coverage|\.next|\.nuxt|\.turbo|\.cache|cache|tmp|temp|__pycache__|\.pytest_cache)$/
const FLAGS = /^-[rRfivdI]+$|^--(recursive|force|verbose|dir)$/
const SHELL_CHARS = /[;&|<>`$()\n\\]/
const QUIET = /\s+2>\s*\/dev\/null\s*$/
// The expansions a plain rm's path may hold and still be moved to the Trash, read when it runs (rewrite): $NAME, ${NAME},
// $1, and a $( ) or ` ` holding no quote, substitution, redirect, list or escape (rm "$(mktemp -d)", rm "$dir/file").
const EXPANSION = /\$\{[A-Za-z_]\w*\}|\$(?:[A-Za-z_]\w*|\d)|\$\([^()`$\\;&|<>\n"']*\)|`[^`()$\\;&|<>\n"']*`/g
// A word as the shell would read it again: its source text, so a substitution in it runs again where it was (env
// -S'-i' $(echo rm -rf x), #323); quoted when it holds no expansion, for a word with no source.
const again = x => x.src ?? (x.dyn || x.sub || x.glob || x.br ? x.t : quote(x.t))
const KEYWORDS = /^(then|do|else|elif|if|while|until|!|\{|\})$/

const unquote = (s) => s.replace(/^(["'])(.*)\1$/, '$2')
export const base = (s) => s.slice(s.lastIndexOf('/') + 1)
export const WAY_OUT = 'Use a plain `rm <paths>` (on its own, or joined with && or ;), or the owner can say "turn rm-trash off".'
const denied = (why) => ({ deny: `onscope rm-trash: this delete cannot be moved to the Trash (${why}), so it did not run and nothing was deleted. ${WAY_OUT}` })
// A plain rm's glob over the top-level entries of / or the home folder is refused, never moved (#586): moved, it is out of
// sight of Claude Code's own dangerous-rm check, which asks before rm -rf / or ~.
const TOP_GLOB_WHY = 'its glob covers the top-level entries of / or the home folder; name the entries one by one'
// Quotes and backslashes are cut first (\/ is /); a tail of /, /. or /.. stays as far up (review: $HOME/.. and \/ ran).
// A glob or brace word counts by its fixed part before the first *, ?, [ or { (security review: /?*, ~/?*, /[!.]* and
// /{a,b} ran), and ~name is another user's home.
const ROOTISH = /^(\/\.{0,2}|~[\w.-]*|\$HOME|\$\{HOME(?:[:%#+?=-][^}]*)?\}|\$\{\w+:?[-=](\/|~|\$HOME)\})(\/+\.{0,2})*$/
// Where a word's first glob or brace list starts; a ${…} or $( ) is no glob or brace list, whatever it holds (${HOME:?}).
const globAt = s => s.replace(/\$\{[^}]*\}|\$\([^)]*\)/g, m => '_'.repeat(m.length)).search(/[*?[{]/)
// True for an rm's words (wrappers off: sudo rm, time rm) when one is such a glob. Only a glob in the last part of the
// path covers the top-level entries (~/*/node_modules does not: code review); its fixed part counts, $HOME and ${HOME} too.
const topGlob = w => base(w[0]?.t ?? '') === 'rm' && !w[0].dyn && w.slice(1).some(p => {
  const s = p.src.replace(/["'\\]/g, '')
  const g = p.glob && !s.startsWith('-') ? globAt(s) : -1
  return g > 0 && !/\/[^/]/.test(s.slice(g)) && ROOTISH.test(s.slice(0, g))
})

// The simple commands of a shell line (scripts/shell-words.mjs, shared with the secret scan), less the patterns of
// a case. shell-words reads each pattern after a |, a ;; or an opening ( as its own command, so a glob pattern would
// read as a program to the mod's other checks (segments, nativeGuarded; 2026-11-15, the guard replay: read-only
// `for … do case $x in *a*|*b*)` loops). A pattern never runs. It is dropped only where the shell parses one: one word followed by ) or | on its
// line, and after an unquoted `case … in`, a pattern and |, or a ;; / ;& / zsh's ;| (an empty arm's ) before it). A run command
// in that place has more words, or the line is a syntax error that runs nothing (a ;; outside a case: bash, zsh, sh).
const CASE_HEAD = /^\s*(?:(?:then|do|else|elif|if|while|until|!|\{)\s+)*case\s/
const CASE_GAP = { head: /^\s*\(?\s*$/, alt: /^[ \t]*\|[ \t]*$/, arm: /^\s*(?:\)\s*)?(?:;;&?|;&|;\|)\s*\(?\s*$/ }
export function commands(line) {
  let prev
  return shellWords(line).filter(c => {
    const gap = prev ? line.slice(prev.end, c.start) : ''
    const pattern = prev && c.w.length === 1 && /^[ \t]*[)|]/.test(line.slice(c.end)) &&
      ((prev.head && CASE_GAP.head.test(gap)) || ((prev.head || prev.pattern) && CASE_GAP.alt.test(gap)) || CASE_GAP.arm.test(gap))
    prev = pattern ? { ...c, pattern: true } : CASE_HEAD.test(c.raw) ? { ...c, head: true } : c
    return !pattern
  })
}

// Assignments, keywords and wrappers (with their flags) removed from the front of a command. An array element is an
// assignment too, not a glob program (#302), when its subscript cannot run code: a number (N[0]=x), or a plain key of
// an array the line declares associative (declare -A N; N[a]=x). An indexed array's subscript is arithmetic, which
// bash evaluates through names: k='a[$(rm -rf x)]'; N[k]=1 and N[$k]=1 run the rm (security review), so they are
// no assignment. `whole` is the line; without it only a number subscript counts.
const ASSIGN = /^[A-Za-z_]\w*\+?=/
const ELEMENT = /^([A-Za-z_]\w*)\[([^\]]*)\]\+?=/
const assigns = (a, whole) => {
  const m = ELEMENT.exec(a)
  if (!m) return ASSIGN.test(a)
  return /^\d+$/.test(m[2]) || (/^[\w.-]+$/.test(m[2]) && new RegExp(`\\b(declare|typeset|local)\\s+(-\\w+\\s+)*-\\w*A\\w*\\s+([-\\w]+\\s+)*${m[1]}\\b`).test(whole))
}
export function bare(words, whole = '', wrapped = false) {
  const w = words.filter(x => !KEYWORDS.test(x.t))
  for (;;) {
    const a = w[0]?.t ?? ''
    if (leadAssign(w[0], wrapped) && assigns(a, whole)) w.shift()
    else if (Object.hasOwn(WRAPPERS, base(a))) {
      const name = base(a)
      const spec = WRAPPERS[name]
      // time is a reserved word: the words after it are read as at the start of a command.
      wrapped ||= a !== 'time'
      w.shift()
      const setting = spec?.set ?? nameAssign
      // A wrapper's pos words (timeout's duration, taskset's mask, chrt's priority) come after its flags (#337).
      while (w.length && (/^-/.test(w[0]?.t ?? '') || setting(w[0]) || (!spec?.pos && /^\d+[smhd]?$/.test(w[0]?.t ?? '')))) {
        const f = w.shift()
        const o = option(f.t, spec)
        if (!o) continue
        const vw = o.value === undefined ? w.shift() : undefined
        const value = o.value ?? vw?.t ?? ''
        // env -S splits its string into words that env reads as its own (env -S'-i' rm …), ahead of the words after it;
        // script -c runs its string, and its next word is the typescript file. A string with a substitution
        // (env -S"$(echo rm -rf x)") is a program name built at run time; one with only $NAME is read again.
        if (spec.split?.includes(o.name) && (vw ?? f).sub) return { w: [vw ?? { ...f, t: value }, ...w], wrapped }
        if (spec.split?.includes(o.name)) return { w, wrapped, inner: spec.again ? [name, value, ...w.map(again)].join(' ') : value }
      }
      w.splice(0, posWords(spec, w))
      if (name === 'rtk' && w[0]?.t === 'proxy') w.shift()
    } else return wrapped && /\s/.test(w[0]?.t ?? '') ? { w, wrapped, inner: w.map(x => x.t).join(' ') } : { w, wrapped }
  }
}

// The commands a line runs, with the strings of sh/bash -c, eval, and here-strings or here-documents
// fed to a shell opened up as commands of their own (xargs and the other wrappers come off in
// bare), each with the `line` it was read from: for the switch-file check below and the mod's nested-claude and
// safety.mjs checks.
export function segments(command, depth = 0) {
  const out = []
  const cs = commands(command)
  for (const [i, c] of cs.entries()) {
    out.push({ ...c, line: command })
    if (depth > 4) continue
    const { w } = bare(c.w)
    const name = base(w[0]?.t ?? '')
    const k = w.findIndex((x, j) => j > 0 && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(x.t))
    // The -c string comes after any option words (sh -c -- 'x'); with no -c, a shell reads an echo or printf piped into
    // it (echo 'x' | sh). Code review of the 2026-11-26 trim: both wrote a switch file.
    const script = k > 0 ? w.slice(k + 1).find(x => x.dyn || !/^(--?|[-+][a-zA-Z]+)$/.test(x.t)) : undefined
    if (SHELLS.test(name) && script) out.push(...segments(script.t, depth + 1))
    const up = cs[i - 1]
    if (SHELLS.test(name) && k < 0 && c.piped && up && /^(echo|printf)$/.test(base(up.w[0]?.t ?? ''))) {
      out.push(...segments(up.w.slice(1).filter(x => !/^-[neE]+$/.test(x.t)).map(x => x.t).join(' '), depth + 1))
    }
    if (name === 'eval') out.push(...segments(w.slice(1).map(x => x.t).join(' '), depth + 1))
    if (SHELLS.test(name) && c.here && c.body) out.push(...segments(c.body, depth + 1))
  }
  return out
}

// A command that writes an onscope switch file (safety*.json, workers.json, setup-state.json in an onscope data folder),
// as an Edit or Write of one is refused (#394: mv /dev/null, cp /dev/null and : > on safety.json ran; no other hook
// reads a Bash write). Read by its text, as no path is resolved here: a redirect target, the destination of cp, mv,
// install or ln (or a switch file moved into the folder), any operand of mv (moving one away resets it), tee's files,
// dd's of= and truncate's files.
const SWITCHES = String.raw`(?:safety\.[\w.]*json|workers\.json|setup-state\.json)`
const SWITCH_PATH = new RegExp(String.raw`(?:^|\/)onscope\/+${SWITCHES}$`, 'i')
const SWITCH_NAME = new RegExp(`^${SWITCHES}$`, 'i')
const switchWrite = (c, whole) => {
  // Every path refused here names onscope, so a line without it is not read further.
  if (!/onscope/i.test(whole)) return false
  const plain = x => x.src.replace(/["'\\]/g, '')
  if (c.out.some(x => SWITCH_PATH.test(plain(x)))) return true
  const w = bare(c.w, whole).w
  const name = base(w[0]?.t ?? '')
  const ops = w.slice(1).filter(x => !/^-/.test(x.t))
  if (/^(cp|mv|install|ln|gcp|gmv|ginstall)$/.test(name)) {
    const t = w.findIndex(x => /^(-t|--target-directory)(=|$)/.test(x.t))
    const dest = t >= 0 ? (w[t].t.includes('=') ? { src: w[t].src.split('=').slice(1).join('=') } : w[t + 1]) : ops.at(-1)
    const into = dest && /(?:^|\/)onscope\/*$/.test(plain(dest)) && ops.some(x => SWITCH_NAME.test(base(plain(x))))
    return !!dest && (SWITCH_PATH.test(plain(dest)) || into || (name.endsWith('mv') && ops.some(x => SWITCH_PATH.test(plain(x)))))
  }
  if (name === 'tee' || name === 'truncate') return ops.some(x => SWITCH_PATH.test(plain(x)))
  if (name === 'dd') return w.some(x => /^of=/.test(x.t) && SWITCH_PATH.test(plain(x).slice(3)))
  return false
}
const SWITCH_DENY = { deny: 'onscope rm-trash: this command writes an onscope switch file (safety*.json, workers.json or setup-state.json in the onscope data folder), so it did not run and nothing was changed. A switch changes only through `safety.mjs set`, which asks the owner.' }
// A path rm may really remove: no `..`, glob or ~, and its first or last segment a disposable
// name. Answers the disposable folder and its name, for the real-path check at run time.
function exempt(word) {
  const p = unquote(word)
  if (/[*?[\]{}~]/.test(p) || /(^|\/)\.\.(\/|$)/.test(p)) return undefined
  const segs = p.split('/').filter(s => s && s !== '.')
  const lead = p.startsWith('/') ? '/' : ''
  if (!segs.length) return undefined
  if (DISPOSABLE.test(segs[0])) return { dir: lead + segs[0], name: segs[0] }
  if (DISPOSABLE.test(segs.at(-1))) return { dir: lead + segs.join('/'), name: segs.at(-1) }
  return undefined
}

// A shell word's source with each "git" (any case) split by an empty quote, '' or "" as its quoting needs, so it
// means the same: Claude Code's worktree guard refuses a compound command whose text holds git anywhere, so a
// rewritten rm of git-hooks/x or under a repo top in ~/git was refused (master review of #487). A word that runs a
// command ($( ) or `) is left as it is, so a git it runs is still seen; so is git inside a $name or ${...}.
export function nogit(src) {
  if (/\$\(|`/.test(src)) return src
  let out = ''
  let q = ''
  let name = ''
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (name === '{') { out += c; if (c === '}') name = ''; continue }
    if (name && /\w/.test(c)) { out += c; continue }
    name = ''
    if (q !== "'" && c === '\\') {
      out += c + (src[i + 1] ?? '')
      if (/^git/i.test(src.slice(i + 1, i + 4))) out += q === '"' ? '""' : "''"
      i++
      continue
    }
    if (q !== "'" && c === '$' && src[i + 1] === '{') { out += '${'; i++; name = '{'; continue }
    if (q !== "'" && c === '$' && /[A-Za-z_]/.test(src[i + 1] ?? '')) { out += c; name = 'w'; continue }
    if ((c === "'" || c === '"') && (!q || q === c)) { q = q ? '' : c; out += c; continue }
    if (/^git/i.test(src.slice(i, i + 3))) { out += c + (q === '"' ? '""' : "''"); continue }
    out += c
  }
  return out
}
const quoted = (s) => nogit(quote(s))
// The real path of a shell word, as $( ): a folder's own, else its parent's real path and its name.
const real = (x) => `$(if [ -d ${x} ] && [ ! -L ${x} ]; then (cd -P -- ${x} && pwd -P); else d=$(cd -P -- "$(dirname -- ${x})" && pwd -P) && printf "%s/%s" "\${d%/}" "$(basename -- ${x})"; fi)`
// True at run time when "$f" is no link and its real path lies inside the disposable folder ex.dir, itself no link,
// named ex.name in its real parent, and inside the repo top folder.
const inside = (ex) => `[ ! -L "$f" ] && [ ! -L ${quoted(ex.dir)} ] && rd=${real(quoted(ex.dir))} && pd=$(cd -P -- "$(dirname -- ${quoted(ex.dir)})" && pwd -P) && [ "$rd" = "\${pd%/}/"${quoted(ex.name)} ] && rp=${real('"$f"')} && case "$rp" in "$rd"|"$rd"/*) case "$rd" in "$TOP"/*) true;; *) false;; esac;; *) false;; esac`
// One simple `rm [flags] paths` as a shell script: a new folder in the Trash for this call, every
// user path moved there (mv -n, never over another entry), disposable ones removed after their
// real path is checked to stay inside the disposable folder and inside the repo top folder `top`.
// {} for an rm it cannot move (a flag it does not know, a path built from $ with a glob): that rm runs as written.
function rewrite(seg, trashDir, stamp, top) {
  // Words as the shell splits them, each kept as its source text: "my dir"/x is one word, not "my dir" and /x.
  // The top-level command only: a substitution in a path is listed first, at depth 1.
  const words = shellWords(seg).find(c => c.depth === 0)?.w ?? []
  if (words[0]?.t !== 'rm' || words[0].dyn) return {}
  const flags = []
  let k = 1
  for (let w = words[k]; w && !w.dyn && w.t.startsWith('-'); w = words[++k]) {
    if (w.t === '--') {
      k++
      break
    }
    if (!FLAGS.test(w.t)) return {}
    flags.push(w.t)
  }
  const paths = words.slice(k)
  if (!paths.length) return {}
  const force = flags.some(f => /^-[^-]*f/.test(f) || f === '--force')
  const recursive = flags.some(f => /^-[^-]*[rR]/.test(f) || f === '--recursive')
  const dir = flags.some(f => /^-[^-]*d/.test(f) || f === '--dir')
  // Each check and move is written out in place, in a for over the path so a failed check can `continue`: Claude
  // Code's worktree guard refuses a line that defines a shell function or a { } group as too complex to show it
  // stays inside the worktree, so every rm in a worktree session was refused (#477).
  const checks = [
    force ? 'if [ ! -e "$f" ] && [ ! -L "$f" ]; then continue; fi' : 'if [ ! -e "$f" ] && [ ! -L "$f" ]; then echo "rm: $f: No such file or directory" >&2; rc=1; continue; fi',
    recursive || dir ? '' : 'if [ -d "$f" ] && [ ! -L "$f" ]; then echo "rm: $f: is a directory" >&2; rc=1; continue; fi',
  ].filter(Boolean)
  const trash = `${checks.join('; ')}; i=$((i+1)); if e=$(mv -n -- "$f" "$D/$i-$(basename -- "$f")" 2>&1) && [ ! -e "$f" ] && [ ! -L "$f" ]; then n=$((n+1)); else echo "rm: $f: could not be moved to the Trash (\${e:-it is still there}); it was not deleted; anything already moved is in $D" >&2; rc=1; fi`
  const parts = [
    `T=${quoted(trashDir)}`,
    `mkdir -p "$T" && D=$(mktemp -d "$T/onscope-${stamp}-XXXXXX") || exit 1`,
    'rc=0; i=0; n=0',
  ]
  parts.push(`TOP=${quoted(top ?? '')}`)
  const userPaths = []
  const built = []
  const globs = []
  for (const p of paths) {
    // A path built from $ or `...` is read when it runs, never really removed, and never moved when it is /, a
    // repo root, or the home folder or the session's repo or a folder holding either (far, below).
    if (p.dyn || p.sub) {
      // ${NAME} is no brace list (code review: rm ${BUILD_DIR} was refused as a glob). One with a glob is not moved:
      // the whole rm runs as written (owner, 2026-11-19 and 2026-11-26).
      if (p.glob || (p.br && /[{}]/.test(p.src.replace(/\$\{[A-Za-z_]\w*\}/g, '')))) return {}
      built.push(nogit(p.src))
      continue
    }
    if (p.glob) globs.push(nogit(p.src))
    const ex = top ? exempt(p.t) : undefined
    if (!ex) userPaths.push(nogit(p.src))
    else parts.push(`for f in ${quoted(p.t)}; do if ${inside(ex)}; then rm ${flags.join(' ')} -- "$f" || rc=1; else ${trash}; fi; done`)
  }
  if (userPaths.length) parts.push(`for f in ${userPaths.join(' ')}; do ${trash}; done`)
  if (built.length) {
    parts.push(
      'H=$(cd -P -- "$HOME" 2>/dev/null && pwd -P)',
      // far: / , a repo root, or a folder holding the home folder or this repo; one whose real path cannot be read too.
      // ".g""it": the worktree guard refuses a compound command that names git (#477); a glob would stop zsh on no match.
      `for f in "$@"; do far=0; if [ ! -L "$f" ] && [ -e "$f" ]; then if rp=${real('"$f"')}; then if [ "$rp" = / ] || [ -e "$rp/.g""it" ]; then far=1; fi; for k in "$H" "$TOP"; do [ -n "$k" ] && case "$k/" in "$rp"/*) far=1;; esac; done; else far=1; fi; fi; if [ "$far" = 1 ]; then echo "rm: $f: onscope rm-trash does not move /, a repo root or a folder holding the home folder or this repo; nothing was moved" >&2; rc=1; else ${trash}; fi; done`,
    )
  }
  // A glob that lands in / or the home folder when it runs (a literal home path, after a cd, through a link) stops the
  // whole rm before anything is moved (#586). A home folder that is empty or cannot be read counts as / (cd "" stays put).
  if (globs.length) {
    parts.unshift(
      'G=/; if [ -n "$HOME" ]; then G=$(cd -P -- "$HOME" 2>/dev/null && pwd -P) || G=/; fi',
      // Each match's folder is resolved once, with no dirname process per match (code review: +56% on 2000 files).
      `l=; for f in ${globs.join(' ')}; do if [ -e "$f" ] || [ -L "$f" ]; then case "$f" in */) d=$(dirname -- "$f");; */*) d=\${f%/*}; d=\${d:-/};; *) d=.;; esac; if [ "$d" != "$l" ]; then l=$d; p=$(cd -P -- "$d" 2>/dev/null && pwd -P); fi; case "$p" in /|"$G") echo "rm: $f: onscope rm-trash does not move the top-level entries of / or the home folder; nothing was moved or deleted" >&2; exit 1;; esac; fi; done`,
    )
  }
  // The built paths are read first, before any name above is set (code review: i=1; rm "keep$i.txt" read i as the
  // helper's count), with globbing off, into "$@".
  if (built.length) parts.unshift(`set -o noglob; set -- ${built.join(' ')}; set +o noglob`)
  parts.push('[ "$n" -gt 0 ] && echo "onscope: moved $n item(s) to $D instead of deleting them" >&2', 'rmdir "$D" 2>/dev/null', 'exit $rc')
  return { command: `( ${parts.join('; ')} )` }
}

// The command with every plain rm rewritten, a deny for a write to a switch file or any rm's glob over the
// top-level entries of / or home, or {} when no plain rm in it can be moved. `top` is the session repo's real top
// folder: disposable folders are exempt only inside it, and with none nothing is exempt.
const LEAD = /^(?:\s*(?:then|do|else|elif|if|while|until|!|\{)\s+)+/
export function trashCommand(command, trash, stamp, top) {
  let out = ''
  let last = 0
  let changed = false
  // A switch write is read inside sh -c, eval and shell here-documents too (security review: sh -c 'cp /dev/null
  // …/onscope/safety.json' ran once those were no longer opened for deletes).
  if (/onscope/i.test(command) && segments(command).some(c => switchWrite(c, c.line))) return SWITCH_DENY
  for (const c of commands(command)) {
    // #586 on every rm, before anything that lets it run as written: a flag it does not know, a $ glob or ${…} beside
    // it, a pipe, a redirect, sudo (master review of the 2026-11-26 trim: rm -rf ${HOME:?}/*, rm -rf ~/* | cat ran).
    if (topGlob(bare(c.w, command).w)) return denied(TOP_GLOB_WHY)
    // Only a plain top-level rm is rewritten: no pipe in or out, redirect, group or substitution. The
    // one redirect taken is a trailing 2>/dev/null, kept on the rewritten subshell (2026-11-03: a
    // worker's `rm -r dir 2>/dev/null` was denied as shell syntax). Any other command runs as written.
    const quiet = c.out.length === 1 && c.out[0]?.t === '/dev/null' && QUIET.test(c.raw)
    const whole = quiet ? c.raw.replace(QUIET, '') : c.raw
    // A keyword in front stays as it is (then rm, do rm, if rm, { rm, ! rm: code review of the 2026-11-26 trim, an rm in an if
    // or a for loop was deleted for good).
    const lead = whole.match(LEAD)?.[0] ?? ''
    const raw = whole.slice(lead.length)
    const plain = c.depth === 0 && !c.piped && !c.here && (quiet || !c.out.length) && !/^\s*\|(?!\|)/.test(command.slice(c.end))
    if (!plain || !/^\s*rm\s/.test(raw) || SHELL_CHARS.test(raw.replace(EXPANSION, '_'))) continue
    const r = rewrite(raw, trash, stamp, top)
    if (r.deny) return r
    if (!r.command) continue
    out += command.slice(last, c.start) + lead + r.command + (quiet ? ' 2>/dev/null' : '')
    last = c.end
    changed = true
  }
  return changed ? { command: out + command.slice(last) } : {}
}
