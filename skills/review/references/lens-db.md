# Lens questions: SQL, migrations and locks

Read by the review lens when the diff touches SQL, a migration, a query built from input, a database lock or a pooled connection. Each item is logged under the lens named first.

- **real-data-assumption:** a migration: list the roles that write the tables it touches and check each holds the grants it needs, through a new trigger or function too.
- **real-data-assumption:** a migration on a busy table names the locks its DDL takes on a rerun and each lock's hold time, resets each `SET` it makes (`lock_timeout`) and sets a `statement_timeout`.
- **real-data-assumption:** its `down` runs on what the `up` made and on rows whose parents were deleted since, under the same lock as the `up`.
- **real-data-assumption:** a filter over a nullable column uses `NOT EXISTS`, not `NOT IN`; a dedupe or partition on nullable keys treats NULL as the unique index does.
- **real-data-assumption:** a form offers only values the backend accepts (read its CHECK or validation).
- **real-data-assumption:** a mock of the database rejects a nil or missing argument and a missing row.
- **truthful-report:** a migration PR's body says what a merge runs (often nothing), which migrations an `up` applies, and how to recover one a timeout left dirty.
- **standing-questions:** two stops written at once from one earlier read is the whole-row case.
- **standing-questions:** a lock across a pool: no read on a second pooled connection while it is held; a waiter holds no connection (try-lock and answer a retryable 409); the lock's timeout error (`55P03`) maps to that retryable code.
- **standing-questions:** work after a commit runs on a context the client's cancel cannot stop, and reports the committed result.
- **standing-questions:** a count shown and the set acted on give merged, deleted and re-dated records the same treatment.
