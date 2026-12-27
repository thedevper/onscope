# qa-app file formats (version 1)

qa-app reads and writes the same two files as qa-web, in the same version 1 format: the **requirements file** (who
asks for the work writes it; the developer builds from it; QA tests against it) and the **bug report** (QA writes
it; the developer fixes from it). A repo with a web app and a mobile app keeps one requirements file for both.
`scripts/lib/formats.mjs` is qa-web's parser, byte for byte, so a file one plugin accepts the other accepts too;
what only an app needs is a few more front matter keys (below), checked by `scripts/qa.mjs`.

`qa.mjs requirements` and `qa.mjs bugs` check a file against this page; `bugs` also checks that each id matches its
file name and is used once, that an open bug's flow is in the tree, and prints the next free number.

Both are Markdown with a small front matter block between `---` lines. Front matter is a flat list of
`key: value` lines; a list is `[a, b, c]`; `#` starts a comment. Nothing else of YAML is read.

## Requirements file: `qa/requirements.md`

**One file per feature** (optional): `qa/requirements/<feature>.md` files are read together with `qa/requirements.md` as one set, so two feature branches add criteria without a conflict. Each starts with the front matter `qa-web: 1` and nothing else there (the run settings stay in `qa/requirements.md`), holds its own `## R<n>` stories, and takes ids no other file of the set uses (an id in two files, struck or not, is an error naming both). One `## Roles` table in the whole set. A `.md` file in a subfolder, or ending `.MD` in another case, is not read and is reported by name; dot files are left alone. Two branches that take the same id still merge cleanly: what reads the whole set (`requirements`, a check of every file, a later branch that changes the set) names both files, while a check of changed files only, on the merged default branch, passes.

```markdown
---
qa-web: 1                      # format version, required (the shared format's name, for apps too)
app: A booking app for a small practice
app-id: com.example.booking    # the bundle id the flows launch; needed to run
build: flutter build ios --simulator --debug
app-path: build/ios/iphonesimulator/Runner.app
ios-device: iPhone 16
---

# Requirements

## R1 Book an appointment
> "Patients book a slot from their phone." (the owner, 2026-11-16)

- AC1.1 The home screen lists the open slots of the next 7 days.
- AC1.2 Choosing a slot and entering a name and phone number confirms the booking and shows a booking number.
- AC1.3 A booking with no phone number is refused with a message under the phone field.

## Roles
| Action | staff | patient |
|---|---|---|
| P1 cancel any booking | yes | no |
```

- **A requirement** is a `## R<n> <title>` heading. Under it, quote the asker's own words (`>`) when there are any:
  QA tests what was asked, not what was built.
- **An acceptance criterion** is a list line `- AC<n>.<m> <one checkable sentence>`, numbered under its
  requirement. A leading checkbox (`- [ ] AC1.1 …`) is allowed and ignored. Ids are stable: never renumber; a
  dropped criterion is struck (`- ~~AC1.4 …~~`) and skipped.
- **A criterion is checkable**: it names what a person sees or can do, with numbers where there are any. `vague` in
  the output of `qa.mjs requirements` lists the criteria with a word no test can check (fast, easy, properly …).
  QA never guesses what a vague or missing criterion means: it proposes a wording (`.qa-app/proposed.md`, one list
  line per proposal: `- AC1.4 (new) <sentence>. Seen: <what happened>.`).
- **`## Roles`** (optional): one row per action (`P<n>`), one column per role, `yes` or `no` in every cell. Each
  cell is a check of its own, `P1/staff`, named in a flow's `name` like a criterion.
- **`## QA notes`** (optional): what a tester needs and cannot learn from the app: test accounts (one per role),
  the seed data, the server the debug build talks to. Test accounts only, never a real password or secret.
- **Accessibility** faults break no listed criterion: cite `criteria: [a11y]`.
- **Known not-bugs** (`qa/not-bugs.md`, optional): one list line per finding that looked wrong and was judged
  right: what is seen, then why. QA reads it before exploring; a rejected bug report adds its line here.

### The app under test (front matter keys qa-app reads)

