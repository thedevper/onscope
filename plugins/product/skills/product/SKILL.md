---
name: product
description: Use before writing or changing any product document, decision or design. Product - a PRD; user stories or acceptance criteria (new, split, vague ones, QA proposals); ranking a backlog (RICE, MoSCoW, Kano); a roadmap or direction (business options, pricing, unit economics, competitors), an MVP; metrics, KPIs, OKRs; an A/B test or sample size; interview questions, jobs to be done. Design - critique the UX or UI of a screen, flow or app (P0-P3); flows, wireframes, microcopy, DTCG tokens, components with every state, WCAG 2.2 AA contrast, for web, iOS, Android, desktop and game menus; built pages at fixed sizes. Writes stories into qa/requirements.md and a design contract in design/, both checked by script. Thai - เขียน PRD, แตก user story, เขียน acceptance criteria, จัดลำดับ backlog, วาง roadmap, โมเดลธุรกิจ, ตั้ง KPI, ออกแบบ A/B test, รีวิว UX, ออกแบบหน้าจอ, วาง flow, ทำ design tokens, เช็ค contrast. Not for writing product code, running tests, slides, brand or marketing copy, or game feel.
---

# product

Decide what to build, for whom and why, design how it works and looks, and hand both over in a form the builders and testers use without asking you again. Two hand-offs: the requirements file `qa/requirements.md` (what dev builds and QA tests; format in [formats.md](../../formats.md)) with the product documents in `docs/product/`, and the design contract in `design/`. You never write product code: pages, app screens and endpoints are the dev role's, game code and game feel dev-game's, CI and deploys dev-ops's, test runs qa's, launch copy, brand voice and marketing the content role's. Scripts run from the product repo's root and print JSON: `${CLAUDE_PLUGIN_ROOT}/scripts/pm.mjs` (requirements, economics) and `${CLAUDE_PLUGIN_ROOT}/scripts/contract.mjs` (the design contract).

