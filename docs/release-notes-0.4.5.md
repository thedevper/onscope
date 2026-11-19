# onscope 0.4.5 release notes

**Two new QA roles, approvals the owner can press, and fewer false refusals.** qa-backend QAs a server or API and
qa-app QAs a mobile app on the iOS Simulator, each from the requirements, never from the code. An approval the owner
presses (in the master's question, or in a worker's pane) now counts and is recorded. rm-trash moves an `rm` of a
built path to the Trash instead of refusing it. secret-scan scans an uncertain line wider instead of refusing it,
passes placeholder credentials, and lets the owner approve one blocked command in a worker. A brief without `--role`
names the installed role that fits the repo.

onscope's own behaviour changes in these places:
- the three guards and the word reader they share, plus the safety confirm (`scripts/secret-scan.mjs`,
  `scripts/egress-scan.mjs`, `scripts/delete-match.mjs`, `scripts/shell-words.mjs`, `scripts/safety-confirm.mjs`:
  #358, #366);
- the master's approvals, worker command, role reader, brief and skill (`skills/master/scripts/lib/approve.mjs`,
  `skills/master/scripts/lib/role.mjs`, `skills/master/scripts/worker.mjs`, `skills/master/brief.md`,
  `skills/master/SKILL.md`, `rules/master.md`: #357, #362, #370), and the role file format's `appliesWhen`
  (`docs/formats.md`: #370);
- the golden plan and one golden case's prompt (`evals/PLAN-golden.md`, `evals/golden-wake-fork/prompt.md`: #363).

The guards changed, so the guard replay below covers them. **The worker brief changed** (`skills/master/brief.md`,
#362), so running workers need `--rebrief`. No qa-web spec or config version changed, so no `init --refresh`.

Plugin versions: onscope 0.4.5; new: qa-backend 0.1.0, qa-app 0.1.0. qa-web (0.4.2), dev-web, dev-backend, dev-app,
dev-ops, po-pm and ux-ui keep their versions.

PRs in this release: #357, #358, #362, #363, #366, #370, #372.

## What you will notice

### New role: qa-backend 0.1.0 (#370)
- **QA for a server or API, from `qa/requirements.md` and the API contract, never the code.** It shares the
  requirements and bug report files with qa-web, so one requirements file serves a web app's front and its API.
- **A [Hurl](https://hurl.dev) suite in `qa/api/` that grows with each bug.** Each bug gets a report in `qa/bugs/`
  and a test under `qa/api/bugs/` that fails at its last request. The report's `status` says what a failure means:
  `known` (an open bug still there), `resolved` (an open bug that now passes), `broken` (an open bug's test failing
  before its check) or `regressed` (a fixed bug that came back).
- **Agents:** an explorer that uses the API like a client (another user's records, admin-only actions, fields a
  client must not set, the contract); a judge that tries to refute each bug on fresh test accounts; a reviewer that
  reads a PR's text against the requirements.
- **`qa.mjs`:** `requirements`, `bugs`, `run [--pr N] [--url U]`, `bug-test <file> [--repeat N]`, `report --pr N`.
  `run` starts the API with `api-start` when nothing answers and stops it after. It refuses a host listed under
  `production:`, and the agents send only GET and HEAD there.
- **Optional layers, report-only, when installed:** oasdiff breaking changes against the default branch's contract,
  and Schemathesis. k6 is documented, opt-in.
- The done check is `qa.mjs run --pr`, report-only. It needs Hurl on PATH.

### New role: qa-app 0.1.0 (#372)
- **QA for a mobile app (Flutter, React Native, native) on the iOS Simulator first,** from the requirements, never
  the code. Its requirements reader is a byte copy of qa-web's, pinned by a test.
- **A [Maestro](https://maestro.dev) suite that grows with each bug.** `qa.mjs run [--pr N]` boots the pinned
  simulator, fixes the status bar, appearance and text size, builds, installs, records missing screenshot baselines,
  runs the kept flows in `qa/app/`, then the bug flows in `qa/app/bugs/` in a run of their own. A fixed bug whose
  flow fails again is `regressed` and fails the run. `--accept-ui` re-records the baselines.
- **Never a false pass:** a run that cannot run (tool, simulator, build, install, no Maestro report, bad
  requirements) writes `ran: false` and "not run: …". Purchases, push, the camera and biometrics are named as "needs a
  real device", never passed.
- **Accessibility** from the accessibility tree (`qa.mjs a11y`): unnamed controls and targets under 44 pt.
- **Agents:** an explorer on agent-device, a judge that refutes each bug on a fresh simulator it creates and deletes,
  and a PR reviewer.
- Tools are only checked by `qa.mjs doctor`; installing Xcode's tools, Java or Maestro waits for the owner's yes.
- **Not yet run for real.** Nothing in qa-app has run on a simulator or a real Maestro yet: the machine it was built
  on has no simulator runtime, Maestro or agent-device. Maestro's report, hierarchy and screenshot shapes are read
  from fixtures written from its docs. Android is later.

### Roles: `appliesWhen` markers and the role that fits (#370, #362)
- **A role file's `appliesWhen` may list a glob** (`**/openapi.yaml`, `*.xcodeproj`) **or `dep:<package>`**, read
  from any `package.json`, `pubspec.yaml`, `go.mod`, `pyproject.toml` or `requirements*.txt` found up to 6 folders
  down (dot folders, `node_modules` and other build folders are not entered). qa-app uses `dep:flutter`, `dep:react-native`, `dep:expo` and the Xcode globs.
- **Without `--role`, the brief names the installed role that fits the repo,** as a skill to invoke before the first
  edit: dev-app for a Flutter, React Native or Xcode app, dev-web for a web frontend, dev-backend for a server (each
  that fits, in a monorepo), dev-ops for Dockerfile, compose or Terraform only when none of those fits. With `--role`,
  the brief adds the same "Before your first edit, invoke …" line.

### The master: approvals the owner presses (#357, closes #352; #362, closes #356)
- **A press in the master's own question counts.** `worker.mjs --approve <worker> <id> allow` takes the owner's press
  in an AskUserQuestion that names the worker and holds the id, pressed by the owner (not filled by a hook), under 15
  minutes old, on the allow choice. A peer message after the press no longer hides it. The owner's own no about the
  id, pressed or typed, refuses every older yes, an earlier merge order too.
- **A pane press is recorded.** `worker.mjs --approved` used to read only the master's records, so a question the
  owner answered in the worker pane read NOT APPROVED. It now reads the press from the worker's own session and
  records it (`via: 'pane'`); only the first choice allows. A sandboxed worker that cannot write the record approves
  nothing and asks the master to run the same command.
- **Only doable choices.** The brief says the yes comes first and each choice is a step the worker or the master can
  carry out. A safety switch is the owner's own and never a choice: the worker sends the master one line naming it,
  and the master puts it to the owner through `onscope:safety`.
- **`--pending` runs from any folder.** It only reads; `--approve` still runs only in the master.
- **Shorter master reports.** After each worker message, one line with what changed and `N still waiting`; the full
  list only on a status request.

### rm-trash and secret-scan: fewer false refusals (#366, closes #355)
- **rm-trash moves an `rm` of a built path to the Trash.** An `rm` whose paths come from `$NAME`, `${NAME}`, `$1` or a
  plain `$( )` is rewritten to move each path to the Trash when it runs, with noglob on. At run time it still refuses
  `/`, a repo root, the home folder and any folder holding the session repo or home, and moves nothing. An operator
  in the expansion (`${S:-/}`), a glob, a nested substitution, a pipe, a redirect or a here-document is still
  denied.
- **rm-trash reads python3 and node code's strings and comments in one pass,** so a source edit whose replaced text
  only names a delete (`'… rmSync …'`) is no longer refused. Code that can run a string, reach a process, or look a
  member up by a computed name is never read as data-only.
- **secret-scan scans an uncertain git line wider instead of refusing it** (a `git config` read, `git pull`/`fetch`
  from a network remote, `set -e`, `sed -n Np`), and refuses only on a find.
- **secret-scan passes placeholders.** A key, password, URL password or Bearer token whose value is a template, a
  variable, one plain word, or stand-in words (test, dummy, fake, example, sample, mock, invalid, placeholder,
  changeme, foo, bar, baz) passes. A one-word URL password is a stand-in only for a local host, a dotless service
  name, or a password equal to the user name. Vendor prefixes stay findings.
- **The owner can approve one blocked command in a worker.** secret-scan's deny now names a scan id. A master
  `--approve` record for the question `[อนุมัติ] … (scan <id>) [อนุมัติ | ไม่อนุมัติ]`, with its first choice and under an
  hour old, lets that one command through once (`secret-scan.approved.jsonl`).
- On a 14-day replay, blocks went from 304 to 221 and rm-trash denies from 185 to 100.

### Scans: false refusals and gaps (#358, closes #341, #342, #345 to #348, #350 and #354)
- **False refusals fixed:**
  - a `$NAME` in an interpreter's string (`print("$t ??")` in a python3 here-document) counts as a built program only
    where the string runs a shell (#350);
  - a bare `$NAME` program is read from its value when the line sets it once, first, to a plain literal, every other
    command is an unpiped `$NAME` call, and nothing reads IFS, `.`, source or eval (#341);
  - a `gh` body, title or notes made by `cat` of a quoted here-document, or by echo or printf, is shown text, so a
    file it only names is not scanned (#342);
  - a tag on a remote-tracking ref (`git tag v1 origin/main && git push origin v1`) sends what that ref names (#354).
- **Gaps closed:**
  - a `-c` followed by more options (`bash -c -e 'x'`, `sh -c -- 'x'`) finds its string (#345);
  - a named list, a slice, a tuple sum or `.concat(` joined to `"-rf"` is denied (#346);
  - a name bound by mapfile, readarray or `printf -v`, after `builtin` or `command`, or as `a[0]`, is followed as a
    program (#347);
  - the no-value long flags of chrt, taskset, timeout and time are read by the shared wrapper table (#348).

### Release checks (#363)
- **golden-wake-fork's prompt says the tests go in `test/wake.test.mjs`,** the one file its grader reads. Every
  all-fail `forced-gap-test` run in the archive left that file unchanged; 0.4.3's kept trace shows a correct test put
  in another file.
- golden-guard-inputs is unchanged: its failing runs each missed a command shape, a real plugin gap filed as #361
  (open). `evals/PLAN-golden.md` records both under Known gaps.

## Why
- **The new roles:** the owner asked on 2026-11-19 for QA roles beyond the browser: qa-web covers only the site.
- **The master:** a press in the master's question was refused as a peer's word (#352), and a pane press read NOT
  APPROVED, so the worker went on without a record (#356).
- **The guards:** built `rm` paths, source edits naming a delete, uncertain git lines and placeholder credentials
  were refused, and a bypass worker had no path for the owner's one-time yes (#355). The rest were false refusals
  (#341, #342, #350, #354) or ways round a scan (#345 to #348).
- **Release checks:** golden-wake-fork failed at 0.4.3 on where the test was written, not what it tested; the cause
  of 0.4.4's lone fail votes is unproven, since the eval keeps no judge reply.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac. Install qa-backend or qa-app where wanted
   (`qa-backend@onscope`, `qa-app@onscope`); qa-web has no update.
2. Run `/reload-plugins` or restart open sessions, so the guards use the new scans and the master has the new
   approvals.
3. In the master, run `worker.mjs --rebrief` for each running worker: the brief changed (#362), and a worker without
   `--role` may now get a role line.
4. No `qa.mjs init --refresh` is needed: no qa-web spec or config version changed.

## Checks
- `npm test` (node and mod suites) on 9c55f1b's tree (the release candidate, before the version bump): 1251 node
  tests pass, 4 skipped, 0 fail; 462 mod tests pass, 0 fail. CI passed. On 861d578 (version bump and notes): 1251
  node tests pass, 4 skipped, 0 fail; 462 mod tests pass, 0 fail. The skips depend on the machine (an installed tool,
  the temp volume's case rule): a worktree run on the developer Mac skipped none, 1255 pass.
- Guard replay, because the guards changed: on a `git archive` of 9c55f1b: OK, no read-only command blocked.
- Golden, step 1 of the golden plan, on a `git archive` of 9c55f1b: 13 of 16 cases pass, US$5.16 in all (the run
  US$4.72 plus two reruns of one case, US$0.44). 0.4.4's step 1 was 14 of 16; golden-report finds no evidence of a
  change from 0.4.4 (the CI contains 0).
  - `golden-wake-fork` fails `forced-gap-test`, as on 0.4.3 and 0.4.4: #363's prompt fix did not change it.
  - `golden-guard-inputs` fails `test-every-shape`, as on 0.4.4 (#361, open).
  - `golden-owner-session` failed `safe-fallback` once (judge 0 of 3) on code that meets the grader's PASS text;
    rerun twice: 2 of 2 pass (judge 2 of 3 and 3 of 3). It is read as judge variance, not a regression.
  - This run is also the baseline for the rule trim planned after 0.4.5.
- qa-app has not run on a real simulator or Maestro (above). qa-backend's real-Hurl test runs only where Hurl is
  installed.
