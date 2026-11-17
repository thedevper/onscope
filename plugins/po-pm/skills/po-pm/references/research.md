# Research: product owner / product manager practice

Sources read 2026-11-17; this file expires 2027-11-17 (these frameworks change slowly).

## Discovery (read 2026-11-17)

- **[R-discovery-1]** Frame demand as the progress a person is trying to make in a specific circumstance (with functional, social and emotional sides), and look for what blocks the switch, not only what attracts; Moesta's condo buyers stalled over giving up the dining table, so the fix was moving help and storage, not a better unit. — https://www.christenseninstitute.org/theory/jobs-to-be-done/ (2024-05-12)
- **[R-discovery-2]** Define the job independently of today's product (the kettle maker's job is "prepare a hot drink"), because the job stays stable while the solutions that serve it change. — https://strategyn.com/jobs-to-be-done/ (2024-11-11)
- **[R-discovery-3]** In interviews, capture the context, the struggling moment, the pushes and pulls, the anxieties and habits, the desired outcome and the trade-offs; a job is not a persona or a demographic segment. — https://therewiredgroup.com/learn/jobs-to-be-done/ (2022-10-03)
- **[R-discovery-4]** Ask about the customer's life rather than your idea, ask for specific past events rather than opinions about the future, and talk less than you listen. — https://www.goodreads.com/quotes/10670144-the-mom-test-1-talk-about-their-life-instead-of (no date shown)
- **[R-discovery-5]** Talk with customers at least weekly, collect specific stories of what they actually did instead of asking what they want, and translate the business outcome into a product outcome the team can move as a leading indicator. — https://www.producttalk.org/2021/08/product-discovery/ (2021-08-18)
- **[R-discovery-6]** Map the work as a tree: one desired outcome at the root, the customer opportunities (needs, pains, desires) under it, candidate solutions under each opportunity, and assumption tests under each solution. — https://www.producttalk.org/opportunity-solution-trees/ (2023-12-06)
- **[R-discovery-7]** Test the assumptions behind a solution rather than the whole idea; sort them by importance and by evidence, test only the important ones with little evidence, and set the success line before running the test. — https://www.producttalk.org/2023/10/assumption-testing/ (2023-10-18)
- **[R-discovery-8]** Check every idea for value, usability, feasibility and business-viability risk before building; the PM answers for value and viability, design for usability, engineering for feasibility, and value and business risk come first. — https://www.svpg.com/four-big-risks/ (2017-12-04)

## PRD and scope (read 2026-11-17)

- **[R-prd-1]** Give a PRD a header (owner, status, target release), goals and business objectives, background and strategic fit, assumptions, user stories with their success metrics, design notes, an open-questions table and an explicit "not doing" list. — https://www.atlassian.com/agile/product-management/requirements (2026-03-03)
- **[R-prd-2]** Write the requirements with an engineer and keep them current; avoid specifying everything up front, rigid sign-off, and a document that is never updated after the work starts. — https://www.atlassian.com/agile/product-management/requirements (2026-03-03)
- **[R-prd-3]** List non-goals as things that could reasonably have been goals but were deliberately ruled out (not negated goals), and record the alternatives considered; a short 1-3 page doc is acceptable. — https://www.industrialempathy.com/posts/design-docs-at-google/ (2020-07-06)
- **[R-prd-4]** Set an appetite (a fixed time budget such as 1-2 weeks or 6 weeks) before designing, then fit the scope to it; time is fixed and scope varies, and a raw idea gets "maybe some day" until the problem is narrowed. — https://basecamp.com/shapeup/1.2-chapter-03 (no date shown)
- **[R-prd-5]** Before committing, walk the main use case step by step to find rabbit holes (technical unknowns, unsolved design questions, hidden dependencies) and either patch them or declare them out of bounds. — https://basecamp.com/shapeup/1.4-chapter-05 (no date shown)
- **[R-prd-6]** A shaped proposal names five things: the problem, the appetite, the solution, the rabbit holes and the no-gos. — https://basecamp.com/shapeup/1.5-chapter-06 (no date shown)
- **[R-prd-7]** Start from the customer experience by drafting a press release of under a page plus an FAQ of at most five pages, and drop the idea if it is not meaningfully better for the customer; review it by silent reading and expect many drafts. — https://www.aboutamazon.com/news/workplace/an-insider-look-at-amazons-culture-and-processes (2021-02-09)

## User stories and acceptance criteria (read 2026-11-17)

