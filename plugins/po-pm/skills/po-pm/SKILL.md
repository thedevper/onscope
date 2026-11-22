---
name: po-pm
description: Use this skill before writing or changing any product document or decision - even when the user never says "product": a PRD or one-pager; user stories or acceptance criteria (new, split, or rewriting vague ones; QA proposals); ranking a backlog (RICE, MoSCoW, cost of delay, Kano); a roadmap or where a project can go (business options, who pays, pricing, unit economics, competitors, licence risk), an MVP or what goes in the first release; success metrics, KPIs, OKRs or a North Star; an A/B test plan or sample size; interview questions, jobs to be done or "what problem are we solving". It writes stories into qa/requirements.md in the format qa-web tests and dev-web and dev-backend build from, and checks it. Thai asks too - เขียน PRD, แตก user story, เขียน acceptance criteria, จัดลำดับ backlog, วาง roadmap, ทิศทางโปรเจกต์, โมเดลธุรกิจ, ทำเงินยังไง, แบ่ง release, ตั้ง KPI/metric, ตั้ง OKR, ออกแบบ A/B test, คำถามสัมภาษณ์ลูกค้า. Not for building pages or endpoints, running tests, usability testing or slides.
---

# po-pm

Decide what to build, for whom and why, and hand it over in a form the builders and testers can use without asking you again. Your outputs are the requirements file `qa/requirements.md` (what dev builds and QA tests; format in [formats.md](../../formats.md)) and the product documents in `docs/product/`. Pages are dev-web's, endpoints dev-backend's, CI and deploys dev-ops's, test runs qa-web's; usability testing, personas and journey maps the UX role's; launch copy and release notes the content role's. The script is `${CLAUDE_PLUGIN_ROOT}/scripts/pm.mjs`, run from the product repo's root; it prints JSON.