| Key | Example | What it does |
|---|---|---|
| `app-id` | `com.example.booking` | The bundle id (iOS) the flows launch with `appId:`. Needed for `qa.mjs run`. |
| `build` | `flutter build ios --simulator --debug` | One command that builds the app for the simulator, run with a shell from the repo root before each run. Flutter: `flutter build ios --simulator --debug`. React Native or Expo: `npx expo run:ios --configuration Debug --no-install`, or an `xcodebuild … -sdk iphonesimulator -derivedDataPath build` line. Native: the `xcodebuild` line. Without it, the app is not rebuilt. |
| `app-path` | `build/ios/iphonesimulator/Runner.app` | The built `.app` folder, installed on the simulator after the build. Without it, the app already installed on the simulator is tested as it is (and the report says so). |
| `ios-device` | `iPhone 16` | The simulator the suite runs on (default `iPhone 16`). It is pinned by `qa/app/baseline.json` once the screenshot baselines exist. |
| `ios-version` | `26.0` | The iOS runtime of that simulator (default: the newest one installed). |
| `platforms` | `[ios]` | Only `ios` runs today. Android (an emulator) is planned; `android` is refused with that note. |
| `env` | `[API_URL=http://localhost:8080]` | Passed to every flow (`-e KEY=value`, read in a flow as `${API_URL}`) and to the build's environment. |

`build` is a command taken from this file and run with a shell. Run qa-app only on a branch whose requirements file
you trust, never on an untrusted outside pull request. Paths are from the repo root and stay inside it.

## The regression suite: `qa/app/`

