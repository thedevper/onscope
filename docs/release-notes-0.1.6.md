# onscope 0.1.6 release notes

- **rm-trash:** keeps `rm` → Trash and drops the text guard on the data folder, the config-folder git checks and the runner check. These refused ordinary commands far more often than they caught anything (owner decision, rule 7) ([#7](https://github.com/thedevper/onscope/pull/7)).
- **rm-trash:** still kept: Edit/Write of switch files, `safety.mjs` runs only as the plugin's own file, and a nested `claude` is blocked while a switch change waits.
- **rm-trash:** an interpreter here-document now runs unless its text deletes.

Restart open sessions to load the new mod.
