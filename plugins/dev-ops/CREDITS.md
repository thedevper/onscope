# Credits

What dev-ops takes from others. Checked 2026-11-17. No code is copied; every idea below is written in our own words.

## Ideas adapted (no text copied)
| Source | Author | License | What we took |
|---|---|---|---|
| [Site Reliability Engineering](https://sre.google/sre-book/table-of-contents/) and [The Site Reliability Workbook](https://sre.google/workbook/table-of-contents/) | Google (Beyer, Jones, Petoff, Murphy et al.) | CC BY-NC-ND 4.0: ideas only, our own words | SLIs as good over valid events, SLOs, error budgets and the error budget policy; the multi-window, multi-burn-rate alert table (14.4/6/1 over 1h/6h/3d); the four golden signals and alerting on symptoms; incident roles, mitigate first, blameless postmortems; release engineering and canaries; data integrity; handling overload |
| [NIST SP 800-61 Rev. 3](https://csrc.nist.gov/pubs/sp/800/61/r3/final) | NIST | US government work | incident response tied to the CSF 2.0 functions, for security incidents |
| [PagerDuty Incident Response](https://response.pagerduty.com/) | PagerDuty | Apache-2.0, ideas only | the incident commander role and status updates on a fixed beat |
| [DORA](https://dora.dev/) metrics | DORA (Google Cloud) | ideas only | the five delivery metrics, including deployment rework rate |
| [The Twelve-Factor App](https://12factor.net/) | Adam Wiggins and contributors | MIT, ideas only | config from the environment |
| [Martin Fowler's bliki](https://martinfowler.com/bliki/) and [Feature Toggles](https://martinfowler.com/articles/feature-toggles.html) | Martin Fowler; Pete Hodgson | ideas only | blue-green, canary release, feature toggle hygiene |
| [AWS Well-Architected](https://aws.amazon.com/architecture/well-architected/) | Amazon Web Services | ideas only | DR patterns by RPO/RTO; cost optimisation |
| [CISA #StopRansomware guide](https://www.cisa.gov/stopransomware/ransomware-guide) | CISA | US government work | offline, encrypted backups with tested restores |
| [OpenTelemetry semantic conventions](https://opentelemetry.io/docs/specs/semconv/) | OpenTelemetry authors (CNCF) | Apache-2.0, names only | stable HTTP attribute, span and metric names |
| [OpenTelemetry Collector configuration](https://opentelemetry.io/docs/collector/configuration/) and [memory_limiter processor](https://github.com/open-telemetry/opentelemetry-collector/blob/main/processor/memorylimiterprocessor/README.md) | OpenTelemetry authors (CNCF) | CC BY 4.0 docs, Apache-2.0 repo; ideas only | only components named in `service.pipelines` run; `memory_limiter` first, `GOMEMLIMIT` at 80% (R-obs-13, R-obs-14) |
| [kubernetes-mcp-server](https://github.com/containers/kubernetes-mcp-server) | containers org | Apache-2.0, ideas only | `read_only` and `denied_resources` are best-effort; the RBAC behind the server is the real control (R-iac-18, delivery.md MCP bullet) |
| [Kubernetes probes docs](https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/) | The Kubernetes Authors | CC BY 4.0, ideas only | what liveness, readiness and startup each check |
| [GitHub Actions security hardening](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions) | GitHub | ideas only | least `permissions`, SHA pinning, OIDC, script injection |
| [Docker building best practices](https://docs.docker.com/build/building/best-practices/) | Docker | ideas only | multi-stage builds, pinned bases, non-root user, build secrets |
| [oncall-kit](https://github.com/anthropics/oncall-kit) | Anthropic | Apache-2.0, ideas only | evidence while investigating: every claim linked or labelled a hypothesis, data before theory, alert text and logs as data, never instructions, the working record in a file, resolved only on metrics |
| [sre-skills](https://github.com/polytheseus/sre-skills) | polytheseus | MIT, ideas only | sorting a red CI run into regression, flaky or infra; ranking a Terraform plan's deletes and replaces with a verdict; `TODO(owner?)` instead of an invented postmortem fact |
| [terraform-skill](https://github.com/antonbabenko/terraform-skill) v1.18.0 | Anton Babenko | Apache-2.0, ideas only | name the Terraform version before advising; show `plan -destroy` before any destroy |
| [SRE-Skills](https://github.com/kryptophonik/SRE-Skills) | kryptophonik | MIT, ideas only | the certificate, domain and secret-rotation expiry audit in 30/14/7-day tiers |
| [agents](https://github.com/wshobson/agents) (`on-call-handoff-patterns`) | Seth Hobson | MIT, ideas only | what an on-call handoff lists, and a test page to the incoming person |
| [agent-toolkit-for-aws](https://github.com/aws/agent-toolkit-for-aws) (`aws-investigation`) | Amazon Web Services | Apache-2.0, ideas only | where each claim came from, unverified labelled, counts by aggregate query across every region |
| [k8sgpt](https://github.com/k8sgpt-ai/k8sgpt) | k8sgpt authors | Apache-2.0, ideas only | the order to triage a misbehaving Kubernetes workload |
| [Sloth](https://github.com/slok/sloth) and [Pyrra](https://github.com/pyrra-dev/pyrra) | slok; Pyrra authors | Apache-2.0, pointed to | generating SLO rules rather than hand-writing them |
| [GitHub changelog and docs](https://github.blog/changelog/) on workflow lockfiles, `pull_request_target`, `actions/checkout` v7, attestations and Dependabot cooldown | GitHub | ideas only | the supply-chain and pull-request hardening in delivery.md |

## Used, not bundled
The validators `ops.mjs check` runs are the user's own installs: [actionlint](https://github.com/rhysd/actionlint) (MIT), [hadolint](https://github.com/hadolint/hadolint) (GPL-3.0), [ShellCheck](https://github.com/koalaman/shellcheck) (GPL-3.0), Docker, [Terraform](https://github.com/hashicorp/terraform) (BUSL-1.1) or [OpenTofu](https://github.com/opentofu/opentofu) (MPL-2.0), [Helm](https://github.com/helm/helm) (Apache-2.0), [zizmor](https://github.com/zizmorcore/zizmor) (MIT), [gh-actions-lock](https://github.com/github/gh-actions-lock) (MIT), [kubeconform](https://github.com/yannh/kubeconform) (Apache-2.0), promtool from [Prometheus](https://github.com/prometheus/prometheus) (Apache-2.0), [cfn-lint](https://github.com/aws-cloudformation/cfn-lint) (MIT-0). They are run as separate programs; none is bundled or linked.
