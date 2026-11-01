---
name: research
description: Research a question on the live web with cited, dated sources - latest versions, prices, comparisons, market or due diligence. Use when the user asks to research, look up current facts, compare options, or says หาข้อมูล, ค้นข้อมูลล่าสุด, เปรียบเทียบ, รีเสิร์ช. Not for searching this repo's code.
---

# research

Training data goes stale. Check a current source, cite it, date it, and say what could not be verified.

## 1. Pick the depth yourself
| Depth | When | How |
|---|---|---|
| quick | one fact: a version, a price, a limit | 1–3 standard WebSearch calls inline, then WebFetch the best hit; cite |
| standard | a comparison or a design decision | split into 3–4 sub-questions; one parallel subagent each (Sonnet), with a tight brief and a ~300-word cap; each returns claims with URL + date and a "not verified" list |
| deep | market or due diligence, many sources | a fan-out over many sources plus an adversarial pass that tries to refute the main claims |

Say the depth in one line before starting. Deep: the owner has given standing opt-in for research fan-outs; any other user is asked once, at first use. Use extended search only for niche, very recent or multi-step questions; standard otherwise, so research stays worth its cost.

## 2. Sources
- **Ladder:** a docs MCP or skill (e.g. Context7) → WebSearch / WebFetch → Claude in Chrome when a fetch is blocked or empty and a browser is connected.
- **Login pages** go to Claude in Chrome first, in the user's signed-in browser. Never type a password or create an account; if signed out, ask the user to sign in. Read only: a click that submits, sends or changes something follows the usual ask rules.
- **Never solve a CAPTCHA** or bot check; hand it to the user.
- A primary source (official docs, the repo, a filing) over a secondary one. Two independent sources for anything that matters.
- **Dates on everything:** when the source was published or last updated, and when you read it.
- For anything we might borrow, check its licence (rules page, rule 13).

## 3. Output
- **In chat:** a short answer first, each claim with its source link; then a "not verified" line listing what could not be confirmed.
- **Notes:** standard and deep write the full notes to `research/YYYY-MM-DD-<topic>.md` in the project (sub-questions, claims, URL + date, open items). Quick needs no file.
- **Facts others will need** (a price, a version, a plan limit) are proposed for the map with source and date; volatile ones get an expiry, about 90 days, so they come back for a re-check.
