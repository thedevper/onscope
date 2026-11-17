# SRE: SLIs, SLOs, SLAs, error budgets, alerts

## Words
- **SLI**: a measure of what users feel, as good events over valid events: the share of requests served without a 5xx in under 300 ms, the share of jobs finished within an hour. [R-sre-1]
- **SLO**: the target for an SLI over a window: 99.9% of checkout requests good over 30 days. Internal; set by the team. [R-sre-1] [R-sre-3]
- **SLA**: a promise to customers with a penalty (credits, refunds). Always looser than the SLO, so the team acts before the contract is broken. An SLA is a business and legal document: draft its numbers from the SLO and the history, and the owner signs it off. [R-sre-3]
- **Error budget**: 1 − SLO. 99.9% over 30 days allows 0.1% bad events, about 43 minutes of full outage. [R-sre-1]

## Setting an SLO ("set an SLO for checkout")
1. Name the user journey and who uses it (checkout: a signed-in buyer pays for a cart). [R-sre-1]
2. Pick one or two SLIs measured as close to the user as you can (load balancer or client, not the app's own view): availability (non-5xx share) and latency (the share of requests faster than a threshold that matters to the user, read from the latency histogram). [R-sre-1] [R-obs-2]
3. Read the last 4 weeks of that SLI. Set the SLO at what users need, and no tighter than history shows you can hold; 100% is never a target. [R-sre-2] [R-sre-3]
4. Window: rolling 28 or 30 days (28 keeps the same number of weekends in every window). [R-sre-2]
5. Run `ops.mjs budget --slo <target>` for the budget and alert thresholds. [R-sre-5]
6. Write it down beside the service (`slo.yaml` or the repo's docs): journey, SLI query, target, window, owner, and the error budget policy. [R-sre-9] [R-sre-4]
7. Build the alerts below and a dashboard panel of the budget left. [R-sre-5]

## Error budget policy
Agreed in advance, in writing: while budget remains, ship as usual; when it runs out, the team stops risky releases and works on reliability until it recovers; a single incident that spends a large share (for example 20%) gets a postmortem. The policy is what makes the SLO change behaviour. [R-sre-4]

## Burn-rate alerts
Alert on how fast the budget is being spent, over two windows at once, so an alert fires fast for a big outage, stays quiet for a blip, and stops soon after recovery. For a 30-day window: [R-sre-5] [R-sre-6]

| Severity | Long window | Short window | Burn rate | Budget spent when it fires |
|---|---|---|---|---|
| Page | 1 h | 5 min | 14.4 | 2% |
| Page | 6 h | 30 min | 6 | 5% |
| Ticket | 3 d | 6 h | 1 | 10% |

An alert fires when the error rate over both its windows exceeds burn rate × (1 − SLO). For 99.9%: page above 1.44% errors over the last hour and the last 5 minutes. `ops.mjs budget` prints these for any target and window. A burn rate below 1 would fire while the SLO is on track, so it drops such a page tier and raises the ticket tier to 1, and says so in `note`: with a 28-day window the 3-day ticket's 0.93 becomes 1. [R-sre-6] [R-sre-8]

- Alert on the SLI (the symptom), never on a cause such as CPU or a pod restart. [R-obs-1] [R-obs-4]
- Every alert names its runbook (references/incidents.md) and has a human action; an alert nobody acts on is deleted or made a ticket. [R-incident-3] [R-obs-4]
- Low-traffic services: a few failures can burn the budget at once; use longer windows, synthetic traffic, or a count threshold too. [R-sre-7]

## Writing the rules (Prometheus)
- **Generate rather than hand-write** when the stack is Prometheus: Sloth (multiwindow page and ticket alerts, OpenSLO specs too) or Pyrra (4 burn-rate alerts) turn a short SLO file into the recording and alert rules. Either is fine; pick the one the team will run. [R-sre-12]
- **By hand**, one alert per page tier, using the `budget` numbers. For 99.9% and the 1 h / 5 min tier: [R-sre-5] [R-sre-6] [R-sre-11]
  ```yaml
  groups:
  - name: checkout-slo
    rules:
    - alert: CheckoutErrorBudgetBurnFast
      expr: |
        (sum(rate(http_requests_total{job="checkout",code=~"5.."}[1h])) / sum(rate(http_requests_total{job="checkout"}[1h]))) > (14.4 * 0.001)
        and
        (sum(rate(http_requests_total{job="checkout",code=~"5.."}[5m])) / sum(rate(http_requests_total{job="checkout"}[5m]))) > (14.4 * 0.001)
      for: 2m
      labels:
        severity: page
      annotations:
        summary: Checkout is burning its 30-day error budget 14.4 times too fast
        runbook_url: https://example.invalid/runbooks/checkout-error-budget
  ```
- **Every alert has** a `severity` label (page or ticket), a `runbook_url` annotation, and a `for:` long enough to ride out one scrape blip; one without a runbook is not ready. [R-sre-11] [R-incident-3]
- **Check the file** with `promtool check rules --lint=all --lint-fatal <file>` (`ops.mjs check` runs it on rule files when promtool is installed), and for a new alert add a `promtool test rules` case: input series that should fire it and series that should not. [R-sre-10]

Sources: each practice's tag points to its dated source in [research.md](research.md).
