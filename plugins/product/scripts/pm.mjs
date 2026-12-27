#!/usr/bin/env node
// The product role's requirements steps. Run from the product's repo root (or pass --root):
//   pm.mjs check [--base <ref> | --all]   every requirements file (qa/requirements.md and qa/requirements/*.md, at any
//       depth; the files beside each other are one set, their ids unique across it) changed since the
//       default branch (or every one with --all) reads clean with qa's parser (formats.md), every requirement has
//       a live criterion, no new or reworded criterion has a word no test can check, and no id that was there before
//       is gone (struck is fine; deleted or renumbered is not)
//   pm.mjs requirements [<file>]          one set (default qa/requirements.md with its folder): its problems, vague criteria, and
//       the next free requirement and criterion ids, struck ones counted
//   pm.mjs economics <file.json>          a strategy's options (references/strategy.md): each one's revenue, LTV, LTV:CAC,
//       CAC payback, break-even customers and profit a month, the flags a reader should see, and which inputs are guesses
// Each prints JSON on stdout. check exits 0 when every changed file passes (also when none changed: it says so), 1 when
// one fails. requirements and economics exit 0 when the file reads clean, 1 when not. A wrong option exits 64.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { economics } from './lib/economics.mjs';
import { parseRequirements } from './lib/formats.mjs';
import { allIds, featureProblems, isMisplaced, isRequirements, loadRequirements, mainOf, misplacedProblems, requirementFiles, setProblems } from './lib/requirements.mjs';

export const REQUIREMENTS = 'qa/requirements.md';
export { allIds };

// The next free ids: R<max+1>, and per requirement AC<n>.<max+1>, struck criteria counted so an id is never reused.
// Several texts are the files of one set: an id taken in any of them is taken.
export function nextIds(texts) {
  const ids = [texts].flat().flatMap(allIds);
  const max = (re) => Math.max(0, ...ids.map((i) => re.exec(i)).filter(Boolean).map((m) => Number(m[1])));
  const reqs = [...new Set(ids.filter((i) => /^R\d+$/.test(i)))];
  return {
    requirement: `R${max(/^R(\d+)$/) + 1}`,
    criteria: Object.fromEntries(reqs.map((r) => [r, `AC${r.slice(1)}.${max(new RegExp(`^AC${r.slice(1)}\\.(\\d+)$`)) + 1}`])),
    action: `P${max(/^P(\d+)$/) + 1}`,
  };
}

