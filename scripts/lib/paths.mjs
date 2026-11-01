// Where onscope reads and writes. Every path comes from the environment so tests
// can point HOME or CLAUDE_CONFIG_DIR at a temp dir.
import { homedir, userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The plugin root: CLAUDE_PLUGIN_ROOT inside a hook, else two levels above this file.
export function pluginRoot() {
  return process.env.CLAUDE_PLUGIN_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

// An absolute, normalised path, or undefined. A relative value would follow each process's
// cwd. The config dir itself may never be the filesystem root; a home may (root in a container).
function absDir(value, { root = false } = {}) {
  if (!value || !isAbsolute(value)) return undefined;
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
