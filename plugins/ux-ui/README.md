# ux-ui

A Claude Code plugin for the design side of a product: how it works (UX), how it looks (UI), and whether everyone can use it (accessibility). It works alone; it needs no other plugin.

It writes a design contract, never product code. Developers (or other Claude roles: dev-web, dev-app, dev-game) build from the contract, and a script checks the contract before it is handed over.

## What it covers

| Area | What it does |
|---|---|
| UX | Usability test plans and synthesis of the notes you bring back, information architecture, user flows with error, empty and exit paths, wireframes, interaction design |
| Microcopy | Button labels, errors, empty states and a voice chart, every string by key |
| UI | A visual direction from the subject, design tokens in DTCG 2025.10, components with every state, motion |
| Accessibility | WCAG 2.2 AA, contrast measured from the tokens; APCA as a note only |
| Platforms | Web, iOS, Android and desktop conventions (target sizes, patterns); game menus and HUD |
| Critique | Findings scored P0-P3, each with the rule it breaks and the fix |
| Browser check | The built screens at 1440x900 and 390x844, at most three rounds, when a browser tool is installed |

Product discovery and PRDs, brand and marketing copy, and game feel are for other roles; ux-ui reads their output and stays out of it.

## The design contract

`design/` in your repo, started from `skills/ux-ui/templates/design/`:

- `DESIGN.md`: the front page in [Google's DESIGN.md format](https://github.com/google-labs-code/design.md), with a contrast pairs table;
- `design.tokens.json`: every token, [DTCG Format Module 2025.10](https://www.designtokens.org/TR/2025.10/format/);
- `flows.md`, `components.md`, `copy.md`.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install ux-ui@onscope
```

For the browser check, a browser MCP such as Playwright MCP or Chrome DevTools MCP; the skill offers one and installs it only after your yes.

## Use

Say to Claude:
- "Design the sign-up flow" / "วาง flow สมัครสมาชิกให้หน่อย"
- "Make design tokens for this app" / "ทำ design tokens ให้แอปนี้"
- "Review this screen's UX" / "รีวิวดีไซน์หน้านี้"
- "Does our palette pass contrast?" / "เช็ค contrast สีให้หน่อย"
- "Write the error messages for checkout"
- "Look at the built page on mobile"

## Scripts

`scripts/contract.mjs` (Node's standard library only; prints JSON):
- `check [--dir design]`: the five contract files are there; `design.tokens.json` is DTCG 2025.10 (names, `$type` on every token, value shapes for all thirteen types, aliases resolve without loops, `$extends`); every component in `components.md` accounts for default, hover, focus, active, disabled, loading, error and empty; every pair in DESIGN.md's contrast table meets WCAG 2.2 AA (text 4.5:1, large text and UI 3:1), measured from the tokens; DESIGN.md's sections are in order and its colours match the tokens. Exit 1 when a check fails.
- `contrast <#fg> <#bg>`: one WCAG 2 contrast ratio.

## With onscope

ux-ui works alone. With onscope installed too, an onscope master can start a worker with `--role ux-ui`: [onscope-role.json](onscope-role.json) gives that worker the rules in [onscope-role.md](onscope-role.md), `contract.mjs check` as a blocking done-check, and seven review questions (flows, states, tokens, contrast, research sources, copy, design-only). Its [recommend.json](recommend.json) lists browser and critique tools onscope's recommend skill can offer. Without onscope these files are never read.

## Files

- `skills/ux-ui/SKILL.md`: modes, steps and boundaries; `references/` holds the depth, loaded per task, with every practice traced to a dated source in `references/research.md`; `templates/design/` is the contract to copy.
- `scripts/contract.mjs`: the contract check.
- `onscope-role.json`, `onscope-role.md`, `recommend.json`: read only by onscope.
- [CREDITS.md](CREDITS.md): sources.

## License

MIT. Ideas from sources without an open licence are used in our own words, with credit; no text is copied.
