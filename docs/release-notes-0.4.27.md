# onscope 0.4.27 release notes

**Nine role plugins become three (`qa`, `dev`, `product`), the master reads them and keeps the old role names working,
a worker's gh writes follow the user's gh rule, and a master `--ask` stays answerable for its hour.** 6 commits since
v0.4.26, each one merged PR. New plugins: `qa` 0.5.0, `dev` 0.2.0, `product` 0.2.0. Removed plugins: qa-web, qa-backend,
qa-app, qa-cli, dev-web, dev-backend, dev-app, po-pm and ux-ui.

**What changes for you**
- **qa-web, qa-backend, qa-app and qa-cli are now one plugin, `qa` (#1045).** One skill (`qa`) picks the surface (web,
  backend, app, cli) and loads only that surface's steps; one role (`--role qa`) with one report-only done-check that
  runs every surface the repo has set up (`qa.mjs run --pr <PR>`), and the four plugins' review questions joined into
  ten. Every script, agent, template and file format is kept: your repo's `qa/requirements.md`, `qa/bugs/`, `qa/api/`,
  `qa/app/`, `qa/cli/`, `playwright.qa-web.config.mjs` and the `.qa-*/` work folders work unchanged. A command that
  named a surface's script now names the surface: `<qa>/scripts/qa.mjs web run` (or `backend`, `app`, `cli`).
  The done-check applies in a repo with any of ten markers (a role file holds at most ten): `qa/*`, a `dev` or
  `start` script, `**/openapi.*`, `go.mod`, a `fastapi`, `django`, `flutter` or `react-native` dependency, or a root
  `*.xcodeproj`. It no longer names `schema.graphql`, an `express`, `fastify`, `@nestjs/core` or `expo` dependency,
  or `ios/Podfile`: a repo with only those and none of the ten gets "not applicable". In a repo with no surface set up
  yet, the check runs the one surface the repo's root shows (web for a Vite, Next or other front end, backend for an
  OpenAPI file, go.mod or an API framework, app for Flutter, React Native or an Xcode project); when none or several
  show, it exits 2 and the worker asks you which. A surface the repo fits but has not set up, beside one it has (a
  Next front end beside a set-up `qa/api/`), is not run: the output names it in `notSetUp` and the worker's report
  says it was not tested.
