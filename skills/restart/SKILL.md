---
name: restart
description: Restart this Claude Code session in place - same pane, folder, conversation, name, model and permission mode - on any plan, including those without /restart. Use when the user says restart, รีสตาร์ท, restart session, or an update notice says to restart.
---

# Restart this session

1. **The master** (ONSCOPE_MASTER is set): restart it with the master skill's `restart.mjs --self`, not this; it works in a tmux pane or a cmux surface. A master in an Orca tab restarts with the orca-bridge plugin's `orca.mjs restart` (its skill, "Restart the master in Orca"): a new Orca tab on the same conversation. `restart.mjs --self` run in an Orca tab hands over to it by itself (orca-bridge 0.2.2 or later; on the same conversation, fresh or not), and a TMUX_PANE inherited from another tmux server, whose pane does not run the master, does not count as tmux. Turning this session into the master is `worker.mjs --master-settings --open` (master skill), which runs `restart.mjs --into-master`: the same restart, with the master start line (`--settings <D>/master-settings.json --resume <id> --name onscope-master`), in tmux, cmux, Terminal.app or iTerm (there the app types the line into this tab once this claude has ended), and only in the master folder. In Orca (a tab, a chat or an agent pane) it only opens a new Orca tab, and an Orca that refuses opens nothing else (an existing cmux local-tmux session named onscope-master is still used first). `restart.mjs --self` in an Orca chat or agent pane (no tab to type into) skips with one line (a master in a real tmux pane restarts there as before).
2. **Where `/restart` exists** (it is listed among the slash commands), name it first in one line: the user types `/restart`. Use the script below when the user asks you to do it, or `/restart` is not there.
3. **Otherwise**, as the last step of the turn: write one line that the session comes back on the same conversation in a few seconds, then run

   ```
   node "${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/restart.mjs" --session
   ```

   Nothing after it runs: the script ends this claude and starts it again in the same tmux pane (respawn-pane) or cmux surface (typed into its shell) with `--resume <this session id>` and the same `--name`, `--model`, `--permission-mode`, `--settings`, `--setting-sources`, `--plugin-dir` and `--dangerously-skip-permissions`. These come from the command line it was started with: a mode switched later (Shift+Tab) or a `/model` change comes back as it was at start, so say so in the line when the user changed one. `--dry-run` prints the plan and changes nothing.
4. **When it refuses** (`restart: skipped: …`: not in tmux or cmux, a pane or surface that is not this session's, no claude found, an unknown session id), relay its last line to the user as is: it is the one thing to type (`/exit`, then `claude … --resume <id>` in that folder).
