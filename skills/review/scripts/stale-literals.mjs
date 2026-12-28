// Values a change removed that the tree still names: a comment, doc or test left saying the old
// limit or label (review tune 2026-11-17: "300 an hour" after the default became 1500, a doc naming
// a renamed label). Read each hit; a hit that is not about the replaced value is no finding.
//   node stale-literals.mjs <base> [<head>]
//     no head: the working tree (untracked files too) against its merge-base with <base>
//     head:    <head>'s tree against its merge-base with <base> (base...head); no checkout needed
//   A base that moved on would otherwise count its own new commits as removed. Prints
//   <literal>\t<file>:<line>\t<the line>, at most 5 hits a literal and 40 literals.
import { spawnSync } from 'node:child_process';

const [base, head] = process.argv.slice(2);
if (!base || base.startsWith('-') || head?.startsWith('-') || process.argv.length > 4) {
  console.error('usage: stale-literals.mjs <base> [<head>]');
  process.exit(2);
}
const git = (...args) => spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
const die = (what, r) => {
  console.error(`stale-literals: git ${what}: ${r.stderr.trim() || 'failed'}`);
  process.exit(2);
};
// Run from the top so every path is the repo's own, whatever folder the caller is in.
const top = git('rev-parse', '--show-toplevel');
if (top.status !== 0) die('rev-parse --show-toplevel', top);
process.chdir(top.stdout.trim());
const headSha = git('rev-parse', '--verify', '--end-of-options', `${head ?? 'HEAD'}^{commit}`);
if (headSha.status !== 0) die(`rev-parse ${head ?? 'HEAD'}`, headSha);
const tip = headSha.stdout.trim();
const mb = git('merge-base', base, tip);
if (mb.status !== 0) die(`merge-base ${base} ${head ?? 'HEAD'}`, mb);
const diff = git('diff', '--no-color', '--no-ext-diff', '-U0', mb.stdout.trim(), ...(head ? [tip] : []), '--');
if (diff.status !== 0) die(`diff ${base}`, diff);

// A quoted string of 4 to 80 characters with no interpolation, or a number of 3+ digits. The quote
// must not follow a letter (an apostrophe in prose), and the string must not start or end with a space
// or a separator (the gap between two Markdown code spans).
const LITERAL = /(?<![\p{L}\p{N}])(["'`])((?:(?!\1)[^\\\n$]|\\.){4,80}?)\1|(?<![\w.])(\d{3,}(?:\.\d+)?)(?!\w)/gu;
const literals = (line) => [...line.matchAll(LITERAL)].map((m) => m[2] ?? m[3])
  .filter((s) => /^[^\s,;:.)][^]*[^\s(]$/u.test(s) && /[\p{L}\p{N}]{3}/u.test(s));
const removed = new Set();
// Lines added to an existing file, where a removed literal anywhere means it was kept or moved
// (quote pairing can drift on a line). A new file's lines do not count: a new doc still naming the
// old value is the stale mention this looks for, and a literal moved into a new file is read and
// dismissed. Untracked files are new files too, so grep reads them in the working tree.
const added = [];
let inHunk = false; // a file header's ---/+++ lines come before its first @@; a removed '-- x' line is content
let newFile = false;
for (const line of diff.stdout.split('\n')) {
  if (line.startsWith('diff --git ')) [inHunk, newFile] = [false, false];
  else if (!inHunk && line.startsWith('new file mode ')) newFile = true;
  else if (line.startsWith('@@')) inHunk = true;
  if (!inHunk) continue;
  if (line.startsWith('-')) for (const l of literals(line.slice(1))) removed.add(l);
  else if (line.startsWith('+') && !newFile) added.push(line.slice(1));
}
const addedText = added.join('\n');
// A number counts as kept only as a whole number: 500 inside 1500 or 500.5 is not 500.
// Only a number or a version as a whole: a text starting with a digit is plain text, never a pattern (#1423).
const isNum = (l) => /^\d+(\.\d+)*$/.test(l);
const kept = (l) => (isNum(l) ? new RegExp(`(?<![\\w.])${l.replaceAll('.', '\\.')}(?!\\w|\\.\\d)`).test(addedText) : addedText.includes(l));
const allGone = [...removed].filter((l) => !kept(l));
const gone = allGone.slice(0, 40);
let hits = 0;
for (const lit of gone) {
  // -z: a path holding ':' or non-ASCII comes out as is, ended by NUL; a tree search prefixes "<tip>:".
  const r = git('grep', '-z', '-n', '-I', '-F', ...(isNum(lit) ? ['-w'] : []), ...(head ? [] : ['--untracked']), '-e', lit, ...(head ? [tip] : []), '--');
  if (r.status === 1) continue; // no hit
  if (r.status !== 0) die(`grep ${lit}`, r);
  for (const hit of r.stdout.split('\n').filter(Boolean).slice(0, 5)) {
    const [path, num, text = ''] = hit.split('\0');
    const file = head ? path.slice(tip.length + 1) : path;
    console.log(`${lit}\t${file}:${num}\t${text.trim().slice(0, 160)}`);
    hits++;
  }
}
if (!hits) console.log(`no removed literal is still named (${gone.length} checked)`);
if (allGone.length > gone.length) console.log(`only the first ${gone.length} of ${allGone.length} removed literals were checked`);
