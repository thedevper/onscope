// Where onscope reads and writes. Every path comes from the environment so tests
// can point HOME or CLAUDE_CONFIG_DIR at a temp dir.
import { homedir, userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The plugin root: CLAUDE_PLUGIN_ROOT inside a hook, else two levels above this file.
export function pluginRoot() {
  return process.env.CLAUDE_PLUGIN_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

// An absolute, normalised path that is not the filesystem root, or undefined. Every write
// target is built from the config dir, so a relative value (it would follow each process's
// cwd) or "/" is never used.
function absDir(value) {
  if (!value || !isAbsolute(value)) return undefined;
  const dir = resolve(value);
  return dir === dirname(dir) ? undefined : dir;
}

// The user's Claude Code config dir, honouring CLAUDE_CONFIG_DIR like Claude Code does. A hook
// may run without CLAUDE_CONFIG_DIR (bg sessions drop env), but it always gets
// CLAUDE_PLUGIN_DATA = <config>/plugins/data/<id>, so the config dir is read back from that.
export function configDir() {
  const set = absDir(process.env.CLAUDE_CONFIG_DIR);
  if (set) return set;
  const data = absDir(process.env.CLAUDE_PLUGIN_DATA);
  if (data && basename(dirname(data)) === 'data' && basename(dirname(dirname(data))) === 'plugins') {
    const config = absDir(dirname(dirname(dirname(data))));
    if (config) return config;
  }
  // os.homedir() returns $HOME even when it is empty, so fall back to the account's home.
  const home = absDir(process.env.HOME) ?? absDir(homedir()) ?? userInfo().homedir;
  return join(home, '.claude');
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