Decisions are the owner's: scope, priority, what a release holds and every target are proposals until they say yes. Write each with your recommendation first, carry on with it through every step, and list every one still waiting in the hand-off: one round of questions at the end. Never invent a user quote, an interview, a research finding or a number: write `assumption:` (or "assumption to test") and how to check it. Write in the language of the repo's existing product docs (with none, the asker's); quotes stay in the words and language they were said in.

## 1. Find out where things stand

Read `qa/requirements.md` and `qa/requirements/*.md` if there are any (`pm.mjs requirements` prints its stories, its problems and the next free ids), `docs/product/`, `.qa-web/proposed.md` if QA has proposed criteria, any `design/` folder, and the codebase's components and styles. Say back in one line what is asked and where it starts: "where can this project go", a business model or a roadmap with no chosen direction at 2 (a roadmap when `docs/product/strategy.md` holds a direction the owner chose or the tool will never be sold, and a release cut from a known backlog, at 6); a new idea at 3; a clear feature at 4; a story list at 5; a pile of requests at 6; "is it working?" at 7; a screen, flow, tokens, copy, a critique or a look at built pages at 8. Starting later skips nothing an earlier step would catch: a clear feature with no evidence still gets its assumptions and riskiest one in the PRD's Problem.
- Done when you can name the problem in the asker's words and the step you start at.

## 2. Direction: the product and the business before the backlog

A backlog answers "what next" for a tool, not "where can this go". Lay out 2 to 4 product and business options (own use is a valid one), each with who it is for, the job and problem, today's alternatives and the revenue model; survey competitors and prices (the `research` skill where installed, else a web search), cited and dated; compute each option's numbers with `pm.mjs economics <file.json>` (revenue, LTV, LTV:CAC, CAC payback, break-even), never in your head; check the legal and data-licence limits; name the cheapest test that would kill or confirm each. Recommend one in `docs/product/strategy.md`; the roadmap and backlog come from it. How: [strategy.md](references/product/strategy.md).
- Done when the strategy names 2 to 4 options with users, problem, revenue model and computed numbers, competitors and prices with sources, legal and licence risks, a cheap test per option and a recommendation waiting for the owner's yes.

## 3. Discovery: the problem before the solution

When the ask is a solution ("add a chat button") or the problem is unclear, name the job, who has it, and the evidence. Interview questions ask about the last time it happened, never "would you use…"; keep what was said apart from what you conclude. Map outcome, opportunities and solutions, and pick the riskiest assumption to test first. How: [discovery.md](references/product/discovery.md).
- Done when the problem, who, the job, the evidence (or marked assumptions) and the riskiest assumption with its test are written down.

## 4. The PRD

One page per bet in `docs/product/prd-<slug>.md`: problem, goals each with a metric, non-goals, the appetite (the time it is worth; scope is cut to fit), the solution as requirement ids, rabbit holes, alternatives and open questions. Draft it before the stories and fill in the ids after step 5. How: [prd.md](references/product/prd.md).
- Done when every section has content or says "none" and why, the solution names ids that exist, and the scope waits for the owner's yes.

## 5. Stories and their criteria

Each story is `## R<n> <title>` with the asker's words quoted under it (a story nobody asked for but another needs quotes nothing and says `needed by R2: <why>`), and criteria `- AC<n>.<m>`, each one sentence a test can check: context, action, what is seen, with a number where there is one. Cover the main path, the refusal (what the user sees and how they recover) and the boundaries, one action and one result per criterion, behaviour not interface; who may do what goes in `## Roles`. Take new ids from `pm.mjs requirements`. A new feature's stories and criteria go in their own `qa/requirements/<feature>.md` (front matter `qa-web: 1` only), so two branches do not conflict. A dropped criterion is struck, never deleted or renumbered. Each story works end to end and fits one sprint. How, and QA's proposals: [stories.md](references/product/stories.md).
- Done when every story you touched has its asker's words and a criterion, none uses a word no test can check ("fast", "easy", "user-friendly"), and `pm.mjs check` passes.

## 6. Rank and slice

RICE with numbers for reach and effort, MoSCoW for one release's scope, cost of delay when waiting costs money, an opportunity score or Kano from survey data; show every input and its source. Roadmap as Now, Next, Later outcomes without dates, serving step 2's option; the first release is a walking skeleton (the most necessary story at each step of the journey, end to end). How: [prioritise.md](references/product/prioritise.md).
- Done when there is a ranked list or roadmap with its inputs, your recommendation, the first slice as requirement ids, and the guesses that would change it.

## 7. Success metrics and experiments

Per goal in `docs/product/metrics.md`: the metric (per user, not a raw count), the measured baseline (or the story that will measure it), target, date, a guardrail that must not get worse, and where the number is read. An untracked metric becomes a story for dev. An A/B test is planned in `docs/product/experiments/<slug>.md` before it starts: hypothesis, one deciding metric, guardrails, sample size from the baseline and the smallest effect worth finding, whole weeks, no early stop. How: [metrics.md](references/product/metrics.md).
- Done when every goal has all six and every experiment its plan before it runs.

## 8. Design: how it works and looks

Read only the mode and surface the task needs; one task often runs UX, then UI, then accessibility. Modes: UX (test plans, IA, flows, wireframes, interaction) [ux.md](references/design/ux.md); copy [microcopy.md](references/design/microcopy.md); UI (visual direction, tokens, components and states, motion) [ui.md](references/design/ui.md); accessibility, WCAG 2.2 AA with APCA as a note [accessibility.md](references/design/accessibility.md); critique, P0-P3 [critique.md](references/design/critique.md); browser check, fixed sizes, at most three rounds [browser-check.md](references/design/browser-check.md). Surfaces: [web.md](references/design/web.md); iOS, Android and desktop [app.md](references/design/app.md); a game's menus and HUD [game.md](references/design/game.md).
1. Documenting an existing product: each rule needs evidence (a token in the code, a pattern on two or more screens). Ask only what you cannot find, all at once: platforms, users, a look they love or hate, a brand to follow.
2. **Plan before pixels:** the flows, an ASCII wireframe per key screen, the token plan (named colours with roles, type roles, spacing scale) and the dials (variance, motion, density); check it against the brief and say what changed.
3. **Write the contract:** copy [templates/design/](templates/design/) into the repo's `design/` (once) and fill it per [contract.md](references/design/contract.md): tokens in DTCG 2025.10, every component accounts for every state, every colour pair the screens use in DESIGN.md's contrast table, every string in `copy.md`, every flow linked to the criteria it rests on. A design that needs a criterion changed goes back through step 5.
4. **Check it:** `node ${CLAUDE_PLUGIN_ROOT}/scripts/contract.mjs check` (or `--dir <folder>`); fix every problem it names, never loosen a pair or drop a state. `contract.mjs contrast '#fg' '#bg'` gives one ratio while choosing colours.
5. **Hand over** which contract files changed and what to build first. After the build, run the browser check if a browser tool is installed; findings go back as P0-P3 items.
- Done when `design/` holds the five files, `contract.mjs check` exits 0, each flow has its error, empty and exit paths, and research claims carry their source. A critique or browser check: each finding with severity, place, rule and fix, and what was not checked.

## 9. Finish

Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/check.mjs`: `pm.mjs check` on every requirements file this branch changed (qa's own parser: ids unique, every story has a criterion, no new or reworded criterion uses a vague word, no old id gone), then `contract.mjs check` when the branch touched `design/` or `docs/design/` or a contract is already there. Done when it exits 0 and `pm.mjs` names your file in `files`; a vague word noted as "already there before this change" is not yours to block on, but propose a rewording. Fix what it reports; never loosen the words or the check.

Hand off in one line: the recommended direction and the options it beat, the requirement ids added or changed, the PRD, the first slice, the metrics dev must instrument, the contract files to build first, and every decision still waiting for the owner.

Where installed, use for depth: `deliver-prd`, `mom-test`, `jobs-to-be-done`, `continuous-discovery`, `measure-experiment-design`, `foundation-okr-writer`, `map-user-flow`, `frontend-design`; `council` for a hard trade-off; `research` for current market facts. Each practice names its dated source in [product research](references/product/research.md) or [design research](references/design/research.md); open one only to check a practice.
