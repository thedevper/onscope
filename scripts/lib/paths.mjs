// Where onscope reads and writes. Every path comes from the environment so tests
// can point HOME or CLAUDE_CONFIG_DIR at a temp dir.
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The plugin root: CLAUDE_PLUGIN_ROOT inside a hook, else two levels above this file.
export function pluginRoot() {
  return process.env.CLAUDE_PLUGIN_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

// The user's Claude Code config dir, honouring CLAUDE_CONFIG_DIR like Claude Code does. A hook
// may run without CLAUDE_CONFIG_DIR (bg sessions drop env), but it always gets
// CLAUDE_PLUGIN_DATA = <config>/plugins/data/<id>, so the config dir is read back from that.
export function configDir() {
  if (process.env.CLAUDE_CONFIG_DIR) return process.env.CLAUDE_CONFIG_DIR;
  const data = process.env.CLAUDE_PLUGIN_DATA;
  if (data && basename(dirname(data)) === 'data' && basename(dirname(dirname(data))) === 'plugins') return dirname(dirname(dirname(data)));
  return join(process.env.HOME || homedir(), '.claude');
}

export function settingsPath() {
  return join(configDir(), 'settings.json');
}

// What /setup added to settings.json. One fixed place in the config dir, never the plugin
// data dir: CLAUDE_PLUGIN_DATA is set in some runs and not others, and the record must not split.
export function setupStatePath() {
  return join(configDir(), 'onscope', 'setup-state.json');
}

// All onscope data: one fixed folder in the config dir. Not CLAUDE_PLUGIN_DATA: hooks get it,
// mods and the model's Bash do not, and its name depends on the marketplace, so hooks and
// scripts would read and write different folders.
export function dataDir() {
  return join(configDir(), 'onscope');
}
