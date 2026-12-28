// #641: the tested-trees ledger, one JSON line per check run on a clean tree, in <git common dir>/onscope-tested-trees:
// {command, exit, tree, head, time}. The git common dir is shared by a clone and all its worktrees, so a worker's run in
// its worktree is seen by the master reading the main clone. Keyed by the tree (git's own hash of the files), so the
// same files under another commit (a squash, a reworded message) count as tested. The newest record of a tree and
// command wins, so a newer red vetoes an older pass. Lines that are no JSON record (the owner's old pre-push hook wrote
// one bare tree hash per line until dotclaude #102 removed it, 2026-11-27) are ignored: they prove no command.
// Limits (#759; docs/formats.md, Tested-trees ledger): the key is tree + command only, so an ignored file, an env var or
// the machine can change a result without changing the key, and a record never expires; the file is worker-writable
// and trusted as written (a hand-appended passing line makes --tested exit 0): it stops stale numbers, not a steered
// worker.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { execFileSync } from 'node:child_process';
import { GIT_SAFE } from '../safety-lines.mjs';
import { configDir, home, real } from './paths.mjs';
import { claudePointer } from './claude-types.mjs';

const LEDGER = 'onscope-tested-trees';
const PROBE = 'onscope-mutation-probe';

// git with none of a caller's repo-locating variables (a hook exports GIT_DIR and friends), so -C decides the repo;
// other GIT_ variables (GIT_SSH_COMMAND, GIT_CONFIG_*) stay. GIT_SAFE keeps a read from taking a worker's index lock
// or running its hooks or fsmonitor.
const REPO_VARS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_PREFIX', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_DISCOVERY_ACROSS_FILESYSTEM'];
export const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.includes(k)));
const raw = (dir, ...args) => execFileSync('git', [...GIT_SAFE, '-C', dir, ...args], { encoding: 'utf8', env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
export const git = (dir, ...args) => raw(dir, ...args).trimEnd();

const common = (dir, name) => join(git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'), name);
export const ledgerPath = (dir) => common(dir, LEDGER);
export const treeOf = (dir, rev) => git(dir, 'rev-parse', '--verify', '--quiet', `${rev}^{tree}`);
// Clean: no change to a tracked file, a submodule (whatever diff.ignoreSubmodules says) or an untracked file (ignored
// ones, such as node_modules, do not count), and no file git status is told to skip (assume-unchanged, lowercase in
// ls-files -v; skip-worktree, S, as sparse checkout sets it), since its edits would not show.
// the whole repo's index, also from a subfolder (-C <sub>): ls-files alone lists only below it
export const hidesEdits = (dir) => git(dir, 'ls-files', '-v', '-z', '--', ':/').split('\0').some((l) => /^([a-z]|S) /.test(l));
// The status lines of the worktree at `dir`, without the tsconfig.json Claude Code writes there by itself (#1386).
export function changes(dir) {
  const top = git(dir, 'rev-parse', '--show-toplevel');
  return git(dir, 'status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=none').split('\0').filter((l) => l && !(l.startsWith('?? ') && claudePointer(top, l.slice(3))));
}
export const isClean = (dir) => !changes(dir).length && !hidesEdits(dir);

function lines(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const out = [];
  for (const line of text.split('\n')) {
    try {
      out.push(JSON.parse(line));
    } catch {}
  }
  return out;
}
// A record needs a string command and an integer exit; its tree needs no check of its own, since a record counts only
// when its tree equals one git printed.
const records = (dir) => lines(ledgerPath(dir)).filter((r) => r && typeof r.command === 'string' && Number.isInteger(r.exit));

// #1323: a `done-check.mjs --ci` record, {command, exit: null, tree, head, ci}: CI ran the suite and this machine what CI
// skipped. No integer exit, so a reader that knows only runs made here (latest, an older onscope) skips the line and never
// takes it for a pass; one that reads it (newestRun) must ask GitHub first (ci-run.mjs verify).
const isCi = (r) => r?.exit === null && typeof r.command === 'string' && typeof r.head === 'string' && Number.isInteger(r.ci?.run) && typeof r.ci.repo === 'string' && Array.isArray(r.ci.files) && Array.isArray(r.ci.skipped);
export const recordCi = (dir, { command, tree, head, ci }) => append(ledgerPath(dir), { command, exit: null, tree, head, ci });
const allRuns = (dir) => lines(ledgerPath(dir)).filter((r) => isCi(r) || (r && typeof r.command === 'string' && Number.isInteger(r.exit)));
export const newestRun = (dir, tree, command) => allRuns(dir).filter((r) => r.tree === tree && r.command === command).at(-1) ?? null;

// The newest record of this tree and command run here, or null.
export const latest = (dir, tree, command) => records(dir).filter((r) => r.tree === tree && r.command === command).at(-1) ?? null;
// What a --ci record says of tests CI ran and this machine skipped (no browser here, say); '' for none.
export const ciOnly = ({ ciOnly: names = [] }) => (names.length ? `; ${names.length} test${names.length > 1 ? 's' : ''} CI ran ${names.length > 1 ? 'were' : 'was'} skipped here: ${names.join('; ')}` : '');
// What a pass by CI says of a red run here of the same tree and command, which it does not take back; '' for none.
export const redHere = (dir, tree, command) => {
  const r = latest(dir, tree, command);
  return r && r.exit !== 0 ? `; a run here of the same tree failed (exit ${r.exit} at ${r.time})` : '';
};

// One short append of a whole line (whole lines, even with two writers); a last line cut by a crash is ended first, so
// this record is not glued onto it and lost.
function append(file, rec) {
  const line = JSON.stringify({ ...rec, time: new Date().toISOString() });
  let torn = false;
  try {
    const text = readFileSync(file, 'utf8');
    torn = text !== '' && !text.endsWith('\n');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  appendFileSync(file, `${torn ? '\n' : ''}${line}\n`);
}
// counts: totals().result(), summed from the check's own output (#821), when it printed any
export const record = (dir, { command, exit, tree, head, counts }) => append(ledgerPath(dir), { command, exit, tree, head, ...counts });

// #821: the totals node --test prints at the end of a run ("ℹ pass 12" from the spec reporter, "# pass 12" from TAP),
// summed over every summary in the output (a suite of several node --test steps prints one each). Read line by line as
// the output arrives, so no length of output drops one; only an unindented line counts, so a test's own output or an
// assertion diff quoting a summary (indented by the reporter) does not. result() is null when none was printed.
const COUNT = /^(?:ℹ|#) (tests|pass|fail|cancelled|skipped|todo) (\d+)\r?$/;
export function totals() {
  const c = { pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
  let summaries = 0, rest = '';
  const line = (l) => {
    const m = COUNT.exec(l.replace(/\x1b\[[0-9;]*m/g, ''));
    if (m?.[1] === 'tests') summaries++;
    else if (m) c[m[1]] += Number(m[2]);
  };
  return {
    add(text) {
      const ls = (rest + text).split('\n');
      rest = ls.pop();
      ls.forEach(line);
    },
    result() {
      if (rest) line(rest);
      rest = '';
      return summaries ? { ...c, summaries } : null;
    },
  };
}

// #821: the mutation probe file, <git common dir>/onscope-mutation-probe: one JSON line per mutant run by
// `done-check.mjs --mutant <label>`: {tree, head, label, diff, command, exit, time}. tree is HEAD's tree the mutant
// changes, diff the sha1 of `git diff HEAD` (the mutant itself). A mutant is killed when the check failed on it.
const probePath = (dir) => common(dir, PROBE);
export const recordMutant = (dir, rec) => append(probePath(dir), rec);
// The newest run of each label on this tree. A run that said nothing of the mutant (timed out, stopped, could not
// start) is a line with `counted: false`: it clears an earlier run of the label, which no longer counts (#915 1).
export function mutantsOf(dir, tree) {
  const by = new Map();
  for (const r of lines(probePath(dir))) {
    if (!r || r.tree !== tree || typeof r.label !== 'string') continue;
    if (r.counted === false) by.delete(r.label);
    else if (Number.isInteger(r.exit)) by.set(r.label, r);
  }
  return [...by.values()];
}

// #821: the PR body's Checks block, from what the runs saved: HEAD and its tree, the newest ledger record of each
// command on that tree, and the mutants run on it. A worker pastes it as printed; the review compares its head with
// the PR head. It names no run it did not find.
// The block's words for a head with no run, which the review's checks-head.mjs reads back.
export const NO_RUN = 'No check recorded on this tree';
// #1308: the block goes into a public PR body, so no home path is printed: ~ for the home folder (this account's, also as
// Claude Code's folder names spell it, or another's), <plugin> for an installed plugin's folder.
// Only what is printed changes; the ledger keeps the command as run, which --tested compares.
// It would rather take out too much: `GET /users/list` prints as `GET ~`, an absolute /tmp/repo/src/home/x as
// /tmp/repo/src/~, and in `/Users/<name> src/x` the words up to the next / may be the name's. A relative src/users/list
// stays.
const escaped = (s) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
// Where an absolute path starts: after no path or word character, or right after a flag (-I/Users/…).
const START = String.raw`(?<![\w.~-]|<plugin>)`;
const FLAG = String.raw`(?<=(?<![\w./~-])-{1,2}[A-Za-z][\w-]*)`;
// An account's folder name: a quote or an escaped space inside it, and more words when a / or a quote ends them.
const NAME = String.raw`(?:[^/\\\s'"${'`'}:;,)]|\\[ ']|'\\''|['"](?=\w))+(?:(?: +[^-/\\\s'"${'`'}:;,()&|<>=][^/\\\s'"${'`'}:;,()&|<>=]*){1,3}(?=[/\\'"]))?`;
const HOMES = new RegExp(String.raw`(?:${START}|${FLAG})(/+(?:[^/\s'"${'`'}:;,()]+/+)*?)(?:Users|home)/+${NAME}`, 'gi');
const WINDOWS_HOMES = new RegExp(String.raw`(?<![A-Za-z0-9])[A-Z]:[\\/]+Users[\\/]+${NAME}`, 'gi');
// Another account's folder as Claude Code spells it, whole: where its name ends cannot be told. -home-… only as a folder.
const DASHED_HOMES = /(?<![\w-])(?:[A-Za-z]-)?-Users-[A-Za-z0-9-]+|(?<=\/)-home-[A-Za-z0-9-]+/g;
function homeless(text) {
  const [mine, cache] = [home(), join(configDir(), 'plugins', 'cache')];
  let out = text;
  for (const p of [real(cache), cache]) out = out.replace(new RegExp(`${escaped(p)}(?:/[^/\\s]+){3}(?=/)`, 'g'), '<plugin>');
  for (const h of [real(mine), mine].filter((p) => p !== '/')) {
    const nested = h.lastIndexOf('/') > 0; // /app or /root is also a folder's name in src/app: only at a path's start, and "-root" alone reads as a flag
    out = out.replace(new RegExp(`${nested ? '' : `(?:${START}|(?<=(?<![\\w./~-])-[A-Za-z]))`}${escaped(h)}(?![\\w-]|\\.\\w)`, 'g'), '~');
    if (nested) out = out.replace(new RegExp(`${h.replace(/[^A-Za-z0-9]/g, '-')}(?![A-Za-z0-9])`, 'g'), '~');
  }
  return out.replace(WINDOWS_HOMES, '~')
    .replace(HOMES, (_, before) => (/[^/]/.test(before) ? before : before.slice(1)) + '~')
    .replace(DASHED_HOMES, '~')
    .replace(/~\/\.claude\/plugins\/cache(?:\/[^/\s]+){3}(?=\/)/g, '<plugin>');
}
export function checksBlock(dir, role) {
  const head = git(dir, 'rev-parse', 'HEAD'), tree = treeOf(dir, 'HEAD'), short = (h) => String(h ?? '').slice(0, 7);
  const out = ['### Checks', `Head \`${short(head)}\` (tree \`${short(tree)}\`), printed by \`worker.mjs --checks\` from the saved run output; numbers outside this block were typed by hand.`, ''];
  if (!isClean(dir)) out.push('- The worktree has uncommitted or untracked files: what follows covers the committed head only.');
  const runs = new Map();
  for (const r of allRuns(dir)) if (r.tree === tree) runs.set(r.command, r);
  // #1416: only a repo that has the script is told to run it; elsewhere the check is the worker's role's, or the repo's.
  if (!runs.size) out.push(`- ${NO_RUN}: ${existsSync(join(git(dir, 'rev-parse', '--show-toplevel'), 'scripts', 'done-check.mjs'))
    ? 'run `node scripts/done-check.mjs` on the committed, clean worktree.'
    : `this repo has no scripts/done-check.mjs: run ${role ? `the ${role} role's done-check (your brief's "Role done-check" line)` : "the repo's own checks"} on the committed, clean worktree and write each command with its result under this block.`}`);
  for (const r of runs.values()) {
    if (r.ci) {
      const { run, parts, pass, ran, skipped } = r.ci;
      out.push(`- \`${r.command}\` exit 0 by CI run ${run} (${parts} parts, ${pass} pass) and here, for the ${ran + skipped.length} tests CI skipped: ${ran} ran and passed, ${skipped.length} skipped here too${skipped.length ? ` (${skipped.join('; ')})` : ''}${ciOnly(r.ci)}${redHere(dir, tree, r.command)} (at ${r.time}, on head \`${short(r.head)}\`).`);
      continue;
    }
    const n = ['pass', 'fail', 'skipped'].every((k) => Number.isInteger(r[k])) ? `: ${r.pass} pass, ${r.fail} fail${r.cancelled ? `, ${r.cancelled} cancelled` : ''}, ${r.skipped} skipped${r.todo ? `, ${r.todo} todo` : ''}` : ': no test totals in its output';
    out.push(`- \`${r.command.replace(/\s*\n\s*/g, ' ')}\` exit ${r.exit}${n} (at ${r.time}, on head \`${short(r.head)}\`).`);
  }
  const ms = mutantsOf(dir, tree);
  if (ms.length) {
    const survived = ms.filter((m) => m.exit === 0);
    out.push(`- Mutation probe: ${ms.length} mutants, ${ms.length - survived.length} killed, ${survived.length} survived${survived.length ? `: ${survived.map((m) => m.label).join('; ')}` : ''}.`);
  }
  return homeless(out.join('\n'));
}

// #759: the one version-bump rule, read by the ledger's release diff below and by the review's depth 0
// (skills/review/scripts/depth.mjs), so the two never disagree on what a release may change. A release version is a
// string such as "1.2.3", "v1.2.3", "1.2.3-rc.1" or "1.2.3+b1"; a schema's "version": 1 is data and stays.
const VERSION = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]*)?$/;
// package.json's release version from its text, or null.
export function packageVersion(text) {
  try {
    const v = JSON.parse(text).version;
    return typeof v === 'string' && VERSION.test(v) ? v : null;
  } catch {
    return null;
  }
}
// A JSON file is equal once the version fields a release bumps are dropped: its own top-level "version", a lockfile's
// packages[""].version and a marketplace's plugins[].version; a dependency's version is never dropped.
const BUMPED = Symbol('a release version'); // no JSON value equals it
const unversioned = (text) => {
  const j = JSON.parse(text);
  for (const o of [j, j?.packages?.[''], ...(Array.isArray(j?.plugins) ? j.plugins : [])]) if (o && typeof o === 'object' && typeof o.version === 'string' && VERSION.test(o.version)) o.version = BUMPED; // kept as a mark: a removed or added version is a change
  return j;
};
// Is the change of one file from text a to text b only a version bump? A .json file (any case): equal once unversioned,
// both parsing. A .md file: only its first line changed (the rules.md header), and it equals the old line with
// package.json's old version swapped for its new one (from, to: base's and head's, both needed and different); any
// other line naming a version, or another version, is something Claude acts on. Any other file: no.
export function versionBump(path, a, b, { from, to } = {}) {
  if (/\.json$/i.test(path)) {
    try {
      return isDeepStrictEqual(unversioned(a), unversioned(b));
    } catch {
      return false; // a file that does not parse is no version bump
    }
  }
  if (!/\.md$/i.test(path) || !from || !to) return false;
  const [x, y] = [a.split('\n'), b.split('\n')];
  return x.length === y.length && x[0] !== y[0] && x[0].split(from).join(to) === y[0] && x.slice(1).every((l, i) => l === y[i + 1]);
}

// package.json's release version at a revision, or null (none, or no package.json there).
export function versionAt(dir, rev) {
  try {
    return packageVersion(raw(dir, 'show', `${rev}:package.json`));
  } catch {
    return null;
  }
}

// A release diff: head differs from base only in version fields and release notes, so base's pass covers head. Each
// changed path is one of: an added docs/release-notes-*.md, a changed CHANGELOG.md, or a version bump by the rule above
// (a JSON or Markdown file). Anything else (a delete, a rename, a new file, a mode change, any other change, code with a
// version in it) is not, nor is a path git cannot show (a submodule).
const NOTES = /^docs\/release-notes-[^/]+\.md$/;
const show = (dir, rev, path) => raw(dir, 'show', `${rev}:${path}`); // untrimmed: a trailing-whitespace change is a change
export function releaseOnly(dir, base, head) {
  // --raw -z: ":<old mode> <new mode> <old blob> <new blob> <status>\0<path>\0" per path; --no-renames keeps every
  // entry at two fields (a rename would add a third), whatever diff.renames says
  const changed = git(dir, 'diff', '--raw', '--no-renames', '--no-abbrev', '-z', base, head).split('\0').filter(Boolean);
  const versions = { from: versionAt(dir, base), to: versionAt(dir, head) };
  for (let i = 0; i < changed.length; i += 2) {
    const [oldMode, newMode, , , status] = changed[i].slice(1).split(' '), path = changed[i + 1];
    if ((status === 'A' && NOTES.test(path)) || (status === 'M' && path === 'CHANGELOG.md')) continue;
    if (status !== 'M' || oldMode !== newMode) return false; // a mode change (an executable bit) is a change
    let a, b;
    try {
      [a, b] = [show(dir, base, path), show(dir, head, path)];
    } catch {
      return false;
    }
    if (!versionBump(path, a, b, versions)) return false;
  }
  return true;
}
