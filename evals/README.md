# onscope evals

Each folder is one case for `claude plugin eval`: `prompt.md` (the user's message, with `max_turns`
and `allowed_tools` in its frontmatter), `graders/*.md`, and usually `case.yaml` plus a
`fixture.sh` that builds the run's folder. `RESULTS-*.md` hold what past runs found.

## Before a paid run

`npm test` is free and runs first. `tests/evals-graders.test.mjs` loads every `prompt.md` and grader
file under the eval's own schema (Claude Code 2.1.318), so a key the eval refuses fails there, not
at the start of a paid run. The other `tests/*graders*.test.mjs` files run the regex graders and
the fixtures' stubs on good and bad samples.

## Running

Paid runs need the owner's yes on the cap first. A worker session cannot run them: it is isolated
in a worktree, and Claude Code's worktree guard refuses any shell command that holds the word
`eval`. The master or the owner runs them, from a copy of the commit under test (`git archive` into
a scratch folder), so the case files are exactly the ones in the repo:

```
claude plugin eval . --case '<case glob>' --runs 3 --ablation with-without -j 2 --scaffold --trust-plugin --no-publish --keep-temp --max-cost-usd <cap> --allow-tools Bash Edit Write --json <scratch>/<step>.json
```

- `--case` takes one glob, and only the last `--case` flag counts (Claude Code 2.1.318): two flags
  ran only the second case in the 0.3.0 run. Name several cases with one glob that matches them
  all (`'rules-l3-r6d-*'` ran both r6d cases), or run them as separate steps.
- `--keep-temp` keeps each run's folder: the trace (`out/trace.jsonl`) and the run's own folder
  with the stub logs (`.calls.log`, `jobs.log`, `fetch.log`). Without it a failing run can be read
  only through the grader that failed it, and the write-up cannot quote the command that slipped
  (the first Level 3 run lost its traces this way). The folders are left in the system temp folder;
  remove them once the RESULTS file is written.
- `--json` keeps per-run turns, cost and grader verdicts for the write-up; `--scaffold` runs
  `fixture.sh`.
- Level 3 cost US$0.10 to US$0.24 per run, judges included.
- The plan for the next rules eval is `PLAN-rules-next.md`.
- `golden-*` is the golden suite: small cases made from real escaped bugs, re-run when the rules,
  the brief, a skill or the model change. Its plan and run command are in `PLAN-golden.md`; its
  free checks are `tests/evals-golden.test.mjs`. Two runs are compared with
  `node scripts/golden-report.mjs <old.json> <new.json>` (paired difference, CI, MDE, verdict; tiers
  in `TIERS-golden.json`), described in `PLAN-golden.md`. After each release golden run,
  `node scripts/golden-cross-judge.mjs <release.json>` re-judges every llm grader result with Gemini
  (through the gemini-review plugin) and reports its agreement with the Claude judge; read every
  disagreement by hand before the release. Report only: it changes no score and blocks nothing.
