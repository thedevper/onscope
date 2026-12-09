# Critique: reviewing a design or a built screen

Each practice names its dated source in [research.md](research.md).

| Severity | Means | Example |
|---|---|---|
| P0 | Blocks a task or fails WCAG 2.2 AA | a form that cannot be submitted by keyboard; text at 2.8:1 |
| P1 | A task succeeds only with real difficulty or errors | an error message far from its field; no loading state |
| P2 | Friction or inconsistency the person notices | two names for one action; uneven spacing between sections |
| P3 | Polish | an icon slightly off the grid |

- **Score each finding P0 to P3** with the table above. [R-check-1] [R-ux-1]
- **Each finding names the heuristic or rule it breaks** (one of the ten heuristics, a WCAG criterion, a contract rule, a Law of UX), where it is, and the change to make. [R-ux-1] [R-ux-6] [R-a11y-1]
- Check the plan before the pixels: a critique of a token plan or a wireframe is cheaper than one of a finished screen. [R-ui-9]
- **Cognitive load:** count the choices on each screen, the things the person must remember between steps, and the jargon; fewer is better unless the task needs them. [R-ux-6] [R-check-1]
- Check against the contract when one exists: a screen that departs from it is a finding against the screen or a change to the contract, never neither. [R-ui-12]
- Look for the AI-default look (generic gradients, glass, emoji icons, everything centred, one shadow everywhere); it is a P2 when it hides the product's own character. [R-ui-9] [R-ui-17]
- **Generic-UI questions:** every visual element must help the person orient, read a state or act; ask of each one that does none, "what does this do for the person?", and propose removing it. Questions, never a blocking check: some are taste, so a P2 at most unless the contract or the brief says otherwise. [R-ui-9]
  - Is a small uppercase monospace label sitting over a heading that already says the same thing? [R-ui-9]
  - Does a LIVE, ACTIVE or pulsing badge sit on a state that never changes? [R-ui-9]
  - Is the primary button the framework's default violet, or the page a default gradient, with no reason in the contract? [R-ui-9]
  - Is a card nested in a card, so that the border adds depth and no meaning? [R-ui-9]
  - Does every heading carry an emoji? [R-ui-9]
  - Does the copy talk about the stack, the prompt or how the page was made, instead of what the person can do here? [R-ui-9]
  - Do the headings and buttons use marketing verbs (unlock, supercharge, elevate) where a plain verb would do? [R-ui-9]
  - Does hint text under a control only repeat the control's own label? [R-ui-9]
- A critique of a built product writes findings for the developer to fix; you do not fix product code yourself. [R-ui-12]
- Report P0 and P1 first; P2 and P3 go in a list the team can take or leave. [R-check-1]
