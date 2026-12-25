// A view the owner asked for, opened in Orca when the session asking runs in Orca: a new Orca terminal tab under a card
// (project) in Orca's sidebar, where the owner sees it and can click it later: the folder's own, or for a worker's view
// the master's (the master pane passes `at`; Orca lists no .claude/worktrees folder as a card, and a tab asked for there
// came out orphaned, stuck at "Attaching…", 2026-11-25). Used by the master pane
// (mods/lib/orca.ts: เปิด session, เปิดกลับมา) and by worker.mjs's openTerminal (the --trust session, the master's
// open), each with its own way to run a program; nothing here runs one itself, so the pane can load it too.
// Found 2026-11-25: cmux, running unseen behind Orca, took a press and the owner in Orca saw nothing.
// The Orca calls are the ones plugins/orca-bridge/scripts/orca.mjs makes (onscope #616).

// Orca's CLI at its fixed place in Orca.app: a master opened by orca-bridge has Orca's CLI folder taken off its PATH.
export const ORCA_CLI = '/Applications/Orca.app/Contents/Resources/bin/orca';
// Orca sets TERM_PROGRAM=Orca in every terminal it opens; orca-bridge's clean line keeps it (only ORCA_* and CMUX_* go).
export const inOrca = (termProgram) => termProgram === 'Orca';
// A session Orca started itself (an Orca chat, #829): Orca runs Claude Code there with CLAUDE_CODE_ENTRYPOINT=orca and
// ORCA_STRUCTURED_SESSION set, and no TERM_PROGRAM (only its terminal tabs get Orca's). Read in Orca's own source, not
// yet in a live chat (1.4.287: agent-launch/startup/claude-chat-entrypoint.js sets the entrypoint for structured chats
// only; agent-launch/environment/structured-session-marker.js counts any non-empty marker, so this does too, #892).
// Such a session can still ask Orca's CLI for a tab. ORCA_AGENT_PANE: an Orca
// agent pane (#853; every one read here also had TERM_PROGRAM=Orca). These marks are inherited, so they count only with
// no TERM_PROGRAM: a tmux or another terminal started from an Orca chat sets its own and is not Orca. One that sets
// none (screen, a plain tty or ssh shell started from a chat) still reads as Orca, as it does for Orca's own CLI.
export const inOrcaSession = (env) => inOrca(env.TERM_PROGRAM) || (!env.TERM_PROGRAM && (env.CLAUDE_CODE_ENTRYPOINT === 'orca' || Boolean(env.ORCA_STRUCTURED_SESSION) || Boolean(env.ORCA_AGENT_PANE)));

// The same shell text as CLEAN in plugins/orca-bridge/scripts/orca.mjs (tests/orca-tab.test.mjs keeps the two equal):
// run in an Orca tab, it takes Orca's additions out of the tab's environment (every ORCA_* name, CLAUDE_CODE_PLUGIN_DIRS,
// Orca's CLI folders on PATH) and what a cmux window that started Orca passed on (CMUX_* and cmux's shim folder). A
// session started with ORCA_* set would have Orca's PermissionRequest hook decide its requests beside onscope's broker.
export const CLEAN = [
  'set -f; p=; IFS=:; o=${ORCA_CLI_BIN_DIR:-}',
  'while [ "${o%/}" != "$o" ] && [ -n "${o%/}" ]; do o=${o%/}; done',
  'for d in $PATH; do case "$d" in ""|*/Orca.app/*|cmux-cli-shims|cmux-cli-shims/*|*/cmux-cli-shims|*/cmux-cli-shims/*) ;; *) e=$d; while [ "${e%/}" != "$e" ] && [ -n "${e%/}" ]; do e=${e%/}; done; [ "$e" = "$o" ] || p="${p:+$p:}$d" ;; esac; done',
  'unset IFS; set +f; PATH=$p; export PATH',
  // The tab's pane key, under a name the unset leaves: orca-bridge's restart finds the master's own tab by it (#1345).
  'ONSCOPE_ORCA_PANE=${ORCA_PANE_KEY-}; export ONSCOPE_ORCA_PANE',
  "unset CLAUDE_CODE_PLUGIN_DIRS $(/usr/bin/env | /usr/bin/sed -En 's/^((ORCA|CMUX)_[A-Za-z0-9_]*)=.*/\\1/p')",
].join('; ');

// The tab's command, typed into the owner's login shell: a POSIX shell that cleans, sets the asking session's
// CLAUDE_CONFIG_DIR when it has one (the session lives in that config folder), goes into `cd` when given (a tab under
// another folder's card), then becomes `line`. close: the tab's shell exits when `line` ends, as a cmux workspace's does.
// cfg and the folder go to sh as positional words ($1, then the last), quoted once for the login shell, never nested
// in the script. Each top-level word is loginQuote's: fish reads a backslash in single quotes as an escape (`\'`,
// `\\`), so a quote nested in the script (`'\''`, as `line`'s quoted words are) broke its quotes (#636); loginQuote
// writes ' and \ outside the quotes, escaped, which sh, bash, zsh and fish all read alike.
export const loginQuote = (s) => `'${String(s).replace(/['\\]/g, (c) => `'\\${c}'`)}'`;
export const tabLine = (line, cfg, close = false, cd = '') => {
  const args = [...(cfg ? [cfg] : []), ...(cd ? [cd] : [])];
  const script = `${CLEAN}; ${cfg ? 'CLAUDE_CONFIG_DIR=$1; export CLAUDE_CONFIG_DIR; ' : ''}${cd ? `cd "$${cfg ? 2 : 1}" && ` : ''}exec ${line}`;
  return `/bin/sh -c ${loginQuote(script)}${args.length ? ` sh ${args.map(loginQuote).join(' ')}` : ''}${close ? '; exit' : ''}`;
};

