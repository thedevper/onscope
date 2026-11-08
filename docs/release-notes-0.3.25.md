# onscope 0.3.25 release notes

**A hotfix release after 0.3.24, for a bug that blocked real work.** A worker whose turn stopped at Claude Code's
usage limit sat idle while the pane drew it as working, so nothing woke it after the reset and an owner answer it
had just received waited about 30 minutes. The pane now shows such a worker as stopped and wakes it once after the
reset (#159).
**Also: the pane's focus after ทิ้ง and เปลี่ยน, and reports bound to their session (#154). A done check that counts
failures stays open, and stale question stamps are ignored (#157). Safety re-mirrors stale switch prose and a scan
stops at a removed data dir (#156). The review log reads separator runs and four old names better (#152). cmux only
from cmux's own terminal, and a way out of `--end` when its lookup cannot be read (#153). One grader-file parser in
the tests (#155).**
**The rules wording, the worker brief and the review lens did not change**, so no `--rebrief` is needed after
updating. The setup skill gained one line (#152).

PRs in this release: #152, #153, #154, #155, #156, #157, #159 (#151 and #158 are board syncs).

## What you will notice
- **A worker stopped at the usage limit shows so, and is woken once after the reset (#159).** When a worker's last
  turn is Claude Code's usage-limit message, its pane row reads `⏸ หยุดที่ usage limit · รีเซ็ต HH:MM`, never
  ทำงาน. A background worker is woken once, 60 s after the reset, with a fixed continue message; the wake writes no
  answer, so an owner answer from the same turn stays answered. The transcript is read again right before the wake,
  and there is no wake for a worker that already resumed, beside a kept answer, or for a done or parked thread. The
  same reset is never woken twice, across a reload too; a woken worker that does not resume stalls as any other.
  With no readable reset time, or for a worker that is not a background worker, the row asks the owner in รอคุณ.
  The reset is read from the limit entry's own reset time, else from its text. `docs/formats.md` has a Usage limit
  entry.
- **Pane focus and reports (#154).** After ทิ้ง the focus goes to the next open question, and a dropped question is
  never picked next. After เปลี่ยน it goes to that question's first choice (อื่นๆ for an approval). A รายงาน entry
  now holds the session that wrote it, so a new worker registered under a just-closed worker's name shows none of
  the old report; entries stored by 0.3.24 or before take their worker's session, so an upgrade loses none.
- **Done lists and question stamps (#157).** A `--done` check that counts failures or errors above zero (`3 fail`,
  `2 errors`) leaves the item open; `pass 12 fail 0` and plain checks still tick. Every `--waiting` write also
  records which `waiting_at` its stamps belong to, so stamps left behind by an older map.mjs no longer lend a new
  question a removed question's stamp.
- **Safety and scan (#156).** Allow prose an older version wrote for an unconfirmed switch is re-mirrored on `show`
  and `set`, so only confirmed switches keep prose; no safety line loosens, and /setup's rules are not touched. When
  the yes marks file cannot be read, `show` says so and marks each auto or off switch "not counted". A scan whose
  data dir is removed mid-run stops instead of recreating it.
- **Review log (#152).** A check written with any run of spaces, underscores, colons or dashes (`Simplify - reuse`)
  reads like its plain form. Four old free-text names (`guard-bypass`, `wrong-recipient`, `check-then-act`, `race`)
  count under the lens whose question they ask. `docs/formats.md` fixes its example row and names the kind limit,
  case folding and the separator rule. The setup skill says what a record-only run writes.
- **Starting and ending workers (#153).** A worker's terminal opens in cmux only from cmux's own terminal; anywhere
  else a Terminal window opens, with a note why. When `--end` of a cut-off background worker cannot read the process
  or agents list, its refusal names the way out: stop the job by hand, then `--end <name> --stopped`.
- **Tests (#155).** The grader tests read grader files one way, the eval's; the golden no-skip graders share one
  exact pattern; `test:node` uses the spec reporter as `npm test` does. No file under `evals/` changed.

## Why
- **#159:** several workers hit the usage limit at once. The agents list kept them busy, the pane drew them as
  working, and nothing woke them after the reset. One had just been woken with the owner's merge answer; its turn hit
  the limit seconds later, and the answer waited about 30 minutes until a manual message.
- **#154:** the focus stayed on a dropped or changed question, and a reused worker name could show the old
  worker's report for one poll.
- **#157:** a check reading `npm test: 3 fail` ticked the item, and a stale stamps line gave a new question an old
  stamp.
- **#156:** stale prose could outlive the switch it described; an unreadable marks file read as "ignored" with no
  reason; a scan could bring a removed data dir back.
- **#152, #153, #155:** board cards: log kinds that read wrong, a cmux attempt from the wrong terminal, a refusal
  with no way out, and grader tests that parsed files their own way.

## Checks
- `npm test`: node and mod suites pass on the release commit (see the PR for counts).
- #159: the pane tests failed on the old pane (its row read `ทำงาน · 30m`). New tests run on a real, redacted
  limit turn: reset times with and without a zone, past midnight and across a summer-time change; one wake, busy and
  idle; never again for the same reset, once for a later one; the answer stays answered; unreadable reset; resumed
  before the wake; done and parked; a stall after a wake that did not take; the woken state after a reload. Read on
  the real transcript cut at the limit, it gives the right reset time. Mutation probes on the stall hold and the
  done or parked skip each fail a test.
- #154: the report and เปลี่ยน tests failed on the old code; a stored report from before the change survives.
- #157: a probe showed both bugs before the fix and neither after; a mutation probe fails the new tests. Measured
  on 249 real done-list lines, the new tick rule changes 4, and 3 of those are failures that should stay open.
- #156: a root-cause probe showed a removed data dir coming back; each new test fails on the old code; mutation
  probes on the guards fail their tests; security review found nothing.
- #152: mutation probes each fail a new test; on a copy of the real review log, 30 rows move out of `other` and the
  totals are unchanged.
- #153: the two new tests failed on the old code. The unreadable-process-list branch is not tested (carded).
- #155: mutation probes each fail a test; the shared parser reads all 178 real grader files.
- Full golden suite on main b73e9ab, run by the master: 47/48 (US$11.84). The one miss is guard-inputs 2/3. The only
  skill or rules text that changed is the setup skill's one line, so it is read as the variance seen on earlier
  guard-inputs runs and watched on the next ones.
