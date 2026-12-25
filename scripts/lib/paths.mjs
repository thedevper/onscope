// Where onscope reads and writes. Every path comes from the environment so tests
// can point HOME or CLAUDE_CONFIG_DIR at a temp dir.
import { existsSync, realpathSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// The plugin root: CLAUDE_PLUGIN_ROOT inside a hook, else two levels above this file.
export function pluginRoot() {
  return process.env.CLAUDE_PLUGIN_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

// An absolute, normalised path, or undefined. A relative value would follow each process's
// cwd. The config dir itself may never be the filesystem root; a home may (root in a container).
// On Windows a path must name its drive or share: /c/Users/x (Git Bash's form of C:\Users\x) counts as absolute there,
// and would resolve to C:\c\Users\x, another folder, with none of the user's switches or settings in it.
function absDir(value, { root = false } = {}) {
  if (!value || !isAbsolute(value) || (process.platform === 'win32' && parse(value).root.length < 2)) return undefined;
  const dir = resolve(value);
  return !root && dir === dirname(dir) ? undefined : dir;
}

// The account's home when HOME is empty or relative. os.homedir() returns $HOME even when it is
// empty; userInfo() throws when the uid has no passwd entry.
export function home() {
  const dir = absDir(process.env.HOME, { root: true }) ?? absDir(homedir(), { root: true });
  if (dir) return dir;
  try {
    return userInfo().homedir;
  } catch {
    throw new Error('no usable home folder: set HOME or CLAUDE_CONFIG_DIR to an absolute path');
  }
}

// The user's Claude Code config dir, honouring CLAUDE_CONFIG_DIR like Claude Code does. A set
// but relative or root CLAUDE_CONFIG_DIR is refused, never replaced: it names the profile the
// user chose, and falling back would write settings into another one. A hook may run without
// CLAUDE_CONFIG_DIR (bg sessions drop env), but it always gets
// CLAUDE_PLUGIN_DATA = <config>/plugins/data/<id>, so the config dir is read back from that.
export function configDir() {
  const raw = process.env.CLAUDE_CONFIG_DIR;
  if (raw) {
    const set = absDir(raw);
    if (!set) throw new Error(`CLAUDE_CONFIG_DIR must be an absolute path, not the filesystem root; got "${raw}"`);
    return set;
  }
  const data = absDir(process.env.CLAUDE_PLUGIN_DATA);
  if (data && basename(dirname(data)) === 'data' && basename(dirname(dirname(data))) === 'plugins') {
    const config = absDir(dirname(dirname(dirname(data))));
    if (config) return config;
  }
  return join(home(), '.claude');
}

export function settingsPath() {
  return join(configDir(), 'settings.json');
}

// What /setup added to settings.json, in the data dir like everything else.
export function setupStatePath() {
  return join(configDir(), 'onscope', 'setup-state.json');
}

// All onscope data: one fixed folder in the config dir. Not CLAUDE_PLUGIN_DATA: hooks get it,
// mods and the model's Bash do not, and its name depends on the marketplace, so hooks and
// scripts would read and write different folders.
export function dataDir() {
  return join(configDir(), 'onscope');
}

// The real path, case and links resolved by the OS. The .native form matters on a
// case-insensitive volume: the JS form keeps the case it was given, so /USERS/x would not
// equal /Users/x. A path that does not exist yet keeps its missing tail on the real parent.
export function real(p) {
  const abs = resolve(p);
  try {
    return realpathSync.native(abs);
  } catch {
    const up = dirname(abs);
    return up === abs ? abs : join(real(up), basename(abs));
  }
}

// Whether path p is dir or inside it (both as given; no resolving).
export const under = (p, dir) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);

// HOME itself, a folder above it, or the root: never a project folder.
export function atOrAboveHome(p) {
  const h = real(home());
  const d = real(p);
  return d === h || d === dirname(d) || h.startsWith(d + sep);
}

// The project a per-project write goes to: the nearest folder above dir (or the cwd) holding
// .git, so a subfolder shares its repo's settings and answers. The walk stops below HOME, so a
// dotfiles repo at HOME is never the project. With no .git found, an explicit dir is the
// project. HOME itself, a link to it, or a folder holding it (such as /) never is. Throws with
// the reason.
export function projectRoot(dir) {
  const h = real(home());
  const start = resolve(dir ?? process.cwd());
  const underHome = real(start).startsWith(h + sep);
  let root = dir === undefined ? undefined : start;
  for (let d = start; real(d) !== h; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) {
      root = d;
      break;
    }
    if (dirname(d) === d) break;
  }
  if (root === undefined) throw new Error(`no .git found ${underHome ? 'below the home folder' : 'above this folder'}: pass --dir <project root>`);
  if (real(root) === h) throw new Error(`${root} is the home folder, not a project: pass --dir <project root>`);
  // "/" or any folder that holds HOME is far too wide to be one project.
  if (atOrAboveHome(root)) throw new Error(`${root} holds the home folder, not a project: pass --dir <project root>`);
  return root;
}
