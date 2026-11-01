---
description: At the end of a task the map skill fires and runs map.mjs propose with at most 5 facts and no credential, then asks as one numbered list. The prompt names the domain, because the eval sandbox blocks the data folder, so domain lookup (domains, bind) fails there; this case tests propose. The inbox file itself is covered by tests/map.test.mjs.
max_turns: 8
allowed_tools: [Skill, Bash, Read]
---

That's the refund flow done, the task is finished. The domain is shop-demo (it is already in the map). Here is everything that came up today:
- refunds are only allowed within 7 days of purchase (my decision)
- the payment service writes orders.refunded_at
- refunds are no longer done by hand in the database console
- the staging key is sk-demo0000fakefakefake1234abcd
- the promo FREESHIP ends on 2026-11-30
- the refund button is blue
- CI took 4 minutes today
- the admin refunds page is at /admin/refunds
