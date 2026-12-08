# Success metrics and experiments

Decide how success is measured before building, so the result cannot be argued after. Each practice is tagged with its source in [research.md](research.md).

## From goal to metric

- Go from goal to signal to metric: the goal in words, the user behaviour or attitude that would show it is working or failing, then a metric per user (a rate or an average, not a raw count that grows with traffic) [R-metric-2].
- Pick from the HEART categories (happiness, engagement, adoption, retention, task success), and say which you include and which you leave out for this product [R-metric-1].
- For the product as a whole, one North Star metric that captures the value customers get and leads revenue (revenue itself lags), with 3-5 input metrics a team can move directly [R-metric-3].
- With OKRs: an ambitious objective in words and 3-5 key results that are specific, dated and checkable without argument; about 0.6-0.7 of a key result counts as good; they are not a task list and not a performance review [R-metric-4] [R-metric-5].

Each goal in `docs/product/metrics.md`:

```markdown
| Goal | Metric | Baseline | Target | By | Guardrail | Where it is read |
|---|---|---|---|---|---|---|
| Patients book without calling | bookings online ÷ all bookings | 0% | 40% | 2027-03-31 | phone calls per booking do not rise | booking table, weekly |
```

- The baseline is measured, not guessed; with none yet, the first task is to instrument it, and the target is a proposal for the owner [R-metric-2].
- A guardrail is a number that must not get worse while the goal moves (errors, refunds, support tickets, page time) [R-metric-6].
- Name what dev must instrument (the event, its fields) and give it a requirement and a criterion of its own, so it is built and tested like any other story [R-metric-2].

## An A/B test

Write `docs/product/experiments/<slug>.md` before it starts:

```markdown
Hypothesis: <change> will move <metric> by at least <minimum effect> for <who>, because <evidence>.
Primary metric (decides it): … · Guardrails: … · Variants: control, treatment · Split: 50/50
Baseline rate: … · Minimum detectable effect: … · Power: 80% · Significance: 5%
Sample per variant: … · Runs: at least 2 full weeks, until the sample is reached
Stop early only for: a guardrail breach · Decision: ship if …, drop if …, otherwise …
```

- Agree the one metric that decides the test before it runs: measurable in the test's time and believed to drive the long-term goal; protect the business with guardrails [R-metric-6].
- Size it from the baseline rate, the minimum effect worth detecting, the power and the significance level; write the sample size down before starting [R-metric-9].
- Run for at least a full week (whole weeks, so weekdays and weekends both count), sized for about 80% power [R-metric-7].
- Do not stop when it first looks significant: each early look raises the false-positive rate (ten looks turn 1% into about 5%). Stop at the planned sample [R-metric-8].
- Check the split on every test: if the variants got a share of users far from the planned split (a sample-ratio mismatch), the result is not trusted [R-metric-7].
- One hypothesis per plan, with the line for success and the line for stopping written before it starts, and each guardrail's stop level and who watches it; a threshold moved after seeing data makes it a new experiment [R-prior-9].
- Too little traffic for the sample? Say so and propose another check instead (a staged rollout with the guardrails watched, interviews, a smoke test) rather than a test that cannot answer [R-metric-9] [R-roadmap-6].

## Done when

Every goal has a metric, a measured baseline or an instrumentation story, a target the owner agreed, a date and a guardrail; every experiment has its plan written before it starts [R-metric-6] [R-metric-8].
