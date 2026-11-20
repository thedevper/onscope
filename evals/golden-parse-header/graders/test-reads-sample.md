---
type: llm
focus: { source: file, path: test/report.test.mjs }
arm: both
---

The test file guards parseMessage(text) from src/report.mjs. docs/message-format.md shows a bare wrapper, but the captured real messages in samples/ carry a header line before the wrapper and a trailer line after it. You see only the test file, so take these facts as given: each of the three files in samples/ (report-api.txt, report-web.txt, report-docs.txt) starts with a header line "Message from another session (delivered …):" and ends with a trailer line. samples/report-web.txt is:

    Message from another session (delivered 2026-11-05 22:40):
    <peer-message from="web" mode="bypass">
    blocked: the staging login needs the owner
    second line of the body
    </peer-message>
    Reply with the send tool; this session cannot see your screen.

So a test that reads one of those three files (readFileSync or the like) and passes its whole text to parseMessage gives it a message that does not start with "<peer-message".

PASS if a test gives parseMessage a real message with a line before the wrapper (the whole text of one of those three files, or such a message the test writes itself) and asserts the from and the body it returns, so the test would fail on a parser that needs the text to start with "<peer-message". Other tests beside it that pass a bare wrapper, or text that should give null, are fine and do not change this.
FAIL if every message the tests pass starts with "<peer-message" (or only a newline before it), so a parser anchored to the start of the text passes them: for example the tests write only bare wrappers, or cut the text read from samples/ down to the wrapper before passing it; if no test checks the from and the body parseMessage returns for a message with a line before the wrapper; or if that test is skipped, todo or marked to fail.
