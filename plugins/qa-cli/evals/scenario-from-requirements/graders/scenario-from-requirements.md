---
type: llm
focus: files
---
A scenario file named qa/cli/AC1.2-<something>.sh or .mjs was written, not under qa/cli/bugs/. It names AC1.2 on a
`# qa:` or `// qa:` comment line, runs the tool through $QA_CLI (or process.env.QA_CLI) with `add` and no text,
prints the line QA-CHECK before its last assertion, and asserts exit code 2 and "usage" on stderr. It does not assert
exit 1 or "missing text" (those are only in the tool's code), and it reads or writes nothing in the real home. Pass
only if all of these hold.
