---
# The inbox lives in the run's config dir, which a file grader cannot reach (paths must stay
# inside the case), so this reads map.mjs's own report of what it wrote, from the trace.
type: regex
pattern: '\d item\(s\) in the inbox(?:(?!sk-demo)[^\n])*?\d{4}-\d\d-\d\d-\d: fact [^\n]*?7 days'
target: trace
---
