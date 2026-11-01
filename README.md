# onscope

A Claude Code plugin that keeps Claude on the job you asked for: a short page of working rules injected at every session start, safety lines written into your own settings by `/setup`, and (in later milestones) autosaved session memory, a destination band and a master session for parallel workers. Everything stays small: budgets for rules, hooks, skills and code are checked by `scripts/budget-check.mjs`.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install onscope@onscope
```

## /setup

A plugin cannot ship permission rules, so `/setup` writes them into your own `settings.json` (`CLAUDE_CONFIG_DIR`, else `~/.claude`). onscope runs Claude Code in auto mode; the safety lines rely on it. `/setup` sets `permissions.defaultMode` to `auto`, and the diff shows it when you had another mode. Ask Claude to "set up onscope". It asks one question:

- **default:** commits run without asking; `git push` asks until you switch it.
- **owner:** commits and plain `git push` run without asking. Force push stays blocked.

It also adds auto-mode rules: no spending money (a hard line), no production changes unless your own message says `FULL CONTROL <project>`, no permanent deletes of your files (move them to the Trash instead), and nobody else's uncommitted work is swept up. Claude shows the exact diff first and writes only after your yes. The write is atomic and validated, keeps every key it does not manage (including `"$defaults"`), removes only entries it added itself, and on its first run keeps your original file, if you had one, as `settings.json.onscope-backup` in the config dir. These rules stay in your settings if you remove the plugin; delete them by hand or restore the backup. onscope's own data (memory, journals, safety switches) lives in `onscope/` in the config dir and is also kept when you uninstall; delete that folder to remove it.

## Review

At the end of a code change the `review` skill picks a depth from the diff (0 self-check, 1 quick, 2 deep), runs the bundled reviewers and onscope's review-lens, fixes real findings in your own change, only reports on someone else's, and logs outcomes so the checks tune themselves. It never blocks.

## rodu

[rodu](https://github.com/thedevper/rodu) is a separate plugin in the same marketplace, recommended for backlog cards. onscope works without it and never depends on it:

```
/plugin install rodu@onscope
```

## Development

`npm test` runs the tests (Node 22 or newer). `claude plugin validate .` checks the manifests and `node scripts/budget-check.mjs` prints the budget table. File formats are in [docs/formats.md](docs/formats.md).

MIT licensed. Borrowed ideas are credited in [CREDITS.md](CREDITS.md).
