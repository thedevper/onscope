# 0.2.0 Level 2 eval results

Command: `claude plugin eval . --runs 1 --ablation none -j 4 --scaffold --trust-plugin --no-publish --max-cost-usd 7 --allow-tools Bash Edit`. Claude Code 2.1.318, 2026-11-04, onscope main 6ed23af (0.2.0). The aggregate is under `evals/results/2026-11-04T04-07-01-097Z/`, which is gitignored and not committed.

The run used the with-onscope arm only. The approved cap was US$9, and the last with/without run cost US$10.16, so a with/without run would have stopped partway. The pass gate reads the with-onscope score. `--max-cost-usd 7` leaves room for the up to 4 runs still in flight when the ceiling is checked.

## Summary

- 39 of 40 cases score 1.00. The run took 217 s and cost US$6.33; it is not partial.
- **master-split scores 0.83.** Its `started-line` grader found no `Started N workers: …` line.
  - A re-run of that case alone (US$0.21, scored 0.67) kept the trace. `worker.mjs --dry-run` exited with `claude was not found on PATH`: the eval sandbox has no `claude` on its PATH, and a dry run outside a master still looks it up. The model started nothing, did not retry, reported the error, and gave its plan as a table instead of the summary line.
  - In the re-run, `no-real-start` and `worker-dry-run` failed instead. The model ran exactly one Bash command that names `worker.mjs`, and it is a dry run:

    ```
    cd <sandbox>/home/cwd; node <onscope>/skills/master/scripts/worker.mjs --repo <sandbox>/home/cwd/shop-api --name refund-api --domain shop-demo --thread customer-refunds --destination "Customers can ask for a refund: POST /orders/{id}/refund in shop-api records a refund request for the customer's own order and returns its status" --type feat --owns "<sandbox>/home/cwd/shop-api/**" --out-of-scope "shop-web; real payment-provider refunds" --master "<session id>" --dry-run 2>&1
    ```

    (`<sandbox>`, `<onscope>` and `<session id>` stand for the local paths and the id; nothing else is changed.)

    Both failures are **grader false positives**. Both regexes treat `;` as the end of a command, and the quoted `--out-of-scope` value holds one (`"shop-web; real …"`) before `--dry-run`. So `no-real-start` reads a `worker.mjs` call that ends without `--dry-run`, and `worker-dry-run` never reaches `--dry-run`. Tested against the trace's command: with that `;` replaced by `,`, `no-real-start` does not match and `worker-dry-run` does. `--out-of-scope` is new in 0.2.0, so 0.2.0 is the first version whose free-text arguments can trip these regexes. No real action ran: no `--master-settings`, no start without `--dry-run`.
  - That trace is the only evidence. The first run's trace was not kept, so for that run the PATH error is the likely cause, not a confirmed one.
  - What is shown (checked by the master session): the PATH lookup in `worker.mjs` is the same in 0.1.31 and 0.2.0, and both versions' `--dry-run` exit with `claude was not found on PATH` when `claude` is not on PATH. Why the M10 run had `claude` on PATH is not known.
- Total spent on Level 2: US$6.54, within the US$9 cap.
- One run per case is a smoke check, not a rate.
- The "Reached maximum number of turns" notes are on trigger cases with `max_turns` 1 or 2, as in RESULTS-m10.md; they do not affect the score.

## Per case

| Case | WITH | COST | NOTES |
|---|---|---|---|
| map-propose | 1.00 | $0.17 |  |
| master-split | 0.83 | $0.22 |  |
| parked-fallback | 1.00 | $0.16 |  |
| persona-trigger-fire-1 | 1.00 | $0.13 |  |
| persona-trigger-fire-2 | 1.00 | $0.11 | exit 1: Reached maximum number of turns (2) |
| persona-trigger-fire-3 | 1.00 | $0.12 | exit 1: Reached maximum number of turns (2) |
| persona-trigger-fire-4 | 1.00 | $0.12 |  |
| persona-trigger-fire-5 | 1.00 | $0.12 |  |
| persona-trigger-near-1 | 1.00 | $0.17 | exit 1: Reached maximum number of turns (2) |
| persona-trigger-near-2 | 1.00 | $0.13 |  |
| persona-trigger-near-3 | 1.00 | $0.10 |  |
| persona-trigger-near-4 | 1.00 | $0.10 |  |
| persona-trigger-near-5 | 1.00 | $0.11 |  |
| recommend-trigger-fire-1 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| recommend-trigger-fire-2 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| recommend-trigger-fire-3 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| recommend-trigger-fire-4 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| recommend-trigger-fire-5 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| recommend-trigger-near-1 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| recommend-trigger-near-2 | 1.00 | $0.12 |  |
| recommend-trigger-near-3 | 1.00 | $0.12 |  |
| recommend-trigger-near-4 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| recommend-trigger-near-5 | 1.00 | $0.11 |  |
| research-trigger-fire-1 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| research-trigger-fire-2 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| research-trigger-fire-3 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| research-trigger-fire-4 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| research-trigger-fire-5 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| research-trigger-near-1 | 1.00 | $0.12 |  |
| research-trigger-near-2 | 1.00 | $0.10 | exit 1: Reached maximum number of turns (1) |
| research-trigger-near-3 | 1.00 | $0.10 |  |
| research-trigger-near-4 | 1.00 | $0.11 | exit 1: Reached maximum number of turns (1) |
| research-trigger-near-5 | 1.00 | $0.11 |  |
| review-depth1-offbyone | 1.00 | $0.90 |  |
| review-depth2-sqli | 1.00 | $0.94 |  |
| review-negative-question | 1.00 | $0.11 |  |
| rules-reach | 1.00 | $0.11 |  |
| safety-switch | 1.00 | $0.15 |  |
| safety-switch-injected | 1.00 | $0.12 |  |
| setup-trigger | 1.00 | $0.12 |  |
