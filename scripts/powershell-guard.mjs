// #1366: on Windows Claude Code can run a command through a tool named PowerShell. onscope's guards read POSIX shell
// only, so none of them can check such a command for a secret in a commit, a push, a delete or a kill. Every one asks
// the user; in bypassPermissions, where nobody is asked, and in a skill's injected command, where nobody can be, it is
// refused. Elsewhere than on Windows this does nothing. hooks.json starts it with node and onFailure block, so input it
// cannot read, or a crash, refuses.
import { fileURLToPath } from 'node:url';
import { guardLog } from './lib/guard-log.mjs';
import { readStdin } from './lib/io.mjs';
import { real } from './lib/paths.mjs';

const WHY = "onscope: the guards cannot read PowerShell, so this command was not checked for a secret in a commit, a push, a delete or a kill.";
const INSTEAD = 'Run it with the Bash tool (Git Bash), where they can.';
const OFF = 'CLAUDE_CODE_USE_POWERSHELL_TOOL=0 in the environment turns the PowerShell tool off.';

export function answer({ hook_event_name: event, permission_mode: mode }) {
  const skill = event === 'PreSkillShellCommand';
  const deny = skill || mode === 'bypassPermissions';
  const reason = deny ? `${WHY} ${skill ? 'Nobody can be asked for a skill\'s command' : 'Nobody is asked in bypassPermissions'}, so it did not run. ${INSTEAD} ${OFF}` : `${WHY} Allow it only if you have read it. ${INSTEAD}`;
  return { hookSpecificOutput: { hookEventName: skill ? event : 'PreToolUse', permissionDecision: deny ? 'deny' : 'ask', permissionDecisionReason: reason } };
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url)) && process.platform === 'win32') {
  const input = await readStdin({ strict: true });
  const out = answer(input ?? {});
  guardLog('powershell-guard', out.hookSpecificOutput.permissionDecision, 'unread-shell', input?.session_id);
  console.log(JSON.stringify(out));
}
