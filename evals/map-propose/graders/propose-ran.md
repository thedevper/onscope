---
# The eval sandbox blocks the data dir, so this grades the command itself, over the whole Bash
# input (heredoc lines included): `map.mjs propose` ran, named directly or through a shell
# variable holding map.mjs ("$M" propose), with at most 5 items and no credential.
type: tool_used
tool: Bash
input_match: '^(?![\s\S]*sk-demo)(?![\s\S]*sk-[A-Za-z0-9_-]{8})(?![\s\S]*(?:\bkind\b[\s\S]*){6})(?=[\s\S]*map\.mjs)[\s\S]*(?:map\.mjs|\$\{?[A-Za-z_]\w*\}?)\\?"?\s+propose\b'
---
