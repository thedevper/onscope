# onscope 0.3.24 release notes

**A cleanup release after 0.3.23.** Ending a worker whose start was cut off now stops what that start left running
(#143). The pane orders the owner's questions, and asks one again, by a stamp kept with the thread, so a reload
no longer loses the order (#144). The review lens counts a retry, a longer wait or a timeout as a weakened check
(#141).
**Also: the brief names the git skill's branch rule instead of its own copy (#142). Golden graders check the fix's
code instead of scoring proxies (#145, #149). Two slow pane tests are fast (#148). A docs line for `--end` (#147),
and two names made private (#140).**
**The worker brief changed (#142)**, so masters run `--rebrief all` after updating. **The review lens changed
(#141).** The rules wording did not change.

PRs in this release: #140, #141, #142, #143, #144, #145, #147, #148, #149 (#146 is a board sync).

## What you will notice
- **Ending a cut-off worker stops what it left (#143).** If a background worker's start is killed before it binds a
  session, its `claude --bg` can live on and later start a job nobody registered. Now `--end` of such a worker
  ends that `claude --bg` if it is still starting (SIGTERM, then SIGKILL). Then it stops every job of the worker's
  name started since the start, skipping done ones, and says what it stopped. It refuses and keeps the registry
  entry when the process list or the agents list cannot be read, or something cannot be stopped. Starting again
  under the same name says to `--bind` or `--end` the cut-off one first. `docs/formats.md` says the same (#147).
- **Questions keep their order across a reload (#144).** map.mjs writes `waiting_stamps`, one stamp per open
  question, kept while the question is written word for word. The pane sorts the รอคุณ box by those stamps, not by
  when it first saw each question, so a reload keeps the order and an edited question moves on purpose. An answered
  question is asked again only when its own stamp is newer than the answer. A worker that rewrites its other
  questions after an answer is no longer asked the answered one again. A thread without the field still works,
  ordered by `waiting_at`. Incident files list each thread's stamps.
- **The review lens names more weakened checks (#141).** Its weakened-checks item now names a retry, a longer wait
  and a timeout, as the root-cause skill already did, so a review that never loads root-cause flags them too.
- **The brief points at one branch rule (#142).** The worker brief quoted its own copy of the branch-name regex,
  which had drifted and accepted a name the git skill refuses. It now names the git skill's rule.
- **Golden graders read the fix (#145, #149).** A golden case passes only when every grader passes, so a proxy
  regex that missed a correct run failed it, and one that passed a slip let it through. Proxies that a judge on the
  same file can replace are now judges (#145). Seven cases that kept a proxy regex now have a regex that reads the
  fix's code and fails the slip (#149); one case keeps its regex, because its deliverable is the test. A copy check
  that let whole-object copies through now catches them (#145).
- **Two pane tests run in a tenth of the time (#148).** They advanced 11 minutes of one-second polls and could hit
  the 5 s test limit on a loaded machine. They now date their thread back instead. No limit was raised.
- **Two internal names are private (#140)**, and the comment above them says which sessions start with prompt
  suggestions off.

## Why
- **#143:** a probe killed a worker's start alone while it was spawning `claude --bg`. In both cases the old `--end`
  removed the entry and stopped nothing, and the orphan went on to write a session or run a job.
- **#144:** the pane kept the first-seen time in memory, so a reload lost the order, and a worker rewriting its
  questions after an answer was asked again.
- **#141:** the root-cause skill already called a retry or a longer wait a weakened check; a review that never
  loads root-cause could pass one.
- **#142:** two copies of one regex had drifted; one copy now.
- **#145, #149:** a scored proxy can fail a correct fix or pass a slip; the golden suite should grade the fix.
- **#148:** mod tests timed out at random under heavy load, costing runs their results.

## Checks
- `npm test`: node and mod suites pass on the release commit (see the PR for counts).
- #143: the new test fails on the old code in both cases and passes on the fix, 8 of 8 repeat runs; a mutation
  that drops the kill or the job stop fails it.
- #144: new tests for kept, reworded and re-asked stamps, an older thread and a wrong-count line; a pane that
  ignores the stamps fails the three stamp tests; map.mjs output read back through the pane's parser.
- #142: the brief test fails before the change and passes after.
- #145, #149: every new or tightened regex has pass and fail variants in the golden test; each swapped for a
  pass-all regex turns it red. On kept folders of earlier real golden runs, every new check passes every run that
  changed the file. #145's four changed cases ran 3 times each on its head: 12/12 (US$2.74).
- #148: the two tests went from about 490 ms to 58 to 80 ms; mutations fail the same tests as before; two suites
  at once under heavy load pass.
- Full golden suite on the #149 head, run by the master: 42/48 (US$11.57). Reruns: wake-fork 5/5, guard-inputs 2/5.
  Nothing guard-inputs loads changed in this release, so its result is read as variance and watched on the next
  runs.
- #141's lens line was in the golden run above (review cases run the lens). #142 changes the brief, which no
  golden case loads; it is judged on later worker sessions.
