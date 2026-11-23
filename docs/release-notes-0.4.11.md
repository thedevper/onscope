# onscope 0.4.11 release notes

**A master in cmux that restarts itself even with no cmux ids in its session, an egress scan that lets a send to
this machine pass, and a review fixture that no longer starts background git maintenance.** A small fix release
on top of 0.4.10.

onscope's own behaviour changes in these places:
- the restart script (`skills/master/scripts/restart.mjs`: #567);
- the egress scan (`scripts/egress-scan.mjs`: #569), run by the Bash hook in `hooks/hooks.json`;
- the review skill's repo-states fixture script (`skills/review/scripts/repo-states.mjs`: #568). Each PR adds
  tests of its own.

`hooks/hooks.json` itself did not change, and no hook was added or removed. The egress scan a hook runs did
change (#569), so the guard replay below covers it. The worker brief, the rules (but for the version header),
the master skill and the pane did not change: no `worker.mjs --rebrief` is needed.

Plugin versions: onscope 0.4.11. qa-web (0.4.6), dev-web (0.1.4), dev-app (0.1.1), dev-backend (0.1.3), dev-ops
(0.1.3), qa-backend (0.1.0), qa-app (0.1.0), po-pm (0.1.1) and ux-ui (0.1.0) keep their versions, as does every
other plugin: none of their files changed since 0.4.10.

PRs in this release: #567, #568, #569.

## What you will notice

### Restart in cmux (#567)
- **`restart.mjs --self` restarts a master opened in cmux whose session has no `CMUX_SURFACE_ID` or
  `CMUX_WORKSPACE_ID`.** Outside tmux it reads `cmux top --all --processes` once and finds the surface and
  workspace that run the master's claude by its pid; `--session` does the same. Before, it refused with "neither
  tmux nor cmux" and printed a 1 KB line holding `env -u` and the whole PATH (closes #566).
- **When no surface is found, the line to type is the short `cd <folder> && claude …` line** for a tab outside
  tmux; a tmux tab whose pane is unusable keeps the long line. A failed `cmux top` is named in the refusal. cmux is
  looked for only when `CMUX_SURFACE_ID`, `CMUX_SOCKET_PATH` or the cmux app's bundle id is set.

### The egress scan and this machine (#569)
- **More curl and wget uploads to this machine itself pass.** A literal loopback URL already passed; now a
  `*.localhost` host does too, and so does a URL with an expansion in it, where before it asked, or was denied in
  bypassPermissions. The URL keeps its host when every expansion in it is quoted and comes after the host and any
  literal port (`curl -d @f "http://localhost:8197/a/$ID"`), and a name set to a literal earlier on the same line
  is put into the URL (`PORT=8197; curl -d @f "http://localhost:$PORT/x"`) (closes #558).
- **Any other host still asks,** and so does a loopback send the scan cannot be sure of: a host or port from an
  unknown expansion, an unquoted expansion that could split into a second URL, another host beside the loopback one
  (also through `--expand-url`, `--next`, `-K`/`--config` or `wget -i`), a name that may not hold its literal when
  the send runs (`|`, `||`, `&`, or a command other than a few plain ones on the way), a name the shell sets
  itself, a line that sets a proxy, `HOME`, `CURL_HOME`, `XDG_CONFIG_HOME`, `WGETRC` or `PATH`, sources a file or
  makes curl or wget another program, curl's `--expand-` proxy and connect flags, or wget's `--config` or a
  shortened `--input=`/`--exec=`.

### Review fixtures (#568)
- **The review skill's `repo-states.mjs` fixtures start no background `git gc` or `git maintenance`:** each bare
  origin sets `receive.autogc=false` in its own config and every fixture git call passes `-c gc.auto=0`. A push
  into a fixture origin started a detached maintenance that holds `objects/maintenance.lock` (shown with
  `GIT_TRACE`), the likely cause of a local clone dying on that lock under heavy load; the clone failure itself was
  not reproduced (closes #559).

## Why
- **No restart:** a master in cmux without cmux ids in its session could not restart itself and was handed a long
  line to type (#566).
- **Needless asks:** a send to a local server on this machine was treated as an upload to an unknown host (#558).
- **A flake:** the repo-states test failed once under heavy load on a lock that background git maintenance holds
  (#559).

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac. The role plugins have no update.
2. Run `/reload-plugins` (or ask Claude to restart the master), so the hooks run the new egress scan. Running
   workers need no rebrief.

## Release checks
- `npm test` (node and mod suites) on 155674e, the release tree but for later edits to these notes: 1573 node and
  528 mod tests pass, 0 fail; the PR names the run on its head.
- Guard replay on 155674e, since the egress scan changed (#569): 44429 Bash commands from the last 7 days (19728
  read-only), "OK: no read-only command blocked", exit 0. One curl upload naming localhost still asks, beside a
  second target the scan reads as `-`.
- Golden: 46 of 48 runs pass on main fd5aaf9 (the release tree but for version strings and these notes), US$14.91; against 0.4.10, D = -0.02, 95% CI [-0.083, 0.042], no evidence of a change (evals/RESULTS-golden-0.4.11.md).
