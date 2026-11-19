# API exploratory heuristics

Pick by the criterion's risk; name the one you use in `.qa-backend/explore.md`. Each finding a criterion covers is a bug; one no criterion covers is a proposal. Sources in `research.md`.

## Who may do it (OWASP API1, API5) [R-owasp-1] [R-prior-5] [R-prior-8]
- **Another user's record (BOLA, IDOR).** A makes it, B reads, updates, deletes it by id, in the path, the query, the body and a nested object (`{"order": {"id": 7}}`). Also the ids just before and after, and an id from another tenant.
- **A role's action.** Each `## Roles` cell, asked directly: a refused role gets 401, 403 or 404 and nothing changes (read the record after). An admin-only path guessed from the contract (`/admin/…`, a `DELETE` beside a `GET`).
- **No or a bad credential.** No token, an expired one, one with a changed signature, one for a deleted account, another account's.
- **Errors that leak.** 403 for another's record where 404 is asked for tells an attacker the id exists.

## What the client may set (API3) [R-owasp-1]
- **Mass assignment.** On create and update, fields the client must not set: `owner`, `userId`, `role`, `isAdmin`, `price`, `total`, `status`, `id`, `createdAt`, `verified`. Read the record back.
- **Too much data.** A response that holds fields the caller may not see (another's email, a password hash, an internal flag).

## Input [R-tool-3]
- **Boundaries.** Each number, length and count at and next to its edges: 0, 1, the most, one more, negative, a decimal where an integer is asked, a huge number.
- **Types and shape.** Wrong type, `null`, empty string, missing required field, unknown extra field, a duplicated key, an empty or huge body, the wrong `Content-Type`.
- **Text.** Unicode, a very long string, leading and trailing spaces, a value that differs only in case (two accounts `Ann` and `ann`).

## State and time
- **Transitions.** Each move from each status, allowed and refused, and the same move twice (cancel a cancelled order, refund twice).
- **Replays.** The same create twice; with the same idempotency key it makes one record and answers the same; with a new key, two.
- **Races.** N identical requests at once against one limited thing (the last seat, a one-use coupon, a balance): `hurl --jobs 10 --repeat 10`. Count what was made. [R-tool-5]
- **Dependency order.** A record read before it is made, deleted while it is in use, a child of a deleted parent. [R-prior-8]

## Lists and limits (API4)
- **Pagination.** Page size 0, 1, the most, one more; a page past the end; a cursor from another user; a list with no limit that returns everything.
- **Rate limits.** Sign-in tried many times with a wrong password (on a local or staging API only).

## When something looks wrong
- A 5xx is always a finding. An error body with a stack, a SQL text, a file path or a secret is a finding.
- A response that does not match the contract (a missing field, a different type, a status the contract does not list) is a finding against the contract.
- A business flow a person could abuse at scale (API6): buying the last item for many accounts, many referrals from one person; propose a criterion when none covers it.
