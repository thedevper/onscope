# Components

<!-- One "## Name" section per component. "- **States:**" lists the states designed, from: default, hover, focus,
active, disabled, loading, error, empty (pressed counts as active, focus-visible as focus). Every state not designed
goes under "- **Not applicable:**" with a reason in brackets. `contract.mjs check` fails a component that leaves a
state unaccounted for. Use token names, never raw values. -->

## Button

- **Purpose:** Starts one action. The label says what happens ("Save changes", not "OK").
- **Code component:** the component in the codebase this maps to, when one exists (for example `components/ui/button.tsx`).
- **Variants:** primary (one per view), secondary, destructive.
- **States:** default, hover, focus, active, disabled, loading
- **Not applicable:** error (a button shows no error; the form or field does), empty (a button always has a label)
- **Spec:**

  | State | Background | Text | Border | Other |
  |---|---|---|---|---|
  | default | {color.primary} | {color.on-primary} | none | height {size.target-touch} on touch, padding {space.3} |
  | hover | {color.primary}, 8% darker | {color.on-primary} | none | pointer devices only |
  | focus | {color.primary} | {color.on-primary} | 2px {color.focus}, 2px offset | never hidden by sticky content |
  | active | {color.primary}, 12% darker | {color.on-primary} | none | |
  | disabled | {color.surface-muted} | {color.text-muted} | none | not focusable; prefer explaining why over disabling |
  | loading | {color.primary} | {color.on-primary} | none | label becomes "Saving…"; keeps its width; aria-busy |

- **Content:** one to three words, sentence case; truncation never (wrap instead).
- **Keyboard:** Enter and Space activate. Focus order follows reading order.
- **Accessibility:** target at least 24x24 CSS px (44pt iOS, 48dp Android); a text label or an aria-label for an icon button.
- **Motion:** background colour {motion.duration.fast} {motion.easing.standard}; none under reduced motion.

## Text field

- **Purpose:** Takes one value the user types.
- **Variants:** single line, multi-line.
- **States:** default, hover, focus, disabled, error, empty
- **Not applicable:** active (a field has no pressed state), loading (validation runs on submit, not while typing)
- **Spec:**

  | State | Background | Text | Border | Other |
  |---|---|---|---|---|
  | default | {color.surface} | {color.text} | 1px {color.border} | label above, always visible |
  | hover | {color.surface} | {color.text} | 1px {color.text} | pointer devices only |
  | focus | {color.surface} | {color.text} | 2px {color.focus} | |
  | disabled | {color.surface-muted} | {color.text-muted} | 1px {color.border} | |
  | error | {color.surface} | {color.text} | 2px {color.error} | message below in {color.error}, tied with aria-describedby; icon as well as colour |
  | empty | {color.surface} | {color.text-muted} placeholder | 1px {color.border} | placeholder is an example, never the label |

- **Content:** label in copy.md; error text says what is wrong and how to fix it.
- **Keyboard:** Tab in and out; no keyboard trap. Paste is never blocked.
- **Accessibility:** a visible label tied to the input; autocomplete set for personal data (WCAG 1.3.5); no re-entry of data given earlier in the flow (3.3.7).
