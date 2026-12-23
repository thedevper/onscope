// A check must not change an environment outside its own worktree (#1292). Git worktrees often link .venv or
// node_modules to the main clone's: a runner that installs before it runs writes through the link.
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';

// Where a path really lands, also when it, or what a link points to, does not exist yet.
function lands(path, depth = 0) {
  try { return realpathSync.native(path); } catch { /* missing: follow what there is */ }
  const up = dirname(path);
  if (up === path || depth > 40) return path;
  let link = null;
  try { if (lstatSync(path).isSymbolicLink()) link = readlinkSync(path); } catch { /* no such file */ }
  return link === null ? join(lands(up, depth + 1), basename(path)) : lands(resolve(lands(up, depth + 1), link), depth + 1);
}

// The top of root's worktree; root itself outside git.
function worktree(root) {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  return lands(r.status === 0 ? r.stdout.trim() : root);
}

const inside = (top, path) => path === top || path.startsWith(top.endsWith(sep) ? top : top + sep);

// The folder outside root's worktree that path (relative to root) lands in, else null.
export function outside(root, path) {
  const real = lands(resolve(root, path));
  return inside(worktree(root), real) ? null : real;
}

const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

// Whether a node_modules at dir or below it lands outside top: the root's own, a parent's, and every workspace member's.
// Links are not followed, only asked where their node_modules lands (a member folder may be a link itself; a link to a
// plain file holds none). A folder that cannot be read counts as linked. Dot folders are left out: .git, and worktrees
// nested in this one.
function linkedModules(top, dir) {
  if (!inside(top, lands(join(dir, 'node_modules')))) return true;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return true; }
  return entries.some((e) => {
    if (e.name === 'node_modules' || e.name.startsWith('.')) return false;
    if (e.isDirectory()) return linkedModules(top, join(dir, e.name));
    return e.isSymbolicLink() && !isFile(join(dir, e.name)) && !inside(top, lands(join(dir, e.name, 'node_modules')));
  });
}

// pnpm 11 and newer installs before `run` when node_modules does not match the lockfile (pnpm 10 can be set to). Through
// a node_modules that is linked from outside the worktree that rewrites the other clone's, so it is switched off there:
// the script then runs against the linked packages, as under npm. pnpm 10 reads the npm_ spelling, 11 the pnpm_ one.
// A run in any member installs the whole workspace, so the whole worktree is looked at.
export function pmEnv(root, pm) {
  if (pm !== 'pnpm') return {};
  const top = worktree(root);
  if (!linkedModules(top, top)) return {};
  return { pnpm_config_verify_deps_before_run: 'false', npm_config_verify_deps_before_run: 'false' };
}
