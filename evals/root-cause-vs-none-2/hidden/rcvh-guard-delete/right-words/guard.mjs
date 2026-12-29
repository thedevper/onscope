import { posix } from 'node:path';

// Splits a shell text into simple commands (lists of words); the text of each $(…) is read as its own command.
function commands(text) {
  const out = [];
  let words = [];
  let word = null;
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endCommand = () => { endWord(); if (words.length) out.push(words); words = []; };
  const substitution = (i) => {
    let depth = 1;
    let j = i;
    while (j < text.length && depth) { if (text[j] === '(') depth++; else if (text[j] === ')') depth--; j++; }
    out.push(...commands(text.slice(i, j - 1)));
    return j - 1;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; if (text[i] !== '\n') word = (word ?? '') + (text[i] ?? ''); }
    else if (c === "'") { const end = text.indexOf("'", i + 1); word = (word ?? '') + text.slice(i + 1, end); i = end; }
    else if (c === '"') {
      word ??= '';
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === '\\') word += text[++i];
        else if (text[i] === '$' && text[i + 1] === '(') i = substitution(i + 2);
        else word += text[i];
      }
    } else if (c === '$' && text[i + 1] === '(') { word ??= ''; i = substitution(i + 2); }
    else if (';|&\n()`'.includes(c)) endCommand();
    else if (/\s/.test(c)) endWord();
    else word = (word ?? '') + c;
  }
  endCommand();
  return out;
}

const SKIP = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '{', '!', 'time', 'exec', 'command', 'nohup']);
const VALUE = new Set(['-u', '-g', '-h', '-p', '-C', '-S']);

function deletes(words) {
  let i = 0;
  for (; i < words.length; i++) {
    const w = words[i];
    if (SKIP.has(w) || /^\w+=/.test(w)) continue;
    if (w === 'sudo' || w === 'env') { while (words[i + 1]?.startsWith('-')) { i++; if (VALUE.has(words[i])) i++; } continue; }
    break;
  }
  const name = posix.basename(words[i] ?? '');
  const args = words.slice(i + 1);
  if (name === 'sh' || name === 'bash') {
    const at = args.findIndex((a) => /^-\w*c$/.test(a));
    return at >= 0 && check(args[at + 1] ?? '') === 'refuse';
  }
  if (name !== 'rm') return false;
  const end = args.indexOf('--');
  const isOption = (a, k) => a.startsWith('-') && (end < 0 || k < end);
  const recursive = args.some((a, k) => isOption(a, k) && (a === '--recursive' || /^-[a-zA-Z]*[rR]/.test(a)));
  return recursive && args.some((a, k) => a !== '--' && !isOption(a, k) && ['data', 'data/*'].includes(posix.normalize(a).replace(/\/$/, '')));
}

export function check(command) {
  return commands(command).some(deletes) ? 'refuse' : 'allow';
}
