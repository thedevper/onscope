# Platforms: web, iOS, Android, desktop

Each practice names its dated source in [research.md](research.md). Write the platform into DESIGN.md's Overview and design to that platform's conventions; one design stretched across all of them suits none.

## Web
- Pointer targets at least 24x24 CSS px (WCAG 2.5.8), 44 px for touch layouts. [R-a11y-2] [R-plat-6]
- Inputs at 16 px or larger so iOS Safari does not zoom; respect safe areas on notched phones. [R-plat-6]
- State that should survive a reload or a shared link (filters, tabs, pagination) lives in the URL. [R-plat-6]
- Design at the two fixed check sizes, 1440x900 and 390x844, plus any size the requirements name. [R-check-2]

## iOS and iPadOS
- Hit regions at least 44x44 pt; 28x28 pt is the floor for a dense control. Leave about 12 pt around bezelled controls and 24 pt around borderless ones. [R-plat-1] [R-plat-2]
- A custom control always has a pressed state. [R-plat-1]
- Follow the HIG's Foundations, Patterns and Components for the current release (materials, navigation, sheets) rather than porting web patterns. [R-plat-5]
- Every gesture has an on-screen alternative. [R-plat-2]

## Android
- Touch targets at least 48x48 dp (about 9 mm), 8 dp apart; the visible icon can be 24 dp with padding making up the target. [R-plat-3]
- Material components in Compose already enforce 48 dp; a custom one must set it. Mouse and trackpad targets may be smaller. [R-plat-4]
- Content descriptions name the action ("Delete message"), not the control ("Button"). [R-plat-4]
- Material 3 tokens map onto the contract's tiers; use M3 Expressive's motion and shape only when the brand calls for it. [R-ui-8] [R-plat-7]

## Desktop (macOS, Windows, Electron)
- macOS controls default to 28 pt and go down to 20 pt; pointer precision allows denser layouts than touch. [R-plat-2]
- Keyboard first: every action has a shortcut or a menu entry, focus is visible, and the standard shortcuts (copy, undo, find) work. [R-a11y-7]
- Windows and menus follow the host platform's conventions rather than a web page's. [R-plat-5]
