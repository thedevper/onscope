# onscope 0.4.2 release notes

**Two new roles, and every role brought up to date from a survey of other people's skills.** po-pm writes the
acceptance criteria the other roles build and test from, and ux-ui writes the design contract developers build
to. dev-web, dev-backend, dev-ops and qa-web each had their steps checked against current, dated sources: wrong
claims fixed, missing practices added.

onscope itself changes in one place: its recommend skill. Three suggestions (the PRD, OKR and user-flow ones) move
from onscope's own list to po-pm's (#279), so they are offered only where po-pm is installed, and the skill's text
no longer lists the role plugins by hand (#284). No guard file changed (no `scripts/` guard, no hook), so no guard
replay is needed. The worker brief did not change, but dev-backend's role review questions did (#278), so a
running dev-backend worker gets them only after `worker.mjs --rebrief <name>`. The rules page changed only in its
version line.

Plugin versions: onscope 0.4.2, dev-web 0.1.2, dev-backend 0.1.1, dev-ops 0.1.1, qa-web 0.4.1. New: po-pm 0.1.0
and ux-ui 0.1.0.

PRs in this release: #278, #279, #280, #281, #282, #283, #284, #285.

## What you will notice

### New role: po-pm 0.1.0 (#279)
- **The product owner and product manager job.** Discovery (jobs to be done, interviews, the riskiest
  assumption), a short PRD with non-goals, user stories, ranking (RICE, MoSCoW, cost of delay, Kano), a
  Now/Next/Later roadmap cut into release slices, success metrics and A/B test plans.
- **It writes `qa/requirements.md`** in the format dev-web, dev-backend and qa-web already read.
- **Its check (`pm.mjs check`) stops a branch** that breaks the requirements file, uses a vague word in a new
  criterion, drops an id the tests and bug reports name, or deletes the file.
- The PRD, OKR, discovery and user-flow suggestions move from onscope's recommend list to po-pm's.

### New role: ux-ui 0.1.0 (#283)
- **UX and UI design** for web, iOS, Android, desktop and game menus: usability tests, flows, wireframes,
  microcopy, design tokens, components with every state, and WCAG 2.2 AA accessibility.
- **It writes a design contract in `design/`** for developers to build from, and never writes product code.
- **Its check (`contract.mjs check`)** reads the tokens, the states of each component, the contrast pairs, and
  that each flow names its acceptance criteria and its error, empty and exit paths.

### dev-web 0.1.2 (#280)
- Steps refreshed with dated sources: security releases first, the installed version's docs first, page-speed
  claims tied to real evidence, and current Next.js and React features.
- It now also picks up "the page is slow" (LCP, INP, CLS, หน้าเว็บโหลดช้า).
- Three more suggestions in its recommend list.

### dev-backend 0.1.1 (#278)
- Corrections (GraphQL introspection, PostgreSQL release facts) and new steps: inbound webhooks, config that fails
  closed, "what if this runs twice?" before each write, OWASP ASVS 5.0 checks, and safer PostgreSQL 18
  migrations.
- Nine review questions, up from seven.
- Five more suggestions in its recommend list.

### dev-ops 0.1.1 (#281)
- Corrections (workflow lockfiles, `pull_request_target`, `actions/checkout` v7, Terraform secrets in state) and
  new CI, IaC, observability, release, SRE and incident steps.
- `ops.mjs check` runs more checkers when they are installed (a missing one is skipped): zizmor,
  `gh actions-lock --verify-local`, promtool, kubeconform, and cfn-lint (only with `--trusted`). It names the
  formats it cannot check.
- Eleven more suggestions in its recommend list (twelve in all).

### qa-web 0.4.1 (#282)
- **A test fix never changes what a test checks:** only how it finds and waits.
- **A bug judge** tries to disprove each critical or doubtful bug before it is reported.
- **`qa/not-bugs.md`** keeps rejected findings, so the next run does not report them again.
- **Stricter accessibility:** WCAG 2.0, 2.1 and 2.2 A and AA, and `moderate` findings fail too. The report says
  "automated WCAG checks (partial)", never that the site conforms.
- Uncaught script errors on each page, traces for failed tests, optional bug videos, `bug-test --repeat-each N`,
  and screenshots that wait for fonts and images.
- Lighthouse scores the middle of three runs, and an optional `ui-tolerance` (at most 0.1) allows a small
  screenshot difference.
- **Its own recommend list** (playwright-cli, playwright-best-practices), offered while qa-web is installed.
- **The UI spec is now version 4 and the config version 3.** An older generated file stops the run and names
  `qa.mjs init --refresh`.

### Suggestions and tests (#284, #285)
- The recommend skill reads every installed role's list instead of a hand-kept list of three.
- ux-ui's list now suggests chrome-devtools-mcp for page speed too, and installs it from its author's own
  marketplace. It sits only in ux-ui's list, so a repo without ux-ui is not offered it.
- Two master-pane tests no longer time out on a busy machine (test-only change).

## Why
- **Roles:** the build and test roles all read acceptance criteria, but no role wrote them (po-pm), and no role
  gave developers checked tokens, states and copy (ux-ui).
- **Prior-art pass:** the owner asked that every role get a dated, cited best-practice pass, as dev-ops had.

## After updating
1. Update the onscope marketplace first (po-pm and ux-ui are listed only in the new one), then the plugin on each
   Mac and the role plugins where they are installed. Install po-pm where you want the PRD, OKR and user-flow
   suggestions, and ux-ui where you want it.
2. In each repo that uses qa-web, run `qa.mjs init --refresh` once (UI spec 4, config 3). Expect accessibility
   findings the old spec let pass.
3. Someone who installed chrome-devtools-mcp from claude-plugins-official may be offered it again from its author's
   marketplace (known edge, carded).
4. Run `worker.mjs --rebrief <name>` for any running dev-backend worker, so it gets the new review questions.
5. Run `/reload-plugins` or restart open sessions.

## Checks
- `npm test` (node and mod suites) on the release commit: see the PR.
- Guard replay: not needed. No guard script or hook changed since v0.4.1.
- Golden: not run, by the brief unless the master says otherwise. Among onscope's own files only the recommend
  skill changed (#279's three moved catalog items, #284's one SKILL.md line) and the rules page's version line; no
  golden case loads the recommend skill, and its trigger evals (`evals/recommend-trigger-*`) were not run either.
  The role plugins changed a lot, but the golden suite holds no role case. The golden plan's rule that a release of
  two or more behaviour changes gets one full run on the release commit is not followed here; the owner can still
  ask for that run.