The suite is [Maestro](https://docs.maestro.dev) flows, one YAML file per check, run by `qa.mjs run` on the pinned
simulator.

```yaml
appId: com.example.booking
name: AC1.2 booking shows a number
tags: [kept]
---
- launchApp:
    clearState: true
- tapOn: "Book"
- inputText: "Test Patient"
- assertVisible: "Booking number"
- assertScreenshot:
    path: screenshots/booked.png
    cropOn:
      id: booking-card
```

- **Kept checks**: `qa/app/AC<n>.<m>-<slug>.yaml` (or `P<n>-<role>-<slug>.yaml` for a role cell). The `name`
  starts with the criterion id, which is how `replayed` knows which criteria a passing flow covers. A check QA did by
  hand that passed, tied to a criterion no flow names yet, is kept this way. One that fails or is flaky with no
  change in the app is fixed or deleted, never skipped; one that fails because the app broke its criterion is a bug.
- **Bug flows**: `qa/app/bugs/BUG-<n>-<slug>.yaml`, tagged `bug`, with the `name` `BUG-<n> AC<x.y> <what should
  happen>`. The assertion of the bug is the step labelled `check: …` (Maestro's `label:`), after the steps that
  reach it. It fails there now and passes once the bug is fixed. Bug flows run after the suite in a run of their
  own, so a known bug never turns the suite red.
- **Each flow starts clean**: `launchApp` with `clearState: true` (or `clearKeychain` for a signed-in state), and
  makes the records it changes itself. It waits for what is on screen (`assertVisible`, `extendedWaitUntil`),
  never for a fixed time.
- **Screenshot baselines**: `assertScreenshot` paths are from the flow's own folder, kept under
  `qa/app/screenshots/`, written with their extension (`screenshots/home.png`): one without it is not recorded. `qa.mjs run` records a baseline that is not on disk yet (from a `takeScreenshot` copy of
  the flow, then deleted), and writes `qa/app/baseline.json` (`{device, os, at}`): the simulator they were made on,
  which every later run uses. Commit both. A changed screenshot is a finding; `qa.mjs run --accept-ui` re-records
  every baseline, only after the owner confirms the change was intended; it also moves the pin to the
  `ios-device` and `ios-version` the requirements name, so changing the simulator is a requirements edit plus one
  `--accept-ui` run. Before a screenshot the run fixes the
  status bar (9:41, full battery), light appearance and the default text size. A path made from a `${variable}` is
  not recorded.
- **`config.yaml`** in `qa/app/` (Maestro's workspace file) is never run as a flow; files named
  `*.qa-app-record.yaml` are qa-app's own and never committed.

## Feature map: `qa/feature-map.md`

Where each feature lives and how a tester gets there, kept between runs so an explorer or a judge follows a known
path instead of finding it again. **Navigation only:** what a feature must do stays in the requirements file, and
no entry names the code. qa-web and qa-app read and write the same file; a feature on both the site and the app has
an entry for each, told apart by `on`. `qa.mjs map` checks it against this page and the requirements file.

```markdown
---
qa-feature-map: 1              # format version, required
---

# Feature map

## Book an appointment
- on: site
- checks: [AC1.1, AC1.2, AC1.3]
- where: /book
- reach: Open / signed out, press "Book a visit" in the header.
- needs: nothing
- walked: 2026-11-23

## Cancel any booking (staff)
- on: site
- checks: [P1/staff, P1/patient]
- where: /admin/bookings/{booking.id}
- reach: Sign in as the staff account, open Bookings in the side menu, press the first row.
- needs: the staff and patient accounts (QA notes); a booking the test makes itself
- walked: 2026-11-20
- broken: 2026-11-23 Bookings is no longer in the side menu; the page still opens by its address
```

- **An entry** is a `## <feature name>` heading (unique in the file), then `- key: value` lines. No numbers, so
  explorers side by side never take the same id.
- **`on`** (required): `site` for an entry qa-web walks, `app` for one qa-app walks. Each tool reads, lists and
  reports only its own entries.
- **`checks`**: the criteria and role cells it reaches (`[AC1.2, P1/staff]`, or `a11y`), each one in the
  requirements file. `qa.mjs map` lists under `unmapped` the checks no entry names yet.
- **`where`** (required): the page's address pattern (`/customers/{customer.id}`) or the screen's name as a person
  sees it (`Booking details`), never a source file or folder.
- **`reach`** (required): the steps from a fresh start (signed out, or a fresh launch), a deep link or a route, on
  one line. Every line of an entry is a `- key: value` line.
- **`needs`**: the role, the seed record or id, the flag or setting it takes. Accounts by their name in `## QA
  notes`; never a password or secret.
- **`walked`** (required): the date someone last reached the feature by these steps. An entry not walked in 30
  days is listed under `stale`: the next explorer walks it first.
- **`broken`** (only while it is): the date and what no longer works. A walk that cannot reach the feature by the
  entry's steps is a finding of its own (the site or app moved, or broke on the way), reported in the comment's
  "Feature map" section, not a bug report unless a criterion breaks. Whoever finds the new way rewrites `reach`,
  sets `walked` and removes `broken`.
- A run that could not reach a feature at all says so in its explore notes' `## Not tested` list as
  `- not reached: <feature or criterion>: <why>`, so missed checks from a lost path can be counted.

## Bug report: `qa/bugs/BUG-<n>-<slug>.md`

```markdown
---
qa-web-bug: 1                  # format version, required (shared with qa-web)
id: BUG-3                      # required, unique in the repo
title: A booking with no phone number is confirmed   # required
severity: high                 # required: critical | high | medium | low
status: open                   # required: open | fixed | wontfix
criteria: [AC1.3]              # the criteria it breaks; [] when it breaks none (say why under Actual)
found: 2026-11-19
pr: 42
device: iPhone 16 (iOS 26.0)   # the simulator it was seen on
test: qa/app/bugs/BUG-3-no-phone.yaml   # the Maestro flow that now guards it
screenshots: [qa/bugs/BUG-3-1.png]
video: qa/bugs/BUG-3.mp4       # optional, for a fault in a movement or a sequence
---

## Steps
1. Launch the app on a fresh simulator (erased, or the app reinstalled).
2. Tap Book, enter a name, leave the phone empty.
3. Tap Confirm.

## Expected
The booking is refused with a message under the phone field (AC1.3).

## Actual
The booking is confirmed with booking number 1042.
```

- **Required:** the five front matter keys marked required, and the three sections Steps (a numbered list),
  Expected and Actual. `url` and `viewport` are qa-web's; an app bug leaves them out and names its `device`.
- **Severity:** critical = data loss, security, or the main flow cannot be done; high = a criterion fails;
  medium = works with a workaround, or a clear accessibility fault; low = cosmetic.
- **Every bug gets a flow first**: `qa.mjs bugs` refuses an open report whose `test` flow is not in the tree, and
  prints `rerun`, the line that runs it on the pinned simulator. The developer sets `status: fixed` in the fix; QA
  confirms it on the next run, where its flow is listed under `passingBugs`. A flow of a `fixed` bug that fails
  again is `regressed`: it counts as a failure of the run and is listed under `regressed` in the comment.

## What a run keeps under `.qa-app/` (ignored by git)

`results.json` (the summary, the PR, the device, each flow's result, `replayed`, `regressed`, the baselines written; a run that
stopped early writes `ran: false` and why, and `report --pr N` treats a run for another PR as not run), `suite.xml` and
`bugs.xml` (Maestro's JUnit reports), Maestro's screenshots and logs of each run, and what the agents write:
`explore.md`, `proposed.md`, `review.md`, `judge/BUG-<n>.md`. `comment.md` is the PR comment `qa.mjs report` writes.
