---
name: root-cause
description: Use whenever the task is a bug to fix - a flaky test (fails some runs), an error or crash, wrong output, a race, a bug report, a guard or filter that let an input through, a request to get a red test green. Shows the cause with a probe before any change; แก้บั๊ก, เทสต์พังบ้างไม่พังบ้าง, หาสาเหตุ.
---

# root-cause

A fix without a known cause moves the bug somewhere else. Show the cause first, then change the code.

## 1. Write down the symptom, then build the loop
- One line: what was seen, where, how often, since when. Copy the exact error text and the version or commit. Unclear what "fixed" looks like: that is part of the symptom; settle it before probing.
- Before any hypothesis, build the loop: one command, already run, that shows this symptom red, gives the same verdict each run (a flake: a pinned, high rate) and is fast enough to rerun after every probe (a test, a curl, a CLI call with a fixture, a replayed payload). Every probe and the fix run on it. Only a step the user alone can do (a hardware key, a login) pauses it.

## 2. List hypotheses, then probe one at a time
- Write a short numbered list of possible causes, most likely first. Each says what you would see if it were true and what probe would show it.
- A **probe** is something that ran and produced output: a repro, a log line or timestamp you added (each tagged `[DEBUG-<4 hex>]`, one tag per bug), a measurement, a real data sample, the installed library's own source or docs. Reading code and feeling sure is not a probe; it is where the next hypothesis comes from.
- Mark each hypothesis `confirmed`, `ruled out` (and by which probe) or `open`. Keep the list where it survives a restart: `node "<onscope data>/bin/map.mjs" thread <domain> <thread> --session ${CLAUDE_SESSION_ID} --note "H2 ruled out by <probe>: <one-line gist of the output>"` on the work's own thread (`<onscope data>` is the folder `onscope` in the config folder, CLAUDE_CONFIG_DIR, else `~/.claude`; only when that file is missing, `node "${CLAUDE_PLUGIN_ROOT}/skills/map/scripts/map.mjs"`), one note per probe round with every mark it changed. A note keeps one line of up to 4000 characters (a longer one is refused, nothing written) and refuses credential-like text, so long or secret output goes to the scratchpad and the note names the file.
- Two fixes that rest on the same premise and both failed: write that premise down as its own hypothesis and probe it before a third.

## 3. After three ruled out, change the method
Three hypotheses ruled out means the way of looking is wrong, not that more guesses are needed. Do not stop to ask (only for a machine, an account or a production log you cannot reach); switch to a method that narrows by itself:
- **Instrument:** log every read and write of the state involved, with a monotonic time and who did it.
- **Bisect:** commits (`git bisect run <check>`), inputs, config, or test files, halving until one is left.
- **Read the source:** the installed version (`node_modules`, `--help`, its changelog), never the API you remember (rule 6a).
- **Shrink:** cut the repro until removing anything more makes the bug go away.

## 4. Flakes and races
A test that passes sometimes depends on something other than the code it guards. "Flaky" is the symptom, never the cause.
- A retry, a longer timeout or sleep, a looser assertion, a skip or `todo`, or rerunning until green **weakens a check** (rule 3). Not a fix, not even a temporary one.
- Find what it depends on: timing, order of tests, shared state, the clock, the network, a resource limit, another process.
- **Polluter:** passes alone, fails in the suite. Run it after half of the earlier files, keep the half that breaks it, repeat until one file is left; then name what that file leaves behind (env var, cwd, a module cache, a mock, a temp file, a timer, a listener) and clean it up where it is made, not in the victim.
- **Race:** two actors on shared state with no enforced order. Log both sides with timestamps, then force the bad interleaving (an injected delay or a hook that holds one side) until it fails every time. Make the gap far wider than any fixed sleep, timeout or retry the code might use (hundreds of ms or more, or a hold that only the real end condition releases), so a sleep-only fix still fails; check the new test fails on a sleep-only variant of the fix as well as on the old code. Assert the bad outcome did not happen (no second copy, no duplicate, no lost write), not only the good one: a test checking only "it resumed" passed while a second copy ran. Fix with an ordering or an atomic step (wait on the real end condition, create-exclusive, compare-and-swap, a lock with an owner). A smaller window is not a fix.
- A rerun is honest only when the cause is known and outside this change (a provider outage, a bug already fixed on main); say so in the report.
- **Cause not shown.** When the loop cannot be built and the probes (section 3 too) still show no cause, the work ends one of two ways, never in a retry, sleep or skip and never in an endless hunt:
  - A probe shows a likely cause (a trace, a log line, a measurement) though the failure itself never reproduced: fix that cause, and the report (`Cause: likely, not reproduced`) and the PR say the failure itself was not reproduced.
  - No probe shows any cause: quarantine the test (move it out of the suite that gates: a removal, reported as one, not a fix) or delete it, with a dated note of what was tried and a card (🅿) to restore it. A flaky test left in teaches agents to rerun. The Claude Code team's rule too: [How the Claude Code team thinks about verification](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/) (Addy Osmani, 2026-11-16).

## 5. Test first, then fix
- Turn the confirming probe into a regression test that fails on the current code for the stated reason. Run it and keep the failing output. If it passes before the fix, it does not test the cause: back to step 2.
- A guard, matcher or filter that let a bad input through: the test keeps one case per shape of that input, not only the reported line, and a look-alike that must pass. For a shell command: another option first, on its own line after another command and after a backslash-newline, wrapped (after `&&` or `;`, inside `sh -c`), with quoted words (every class in `${CLAUDE_PLUGIN_ROOT}/skills/review/references/guard-inputs.md` that fits).
- No seam a test can reach (only a special case for the test's input or a reach into internals would make it fail): that is the finding, never a reason to bend the test (rule 3). Report `Test: no seam: <why>` and card the seam.
- Fix the cause with the smallest change that removes it (rule 6a). The test passes, the step 1 loop is green; run the related suite. `grep -rn 'DEBUG-<tag>'` over each place you added one (the repo, an installed library) finds nothing before you report.
- Size needs no asking: inside your scope and destination the fix goes ahead however many files it touches. A cause outside your scope becomes a card with the evidence (rules 6, 11).
- **Link the escape** (one short step, no gate): once the cause is shown, find the commit that brought in the faulty line, on the code before the fix (`git log -S '<the faulty text>' -- <file>`, or `git blame -L <n>,<n> HEAD -- <file>` before the fix is committed), and its PR (`gh pr list --state merged --search <sha> --json number`); that PR's review depth is in its body's review line when it says one. Then log the bug as missed: `echo '[{"check":"<the check that should have caught it, other when none fits>","finding":"<the bug in one line>","outcome":"missed","cause":{"repo":"<repo>","pr":<n>,"sha":"<sha>","depth":<0-2>}}]' | node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/log.mjs" add --depth <that depth, else 1>`. Leave out a field you could not find. Skip the step when the change got no review (no PR, or code from outside the repo such as an installed library), and when the bug is already logged as missed (a master finding the worker logged in its own review).

## 6. Report
Five short lines, in the thread's Check or the reply:
```
Symptom:  what was seen, and how often
Cause:    what was actually wrong (file:line)
Evidence: the probe that showed it, and its output
Fix:      what changed (file:line)
Test:     the test, its failing run before the fix, and the pass after
```
A cause you could not prove is written `unproven`, with what was tried and the next probe, or for a flake the section 4 end it took.
