# Delivery: CI/CD, containers, IaC, config, secrets, access

## CI/CD pipelines
- **One pipeline, every change.** Each pull request runs lint, tests and build; main stays releasable. The same build artifact (image digest, package) moves from test to staging to production; never rebuild per environment. [R-ci-2] [R-ci-4]
- **Fast and honest.** Cache dependencies by lockfile hash. Fail on the first real error; never `continue-on-error`, `|| true` or a skipped test to turn a red build green. [R-ci-5] [R-ci-3]
- **Deploy from the pipeline, not a laptop.** A production job runs only from main or a tag, behind the platform's approval (GitHub Environments with required reviewers, GitLab protected environments). That approval is the owner's yes in the gate. [R-ci-6] [R-ci-7]
- **Serialize what shares state.** Jobs that deploy one environment or touch one Terraform state run one at a time (`concurrency:` in GitHub Actions, `resource_group` in GitLab). [R-ci-8] [R-ci-9]
- **GitHub Actions hardening:**
  - set `permissions:` at the workflow top to the least it needs (`contents: read`), and widen per job; [R-ci-10]
  - lock third-party actions with a workflow dependency lockfile where the repo can adopt one; otherwise pin each to a full commit SHA, with the tag in a comment, and let Dependabot or Renovate bump them (a tag can be moved: tj-actions, CVE-2025-30066); [R-ci-11] [R-ci-15]
  - use OIDC (`id-token: write`) to reach the cloud instead of stored keys; [R-ci-14]
  - never put `${{ github.event.* }}` text straight into `run:`; pass it through `env:` and quote it; [R-ci-12]
  - `pull_request_target` never checks out and runs the PR's code with secrets. [R-ci-13]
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

## Environments and config
- The twelve-factor rule: config that differs per environment comes from the environment, never from code branches. [R-config-1]
- Environments differ in size and data, not in shape: the same IaC modules and the same image. [R-config-2] [R-ci-4]
- Validate config at start and fail fast with a message naming the missing key. [R-config-3]
- Preview environments per PR where the platform offers them; they hold no production data. [R-config-4]

## Secrets
- In a secret manager (cloud KMS-backed manager, Vault, the CI platform's secrets, SOPS-encrypted files), never in the repo, an image, a log line or a URL. [R-access-1] [R-container-4] [R-access-5]
- Short-lived over long-lived: OIDC federation, workload identity, dynamic database credentials. [R-access-1] [R-ci-14]
- Rotate on a schedule and at once when one may have leaked; a leaked secret is revoked first, then removed from history. [R-access-1] [R-access-2]
- The repo runs a secret scanner (gitleaks, trufflehog, GitHub push protection) when it has one. [R-access-4] [R-access-3]
- Logs redact tokens, passwords, cookies and `Authorization` headers. [R-access-5]

## Least privilege
- Each pipeline job, service and person gets only the actions on only the resources it needs, scoped per environment; production write access is separate from staging. [R-access-6] [R-access-1]
- Prefer roles assumed for a session over static keys; no wildcard `*` actions or resources without a written reason. [R-access-6]
- Break-glass access exists, is logged, and alerts when used. [R-access-7]
- Review access on a schedule and remove what was not used. [R-access-6]

Sources: each practice's tag points to its dated source in [research.md](research.md).