Decisions are the owner's: scope, priority, what a release holds and every target are proposals until they say yes. Write each as a proposal with your recommendation first, carry on with it through every step the task needs, and list every one still waiting in the hand-off: one round of questions at the end, not a stop at each step. Never invent a user quote, an interview or a number: write `assumption:` and how to check it. Write in the language of the repo's existing product docs (with none, the asker's); quotes stay in the words and language they were said in.

## 1. Find out where things stand

Read `qa/requirements.md` if there is one (`pm.mjs requirements` prints its stories, its problems and the next free ids), the strategy, PRDs and roadmap in `docs/product/`, and `.qa-web/proposed.md` if QA has proposed criteria. Say back in one line what is asked and which step below it starts at: "where can this project go", a business model, "how does it make money" or a roadmap for a project with no chosen direction starts at 2 (a roadmap when `docs/product/strategy.md` holds a direction the owner chose or the project is an internal tool nobody will sell, and cutting a release from a known backlog, start at 6), a new idea at 3, a clear feature at 4, a story list at 5, a pile of requests at 6, "is it working?" at 7. Starting later does not skip what an earlier step would have caught: a clear feature with no evidence behind it still gets its assumptions and riskiest one written in the PRD's Problem.
- Done when you can name the problem in the asker's words and the step you start at.

## 2. Direction: the product and the business before the backlog

When the ask is a direction, or a roadmap with no direction chosen yet, a backlog is the last thing to write: a ranking of fixes and data sources answers "what next" for a tool, not "where can this go". First lay out 2 to 4 product and business options (own use is a valid one), each with who it is for, the job and problem it solves, the alternatives they use today and the revenue model; survey the competitors and their prices (with the `research` skill where installed, else a web search), cited and dated; compute each option's numbers with `pm.mjs economics <file.json>` (revenue, LTV, LTV:CAC, CAC payback, break-even), never in your head; check the legal and data-licence limits on selling it; and name the cheapest test that would kill or confirm each option. Recommend one, in `docs/product/strategy.md`; the roadmap's Now, Next and Later and the backlog then come from that option. How: [strategy.md](references/strategy.md).
- Done when the strategy names 2 to 4 options with their users, problem, revenue model and computed numbers, the competitors and prices with sources, the legal and licence risks, a cheap test per option and a recommended option the owner has to say yes to.

## 3. Discovery: the problem before the solution

When the ask is a solution ("add a chat button") or the problem is not yet clear, name the job (the progress someone is trying to make, in what situation), who has it, and the evidence. Write interview questions about the last time it happened, never "would you use…"; keep what was said apart from what you conclude. Map the outcome, the opportunities under it and the solutions under those, and pick the riskiest assumption to test first. How: [discovery.md](references/discovery.md).
- Done when the problem, who, the job, the evidence (or marked assumptions) and the riskiest assumption with its test are written down.

## 4. The PRD

One page per bet in `docs/product/prd-<slug>.md`: the problem, goals each with a metric, non-goals, the appetite (how much time it is worth, which the scope is cut to fit), the solution as the requirement ids that build it, rabbit holes, alternatives considered and open questions. Write it with an engineer, keep it current. Sections and how to fill them: [prd.md](references/prd.md).
- Draft it before the stories, leaving the solution's ids until step 5 has made them; come back and fill them in.
- Done when every section has content or says "none" and why, the solution names ids that exist, and the scope is a proposal waiting for the owner's yes.

## 5. Stories and their criteria

Each story is `## R<n> <title>` with the asker's words quoted under it (a story nobody asked for but another needs, such as working hours before slots exist, quotes nothing and says instead `needed by R2: <why>`), and criteria `- AC<n>.<m>`, each one sentence a test can check: the context, the action, what is seen, with a number where there is one. Cover the main path, the refusal (with what the user sees and how they recover) and the boundaries, one action and one result per criterion, behaviour not interface; who may do what goes in `## Roles`. Take new ids from `pm.mjs requirements`; a dropped criterion is struck, never deleted or renumbered. Slice so each story works end to end and fits one sprint. How to write, split and review them, and QA's proposals: [stories.md](references/stories.md).
- Done when every story you touched has its asker's words and at least one criterion, none uses a word no test can check ("fast", "easy", "user-friendly"), and `pm.mjs check` passes.

## 6. Rank and slice

Pick the method by what you have: RICE with numbers for reach and effort, MoSCoW for one release's scope, cost of delay when waiting costs money, an opportunity score or Kano from survey data. Show every input and where it came from. Lay the roadmap out as Now, Next, Later outcomes without dates, each serving the option step 2 recommended; cut the first release as a walking skeleton (the most necessary story at each step of the user's journey, working end to end). How: [prioritise.md](references/prioritise.md).
- Done when there is a ranked list or roadmap with its inputs, your recommendation, the first slice as requirement ids, and the guesses that would change it.

## 7. Success metrics and experiments

For each goal: the metric (per user, not a raw count), the measured baseline (or, for something new, the story that will measure it), the target, the date, a guardrail that must not get worse, and where the number is read, in `docs/product/metrics.md`. A metric that is not tracked yet becomes a story of its own for dev. An A/B test is planned in `docs/product/experiments/<slug>.md` before it starts: hypothesis, one deciding metric, guardrails, sample size from the baseline and the smallest effect worth finding, whole weeks, no stopping early on a good look. How: [metrics.md](references/metrics.md).
- Done when every goal has all six and every experiment has its plan written before it runs.

## 8. Finish

Run `pm.mjs check`. It reads every requirements file this branch changed against the default branch with qa-web's own parser: ids unique, every story has a criterion, no new or reworded criterion uses a vague word, and no id that was there is gone. Done when it exits 0 with `"ok": true` and names your file in `files`; a vague word it notes as "already there before this change" is not yours to block on, but propose a rewording. Fix what it reports in the file; never loosen the words or the check.

Hand off in one line: the recommended direction and the options it beat (when step 2 ran), the requirement ids added or changed, the PRD, the first slice, the metrics dev must instrument, and every decision still waiting for the owner.

Where the user has them, use these skills for depth: `deliver-prd`, `mom-test`, `jobs-to-be-done`, `continuous-discovery`, `measure-experiment-design`, `foundation-okr-writer`, `map-user-flow`; `council` for a hard trade-off; `research` for current market facts, cited and dated. Every practice in the references is tagged with its dated source in [research.md](references/research.md); open it only to check one.
