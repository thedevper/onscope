# onscope 0.4.27 release notes

**What changes for you**
- **qa-web, qa-backend, qa-app and qa-cli are now one plugin, `qa`.** One skill (`qa`) picks the surface (web,
  backend, app, cli) and loads only that surface's steps; one role (`--role qa`) with one report-only done-check that
  runs every surface the repo has set up (`qa.mjs run --pr <PR>`), and the four plugins' review questions joined into
  ten. Every script, agent, template and file format is kept: your repo's `qa/requirements.md`, `qa/bugs/`, `qa/api/`,
  `qa/app/`, `qa/cli/`, `playwright.qa-web.config.mjs` and the `.qa-*/` work folders work unchanged. A command that
  named a surface's script now names the surface: `<qa>/scripts/qa.mjs web run` (or `backend`, `app`, `cli`).
  **To switch:** uninstall the old plugins and install the new one:
  `/plugin uninstall qa-web@onscope` (and `qa-backend`, `qa-app`, `qa-cli` where you had them), then
  `/plugin install qa@onscope`. A worker starts with `--role qa`; a settings file that turns the old plugins on or off
  (`enabledPlugins`, `qa-web@onscope` and the like) names `qa@onscope` instead.
  The done-check applies in a repo with any of ten markers (a role file holds at most ten): `qa/*`, a `dev` or
  `start` script, `**/openapi.*`, `go.mod`, a `fastapi`, `django`, `flutter` or `react-native` dependency, or a root
  `*.xcodeproj`. It no longer names `schema.graphql`, an `express`, `fastify`, `@nestjs/core` or `expo` dependency,
  or `ios/Podfile`: a repo with only those and none of the ten gets "not applicable". In a repo with no surface set up
  yet, the check runs the one surface the repo's root shows (web for a Vite, Next or other front end, backend for an
  OpenAPI file, go.mod or an API framework, app for Flutter, React Native or an Xcode project); when none or several
  show, it exits 2 and the worker asks you which. A surface the repo fits but has not set up, beside one it has (a
  Next front end beside a set-up `qa/api/`), is not run: the output names it in `notSetUp` and the worker's report
  says it was not tested.
- **po-pm and ux-ui are now one plugin, `product`.** One skill (`product:product`), one role (`--role product`), one
  done-check (`scripts/check.mjs`: `pm.mjs check` on the requirements files the branch changed, then `contract.mjs
  check` where the branch touched `design/` or `docs/design/` or a contract is already there), and the review
  questions of both. Every script, template and reference is kept; the design references for each surface (web; iOS, Android and desktop; game menus) are their own files, read
  only when that surface is in play. The `qa/requirements.md` format, `docs/product/` and the `design/` contract are
  unchanged, so a repo needs no change. To switch, say to Claude: "uninstall po-pm and ux-ui from onscope and install
  product" (it runs `/plugin uninstall po-pm@onscope`, `/plugin uninstall ux-ui@onscope`, `/plugin install
  product@onscope`, then reloads the plugins). A master that started workers with `--role po-pm` or `--role ux-ui`
  starts them with `--role product` from now on; a worker still running under one of the old roles finishes its
  task before the old plugins are uninstalled, or is ended and started again with `--role product`.
- **dev-web, dev-backend and dev-app are now one plugin, `dev`.** One skill (`dev:dev`), one role (`--role dev`), one
  done-check (`scripts/check.mjs`, which picks `app.mjs`, `backend.mjs` or `build.mjs` from the repo's files and names
  its pick; `--surface web|backend|app` overrides it), and ten review questions by surface; each surface's full list is
  in its reference. Every script and reference is kept; the web, backend and app steps are their own files
  (`references/web.md`, `backend.md`, `app.md`), read only when that surface is in play, and the three recommend
  catalogs are one. The `qa/requirements.md` and bug report formats are unchanged, so a repo needs no change. To switch,
  say to Claude: "uninstall dev-web, dev-backend and dev-app from onscope and install dev" (it runs `/plugin uninstall
  dev-web@onscope`, `/plugin uninstall dev-backend@onscope`, `/plugin uninstall dev-app@onscope`, `/plugin install
  dev@onscope`, then reloads the plugins). A master that started workers with `--role dev-web`, `--role dev-backend` or
  `--role dev-app` starts them with `--role dev` from now on: the old names work again only once onscope's own role
  aliases land, and until then `--role dev-web` and the like find no role.
