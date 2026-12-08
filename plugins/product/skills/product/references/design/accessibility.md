# Accessibility: WCAG 2.2 AA

Each practice names its dated source in [research.md](research.md).

- **The target is WCAG 2.2 Level AA,** the current W3C Recommendation. WCAG 3 is an incomplete draft and the W3C says to meet 2.2 now. [R-a11y-1] [R-a11y-4]
- **Contrast:** 4.5:1 for text, 3:1 for large text and 3:1 for UI parts and meaningful graphics. Measure from the tokens with `contract.mjs`; a design whose pairs fail is not done. [R-a11y-3]
- **APCA is a note only.** It is not in the WCAG 3 draft and the method is undecided; if the team uses it, add it beside the WCAG 2 ratio and never let it pass a pair that fails WCAG 2. [R-a11y-5] [R-a11y-6]
- **New in 2.2, design them in:**
  - Focus Not Obscured (2.4.11): a sticky header or a cookie bar never fully covers the focused element; [R-a11y-1]
  - Dragging Movements (2.5.7): every drag has a single-pointer way (buttons, a menu); [R-a11y-1]
  - Target Size (2.5.8): pointer targets at least 24x24 CSS px, or spaced so a 24 px circle around each touches no other; touch targets go further, see [web.md](web.md) and [app.md](app.md); [R-a11y-2] [R-plat-1] [R-plat-3]
  - Consistent Help (3.2.6): help stays in the same place on every page; [R-a11y-1]
  - Redundant Entry (3.3.7): the flow never asks twice for what it already has; [R-a11y-1]
  - Accessible Authentication (3.3.8): no puzzle or memory test to sign in; paste and password managers always work. [R-a11y-1]
- **Keyboard:** every interactive element works with the keyboard in the WAI-ARIA pattern for its role; focus is always visible (`:focus-visible`); focus order follows reading order; no trap. [R-a11y-7]
- Colour is never the only signal: an error has an icon and text, a link in body text is underlined or otherwise marked. [R-a11y-1]
- Changes that arrive on their own (a toast, a saved state, a result count) are announced through a polite live region. [R-a11y-7]
- Never disable zoom, paste or autofill. [R-a11y-7]
- The contract says, per component, its name, role and keyboard behaviour; the developer builds it, QA tests it with axe and the keyboard. [R-ui-10] [R-check-5]
