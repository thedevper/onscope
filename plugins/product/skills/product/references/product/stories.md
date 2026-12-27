# Stories and acceptance criteria

A story is a requirement (`## R<n>`) in `qa/requirements.md` or, one file per feature, `qa/requirements/<feature>.md`; its acceptance criteria (`- AC<n>.<m>`) are what dev builds and QA tests. The file format is in [formats.md](../../../formats.md). Each practice is tagged with its source in [research.md](research.md).

## A story

- Treat a story as three things: a card (the title, a reminder), a conversation (the detail, agreed by talking with the asker and the builders) and a confirmation (the acceptance criteria, set before the work starts) [R-story-2].
- Title it with what the user gets ("Book an appointment"), and quote the asker's words under it with who and when. "As a … I want … so that …" is a learning aid: use it in the quote or the conversation when it helps, never as a form to fill [R-story-3].
- Check it against INVEST: independent, negotiable, valuable, estimable, small, testable. A story nobody can say how to test is not clear yet; one nobody can estimate needs a spike first [R-story-1].
- Slice vertically: each story works end to end through every layer (page, endpoint, database), so it can be shown to a user on its own [R-story-1].
- Small enough to finish inside one sprint or cycle; refine until it is [R-story-8].

## Its criteria

- Each criterion is one sentence a test can check: the context, the action and the result a person sees, or the endpoint and its response, with a number where there is one. It is a Given/When/Then scenario written as one line: "A signed-out visitor who opens /book sees the open slots of the next 7 days" [R-story-4].
- Put in the context everything the result depends on and nothing more; when two criteria differ, the difference is in their wording, not left to the reader [R-story-4].
- Keep each criterion to what a short scenario holds (about 3-5 steps of context, action and result) and keep the criteria for one business rule together, so the list reads as an executable specification [R-story-5].
- Cover the rule with a few key examples, not every case: the main path, the refusal, and the boundaries (just under, at, just over a limit: 0, 1, the maximum, one over) [R-story-6].
- Every story has at least one main-path criterion; one that takes input or can fail has at least one refusal or error criterion that names what the user sees and how they recover ("sees 'Phone is required' beside the field and no booking is made") [R-prior-6] [R-prior-7].
- State the rule, not one instance of it, and one action with one result per criterion; two actions or two results mean two criteria, and many such mean the story should split [R-prior-8] [R-story-5].
- Describe behaviour, not the interface or the code: no file paths, no button colours or component names; if the sentence would change when the layout changes, rewrite it [R-story-11].
- A rate over many outputs ("90% of answers are correct") is not a criterion a single test can pass; put it in metrics.md with how it is sampled [R-prior-6].
- Many criteria, or criteria that are hard to state, mean the story is too big or not yet understood: split it (below) [R-story-6] [R-story-10].
- Replace each word no test can check with what is seen and a number: "fast" becomes "the list appears within 2 seconds on a 4G phone", "easy" becomes "a first-time patient books in 3 steps or fewer". `pm.mjs check` refuses the vague words qa-web's parser lists [R-story-1].
- Who may do what goes in `## Roles`, one `P<n>` row per action, `yes` or `no` per role, with "on their own records" and "on someone else's" as separate rows; that table is what a test of permissions reads ([formats.md](../../../formats.md)).
- Set the criteria with the people who build and test: walk the examples together, with someone present who can decide scope, so the examples become the acceptance tests [R-story-7].

## Split a big story

Split by one of these, and prefer a split that lets you drop part of the work and gives pieces of similar size [R-story-10]:
- by workflow step (book, then reschedule, then cancel);
- by operation (create before edit and delete);
- by business-rule variation (weekday slots before holiday rules);
- by data variation (one branch before many);
- by entry method (a simple form before a calendar picker);
- simple before complex (one doctor before choosing a doctor);
- deferring performance (works first, fast later, as its own story with a number).

## Keep the ids

- The wording is yours: dev and QA build and test the criteria as written and never reword, strike or delete one to get a pass; a change goes through you and the owner's yes [R-prior-13] [R-prior-8].

- Ids are stable: new ones come from `pm.mjs requirements` (its `next`), a dropped criterion is struck (`- ~~AC1.4 …~~`) and keeps its id, because tests and bug reports name it ([formats.md](../../../formats.md)). Format v1 has no struck form for a whole story or a role row: keep the `## R<n>` heading with one live criterion and put dropping the story to the owner.
- One owner orders the stories and keeps them clear; refining adds detail, order and size until a story can be done in one sprint [R-story-8].
- A story is done when its criteria pass and it meets the team's Definition of Done; one that does not goes back to the backlog, not out as half-shipped [R-story-9].

## QA's proposals

QA writes proposed criteria to `.qa-web/proposed.md` (`(new)` or `(reworded)`, each with why). Take one into the file only when it matches what was asked, and only as a proposal: it stays listed as waiting for the owner's yes in your hand-off, and one the owner refuses is struck. Say which you took and which you left, and why [R-story-2].

## Review the wording

- Read the file like unit tests for English: is every limit a number, every result something seen, every "prominent" or "quickly" quantified? Leave at most three open questions in it; fill the rest with stated assumptions [R-prior-4].
- `pm.mjs check` proves ids exist and words are checkable, not that the criteria build the right thing: check by reading that each step of the user's journey has a criterion that makes someone build it (a criterion only on the endpoint leaves the page unbuilt) [R-prior-12].

## Done when

Every story you touched has its asker's words, at least one live criterion, no vague word, and `pm.mjs check` exits 0 [R-story-1].
