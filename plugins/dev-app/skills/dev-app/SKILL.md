---
name: dev-app
description: Use this skill before writing or changing the client code of a mobile or desktop app - Flutter/Dart, React Native or Expo, SwiftUI, Kotlin/Jetpack Compose, and Electron, Tauri or Flutter desktop - even when the user never says "app" - a screen, navigation or a deep link; state; calling the API from the app; offline use and local storage; storing a token securely; push or local notifications; asking for a permission (camera, location, notifications); Sign in with Google or Apple, or account deletion; accessibility, VoiceOver, TalkBack and large text; unit, widget or component tests and integration tests on a simulator or emulator; build numbers, signing, TestFlight, Play internal or closed testing and store review; or an app bug from QA. Builds from the acceptance criteria in qa/requirements.md and the design contract, test first, one vertical slice at a time, and finishes on the repo's own format, analyze and test checks. Thai asks too - ทำหน้าจอแอป, เพิ่มหน้าใน Flutter, แอปมือถือ, เก็บ token ในแอป, ทำ push notification, ขอสิทธิ์กล้อง, ล็อกอินด้วย Google/Apple, แอปใช้งาน offline, ตัวหนังสือใหญ่แล้วล้น, ส่งขึ้น TestFlight, ส่งแอปขึ้น Play Store, แก้บั๊กในแอป. Not for web pages in a browser, server endpoints or databases, or CI and deploy pipelines.
---

# dev-app

Build the client side of a native or cross-platform app, proven by tests, one screen at a time, against the API's contract and the design contract. The server is the dev-backend role's; CI, signing secrets in CI, and deploy are the dev-ops role's; a web page in a browser is dev-web's. The scripts are at `${CLAUDE_PLUGIN_ROOT}/scripts/app.mjs`, run from the app's repo root; each prints JSON.

Store rules and SDK minimums change every year. The ones this skill relies on were read on 2026-11-18: uploads to App Store Connect need Xcode 26, and Play needs `targetSdk` 36. Check [research.md](references/research.md) for a line older than six months before giving release advice.

## 1. Know what "done" means

Read `qa/requirements.md` (format: [formats.md](../../formats.md)). Pick the acceptance criteria (`AC<n>.<m>`) this task covers and say them back in one line.
- **No file, or no criterion for this task:** ask the user what the screen must do, in their words, and turn the answer into criteria that name the screen and what the user sees or can do. Write them into `qa/requirements.md` and build after their yes: QA tests against that file, so a criterion only in your head is one nobody checks.
- **Done when** every criterion you build has an id you can name in a test title.

## 2. Read the two contracts

- **The design contract** (from the ux-ui role, where the repo has one: tokens, components with every state, copy): build each screen's states as it names them (loading, empty, error, content, offline). Without one, ask for each state the criterion needs.
- **The API contract** (OpenAPI, GraphQL or `.proto`, from dev-backend): the client calls only what it describes. A field the app needs and the contract lacks is a request to dev-backend, named in your report, not a guess.

## 3. Plan vertical slices

One slice = one criterion working from the screen through its view model and repository to the API (a fake service in tests), small enough to finish in one sitting. The first slice is the thinnest screen that runs end to end; never every screen's layout first. Facing a question reading cannot answer (does this plugin work on both platforms, is this list fast enough)? Prototype first: [discipline.md](references/discipline.md#prototype).

## 4. Each slice: test first at an agreed seam

1. Name the seam (a widget or component test with a fake repository, a view-model unit test, an integration test on a simulator) and what it will not catch.
2. Write one failing test titled with the criterion (`AC1.3 shows the error and Retry loads again`). Run it; see it fail for the right reason.
3. Write the least code that passes. Run it green.
4. For each new screen, add: each state the criterion names (loading, empty, error with retry), and one accessibility test: labels and tap targets of 48x48 dp and 44x44 pt, at 200% text with no overflow ([stacks.md](references/stacks.md#accessibility-and-large-text)). Refactor with everything green.

Done when the slice's criteria and the earlier tests pass. Seams and what to fake: [discipline.md](references/discipline.md#tests). Before the first slice that touches a part of the platform, read its section in [stacks.md](references/stacks.md): screens and state, calling the API, offline and local storage, secure token storage, sign-in with Google and Apple, notifications and permissions, deep links, accessibility, the tests per stack, builds and signing, the stores, and desktop. Each step there is tagged with its dated source in [research.md](references/research.md); open that only to check a step. Where the user has the skills, use them for depth: `test-driven-development`, `react-native-best-practices`, `react-navigation`, `swiftui-pro`, `testing-setup`, `android-permissions-security`, `play-policy-insights`, `asc-submission-health`, and Expo's and Firebase's plugins.

## 5. The platform parts that bite later

These are hard to change after release, so check each one against [stacks.md](references/stacks.md) when the slice touches it:
- **Tokens** live in the Keychain or a Keystore-backed store, never in preferences, AsyncStorage or a log; sign-out clears them.
- **Sign-in** runs through the system (Credential Manager, ASWebAuthenticationSession, Custom Tabs), never a web view; the server checks the token. An iOS app with a social login offers Sign in with Apple; an app with accounts lets people delete theirs in the app.
- **Permissions** are asked in context, after the user taps something that needs them, and the app still works on a no.
- **No secret and no cleartext** in a release build.
- **A store release** has a rising build number, a store build (not an ad hoc or debug one), a privacy manifest and Data safety form that match the SDKs, native libraries built for 16 KB pages on Android, and time for TestFlight review or Play's closed test. Signing keys and store credentials stay out of the repo: they are dev-ops' to keep in CI.

## 6. Fix QA's bug reports

Run `app.mjs bugs` to list the reports in `qa/bugs/` and whether each regression test is still marked to fail. For each open one naming an app criterion: run its regression `test` with the expected-to-fail mark removed and see it fail; fix the app until it passes unmarked; then remove only the mark and set `status: fixed` in the same commit. QA's assertions and titles stay as written. A test you believe is wrong keeps its mark: tell the user which line and why; QA decides.

## 7. Finish

Run `app.mjs check`. For Flutter or Dart it runs `dart format` (as a check), `flutter analyze` and `flutter test`; for React Native or Expo, the repo's lint, typecheck and test scripts. Done when it exits 0 with `"ok": true`. Exit 3 means no test ran, so write the tests first; exit 2 means a native stack it does not automate (Swift or Xcode, Gradle), so run its checks by hand, as [stacks.md](references/stacks.md#tests-per-stack) lists, and report each one. In a git repo the format step charges only the lines changed since the branch's base and names them: format those lines alone, never a whole file, so the PR carries no reflow of lines you did not change (a deleted line counts the lines on both sides of it). A failing step is fixed in the code; the lint rules, the analyzer config and the tests stay as strict as you found them. Integration tests on a simulator or emulator are not part of the check: run them when the slice touches a main flow, and say in your report which ran and on what device.

Hand off in one line: the PR, the criteria built (ids), the bugs set fixed, how far the proof reached (tests, a build, a device, the store) and on what device, and anything the server (dev-backend) or the pipeline (dev-ops) still needs.
