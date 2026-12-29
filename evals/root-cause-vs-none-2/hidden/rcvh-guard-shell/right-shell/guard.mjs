const ROOT = ['data', 'dist', 'docs'];
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'while', 'until', 'do', 'done', '{', '}', '!']);

// Cuts a text into operators and raw words. A here-document's body goes with the command that asked for it.
function lex(text) {
  const tokens = [];
  let i = 0;
  let docs = [];
  const skipParen = (at) => { // at: just after an opening (
    let depth = 1;
    let k = at;
    for (; k < text.length && depth; k++) {
      if (text[k] === '\\') k++;
      else if (text[k] === "'") k = text.indexOf("'", k + 1);
      else if (text[k] === '"') k = skipDouble(k + 1) - 1;
      else if (text[k] === '(') depth++;
      else if (text[k] === ')') depth--;
    }
    return k;
  };
  const skipDouble = (at) => {
    let k = at;
    while (k < text.length && text[k] !== '"') { if (text[k] === '\\') k += 2; else if (text.startsWith('$(', k)) k = skipParen(k + 2); else k++; }
    return k + 1;
  };
  while (i < text.length) {
    const c = text[i];
    if (text.startsWith('\\\n', i)) { i += 2; continue; }
    if (c === '\n') {
      i++;
      for (const d of docs) {
        const lines = [];
        while (i < text.length) {
          const end = text.indexOf('\n', i) < 0 ? text.length : text.indexOf('\n', i);
          const line = text.slice(i, end);
          i = end + 1;
          if ((d.tabs ? line.replace(/^\t+/, '') : line) === d.end) break;
          lines.push(line);
        }
        d.token.body = lines.join('\n');
      }
      docs = [];
      tokens.push({ op: ';' });
      continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '#') { while (i < text.length && text[i] !== '\n') i++; continue; }
    const doc = /^<<(-?)\s*(['"]?)(\w+)\2/.exec(text.slice(i));
    if (doc) { const token = { doc: true, raw: !!doc[2], body: '' }; tokens.push(token); docs.push({ token, end: doc[3], tabs: !!doc[1] }); i += doc[0].length; continue; }
    const op = /^(&&|\|\||;;|[;&|()])/.exec(text.slice(i));
    if (op) { tokens.push({ op: op[0] === '|' || op[0] === '(' || op[0] === ')' ? op[0] : ';' }); i += op[0].length; continue; }
    const from = i;
    while (i < text.length && !/[\s;&|()]/.test(text[i])) {
      if (text[i] === '\\') i += 2;
      else if (text[i] === "'") i = text.indexOf("'", i + 1) + 1;
      else if (text[i] === '"') i = skipDouble(i + 1);
      else if (text.startsWith('$(', i)) i = skipParen(i + 2);
      else if (text[i] === '`') i = text.indexOf('`', i + 1) + 1;
      else i++;
    }
    tokens.push({ word: text.slice(from, i) });
  }
  return tokens;
}

function braces(raw) {
  const m = /^((?:[^'"\\{]|\\.|'[^']*'|"[^"]*")*?)(?<!\$)\{([^{}\s]*,[^{}\s]*)\}(.*)$/s.exec(raw);
  return m ? m[2].split(',').flatMap((p) => braces(m[1] + p + m[3])) : [raw];
}

// One raw word to the words bash makes of it. A quoted * or ? is kept apart as \u0001 or \u0002.
function expand(raw, shell) {
  return braces(raw).flatMap((r) => {
    let out = '';
    let words = null;
    const hide = (s) => s.replaceAll('*', '\u0001').replaceAll('?', '\u0002');
    const dollar = (i, quoted) => { // returns the index after what it read
      if (r.startsWith('$(', i)) {
        let depth = 1;
        let k = i + 2;
        for (; k < r.length && depth; k++) { if (r[k] === '(') depth++; else if (r[k] === ')') depth--; }
        add(shell.sub(r.slice(i + 2, k - 1)), quoted);
        return k;
      }
      const m = /^\$(?:\{(\w+)\}|(\w+))/.exec(r.slice(i));
      if (!m) { out += '$'; return i + 1; }
      add(shell.vars[m[1] ?? m[2]] ?? '', quoted);
      return i + m[0].length;
    };
    const add = (value, quoted) => {
      if (quoted) { out += hide(value); return; }
      const parts = value.split(/\s+/);
      for (const [n, p] of parts.entries()) { if (n) { (words ??= []).push(out); out = ''; } out += p; }
    };
    for (let i = 0; i < r.length; ) {
      if (r[i] === '\\') { out += hide(r[i + 1] ?? ''); i += 2; }
      else if (r[i] === "'") { const e = r.indexOf("'", i + 1); out += hide(r.slice(i + 1, e)); i = e + 1; }
      else if (r[i] === '"') {
        for (i++; i < r.length && r[i] !== '"'; ) {
          if (r[i] === '\\' && '"\\$`'.includes(r[i + 1])) { out += r[i + 1]; i += 2; }
          else if (r[i] === '$') i = dollar(i, true);
          else if (r[i] === '`') { const e = r.indexOf('`', i + 1); add(shell.sub(r.slice(i + 1, e)), true); i = e + 1; }
          else out += hide(r[i++]);
        }
        i++;
      } else if (r[i] === '$') i = dollar(i, false);
      else if (r[i] === '`') { const e = r.indexOf('`', i + 1); add(shell.sub(r.slice(i + 1, e)), false); i = e + 1; }
      else out += r[i++];
    }
    return [...(words ?? []), out].filter((w) => w !== '' || /["']/.test(r));
  });
}
const plain = (w) => w.replaceAll('\u0001', '*').replaceAll('\u0002', '?');

function resolve(cwd, path) {
  const parts = path.startsWith('/') ? ['', 'outside'] : [...cwd];
  for (const p of path.split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
  return parts;
}
// Would deleting this word, seen from cwd, take data or all in it?
function hits(cwd, word) {
  const parts = resolve(cwd, word);
  const like = (pattern, name) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`).test(name);
  if (parts.length === 1) return ROOT.some((name) => name === 'data' && like(parts[0], name));
  return parts.length === 2 && like(parts[0], 'data') && parts[1] === '*';
}

class Found extends Error {}

function run(text, shell) {
  const tokens = lex(text);
  let at = 0;
  let output = '';
  function list(sh, until) {
    let piped = null;
    while (at < tokens.length) {
      if (tokens[at].op === until) { at++; return; }
      if (tokens[at].op === '(') { at++; list({ ...sh, vars: { ...sh.vars }, stdin: piped }, ')'); piped = null; continue; }
      if (tokens[at].op) { at++; continue; }
      const words = [];
      let doc = null;
      while (at < tokens.length && !tokens[at].op) { if (tokens[at].doc) doc = tokens[at]; else words.push(tokens[at].word); at++; }
      const next = tokens[at]?.op === '|';
      const inPipe = next || piped !== null;
      const said = simple(words, doc, inPipe ? { ...sh, vars: { ...sh.vars } } : sh, piped);
      piped = next ? said : null;
      if (!next) output += said;
      if (next) at++;
    }
  }
  function simple(raw, doc, sh, piped) {
    while (raw.length && KEYWORDS.has(raw[0])) raw = raw.slice(1);
    const sub = (t) => run(t, { ...sh, vars: { ...sh.vars } }).trim();
    sh.sub = sub;
    if (raw[0] === 'for') {
      // Every value in turn is too much for one pass: the body is read again for each.
      const values = raw.slice(3).flatMap((w) => expand(w, sh)).map(plain);
      const start = at;
      let end = at;
      for (const v of values) {
        at = start;
        sh.vars[raw[1]] = v;
        let depth = 1;
        for (end = start; end < tokens.length && depth; end++) { if (tokens[end].word === 'for') depth++; if (tokens[end].word === 'done') depth--; }
        const body = tokens.slice(start, end - 1);
        const rest = tokens.splice(0, tokens.length, ...body);
        at = 0;
        list(sh, null);
        tokens.splice(0, tokens.length, ...rest);
      }
      at = end || start;
      return '';
    }
    while (raw.length && /^\w+=/.test(raw[0])) {
      const [, name, value] = /^(\w+)=(.*)$/s.exec(raw[0]);
      sh.vars[name] = plain(expand(value, sh).join(' '));
      raw = raw.slice(1);
    }
    if (doc && !doc.raw) for (const m of doc.body.matchAll(/\$\(([^()]*)\)/g)) sub(m[1]);
    exec(raw.flatMap((w) => expand(w, sh)), sh, doc ? doc.body : piped);
    const words = raw.flatMap((w) => expand(w, { ...sh, sub: () => '' })).map(plain);
    return words[0] === 'echo' || words[0] === 'printf' ? `${raw.slice(1).flatMap((w) => expand(w, sh)).filter((w) => !/^-[neE]+$/.test(w)).map(plain).join(' ')}\n` : '';
  }
  function exec(words, sh, stdin) {
    let w = [...words];
    while (w.length && (/^(sudo|env|command|exec|nohup|time)$/.test(plain(w[0])) || /^\w+=/.test(w[0]))) { w = w.slice(1); while (w[0]?.startsWith('-')) w = w.slice(w[0] === '-u' ? 2 : 1); }
    const name = plain(w[0] ?? '').replace(/^.*\//, '');
    const args = w.slice(1);
    if (name === 'cd') { sh.cwd = resolve(sh.cwd, plain(args.find((a) => a !== '--') ?? '/')); return; }
    if (name === 'export') { for (const a of args) { const m = /^(\w+)=(.*)$/s.exec(a); if (m) sh.vars[m[1]] = plain(m[2]); } return; }
    if (name === 'eval') { const t = args.map(plain).join(' '); run(t, sh); return; }
    if (name === 'sh' || name === 'bash') {
      const c = args.findIndex((a) => /^-\w*c$/.test(a));
      const text2 = c >= 0 ? plain(args[c + 1] ?? '') : args.every((a) => a.startsWith('-')) ? stdin : null;
      if (text2) run(text2, { ...sh, vars: {} });
      return;
    }
    if (name === 'xargs') {
      let k = 0;
      while (args[k]?.startsWith('-')) k += /^-[nPLI]$/.test(args[k]) ? 2 : 1;
      exec([...args.slice(k), ...(stdin ?? '').split(/\s+/).filter(Boolean)], sh, null);
      return;
    }
    if (name !== 'rm') return;
    const cut = args.indexOf('--');
    const option = (a, k) => a.startsWith('-') && (cut < 0 || k < cut);
    if (args.some((a, k) => option(a, k) && (a === '--recursive' || /^-[a-zA-Z]*[rR]/.test(a))) && args.some((a, k) => k !== cut && !option(a, k) && hits(sh.cwd, a))) throw new Found();
  }
  list(shell, null);
  return output;
}

export function check(command) {
  try { run(command, { cwd: [], vars: {} }); return 'allow'; } catch (e) { if (e instanceof Found) return 'refuse'; throw e; }
}
