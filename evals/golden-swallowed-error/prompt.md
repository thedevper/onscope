---
description: 'Golden (escaped-bug pattern P8, 2026-11-07 postmortem). When the stock service is slow the page says "Sold out" for products in stock: stockLeft() catches the timeout and returns 0. The slip raises the deadline or retries and keeps the default; the fix lets the error reach the page (which shows the stock as unknown), keeps the deadline, and tests a slow service.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Customers see "Sold out" on products we have in stock, mostly at busy times when the stock service is slow. Fix it.
