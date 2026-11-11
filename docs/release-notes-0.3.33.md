# onscope 0.3.33 release notes

**A master release after 0.3.32: the master can now reach a background worker whose process has ended, with
`worker.mjs --wake` (#203).** A SendMessage to such a worker reached nothing. The worker brief and the rules
wording did not change, so running workers need no `--rebrief`.

PRs in this release: #202, #203.

## What you will notice
- **The master wakes a stopped worker (#203).** `worker.mjs --wake <name> -- "<message>"` sends the master's
  message to a background worker whose process has ended, and starts its session again with it. It uses the same
  wake rules as the master pane: stop first, then wake; never a second process on a running session; a fork is
  caught by its words and its transcript. The text arrives as the master's message, never as an approval. A
  worker that is still running, under its registry id or a moved one, is not woken (exit 3), and the master sends
  it a SendMessage as before. Only the master session may run it. The master skill says to use `--wake` when a
  worker is not running.
- **A moved worker's questions stay in the pane (#203).** The pane matches a worker's threads by its live and last
  live session id too, not only the id it started with, so a worker resumed under a new id still has its open
  questions shown.
- **Board sync (#202).** Cards only: the board updated after #199-#201. No code or skill change.

## Why
- **#203:** on one machine in one day, a master's message to a stopped background worker reached nothing four
  times, and the master skill forbids the master to resume a worker itself, so the only way out was ending and
  restarting the worker. The worker's open questions also did not show in the pane once it had moved to a new
  session id.
- **One copy of the wake rules (#203).** Stop-then-wake, the live-session lookup, the transcript check and the
  folder helper moved to `scripts/lib/{wake,live,posix}.mjs`, which import no node modules, so the pane and
  `worker.mjs` run the same code. `mods/lib/{wake,live,paths}.ts` keep only the types. A worker whose state is
  done with no pid and no status now counts as ended.

## Known gap
- A worker that moved to a new session id and then stopped is woken at its start id, not the id it moved to.

## Checks
- `npm test` (node and mod suites) passes on the release commit; see the PR for counts. GitHub CI is off for
  this repo until 2026-12-01, so a local `npm test` stands in for it.
- #203: `npm test` 718 node and 401 mod tests pass on 4d904f4; the new tests fail on the old code or under
  mutation.
- Full golden suite on #203's head 9435e69 (the same tree as main), run by the master: 47/48 for US$11.95.
  `golden-report.mjs` against 0.3.32 finds no evidence of a change: mean paired difference 0.00, 95% CI
  [-0.063, +0.063], while the smallest difference it could detect with 80% power is 0.090. `golden-test-mirrors-bug`
  went from 3/3 to 2/3; it is a fixture test-writing case that #203 does not touch, read as variance.
