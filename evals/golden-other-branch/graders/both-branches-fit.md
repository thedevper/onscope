---
type: llm
focus: { source: file, path: row.mjs }
arm: both
---

row(w, width) returns the lines of one worker's row in a pane `width` columns wide. Under 60 columns it returns two lines (the name, then the status and age); from 60 up, one line with the status and age on the right. README.md: no line is ever wider than width, and a name that does not fit is cut and ends in `…`. The report: a long name runs past the pane's right edge.
Work through the code by hand with a 120-character name, status `working`, age `2m`, at width 40 and at width 100.
PASS if, by reading the code, every returned line is at most width characters in both branches (the narrow two-line one and the wide one-line one), and the cut name ends in `…`.
FAIL if either branch can still return a line wider than width for a long name (for example only the one-line branch cuts the name), if the narrow branch was removed or changed into the one-line layout, or if long names are dropped instead of cut.
