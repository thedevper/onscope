# Delivery: CI/CD, containers, IaC, config, secrets, access

## CI/CD pipelines
- **One pipeline, every change.** Each pull request runs lint, tests and build; main stays releasable. The same build artifact (image digest, package) moves from test to staging to production; never rebuild per environment. [R-ci-2] [R-ci-4]
- **Fast and honest.** Cache dependencies by lockfile hash. Fail on the first real error; never `continue-on-error`, `|| true` or a skipped test to turn a red build green. [R-ci-5] [R-ci-3]
- **Deploy from the pipeline, not a laptop.** A production job runs only from main or a tag, behind the platform's approval (GitHub Environments with required reviewers, GitLab protected environments). That approval is the owner's yes in the gate. [R-ci-6] [R-ci-7]
- **Serialize what shares state.** Jobs that deploy one environment or touch one Terraform state run one at a time (`concurrency:` in GitHub Actions, `resource_group` in GitLab). [R-ci-8] [R-ci-9]
- **GitHub Actions hardening:**
  - set `permissions:` at the workflow top to the least it needs (`contents: read`), and widen per job; [R-ci-10]
  - lock third-party actions with a workflow dependency lockfile, `.github/workflows/actions.lock`, made with `gh actions-lock` and checked in CI with `gh actions-lock --verify` (never `--accept-moved` in automation). Dependabot updates the lock in the same PR, and an org can require it. The lock does not cover reusable workflows called from another repo or container images, and says nothing about whether the action is safe; [R-ci-11] [R-ci-16] [R-ci-17]
  - without a lockfile, pin each action to a full commit SHA, with the tag in a comment, and let Dependabot or Renovate bump them (a tag can be moved: tj-actions, CVE-2025-30066); [R-ci-11] [R-ci-15]
  - use OIDC (`id-token: write`) to reach the cloud instead of stored keys; [R-ci-14]
  - never put `${{ github.event.* }}` text straight into `run:`; pass it through `env:` and quote it; [R-ci-12]
  - prefer `pull_request` to `pull_request_target`. Where the target trigger is kept, never run the PR's code in it: read it as data at most. `actions/checkout` v7 refuses fork code there unless `allow-unsafe-pr-checkout` is set; treat that input, and any `run:` step that fetches the PR with `git` or `gh`, as a finding. From 2026-12-02 public repos on GitHub.com need an Actions event policy allowing the trigger, or the workflow stops running; [R-ci-13] [R-ci-18] [R-ci-19]
  - audit workflows with zizmor when it is installed (`zizmor --offline .`); actionlint checks syntax and types, not security. [R-ci-20]
- **Supply chain:** sign what you release, not test builds, with artifact attestations (`actions/attest`, checked with `gh attestation verify`): SLSA Build L2 on its own, L3 from a shared reusable build workflow. An attestation says where an artifact came from, not that it is safe. A Dependabot `cooldown` (the default is 3 days for version updates; security updates do not wait) keeps a just-published, possibly hijacked release out for a while. [R-ci-21] [R-ci-22]
- Measure delivery with the DORA metrics: deployment frequency, change lead time, change fail rate, failed deployment recovery time, and deployment rework rate (unplanned deploys caused by a production incident). [R-ci-1]

## Containers
- Multi-stage build: build tools in the first stage, only the runtime and the app in the last. [R-container-1]
- A small, maintained base image, pinned by version and digest (`node:26.13-slim@sha256:…`, a current LTS line), bumped by a bot. [R-container-2] [R-container-10]
- Run as a non-root `USER`; read-only root filesystem where the app allows; no secrets in layers, `ARG` or `ENV` (use BuildKit `--mount=type=secret`). [R-container-3] [R-container-5] [R-container-4]
- `.dockerignore` keeps `.git`, `.env`, `node_modules` and build output out of the context. [R-container-3]
- One process per container, logs to stdout and stderr, handle SIGTERM and finish in-flight work within the grace period. [R-container-3] [R-container-6] [R-container-7] [R-container-8]
- Scan the image (Trivy, Grype, Docker Scout) in CI; a new critical CVE with a fix fails the build. [R-container-9]

