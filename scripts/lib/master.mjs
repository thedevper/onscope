// The line that starts a master session (skills/master), shared by worker.mjs --master-settings and /setup.
// No imports: the secret-scan hook loads setup.mjs (through safety.mjs), and its load chain stays out of skills/.

// The MCP flags come first: --mcp-config takes several values and would swallow what follows (spike).
export const MCP = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'];

// The owner types the start line as printed, possibly into fish, which reads \\ and \' as escapes even inside
// single quotes. A path with a backslash would reach claude changed, so it is refused.
export function noBackslash(paths) {
  const bad = paths.find((p) => p.includes('\\'));
  if (bad) throw new Error(`${bad} has a backslash (\\); fish, a shell the owner may type the master start line into, reads it as an escape even inside single quotes, so onscope refuses it. Use a Claude config folder whose path has no backslash`);
}

// Shell-quoted, so a $, quote or space in the path stays literal (sh, bash, zsh and fish alike).
const quote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
// Put before a worker's claude: Claude Code's prompt suggestion (the dim guess at the next prompt) reads as a
// draft on a screen with no text attributes (Terminal's `contents`), so the pane refused the owner's answer
// whenever one showed (2026-11-04). Off, a non-empty prompt box is always a real draft. The env var, not the
// promptSuggestionEnabled setting: it wins over that setting (code.claude.com/docs/en/env-vars). A shell
// assignment, not `env`: restart.mjs and the pane's reopen type a bare `claude`, which may be a shell alias
// or function (sh, bash, zsh, fish 3.1+).
export const NO_SUGGESTIONS = 'CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false';
// A fixed name, so workers reach the master by it after a restart too (a default name changes each start).
export const MASTER_NAME = 'onscope-master';
// `mode`: permission flags to pass on, from modeFlags (plain words only, so they need no quoting).
export function masterStartLine(file, mode = []) {
  noBackslash([file]);
  return ['claude', ...mode, MCP[0], MCP[1], quote(MCP[2]), '--setting-sources user --settings', quote(file), '--name', MASTER_NAME].join(' ');
}

// The permission flags on a Claude Code command line (argv[0] is the program), so a master opened from a
// session starts in that session's mode (owner 2026-11-04: asked from a bypass session, it opened in auto).
// Only the mode given at start is seen: one switched later with Shift+Tab is not on the command line.
export function modeFlags(argv) {
  const keep = [];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dangerously-skip-permissions') keep.push(a);
    else if (a === '--permission-mode' && /^[A-Za-z]+$/.test(argv[i + 1] ?? '')) keep.push(a, argv[++i]);
    else if (/^--permission-mode=[A-Za-z]+$/.test(a)) keep.push(a);
  }
  return keep;
}
