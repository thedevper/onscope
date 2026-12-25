// The PreSkillShellCommand hook (Claude Code 2.1.332 and later, #772): a skill's injected shell command (!`cmd` or a
// ```! block) runs while the skill loads, and PreToolUse hooks do not fire for it (hooks docs, "PreSkillShellCommand",
// read 2026-12-02). This hook puts the same command through the guards PreToolUse Bash runs (kill-guard,
// heredoc-guard; hooks/hooks.json; the secret scan's reading of git runs in-process, below), with the same input: the
// event's input has the PreToolUse shape (tool_name, tool_input.command, permission_mode, cwd).
// - A guard's deny or exit 2 refuses the command.
// - A guard's ask refuses it too: on this event nobody can be asked (the docs: ask counts as deny). The reason tells
//   Claude to run it as its own Bash call, where PreToolUse asks as usual.
// - A guard's systemMessage is passed on, and the command runs.
// - A guard that crashes or times out refuses the command, as onFailure block does on PreToolUse.
// - A commit, a push or a hidden git step (eval, sh -c; secret-scan's gitActions) is refused outright, never scanned:
//   Claude Code collects every hook answer of a skill before its first command runs, so a commit after a separate
//   `git add` in the same skill would be scanned before the add staged anything (master review of #848).
// rm is not read here: the rm-trash mod was removed (#702, onscope 0.4.23), and a permission deny rule on rm aborts an
// injected rm natively. The push ask rule needs nothing here either: Claude Code checks injected commands against the
// permission rules first, and an ask or deny rule aborts the skill (skills docs, "Permission checks on injected commands").
// The guards read POSIX shell only: a PowerShell command is refused on Windows (powershell-guard.mjs) and passes elsewhere.
// With no node the sh wrapper refuses a line any guard would read for (commit, push, pkill, killall, <<), as the
// PreToolUse entries refuse those then, and lets the rest run.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardLog } from './lib/guard-log.mjs';
import { readStdinText } from './lib/io.mjs';
import { gitActions } from './secret-scan.mjs';
import { pluginRoot, real } from './lib/paths.mjs';
import { powershellAnswer } from './powershell-guard.mjs';

// Each guard with the gate its PreToolUse sh wrapper uses (hooks/hooks.json), read on the command with quotes,
// backslashes and line breaks taken out (the shell joins a word split by a backslash-newline), so a command no guard
// reads starts no guard: the kill guard for pkill, killall or a kill word (its plain kill reads pids, #1025; #1033);
// the here-document guard for <<. The input is
// already JSON decoded here, so a \uXXXX escape the sh gates match on is read as its character.
// The secret scan is not run here (#856 1): it answers only on a line whose gitActions holds a step, and decide()
// refuses every such line before any guard runs, so its run could change no answer.
const GUARDS = [
  ['kill-guard.mjs', process.platform === 'win32' ? /kill|stop-process|spps|wmic|terminate|powershell|pwsh/i : /pkill|killall|\bkill\b/i],
  ['heredoc-guard.mjs', /<</],
];
// Each guard gets at least the 15 s its own PreToolUse entry has, and answers well inside this hook's 60 s, so a slow
// guard refuses with its own reason rather than with Claude Code's timeout.
export const GUARD_TIMEOUT_MS = 25_000;

// One guard's run on the input: { status, stdout, stderr }; a timeout or a failed start reads as status null.
export function runGuard(file, text, root, timeoutMs = GUARD_TIMEOUT_MS) {
  return new Promise((done) => {
    let stdout = '';
    let stderr = '';
    const child = spawn(process.execPath, [join(root, 'scripts', file)], { stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      stderr += `timed out after ${timeoutMs / 1000} s`;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => (stderr += String(err.message)));
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ status: code, stdout, stderr });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(text);
  });
}

