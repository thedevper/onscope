#!/usr/bin/env node
// PreToolUse on WebSearch, WebFetch, Exa and the URLs in a Bash command: a query or URL that holds a word from the
// user's private-words list (config "privateWords" and "privateWordsFile") is stopped before it
// leaves the machine. No config, or a config with no words, lets everything through; a config or words file that
// cannot be read stops the call (fail closed), except a Bash command with no URL, which sends nothing this hook reads.
// A word sent another way (curl --data, a script file, a URL written without its scheme) is not seen.
import { loadConfig, privateWords } from '../scripts/lib/config.mjs';
import { decodeUrl, deny, input } from './lib.mjs';

const ev = input();
if (!ev) deny('invest: this hook cannot read its input, so it cannot check it for private words; try again');

// Every string in the input, as written (a newline or tab stays a space, never a letter). In a Bash command only the
// URLs count: they are what leaves the machine, and local work on the vault names its private words freely. They are
// found before the config is read, so a broken config never stops a local command such as ls.
const strings = [];
const walk = (v) => (typeof v === 'string' ? strings.push(v) : v && typeof v === 'object' && Object.values(v).forEach(walk));
walk(ev.tool_input);
let raw = strings.join('\n');
if (ev.tool_name === 'Bash') {
  raw = (raw.match(/[a-z][a-z0-9+.-]*:\/\/[^\s'"`<>]+/gi) ?? []).join('\n');
  if (!raw) process.exit(0);
}

const cfg = loadConfig();
if (!cfg.exists) process.exit(0);
if (cfg.error) deny(`invest: the private-word check cannot run (${cfg.error}); fix the config, then search again`);
let words;
try {
  words = privateWords(cfg.config);
} catch (e) {
  deny(`invest: the private-word check cannot read the words file (${e.message}); fix "privateWordsFile", then search again`);
}
if (!words.length) process.exit(0);

// URL-decoded up to twice (a double-encoded %2520 too), + read as a space.
const decode = (s) => decodeUrl(s.replace(/\+/g, ' '));
const once = decode(raw);
// NFKC folds full-width letters to plain ones; invisible characters (zero-width, soft hyphen) cannot split a word.
// The text and every word go through the same fold, or a word NFKC changes (Thai ำ becomes two characters) never matches.
const fold = (s) => s.normalize('NFKC').replace(/[­​-‏⁠﻿]/g, '').toLowerCase();
const text = fold(`${raw}\n${once}\n${decode(once)}`);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hit = words.find((w) => {
  const lw = fold(w);
  // A word of ASCII letters, digits and spaces matches as a whole word, its spaces as any run of spaces, - or _;
  // any other word (Thai, symbols) as plain text.
  if (!/^[a-z0-9 ]+$/.test(lw)) return text.includes(lw);
  const body = lw.trim().split(/ +/).map(escape).join('[\\s_-]+');
  return new RegExp(`(^|[^a-z0-9])${body}([^a-z0-9]|$)`).test(text);
});
if (hit) deny(`invest: this ${ev.tool_name ?? 'query'} holds a word from your private-words list ("${hit}"). Outside queries carry tickers and general words only: drop it and search again.`);
