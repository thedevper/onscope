# Incident write-up format

A short, fixed shape for writing up a bug after it is fixed, so the next one is caught earlier. onscope only carries this format; it adds no gate and no check.

## When to write one
- **Data loss, security, or a bug that blocks real work**: the same bar as a hotfix.
- **An escaped bug**: one a review should have caught that reached the main branch or a release (logged `missed` in the review log). A finding fixed before its change merges, such as the master's finding on a worker's PR, is logged `missed` but needs no write-up.

Anything smaller gets a commit message that says why, and a card if a check needs work.

## Template
```markdown
# <NNNN>: <what broke, in one line>

## What happened
What the user or the system saw, and when it was noticed.

## Impact
Who and what it hit: data lost or exposed, work blocked, for how long.

## Executive summary
Three sentences at most: the cause, the fix, the guard added.

## Timeline
- <time>: introduced (commit or PR)
- <time>: noticed (how)
- <time>: fixed (commit or PR)

## Root cause
The cause, shown with the probe that proved it (the command, test or log line, and its output).

## Why every check missed it
One line per check, each saying why it did not catch this one (or "not run"):
- review:
- tests:
- golden:
- guards:
- the master:
- the worker (its own checks and report):

## Guards added
Each one linked: a PR, a test, a card or a rule.
- <guard> (<link>)

## Not fixed
What is left, and why (each with its card, if any).
```

## Where write-ups live
A project keeps its own write-ups, in its own repo or notes, so its private data (names, paths, logs) stays with the project. onscope carries only this format; an incident in onscope itself is written in general words.

The "why every check missed it" section is adapted from [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)'s `docs/postmortem` (MIT); see [CREDITS.md](../CREDITS.md).
