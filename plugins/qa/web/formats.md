# qa-web file formats (version 1)

Two files carry work between roles: the **requirements file** (who asks for the work writes it; the developer
builds from it; QA tests against it) and the **bug report** (QA writes it; the developer fixes from it). Any tool
or plugin may read and write them; nothing else is needed to hand work over. `scripts/qa.mjs requirements` and
`scripts/qa.mjs bugs` check a file against this page; `bugs` also checks that each id matches its file name and is used once, and prints the next free number.

Both are Markdown with a small front matter block between `---` lines. Front matter is a flat list of
`key: value` lines; a list is `[a, b, c]`; `#` starts a comment. Nothing else of YAML is read.

## Requirements file: `qa/requirements.md`

**One file per feature** (optional): `qa/requirements/<feature>.md` files are read together with `qa/requirements.md` as one set, so two feature branches add criteria without a conflict. Each starts with the front matter `qa-web: 1` and nothing else there (the run settings stay in `qa/requirements.md`), holds its own `## R<n>` stories, and takes ids no other file of the set uses (an id in two files, struck or not, is an error naming both). One `## Roles` table in the whole set. A `.md` file in a subfolder, or ending `.MD` in another case, is not read and is reported by name; dot files are left alone. Two branches that take the same id still merge cleanly: what reads the whole set (`requirements`, a check of every file, a later branch that changes the set) names both files, while a check of changed files only, on the merged default branch, passes.

```markdown
---
qa-web: 1                      # format version, required
app: A booking app for a small practice
url: http://localhost:3000     # the local dev server's address (default http://localhost:3000)
start: npm run dev             # how to start it (default: the package.json "dev" script, then "start")
pages: [/, /book, /login]      # pages the UI checks visit (default [/])
---

# Requirements

## R1 Book an appointment
> "Patients book a slot without calling us." (the owner, 2026-11-16)

- AC1.1 A signed-out visitor sees the open slots of the next 7 days on /book.
- AC1.2 Choosing a slot and entering a name and phone number confirms the booking and shows a booking number.
- AC1.3 A booking with no phone number is refused with a message next to the phone field.

## R2 Sign in
- AC2.1 …

## Roles
| Action | admin | staff | patient |
|---|---|---|---|
| P1 refund a payment | yes | no | no |
| P2 see every booking | yes | yes | no |
```

- **A requirement** is a `## R<n> <title>` heading. Under it, quote the asker's own words (`>`) when there are any:
  QA tests what was asked, not what was built.
- **An acceptance criterion** is a list line `- AC<n>.<m> <one checkable sentence>`, numbered under its
  requirement. A leading checkbox (`- [ ] AC1.1 …`, `- [x] AC1.1 …`) is allowed and ignored.
- **Ids are stable.** Never renumber; a dropped criterion is struck (`- ~~AC1.4 …~~`) and skipped.
- **Tests name the criteria they check** in their title, such as `test('AC1.2 booking shows a number', …)`. That
  is how QA knows which criteria have no test yet.
- **Kept checks.** A check QA did by hand that passed, tied to a criterion no test names yet, is kept as a spec in
  the repo's regression suite (its Playwright `testDir`, else `qa/e2e/`), named after the criterion
  (`e2e/ac1.2-booking-number.spec.ts`) with the criterion id first in its title. A QA run replays the suite first
  and checks by hand only the criteria no passing test names and those new or changed since the last run. Clicks
  tied to no criterion are not kept. A kept check that fails or is flaky with no change on the site is fixed or
  deleted, never skipped (`test.skip`, `test.fixme`, more retries); one that fails because the site broke its
  criterion is a bug.
- **Accessibility** faults break no listed criterion: cite `criteria: [a11y]`, a site-wide id for WCAG A and AA
  faults that needs no line in the requirements file. The automated checks find only part of them (axe finds about
  half by count); the rest are found by hand, by keyboard and by reading what a control is called.
- **Known not-bugs** (`qa/not-bugs.md`, optional): one list line per finding that looked wrong and was judged right,
  so no later run raises it again: what is seen, then why it is right, with the date and who said so:
  `- /book shows no slots on Sundays: the practice is closed then (the owner, 2026-11-16).` QA reads it before
  exploring; a rejected bug report (`status: wontfix`) adds its line here.
