---
qa-web: 1
---

## R16 Fewer needless requests

> "ตัด": a push of the worker's own branch never asks; a command the guard cannot read is refused at once with how to rewrite it; nothing else passes that did not pass before (the owner, via the master's brief, 2027-01-01)

- AC16.1 A worker's `git push origin <its branch>`, plain or with `--force-with-lease`, runs with no request in the master pane also when its branch tracks `origin/main`; where `push.default` is `upstream` or `tracking`, so git would send it to main, a request waits as before.
- AC16.2 A worker's bare `git push --force-with-lease` runs with no request when git sends it to the own branch on origin; a bare push git itself would refuse is denied at once, and the answer names the push to send.
- AC16.3 A Bash call of several steps, with a here-document, a zsh `${(…)…}` flag or a push whose branch or folder is in a variable, and with no step that reads as a gate, is denied at once: no request shows in the pane, no run-out is recorded, and the answer says to send one command per call and to write a script with the Write tool, or, for one push in a form not read, names the push to run from the worktree. The answer also says it is no yes, and that a gate step is put to the owner in the thread first.
- AC16.4 A removal with a path in a variable, also when it names another path beside it, is denied at once, and the answer names `trash <path>` and a path written out.
- AC16.5 A step that `scripts/gate.mjs` reads as a gate, a program, script or task named publish, deploy, release or destroy in a spelling the guard reads (`./deploy.sh`, `bash -e deploy.sh`, `make deploy-prod`), a push of a tag, of main, of another branch or with force, and a call an ask rule or a declared command names wait for the owner as before, alone or on a line with other steps. Every other joined line is denied, not queued, also one with another spelling of such a name (`yarn deploy-prod`, `./redeploy.sh`), a database client or a sender the guard does not know, and the answer sends a gate to the owner. `node scripts/release.mjs` alone follows the approvals switch, as before.
- AC16.6 A request whose call Claude Code has answered itself leaves the pane within a few seconds, with no run-out recorded; a request whose own call has no answer yet stays, and so does one whose same call was sent again and has no answer yet.
