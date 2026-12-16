# App: mobile and desktop clients

Scope: the client side of a native or cross-platform app (Flutter/Dart, React Native or Expo, SwiftUI, Kotlin/Jetpack Compose; Electron, Tauri or Flutter desktop). The server is the backend surface's; CI, signing secrets in CI and deploy are the dev-ops role's; a web page in a browser is the web surface's. The scripts are at `${CLAUDE_PLUGIN_ROOT}/scripts/app.mjs`, run from the app's repo root; each prints JSON.

Store rules and SDK minimums change every year. The ones relied on here were read on 2026-11-18: uploads to App Store Connect need Xcode 26, and Play needs `targetSdk` 36. Check [app-research.md](app-research.md) for a line older than six months before giving release advice.

**Read the two contracts.** The design contract (from the ux-ui role, where the repo has one: tokens, components with every state, copy): build each screen's states as it names them (loading, empty, error, content, offline); without one, ask for each state the criterion needs. The API contract (OpenAPI, GraphQL or `.proto`, from the backend surface): the client calls only what it describes. A field the app needs and the contract lacks is a request to the backend, named in your report, not a guess. A question reading cannot answer (does this plugin work on both platforms, is this list fast enough) is prototyped first: [discipline.md](discipline.md#prototype).

**Per-screen tests.** Seams: a widget or component test with a fake repository, a view-model unit test, an integration test on a simulator. For each new screen, add a test for each state the criterion names (loading, empty, error with retry), and one accessibility test: labels and tap targets of 48x48 dp and 44x44 pt, at 200% text with no overflow ([Accessibility and large text](#accessibility-and-large-text)). Before the first slice that touches a part of the platform, read its section below.

**The platform parts that bite later.** These are hard to change after release, so check each one against its section below when the slice touches it:
1. **Tokens** live in the Keychain or a Keystore-backed store, never in preferences, AsyncStorage or a log; sign-out clears them.
2. **Sign-in** runs through the system (Credential Manager, ASWebAuthenticationSession, Custom Tabs), never a web view; the server checks the token. An iOS app with a social login offers Sign in with Apple; an app with accounts lets people delete theirs in the app.
3. **Permissions** are asked in context, after the user taps something that needs them, and the app still works on a no.
4. **No secret and no cleartext** in a release build.
5. **A store release** has a rising build number, a store build (not an ad hoc or debug one), a privacy manifest and Data safety form that match the SDKs, native libraries built for 16 KB pages on Android, and time for TestFlight review or Play's closed test. Signing keys and store credentials stay out of the repo: they are dev-ops' to keep in CI.

An upload, a submission, a TestFlight or Play track change and anything that signs a build waits for the user's yes.

**QA's bugs.** `app.mjs bugs` lists the reports in `qa/bugs/` and whether each regression test is still marked to fail.

**Finish.** Run `app.mjs check`. For Flutter or Dart it runs `dart format` (as a check), `flutter analyze` and `flutter test`; for React Native or Expo, the repo's lint, typecheck and test scripts. Exit 0 with `"ok": true` is done; exit 1, a step failed: fix the code it names; exit 3, no test ran: write the tests first; exit 2, a native stack it does not automate (Swift or Xcode, Gradle): run its checks by hand as [Tests per stack](#tests-per-stack) lists and report each one. In a git repo the format step charges only the lines changed since the branch's base (of the default-branch refs that exist, the one nearest HEAD, so a branch cut from `develop` is charged against `develop`; `app.mjs check --base <ref>` names it) and names them: format those lines alone, never a whole file, so the PR carries no reflow of lines you did not change (a deleted line counts the lines on both sides of it). Integration tests on a simulator or emulator are not part of the check: run them when the slice touches a main flow, and name in the report which ran and on what device.

Hand off in one line: the PR, the criteria built (ids), the bugs set fixed, how far the proof reached (tests, a build, a device, the store) and on what device, and anything the server (backend) or the pipeline (dev-ops) still needs.

Where the user has them installed, use these skills for depth: `test-driven-development`, `react-native-best-practices`, `react-navigation`, `swiftui-pro`, `testing-setup`, `android-permissions-security`, `play-policy-insights`, `asc-submission-health`, and Expo's and Firebase's plugins.

## Review questions (app)

1. Tokens and secrets: is every token, password and personal record kept in the Keychain or a Keystore-backed store (flutter_secure_storage, expo-secure-store), never in preferences, AsyncStorage, a plain file or a log, cleared on sign-out, and is no API secret or signing key in the app's code, config or repo?
2. Sign-in: does sign-in run through the system (Credential Manager, ASWebAuthenticationSession, Custom Tabs), never an embedded web view, send the ID token to the server to verify rather than trust it in the app, offer Sign in with Apple beside another social login on iOS, and let a user delete the account in the app?
3. Permissions: is each permission asked only when the user does something that needs it, with a purpose text that says why, and does the app keep working when the answer is no or 'not now'?
4. Screen states: does each new or changed screen handle loading, empty, error with a retry, and offline as the design contract names them, with a test for each, and never show a blank screen or a raw exception?
5. Accessibility: does every tappable element have a label and a target of at least 48x48 dp (Android) and 44x44 pt (iOS), meet text contrast, and is there a test at 200% text that shows no overflow or clipped text?
6. API use: does the app call only what the API contract describes, with timeouts, no cleartext HTTP in release, and no business rule (price, permission, limit) decided only on the client?
7. Offline and data: are local writes kept until the server has them (a queue or a synchronized flag), is a schema change to the local database migrated rather than dropped, and does a sync conflict follow a stated rule?
8. Release readiness: does a change that adds an SDK, a permission or a data type update the privacy manifest, the Data safety form and the permission texts, raise the build number, keep native libraries 16 KB aligned for Android, and leave signing keys and store credentials out of the repo?
9. Tests at the right seam: is each criterion proven by a widget or component test with a fake repository (not a real network call), is any golden test pinned to one platform, and does the report say which integration tests ran on which simulator or emulator and what was only checked by hand?

# Platform steps

Read the project files first (`pubspec.yaml`, `package.json` with `expo` or `react-native`, `Package.swift` or an `.xcodeproj`, `build.gradle.kts`) and the framework's major version: they decide which steps apply. Where a named skill is installed, use it for the depth this page leaves out; this page says what must be true, the skill says how, and this page wins where the two differ. Each practice ends with its source tag in [app-research.md](app-research.md) (dated); read that file only to check a step or when the installed major version is newer than the one researched.

## Screens, navigation and state
- **Three layers, one direction:** a screen (view) shows state and forwards taps; its view model (a Riverpod or Bloc notifier, a ViewModel, an `@Observable` model, a hook or store) holds that screen's state; a repository owns one kind of data (cache, retries, errors) and calls services that wrap the API or a platform plugin. A screen never calls HTTP itself. [R-arch-1]
- **Every screen is a route with a name** the app can open from a link, a notification or a test: GoRouter or the repo's router in Flutter, file routes in `src/app` with Expo Router (helpers live outside `src/app`), a NavigationStack path in SwiftUI, Navigation Compose routes on Android. [R-arch-3]
- **SwiftUI state and navigation:** `@Observable` models held in `@State` and passed with `.environment`, `@Bindable` for bindings to a model the view does not own (not `ObservableObject` on iOS 17+); a `NavigationStack` bound to a path array, with value links, so a deep link or a restore edits the path. [R-arch-5] [R-arch-6] [R-arch-7]
- **Compose state and navigation:** state hoisted to its lowest common owner, a ViewModel exposing `StateFlow` collected with `collectAsStateWithLifecycle()`; type-safe `@Serializable` routes (Navigation 2.8+) read with `toRoute()`, not string routes. [R-arch-8] [R-arch-9] [R-arch-10]
- **Each screen has all its states** from the design contract: loading, empty, error with a retry, content, and offline when the screen works offline. A test covers each state the criterion names. [R-arch-1] [R-test-1]

## Calling the API
- **The API's contract file is the source** (OpenAPI, GraphQL or `.proto`, owned by the backend surface): generate or hand-write the client from it and never invent a field. [R-arch-1]
- **The client survives a bad network:** a timeout on every call, retries only for idempotent requests, an error the screen can show, and the access token refreshed once on 401 before the user is signed out. [R-arch-1] [R-arch-2]
- **React Native with TanStack Query:** wire `onlineManager` to NetInfo or `expo-network` and `focusManager` to AppState, or nothing refetches on reconnect or return to the app; a screen regaining focus refetches with `useFocusEffect`. [R-arch-11]
- **HTTPS only.** No cleartext in the release build: Android's network security config keeps cleartext off (a local dev server goes in `debug-overrides` or a debug-only manifest), and iOS keeps App Transport Security on; an ATS exception needs a reason App Review will accept. [R-net-1] [R-net-2] [R-store-1]
- **No secret in the app,** obfuscated or not: API keys that must stay secret live on the server, and the app gets short-lived tokens from it. [R-rel-9] [R-store-1]

## Offline and local storage
- **Decide per screen whether it works offline,** from the criterion. Offline-first reads show the local copy at once and update from the server; offline writes are stored with a `synchronized` flag and sent by a background sync that checks connectivity first. [R-arch-2]
- **Local data by size:** settings and small values in DataStore (Android) or the platform's preferences; lists and relations in a database (Room, Drift or sqflite, SwiftData or Core Data, expo-sqlite). DataStore and preferences are not encrypted. [R-arch-4] [R-store-4]
- **Expo:** `expo-sqlite` for data, and its `kv-store` in place of AsyncStorage for small values; neither is encrypted unless SQLCipher is switched on in its config plugin, which needs a new build. [R-off-1]
- **SwiftData:** `@Model` classes, one `modelContainer` at the top of the app, `@Query` in views; mark what must not be saved `@Transient`. [R-off-2] [R-off-3]
- **Sensitive data never in plain storage:** no token, password or personal record in SharedPreferences, UserDefaults, AsyncStorage, a plain file or a log. [R-store-6] [R-store-1]

## Secure token storage
- **Tokens go in the platform's secure store:** the Keychain on iOS and macOS, a Keystore-backed key on Android. In Flutter, `flutter_secure_storage`; in Expo, `expo-secure-store` (values over about 2 KB may be refused: keep a token, not a profile). [R-store-1] [R-store-5] [R-store-7]
- **Android: not EncryptedSharedPreferences.** Jetpack security-crypto is deprecated; use the Android Keystore directly (AES-GCM, 256-bit) or DataStore with `datastore-tink`. [R-store-2] [R-store-3] [R-store-4]
- **Backups and uninstall:** a restored backup can hold values whose Keystore key is gone, so exclude the secure store's files from Auto Backup (or turn backup off); iOS Keychain items survive an uninstall, so clear them on the first launch of a fresh install when that matters. [R-store-7] [R-store-5]
- **Clear on sign-out:** sign-out deletes the tokens and the user's cached data, and on the next launch the app starts signed out. [R-store-1] [R-auth-7]

## Sign-in with Google and Apple
- **Through the system, never a web view:** OAuth runs in the system browser or an in-app browser tab (ASWebAuthenticationSession, Custom Tabs) with PKCE, redirecting to a claimed HTTPS link or the app's scheme. A login form in an embedded WebView is refused by Google and unsafe. [R-auth-1]
- **Google on Android uses Credential Manager:** `GetGoogleIdOption` (authorized accounts first, then all accounts, with a nonce) or `GetSignInWithGoogleOption` behind a button; scopes for Google APIs are asked separately with AuthorizationClient. The legacy Google Sign-In library is deprecated. Flutter's and Expo's Google sign-in packages wrap it in their current majors. [R-auth-2] [R-auth-3] [R-auth-4]
- **Google in Flutter (google_sign_in 7.x) and on iOS:** await `GoogleSignIn.instance.initialize()` once, then `authenticate()`; scopes and server auth codes come from `authorizationClient`, a separate step. On iOS, `GIDClientID` and the reversed client ID URL scheme go in Info.plist, `GIDServerClientID` when the server checks the ID token. [R-auth-8] [R-auth-9]
- **The server checks the token:** the app sends the ID token (or the authorization code) to the API, which validates it and returns the app's own session; the app never trusts a token it decoded itself. [R-auth-3] [R-auth-1]
- **Sign in with Apple when the App Store needs it:** an iOS app whose main account is a social login (Google, Facebook) must also offer an equivalent private login, in practice Sign in with Apple, unless an exception in guideline 4.8 applies; that option collects only name and email and lets the user hide the email. [R-auth-5] [R-auth-10]
- **Account deletion in the app:** an app that lets people create an account lets them delete it from inside the app, easy to find in account settings, deleting the account record and not only deactivating it. With Sign in with Apple, the server revokes the user's tokens, and the app returns to signed out and clears its Keychain items. [R-auth-5] [R-auth-6] [R-auth-7]

## Push and local notifications, permissions
- **Ask in context, not at launch:** request notification permission after the user does something that needs it, with a screen saying why; Android 13+ starts with notifications off and iOS shows its prompt once. iOS provisional authorization delivers quietly without a prompt. [R-push-3] [R-push-5]
- **Every permission the same way:** ask only when the feature is used, show a rationale only when the platform says to, and keep the app usable when the user says no (a fallback, and a way to open settings later). Check the current status before relying on it. [R-push-4] [R-push-3]
- **iOS purpose strings:** every protected resource the app or any SDK in it touches has its `NS…UsageDescription` key, or the app exits at the first access and review rejects the build; each string is one sentence naming the feature, with an example, localized. [R-perm-1] [R-perm-2] [R-perm-3]
- **No data access as the price of a feature:** ask consent even for anonymous data, never gate a paid feature on a permission it does not need, and give a way to withdraw. [R-perm-4]
- **Photos on Android through the system photo picker** (`PickVisualMedia`, androidx.activity 1.7+), with no storage permission; Play allows `READ_MEDIA_IMAGES` or `READ_MEDIA_VIDEO` only for apps whose core feature needs broad access. [R-perm-5] [R-perm-6]
- **Device tokens:** register the token with the server after sign-in and on every refresh, with a timestamp; the server sends with FCM HTTP v1 (the legacy API is shut down) and deletes tokens FCM reports as unregistered. Remove the device's token on sign-out. [R-push-1] [R-push-2]
- **APNs:** token-based auth with a `.p8` key (it does not expire; certificates do), and check whether the key is scoped to sandbox or production; FCM on iOS needs that key uploaded in the Firebase console. Register for remote notifications on every launch and send the token; never cache it. [R-push-8] [R-push-9] [R-push-10] [R-push-11]
- **Expo:** test remote push in a development build, since Expo Go on Android has no push from SDK 53; local notifications work in Expo Go. Create the Android notification channel before asking for the token. [R-push-7]
- **Send only what helps:** no ads, nothing the app already shows; a tap opens the screen the notification is about, by its route. [R-push-6] [R-arch-3]

## Deep links
- **Android App Links:** an `autoVerify` intent filter for each host and `/.well-known/assetlinks.json` over HTTPS, with no redirect, naming the package and the SHA-256 of the Play App Signing key from the Play Console (not the local debug key). [R-link-1] [R-rel-7]
- **iOS Universal Links:** the Associated Domains entitlement `applinks:<domain>` and an `apple-app-site-association` file at `/.well-known/`. Firebase Dynamic Links is gone; links that used it move to these two. The `.well-known` files are served by the web side: ask the backend surface or dev-ops for them. [R-link-2]

## Accessibility and large text
- **Every tappable thing has a label and a target** of at least 48x48 dp on Android and 44x44 pt on iOS (WCAG 2.2's 24x24 px is the web floor; the platforms ask more); a custom clickable in Compose sets its own minimum size; text meets contrast. [R-a11y-9] [R-a11y-10] [R-a11y-11] In Flutter, a widget test calls `tester.ensureSemantics()` and checks `meetsGuideline` for both tap-target guidelines, `labeledTapTargetGuideline` and `textContrastGuideline`. [R-a11y-1]
- **Text scales to 200%:** sizes in sp (Android) or Dynamic Type styles (iOS), never a fixed height on a text container; in Flutter use `TextScaler`, not the deprecated `textScaleFactor`, and never clamp scaling to 1.0. [R-a11y-4] [R-a11y-5] [R-a11y-6]
- **At the largest sizes the layout changes, not the text:** rows stack vertically, text wraps instead of truncating, meaningful icons scale too, and the order of information stays the same. [R-a11y-2] [R-a11y-3]
- **A test renders each new screen at 200% text** (`MediaQuery` with `TextScaler.linear(2.0)` in Flutter, `fontScale` in Compose tests, `dynamicTypeSize(.accessibility3)` in SwiftUI previews) and finds no overflow. Then check it by hand with TalkBack and VoiceOver, and on Android with Accessibility Scanner, before the release. [R-a11y-1] [R-a11y-3] [R-a11y-6]
- **React Native:** label controls with `accessibilityLabel` (else the label is the children's text run together) and `role`; leave `allowFontScaling` on and use `maxFontSizeMultiplier` only where the design contract caps a size, never at 1. [R-a11y-7] [R-a11y-8]
- **Compose:** merge a row into one element with `mergeDescendants`, give decorative icons `contentDescription = null`, and turn on `enableAccessibilityChecks()` in UI tests (Compose 1.8+). [R-a11y-12] [R-a11y-13]
- **iOS:** a UI test per screen calls `performAccessibilityAudit()` (Xcode 15+); it sees only what is on screen and does not replace a VoiceOver pass. [R-a11y-14]

## Tests per stack
- **The shape:** many unit tests (view models, repositories with a fake service), a widget or component test for each screen state a criterion names, and a few integration tests for the main flows on a simulator or emulator. [R-test-1]
- **Follow the test stack the repo has:** before adding a test, note its runner, mocking library, dependency injection, screenshot and end-to-end tools, and write the new test in that style; a second runner or mocking library is a cost, not a fix. [R-pa-3]
- **Flutter:** `flutter test` for unit and widget tests (`testWidgets`, `pumpWidget`, `find`, `tap`, `pumpAndSettle`); `integration_test` with `IntegrationTestWidgetsFlutterBinding.ensureInitialized()`, run by `flutter test integration_test` on a booted device. It cannot touch system dialogs (permissions, notifications): those go to Maestro or a manual check. [R-test-1] [R-test-2]
- **Golden tests only on one platform:** fonts render differently across systems and Flutter versions, so a golden made on a Mac fails on Linux CI. Update goldens only on purpose (`--update-goldens`) and look at the diff. [R-test-3]
- **Expo and React Native:** Jest with the `jest-expo` preset and React Native Testing Library (not react-test-renderer); query by role and label, test id last; `userEvent` over `fireEvent`; from SDK 58 `render` is awaited; with fake timers, since a press takes at least 130 ms. [R-test-4] [R-test-5] [R-test-9]
- **SwiftUI:** Swift Testing (`@Test`, `#expect`, `#require`) for logic, `@MainActor` on tests that touch UI state; XCUITest for UI flows; never import Testing into the app target. [R-test-6]
- **Compose:** `createComposeRule`, find nodes by text or content description, `performClick`, `assertIsDisplayed`; run on the JVM with Robolectric where it can, on a device for system UI and WebViews. [R-test-7]
- **End-to-end on a simulator:** Maestro flows in YAML (`launchApp`, `tapOn`, `assertVisible`) work across Flutter, React Native and native apps through the accessibility layer, so a missing label also breaks the flow. Maestro needs Java 17 and does not run on physical iOS devices. [R-test-8] [R-a11y-1]

## Builds and signing
- **Version per upload:** the build number rises on every upload to either store. In Flutter it is `version: <name>+<build>` in `pubspec.yaml` (or `--build-name` and `--build-number`); in Expo, `eas.json` can raise it remotely. [R-rel-8] [R-rel-6]
- **Android signing:** enroll in Play App Signing; the upload keystore and its `key.properties` stay out of git and out of the repo's history; Play wants an app bundle (`flutter build appbundle`, a production EAS profile). [R-rel-7] [R-rel-8]
- **Flutter release builds:** build with `--obfuscate --split-debug-info=<dir>` and keep the symbols per version, or crash stack traces cannot be read. [R-rel-9]
- **Android native code at 16 KB pages:** an app that ships any `.so` (Flutter and React Native apps do) targeting Android 15+ must support 16 KB pages on Play; AGP 8.5.1+ and NDK r28+ do it by default, and `bundletool dump config` shows `PAGE_ALIGNMENT_16K`. Check each native SDK's version too. [R-rel-11]
- **Expo builds:** `eas.json` profiles: development (dev client), preview (internal distribution, an APK), production (store builds). Only a store build can go to TestFlight; EAS internal distribution is ad hoc, not TestFlight internal testing. [R-rel-6]
- **Expo native config:** native changes go in app config and config plugins (`npx expo prebuild` regenerates `ios` and `android`); once those folders are committed, EAS stops prebuilding and config changes stop applying. An EAS Update reaches only builds with the same `runtimeVersion`: use the `fingerprint` policy, and ship a native change as a new build. [R-rel-17] [R-rel-18]
- **Signing secrets are dev-ops':** the certificates, keystores and store API keys live in the CI's secret store; the app's repo holds only the config that reads them. [R-rel-7]

## TestFlight, Play testing and store readiness
- **Current tool and SDK:** uploads to App Store Connect are built with Xcode 26 or later; Play needs `targetSdk` 36 for new apps and updates from 2026-08-31. [R-rel-1] [R-rel-3]
- **TestFlight:** internal testers (up to 100, the team) get a build without review; external testers (up to 10,000) need Beta App Review on a version's first build; builds expire after 90 days. [R-rel-5]
- **An upload is not a release:** a green build or a queued submission proves only the upload; check processing, that testers can install it, and the review state as separate steps. [R-pa-1] [R-rel-5]
- **Play:** internal testing first (up to 100 testers, builds within minutes; internal app sharing, outside the tracks, for a quick debuggable build that can never be released); a personal developer account created after 2023-11-13 needs a closed test with 12 testers opted in for 14 days in a row before production. [R-rel-4] [R-rel-13] [R-rel-14]
- **Privacy manifest and required-reason APIs:** the iOS app ships a `PrivacyInfo.xcprivacy` declaring its data and each required-reason API it calls; update the SDKs on Apple's list (Flutter's own engine and common plugins among them) to versions that ship their manifest. [R-rel-2]
- **Data safety and privacy labels match the app:** list what the app and every SDK in it collect; adding an analytics or crash SDK changes the form. [R-rel-10] [R-rel-2]
- **Account deletion on Play too:** an in-app path and a web link that works without reinstalling, and the Data safety deletion answers filled in, or Play blocks updates. [R-rel-12]
- **What App Review checks first:** a final build with no placeholder, a working demo account with the backend on (2.1), and metadata and screenshots that show the app in use, with new features named in the Notes for Review (2.3). [R-rel-15] [R-rel-16]
- **Before submission, check:** no debuggable build, no cleartext, the account deletion path, Sign in with Apple where 4.8 needs it, permission texts that say why, and the large-text pass. [R-net-1] [R-auth-5] [R-auth-6] [R-a11y-3]
- **Name how far the proof reached:** source read, tests run, build made, run on a device, accepted by the store; the report names the highest level reached, never a higher one. [R-pa-2]

## Desktop (a smaller mode)
- **macOS outside the App Store:** sign with a Developer ID certificate, the hardened runtime and a secure timestamp, notarize with `notarytool` and staple the ticket; Mac App Store builds skip notarization but run sandboxed. [R-desk-1]
- **Flutter macOS entitlements** go in both `DebugProfile.entitlements` and `Release.entitlements`; some need two keys, one for the sandbox and one for the hardened runtime (the microphone: `device.audio-input` and `device.microphone`). [R-desk-2]
- **Electron:** electron-builder notarizes only when the credentials are set and otherwise only warns, so make notarization required in the release config; only `allow-jit` is needed under the hardened runtime. [R-desk-3]
- **Electron renderers:** keep context isolation and the sandbox on (defaults since Electron 12 and 20), never Node.js integration for remote content, and expose only named calls through `contextBridge` in a preload script. [R-desk-4]

Windows and Linux installers are signed in dev-ops' release pipeline; this page has no researched steps for them yet.
