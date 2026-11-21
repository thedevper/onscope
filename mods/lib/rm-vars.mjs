// The rm-trash mod's reading of rm paths built from $ (owner 2026-11-15: 161 denies of `paths built from $` in
// nine days, none caught a wrong delete). Before scripts/delete-match.mjs reads a line, each top-level plain rm
// whose $ words can be read is changed so it no longer needs a deny:
// - a $NAME or ${NAME} assigned once in the line, by a plain NAME=value command (or export NAME=value) before the
//   rm, with a value made only of literal text and such names, is replaced by that value, single-quoted: the rm
//   then goes to the Trash like a typed path (S=/path; rm -rf $S/x).
// - a word that keeps a $TMPDIR, $CLAUDE_JOB_DIR, or a name assigned once from a plain $(mktemp …) (no template)
//   is deleted for real, but only after the shell checks at run time that its real path lies below a temp folder
//   ($TMPDIR, $CLAUDE_JOB_DIR/tmp, macOS's per-user temp folder, /tmp only without a TMPDIR), never one of those
//   folders itself or a folder above one; any other path in it is not deleted and the rm fails.
// Anything else ($HOME, a loop variable, $(…) in the rm, ${X:-y}, a glob in a value, a name assigned twice or
// in a group, an unquoted name whose value holds a blank) is left as it is for delete-match: since the owner's removal
// (2026-11-19) an rm whose paths are all built so runs as written, unless a word names /, ~, $HOME or the repo root.
// Imports lib/quote.mjs, the shell reader and nogit from delete-match.mjs (none needs the mod environment),
// so the mod environment loads it as it is.
import { nogit } from '../../scripts/delete-match.mjs'
import { quote } from '../../scripts/lib/quote.mjs'
import { shellWords } from '../../scripts/shell-words.mjs'

const FLAGS = /^-[rRfivdI]+$|^--(recursive|force|verbose|dir)$/
const QUIET = /\s+2>\s*\/dev\/null\s*$/
// The names a temp word may keep: they are read when the command runs and checked there.
const RUNTIME = new Set(['TMPDIR', 'CLAUDE_JOB_DIR'])
const MKTEMP = /^"?\$\(\s*mktemp((\s+-[dqu]+)*(\s+-t\s+[\w.-]+)?)*\s*\)"?$/
// Names the shell itself sets or changes as it runs (cd, each read of them, each line): never a literal value.
const SHELL_SET = /^(PWD|OLDPWD|RANDOM|SRANDOM|SECONDS|LINENO|BASHPID|EPOCHSECONDS|EPOCHREALTIME|HISTCMD|OPTIND|OPTARG|REPLY|PPID|UID|EUID|BASH_\w+|ZSH_\w+|argv|status|pipestatus)$/

// The words of a simple command's source, split at unquoted blanks ($( ) kept whole).
export function rawWords(raw) {
  const out = []
  let cur = ''
  let q = ''
  let depth = 0
  for (let k = 0; k < raw.length; k++) {
    const c = raw[k]
    if (q) {
      if (c === q) q = ''
      cur += c
    } else if (depth) {
      if (c === '(') depth++
      if (c === ')') depth--
      cur += c
    } else if (c === "'" || c === '"') {
      q = c
      cur += c
    } else if (c === '$' && raw[k + 1] === '(') {
      depth = 1
      cur += '$('
      k++
    } else if (/\s/.test(c)) {
      if (cur) out.push(cur)
      cur = ''
    } else if (c === '#' && !cur) break // a comment to the end of the source
    else cur += c
  }
  if (q || depth) return undefined
  if (cur) out.push(cur)
  return out
}

