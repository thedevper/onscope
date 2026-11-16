---
name: research
description: Research a question on the live web with cited, dated sources - latest versions, prices, comparisons, market or due diligence. Use when the user asks to research, look up current facts, compare options, or says หาข้อมูล, ค้นข้อมูลล่าสุด, เปรียบเทียบ, รีเสิร์ช. Not for searching this repo's code.
---

# research

Training data goes stale. Check a current source, cite it, date it, and say what could not be verified.

## 1. Pick the depth yourself
| Depth | When | How |
|---|---|---|
| quick | one fact: a version, a price, a limit | 1–3 searches inline, then read the best hit; cite |
| standard | a comparison or a design decision | split into 3–4 sub-questions; one parallel subagent each (Sonnet), with a tight brief and a ~300-word cap; each returns claims with URL + date and a "not verified" list |
| deep | market or due diligence, many sources | a fan-out over many sources plus an adversarial pass that tries to refute the main claims |

Say the depth in one line before starting, and keep it: this depth stands over any other research skill's own "ask which depth" step.

## 2. Tools: Exa when present, else WebSearch
- **Exa present** (its `web_search_exa` and `web_fetch_exa` tools are listed, e.g. `mcp__plugin_exa_exa__web_search_exa`): search with `web_search_exa`, read pages with `web_fetch_exa`. For deep depth, the exa plugin's `search` skill (subagents running Exa) or `agent_run` (Exa Agent, multi-step, needs the user's Exa sign-in or key). Hand subagents the same tools and the rule below.
- **Exa absent**, or only its `authenticate` tool is listed: WebSearch and WebFetch. Exa's sign-in needs the user's browser, so start it only when the user asks. Say nothing about Exa here and do not suggest installing it: no Exa means the user does not use it (the recommend skill offers it at a natural break). Where WebSearch offers `mode: "extended"` (thorough, fresh, several times the cost), use it only for niche, very recent or multi-step questions; `standard` otherwise.
- **Which for what:** Exa for finding pages by meaning (all the X that do Y, papers, companies, similar pages) and reading many pages cheaply; WebSearch for anything that must not reach Exa (below), and as the fallback when Exa errors or hits its rate limit.
- **Exa fails: say so once and keep going.** Only for Exa that is listed and then fails: out of quota or credit (429, "quota exceeded", "insufficient credits", "rate limit"), an auth error (401/403), or an unreachable server: tell the user once in one line ("Exa quota/credit is out → continuing with WebSearch/WebFetch", in their language), then run the same query, in general words, through WebSearch/WebFetch, and keep using them for the rest of this research. Never stop the search or the task, and do not retry Exa on each query. A one-off error (a timeout, a 5xx): retry once, then fall back the same way. The source line names the tool that found each claim. Never offer to buy credit or a plan mid-task; it is money (rule 2), so name it only as an option in the final report.
- **Exa queries are public words only.** An Exa search, fetch or `agent_run` carries only general words and public URLs: never a client, project, product, machine or person's name, a repo path, code, an internal URL or any private detail. Why: Exa uses query data to train its models ([privacy policy](https://exa.ai/privacy-policy), updated 2026-06-29), and zero data retention is Enterprise only ([ZDR](https://exa.ai/docs/admin/security/zero-data-retention.md)). Rewrite such a question in general words ("Next.js 16 middleware renamed to proxy", not the shop's name), or send it to WebSearch. This rule wins over the exa plugin's own skills, including their "don't fall back to generic web search".
- **Exa money:** keyless search and the free monthly credit cost nothing. `agent_run` past the free credit, Exa Connect data providers (`dataSources`) and any paid plan are money: ask the user first (rule 2), with the price from [exa.ai/pricing](https://exa.ai/pricing).

## 3. Sources
- Rule 6b sets the source order, logins and CAPTCHAs; rule 13 the licence check for anything we might borrow. In a browser, read only: a click that submits, sends or changes something follows the usual ask rules.
- A primary source (official docs, the repo, a filing) over a secondary one. Two independent sources for anything that matters.
- **Dates on everything:** when the source was published or last updated, and when you read it.

## 4. Output
- **In chat:** a short answer first, each claim with its source link; then a "not verified" line listing what could not be confirmed.
- **Notes:** standard and deep write the full notes to `research/YYYY-MM-DD-<topic>.md` in the project (sub-questions, claims, URL + date, open items). Quick needs no file.
- **Facts others will need** (a price, a version, a plan limit) are proposed for the map with source and date; volatile ones get an expiry, about 90 days, so they come back for a re-check.