// What one guard's run says: { refuse: reason } or { note: systemMessage } or {}.
export function readGuard(file, { status, stdout, stderr }) {
  const name = file.replace(/\.mjs$/, '');
  if (status === 2) return { refuse: stderr.trim() || `onscope ${name} refused it` };
  if (status !== 0) return { refuse: `onscope ${name} could not run (${(stderr.trim().split('\n')[0] || `exit ${status}`)}), so the command was not checked` };
  const line = stdout.trim().split('\n').filter(Boolean).pop();
  if (!line) return {};
  let out;
  try {
    out = JSON.parse(line);
  } catch {
    return { refuse: `onscope ${name} gave an answer it could not read, so the command was not checked` };
  }
  const h = out?.hookSpecificOutput;
  const decision = h?.permissionDecision;
  if (['deny', 'ask', 'defer'].includes(decision) || out?.decision === 'block' || h?.updatedInput) {
    const why = h?.permissionDecisionReason || out?.reason || `onscope ${name} refused it`;
    return { refuse: decision === 'ask' ? `${why} (it would ask on a Bash call; a skill's injected command cannot ask)` : why };
  }
  return out?.systemMessage ? { note: out.systemMessage } : {};
}

const deny = (reason) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreSkillShellCommand', permissionDecision: 'deny', permissionDecisionReason: reason } });

// The hook's answer for one input text: the JSON line to print, or '' to let the command run.
async function decide(text, root = pluginRoot()) {
  let input;
  try {
    input = JSON.parse(text);
  } catch {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('the hook input is not one JSON object');
  if (input.tool_name === 'PowerShell') return process.platform === 'win32' ? JSON.stringify(powershellAnswer(input)) : '';
  const command = input.tool_input?.command;
  if (typeof command !== 'string') throw new TypeError('the hook input has no tool_input.command');
  const where = input.command_name ? ` in /${input.command_name}` : '';
  let git;
  try {
    git = gitActions(command, typeof input.cwd === 'string' ? input.cwd : process.cwd()).length > 0;
  } catch {
    git = true; // a line the scan cannot read is refused like one it reads as a commit
  }
  const log = (decision, rule) => guardLog('skill-shell-guard', decision, rule, input.session_id);
  if (git) log('deny', 'git-injected');
  if (git) return deny(`onscope: a skill's injected git commit or push is not run, since the secret scan reads it before the skill's earlier commands (a git add) have run.\nonscope blocked this injected shell command${where}; Claude can run it as its own Bash call, where the usual checks apply.`);
  // As the shell joins words: a backslash-newline goes, quotes and backslashes go, and a line break stays a break (so a
  // kill on its own line after another command, echo a\nkill 1, is a word).
  const bare = command.replace(/\\\r?\n/g, '').replace(/[\\"']/g, '').replace(/[\r\n]/g, ' ');
  // The guards get the input without its session id, so none keys anything to the session; a session-keyed approval
  // one would look up is then not found, which refuses: the safe side.
  const forwarded = JSON.stringify({ ...input, session_id: undefined });
  const runs = await Promise.all(GUARDS.filter(([, gate]) => gate.test(bare)).map(([g]) => runGuard(g, forwarded, root).then((res) => readGuard(g, res))));
  const refuse = runs.map((r) => r.refuse).filter(Boolean);
  log(refuse.length ? 'deny' : 'allow', refuse.length ? 'guard-refused' : 'clean');
  if (refuse.length) return deny(`${refuse.join('\n')}\nonscope blocked this injected shell command${where}; Claude can run it as its own Bash call, where the usual checks apply.`);
  const notes = runs.map((r) => r.note).filter(Boolean);
  return notes.length ? JSON.stringify({ systemMessage: notes.join('\n') }) : '';
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  try {
    const out = await decide(await readStdinText());
    if (out) console.log(out);
  } catch (err) {
    guardLog('skill-shell-guard', 'deny', 'error'); // no session: input it could not read is not trusted for one
    // Exit 2 blocks the command on its own, so input it cannot read is never let through.
    console.error(`onscope skill-shell-guard could not run (${err.message}), so this injected command was blocked.`);
    process.exit(2);
  }
}
