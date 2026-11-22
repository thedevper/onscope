# invest

A Claude Code plugin for personal investing analysis that never trades. It answers questions about a stock, an earnings print, a news event or the market from your own notes and free public data, computes every number in code, keeps facts apart from views and writes a bear case every time. It scores your calls, so you can see whether your confidence means anything, and it measures the one outcome that decides it all: your return after fees, tax and FX against simply buying and holding a benchmark such as VOO.

It works alone and needs no other plugin. It is optional: onscope never reads it or depends on it.

## What it does

| Part | How |
|---|---|
| `invest` skill | Reads your vault (your notes folder) and event history first, then free sources (SEC EDGAR, FRED, a free price library), and Anthropic's equity-research and financial-analysis skills for method when installed. Every answer has bull and bear cases, base rates with their n, scenarios summing to 100, kill criteria and a pre-mortem; it is saved in your vault. |
| `calls` skill and `scripts/calls.mjs` | A call is one sentence that will be plainly true or false on a date, with your confidence 0-100 and kill criteria, written before the event. It resolves to 1 or 0, never in between; a call that cannot resolve is voided. The script scores the record with the Brier score and the Brier skill score against a base rate, prints calibration buckets and writes the weekly review. |
| `scripts/outcome.mjs` | Reads a CSV ledger you keep outside the vault (money in and out, the portfolio's value after fees and tax, the benchmark's total-return price and the FX rate) and prints the money-weighted return of the portfolio and of buy-and-hold with the same cash on the same dates. It sends nothing and writes nothing. |
| `bear-case` agent | Reads one analysis and writes the strongest honest case against it, with kill criteria and first signs to watch. |
| Hooks | At session start, one line naming the calls due to resolve (nothing when none). Before a web search, web fetch, Exa search or a URL in a shell command, a query holding a word from your private-words list is stopped (a word sent another way, such as curl --data or a URL written without `https://`, is not seen). Before a shell command or web fetch, a known broker or trading API host is stopped: a partial list of common brokers and exchanges, read as written in the command or URL, so add your own broker under `brokerHosts`. The whole host is stopped, so an exchange's free public price endpoint on it (such as a ticker path) is stopped too: take prices from a data source instead. A broker's MCP server (an order tool such as `place_order`) is not guarded: leave broker MCP servers uninstalled. It is one layer; the skills never write an order either. |

Its hard lines: no orders, numbers from code, facts and views kept apart, a bear case always.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install invest@onscope
```

## Set up

Every path and private word lives in your own config, never in the plugin: `~/.claude/invest/config.json` (or the file `$INVEST_CONFIG` names). Say "set up invest" and Claude writes it with you. Its keys (all optional):

```json
{
  "vault": "~/notes/example-vault",
  "marketData": "~/data/example-market-events",
  "calls": "~/notes/example-vault/invest/calls.jsonl",
  "ledger": "~/private/example-ledger.csv",
  "privateWords": ["example-broker", "my account"],
  "privateWordsFile": "~/private/example-private-words.txt",
  "brokerHosts": ["api.example-broker.com"],
  "save": "~/notes/example-vault/bin/save.sh"
}
```

`calls` defaults to `<vault>/invest/calls.jsonl`. `save`, if set, is your own script that commits notes into the vault safely; without it the skill follows the vault's own `CLAUDE.md`. The ledger must sit outside the vault.

## Use

Say to Claude:
- "Analyse ACME before its earnings next week" / "วิเคราะห์ ACME ก่อนงบออกสัปดาห์หน้า"
- "What does this rate decision do to the market?" / "ข่าวดอกเบี้ยนี้กระทบตลาดยังไง"
- "Is my thesis on ACME still intact?" / "thesis ACME ยังอยู่ไหม"
- "Write the bear case for this analysis" / "เขียน bear case ให้บทวิเคราะห์นี้"
- "Write a call: ACME's revenue grows more than 10% this quarter, 65%" / "บันทึก call: รายได้ ACME โตเกิน 10% ไตรมาสนี้ มั่นใจ 65%"
- "Resolve my due calls" / "ตัดสิน call ที่ครบกำหนด"
- "How calibrated am I? Show my Brier score" / "คะแนน Brier ของฉันเป็นยังไง"
- "Run the weekly calls review, and schedule it every Sunday" / "รีวิว call ประจำสัปดาห์ แล้วตั้งให้ทำทุกวันอาทิตย์"
- "Did my portfolio beat buying and holding VOO?" / "พอร์ตชนะถือ VOO เฉยๆ ไหม"

## With onscope

With onscope installed too, an onscope master can start a worker with `--role invest`: [onscope-role.json](onscope-role.json) gives that worker both skills, the rules in [onscope-role.md](onscope-role.md), `calls.mjs check` as a done-check that blocks, and review questions on the bear case, numbers from code, facts and views, no orders, calls, privacy and base rates. Without onscope these files are never read.

## Files

- `skills/invest/SKILL.md`, `skills/calls/SKILL.md`: the two skills.
- `scripts/calls.mjs`, `scripts/outcome.mjs`, `scripts/lib/config.mjs`: the scoring, the outcome and the config reader. Node's standard library only; nothing is sent anywhere.
- `agents/bear-case.md`: the bear-case agent.
- `hooks/`: the session-start line and the two guards.
- `onscope-role.json`, `onscope-role.md`: read only by onscope.

This plugin is not financial advice. It writes scenarios and probabilities for your own analysis.

## License

MIT; see [CREDITS.md](CREDITS.md).
