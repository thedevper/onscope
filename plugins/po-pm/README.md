# po-pm

A Claude Code plugin that does the product owner and product manager job: finds the problem before the solution, writes the PRD, turns it into user stories whose acceptance criteria a test can check, ranks the work, cuts it into thin releases, and says how success will be measured. Its hand-off is the requirements file `qa/requirements.md`, in the format [qa-web](../qa-web) tests against and [dev-web](../dev-web) and [dev-backend](../dev-backend) build from, so what the product owner decided is what gets built and tested.

It works alone and needs no other plugin. Building pages, endpoints and deploys are the dev roles; running the tests is qa-web; usability research is a separate role.

## What it does

| Step | How |
|---|---|
| Direction | Asked for a roadmap or where a project can go, it lays out 2 to 4 product and business options first: who each is for, the problem, the revenue model, a cited competitor and price survey, the legal and data-licence limits, and the cheapest test that would kill it. `pm.mjs economics` computes each option's revenue, LTV, LTV:CAC, payback and break-even from inputs that each name their source. One option is recommended; the backlog comes from it. |
| Discovery | Names the problem, who has it and the job they are trying to get done before any solution. Interview questions ask about what people did last time, never what they would do; notes keep what was said apart from what you concluded. |
| PRD | One page per bet: the problem, who, goals with a metric, non-goals, the appetite (how much time it is worth), the risks and the open questions. Anything not known is written as an assumption with how to check it. |
| Stories and criteria | Each story is a requirement in `qa/requirements.md` with the asker's words quoted, and criteria a test can check: what a person sees or does, with a number where there is one. Who may do what goes in a roles table. Ids never change. |
| Prioritisation | RICE when there are numbers to put in, MoSCoW for one release's scope, each score showing its inputs and its confidence. The ranking is a proposal for the owner. |
| Roadmap and slices | Now, Next, Later as outcomes, not dates; each bet cut into the thinnest release a user can use end to end. |
| Metrics and experiments | One goal metric per bet with its baseline, target, date and a guardrail that must not get worse; an A/B test is written before it starts (hypothesis, metric, sample size, how long, when to stop). |
| Finish | `scripts/pm.mjs check` reads every requirements file the branch changed with qa-web's own parser: ids unique, every story has a criterion, no criterion uses a word no test can check, and no id that was there is gone. |

Every practice traces to a dated, cited source in `skills/po-pm/references/research.md`. Where you have them, it hands depth to skills such as `deliver-prd`, `mom-test`, `jobs-to-be-done`, `continuous-discovery`, `measure-experiment-design`, `foundation-okr-writer` and `map-user-flow` instead of repeating them.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install po-pm@onscope
```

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

## With onscope

po-pm works alone. With onscope installed too, an onscope master can start a product worker with `--role po-pm`: [onscope-role.json](onscope-role.json) declares what that worker's brief gets (the skill and the rules in [onscope-role.md](onscope-role.md), `pm.mjs check` as a done-check that blocks, and review questions on the problem, testable criteria, scope, who may do what, prioritisation, metrics and experiments). Its [recommend.json](recommend.json) holds the product skills onscope's recommend suggests while this role is installed. Without onscope these files are never read.

## Files

- [formats.md](formats.md): the requirements file po-pm writes (qa-web's format, version 1) and the product documents beside it in `docs/product/`.
- `skills/po-pm/SKILL.md`: the product flow, with references read when needed, each practice tagged with its source in `references/research.md`.
- `scripts/pm.mjs`: `check` (the requirements files the branch changed, against the default branch), `requirements` (one file read, with the next free ids) and `economics` (a strategy's options, their unit economics computed). `scripts/lib/formats.mjs` is qa-web's parser, copied byte for byte. Node's standard library only.
- `onscope-role.json`, `onscope-role.md`, `recommend.json`: read only by onscope.

## License

MIT; see [CREDITS.md](CREDITS.md).
