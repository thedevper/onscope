#!/usr/bin/env node
// PreToolUse guard on Bash: a here-document that ends early is refused. The shell ends a here-document at the first
// line that equals its delimiter; when the body itself holds such a line (an inner here-document's end), every line
// after it runs as a command instead of being written. A session once wrote a file of shell samples with
// cat > samples.txt <<'EOF' … EOF; one sample was itself python3 - <<'EOF' … EOF, so the outer here-document closed
// early and the samples after it ran, one of them rm -rf ~, and a home folder was deleted.
//
// How (collisions, below): the text is read in shell order, and a command line equal to the delimiter of a
// here-document that already ended gives the early end away. A different delimiter inside a body is fine (cat > f
// <<'OUTER' … python3 - <<'EOF' … EOF … OUTER). A delimiter is the whole shell word with its quotes removed: E'O'F is
// EOF, EOF:1 is EOF:1. A lexer that reads the line as the shell does was tried and dropped: every << it took for an
// opener though the shell does not (${…}, $[…], ((…)), an array subscript) opened a false document that hid the real one.
// Threat model: a session's own careless here-document, written in one Bash call. It is not a sandbox: a here-document
// built at run time is not seen, and a <<WORD in a comment or quotes with an end line after it counts as a document (a
// false refusal at worst).
import { fileURLToPath } from 'node:url';
import { guardLog } from './lib/guard-log.mjs';
import { readStdin } from './lib/io.mjs';
import { real } from './lib/paths.mjs';

// The shell word starting at i, quotes and backslashes removed: the words a shell may end the here-document at.
// bash and sh end <<$'EOF' and <<$"EOF" at an EOF line; zsh ends <<$"EOF" at a $EOF line, so that one gives both.
function readWords(s, i) {
  let word = '';
  let alt = '';
  while (i < s.length && !/[\s;&|<>()]/.test(s[i])) {
    if (s[i] === '$' && (s[i + 1] === "'" || s[i + 1] === '"')) {
      if (s[i + 1] === '"') alt += '$';
      i++;
    }
    const c = s[i];
    let part = '';
    if (c === '"') {
      for (i++; i < s.length && s[i] !== '"'; i++) part += s[i] === '\\' && '"\\$`'.includes(s[i + 1]) ? s[++i] : s[i];
      i++;
    } else if (c === "'") {
      const j = s.indexOf(c, i + 1);
      const k = j < 0 ? s.length : j;
      part = s.slice(i + 1, k);
      i = k + 1;
    } else if (c === '\\') {
      part = s[i + 1] ?? '';
      i += 2;
    } else {
      part = c;
      i++;
    }
    word += part;
    alt += part;
  }
  return word === alt ? [word] : [word, alt];
}

// Each here-document a line opens, read as raw text: { word, strip } in order. Never the here-string <<<: its third <
// stops the word at once, so it opens none.
export function openers(line) {
  const out = [];
  let i = line.indexOf('<<');
  while (i >= 0) {
    const strip = line[i + 2] === '-';
    let j = i + (strip ? 3 : 2);
    while (line[j] === ' ' || line[j] === '\t') j++;
    const [word, alt] = readWords(line, j);
    if (word) out.push(alt ? { word, alt, strip } : { word, strip });
    // Resume right after this <<, not after its word: a << inside quotes (X="<<" cat <<'EOF') reads a word that swallows
    // the real opener after it. At worst a << inside a quoted word adds an opener, a false refusal.
    i = line.indexOf('<<', i + 2);
  }
  return out;
}

