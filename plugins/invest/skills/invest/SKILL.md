---
name: invest
description: Personal investing analysis - a stock, an earnings print, a news event or crisis, or the market - from the user's own notes and free public data, numbers computed in code, always a bear case, kill criteria and scenarios, never orders; saved in the user's notes vault. Use when the user asks to analyse a stock, an event or the market, such as analyse NVDA, is this stock interesting, what does this news do, how did earnings go, where is the market now, is my thesis still intact, วิเคราะห์หุ้น, ข่าวนี้กระทบอะไร, งบออกแล้วเป็นไง, ตลาดตอนนี้เป็นไง, thesis ยังอยู่ไหม.
---

# invest

This skill glues; it does not repeat. It sets where the data comes from, the lines every answer keeps, and where the result is saved. Method for a given kind of question comes from other skills where they are installed (section 3).

## Hard lines
- **No orders.** Never a buy or sell call, a position size, a price order, or anything that touches a broker account or trading API (a hook stops known broker hosts). Scenarios, probabilities and what would change the view, only. Another skill's "Action: increase / trim / exit" or "positioning" field is left out.
- **Outside queries carry tickers and general words only**: never holdings, quantities, cost, weights, account details or a line from the vault. A hook stops any query holding a word from the user's private-words list; a stop means reword, never work around it.
- **Numbers come from code.** Every figure (growth, margin, multiple, return, base rate, probability-weighted value) is computed in a Python or shell step from fetched data and shown with its source and as-of date. A number nobody computed or sourced stays `unknown`; never estimate one to fill a table.
- **Facts and views apart.** Each fact carries `(source, date)`; each view is marked `View:` (in Thai replies `ความเห็น:`).
- **A bear case always**, also when the view is bullish; for a real decision, run the `bear-case` agent on the draft.

## 0. The config
Every path and private word comes from the user's config, never from this plugin: `$INVEST_CONFIG`, else `~/.claude/invest/config.json` (under `$CLAUDE_CONFIG_DIR` when set). Its keys are listed at the top of `scripts/lib/config.mjs` in this plugin: `vault`, `marketData`, `calls`, `ledger`, `privateWords`, `privateWordsFile`, `brokerHosts`, `save`. No config: say so in one line, offer to write one with the user (paths they name; the private words they choose, never guessed), and answer from public data only, saving nothing.

## 1. Read the user's own data first
1. **Vault** (`vault`): read its `CLAUDE.md` once, if any, and follow its layout and privacy rules; note `git -C <vault> rev-parse HEAD` when it is a git repo, as the read-at commit (section 5). Look for the ticker's thesis, its trades and news notes, and earlier analyses of the same kind of event. History is as of each item's own date; a current view as of its `updated:`; say which.
2. **Event history** (`marketData`, optional): a point-in-time JSON-lines store (`event`, `symbol`, `reference_period`, `first_seen`). Query it in code for past instances of the same event, their dates and what was known when.
3. **Calls** (the `calls` skill): open calls on the same ticker or event, and the score so far.
4. Missing folder or file: say so in one line and go on. A failed read is reported as failed, never as "none".

## 2. Outside facts from free sources
| Need | Free source |
|---|---|
| Fundamentals, filings | SEC EDGAR: `data.sec.gov/api/xbrl/companyfacts/CIK##########.json` (`filed` is the as-of date), `submissions/`, the 10-K/10-Q/8-K text. A generic User-Agent; if SEC refuses it, ask the user which contact to send. |
| Macro series | FRED / ALFRED (`fred.stlouisfed.org/graph/fredgraph.csv?id=<SERIES>`; ALFRED for the value known at the time) |
| Prices, returns | a free price library such as yfinance, for personal analysis only: never shared or published |
| Consensus, guidance, news | a web research skill (such as onscope's `research`) at standard depth, each figure marked `[secondary]` with its outlet and date |

Fetch in code and keep the URL and the fetch date beside each number.

## 3. Method from other skills, when installed
Call a skill for its method and feed it the data above, not its paid connectors. Its Word, Excel or PowerPoint output only when the user asks for one.

| Question | Skill, if installed |
|---|---|
| Before earnings | `equity-research:earnings-preview` |
| After earnings | `equity-research:earnings-analysis`: its beat/miss and thesis-impact steps, not the long report |
| Thesis new or still intact | `equity-research:thesis-tracker` on the thesis note |
| What is coming up | `equity-research:catalyst-calendar` |
| What is it worth | `financial-analysis:comps-analysis`; `financial-analysis:dcf-model`, led by a reverse DCF (the growth the price implies) |
| An event, a crisis, the market | none: sections 4 and 5, with base rates from section 1.2 |

None installed: use section 4 alone.

## 4. Every answer has
- **Bull and bear**: the strongest case each way from the same facts.
- **Base rates or analogs** when the data or a cited study has them: what happened after past instances, with **n** and the window; say plainly when n < 10 or there are none.
- **Scenarios** (usually bear / base / bull) with probabilities summing to 100, what each needs to be true, and the first sign of each.
- **Kill criteria**: metric, threshold and date that would prove the view wrong.
- **Pre-mortem**: "a year on this was wrong - the most likely reason why".
- **A call**: when the view can be scored, offer to write it with the `calls` skill (a confidence 0-100, a resolution date, the kill criteria, written before the event).

## 5. Reply, then save
Reply in the user's language: the short answer first (two or three lines), then the section 4 parts, then the unknowns and unverified items, then one line on the data used, the skills called and where the note was saved. Tickers, company names, metrics and quotes stay as written.

Save in English, in the vault, where its `CLAUDE.md` or templates say (an analysis, a thesis, a trade the user tells about); with no rule there, `invest/analysis/YYYY-MM-DD-<topic>.md` with frontmatter `type: analysis`, `created:`, `review_on:`, then Question, the section 4 parts and Sources. When the config has `save`, write the notes into a new empty staging folder at their vault paths and run `<save> "invest: <topic>" <staging folder> <read-at commit>`, and report its result as it says it. Without `save`: never overwrite a note with the user's uncommitted edits or one changed since the read-at commit; in a git vault commit only the files written. Numbers from the outcome ledger stay out of every query, message and commit outside the vault.

Credits: `CREDITS.md` at the plugin root.
