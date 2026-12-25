// #1366: on Windows Claude Code can run a command through a tool named PowerShell. onscope's guards read POSIX shell
// only, so none of them can check such a command for a secret in a commit, a push, a delete or a kill. Every one asks
// the user; in bypassPermissions, where nobody is asked, and in a skill's injected command, where nobody can be, it is
// refused. kill-guard.mjs (PreToolUse) and skill-shell-guard.mjs answer with this, on Windows only: an entry of its own
// in hooks.json would be one hook more than the budget (scripts/budget-check.mjs, B4).
import { guardLog } from './lib/guard-log.mjs';

const WHY = 'onscope: the guards cannot read PowerShell, so this command was not checked for a secret in a commit, a push, a delete or a kill.';
const INSTEAD = 'Run it with the Bash tool (Git Bash), where they can.';
const OFF = 'CLAUDE_CODE_USE_POWERSHELL_TOOL=0 in the environment turns the PowerShell tool off.';

// The hook's answer to one PowerShell call, for its hook input.
export function powershellAnswer({ hook_event_name: event, permission_mode: mode, session_id: session }) {
  const skill = event === 'PreSkillShellCommand';
  const deny = skill || mode === 'bypassPermissions';
  const permissionDecision = deny ? 'deny' : 'ask';
  guardLog('powershell-guard', permissionDecision, 'unread-shell', session);
  const permissionDecisionReason = deny
    ? `${WHY} ${skill ? "Nobody can be asked for a skill's command" : 'Nobody is asked in bypassPermissions'}, so it did not run. ${INSTEAD} ${OFF}`
    : `${WHY} Allow it only if you have read it. ${INSTEAD}`;
  return { hookSpecificOutput: { hookEventName: skill ? event : 'PreToolUse', permissionDecision, permissionDecisionReason } };
}