- **dev-web, dev-backend and dev-app are now one plugin, `dev` (#1044).** One skill (`dev:dev`), one role
  (`--role dev`), one done-check (`scripts/check.mjs`, which picks `app.mjs`, `backend.mjs` or `build.mjs` from the
  repo's files and names its pick; `--surface web|backend|app` overrides it), and ten review questions by surface; each
  surface's full list is in its reference. Every script and reference is kept; the web, backend and app steps are their
  own files (`references/web.md`, `backend.md`, `app.md`), read only when that surface is in play, and the three
  recommend catalogs are one (24 entries, each unchanged). A repo needs no change. In the master, the role-fit table
  maps an app, a web frontend or a server to the one role `dev`, with the reasons joined.
- **po-pm and ux-ui are now one plugin, `product` (#1043).** One skill (`product:product`), one role
  (`--role product`), one done-check (`scripts/check.mjs`: `pm.mjs check` always, then `contract.mjs check` where the
  branch touched `design/` or `docs/design/` or a contract is already there), and the review questions of both (po-pm's
  eight, ux-ui's seven folded into two). Every script, template and reference is kept; the design references for each
  surface (web; iOS, Android and desktop; game menus) are their own files, read only when that surface is in play. The
  `qa/requirements.md` format, `docs/product/` and the `design/` contract are unchanged, so a repo needs no change.
- **The master reads the merged roles; old role names keep working (#1042).** `--role qa-web` (or any old role name)
  reads the new plugin, the brief names the surface in play (`surface in play: web`), and the start line adds one note
  on how to move. Two old names of one merged role (`--role qa-web,qa-cli`) become one role with both surfaces. A
  machine that still has only the old plugins keeps using them, with the same note. A start without `--role` fits a
  single `dev` role whose brief names each surface the task's files reach; dev-ops is still the fallback.
  `--rebrief` and `--fresh` keep the surfaces; a workers.json entry from before the merge (a qa-web lead with a qa-cli
  helper) now reads as one qa role. For a fitted role (not `--role`), plugins stay on when they fit the repo or have no
  trigger, so a Go-only worker no longer keeps the web plugins of the merged dev catalog; with `--role dev` the whole
  dev catalog stays on, as before.
- **A worker's gh writes go through your gh rule (#1041).** The worker brief now says a `gh` command that changes
  GitHub (a PR create or ready, a comment, a review, a label, a run rerun) runs through the gh wrapper or account rule
  your own CLAUDE.md names when it names one, and as plain `gh` only when it names none. Before, the brief named plain
  `gh`, so a worker could open a PR with the wrong account. `tests/brief.test.mjs` pins the rule and its pointers.
- **A master `--ask` stays open its hour (#1040; #1031).** `worker.mjs --ask` now records the ask even when the
  worker's thread already holds the same question (unless an ask of that id is still open), so the owner's yes is still
  recorded after the worker clears, rewrites or finishes its thread. Before, that yes was refused with `has no open
  request or [อนุมัติ] question <id>`. A stricter change, kept on purpose: when the owner already decided a held
  question and the master asks it again, `--approved` prints `NOT APPROVED` ("asked again") until the owner answers
  the new ask (#403's re-ask rule).

## Upgrade
1. **Install `qa`, `dev` and `product`, and uninstall the nine old plugins.** Say to Claude: "update onscope, uninstall
   the old role plugins and install qa, dev and product". It runs the marketplace update, then
   `/plugin uninstall qa-web@onscope`, `qa-backend`, `qa-app`, `qa-cli`, `dev-web`, `dev-backend`, `dev-app`, `po-pm`
   and `ux-ui` (each where you had it), and `/plugin install qa@onscope`, `dev@onscope`, `product@onscope`, then
   reloads the plugins. dev-ops, media, invest, gemini-review and orca-bridge are unchanged.
2. **Old `--role` names keep working.** `--role qa-web`, `qa-backend`, `qa-app`, `qa-cli`, `dev-web`, `dev-backend`,
   `dev-app`, `po-pm` and `ux-ui` read the new plugin (or the old one, on a machine that has only that), so no script
   or habit has to change at once; the start line says how to move. Use `--role qa`, `--role dev` and `--role product`
   from now on.
3. **Settings files:** a file that turns the old plugins on or off (`enabledPlugins`, `qa-web@onscope` and the like)
   names `qa@onscope`, `dev@onscope` or `product@onscope` instead.
4. **A worker still running under an old role** finishes its task before the old plugins are uninstalled, or is ended
   and started again.
5. **Running workers need `--rebrief`.** `skills/master/brief.md` changes in two places: the gh-rule line and its
   pointers (#1041), and the skill line, which now names `product:product`, `dev:dev` and `qa:qa` (#1042). After
   updating, the master runs `worker.mjs --rebrief all`.

`rules/rules.md` changes only its version header.

Plugin versions: onscope 0.4.27; new `qa` 0.5.0, `dev` 0.2.0, `product` 0.2.0, left as their PRs set them. Beside the
nine removed role plugins, no other plugin's files changed since v0.4.26 (`git diff --name-only v0.4.26 origin/main --
plugins`: only qa, dev, product and the nine removed folders), so media 0.1.1, dev-ops, invest, gemini-review and
orca-bridge keep their versions.

## Changes

### Role plugins
- **qa (#1045).** See above; marketplace, README and CREDITS list `qa` in place of the four.
- **dev (#1044).** See above.
- **product (#1043).** See above.

### Broker, approvals and the master
- **Merged roles in the master (#1042).** See above; `docs/formats.md` names the merged roles.
- **Master `--ask` (#1040; #1031).** See above; `docs/formats.md`'s `--ask` entry says a held question is recorded too.

### Worker brief
- **gh writes (#1041).** See above.

## Known issues
- Stale old role names remain in files outside the merge PRs' scope: `plugins/dev-ops/onscope-role.md` (names dev-web
  and dev-backend workers) and the `slot.mjs` header in dev, dev-ops and qa.
- `plugins/product/LICENSE` (moved unchanged from po-pm) names an adapted `skills/dev-backend/references/discipline.md`
  that the plugin does not ship.

## Release checks
- No hook or guard file changed since v0.4.26 (`git diff --name-only v0.4.26 origin/main -- hooks scripts` prints
  nothing), so no guard replay was run.
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Golden: see the PR (the master's full run on the PR head).
