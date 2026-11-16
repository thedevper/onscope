# Resilience: backup and restore, DR, capacity, cost

## Backup and restore
- **A backup counts only once a restore from it has worked.** Restore into a scratch environment on a schedule (monthly at least, and after any change to the backup job), check the data (row counts, a known record, the app starts on it), and record the time it took. [R-resilience-3] [R-resilience-4] [R-resilience-1]
- **3-2-1-1-0:** three copies, on two kinds of storage, one off-site (another region or account), one immutable or offline (object lock, a vault the production credentials cannot delete), zero errors in the last restore test. [R-resilience-2] [R-resilience-8]
- Back up what you cannot rebuild: databases (point-in-time recovery where offered), object storage, secrets and keys (escrowed), and the IaC state. Code and images are rebuilt from git and the registry. [R-resilience-5] [R-resilience-1]
- Encrypt backups, and keep the keys somewhere a lost account does not take with it. [R-resilience-7] [R-resilience-1]
- Alert when a backup job fails or has not run on time. [R-resilience-6]
- A restore over live data is production and waits for the owner's yes; restore beside it and switch where you can. [R-resilience-4]

## Disaster recovery
- Agree **RPO** (how much data may be lost) and **RTO** (how long it may be down) per service with the owner; they set the design and its cost. [R-resilience-9] [R-resilience-10]
  | Pattern | Typical RTO | Cost |
  |---|---|---|
  | Backup and restore | hours | lowest |
  | Pilot light (data replicated, compute off) | tens of minutes | low |
  | Warm standby (small copy running) | minutes | medium |
  | Active-active (multi-region) | near zero (real time) | highest |
- Write the DR runbook (references/incidents.md shape) and rehearse it: a game day that restores into another region or account and measures the real RTO and RPO. [R-resilience-11]
- Keep DR in IaC so the second region is the same code with other inputs. [R-resilience-12]

## Capacity
- Forecast from demand, not from servers: requests per second per instance at the latency SLO, from a load test (k6, Locust, Gatling), times the expected peak, plus headroom (N+1 or N+2, or 30-50% for spikes). [R-resilience-13] [R-resilience-14] [R-resilience-15]
- Autoscale on a signal that leads the user pain (request rate, queue depth, concurrency), with a max that caps cost; load-test the scale-up. [R-resilience-16] [R-resilience-14]
- Saturation on the dashboard: the resource that runs out first (connections, memory, disk, quota) and when, at the current growth. [R-obs-1] [R-resilience-17]
- Raising a quota, a plan or the max size costs money: the owner's yes. [R-resilience-17]
- When load passes capacity, reject the excess cheaply rather than slowing every request. [R-resilience-18]

## Cost
- Tag every resource with service, environment and owner, so the bill reads by service. [R-resilience-19]
- Budgets with alerts in the cloud account (at 50, 80, 100% of the month). [R-resilience-20]
- The usual savings: right-size from real usage; switch off preview and dev at night; storage lifecycle rules; commitments (savings plans, reserved) only for the steady base; spot or preemptible for jobs that can restart. [R-resilience-21] [R-resilience-22] [R-resilience-24] [R-resilience-23] [R-resilience-26]
- Each change says its monthly cost before it ships; a new paid service waits for the owner's yes. [R-resilience-25]

Sources: each practice's tag points to its dated source in [research.md](research.md).
