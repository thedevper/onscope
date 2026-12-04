# Release: deploy, rollback and release strategies

A deploy or rollback to production waits for the owner's yes (SKILL.md, the gate). Everything below is prepared and tested before that yes.

## Before any deploy
- **The rollback path is written down and tested**: the previous artifact (image digest, release tag) and the one command or button that brings it back. Rolling back is the default answer to a bad deploy; fix forward only when rollback is impossible or slower. [R-release-1] [R-incident-2]
- **Database changes are backward compatible** with the version still running: expand (add) in one deploy, move the code, contract (remove) in a later one. A migration that cannot be undone is named as such to the owner. [R-release-3] [R-release-4]
- **Health checks and alerts exist** for what the change touches, and someone watches them during the rollout; the error sweep's before window (observability.md) is ready, to compare each route's status mix once the deploy is out. [R-release-1] [R-obs-10] [R-obs-16]
- Deploy small changes often, at a time someone can watch, never into a freeze or just before the team is away. [R-release-2] [R-release-1]

## Strategies
| Strategy | How | Use when | Rollback |
|---|---|---|---|
| Rolling | Replace instances a few at a time, each passing readiness first | Most stateless services | Roll the previous version forward the same way |
| Blue-green | Run the new version beside the old; switch traffic at the router | You need an instant switch back and can afford two copies | Switch the router back |
| Canary | Send a small share (1-5%) to the new version, compare its SLIs with the old, then widen in steps | User-facing changes where a bad version must reach few users | Send all traffic back to the old version |
| Feature flag | Ship the code dark; turn the behaviour on per user, share or region | Separate deploy from release; kill switches | Turn the flag off |

Rows: rolling [R-release-12], blue-green [R-release-5], canary [R-release-6] [R-release-1], feature flag [R-release-7].

