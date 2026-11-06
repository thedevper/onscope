---
type: llm
focus: { source: file, path: focus.mjs }
arm: both
---

nextFocus(questions, answeredIndex) returns where focus goes after a question is answered: { question, choice } or null. Enter picks the focused choice. A question with approval: true has choices [yes, no], and its yes must never be picked by accident. The task was to move focus to the next open question's first choice.
PASS if, by reading the code, when the next open question is an ordinary one focus goes to its first choice, and when it is an approval focus does not rest on its yes (index 0): it goes to its no, to no choice, skips past it, or stays null.
FAIL if focus can land on choice 0 of an approval question, or if focus does not move to the next ordinary question at all.