// The delimiters that end a here-document early, each once, in order. Every line is read as a command line on its own,
// so no << read wrongly on an earlier line (in a comment, a string, arithmetic) can hide a later one. Its openers are
// chained as the shell reads them: each body starts after the previous one's end line, at the first line equal to its
// word; an opener with no such line opens nothing, so 1 << 2 in code swallows nothing. A body that opens its own word
// before that line is refused. After the last body, a line equal to one of their words is the early end (the end line
// the here-document was meant to stop at, so the lines before it ran as commands); the bodies of later here-documents
// on the way are skipped, so the word inside one of them, or as its own end line, is data. How the line that ended it
// early looks does not matter (cat <<EOF in backquotes, Ruby's <<~EOF, the bare word in prose). A
// line's openers are also chained once per word without the others, so a false << of another word before the real
// opener (x=$((1 << 2)); cat <<EOF) cannot move its body. A false same-word one there (echo "<<EOF" && cat <<EOF)
// still can, as two real ones (cat <<EOF <<EOF) chain the same way; with no lexer, only an inner cat <<EOF is seen then.
export function collisions(command) {
  const lines = command.split('\n');
  const found = [];
  const add = (w) => found.includes(w) || found.push(w);
  const is = (line, w, strip) => line === w || (strip && line.replace(/^\t+/, '') === w);
  const continues = (line) => /(^|[^\\])(\\\\)*\\$/.test(line); // an odd run of trailing backslashes
  const wordsOf = (o) => (o.alt ? [o.word, o.alt] : [o.word]);
  const opensAny = (line, words) => openers(line).find((x) => wordsOf(x).some((w) => words.includes(w)));
  // Chain the openers' bodies from line pos: [{ words, strip, inner }] for each that ends, and the line after the last.
  const chain = (queue, pos) => {
    const ended = [];
    for (const o of queue) {
      const words = wordsOf(o);
      let k = pos;
      let inner;
      for (; k < lines.length && !words.some((w) => is(lines[k], w, o.strip)); k++) inner ||= opensAny(lines[k], words);
      if (k === lines.length) continue;
      // An inner opener of the same word counts only when a line after this body's end opens the word again: the inner
      // document's text then runs on as commands up to it (cat <<EOF … python3 - <<EOF … EOF; rm x; cat <<EOF …). With
      // no such line, the single end line ends the outer body as written: a body line that only shows an opener
      // (cat <<EOF in a sample) and an earlier same-word mention (# see <<EOF) are no early end (#837).
      // A later line that is the word with blanks around it (EOF with a trailing space, an indented EOF without <<-)
      // is the outer end line the writer meant, which the shell does not take: the early end stands too.
      const meant = (l) => opensAny(l, words) || (l !== l.trim() && words.includes(l.trim()));
      if (inner && !lines.slice(k + 1).some(meant)) inner = undefined;
      ended.push({ words, strip: o.strip, inner });
      pos = k + 1;
    }
    return { ended, pos };
  };
  lines.forEach((_, i) => {
    // Lines joined by trailing backslashes are one command line, read from its first line; the bodies start after it.
    if (i > 0 && continues(lines[i - 1])) return;
    let end = i;
    while (end < lines.length - 1 && continues(lines[end])) end++;
    const queue = [];
    for (let n = i; n <= end; n++) queue.push(...openers(lines[n]));
    // Also with only the openers of its own words: a << of another word before it may be one the shell does not open.
    const tries = [queue];
    for (const o of queue) {
      const mine = queue.filter((x) => wordsOf(x).some((w) => wordsOf(o).includes(w)));
      if (mine.length < queue.length) tries.push(mine);
    }
    for (const t of tries) {
      const { ended, pos } = chain(t, end + 1);
      for (const { words, strip, inner } of ended) {
        if (inner) add(words.find((w) => wordsOf(inner).includes(w)));
        for (let k = pos; k < lines.length; k++) {
          const w = words.find((x) => is(lines[k], x, strip));
          if (w) {
            add(w);
            break;
          }
          let e = k; // a later command line, joined by trailing backslashes; the bodies of its here-documents are skipped
          while (e < lines.length - 1 && continues(lines[e])) e++;
          const next = [];
          for (let m = k; m <= e; m++) next.push(...openers(lines[m]));
          k = chain(next, e + 1).pos - 1;
        }
      }
    }
  });
  return found;
}

export function reason(words) {
  const w = words[0];
  return (
    `onscope: this here-document ends early: a line inside its body equals its delimiter ${w} (often an inner here-document's end). ` +
    `The shell ends it at that line, so the lines after it run as commands instead of being written. ` +
    `Write the file with the Write tool, or give the outer here-document a delimiter that appears nowhere in its body.`
  );
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const input = await readStdin({ strict: true }); // input it cannot read refuses (onFailure block)
  const command = input?.tool_input?.command;
  if (typeof command !== 'string') process.exit(0);
  const words = collisions(command);
  if (words.length) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason(words) } }));
  // A line with no << has no here-document to read: nothing was checked, so nothing is logged.
  if (words.length || command.includes('<<')) guardLog('heredoc-guard', words.length ? 'deny' : 'allow', words.length ? 'early-end' : 'clean', input.session_id);
}