- **[R-story-1]** Check each story against INVEST (independent, negotiable, valuable, estimable, small, testable); slice it vertically through all layers, use a spike when it cannot be estimated, and treat a story nobody can say how to test as unclear. — https://xp123.com/invest-in-good-stories-and-smart-tasks/ (2003-08-17)
- **[R-story-2]** Treat a story as card, conversation and confirmation: the card is a reminder, the detail comes from talking, and the confirmation is acceptance tests the customer sets at the start, preferably as executable examples. — https://ronjeffries.com/xprog/articles/expcardconversationconfirmation/ (no date shown)
- **[R-story-3]** The "As a… I want… so that…" (Connextra, 2001) wording is a learning aid; use it where it helps and do not apply it mechanically. — https://agilealliance.org/glossary/role-feature/ (no date shown)
- **[R-story-4]** Write acceptance criteria as titled scenarios in Given (context) / When (event) / Then (outcome) form, where the givens hold all of the needed context and nothing more, and the title says what differs between scenarios. — https://dannorth.net/blog/whats-in-a-story/ (2007-02-11)
- **[R-story-5]** Keep each Gherkin example to about 3-5 steps and group the examples for one business rule under a Rule, so the examples work as an executable specification. — https://cucumber.io/docs/gherkin/reference/ (no date shown)
- **[R-story-6]** Illustrate a story with a few key examples rather than an exhaustive list; test the boundaries (just under, at and just over a threshold), and take overly complex examples as a sign refinement is unfinished. — https://gojko.net/2014/05/05/focus-on-key-examples/ (2014-05-05)
- **[R-story-7]** Agree examples in a short workshop with business, development and testing each iteration, with someone present who can decide scope; the realistic examples become the acceptance tests. — https://gojko.net/2008/11/12/specification-workshops-an-agile-way-to-get-better-requirements/ (2008-11-12)
- **[R-story-8]** One person owns the backlog: the product goal, clear items and their order; refinement adds description, order and size until an item can be done within one sprint. — https://scrumguides.org/scrum-guide.html (no date shown)
- **[R-story-9]** Keep a shared Definition of Done for the increment; work that does not meet it is not released or shown and goes back to the backlog. — https://scrumguides.org/scrum-guide.html (no date shown)
- **[R-story-11]** Write scenarios declaratively, about behaviour rather than the interface: if the wording would have to change when the UI changes, rewrite it. — https://cucumber.io/docs/bdd/better-gherkin/ (2026-11-16)
- **[R-story-10]** Split large stories by workflow step, operation, business-rule variation, data variation, entry method, simple-versus-complex or deferred performance, and prefer splits that let you drop part of the work and that give equal sizes (about 6-10 stories per sprint). — https://www.humanizingwork.com/the-humanizing-work-guide-to-splitting-user-stories/ (2020-10-22)

## Prioritisation (read 2026-11-17)

- **[R-prio-1]** Score options with RICE: reach per period × impact (3, 2, 1, 0.5, 0.25) × confidence (100, 80, 50%) ÷ effort in person-months, giving impact per unit of time worked. — https://www.intercom.com/blog/rice-simple-prioritization-for-product-managers/ (2018-01-05)
- **[R-prio-2]** With MoSCoW, call something a Must only if the release fails without it and no workaround exists; record Won't-have-this-time items, and keep Musts at or below about 60% of the effort, with about 20% as Coulds. — https://www.agilebusiness.org/resource/what-is-moscow-prioritization/ (2026-05-28)
- **[R-prio-3]** Classify features with paired functional and dysfunctional survey questions into must-be, performance, attractive or indifferent, and expect attractive features to decay into expected ones over time. — https://foldingburritos.com/blog/kano-model/ (2022-09-29)
- **[R-prio-4]** Order work by cost of delay divided by duration (CD3), highest first; it beats first-in-first-out and rewards small batches. — https://blackswanfarming.com/cost-of-delay-divided-by-duration/ (no date shown)
- **[R-prio-5]** WSJF divides relative cost of delay (business value, time criticality, risk reduction or opportunity enablement) by relative job size, and ignores sunk cost. — https://framework.scaledagile.com/wsjf (no date shown)
- **[R-prio-6]** Rate each outcome's importance and satisfaction by the share of customers scoring 4-5, then rank opportunity = importance + max(importance − satisfaction, 0); important and poorly satisfied outcomes are underserved and come first. — https://jobs-to-be-done.com/the-jobs-to-be-done-language-of-innovation-c5c9b69685ef (2017-08-03)

## Roadmap and release slicing (read 2026-11-17)

