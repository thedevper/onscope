# onscope 0.2.3 release notes

**A master inside tmux can now restart itself.** Ask it to restart; it says its turn ends, then comes back in the same pane as the same session. The rules and the worker brief did not change.

## Master and workers
- **The master restarts itself in tmux** (#33), with `restart.mjs --self`. tmux respawns the master's own pane (`respawn-pane -k` on `TMUX_PANE`). The new process runs the master's start line with `--resume <id>`, so it keeps the same id and name and its permission mode and model, in its recorded folder. The pane keeps a shell after it. Nothing is typed into any session.
  - Before the respawn, it checks that the pane's first process is this master or one of its ancestors. A `TMUX_PANE` that leaked in from elsewhere is refused.
  - The respawned pane gets the tmux server's environment, not the master's. So the line runs the recorded absolute claude and clears the session id and every `CMUX_*` except `CMUX_SOCKET_PATH` (`env -u`).
  - The recorded claude is not cmux's shim, so cmux's own status and notification hooks are not added in that pane.
  - Outside tmux, or when the pane is not the master's, it does nothing and prints the line to start the master by hand.
  - The incident: a master's self-restart in tmux typed its resume line into another session, because the tmux server's environment carried that session's cmux ids and restart.mjs refused the master.
- **Inside tmux, cmux ids are no longer trusted** (#33). `restart.mjs` skips a session in a tmux pane and prints the line to type. The master pane copies an answer for a worker in tmux instead of typing it, and it does not take a tmux pane's tty for a Terminal tab.

## Tests and budgets
- **The test and budget runs stay out of the real onscope data folder** (#32). Running the checks from a master session had rewritten the real master settings to point at the copy under test. Only the installed plugin now rewrites the master settings at start; a development copy gets a one-line note. The B1 budget runs each call with a temporary config folder and without `ONSCOPE_*`. `npm test` runs under a throwaway home set up like a master's and fails if any test writes the real data folder. CI runs `npm test`.