// One Orca CLI call's argv, with a clean environment of its own (HOME, USER and a bare PATH, as orca.mjs runs it):
// with a tab's ORCA_* names it would act as that tab's agent.
export const orcaArgv = (args, { cli = ORCA_CLI, home = '', user = '' } = {}) => ['/usr/bin/env', '-i', `HOME=${home}`, `USER=${user}`, 'PATH=/usr/bin:/bin', cli, ...args, '--json'];

// What one call answered: { ok, result } or { ok: false, code, why }; `r` is { exitCode, stdout, stderr }, undefined
// when the call did not answer in time (cut: it may still have acted). A CLI missing from Orca.app is env's exit 127.
export function answerOf(args, r) {
  const what = `orca ${args.slice(0, 2).join(' ')}`;
  if (!r) return { ok: false, why: `${what} did not answer in time`, cut: true };
  let d;
  try {
    d = JSON.parse(r.stdout);
  } catch {
    return { ok: false, why: `${what} failed (exit ${r.exitCode}): ${String(r.stderr || r.stdout || '').trim().split('\n')[0]?.slice(0, 120) || 'no output'}` };
  }
  if (d?.ok === true && d.result && typeof d.result === 'object') return { ok: true, result: d.result };
  const code = typeof d?.error?.code === 'string' ? d.error.code : undefined;
  return { ok: false, code, why: `${what} failed: ${typeof d?.error?.message === 'string' ? d.error.message.slice(0, 120) : code ?? 'no reason given'}` };
}

// The project Orca should list `dir` under, from `git -C dir rev-parse --path-format=absolute --git-common-dir`'s
// output: a git worktree's main clone (its `.claude/worktrees/<name>` is listed under it once its non-Orca worktrees
// are shown), else `dir` itself as a folder project.
export const projectOf = (commonDir, dir) => {
  const c = String(commonDir ?? '').trim();
  return c.endsWith('/.git') ? { path: c.slice(0, -'/.git'.length) || '/', kind: 'git' } : { path: dir, kind: 'folder' };
};
export const gitCommonDirArgs = (dir) => ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'];

// Opens `line` in a new Orca tab in `dir`, focused, under the card of `at` (default `dir`; another folder: the tab's
// command goes into `dir` first; a `dir` of / is refused, and an unknown card is added as a folder project, as
// orca-bridge adds the master's). A card Orca does not know yet: its project is added (orca repo add) and, for a git
// one, its non-Orca worktrees are shown (orca repo set --external-worktree-visibility show), then the tab is asked for
// once more (the --trust session opens in a repo the master names, which Orca may not know). call(args) runs the CLI
// (orcaArgv) and returns answerOf's answer; commonDir(dir) returns git's common dir for `dir`, or '' (either may
// return a promise). Returns { handle } or { why, cut? }.
// A repo call refused or cut off asked for no tab, so it is a refusal (the fallback opens), never a cut.
const refusal = ({ cut, ...r }) => r;

export async function openInOrca({ call, commonDir, dir, at = dir, line, cfg, close = false, title }) {
  if (at !== dir && dir === '/') return { ok: false, why: 'no folder to open the tab in' };
  const create = () => call(['terminal', 'create', '--worktree', `path:${at}`, '--title', title, '--command', tabLine(line, cfg, close, at === dir ? '' : dir), '--focus']);
  let r = await create();
  if (!r.ok && r.code === 'selector_not_found') {
    const project = at === dir ? projectOf(await commonDir(at), at) : { path: at, kind: 'folder' };
    // A session whose folder is unknown runs at /: never a project of Orca's sidebar.
    if (project.path === '/') return { ok: false, why: 'no folder to open the tab in' };
    const list = await call(['repo', 'list']);
    if (!list.ok) return refusal(list);
    const known = (Array.isArray(list.result.repos) ? list.result.repos : []).find((x) => typeof x?.path === 'string' && x.path === project.path);
    if (!known) {
      const add = await call(['repo', 'add', '--path', project.path, '--kind', project.kind]);
      if (!add.ok) return refusal(add);
    }
    if (project.kind === 'git' && known?.externalWorktreeVisibility !== 'show') {
      const shown = await call(['repo', 'set', '--repo', `path:${project.path}`, '--external-worktree-visibility', 'show']);
      if (!shown.ok) return refusal(shown);
    }
    r = await create();
  }
  if (!r.ok) return r;
  const handle = r.result.terminal?.handle;
  return { handle: typeof handle === 'string' ? handle : '', why: '' };
}

// The argv of the calls that switch to a tab opened before (`terminal show`: connected while it runs; a tab whose
// shell has exited is still shown, not connected) and that close one (ปิด worker: the whole tab goes).
export const showArgs = (handle) => ['terminal', 'show', '--terminal', handle];
export const isOpen = (answer) => answer.ok && answer.result.terminal?.connected === true;
export const switchArgs = (handle) => ['terminal', 'switch', '--terminal', handle];
export const closeArgs = (handle) => ['terminal', 'close', '--terminal', handle, '--tab'];
