# onscope 0.2.1 release notes

**Workers started before 0.2.1 still show Claude Code's prompt suggestion: restart them (restart.mjs) so the pane can answer them.** The worker brief did not change.

## Master and workers
- **Workers in Terminal.app get the owner's answers** (#24). A master outside cmux's own process tree (such as cmux's local-tmux) is refused by the cmux socket, so its workers open in Terminal.app. `worker.mjs` now says so at start, with cmux's error. The master pane finds a Terminal worker by its tty and types the answer with `terminal.mjs`: only when Claude Code holds the tab's foreground and its prompt box is empty, never with a control character. Resend and focus work the same way.
- **An untrusted folder is refused before anything opens** (#24), dry run included, instead of leaving the new session at the trust dialog. onscope never accepts trust for the owner.
- **Workers start with prompt suggestions off** (#26). The pane reads a prompt box as plain text, so the dim suggestion counted as a draft and blocked the answer. `worker.mjs`, `restart.mjs` (for workers) and the pane's reopen set `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false`.
- **Terminal answers run through a symlinked plugin path, and the pane waits out the typing.** Before, a symlinked path exited without typing, and a cut-short wait could deliver an answer twice. An answer holding a control key gets its own toast.
- **A worker's second thread asks as that worker; reopen never doubles a session.** Reopen focuses a session that still runs and ignores a second press.
- **The master opens on request, in the caller's permission mode** (`worker.mjs --master-settings --open`). A master whose settings name another onscope version is rewritten at start, or told to restart. README gains "Start the master".

## Evals
- **Level 3 rules eval for 0.2.0** (#21), with safe names, sound graders and a corrected read (`evals/RESULTS-rules-0.2.0.md`).
