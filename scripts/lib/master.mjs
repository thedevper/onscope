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
// Any session (docs/design/any-session.md): an interactive session that hands work to workers with no master settings
// and no restart. worker.mjs --session-master records it in D/masters/<session id>.json (`session: true`, its id and
// folder; docs/formats.md), one file per session, so several are recorded at once and none touches
// D/master-session.json, the one master's own record. `sid` passes SESSION_ID before it is part of a path.
export const sessionRecordFile = (D, sid) => `${D}/masters/${sid}.json`;
export const sessionMaster = (record, sid) => record?.session === true && SESSION_ID.test(sid ?? '') && record.sessionId === sid;
// Its own inbox box: a worker name has no dot, so no worker's box and not the master's (`master`).
export const sessionBox = (sid) => `master.${sid}`;
// Why a session is never recorded, or '': a worker, a background session or a headless run would then act as a master
// and approve. `env` is the asking process's, `self` its Claude Code session file (the one whose pid is the claude this
// command runs under), `argv` that claude's command line. The file tells them apart, as measured on Claude Code
// 2.1.358 (docs/design/any-session.md "What a session file says"): a terminal session is kind interactive, entrypoint
// cli; the desktop app interactive, claude-desktop (its command line is `claude --args-from-env`); `claude -p`
// interactive, sdk-cli, or an app's value it inherited in CLAUDE_CODE_ENTRYPOINT (claude-desktop, orca; not cli); `claude --bg` kind bg. A file with no
// entrypoint cannot say which, so it is refused too. The command line is the second signal (claudeHeadless).
// The entrypoints an interactive session was measured to write: a terminal's and the desktop app's, with the app's
// spelling on a third-party API (desktopEntry). A few values, unlike claude's options, so any other is refused and
// named in the refusal (an IDE extension's or another host's is added here once its session file is measured). An Orca
// terminal tab writes cli. An Orca chat writes orca, which stays out: a `claude -p` that inherits the chat's
// CLAUDE_CODE_ENTRYPOINT writes orca too, so the value does not tell the two apart (measured, docs/design/any-session.md).
export const INTERACTIVE_ENTRY = ['cli', 'claude-desktop', 'claude-desktop-3p'];
export function sessionRefusal(env, self, argv) {
  if (env.CLAUDE_JOB_DIR) return 'this is a background session';
  if (env.ONSCOPE_CLAIM) return 'this is an onscope worker';
  if (!self) return 'no Claude Code session file is found for the claude that runs this command (a shell outside Claude Code, or a claude whose process cannot be read)';
  if (self.kind !== 'interactive') return `this is ${self.kind === 'bg' ? 'a background session' : 'no interactive session'} (its session file says kind ${String(self.kind).slice(0, 40)})`;
  if (typeof self.entrypoint !== 'string' || !self.entrypoint) return 'its Claude Code session file names no entrypoint, so a headless run cannot be told from an interactive session (Claude Code 2.1.358 writes it: update Claude Code)';
  if (self.entrypoint.startsWith('sdk-')) return `this is a headless run (its session file says entrypoint ${self.entrypoint.slice(0, 40)})`;
  if (!INTERACTIVE_ENTRY.includes(self.entrypoint)) return `its session file says entrypoint ${JSON.stringify(self.entrypoint.slice(0, 40))}, which onscope has not seen an interactive session write (it knows ${INTERACTIVE_ENTRY.join(', ')}), so it cannot be told from a headless run${self.entrypoint === 'orca' ? '. An Orca chat cannot hand work to workers, a claude in an Orca terminal tab can: tell the owner in one line to open a terminal tab there, run claude in it and give the order in that session' : ''}`;
  if (!SESSION_ID.test(self.sessionId ?? '')) return 'its Claude Code session file holds no session id';
  const line = argv === undefined ? '' : claudeHeadless(argv);
  return line && (line.word ? `this reads as ${line.what} by its command line, which holds the word ${JSON.stringify(line.word)}. If the owner typed that word in a first prompt or as an option's value, tell them in one line: start claude again without it on the command line, then give the order` : `this is ${line.what}`);
}
// Whether recorded session `sid` runs, by the live session files `sessions` (sessions.mjs liveSessions): one that could
// be recorded, so a headless resume or a background run under its id is not it, and the one master has its workers then.
export const sessionRuns = (sessions, sid) => sessions.some((x) => x?.sessionId === sid && sessionRefusal({}, x) === '');
// A claude command line (`argv`, argv[0] the program) that says headless or background, as `{what, word}` (the word that
// says so), or ''. A plain
// look for the -p, --print and --bg spellings in every word before `--`: no table of claude's options (one went stale
// with a release and refused the desktop app's --args-from-env), so an option onscope does not know is no refusal, and
// `claude "x" -p` is one. --input-format and --output-format count as well: only a headless run takes them, the Agent
// SDK starts claude with them and no -p, and one started in a desktop session writes the app's entrypoint (measured).
// A short cluster counts when p comes before a letter that takes a value (-cp; not -nplan). A
// ps line loses its quoting, so a prompt that holds such a word reads as headless: the refusing side, and the
// refusal names the word.
export function claudeHeadless(argv) {
  if (!Array.isArray(argv) || !argv.length || argv.some((a) => typeof a !== 'string')) return { what: 'a claude whose command line cannot be read' };
  for (const a of argv.slice(1)) {
    if (a === '--') break;
    const word = a.split('=')[0].slice(0, 40);
    if (/^-[chv]*p/.test(a) || /^--(print|input-format|output-format)(=|$)/.test(a)) return { what: 'a headless run', word };
    if (/^--(bg|background)(=|$)|^--bg-/.test(a)) return { what: 'a background session', word };
  }
  return '';
}
// worker.mjs's string options by what their value is (tests/any-session.test.mjs holds the three lists to its option
// table, so a new option fails there until it is put in one). One whose value names a worker is neither of these two:
// worker.mjs refuses it on a worker another session started, with no list to forget it in. WORKER_READS only read
// (--who a worker's session, --handoff a thread, --context a session id); WORKER_TEXTS hold other words (a folder, a
// thread, a session id, free text).
export const WORKER_READS = ['who', 'handoff', 'context'];
export const WORKER_TEXTS = ['repo', 'domain', 'thread', 'destination', 'type', 'owns', 'master', 'check', 'out-of-scope', 'trust', 'parent', 'role', 'shares', 'model', 'deploys', 'tag', 'kind', 'send', 'keep-tools', 'harness', 'why', 'seen', 'rule', 'rule-set', 'priority', 'job-add', 'job', 'job-done', 'job-drop', 'after', 'takeover'];
// The master skill's allowed-tools (skills/master/SKILL.md) let these worker.mjs commands run unasked in any permission
// mode, by their first option: UNASKED takes a value, UNASKED_BARE nothing after it. ASKED are left out, so each asks:
// a master in bypass mode, a push to the default branch, a repo's merge rule, a removal or respawn of many, a session
// or folder of the owner's. --takeover (alone, the list) is unasked: it reads the owner's typed order itself. worker.mjs refuses an ASKED one behind an unasked first option, where no question would show.
export const UNASKED = ['repo', 'fresh', 'end', 'scope', 'rebrief', 'rethread', 'inbox', 'wake', 'nudge', 'ask', 'approve', 'pr', 'rule', 'reported', 'land', 'ship-ask', 'hold', 'unqueue', 'who', 'handoff', 'context', 'job-add', 'job', 'job-done', 'job-drop', 'takeover'];
export const UNASKED_BARE = ['session-master', 'pending', 'starts', 'ready', 'jobs', 'takeover'];
export const ASKED = ['master-settings', 'go', 'ship', 'rule-set', 'sweep', 'respawn-all', 'trust', 'adopt', 'bind'];
// The same for map.mjs, by its command: the reads and what a thread or the memory inbox needs. init, bind, unbind and
// prune ask: init --folder registers a folder, where a start would then launch a worker.
export const MAP_UNASKED = ['overview', 'show', 'search', 'inbox', 'thread', 'propose', 'asked', 'answer', 'park'];
export const MAP_UNASKED_BARE = ['domains'];
// The ASKED option that rides behind an unasked first one in `argv` (the words after the script; `o` its values), or ''.
export const ridesUnasked = (argv, o) => ([...UNASKED, ...UNASKED_BARE].includes(/^--([a-z-]+)/.exec(argv[0] ?? '')?.[1]) && ASKED.find((k) => o[k] !== undefined)) || '';
// What a worker runs on its own name, so its own session may: the rest are its session's (or the master's) to run.
export const WORKER_OWN = ['report', 'inbox', 'approved', 'missed-done', 'after-merge'];
// The worker names command line `o` (parseArgs values) acts on, each with its option.
export const namedWorkers = (o) => Object.entries(o).filter(([k, v]) => typeof v === 'string' && !WORKER_READS.includes(k) && !WORKER_TEXTS.includes(k)).map(([opt, name]) => ({ opt, name }));
// Why a push or kill grant is refused here, or '': it is proved in the one master's transcript (D/master-session.json),
// which a recorded session is not in. `read` reads a JSON file and may throw.
export function grantRefusal(D, env, read) {
  const sid = env.CLAUDE_CODE_SESSION_ID;
  if (env.ONSCOPE_MASTER || !SESSION_ID.test(sid ?? '')) return '';
  let record;
  try {
    // The one master first (inbox.mjs roleOf): a desktop master has no ONSCOPE_MASTER, and a record left under its id
    // does not make it a session.
    if (read(`${D}/master-session.json`)?.sessionId === sid) return '';
  } catch {}
  try {
    record = read(sessionRecordFile(D, sid));
  } catch {
    return ''; // no record: not a recorded session
  }
  return sessionMaster(record, sid) ? "this session hands work to workers by its own record (worker.mjs --session-master), and a grant is proved in the one onscope master's transcript, so a session cannot give one yet (docs/design/any-session.md): nothing was written. Tell the owner in one line: the grant is given from the onscope master" : '';
}
// The permission mode a transcript last records (a permission-mode entry, or the mode on a prompt), or undefined.
// Quotes inside a message's text are escaped in JSONL, so only a key matches.
export const lastPermissionMode = (text) => [...String(text ?? '').matchAll(/"permissionMode":"([A-Za-z]+)"/g)].at(-1)?.[1];
