// The review lens's throwaway copy of a checkout (#868): only what a review needs, under one prefix.
//   node lens-copy.mjs [checkout]   prints the new folder's path; the caller removes it with --remove when done.
//   node lens-copy.mjs --remove <folder>   moves a folder made here or by repo-states.mjs to the Trash. Anything else is
// refused with exit 2 and nothing touched: a cleanup once ran `trash` on a variable a failed copy had left empty, and it
// resolved to the disk's root (2026-12-22). Exit 1 when trash fails: the folder left is named.
// On stderr it names the command each test or probe in the copy runs through: one of the machine's heavy-check slots
// (#1243, scripts/lib/heavy-slot.mjs), so a review never stacks on the workers' suites past the machine's memory.
// The copy holds the tracked and the untracked-but-not-ignored files (git ls-files -co --exclude-standard), a
// submodule's the same way, not .git or ignored build output. A tracked file the change deleted is skipped, and so is
// an untracked nested repo or worktree (a main clone's .claude/worktrees/). Ignored dependency folders (node_modules,
// .venv, venv, at any depth) are symlinks to the checkout's own. Files are cloned copy-on-write where the volume can.
// The folder is <temp>/onscope-lens.XXXXXX, so a stale one can be found by name; a failed copy removes its own.
import { execFileSync, spawnSync } from 'node:child_process';
import { constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { quote } from '../../../scripts/lib/quote.mjs';
import { cleanEnv } from '../../../scripts/lib/tested-trees.mjs';
import { GIT_SAFE } from '../../../scripts/safety-lines.mjs';

const DEPS = new Set(['node_modules', '.venv', 'venv']);
const list = (dir, ...args) => execFileSync('git', [...GIT_SAFE, '-C', dir, 'ls-files', '-z', ...args],
  { encoding: 'utf8', env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30 }).split('\0').filter(Boolean);

// lstat, not existsSync: a broken link is there too.
const present = (p) => { try { lstatSync(p); return true; } catch { return false; } };

function copyTree(src, dest) {
  const files = new Set(list(src, '-co', '--exclude-standard')); // a conflicted path is listed once per stage
  const ignored = list(src, '-o', '-i', '--exclude-standard', '--directory');
  // A tracked path under a folder that is now a link (ignored or not, any case) is never copied through the link,
  // which may point outside the checkout: its folder's real path must be its path in the checkout.
  const real = new Map();
  const inside = (folder) => {
    if (!real.has(folder)) {
      let r = null;
      try { r = realpathSync(join(src, folder)); } catch { /* gone: its files are skipped below */ }
      real.set(folder, r === join(src, folder));
    }
    return real.get(folder);
  };
  for (const f of files) {
    if (f.endsWith('/')) continue; // an untracked nested repo or worktree
    if (dirname(f) !== '.' && !inside(dirname(f))) continue;
    const from = join(src, f);
    let st;
    try { st = lstatSync(from); } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') continue; // deleted, or its folder replaced by a file
      throw e;
    }
    if (st.isDirectory()) { // a submodule, read with its own listing; one never initialised stays an empty folder
      if (existsSync(join(from, '.git'))) copyTree(from, join(dest, f));
      else mkdirSync(join(dest, f), { recursive: true });
      continue;
    }
    if (st.isSymbolicLink()) { // as it is, never followed (a link to the repo itself would recurse)
      mkdirSync(join(dest, dirname(f)), { recursive: true });
      symlinkSync(readlinkSync(from), join(dest, f));
      continue;
    }
    cpSync(from, join(dest, f), { preserveTimestamps: true, mode: constants.COPYFILE_FICLONE });
  }
  // Ignored folders, collapsed (`build/`, `packages/a/node_modules/`): link the dependency ones.
  for (const d of ignored) {
    const rel = d.replace(/\/$/, '');
    if (!DEPS.has(basename(rel)) || present(join(dest, rel))) continue; // already reached through a link above it
    mkdirSync(join(dest, dirname(rel)), { recursive: true });
    symlinkSync(join(src, rel), join(dest, rel));
  }
}

// { at }, the real path of `p` when it is a folder mkdtemp made here or in repo-states.mjs, else { why }: a real folder, not a link, named
// as they name it, directly under the temp folder by its real path. resolve() takes off a trailing slash, through which
// lstat would follow a link.
function ours(p) {
  if (!p || !isAbsolute(p)) return { why: 'not an absolute path' };
  const named = resolve(p);
  try {
    if (!lstatSync(named).isDirectory()) return { why: 'not a folder (a link or a file)' };
    const at = realpathSync(named);
    if (dirname(at) !== realpathSync(tmpdir())) return { why: 'not directly under the temp folder' };
    return /^(?:onscope-lens\.|repo-states-)[A-Za-z0-9]{6}$/.test(basename(at)) ? { at } : { why: 'not a name lens-copy or repo-states gives' };
  } catch (e) {
    return { why: e.code ?? e.message };
  }
}

if (process.argv[2] === '--remove') {
  const [p, ...more] = process.argv.slice(3);
  const { at, why } = more.length ? { why: 'give one folder' } : ours(p);
  if (why) {
    console.error(`lens-copy: not removed: ${JSON.stringify(p ?? '')}: ${why}; nothing was touched`);
    process.exit(2);
  }
  const r = spawnSync('trash', [at], { encoding: 'utf8' });
  if (r.status !== 0) console.error(`lens-copy: trash failed (${(r.stderr || r.error?.message || `exit ${r.status}`).trim()}); left: ${at}`);
  process.exit(r.status === 0 ? 0 : 1);
}

try {
  const src = realpathSync(process.argv[2] ?? '.');
  const temp = realpathSync(tmpdir());
  if (temp === src || temp.startsWith(src + sep)) throw new Error(`the temp folder ${temp} is inside ${src}`);
  const dest = mkdtempSync(join(temp, 'onscope-lens.'));
  try {
    copyTree(src, dest);
  } catch (e) {
    rmSync(dest, { recursive: true, force: true }); // only the temp folder made just above, never the checkout
    throw e;
  }
  console.log(dest);
  console.error(`run each test or probe as: node ${quote(fileURLToPath(new URL('../../../scripts/lib/heavy-slot.mjs', import.meta.url)))} run --label 'review lens' --low-wait 5 -- <command>`);
} catch (e) {
  console.error(`lens-copy: ${String(e.stderr || e.message).trim()}`);
  process.exit(1);
}