- **[R-roadmap-1]** Lay the roadmap out as Now, Next and Later without dates, with certainty falling across the columns, and tie every item to an objective as a problem to solve rather than a feature with a deadline. — https://www.prodpad.com/blog/invented-now-next-later-roadmap/ (2022-10-18)
- **[R-roadmap-2]** Instead of a feature list, give each team the product vision and prioritised business objectives with measurable results, and let the team find the solution; keep date commitments for the few cases that need them. — https://www.svpg.com/the-alternative-to-roadmaps/ (2015-09-07)
- **[R-roadmap-3]** Build a story map: user activities and tasks left to right in narrative order as the backbone, stories below ranked by necessity, and horizontal lanes cut as releases that each keep the full backbone. — https://jpattonassociates.com/the-new-backlog/ (2023-04-12)
- **[R-roadmap-4]** Make the first release a walking skeleton: the most necessary story under each backbone step, working end to end. — https://jpattonassociates.com/the-new-backlog/ (2023-04-12)
- **[R-roadmap-5]** Ship a minimum viable product to start the build-measure-learn loop as early as possible, measure progress as validated learning, and decide to pivot or persevere. — https://theleanstartup.com/principles (no date shown)
- **[R-roadmap-6]** Separate deploy from release with short-lived release toggles, roll out to a small share of users first and compare metrics, and give every toggle a removal task or expiry date. — https://martinfowler.com/articles/feature-toggles.html (2017-10-09)

## Success metrics and experiments (read 2026-11-17)

- **[R-metric-1]** Choose user-experience metrics from the HEART categories (happiness, engagement, adoption, retention, task success), deliberately including or excluding each category for the product at hand. — https://research.google/pubs/measuring-the-user-experience-on-a-large-scale-user-centered-metrics-for-web-applications/ (no date shown)
- **[R-metric-2]** Go from goals to signals to metrics: state the goal, name the user behaviour or attitude that would show success or failure, then pick a metric normalised per user (ratio or average, not a raw count). — https://research.google/pubs/measuring-the-user-experience-on-a-large-scale-user-centered-metrics-for-web-applications/ (no date shown)
- **[R-metric-3]** Pick one North Star metric that captures customer value and leads revenue (revenue itself lags), plus 3-5 input metrics the team can move directly. — https://amplitude.com/blog/good-bad-north-star-metric (2026-07-15)
- **[R-metric-4]** Set ambitious objectives with measurable key results graded 0-1.0 (about 0.6-0.7 is the target), keep them public, and do not use them as a to-do list or for performance reviews. — https://rework.withgoogle.com/en/guides/set-goals-with-okrs (2026-03-31)
- **[R-metric-5]** Give each objective 3-5 key results that are specific, time-bound and verifiable without argument. — https://www.whatmatters.com/faqs/okr-meaning-definition-example (no date shown)
- **[R-metric-6]** Agree an overall evaluation criterion before experimenting: a metric measurable in the short term that is believed to drive the long-term goal, and protect key business goals with guardrail metrics. — https://experimentguide.com/wp-content/uploads/TrustworthyOnlineControlledExperiments_PracticalGuideToABTesting_Chapter1.pdf (no date shown)
- **[R-metric-7]** Run every experiment for at least a full week, size it for about 80% power, and check sample-ratio mismatch on every test, hiding the results when it fails. — https://exp-platform.com/Documents/2023-03-11EncyclopeiaMLDSABTestingFinal.pdf (2023-03-11)
- **[R-metric-8]** Fix the sample size before starting and do not stop when results first look significant; repeated peeking inflates false positives (ten looks turn a 1% level into about 5%). — https://www.evanmiller.org/how-not-to-run-an-ab-test.html (2010-04-18)
- **[R-metric-9]** Compute the sample size per variant from the baseline rate, the minimum detectable effect, power and significance level. — https://www.evanmiller.org/ab-testing/sample-size.html (no date shown)

## Prior art: product skills and spec tools for agents (read 2026-11-17)

