---
version: alpha
name: Product name
description: One line on what this product is and who it is for.
colors:
  primary: "#1d4ed8"
  on-primary: "#ffffff"
  surface: "#ffffff"
  surface-muted: "#f6f7f9"
  text: "#111827"
  text-muted: "#6b7280"
  border: "#6b7280"
  error: "#b91c1c"
  focus: "#1d4ed8"
typography:
  body:
    fontFamily: system-ui
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: system-ui
    fontSize: 0.875rem
    fontWeight: 600
    lineHeight: 1.4
  heading:
    fontFamily: system-ui
    fontSize: 1.5rem
    fontWeight: 600
    lineHeight: 1.25
rounded:
  sm: 4px
  md: 8px
spacing:
  "1": 4px
  "2": 8px
  "4": 16px
  "6": 24px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: 12px
    height: 44px
---

<!-- The design contract's front page, in the Google DESIGN.md format (spec version alpha): tokens in the front
matter above, the reasons below in this section order. The token values of record are in design.tokens.json (DTCG
2025.10); the colours above must match its color.* tokens, and `contract.mjs check` compares them. Replace every
placeholder; delete a section only by writing why it does not apply. -->

## Overview

What the product is, who uses it, on which platforms (web, iOS, Android, desktop, game), and the one feeling the
interface should give. Link the requirements this design rests on (po-pm's qa/requirements.md or PRD) instead of
restating them.

Dials (1 = calm, 10 = loud), which every developer follows at the same intensity:

| Dial | Value | Means here |
|---|---|---|
| Variance | 3 | Layouts repeat a few patterns; one bold element per screen |
| Motion | 2 | Motion only to show cause and effect; nothing loops |
| Density | 5 | Default spacing; tables may use the compact row |

## Colors

Each colour by name, value and role. Primary is for the one main action on a screen.

Contrast pairs, measured by `contract.mjs check` against WCAG 2.2 AA (text 4.5:1, large-text 3:1, ui 3:1):

| Foreground | Background | Use |
|---|---|---|
| {color.text} | {color.surface} | text |
| {color.text-muted} | {color.surface} | text |
| {color.on-primary} | {color.primary} | text |
| {color.error} | {color.surface} | text |
| {color.border} | {color.surface} | ui |
| {color.focus} | {color.surface} | ui |

## Typography

The type roles and where each is used. Body text is at least 16px on mobile web inputs (iOS zooms below that).

## Layout

The grid, breakpoints, the spacing scale and when to use each step. The fixed sizes the visual check uses
(1440x900 and 390x844 for web; the app's own device sizes for app).

## Elevation & Depth

How layers are told apart (borders, shadows, surface tints), and the z-order of overlays.

## Shapes

Corner radii and when each is used.

## Components

The components are specified in components.md, every state each; this section names the few rules that hold
across all of them (for example: one primary button per view).

## Do's and Don'ts

- Do keep focus visible on every interactive element, never hidden by a sticky header.
- Don't use colour alone to show state or error.
