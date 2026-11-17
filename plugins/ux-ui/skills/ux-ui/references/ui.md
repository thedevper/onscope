# UI: visual design, tokens, components, motion

Each practice names its dated source in [research.md](research.md).

## Visual design
- **Plan before pixels.** Write a short token plan first: a few named colours with roles, the type roles, the spacing scale, a layout per screen. Review it against the brief, say what changed, then build. [R-ui-9]
- **Direction from the subject,** not from a style catalogue or the current AI look (purple gradients, glass cards everywhere, emoji icons, everything centred). Spend boldness in one place per screen. [R-ui-9] [R-ui-17]
- Hierarchy through weight and colour as much as size; spacing and type sizes from a short scale, never ad-hoc values; greys can carry a hint of the brand hue. [R-ui-16]
- **Steering dials** (variance, motion, density, 1 to 10) go in DESIGN.md's Overview, so every developer builds at the same intensity. [R-ui-11]
- Documenting an existing product: every rule you write needs evidence, a named token or a pattern seen on two or more screens. [R-ui-12]

## Tokens (DTCG 2025.10)
- **`design/design.tokens.json` holds the values of record,** in the DTCG Format Module 2025.10 (a Final Community Group Report, not a W3C Standard). DESIGN.md's front matter repeats the colours for tools that read it; `contract.mjs check` fails when they drift. [R-ui-2] [R-ui-7]
- A token is an object with `$value`; set `$type` on the token or its group; a token with no type is invalid, and tools never guess one. [R-ui-2]
- Names never start with `$` and never contain `{`, `}` or `.`; an alias is `{group.token}`; aliases may chain, never loop. [R-ui-3]
- Colours are objects: `{"colorSpace": "srgb", "components": [r, g, b], "hex": "#rrggbb"}`; give a hex fallback for any non-sRGB space so contrast can be measured. [R-ui-5]
- Dimensions and durations are objects (`{"value": 16, "unit": "px"}`, `{"value": 200, "unit": "ms"}`). [R-ui-4]
- **Three tiers:** reference tokens (the palette), system tokens (roles such as `color.primary`, where light and dark differ) and component tokens (a part's property pointing at a system token). Components use system tokens, never palette values. [R-ui-8]
- Style Dictionary 5.7 or later builds these to CSS, iOS and Android; that build is the developer's, you hand over the file. [R-ui-6]

## Components
- **Every state, every component.** Each component in `components.md` lists default, hover, focus, active, disabled, loading, error and empty, or names the state under Not applicable with the reason. `contract.mjs check` fails one that leaves a state out. [R-ui-10] [R-ui-1]
- Spec each state with tokens, not raw values: background, text, border, size, and what changes. [R-ui-10]
- Name the code component a design component maps to when the codebase has one (a shadcn registry item, a file path), the idea behind Figma's Code Connect. [R-ui-13] [R-ui-14]
- Reuse a proven pattern for common tasks (names, dates, addresses, sign-in) before designing a new one. [R-ui-15]
- Content, keyboard behaviour, accessibility and motion belong in each component's entry, not in a separate document. [R-ui-10] [R-a11y-7]

## Motion
- Motion shows cause and effect (where a thing came from, what changed); durations and easings are tokens. [R-motion-2]
- Animate `transform` and `opacity` only; never `transition: all`; honour reduced motion with a still alternative. [R-motion-1]
- Show a spinner only after 150-300 ms and keep it at least 300-500 ms so it does not flash. [R-motion-1]
