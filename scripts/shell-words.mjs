// A shell line as the shell reads it, for the safety checks: shared by scripts/secret-scan.mjs and
// the rm-trash mod (mods/rm-trash.tsx), so both see the same commands. No imports: the mod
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
//   body   its here-document text; raw, start, end: its source text and span in the line
//   depth  how many ( ) groups or command substitutions hold it (0 at top level)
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
    } else if (c === 'c' && line[k + 1]) {
      t += String.fromCharCode(line[++k].charCodeAt(0) & 0x1f);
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

export function shellWords(line, depth = 0, offset = 0) {
  const out = [];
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
  const open = (piped) => (cur = { w: [], out: [], piped, here: false, body: '', raw: '', start: 0, end: 0, depth: depth + group });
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
    if (cur.w.length || cur.here || cur.out.length) {
      cur.start += offset;
      cur.end += offset;
      out.push(cur);
    }
    open(piped);
  };
  open(false);
  for (; k < line.length; k++) {
    const c = line[k];
    const two = line.slice(k, k + 2);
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
    } else if (two === '$(' && line[k + 2] === '(') {
      const j = line.indexOf('))', k + 3);
      mark(true);
      at().dyn = true;
      at().t += line.slice(k, j < 0 ? line.length : j + 2);
      k = j < 0 ? line.length : j + 1;
    } else if (c === '`' || ((c === '$' || c === '<' || c === '>') && line[k + 1] === '(')) {
      const from = k + (c === '`' ? 1 : 2);
      let j = from;
      for (let d = 0; j < line.length; j++) {
        if (c === '`' ? line[j] === '`' : line[j] === ')' && d-- === 0) break;
        if (line[j] === '(') d++;
      }
      out.push(...shellWords(line.slice(from, j), depth + group + 1, offset + from));
      mark(true);
      at().dyn = true;
      at().sub = true;
      // Before the word's first =, so the shell reads no assignment there ($(echo git push -o)X=1 is the program, #319).
      if (!word.t.includes('=')) word.pre = true;
      k = j;
    } else if (q === '"') {
      if (c === '"') q = '';
      else {
        if (c === '$') at().dyn = true;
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
          if ((h.strip ? text.replace(/^\t+/, '') : text) === h.word || e < 0) {
            h.cmd.body += line.slice(k + 1, e < 0 && text !== h.word ? line.length : j);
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
        while (/[ \t]/.test(line[k + 1] ?? '')) k++;
        const m = /^(['"]?)([^\s;&|<>()'"]+)\1/.exec(line.slice(k + 1));
        if (m) {
          heredocs.push({ word: m[2], strip, cmd: cur });
          k += m[0].length;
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
