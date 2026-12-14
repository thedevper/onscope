# onscope

**Run work across many repos from one Claude Code session, and never lose track of it.**

onscope is a Claude Code plugin for people who keep several sessions busy at once. One **master** session hands work to **worker** sessions, one per repo, and a pane beside the chat shows every worker, every question waiting for you and every approval, with one-key answers. Underneath, every session gets the same short page of working rules, safety lines in your own settings (no spending, no production changes, deletes go to the Trash), autosaved memory per domain, and a review at the end of every change.

Everything stays small: budgets for rules, hooks, skills and code are checked by `scripts/budget-check.mjs`.

## Why onscope

In December 2026 the Anthropic Institute published what 490,074 Claude users said they want from AI ([What half a million people want from AI](https://institute.anthropic.com/your-thoughts-on-ai/analysis/), 2026-12-10, interviews from 180 countries). Two findings shaped how onscope is built:

- **People worry about AI outpacing human control.** It was the most common safety concern in high-income countries and the first or second reason for asking for safer AI in every region. onscope keeps the decisions that cannot be undone with you: workers ask before money, production changes, permanent deletes and sending anything other people will see or your code and data to an outside service, and only your own message can lift one of those lines. Workers run in their own git worktrees, not in your open sessions. Pushing to main, tags and force pushes are not left to a worker alone.
- **Reviewing AI-written code is a burden.** Two-thirds of the code review mentions in the study were negative. onscope does not remove review: every change gets a review at the end, sized from its diff, and the outcome of each check is logged so a check that never catches anything is cut. A worker must say what failed or was skipped, and may not weaken a check to make it pass.

onscope does not make AI correct. It keeps what AI did visible (one pane for every worker, question and approval) and keeps the final yes with you.

## Goals

Every change and every release is judged against these five (set by the owner, 2026-11-21):

1. **Finish inside the scope.** A master that drives its workers to finish what was agreed, and no more.
2. **The right tools.** It picks the tools that make the work come out efficient.
3. **A thinking partner.** It finds something better than what was asked, and says so.
4. **Light on tokens.** Tokens are spent only where they pay off (budgets B1-B7).
5. **Wise with your machine.** No stray or leftover processes eating its resources: `npm test` fails when a test leaves a process running, and the budget table reports what an idle session costs in CPU (C1).

## What you get

- **Master and workers.** Say "split this across the repos" in the master; it starts a new session for each worker in its own git worktree (never one of your own open sessions), gives each a brief with its destination, and closes the loop when each one reports. Workers run on Sonnet unless the work is risky (approvals, merges, money, auth, migrations), to save tokens. Workers keep their names across restarts, and the master finds them by session id, not by a name that may have drifted. A worker whose context has grown large is restarted fresh from a handoff note (`worker.mjs --fresh`), and a nudge (`--wake`) says "woken" only once the transcript shows it landed. The master chat stays quiet: it speaks only for an approval, a question or one summary when a batch is done.
- **The master pane.** Counters (idle, working, waiting for you, done, parked), a board of workers, each one's latest message, quota meters that stay up between turns, and the questions and approvals waiting for you, each one a key press away. At 60 columns or fewer (a phone) it switches to a short layout. An approval you missed while away comes back as one row; if the worker did the work another way, it closes the row with `worker.mjs --missed-done`.
- **Safety lines, not prompts.** `/setup` writes auto-mode rules into your settings once. Commits and plain pushes run freely (say "ask me again before push" to have pushes ask), money and production need your own words, and a plain `rm` is denied, so files go to the Trash with `trash` instead. Hooks also refuse a `pkill` that would reach another Claude Code session, a here-document that ends early, and a secret in a command.
- **Memory that follows the work.** Each domain (a system, a business) keeps its threads, decisions, open questions and facts with expiry dates. A new session says where work stopped, then waits.
- **Role plugins, each usable alone.** qa (web, backend, app and cli QA in one), dev (web, backend and app in one), dev-ops and product are in the same marketplace; a worker started with `--role` gets the role's rules, done-check, review questions and recommendations. The optional invest plugin (personal investing analysis with scored calls, never orders) is there too and works with `--role invest`. The optional media plugin (images and short videos through provider APIs, each paid batch behind the owner's yes and a budget cap) works with `--role media`.
- **Orca.** The optional orca-bridge plugin opens the master in a tab of the [Orca](https://github.com/stablyai/orca) desktop app and adds a read-only sidebar panel. It also ships three read-only bot templates (morning report, unreviewed agent work, weekly workspace cleanup); they install, only after your yes, as scheduled automations and show on Orca's Automations page.
- **A morning report.** `morning-report.mjs` writes what got stuck since the last report, with no model call. A launchd job at 07:30 is provided; you install it.
- **Quiet tool calls.** In the terminal each tool call is one dim line (`⏺ Bash · Run the cart tests`) with its output hidden; a call that was refused, failed or did not run is one line too, with what became of it (`⏺ Bash · Deploy the shop · refused: <reason>`, `· failed (exit 1)`, `· not run`); tool rows, call groups, other sessions' messages and task notices sit on one line each with no blank row between them; ctrl+o shows everything. Type `/compact-tools off` to get the full rows back (a slash command: Claude cannot run it for you).
- **Review that tunes itself.** The `review` skill picks a depth from the diff, fixes real findings in your own change, and logs every outcome so checks that never catch anything get cut. A worker runs a self-check; the master's review of its pull request is the one full review. The summary shows how often each check misses a bug that was found later. The optional gemini-review plugin adds a second opinion from Google Gemini (through the Antigravity CLI) at depths 1 and 2.

## Built from real incidents

onscope is used every day to run a dozen repos at once, and each failure in that use becomes a fix with a test. A few from one day (2026-11-03):

| What went wrong | What changed |
|---|---|
| The master was restarted under a new name, and a worker's done report went to the old name and was lost. | Briefs name the master by a fixed name, `onscope-master`; a worker that cannot reach it leaves the report in its thread, and the pane flags a done worker whose report never arrived. |
| Restarting sessions renamed them, so messages to workers went nowhere. | Only the master restarts itself, with its id **and** its name (`restart.mjs --self`). Workers run in the background and load new settings at their next answer; your own sessions take `/reload-plugins`. |
| Workers vanished from the pane one by one: each was removed the moment it reported done. | The master marks the report received; the worker stays in the done lane until you close it. |
| The "done" counter never went above 0, and the counters did not add up to the workers shown. | One lane function feeds the counters and the board; done comes from the worker's thread. |
| The quota meters went blank after every reload. | The last reading is kept and shown with its age, or "reset" once the window has rolled over. |
| A worker asked the owner to confirm a safety switch twice; a worker can never take that yes. | The preview says at once that the yes has to come from the owner's own session. |
| Eleven questions a worker asked by chat never reached the owner. | Questions go into the worker's thread, so they show in the pane with answer buttons. |

The full history is in the [release notes](docs/).

## In daily use

From the author's own machine:

- 111 releases and 1,028 commits from 2026-11-01 to 2026-12-14 (counted from this repo's tags and history) of building onscope with onscope.
- 526 review findings logged across 3 repos from 2026-11-02 to 2026-11-06: 382 real (314 fixed, 32 reported to another change's author, 36 carded), 87 dismissed, 57 missed (a bug the review should have caught).

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install onscope@onscope
```

onscope needs Claude Code 2.1.332 or later: its guards also check the shell commands a skill runs as it loads (`` !`cmd` `` and ```` ```! ```` blocks) through the `PreSkillShellCommand` hook, which earlier versions do not call (they run those commands unchecked, and may warn about an unknown hook event).

Platforms: macOS and Linux are supported and tested. CI runs the whole suite on macOS for every pull request (a push to main reuses its pull request's result), and on Ubuntu (GitHub's `ubuntu-latest`) only when run by hand, so a change can break Linux unnoticed until that run. Windows is not supported: the guards read POSIX shell commands and process tables.

## /setup

A plugin cannot ship permission rules, so `/setup` writes them into your own `settings.json` (`CLAUDE_CONFIG_DIR`, else `~/.claude`). onscope runs Claude Code in auto mode; the safety lines rely on it. `/setup` sets `permissions.defaultMode` to `auto`, and the diff shows it when you had another mode. Ask Claude to "set up onscope"; it asks no question. Commits and a plain `git push` of the current branch run without asking, unless a global push switch is set (push is auto for every user, with or without `/setup`; say "ask me again before push" to have it ask). A force push stays blocked, and a worker's push to main, a tag or another branch waits for your press in the master pane. The `default` and `owner` presets are now the same; an older `default` preset's push ask rule is removed at the next session start.

It also adds auto-mode rules: no spending money (a hard line), no production changes unless your own message says `FULL CONTROL <project>`, no permanent deletes of your files (move them to the Trash instead), and nobody else's uncommitted work is swept up. Claude shows the exact diff first and writes only after your yes. The write is atomic and validated, keeps every key it does not manage (including `"$defaults"`), removes only entries it added itself, and on its first run keeps your original file, if you had one, as `settings.json.onscope-backup` in the config dir. These rules stay in your settings if you remove the plugin; delete them by hand or restore the backup. onscope's own data (memory, journals, safety switches) lives in `onscope/` in the config dir and is also kept when you uninstall; delete that folder to remove it. It also asks before every `claude plugin install`, `claude plugin marketplace add` and the `git clone -q --` that onscope's recommend command prints, so a skill or plugin by another author is installed only through Claude Code's own permission dialog.

## Start the master

1. Open Claude Code in the folder the master will work from: a project folder of its own, not your home folder (for example `~/work/master-session`).
2. Say "open the master" (or type `/onscope:master`).
3. A new cmux workspace (else a Terminal window) opens with a session named `onscope-master`, in the same permission mode as the session you asked from. Work from there; the session you asked from stays a normal one.

Next time, a session opened in that folder already knows it is the master's folder and opens the master when you ask. After an onscope update the master rewrites its own settings for the new version at its next start; restart it when convenient to load them.

**Quiet hours** (broker settings, `<config>/onscope/broker.json`, off by default). A worker's request for your approval waits up to 10 minutes and is then denied, so at night it times out unseen. Add `"quietHours": "00:00-08:00"` (your machine's local time; a window like `"22:30-06:15"` runs across midnight, `"off"` turns it off) and a request that arrives inside it is answered at once instead: the worker parks it in its thread, carries on, and asks again after the window, and the morning report lists the parked requests in one block so the master asks you them together. The morning report runs at 07:30, so a request parked after it (in a window that ends at 08:00) is listed in the next day's report; the worker still asks it again after the window. It approves nothing: what already runs without you (a worker's own push, a merge go, a push grant) runs as before.

## Review

At the end of a code change the `review` skill picks a depth from the diff (0 self-check, 1 quick, 2 deep), runs the bundled reviewers and onscope's review-lens, fixes real findings in your own change, only reports on someone else's, and logs outcomes so the checks tune themselves. It never blocks.

For a second opinion from another model, install the optional gemini-review plugin. It needs the Antigravity CLI (`agy`) signed in once. Installing it is the yes: it is then on in every repo, each repo can switch it off, and it sends the diff to Google:

```
/plugin install gemini-review@onscope
```

## rodu

[rodu](https://github.com/thedevper/rodu) is a separate plugin in the same marketplace, recommended for backlog cards. onscope works without it and never depends on it:

```
/plugin install rodu@onscope
```

<!-- recommend:start -->
## Recommended, not carried

onscope ships only its own skills. These skills and plugins by other authors are offered by /setup and the recommend skill. Each is installed from its own source, under its own licence, and only after you say yes. Plugins install unmodified; a skill install is unmodified except for one added .onscope-source file that records its source and commit. An item marked with a role is offered only while that role plugin is installed and enabled. This list is generated from skills/recommend/catalog.json and each role plugin's recommend.json by `node scripts/recommend.mjs readme`.

- [context7](https://github.com/upstash/context7) (MIT, everywhere): Current, version-specific library docs looked up before code uses an API.
- [rodu](https://github.com/thedevper/rodu) (Apache-2.0, everywhere): Backlog cards for the ideas parked outside the current task.
- [ecc-council](https://github.com/affaan-m/ECC) (MIT, everywhere): Weighing a hard decision from several independent viewpoints.
- [prompt-master](https://github.com/nidhinjs/prompt-master) (MIT, everywhere): Writing and tightening prompts for AI tools.
- [security-audit](https://github.com/cloudflare/security-audit-skill) (MIT, everywhere): Security reviews and full audits with independently verified, machine-readable findings.
- [ddd](https://github.com/svngoku/coding-agents-skills) (MIT, per project): Domain-driven design: bounded contexts, aggregates, ubiquitous language.
- [marketing-skills](https://github.com/coreyhaines31/marketingskills) (MIT, per project): Marketing work: copy, SEO, CRO, launches, email and ads.
- [slidev](https://github.com/rhuss/cc-slidev) (MIT, per project): Slide decks written in Markdown with Slidev.
- [mattpocock-skills](https://github.com/mattpocock/skills) (MIT, everywhere): Matt Pocock's whole skill set: grilling, TDD, codebase design, domain modelling, prototypes, retros and more.
- [mattpocock-tdd](https://github.com/mattpocock/skills) (MIT, everywhere): Test-first work at seams agreed in advance (tdd, with codebase-design for the seam vocabulary).
- [mattpocock-codebase-design](https://github.com/mattpocock/skills) (MIT, everywhere): Deep-module design: seams, depth, the deletion test, design it twice.
- [mattpocock-domain-modeling](https://github.com/mattpocock/skills) (MIT, everywhere): A glossary of the domain's words and ADRs only for hard-to-undo decisions.
- [mattpocock-improve-architecture](https://github.com/mattpocock/skills) (MIT, everywhere): Modules worth deepening, found from git hot spots, in an HTML report (with the three skills it calls).
- [mattpocock-prototype](https://github.com/mattpocock/skills) (MIT, everywhere): A throwaway prototype of logic or UI on its own branch, trivial to run.
- [mattpocock-grilling](https://github.com/mattpocock/skills) (MIT, everywhere): Interviews you, one round of numbered questions at a time, until a plan has no open decision (grill-me and grilling).
- [mattpocock-retro](https://github.com/mattpocock/skills) (MIT, everywhere): Turns what went wrong in a session into checks and leaner steering files (with writing-for-agents, which it calls).
- [mattpocock-teach](https://github.com/mattpocock/skills) (MIT, everywhere): Stateful tutoring: a mission, resources, learning records and short HTML lessons.
- [exa](https://github.com/exa-labs/exa-mcp-server) (MIT, everywhere): Exa web search, page reading and multi-step deep research, used by the research skill when present.
- [frontend-design](https://github.com/anthropics/claude-plugins-official) (Apache-2.0, everywhere, with the dev role): Distinctive, production-grade web UI instead of generic layouts.
- [ecc-web](https://github.com/affaan-m/ECC) (MIT, everywhere, with the dev role): React and Next.js patterns (react-patterns, nextjs-turbopack).
- [nothing-design](https://github.com/dominikmartn/nothing-design-skill) (MIT, everywhere, with the dev role): Monochrome, typographic UI in the Nothing design language.
- [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) (MIT, per project, with the dev role): UI design systems: styles, palettes, font pairings, UX checks.
- [vercel](https://github.com/vercel/vercel-plugin) (Apache-2.0, per project, with the dev role): Deploying and configuring apps on Vercel.
- [web-quality-skills](https://github.com/addyosmani/web-quality-skills) (MIT, everywhere, with the dev role): Lighthouse-style audits: performance, Core Web Vitals, accessibility, SEO, best practices.
- [modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) (Apache-2.0, everywhere, with the dev role): Google Chrome's current web platform guidance: Baseline features, forms, legacy-code scan.
- [svelte](https://github.com/sveltejs/ai-tools) (MIT, per project, with the dev role): Svelte 5 and SvelteKit: official docs and the svelte-autofixer from the Svelte team.
- [golang-samber](https://github.com/samber/cc-skills-golang) (MIT, everywhere, with the dev role): Go concurrency and testing patterns (golang-concurrency, golang-testing).
- [golang-eduardo](https://github.com/eduardo-sl/go-agent-skills) (MIT, everywhere, with the dev role): Go error handling and observability (go-error-handling, go-observability).
- [ecc-go](https://github.com/affaan-m/ECC) (MIT, everywhere, with the dev role): Idiomatic Go structure and conventions (golang-patterns).
- [ecc-backend](https://github.com/affaan-m/ECC) (MIT, everywhere, with the dev role): REST API design, safe database migrations and Postgres patterns.
- [supabase-postgres](https://github.com/supabase/agent-skills) (MIT, per project, with the dev role): Postgres performance and security rules from Supabase: indexes, RLS, connections, locking.
- [supabase](https://github.com/supabase/agent-skills) (MIT, per project, with the dev role): Supabase products: Auth, RLS, Storage, Edge Functions and the supabase-js and ssr clients.
- [addy-api-security](https://github.com/addyosmani/agent-skills) (MIT, everywhere, with the dev role): Interface design and security hardening checklists for a service.
- [pg-aiguide](https://github.com/timescale/pg-aiguide) (Apache-2.0, everywhere, with the dev role): Searchable PostgreSQL docs by version, plus Postgres skills, through an MCP.
- [stripe-best-practices](https://github.com/stripe/ai) (MIT, per project, with the dev role): Stripe's own rules for payments, webhooks and API versions.
- [expo](https://github.com/expo/skills) (MIT, per project, with the dev role): Expo's own skills: Expo Router, native UI, data fetching, EAS builds, updates and store submission.
- [react-native-best-practices](https://github.com/callstackincubator/agent-skills) (MIT, per project, with the dev role): React Native performance (frame rate, startup, bundle, memory) and React Navigation, from Callstack.
- [flutter-ai-rules](https://github.com/evanca/flutter-ai-rules) (MIT, per project, with the dev role): Flutter widget, unit and integration testing and accessibility skills.
- [swiftui-pro](https://github.com/twostraws/SwiftUI-Agent-Skill) (MIT, per project, with the dev role): Paul Hudson's SwiftUI review skill: current APIs, data flow, navigation, accessibility, performance.
- [android-skills](https://github.com/android/skills) (Apache-2.0, per project, with the dev role): Google's Android skills: test setup, permissions and security, Play policy, edge-to-edge.
- [asc-cli-skills](https://github.com/rorkai/app-store-connect-cli-skills) (MIT, per project, with the dev role): App Store Connect from the command line: TestFlight groups and builds, a submission health check.
- [firebase](https://github.com/firebase/firebase-tools) (MIT, per project, with the dev role): Firebase's MCP server: projects, Auth, Firestore, security rules, Cloud Messaging.
- [ecc-terminal-ops](https://github.com/affaan-m/ECC) (MIT, everywhere, with the dev-ops role): Running commands and fixing CI failures with proof of what ran.
- [terraform-skill](https://github.com/antonbabenko/terraform-skill) (Apache-2.0, per project, with the dev-ops role): Terraform and OpenTofu module, testing, CI and security practice, read before writing or reviewing IaC.
- [aws-core](https://github.com/aws/agent-toolkit-for-aws) (Apache-2.0, per project, with the dev-ops role): AWS docs, IaC authoring and read-only account views from AWS's own agent toolkit.
- [azure](https://github.com/microsoft/azure-skills) (MIT, per project, with the dev-ops role): Azure docs and resource views through Microsoft's Azure MCP server and skills.
- [grafana-mcp](https://github.com/grafana/ai-marketplace) (Apache-2.0, per project, with the dev-ops role): Grafana dashboards, data sources, alert rules and incidents queried from the session.
- [datadog](https://github.com/datadog-labs/claude-code-plugin) (Apache-2.0, per project, with the dev-ops role): Datadog logs, metrics, traces and monitors queried from the session.
- [sentry](https://github.com/getsentry/plugin-claude) (MIT, per project, with the dev-ops role): Sentry issues, stack traces and releases read while fixing an error.
- [pagerduty](https://github.com/PagerDuty/claude-code-plugins) (Apache-2.0, per project, with the dev-ops role): PagerDuty incidents, on-call schedules and services through PagerDuty's hosted MCP.
- [incident-io](https://github.com/incident-io/skills) (MIT, per project, with the dev-ops role): incident.io incidents, on-call and follow-ups from the session.
- [honeycomb](https://github.com/honeycombio/agent-skill) (MIT, per project, with the dev-ops role): Honeycomb queries, traces and SLOs for production investigation.
- [dynatrace](https://github.com/Dynatrace/dynatrace-for-ai) (Apache-2.0, per project, with the dev-ops role): Dynatrace DQL queries and application and infrastructure monitoring views.
- [github](https://github.com/github/github-mcp-server) (MIT, everywhere, with the dev-ops role): GitHub issues, pull requests, Actions runs and logs through GitHub's official MCP server.
- [pm-product-on-purpose](https://github.com/product-on-purpose/pm-skills) (Apache-2.0, per project, with the product role): PRDs, experiment design, OKRs and lean canvas.
- [pm-wondelai](https://github.com/wondelai/skills) (MIT, per project, with the product role): Customer discovery: Mom Test, jobs to be done, continuous discovery, pricing.
- [map-user-flow](https://github.com/forsvn-labs/meta-skills) (MIT, per project, with the product role): Mapping user flows screen by screen.
- [playwright-mcp](https://github.com/microsoft/playwright-mcp) (Apache-2.0, everywhere, with the product role): A real browser for the visual check: resize, screenshot, accessibility tree.
- [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) (Apache-2.0, everywhere, with the product role): Chrome DevTools for the visual check and page speed: screenshots, DOM, console, performance traces, Lighthouse.
- [impeccable](https://github.com/pbakaus/impeccable) (Apache-2.0, per project, with the product role): Design critique and audit commands with P0-P3 findings (adds hooks).
- [taste-skill](https://github.com/Leonxlnx/taste-skill) (MIT, per project, with the product role): Landing-page visual polish with a real-browser gate (adds a Stop hook).
- [anthropic-design](https://github.com/anthropics/knowledge-work-plugins) (Apache-2.0, everywhere, with the product role): Anthropic's design plugin: critique, handoff, UX copy, research synthesis.
- [playwright-cli](https://github.com/microsoft/playwright-cli) (Apache-2.0, everywhere, with the qa role): Microsoft's playwright-cli skill: drive a browser from the shell by accessibility-snapshot refs, with tracing and video.
- [playwright-best-practices](https://github.com/currents-dev/playwright-best-practices-skill) (MIT, per project, with the qa role): A large Playwright reference: flaky-test triage, visual thresholds, Docker baselines, axe options, auth, mocking and CI.
- [agent-device](https://github.com/callstack/agent-device) (MIT, everywhere, with the qa role): Callstack's agent-device skill: drive an iOS Simulator or Android emulator from the shell by accessibility-tree refs, with screenshots, video and a replay you can export as a Maestro flow.
- [maestro-testing](https://github.com/eagleisbatman/maestro-skill) (MIT, per project, with the qa role): A Maestro reference skill: writing flows for each framework, with a selector table (React Native testID, Flutter Semantics identifier, iOS accessibilityIdentifier, Compose testTag).
<!-- recommend:end -->

## Development

`npm test` runs the tests (Node 22 or newer) under a throwaway HOME and config dir, and fails if any test wrote the onscope data folder or left a process running (one whose command line or environment names the run's throwaway HOME; it names each one by pid and command line, then ends it). `npm run test:node` runs only the node tests under the same isolation; for one file, run `node --import ./tests/lib/preload.mjs --test tests/<name>.test.mjs`. `claude plugin validate .` checks the manifests and `node scripts/budget-check.mjs` prints the budget table; `npm run budgets` also measures B1 (startup tokens) with three haiku calls, which costs about $0.01-0.02 per run and needs a logged-in `claude`. `node scripts/budget-check.mjs --cpu` measures C1, the idle CPU of a background session with the master pane loaded and of one without, in about a minute (a 30 s window after a 10 s settle); the sessions get no prompt, so it spends no tokens, and it only warns. File formats are in [docs/formats.md](docs/formats.md). The test workflow also runs by hand on a picked OS, for the whole suite or some files: `gh workflow run test.yml --ref <branch> -f os=ubuntu-latest [-f files='tests/a.test.mjs']`.

MIT licensed. Borrowed ideas are credited in [CREDITS.md](CREDITS.md).
