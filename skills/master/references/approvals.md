# Approvals: the less common cases (master skill, Approvals)

Read when `--pending` prints a `pressed` line, or while `approvals` is `judge`. `<plugin root>` is the folder that holds this file's `skills/` folder: a reference file gets no `${CLAUDE_PLUGIN_ROOT}` substitution, and the shell does not set it.

- **Only a `question` line waits in the pane.** A `<worker> <id> pressed <choice> in the pane at HH:MM, …` line (#1098) is the owner's press the worker never read (its session ended first): the pane has nothing to press for it, so never say `รอในแท็บ pane`. Within the hour, if the worker's session ended, run `<worker command> --approved <worker> <id>` (it records the press), then `--wake <worker>`; past the hour (`… ask it in chat`) ask it once in the one AskUserQuestion the skill's Approvals describes, then `--approve` and `--wake`.
- **Under `approvals judge`** (`<plugin root>/docs/judge.md`) a worker runs the calls its brief's judge line names with no `[อนุมัติ]`: never send it back to raise one. The list is from the worker's start: after the owner changes the switch, the declared deploys or the hosts, a worker gets the new list by a new start (`--fresh`), not by `--rebrief`.
