// The line that starts a master session (skills/master), shared by worker.mjs --master-settings, restart.mjs and
// the master pane. A master file: the core never imports it (tests/core-imports.test.mjs). Its one import is
// ./quote.mjs, which has none, so the pane can load it too.
import { quote } from './quote.mjs';

export { quote };

// The MCP flags come first: --mcp-config takes several values and would swallow what follows (spike).
export const MCP = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'];

// The owner types the start line as printed, possibly into fish, which reads \\ and \' as escapes even inside
// single quotes. A path with a backslash would reach claude changed, so it is refused.
export function noBackslash(paths) {
  const bad = paths.find((p) => p.includes('\\'));
  if (bad) throw new Error(`${bad} has a backslash (\\); fish, a shell the owner may type the master start line into, reads it as an escape even inside single quotes, so onscope refuses it. Use a Claude config folder whose path has no backslash`);
}

// Claude Code's prompt suggestion (the dim guess at the next prompt) reads as a draft on a screen with no
// text attributes (Terminal's `contents`), so the pane refused the owner's answer whenever one showed
// (2026-11-04). Every session onscope starts for a worker or reopens runs with it off, so a non-empty prompt
// box is a real draft. The env var, not the promptSuggestionEnabled setting: it wins over that setting
// (code.claude.com/docs/en/env-vars), and in a worktree the local settings file is the main checkout's,
// which would turn suggestions off in the owner's own sessions too.
export const SUGGESTIONS_OFF = 'CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false';
// The start of a command line that runs `claude` with suggestions off. An absolute path goes through `env`,
// which every shell runs (fish before 3.1, csh and nushell have no `VAR=value cmd`); a bare `claude` may be
// a shell alias or function, which `env` cannot run, so it gets the shell assignment.
export const claudeNoSuggestions = (claude = 'claude') => (claude.startsWith('/') ? `env ${SUGGESTIONS_OFF} ${quote(claude)}` : `${SUGGESTIONS_OFF} ${claude}`);
// A word as typed: bare when every shell reads it as it is, quoted otherwise. Not bare: a leading = (zsh
// expands =cmd), ~ or %, and any other shell character.
const word = (s) => (/^[A-Za-z0-9_.,:/+-][A-Za-z0-9_.,:/+=@-]*$/.test(String(s)) ? String(s) : quote(s));
// The one builder of the claude line onscope types for a worker session: worker.mjs starts one, restart.mjs
// resumes one (and, with `suggestionsOff` false, any other session); exported so the pane's reopen can use it
// too. `claude`: the program, bare or absolute; `args`: claude's arguments as plain strings, each quoted
// here when it needs it.
export const claudeLine = (claude, args, { suggestionsOff = true } = {}) => [suggestionsOff ? claudeNoSuggestions(claude) : word(claude), ...args.map(word)].join(' ');
// A fixed name, so workers reach the master by it after a restart too (a default name changes each start).
export const MASTER_NAME = 'onscope-master';
// `mode`: permission flags to pass on, from modeFlags (plain words only, so they need no quoting).
// `claude`: the program, bare or an absolute path; `resume`: a session id to resume (restart.mjs --self).
export function masterStartLine(file, mode = [], { claude = 'claude', resume } = {}) {
  noBackslash([file, claude]);
  const program = claude === 'claude' ? claude : quote(claude);
  return [program, ...mode, MCP[0], MCP[1], quote(MCP[2]), '--setting-sources user --settings', quote(file), ...(resume ? ['--resume', quote(resume)] : []), '--name', MASTER_NAME].join(' ');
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
