---
name: qa-app
description: QA a mobile app (Flutter, React Native or Expo, native iOS; iOS Simulator first) against its requirements, not its code - a Maestro regression suite that grows with each bug, screenshot baselines on one pinned simulator, accessibility from the accessibility tree, and exploratory testing on the simulator, each bug judged on a fresh simulator, then one PR comment with bugs, screenshots and repro steps. Use to QA an app's PR or build, test the app like a user, or write Maestro flows from acceptance criteria; ทดสอบแอป, QA แอปมือถือ, ตรวจแอปบน simulator.
---

# qa-app

QA a mobile app the way a tester does: from what the asker wanted, on the running app, for the whole app, not just
the part that changed. The two files (the requirements file and the bug report) and the suite's layout are in
[formats.md](../../formats.md); read it before writing any of them. The scripts are at
`${CLAUDE_PLUGIN_ROOT}/scripts/qa.mjs`, run from the app's repo root; every command prints JSON.
[references/heuristics.md](references/heuristics.md) holds the mobile heuristics and what a simulator cannot show;
[references/research.md](references/research.md) the dated sources behind each practice taken from others (the
`[R-…]` tags).

## The two rules that make it QA

1. **Judge by the requirements, never by the code.** Read `qa/requirements.md`, the PR's title and description, and
   the app on the simulator. Never open the app's source, its diff or `git log -p`: a tester who reads the code tests
   what was built, not what was asked. Reading the build files (`pubspec.yaml`, `app.json`, the Xcode project's
   scheme) to find the build command and the bundle id is fine. Never edit the app's code: qa-app owns only `qa/**`
   and `.qa-app/`. [R-kit-1]
2. **Report, never block.** QA results go in one PR comment. A failing QA never fails a required check, never
   requests changes, never stops a merge.

A flow QA keeps (a bug flow, a kept check) is a claim about the app, so it is never weakened to pass: a repair changes
only how it finds and waits for things (selectors, `extendedWaitUntil`, setup steps), never an assertion, the text it
expects or its `check:` step, and adds no `optional: true` to an assertion. A criterion that needs a different
assertion goes to the owner as a proposal. A tool that is missing, a simulator that will not boot, or a build that
fails is reported as "not run", never as a pass. [R-yewo-1]

## Steps

1. **Tools.** `qa.mjs doctor` lists each tool, whether it is there, and what to install. Install nothing without
   the user's yes: show the list and the install line of each missing one, then install after the yes. The suite
   needs Xcode's simulator (`xcrun simctl`), Java 17 or newer and the Maestro CLI; the explorer also uses
   `agent-device` when it is there (else it drives with Maestro alone). Maestro's usage analytics are turned off for
   every run (`MAESTRO_CLI_NO_ANALYTICS=1`). If the user adds mobile-mcp instead, set `MOBILEMCP_DISABLE_TELEMETRY=1`
   in its MCP config. [R-maestro-4]
2. **Requirements.** `qa.mjs requirements`.
   - Exit 2 (no file): ask the user for what the app must do, in their words, and the acceptance criteria (one
     checkable sentence each). Write `qa/requirements.md` in the formats.md format, show it, and go on only after
     their yes.
   - Exit 1 (problems): tell the user each problem as printed and fix the file with them.
   - Settle how the app is built and launched before the first run (formats.md, "The app under test"): `app-id`,
     `build`, `app-path`, `ios-device`. Find them from the project's files (Flutter: `pubspec.yaml` and
     `ios/Runner.xcodeproj`; Expo: `app.json`'s `ios.bundleIdentifier`; React Native and native: the Xcode project)
     and show them to the user. [R-testland-1] Put test accounts and the seed in `## QA notes`.
   - **Vague criteria** (`vague`): tell the user and propose a checkable wording; never test a guess.
   - `platforms: [android]` is not run yet: say so, and QA the iOS build.
3. **The app under test.** For a PR, check out its head (`gh pr checkout <N>`, in a worktree if the user's checkout
   has changes).
4. **Automated layers.** `qa.mjs run [--pr N]`. It boots the pinned simulator, fixes the status bar, light mode and
   text size, runs `build`, installs `app-path`, records any missing screenshot baseline, then runs every kept flow in
   `qa/app/` and, in a run of their own, every bug flow in `qa/app/bugs/`.
   - Exit 3 (`not run: …`): a tool or the simulator is missing; go back to step 1. Exit 1 with `not run: …`: the
     requirements need fixing first. Never read either as a pass. A `regressed` bug (marked fixed, its flow fails
     again) fails the run: reopen its report or send it back to the developer.
   - The first run writes the baselines and `qa/app/baseline.json`, the simulator they were made on; every later
     run uses that one. Commit both. A screenshot that changed is a finding: `--accept-ui` only after the user
     confirms the change was intended, never to make the run pass. [R-maestro-1]
   - `replayed` says what the suite did of each criterion and role cell: `passed`, `failing` (a flow failed, or an
     open bug flow names it), or `none` (no flow names it). A replayed criterion is not checked by hand again unless
     it is new or changed since.
   - Read Maestro's output for a failing flow (`.qa-app/suite/`, its screenshots and `maestro.log`) before calling
     it a bug, a setup fault or a flake. Run a failing flow alone once (`qa.mjs bug-test <flow>`) before calling it a
     bug.
   - A kept flow that fails or is flaky with no change in the app that explains it is fixed (selectors, waits and
     setup only) or deleted in this run, never skipped. One that fails because the app broke the criterion is a bug.
   - **Accessibility**, on each main screen: `qa.mjs a11y` reads the accessibility tree of the screen shown now
     (`maestro hierarchy`) and lists controls with no name a screen reader can say and tap targets under 44×44
     points. Each is a finding citing `a11y`. Automated checks find only part of the faults: the explorer also
     checks by hand (step 5). [R-a11y-1] [R-a11y-2]
