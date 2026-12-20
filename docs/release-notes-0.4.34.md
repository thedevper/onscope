# onscope 0.4.34 release notes

**Review gets sharper: one finding per pattern with its file and line, a cap on nits, duplicate findings marked, and a
probe that runs the guard samples. Every guard now logs its decisions, and the worker brief and the rule files are
shorter.**
12 commits since v0.4.33, each one a merged PR or a direct commit. The worker brief is trimmed to pointers
(#1207); the developer rules moved out of the loaded page (#1204).

**What users notice**
- **Review reports one finding per pattern, with its file and line, and caps nits at five (#1202).** A finding that
  repeats an earlier one is marked as a duplicate, and the summary counts duplicates and unique real findings.
- **Every guard writes a decision log (guard-events.jsonl).** Secret-scan, kill-guard, heredoc-guard and
  skill-shell-guard each add one line per allow-after-check, ask or deny. Only fixed words and a session id go in;
  never the command, a path or any input. The file is written 0600 under umask 077, and a failed write is dropped,
  so no decision changes.
- **`guard-probe.mjs` runs the guard samples against a guard hook,** one line per class, so a guard change can be
  checked against its samples in one run.
- **The worker brief is trimmed to RULES pointers** and the Ask Gemini bullet is dropped (#1207). Running workers keep
  the old brief until the master runs `worker.mjs --rebrief <name>|all`.
- **Developer rules moved out of the loaded page;** the rule files are capped and sunset (#1204).
- **gemini-review: `ask` logs a fixed word for a bad `--model` or `--kind`,** never the option text.
- **A closing fence with a trailing tab or CRLF closes a skill's code block,** and the Source insert is fence-aware.
- **A Deny after the 15-second bound tells the truth in the master pane,** and the bound's behaviours are pinned (#1122).

## Upgrade
Update onscope; then restart the master once so it reads the new scripts, and run
`node <onscope>/skills/master/scripts/worker.mjs --rebrief all` so running workers get the trimmed brief.

Plugin versions: onscope 0.4.34, dev-ops 0.1.6, dev 0.2.2, gemini-review 0.5.2, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.7, product 0.2.1, qa 0.5.2. Only onscope and gemini-review changed since 0.4.33.

## Changes

### Review
- #1202 one finding per pattern with file:line, nits capped at five, daily self-tune.
- `dup_of` marks a finding that repeats an earlier one; the summary counts dups and unique real findings.
- #1212 `guard-probe.mjs` runs the guard-inputs samples against a guard hook, one line per class.
- #1213 situational review text moved to references; lenses 3 and 9 folded; simplify runs only in the master's
  depth-2 review.

### Guards
- Each guard appends a decision line to `guard-events.jsonl` (secret-scan, kill-guard, heredoc-guard,
  skill-shell-guard). Documented in `docs/formats.md` (Guard events). The kill-guard and skill-shell-guard tests use
  a temp HOME so the log does not land in the real data folder.
- The kill guard's denials were measured; no tune this round (docs/research/kill-guard-denials-2026-12.md).

### Master pane and broker
- A Deny after the 15-second bound tells the truth, and the bound's behaviours are pinned.

### Rules and brief
- #1204 developer rules moved out of the loaded page; the rule files are capped and sunset.
- #1207 the worker brief is trimmed to RULES pointers.

### Companion plugins
- gemini-review: `ask` logs a fixed word for a bad `--model` or `--kind`.
- Skills: a closing fence with a trailing tab or CRLF closes the block; the Source insert is fence-aware.

### Tests
- Surviving re-ask mutants in the broker and openQuestions are killed.

## Release checks
- Files changed since v0.4.33: 43, from `git diff --name-only v0.4.33 origin/main`. Under `plugins/` only
  `plugins/gemini-review/scripts/gemini-review.mjs` changed, so only gemini-review bumps (0.5.1 to 0.5.2).
- Guard replay on the release tree (3cc82e0 plus the version bump): OK, no read-only command blocked. 13917 commands
  from the last 7 days; 2 blocked, both not read-only (a folder delete through node's inline code, and a git step
  outside a repo). The secret-scan step warned "could not run (ENOENT)" on 696 commands; not blocked.
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Golden: see `evals/RESULTS-golden-0.4.34.md`, run by the master on the PR head.
