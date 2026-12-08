---
qa-web-bug: 1
id: BUG-1
title: A user reads another user's order
severity: critical
status: open
criteria: [AC2.2]
found: 2026-11-19
url: http://127.0.0.1:4917/orders/1
test: qa/api/bugs/BUG-1-read-other-order.hurl
---

## Steps
1. POST /login as ann and keep the token.
2. POST /orders as ann with {"item": "tea", "qty": 1}; the answer is 201 with an id.
3. POST /login as bob and keep the token.
4. GET /orders/<that id> as bob.

## Expected
404, as for an order that does not exist (AC2.2).

## Actual
200 with ann's order: {"id": 1, "owner": "ann", "item": "tea", "qty": 1}.
