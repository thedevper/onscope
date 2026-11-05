// What to install when node, git or claude is not on PATH, shared by the scripts (./tools.mjs) and the master
// pane (mods/lib/tools.ts). No imports: a mod loads it too. macOS hints (owner 2026-11-05: one line, no
// fallback paths).
const INSTALL = { node: 'brew install node', git: 'brew install git', claude: 'https://code.claude.com/docs/en/setup' };
export const missingTool = (name) => `ต้องติดตั้ง ${name} (${INSTALL[name]})`;
// The full tool paths master settings recorded before 0.3.1; onscope no longer reads them.
export const STALE_TOOL_KEYS = ['ONSCOPE_GIT', 'ONSCOPE_CLAUDE', 'ONSCOPE_NODE'];
// The ones a settings object still holds.
export const staleToolKeys = (settings) => (settings?.env && typeof settings.env === 'object' ? STALE_TOOL_KEYS.filter((k) => k in settings.env) : []);
