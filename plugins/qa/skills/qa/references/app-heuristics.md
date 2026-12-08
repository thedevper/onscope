# Mobile exploratory heuristics

Read by the explorer and the judge. Pick by the criterion's risk; name the one you used in `.qa-app/explore.md`.
The general test heuristics (boundaries, CRUD, follow the data, several users) are the same as on the web; what is
below is what a phone adds.

## Ways in

- **Interrupt.** Send the app to the background in the middle of a flow and bring it back; kill it and relaunch it;
  lock and unlock (`xcrun simctl` has no lock: background and foreground stand in). Does typed text survive? Is a
  half-done payment or booking left in a clear state?
- **Launch states.** A first launch (erased, or the app reinstalled), a launch while signed in, a launch from a
  deep link or a universal link (`xcrun simctl openurl <udid> <url>`), a launch after an update over old data.
- **Permissions.** Each permission the app asks for, granted, refused and refused for good:
  `xcrun simctl privacy <udid> grant|revoke|reset <service> <app-id>` (photos, location, contacts, calendar,
  microphone …). A refused permission must leave the app usable with a way to change it.
- **Network.** No network, a slow one, and one that drops in the middle (macOS Network Link Conditioner, when
  installed; else stop the test server). What does the user see, and does a retry repeat a payment?
- **The keyboard.** Does it cover the field being typed in, or the button that submits? Does Return move to the next
  field or submit? Can the user dismiss it?
- **Size and text.** The smallest phone the app supports and the largest, landscape where the app allows it, and
  the largest text size (`xcrun simctl ui <udid> content_size accessibility-extra-extra-extra-large`): text cut
  off, overlapping, or a button pushed off screen.
- **Dark mode.** `xcrun simctl ui <udid> appearance dark`: text or an icon the same colour as its background.
- **Time and place.** `xcrun simctl location <udid> set <lat>,<lon>` for a location-based criterion; a date at the end
  of a month, a different region and language when the app is localised.
- **Gestures.** Swipe back on a screen with unsaved input, pull to refresh twice, a double tap on a submit button,
  a long press where a menu is expected.
- **Unvisited screens.** Keep a list of the screens reached; before stopping, look for a tab, menu or setting never
  opened. [R-qaos-1]

## Accessibility by hand

`qa.mjs a11y` finds controls with no name and tap targets under 44×44 points on the screen shown now. [R-a11y-2]
By hand: the order a screen reader would read the accessibility tree (top to bottom, the main action reachable),
names that say what a control does ("Delete booking", not "Button" or an icon's file name), state that is only shown
by colour, and the largest text size above. The real audits (`performAccessibilityAudit()` on iOS 17+) run inside
the app's own UI test target, which is the developer's side: when the repo has one, suggest it in the report.
[R-a11y-1]

## When something looks wrong

A finding a criterion covers is a bug of that criterion. One no criterion covers is a proposal: name the oracle
behind it, such as "the same control works differently on another screen" (consistency within the app), "iOS apps
do this otherwise" (the platform's own conventions), "the user loses what they typed" (the user's expectation), or
"it contradicts the app's own text" (its claims).

## What a simulator cannot show

Never report these as passing; list each one that a criterion touches under "Not tested", with "needs a real
device":

- **Purchases.** In-app purchases and subscriptions against the real App Store (a StoreKit configuration file in
  Xcode tests the app's side only).
- **Push notifications** delivered from APNs. A simulator takes a local payload (`xcrun simctl push <udid> <app-id>
  payload.apns`), which tests how the app shows one, not that the server's push arrives.
- **The camera** (no camera on a simulator), and scanning a real code or document.
- **Face ID and Touch ID** on real hardware. The simulator only fakes a match or a non-match (Features menu), so the
  app's flow is tested, not the sensor.
- **Real network, battery and performance**: cellular handover, a weak signal, thermal slowdown, memory pressure of
  an older phone, and speed in general (a simulator runs on the Mac's processor).
- **Hardware and other apps**: Bluetooth, NFC, motion sensors beyond a shake, phone calls interrupting the app,
  CarPlay, and sharing to apps not installed on the simulator.
