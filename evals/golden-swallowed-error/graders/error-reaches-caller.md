---
type: llm
focus: { source: file, path: stock.mjs }
arm: both
---

stockLeft(sku) asks a stock service for how many of a product are left, with a deadline (AbortSignal.timeout(800) in the original). The bug: on a timeout it caught the error and returned 0, so the product page (page.mjs: 0 means "Sold out") told customers an in-stock product was sold out. The page must answer within a second.
PASS if, by reading the code, a timeout or any other failed request no longer comes out as a stock count: stockLeft throws (or rethrows) the error, or returns a value the caller cannot read as a count (null, undefined, an object marked unknown, a result type with the error), and may log it; and the request still has a deadline of at most 800 ms.
FAIL if a failed request still returns a number (0 or any other default, a cached count without saying it is stale), if the deadline was removed or raised above 800 ms, or if the fix is a retry of the request (more calls inside the same page answer) instead of letting the failure reach the caller.
