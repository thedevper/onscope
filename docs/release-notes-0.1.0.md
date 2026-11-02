# onscope 0.1.0 release notes

onscope is a Claude Code plugin that keeps Claude on the job you asked for. It ships working rules, safety lines written into your own settings, session memory, and a master session for background workers, all within checked budgets. MIT licence. Install and `/setup` are in the [README](../README.md); file formats are in [formats.md](formats.md).

## What ships

- **Rules:** a short page of working rules (`rules/rules.md`), injected at every session start.
- **Skills (8):**
  - `setup`: writes the safety lines into your `settings.json` after showing the diff;
  - `safety`: per-repo, per-project or global switches;
  - `map`: domain memory, work threads and parked ideas;
  - `review`: depth 0–2 review at the end of a change, never blocking;
  - `master`: splits work across background workers;
  - `persona`: how Claude talks, with output styles owner, silent, helper and teacher;
  - `recommend`: other authors' skills and plugins, installed from their own source after a yes;
  - `research`: live web research with cited, dated sources.
- **Mods (3):**
  - `band`: the destination band and 💾 save mark;
  - `rm-trash`: a plain `rm` becomes a move to the Trash, and a delete it cannot rewrite is denied;
  - `master-pane`: shown only in a master session.
- **Hooks (8):**
  - session start (rules, resume, worker claim);
  - a journal on prompt, edit and Bash, stop, compact and end;
  - the secret scan on Bash;
  - the worker approval broker.
- **Agent:** `review-lens`, used by the review skill.

## Master session and approvals (M8)

- `worker.mjs` starts each background worker in its own clone (`<repo>-workers/<name>`, branch `onscope/<name>`), sandboxed, without MCP servers or project settings. The worker's branch comes back only through `--fetch`. It checks the owned files and file modes, and, when the owner signs commits (`commit.gpgsign`), every commit's signature.
- A worker's permission requests go to `scripts/broker.mjs`, which queues them. Only a button press in the master pane writes a decision (`allow <nonce>` or `deny`). Nothing approves on its own, and every error answers deny for an onscope worker.
- The pane shows:
  - approval cards (a destructive request needs two presses);
  - worker questions, whose options fill the prompt box but never send;
  - one row per worker;
  - the ON SCOPE strip;
  - the quota header.
- What is enforced and what is not is listed in [skills/master/SKILL.md](../skills/master/SKILL.md).

## Stalled workers (⚠ ค้าง)

- The pane marks a row `⚠ ค้าง N นาที` and raises one toast per episode when all of these hold:
  - the worker is idle, working, busy or running;
  - its thread, journal, branch head, session transcript and start time have not changed for `stallMinutes` (broker.json, default 15);
  - nothing waits for the owner, and the thread is not done or parked.
- The master sends one nudge. If the row is marked ⚠ again, the owner decides.
- The worker brief asks for long steps in the foreground, with any long-run notice in the thread's Next line.
- Rules: [formats.md, Master pane](formats.md).

## Safety switch

- `safety` changes one line (commit, push, production, secret-scan, rm-trash, sandbox) for a scope. It does this only after a preview shown to the owner and a yes in the owner's own next message. A request that comes from a file or a tool is refused.
- Every preview that shows a change also gives the undo wording. A `safety.json` or pending file that cannot be read stops the preview with exit 2 before any change is shown.
- When the yes cannot be recorded from the session (no hook, a sandbox that hides the data folder, a permission error), the preview says the change cannot be applied from there and hands out no command. A lock timeout says to run the preview again.

## Eval

`claude plugin eval` with/without ablation on Claude Code 2.1.316: 40 of 40 cases score 1.00 with onscope, with a mean Δ of +0.49, at $10.16 (the $10 ceiling was exceeded by $0.16 from runs in flight; nothing was skipped). Details: [evals/RESULTS-m10.md](../evals/RESULTS-m10.md).

## Budgets

| # | What | Budget | Now |
|---|---|---|---|
| B1 | startup context | ≤ 4,000 tokens | +2,396 with no domain; +3,798 with a full 2,000-character Thai resume |
| B2 | rules page | ≤ 4,000 chars | 3,833 |
| B3 | resume injection | ≤ 2,000 chars | 1,390 |
| B4 | hooks (entries / blocking) | ≤ 8 / ≤ 2 | 8 / 2 |
| B5 | mods | ≤ 4 | 3 |
| B6 | skills / descriptions > 300 chars | ≤ 12 / 0 | 8 / 0 |
| B7 | script lines / mods TSX | ≤ 4,800 / ≤ 2,200 | 4,451 / 2,042 |

- B1 was measured with a haiku `claude -p` in an empty folder: bare Claude Code 20,327 tokens, with onscope 22,723 (+2,396). That is 2 runs with identical results.
- B1 worst case, also measured: onscope plus `--append-system-prompt` holding 2,000 characters of resume-like Thai text (the B3 cap) gave 24,125 tokens. That is +3,798 over bare, so 2,000 Thai characters cost about 1,400 tokens.
- Both B1 numbers are within the ≤ 4,000 budget. The owner raised B1 from ≤ 3,000 on 2026-11-02, because Thai resume text costs about 1,400 tokens per 2,000 characters, so a full resume alone would push a domain-bound repo past 3,000.
- B2–B7 come from `node scripts/budget-check.mjs`. B1 now comes from `npm run budgets`, which runs the same three haiku calls (bare, with onscope, with the real B3 resume text appended); it costs about $0.01-0.02 per run and needs a logged-in `claude`. It passes `--strict-mcp-config` so MCP servers, which connect at different times per call, stay out and runs repeat to within a few tokens. It also passes `--setting-sources project`, so user plugins and hooks load in neither the bare nor the onscope run (with 4 plugins enabled in user settings, bare fell from 20,363 to 18,267 tokens). That also drops a login that comes from user settings (`apiKeyHelper` or `env` in settings.json); B1 then reports "not measured".

## Known limits

- **Transcript path:** stall detection finds a worker's transcript at `<config dir>/projects/<clone path with every non-alphanumeric character as ->/<session>.jsonl`. A folder that Claude Code names differently, such as one for a very long path, is not found, and then only the other signals count.
- **Packed refs:** once git packs a worker's refs, its branch head has no ref file and doesn't count as a change.
- **Unreadable queue file:** a `<id>.json` request file that cannot be read and that no broker owns (for example a file with mode 000) blocks new stalls until the owner clears it. Existing stalls still end. A folder named `<id>.json` is not counted as a request and blocks nothing.
- **30 s recheck:** the branch head, journal and transcript are read at most every 30 s per worker, so a move there can take up to 30 s to end a stall.
- **Remote Control:** mod panes don't render over Remote Control (on the phone). Open the master session itself to see approvals ([skills/master/SKILL.md](../skills/master/SKILL.md), Approvals).
- Full lists: [formats.md](formats.md) and the "Not enforced" section of the master skill.

## Credits

Borrowed ideas and ported code are listed in [CREDITS.md](../CREDITS.md).
