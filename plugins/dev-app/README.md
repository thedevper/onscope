# dev-app

A Claude Code plugin that builds the client side of mobile and desktop apps the way a careful app developer does: Flutter/Dart, React Native and Expo, SwiftUI and Kotlin/Jetpack Compose first, and Electron, Tauri and Flutter desktop as a smaller mode. It covers screens, navigation and state, calling the API, offline use and local storage, secure token storage, push and local notifications, permissions, Sign in with Google and Apple, accessibility and large text, tests on a simulator or emulator, and builds, signing and store readiness. It builds from the acceptance criteria, test first, one working screen at a time, and is finished only when the repo's own checks pass.

It works alone and needs no other plugin. The server the app calls is [dev-backend](../dev-backend); CI, signing secrets in CI and release pipelines are [dev-ops](../dev-ops); a web page in a browser is [dev-web](../dev-web).

## What it does

| Step | How |
|---|---|
| Know what "done" means | Reads the acceptance criteria in `qa/requirements.md`. With no file, it asks you what the screen must do and writes the criteria with you. |
| Two contracts | Builds each screen's states from the design contract (loading, empty, error, offline) and calls only what the API contract (OpenAPI, GraphQL, `.proto`) describes; a missing field is a request to the backend, not a guess. |
| Vertical slices | Each criterion goes from the screen through its view model and repository to the API, thinnest working screen first. |
| Test first | A failing widget or component test titled with the criterion, with a fake repository, then the least code. Every new screen gets its states and one accessibility test: labels, 48x48 dp and 44x44 pt targets, and 200% text with no overflow. |
| Platform parts | Tokens in the Keychain or Keystore, sign-in through the system (Credential Manager, ASWebAuthenticationSession) with the server checking the token, Sign in with Apple and account deletion where the stores require them, permissions asked in context, push on FCM and APNs, verified App Links and Universal Links, offline writes kept until synced. |
| Stores | A rising build number, store builds, Play App Signing, the privacy manifest and Data safety form, 16 KB pages for native code on Android, the current Xcode and `targetSdk`, TestFlight's review and Play's 14-day closed test planned in; an upload is not a release. |
| Fix QA's bugs | Fixes the app until QA's regression test passes, then removes only its expected-to-fail mark and sets `status: fixed`. |
| Finish | Runs the repo's own checks: `dart format`, `flutter analyze` and `flutter test` for Flutter or Dart; the lint, typecheck and test scripts for React Native or Expo. A test step with no tests counts as none. For Swift or Xcode and Gradle projects it exits 2: run their checks by hand, as `references/stacks.md` lists, and report each one. |

Every step traces to a dated, cited source (Flutter, Expo, Apple and Android documentation, Google Play policy, Google Identity, WCAG 2.2) in `references/research.md`. Where you have them, it hands the depth to the skills `react-native-best-practices`, `swiftui-pro`, `testing-setup` and `test-driven-development` instead of repeating them.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install dev-app@onscope
```

## Use

Say to Claude:
- "Add a tasks screen to the Flutter app" / "เพิ่มหน้ารายการงานในแอป Flutter"
- "Store the login token securely in the app" / "เก็บ token ในแอปให้ปลอดภัย"
- "Add Sign in with Apple and Google" / "ทำล็อกอินด้วย Google กับ Apple"
- "The text overflows at the largest font size" / "ตัวหนังสือใหญ่แล้วล้นจอ"
- "Get the app ready for TestFlight" / "เตรียมส่งแอปขึ้น TestFlight"
- "Fix the open QA bugs in the app"

## With onscope

dev-app works alone. With onscope installed too, an onscope master can start an app worker with `--role dev-app`: [onscope-role.json](onscope-role.json) declares what that worker's brief gets (the skill and the rules in [onscope-role.md](onscope-role.md), the repo's own checks as a done-check that blocks, and review questions on tokens and secrets, sign-in, permissions, screen states, accessibility, API use, offline data, release readiness and test seams). Without onscope the two files are never read.

## Files

- [formats.md](formats.md): the requirements file and bug report shared with qa-web (qa-web's format, version 1), with Dart's `skip:` mark.
- `skills/dev-app/SKILL.md`: the build flow; `references/stacks.md` (screens and state, the API, offline storage, secure tokens, sign-in, notifications and permissions, deep links, accessibility, tests per stack, builds and signing, the stores, desktop, each step tagged with its source), `references/research.md` (the dated, cited sources) and `references/discipline.md` (tests, design, prototype), read when needed.
- `scripts/app.mjs`: `check` (the repo's format, analyze or lint, typecheck and tests for pubspec.yaml and package.json apps) and `bugs` (the reports in `qa/bugs/` and whether each regression test is still marked to fail). Node's standard library only.
- `onscope-role.json`, `onscope-role.md`: the onscope role file and its rules, read only by onscope.

## License

MIT. The build discipline adapts ideas from [mattpocock/skills](https://github.com/mattpocock/skills) (MIT, Matt Pocock); see [CREDITS.md](CREDITS.md).
