#!/usr/bin/env node
// The product role's requirements steps. Run from the product's repo root (or pass --root):
//   pm.mjs check [--base <ref> | --all]   every requirements file (qa/requirements.md, at any depth) changed since the
//       default branch (or every one with --all) reads clean with qa's parser (formats.md), every requirement has
//       a live criterion, no new or reworded criterion has a word no test can check, and no id that was there before
//       is gone (struck is fine; deleted or renumbered is not)
//   pm.mjs requirements [<file>]          one file (default qa/requirements.md): its problems, its vague criteria, and
//       the next free requirement and criterion ids, struck ones counted
//   pm.mjs economics <file.json>          a strategy's options (references/strategy.md): each one's revenue, LTV, LTV:CAC,
//       CAC payback, break-even customers and profit a month, the flags a reader should see, and which inputs are guesses
// Each prints JSON on stdout. check exits 0 when every changed file passes (also when none changed: it says so), 1 when
// one fails. requirements and economics exit 0 when the file reads clean, 1 when not. A wrong option exits 64.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { economics } from './lib/economics.mjs';
import { parseRequirements } from './lib/formats.mjs';

export const REQUIREMENTS = 'qa/requirements.md';
const isRequirements = (p) => /(^|\/)qa\/requirements\.md$/.test(p);

// Every id the file holds, struck ones too (the parser returns only live criteria). Fenced code is an example.
export function allIds(text) {
  const ids = [];
  let fenced = false;
  let roles = false; // P<n> ids live only in the first ## Roles table, as the parser reads them
  let rolesSeen = false;
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ''); // front matter holds no ids
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    if (/^##\s/.test(line)) {
      roles = !rolesSeen && /^##\s+Roles\s*$/i.test(line);
      rolesSeen ||= roles;
    }
    const m = /^##\s+(R\d+)\s/.exec(line) ?? /^\s*[-*]\s+(?:\[[ xX]\]\s+)?(?:~~)?(AC\d+\.\d+)\b/.exec(line) ?? (roles ? /^\s*\|\s*(P\d+)\s/.exec(line) : null);
    if (m) ids.push(m[1]);
  }
  return ids;
}

// The next free ids: R<max+1>, and per requirement AC<n>.<max+1>, struck criteria counted so an id is never reused.
export function nextIds(text) {
  const ids = allIds(text);
  const max = (re) => Math.max(0, ...ids.map((i) => re.exec(i)).filter(Boolean).map((m) => Number(m[1])));
  const reqs = [...new Set(ids.filter((i) => /^R\d+$/.test(i)))];
  return {
    requirement: `R${max(/^R(\d+)$/) + 1}`,
    criteria: Object.fromEntries(reqs.map((r) => [r, `AC${r.slice(1)}.${max(new RegExp(`^AC${r.slice(1)}\\.(\\d+)$`)) + 1}`])),
    action: `P${max(/^P(\d+)$/) + 1}`,
  };
}

// One file against its version at the base (null: new file). Problems block; notes do not.
export function checkText(text, before = null) {
  const { data, problems } = parseRequirements(text);
  const out = [...problems];
  const notes = [];
  const vague = [];
  const old = before === null ? null : parseRequirements(before).data;
  const oldText = new Map((old?.criteria ?? []).map((c) => [c.id, c.text]));
  for (const found of data.vague) {
    // A word inside "quotes" or `backticks` is a literal (a UI label, a named network profile), not a claim: only the
    // vague words left in the bare text count.
    const bare = data.criteria.find((c) => c.id === found.id)?.text.replace(/"[^"]*"|“[^”]*”|`[^`]*`/g, ' ') ?? '';
    const v = { ...found, words: found.words.filter((w) => new RegExp(`(?<![\\w-])${w.replace(/-/g, '\\-').replace(/\s+/g, '\\s+')}(?![\\w-])`, 'i').test(bare)) };
    if (!v.words.length) continue;
    vague.push(v);
    // A criterion that was already there, word for word, is not this change's: it is named, never blocked on.
    const msg = `${v.id} has a word no test can check (${v.words.join(', ')}): name what a person sees or does, with a number where there is one`;
    if (oldText.get(v.id) === data.criteria.find((c) => c.id === v.id)?.text) notes.push(`${msg} (already there before this change)`);
    else out.push(msg);
  }
  if (before !== null) {
    const now = new Set(allIds(text));
    // Format v1 has no struck form for a requirement or a role row: those stay, and only a criterion is struck.
    const how = (id) => (id.startsWith('AC') ? `strike a dropped criterion (- ~~${id} …~~) instead of deleting or renumbering it` : `keep it; to drop a whole story, strike its criteria but one and ask the owner, since format v1 cannot retire a ${id.startsWith('R') ? 'requirement' : 'role row'}`);
    for (const id of new Set(allIds(before))) if (!now.has(id)) out.push(`${id} was there before and is gone: ids are stable, ${how(id)}`);
  }
  return { problems: out, notes, requirements: data.requirements.length, criteria: data.criteria.length, vague };
}