- **A criterion is checkable**: it names what a person sees or can do, with numbers where there are any ("shows the
  booking number within 2 seconds", not "is fast"). `qa.mjs requirements` lists under `vague` the criteria with a
  word no test can check (fast, easy, user-friendly, properly …); the file still reads clean. QA never guesses what a
  vague or missing criterion means: it proposes a wording (below, "Proposed criteria").
- **`## Roles`** (optional): who may do what, as a table. The first column is an action with its own id (`P<n>`,
  stable like a criterion's), one column per role (one word each, as the test accounts in `## QA notes` are named),
  each cell `yes` (the role may) or `no` (the role is refused: the control is absent, or the server answers no when
  asked directly), as in the example above. Every cell is checked on its own, allowed and refused alike: a cell's id is the action and the role,
  `P1/staff`, and a test names it in its title like a criterion (`test('P1/staff cannot refund a payment', …)`); a
  bug names it in `criteria`. Cells count with the criteria in `replayed` and in "no test yet". An action that a role
  may do only on its own records is two actions ("P3 cancel own booking", "P4 cancel another patient's booking").
- **`## QA notes`** (optional): what a tester needs and cannot learn from the site, such as the server's
  environment, the seed data, the sign-in flow and test accounts (one per role in `## Roles`). Test accounts only,
  never a real password or secret: put those in the env file `env-file:` names.
- **Proposed criteria** (`.qa-web/proposed.md`, written by QA, read by whoever owns the requirements): one list
  line per proposal, the id it would take and the wording, marked `(new)` for behaviour no criterion covers or
  `(reworded)` for a vague one, then why: `- AC1.4 (new) A refund larger than the amount paid is refused with a
  message. Seen: the form takes any amount.` The report shows them; nothing is added to the requirements file
  until its owner agrees.
- Everything else in the file (notes, tables, pictures) is kept and read by people, not by the scripts.

### How QA runs (optional front matter keys)

| Key | Example | What it does |
|---|---|---|
| `auth` | `e2e/auth.setup.ts` or `setup` | Signs in before the UI checks and the bug tests: a setup file, or the name of a project in the repo's Playwright config. |
| `storage-state` | `e2e/.auth/user.json` | The signed-in state that setup saves; the UI checks and bug tests start from it. Needs `auth`. |
| `env` | `[TZ=UTC, FILES=local]` | Environment for Playwright and the server it starts, over the shell's. A value with a comma is quoted: `["IDS=a,b"]`. |
| `env-file` | `[.env]` | Env files read first, under the shell's environment and `env`. |
| `test` | `npm run e2e --` | The repo's own command that runs `playwright test`; qa-web adds its arguments after it, so whatever the command sets up is there. Without it, qa-web runs Playwright itself. |
| `mask` | `[.today, "/app .queue"]` | Covered in every screenshot: a selector for every page, or `"/page selector"` for one page. Content marked `data-qa-web-mask` is covered too. |
| `hide` | `["/app .now-line"]` | Made invisible (`visibility: hidden`, its space kept) in every screenshot, written like `mask`; the selectors are CSS. For content whose place changes from run to run, such as a line the server draws at the real time: a mask is a box drawn where the element is, so a moving element moves the box and the page differs, while a hidden one leaves nothing to compare and what is around it is still compared. Needs Playwright 1.41 or newer. |
| `ui-tolerance` | `0.01` | The share of a screenshot's pixels that may differ from its baseline before the check fails (0 to 0.1; default 0, any pixel). For pages whose text renders a little differently from run to run; a bigger share would let a real change pass. |
| `clock` | `2026-01-15T09:00:00` | The browser's clock is fixed at this time, so dates the page prints stay the same. |
| `values` | `e2e/.seed.json` | A JSON file of values for pages with an id: `pages: ["/customers/{customer.id}"]` reads `customer.id` from it (else from the environment) when the test runs. |
| `ui` | `off` | `off` turns qa-web's UI checks off: screenshots, accessibility, fit to the screen, script errors, and the performance and security looks, which run in the same spec. The report says each was not run and why. Default `on`. With `off`, leave out `pages`; `mask`, `hide`, `clock` and `ui-tolerance` are then unused. See "Pages that need mocks" below. |
| `bug-tests` | `own` | Where bugs' regression tests live. `own` (default): `qa/bugs/`, run only by qa-web, never by the repo's suite or its CI. `tagged`: the repo's e2e folder with `@qa-bug` in the title; the repo's CI must `--grep-invert @qa-bug` or it fails on every open bug. `expected-fail`: the repo's e2e folder marked `test.fail()`, so the suite stays green and turns red when a bug is fixed until the mark is removed; the layout of qa-web 1 (`e2e/bug-<n>-*.spec.ts` marked `test.fail()`) is this one, and the repo's own config must pick those files up. An open bug whose test runs in no project is named in the run (`notRun`) and the comment. |

Paths are from the repo root and stay inside it. Lists can also be written as a `key:` line followed by `- item` lines.

**Pages that need mocks.** The UI checks open each page in `pages` as it is, with no `page.route` mocks: whatever the
browser fetches goes to the real address. A page whose data comes from a service the repo's own suite mocks
(`page.route`, a local stand-in, a server that refuses outside hosts) would reach the live service, or fail on the
guard as server errors, and its baseline would hold live data. Choose one:
- Leave such pages out of `pages`, and keep the UI checks for the pages that need no mocks.
- When the service's address comes from the environment, point it at a local stand-in with `env:` or `env-file:`.
- When every page needs mocks, `ui: off`, and keep the pages' screenshots (`toHaveScreenshot`) and accessibility checks
  in the repo's own e2e specs, after their own route setup: qa-web runs them as the regression suite.

`start` and `test` are commands taken from this file and run with a shell, and `auth` runs a setup file from the repo. Run qa-web only on a branch whose requirements file you trust, never on an untrusted outside pull request.

### What a run keeps under `.qa-web/`

- **`history.jsonl`**: one JSON line per run (date, commit, PR, tests passed of those that ran, the flaky ones, the
  criteria and role cells no test names). A run again on the same commit and PR replaces its line; the last 100 are
  kept; a run that only rewrote baselines adds none. The report's **Trend** compares the newest line with the one
  before: pass rate (bug tests, expected-to-fail tests, baselines and skips left out), flaky tests, and checks with no test. Keep the file
  where runs share it (a CI cache, or committed) for the trend to reach across machines.
- **Optional layers** (`layers` in `run.json`): **performance** runs only when the repo already has `lighthouse`
  installed (qa-web never installs it: ask the user before `npm i -D lighthouse`) and fails a page whose Lighthouse
  performance score is under 50. **security** runs only against an https address, so a preview deploy (a local dev
  server lacks the headers its host adds), and looks at each page's own response: `X-Content-Type-Options: nosniff`,
  framing refused (`X-Frame-Options` or CSP `frame-ancestors`), `Strict-Transport-Security`, and cookies whose name
  looks like a session (holding sess, or a part sid, auth, token or jwt; a CSRF token is left out) set HttpOnly and
  Secure. Lighthouse gets the run's sign-in (its cookies and localStorage), so a signed-in page is measured signed in. The report says why a layer did not run.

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
qa-web-bug: 1                  # format version, required
id: BUG-3                      # required, unique in the repo
title: A booking with no phone number is confirmed   # required
severity: high                 # required: critical | high | medium | low
status: open                   # required: open | fixed | wontfix
criteria: [AC1.3]              # the criteria it breaks; [] when it breaks none (say why under Actual)
found: 2026-11-16              # date found
pr: 42                         # the pull request it was found on, when there is one
url: http://localhost:3000/book
viewport: mobile               # desktop | mobile
test: qa/bugs/BUG-3-no-phone.qa.ts   # the regression test that now guards it
screenshots: [qa/bugs/BUG-3-1.png]
video: qa/bugs/BUG-3.webm      # optional: a short recording, for a flow a still cannot show
---

## Steps
1. Open /book signed out.
2. Choose the first open slot, enter a name, leave the phone empty.
3. Press Book.

## Expected
The booking is refused with a message next to the phone field (AC1.3).

## Actual
The booking is confirmed with booking number 1042.
```

- **Required:** the five front matter keys marked required, and the three sections Steps (a numbered list),
  Expected and Actual.
- **Severity:** critical = data loss, security, or the main flow cannot be done; high = a criterion fails;
  medium = works with a workaround, or a clear accessibility fault; low = cosmetic.
- **One bug, one file.** The developer sets `status: fixed` in the fix; QA confirms it on the next run.
- **Every bug gets a regression test**, titled with the bug id and the criterion
  (`BUG-3 AC1.3 refuses a booking with no phone`), so it can never come back unseen. The test is written before
  the report: `qa.mjs bugs` refuses a report whose `test` file is not in the tree, and prints `rerun`, the line
  that runs it with qa-web's config and settings (a bare `playwright test <file>` does not). Where it lives follows
  `bug-tests:`; by default `qa/bugs/BUG-<n>-<slug>.qa.ts` beside its report. Steps shared by several tests go in
  `qa/bugs/fixtures.ts` once and are imported after; it is only added to, never rewritten.
- **Evidence.** A screenshot of the moment it goes wrong; a `video` (one `.webm` or `.mp4` file in the repo, short:
  GitHub takes 10 MB on a free plan) only when the fault is in a movement or a sequence. A failing test's Playwright
  trace is not committed: the run lists it under `traces`, read with `npx playwright show-trace <file>`.
- **The test's assertion of the bug sits in a step named `check`**: `await test.step('check', async () => { … })`.
  qa-web then tells a test that fails at its check (the bug is there) from one that fails before it (its setup
  broke, often on data another test changed). The test makes the records it changes itself rather than using the
  shared seed, and waits for the page, not for the shape of an id.
