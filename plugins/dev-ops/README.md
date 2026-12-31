# dev-ops

A Claude Code plugin for the work that builds, ships, runs and keeps a service reliable. It works alone; it needs no other plugin.

It never deploys to production, changes live infrastructure or spends money without your yes. That line is written in the skill itself, so it holds wherever the plugin runs.

## What it covers

| Area | What it does |
|---|---|
| CI/CD | Pipelines that test and build every change, deploy from the pipeline behind an approval, hardened GitHub Actions (least `permissions`, SHA-pinned actions, OIDC) |
| Containers | Multi-stage, pinned, non-root images; image scanning |
| IaC | Terraform or OpenTofu with remote locked state, `fmt`/`validate`/`plan` on every PR, `apply` only after your yes |
| Environments, config, secrets | Config from the environment, secrets in a manager or OIDC, never in code or logs |
| Release | Rolling, blue-green, canary and feature flags; a written rollback path; "the deploy fails" triage; a host move or cutover that probes each server-side secret once |
| Observability | Structured logs, golden-signal metrics, OpenTelemetry traces, liveness/readiness/startup checks; an error sweep by route and status that counts 4xx on machine-to-machine routes and compares before and after a deploy |
| SRE | SLIs, SLOs, SLAs, error budget policy, multi-window burn-rate alerts on symptoms |
| Incidents | Incident lead, mitigate first, on-call, runbooks, blameless postmortems |
| Resilience | 3-2-1-1-0 backups with tested restores, DR by RPO/RTO, capacity, cost |
| Access | Least privilege for jobs, services and people |

Writing the app's own code (UI, endpoints, database logic) is for other roles; dev-ops asks them for the health endpoint, metrics and log fields it needs.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install dev-ops@onscope
```

The validators it runs are your own installs, used when present: actionlint, zizmor, the gh actions-lock extension, hadolint, shellcheck, docker, terraform or tofu, helm, kubeconform, promtool, cfn-lint.

## Use

Say to Claude:
- "Set up CI for this repo" / "ตั้ง CI ให้หน่อย"
- "The deploy fails at the health check" / "deploy ไม่ขึ้น"
- "Set an SLO for checkout"
- "The site was down last night, write the postmortem" / "เว็บล่มเมื่อคืน เขียน postmortem"
- "Is our backup restorable?"

## Scripts

`scripts/ops.mjs` (Node's standard library only; prints JSON):
- `check [--changed [--base BRANCH]] [--trusted]`: finds workflows, Dockerfiles, compose files, Terraform, shell scripts, Helm charts, Kubernetes manifests, Prometheus rule files and CloudFormation templates (the last three by what the YAML holds), and runs each validator that is installed: `actionlint`, `zizmor --offline --min-severity=medium` (low findings are advice, not a failure), `gh actions-lock --verify-local` when `.github/workflows/actions.lock` exists (coverage only, offline; run `--verify` in CI), `promtool check rules --lint=all --lint-fatal`, `kubeconform -strict -ignore-missing-schemas` (fetches the public schemas, sends nothing to a cluster), `cfn-lint`, `hadolint`, `shellcheck --severity=warning`, `docker compose config`, `docker build` (no tag, no push; the context is the Dockerfile's folder or one above it up to the root, nearest first, a failure lists those tried, and a pass says which failed first; with `--changed` a build is selected by a change in the Dockerfile's folder or in what its `COPY` lines take from a folder above), `terraform`/`tofu` `fmt -check`, `init -backend=false` and `validate`, `helm lint`. A missing tool is skipped and named; so is a format it has no local validator for (GitLab CI, Pulumi, CDK, Kustomize), with what would check it. `--changed` checks only the files the branch changed. `docker build` and terraform `init`/`validate` run code the repo names (RUN steps, provider binaries), so they run only with `--trusted`: use it on your own repo, never on a PR or repo from someone you do not trust. A PrometheusRule resource (rules under `spec:`) is checked as a Kubernetes manifest, not by promtool, and a manifest written as JSON is not found. YAML beside a `kustomization.yaml` (patches, partial resources) is left to `kubectl kustomize | kubeconform`, a `.template` file is checked only when it is CloudFormation, and a rule file with LogQL (Loki) is not sent to promtool. Symlinks are not followed; a linked file known by its name, and scripts whose `#!` names a shell shellcheck cannot read (zsh, fish), are skipped and named. `cfn-lint` runs only with `--trusted` too: it loads Python rules that a repo's `.cfnlintrc` names. Each tool gets 5 minutes (a build 15, terraform init 10); `OPS_TIMEOUT_SECONDS` lowers that cap. Exit 1 when a check that ran failed.
- `budget --slo 99.9 [--days 30]`: the error budget and the burn-rate alert thresholds; a page tier whose burn rate would be below 1 is dropped and the ticket tier raised to 1, each named.

## With onscope

dev-ops works alone. With onscope installed too, an onscope master can start a worker with `--role dev-ops`: [onscope-role.json](onscope-role.json) gives that worker the rules in [onscope-role.md](onscope-role.md), `ops.mjs check --changed --trusted` as a blocking done-check (the worker checks its own branch), and seven review questions (rollback, health check and alert, SLO, secrets, least privilege, the production gate, one-off data scripts). Without onscope the two files are never read.

## Files

- `skills/dev-ops/SKILL.md`: the flow and the production gate; `references/` holds the depth, loaded per task.
- `scripts/ops.mjs`: the mechanical steps.
- `onscope-role.json`, `onscope-role.md`: read only by onscope.
- [CREDITS.md](CREDITS.md): sources.

## License

MIT. Ideas from the Google SRE books (CC BY-NC-ND 4.0) are used in our own words, with credit; no text is copied.
