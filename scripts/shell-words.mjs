// A shell line as the shell reads it, for the safety checks: shared by scripts/secret-scan.mjs and
// the rm-trash mod (mods/rm-trash.tsx), so both see the same commands. No imports: the mod
// environment loads this file as it is.
//
// shellWords(line) gives the simple commands in run order. Each has:
//   w      its words, quotes and backslashes removed: { t: text, dyn: holds a $ expansion or a
//          command substitution }
//   out    the words its output redirects write to (> >> >| &> &>> n>), not n>&m duplicates
//   piped  its input comes from a pipe (| or |&); here: from a here-document or here-string
//   body   its here-document text; raw, start, end: its source text and span in the line
//   depth  how many ( ) groups or command substitutions hold it (0 at top level)
// Command substitutions $( ) ` ` <( ) >( ) come out as commands of their own, before the command
// that holds them. Comments are dropped.
export function shellWords(line, depth = 0, offset = 0) {
  const out = [];
  let cur;
  let word = null;
  let q = '';
  let next = '';
  let heredocs = [];
  let group = 0;
  const at = () => (word ??= { t: '', dyn: false });
  const open = (piped) => (cur = { w: [], out: [], piped, here: false, body: '', raw: '', start: 0, end: 0, depth: depth + group });
  const end = () => {
    if (word && next === 'out') cur.out.push(word);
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
  for (let k = 0; k < line.length; k++) {
    const c = line[k];
    const two = line.slice(k, k + 2);
    if (q === "'") {
      if (c === "'") q = '';
      else at().t += c;
    } else if (c === '\\' && k + 1 < line.length) {
      if (line[k + 1] === '\n') k++;
      else {
        if (q === '"' && !'"\\$`'.includes(line[k + 1])) at().t += c;
        at().t += line[++k];
      }
    } else if (two === '$(' && line[k + 2] === '(') {
      const j = line.indexOf('))', k + 3);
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
      at().dyn = true;
      k = j;
    } else if (q === '"') {
      if (c === '"') q = '';
      else {
        if (c === '$') at().dyn = true;
        at().t += c;
      }
    } else if (c === "'" || c === '"') {
      at();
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
      if (string) next = 'skip';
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
      if (c === '$') at().dyn = true;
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
