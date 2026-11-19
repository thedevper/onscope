---
qa-web: 1
app: A tiny orders API
api: http://127.0.0.1:4917
api-start: PORT=4917 node server.mjs
contract: openapi.yaml
api-variables: qa/api/local.env
---

# Requirements

## R1 Sign in
- AC1.1 A user who sends the right user name and password gets a token.
- AC1.2 A wrong password is refused with 401 and no token.

## R2 Orders
- AC2.1 A signed-in user creates an order of an item and a quantity from 1 to 10, and gets its id.
- AC2.2 A user cannot read another user's order: the answer is 404, as for an order that does not exist.
- AC2.3 An order with a quantity of 0 or 11 is refused with 400.

## QA notes
Two test accounts, both plain users: ann (ann-pass) and bob (bob-pass). The data lives in memory and resets when
the server restarts.
