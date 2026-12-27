# product

A Claude Code plugin for the product side of the work: what to build, for whom and why (the product owner and product manager job), and how it works and looks (UX, UI and accessibility). It works alone and needs no other plugin. It replaces the earlier `po-pm` and `ux-ui` plugins: one skill, one role.

It has two hand-offs and never writes product code. The requirements file `qa/requirements.md` (with one optional file per feature in `qa/requirements/`), in the format [qa](../qa) tests against and [dev](../dev) builds from, so what the product owner decided is what gets built and tested; and the design contract in `design/`, which the developers build screens from. A script checks each before it is handed over.

## What it does

| Step | How |
|---|---|
| Direction | Asked for a roadmap or where a project can go, it lays out 2 to 4 product and business options first: who each is for, the problem, the revenue model, a cited competitor and price survey, the legal and data-licence limits, and the cheapest test that would kill it. `pm.mjs economics` computes each option's revenue, LTV, LTV:CAC, payback and break-even from inputs that each name their source. One option is recommended; the backlog comes from it. |
| Discovery | Names the problem, who has it and the job they are trying to get done before any solution. Interview questions ask about what people did last time, never what they would do. |
| PRD | One page per bet: the problem, who, goals with a metric, non-goals, the appetite (how much time it is worth), the risks and the open questions. Anything not known is an assumption with how to check it. |
| Stories and criteria | Each story is a requirement in `qa/requirements.md` or `qa/requirements/*.md` with the asker's words quoted, and criteria a test can check. Who may do what goes in a roles table. Ids never change. |
| Prioritisation | RICE when there are numbers, MoSCoW for one release's scope, each score showing its inputs and confidence. The ranking is a proposal for the owner. |
| Roadmap and slices | Now, Next, Later as outcomes, not dates; each bet cut into the thinnest release a user can use end to end. |
| Metrics and experiments | One goal metric per bet with its baseline, target, date and a guardrail; an A/B test is written before it starts (hypothesis, metric, sample size, how long). |
| UX | Usability test plans and synthesis of the notes you bring back, information architecture, user flows with error, empty and exit paths, wireframes, interaction design |
| Microcopy | Button labels, errors, empty states and a voice chart, every string by key |
| UI | A visual direction from the subject, design tokens in DTCG 2025.10, components with every state, motion |
| Accessibility | WCAG 2.2 AA, contrast measured from the tokens; APCA as a note only |
| Surfaces | Web; iOS, Android and desktop; game menus and HUD, each in its own reference, read only when that surface is in play |
| Critique and browser check | Findings scored P0-P3 with the rule and the fix; the built screens at 1440x900 and 390x844, at most three rounds, when a browser tool is installed |
| Finish | `scripts/check.mjs` runs `pm.mjs check` (every requirements file the branch changed, read with qa's own parser: ids unique, every story has a criterion, no untestable word, no id gone) and, where the branch touched `design/` or `docs/design/` or a contract is already there, `contract.mjs check`. |

Every practice traces to a dated, cited source in `skills/product/references/product/research.md` or `skills/product/references/design/research.md`. Where you have them, it hands depth to skills such as `deliver-prd`, `mom-test`, `jobs-to-be-done`, `continuous-discovery`, `measure-experiment-design`, `foundation-okr-writer` and `map-user-flow` instead of repeating them.

## The design contract

`design/` in your repo, started from `skills/product/templates/design/`:

- `DESIGN.md`: the front page in [Google's DESIGN.md format](https://github.com/google-labs-code/design.md), with a contrast pairs table;
- `design.tokens.json`: every token, [DTCG Format Module 2025.10](https://www.designtokens.org/TR/2025.10/format/);
- `flows.md`, `components.md`, `copy.md`.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install product@onscope
```

Coming from `po-pm` or `ux-ui`: ask Claude to uninstall `po-pm@onscope` and `ux-ui@onscope` and install `product@onscope`. A repo's `qa/requirements.md`, `docs/product/` and `design/` stay as they are; nothing in them changes.

For the browser check, a browser MCP such as Playwright MCP or Chrome DevTools MCP; the skill offers one and installs it only after your yes.

## Use

Say to Claude:
- "Write a PRD for booking appointments online" / "เขียน PRD ระบบจองคิวออนไลน์"
- "Turn this feature request into user stories with acceptance criteria" / "แตก user story พร้อม acceptance criteria"
- "Help me prioritise these ten feature requests" / "จัดลำดับความสำคัญฟีเจอร์พวกนี้ให้หน่อย"
- "Where can this project go, and how could it make money?" / "โปรเจกต์นี้ไปทางไหนได้บ้าง ทำเงินยังไง"
- "Plan the first release: what is the smallest thing we can ship?" / "วาง roadmap แบ่ง release"
- "How do we know this worked? Set the success metrics" / "ตั้ง metric วัดผลฟีเจอร์นี้"
- "Design an A/B test for the new checkout" / "ออกแบบ A/B test"
- "Write interview questions for gym owners" / "เตรียมคำถามสัมภาษณ์ลูกค้า"
- "Design the sign-up flow" / "วาง flow สมัครสมาชิกให้หน่อย"
- "Make design tokens for this app" / "ทำ design tokens ให้แอปนี้"
- "Review this screen's UX" / "รีวิวดีไซน์หน้านี้"
- "Does our palette pass contrast?" / "เช็ค contrast สีให้หน่อย"
- "Look at the built page on mobile"

## Scripts

Node's standard library only; each prints JSON.
- `scripts/pm.mjs`: `check` (the requirements files the branch changed, against the default branch), `requirements` (one file read, with the next free ids) and `economics` (a strategy's options, their unit economics computed). `scripts/lib/formats.mjs` is qa's parser, copied byte for byte.
- `scripts/contract.mjs`: `check [--dir design]`: the five contract files are there; `design.tokens.json` is DTCG 2025.10 (names, `$type` on every token, value shapes for all thirteen types, aliases resolve without loops, `$extends`); every component in `components.md` accounts for default, hover, focus, active, disabled, loading, error and empty; every pair in DESIGN.md's contrast table meets WCAG 2.2 AA (text 4.5:1, large text and UI 3:1), measured from the tokens; DESIGN.md's sections are in order and its colours match the tokens. `contrast <#fg> <#bg>`: one WCAG 2 contrast ratio.
- `scripts/check.mjs`: the role's done-check, both of the above in one run.

## With onscope

product works alone. With onscope installed too, an onscope master can start a worker with `--role product`: [onscope-role.json](onscope-role.json) gives that worker the skill and the rules in [onscope-role.md](onscope-role.md), `check.mjs` as a done-check that blocks, and review questions on the problem, testable criteria, scope, who may do what, prioritisation, metrics, experiments, direction and the design contract. Its [recommend.json](recommend.json) holds the product skills and the browser and critique tools onscope's recommend skill can offer while this role is installed. Without onscope these files are never read.

## Files

- [formats.md](formats.md): the requirements file this role writes (qa's format, version 1) and the product documents beside it in `docs/product/`.
- `skills/product/SKILL.md`: the steps; `references/product/` and `references/design/` hold the depth, loaded per task; `templates/design/` is the contract to copy.
- `scripts/`: as above.
- `onscope-role.json`, `onscope-role.md`, `recommend.json`: read only by onscope.

## License

MIT; see [CREDITS.md](CREDITS.md). Ideas from sources without an open licence are used in our own words, with credit; no text is copied.
