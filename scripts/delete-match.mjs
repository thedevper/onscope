// The Bash line reader the safety-guard mod (mods/safety-guard.tsx) uses, as plain JavaScript so node and the tests load
// it too: the commands of a line with sh -c, eval and shell here-documents opened up (segments), a Bash write to an
// onscope switch file (switchDeny), and a folder tree deleted by an interpreter's inline code (interpDelete, #830).
// A plain rm is left to Claude Code itself: its own rm approval and onscope's Bash(rm *) deny rule, with `trash` for
// user files (#702; the rm-trash mod that rewrote rm into a move to the Trash is gone). Imports only shell-words.mjs,
// which imports nothing, so the mod environment loads it as it is.
import { codeWords, INTERP, leadAssign, MAYBE_WIN, nameAssign, option, posWords, progName, SHELLS, shellWords, WIN, WRAPPERS } from './shell-words.mjs'

export { INTERP }

// A word as the shell would read it again: its source text, so a substitution in it runs again where it was (env
// -S'-i' $(echo rm -rf x), #323); its text, for a word with no source.
const again = x => x.src ?? x.t
const KEYWORDS = /^(then|do|else|elif|if|while|until|!|\{|\})$/

export const base = (s) => s.slice(s.lastIndexOf('/') + 1)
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
    else if (Object.hasOwn(WRAPPERS, progName(a))) {
      const name = progName(a)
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

// onscope's own two runners, heavy-slot.mjs run [options] -- and done-check.mjs [options] --, run the words after their --
// as a command (#1315). A command may be one when it has a word of that base name in any case, or a word with an expansion
// ("$S") as its program or an interpreter's argument. Options are not parsed: c read as the words after its nth -- (its
// last one when it has fewer), and `dashes`, how many it has. A guess, so only ever read beside the plain reading.
const RUNNER = /^(?:heavy-slot|done-check)\.mjs$/i
const behind = (c, n) => {
  const { w } = bare(c.w)
  if (!w.some(x => RUNNER.test(progName(x.t))) && !w[0]?.dyn && !(INTERP.test(progName(w[0]?.t ?? '')) && w.some(x => x.dyn))) return c
  const dashes = [...w.keys()].filter(j => w[j].t === '--')
  return dashes.length ? { ...c, w: w.slice(dashes[Math.min(n, dashes.length) - 1] + 1), dashes: dashes.length } : c
}
// Every reading of a line a check must judge, the strictest answer winning: first segments() as it is, a runner's words its
// own data, then one whole reading for each -- of a runner. Apart, never one merged list, as interpDelete reads a
// command's neighbours. Not read: a runner behind a shell function, an alias or a link of another name, or one whose -- is
// in a variable too (SLOT="node … --"; $SLOT cmd).
export function readings(command) {
  const out = [segments(command)]
  for (let n = 1; ; n++) {
    const all = segments(command, 0, n)
    if (!all.some(c => c.dashes >= n)) return out
    out.push(all)
  }
}

const STDIN = /^(?:-|\/dev\/(?:stdin|fd\/0)|\/proc\/self\/fd\/0)$/
// The command before all[i] on its own opened line, -1 for none. The commands of a $(…) in all[i] come before it in the
// list but start inside it, and are no stage of its pipe.
const before = (all, i) => {
  let j = i - 1
  while (j >= 0 && (all[j].run !== all[i].run || all[j].start >= all[i].start)) j--
  return j
}
// The texts piped into command i of a line: the words of an echo or printf, or the here-document or here-string of a cat
// or tee (#1460), also through cat and tee stages between them, which hand their stdin on whole. A cat of files alone
// reads no stdin. Any other stage (grep, head, sed) may drop or change the text, so what is behind it is not read.
const pipedIn = (all, i) => {
  for (let j = i; all[j].piped;) {
    j = before(all, j)
    if (j < 0) return [] // a line that starts with a pipe
    const w = bare(all[j].w).w
    const name = progName(w[0]?.t ?? '')
    const args = w.slice(1).map(x => x.t)
    if (/^(echo|printf)$/.test(name)) return args
    const files = args.filter(t => !/^-.|^\d+$/.test(t)) // a number is a redirect's descriptor (cat 0<<X)
    if (name !== 'tee' && (name !== 'cat' || (files.length && !files.some(t => STDIN.test(t))))) return []
    if (all[j].here) return [all[j].body]
  }
  return []
}
// True when a shell with these arguments (no -c) surely does not run its stdin: it runs a script file, whose data the
// stdin is, or only checks syntax (-n). Only flags known to take no value may stand before the file; at any other option
// (its value would read as the file: fish -C 'x', zsh --emulate sh), a name built at run time, a name of stdin or the
// descriptor number of a redirect (sh 0<<X), the stdin is commands.
const shellFile = (args) => {
  let checks = false
  for (const [j, x] of args.entries()) {
    if (/^-[eunvx]+$/.test(x.t)) checks ||= x.t.includes('n')
    else {
      const file = x.t === '--' ? args[j + 1] : x
      return !!file?.t && !/^[-+]|^\d+$/.test(file.t) && !file.dyn && !file.br && !file.glob && !STDIN.test(file.t)
    }
  }
  return checks
}

// The commands a line runs, with the strings of sh/bash -c, eval, and here-strings or here-documents
// fed to a shell opened up as commands of their own (xargs and the other wrappers come off in
// bare), each with the `line` it was read from and its `run`, one object per opened line with `up`, the command that opened it: for the switch-file check below and the mod's nested-claude and
// safety.mjs checks. With n, a command behind onscope's own runner is read in its place (behind); see readings.
export function segments(command, depth = 0, n = 0, up = undefined) {
  const out = []
  const run = { up }
  const cs = n ? commands(command).map(c => behind(c, n)) : commands(command)
  for (const [i, c] of cs.entries()) {
    const own = { ...c, line: command, run }
    out.push(own)
    if (depth > 4) continue
    const { w, inner } = bare(c.w)
    if (inner && inner !== c.raw) out.push(...segments(inner, depth + 1, n, own)) // env -S 'python3 -c …'
    const name = progName(w[0]?.t ?? '')
    const k = w.findIndex((x, j) => j > 0 && /^-(?!norc$|rcfile$)[a-zA-Z]*c[a-zA-Z]*$/.test(x.t)) // bash's long options take one dash too (#1471)
    // The -c string comes after any option words (sh -c -- 'x'); with no -c and no script file, a shell reads the text
    // piped into it (echo 'x' | sh, cat <<X | sh). Code review of the 2026-11-26 trim: both wrote a switch file.
    const script = k > 0 ? w.slice(k + 1).find(x => x.dyn || !/^(--?|[-+][a-zA-Z]+)$/.test(x.t)) : undefined
    if (SHELLS.test(name) && script) out.push(...segments(script.t, depth + 1, n, own))
    const reads = SHELLS.test(name) && !(k < 0 && shellFile(w.slice(1)))
    const fed = reads && k < 0 ? pipedIn(cs, i).filter(t => !/^-[neE]+$/.test(t)).join(' ') : ''
    if (fed) out.push(...segments(fed, depth + 1, n, own))
    if (name === 'eval') out.push(...segments(w.slice(1).map(x => x.t).join(' '), depth + 1, n, own))
    if (reads && c.here && c.body) out.push(...segments(c.body, depth + 1, n, own))
  }
  return out
}

// A command that writes an onscope switch file (safety*.json, workers.json, setup-state.json in an onscope data folder),
// as an Edit or Write of one is refused (#394: mv /dev/null, cp /dev/null and : > on safety.json ran; no other hook
// reads a Bash write). Read by its text, as no path is looked up here: a redirect target, the destination of cp, mv,
// install or ln (or a switch file moved into the folder), any operand of mv (moving one away resets it), tee's files,
// dd's of=, truncate's files, a file sed, perl or ruby edits in place, and a write in an interpreter's inline code
// (#1422); a relative path counts from the folder the line's own cd went to.
// Threat model: a careless write typed in the command itself. Not read: a script file, a path in a shell variable or
// built at run time, a command the inline code starts, a cd of an earlier call.
const SWITCHES = String.raw`(?:safety\.[\w.]*json|workers\.json|setup-state\.json)`
const SWITCH_PATH = new RegExp(String.raw`(?:^|\/)onscope\/+${SWITCHES}$`, 'i')
const SWITCH_FILE = new RegExp(String.raw`(?:^|\/)${SWITCHES}$`, 'i')
// A path's text as read from the folder text `at`, its . and .. parts taken out; one from /, ~, $ or a drive stands alone.
const placed = (at, p) => {
  const full = at && !/^(?:[/~$]|[A-Za-z]:)/.test(p) ? `${at}/${p}` : p
  const parts = []
  for (const part of full.split('/')) {
    if (part === '..' && /^[^.$~]|^\.[^.]/.test(parts.at(-1) ?? '')) parts.pop()
    else if (part !== '.' && part) parts.push(part)
  }
  return (full.startsWith('/') ? '/' : '') + parts.join('/')
}
// The folders each command of a reading may run in, as far as the line's own cd and pushd tell ('' before any; '-' after a
// cd - or popd). A cd in a ( ) or a sh -c string ends with it. shell-words gives a command's depth, not its group, so a
// group's end is read from the text between two commands: only operators and brackets there, and it is sure; with other
// text (a here-document, a case pattern) the folders on both sides of the ) count, so a write is refused when either is ours.
const folders = (all) => {
  const runs = new Map()
  const at = new Map()
  for (const c of all) {
    if (!runs.has(c.run)) runs.set(c.run, { stack: [at.get(c.run.up) ?? ['']] })
    const run = runs.get(c.run)
    const { stack, prev } = run
    const gap = prev ? c.line.slice(prev.end, c.start) : ''
    const closed = gap.split(')').length - 1
    const outer = closed ? Math.max(0, prev.depth - closed) : stack.length
    for (let i = outer + 1; i < stack.length; i++) stack[i] = /^[\s;&|()]*$/.test(gap) ? stack[outer] : [...new Set([...stack[i], ...stack[outer]])]
    stack.length = Math.min(stack.length, c.depth + 1)
    while (stack.length <= c.depth) stack.push(stack.at(-1))
    run.prev = c
    at.set(c, stack[c.depth])
    const w = bare(c.w, c.line).w
    const name = w[0]?.t
    if (name !== 'cd' && name !== 'pushd' && name !== 'popd') continue
    const src = (w.slice(1).find(x => !/^-./.test(x.t))?.src ?? '~').replace(/["']/g, '')
    const to = MAYBE_WIN && /^[A-Za-z]:\\/.test(src) ? src.replace(/\\/g, '/') : src.replace(/\\/g, '')
    // Only the end of a path is ever judged, so a long chain of cd keeps the last 1000 characters.
    const next = name === 'popd' || to === '-' ? ['-'] : stack[c.depth].map(from => placed(from, to).slice(-1000))
    // In a pipe or in the background it moves a shell of its own: both folders count.
    const apart = c.piped || /^\s*(?:\|(?!\|)|&(?!&))/.test(c.line.slice(c.end, c.end + 40))
    stack[c.depth] = [...new Set(apart ? [...stack[c.depth], ...next] : next)]
  }
  return at
}
// The files sed -i, perl -i or ruby -i edits in place (words w, wrappers off): its operands less its script, which is the
// word after an option group ending in e (sed: e or f), else the first operand. BSD sed's backup suffix (-i .bak) is no
// file either. Shared with the pane's destructive mark (mods/lib/requests.ts).
export function inPlace(w) {
  const name = progName(w[0]?.t ?? '')
  const [edits, script] = /^(perl|ruby)$/.test(name) ? [/^-[acnplsStTuUwWX\d]*i/, /^-[acnplsStTuUwWX\d]*[eE]/]
    : /^g?sed$/.test(name) ? [/^-[nErsuz]*[iI]|^--in-place/, /^-[nErsuz]*[ef]|^--(?:expression|file)/] : []
  const args = w.slice(1)
  if (!edits || !args.some(x => edits.test(x.t))) return []
  const opens = (x) => !!x && script.exec(x.t)?.[0] === x.t // its script is the next word, not attached (-edie)
  const files = args.filter((x, j) => x.t && !x.t.startsWith('-') && !opens(args[j - 1]))
  const suffix = args.findIndex((x, j) => /^\.[^/]*$/.test(x.t) && /^-[nErsuz]*[iI]$/.test(args[j - 1]?.t ?? ''))
  if (files.length > 1 && name.endsWith('sed') && files[0] === args[suffix]) files.shift()
  return args.some(x => script.test(x.t)) ? files : files.slice(1)
}

// A write to a switch file in an interpreter's inline code (#1422): a call that writes, deletes or moves, whose target is
// the file: its path in one literal ('/x/config/onscope/safety.json'), joined from .claude or the process's own
// CLAUDE_CONFIG_DIR (join(home, '.claude', 'onscope', 'safety.json')), given to a name first, or relative to the folder
// the line went to. A read, and a copy or write elsewhere, is none; nor is a file under a folder the text does not tell
// (join(cfg, 'onscope', 'safety.json')): in a week of the guard replay every such write was a test's fixture.
const GLUE = String.raw`['"\x60)\]}\s,+/\\]*` // what stands between two parts of a joined path
const CONFIG = String.raw`(?:\.claude|(?:process\.env|environ|getenv|(?<!\.)ENV(?=\[))[\w.(\['"]*CLAUDE_CONFIG_DIR)${GLUE}`
const DATA = String.raw`(?:${CONFIG}|[\w.~-][/\\]+)onscope${GLUE}`
const FILE = `${SWITCHES}(?![\\w.-])`
const FILE_NAME = new RegExp(String.raw`(?<![\w.-])${FILE}`, 'i')
const [IS_FILE, IN_CONFIG, IS_DATA, ENDS_DATA, IS_CONFIG] = [DATA + FILE, String.raw`(?<![\w.-])onscope${GLUE}${FILE}`, `${DATA}$`, String.raw`(?<![\w.-])onscope${GLUE}$`, `${CONFIG}$`].map(x => new RegExp(x, 'i'))
// More joined after the name makes it another file: p + '.bak', `${p}.bak`, Path(p).with_suffix('.bak').
const JOINED = String.raw`['"\x60)\s]*(?:\+|\}[\w.-]|\.(?:with_suffix|with_name|concat|parent)\b)`
const WRITE_CALL = /\b(?:(?:writeFile|appendFile|writeTextFile|writeJson|outputFile|outputJson|truncate|unlink|rm)(?:Sync)?|createWriteStream|os\.remove|(?:File|IO|Bun)\.write|file_put_contents)\s*\(/g
const COPY_CALL = /\b(?:(?:copyFile|cp|symlink|link|rename)(?:Sync)?|shutil\.(?:copy\w*|move)|os\.replace)\s*\(/g
const OPEN_CALL = /(?<!\w)f?open(?:Sync)?\s*\(/g
const METHOD_CALL = /\.(?:write_text|write_bytes|unlink|touch|rename)\s*\(/g
const WRITE_MODE = /^\s*(?:mode\s*=\s*)?(['"`])(?:(?=[rbts]*[wax+])[rwaxbts+]+(?::[^'"`]*)?|(?:\+<|\+?>)[^'"`]*)\1\s*$/
const SPAN = 400 // how far one call's or assignment's text is read, so a long text stays linear
// The index where the expression at i ends: a top-level character of `stop`, the bracket that closes around it, or SPAN.
const exprEnd = (t, i, stop) => {
  const end = Math.min(t.length, i + SPAN)
  for (let d = 0; i < end; i++) {
    const ch = t[i]
    if (`'"\``.includes(ch)) for (i++; i < end && t[i] !== ch; i++) i += t[i] === '\\' ? 1 : 0
    else if ('([{'.includes(ch)) d++
    else if (')]}'.includes(ch) ? !d-- : !d && stop.includes(ch)) break
  }
  return Math.min(i, end)
}
const callArgs = (t, i) => {
  const out = []
  while (out.length < 6) {
    const e = exprEnd(t, i, ',')
    out.push(t.slice(i, e))
    if (t[e] !== ',') break
    i = e + 1
  }
  return out
}
// What a method is called on, read back from its dot: names, dots and whole ( ) or [ ].
const receiver = (t, dot) => {
  let j = dot
  for (let d = 0; j > 0 && dot - j < SPAN; j--) {
    const ch = t[j - 1]
    if (')]'.includes(ch)) d++
    else if ('(['.includes(ch) && !d--) break
    else if (!d && !/[\w.$([]/.test(ch)) break
  }
  return t.slice(j, dot)
}
// The names an expression uses: its words outside string literals, and those a literal interpolates.
const LITERAL = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/gs
const codeOf = (e) => e.replace(LITERAL, (_, q, s) => ` ${(s.match(/\{[^{}]*\}|\$\w+/g) ?? []).join(' ')} `)
const namesIn = (e) => codeOf(e).match(/[A-Za-z_]\w*/g) ?? []
// A call whose result is what a file holds or whether it is there, not its path; a module loaded by its path is one too.
const READ_CALL = /\b(?:(?:readFile|readJson|exists|l?stat)(?:Sync)?|read|read_text|read_bytes|readlines?|loads?|parse|open|isfile)\s*\(/
// An assigned value with each such call taken out, its arguments and what it is called on too: the path in
// p = '<file>' if os.path.exists('<file>') else '/tmp/x' still counts (#1201), the one in open('<file>').read() does not.
const withoutReads = (e) => {
  for (;;) {
    // The code at its own places: a literal's text is blank, what it interpolates stays.
    const m = READ_CALL.exec(e.replace(LITERAL, s => s.replace(/\{[^{}]*\}|\$\w+|[^]/g, x => (x.length > 1 ? x : ' '))))
    if (!m) return e
    const end = exprEnd(e, m.index + m[0].length, '') + 1
    e = e.slice(0, e[m.index - 1] === '.' ? m.index - 1 - receiver(e, m.index - 1).length : m.index) + ' ' + e.slice(end)
  }
}
const LOADED = /\b(?:require|import)\s*\(\s*(['"`])[^'"`]*\1\s*\)/g
// Read twice: without the assignments that hold a read, then with them. One that may not have run (if …: p = d if
// exists(d) else None) so never hides the path the name had before it.
const writesInline = (t, at) => [false, true].some(reads => writesNamed(t, at, reads))
function writesNamed(t, at, reads) {
  if (!FILE_NAME.test(t) || !/onscope/i.test(at + t)) return false
  const known = new Map() // a name the code gave a path to: 'file' a switch file, 'data' its folder, 'config' the one above
  const kind = (e = '') => {
    const has = new Set(known.size ? namesIn(e).map(n => known.get(n)) : [])
    if (IS_FILE.test(e) || has.has('file') || (has.has('data') && FILE_NAME.test(e)) || (has.has('config') && IN_CONFIG.test(e)) ||
      (at && [...e.matchAll(LITERAL)].some(m => SWITCH_PATH.test(placed(at, m[2]))))) {
      const names = [...known.keys()].filter(n => known.get(n) === 'file').map(n => String.raw`|\b${n}\b`).join('')
      return new RegExp(`(?:${FILE}${names})${JOINED}`, 'i').test(e) ? undefined : 'file'
    }
    if (IS_DATA.test(e) || has.has('data') || (has.has('config') && ENDS_DATA.test(e))) return 'data'
    return IS_CONFIG.test(e) || has.has('config') ? 'config' : undefined
  }
  const target = (e) => kind(e) === 'file'
  for (const m of t.matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*=(?![=>~])/g)) {
    const i = m.index + m[0].length
    const value = t.slice(i, exprEnd(t, i, ',;=\n'))
    const path = withoutReads(value)
    if (!reads && path !== value) continue
    const is = kind(path.replace(LOADED, ' '))
    if (is) known.set(m[1], is)
  }
  const some = (re, writes) => [...t.matchAll(re)].some(m => writes(callArgs(t, m.index + m[0].length), m))
  return some(WRITE_CALL, a => target(a[0])) ||
    some(COPY_CALL, (a, m) => target(a[1]) || (/^shutil/.test(m[0]) && kind(a[1]) === 'data' && FILE_NAME.test(a[0])) || (/rename|move|replace/.test(m[0]) && target(a[0]))) ||
    some(OPEN_CALL, (a, m) => a.some(x => WRITE_MODE.test(x)) && (a.some(x => target(x)) || (t[m.index - 1] === '.' && target(receiver(t, m.index - 1))))) ||
    some(METHOD_CALL, (_, m) => target(receiver(t, m.index)))
}
const switchWrite = (c, at, code) => {
  // A \ is taken out as the shell does; on Windows a quoted path keeps it, as its / ("C:\Users\x\.claude\onscope\…").
  const is = (re, x, cut = 0) => [x.src.replace(/["'\\]/g, ''), ...(MAYBE_WIN ? [x.src.replace(/["']/g, '').replace(/\\/g, '/')] : [])].some(p => re.test(placed(at, p.slice(cut))))
  if (c.out.some(x => is(SWITCH_PATH, x))) return true
  const w = bare(c.w, c.line).w
  const name = progName(w[0]?.t ?? '')
  const ops = w.slice(1).filter(x => !/^-/.test(x.t))
  if (/^(cp|mv|install|ln|gcp|gmv|ginstall)$/.test(name)) {
    const t = w.findIndex(x => /^(-t|--target-directory)(=|$)/.test(x.t))
    const dest = t >= 0 ? (w[t].t.includes('=') ? { src: w[t].src.split('=').slice(1).join('=') } : w[t + 1]) : ops.at(-1)
    const into = dest && is(/(?:^|\/)onscope\/*$/, dest) && ops.some(x => is(SWITCH_FILE, x))
    return !!dest && (is(SWITCH_PATH, dest) || into || (name.endsWith('mv') && ops.some(x => is(SWITCH_PATH, x))))
  }
  if (inPlace(w).some(x => is(SWITCH_PATH, x)) || (INTERP.test(name) && writesInline(code(), at))) return true
  if (name === 'tee' || name === 'truncate') return ops.some(x => is(SWITCH_PATH, x))
  if (name === 'dd') return w.some(x => /^of=/.test(x.t) && is(SWITCH_PATH, x, 3))
  return false
}
const SWITCH_DENY = { deny: 'onscope: this command writes an onscope switch file (safety*.json, workers.json or setup-state.json in the onscope data folder), so it did not run and nothing was changed. A switch changes only through `safety.mjs set`, which asks the owner.' }
// The deny for a Bash write to a switch file, read inside sh -c, eval and shell here-documents too (security review: sh -c
// 'cp /dev/null …/onscope/safety.json' ran once those were no longer opened), or undefined.
export function switchDeny(command) {
  // Every path refused here names onscope, so a line without it is not read further.
  if (!/onscope/i.test(command)) return undefined
  return readings(command).some(all => {
    const at = folders(all)
    return all.some((c, i) => at.get(c).some(from => switchWrite(c, from, () => codeTexts(all, i, command).join('\n'))))
  }) ? SWITCH_DENY : undefined
}

// #830: a folder tree deleted by an interpreter's inline code, which neither Claude Code's rm approval nor a deny rule on
// rm sees: Python shutil.rmtree, Perl rmtree and remove_tree, Ruby FileUtils rm_r, rm_rf, remove_dir and remove_entry,
// Node fs rm, rmSync, rmdir or rmdirSync with recursive: true, Deno.remove(Sync) with recursive: true, fs-extra remove,
// removeSync and emptyDir(Sync), rimraf, R unlink with recursive = TRUE and fs::dir_delete (#867), and a recursive shell
// rm in a string or an argv list anywhere in the code but a printed literal (PRINTED). Read in the interpreter's code words (python3 -c, node -e or --eval, perl -e, ruby -e, R or Rscript -e, osascript
// -e, deno eval, python -m timeit), the here-document or here-string it reads, and an echo, a printf or a cat's here-document piped into it (#1460), also inside sh -c, eval
// and shell here-documents. A script file's own arguments are its data, not code (node x.mjs --note "… rm -rf …", #867),
// and so is its stdin (runsFile, #1244).
// Threat model: a careless delete written in the command itself. A script file that deletes, and code built at run time
// from pieces, are not read. A sample string handed to a function stays a delete (#1315): parse("rm -rf x") may run it,
// and the function's code is not on the line, so the refusal names the way out, a script file.
const NEST = String.raw`(?:[^()]|\((?:[^()]|\([^()]*\))*\))*` // a call's text, two calls deep: path.join(…), require('os').tmpdir()
const TREE_DELETE = [
  /(?<![\w/-])(rmtree|remove_tree|rm_rf|rm_r|remove_dir|remove_entry(?:_secure)?|dir_delete)\s*[("'$\s[%*:@]/, // a call, with or without parentheses (FileUtils.rm_rf [a, b], rm_rf x, remove_tree @x), not a file name or path (tests/rmtree.test.mjs, docs/remove_dir)
  /\.\s*rm\s*\(\s*['"]-[a-zA-Z]*[rR]/, // shelljs: shell.rm('-rf', dir), require('shelljs').rm('-r', dir)
  new RegExp(String.raw`\b(?:rm|rmSync|rmdir|rmdirSync|Deno\.remove(?:Sync)?)\s*\(${NEST}\brecursive\s*:\s*true`),
  new RegExp(String.raw`\bunlink\s*\(${NEST}(?:\brecursive\s*=\s*|,\s*)T(?:RUE)?\b`), // R, named or positional: unlink(x, TRUE)
  /\brimraf(?:Sync)?\s*(?:\.\s*\w+\s*)?\(|\brequire\s*\(\s*['"]rimraf['"]\s*\)\s*(?:\.\s*\w+\s*)?\(/,
]
const SHELL_RM = [
  /(?:^|[^\w./-])(?:\/[\w.-]+)*\/?rm\s+(?:-\S+\s+)*(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)(?:\s|$)/,
  /['"](?:\/[\w.-]+)*\/?rm['"]\s*,\s*\[?\s*(?:['"]-[a-zA-Z]*['"]\s*,\s*)*['"](?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)['"]/,
]
// fs-extra's remove and emptyDir only in code that loads fs-extra (require, import, from): list.remove(x) is not one. Two tests, not one
// pattern with a gap, which backtracked quadratically on text repeating 'fs-extra' (review: 44 s at 200 KB).
const FSE_LOAD = /(?:require\s*\(\s*|import\s*\(\s*|from\s+)['"]fs-extra['"]/
const FSE_DELETE = /\b(?:remove|removeSync|emptyDir|emptyDirSync)\s*\(/
const deletes = (t) => TREE_DELETE.some((re) => re.test(t)) || (FSE_LOAD.test(t) && FSE_DELETE.test(t)) || SHELL_RM.some((re) => re.test(t))
// A string literal that is only printed: print('…'), print "…";, puts, say, echo, printf, console.log, with no
// interpolation ($ @ # backquote) in it and nothing else in the call. Taken out before the checks, so code that only
// mentions a delete is none: print('rm -rf is risky'), print('use rmtree to clean') (#867). Any other place a delete
// string sits counts, whatever runs it (open(F, "|rm -rf x"), proc_open, %x|…|, qx!…!: a list of runner spellings leaked
// one each round, PR #925 review), and a printed one counts too when the output goes to a pipe, a file or a substitution (| sh, > x.sh, $(…), <(…)).
const PRINTED = /(?<![\w.$])(?:print|puts|say|echo|printf|console\.(?:log|error|warn|info))(?:\s*\(\s*(['"])(?:(?!\1)[^\\$`@#]|\\.)*\1\s*\)|\s+(['"])(?:(?!\2)[^\\$`@#]|\\.)*\2\s*(?=;|$))/gm
const unprinted = (t) => t.replace(PRINTED, ' ')
// #1244: true when the interpreter surely runs a script file, so its stdin is that script's data: its first word is a file
// (PLAIN_SCRIPT) with no expansion in it and no name of stdin (/dev/stdin, /dev/fd/0, /proc/self/fd/0). Before it only options
// that take no value and leave stdin alone: node --no-…, python's -u and the like (never -i, which reads code from stdin
// after the script). Any other word first (-, -c, -r ./x.js, "$F", run) is unsure and stdin is read as code; R runs no
// file named on its line. A script may run its stdin as code itself, so it is no plain script when its name has no script
// extension (bin/rails, .venv/bin/ipython), it is an installed package's (tsx's cli.mjs), or a later word is - or names a
// shell (manage.py shell, rails.rb console). One call with a - is known to keep its stdin as text: node, then onscope's own
// worker.mjs by its full path, then exactly --report <worker> - (#1258).
const OWN_WORKER = /^~?\/(?:.*\/)?onscope\/bin\/worker\.mjs$/
const ownReport = (name, [x, flag, worker, dash, ...more]) =>
  name === 'node' && !!dash && !more.length && [x, flag, worker, dash].every(a => !a.dyn && !a.br && !a.glob) &&
  OWN_WORKER.test(x.t) && flag.t === '--report' && !worker.t.startsWith('-') && dash.t === '-'
const PLAIN_SCRIPT = /^(?!.*(?:^|\/)(?:node_modules|site-packages|dist-packages)\/).*\.(?:pyw?|[cm]?[jt]s|[jt]sx|rb|p[lm]|php|[Rr]|lua|scpt|applescript)$/
const RUNS_STDIN = /^(?:-|\w*shell\w*|console|runner|repl|eval|exec)$/i
const runsFile = (name, args) => {
  if (ownReport(name, args)) return true
  const quiet = /^node/.test(name) ? /^--no-[\w-]+$/ : /^(python|pypy)/.test(name) ? /^-[BEIOSqsu]+$/ : /^(?!)/
  const x = args.find(a => !quiet.test(a.t))
  return !!x && !/^[Rr]$/.test(name) && !x.t.startsWith('-') && !x.dyn && !x.br && PLAIN_SCRIPT.test(x.t) && !args.some(a => RUNS_STDIN.test(a.t))
}
// What a script makes of its stdin may be run after all, so its stdin is data only in the one plain shape known to be safe:
// the interpreter is the stage's first word (no VAR=…, env or sudo before it: PYTHONINSPECT, NODE_OPTIONS), at the top
// level of the line itself (no group, loop, substitution or sh -c string), every file the line writes from there on is
// plain text (LOGS), the stages it is piped into only show text (READERS) or are such a script too, and no later command
// is a shell, source, eval, inline code or a file of LOGS. Any $ or backquote in an unquoted here-document makes it code:
// the shell runs $(…), also as $, a backslash-newline and (…), and bash 5.3's ${ …; }, before the script reads it (#1201).
// So does an earlier command of the line that writes or names the script's file (cp /bin/sh x.mjs; node x.mjs <<…), unless
// it only shows text, stages it (git add) or is a run or a --check of that same script. Any other shape is read as code,
// as before #1244.
const LOGS = /^\/dev\/null$|\.(?:log|txt|jsonl?|md|csv|out|err)$/
// No sort (-o FILE), uniq (IN OUT), rg (--pre CMD), sed or awk: each can write a file or run a command.
const READERS = /^(?:cat|head|tail|grep|egrep|fgrep|jq|wc|cut|tr|nl|column|tee)$/
const BLOCK = /^(?:then|do|else|elif|if|while|until|for|select|case|function|coproc|done|fi|esac|\{|\}|exec|export|declare|typeset|alias)$/
const outputRuns = (all, i, command) => {
  const c = all[i]
  const first = n => progName(n.w[0]?.t ?? '')
  const top = all.filter(n => n.line === command)
  if (c.line !== command || c.depth || !INTERP.test(first(c)) || (c.here && !c.hereQuoted && /[$`]/.test(c.body))) return true
  if (top.some(n => n.inSub || BLOCK.test(first(n)))) return true
  const script = progName(c.w.slice(1).find(x => !x.t.startsWith('-'))?.t ?? '')
  const names = x => progName(x.t) === script
  const runsIt = a => {
    const at = a.findIndex(x => x.t !== '--check')
    return at >= 0 && names(a[at]) && a.filter(names).length === 1
  }
  const shows = n => READERS.test(first(n)) ? first(n) !== 'tee'
    : first(n) === 'git' ? n.w[1]?.t === 'add' : first(n) === first(c) && runsIt(n.w.slice(1))
  if (top.slice(0, top.indexOf(c)).some(n => [...n.out, ...(shows(n) ? [] : n.w)].some(names))) return true
  let stage = true
  for (const n of top.slice(top.indexOf(c))) {
    if (n.out.some(x => !LOGS.test(x.t))) return true
    if (n === c) continue
    stage &&= n.piped
    const { w, inner } = bare(n.w)
    const name = stage ? first(n) : progName(w[0]?.t ?? '')
    if (inner || w[0]?.dyn || SHELLS.test(name) || /^(?:source|\.|eval)$/.test(name) || LOGS.test(name)) return true
    if (INTERP.test(name) ? !runsFile(name, w.slice(1)) : stage && !READERS.test(name)) return true
    if (name === 'tee' && w.slice(1).some(x => !x.t.startsWith('-') && !LOGS.test(x.t))) return true
  }
  return false
}
// The same delete handed to Windows' own shells (#1366): cmd /c rmdir /s, powershell -c Remove-Item -Recurse. Those names
// are programs of Windows alone; pwsh runs elsewhere too, so it is read only where the system is known to be Windows.
const CMD_TREE = /\b(?:rd|rmdir|del|erase)(?:\.exe)?\b[^&|\n]*\/s\b/i
const PS_TREE = /\b(?:remove-item|ri|rm|rmdir|rd|del|erase)\b[^;|\n]*\s-r(?:[a-z]*)\b|\bDirectory\]::Delete\s*\([^)]*true/i
// Windows has no trash command; this line moves a folder to the Recycle Bin (run on windows-latest, #1366).
const WIN_TRASH = MAYBE_WIN ? `; on Windows, for a folder by its full path, \`powershell -NoProfile -Command "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('C:\\full\\path', 'OnlyErrorDialogs', 'SendToRecycleBin')"\`` : ''
const winShell = (name) => !MAYBE_WIN ? undefined : name === 'cmd' ? CMD_TREE : name === 'powershell' || (WIN && name === 'pwsh') ? PS_TREE : undefined
export function interpDelete(command) {
  for (const all of readings(command)) {
    const deny = treeDelete(all, command)
    if (deny) return deny
  }
  return undefined
}
// The texts command i of a reading hands its interpreter (or Windows shell) as code: its code words, its here-document or
// here-string, and the text piped into it (pipedIn), less the stdin of a script file. None for any other program.
function codeTexts(all, i, command) {
  const c = all[i]
  const w = bare(c.w).w
  const name = progName(w[0]?.t ?? '')
  const shell = winShell(name)
  if (!shell && !INTERP.test(name)) return []
  const texts = shell ? [w.slice(1).map(x => x.t).join(' ')] : codeWords(name, w.slice(1)).map(x => x.t)
  if (!shell && runsFile(name, w.slice(1)) && !outputRuns(all, i, command)) return texts
  if (c.here && c.body) texts.push(c.body)
  return [...texts, ...pipedIn(all, i)]
}
function treeDelete(all, command) {
  for (const [i, c] of all.entries()) {
    const texts = codeTexts(all, i, command)
    if (!texts.length) continue
    const name = progName(bare(c.w).w[0]?.t ?? '')
    const shell = winShell(name)
    // Each text alone, then all together: a runner and its string may sit in two -e words (osascript -e 'set c to "rm -rf x"'
    // -e 'do shell script c') or two echo arguments.
    if (shell && texts.length > 1) texts.push(texts.join(' ')) // echo rmdir /s x | cmd: one command, a word each
    const next = all[i + 1]
    const shown = c.out.length || c.inSub || (next?.piped && next.line === c.line) ? (t) => t : unprinted
    const hit = shell ? texts.find(t => shell.test(t)) : texts.find(t => deletes(shown(t))) ?? (deletes(shown(texts.join('\n'))) ? texts.join(' ') : undefined)
    if (hit) return { deny: `onscope: this command deletes a folder tree through ${name}'s inline code (${hit.trim().replace(/\s+/g, ' ').slice(0, 120)}), which no rm approval sees, so it did not run and nothing was deleted. Move what should go to the Trash instead: \`trash <path>\` (macOS 15 and later; older macOS \`mv <path> ~/.Trash/\`, Linux \`gio trash <path>\`${WIN_TRASH}) (#830). If the delete is only sample text for a probe, put the probe in a script file and run that file.` }
  }
  return undefined
}
