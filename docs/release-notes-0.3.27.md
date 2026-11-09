# onscope 0.3.27 release notes

**A small release after 0.3.26.** A worker's pass now names the commit it ran on, and the master checks that
commit is the PR head before any go (#177). The secret scan and redact read one shared list of vendor token
shapes, which fixes a miss next to `_` and makes the scan ask on a few more token shapes (#179). Property tests
cover the shell reader, the secret scan, redact and the branch rule (#179). A new script compares two golden
runs case by case, and the golden cases are split into tiers (#178).
**The worker brief and the master skill changed (#177)**, so masters run `--rebrief all` after updating, and
running workers then report checks with the commit they ran on. The rules wording and the review lens did not change.

PRs in this release: #177, #178, #179.

## What you will notice
- **A pass names its commit (#177).** The brief asks a worker to tick a done item and report each check with
  the short SHA it ran on and how: `npm test on <sha>: N pass` (local) or `CI run <id> on <sha>: <result>`.
  Before any go (a go line, a merge, a release), the master compares that SHA with the PR head. No SHA, another
  SHA, or a failed or unfinished CI run on the head is not green: the worker is sent back to run the checks on
  the head. `docs/formats.md` shows the done line with its commit. Words and one master check only; no new gate
  in code.
- **One list of token shapes (#179).** Redact exports `VENDOR_SHAPES`, the union of its own vendor list and the
  secret scan's, and the scan imports it, so a staged diff and a written note are read by the same shapes. The
  scan's old shapes used word edges, which fail next to `_`, so a token written as `KEY_AKIA…` went through; the
  shared shapes catch a token whatever edge stands around it. The scan now also asks on a few shapes only redact
  knew, for example Stripe `pk_live_`/`pk_test_` publishable keys, Hugging Face `hf_` tokens and Bearer tokens of
  16 to 19 characters; redact now also drops SendGrid, PyPI, Google OAuth access tokens and Slack webhook URLs.
  Expect the scan to ask a little more often on diffs that hold such strings.

## Evals
- **Paired comparison of two golden runs (#178).** `node scripts/golden-report.mjs <old.json> <new.json>` reads
  two `claude plugin eval --json` results and prints each case's pass rate and difference, the mean paired
  difference with a 95% cluster bootstrap CI by case (fixed seed, so the same files print the same report), the
  minimum detectable effect at 80% power, and a verdict (no evidence, improved or regressed). It names gate cases
  that dropped from a full pass and graders whose pass rate changed. `--free` scores on judge-free graders only,
  for a per-PR smoke run. It only reports and exits 0 whatever the verdict.
- **Golden tiers (#178).** `evals/TIERS-golden.json` puts each golden case in a tier: **gate** (should pass every
  run; a drop is named even when the verdict is no evidence) or **capability** (not yet passed reliably). One case
  is capability today. `evals/PLAN-golden.md` describes the method, pins the agent and judge models for every run,
  and sets a per-PR smoke at one run and a release at three.

## Tests
- **Property tests (#179).** `fast-check` is a pinned dev-only dependency; the plugin imports no package at run
  time, and `tests/manifest.test.mjs` allows it as the only devDependency. `tests/property-guards.test.mjs` checks,
  seeded with the shapes of earlier misses: quotes, blanks, line continuations, flag order and joined lines keep a
  command's words and the scan's verdict; a command named only inside quoted prose is not that command; a token
  is caught by both the scan and redact whatever stands around it; what redact keeps holds no credential and
  cleaning twice is stable; a `<type>/<kebab>` branch passes the branch rule and malformed names fail it. A fresh
  clone needs `npm ci` before `npm test`; CI runs it.

## Why
- **#177:** a pass report once covered an older push while the last CI run on the PR head had failed, and the PR
  merged red.
- **#179:** the token property found a real miss: the scan let a token next to `_` through, and its vendor list
  had drifted from redact's.
- **#178:** a golden run gave pass counts only, so a one-run dip read like a slip and a real drop could hide in
  noise.

## Checks
- `npm test`: node and mod suites pass on the release commit (see the PR for counts).
- #179: the miss was shown by a probe (0 findings with `_` next to the token, 1 with a blank); a mutation probe
  of each property fails it; 30000 runs per property found nothing more.
- #178: tests on invented results cover every verdict path; a mutation probe killed 14 of 14 mutants; on the
  real 0.3.25 and 0.3.26 candidate results it reproduces the measured comparison (D -0.021, MDE 0.061, no
  evidence).
- Full golden suite on main 1f65f7a (the code of this release), run by the master, 3 runs per case: 45/48 for
  US$10.84. The misses are guard-inputs 1/3 (capability tier) and review-overdue 2/3: in one run the agent fixed
  the bug correctly but never invoked the review skill. Nothing in this release touches the review skill, the
  rules or the hooks, and the review skill fires in about 83% of real worker runs (123 of 148), so the miss is
  read as variance. second-ms is back to 3/3. `golden-report.mjs` against the 0.3.26 candidate run finds no
  evidence of a change: mean paired difference -0.021, 95% CI [-0.083, +0.042], while the smallest difference it
  could detect with 80% power is 0.109. It names review-overdue as the gate case that dropped from a full pass.
