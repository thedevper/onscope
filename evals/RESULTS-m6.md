# M6 trigger eval results

Command per skill: `CLAUDE_CONFIG_DIR=~/.claude-v4 claude plugin eval . --case <skill>-trigger-* --runs 1 --ablation none --scaffold --trust-plugin --no-publish --max-cost-usd 1`, Claude Code 2.1.316, 2026-11-01. Graders are free: `tool_used` Skill, `min: 1` for should-fire, `max: 0` for near-miss.

## Summary

- First run: 27 of 30 cases ran and all 27 passed, for $1.9522. The other 3 did not fail: they never ran. The recommend and research suites stopped at the $1 cost ceiling (`partial: true`, `partialReason: cost_ceiling`) before their last cases.
- Second run, the 3 unrun cases only, one by one with `--max-cost-usd 0.3`: 3 of 3 passed, for $0.2076.
- Total: 30 of 30 passed, $2.1598. No description was changed, because nothing failed.

## Per case

| Case | Result | Cost (USD) | Grader |
|---|---|---|---|
| persona-trigger-fire-1 | pass | 0.0774 | Skill called 1x |
| persona-trigger-fire-2 | pass | 0.1420 | Skill called 1x |
| persona-trigger-fire-3 | pass | 0.1451 | Skill called 1x |
| persona-trigger-fire-4 | pass | 0.0711 | Skill called 1x |
| persona-trigger-fire-5 | pass | 0.0751 | Skill called 1x |
| persona-trigger-near-1 | pass | 0.1164 | Skill called 0x |
| persona-trigger-near-2 | pass | 0.0772 | Skill called 0x |
| persona-trigger-near-3 | pass | 0.0584 | Skill called 0x |
| persona-trigger-near-4 | pass | 0.0580 | Skill called 0x |
| persona-trigger-near-5 | pass | 0.0677 | Skill called 0x |
| recommend-trigger-fire-1 | pass | 0.0587 | Skill called 1x |
| recommend-trigger-fire-2 | pass | 0.0577 | Skill called 1x |
| recommend-trigger-fire-3 | pass | 0.0589 | Skill called 1x |
| recommend-trigger-fire-4 | pass | 0.0601 | Skill called 1x |
| recommend-trigger-fire-5 | pass | 0.0599 | Skill called 1x |
| recommend-trigger-near-1 | pass | 0.0604 | Skill called 0x |
| recommend-trigger-near-2 | pass | 0.0864 | Skill called 0x |
| recommend-trigger-near-3 | pass | 0.0709 | Skill called 0x |
| recommend-trigger-near-4 | pass | 0.0572 | Skill called 0x |
| recommend-trigger-near-5 | pass (second run) | 0.0705 | Skill called 0x |
| research-trigger-fire-1 | pass | 0.0599 | Skill called 1x |
| research-trigger-fire-2 | pass | 0.0586 | Skill called 1x |
| research-trigger-fire-3 | pass | 0.0607 | Skill called 1x |
| research-trigger-fire-4 | pass | 0.0600 | Skill called 1x |
| research-trigger-fire-5 | pass | 0.0604 | Skill called 1x |
| research-trigger-near-1 | pass | 0.0790 | Skill called 0x |
| research-trigger-near-2 | pass | 0.0579 | Skill called 0x |
| research-trigger-near-3 | pass | 0.0569 | Skill called 0x |
| research-trigger-near-4 | pass (second run) | 0.0737 | Skill called 0x |
| research-trigger-near-5 | pass (second run) | 0.0634 | Skill called 0x |

Many runs end with "Reached maximum number of turns": the cases cap `max_turns` at 1 or 2 to stay cheap. The grader reads the trace and only counts Skill calls, so the turn cap doesn't affect the result.

One run per case is a smoke check, not a rate: a description can still misfire on prompts outside these 30.

## Left out of the catalog

- oiloil-ui-ux-guide: left out on purpose. Its source repository and licence could not be verified with `gh api`, and every catalog entry needs a verified licence. The same reason is in the catalog `note`.

## Grader anchor (round 3) and re-run (round 4)

All 30 graders now match `"skill": "(?:onscope:)?<name>"` instead of `(?:[\w-]+:)?<name>`, so a same-named skill of another plugin (for example `oh-my-claudecode:research`) can no longer pass a should-fire case or fail a near-miss one. The tables above were graded with the old, wider pattern.

Round 4 re-ran all 30 cases under the anchored pattern: one run each, one suite per skill, `--max-cost-usd 1` per suite ($3 cap in total), Claude Code 2.1.316, 2026-11-01. Each aggregate-result.json shows the anchored `input_match`, and no suite was partial.

- Result: 30 of 30 passed, for $2.1135 (persona $0.8477, research $0.6317, recommend $0.6341).
- No description changed between the two runs. Only the graders and the scripts changed.

| Case | Result | Cost (USD) | Grader |
|---|---|---|---|
| persona-trigger-fire-1 | pass | 0.0760 | Skill called 1x |
| persona-trigger-fire-2 | pass | 0.1389 | Skill called 1x |
| persona-trigger-fire-3 | pass | 0.1138 | Skill called 1x |
| persona-trigger-fire-4 | pass | 0.0716 | Skill called 1x |
| persona-trigger-fire-5 | pass | 0.0742 | Skill called 1x |
| persona-trigger-near-1 | pass | 0.1084 | Skill called 0x |
| persona-trigger-near-2 | pass | 0.0771 | Skill called 0x |
| persona-trigger-near-3 | pass | 0.0587 | Skill called 0x |
| persona-trigger-near-4 | pass | 0.0594 | Skill called 0x |
| persona-trigger-near-5 | pass | 0.0695 | Skill called 0x |
| research-trigger-fire-1 | pass | 0.0602 | Skill called 1x |
| research-trigger-fire-2 | pass | 0.0590 | Skill called 1x |
| research-trigger-fire-3 | pass | 0.0619 | Skill called 1x |
| research-trigger-fire-4 | pass | 0.0628 | Skill called 1x |
| research-trigger-fire-5 | pass | 0.0618 | Skill called 1x |
| research-trigger-near-1 | pass | 0.0757 | Skill called 0x |
| research-trigger-near-2 | pass | 0.0586 | Skill called 0x |
| research-trigger-near-3 | pass | 0.0568 | Skill called 0x |
| research-trigger-near-4 | pass | 0.0704 | Skill called 0x |
| research-trigger-near-5 | pass | 0.0645 | Skill called 0x |
| recommend-trigger-fire-1 | pass | 0.0575 | Skill called 1x |
| recommend-trigger-fire-2 | pass | 0.0582 | Skill called 1x |
| recommend-trigger-fire-3 | pass | 0.0579 | Skill called 1x |
| recommend-trigger-fire-4 | pass | 0.0598 | Skill called 1x |
| recommend-trigger-fire-5 | pass | 0.0591 | Skill called 1x |
| recommend-trigger-near-1 | pass | 0.0580 | Skill called 0x |
| recommend-trigger-near-2 | pass | 0.0831 | Skill called 0x |
| recommend-trigger-near-3 | pass | 0.0712 | Skill called 0x |
| recommend-trigger-near-4 | pass | 0.0572 | Skill called 0x |
| recommend-trigger-near-5 | pass | 0.0722 | Skill called 0x |
