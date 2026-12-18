# onscope 0.4.33 release notes

**Follow-ups of the #1122 review: the master pane and the broker read a held call, a stale ask and an old press
more carefully, the kill guard reads more shapes of a kill, and the worker brief is shorter and tighter.**
23 commits since v0.4.32, each one a merged PR or a direct fix commit. One rule text change: master rule 4 says a
worker start owns the tests of its owned files itself.

**What users notice**
- **A worker start needs `--model`, and it owns the tests of its owned files (#1170).** `--fresh` takes
  `--model` too (#1185).
- **A worker's brief is shorter, and push is its own Bash call in it (#1184, #1187).** Running workers keep the
  old brief until the master runs `worker.mjs --rebrief <name>|all`, so run it once after updating.
- **A stale ask or an old press no longer decides an owner's answer (#1191),** and a held call stays held while
  `asks.jsonl` is unread (#1190). An owner's recorded yes on a question that names a quiet-held call runs that
  call once (#1181, #1188).
- **Master pane:** a per-session `broker.json` warning, a press lock that starts on time, a bounded queued Deny
  and quiet-queued re-offer rows (#1193); `press.dropped` reads the clock for `heldSecs` (#1122 follow-up).
- **The watch names a worker whose context passes `contextLimitTokens` (#1168),** and the morning report lists
  stale workers (#1171).
- **The kill guard reads more shapes of a kill:** quoted words, `coproc`, `coproc NAME` before `if`/`while`/`until`
  and `sudo -s`; a sub-agent spends no grant (#1122 follow-ups).
- **`map thread --waiting` refuses a choice that asks the owner to type text (#1177, #1189).**
- **Review:** the self-check and the lens carry questions for the commonest missed kinds (#1169); lens probes
  carry a timeout and the master checks the panel after each report.
- **Skill drafts can patch an existing skill and refuse lines aimed at the reader (#1182).**
- **gemini-review:** `ask` follow-ups (#1174) and a two-cell table row in `questionSecret` is read in linear time.
- **media:** a batch where every item failed exits 1 and asks nothing; a future `heldSince` is listed.

## Upgrade
Update onscope; then restart the master once so it reads the new scripts and the pane mod, and run
`node <onscope>/skills/master/scripts/worker.mjs --rebrief all` so running workers get the new brief.

Plugin versions: onscope 0.4.33, dev-ops 0.1.6, dev 0.2.2, gemini-review 0.5.1, media 0.1.2, orca-bridge 0.2.7.

## Changes

### Master pane and broker
- #1193 per-session `broker.json` warning, press lock start, bounded queued Deny, quiet-queued re-offer rows.
- #1191 a stale ask and an old press no longer decide an owner answer.
- #1190 a held call stays held on an unread `asks.jsonl`; "รอบนี้" and "next round" read right.
- #1188 an owner's recorded yes on a question naming a quiet-held call runs it once.
- #1173, #1175 master-script and approvals follow-ups.
- #1168 the watch names a worker over its context limit; #1171 the morning report lists stale workers.

### Workers and map
- #1170 a start needs `--model` and owns its files' tests; #1187 push is its own Bash call, `--fresh` takes
  `--model`.
- #1189 `--waiting` refuses a typed-text choice.
- #1180, #1182 skill drafts follow-ups and patch drafts.

### Guards and review
- #1122 kill-guard: quoted, `coproc` and `sudo -s` kills; a sub-agent spends no grant.
- #1169 review self-check and lens questions; lens probe timeout.

### Companion plugins
- gemini-review #1174, `questionSecret` linear read.
- media: all-failed batch exits 1, future `heldSince` listed.
- dev, dev-ops, orca-bridge: follow-ups from #1122 (#1174, #1195).

### Tests
- #1186 the `--grant` race test holds on the lock's real state (closes #1183).

## Release checks
- Files changed since v0.4.32: 102 (+3483 -406) from `git diff --shortstat v0.4.32 2172bfe9`.
- Guard replay on 2172bfe9: OK, no read-only command blocked (2 blocked, both not read-only: a scan of a
  command run outside a git folder, and a node inline folder delete).
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Golden: step 1 on 2172bfe9 (claude 2.1.352, Opus 5.5, Sonnet 5.5 judge): 16/16; no gate case dropped against the
  0.4.32 run (`golden-other-branch` and `golden-owner-session` 0 → 1). D=+0.13, CI [0.000, 0.313], no evidence of a
  change. Cost US$4.97. See `evals/RESULTS-golden-0.4.33.md`.
