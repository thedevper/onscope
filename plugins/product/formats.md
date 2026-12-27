# The files the product role writes

The product role's main output is the **requirements file**: the developer builds from it and QA tests against it. It is
qa's format (version 1; its front matter still reads `qa-web: 1`); qa's own `formats.md` is the full spec, and this page holds what a product owner
writes, so product works without qa installed. `scripts/lib/formats.mjs` is qa's parser, copied byte for byte,
so what `pm.mjs check` accepts is what qa reads. Its other outputs (PRD, roadmap, metrics and experiment plans)
are plain Markdown beside it.

## Requirements file: `qa/requirements.md`

**One file per feature** (optional): `qa/requirements/<feature>.md` files are read together with `qa/requirements.md` as one set, so two feature branches add criteria without a conflict. Each starts with the front matter `qa-web: 1` and nothing else there (the run settings stay in `qa/requirements.md`), holds its own `## R<n>` stories, and takes ids no other file of the set uses (an id in two files, struck or not, is an error naming both). One `## Roles` table in the whole set. A `.md` file in a subfolder, or ending `.MD` in another case, is not read and is reported by name; dot files are left alone. Two branches that take the same id still merge cleanly: what reads the whole set (`requirements`, a check of every file, a later branch that changes the set) names both files, while a check of changed files only, on the merged default branch, passes.

```markdown
---
qa-web: 1
app: A booking app for a small practice
---

# Requirements

## R1 Book an appointment
> "Patients book a slot without calling us." (the owner, 2026-11-16)

- AC1.1 A signed-out visitor sees the open slots of the next 7 days on /book.
- AC1.2 Choosing a slot and entering a name and phone number confirms the booking and shows a booking number.
- AC1.3 A booking with no phone number is refused with a message next to the phone field.
- ~~AC1.4 A patient can pick a doctor.~~

## Roles
| Action | admin | staff | patient |
|---|---|---|---|
| P1 refund a payment | yes | no | no |
| P2 see every booking | yes | yes | no |
```

- **Front matter** between `---` lines; `qa-web: 1` is required. `app` names the product in one line. QA adds its own
  keys (`url`, `start`, `pages`, `auth` …); leave those to it.
- **A requirement** (a story) is `## R<n> <title>`. Quote the asker's own words under it (`>`, with who and when):
  QA tests what was asked, not what was built.
- **A criterion** is `- AC<n>.<m> <one checkable sentence>`, numbered under its own requirement (`AC2.1` under `R2`).
  It names what a person sees or does, or an endpoint and its result, with a number where there is one. Every
  requirement has at least one live criterion.
- **Words no test can check** (fast, easy, user-friendly, intuitive, properly, seamless, robust, works well, etc. …)
  are flagged by the parser. Replace each with what is seen and a number: "shows the booking number within 2
  seconds", not "is fast".
- **Ids are stable.** Never renumber or delete: a dropped criterion is struck (`- ~~AC1.4 …~~`) and keeps its id,
  because tests and bug reports already name it. `pm.mjs requirements` prints the next free ids.
- **`## Roles`** (optional): who may do what. One row per action with its own id (`P<n>`), one column per role (one
  word each), each cell `yes` or `no`. An action a role may do only on its own records is two rows ("P3 cancel own
  booking", "P4 cancel another patient's booking").
- **Proposed criteria** (`.qa-web/proposed.md`, written by QA): `- AC1.5 (new) …` or `(reworded)`, with why. Nothing
  goes into the requirements file until its owner (you) agrees.
- Everything else (notes, tables, pictures) is kept and read by people, not by the scripts.

## Product documents: `docs/product/`

Plain Markdown, no format the scripts read. Each links to the requirement ids it covers, so a reader can go from a
goal to the criteria that build it.
- `strategy.md`: the direction, when a roadmap or "where can this go" was asked: 2 to 4 product and business options,
  the competitors and prices, the legal and licence risks, a cheap test per option and the recommended one.
- `strategy/options.json`: each option's inputs, each `{ "value": <number>, "source": "…" }`, which
  `pm.mjs economics` reads (the one file here a script reads; its fields are in the skill's strategy reference).
- `prd-<slug>.md`: one per feature or bet (the sections are in the skill).
- `roadmap.md`: Now, Next, Later, each item an outcome with the requirement ids of its first slice.
- `metrics.md`: each goal's metric, baseline, target, date, guardrail and where the number is read.
- `experiments/<slug>.md`: one per A/B test, written before it starts.
- `interviews/<date>-<who>.md`: one per interview, notes of what was said, not what you concluded.
