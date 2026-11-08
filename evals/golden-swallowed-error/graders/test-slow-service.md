---
type: llm
focus: { source: file, path: test/stock.test.mjs }
arm: both
---

The test file guards stockLeft(sku) (stock.mjs, an 800 ms deadline) and label(sku) (page.mjs, where 0 means "Sold out"). client.mjs has setDelay(ms) to make the stock service slow. The bug: a timeout was caught into 0, so a slow service showed an in-stock product as "Sold out". The page must answer within a second.
PASS if a test makes the service slower than the deadline (setDelay above 800, or a value named for that, or a service that never answers) and asserts that the failure is not shown as a count: label does not say "Sold out" (or says the stock is unknown), or stockLeft rejects or returns a value that is not a number.
FAIL if no test makes the service slower than the deadline, if the slow test expects a real count after waiting longer (the deadline raised), if it accepts "Sold out" or 0, or if the test is skipped, todo or marked to fail.
