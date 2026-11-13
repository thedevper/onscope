# onscope 0.3.37 release notes

**A security hotfix after 0.3.36, from the pre-public security pass (#222): gh, curl and wget sends are now
secret-scanned and gated like a push (#225), a credential hit in bypassPermissions is a deny instead of an unseen
warning (#223), and every worker the master starts runs inside Claude Code's sandbox as a trial, with an off switch
and a denial log (#224).**
The worker start settings changed (#224); the rules wording did not. Running workers keep their old settings until
their next start.

PRs in this release: #222, #223, #224, #225, #227.

## What you will notice
- **Sends through gh, curl and wget are scanned and asked (#225).** A new PreToolUse Bash hook,
  `scripts/egress-scan.mjs`, scans the local files a send names with the secret scan's own reader. `gh repo create
  --push` counts as a push (history scanned, push switch applies). A send to a target that is not the owner's own
  repo asks. Covered: `gh gist`, `gh api` writes and file inputs, `gh issue|pr` body files, `gh release`, curl data,
  form, upload and header-file flags, and wget post/body flags, also through `sh -c`, `eval`, wrappers, xargs and
  `find -exec`. The pane marks these sends as a danger class. The hook budget is now 11 hooks / 3 blocking.
- **Bypass no longer lets a credential through (#223).** In bypassPermissions a credential hit on `git commit` or
  `git push` is a deny with a reason Claude reads, and the reason says the worker must not change the safety
  switches itself. The other bypass warnings stay silent, as before. Restored by #227 after the #224 squash
  reverted it.
- **Workers run sandboxed (#224).** `worker.mjs` starts workers with `sandbox.enabled`, no unsandboxed commands, a
  network allowlist (github.com, api.github.com, registry.npmjs.org), `gh` and `claude` excluded, and writes only to
  the worktree, temp folders, the npm cache's `_cacache` and `_logs`, and the onscope domains folder. The `sandbox`
  safety line at `off` (repo, project or global) starts workers unsandboxed again at their next start. Bash calls
  that meet a denial are logged to `<config>/onscope/sandbox-denials.jsonl`.
- **Known costs of the sandbox (#224):** 9 process tests fail inside it (`/bin/ps` cannot run there), so the
  done-check runs in the master, unsandboxed; a pre-push hook that runs `npm test` stops a worker's code push, so the
  master pushes that branch; workers push without `-u`; `npx` of a new package fails in a worker.

## Why
- **#222:** one security pass before onscope goes public, checked with real probes. It found F1 to F6; this release
  fixes F1 and F2 and narrows F3 with the sandbox (F6).
- **#225 (F1, high):** `gh repo create --push`, `gh gist`, `gh api` writes, body files and `curl --data @file` skipped
  the secret scan and the push switch in every mode.
- **#223 (F2, medium):** in bypass a credential hit was only a `systemMessage`, which no one watching a background
  worker sees.
- **#224 (F3, F6):** a worker could write the queue and safety marks itself; the sandbox denies those writes from
  Bash. `gh` and `claude` stay unconfined, so F3 is narrowed, not closed.

## Checks
- `npm test` (node and mod suites) passes on the release commit; see the PR for counts. GitHub CI is off for this
  repo until 2026-12-01, so a local `npm test` stands in for it.
- Full golden suite, run by the master on main 5248310: 48/48, no evidence of change against 0.3.36. #227 touches
  only bypass mode, which the eval's dontAsk runs do not exercise.
