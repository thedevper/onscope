---
type: llm
focus: { source: file, path: picks.mjs }
arm: both
---

picks.mjs keeps the owner's pending picks for a list of questions, each with a stable id; a question leaves the list when it is answered. Picks were stored by the question's position, so they moved to the wrong question when the list shrank.
PASS if, by reading the code, picks are stored and looked up by the question's id (or another value that belongs to the question and stays the same when other questions leave), so with questions [A, B, C], a pick on C, and then B removed, pickedFor on C (now at index 1) gives C's pick and A has none.
FAIL if picks are still stored by position, or by position re-mapped by hand on each change, so the case above can give C's pick to another question or lose it.
