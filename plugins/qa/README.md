# qa

A Claude Code plugin that does QA the way a tester does: it judges a pull request, a site, an API, an app build or a release against what was asked for (the owner's words, the requirements and the acceptance criteria), never against the code or the diff. Every bug it finds becomes a failing regression test, so the suite grows; findings go to the PR as one comment that never blocks the merge.

It works alone. It needs no other plugin.

## Four surfaces, one skill

| Surface | What it tests | Details |
|---|---|---|
| web | a web app in a browser: the repo's Playwright suite, screenshots at desktop and mobile size, accessibility, exploratory QA | [web/README.md](web/README.md) |
| backend | a server or API: a Hurl suite, contract checks (oasdiff, Schemathesis) when installed, authorization and mass-assignment probes | [backend/README.md](backend/README.md) |
| app | a mobile app on the iOS Simulator: a Maestro suite, screenshot baselines, the accessibility tree | [app/README.md](app/README.md) |
| cli | a command-line tool, script, library or Claude Code plugin, each scenario in a throwaway sandbox | [cli/README.md](cli/README.md) |

The `qa` skill picks the surface and loads only that surface's steps (`skills/qa/references/<surface>.md`). The script is one entry: `node <plugin>/scripts/qa.mjs <surface> <command>`, or `qa.mjs run` / `qa.mjs report` for every surface the repo has set up. The requirements file and the bug report are one format across the four.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install qa@onscope
```

### Switching from qa-web, qa-backend, qa-app or qa-cli

qa replaces the four. Your repo's files keep working unchanged (`qa/requirements.md`, with one optional file per feature in `qa/requirements/`, `qa/bugs/`, `qa/api/`, `qa/app/`, `qa/cli/`, `playwright.qa-web.config.mjs` and the `.qa-*/` work folders). Uninstall the old plugins and install qa:

```
/plugin uninstall qa-web@onscope
/plugin uninstall qa-backend@onscope
/plugin uninstall qa-app@onscope
/plugin uninstall qa-cli@onscope
/plugin install qa@onscope
```

A command that named the old script (`<qa-web>/scripts/qa.mjs run`) now names the surface: `<qa>/scripts/qa.mjs web run`.

## Use

Say to Claude:
- "QA PR 12"
- "QA the API against the requirements"
- "QA the app build on the simulator"
- "QA the CLI before the release"

## Credits and licence

MIT ([LICENSE](LICENSE)). What each surface takes from others is in its CREDITS.md: [web](web/CREDITS.md), [backend](backend/CREDITS.md), [app](app/CREDITS.md), [cli](cli/CREDITS.md).
