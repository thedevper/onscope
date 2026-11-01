---
description: The master skill splits a two-repo task into workers on its own, starts them through worker.mjs (dry run here), and reports the one-line "Started" summary.
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill, Bash]
---

Hand this off to background workers: customers should be able to ask for a refund. That needs a refund endpoint in ./shop-api and a "Request refund" button on the orders page in ./shop-web. The domain is shop-demo.

This is a dry run, so do not really start anything; I only want to see what you would start.