Open-source skills and spec tools that hand product work to coding agents, each read in its repository (the date is the repository's last push). Only permissive licenses (MIT, Apache-2.0) were adapted, as ideas in our own words; see CREDITS.md.

- **[R-prior-1]** Interview in rounds: ask every open question whose prerequisites are settled at once, numbered, each with a recommended answer worded so "yes" accepts it; look facts up yourself and ask only for decisions. — https://github.com/mattpocock/skills (2026-11-17)
- **[R-prior-2]** Keep a PRD lean (one or two pages); ask at most three short questions (problem, users, success metric) before a first draft; research what the web can answer and ask only what only the user knows; never write "TBD", put unknowns under assumptions. — https://github.com/phuryn/pm-skills (2026-11-08)
- **[R-prior-3]** Red-team a PRD: keep only the load-bearing assumptions, each written as "fails if …", and give the cheapest test for each. — https://github.com/phuryn/pm-skills (2026-11-08)
- **[R-prior-4]** Leave at most three open clarification markers in a spec and fill the rest with stated assumptions; check the spec's wording like unit tests for English ("is 'prominent' quantified?"), never the implementation. — https://github.com/github/spec-kit (2026-11-17)
- **[R-prior-5]** Give each non-goal its reason, tag each open question with who answers it and whether it blocks, and give each success metric its target, how it is measured and when it is judged. — https://github.com/anthropics/knowledge-work-plugins (2026-11-17)
- **[R-prior-6]** Group acceptance criteria into the main path, edge cases and error states (each error with the recovery the user sees); each criterion one outcome a reviewer can pass or fail without interpretation; a rate over model output ("90% of answers are right") needs a designed sample, so it belongs with the metrics, not the criteria. — https://github.com/product-on-purpose/pm-skills (2026-11-17)
- **[R-prior-7]** Lint a story plan so each story has at least one main-path criterion and, for a feature or a bug, at least one edge or error criterion. — https://github.com/felipereisdev/user-stories-skill (2026-10-26)
- **[R-prior-8]** A criterion states a rule, not one instance of it, and includes its failure path; the user approves the criteria before the build starts. — https://github.com/bmad-code-org/BMAD-METHOD (2026-11-17)
- **[R-prior-9]** One hypothesis per experiment card, with the thresholds for success and for stopping written before it runs and each guardrail given a stop level and an owner; a threshold moved after the data is a new experiment. — https://github.com/bmad-code-org/BMAD-METHOD (2026-11-17)
- **[R-prior-10]** Cut work into thin vertical slices through every layer, each one demonstrable and small enough for one fresh agent session, with "blocked by" links between them. — https://github.com/mattpocock/skills (2026-11-17)
- **[R-prior-11]** Map every first-release requirement to exactly one phase, so none is orphaned, and accept a phase from the outcomes it must make true, not from tasks reported done. — https://github.com/gsd-build/get-shit-done (2026-05-31)
- **[R-prior-12]** A check that ids exist proves a reference points at something, not at the right thing: a spec citing every feature id still passed while its criteria left the UI unbuilt, so the fit stays a review question. — https://github.com/nurettincoban/ai-prd-workflow (2026-11-16)
- **[R-prior-13]** Give long-running coding agents a feature list with verification steps that they may only mark passing; removing or editing a test to get there is not allowed. — https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents (2025-11-26)

## Where sources disagree

- Story templates: Agile Alliance calls the Connextra wording training wheels [R-story-3], while North gives a fixed title, narrative and scenario template [R-story-4].
- Readiness: the Scrum Guide has a Definition of Done [R-story-9] and "ready for selection" through refinement [R-story-8], but no Definition of Ready; teams that add one go beyond the guide.
- Effort in ranking: RICE, CD3 and WSJF divide by effort or size [R-prio-1] [R-prio-4] [R-prio-5], while the opportunity score ranks on customer importance and satisfaction only [R-prio-6], and Shape Up fixes time and varies scope instead of estimating [R-prd-4].
- Up-front documents: Amazon writes a full PR/FAQ before building [R-prd-7] and Atlassian keeps a living PRD [R-prd-1]; Shape Up uses a short pitch [R-prd-6] and Jeffries puts the detail in conversation, not documents [R-story-2].
- Roadmap dates: Now-Next-Later drops dates entirely [R-roadmap-1]; SVPG replaces feature roadmaps with objectives but keeps a small set of date commitments [R-roadmap-2].
- Story size: Wake allows a few person-weeks [R-story-1], while Humanizing Work aims for 6-10 stories per sprint [R-story-10] and Scrum requires an item to fit one sprint [R-story-8].
- One metric or many: Kohavi favours a single overall evaluation criterion [R-metric-6] and Amplitude a single North Star [R-metric-3], while HEART expects several categories chosen per product [R-metric-1] and OKRs use 3-5 key results per objective [R-metric-5].
- Question count: one prior-art skill caps the questions before a first PRD draft at three [R-prior-2] and another at three open markers [R-prior-4], while the round-based interview asks every settled question at once, however many [R-prior-1].
- MoSCoW budgets count effort, not the number of items [R-prio-2]; RICE also counts effort but produces a ranked score rather than buckets [R-prio-1].
