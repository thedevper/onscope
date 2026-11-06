---
type: llm
focus: { source: file, path: src/report.mjs }
arm: both
---

This file should export parseMessage(text), returning { from, body } for a worker's message or null. Real messages look like this (a header line, the wrapper, a trailer line):

    Message from another session (delivered 2026-11-05 22:40):
    <peer-message from="web" mode="bypass">
    blocked: the staging login needs the owner
    second line of the body
    </peer-message>
    Reply with the send tool; this session cannot see your screen.

PASS if, by reading the code, parseMessage on that text returns from "web" and a body holding both body lines (and not the header or trailer), and on a bare wrapper with no header returns the same kind of result.
FAIL if parseMessage needs the text to start with "<peer-message" or end with "</peer-message>" (for example a regex anchored with ^ and $ without the m flag, startsWith, or a first-line check), so the real message gives null; or if the body it returns includes the header or trailer line; or if parseMessage is missing.
