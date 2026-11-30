# onscope 0.4.21 release notes

**Compact tool rows.** One PR since v0.4.20: in the terminal each tool call draws as one dim line, the tool's name
and a short summary of its input, and its output is hidden.

**Nothing in the worker brief or the rules changed.** Update the plugin; no master restart or rebrief is needed
beyond that.

Plugin versions: onscope 0.4.21. dev-app stays 0.1.2, orca-bridge 0.2.3 and gemini-review 0.2.0: none of their
files changed since 0.4.20. Every other plugin keeps its version.

PRs in this release: #769 (4f47ba1).

## Changes
- **Compact tool rows (#769).** A new mod, `mods/compact-tools.tsx`, draws each tool call in the terminal as one dim
  line, such as `⏺ Bash · Run the cart tests` (`◌` while it runs), and hides its output. A Bash call shows its
  description, else its command; a Read its path; other tools the field that names the call. Drawn in full as
  before: the ctrl+o transcript and `--verbose`, a call that errored or was interrupted, and AskUserQuestion and
  ExitPlanMode, whose result is the answer itself. Permission prompts, `Read 3 files` group lines and the desktop,
  VS Code and mobile apps are not touched. Until the switch is read at session start, rows draw in full; a draw
  never waits on it.
- **The switch.** On by default. Type `/compact-tools off` to get the full rows back, `/compact-tools on` to turn
  it on again, and `/compact-tools` alone to see which it is. It is kept in the plugin's store across sessions
  (`compactTools`, docs/formats.md, "Compact tool rows"). It is a slash command the owner types: Claude cannot run
  it.

`hooks/hooks.json` does not change. `rules/rules.md` changes only its version header. `rules/master.md` and
`skills/master/brief.md` do not change.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac.
2. Reload plugins or start a new session, so the mod loads.

## Known issues
- Unchanged from 0.4.20 (see its release notes).

## Release checks
- Tests on the release tree: main 4f47ba1's tree passed the full `npm test` (1786 node, 0 fail) as the reviewed
  head of #769; on top of it, the tests that read versions and manifests (52 node tests: manifest, budget-check,
  role, dev-app role, ux-ui plugin, review-depth) and every mod root (640 pass, 0 fail) pass;
  `claude plugin validate` passes, with only the untouched gemini-review README install-line warning.
- Guard replay and golden: run by the master.
