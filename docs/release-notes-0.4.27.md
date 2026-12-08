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
