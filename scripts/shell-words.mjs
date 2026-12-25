// A shell line as the shell reads it, for the safety checks: shared by scripts/secret-scan.mjs and
// the safety-guard mod (mods/safety-guard.tsx, through scripts/delete-match.mjs), so both see the same commands. No imports: the mod
// environment loads this file as it is.
//
// shellWords(line) gives the simple commands in run order. Each has:
//   w      its words, quotes and backslashes removed: { t: text, dyn: holds a $ expansion or a
//          command substitution, sub: holds a $( ) ` ` <( ) >( ) substitution (its text is not in t),
//          pre: one of them comes before its first =, so it is no NAME=value assignment,
//          glob: an unquoted * ? or [, br: an unquoted { }, assign: the shell reads it as an assignment
//          (a literal unquoted NAME=, NAME+= or NAME[…]= at its start: "X=1" and X\=1 are programs),
//          split: an unquoted $ or substitution after its first =, which a program's argument splits
//          on (env A=$X), src: its source text, quotes kept }
//   out    the words its output redirects write to (> >> >| &> &>> n>), not n>&m duplicates
//   piped  its input comes from a pipe (| or |&); here: from a here-document or here-string
//   body   its here-document text (hereQuoted: every delimiter was quoted, so it runs no $(…)); raw, start, end: its source text and span in the line
//   depth  how many ( ) groups or command substitutions hold it (0 at top level)
//   inSub  it sits inside a command or process substitution ($(…), backquotes, <(…), >(…)), at any depth
// Command substitutions $( ) ` ` <( ) >( ) come out as commands of their own, before the command
// that holds them. ANSI-C quotes $'…' are decoded (\xHH, \NNN, \uHHHH, \n …), so they are not
// expansions. A here-string's word goes to body, like a here-document's text. Comments are dropped.
const C_ESC = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
// The text of $'…' from just after the opening quote: [decoded text, index of the closing quote].
function ansiC(line, k) {
  let t = '';
  for (; k < line.length && line[k] !== "'"; k++) {
    if (line[k] !== '\\') {
      t += line[k];
      continue;
    }
    const c = line[++k] ?? '';
    const run = (re, max) => {
      let j = k + 1;
      while (j < k + 1 + max && re.test(line[j] ?? '')) j++;
      return line.slice(k + 1, j);
    };
    let m;
    if (c === 'x' && (m = run(/[0-9a-fA-F]/, 2))) t += String.fromCharCode(parseInt(m, 16));
    else if ((c === 'u' || c === 'U') && (m = run(/[0-9a-fA-F]/, c === 'u' ? 4 : 8))) t += String.fromCodePoint(Math.min(parseInt(m, 16), 0x10ffff));
    else if (/[0-7]/.test(c)) {
      m = c + run(/[0-7]/, 2);
      t += String.fromCharCode(parseInt(m, 8) & 0xff);
      k += m.length - 1;
      continue;
    } else if (c === 'c' && line[k + 1] && line[k + 1] !== "'") {
      // \cX is control-X. Before the closing quote \c is text and the quote ends the string; \c\ takes the escaped
      // character after it along (\c\\, \c\'), so a quote escaped there ends nothing (bash 3.2 and zsh, measured; #1033).
      t += String.fromCharCode(line[++k].charCodeAt(0) & 0x1f);
      if (line[k] === '\\' && /['\\]/.test(line[k + 1] ?? '') && line[++k] === "'") t += "'";
      continue;
    } else {
      t += Object.hasOwn(C_ESC, c) ? C_ESC[c] : `\\${c}`;
      continue;
    }
    k += m.length;
  }
  return [t, k];
}

// The rules the scans share for a word at the front of a command, kept here so a fix reaches every scan (#330).
// leadAssign: the word is an assignment the shell sets before the program. The shell reads it itself (assign): "X=1" git
// push and X\=1 rm run the program X=1 (#323). After a wrapper (wrapped) the word is an argument, which an unquoted
// expansion after its = splits (split).
export const leadAssign = (x, wrapped = false) => !!x?.assign && !(wrapped && x.split);
// envSets: env takes the word as an assignment. env takes any word holding =, a blank in its name too (env 'a b=1' git
// push runs the push, #316; delete-match.mjs reads it so, #307). A word with an expansion keeps the NAME= rule: ${A:=git}
// may expand to no =, a substitution's text and place are not in t ($(echo git push -o)=x origin runs a push, pre), and an
// unquoted $X may split into the program ('a b'=$X push, X='1 git'), as an unquoted expansion after the = does (env A=$X
// push, #323). A brace before the = may leave none ({a=1,git}). A word starting with - is an env flag.
export const envSets = (x) => !!x && !x.pre && !x.split && !x.t.startsWith('-') && x.t.includes('=') &&
  (x.dyn ? /^[A-Za-z_]\w*=/.test(x.t) : !x.br || /^[^={]*=/.test(x.t));

// The name of the program a word starts, the one reading all the guards share (#1366). Windows finds it with \ in its
// path, in any case and without its .exe (git.exe, "C:\Program Files\Git\cmd\git.exe", PYTHON.EXE). A mod has no
// process to tell the system by: there an ending of Windows comes off too, as no other system's program has one.
export const WIN = globalThis.process?.platform === 'win32'
export const MAYBE_WIN = WIN || !globalThis.process
export const progName = (t) => {
  const name = t.replace(/\/+$/, '').split(MAYBE_WIN ? /[\\/]/ : '/').at(-1)
  if (!MAYBE_WIN) return name
  const bare = name.replace(/\.(exe|com|cmd|bat)$/i, '')
  return WIN || bare !== name ? bare.toLowerCase() : name
}

// One table of each for the scans (secret-scan, delete-match), so an entry added for one reaches all
// (#332); each scan keeps only its own extra rules where it reads them.
// Shells that run a -c string, or text fed through a pipe, here-document or here-string.
export const SHELLS = /^(sh|bash|zsh|dash|ksh|mksh|ash|yash|fish|csh|tcsh)$/
// Interpreters whose code string (-c, -e, eval) can run any program without naming it as a shell word.
export const INTERP = /^(node|nodejs|bun|deno|tsx|python[\d.]*|pypy[\d.]*|perl|ruby|php|osascript|lua|[Rr]script|[Rr])$/ // R and Rscript; the kill guard reads names lowercased
// An interpreter's code words among its args (the words after the program): the word after -c, -e, -E, -r, -p,
// --eval, --print, --command (a bundle such as perl's -le too) or eval, one attached to it (-e'…', -le'…', --eval=…),
// and every word after deno eval but its options (deno eval -q --ext js '…'). Shared by the kill guard and the interpreter-delete check.
export const CODE = /^(-[a-zA-Z]*[ceEprRB]|--(eval|print|command|import|loader)|eval)$/ // php -r, -R, -B; node --import data:…
export const CODE_ATTACHED = /^(-[a-zA-Z]*[ceEprRB].|--(eval|print|command|import|loader)=)/ // -e'…', perl -le'…', node -p"…"
// Options end at the script file (a word with a / or a script extension, not after an option) or --: what follows is the script's own data
// (python3 tools/report.py -e "…", PR #925 review). python -m timeit runs its words as code.
export const SCRIPT = /[/\\]|\.(py|pyw|js|mjs|cjs|ts|mts|cts|jsx|tsx|rb|pl|pm|php|[Rr]|lua|scpt|applescript)$/
export function codeWords(name, args) {
  const deno = name === 'deno' && args[0]?.t === 'eval' // every word after eval but an option: --ext js takes a value
  const out = []
  for (const [i, x] of args.entries()) {
    if (deno) { if (i > 0 && !/^-/.test(x.t)) out.push(x); continue }
    if ((i > 0 && CODE.test(args[i - 1].t)) || CODE_ATTACHED.test(x.t)) { out.push(x); continue }
    if (/^(python|pypy)/.test(name) && x.t === '-m') { if (args[i + 1]?.t === 'timeit') out.push(...args.slice(i + 2)); break }
    // A file word right after an option may be that option's value (node --require ./x.js -e …): reading on only adds words.
    if (x.t === '--' || (!x.t.startsWith('-') && SCRIPT.test(x.t) && !/^-[^=]*$/.test(args[i - 1]?.t ?? ''))) break
  }
  return out
}
// Wrappers that run their argument as the command, each with its own flags that take a value (short letters, long
// names; opt: letters whose value can only be attached, GNU xargs -i -e -l and procps watch -d; split: the flags whose
// value is a command line, read again through the wrapper itself when again is set), the words it reads as
// assignments (set; NAME=value when it has none), pos: how many words it reads after its flags before the program
// (timeout's duration, taskset's mask, chrt's priority, script's file; #337), and runner: it adds words from its input
// or reads its words again (xargs, parallel, watch), so the words after it are not the command as written. env and sudo take any word holding a = and run the next word:
// env 'a b=1' rm -rf x (#307); sudo the same unless the word starts with / or = (its parse_args.c is_envar, #315). env
// sees the expanded word, so an expansion before the = may leave none ({rm,=1}, ${A:=rm}): that stays the program. A
// word with no expansion at all ('a{b=1', quoted) keeps its = and is an assignment. A substitution before the = (pre:
// $(echo rm)=x, its text not in t) makes the word the program too (#319), and so does an unquoted expansion after the
// = (split): env A=$(echo ' rm -rf x') runs env A= rm -rf x (#323).
export const nameAssign = p => !p.pre && !p.split && /^[A-Za-z_]\w*=/.test(p.t)
export const anyAssign = p => !p.pre && !p.split && /=/.test(p.t) && (!(p.dyn || p.sub || p.br) || /^[^=$`{]*=/.test(p.t))
export const WRAPPERS = {
  sudo: { short: 'aCcDgpRrTtUuh', plain: ['login'], long: ['other-user', 'auth-type', 'close-from', 'login-class', 'chdir', 'group', 'host', 'prompt', 'chroot', 'role', 'command-timeout', 'type', 'user'], set: p => !/^[/=]/.test(p.t) && anyAssign(p) },
  doas: { short: 'aCu' }, xargs: { short: 'IJnPLdEsaRS', opt: 'eil', long: ['arg-file', 'delimiter', 'max-args', 'max-procs', 'max-chars', 'process-slot-var'], runner: true },
  command: null, exec: { short: 'a' }, builtin: null, nohup: null, time: { short: 'of', long: ['output', 'format'], plain: ['portability', 'verbose', 'append', 'quiet'] }, nice: { short: 'n', long: ['adjustment'] },
  // GNU env: -a -C -S -u and their long names; macOS env: -C -P -S -u; FreeBSD env also -L and -U.
  env: { short: 'aCSuPLU', long: ['argv0', 'chdir', 'split-string', 'unset'], split: ['S', 'split-string'], again: true, set: anyAssign },
  timeout: { short: 'sk', long: ['signal', 'kill-after'], plain: ['foreground', 'preserve-status', 'verbose'], pos: 1 }, caffeinate: { short: 'tw' }, stdbuf: { short: 'ioe', long: ['input', 'output', 'error'] },
  xcrun: { long: ['sdk', 'toolchain'] }, ionice: { short: 'cn', long: ['class', 'classdata'] }, busybox: null,
  // util-linux chrt: -T -P -D take a value, then the priority; taskset: its -c list or mask (taskset -c 1 x, taskset 0x1 x).
  // Their long names without a value read like the short letters (#348).
  chrt: { short: 'TPD', long: ['sched-runtime', 'sched-period', 'sched-deadline'], plain: ['fifo', 'rr', 'other', 'batch', 'idle', 'deadline', 'all-tasks', 'max', 'pid', 'reset-on-fork', 'verbose'], pos: 1, posIf: /^\d+$/ },
  taskset: { plain: ['cpu-list', 'pid', 'all-tasks'], pos: 1 },
  watch: { short: 'n', opt: 'd', long: ['interval'], runner: true }, parallel: { short: 'jS', runner: true }, rtk: null, noglob: null,
  // BSD script: -t time (-F takes none); util-linux script: -c command.
  script: { short: 'tc', long: ['command'], split: ['c', 'command'], pos: 1 },
}
// A flag word that takes a value, read as getopt does: { name, value }, with value undefined when it is the next word.
// A short letter takes the rest of its word (-S'rm -rf x', -iP/bin, -uroot) or else the next word, and an opt letter
// only the rest of its word; a long name, or a start of one (--chd), takes the text after its = or else the next word.
// A name typed in full wins over a longer one it starts, so plain lists the names without a value that start one with
// a value (sudo --login, not --login-class).
export const option = (t, spec) => {
  if (!spec) return
  const l = /^--([^=]+)(?:=([\s\S]*))?$/.exec(t)
  if (l) {
    const name = !spec.plain?.includes(l[1]) && spec.long?.find(n => n.startsWith(l[1]))
    return name && { name, value: l[2] }
  }
  if (!/^-[^-]/.test(t)) return
  for (let k = 1; k < t.length; k++) {
    if (spec.opt?.includes(t[k])) return { name: t[k], value: t.slice(k + 1) }
    if (spec.short?.includes(t[k])) return { name: t[k], value: t.slice(k + 1) || undefined }
  }
}
// One flag word f of wrapper a, for the scans that read a command's exact words (secret-scan), with w the
// words after it: false when the words after it cannot be read (an env flag other than -i, -- and -u, a long name not
// typed in full, or a flag shape no wrapper takes without a value), else true once the flag's value word is off w.
// A flag whose value is a command line (script -c) gives that value as split, a word.
export function wrapperFlag(a, f, w) {
  if (a === 'env' && !/^(-i|--|-u|--unset)$/.test(f.t)) return false;
  const o = option(f.t, WRAPPERS[a]);
  const full = o && (!f.t.startsWith('--') || f.t === `--${o.name}` || f.t.startsWith(`--${o.name}=`));
  if (full && WRAPPERS[a].split?.includes(o.name)) return { split: o.value === undefined ? w.shift() ?? { t: '', dyn: false } : { ...f, t: o.value } };
  if (full) {
    if (o.value === undefined) w.shift();
    return true;
  }
  // A plain long name, typed in full, takes no value (chrt --fifo 10 x reads as chrt -f 10 x; #348).
  return /^-[A-Za-z]+$|^-\d+$|^-[oie]\w+$|^--$/.test(f.t) || !!WRAPPERS[a]?.plain?.includes(f.t.slice(2));
}
// The words a wrapper's command-line value (script -c 'x') stands for: the shell that runs it, or, when a substitution
// builds it, that word as the program (its text is not in t).
export const splitWords = (v, w) => (v.sub ? [v, ...w] : [{ t: 'sh', dyn: false, src: 'sh' }, { t: '-c', dyn: false, src: '-c' }, v]);

// Shell words that may come before a command (then git …, ! gh …); time is a wrapper, with its own flags (time -p, #337).
export const KEYWORDS = /^(if|then|elif|else|do|while|until|!)$/
// How many pos words a wrapper reads off w: none when posIf says the word is not one (chrt -o x runs x, no priority).
export const posWords = (spec, w) => (spec?.pos && (!spec.posIf || (w[0] && (w[0].dyn || spec.posIf.test(w[0].t)))) ? spec.pos : 0)
// The command a segment's words run, for the scans that read its exact words (secret-scan), one loop so a wrapper fix
// lands once (#340): ( { ) }, keywords, leading assignments and the wrappers (with their flags
// and pos words) taken off the front. set(x, env) takes each assignment, a leading NAME=value or (env true) a word env
// reads as one, and answers false when the scan cannot follow it. Gives { uncertain: true } for a word it cannot read
// (an unknown wrapper flag, set's false), else { w, assigned: only assignments ran, wide: through script or busybox,
// which the secret scan still scans in full (#332) }. command -v names a program and runs none: { w: [] }.
export function skipWrapper(words, set) {
  const w = words.map((x) => ({ ...x }))
  while (w.length && (/^[({]+$/.test(w[0].t) || (KEYWORDS.test(w[0].t) && !w[0].dyn))) w.shift()
  if (w[0]) w[0].t = w[0].t.replace(/^[({]+/, '')
  while (w.length && /^[)}]+$/.test(w.at(-1).t)) w.pop()
  if (w.length) w.at(-1).t = w.at(-1).t.replace(/[)}]+$/, '')
  let assigned = false
  let wrapped = false
  let wide = false
  for (;;) {
    const a = MAYBE_WIN && !w[0]?.dyn ? progName(w[0]?.t ?? '') : w[0]?.t ?? ''
    if (leadAssign(w[0], wrapped)) {
      if (!set(w[0], false)) return { uncertain: true }
      assigned = true
      w.shift()
    } else if (Object.hasOwn(WRAPPERS, a) && !WRAPPERS[a]?.runner && !w[0].dyn) {
      if (a === 'command' && /^-[vV]$/.test(w[1]?.t ?? '')) return { w: [] }
      wide ||= a === 'script' || a === 'busybox'
      // time is a reserved word: the words after it are read as at the start of a command.
      wrapped ||= a !== 'time'
      w.shift()
      if (a === 'rtk' && w[0]?.t === 'proxy') w.shift()
      while (w[0]?.t.startsWith('-') || (a === 'env' && envSets(w[0]))) {
        const f = w.shift()
        if (a === 'env' && envSets(f)) {
          if (!set(f, true)) return { uncertain: true }
          continue
        }
        const r = wrapperFlag(a, f, w)
        if (!r) return { uncertain: true }
        if (r.split) return { w: splitWords(r.split, w), wide }
      }
      w.splice(0, posWords(WRAPPERS[a], w))
    } else return { w, assigned: assigned && !w.length, wide }
  }
}
// The -c string of a shell's words (w[0] the shell): the first word after its options once a -c is among them, as the
// shell reads it (bash -c -e 'x', bash -c -o pipefail 'x', sh -c -- 'x' run x; #338). Undefined when no -c comes
// before it or an option word holds an expansion; in bash deploy.sh -c prod the -c is the script's argument.
export function shellBody(w) {
  let c = false
  for (let i = 1; i < w.length; i++) {
    const x = w[i]
    if (!x.dyn && (x.t === '--' || x.t === '-')) return c ? w[i + 1] : undefined
    // -o and -O take the next word, also at the end of a bundle (bash -c -eo pipefail 'x').
    if (!x.dyn && /^[-+]\w*[oO]$/.test(x.t)) { c ||= /^-\w*c/.test(x.t); i++ }
    else if (!x.dyn && /^-\w*c\w*$/.test(x.t)) c = true
    else if (x.dyn || !/^[-+]/.test(x.t)) return c ? x : undefined
  }
}
// The names a command sets from text the line does not show, which, run as its program ($x push), may be any program
// (#334, #338): NAME=$(…) or a NAME= from a name already so set (isBuilt), the name of a for or select over such a
// word, and every name read, mapfile (readarray) or printf -v sets (its input is any text: read x < <(echo gi''t),
// printf -v x %s gi''t; #347).
export function boundNames(w, isBuilt) {
  // In order, so a later assignment of the same command sees an earlier one (x=$(…) y=$x).
  const names = []
  const from = (x) => x.sub || isBuilt(x) || usedNames(x).some((n) => names.includes(n))
  for (const x of w) if (x.assign && from(x)) names.push(/^[A-Za-z_]\w*/.exec(x.t)[0])
  const h = w.filter((x) => x.dyn || !(KEYWORDS.test(x.t) || x.assign))
  // builtin printf -v x, command read x bind as the bare builtin does.
  while (h.length > 1 && !h[0].dyn && /^(builtin|command)$/.test(h[0].t)) h.shift()
  const cmd = h[0]?.dyn ? '' : h[0]?.t
  // A name, or an array element (a[0]) binding its array.
  const name = (x) => x && !x.dyn && /^[A-Za-z_]\w*(\[[^\]]*\])?$/.test(x.t) && /^\w+/.exec(x.t)[0]
  if (/^(for|select)$/.test(cmd) && name(h[1]) && h[2]?.t === 'in' && h.slice(3).some(from)) names.push(name(h[1]))
  if (cmd === 'read') names.push(...h.slice(1).map(name).filter(Boolean))
  if (/^(mapfile|readarray)$/.test(cmd)) {
    // -d -n -O -s -u -C -c take a value, attached or the next word; the array is the first other word, else MAPFILE.
    let k = 1
    while (h[k] && /^-/.test(h[k].t) && !h[k].dyn) k += /^-[tdnOsuCc]*[dnOsuCc]$/.test(h[k].t) ? 2 : 1
    names.push(name(h[k]) || 'MAPFILE')
  }
  if (cmd === 'printf') {
    const v = h.findIndex((x, i) => i && !x.dyn && /^-v/.test(x.t))
    const n = name(v > 0 && (h[v].t === '-v' ? h[v + 1] : { t: h[v].t.slice(2), dyn: false }))
    if (n) names.push(n)
  }
  return names
}
// The names a word expands ($x, ${x}, ${a[0]}, ${x:-y}), for the scans that follow a name run as a program.
export const usedNames = (x) => [...(x.src ?? x.t).matchAll(/\$(?:\{([A-Za-z_]\w*)[^}]*\}|([A-Za-z_]\w*))/g)].map((m) => m[1] ?? m[2])

// A here-document's delimiter word from i (after << or <<-), read as the shell reads it: quotes and backslashes
// dropped, and any of them makes its text literal (quoted: no $(…) runs in it). end: the index after the word.
// <<$'EOF' ends at EOF; <<$"EOF" ends at EOF in bash and sh and at $EOF in zsh (alt), so the first of the two ends it (#1201).
function delimiter(line, i) {
  while (/[ \t]/.test(line[i] ?? '')) i++;
  let word = '';
  let alt = ''; // zsh's reading, kept beside word: it differs only by the $ of each $"
  let quoted = false;
  const add = (t, z = t) => {
    word += t;
    alt += z;
  };
  for (; i < line.length && !/[\s;&|<>()]/.test(line[i]); i++) {
    const ch = line[i];
    if (ch === '$' && line[i + 1] === "'") {
      quoted = true;
      const [t, e] = ansiC(line, i + 2);
      add(t);
      i = e;
    } else if (ch === '$' && line[i + 1] === '"') add('', '$');
    else if (ch === '\\') {
      quoted = true;
      add(line[++i] ?? '');
    } else if (ch === "'" || ch === '"') {
      quoted = true;
      const e = line.indexOf(ch, i + 1);
      add(line.slice(i + 1, e < 0 ? line.length : e));
      i = e < 0 ? line.length : e;
    } else add(ch);
  }
  return { word, alt, quoted, end: i };
}
const ends = (text, h) => [h.word, h.alt].includes(h.strip ? text.replace(/^\t+/, '') : text);
// The index of the newline that ends here-document h's delimiter line, its text starting after the newline at k (or
// the line's end when no such line comes).
function docEnd(line, k, h) {
  for (let j = k + 1; ; ) {
    const e = line.indexOf('\n', j);
    const text = line.slice(j, e < 0 ? line.length : e);
    if (ends(text, h) || e < 0) return e < 0 ? line.length : e;
    j = e + 1;
  }
}

// The index of the ), ` or } (a funsub's) that closes a substitution whose text starts at i (or the line's end), read as the shell
// reads it: quotes, escapes, comments, nested substitutions, $(( )) and case patterns end nothing, and here-document
// text is skipped (a << in quotes or in $(( )) opens none).
export function subEnd(line, i, close) {
  const docs = [];
  let d = 0;
  let cases = 0;
  const s0 = i;
  const starts = (j) => j === 0 || /[\s;&|()`]/.test(line[j - 1]);
  const word = (j, w) => starts(j) && line.startsWith(w, j) && !/[\w=-]/.test(line[j + w.length] ?? '');
  // A command word: first in the substitution, or after ; & | ( a newline or a keyword that starts a command.
  const command = (j) => {
    const back = line.slice(s0, j).replace(/[ \t]+$/, '');
    return !back || /[;&|(\n]$/.test(back) || /(^|[\s;&|(])(do|then|else|elif|if|while|until|\{|!)$/.test(back);
  };
  // case starts a statement only as a command word with an in after its subject (grep -c case f is a word).
  const isCase = (j) => word(j, 'case') && command(j) && /^case[ \t]+(?:"[^"]*"|'[^']*'|[^\s;&|()])+[ \t\n]+in(?=[\s;]|$)/.test(line.slice(j));
  for (; i < line.length; i++) {
    const ch = line[i];
    // A funsub's } ends it only as a command word (${ echo ${x}; }, #1029).
    if (ch === close && (close === '`' || (d === 0 && !cases && (close !== '}' || command(i))))) return i;
    if (ch === '\\') i++;
    // An ANSI-C $'…' ends at a quote no backslash escapes ($'it\'s )', #826).
    else if (ch === '$' && line[i + 1] === "'") for (i += 2; i < line.length && line[i] !== "'"; i++) i += line[i] === '\\' ? 1 : 0;
    else if (ch === "'") i = line.indexOf("'", i + 1) < 0 ? line.length : line.indexOf("'", i + 1);
    else if (ch === '"') {
      for (i++; i < line.length && line[i] !== '"'; i++) {
        if (line[i] === '\\') i++;
        else if (close === '}' && funsub(line, i) >= 0) i = subEnd(line, funsub(line, i), '}');
        else if (line.startsWith('$((', i)) i = math(line, i).end;
        else if (line.startsWith('$(', i)) i = subEnd(line, i + 2, ')');
        else if (line[i] === '`' && close !== '`') i = subEnd(line, i + 1, '`');
      }
    } else if (close === '}' && funsub(line, i) >= 0) i = subEnd(line, funsub(line, i), '}');
    // A funsub nested in a funsub ends nothing of it (Gemini review); in a $( ) or ` ` the ends are read as without it.
    else if (line.startsWith('$((', i)) i = math(line, i).end;
    else if (line.startsWith('$(', i)) i = subEnd(line, i + 2, ')');
    else if (ch === '`') i = subEnd(line, i + 1, '`');
    // A comment in a ` ` substitution ends at its closing backquote: the shell finds that one first (#826).
    else if (ch === '#' && starts(i)) while (i + 1 < line.length && line[i + 1] !== '\n' && !(close === '`' && line[i + 1] === '`')) i++;
    else if (ch === '(') d++;
    else if (ch === ')') d ? d-- : 0; // a case pattern's ), with no ( before it
    else if (isCase(i)) cases++;
    else if (cases && word(i, 'esac') && command(i)) cases--;
    else if (line.startsWith('<<', i)) {
      // <<< has no delimiter word (delimiter stops at <), so a here-string adds no document.
      const strip = line[i + 2] === '-';
      const h = delimiter(line, i + 2 + strip);
      if (h.word) docs.push({ ...h, strip });
      i = h.end - 1;
    } else if (ch === '\n' && docs.length) for (const h of docs.splice(0)) i = docEnd(line, i, h);
  }
  return line.length;
}
// The index of the last ) of a $(( )) at i (or the line's end), past nested ( ), $(( )), $( ) and ` `: a )) that
// closes a $( ) inside ends nothing ($(( $(echo 1))), #1006). subs gets [from, to) of each $( ), ` ` and funsub inside, the
// commands the shell runs there. sub: a ) that ends it alone, not as )), makes it a $( ( … ) ) that ends at end, as sh,
// bash and zsh read $((cmd) | tr) or $(( 1 ) ). Each $(( of a line is read once: nested ones read again at every level
// took exponential time (24 levels, 16 s). unsure: a quote, a backslash (a backslash-newline can join $ and ( ), a
// backquote (inside ` ` the shell ends at it first) or a ${ } holding ( ), or a $ (a nested ${ } can hide its })
// before the end, which sh, bash and zsh read differently there ($((echo "))"; cmd) ) runs cmd in bash, $(( 0${a:+))} #
// $(cmd) )) runs cmd in zsh; Gemini review), so the end read here may not be the shell's; or a funsub. A quote, backslash
// or backquote in a ${ } needs no clause of its own: the loop reaches it before any end, since an end inside the ${ } is a
// ) the class marks (#1029).
// bash 5.3's and ksh93's ${ cmd; } and ${| cmd; } run cmd; bash 3.2, zsh and dash refuse them (measured, #1029). The
// index where the command of the one at k starts, or -1: backslash-newlines inside ${ are joined first, as the shell joins
// them ($\<newline>{ cmd; } is one too, master review). shellWords reads the command as its own, like $( ), and marks the
// command holding it unsure, since the shells that do not run it read other ends there.
// The index after the backslash-newlines at j, which the shell joins away. In a ` ` substitution's text \\ is one \ when
// it runs, so \\<newline> joins there too (Gemini review).
const joined = (line, j, tick) => (line.startsWith('\\\n', j) ? joined(line, j + 2, tick) : tick && line.startsWith('\\\\\n', j) ? joined(line, j + 3, tick) : j);
export function funsub(line, k, tick = false) {
  const skip = (j) => joined(line, j, tick);
  if (line[k] !== '$' || line[skip(k + 1)] !== '{') return -1;
  const j = skip(skip(k + 1) + 1);
  return /[\s|]/.test(line[j]) ? j + (line[j] === '|') : -1;
}
let memo = { line: '', at: new Map() };
function math(line, i) {
  if (memo.line !== line) memo = { line, at: new Map() };
  if (memo.at.has(i)) return memo.at.get(i);
  const r = { end: line.length, subs: [], sub: false, unsure: false };
  let d = 0;
  for (let j = i + 3; j < line.length; j++) {
    if (`'"\\\``.includes(line[j]) || funsub(line, j) >= 0 || (line.startsWith('${', j) && /^[^}]*[()$]/.test(line.slice(j + 2)))) r.unsure = true;
    // A # where a comment can start (not 16#ff, $# or ${#x}): sh reads $(( # ((<newline>true ) ); cmd as $( ( ) ), so
    // ( ) in it count for nothing and cmd runs (Gemini review; after ; & | ) too).
    if (line[j] === '#' && !/[\w${]/.test(line[j - 1])) r.unsure = true;
    // A funsub's command is read as well; the end is still read as without it, so it hides nothing (Gemini review).
    if (funsub(line, j) >= 0) r.subs.push([funsub(line, j), subEnd(line, funsub(line, j), '}')]);
    if (line[j] === '\\') j++;
    else if (line.startsWith('$((', j)) {
      const m = math(line, j);
      if (m.sub) r.subs.push([j + 2, m.end]);
      else for (const s of m.subs) r.subs.push(s);
      r.unsure ||= m.unsure;
      j = m.end;
    } else if (line[j] === '`' || line.startsWith('$(', j)) {
      const tick = line[j] === '`';
      const from = j + (tick ? 1 : 2);
      j = subEnd(line, from, tick ? '`' : ')');
      r.subs.push([from, j, tick]);
    } else if (line[j] === '(') d++;
    else if (line[j] === ')' && d) d--;
    else if (line[j] === ')') {
      if (line[j + 1] === ')') r.end = j + 1;
      else Object.assign(r, { end: subEnd(line, i + 2, ')'), subs: [], sub: true });
      break;
    }
  }
  // Read to the line's end without its end: whatever the shell runs after its own end is hidden here.
  if (r.end === line.length && !r.sub) r.unsure = true;
  memo.at.set(i, r);
  return r;
}

// tick: line is (inside) a ` ` substitution's text, which the shell unescapes before it runs it. seen: where the
// substitutions already read start, on the whole line.
export function shellWords(line, depth = 0, offset = 0, tick = false, seen = new Set()) {
  const out = [];
  // Each substitution is read once, by the first reading that reaches it: a funsub's and the text around it both reach
  // those inside it, and read again at every level they took exponential time (Gemini review). Once as a ` ` text and once
  // not, and once per end, at most: a reading that misses the ` ` around it, or ends it early, must not stop the one that
  // reads it whole (Gemini review).
  const read = (a, b, t) => {
    const key = `${offset + a}:${offset + b}${t ? '`' : ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    for (const sub of shellWords(line.slice(a, b), depth + group + 1, offset + a, t, seen)) out.push({ ...sub, inSub: true });
  };
  let cur;
  let word = null;
  let q = '';
  let next = '';
  let heredocs = [];
  let group = 0;
  let k = 0;
  // Of the open word: from, where it starts; lit, only plain unquoted characters so far; eq, its first unquoted = is
  // behind.
  let from = 0;
  let lit = true;
  let eq = false;
  const at = () => {
    if (!word) {
      word = { t: '', dyn: false };
      from = k;
      lit = true;
      eq = false;
    }
    return word;
  };
  // Quoting, an escape or an expansion: before the first = it ends the literal name, after it an unquoted
  // expansion splits.
  const mark = (expands) => {
    at();
    lit &&= eq;
    if (expands && !q && eq) word.split = true;
  };
  // tick: the command is (inside) a ` ` substitution's text, unescaped before it runs.
  const open = (piped) => (cur = { w: [], out: [], piped, here: false, body: '', raw: '', start: 0, end: 0, depth: depth + group, tick });
  const end = () => {
    if (word) word.src = line.slice(from, k);
    if (word && next === 'here') cur.body += `${word.t}\n`;
    else if (word && next === 'out') cur.out.push(word);
    else if (word && next !== 'skip') cur.w.push(word);
    if (word) next = '';
    word = null;
  };
  const cut = (piped = false) => {
    end();
    next = '';
    // env expands ${NAME} in its -S string itself, so quotes do not make that text literal (env -S '${X} push', #1201).
    const env = cur.w.findIndex((x) => /(?:^|\/)env$/.test(x.t));
    if (env >= 0) cur.w.forEach((x, i) => {
      const split = /^(?:-[a-zA-Z]*S|--s)/;
      if (i > env && x.t.includes('${') && (split.test(x.t) || (i > env + 1 && split.test(cur.w[i - 1].t)))) x.dyn = true;
    });
    // unsure: the command holds a $(( )) the shells may end in different places, in any word (a < target too), or a
    // funsub.
    if (cur.w.length || cur.here || cur.out.length || cur.unsure) {
      cur.start += offset;
      cur.end += offset;
      out.push(cur);
    }
    open(piped);
  };
  open(false);
  for (; k < line.length; k++) {
    const c = line[k];
    // A backslash-newline between $ and ( joins them, in double quotes too, as the shell reads it: $\<newline>( is $(
    // (#1034). Read on from the last newline, so the substitution below sees its ( next.
    if (c === '$' && q !== "'") {
      const j = joined(line, k + 1, tick);
      if (j > k + 1 && line[j] === '(') k = j - 1;
    }
    const two = line.slice(k, k + 2);
    // A funsub runs its command as its own, as a $( ) does, so that is read too; the text around it, and every end, is
    // read as without it, so where the shells end it elsewhere ("${ x" ; cmd) nothing is hidden (Gemini review). In a ` `
    // substitution's text the shell turns \$ into $ before it runs it, so a \${ cmd; } runs there too (#1029).
    const fun = q === "'" ? -1 : funsub(line, k, tick) >= 0 ? funsub(line, k, tick) : tick && c === '\\' ? funsub(line, k + 1, tick) : -1;
    if (fun >= 0) {
      read(fun, subEnd(line, fun, '}'), tick);
      cur.unsure = true;
    }
    if (q === "'") {
      if (c === "'") q = '';
      else at().t += c;
    } else if (c === '\\' && k + 1 < line.length) {
      if (line[k + 1] === '\n') k++;
      else {
        mark(false);
        if (q === '"' && !'"\\$`'.includes(line[k + 1])) at().t += c;
        at().t += line[++k];
      }
    } else if (!q && two === "$'") {
      const [t, j] = ansiC(line, k + 2);
      mark(false);
      at().t += t;
      k = j;
    } else if (two === '$(' && line[k + 2] === '(' && !math(line, k).sub) {
      const { end: j, subs } = math(line, k);
      // A $( ) or ` ` inside runs as its own command, as one outside does (#1006).
      for (const [a, b, t] of subs) read(a, b, tick || t);
      mark(true);
      at().dyn = true;
      at().t += line.slice(k, j + 1);
      if (math(line, k).unsure) cur.unsure = true;
      k = j;
    } else if (c === '`' || ((c === '$' || (!q && (c === '<' || c === '>'))) && line[k + 1] === '(')) {
      const from = k + (c === '`' ? 1 : 2);
      const j = subEnd(line, from, c === '`' ? '`' : ')');
      // inSub: the shell uses its output as words or a script file, like a pipe's (delete-match keeps a printed literal there).
      read(from, j, tick || c === '`');
      mark(true);
      at().dyn = true;
      at().sub = true;
      if (line.startsWith('$((', k) && math(line, k).unsure) cur.unsure = true; // a $(( read as $( ( ) )
      // Before the word's first =, so the shell reads no assignment there ($(echo git push -o)X=1 is the program, #319).
      if (!word.t.includes('=')) word.pre = true;
      k = j;
    } else if (q === '"') {
      if (c === '"') q = '';
      else {
        // A $ right before the closing quote is a plain $ (pkill -f "x$", #1201). No other one is let off: zsh expands "$=" too.
        if (c === '$' && line[k + 1] !== '"') at().dyn = true;
        at().t += c;
      }
    } else if (c === "'" || c === '"') {
      mark(false);
      q = c;
    } else if (c === '#' && !word) {
      while (k + 1 < line.length && line[k + 1] !== '\n') k++;
    } else if (c === '\n') {
      cut();
      // Here-documents opened on this line: their text runs to the delimiter line.
      for (const h of heredocs) {
        for (let j = k + 1; ; ) {
          const e = line.indexOf('\n', j);
          const text = line.slice(j, e < 0 ? line.length : e);
          if (ends(text, h) || e < 0) {
            h.cmd.body += line.slice(k + 1, e < 0 && !ends(text, h) ? line.length : j);
            k = e < 0 ? line.length : e;
            break;
          }
          j = e + 1;
        }
      }
      heredocs = [];
    } else if (two === '&&' || two === '||' || two === ';;') {
      cut();
      k++;
    } else if (two === '|&') {
      cut(true);
      k++;
    } else if (c === '|') cut(true);
    else if (c === ';' || (c === '&' && line[k + 1] !== '>')) cut();
    else if (c === '(' || c === ')') {
      cut();
      group = Math.max(0, group + (c === '(' ? 1 : -1));
      cur.depth = depth + group;
    } else if (two === '<<') {
      end();
      cur.here = true;
      const strip = line[k + 2] === '-';
      const string = line[k + 2] === '<';
      k += string || strip ? 2 : 1;
      if (string) next = 'here';
      else {
        const h = delimiter(line, k + 1);
        if (h.word) {
          heredocs.push({ ...h, strip, cmd: cur });
          cur.hereQuoted = h.quoted && cur.hereQuoted !== false; // 'EOF', "E"OF or \EOF: the text runs no $(…)
          k = h.end - 1;
        }
      }
    } else if (c === '>' || c === '<' || (c === '&' && line[k + 1] === '>')) {
      if (word && /^\d+$/.test(word.t) && !word.dyn) word = null;
      else end();
      if (c === '<') next = 'skip';
      else {
        if (c === '&') k++;
        while (line[k + 1] === '>' || line[k + 1] === '|') k++;
        if (line[k + 1] === '&' && /[\d-]/.test(line[k + 2] ?? '')) {
          k++;
          while (/[\d-]/.test(line[k + 1] ?? '')) k++;
        } else {
          if (line[k + 1] === '&') k++;
          next = 'out';
        }
      }
    } else if (/\s/.test(c)) end();
    else {
      if (c === '$') {
        // A lone or trailing $ ($, $"…") expands to nothing new, so it splits nothing.
        mark(/[\w{@*#?$!-]/.test(line[k + 1] ?? ''));
        at().dyn = true;
      }
      if (c === '=' && (at(), !eq)) {
        eq = true;
        word.assign = lit && /^[A-Za-z_]\w*(\[[^\]]*\])?\+?$/.test(word.t);
      }
      if (c === '*' || c === '?' || c === '[') at().glob = true;
      if (c === '{') at().br = true;
      at().t += c;
    }
    // A command starts at its first word or redirect; until then its span moves along.
    if (!word && !q && !cur.w.length && !cur.out.length && !cur.here && !next) cur.start = k + 1;
    cur.end = k + 1;
    cur.raw = line.slice(cur.start, cur.end);
  }
  cut();
  return out;
}
