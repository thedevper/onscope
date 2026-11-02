# onscope

A Claude Code plugin that keeps Claude on the job you asked for: a short page of working rules injected at every session start, safety lines written into your own settings by `/setup`, and (in later milestones) autosaved session memory, a destination band and a master session for parallel workers. Everything stays small: budgets for rules, hooks, skills and code are checked by `scripts/budget-check.mjs`.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install onscope@onscope
```

## /setup

A plugin cannot ship permission rules, so `/setup` writes them into your own `settings.json` (`CLAUDE_CONFIG_DIR`, else `~/.claude`). onscope runs Claude Code in auto mode; the safety lines rely on it. `/setup` sets `permissions.defaultMode` to `auto`, and the diff shows it when you had another mode. Ask Claude to "set up onscope". It asks one question:

- **default:** commits run without asking; `git push` asks until you switch it.
- **owner:** commits and plain `git push` run without asking. Force push stays blocked.

It also adds auto-mode rules: no spending money (a hard line), no production changes unless your own message says `FULL CONTROL <project>`, no permanent deletes of your files (move them to the Trash instead), and nobody else's uncommitted work is swept up. Claude shows the exact diff first and writes only after your yes. The write is atomic and validated, keeps every key it does not manage (including `"$defaults"`), removes only entries it added itself, and on its first run keeps your original file, if you had one, as `settings.json.onscope-backup` in the config dir. These rules stay in your settings if you remove the plugin; delete them by hand or restore the backup. onscope's own data (memory, journals, safety switches) lives in `onscope/` in the config dir and is also kept when you uninstall; delete that folder to remove it. It also asks before every `claude plugin install`, `claude plugin marketplace add` and the `git clone -q --` that onscope's recommend command prints, so a skill or plugin by another author is installed only through Claude Code's own permission dialog.

## Review

At the end of a code change the `review` skill picks a depth from the diff (0 self-check, 1 quick, 2 deep), runs the bundled reviewers and onscope's review-lens, fixes real findings in your own change, only reports on someone else's, and logs outcomes so the checks tune themselves. It never blocks.

## rodu

[rodu](https://github.com/thedevper/rodu) is a separate plugin in the same marketplace, recommended for backlog cards. onscope works without it and never depends on it:

```
/plugin install rodu@onscope
```

<!-- recommend:start -->
## Recommended, not carried

onscope ships only its own skills. These skills and plugins by other authors are offered by /setup and the recommend skill. Each is installed from its own source, under its own licence, and only after you say yes. Plugins install unmodified; a skill install is unmodified except for one added .onscope-source file that records its source and commit. This list is generated from skills/recommend/catalog.json by `node scripts/recommend.mjs readme`.

- [context7](https://github.com/upstash/context7) (MIT, everywhere): Current, version-specific library docs looked up before code uses an API.
- [rodu](https://github.com/thedevper/rodu) (Apache-2.0, everywhere): Backlog cards for the ideas parked outside the current task.
- [frontend-design](https://github.com/anthropics/claude-plugins-official) (Apache-2.0, everywhere): Distinctive, production-grade web UI instead of generic layouts.
- [golang-samber](https://github.com/samber/cc-skills-golang) (MIT, everywhere): Go concurrency and testing patterns (golang-concurrency, golang-testing).
- [golang-eduardo](https://github.com/eduardo-sl/go-agent-skills) (MIT, everywhere): Go error handling and observability (go-error-handling, go-observability).
- [ecc-go](https://github.com/affaan-m/ECC) (MIT, everywhere): Idiomatic Go structure and conventions (golang-patterns).
- [ecc-web](https://github.com/affaan-m/ECC) (MIT, everywhere): React and Next.js patterns (react-patterns, nextjs-turbopack).
- [ecc-backend](https://github.com/affaan-m/ECC) (MIT, everywhere): REST API design, safe database migrations and Postgres patterns.
- [ecc-terminal-ops](https://github.com/affaan-m/ECC) (MIT, everywhere): Running commands and fixing CI failures with proof of what ran.
- [ecc-council](https://github.com/affaan-m/ECC) (MIT, everywhere): Weighing a hard decision from several independent viewpoints.
- [prompt-master](https://github.com/nidhinjs/prompt-master) (MIT, everywhere): Writing and tightening prompts for AI tools.
- [security-audit](https://github.com/cloudflare/security-audit-skill) (MIT, everywhere): Security reviews and full audits with independently verified, machine-readable findings.
- [nothing-design](https://github.com/dominikmartn/nothing-design-skill) (MIT, everywhere): Monochrome, typographic UI in the Nothing design language.
- [pm-product-on-purpose](https://github.com/product-on-purpose/pm-skills) (Apache-2.0, per project): PRDs, experiment design, OKRs and lean canvas.
- [pm-wondelai](https://github.com/wondelai/skills) (MIT, per project): Customer discovery: Mom Test, jobs to be done, continuous discovery, pricing.
- [map-user-flow](https://github.com/forsvn-labs/meta-skills) (MIT, per project): Mapping user flows screen by screen.
- [ddd](https://github.com/svngoku/coding-agents-skills) (MIT, per project): Domain-driven design: bounded contexts, aggregates, ubiquitous language.
- [marketing-skills](https://github.com/coreyhaines31/marketingskills) (MIT, per project): Marketing work: copy, SEO, CRO, launches, email and ads.
- [vercel](https://github.com/vercel/vercel-plugin) (Apache-2.0, per project): Deploying and configuring apps on Vercel.
- [slidev](https://github.com/rhuss/cc-slidev) (MIT, per project): Slide decks written in Markdown with Slidev.
- [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) (MIT, per project): UI design systems: styles, palettes, font pairings, UX checks.
<!-- recommend:end -->

## Development

`npm test` runs the tests (Node 22 or newer). `claude plugin validate .` checks the manifests and `node scripts/budget-check.mjs` prints the budget table; `npm run budgets` also measures B1 (startup tokens) with three haiku calls, which costs about $0.01-0.02 per run and needs a logged-in `claude`. File formats are in [docs/formats.md](docs/formats.md).

MIT licensed. Borrowed ideas are credited in [CREDITS.md](CREDITS.md).
