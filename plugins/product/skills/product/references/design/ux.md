# UX: research, information architecture, flows, wireframes, interaction

Each practice names its dated source in [research.md](research.md).

## Research and usability testing
- **Start from what is known.** Read the requirements first (the PRD or `qa/requirements.md`); product discovery (which problem, for whom, whether to build it) is the skill's steps 2 to 4. Your research answers how people get the job done in this interface. [R-ux-4]
- **Pick the method by the question:** interviews or a field study to discover, a card sort or tree test for structure, a prototype test to explore, a usability test or benchmark to measure, analytics and search logs to listen. [R-ux-3]
- **Small rounds.** About five people per qualitative round, per distinct user group; several rounds with fixes between them beat one large study. Quantitative benchmarks need about 20. [R-ux-2]
- **Only real people make findings.** You plan the test (tasks, script, what counts as success) and synthesise the notes the person brings back; you never invent participants or quotes. Anything not from a session or data is written "assumption to test". [R-ux-8]
- **Journey and service:** a journey map for one person's path through a task; a service blueprint when the problem sits behind the screen (staff, systems, hand-offs). [R-ux-5]
- For a shop flow (search, product page, cart, checkout), check the plan against Baymard's public findings before inventing a pattern. [R-ux-7]

## Information architecture and flows
- Name things in the users' words, not the org chart's; group by the task. Test a new structure with a tree test before building pages. [R-ux-1] [R-ux-3]
- **One flow per task in `flows.md`:** the acceptance criteria it rests on as `- **Requirement:** R1 / AC1.2, AC1.3` (qa's ids), who starts it and why, entry points, numbered steps with screen and action, then the error, empty and exit paths. A diagram (Mermaid) when it branches. [R-ui-10]
- Every flow keeps the user in control: a way back, undo for what can be undone, a confirm for what cannot. [R-ux-1] [R-copy-3]
- Ask once: never make the user re-enter what the flow already has (WCAG 3.3.7), and keep help in the same place on every page (3.2.6). [R-a11y-1]

## Wireframes
- Wireframe in plain text or a quick sketch before any visual design: an ASCII layout per screen and size is enough to review structure. [R-ui-9]
- Review the wireframe against the brief and the flow, write down what changed, then move to UI. [R-ui-9]

## Interaction design
- **Show system status:** every action answers at once (a pressed state), shows progress when it takes longer than about a second, and says when it is done. [R-ux-1] [R-ux-6]
- Prevent errors before reporting them: constrain inputs, give sensible defaults, validate on blur or submit, never while the person is still typing. [R-ux-1]
- Recognition over recall: show options, recent items and examples rather than asking the person to remember them. [R-ux-1]
- Use the Laws of UX as reasons in a review (Fitts for target size and distance, Hick for the number of choices, Jakob for following conventions), not as a checklist. [R-ux-6]
- Every gesture has a visible alternative (a button for a swipe, a menu for a long press); dragging has a single-pointer alternative (WCAG 2.5.7). [R-plat-2] [R-a11y-1]
