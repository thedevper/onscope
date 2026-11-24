---
name: orca-bridge
description: Open the onscope master in a tab of the Orca desktop app, in Orca's project for the master folder, with Orca's agent variables taken out of its environment. Use when the owner asks to open, start or run the master in Orca, such as open the master in Orca, เปิด master ใน Orca, รัน master ใน Orca.
---

# orca-bridge

Opens onscope's master in an Orca tab. It changes nothing in onscope; everything it needs is in this plugin's `scripts/orca.mjs`. What it covers and what it does not: this plugin's `README.md`.

1. Run it from a normal session, never from the master itself. onscope's master settings must name the master folder. When they do not (the refusal says "no master settings"), run `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/onscope/bin/worker.mjs" --master-settings` in the master folder the owner names: it only writes the settings and opens nothing.
2. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/orca.mjs" open --dry-run` and read the line it prints: the master folder and the tab's command. It opens nothing, but it writes onscope's master settings again, as step 3 does.
3. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/orca.mjs" open`. It exits 0 with `opened the master in Orca: …`, naming the project and the terminal, or 1 with why (Orca not installed or not running, a master already running, no master settings). Tell the owner that line in one sentence; on a refusal, say what to do in plain words (open the Orca app, quit the running master), never a command to type.
4. The master then runs in that tab as in cmux: the master page, its pane and the broker. Permission requests are answered by the owner's press in onscope's pane, not by Orca.

Never approve a permission request in an Orca tab for the owner, and never open a second master while one runs.
