# onscope 0.3.6 release notes

**Workers now run as Claude Code background sessions, so no cmux, tmux or Terminal tab is needed.** The master
pane reads their state from `claude agents`, sends the owner's answers by stop-then-wake, and catches a wake's
copy so an answer is never sent twice. The worker brief did not change (`skills/master/brief.md` is the same as
in 0.3.5), so running workers need no rebrief. Restart the master once after updating so its pane runs 0.3.6.
Workers already running keep the way they were started.

PRs in this release: #64, #65, #66, #67.

## What you will notice
- **Workers start as background sessions (#65).** A new worker is a `claude --bg` session in its own git worktree;
  no terminal window or cmux workspace opens. Before it starts, the folder is checked for trust and the start is
  checked against a nested bypass session.
- **The pane reads state from `claude agents` (#65).** Each worker row shows idle, busy, waiting (with what it
  waits for) or stopped from `claude agents --json`; nothing is read off a screen and nothing is typed into one.
- **Answers by stop-then-wake (#65).** The owner's answer reaches a background worker as `claude stop`, then
  `claude --resume <session> --bg '<answer>'`. Only the worker's own registered session is stopped, and only
  after a second listing right before the stop shows it still idle. An answer to a busy worker is held and sent
  when it goes idle; an answer to a worker open in the owner's own terminal is held, never stopped out from under
  the owner. A stopped worker is woken directly.
- **A wake's copy is caught and never answered twice (#65, #67).** A wake can start a copy of the session, and
  the copy may run in the caller's folder under a new, generated name. After a wake, every background session
  that is new since the wake (and is not another worker) is checked: one whose own transcript holds the answer
  is stopped, any other is left running and named. Either way the wake is not retried, and the listing is read
  up to three times, a second apart, so a copy that shows late is not taken as an answer never sent.
- **Ending a worker stops its session (#65).** `worker.mjs --end <name>` (the pane's close worker) stops a
  background worker's session and waits until it is gone before taking it out of the registry; if the stop does
  not take, the end fails and the worker stays. One open in the owner's own terminal is left running.
- **Watch a worker with `claude attach` (#65).** The pane's open session runs `claude attach` on the worker.
- **The old terminal start, for one release (#65).** `"workerTerminal": true` in `broker.json` starts new
  workers in a cmux workspace or a Terminal window, as 0.3.5 did. It is carded for removal in the next release.

## Worker brief
- **Unchanged** since 0.3.5. No rebrief needed.

## Under the hood
- `restart.mjs` skips background sessions; they are woken by the pane, not resumed in a terminal.
- The registry marks a background worker with `kind: "bg"`; the pane picks how to answer by that, not by the
  listing.

## Evals
- **A golden suite of ten cases from real escaped bugs (#64).** Each `golden-*` case is a small fixture repo made
  from a bug a worker shipped or a review missed, with graders that read the files and logs the run leaves, never
  the reply. A free test checks the regex graders: the original slip fails at least one, a good fix passes all.
- **Baseline 30/30 on 0.3.5.** The first run scored 29/30; the one failure was a grader that rejected a correct
  test, read by hand as correct. Run commands and costs are in `evals/PLAN-golden.md`. No eval ran for 0.3.6.
- **Graders accept other correct wordings (#66).** The grader that failed is now an llm judge, and five other
  proxy regexes were widened after being checked against differently worded correct solutions, with the slips
  found while widening added as fail forms.

## Credits
- Background workers follow ideas from [Pi](https://github.com/earendil-works/pi) (one structured event stream
  per agent; a prompt to a busy agent waits for it to settle) and
  [T3 Code](https://github.com/pingdotgg/t3code) (one per-agent view over each provider's own events), both MIT.
  See `CREDITS.md`.

## Known gaps, parked
- A worker idle when the pane reads it can turn busy before the stop; how often is not yet measured.
- Background workers accept messages from other local sessions without the dialog, and a filtered environment
  does not reach their hooks; both are carded.
- **Budget B7 still warns:** script lines are 5,090 against 5,000 (5,042 at 0.3.5) and the mods TSX lines 3,756
  against 2,600 (3,473 at 0.3.5). It is warn only; no limit was raised. Removing the terminal start next release
  takes out about 220 script lines.
