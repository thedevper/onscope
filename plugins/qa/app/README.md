# qa-app

A Claude Code plugin that does QA on a mobile app the way a tester does: Flutter, React Native or native, on the iOS Simulator first. It judges the app against what was asked for: the owner's words, the requirements and the acceptance criteria. It never reads the code or the diff, and it never edits the app. It tests the app on every pull request and reports in one PR comment. That comment never blocks the merge.

It works alone. It needs no other plugin.

## What it checks

| Layer | How |
|---|---|
| Regression suite | [Maestro](https://maestro.dev) flows in `qa/app/`, one or more per acceptance criterion (`AC1.2-<short>.yaml`), each kept from a hand check that passed, so the next run replays it and checks by hand only what is new or changed. |
| Bug flows | One flow per bug found, in `qa/app/bugs/`, failing until the bug is fixed. They run in a run of their own, so a known bug never turns the suite red; the report says which ones now pass. |
| Screenshots | `assertScreenshot` steps in the flows, against baselines recorded on one pinned simulator (`ios-device`, `ios-version` in the requirements) with the status bar, appearance and text size fixed. A baseline is re-recorded only with `--accept-ui`, after the owner says the change was intended. |
| Accessibility | From the accessibility tree: controls without a name, tap targets under 44×44 points, and text at the largest size, checked by the explorer. Apple's in-app audits belong to the app's own UI test target; the report suggests them. |
| Roles | Each cell of the requirements' role table (`P1/staff`), allowed and refused alike, is a check of its own. |
| Exploratory QA | An agent drives the simulator like a person with [agent-device](https://github.com/callstack/agent-device) (or Maestro), guided by mobile heuristics (interrupts, permissions, network, the keyboard, large text, deep links), under an action budget, and writes a bug report and a failing bug flow for each bug. |
| Bug judge | A second agent sees only the report, creates a fresh simulator of its own, and tries to refute the bug there. When the evidence is not enough, the verdict is `unverified`, never a pass. |
| Review | The PR's title, description and commits, read against the requirements; anything only a real device can show is named. |

## What a simulator cannot show

Purchases against the App Store, push notifications from APNs, the camera, Face ID and Touch ID on hardware, and real network, battery and speed. The report lists each one a criterion touches under "Not tested", with "needs a real device"; it is never reported as passing.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install qa@onscope
```

It needs a Mac with Xcode (for `xcrun simctl`), Java 17 or newer and the [Maestro CLI](https://docs.maestro.dev); agent-device (Node 22.12 or newer) is optional, for exploring. qa-app installs none of them: `qa.mjs doctor` says what is missing and the line that installs it, and Claude runs that line only after your yes. Maestro's usage analytics are turned off for every run.

## Use

Say to Claude:
- "QA PR 12 of the app"
- "QA the app against the requirements"
- "Write the acceptance criteria for the booking screen"
- "The new header in PR 12 was intended; accept the new screenshots"

On the first run, qa-app asks for the requirements if neither `qa/requirements.md` nor a file in `qa/requirements/` exists, and writes it with you; the app keys (`app-id`, `build`, `app-path`, the pinned simulator) are in [formats.md](formats.md). Commit `qa/`. Run output goes to `.qa-app/`, which is git-ignored.

## With onscope

qa-app works alone. With onscope installed too, an onscope master can start a QA worker with `--role qa`: [onscope-role.json](../onscope-role.json) declares what that worker's brief gets (the QA rules in [onscope-role.md](../onscope-role.md), the suite run on the PR head as a report-only done-check, review questions, and [recommend.json](../recommend.json)). Without onscope the files are never read.

## Files

- [formats.md](formats.md): the requirements file's app keys, the suite's layout, and the bug report (the same format as qa-web's).
- `skills/qa/SKILL.md` with `skills/qa/references/app.md`: the QA flow.
- `../agents/qa-app-*.md`: the explorer, the bug judge and the requirements reviewer.
- `skills/qa/references/app-*.md`: the mobile heuristics, and the dated research behind each practice taken from others.
- [CREDITS.md](CREDITS.md): whose ideas qa-app uses.
- `scripts/qa.mjs`: the mechanical steps (`requirements`, `bugs`, `doctor`, `run`, `bug-test`, `a11y`, `report`). It uses only Node's standard library plus the tools above.

## License

MIT. Maestro (Apache-2.0, mobile.dev), agent-device (MIT, Callstack) and Xcode's simulator tools (Apple) are used from your own install and are not bundled.