const git = (root, ...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const gitPaths = (root, ...args) => {
  const r = git(root, ...args, '-z');
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.error?.message ?? r.stderr).trim()}`);
  return r.stdout.split('\0').filter(Boolean);
};

// The default branch (or base) found and HEAD's merge base with it (mb.status 0 when found); check.mjs uses it too.
export function mergeBase(root, base) {
  const ref = (base ? [base] : ['origin/HEAD', 'origin/main', 'origin/master', 'origin/develop', 'main', 'master', 'develop']).find((r) => git(root, 'rev-parse', '--verify', '--quiet', `${r}^{commit}`).status === 0);
  return { ref, mb: ref && git(root, 'merge-base', 'HEAD', ref) };
}

// The paths this branch changed against that merge base (committed, staged, unstaged and untracked), or null when
// there is no git or no default branch.
export function changedPaths(root, base) {
  if (git(root, 'rev-parse', '--git-dir').status !== 0) return null;
  const { mb } = mergeBase(root, base);
  if (mb?.status !== 0) return null;
  return [...gitPaths(root, 'diff', '--relative', '--name-only', mb.stdout.trim()), ...gitPaths(root, 'ls-files', '--others', '--exclude-standard')];
}

// The requirements files to check and the commit to compare each with: those changed against the merge base with the
// default branch (committed, staged, unstaged and untracked), or every one when there is no git or no default branch,
// or when asked.
function changedFiles(root, base, all) {
  const inGit = git(root, 'rev-parse', '--git-dir').status === 0;
  if (!inGit) return { files: existsSync(join(root, REQUIREMENTS)) ? [REQUIREMENTS] : [], against: 'all', note: 'not a git repo: qa/requirements.md was checked whole' };
  const every = () => [...new Set(gitPaths(root, 'ls-files', '--cached', '--others', '--exclude-standard'))].filter(isRequirements).sort();
  if (all) return { files: every(), against: 'all' };
  const { ref, mb } = mergeBase(root, base);
  if (mb?.status === 0) {
    // One pass, renames paired: a moved file is checked against its old path, so its ids travel with it. Every status
    // but D is a file to check (T and U too: a conflicted file must not pass unread); a D still on disk (untracked
    // again) is checked as present, not gone.
    const out = gitPaths(root, 'diff', '--relative', '--name-status', '-M', mb.stdout.trim());
    const files = new Map();
    const gone = [];
    for (let i = 0; i < out.length; i++) {
      const s = out[i][0];
      const from = out[++i];
      const to = s === 'R' || s === 'C' ? out[++i] : from;
      if (s === 'D') gone.push(from);
      else if (isRequirements(to)) files.set(to, s === 'R' && isRequirements(from) ? from : to);
      else if (s === 'R') gone.push(from); // moved to a path that is no requirements file
    }
    for (const f of gitPaths(root, 'ls-files', '--others', '--exclude-standard')) if (isRequirements(f) && !files.has(f)) files.set(f, f);
    const left = gone.filter((f) => isRequirements(f) && !files.has(f) && !existsSync(join(root, f)));
    return { files: [...files.keys()].sort(), from: files, gone: left.sort(), against: ref, base: mb.stdout.trim() };
  }
  if (base) return { files: [], against: base, error: `base ${base} not found` };
  return { files: every(), against: 'all', note: 'no default branch found (origin/HEAD, main, master, develop): every requirements file was checked whole; pass --base <ref> to check only the changed ones' };
}

export function check(root, base, all) {
  const { files, from, gone = [], against, base: sha, note, error } = changedFiles(root, base, all);
  const results = gone.map((f) => ({ file: f, problems: [`${f} was there before and is gone: tests and bug reports name its ids; keep it and strike what is dropped, or move it with git mv to another qa/requirements.md so its ids are checked there`], notes: [] }));
  for (const f of files) {
    const p = join(root, f);
    if (!existsSync(p)) continue;
    const shown = sha ? git(root, 'show', `${sha}:./${from?.get(f) ?? f}`) : null;
    // Only "not at the base" means a new file; any other git error must not skip the gone-id check silently.
    if (shown && shown.status !== 0 && !/does not exist|exists on disk, but not in/.test(shown.stderr)) throw new Error(`git show ${f} at the base failed: ${shown.stderr.trim()}`);
    results.push({ file: f, ...checkText(readFileSync(p, 'utf8'), shown?.status === 0 ? shown.stdout : null) });
  }
  const failed = results.filter((r) => r.problems.length).length + (error ? 1 : 0);
  const said = note ?? (!files.length && !gone.length && !error ? 'no requirements file changed: nothing to check; a task that adds or changes stories writes them in qa/requirements.md' : null);
  return { ok: failed === 0, failed, against, files: results, ...(error ? { error } : {}), ...(said ? { note: said } : {}) };
}

function done(code, value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
  process.exitCode = code;
}

const USAGE = 'usage: pm.mjs check [--root <dir>] [--base <ref> | --all] | pm.mjs requirements [<file>] [--root <dir>] | pm.mjs economics <file.json> [--root <dir>]\n';

// realpath: an install path through a symlink (/tmp on macOS, a linked ~/.claude) must still run the CLI.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  let positionals = [];
  let o = {};
  try {
    ({ positionals, values: o } = parseArgs({ allowPositionals: true, options: { root: { type: 'string' }, base: { type: 'string' }, all: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } }));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
  }
  const root = resolve(o.root ?? process.cwd());
  if (o.help) process.stdout.write(USAGE);
  else if (o.base?.startsWith('-')) {
    // A ref never starts with "-"; git would read it as an option.
    process.stderr.write(`--base ${o.base}: a ref cannot start with "-"\n${USAGE}`);
    process.exitCode = 64;
  } else if (positionals[0] === 'check' && positionals.length === 1) {
    try {
      const r = check(root, o.base, o.all);
      done(r.ok ? 0 : 1, r);
    } catch (e) {
      done(1, { ok: false, error: e.message });
    }
  } else if (positionals[0] === 'requirements' && positionals.length <= 2) {
    const file = resolve(root, positionals[1] ?? REQUIREMENTS);
    if (!existsSync(file)) done(1, { ok: false, file, problems: [`${file} not found: start it from the example in formats.md`] });
    else {
      const text = readFileSync(file, 'utf8');
      const r = checkText(text);
      done(r.problems.length ? 1 : 0, { ok: !r.problems.length, file, ...r, next: nextIds(text) });
    }
  } else if (positionals[0] === 'economics' && positionals.length === 2) {
    const file = resolve(root, positionals[1]);
    try {
      const r = economics(JSON.parse(readFileSync(file, 'utf8')));
      done(r.ok ? 0 : 1, { file, ...r });
    } catch (e) {
      done(1, { ok: false, file, problems: [`${file}: ${e.code === 'ENOENT' ? 'not found' : e.message}`] });
    }
  } else {
    process.stderr.write(USAGE);
    process.exitCode = 64;
  }
}