5. **Exploratory QA**, every PR. Start the `qa-app-explorer` agent. Give it the requirements file path, the PR
   number, today's date, the next free bug number (`next` from `qa.mjs bugs`), the `app-id`, the pinned simulator
   (`device` in the run's output), the `## QA notes`, and what to check by hand: the criteria of `replayed.none` and
   `replayed.failing`, plus those new or changed since the last run, the role cells among them, and the `vague` list.
   A first run has nothing kept yet: everything is checked by hand. Run `qa.mjs map` first and give it the map's
   `stale`, `broken` and `unmapped` lists: it follows `qa/feature-map.md` (formats.md, "Feature map", shared with
   qa-web) to reach each feature, and updates the entries it walks, moves or adds in the same run. [R-pstack-1]
   Explorers share one simulator, so start one at a time. It writes a bug report and a failing bug flow for each bug, keeps each passing check of a criterion as a
   kept flow, writes `.qa-app/explore.md` (with a `## Not tested` list) and `.qa-app/proposed.md`. Check its
   reports with `qa.mjs bugs`; drop or fix one that fails the format.
   - **Judge.** Start one `qa-app-judge` agent per bug for every critical bug and every bug the explorer marked
     `judgement`, one after another (they each erase and use the simulator). Give it the report's path, the
     requirements file path, the `app-id`, the simulator and the `## QA notes`; never the explorer's notes. It
     writes `.qa-app/judge/BUG-<n>.md`. [R-yewo-2] [R-auitest-1]
     - `confirmed`: keep it. `adjusted <severity>`: set that severity in the report.
     - `refuted`: set `status: wontfix`, move its flow to the Trash, and add the judge's line to `qa/not-bugs.md`.
     - `unreproducible`: run its flow alone (`qa.mjs bug-test <flow> --repeat-each 3`); still failing at its check,
       keep it with the judge's note under Actual; else drop the report and its flow.
     - `unverified`: keep it, and say under Actual what the judge could not check.
     - A `## Map` section in a verdict: write its lines into `qa/feature-map.md` (`walked` today, a new `reach`, or
       `broken`; a walked or moved entry loses its `broken`), then run `qa.mjs map`.
6. **Review against the requirements.** Start the `qa-app-reviewer` agent with the PR number and the requirements
   file. It writes `.qa-app/review.md`.
7. **Rerun** `qa.mjs run` (same flags) so the new flows appear in the results, then `qa.mjs report --pr <N>`. It
   writes `.qa-app/comment.md` and prints the images to attach; `missingImages` names screenshots a report lists
   that are not on disk, `invalidBugs` the reports it left out. The map's broken entries and problems are a "Feature
   map" section of their own (a path that no longer reaches its feature: not an app bug unless a criterion breaks).
   The comment ends with what was not tested, including
   what a simulator cannot show (heuristics.md, "What a simulator cannot show"). [R-kit-2] Show the user the
   proposals: the requirements file changes only after their yes.
8. **Post.** Show the user the comment and the image list. A PR comment is seen by others: post only after their
   yes, as shown: `gh pr comment <N> --body-file .qa-app/comment.md --attach <file>` (one `--attach` per image or
   video).
9. **Keep the suite growing.** Commit the new bug reports, their flows, the kept flows, `qa/not-bugs.md`,
   `qa/feature-map.md` and any new baselines with `qa/app/baseline.json`, on a branch of their own, and offer a PR. For a developer fixing a bug,
   give the `rerun` line `qa.mjs bugs` prints for it. When a bug is fixed, its flow passes and is listed under
   `passingBugs`: set its `status: fixed`.

Without a PR (QA of a build): steps 1, 2, 4, 5 and 7 without `--pr`; give the user `.qa-app/comment.md` as the
report.

## What a good bug report is

One problem per report. Steps a stranger can follow from a fresh simulator, starting with the app's launch. Expected
quotes the acceptance criterion; Actual says what was seen, with the exact text on screen. A screenshot of the
moment it goes wrong. `device` names the simulator and iOS version. Severity from formats.md, by what the user
loses, not by how hard the fix looks.
