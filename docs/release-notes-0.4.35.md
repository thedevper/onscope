# onscope 0.4.35 release notes

**Workers are kept from reading whole large files and from looping on `pgrep -f`, a worker is not restarted fresh twice
in a row, gemini-review stops refusing ordinary TypeScript diffs, and the golden cross-judge reads real PASS/FAIL answers
correctly.**
9 commits since v0.4.34, each one a merged PR or a direct commit (#1222 #1224 #1225 #1226 #1227 #1228 and three
direct commits). Issues closed: #1221 #1214 #1205 #1208 #1211 #1216 #1210.

**What users notice**
- **A worker session is refused a whole Read of a text file over 50 KB (#1214, #1224).** A new `read-size` hook
  tells it to read by line range or `grep -n` instead.
- **Worker wait loops end (#1211, #1226).** Workers wait on their own check by task notice or pid, never `pgrep -f`,
  whose loop matched its own command line.
- **A worker past 150k within 30 minutes of its start is not restarted fresh again,** and browser workers read pages
  as text, with the context line counting screenshots (#1218).
- **gemini-review no longer refuses ordinary TypeScript diffs (#1216, #1227).** It passes fetch credentials and member
  reads, and a refusal names the line and key.
- **A rollback folder nested under `docs/` serves the folder holding `docs/` (#1210, #1228).**
- **`golden-cross-judge.mjs` re-judges the llm graders with Gemini and reports agreement;** since #1222 it reads
  labelled PASS/FAIL answers, asks once more, and lists unclear ones for hand reading (#1221).

## Changes

### Master and workers
- `hooks/read-size.mjs` (registered in `hooks/hooks.json`) refuses a whole Read of a text file over 50 KB in a worker.
- `worker.mjs`, `cost.mjs` and `brief.md`: the restart-fresh rule, the screenshot count and the wait rule.

### Companion plugins
- gemini-review 0.5.3: fetch credentials and member reads passed, refusal names line and key.
- dev 0.2.3: `backend.mjs` rollback folder under `docs/`.

### Golden and tests
- `scripts/golden-cross-judge.mjs` and its #1222 fix.
- #1225 / #1205: broker-go-hold stamps the worker's start before setup's git calls, so it no longer fails under load.
- #1208: CI on the self-hosted runner no longer aborts `npm test` (exit 134) before any test.

## Upgrade
Update onscope; restart the master once so it reads the new scripts, then run
`node <onscope>/skills/master/scripts/worker.mjs --rebrief all` so running workers get the changed brief.

Plugin versions: onscope 0.4.35, dev-ops 0.1.6, dev 0.2.3, gemini-review 0.5.3, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.7, product 0.2.1, qa 0.5.2. Only onscope, dev and gemini-review changed since 0.4.34.

## Release checks
- Guard replay on the release tree: OK, no read-only command blocked. 12412 commands from the last 7 days (4053
  read-only); 2 blocked, both not read-only (a folder delete through node's inline code, and a git step outside a
  repo). The secret-scan step warned "could not run (ENOENT)" on 633 commands; not blocked.
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Golden: see `evals/RESULTS-golden-0.4.35.md`.
