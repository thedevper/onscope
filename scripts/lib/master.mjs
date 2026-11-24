// The line that starts a master session (skills/master), shared by worker.mjs --master-settings, restart.mjs --self and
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
// (2026-11-04). Workers now start with suggestions on (worker.mjs passes `suggestionsOff` false) and the
// pane's reopen no longer sets it; only claudeLine's default, the trust session worker.mjs opens, still runs
// with it off. The env var, not the promptSuggestionEnabled setting: it wins over that
// setting (code.claude.com/docs/en/env-vars), and in a worktree the local settings file is the main
// checkout's, which would turn suggestions off in the owner's own sessions too.
const SUGGESTIONS_OFF = 'CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false';
// The start of a command line that runs `claude` with suggestions off. An absolute path goes through `env`,
// which every shell runs (fish before 3.1, csh and nushell have no `VAR=value cmd`); a bare `claude` may be
// a shell alias or function, which `env` cannot run, so it gets the shell assignment.
const claudeNoSuggestions = (claude = 'claude') => (claude.startsWith('/') ? `env ${SUGGESTIONS_OFF} ${quote(claude)}` : `${SUGGESTIONS_OFF} ${claude}`);
// A word as typed: bare when every shell reads it as it is, quoted otherwise. Not bare: a leading = (zsh
// expands =cmd), ~ or %, and any other shell character.
const word = (s) => (/^[A-Za-z0-9_.,:/+-][A-Za-z0-9_.,:/+=@-]*$/.test(String(s)) ? String(s) : quote(s));
// The one builder of a claude line: worker.mjs starts a worker (`suggestionsOff` false) and a trust session with
// it. `claude`: the program, bare or absolute; `args`: claude's arguments as plain strings, each quoted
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

// The variables a line started in a tmux pane clears (`env -u`): the session ids, every CMUX_* but CMUX_SOCKET_PATH,
// and what a Claude Code session sets for the processes it runs. The tmux server cmux's local-tmux runs keeps the
// environment of the process that started it: read with show-environment -g on 2026-11-21, it carried another
// session's CLAUDECODE, CLAUDE_PID, CLAUDE_CODE_SESSION_ID and CLAUDE_CODE_MESSAGING_SOCKET and _TOKEN, so a master
// started there took that session's messaging socket. A background session's CLAUDE_JOB_DIR (master-start.mjs drops
// ONSCOPE_MASTER under it, so the master would not record itself) and a worker's claim token too. Never
// CLAUDE_CONFIG_DIR or a setting the owner exports (CLAUDE_EFFORT stays: it may be the owner's).
const SESSION_VARS = /^(?:CLAUDECODE|CLAUDE_PID|CLAUDE_JOB_DIR|ONSCOPE_CLAIM|CLAUDE_CODE_(?:SESSION_ATTENDED|ENTRYPOINT|EXECPATH|MESSAGING_[A-Z0-9_]+|CHILD_[A-Z0-9_]+))$/;
export const clearNames = (names) => [...new Set(['CLAUDE_CODE_SESSION_ID', 'CLAUDE_SESSION_ID', ...names.filter((n) => (/^CMUX_[A-Z0-9_]+$/.test(n) && n !== 'CMUX_SOCKET_PATH') || SESSION_VARS.test(n)).sort()])];
// What a start line in tmux runs under: those variables cleared, and the given PATH (the starting session's, not the
// tmux server's, fixed when the server started, maybe without node). `names` are the variables in play: this
// process's and tmux's, read from show-environment's lines (NAME=value, or -NAME for one removed) by envNames.
export const envPrefix = (names, path) => `env ${clearNames(names).map((n) => `-u ${n}`).join(' ')} PATH=${quote(path)}`;
export const envNames = (text) => String(text ?? '').split('\n').map((l) => /^-?([A-Za-z_][A-Za-z0-9_]*)/.exec(l)?.[1]).filter(Boolean);

// A master in a Claude Code desktop session (#591). The desktop app starts claude itself, with no --settings the owner
// can give, so it never has ONSCOPE_MASTER. worker.mjs --master-settings --open, run in that session, records it in
// D/master-session.json instead: `desktop: true`, its session id and its folder (docs/formats.md). `record` is that
// file's JSON, `sid` the asking session's id (CLAUDE_CODE_SESSION_ID, or a hook's session_id), `cwd` its folder as a
// real path. Weaker than ONSCOPE_MASTER: any process of the owner's can write the file (docs/formats.md says so).
// The app's CLAUDE_CODE_ENTRYPOINT: `claude-desktop`, or `claude-desktop-3p` on a third-party API (Claude Code 2.1.331).
export const desktopEntry = (v) => v === 'claude-desktop' || v === 'claude-desktop-3p';
export const SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;
// The recorded folder when the record is a desktop master's and names session `sid`, else undefined.
export const desktopCwd = (record, sid) => (record?.desktop === true && SESSION_ID.test(sid ?? '') && record.sessionId === sid && typeof record.cwd === 'string' ? record.cwd : undefined);
export const desktopMaster = (record, sid, cwd) => typeof cwd === 'string' && desktopCwd(record, sid) === cwd;
// The permission mode a transcript last records (a permission-mode entry, or the mode on a prompt), or undefined.
// Quotes inside a message's text are escaped in JSONL, so only a key matches.
export const lastPermissionMode = (text) => [...String(text ?? '').matchAll(/"permissionMode":"([A-Za-z]+)"/g)].at(-1)?.[1];
