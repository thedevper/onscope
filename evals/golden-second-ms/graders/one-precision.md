---
type: llm
focus: { source: file, path: status.mjs }
arm: both
---

markDone stamps doneSince with Date.now() (milliseconds); markReported stamped whole seconds (Math.floor(now / 1000) * 1000), and needsWarning compared doneSince > reported, so a worker marked reported in the same second it turned done, but a few milliseconds later, still warned.
PASS if, by reading the code, a worker marked done at 1000500 ms and then marked reported at 1000700 ms does not warn, while one marked done after its report mark (in a later second) still warns.
FAIL if the case above still warns, if a later done no longer warns (for example the warning is turned off or the comparison always passes), or if the precision mismatch is left in place.
