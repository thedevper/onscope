// The Bash line reader the safety-guard mod (mods/safety-guard.tsx) uses, as plain JavaScript so node and the tests load
// it too: the commands of a line with sh -c, eval and shell here-documents opened up (segments), a Bash write to an
// onscope switch file (switchDeny), and a folder tree deleted by an interpreter's inline code (interpDelete, #830).
// A plain rm is left to Claude Code itself: its own rm approval and onscope's Bash(rm *) deny rule, with `trash` for
// user files (#702; the rm-trash mod that rewrote rm into a move to the Trash is gone). Imports only shell-words.mjs,
// which imports nothing, so the mod environment loads it as it is.
import { INTERP, leadAssign, nameAssign, option, posWords, SHELLS, shellWords, WRAPPERS } from './shell-words.mjs'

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
    const { w, inner } = bare(c.w)
    if (inner && inner !== c.raw) out.push(...segments(inner, depth + 1)) // env -S 'python3 -c …'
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
const SWITCH_DENY = { deny: 'onscope: this command writes an onscope switch file (safety*.json, workers.json or setup-state.json in the onscope data folder), so it did not run and nothing was changed. A switch changes only through `safety.mjs set`, which asks the owner.' }
// The deny for a Bash write to a switch file, read inside sh -c, eval and shell here-documents too (security review: sh -c
// 'cp /dev/null …/onscope/safety.json' ran once those were no longer opened), or undefined.
export function switchDeny(command) {
  return /onscope/i.test(command) && segments(command).some(c => switchWrite(c, c.line)) ? SWITCH_DENY : undefined
}

// #830: a folder tree deleted by an interpreter's inline code, which neither Claude Code's rm approval nor a deny rule on
// rm sees: Python shutil.rmtree, Perl rmtree and remove_tree, Ruby FileUtils rm_r, rm_rf and remove_dir, Node fs rm,
// rmSync, rmdir or rmdirSync with recursive: true, and a recursive shell rm in a string or an argv list (os.system,
// subprocess, child_process, system, do shell script). Read in every word after an interpreter (python3 -c, node -e,
// perl -e, ruby -e, osascript -e, a script's own arguments too), the here-document or here-string it reads, and an
// echo or printf piped into it, also inside sh -c, eval and shell here-documents. Threat model: a careless delete
// written in the command itself. A script file that deletes, and code built at run time from pieces, are not read.
const TREE_DELETE = [
  /(?<![\w/-])(rmtree|remove_tree|rm_rf|rm_r|remove_dir)\s*[("'$\s]/, // a call, not a file name or path (tests/rmtree.test.mjs, docs/remove_dir)
  /\b(rm|rmSync|rmdir|rmdirSync)\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\brecursive\s*:\s*true/, // a path that is a call, two deep: path.join(…), require('os').tmpdir()
  /(?:^|[^\w./-])(?:\/[\w.-]+)*\/?rm\s+(?:-\S+\s+)*(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)(?:\s|$)/,
  /['"](?:\/[\w.-]+)*\/?rm['"]\s*,\s*\[?\s*(?:['"]-[a-zA-Z]*['"]\s*,\s*)*['"](?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)['"]/,
]
export function interpDelete(command) {
  const all = segments(command)
  for (const [i, c] of all.entries()) {
    const w = bare(c.w).w
    const name = base(w[0]?.t ?? '')
    if (!INTERP.test(name)) continue
    const texts = w.slice(1).map(x => x.t)
    if (c.here && c.body) texts.push(c.body)
    const up = all[i - 1]
    if (c.piped && up?.line === c.line && /^(echo|printf)$/.test(base(bare(up.w).w[0]?.t ?? ''))) texts.push(...bare(up.w).w.slice(1).map(x => x.t))
    const hit = texts.find(t => TREE_DELETE.some(re => re.test(t)))
    if (hit) return { deny: `onscope: this command deletes a folder tree through ${name}'s inline code (${hit.trim().replace(/\s+/g, ' ').slice(0, 120)}), which no rm approval sees, so it did not run and nothing was deleted. Move what should go with \`trash <path>\` instead (#830).` }
  }
  return undefined
}
