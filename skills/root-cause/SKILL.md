---
name: root-cause
description: Use first for any flaky failure - a test or bug that fails now and then, a race, a timing bug - even when the cause looks clear from reading. Also for a bug that resisted - a first fix failed, or it cannot be reproduced. Not the first step of an ordinary reproducible bug. เทสต์พังบ้างไม่พังบ้าง, บั๊กที่เกิดเป็นบางครั้ง, race, ปัญหาจังหวะเวลา, บั๊กที่แก้แล้วไม่หาย, ทำซ้ำไม่ได้.
---

# root-cause

For a flaky failure (fails now and then, a race, a timing bug), even when the cause looks clear from reading, and for a bug that resisted: a first fix failed, or it cannot be reproduced. Change no code until something that ran shows the cause.

## 1. Loop and hypotheses
- One command that shows the symptom red with the same verdict each run (a flake: a pinned, high rate). Every probe and the fix run on it.
- List possible causes, each with the probe that would show it. A probe ran and printed something (a repro, an added log line tagged `[DEBUG-<4 hex>]`, a measurement, the installed library's source). Reading code and feeling sure is not a probe.
- Mark each `confirmed`, `ruled out` (by which probe) or `open`, in the work's thread so it survives a restart. A failed fix is evidence too: write down the premise it rested on and probe that.

## 2. After three ruled out, change the method
The way of looking is wrong; more guesses will not help. Do not stop to ask (only for a machine, an account or a log you cannot reach). Switch to a method that narrows by itself:
- **Instrument:** log every read and write of the state involved, with a monotonic time and who did it.
- **Bisect:** commits, inputs, config or test files, halving until one is left.
- **Read the source** of the installed version, not the API you remember.
- **Shrink** the repro until removing anything more makes the bug go away.

## 3. Flakes and races
A retry, a longer timeout or sleep, a looser assertion, a skip or rerunning until green **weakens a check** (rule 3): never a fix, not even a temporary one. A rerun is honest only when the cause is known and outside this change; say so.
- **Polluter** (passes alone, fails in the suite): run it after half of the earlier files, keep the half that breaks it, repeat until one file is left. Clean up what that file leaves behind (env var, cwd, cache, mock, temp file, timer, listener) where it is made, not in the victim.
- **Race:** log both sides with timestamps, then force the bad interleaving until it fails every time, with a gap far wider than any sleep, timeout or retry in the code, so a sleep-only fix still fails the test. Assert the bad outcome did not happen (no duplicate, no lost write), not only the good one. Fix with an ordering or an atomic step; a smaller window is not a fix.
- **Cause not shown** (no loop, and section 2 found nothing): end one of two ways, never in an endless hunt.
  - A probe shows a likely cause though the failure never reproduced: fix that cause, and say in the report (`Cause: likely, not reproduced`) and the PR that the failure was not reproduced.
  - No probe shows any cause: quarantine the test (out of the gating suite) or delete it, reported as a removal, not a fix, with a dated note of what was tried and a card (🅿) to restore it. A flaky test left in teaches agents to rerun ([Claude Code team](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/), Addy Osmani, 2026-11-16).

## 4. Fix
- First a regression test that fails on the current code for the confirmed reason; if it passes, it does not test the cause. For a guard or filter, one case per shape of the input (`${CLAUDE_PLUGIN_ROOT}/skills/review/references/guard-inputs.md`). No seam a test can reach: report that, never bend the test.
- For a flake, the test you leave behind forces the bad order itself on every run, never one that waits for luck.
- Smallest change that removes the cause; the loop and the related suite pass; `grep -rn 'DEBUG-<tag>'` finds nothing.
- **Link the escape** (once the cause is shown): find the commit that brought in the faulty line (`git log -S '<text>' -- <file>`, or `git blame -L <n>,<n> HEAD -- <file>` before the fix is committed) and its PR (`gh pr list --state merged --search <sha> --json number`), then log the miss: `echo '[{"check":"<the check that should have caught it, else other>","finding":"<the bug in one line>","outcome":"missed","cause":{"repo":"<repo>","pr":<n>,"sha":"<sha>","depth":<0-2>}}]' | node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/log.mjs" add --depth <that PR's review depth, else 1>`. Leave out what you could not find. Skip when that change got no review (no PR, an installed library) or the miss is already logged.
- Report symptom, cause (file:line, or `unproven` with the next probe), the probe's output, the fix, and the test failing before and passing after.
