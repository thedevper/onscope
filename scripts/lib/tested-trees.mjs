// #641: the tested-trees ledger, one JSON line per check run on a clean tree, in <git common dir>/onscope-tested-trees:
// {command, exit, tree, head, time}. The git common dir is shared by a clone and all its worktrees, so a worker's run in
// its worktree is seen by the master reading the main clone. Keyed by the tree (git's own hash of the files), so the
// same files under another commit (a squash, a reworded message) count as tested. The newest record of a tree and
// command wins, so a newer red vetoes an older pass. Lines that are no JSON record (the owner's old pre-push hook wrote
// one bare tree hash per line until dotclaude #102 removed it, 2026-11-27) are ignored: they prove no command.
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { execFileSync } from 'node:child_process';
import { GIT_SAFE } from '../safety-lines.mjs';

const LEDGER = 'onscope-tested-trees';

// git with none of a caller's repo-locating variables (a hook exports GIT_DIR and friends), so -C decides the repo;
// other GIT_ variables (GIT_SSH_COMMAND, GIT_CONFIG_*) stay. GIT_SAFE keeps a read from taking a worker's index lock
// or running its hooks or fsmonitor.
const REPO_VARS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_PREFIX', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_DISCOVERY_ACROSS_FILESYSTEM'];
export const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.includes(k)));
const raw = (dir, ...args) => execFileSync('git', [...GIT_SAFE, '-C', dir, ...args], { encoding: 'utf8', env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
export const git = (dir, ...args) => raw(dir, ...args).trimEnd();

const ledgerPath = (dir) => join(git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'), LEDGER);
export const treeOf = (dir, rev) => git(dir, 'rev-parse', '--verify', '--quiet', `${rev}^{tree}`);
// Clean: no change to a tracked file, a submodule (whatever diff.ignoreSubmodules says) or an untracked file (ignored
// ones, such as node_modules, do not count), and no file git status is told to skip (assume-unchanged, lowercase in
// ls-files -v; skip-worktree, S, as sparse checkout sets it), since its edits would not show.
export const isClean = (dir) =>
  git(dir, 'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none') === '' &&
  !git(dir, 'ls-files', '-v', '-z').split('\0').some((l) => /^([a-z]|S) /.test(l));

const HASH = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
function records(dir) {
  let text;
  try {
    text = readFileSync(ledgerPath(dir), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const out = [];
  for (const line of text.split('\n')) {
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (r && typeof r.command === 'string' && Number.isInteger(r.exit) && HASH.test(r.tree)) out.push(r);
  }
  return out;
}

// The newest record of this tree and command, or null.
export const latest = (dir, tree, command) => records(dir).filter((r) => r.tree === tree && r.command === command).at(-1) ?? null;

export function record(dir, { command, exit, tree, head }) {
  const file = ledgerPath(dir), line = JSON.stringify({ command, exit, tree, head, time: new Date().toISOString() });
  let torn = false; // a last line cut by a crash is ended first, so this record is not glued onto it and lost
  try {
    const text = readFileSync(file, 'utf8');
    torn = text !== '' && !text.endsWith('\n');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  appendFileSync(file, `${torn ? '\n' : ''}${line}\n`); // one short append: whole lines, even with two writers
}

// A release diff: head differs from base only in version fields and release notes, so base's pass covers head. Each
// changed path is one of: an added docs/release-notes-*.md, a changed CHANGELOG.md, a JSON file equal once its version fields
// are dropped (a top-level release "version", and a lockfile's packages[""].version), or a Markdown file equal once
// base's package.json version is swapped for head's (code is never swapped: '0.4.1' to '0.4.2' in a comparison is a
// change). Anything else (a delete, a rename, a new file, a mode change, any other change) is not, nor is a path git
// cannot show (a submodule).
const NOTES = /^docs\/release-notes-[^/]+\.md$/;
const show = (dir, rev, path) => raw(dir, 'show', `${rev}:${path}`); // untrimmed: a trailing-whitespace change is a change
const versionOf = (dir, rev) => {
  try {
    const v = JSON.parse(show(dir, rev, 'package.json')).version;
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
};
// Only a release version (a "1.2.3" string) is dropped: a schema's "version": 1 is data and stays.
const SEMVER = /^\d+\.\d+\.\d+([-+][\w.+-]*)?$/;
const unversioned = (text) => {
  const j = JSON.parse(text);
  for (const o of [j, j?.packages?.['']]) if (o && typeof o === 'object' && SEMVER.test(o.version)) delete o.version;
  return j;
};
export function releaseOnly(dir, base, head) {
  // --raw -z: ":<old mode> <new mode> <old blob> <new blob> <status>\0<path>\0" per path
  const changed = git(dir, 'diff', '--raw', '--no-renames', '--no-abbrev', '-z', base, head).split('\0').filter(Boolean);
  const oldV = versionOf(dir, base), newV = versionOf(dir, head);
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
    if (path.endsWith('.json')) {
      try {
        if (isDeepStrictEqual(unversioned(a), unversioned(b))) continue;
      } catch {}
      return false;
    }
    if (!path.endsWith('.md') || !oldV || !newV || oldV === newV || a.split(oldV).join(newV) !== b) return false;
  }
  return true;
}
