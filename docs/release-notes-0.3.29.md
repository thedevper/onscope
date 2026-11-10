# onscope 0.3.29 release notes

**A fix release after 0.3.28: four fixes (#185, #186, #187, #188) and one pane change (#189).** The Trash guard
no longer blocks a command that only mentions a delete in its prose, and still catches deletes hidden behind shell
expansions, `eval`, `sh -c` and `xargs`. The master reaches a worker that was resumed under a new session id. The
secret scan lets Stripe publishable keys through. In the master pane, an answer for a loose session goes to that
session as a message. The worker brief and the rules wording did not change, so no `--rebrief` is needed. The map
skill now runs `map.mjs` through the shim that 0.3.28 added.

PRs in this release: #185, #186, #187, #188, #189.

## What you will notice
- **Prose about a delete is no longer denied (#185).** When a command's program word was built from `$` (such as
  `"$M" thread …`), the Trash guard searched the whole line for `rm`, `unlink` or `shred`, so a note that only
  named a delete (`--destination 'the guard denies find -delete'`) was blocked. Every word on the line still
  counts, but a word now counts only when one of its parts is a delete's name or it reads as a delete. The
  matcher moved out of the mod into `scripts/delete-match.mjs`, plain JavaScript, so node tests load it directly.
- **Deletes built by expansion or run inside a string stay caught (#188).** An expansion that cuts, swaps,
  slices or recases a word (`${X%-}`, `${X/a/b}`, `${X:0:2}`, `${!X}` and the like) could turn a longer word into
  a delete's name, so a line holding one is read by the older line-wide rule. Defaults and lengths (`${X:-y}`,
  `${#X}`) do not count. Strings run by `eval`, `sh -c`, here bodies, interpreter strings and `find -exec` are
  read together with the outer line, and the replace string of `xargs` and `find -exec {}` counts as a name built
  at run time. A line met again while it is being read counts as a delete (fails closed). An interpreter flag
  after a script file (`python3 tool.py -c …`) now belongs to the script instead of being read as inline code.
- **A moved worker is reached (#186).** A worker resumed under a new session id kept its first id in the
  registry. The pane's rows already followed the live session, but an answer, a wake, opening the session and
  the report's process check still used the first id: a wake could start a copy beside the running worker, and
  its report could be dropped. All of these now resolve the worker through the same live lookup the rows use,
  at each lookup, without rewriting the registry. The pane runs `worker.mjs --bind` and `--end`, and the map
  skill runs `map.mjs`, through the version-independent shims, falling back to the plugin's own copy only when
  no shim exists yet.
- **Stripe publishable keys pass the secret scan (#187).** `pk_live_` and `pk_test_` keys ship in web pages by
  design, yet the scan asked about a commit holding one. The shared Stripe shape now covers secret and restricted
  keys (`sk_`, `rk_`) only. A whole publishable key is passed before any rule reads the line, under any key name;
  a longer value behind the prefix, an uppercase look-alike, `sk_` and `rk_` still ask. Redact still drops a
  written line holding a publishable key, since such a line often holds a secret key beside it.
- **A loose session's answer goes to that session (#189).** In the master pane, an answer for an interactive
  session that is not a background worker is sent to it as a cross-session message, never as an approval, and
  only when every question in it belongs to that live session (two sessions can share a name). Approvals are
  still copied to the clipboard, and a failed send or no live session falls back to the copy.

## Why
- **#185:** a property test found a false block on ordinary map commands that mention a delete in their text.
- **#188:** the master's review of #185 found that an expansion operator could cut a word into a delete's name
  and pass where the old rule denied it.
- **#186:** a resumed worker's answers, wakes and reports went to an id it no longer ran under.
- **#187:** since the scan began sharing redact's vendor shapes, a public Stripe key made the scan ask.
- **#189:** answers to loose sessions had to be pasted by hand.

## Checks
- `npm test` (node and mod suites) passes on the release commit; see the PR for counts. GitHub CI is off for
  this repo until 2026-12-01, so a local `npm test` stands in for it.
- #185 and #188: the regression tests failed before each fix and pass after; new metamorphic property tests
  (`tests/property-delete.test.mjs`) keep a delete caught under quotes, blanks, wrappers, chains and shell strings
  and keep prose unblocked; mutation probes fail the tests; differential fuzz runs against the previous matcher
  (200k and 150k lines) left only glued tokens and quoted prose that bash does not split.
- #186: new pane tests cover a send and a wake (idle and busy), opening the session, a moved worker's report and
  the usage-limit wake, and the shim path with and without the shim; they failed before the fix.
- #187: a probe showed the publishable key hitting the shared shape; a property test and an end-to-end hook test
  fail on the earlier attempts and pass now; five mutation probes caught.
- #189: new pane tests cover a sent answer, an approval copied instead, a failed send, the poll finding the sent
  answer and two same-name sessions (nothing sent); mutation probes of the approval and same-session checks fail
  them.
- Full golden suite on main 36ea952 (the four behaviour changes; #189 touches only the pane, which no golden case
  loads), run by the master, 3 runs per case: 44/48 for US$11.97. `golden-report.mjs` against the 0.3.27 run finds
  no evidence of a change: mean paired difference -0.02, 95% CI [-0.083, +0.042], while the smallest difference
  it could detect with 80% power is 0.109. It names two gate cases that dropped from a full pass, vacuous-test and
  wake-fork (3/3 to 2/3); both judge how a bug is fixed and tested in a fixture, which no skill or rule in this
  release changes, so both are read as variance.
