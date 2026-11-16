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
| [Kubernetes probes docs](https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/) | The Kubernetes Authors | CC BY 4.0, ideas only | what liveness, readiness and startup each check |
| [GitHub Actions security hardening](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions) | GitHub | ideas only | least `permissions`, SHA pinning, OIDC, script injection |
| [Docker building best practices](https://docs.docker.com/build/building/best-practices/) | Docker | ideas only | multi-stage builds, pinned bases, non-root user, build secrets |

## Used, not bundled
The validators `ops.mjs check` runs are the user's own installs: [actionlint](https://github.com/rhysd/actionlint) (MIT), [hadolint](https://github.com/hadolint/hadolint) (GPL-3.0), [ShellCheck](https://github.com/koalaman/shellcheck) (GPL-3.0), Docker, [Terraform](https://github.com/hashicorp/terraform) (BUSL-1.1) or [OpenTofu](https://github.com/opentofu/opentofu) (MPL-2.0), [Helm](https://github.com/helm/helm) (Apache-2.0). They are run as separate programs; none is bundled or linked.
