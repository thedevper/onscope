# The design contract

Each practice names its dated source in [research.md](research.md). The contract is what the developers build from: dev-web for the web, dev-app for iOS, Android and desktop, dev-game for a game's interface. You write it; you never write product code.

## The folder

`design/` at the repo root, copied from this skill's `templates/design/` and filled in:

| File | Holds |
|---|---|
| `DESIGN.md` | The front page in Google's DESIGN.md format: tokens in YAML front matter, then Overview, Colors (with the contrast pairs table), Typography, Layout, Elevation & Depth, Shapes, Components, Do's and Don'ts |
| `design.tokens.json` | Every token value, DTCG 2025.10 |
| `flows.md` | One section per user task: `- **Requirement:** R1 / AC1.2, AC1.3`, then error, empty and exit paths |
| `components.md` | One section per component, every state |
| `copy.md` | The voice chart and every interface string by key |

- **DESIGN.md follows the spec's order;** a duplicate section is an error; a section that does not apply says why in one line. [R-ui-7]
- **Tokens are the values of record.** DESIGN.md's `colors:` repeats them by the same names (`primary` matches `color.primary`); the check compares the two. [R-ui-7] [R-ui-2]
- **Contrast pairs** are a table in DESIGN.md's Colors section: `| {color.text} | {color.surface} | text |`, with use `text` (4.5:1), `large-text` (3:1) or `ui` (3:1). List every pair the screens use, including focus rings and input borders. [R-a11y-3]
- Components refer to tokens by name and cover every state; see [ui.md](ui.md). Each `## ` heading in `components.md` is one component, so notes go under a component, never under a `## ` of their own. [R-ui-10]
- Interface strings live only in `copy.md`; a developer who needs a new string asks for it. [R-ui-10]
- Write it for another executor: whoever builds from it has not seen this conversation, so every decision is in the files. [R-ui-12]

## The check

`node ${CLAUDE_PLUGIN_ROOT}/scripts/contract.mjs check [--dir design]` prints JSON and exits 1 when a check fails:

- `files`: the five files are there; [R-ui-7]
- `tokens`: the JSON parses as DTCG 2025.10 (names, `$type` on every token, value shapes, aliases resolve, no loops, `$extends` groups); [R-ui-2] [R-ui-3] [R-ui-4] [R-ui-5]
- `states`: every component accounts for all eight states; [R-ui-10]
- `contrast`: every pair meets WCAG 2.2 AA, measured from the tokens; [R-a11y-3]
- `design-md`: sections in order, no duplicates, front matter colours equal to the tokens. [R-ui-7]

`contract.mjs contrast '#6b7280' '#ffffff'` prints one ratio, for a quick look while choosing colours. Google's own `npx @google/design.md lint` also checks DESIGN.md; run it when the project already uses it.

## Handing over
- Tell each developer which files changed and what to build first; a change to the contract after building starts goes in the thread as a decision, never silently. [R-ui-12]
- When the developer finds the contract cannot be built as written, the contract changes; you decide with them, and the code never quietly departs from it. [R-ui-12]
