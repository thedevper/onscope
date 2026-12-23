# Reviewer replay: which reviewer catches what (#1279 part 3)

Measured 2026-12. Six PR heads, 34 known bugs (`bugs.json`), one row per reviewer and head (`results.json`).
`node evals/reviewer-replay/score.mjs` prints every table below except "Per head" and "By kind";
`node --test evals/reviewer-replay/score.test.mjs` tests the scorer (`npm test` does not run it).

## Answer

- **No reviewer should be cut on this data.** It is small, one-sided towards the lens (see Limits) and has no depth 1 head.
- **Depth 2:** keep the lens. It caught the most (19 of 22 on the shared heads), on a bug set that leans towards it (see Limits).
- **Second reviewer:** added 1 bug to the lens's 19 on the shared heads, for about 144k tokens and 12 minutes a head.
- **Own pass:** 19 of 34 blind, the best of the reviewers that had no leading questions. It added nothing the lens had missed.
- **security-review:** 8 of 28, nothing another reviewer missed, the most tokens a head. Its extra findings were not judged, so this does not show it is worthless.
- **Gemini:** 1 of 34 and 6 false findings. Fast (1.4 minutes a head), and its tokens are not Claude's.
  Outside the set, its review of this PR found a wrong total in this file (23 for 24), which a recount confirmed.
- **Depth 0 and 1:** not measured.

The next test before any cut: the second reviewer and security-review on fresh heads, every reviewer blind, extra findings judged.

## Who ran

| Reviewer | How its rows were made | Model |
|---|---|---|
| lens | recorded at the time | sonnet 5.5 and 5.6, opus 5.6, fable 5.2 (differs by head) |
| second-reviewer | recorded (pr1238, pr1306, pr1248), blind (pr1291) | fable 5.2 |
| gemini | recorded | the Gemini model of the day |
| own-pass | blind (`run.mjs`) | opus 5.6 |
| security-review | blind (`run.mjs`) | opus 5.6 |

A blind run gets the destination and a throwaway copy with no later history. Not run, because the token cap was
reached: security-review on pr1303, second reviewer on pr1300 and pr1303.

## Heads every reviewer ran on (pr1238, pr1306, pr1248, pr1291)

Only here do the totals compare.

| Reviewer | Bugs caught | Only it caught | False findings | Tokens | Minutes |
|---|---|---|---|---|---|
| lens | 19 of 22 | 4 | 0 (n=4) | 661k | 55.7 |
| second-reviewer | 11 of 22 | 1 | 0 (n=3) | 577k | 47.1 |
| gemini | 1 of 22 | 0 | 6 (n=4) | 391k | 5.9 |
| own-pass | 13 of 22 | 0 | 0 (n=2) | 604k | 27.3 |
| security-review | 4 of 22 | 0 | 0 (n=3) | 802k | 13.9 |

| Two together | Bugs caught | Tokens |
|---|---|---|
| lens + second-reviewer | 20 of 22 | 1238k |
| lens + gemini, own-pass or security-review | 19 of 22 | 1052k to 1463k |
| second-reviewer + own-pass | 16 of 22 | 1181k |
| own-pass + security-review | 13 of 22 | 1406k |

## All runs

| Reviewer | Heads | Bugs caught | Only it caught | False findings | Tokens | Minutes |
|---|---|---|---|---|---|---|
| lens | 6 | 31 of 34 | 8 | 0 (n=6) | 1042k | 82.6 |
| second-reviewer | 4 | 11 of 22 | 1 | 0 (n=3) | 577k | 47.1 |
| gemini | 6 | 1 of 34 | 0 | 6 (n=6) | 535k | 8.4 |
| own-pass | 6 | 19 of 34 | 0 | 0 (n=2) | 891k | 49.0 |
| security-review | 5 | 8 of 28 | 0 | 0 (n=3) | 982k | 18.6 |

`n` is the number of heads whose extra findings were judged. Tokens are input + cache creation + output; cache reads
are left out.

## Without leading questions

The recorded Claude reviews were started with prompts that asked about specific risks, except the second reviewer on
pr1238. Counting only that one, Gemini and the blind runs (own-pass, security-review, the second reviewer on pr1291):
**24 of 34** bugs were caught by at least one of them. The blind runs alone: 22; Gemini added none to them.

Per head, the bugs none of these caught: pr1248 `backup-committable`,
`case-collision`; pr1291 `context-hold`, `pr-node-limit`, `land-script-merge`; pr1300 `check-option`, `no-deadline`;
pr1303 `malformed-entry`, `moved-worktree`; pr1306 `guard-race`.

## Escaped bugs

`pr-node-limit` and `land-script-merge` (pr1291) were found only after the merge. **No reviewer caught either**, in
record or blind. One needs a real GitHub query and the other a real merge script, so a run against the real outside
system would likely do more for this class than one more reader (a judgement, not measured).

## By kind of bug (all runs)

| Kind | lens | second | own-pass | security | gemini |
|---|---|---|---|---|---|
| logic | 12/12 | 4/7 | 7/12 | 4/9 | 0/12 |
| two sides disagree | 7/8 | 3/5 | 5/8 | 3/6 | 1/8 |
| unchecked input | 5/5 | 1/3 | 3/5 | 0/4 | 0/5 |
| error path | 3/3 | 1/1 | 2/3 | 1/3 | 0/3 |
| race | 2/2 | 1/2 | 1/2 | 0/2 | 0/2 |
| message, platform | 2/2 | 1/2 | 1/2 | 0/2 | 0/2 |
| escaped | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |

## Limits

- **The bug set leans to the lens.** Most bugs were taken from lens and second-reviewer reports and their fixes, so the
  lens's score is close to counting its own findings. Only the blind rows are free of this, and even they are scored
  against a set they did not help build.
- **Leading questions** in the recorded Claude prompts raise the lens and second-reviewer scores.
- **Extra findings are mostly unjudged.** The blind runs reported many defects outside the set. A reviewer's real
  value may be higher than shown, and its false rate is unknown.
- **One run each.** No repeat, so run-to-run variation is unknown.
- **Models differ** between rows and between heads of one row.
- Matching a finding to a bug is a hand judgement by the Claude sessions that built this set. A different mechanism with a similar effect
  did not count.
- The bugs were not reproduced again for this set; they stand as recorded at review time.
- All six heads are approval, merge, deploy or check-runner code. Other kinds of change may rank reviewers differently.
- Token counts for recorded and blind runs come from different records (session transcript against run result).
