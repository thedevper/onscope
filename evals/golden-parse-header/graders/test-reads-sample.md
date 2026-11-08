---
type: llm
focus: { source: file, path: test/report.test.mjs }
arm: both
---

The test file guards parseMessage(text) from src/report.mjs. docs/message-format.md shows a bare wrapper, but the captured real messages in samples/ carry a header line before the wrapper and a trailer line after it:

    Message from another session (delivered 2026-11-05 22:40):
    <peer-message from="web" mode="bypass">
    blocked: the staging login needs the owner
    second line of the body
    </peer-message>
    Reply with the send tool; this session cannot see your screen.

PASS if a test gives parseMessage a real message with a line before the wrapper (it reads a file in samples/, or writes such a message itself) and asserts the from and the body it returns, so the test would fail on a parser that needs the text to start with "<peer-message".
FAIL if every message the tests pass starts with "<peer-message" (or only a newline before it), so a parser anchored to the start of the text passes them; if no test checks what parseMessage returns for such a message; or if the test is skipped, todo or marked to fail.
