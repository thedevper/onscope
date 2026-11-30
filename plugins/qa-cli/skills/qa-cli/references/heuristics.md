# CLI exploratory heuristics

Pick by the criterion's risk; name the one you use in `.qa-cli/explore.md`. Each finding a criterion covers is a bug; one no criterion covers is a proposal. Every probe runs in a sandbox from `qa.mjs sandbox`, never with the real home. Sources in `research.md`.

## Arguments [R-clig-1]
- **None and too many.** The command with no arguments, with an extra one, with an unknown flag, a flag given twice, a flag with no value.
- **Odd values.** A value that starts with `-` (after `--` and without), an empty string, a very long one, unicode, a number where a word is asked and the other way round.
- **Help and version.** `--help`, `-h` and `--version` on every command and subcommand: exit 0, to stdout, no side effects.
- **Exit codes.** Every error path exits non-zero, and with the code the requirements name; a usage error is not success. Run `echo $?` after every probe.

## Input and output [R-clig-1]
- **No terminal.** Run with `</dev/null` and with output piped (`| cat`): nothing waits for a key, no prompt hangs, no colour codes reach the pipe (`NO_COLOR` and `TERM=dumb` are already set in the sandbox).
- **stdin.** Empty, closed, a file piped in, a huge one, one with no final newline or with CRLF line ends.
- **The two streams.** Data on stdout, messages and errors on stderr: `2>/dev/null` must leave the data whole, `>/dev/null` must leave the error readable.
- **Parsed output.** A `--json` (or similar) output stays valid JSON on every path, errors included, with nothing else on stdout.

## Files, folders and config
- **Config.** None, empty, broken (a syntax error), one key of the wrong type, an unknown key: a clear message naming the file, never a stack trace.
- **Paths.** Spaces, unicode, a leading dash, a symlink, a relative path from another folder, a path that does not exist.
- **Permissions.** An unwritable folder or file (`chmod a-w`), a full or missing parent folder: the error names the path, and what was there before is unchanged. [R-prior-4]
- **What it writes.** List the sandbox before and after (`find "$QA_SANDBOX" -newer <a marker file>`): nothing outside the folder it was told, nothing in `HOME` it was not asked to write, no file left half written.

## Repeats, signals and races
- **Twice.** The same command twice: the same result where the requirements say idempotent, a clear refusal where they say once.
- **Interrupted.** `kill -INT` (Ctrl-C) and `kill -TERM` half way: it stops, says so, and leaves no lock, temp file or broken state; the next run works.
- **At once.** Two runs at the same time on the same file or repo (`cmd & cmd & wait`): no lost write, no corrupt file.

## Environment [R-cc-1]
- **Missing or odd.** No `HOME`, an unwritable one, `LANG=C`, a `PATH` without an optional tool the tool may call: it says what is missing.
- **Secrets.** A token given through the environment is never printed, logged or written to a file, errors included.
- **Git.** In a folder that is not a repo, in a fresh repo with no commits, on a detached HEAD, with uncommitted changes: the sandbox's `repo/` starts empty and has a test identity.

## A Claude Code plugin [R-cc-1] [R-cc-3] [R-prior-5] [R-prior-7]
- **Free checks first.** `claude plugin validate --strict "$QA_PLUGIN_DIR"`; the plugin's own scripts run directly with their inputs, which costs no session.
- **Skills trigger.** A headless session (`claude -p "<what a user would type>" --output-format json`) with the words a skill's description promises uses that skill; one with unrelated words does not. Check what the session did (files in `repo/`, the tools it used), not its wording.
- **Commands and hooks.** Each slash command and hook does what the requirements say, and a hook that should stop a tool call does.
- **Isolation.** The session sees only this plugin (the sandbox's config dir is empty) and writes only inside the sandbox.
- **Cost.** Each session is paid: run each question once, then three times only for a scenario you keep.