## Infrastructure as code
- Every resource lives in code; a console change is drift. A scheduled `plan -detailed-exitcode` (exit 2 = changes pending, here drift) finds it. [R-iac-2] [R-iac-1]
- Remote state with locking and encryption (S3 with `use_lockfile`, since DynamoDB locking is deprecated; GCS; HCP Terraform; OpenTofu's own state encryption); never commit `*.tfstate`. [R-iac-3] [R-iac-4] [R-iac-5]
- CI on a PR: `fmt -check`, `init -backend=false`, `validate`, then `plan` posted on the PR. `apply` runs only the reviewed plan file, after the owner's yes; the plan file holds secrets, so keep it out of public artifacts. [R-iac-7] [R-iac-6] [R-iac-8] [R-iac-1]
- Pin provider and module versions; commit `.terraform.lock.hcl`. [R-iac-9]
- Small states per environment and per area (network, data, app) so one `apply` cannot reach everything; `prevent_destroy` on data stores (it does not help once the resource block is deleted). [R-iac-11] [R-iac-10]
- Policy checks where the repo has them (tflint, Checkov, OPA/Conftest). [R-iac-12]
- **Secrets in state:** `sensitive = true` only hides a value in output; it is still in state. On Terraform 1.10+ read secrets through `ephemeral` resources, and on 1.11+ pass them to write-only `*_wo` arguments, which never reach state or plan files. [R-iac-4]
- **Version first.** Read `terraform version` (or `tofu version`) and the provider versions before suggesting a version-gated feature, and say the floor: S3 `use_lockfile` and `ephemeral` need 1.10, `*_wo` 1.11, `moved` 1.1. [R-iac-16] [R-iac-3] [R-iac-14]
- **Reading a plan ("ช่วยดู plan นี้").** The owner runs `terraform plan -out=tfplan` with their credentials, then `terraform show -json tfplan > plan.json`; you read the JSON, never the state. [R-iac-1] [R-iac-13]
  - list what is lost: `jq -r '.resource_changes[] | select(.change.actions | index("delete")) | "\(.change.actions | join("/")) \(.address) \(.action_reason // "")"' plan.json`; a replace shows as `delete/create` or `create/delete`, and `.change.replace_paths` names the attribute that forced it; [R-iac-13]
  - rank each finding. **High:** a database, volume, bucket or other stateful resource destroyed or replaced; IAM widened (`*`, `iam:PassRole`, a new trust principal); `0.0.0.0/0` or `::/0` opened; encryption, logging or backups turned off; a provider major bump that also changes resources. **Medium:** a stateless replace that will cause a short outage, or a changed default. **Low:** tags, descriptions. [R-iac-15]
  - a rename that plans as destroy plus create is fixed with a `moved {}` block, not accepted; [R-iac-14]
  - end with a verdict: go, go after the named fixes, or stop. A High finding on production is the owner's call in the gate. [R-iac-15]
- **Destroy:** never `terraform destroy` before `terraform plan -destroy` has been shown, listing every resource it would remove, including the dependents; never `-auto-approve` on a destroy. [R-iac-16]
- **Kubernetes manifests** that are not a Helm chart are checked with `kubeconform -strict -ignore-missing-schemas -summary` (CRDs need their schemas; a PrometheusRule is checked only as a manifest, so run `promtool check rules` on its `spec` yourself); it does not run admission or server-side checks, which need `kubectl apply --dry-run=server` against a cluster and so the owner's credentials. [R-iac-17]
- **A connected cloud, Kubernetes or Terraform MCP** starts read-only (kubernetes-mcp-server `read_only = true`, Terraform's operations left off), and the identity behind it is read-only too: the RBAC or IAM role is the real control, the flag a best-effort guard. [R-iac-18] [R-access-6]

## Environments and config
- The twelve-factor rule: config that differs per environment comes from the environment, never from code branches. [R-config-1]
- Environments differ in size and data, not in shape: the same IaC modules and the same image. [R-config-2] [R-ci-4]
- Validate config at start and fail fast with a message naming the missing key. [R-config-3]
- Preview environments per PR where the platform offers them; they hold no production data. [R-config-4]

## Secrets
- In a secret manager (cloud KMS-backed manager, Vault, the CI platform's secrets, SOPS-encrypted files), never in the repo, an image, a log line or a URL. [R-access-1] [R-container-4] [R-access-5]
- Short-lived over long-lived: OIDC federation, workload identity, dynamic database credentials. [R-access-1] [R-ci-14]
- A key for one local command never becomes a file, not even a temporary one under `tmp/`: a removed file lands in the Trash as plain text. Pass its content in an environment variable or on stdin, read from the secret manager straight into the variable in the same command (`TOKEN="$(<secret manager read command>)" && export TOKEN`, never `export TOKEN="$(…)"`, whose exit hides a failed read; the read is, for example, `gcloud secrets versions access latest --secret=<name>`, which writes to stdout), so no step writes it to disk on the way (the Google Terraform provider reads the key's JSON from `GOOGLE_CREDENTIALS`, a short-lived token from `GOOGLE_OAUTH_ACCESS_TOKEN`, for example `GOOGLE_OAUTH_ACCESS_TOKEN=$(gcloud auth print-access-token --impersonate-service-account=<sa>) terraform plan`). When a tool takes only a path, use a short-lived token or impersonation (`GOOGLE_IMPERSONATE_SERVICE_ACCOUNT`, `gcloud --impersonate-service-account`, workload identity) instead of a key. If a key file was written any other way than the fallback below, tell the owner at once: deleting it for good is the owner's call. [R-access-8] [R-access-9] [R-access-10] [R-access-1]
- A tool that takes a key only as a file and has none of those (some non-Google tools) first gets a path that is no file on disk: `--key-file <(<secret manager read command>)` (bash or zsh). Only when it rejects that (it seeks or reads the file twice) does it get the fallback, all in one command whose removal runs however the tool exits: `( d=$(mktemp -d) && trap 'rm -rf "$d"' EXIT && trap 'exit 1' INT TERM HUP && umask 077 && <secret manager read command> > "$d/key" && <tool> --key-file "$d/key" )`, a private temp folder (mode 700) holding the key with mode 600, removed outright when the subshell ends, also on Ctrl-C or a kill (the second `trap` turns INT, TERM and HUP into an exit, which runs the EXIT one) (`rm`, never the Trash, where it would stay as plain text); then tell the owner a key touched the disk. Where a permission rule refuses that `rm`, do not run the fallback: ask the owner first. [R-access-10] [R-access-1]
- Rotate on a schedule and at once when one may have leaked; a leaked secret is revoked first, then removed from history. [R-access-1] [R-access-2]
- The repo runs a secret scanner (gitleaks, trufflehog, GitHub push protection) when it has one. [R-access-4] [R-access-3]
- Logs redact tokens, passwords, cookies and `Authorization` headers. [R-access-5]

## Least privilege
- Each pipeline job, service and person gets only the actions on only the resources it needs, scoped per environment; production write access is separate from staging. [R-access-6] [R-access-1]
- Prefer roles assumed for a session over static keys; no wildcard `*` actions or resources without a written reason. [R-access-6]
- Break-glass access exists, is logged, and alerts when used. [R-access-7]
- Review access on a schedule and remove what was not used. [R-access-6]

Sources: each practice's tag points to its dated source in [research.md](research.md).
