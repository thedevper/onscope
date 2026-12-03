// Step 2's first read: is this diff only version bumps and Markdown docs, so the review is depth 0 (a release's
// version bump plus its release notes: release workers spent 80-84% of their tokens reviewing such diffs at depth 1)?
//   node depth.mjs <base> [<head>]
//     no head: the working tree (untracked files too) against its merge-base with <base>
//     head:    <head>'s tree against its merge-base with <base> (base...head); no checkout needed
// Prints one line: `depth 0: …` when every changed file is a Markdown doc or a version bump, else
// `table: <file> …; pick the depth from the table`. Exit 2 on a bad ref or an empty diff: never a clean pass.
//   A Markdown doc: a .md file outside the folders whose Markdown is behaviour (skills, rules, agents, commands,
//     output-styles, hooks, mods, tests, an eval case) and not a file Claude reads as instructions (CLAUDE.md,
//     AGENTS.md, a plugin's onscope-role.md, a formats.md outside docs/).
//   A version bump: by the one rule in scripts/lib/tested-trees.mjs (#759), shared with the tested-trees ledger: a
//     changed .json file equal on both sides once its release version fields are dropped (the top-level `version`, a
//     lock's root package, a marketplace's plugins[].version; never a dependency's), or a changed .md file whose only
//     change is its first line, package.json's old version swapped for its new one (the rules.md header).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { packageVersion, versionAt, versionBump } from '../../../scripts/lib/tested-trees.mjs';

const [base, head] = process.argv.slice(2);
if (!base || base.startsWith('-') || head?.startsWith('-') || process.argv.length > 4) {
  console.error('usage: depth.mjs <base> [<head>]');
  process.exit(2);
}
const git = (...args) => spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
const die = (what, r) => {
  console.error(`depth: git ${what}: ${r.stderr.trim() || 'failed'}`);
  process.exit(2);
};
const top = git('rev-parse', '--show-toplevel');
if (top.status !== 0) die('rev-parse --show-toplevel', top);
process.chdir(top.stdout.trim());
const headSha = git('rev-parse', '--verify', '--end-of-options', `${head ?? 'HEAD'}^{commit}`);
if (headSha.status !== 0) die(`rev-parse ${head ?? 'HEAD'}`, headSha);
const tip = headSha.stdout.trim();
const mbr = git('merge-base', base, tip);
if (mbr.status !== 0) die(`merge-base ${base} ${head ?? 'HEAD'}`, mbr);
const mb = mbr.stdout.trim();

// Changed files as [status, path, (new path)], -z so no path is quoted; untracked files are added files.
const ns = git('diff', '--no-color', '--no-ext-diff', '--ignore-submodules=none', '--name-status', '-z', '-M', mb, ...(head ? [tip] : []), '--');
if (ns.status !== 0) die(`diff --name-status ${base}`, ns);
const fields = ns.stdout.split('\0').filter(Boolean);
const changes = [];
for (let i = 0; i < fields.length;) {
  const status = fields[i++];
  const n = /^[RC]/.test(status) ? 2 : 1;
  changes.push([status[0], ...fields.slice(i, i + n)]);
  i += n;
}
if (!head) {
  const un = git('ls-files', '--others', '--exclude-standard', '-z');
  if (un.status !== 0) die('ls-files --others', un);
  for (const p of un.stdout.split('\0').filter(Boolean)) changes.push(['A', p]);
}
if (!changes.length) {
  console.error(`depth: empty diff: nothing changed between ${base} and ${head ?? 'the working tree'}`);
  process.exit(2);
}

const BEHAVIOUR = new Set(['skills', 'rules', 'agents', 'commands', 'output-styles', 'hooks', 'mods', 'tests']);
const isMd = (p) => /\.md$/i.test(p);
const INSTRUCTIONS = /^(?:claude(?:\.local)?|agents|onscope-role)\.md$/i;
const isDoc = (p) => {
  const dirs = p.split('/');
  const name = dirs.pop();
  if (!isMd(p) || dirs.some((d) => BEHAVIOUR.has(d)) || INSTRUCTIONS.test(name)) return false;
  if (/^formats\.md$/i.test(name) && !dirs.includes('docs')) return false; // a role plugin's file format spec
  const e = dirs.indexOf('evals'); // evals/README.md and evals/RESULTS-*.md are docs; a case's graders and prompts are tests
  return e === -1 || e === dirs.length - 1;
};

const show = (rev, p) => {
  const r = git('show', `${rev}:${p}`);
  if (r.status !== 0) die(`show ${rev}:${p}`, r);
  return r.stdout;
};
// The one version-bump rule (#759), shared with the tested-trees ledger's release read. Only a .json or .md file can
// be one, so nothing else is read; package.json's versions (at the merge-base and after) are read once, when needed.
let versions;
const versionOnly = (p) => {
  if (!/\.(json|md)$/i.test(p)) return false;
  versions ??= { from: versionAt(top.stdout.trim(), mb), to: head ? versionAt(top.stdout.trim(), tip) : packageVersion(readSafe('package.json') ?? '') };
  const b = readSafe(p);
  return b !== null && versionBump(p, show(mb, p), b, versions);
};
// A file after the change; null when it cannot be read (a dangling link): no version bump, never a crash.
function readSafe(p) {
  if (head) return show(tip, p);
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

const kinds = { doc: 0, version: 0 };
for (const [status, p, to] of changes) {
  if (isDoc(p) && (!to || isDoc(to))) {
    kinds.doc++;
    continue;
  }
  if (status === 'M' && versionOnly(p)) {
    kinds.version++;
    continue;
  }
  const f = to ?? p;
  const why = status === 'M' ? 'changes more than a version' : status === 'D' ? 'is deleted' : 'is added or moved';
  console.log(`table: ${f} ${isMd(f) && !isDoc(f) ? 'is Markdown Claude reads as behaviour and ' : ''}${why}; pick the depth from the table`);
  process.exit(0);
}
console.log(`depth 0: only version bumps (${kinds.version} files) and Markdown docs (${kinds.doc} files)`);
