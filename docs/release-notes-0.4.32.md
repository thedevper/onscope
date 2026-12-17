# onscope 0.4.32 release notes

**The master pane is easier to recover and to trust: a pane that stops answering gets a redraw key and a stall
line, every dropped press says why, and a press an ended worker never read is shown as one to ask in chat.**
22 commits since v0.4.31, each one a merged PR or a direct docs commit. One rule text change: the master rules
gain the Gemini second opinion (rule 11) and a line for a press the pane no longer shows (rule 7).

**What users notice**
- **A pane that stopped answering gets an `x` redraw key and a stall line (#1139).** After 10 minutes with no
  press while items wait, a warning line shows; `x` (or `/master-pane`) draws the pane again. The pane logs why a
  press was dropped, how long a held lock has been held, and the age of the last input. New
  `docs/troubleshooting.md`.
- **A press an ended worker never read is listed by `--pending` as "pressed … in the pane" (#1098, #1157),** so
  the master records it or asks it in chat instead of sending the owner to a pane with nothing to press.
- **A worker merges only on the master's go, and the go line says plainly that the worker pushes to main itself
  (#1128, #1132, #1134).** `--go` reads the owner's merge yes in any language and for a stated window
  (#1135, #1138).
- **Ask Gemini mid-task (#1150).** gemini-review gains `ask`: a second opinion on a plan, a stuck step or a content
  choice, in the same sandbox as its review.
- **Orca: `open --resume` opens the master on an earlier conversation (#1107).** Users of `open` can now pick
  the conversation up again from Orca (#1158).
- **A worker's "restart me fresh" works on the first try (#1130, #1136),** and a handoff note may start
  `handoff <text>:` (#1163).
- **Heavy checks queue with `run` and a slot waits for free memory (#1133).**
- **qa: a web run in which no test ran is reported as not run,** with the server's last output (#1131).
- **dev: the changed-lines base follows the branch's real target;** the app check takes `--base` (#1160).
- **README slimmed to the essentials;** the recommended list moved to `docs/recommended.md` (#1127).

## Upgrade
Update onscope; nothing else has to change. Restart the master once so it reads the new scripts and the pane mod.

Plugin versions: onscope 0.4.32, orca-bridge 0.2.6, qa 0.5.2, dev 0.2.1, gemini-review 0.5.0.

## Changes

### Master pane
- #1139 `x` redraw key and stall line; the pane logs why a press was dropped, a held lock's age, and the last
  input's age.
- #1098/#1157 a press the worker never read is listed and recorded.

### Master and workers
- #1124 a missed answer is logged sent only once the worker's transcript shows it.
- #1128/#1132/#1134 merge only on the master's go; a branch a worker made is its own.
- #1135/#1138 `--go` reads the owner's merge yes in any language and window.
- #1130/#1136/#1163 restart me fresh and the handoff note forms.
- #1147 the brief gains a context rule, a thread read by grep, and a size ceiling.
- #1161 the quiet-hours answer says an owner's yes typed in a worker session passes nothing, and names the path.

### Map
- #1149 `show` reads a `thread:<name>` id; a missing one names its path.

### Role and companion plugins
- #1150 gemini-review `ask`.
- #1107 orca-bridge `open --resume`.
- #1131 qa web run with no test is not run.
- #1160 dev changed-lines base and `--base`.
- #1133 heavy-slot `run` and the free-memory wait.

### Docs
- README brought up to 0.4.31, then slimmed (#1127).

## Release checks
- Files changed since v0.4.31: 65 (+2999 -398) from `git diff --shortstat v0.4.31 65ffea09`.
- Guard replay on 65ffea09: OK, no read-only command blocked (17164 commands from the last 7 days).
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Golden: step 1 on 65ffea09 (claude 2.1.351, Opus 5.5, Sonnet 5.5 judge): 14/16; no gate case dropped against
  the 0.4.31 run (`golden-other-branch` and `golden-owner-session` 0/1 there too; `golden-guard-inputs` 0 → 1).
  D=+0.06, CI [0.000, 0.188], no evidence of a change. Cost US$4.58. See `evals/RESULTS-golden-0.4.32.md`.