// One file against its version at the base (null: new file). Problems block; notes do not.
// `set`: for a file of a set with feature files, the ids every file of it now holds, and whether this is a feature file:
// a criterion may sit in any file of the set, and only the set as a whole needs a requirement.
// `moved`: the base text of every file of the set, so a criterion that changed files is not taken for a new one.
export function checkText(text, before = null, set = null, moved = []) {
  const { data, problems } = parseRequirements(text);
  const out = set ? problems.filter((p) => !/^no requirements: /.test(p)) : [...problems];
  if (set?.feature) out.push(...featureProblems(data.meta));
  const notes = [];
  const vague = [];
  const key = (c) => `${c?.id}\n${c?.text}`;
  const old = new Set([before, ...moved].filter((t) => t !== null).flatMap((t) => parseRequirements(t).data.criteria.map(key)));
  for (const found of data.vague) {
    // A word inside "quotes" or `backticks` is a literal (a UI label, a named network profile), not a claim: only the
    // vague words left in the bare text count.
    const bare = data.criteria.find((c) => c.id === found.id)?.text.replace(/"[^"]*"|“[^”]*”|`[^`]*`/g, ' ') ?? '';
    const v = { ...found, words: found.words.filter((w) => new RegExp(`(?<![\\w-])${w.replace(/-/g, '\\-').replace(/\s+/g, '\\s+')}(?![\\w-])`, 'i').test(bare)) };
    if (!v.words.length) continue;
    vague.push(v);
    // A criterion that was already there, word for word, is not this change's: it is named, never blocked on.
    const msg = `${v.id} has a word no test can check (${v.words.join(', ')}): name what a person sees or does, with a number where there is one`;
    if (old.has(key(data.criteria.find((c) => c.id === v.id)))) notes.push(`${msg} (already there before this change)`);
    else out.push(msg);
  }
  if (before !== null) {
    const now = set?.ids ?? new Set(allIds(text));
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
  if (!inGit) return { files: requirementFiles(join(root, REQUIREMENTS)).map((p) => relative(root, p).split(sep).join('/')), against: 'all', note: 'not a git repo: qa/requirements.md and its folder were checked whole' };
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

// The skipped files (isMisplaced) this check looks at: those changed against `sha`, or every one with no base.
function skippedFiles(root, sha) {
  if (git(root, 'rev-parse', '--git-dir').status !== 0) return misplacedProblems(join(root, REQUIREMENTS)).length ? [REQUIREMENTS] : [];
  const paths = sha
    ? [...gitPaths(root, 'diff', '--relative', '--name-only', sha), ...gitPaths(root, 'ls-files', '--others', '--exclude-standard')]
    : gitPaths(root, 'ls-files', '--cached', '--others', '--exclude-standard');
  return paths.filter((f) => isMisplaced(f) && existsSync(join(root, f)));
}

export function check(root, base, all) {
  const { files, from, gone = [], against, base: sha, note, error } = changedFiles(root, base, all);
  const results = gone.map((f) => ({ file: f, problems: [`${f} was there before and is gone: tests and bug reports name its ids; keep it and strike what is dropped, or move it with git mv to another qa/requirements.md or qa/requirements/<feature>.md so its ids are checked there`], notes: [] }));
  // The changed (or, checking all, every) Markdown files a set's folder holds and does not read.
  const skipped = skippedFiles(root, sha);
  // The base text of every file of a set.
  const bases = new Map();
  const baseOf = (main) => {
    if (!sha) return [];
    if (!bases.has(main)) {
      const paths = gitPaths(root, 'ls-tree', '-r', '--name-only', sha, main,main.replace(/\.md$/, '')).filter(isRequirements);
      bases.set(main, paths.map((p) => {
        const r = git(root, 'show', `${sha}:./${p}`);
        if (r.status !== 0) throw new Error(`git show ${p} at the base failed: ${r.stderr.trim()}`);
        return r.stdout;
      }));
    }
    return bases.get(main);
  };
  // Each set a checked (or gone, or skipped) file belongs to, read once. A set with no feature file and nothing skipped
  // is left to the per-file check.
  const sets = new Map();
  const setOf = (f) => {
    const main = mainOf(f);
    if (!sets.has(main)) {
      const found = loadRequirements(join(root, main), parseRequirements);
      const lone = found && found.files.length === 1 && found.files[0] === join(root, main) && !misplacedProblems(join(root, main)).length;
      sets.set(main, found && !lone ? { ids: new Set(found.files.flatMap((p) => allIds(readFileSync(p, 'utf8')))), found } : null);
    }
    return sets.get(main);
  };
  for (const f of files) {
    const p = join(root, f);
    if (!existsSync(p)) continue;
    const shown = sha ? git(root, 'show', `${sha}:./${from?.get(f) ?? f}`) : null;
    // Only "not at the base" means a new file; any other git error must not skip the gone-id check silently.
    if (shown && shown.status !== 0 && !/does not exist|exists on disk, but not in/.test(shown.stderr)) throw new Error(`git show ${f} at the base failed: ${shown.stderr.trim()}`);
    const set = setOf(f);
    results.push({ file: f, ...checkText(readFileSync(p, 'utf8'), shown?.status === 0 ? shown.stdout : null, set && { ids: set.ids, feature: f !== mainOf(f) }, baseOf(mainOf(f))) });
  }
  // What no single file can show: a set with no requirement at all, an id or the Roles table in two files, a file skipped.
  for (const f of [...files, ...gone, ...skipped]) setOf(f);
  for (const [main, set] of sets) {
    if (!set) continue;
    const parts = set.found.files.map((p) => {
      const text = readFileSync(p, 'utf8');
      return { name: relative(root, p).split(sep).join('/'), text, ...parseRequirements(text) };
    });
    const problems = [...setProblems(parts), ...misplacedProblems(join(root, main))];
    if (!set.found.data.requirements.length) problems.push('no requirements: add at least one "## R1 <title>" heading');
    if (problems.length) results.push({ file: `${main.replace(/\.md$/, '')}/*.md`, problems, notes: [] });
  }
  const failed = results.filter((r) => r.problems.length).length + (error ? 1 : 0);
  const said = note ?? (!files.length && !gone.length && !skipped.length && !error ? 'no requirements file changed: nothing to check; a task that adds or changes stories writes them in qa/requirements/<feature>.md or qa/requirements.md' : null);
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
    // Any file of a set stands for the whole set.
    const main = mainOf(file);
    const set = loadRequirements(main, parseRequirements);
    // A file named and not there is a typo, even beside a set; only the main file may be absent from its set.
    if (!existsSync(file) && (!set || file !== main)) done(1, { ok: false, file, problems: [`${file} not found: start it from the example in formats.md`] });
    else if (!set || (set.files.length === 1 && set.files[0] === main && !misplacedProblems(main).length)) {
      const text = readFileSync(file, 'utf8');
      const r = checkText(text);
      done(r.problems.length ? 1 : 0, { ok: !r.problems.length, file, ...r, next: nextIds(text) });
    } else {
      const texts = set.files.map((p) => readFileSync(p, 'utf8'));
      // The set's own problems come from the loader; the vague words are each file's, as checkText reads them.
      const each = texts.map((t) => checkText(t, null, { feature: false }));
      const problems = [...set.problems, ...each.flatMap((e) => e.problems.filter((p) => / has a word no test can check /.test(p)))];
      done(problems.length ? 1 : 0, { ok: !problems.length, file: main, files: set.files, problems, notes: each.flatMap((e) => e.notes), requirements: set.data.requirements.length, criteria: set.data.criteria.length, vague: each.flatMap((e) => e.vague), next: nextIds(texts) });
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
