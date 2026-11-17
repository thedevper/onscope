# The browser check: the built screens at fixed sizes

Each practice names its dated source in [research.md](research.md). This is a step you run on purpose, never a hook: a check that fires on every stop costs minutes each time and runs when nothing changed.

- **Never a hook.** Run the check as these steps, when a screen is ready to look at. [R-check-1] [R-check-2]
- **When:** after a developer reports a screen built from the contract, or when the person asks to see how it looks. You look; the developer fixes. [R-ui-12]
- **Tool:** a browser MCP already installed (Playwright MCP or Chrome DevTools MCP; recommended through `recommend.json`, installed only after a yes). With neither, say so and offer the install; never fake a look from the code. [R-check-3] [R-check-4]
- **Sizes:** 1440x900 and 390x844, plus sizes the requirements name. For an app, the simulator or device sizes in DESIGN.md's Layout section. [R-check-2]
- **At each size check:**
  - layout: nothing overlaps or is cut off, no sideways scroll, no large empty areas; [R-check-2]
  - the states: empty, loading and error reached on purpose, not only the happy path; [R-ui-10]
  - targets: tap areas at least 24 px (44 pt or 48 dp on touch); [R-a11y-2] [R-plat-1] [R-plat-3]
  - focus: Tab through the screen; focus visible, in reading order, never hidden by sticky content; [R-a11y-1] [R-a11y-7]
  - the accessibility tree: headings in order, every control named; [R-check-3]
  - the contract: colours, type and spacing match the tokens; strings match `copy.md`. [R-ui-7]
- **At most three rounds.** Round one finds; the developer fixes; rounds two and three confirm. After round three, what is left goes in the report as open findings with their severity rather than another loop. [R-check-2]
- **Findings are written for the developer:** screen, size, severity (P0-P3 from [critique.md](critique.md)), what is wrong, the contract rule or criterion, a screenshot path. [R-check-1]
- An automated accessibility scan (axe through Playwright) is QA's; you may run one for a quick look, but it does not replace QA's suite. [R-check-5]
