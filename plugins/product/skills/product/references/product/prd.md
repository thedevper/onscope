# The PRD and its scope

One PRD per feature or bet, at `docs/product/prd-<slug>.md`. Short beats complete: one to three pages that people read [R-prd-3]. Each practice is tagged with its source in [research.md](research.md).

## Sections

```markdown
# <Feature> PRD
Owner: <who decides> · Status: draft | agreed | shipped · Target release: <slice name>

## Problem
Who has it, the job, the evidence (interview files or `assumption:` lines).

## Goals
Each with its metric, baseline and target (metrics.md); at most three.

## Non-goals
Things a reader could reasonably expect that we are deliberately not doing, and why.

## Appetite
How much time this is worth (for example 2 weeks or 6 weeks); scope is cut to fit it.

## Solution
The main flow in a few steps or a sketch; the requirement ids that build it (R3, R4).

## Rabbit holes and no-gos
Unknowns found walking the main flow, each patched or ruled out.

## Alternatives considered
What else could solve it, and why not now.

## Open questions
| Question | Who answers | Blocks the build? | By when |
```

- The header, goals, background, assumptions, the stories with their success metrics, an open-questions table and an explicit "not doing" list are the parts of a PRD that teams rely on [R-prd-1].
- Keep it to one or two pages; ask at most three short questions (the problem, who, how success is measured) before the first draft, research what can be looked up, and write every unknown as an `assumption:`, never "TBD" [R-prior-2].
- Give each non-goal its reason, each open question who answers it and whether it blocks the build, and each goal's metric how and when it is judged [R-prior-5].
- Before asking for the owner's yes, red-team it: list only the assumptions it fails without, each as "fails if …", with the cheapest test for each [R-prior-3].
- A non-goal is something that could reasonably have been a goal and was ruled out ("no payments in this release"), not a negated goal ("must not crash") [R-prd-3].
- Record the alternatives you considered and why they lost, so the next reader does not reopen them [R-prd-3].

## Fix the appetite, vary the scope

- Set the appetite before the solution: decide what the problem is worth (a small batch of 1-2 weeks or a big one of 6), then shape a solution that fits; time is fixed and scope gives way [R-prd-4].
- A raw idea with no narrowed problem gets "not now", not a date [R-prd-4].
- Walk the main use case step by step before committing, looking for rabbit holes (a technical unknown, an unsolved design question, a hidden dependency), and either patch each or declare it out of bounds in the PRD [R-prd-5].
- A shaped proposal names five things: the problem, the appetite, the solution, the rabbit holes and the no-gos; if one is missing, it is not ready to build [R-prd-6].

## Start from the customer

- For a large or uncertain bet, draft the announcement first: a press release of under a page saying what the customer gets, and a short FAQ; if it does not read as meaningfully better for the customer, drop or rethink the idea [R-prd-7].
- Review a PRD by having people read it first, then discuss; expect several drafts [R-prd-7].

## Keep it alive

- Write it with an engineer, not for one: the feasibility questions and rabbit holes come from them [R-prd-2].
- Update it as the work teaches you; a PRD frozen at sign-off goes stale while the requirements file moves on. The requirements file is what is built and tested, so when they disagree, fix the PRD to match the file or raise the change [R-prd-2].
- Do not try to specify everything up front: what can only be learned by building goes in Open questions [R-prd-2].

## Done when

Every section has content or says "none" with a reason, every goal has a metric, the solution names requirement ids that exist in `qa/requirements.md` or `qa/requirements/*.md`, and the owner has said yes to the scope [R-prd-6].
