// The rm-trash mod's delete matcher (mods/rm-trash.tsx), as plain JavaScript so node and the property
// tests (tests/property-delete.test.mjs) load it too: what makes a Bash line a delete (form), the plain
// rm rewritten into a move to the Trash (trashCommand), and the build and cache folders rm may really
// remove (exempt). The mod's header says what is denied and why. Imports only shell-words.mjs and
// lib/quote.mjs, which import nothing, so the mod environment loads it as it is.
import { quote } from './lib/quote.mjs'
import { hereQuoted, INTERP, leadAssign, nameAssign, option, posWords, SHELLS, shellBody, shellWords, WRAPPERS } from './shell-words.mjs'

export { INTERP, SHELLS }

const DISPOSABLE = /^(node_modules|dist|build|out|target|coverage|\.next|\.nuxt|\.turbo|\.cache|cache|tmp|temp|__pycache__|\.pytest_cache)$/
const FLAGS = /^-[rRfivdI]+$|^--(recursive|force|verbose|dir)$/
// The flags that make a run of rm or find delete a tree, read where the program's name is not shown (#329).
// -r alone is grep -r or ls -R, so a tree delete needs r and f together, or find's -delete.
const RECURSIVE = /^-(?=[rRfivdI]*[rR])(?=[rRfivdI]*f)[rRfivdI]+$|^-delete$/
// rm's long tree flags in a shell-out argv, read as the letters they stand for ([T, "--recursive", "--force", x], #339),
// with getopt's unambiguous start of a name (--rec) read as the name.
const LONG = new Map([['--recursive', '-r'], ['--force', '-f'], ['--dir', '-d'], ['--interactive', '-i'], ['--verbose', '-v']])
const RM_LONG = [...LONG.keys(), '--one-file-system', '--no-preserve-root', '--preserve-root', '--help', '--version']
const longFlag = (x) => { const m = /^--[a-z-]+$/.test(x) ? RM_LONG.filter(n => n.startsWith(x)) : []; const n = m.length === 1 ? m[0] : x; return LONG.get(n) ?? n }
const SHELL_CHARS = /[;&|<>`$()\n\\]/
const QUIET = /\s+2>\s*\/dev\/null\s*$/
// The expansions a plain rm's path may hold and still be moved to the Trash, read when it runs (rewrite): $NAME, ${NAME},
// $1, and a $( ) or ` ` holding no quote, substitution, redirect, list or escape (rm "$(mktemp -d)", rm "$dir/file").
const EXPANSION = /\$\{[A-Za-z_]\w*\}|\$(?:[A-Za-z_]\w*|\d)|\$\([^()`$\\;&|<>\n"']*\)|`[^`()$\\;&|<>\n"']*`/g
// A word as the shell would read it again: its source text, so a substitution in it runs again where it was (env
// -S'-i' $(echo rm -rf x), #323); quoted when it holds no expansion, for a word with no source.
const again = x => x.src ?? (x.dyn || x.sub || x.glob || x.br ? x.t : quote(x.t))
// The builtins that run a string as code: exec, eval, compile and Function, bare or through builtins, __builtins__,
// globalThis or window. A method of anything else (re.compile(, /x/.exec() runs no code; a shell exec is SHELL_OUT's.
const RUNS_CODE = /(?<![\w.$])(?:(?:builtins|__builtins__|globalThis|window)\.)?(exec|eval|compile|Function)\s*\(/
const SHELL_OUT = /\b(system|exec\w*|spawn\w*|popen\w*|subprocess|child_process|Command|qx|shell_exec|passthru)\b/
// A regular expression's exec method: on a /…/ literal, or on a name that reads as one (RE, re, regex, PATH_RE,
// nameRe, urlPattern). It runs no process, so JavaScript's RE.exec(v) in a string a python3 here-document writes to a
// file is no shell-out (#322); any other .exec( (a child_process or os module under another name) still is.
const REGEX_EXEC = /(?:\/[dgimsuyv]*|(?<![\w$.])(?:[A-Z][A-Z\d_]*_)?(?:RE|re|regexp?|REGEXP?|pattern|PATTERN|rx|RX)|(?<![\w$.])[a-z]\w*(?:Re|Regexp?|Pattern))\.exec\s*\(/g
const FIND_RUN = /^-(exec|execdir|ok|okdir)$/
const SCRIPT_FILE = /\.(py|js|mjs|cjs|ts|mts|cts|rb|pl|php|sh)$/
// A call by a bare imported name or .rm( too (code review: fs.rm(…) and from os import remove; remove(…) passed), and
// FileUtils' and File::Path's other deletes, with or without a ( (#473: remove_dir(Dir.pwd) ran as written).
const DELETES_IN_CODE = /\.rm\s*\(|(?<![.\w$])(?:rm|remove|unlink|rmdir)\s*\(|os\.remove|Deno\.remove|\.unlink\(|\bunlink\s*[("'$]|rmtree|rmSync|unlinkSync|rm_r|rmdir|File\.(delete|unlink)|FileUtils\.rm|(?<![\w$])(?:remove_(?:dir|entry(?:_secure)?|tree|file)|rm_f|safe_unlink)(?![\w$])/
// Python and JavaScript comments and string literals, read in one pass from the left as the language reads them, so a
// quote inside a comment opens no string (security review 2026-11-19: `# '''` before a line of code and `# '''` after it
// cut the code out as a string). A comment ends at any line end the language knows (Python: \r too; JS: \u2028 and
// \u2029 too). Strings: triple-quoted, one-line quoted (a backslash may join lines), and backtick templates holding no ${…}.
const STRINGS = String.raw`"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\r\n]|\\[\s\S])*"|'(?:[^'\\\r\n]|\\[\s\S])*'|` + '`(?:[^`\\\\$]|\\\\[\\s\\S]|\\$(?!\\{))*`'
const TOKENS = {
  py: new RegExp(`(#[^\\r\\n]*)|${STRINGS}`, 'g'),
  js: new RegExp(`(//[^\\r\\n\\u2028\\u2029]*|/\\*[\\s\\S]*?\\*/)|${STRINGS}`, 'g'),
}
// JavaScript the one pass does not read as node does, so it is never inert: a / where a regular expression may start
// (its quotes are no string: const a=/'/), the script-only comments <!--, --> and #!, and a member looked up by any
// index but a number (code review: const k="rmSync"; fs[k]("dir") reached a delete no word in the code names), and a
// function picked by its .name. Python's d["key"] and p.name are data, so they stay out of NOT_INERT (#365, #368:
// here-documents that read json.load(f)["k"] or Path.name and replace text holding rmSync were denied).
const JS_UNREAD = /[\w$)\]]\s*\[(?!\s*\d+\s*\])|(?:^|[^\w$\]"\s])\s*\/|\b(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)\s*\/|\.\s*name\b|<!--|-->|^\s*#!/
// What, left in the code once its plain strings are cut, can run a string or reach a delete by a name built at run time:
// eval and its kin (RUNS_CODE, and a method .eval( or .compile(), a process or shell, a foreign call, a lookup by name
// (getattr, the builtins mapping, sys.modules, a frame's f_globals, the class tree, attrgetter, methodcaller, resolve_name,
// pydoc.locate, a dynamic import or require, a module's members listed; JS_UNREAD adds x["…"] and .name), and a backtick
// or f-string kept as code (review: Object.values(require("fs")).find((f) => f.name === "<delete>") reached a delete only a
// string named; review of #365: with Python's x["…"] cut, sys.modules["builtins"].eval("…rmtree…") did).
const NOT_INERT = /spawn|exec|system|popen|subprocess|child_process|shell|[Cc]ommand|Open3|proc_open|\bpty\b|plumbum|ctypes|cffi|\bfork|dlopen|binding|Worker|getattr|__import__|importlib|__dict__|__getattribute__|\b(?:globals|locals|vars|dir)\s*\(|inspect|getmembers|Reflect|\bObject\s*\.\s*(?:values|entries|keys|getOwnProperty\w*|fromEntries|assign|groupBy)\b|builtins|\bmodules\s*[[.]|_getframe|\bf_(?:globals|locals)\b|__self__|__subclasses__|__mro__|__bases?__|__class__|attrgetter|methodcaller|resolve_name|pydoc|\blocate\s*\(|\.\s*(?:eval|compile)\s*\(|\bfor\s*\([^)]*\bin\b|\bimport\s*\(|\brequire\s*\(\s*[^"'\s]|`/
// The code with each plain string cut to "", when what is left cannot run a string (NOT_INERT, RUNS_CODE); else
// undefined. A string with a prefix that formats (f"…") or a tagged template (tag`…`) is code, so it is never inert.
// expands: the text is an unquoted here-document's, whose $( ), ${ } and `…` the shell runs first; one is never inert.
// lang: py or js. A comment is cut to a blank.
const inertCode = (s, expands, lang) => {
  if (expands && /\$[({]|`/.test(s)) return undefined
  let kept = false
  const bare = s.replace(TOKENS[lang], (m, comment, at) => {
    if (comment !== undefined) return ' '
    if (/[fF][rRbB]?$|[rRbB][fF]$/.test(s.slice(Math.max(0, at - 2), at)) || (m[0] === '`' && /[\w$)\]]\s*$/.test(s.slice(0, at)))) kept = true
    return '""'
  })
  return kept || RUNS_CODE.test(bare) || NOT_INERT.test(bare) || (lang === 'js' && JS_UNREAD.test(bare)) ? undefined : bare
}
const KEYWORDS = /^(then|do|else|elif|if|while|until|!|\{|\})$/

const unquote = (s) => s.replace(/^(["'])(.*)\1$/, '$2')
export const base = (s) => s.slice(s.lastIndexOf('/') + 1)
export const WAY_OUT = 'Use a plain `rm <paths>` (on its own, or joined with && or ;), or the owner can say "turn rm-trash off".'
const denied = (why) => ({ deny: `onscope rm-trash: this delete cannot be moved to the Trash (${why}), so it did not run and nothing was deleted. ${WAY_OUT}` })
// A program name put together at run time cannot be read, delete or not (owner decision 2026-11-10), so it has its
// own reason and way out.
const COMPOSED = 'a program name built at run time'
const FIND_DELETE = 'find runs a delete for each file'
const FIND_DELETES = /^(rm|unlink|shred|srm|mv)$/
// The shells whose -c body a find action may run once read; csh, tcsh and fish run a -c word that starts with -.
const READ_SHELLS = /^(sh|bash|dash|zsh)$/
const BODY_RUNS = /^(eval|alias|hash|enable|trap|exec)$/
// A bare $NAME program in a line that names a delete: in an interpreter's string it counts only as COMPOSED does (#350).
const BUILT_DOLLAR = 'a command name built from $ in a line that deletes'
// Reasons the owner removed (2026-11-19, dotclaude #40, #41: about 300-430 refusals on a user Mac, nearly all safe, none
// a real catch): a program name built at run time, interpreter code (a here-document or one-liner) that deletes, and an
// rm whose paths are built from $ or `…`. Such a command runs as written; nothing is moved to the Trash.
const RUNS_AS_WRITTEN = (found) => found === COMPOSED || found === BUILT_DOLLAR || /^a (?!shell )\S+ (here-document|one-liner) that deletes$/.test(found)
// What still stops a delete that would run as written: a word that is /, ~, $HOME or the repo root ($PWD, $(pwd),
// git rev-parse --show-toplevel, the session's top folder) itself, or everything in it, a ${X:-…} whose default is one
// of them, or a name the same line sets to one; a built program given -r on such a word (master review of #393); and
// the tripwire below for any line it cannot read exactly (review of 8bc5f4a).
const CATASTROPHIC_WHY = 'it names /, ~, $HOME or the repo root'
// A plain rm's glob over the top-level entries of / or the home folder is refused, never moved (#586): moved, it is out of
// sight of Claude Code's own dangerous-rm check, which asks before rm -rf / or ~.
const TOP_GLOB_WHY = 'its glob covers the top-level entries of / or the home folder; name the entries one by one'
// Quotes and backslashes are cut first (\/ is /); a tail of /, /. or /.. stays as far up (review: $HOME/.. and \/ ran).
// A glob or brace word counts by its fixed part before the first *, ?, [ or { (security review: /?*, ~/?*, /[!.]* and
// /{a,b} ran), and ~name is another user's home.
const ROOTISH = /^(\/\.{0,2}|~[\w.-]*|\$HOME|\$\{HOME(?:[:%#+?=-][^}]*)?\}|\$\{\w+:?[-=](\/|~|\$HOME)\})(\/+\.{0,2})*$/
// The repo root by the names a line gives it, the session's own top folder `top` among them (master review: rm -rf
// "$PWD"/* and rm -rf "$(git rev-parse --show-toplevel)"/* deleted the repo's contents for good).
const TOPISH = /^(\$PWD|\$\{PWD\}|\$\(\s*pwd(\s+-[LP])?\s*\)|`\s*pwd(\s+-[LP])?\s*`|\$\(\s*git\s+rev-parse\s+--show-toplevel\s*\)|`\s*git\s+rev-parse\s+--show-toplevel\s*`)(\/+\.{0,2})*$/
const rootLike = (s, top) => ROOTISH.test(s) || TOPISH.test(s) || (!!top && s.replace(/(\/+\.?)+$/, '') === top)
// Names the line sets to one of those (X=/; rm -rf $X*, master review; D=$(pwd); $X -rf $D, review of 8bc5f4a), read in
// place of $X or ${X}.
const rootVars = (text, top) => {
  const vars = {}
  for (const m of text.matchAll(/(?:^|[\s;&|({])([A-Za-z_]\w*)=("[^"]*"|'[^']*'|(?:\$\([^)]*\)|`[^`]*`|[^\s;&|)])*)/g)) {
    const v = m[2].replace(/["'\\]/g, '')
    if (rootLike(v, top)) vars[m[1]] = v
  }
  return vars
}
// The folder a command runs in, everything in it, or its parent: counted only after a cd on the line to /, ~ or the root
// (master review: cd ~ && $X -rf * ran; review of 8bc5f4a: alone it refused $GREP -r foo . and $X -R .).
const CWDISH = /^(\.{1,2}(\/+\.{0,2})*(\/+\*)?|\*|\.\*)$/
// Where a word's first glob or brace list starts; a ${…} or $( ) is no glob or brace list, whatever it holds (${HOME:?}).
const globAt = s => s.replace(/\$\{[^}]*\}|\$\([^)]*\)/g, m => '_'.repeat(m.length)).search(/[*?[{]/)
const rootish = (w, vars = {}, top) => {
  const s = w.src.replace(/["'\\]/g, '').replace(/\$(?:\{(\w+)\}|(\w+))/g, (m, a, b) => vars[a ?? b] ?? m)
  const g = globAt(s)
  return rootLike(s, top) || ((w.glob || w.br) && g > 0 && rootLike(s.slice(0, g), top))
}
// The words of a segment's top command as bare() reads them, less keywords, assignments and wrappers: inside a loop, if
// or group, or after time, nice or env, the program is the word after them (#359: while read S; do $S -rf /; done and
// nice $S -rf / ran).
// `function f { … }` keeps the name and the brace on the body's first command, so both go too.
const topWords = (seg, whole) => {
  const w = shellWords(seg).find(c => c.depth === 0)?.w ?? []
  return bare(w[0]?.t === 'function' ? w.slice(2) : w, whole).w
}
// `whole` is the line, for the names it sets; `top` the session's repo top folder.
const catastrophic = (seg, whole = seg, top) => {
  const vars = rootVars(whole, top)
  // Every word after the first, a wrapper's own values among them (env -C ~ python3 -c '…rmtree…' .).
  return (shellWords(seg).find(c => c.depth === 0)?.w ?? []).slice(1).some(w => rootish(w, vars, top))
}
// A cd before this command on the line to /, ~, $HOME, the root or back (cd alone, cd -, cd $OLDPWD): after it the
// command's ., * and other globs are that folder (master review: cd ~ && $X -rf * and {.,}*, ?*, .??* ran).
const CD_HARD = /(?:^|[;&|(\n]\s*|\s)cd(?:\s+--)?(?:\s+("[^"]*"|'[^']*'|[^\s;&|)]+))?\s*(?=$|[;&|)\n])/g
const hardCd = (before, top) => [...before.matchAll(CD_HARD)].some(m => {
  const t = (m[1] ?? '').replace(/["']/g, '')
  return !t || t === '-' || /^\$\{?OLDPWD\}?$/.test(t) || rootLike(t, top)
})
// A glob of the folder a command runs in that names no file or folder in it: *, ?*, .[!.]*, .??*, {.,}*, ../* (not *.log).
const cwdGlob = x => (x.glob || x.br) && /^[.*?]*$/.test(x.src.replace(/["']/g, '').replace(/^(?:\.{1,2}\/+)*/, '').replace(/\[[^\]]*\]|\{[^}]*\}/g, ''))
// A program built at run time that runs anything recursive on such a target ($X -rf /, $R -rf "$HOME"); on ., * or
// another glob after a cd to one (master review); or on the folder it runs in or its parent alone, which in a session
// started there is the repo root ($X -rf *, $(which rm) -rf ., $X -rf ../*: review of 6350d2f). Beside a named operand
// it runs ($GREP -r foo ., $RSYNC -r ./ host:/, review of 8bc5f4a), and so does a lone . with no -f or glob ($X -R .).
const builtWipe = (seg, whole, top, before = '') => {
  const w = topWords(seg, whole)
  if (!(w[0]?.dyn || w[0]?.sub) || !w.slice(1).some(x => /^-[a-zA-Z]*[rR]/.test(x.src) || x.src === '--recursive')) return false
  if (catastrophic(seg, whole, top)) return true
  const ops = w.slice(1).filter(x => !/^-/.test(x.src))
  const cwd = x => cwdGlob(x) || CWDISH.test(x.src.replace(/["']/g, ''))
  if (hardCd(before, top) && ops.some(x => x.glob || x.br || cwd(x))) return true
  return ops.length > 0 && ops.every(cwd) &&
    (w.slice(1).some(x => /^-[a-zA-Z]*f/.test(x.src) || x.src === '--force') || ops.some(x => x.glob || x.br || /^\.\./.test(x.src.replace(/["']/g, ''))))
}
// The tripwire for a line the guard cannot read exactly (a program built at run time, a shell fed by a pipe, a file,
// <(…) or $(…), interpreter code that deletes, an rm of paths built from $): it is refused when its raw text holds both a
// delete word and a hard-target word, and runs as written otherwise. Coarse on purpose (master review of 8bc5f4a: about
// 25 more shapes ran, shell, $ and interpreter spellings alike): a harmless line holding both words is refused too.
const DELETE_WORD = /(?<![\w-])(?:rm|rmdir|srm|shred|truncate|unlink\w*|rmtree|rmSync|rmdirSync|rm_rf|rm_r|rm_f|safe_unlink|remove_(?:dir|entry(?:_secure)?|tree|file))(?![\w-])|\bremove\w*\s*\(|\bdelete\w*\s*\(|(?<![\w-])-delete\b|\bclean\s+-\w*f/
const EDGE = String.raw`(?<=^|[\s'"\`(=,\[{])`
const END = String.raw`(?=$|[\s'"\`);,\]}&|])`
// Not followed by a named folder below it: "$PWD"/build/*, $(pwd)/dist and $HOME/proj name a folder under the root or
// home, not it (a tail of .., a glob or nothing still counts).
const UNDER = String.raw`(?!\s*[)\`]?\}?["']?\/+(?:\.?[\w-]|\.\.[\w-]))`
const HARD_WORD = new RegExp([
  // ~ after a space and = is bash's [[ a =~ b ]], not the home folder.
  `${EDGE}\\/(?:\\*|\\.{1,2})?\\/?${END}`, `${EDGE}(?<!\\s=)~\\/?\\*?${END}`, String.raw`\$\{(?:HOME|OLDPWD|PWD)[^\w}][^}]*\}`,
  String.raw`\$\{?(?:HOME|OLDPWD|PWD)\b\}?` + UNDER, String.raw`\b(?:pwd|getwd|rev-parse\s+--show-toplevel)\b` + UNDER,
  // ruby's FileUtils names the working folder getwd too, and perl's Cwd cwd: a bare cwd counts only on a line that loads Cwd,
  // since elsewhere it is a variable or a spawn option's key ({ cwd }, cwd = "build"), and cwd => is a hash key.
  String.raw`(?<=(?:\b|-M)Cwd\b[\s\S]*)(?<![\w-])cwd\b(?!\s*=>)`,
  String.raw`\b(?:dirname|realpath|homedir|expanduser)\b`, String.raw`\bPath\s*\.\s*home\b`,
  String.raw`\b(?:environ|ENV|env)\s*(?:\.\s*(?:get|fetch)\s*\(|\[|\{|\.)\s*["']?(?:HOME|PWD|OLDPWD)\b`, String.raw`\bgetenv\s*\(\s*["'](?:HOME|PWD|OLDPWD)\b`,
  // The cwd and home by other names, and . or .. as what a delete call or find works on (master review of 6350d2f).
  String.raw`\b(?:getcwd|fastcwd|fastgetcwd|fast_abs_path|fast_realpath|__dirname|abspath|abs_path|curdir)\b`, String.raw`\b(?:process|Path)\s*\.\s*cwd\b`, String.raw`\bDir\s*\.\s*(?:home|pwd)\b`,
  String.raw`\bgetent\s+passwd\b`, String.raw`\beval\s+echo\s+~`, String.raw`\bid\s+-un\b`, String.raw`\bfind\s+\.{1,2}\/?\s+(?:-delete\b|-exec(?:dir)?\s+\S*rm\b)|\bfind\s+\.{1,2}\/?\s*\|\s*xargs\b[^|;&]*\brm\b`,
  // . or .. given to a delete call or made absolute, with or without a ( (ruby's rm_rf ".", perl's rmtree "."; #473).
  String.raw`(?:rm\w*|unlink\w*|remove\w*|delete\w*|expand_path|absolute_path|rel2abs)\s*\(?\s*["']\.{1,2}\/?["']`,
].join('|'))
const SWITCH_STEM = /\b(?:safety|workers|setup-state|settings)\b/
const tripwire = (text, top) => DELETE_WORD.test(text) && (HARD_WORD.test(text) || (SWITCH_STEM.test(text) && /\.json\b/.test(text)) ||
  (!!top && new RegExp(`${EDGE}${top.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/?\\*?${END}`).test(text)))
// #469: the bare word pwd (or getwd, cwd, git rev-parse --show-toplevel; #473) is the repo root only where its output is used: in $( ),
// `…`, a pipe or a redirect, or as a call in interpreter code (ruby's FileUtils#pwd, perl's Shell). In prose it is a
// word, so the tripwire of a line it cannot read exactly skips it in two places only:
// - a quoted argument holding a blank that is the value of a long option (--note "…"; not node's --eval or --print),
//   with no code flag (-e, -c, -p, -x, a cluster holding one, or --) before it, on a line that is one simple command:
//   no ; & | ( ) < > ` \ newline or $ outside it but in the program's own word (eval joins "$"$LP 'env pwd' $RP into
//   $( env pwd ) when LP holds a "(");
// - the text of a quoted here-document fed to a literal cat or tee, on a line with no ( ) ` \ or | outside such texts,
//   whose file no other command of the line runs: one naming it does so only as < input to a literal program given a
//   script of its own and no code flag (bash check.sh < f.md).
// Inert text holds none of $ ` \ ( ) | ; & < > % { } [ ] and no qx or readpipe, and the word counts only between blanks
// with a plain word or the text's edge on each side, so Dir.pwd, Dir::pwd, %x{pwd} or system "pwd" still count. Only
// that word is let off: /, ~ and the rest still count (eval joins its arguments: $M find 'x / -delete'). A program
// built from $ that runs its own arguments as code (a script that evals them) can still pass prose through: the
// tripwire is a net for words an agent writes by mistake, not a proof.
const INERT = /^(?![^]*\b(?:qx|readpipe)\b)[^$`\\()|;&<>%{}[\]]*$/
// The working folder's names a line may hold as a word of prose (HARD_WORD counts each of them).
const TOP_WORDS = String.raw`pwd|getwd|getcwd|cwd|abs_path|curdir|rev-parse\s+--show-toplevel`
const NAMES_TOP = new RegExp(String.raw`\b(?:${TOP_WORDS})\b`)
const BARE_TOP = new RegExp(String.raw`(?<=^\s*|[\w-]\s+)(?:${TOP_WORDS})(?=\s*$|\s+[\w-])`, 'g')
const PROSE_OPT = /^--(?!(?:eval|print|exec|execute|command|code|expression|script|require|import|run)(?![\w-]))[a-z][\w-]*$/
const CODE_FLAG = /^-[A-Za-z]*[eEcpx]|^--$/
// Each f keeps the length, so the spans' offsets hold in any order.
const blank = (text, spans, f) => spans.reduce((t, [a, b]) => t.slice(0, a) + f(t.slice(a, b)) + t.slice(b), text)
// Whether every other command of the line leaves the files a here-document to cat or tee writes as data. A glob, a
// brace, a $ or a quote could name a file unseen ($R f*.rb, $R ${F}b, load "f.r" "b") and a short option could load
// it by its stem ($R -rf loads f.rb, node f runs f.js), so each other command's words after its program are plain and
// no short option, and one naming a file's stem does so only as < input to a literal program given a script of its own.
const PLAIN = /^[\w./~@%+=:,-]+$/
const dataOnly = (c, cs) => {
  const files = [...c.raw.matchAll(/>>?\s*([^\s<>|&;]+)/g)].map((m) => m[1])
  if (c.w[0].src === 'tee') files.push(...c.w.slice(1).filter((x) => !/^-/.test(x.src)).map((x) => x.src))
  const stems = files.map((f) => new RegExp(`(?<![\\w-])${escape(base(unquote(f)).replace(/\..*$/, ''))}(?![\\w-])`))
  return cs.every((d) => {
    if (d === c || !d.w[0]) return d === c
    const args = d.w.slice(1)
    const rest = d.raw.slice(d.raw.indexOf(d.w[0].src) + d.w[0].src.length)
    if (/[*?[\]{}$'"]/.test(rest) || !args.every((x) => PLAIN.test(x.src) && !/^-[^-]/.test(x.src))) return false
    return stems.every((s) => !s.test(d.raw) || (!d.w[0].dyn && !args.some((x) => s.test(x.src)) &&
      args.some((x) => !/^-/.test(x.src)) && new RegExp(`<\\s*\\S*${s.source}`).test(d.raw)))
  })
}
const prosePwd = (text) => {
  if (!NAMES_TOP.test(text)) return text
  const cs = shellWords(text)
  const words = []
  const docs = []
  const heads = []
  for (const c of cs) {
    if (c.here && hereQuoted(c.raw) && INERT.test(c.body) && c.w[0] && !c.w[0].dyn && /^(?:cat|tee)$/.test(c.w[0].src) && dataOnly(c, cs)) {
      const at = text.indexOf(c.body, c.end)
      if (at >= 0) docs.push([at, at + c.body.length])
    }
    let from = c.start
    let code = false
    for (const [i, x] of c.w.entries()) {
      const at = text.indexOf(x.src, from)
      if (at < 0) break
      from = at + x.src.length
      if (i === 0) heads.push([at, from])
      const inner = unquote(x.src) // one line only: its . stops at a newline
      if (!code && i > 1 && PROSE_OPT.test(c.w[i - 1].src) && inner !== x.src && / /.test(inner) && INERT.test(inner)) {
        words.push([at + 1, from - 1]) // the text inside the quotes
      }
      code ||= CODE_FLAG.test(x.src)
    }
  }
  const spaces = (s) => ' '.repeat(s.length)
  const off = docs.length ? (/[()`\\|]/.test(blank(text, docs, spaces)) ? [] : docs)
    : /[;&|()<>`\\\n$]/.test(blank(text, [...words, ...heads], spaces)) ? [] : words
  return blank(text, off, (s) => s.replace(BARE_TOP, (w) => '_'.repeat(w.length)))
}
// Whether a line names a delete at all: the mod probes such a line again with the repo's top folder.
export const holdsDeleteWord = text => DELETE_WORD.test(text)
const TRIPWIRE_WHY = 'a line it cannot read exactly names a delete and /, ~, $HOME, the repo root or a switch file'
// A command the guard cannot read exactly: a program built at run time (after any wrapper), or a shell given no plain
// -c string, so it reads a pipe, a file, <(…) or a here-document.
const unreadable = (c, whole) => {
  const w = bare(c.w, whole).w
  // A line of assignments alone (S=$TMPDIR/x) runs no program.
  if (!w.length) return false
  if ([c.w[0], w[0]].some(x => x?.dyn || x?.sub)) return true
  if (SOURCES.test(base(w[0]?.t ?? ''))) return true
  if (!SHELLS.test(base(w[0]?.t ?? ''))) return false
  const k = w.findIndex(x => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(x.t))
  return k < 0 || !w[k + 1] || w[k + 1].dyn || w[k + 1].sub
}
// An rm whose every path word is built from $ or `…`: not a quoted '$', a redirect target or a here-string (security
// review: each ran a literal delete as written), and no plain path beside it, which would be deleted for good with it
// (code review: rm -rf src $X | cat). The rm closest to the top is read, so (rm $X) counts as rm $X does.
const builtRm = (seg) => {
  const ps = shellWords(seg).filter(c => c.w[0]?.src === 'rm').sort((a, b) => a.depth - b.depth)[0]?.w.slice(1).filter(w => !/^-/.test(w.src)) ?? []
  return ps.length > 0 && ps.every(w => w.dyn || w.sub)
}
// A word that names /, ~, $HOME or the repo root in any command of a shell string or body, nested ones too.
const anyRootish = (text) => {
  const vars = rootVars(text)
  return shellWords(text).some(c => c.w.slice(1).some(w => rootish(w, vars)))
}

// The simple commands of a shell line (scripts/shell-words.mjs, shared with the secret scan), less the patterns of
// a case. shell-words reads each pattern after a |, a ;; or an opening ( as its own command, so a glob pattern read
// as a program name built at run time (2026-11-15, the guard replay: read-only `for … do case $x in *a*|*b*)` loops
// denied). A pattern never runs. It is dropped only where the shell parses one: one word followed by ) or | on its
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
// bash evaluates through names: k='a[$(rm -rf x)]'; N[k]=1 and N[$k]=1 run the rm (security review), so they stay
// denied. `whole` is the line; without it only a number subscript counts.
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

// The replace string of an xargs in front of a command (-I{}, -I %, -J, -i, --replace), which xargs swaps for each
// input line, so as the program word it is a name built at run time like a $ word (echo rm | xargs -I{} {} -rf x).
function replaced(words) {
  const k = words.findIndex(x => base(x.t) === 'xargs')
  if (k < 0) return
  for (let j = k + 1; j < words.length && words[j].t.startsWith('-'); j++) {
    const t = words[j].t
    const r = /^--replace(?:=(.+))?$/.exec(t)
    if (r) return r[1] || '{}'
    // Read as getopt does, so a bundle counts too (-tI{}, -0i).
    const o = option(t, WRAPPERS.xargs)
    if (o?.name === 'I' || o?.name === 'J') return o.value ?? words[j + 1]?.t
    if (o?.name === 'i') return o.value || '{}'
    if (o && o.value === undefined) j++ // a flag's value (-n 1, -P 2)
  }
}
// Every string of the line that becomes part of a program name when it runs: an xargs replace string, find -exec's
// {}, and parallel's {…} (parallel {} -rf x, and xargs -I{} sh -c '{} -rf x', where the {} is inside a string).
// Worked out once per line, as namesDelete is.
let replLine, replAnswer
const replacers = whole => {
  if (whole === replLine) return replAnswer
  const r = new Set()
  // A string a shell may run is read too (sh -c "echo rm | xargs -I{} sh -c '{} -rf b'"), as deep as it goes.
  const read = (line, depth) => {
    for (const d of commands(line)) {
      const x = replaced(d.w)
      if (x) r.add(x)
      if (d.w.some(y => base(y.t) === 'parallel')) r.add('{')
      if (d.w.some(y => base(y.t) === 'find') && d.w.some(y => FIND_RUN.test(y.t))) r.add('{}')
      if (depth < 4) for (const y of d.w) if (/\s/.test(y.t) && /xargs|parallel|find/.test(y.t)) read(y.t, depth + 1)
    }
  }
  read(whole, 0)
  replLine = whole
  replAnswer = [...r]
  return replAnswer
}
// A program word put together at run time: a $( ) or ` ` part, a $ part other than a bare $NAME or ${NAME} (${X}m,
// ${X:-y}, "$A$B", $@) unless the word is a path whose last segment is literal ($DIR/bin/tool, ${ROOT}/x.mjs), a glob
// or brace expansion (r?, r{m,}), parallel's ::: (its arguments are the commands), or a replace string of the line.
// The word's text has its quotes and backslashes removed, so "$X"m, $X""m and $X\m all read as $Xm: a bare $NAME
// is a built name when the command's source glues a shorter $ name, a quote or backslash, and the rest of NAME.
// A $( ) part's text is not in the word either, so a $( ) path counts as literal-ended only when the source shows
// the last segment right after the closing ) or ` ("$(git rev-parse --show-toplevel)/bin/tool").
const BARE_NAME = /^\$(?:([A-Za-z_]\w*)|\{[A-Za-z_]\w*\})$/
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// A word that env or sudo splits at a $NAME after its = (env A=$X …, env PATH=$HOME/bin:$PATH …): the program is what
// $X splits into, or, when it holds no blank, the words after it. With a substitution after the = it is built.
const splitName = p => !!p?.split && !p.sub
function composed(p, whole, raw) {
  if (!p) return false
  const t = p.t
  const bareName = BARE_NAME.exec(t)
  const n = bareName?.[1]
  if (n && [...raw.matchAll(/\$(\w+)(?:["'\\])+(\w)/g)].some(m => m[1] !== n && n.startsWith(m[1] + m[2]))) return true
  if (p.split && p.sub) return true
  // A split $NAME word (splitName) is no more built than a bare $NAME.
  if (p.dyn && !bareName && !splitName(p)) {
    const flat = t.replace(/\$\(\([^)]*\)\)|\$\{[^}]*\}/g, '$')
    const flatLast = base(flat)
    if (!flat.includes('/') || !flatLast || flatLast.includes('$')) return true
    if (p.sub && !new RegExp(`[)\`]"?(/[^\\s$\`()'"]*)?/${escape(flatLast)}["']?(?=[\\s;&|)<>]|$)`).test(raw)) return true
  }
  const last = base(t)
  if (p.glob && !/^\[\[?$/.test(t) && /[*?[]/.test(last)) return true
  if (p.br && /\{[^}]*(,|\.\.)[^}]*\}/.test(t)) return true
  if (/^::::?\+?$/.test(t)) return true
  return replacers(whole).some(r => t.includes(r))
}

// The text of a here-document as the command reads it: unless its delimiter is quoted (<<'EOF', <<"EOF", <<\EOF),
// the shell undoes \$, \` and \\ in it first, so "\$X" reaches the command as $X. A here-string (<<<) is already
// read like any word.
const hereBody = c => {
  if (!c.here) return c.body
  return hereQuoted(c.raw) ? c.body : c.body.replace(/\\([$`\\])/g, '$1')
}
// The $( ) and `…` of an unquoted here-document, which the shell runs before any command reads the text: a $( from its
// $( to the end of the text unless subText can cut it, read as shell, since a regex cannot find where a substitution ends (security review:
// a case arm's ), an escaped \), nested backticks and a COMPOSED first command each hid an rm after it). A `…` ends at
// the next unescaped backtick (its \` are nested ones); an escaped \$( or \` is text (code review: a closing backtick
// read as an opening one, and \$(, each denied read-only code). A quoted delimiter's text runs nothing.
// A $( ) whose text up to its closing ) holds no quote, backslash, backtick or case (none can hide where it ends) is cut
// there, so the text after it stays text (code review: Built $(date) above an rm line in a commit message was refused).
const subText = (b, i) => {
  for (let j = i, depth = 1; j < b.length && !/['"\\`]/.test(b[j]); j++) {
    if (b[j] === '(') depth++
    else if (b[j] === ')' && --depth === 0) return /\bcase\b/.test(b.slice(i, j)) ? b.slice(i) : b.slice(i, j)
  }
  return b.slice(i)
}
const hereSubs = c => {
  // A here-string's word is split like any word, its substitutions already commands of their own; its body has lost its quotes.
  if (!c.here || c.raw.includes('<<<') || hereQuoted(c.raw)) return []
  const b = c.body
  const subs = []
  for (let i = 0; i < b.length; i++) {
    if (b[i] === '\\') i++
    else if (b.startsWith('$(', i)) subs.push(subText(b, i + 2))
    else if (b[i] === '`') {
      let j = i + 1
      while (j < b.length && b[j] !== '`') j += b[j] === '\\' ? 2 : 1
      subs.push(b.slice(i + 1, j).replace(/\\([`\\$])/g, '$1'))
      i = j
    }
  }
  return subs
}
const HERE_SUB = 'a substitution in a here-document that deletes'
// source and . run a script in this shell, read like a shell fed one (#394: source <(echo 'rm -rf ~') ran).
const SOURCES = /^(source|\.)$/

// The words a bare $NAME program runs, when the line sets NAME once, first thing, to a plain literal that always takes
// effect (S="node x.mjs"; $S --note "rm -rf"), and nothing else on it could change NAME or how it splits: no other
// mention of the name, no IFS, source, . or eval. Only a top-level command of the line itself is read (#341).
const literalProgram = (c, x, whole) => {
  const m = /^"?\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))"?$/.exec(x?.src ?? '')
  const n = m?.[1] ?? m?.[2]
  if (!n || c.depth || !new RegExp(`^\\s*${n}=`).test(whole) || /\bIFS\b|(^|[\s;&|(])(\.|source|eval)\s/.test(whole)) return
  const ds = commands(whole)
  const a = ds[0]
  if (!ds.some(d => d.start === c.start && d.raw === c.raw) || a.start >= c.start) return
  if (a.w.length !== 1 || !a.w[0].assign || a.w[0].dyn || !a.w[0].t.startsWith(`${n}=`) || a.piped || a.out.length || a.here) return
  const value = a.w[0].t.slice(n.length + 1)
  if (!/^[\w ./~:@%+,=-]+$/.test(value) || !/^\s*(;|&&(?!\s*$)|\n)/.test(whole.slice(a.end))) return
  const uses = [...whole.matchAll(new RegExp(`\\b${n}\\b`, 'g'))].filter(u => !/\$\{?$/.test(whole.slice(0, u.index)))
  if (uses.length !== 1 || uses[0].index !== a.start) return
  // Every other command, at any depth, is itself an unpiped $NAME call: a read, printf -v or declare anywhere on the
  // line ({ … }, while, a pipe) could bind the name under a spelling no regex sees (NA''ME, $'\x4e…') (#341 review).
  const call = new RegExp(`^"?\\$(?:\\{${n}\\}|${n}(?!\\w))"?$`)
  if (!ds.slice(1).every(d => !d.piped && call.test(d.w[0]?.src ?? ''))) return
  return (m[0].startsWith('"') ? [value] : value.split(' ').filter(Boolean)).map(t => ({ t, src: t, dyn: false }))
}

// A list or tuple joined to the next with + or .concat( ([T] + […], (T,) + (…)), and a name or slice joined so (#346).
const JOIN = /[\])]\s*(?:\+|\.concat\()\s*[[(]/g
const NAME_JOIN = /(?<![\w.$\])"'`])([A-Za-z_$][\w.$]*(?:\[[^\]]*\])?)\s*(?:\+|\.concat\()\s*[[(]/g

// The text an echo or printf of plain words prints, else null (unreadable).
const echoText = (d) => d && d.w.length && /^(echo|printf)$/.test(d.w[0].t) && !d.w.some(x => x.dyn)
  ? d.w.slice(1).filter(x => !/^-[neE]+$/.test(x.t)).map(x => x.t).join(' ')
  : null
// What a shell started without a -c string reads as its script (master review: $SHELL /dev/stdin <<<'rm -rf ~',
// $SHELL <(echo …), $SHELL < <(echo …) and echo … | $SHELL ran): with no script word, or -, /dev/stdin or /dev/fd/0,
// its here-document or here-string, a < <(…), or the command piped in; a <(…) given as the script. A <(…) or pipe is
// read when it only echoes plain words, else null. A script file, or a shell fed nothing, is undefined.
const fedScript = (c, w, whole) => {
  const f = w.slice(1).find(x => x.dyn || !/^[-+]/.test(x.t))
  if (f && !/^(-|\/dev\/stdin|\/dev\/fd\/0)$/.test(f.t)) return f.src.startsWith('<(') ? echoText(commands(f.src.slice(2, -1))[0]) : undefined
  if (c.here) return hereBody(c)
  const r = c.out.find(x => x.src.startsWith('<('))
  if (r) return echoText(commands(r.src.slice(2, -1))[0])
  if (/<\s*<\(/.test(c.raw ?? '')) {
    const sub = commands(whole).find(d => d.depth === c.depth + 1 && d.start > c.start && d.end <= c.end &&
      /<\s*<\(\s*$/.test(whole.slice(c.start, d.start)))
    return sub ? echoText(sub) : null
  }
  return c.piped ? echoText(pipedFrom(c, whole)) : undefined
}
// The command whose output is piped into c (a | b), else undefined.
const pipedFrom = (c, whole) => {
  if (!c.piped) return
  const up = commands(whole).filter(d => d.depth === c.depth && d.end <= c.start).at(-1)
  return up && /^\s*\|(?!\|)\s*$/.test(whole.slice(up.end, c.start)) ? up : undefined
}
// The words an xargs in front of c is fed from an echo or printf piped into it, as source text to put after c's own
// words, so a built -r program on a hard target is read as if typed (#394: echo / | xargs $X -rf ran). Any other feed
// (cat list | xargs $X -rf) cannot be read and adds nothing. printf's format is no operand unless it has no %, when it
// prints itself (code review: printf '/\n' | xargs $X -rf ran), its \n and \t splitting words.
const xargsFeed = (c, whole) => {
  if (!c.w.some(x => base(x.t) === 'xargs')) return ''
  const up = pipedFrom(c, whole)
  const name = up?.w[0]?.t
  if (name !== 'echo' && name !== 'printf') return ''
  const args = up.w.slice(1).filter(x => !/^-[neE]+$/.test(x.t))
  if (name === 'echo') return args.map(x => ' ' + x.src).join('')
  const [fmt, ...rest] = args
  const own = fmt && !fmt.t.includes('%') ? fmt.t.replace(/\\[nt]/g, ' ').split(/\s+/).filter(Boolean) : []
  return [...own, ...rest.map(x => x.src)].map(s => ' ' + s).join('')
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
// What a shell reads, with or without -c: the -c string (after any option words, sh -c -- 'x'), else fedScript.
// dashC is the -c word's index among the words after the program.
const shellScript = (c, w, whole, dashC) => {
  const sb = shellBody(w)
  if (sb) return w.slice(w.indexOf(sb)).map(x => x.t).join(' ')
  if (dashC >= 0) {
    const rest = w.slice(dashC + 2)
    const i = rest.findIndex(x => x.dyn || !/^(--?|[-+][a-zA-Z]+)$/.test(x.t))
    return i < 0 ? '' : rest.slice(i).map(x => x.t).join(' ')
  }
  return fedScript(c, w, whole)
}
// The delete program a bare $NAME holds when the line sets NAME to it anywhere (master review: X=rm; cd x; $X -rf src
// ran, the commands between keeping literalProgram from reading it).
const setToDelete = (x, whole) => {
  const n = /^"?\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))"?$/.exec(x?.src ?? '')
  if (!n) return
  const name = n[1] ?? n[2]
  for (const m of whole.matchAll(new RegExp(`(?:^|[\\s;&|({])${name}=("[^"]*"|'[^']*'|[^\\s;&|)]*)`, 'g'))) {
    const words = m[1].replace(/["']/g, '').split(/\s+/).filter(Boolean)
    if (/^(rm|unlink|shred|srm)$/.test(base(words[0] ?? ''))) return words
  }
}

// What makes one simple command a delete, if anything.
function form(c, whole, after = false) {
  const { w, wrapped, inner } = bare(c.w, whole, after)
  if (inner !== undefined) return deleteForm(inner, whole)
  // A program word put together at run time is denied on any line; a bare $NAME only in a line that names a delete.
  // The xargs in front of this very command counts too when the command comes from a string (sh -c 'xargs -I% %').
  const repl = replaced(c.w)
  const name = base(w[0]?.t ?? '')
  const args = w.slice(1).map(x => x.t)
  const dashC = args.findIndex(a => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a))
  const body = hereBody(c)
  const built = composed(w[0], whole, c.raw) || (repl && w[0]?.t.includes(repl))
  // A program name built at run time given a -c string or a here-document ($SHELL -c '…', "$(which bash)" <<EOF) may be
  // a shell, so the string or body is read as sh -c reads it (master review of the owner's 2026-11-19 change: $SHELL -c
  // 'rm -rf ~' ran as written). A string that deletes nothing (psql's $P -c "DROP …") runs as any built name does.
  // Fed by a pipe or <(…) it cannot read, it is refused only on a line that names a delete (cat q.sql | $P runs).
  if (built || w[0]?.dyn) {
    const text = shellScript(c, w, whole, dashC)
    const r = typeof text === 'string' ? deleteForm(text, whole) : undefined
    if (r && (r !== COMPOSED || anyRootish(text))) return 'a shell named at run time runs a string that deletes'
    if (text === null && !w[0]?.glob && namesDelete(whole)) return 'a shell named at run time reads commands it cannot see'
    if (r) return COMPOSED
  }
  if (built) return COMPOSED
  const lit = w[0]?.dyn && literalProgram(c, w[0], whole)
  if (lit) return form({ ...c, w: [...lit, ...w.slice(1)] }, whole, wrapped)
  const held = w[0]?.dyn && setToDelete(w[0], whole)
  if (held) return form({ ...c, w: [...held.map(t => ({ t, src: t, dyn: false })), ...w.slice(1)] }, whole, true)
  const next = splitName(w[0]) && form({ ...c, w: w.slice(1) }, whole, true)
  if (next) return next
  if (w[0]?.dyn && namesDelete(whole)) return BUILT_DOLLAR
  // The inline code after -c, -e, -p …, unless a script file comes first (python3 tool.py -c "…", node map.mjs -p "…"):
  // its flags are the script's own, not code. A file right after a flag may be that flag's value (--require x.js), so
  // it does not count (2026-11-10: a property found `python3 tool.py -c "unlink ("` denied).
  // An attached value (--eval=CODE, --print=CODE) is code too, and so is everything after deno's eval subcommand.
  const code = () => {
    const k = args.findIndex(a => /^(-[a-zA-Z]*[ceE]|-p|--eval|--print|-r)$/.test(a) || /^--(eval|print)=/.test(a))
    const sub = name === 'deno' ? args.findIndex(a => !a.startsWith('-')) : -1
    if (sub >= 0 && args[sub] === 'eval' && (k < 0 || sub < k)) return args.slice(sub + 1).join(' ')
    if (k < 0) return ''
    const script = args.findIndex((a, j) => !a.startsWith('-') && SCRIPT_FILE.test(a) && !args[j - 1]?.startsWith('-'))
    if (script >= 0 && script < k) return ''
    const attached = /^--(?:eval|print)=([\s\S]*)$/.exec(args[k])
    return [...(attached ? [attached[1]] : []), ...args.slice(k + 1)].join(' ')
  }
  // A here-document's $( ) and `…` run before any program reads it (#384: cat <<EOF with $(rm -rf old) ran); a shell's or
  // an interpreter's text is read by its own branch below.
  const shellish = SHELLS.test(name) || SOURCES.test(name) || name === 'eval'
  if (c.here && !shellish && !INTERP.test(name) && hereSubs(c).some(s => {
    const r = deleteForm(s, whole)
    return r && !RUNS_AS_WRITTEN(r)
  })) return HERE_SUB
  if (/^(rm|unlink|shred|srm)$/.test(name)) return wrapped || w[0]?.t !== 'rm' ? `${name} run another way` : 'rm with shell syntax around it'
  if (shellish) {
    // A shell given a script file reads the pipe as data, not commands; a here-document is read as commands.
    const file = args.some(a => !a.startsWith('-'))
    // A built program name inside keeps its own reason and way out, unless the string names /, ~, $HOME or the repo root (code review:
    // bash -c '$X -rf /' ran, the outer words being all the run-as-written check reads).
    const relabel = (r, why, text) => (r === COMPOSED && !anyRootish(text) ? r : r ? why : undefined)
    if (c.here && !file) return relabel(deleteForm(body, whole), 'a shell here-document that deletes', body)
    if (c.piped && !file) return 'a shell reading commands from a pipe'
    // More options after the -c move the string (bash -c -e 'x', sh -c -- 'x'): shellBody finds it, as the scans do (#345).
    // Where shellBody cannot place it (bash $OPTS -c 'x', bash --rcfile f -c 'x'), the words after the -c are read.
    const sb = shellBody(w)
    // A script fed as /dev/stdin, by <(…) or < <(…) (master review: sh /dev/stdin <<<'rm -rf ~' ran).
    const fed = name !== 'eval' && !sb && (dashC < 0 || SOURCES.test(name)) ? fedScript(c, w, whole) : undefined
    if (typeof fed === 'string') return relabel(deleteForm(fed, whole), 'a shell reading a script that deletes', fed)
    const from = name === 'eval' ? 0 : SOURCES.test(name) ? -1 : sb ? w.indexOf(sb) - 1 : dashC >= 0 ? dashC + 1 : -1
    const text = from < 0 ? '' : args.slice(from).join(' ')
    return from < 0 ? undefined : relabel(deleteForm(text, whole), `${name} runs a string that deletes`, text)
  }
  if (name === 'osascript') return /do shell script/i.test(code()) && /\b(rm|unlink|shred)\b/.test(code()) ? 'osascript runs a shell delete' : undefined
  if (INTERP.test(name)) {
    // A string in the code is read as a shell line in the context of the whole command only when the code hands
    // strings to a shell (system, exec, spawn, popen, subprocess). Elsewhere a string counts only when it is a
    // delete by itself, read alone and with something to delete ('rm -rf x', `rm a`): a "?" default, a JavaScript
    // template `${a}b` or the word 'rm' as data is no shell line (2026-11-12: a read-only python3 here-document
    // counting JSON lines was denied). A name built at run time counts when the string itself names a delete
    // ('c=rm; ${c:-x} -rf b'), and an rm a wrapper feeds (xargs rm) needs no path of its own.
    const names = (s) => s.split(/[^\w./-]+/).some(f => FIELD_NAME.test(base(f)))
    const alone = (s) => commands(s).some(d => {
      const r = form(d, s)
      if (!r || r === COMPOSED || r === BUILT_DOLLAR) return !!r && names(s)
      const { w, wrapped } = bare(d.w)
      return wrapped || !FIELD_NAME.test(base(w[0]?.t ?? '')) || w.slice(1).some(x => !x.t.startsWith('-'))
    })
    // A delete's name, alone or with flags ('rm', '/bin/rm', 'rm -rf '), that the code puts together with more: the
    // first of a list of strings, an argv for a process call SHELL_OUT does not name (create_subprocess_exec,
    // posix_spawnp, Open3.capture2e, proc_open, perl open '-|'), or a piece joined with + or kept in a variable.
    const piece = (x, before, after) => {
      const [head, ...flags] = x.trim().split(/\s+/)
      return FIELD_NAME.test(base(head)) && flags.every(f => f.startsWith('-')) && (/^\s*[,\]+]/.test(after) || /(\+|[^=!<>]=)\s*$/.test(before))
    }
    // Code that runs a string as code (RUNS_CODE) has its strings read as code too, at every level, so a shell line in
    // a string inside it is seen: exec("import os; os.system('rm -rf x')") (#292). Each level's strings are shorter
    // than the last, so the reading ends. Python's own exec( runs Python, not a shell, so it does not make every string
    // a shell line (#290); os.exec*, execvp( (from os), system, popen and subprocess still do.
    // A shell-out string whose program is a name, glued in front of a delete's tree flags (a + " -rf x", `${a} -rf x`,
    // f"{a} -delete", "#{a} -rf x"): the name may be rm, read from anywhere (os.environ["T"]), so it is a program name
    // built at run time (#329). A name set to "ls" in the code counts too: which value it holds when it runs is not read.
    const builtShellOut = (x, s, at) => {
      // The name comes in as ${a}, {a}, #{a}, a .format() {} or a % %s, or is joined in front with + (perl, php: .).
      // find's -delete follows the paths (find . -name z -delete); a later -rf is someone's own flag (pytest -rf). A
      // string prefix may follow the + (a + f" -rf {p}").
      const m = /^\s*((?:\$|#)?\{\s*(?:[A-Za-z_]\w*)?\s*\}|%s)?(.*)$/s.exec(x)
      const words = m[2].trim().split(/\s+/)
      if (!RECURSIVE.test(words[0]) && !words.includes('-delete')) return false
      return !!m[1] || /[\w$\])]\s*[+.]\s*[rRbBfFuU]{0,2}$/.test(s.slice(0, at))
    }
    // Every list, tuple and call in s, each as its top-level items' source text, in one pass: a stack
    // of open brackets, quoted text skipped, a frame's items cut at its commas when its bracket closes.
    const lists = (s) => {
      const out = [], stack = []
      for (let k = 0; k < s.length; k++) {
        const ch = s[k]
        if (/["'`]/.test(ch)) {
          for (k++; k < s.length && s[k] !== ch; k++) if (s[k] === '\\') k++
        } else if (/[[({]/.test(ch)) {
          // A ( is a call's arguments or a tuple; a [ after a name, ] or ) is an index, not a list.
          stack.push({ read: ch === '(' || (ch === '[' && !/[\w\])"']/.test(s[k - 1] ?? '')), items: [], start: k + 1 })
        } else if (ch === ',' && stack.length) {
          const f = stack.at(-1)
          f.items.push(s.slice(f.start, k).trim())
          f.start = k + 1
        } else if (/[\])}]/.test(ch) && stack.length) {
          const f = stack.pop()
          f.items.push(s.slice(f.start, k).trim())
          if (f.read) out.push(f)
        }
      }
      return out
    }
    // A string's text, after a prefix such as Python's r"" or b"" (#339).
    const literal = (x) => /^[rRbBuUfF]{0,2}(["'`])((?:\\.|(?!\1|\\).)*)\1$/s.exec(x)?.[2]
    // A list or a call in shell-out code whose first item is not a string (a name, os.environ["T"], $ENV{T}) and whose
    // later strings are a delete's tree flags: an argv, a " ".join( list or a call's program read at run time,
    // [a, "-rf", x], [a, "-r", "-f", x], spawnSync(process.env.T, ["-rf", x]), system($ENV{T}, "-rf", x) (#333). The
    // flag strings count together; -delete counts anywhere, as in builtShellOut. A call whose first item is a list is
    // that list's to read. Lists or tuples joined with + or .concat( are one argv ([T] + ["-rf", x], #339; (T,) + (…),
    // [T].concat([…])), and so is a name or slice joined to one (a + ["-rf", x], a[:1] + […], #346). Only code with a
    // quoted -r…, --recursive or -delete is read at all.
    const builtList = (s) => /["'`](?:-[A-Za-z]*[rR]|-delete|--r)/.test(s) && [s, s.replace(JOIN, ', '), s.replace(NAME_JOIN, '[$1, ')].some(t => lists(t).some(({ items }) => {
      if (!items[0] || /^["'`[(]/.test(items[0]) || /^[rRbBuU]{1,2}["']/.test(items[0])) return false
      const all = items.slice(1).flatMap(x => (/^[[(]/.test(x) ? x.slice(1, -1).split(',') : [x]).map(y => literal(y.trim()))).filter(x => x !== undefined).map(longFlag)
      // Flags after another flag ([sys.executable, "-m", "pytest", "-rf"]) are that program's own; rm's other flags
      // (BSD -x -P -W, GNU --one-file-system, --no-preserve-root) do not cut, and add no tree letter.
      const cut = all.findIndex(x => /^-/.test(x) && !/^-[rRfivdIxPW]+$|^-delete$|^--$|^--(one-file-system|(no-)?preserve-root)$/.test(x))
      const strs = cut < 0 ? all : all.slice(0, cut)
      const letters = strs.filter(x => /^-[A-Za-z]+$/.test(x)).map(x => x.slice(1).replace(/[xPW]/g, '')).join('')
      return strs.some(x => RECURSIVE.test(x)) || (letters !== '' && RECURSIVE.test(`-${letters}`))
    }))
    // Python or node code whose plain strings are cut out (inertCode) and which then cannot run a string, reach a process
    // or look a name up at run time: its strings are only data it reads or writes, so only a delete in the code counts
    // (2026-11-19: here-documents that edit source files, with rmSync or 'rm -rf' in the text they replace, were denied;
    // 89 python3 here-documents in 14 days).
    const deletes = (s) => {
      if (/^(python|node)/.test(name)) {
        const bare = inertCode(s, c.here && !hereQuoted(c.raw), /^node/.test(name) ? 'js' : 'py')
        if (bare !== undefined) return DELETES_IN_CODE.test(bare)
      }
      const strict = SHELL_OUT.test((/^python/.test(name) ? s.replace(/(?<![\w.])exec\s*\(/g, '(') : s).replace(REGEX_EXEC, '('))
      const nested = RUNS_CODE.test(s)
      return DELETES_IN_CODE.test(s) || (strict && builtList(s)) || [...s.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`([^`]*)`/g)].some(m => {
        const x = m[1] ?? m[2] ?? m[3] ?? ''
        if (nested && /["'`]/.test(x) && deletes(x.replace(/\\(["'`\\])/g, '$1'))) return true
        if (strict) return deleteForm(x, whole) || builtShellOut(x, s, m.index)
        return alone(x) || piece(x, s.slice(0, m.index), s.slice(m.index + m[0].length))
      })
    }
    // Code read from stdin: no script file (a positional word with a script's extension, not a flag's value)
    // before a bare -, or none at all (python3 - x.py, node -r ./setup.js -, python3 -W ignore <<EOF); a pipe
    // needs no positional word at all, or a bare - with no script file before it.
    const script = args.findIndex((a, j) => !a.startsWith('-') && SCRIPT_FILE.test(a) && !args[j - 1]?.startsWith('-'))
    const dash = args.indexOf('-')
    const fromStdin = dash >= 0 && (script < 0 || dash < script)
    const src = code()
    // A here-document's text is read like inline code (owner decision 2026-11-02: one that only reads
    // runs); code from a pipe cannot be read, so it is denied.
    // A bare - reads the here-document even after a flag read as inline code (node -r ./setup.js -).
    // An unquoted here-document's $( ) and `…` run in the shell before the interpreter reads the text: a delete there is
    // the shell's, still read when the interpreter's own deletes run as written (owner 2026-11-19).
    if (hereSubs(c).some(s => deleteForm(s, whole))) return HERE_SUB
    if (c.here && (fromStdin || (!src && script < 0)) && deletes(body)) return `a ${name} here-document that deletes`
    if (!src && c.here && (fromStdin || script < 0)) return undefined
    if (!src && c.piped && (fromStdin || args.every(a => a.startsWith('-')))) return `${name} reading code from a pipe`
    return deletes(src) ? `a ${name} one-liner that deletes` : undefined
  }
  if (name === 'find') {
    if (args.includes('-delete')) return 'find -delete'
    for (let k = 0; k < args.length; k++) {
      if (!FIND_RUN.test(args[k])) continue
      const end = args.findIndex((a, j) => j > k && (a === ';' || a === '+'))
      const rw = w.slice(k + 2, end < 0 ? undefined : end + 1)
      if (end >= 0) k = end
      const run = rw.map(x => x.t)
      if (run[0]?.includes('{}')) return COMPOSED
      const { w: bw, inner } = bare(rw, whole, true)
      const prog = base(bw[0]?.t ?? '')
      if (inner !== undefined || FIND_DELETES.test(prog) || INTERP.test(prog)) return FIND_DELETE
      // A shell's -c body runs when every command in it can be read and none deletes (#413: sh -c 'grep x "$1"' _ {}
      // was refused). Refused: input fed to find, which a body may run; {} put into a word, where a file's name becomes
      // code; and a body that runs code it does not show (readBody).
      const body = (READ_SHELLS.test(prog) || bw[0]?.dyn) && shellBody(bw)
      if (body) {
        if (c.piped || c.here || body.dyn || bw.some(x => x.t !== '{}' && x.t.includes('{}')) || !readBody(body.t) ||
          form({ ...c, w: rw }, whole, true)) return FIND_DELETE
        continue
      }
      if (SHELLS.test(prog)) return FIND_DELETE
      if (deleteForm(run.join(' '), whole) || (rw[0]?.dyn && form({ ...c, w: rw }, whole, true))) return FIND_DELETE
    }
  }
  if (name === 'rsync' && args.some(a => /^--(delete|remove-source-files)/.test(a))) return 'rsync --delete'
  if (name === 'git') {
    let k = 0
    while (k < args.length && args[k]?.startsWith('-')) k += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[k]) ? 2 : 1
    if (args[k] !== 'clean') return undefined
    let dry = false
    for (let j = k + 1; j < args.length; j++) {
      const a = args[j]
      if (a === '-e' || a === '--exclude') j++
      else if (a === '-n' || a === '--dry-run' || (/^-[a-zA-Z]+$/.test(a) && a.includes('n') && !a.includes('e'))) dry = true
    }
    return dry ? undefined : 'git clean'
  }
  return undefined
}

// Whether a find -exec shell body (substitutions too) runs only programs it names, none of them a delete or a mover
// (many files moved onto one name overwrite each other), a shell or interpreter (it may read stdin or a file), source,
// eval, or a name made into another program (alias, hash -p, zsh's =rm).
function readBody(text) {
  return commands(text).every(c => {
    const { w, inner } = bare(c.w, text)
    const p = w[0]
    if (!p) return inner === undefined
    const name = base(p.t)
    return inner === undefined && !p.dyn && !p.sub && !p.t.startsWith('=') && !FIND_DELETES.test(name) &&
      !SHELLS.test(name) && !INTERP.test(name) && !SOURCES.test(name) && !BODY_RUNS.test(name)
  })
}

const deleteForm = (seg, whole = seg) => commands(seg).map(c => form(c, whole)).find(Boolean)
// Whether a text that may be run (a word a $ program may get, a here body) reads as a delete. A program name
// built at run time in it does not count by itself, since in prose or code it is no program (`${name}: ${value}`);
// it counts by the old rule, when the line names a delete (os.system('c=rm; ${c:-x} -rf b'), review 2026-11-10).
const readsDelete = (seg, whole = seg) => commands(seg).map(c => form(c, whole)).some(r => r && (r !== COMPOSED || namesDelete(whole)))

// Whether a line can hand a delete to a command name built from $: a word or here body of any command on it has a
// field that is a delete's name (X=rm, X+=rm, IFS=: X=x:rm, read A B <<< "x rm", echo rm | $X, a path like /tmp/rm
// for $_ or ${PWD##*/}), or reads as a delete ("find . -delete" for a $SH -c), or a $ word holds the name
// (${X:-rm}). Tracking which words reach the $ word leaks ($_, files, ls, read, IFS), so every word on the line
// counts, as before; only a name inside a longer field no longer does (2026-11-10: "--destination 'the rm-trash
// guard …'" was denied, since any \brm\b in the line counted).
const FIELD_NAME = /^(rm|unlink|shred|srm)$/
// A text with no letter, glob character, \ or $ ({1..3}, 0:5) can name no program; read as a command, its brace word
// counted as a built name and failed closed (guard replay: printf '%s' {1..3} | $g, with g="bash ./guard.sh text").
const namesField = t => t.split(/[^\w./-]+/).some(f => FIELD_NAME.test(base(f)))
const textDeletes = t => /[A-Za-z*?[\\$]/.test(t) && (namesField(t) || readsDelete(t))
// A word holding $: a name right after a $ part (${X}rm, $1rm, "$M"unlink, which runs unlink when M is empty) or
// inside ${…} (${X:-rm}) counts, and the rest is read like any word ($X/rm; "$CLI note 'the rm-trash guard'" is prose).
// The word's text has lost its quotes and its $( ), ` ` and $'…' parts, so a bare $NAME that ends in a delete's
// name ($term, $form) may be a shorter name glued to it ("$te"rm, $te$(:)rm, $te$'r'm, $M"un"link). It counts as
// glued, failing closed, when its command's source ends that shorter $ name anywhere (a $te not followed by a word
// character): read from the text alone, "$term" was $te + rm (#287: a read-only python3 here-document denied).
const DEL = '(rm|unlink|shred)'
const GLUED_NEXT = new RegExp(`\\$(\\{[^}]*\\}|\\d)?${DEL}\\b|\\$\\{[^}]*\\b${DEL}\\b[^}]*\\}`)
const ENDS_IN_DEL = new RegExp(`\\$(\\w+?)${DEL}\\b`, 'g')
const glued = (t, raw) => [...t.matchAll(ENDS_IN_DEL)].some(m => new RegExp(`\\$${m[1]}(?!\\w)`).test(raw))
const dynDeletes = (t, raw) => GLUED_NEXT.test(t) || glued(t, raw) || textDeletes(t.replace(/\$\{[^}]*\}|\$(\w+|.)/g, ' '))
const wordDeletes = (x, raw) => (x.dyn ? dynDeletes(x.t, raw) : textDeletes(x.t))
// An expansion operator that cuts, swaps, slices, recases or points elsewhere (${X%-}, ${X#x}, ${X/a/}, ${X,,},
// ${X^^}, ${X@L}, ${X:0:2}, ${!X}) can turn a longer word into a name (X=rm-; ${X%-}), anywhere in the line, a
// single-quoted sh -c string too. A line with one is read by the old line-wide name rule, any case (2026-11-10,
// review of #185). Defaults (${X:-y}) and lengths (${#X}) cut nothing, so they do not count.
const OPERATOR = /\$\{(!\w|\w+(\[[^\]]*\])?([%#/^,@]|:\s*[\d(]|:\s+-))/
const LINE_NAME = /\b(rm|unlink|shred)\b/i
// Whether a glob (one word with no $ part) can match a delete's name. Every bracket is read as any one character, its
// end found as the shell finds it ([]m], [!]x], [[:lower:]]); a \ or a ] left over counts as a match. Both fail closed:
// a bracket's own set is never trusted (security review: r[]m] and /bin/r[!]x] expand to rm).
const globMatch = t => {
  let re = ''
  for (let k = 0; k < t.length; k++) {
    const ch = t[k]
    if (ch === '\\' || ch === ']') return true
    if (ch === '*') re += '.*'
    else if (ch === '?') re += '.'
    else if (ch === '[') {
      let j = k + 1
      if (t[j] === '!' || t[j] === '^') j++
      if (t[j] === ']') j++
      for (; j < t.length && t[j] !== ']'; j++) if (t[j] === '[' && t[j + 1] === ':') j = t.indexOf(':]', j + 2) + 1 || t.length
      if (j >= t.length) return true
      re += '.'
      k = j
    } else re += escape(ch)
  }
  const r = new RegExp(`^${re}$`)
  return ['rm', 'unlink', 'shred', 'srm'].some(n => r.test(n))
}
// The answer is the same for every $ command in a line, so it is worked out once per line (stored after the work,
// since the work reads inner strings through here too). A text met again while it is being read is a loop in the
// reading (a glob word read as a program reads itself again): it counts as a delete, failing closed, unless the text
// is one plain glob that cannot expand to a delete's name. '*', 'r?' or '/bin/[rs]m' may meet a file named rm in the
// folder; '?' or '[:0]' match one character only (#290: ''[:0] and #304: "?$/a" in read-only python3 here-documents).
const globOnly = text => {
  const ds = shellWords(text)
  const x = ds.length === 1 && !ds[0].out.length && !ds[0].body && ds[0].w.length === 1 ? ds[0].w[0] : undefined
  return x && x.glob && !x.dyn && !x.t.includes('{') && /[*?[]/.test(base(x.t)) && !globMatch(base(x.t))
}
// The literal one-token set words of a tr whose leading flags hold -d (#427: X=/bin/echo; $X hi | tr -d '*' was
// refused, its '*' read as a command that may run a file named rm). tr -d prints only characters it reads, so a set
// reaches no program through tr and is read only for a delete's name; a translation (tr a '*') prints its set and is
// read as any word. A set still leaves tr in other ways, so the line gets no exemption when it may:
// - read it back as _ ($_, ${_}, '$'_), through ${!v}, or through a declare/local/typeset -n name;
// - run another tr: a tr function (tr(), function tr, or one made by eval, source or a declare -f copy), a tr found
//   through a PATH= setting or hash -p, a tr from another folder (./tr), or a wrapper's string (env -S'sh -c …' tr);
// - print it where a program reads it: xtrace (set -x) or tr's own error message sent on with 2>&1 or |&.
// A set with a space (find x -delete) is read as any word.
const TR_LEAK = new RegExp([
  /\$['"\\{]*_|\$\{!|\b(declare|typeset|local)\s+(-\w+\s+)*-\w*[nf]/,
  /\beval\b|\bsource\b|(^|[;&|(]\s*)\.\s|\btr\s*\(\s*\)|\bfunction\s+tr\b|\bPATH\+?=|\bhash\b/,
  /\bset\s+(-\w+\s+)*-\w*x|xtrace|2>&\s*1|\|&/,
].map(r => r.source).join('|'))
const trDropSets = d => {
  const { w, inner } = bare(d.w)
  if (inner !== undefined || !/^((\/usr)?\/bin\/)?tr$/.test(w[0]?.t ?? '') || w[0].dyn || w[0].sub || [...reading, ...ranFrom].some(l => TR_LEAK.test(l))) return []
  // The flags end at the first operand or at --, after which -d is a set (tr -- -d '*' translates).
  const k = w.findIndex((x, j) => j > 0 && (x.t === '--' || !/^-/.test(x.t)))
  const flags = w.slice(1, k < 0 ? undefined : k)
  return flags.some(x => /^-[a-zA-Z]*d|^--delete$/.test(x.t)) ? w.slice(1).filter(x => !x.dyn && !x.sub && !/\s/.test(x.t)) : []
}
// The lines a string run by eval or a shell came from: its $( ) parts are gone from it, so a leak they hold
// (bash -c "$(declare -f f | sed 1s/f/tr/); tr -d …") is read from them.
const ranFrom = []
let lastLine, lastAnswer
const reading = new Set()
const namesDelete = whole => {
  if (whole === lastLine) return lastAnswer
  if (reading.has(whole)) return !globOnly(whole)
  reading.add(whole)
  try {
    // Every word counts here, case patterns too: case "$C" in ls|rm) $C -rf x;; esac names its delete in a pattern.
    const r = (OPERATOR.test(whole) && LINE_NAME.test(whole)) || shellWords(whole).some(d => {
      // A here-string's text has lost its quotes as a word's has (read X <<< $te$'r'm), so it is read as a $ word too.
      const body = hereBody(d)
      const sets = trDropSets(d)
      return textDeletes(body) || (body.includes('$') && dynDeletes(body, `${d.raw}\n${body}`)) ||
        [...d.w, ...d.out].some(x => (sets.includes(x) ? namesField(x.t) : wordDeletes(x, d.raw)))
    })
    lastLine = whole
    lastAnswer = r
    return r
  } finally {
    reading.delete(whole)
  }
}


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
function rewrite(seg, trashDir, stamp, top, whole = seg) {
  // Words as the shell splits them, each kept as its source text: "my dir"/x is one word, not "my dir" and /x.
  // The top-level command only: a substitution in a path is listed first, at depth 1.
  const words = shellWords(seg).find(c => c.depth === 0)?.w ?? []
  if (words[0]?.t !== 'rm' || words[0].dyn) return denied('an rm it cannot read')
  const flags = []
  let k = 1
  for (let w = words[k]; w && !w.dyn && w.t.startsWith('-'); w = words[++k]) {
    if (w.t === '--') {
      k++
      break
    }
    if (!FLAGS.test(w.t)) return denied(`rm flag ${w.t}`)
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
  let topGlob = false
  for (const p of paths) {
    // A path built from $ or `...` is read when it runs, never really removed, and never moved when it is /, a
    // repo root, or the home folder or the session's repo or a folder holding either (far, below).
    if (p.dyn || p.sub) {
      // ${NAME} is no brace list (code review: rm ${BUILD_DIR} was refused as a glob).
      // One with a glob is not moved: the rm runs as written (owner, 2026-11-19), unless it names a catastrophic target.
      // A plain path next to it would be deleted for good with it, so that rm is still denied (code review).
      if (p.glob || (p.br && /[{}]/.test(p.src.replace(/\$\{[A-Za-z_]\w*\}/g, '')))) {
        if (catastrophic(seg, whole, top)) return denied(CATASTROPHIC_WHY)
        // Its glob is read when it runs, so the tripwire answers for it ("$(realpath ~)"/*, $OLDPWD/*: master review of 8bc5f4a).
        if (tripwire(whole, top)) return denied(TRIPWIRE_WHY)
        return paths.every(q => q.dyn || q.sub) ? {} : denied('paths built from $ or `...` with a glob')
      }
      built.push(nogit(p.src))
      continue
    }
    if (p.glob) {
      const s = p.src.replace(/["'\\]/g, '')
      const g = globAt(s)
      // Only a glob in the last part of the path covers the top-level entries (~/*/node_modules does not: code review).
      // Refused after the loop, so a $-built path's own refusal beside it still answers first.
      topGlob ||= g > 0 && !/\/[^/]/.test(s.slice(g)) && ROOTISH.test(s.slice(0, g))
      globs.push(nogit(p.src))
    }
    const ex = top ? exempt(p.t) : undefined
    if (!ex) userPaths.push(nogit(p.src))
    else parts.push(`for f in ${quoted(p.t)}; do if ${inside(ex)}; then rm ${flags.join(' ')} -- "$f" || rc=1; else ${trash}; fi; done`)
  }
  if (topGlob) return denied(TOP_GLOB_WHY)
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

// The string an eval or a shell runs (sh -c "…", bash <<EOF, a script fed by <(…)), else undefined.
const ranString = (c, whole) => {
  const { w } = bare(c.w, whole)
  const name = base(w[0]?.t ?? '')
  if (name === 'eval') return w.slice(1).map(x => x.t).join(' ')
  if (SOURCES.test(name)) return fedScript(c, w, whole)
  if (!SHELLS.test(name)) return
  const dashC = w.slice(1).findIndex(a => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a.t))
  // Only the -c string runs; the words after it are $0 and the arguments (sh -c "$X -rf *" _).
  const body = shellBody(w) ?? (dashC >= 0 ? w.slice(dashC + 2).find(x => x.dyn || !/^(--?|[-+][a-zA-Z]+)$/.test(x.t)) : undefined)
  return body ? body.t : (dashC >= 0 ? undefined : shellScript(c, w, whole, dashC) ?? undefined)
}
// The command with every plain rm rewritten, a deny for a delete that cannot be, or {} when
// nothing in it deletes. `top` is the session repo's real top folder: disposable folders are
// exempt only inside it, and with none nothing is exempt.
export function trashCommand(command, trash, stamp, top) {
  let out = ''
  let last = 0
  let changed = false
  for (const c of commands(command)) {
    if (switchWrite(c, command)) return SWITCH_DENY
    const found = form(c, command)
    const before = command.slice(0, c.start)
    // A string run by eval or a shell is checked in place of that command, after the line's words before it, so a built
    // program on a hard target inside it is refused as at top level, an earlier cd or X=/ included (#359: eval "$X -rf *"
    // and sh -c "$X -rf *" ran). So is each $( ) or `…` of an unquoted here-document (#384). Each level's line is
    // shorter; the check against the line itself keeps a hook from looping should that ever not hold.
    const ran = (!found || RUNS_AS_WRITTEN(found)) ? [ranString(c, command), ...hereSubs(c)].filter(Boolean) : []
    for (const r of ran) {
      if (before + r === command) continue
      ranFrom.push(command)
      let inner
      try { inner = trashCommand(before + r, trash, stamp, top) } finally { ranFrom.pop() }
      if (inner.deny) return inner
    }
    // What an xargs is fed from an echo or printf is read as the built program's operands (#394).
    // The feed goes after the words, not the raw text, which may end in a comment (code review: … # note hid it).
    const feed = xargsFeed(c, command)
    const seg = feed ? c.w.map(x => x.src).join(' ') + feed : c.raw
    if (!found) {
      if (builtWipe(seg, command, top, before)) return denied(CATASTROPHIC_WHY)
      if (unreadable(c, command) && tripwire(command, top) && tripwire(prosePwd(command), top)) return denied(TRIPWIRE_WHY)
      continue
    }
    if (RUNS_AS_WRITTEN(found)) {
      if (catastrophic(seg, command, top) || builtWipe(seg, command, top, before)) return denied(CATASTROPHIC_WHY)
      if (tripwire(command, top) && tripwire(prosePwd(command), top)) return denied(TRIPWIRE_WHY)
      continue
    }
    // Only a plain top-level rm is rewritten: no pipe in or out, redirect, group or substitution. The
    // one redirect taken is a trailing 2>/dev/null, kept on the rewritten subshell (2026-11-03: a
    // worker's `rm -r dir 2>/dev/null` was denied as shell syntax).
    const quiet = c.out.length === 1 && c.out[0]?.t === '/dev/null' && QUIET.test(c.raw)
    const raw = quiet ? c.raw.replace(QUIET, '') : c.raw
    const plain = c.depth === 0 && !c.piped && !c.here && (quiet || !c.out.length) && !/^\s*\|(?!\|)/.test(command.slice(c.end))
    const rm = /^\s*rm\s/.test(raw)
    if (!plain || !rm || SHELL_CHARS.test(raw.replace(EXPANSION, '_'))) {
      // An rm whose paths are built from $ or `…` runs as written, unless it names a catastrophic target.
      if (rm && catastrophic(raw, command, top)) return denied(CATASTROPHIC_WHY)
      if (rm && builtRm(raw)) {
        if (tripwire(command, top)) return denied(TRIPWIRE_WHY)
        continue
      }
      return denied(found)
    }
    const r = rewrite(raw, trash, stamp, top, command)
    if (r.deny) return r
    if (!r.command) continue
    out += command.slice(last, c.start) + r.command + (quiet ? ' 2>/dev/null' : '')
    last = c.end
    changed = true
  }
  return changed ? { command: out + command.slice(last) } : {}
}