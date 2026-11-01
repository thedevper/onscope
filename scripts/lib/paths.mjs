// Where onscope reads and writes. Every path comes from the environment so tests
// can point HOME or CLAUDE_CONFIG_DIR at a temp dir.
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The plugin root: CLAUDE_PLUGIN_ROOT inside a hook, else two levels above this file.
export function pluginRoot() {
  return process.env.CLAUDE_PLUGIN_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

// The user's Claude Code config dir, honouring CLAUDE_CONFIG_DIR like Claude Code does.
export function configDir() {
  return process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME || homedir(), '.claude');
}

export function settingsPath() {
  return join(configDir(), 'settings.json');
}

// What /setup added to settings.json. One fixed place in the config dir, never the plugin
// data dir: CLAUDE_PLUGIN_DATA is set in some runs and not others, and the record must not split.
export function setupStatePath() {
  return join(configDir(), 'onscope', 'setup-state.json');
}

// Plugin data: CLAUDE_PLUGIN_DATA inside a hook; outside one (a CLI run) the folder Claude Code
// gives onscope@onscope (plugins/data/<id>, with @ replaced by -).
export function dataDir() {
  return process.env.CLAUDE_PLUGIN_DATA || join(configDir(), 'plugins', 'data', 'onscope-onscope');
}
