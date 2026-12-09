# Exploratory heuristics

Read this when exploring a criterion past its happy path, or when something looks wrong and no criterion says what is right. Each idea is a prompt for what to try, not a checklist to finish: pick the ones the criterion's risk calls for and name each one used in `.qa-web/explore.md`. The models are other people's work, used as ideas in our own words (`CREDITS.md`); the tags point to their sources in `research.md`.

## Where to look: the parts of the product
- **Structure:** the pages, the links between them, the files a user downloads or uploads. [R-heur-1]
- **Function:** each thing a page does for a user, one at a time, then together. [R-heur-1]
- **Data:** what goes in, what is stored, what comes out; follow one record from the form where it starts to every page that shows it. [R-heur-1] [R-heur-3]
- **Interfaces:** the screens, the keyboard, the address bar (a page opened directly, a link shared), anything sent by email or to another system. [R-heur-1]
- **Platform:** the two screen sizes, a slow network, a browser with stored data from an older visit. [R-heur-1]
- **Operations:** how real people use it: a first visit, a busy day, a user who leaves halfway and comes back. [R-heur-1]
- **Time:** dates at the ends of months and years, time zones, a session that expires, two actions far apart, the same action twice in a row. [R-heur-1]

## What to try
- **Count 0, 1 and many:** no items, exactly one, more than a page holds. [R-heur-3]
- **Goldilocks:** a value too small, too big and just right, for every field with a limit. [R-heur-3]
- **Data types:** text where a number goes, a number with a comma, a name with an accent or an apostrophe, emoji, a pasted value with spaces around it. [R-heur-3]
- **CRUD:** make a record, read it, change it, delete it, then try each again on the deleted one. [R-heur-3]
- **Interrupt:** reload, press back, close the tab or lose the network in the middle of a step, then carry on. [R-heur-3]
- **Starve:** a slow network, an empty list from the server, a missing image. [R-heur-3]
- **Sequences and states:** the steps of a flow in a different order, and each move between the statuses a record can have, the refused ones too. [R-heur-3]
- **Several users:** two people changing the same record, one user in two tabs. [R-heur-3]
- **Flood:** many quick clicks, a double submit, a long list pasted at once. [R-heur-3]
- **Claims:** what the site says about itself (a help text, a button label, a confirmation message) is a promise to check. [R-heur-1]
- **People:** use the site as a new user, a hurried expert, someone trying to break it, someone on a keyboard or a screen reader, someone with years of data. [R-agent-5]

## Generic-looking screens: questions to ask
Pages made by a model and never edited share tells. Ask these while looking at a screen, as questions, never a blocking check: some are taste, so an answer is a proposal (`.qa-web/proposed.md`) with the oracle named after each question, not a bug. The test for every element: does it help the user orient, read a state or act? If not, say so.
- Is a small uppercase monospace label placed over a heading that says the same thing? (Explainable) [R-heur-2]
- Does a LIVE, ACTIVE or pulsing badge show on something that is static, so the pulse tells the user nothing? (Explainable) [R-heur-2]
- Are the buttons the default violet and the background a gradient, with nothing in the product's own look that asks for it? (Product) [R-heur-2]
- Is a card nested in a card? (Purpose) [R-heur-2]
- Does each heading start with an emoji? (Explainable) [R-heur-2]
- Does the text describe the stack or the prompt that made the page, instead of what the user can do? (Purpose) [R-heur-2]
- Are the headings and buttons marketing verbs where the action could be named plainly? (Users' desires) [R-heur-2]
- Does a hint under a button or field repeat what its label already says? (Explainable) [R-heur-2]

## When something looks wrong and no criterion says
A finding tied to no criterion is a proposal (`.qa-web/proposed.md`), not a bug, until the requirements hold it. Name the oracle behind it, the reason it looks wrong, as one of these: [R-heur-2]
- **Familiar:** it is a kind of problem users meet often (lost input, a dead link, a spinner that never ends). [R-heur-2]
- **Explainable:** you cannot say why the site would do this on purpose. [R-heur-2]
- **World:** it contradicts how things are outside the site (a 31st of February, a negative age). [R-heur-2]
- **History:** an earlier version, or an earlier run's screenshot, did it differently. [R-heur-2]
- **Image:** it would embarrass whoever owns the site. [R-heur-2]
- **Comparable:** sites of the same kind do it differently, and users will expect that. [R-heur-2]
- **Claims:** the site's own text, docs or the PR description say otherwise. [R-heur-2]
- **Users' desires:** a reasonable user would not want this. [R-heur-2]
- **Product:** another part of the same site does the same thing differently. [R-heur-2]
- **Purpose:** it works against what the page is for. [R-heur-2]
- **Standards:** a law or a standard says otherwise (WCAG for accessibility). [R-heur-2]

Write the oracle's word in the proposal line, such as `- AC3.4 (new) A booking date in the past is refused. Seen: /book takes 2026-02-31 (World).`
