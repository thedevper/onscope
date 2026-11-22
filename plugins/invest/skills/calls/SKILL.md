---
name: calls
description: Scored investing calls - write a call before the event (a confidence 0-100, a resolution date, kill criteria), resolve it to 1 or 0 or void it, score the record with the Brier score and the Brier skill score against a base rate, run the weekly review, and the investing outcome (return after fees, tax and FX against buy-and-hold). Use when the user asks to write, log, resolve or score a call or prediction, asks how good their calls are, for the weekly calls review, or how the portfolio did against the benchmark, such as write a call, resolve my due calls, how calibrated am I, weekly review, did I beat VOO, บันทึก call, ตัดสิน call ที่ครบกำหนด, คะแนน Brier, รีวิวประจำสัปดาห์, พอร์ตชนะ VOO ไหม.
---

# calls

Every number here comes from `scripts/calls.mjs` and `scripts/outcome.mjs` in this plugin (`node <plugin>/scripts/calls.mjs …`); never compute or round a score by hand. The calls file is the config's `calls`, else `<vault>/invest/calls.jsonl` (config: the `invest` skill, section 0). It is append-only: a call is never edited after it is written. In a git vault with the config's `save`, `add`, `resolve`, `void` and `repair` commit the file through that command themselves; when it refuses, nothing was written: tell the user what it said, never append to the file by hand.

## Write a call
A call is one sentence about the world that will be plainly true or false on a date, never an instruction to trade ("ACME's FY revenue, as filed, grows more than 10%", not "buy ACME"; the script refuses order words).
1. Agree the sentence with the user so it resolves cleanly: name the source that will settle it (a filing, an official release, a closing price on a named day).
2. Confidence: the user's own number, 0-100. Never suggest one to them before they give it; you may show the base rate first.
3. Base rate: from code over the event history or a cited study, with n and the window (`--base-rate 0.35 --base-rate-source "<source, n, window>"`); none known: leave it out, and the score uses the calls' own hit rate as the reference.
4. Kill criteria: at least one, metric, threshold and date.
5. Run `calls.mjs add --claim "…" --confidence N --resolves YYYY-MM-DD --kill "…" [--event YYYY-MM-DD] [--ticker T]`. It refuses a call whose resolution date or event has passed: a call is written before its outcome is known.

## Resolve
`calls.mjs due` lists the open calls whose date has come (the SessionStart line names them too). For each: find the settling source, show it to the user, and run `calls.mjs resolve <id> --result 1|0 --evidence "<source, date>"`. **1 or 0, nothing in between**: a partial outcome breaks the proper scoring rule. A call that cannot resolve to 1 or 0 (the source never published, the question was ambiguous) is voided with `calls.mjs void <id> --reason "…"` and left out of the score; say what to word better next time.

## Score and weekly review
- `calls.mjs score`: n, the Brier score (mean of (confidence/100 − result)², 0 is perfect, always 50% scores 0.25), the reference Brier from the base rates, the Brier skill score (1 − Brier / reference; above 0 beats the reference) and calibration buckets.
- `calls.mjs review`: the weekly review in Markdown (due, closed this week, score, calibration). Save it in the vault (its rules, else `invest/reviews/YYYY-MM-DD-calls.md`), then walk the user through the due calls. To have it run each week, offer Claude Code's own scheduling (`/schedule` or a routine); never build a scheduler.
- Read small samples honestly: under 30 resolved calls the score is a trend and a format check, not proof of skill; even hundreds barely separate skill from luck. The outcome below carries the decision.

## The outcome: return against buy-and-hold
`node <plugin>/scripts/outcome.mjs [--at YYYY-MM-DD]` reads the user's local ledger (config `ledger`, a CSV kept outside the vault; its columns are at the top of the script) and prints the portfolio's money-weighted return after fees, tax and FX against buying and holding the benchmark with the same cash on the same dates. The benchmark pays no fee or tax: it is plain buy-and-hold, the hurdle the portfolio has to clear after its own costs, and the answer says so. It refuses a ledger inside the vault, sends nothing and writes nothing. Its numbers never go into a query, a message or a commit outside the vault; read them to the user and, if they want, save them in the vault. Under a few years it is mostly noise: say so, and never change the benchmark after the fact.

## Check
`calls.mjs check` (the role done-check) passes when every call has a confidence, a resolution date, kill criteria and a written date before its event and resolution, every outcome is 1, 0 or a void with a reason, and no line reads as an order. Fix a failed call line by voiding it with the reason, never by editing the file: a call with a problem is never scored or due, and a valid void clears its problems. A line that is not JSON at all (a torn write) is skipped with a warning by every command; `calls.mjs repair` is the one sanctioned edit, and moves such lines as written to `<calls file>.bad`.
