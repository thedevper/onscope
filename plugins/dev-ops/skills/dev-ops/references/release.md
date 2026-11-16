# Release: deploy, rollback and release strategies

A deploy or rollback to production waits for the owner's yes (SKILL.md, the gate). Everything below is prepared and tested before that yes.

## Before any deploy
- **The rollback path is written down and tested**: the previous artifact (image digest, release tag) and the one command or button that brings it back. Rolling back is the default answer to a bad deploy; fix forward only when rollback is impossible or slower. [R-release-1] [R-incident-2]
- **Database changes are backward compatible** with the version still running: expand (add) in one deploy, move the code, contract (remove) in a later one. A migration that cannot be undone is named as such to the owner. [R-release-3] [R-release-4]
- **Health checks and alerts exist** for what the change touches, and someone watches them during the rollout. [R-release-1] [R-obs-10]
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

## A deploy that fails ("deploy ไม่ขึ้น")
1. Read the failing step's log in full, from the first error, not the last line. [R-ci-3]
2. Sort it: **build** (dependencies, a Dockerfile step), **push** (registry auth, permissions), **apply** (IaC plan errors, quota), **start** (crash loop, missing config or secret, wrong port), **health** (readiness failing, a dependency down), **traffic** (DNS, TLS, load balancer target). [R-ci-4]
3. Reproduce the earliest failing step locally or in a preview environment: `docker build`, `docker run` with the same env, `terraform plan`, `kubectl describe` and `kubectl logs --previous`. [R-release-13] [R-config-4]
4. If production is down because of the deploy, roll back first (the owner's yes), then find the cause. [R-incident-2]
5. Fix in the repo, run `ops.mjs check`, redeploy through the pipeline. [R-ci-2]

Sources: each practice's tag points to its dated source in [research.md](research.md).