// One word's parts: { lit } text and { v, bare } names (bare: outside double quotes, so the shell splits its value
// at blanks), or undefined when it holds anything else ($( ), ${X:-y}, $1,
// an unquoted glob, brace, ~ or backslash, a backslash in double quotes).
export function parseWord(word) {
  const parts = []
  const lit = s => (parts.at(-1)?.lit !== undefined ? (parts.at(-1).lit += s) : parts.push({ lit: s }))
  let q = ''
  for (let k = 0; k < word.length; k++) {
    const c = word[k]
    if (q === "'") {
      if (c === "'") q = ''
      else lit(c)
      continue
    }
    if (c === '$') {
      const m = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})/.exec(word.slice(k))
      if (!m) return undefined
      parts.push({ v: m[1] ?? m[2], bare: !q })
      k += m[0].length - 1
    } else if (c === '"') q = q ? '' : '"'
    else if (c === "'" && !q) q = "'"
    else if (c === '\\' || c === '`') return undefined
    else if (!q && (/[*?[\]{}]/.test(c) || (c === '~' && k === 0))) return undefined
    else lit(c)
  }
  return q ? undefined : parts
}

// The value of each name the line assigns once, by a plain top-level NAME=value: { parts, at } read from its
// source, or { temp: true, at } for a plain $(mktemp …), `at` being where the assignment starts. A name the line
// binds any other way (twice, as S[0]=, in a for, read, unset, local, printf -v, an env prefix, inside a group) has
// none, nor has one after the line's first if, case, loop or function (whose parts the shell may run only on a
// condition), and a line that runs source, `.` or eval, or sets IFS, has no values at all.
function assigned(command, cs) {
  const vals = new Map()
  if (/(^|[;&|(){}\n])\s*((command|builtin|exec)\s+)*(source|\.|eval)\s|\bIFS\b/.test(command)) return vals
  // The first if, case, loop, function, { group or ( subshell: an assignment after it may run on a condition or in a
  // subshell ({ … } | cat runs the group in one).
  const compound = command.search(/(^|[\s;&|(){}])(if|case|while|until|for|select|function|\{|\()(?=[\s;&|(){}]|$)|\w\s*\(\s*\)/)
  for (const c of cs) {
    // Not one that runs only on a condition (after && or ||, or inside a compound), nor one whose output is piped or
    // that runs in the background (both in a subshell), nor an array (shell-words ends the word at its open paren).
    const after = command.slice(c.end)
    if (c.depth !== 0 || c.piped || (compound >= 0 && c.start > compound) || /^\s*(\|(?!\|)|&(?!&)|\()/.test(after) || /(&&|\|\|)\s*$/.test(command.slice(0, c.start))) continue
    const words = rawWords(c.raw)
    if (!words?.length) continue
    const list = words[0] === 'export' ? words.slice(1) : words
    if (!list.length || !list.every(w => /^[A-Za-z_]\w*=/.test(w))) continue
    for (const w of list) {
      const name = w.slice(0, w.indexOf('='))
      const value = w.slice(name.length + 1)
      if (MKTEMP.test(value)) vals.set(name, { temp: true, at: c.start })
      else {
        const parts = parseWord(value)
        if (parts) vals.set(name, { parts, at: c.start })
      }
    }
  }
  // Read once: a name bound more than once anywhere in the line (counting each NAME= or NAME+= in its text), in
  // arithmetic (( NAME = 1 )) or let, by a word that binds names (for, read, unset, local, printf -v …), by ${NAME:=v} or
  // ${NAME=v}, by exec {NAME}>, by ++ or --, or one the shell sets itself, has no value.
  for (const name of [...vals.keys()]) {
    const binds = command.match(new RegExp(`(^|[^\\w$])${name}(\\[[^\\]]*\\])?\\+?=`, 'g'))?.length ?? 0
    const other = new RegExp(`(\\(\\(|\\blet\\s)[^;\\n]*\\b${name}\\s*([-+*/%^|&]|<<|>>)?=(?!=)|\\b(for|select|read|vared|unset|local|declare|typeset|readonly|getopts|mapfile|readarray|printf\\s+-v|print\\s+-v)\\b[^;&|\\n]*\\b${name}\\b|\\$\\{${name}:?=|\\{${name}\\}\\s*[<>]|(\\+\\+|--)\\s*${name}\\b|\\b${name}\\s*(\\+\\+|--)`).test(command)
    if (binds !== 1 || other || SHELL_SET.test(name)) vals.delete(name)
  }
  return vals
}

// A word read at `before` as text the shell reads back: { sh, temp } with each name in it replaced by the value
// assigned before that point (so a name's own value reads only names assigned before it), single-quoted, temp names
// kept as "$NAME", or undefined when a name has no value there or is bare with a blank in its value.
// `split` is for an rm's own word: an assignment's value is not split, so a bare name in it may hold a blank.
function resolve(parts, vals, runtimeOk, before, split = false) {
  let sh = ''
  let text = ''
  let temp = false
  for (const p of parts) {
    if (p.lit !== undefined) {
      sh += quote(p.lit)
      text += p.lit
      continue
    }
    const known = vals.get(p.v)
    const v = known && known.at < before ? known : undefined
    if (v?.temp || (!known && RUNTIME.has(p.v) && runtimeOk)) {
      sh += `"\${${p.v}}"`
      text += '\0'
      temp = true
      continue
    }
    if (!v) return undefined
    const r = resolve(v.parts, vals, runtimeOk, v.at)
    if (!r || (split && p.bare && /\s/.test(r.text))) return undefined
    sh += r.sh
    text += r.text
    temp ||= r.temp
  }
  return { sh, text, temp }
}

// The run-time half of a temp rm: each word is deleted only when its real path lies below a temp folder.
function tempScript(flags, words) {
  const force = flags.some(f => /^-[^-]*f/.test(f) || f === '--force')
  const recursive = flags.some(f => /^-[^-]*[rRd]/.test(f) || f === '--recursive' || f === '--dir')
  const missing = force ? 'if [ ! -e "$f" ] && [ ! -L "$f" ]; then continue; fi' : 'if [ ! -e "$f" ] && [ ! -L "$f" ]; then echo "rm: $f: No such file or directory" >&2; rc=1; continue; fi'
  const dir = recursive ? '' : 'if [ -d "$f" ] && [ ! -L "$f" ]; then echo "rm: $f: is a directory" >&2; rc=1; continue; fi; '
  // No shell functions or { } groups: Claude Code's worktree guard refuses them, so a worktree session could run no
  // temp rm (#477). Each word is one quoted argument (literals quoted, temp names as "${NAME}"), read into "$@" before the
  // script sets a name of its own (code review: rc=$(mktemp -d); rm -rf "$rc" read rc as the script's count).
  // The roots: macOS's per-user temp folder (where mktemp puts its folders), $TMPDIR when its real path is below
  // /tmp or /var/folders, $CLAUDE_JOB_DIR/tmp when it is a jobs/<id>/tmp folder, and /tmp only when TMPDIR is
  // empty (with a TMPDIR, $TMPDIR/.. would reach other users' and sessions' folders); each root word starts with a
  // tag (E: /tmp when TMPDIR is empty, K: a temp kind, J: a job folder). A path is deletable when it lies below a
  // root; one that is a root or holds one never is (hit=2 ends the look), so rm -rf "$TMPDIR" keeps the session's temp.
  const roots = 'for r in E/tmp E/private/tmp "K$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null)" "K$TMPDIR" "J${CLAUDE_JOB_DIR:+$CLAUDE_JOB_DIR/tmp}"; do case "$r" in E*) if [ -n "$TMPDIR" ]; then continue; fi; r="K${r#?}";; esac; if [ -z "${r#?}" ]; then continue; fi; x=$(cd -P -- "${r#?}" 2>/dev/null && pwd -P) || continue; case "${r%"${r#?}"}$x" in K/tmp|K/tmp/?*|K/private/tmp|K/private/tmp/?*|K/private/var/folders/?*|K/var/folders/?*|J/?*/jobs/[!/]*/tmp) ;; *) continue;; esac; case "$x" in "$rp"|"$rp"/*) hit=2; break;; esac; case "$rp" in "$x"/?*) hit=0;; esac; done'
  const real = '$(if [ -d "$f" ] && [ ! -L "$f" ]; then (cd -P -- "$f" && pwd -P); else d=$(cd -P -- "$(dirname -- "$f")" && pwd -P) && printf "%s/%s" "${d%/}" "$(basename -- "$f")"; fi)'
  return `( set -- ${words.map(nogit).join(' ')}; rc=0; for f in "$@"; do ${missing}; ${dir}hit=1; if rp=${real}; then ${roots}; fi; if [ "$hit" = 0 ]; then rm ${flags.join(' ')} -- "$f" || rc=1; else echo "onscope rm-trash: $f is not inside a temp folder (\\$TMPDIR, \\$CLAUDE_JOB_DIR/tmp, or /tmp when TMPDIR is empty), so it was not deleted" >&2; rc=1; fi; done; exit $rc )`
}

// The line with each readable $ rm changed: { command, probe, temps, restore }. `command` is for delete-match to
// rewrite (literal values put in, each temp rm replaced by a no-op `:` marker), `probe` the same line with each
// marker as a plain rm, for delete-match to judge the line as a whole (so a temp rm still counts as a delete for
// its other denies), and restore(text) puts the temp scripts back in place of the markers. With nothing to change,
// command and probe are the line itself and restore returns its input.
export function readVars(command, stamp) {
  const same = { command, probe: command, temps: 0, restore: t => t }
  // Most lines have no rm with a $: skip the parse. A line that already holds a marker's text is left as it is.
  if (!command.includes('$') || !/\brm\s/.test(command) || command.includes('onscope-temp-rm-')) return same
  let cs
  try {
    cs = shellWords(command)
  } catch {
    return same
  }
  const scripts = []
  let out = ''
  let last = 0
  const vals = assigned(command, cs)
  // A line that sets TMPDIR or CLAUDE_JOB_DIR itself keeps no temp names: the run-time check reads those.
  const runtimeOk = ![...RUNTIME].some(n => new RegExp(`(^|[^\\w$])${n}\\+?=|\\b(unset|export|read|local|declare)\\b[^;&|\\n]*\\b${n}\\b`).test(command))
  for (const c of cs) {
    const quiet = c.out.length === 1 && c.out[0].t === '/dev/null' && QUIET.test(c.raw)
    const raw = quiet ? c.raw.replace(QUIET, '') : c.raw
    if (c.depth !== 0 || c.piped || (c.out.length && !quiet) || /^\s*\|(?!\|)/.test(command.slice(c.end))) continue
    if (!/^\s*rm\s/.test(raw) || !raw.includes('$')) continue
    const words = rawWords(raw)
    if (!words) continue
    let k = 1
    const flags = []
    let dashdash = false
    for (; k < words.length && words[k].startsWith('-'); k++) {
      if (words[k] === '--') {
        dashdash = true
        k++
        break
      }
      if (!FLAGS.test(words[k])) break
      flags.push(words[k])
    }
    if (words[k]?.startsWith('-')) continue
    const paths = words.slice(k)
    if (!paths.length) continue
    const read = paths.map(w => {
      const parts = parseWord(w)
      return parts && resolve(parts, vals, runtimeOk, c.start, true)
    })
    // A value that reads as a flag, is empty, or has a quote the delete matcher's word split cannot keep, stays.
    if (read.some(r => !r || r.text === '' || r.text.startsWith('-') || /[*?[\]{}~]/.test(r.text) || (!r.temp && r.text.includes("'")))) continue
    let text
    if (read.some(r => r.temp)) {
      if (!read.every(r => r.temp)) continue
      text = `: onscope-temp-rm-${stamp}-${scripts.length}`
      scripts.push(tempScript(flags, read.map(r => r.sh)))
    } else text = ['rm', ...flags, ...(dashdash ? ['--'] : []), ...read.map(r => quote(r.text))].join(' ')
    out += command.slice(last, c.start) + text + (quiet ? ' 2>/dev/null' : '') + /\s*$/.exec(c.raw)[0]
    last = c.end
  }
  if (!out) return same
  const marked = out + command.slice(last)
  return {
    command: marked,
    probe: scripts.reduce((s, x, i) => s.replace(`: onscope-temp-rm-${stamp}-${i}`, () => "rm -f -- '/tmp/onscope-temp-rm'"), marked),
    temps: scripts.length,
    restore: t => scripts.reduce((s, x, i) => s.replace(`: onscope-temp-rm-${stamp}-${i}`, () => x), t),
  }
}