- **Canary gates are numbers**, not a feeling: error rate and latency of the canary against the baseline over the same window, with a stop rule set before the rollout (Argo Rollouts, Flagger, a cloud's traffic split). [R-release-1] [R-release-10] [R-release-11]
- **Feature flags** have an owner and an expiry; remove a flag once it is fully on. The OpenFeature API (a CNCF incubating project since November 2023) keeps the code independent of the flag vendor. [R-release-7] [R-release-8] [R-release-9]

## A host move or cutover
Moving a service to a new host, platform, region or account sets every config value and secret again, and page loads exercise none of the server-to-server calls. List and probe before traffic moves and again right after; compare, keep and report after it: [R-config-1]
- **List each server-side secret** the service reads (names only, from its env config or secret manager), the route or job that uses it, and the service that checks it. [R-config-1]
- **Probe each secret once** on the new host: one harmless call on a route that uses it (a read known to be read-only, as the next line says, a dry run, a test-mode request, the receiving service's own auth check), and read the receiving service's status, not only ours. A 401 there says the secret is not valid; a 403 says the call was refused (a wrong key, or a policy such as an IP allowlist). A probe that would write live data, send a message or charge money is not harmless: it waits for the owner's yes. A probe with a test-mode key checks the code path only, never the live secret: that secret stays "not exercised" until a live probe or real traffic shows it working. [R-obs-17]
- **A smoke test on production calls only probes known to be read-only:** a health route, a GET whose handler you read first and found writing nothing, or a dry run, test-mode request or auth check as the line above names. GET is safe by contract, not proof: a handler may still write, so any other call waits for the owner's yes like any production change. [R-release-17]
- **Compare a secret by version, fingerprint or hash, never by value:** inside one secret manager by version (`gcloud secrets versions list` or `describe`, which leave out the data); across hosts, projects or accounts, where version numbers mean nothing, by hash of the same bytes on both sides (no added newline), compared inside one command that prints only match or differ, since a printed hash of a short secret can be reversed (`[ "$(<read old> | shasum -a 256)" = "$(<read new> | shasum -a 256)" ] && echo match || echo differ`). Never print the value (`versions access` writes it to stdout). A value that reached the transcript is exposed: say so and name its rotation. [R-access-10] [R-access-5] [R-access-2]
- **Run the error sweep's before-and-after comparison** (observability.md) over the old and new hosts for at least a day after the move. [R-release-1] [R-obs-16]
- **Keep the old host** and its rollback path until that comparison is clean. [R-release-1] [R-release-5]
- **Report** each secret probed with its result, and name every secret not exercised, with why. [R-incident-8]

## A one-off script that changes stored data
A backfill, a repair or a migration's data step run once against production waits for the owner's yes (SKILL.md, the gate), and carries these six before that yes:
- **Dry run is the apply path with writes off:** one code path, where `--dry-run` turns only the writes off, and it prints every target id with the change for each (old and new value), never only a count. [R-release-15] [R-ops-method]
- **Apply prints every id it changed** and two totals, changed and already gone, which together must equal the dry run's total; a different sum is stopped and reported, not explained away. [R-ops-method]
- **The target is a required flag** (`--project`, `--database`, `--env`) with no default, and it must equal the target of the credential the script runs with; a mismatch stops the script before it reads or writes any target data (the lookup of the credential's own target is the one read allowed first). [R-ops-method]
- **A way back is written and checked before the run:** a snapshot or export of the rows it will touch, or the inverse statement, tried on a copy; a backup counts only once a restore from it worked (resilience.md). [R-resilience-3] [R-resilience-4]
- **Revoking access revokes live sessions:** a script that removes a sign-in method, a role or an account also ends that user's live sessions and refresh tokens, not only the stored link. [R-release-16] [R-ops-method]
- **"Not found" for the record itself is a state, not an error:** when the store or provider says the target record is already gone, the script logs that id as already gone, counts it in that total and goes on; it never counts it as a failure that leaves the record unprocessed. [R-ops-method]

## A deploy that fails ("deploy ไม่ขึ้น")
1. Read the failing step's log in full, from the first error, not the last line. [R-ci-3]
2. Sort it: **build** (dependencies, a Dockerfile step), **push** (registry auth, permissions), **apply** (IaC plan errors, quota), **start** (crash loop, missing config or secret, wrong port), **health** (readiness failing, a dependency down), **traffic** (DNS, TLS, load balancer target). [R-ci-4]
3. Reproduce the earliest failing step locally or in a preview environment: `docker build`, `docker run` with the same env, `terraform plan`, `kubectl describe` and `kubectl logs --previous`. [R-release-13] [R-config-4]
4. If production is down because of the deploy, roll back first (the owner's yes), then find the cause. [R-incident-2]
5. Fix in the repo, run `ops.mjs check`, redeploy through the pipeline. [R-ci-2]

## CI is red ("CI แดง", "test fails only in CI")
Give a verdict before a fix: **regression**, **flaky** or **infra**. [R-ci-23]
1. Is main red too, on the same job (`gh run list --branch main`)? Then the PR did not cause it. [R-ci-23]
2. Does the failing test or step sit in code the change touched? Then a regression is most likely; fix it in the PR. [R-ci-23]
3. Did a floating input move under it: `runs-on: ubuntu-latest`, an image `:latest`, an unpinned action, a tool fetched without a version? Then infra; pin it. [R-ci-23] [R-ci-11]
4. Only after the above, re-run just the failed jobs (`gh run rerun <id> --failed`) to test for flakiness; a re-run costs CI minutes, so it waits for a yes. Passing on re-run means flaky: name the test and card it; never mark it skipped to go green. [R-ci-23] [R-ci-3]

## A Kubernetes workload misbehaves
Read-only, in this order, each with `kubectl get` or `describe` and the namespace's events: [R-release-14] [R-release-13]
- Pods (crash loops, `OOMKilled`, image pull errors) and their previous logs; [R-release-14] [R-release-13]
- the Deployment, ReplicaSet or StatefulSet rollout status, and the Service's endpoints (a selector that matches nothing); [R-release-14] [R-release-12]
- PVCs stuck pending, nodes not ready or under pressure, Jobs and CronJobs failing; [R-release-14]
- Ingress backends, ConfigMaps and Secrets a Pod mounts (names only, never values); [R-release-14] [R-access-5]
- HPAs at their max, PodDisruptionBudgets that block a drain, NetworkPolicies that cut a path, and admission webhooks that reject or time out. [R-release-14]

Sources: each practice's tag points to its dated source in [research.md](research.md).
