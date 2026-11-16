# onscope 0.4.0 release notes

**onscope becomes a core workflow plus standalone role plugins.** qa-web, dev-web, dev-backend and dev-ops live in
the onscope marketplace. Each one works alone, and each one connects to onscope's workers through four versioned
points: brief, done-check, review and recommend.

The worker brief (`skills/master/brief.md`) changed: after updating, run `worker.mjs --rebrief all` so running
workers get it. The rules page changed in rule 6 (a question is worded so "yes" takes the recommendation; look
facts up, ask decisions) and in the wording of rules 2 and 7. The hook list and the guard files did not change.

PRs in this release: #257, #259, #260, #261, #262, #263, #264, #265, #266, #267, #268, #269, #270.

## What you will notice

### Role plugins and their connection points
- **Four connection points (#257, #269).** A role plugin declares them in `onscope-role.json`, each with its own
  version. `worker.mjs --role <role>` starts a worker with that role:
  - **brief:** the role's skills and rules are added to the worker brief.
  - **doneCheck:** the role's own check runs at the end, either report-only or blocking.
  - **review:** the role's review questions, which the review lens asks as lens 11.
  - **recommend:** the role's own recommend catalog.

  A point at a newer version, or one this onscope does not know, is skipped with a note, so a role and onscope can
  be updated apart. `--rebrief` reads the role again. The role file sits inert in the plugin, so each plugin still
  works without onscope.
- **The tester role now lives in qa-web (#257).** The master skill's Tester role becomes Role workers. qa-web is
  the first role: the tester rules, a whole-site run on the PR head as a report-only done-check that comments on
  the PR when it fails, and four review questions.
- **dev-web 0.1.0 (#262, #264)** builds the browser side of a web app from qa-web's acceptance criteria. It works
  test first, one vertical slice at a time, and fixes qa-web's bug reports. It ends on the repo's own lint,
  typecheck, build and tests (`build.mjs check`, a blocking done-check). Its technical SEO comes from dated
  2026-11 sources, and a separate reference covers AI search crawlers, robots.txt, llms.txt and IndexNow. Both
  expire 2027-05-17.
- **dev-backend 0.1.0 (#265)** builds the server side in any language. It covers:
  - the API contract first (OpenAPI, GraphQL or gRPC), validation and per-row authorization
  - safe, reversible migrations, jobs and caching

  `backend.mjs check` runs the repo's own checks for package.json, go.mod, pyproject, composer and Cargo. It also
  requires every changed migration to have a down step or a forward-only comment.
- **dev-ops 0.1.0 (#263)** builds, ships, runs and keeps a service reliable. It covers:
  - CI/CD, containers and IaC
  - deploy and rollback
  - observability, and SLOs with error budgets and burn-rate alerts
  - incidents, backup and DR

  `ops.mjs check` runs the validators that are installed and names each one it skips. `ops.mjs budget` prints an
  error budget and its burn-rate tiers. The skill never touches production or spends money without your yes.
- **The recommend catalog is split per role (#269).** Ten role-specific entries move from onscope's catalog into
  the role that uses them:
  - Go and backend entries go to dev-backend.
  - Terminal ops goes to dev-ops.
  - Web UI, React/Next.js and Vercel go to dev-web.

  onscope offers them only while that role plugin is installed and enabled. A web or Go repo without the role no
  longer gets those names, in recommend or in a worker brief's fitting skills. Answers already recorded under these
  names still count. A role catalog that cannot be read is skipped with a note and never stops anything.
- **qa-web 0.3.0 (#270)**, from fixes found in its first full real run:
  - signed-in checks, through the repo's auth project or a named setup file
  - per-page masks and a fixed browser clock
  - bug tests kept in `qa/bugs/` and run apart from the main run
  - a browser pre-flight and provisional baselines (`--rebaseline`)
  - the report says what answered: a preview, a running server, the dev server or a production build

  `test:` and `start:` run with a shell, so qa-web is not for untrusted PRs.

### onscope itself
- **Review items apart from gates (#260).** A worker's question that it already acted on is marked `[รีวิว]` and
  shows in the pane's own รีวิวทีหลัง box. It never counts toward รอคุณ or the 🔔 status, and it never holds a
  thread's done. A gate keeps `[อนุมัติ]`.
- **Ideas from mattpocock/skills (#261), in our own words:**
  - root-cause starts with a fast, repeatable failing command and greps its temporary logs away
  - the git skill's PR body adds before-and-after evidence and the blast radius
  - review checks that its target resolves
  - his skills are offered through recommend
- **Review self-tune (#266)** on 130 missed findings in 173 reviews. It adds two scripts:
  - `repo-states.mjs` for repo-state misses
  - `stale-literals.mjs` for stale-value misses

  A doc edit that changes what the doc says code does now gets depth 1. Nothing was retired.
- **Research prefers Exa when it is installed (#267).** It falls back to WebSearch and WebFetch with one line when
  Exa fails. An Exa query never carries private names, paths or code.
- **map refuses extra positional arguments (#268).** It now prints a usage line instead of saving the wrong text.
  For example, `park` with the domain as an argument used to save the domain as the idea.
- **CI (#259):** `npm test` runs the role plugins' tests too.

## Why
- **Role plugins:** each role should be strong at its own job and usable alone. Connecting through versioned points
  lets a role and onscope update apart. Server work is its own role because mobile, desktop and games use APIs
  too, not only the web.
- **Catalog split:** a repo that does not use a role should not be offered that role's tools.
- **qa-web 0.3.0:** its first full run on a real project found these gaps.

## After updating
1. Update the plugin on each Mac, and install the role plugins you want, such as `/plugin install dev-web@onscope`
   (also `qa-web`, `dev-backend`, `dev-ops`).
2. Run `worker.mjs --rebrief all` from the master, since the brief changed.
3. Run `/reload-plugins` or restart open sessions, so the master pane shows the รีวิวทีหลัง box.

## Checks
- `npm test` (node and mod suites) on the release commit; see the PR for counts.
- No guard replay: no hook or guard file changed since v0.3.42.
- Golden: a run on a `git archive` of the release commit, since the review skill and lens, the root-cause and git
  skills, the rules page and the brief changed. It scored 16/16 (US$4.25, Claude Code 2.1.326, `--runs 1`)
  against the last full run (0.3.36 candidate, 46/48). golden-report: D=+0.06, CI [0, 0.167], no evidence of
  change, no gate case dropped, two capability flips up.
