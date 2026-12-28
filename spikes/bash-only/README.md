# Spike: an agent with only Bash against the normal tool set

Measured 2026-12-28 with Claude Code 2.1.358, headless, on a subscription plan. A measurement only: nothing in
onscope changed.

## Result

- **Quality:** 39 of 39 runs passed their check, in both arms.
- **Tokens:** with only Bash the whole prompt of a run (input + cache write + cache read) was 60% smaller on
  Sonnet 5.6 and 64% smaller on Opus 5.6.
- **Cost (API-equivalent):** 25% lower on Sonnet 5.6, 36% lower on Opus 5.6, about $0.016 and $0.048 a run.
- **Where it comes from:** the first request of a run was about 23,500 to 24,000 tokens with the normal tools and
  8,100 to 8,600 with Bash alone. The difference, about 15,000 tokens, is sent again with every request.
- **Guards:** several onscope checks do not see a change or a read made through Bash (table below).
- **Limit:** 5 small tasks do not prove this for large work, long sessions or big files.

## Method

- Fixture: a small generated repo (a few modules, a 200-row catalog, three test files). Each run got a fresh copy.
- Tasks: a one-word text fix, a new function with its test, a rename over 3 files, a README section, a bug with a
  failing test. Prompts and checks are in `tasks.mjs`, committed before the first run; `node run.mjs --selftest`
  shows each check fails on the untouched repo and passes on a reference answer.
- Arms: `normal` = the CLI's default tools; `bash` = `--tools Bash`. Same prompt, model and `--effort medium`.
  Both with `--safe-mode --strict-mcp-config` (no user instructions, hooks, skills or MCP), the Bash sandbox on,
  and these tools allowed without asking: `Bash,Read,Edit,Write,Glob,Grep` in `normal`, `Bash` in `bash`.
- A known weakness of one check: the new-function task also passes with `export { formatPrice }` and a test that
  checks nothing. That form is in none of the 6 saved logs of that task; its 2 other runs kept no log.
- `results.jsonl` leaves out some fields the runner writes (`tools`, `plugins`, `skills`, `mcp`, `apiKeySource`,
  `hookEvents`, `models`, `cacheWriteSplit`, `apiMs`, `freshTmp`, `leftovers`, `sharedTmp`): the plugin and skill
  lists name what is installed on the machine. `--safe-mode` did not empty the plugin list: the init event still
  listed 18 plugins. In the saved logs there were 0 hook events, 0 MCP servers and no plugin skill in the skill
  list; whether a plugin's mods were loaded was not checked.
- 40 starts planned and made: Sonnet 5.6 3 repeats, Opus 5.6 1 repeat, one run at a time, order randomised by
  seed 1228 (pairs shuffled inside each repeat, arm order inside each pair).
- 39 runs are recorded. One was interrupted and is void (below), so the last pair (Sonnet, bug, repeat 3,
  `normal`) was not run; the means use the 19 complete pairs.

```
node run.mjs --selftest
node run.mjs --out <results.jsonl> [--limit N]
node run.mjs --report results.jsonl
node probe.mjs
```

## Tokens, cost, quality (means per run)

| model | arm | runs | pass | input | cache write | cache read | all prompt | output | cost USD | turns | wall s |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Sonnet 5.6 | normal | 14 | 14/14 | 8 | 10,910 | 94,838 | 105,756 | 837 | 0.0615 | 5.1 | 9.7 |
| Sonnet 5.6 | bash | 14 | 14/14 | 8 | 8,452 | 33,969 | 42,429 | 879 | 0.0460 | 4.1 | 10.5 |
| Opus 5.6 | normal | 5 | 5/5 | 8 | 12,042 | 94,178 | 106,228 | 817 | 0.1315 | 4.6 | 11.7 |
| Opus 5.6 | bash | 5 | 5/5 | 8 | 7,796 | 30,135 | 37,939 | 765 | 0.0837 | 4.2 | 10.8 |

`input` is the uncached part only; the prompt is almost all cache. Every run is a row in `results.jsonl`
(`node run.mjs --report results.jsonl` prints the per-run table). Cache writes swing from run to run with what was
still cached, so cost is noisier than the prompt total. Wall time was taken on a busy machine: treat it as equal.

An outside post ([ytimesy.com](https://ytimesy.com/blog/bash-only), dated 2026-12-25, 10 small tasks) reports 240
of 240 passes across 4 models and both arms, and Opus 5.6 input falling from 21,064 to 16,945 tokens (about 20%).
These runs agree on quality. Its `normal` arm had only four tools (bash, read, write, edit), against 27 here, which
is probably why its saving is so much smaller.

## What the Bash arm did differently

- It edited with heredocs or `sed -i`: all 19 of its runs with a saved log, against 9 of 18 in `normal`.
- Claude Code itself refused a call in 4 runs of each arm. In the saved logs of 3 of them per arm the call was a
  Bash heredoc holding `` ` `` and `${…}` ("can't be sure it read this command the way the shell will"). Headless, the agent tried another way and passed. In an
  interactive or worker session the same case asks a person and waits.
- It has no `Skill`, `SendMessage`, `ToolSearch`, `Read`, `Edit` or `Write`. An onscope worker loads its role
  skills with `Skill` and nudges its master with `SendMessage`, so a worker cannot run on Bash alone as it is now.

Not measured, a guess from the first-request sizes: most of the saving comes from the many tool definitions, not
from editing through Bash. A third arm (`--tools Bash,Read,Edit,Write`) would show it.

## Guards: the file tools against the same thing through Bash

Each row but the last is printed by `probe.mjs`, which runs the real code. The last is read from the code: that
check takes its file list from git, so there is no tool call to vary.

| guard | call | file tool | through Bash |
|---|---|---|---|
| Journal `edit` line (`scripts/journal.mjs`) | change a file | written | **not written** |
| Pane ON SCOPE strip (`mods/lib/scope.ts`) | change outside `owns` | counted outside | **not seen** (0 edited) |
| Read-size guard (`hooks/read-size.mjs`) | read an 80 KB file whole | refused | **allowed** (`cat`; the hook matches `Read` only) |
| Switch-file guard (`mods/safety-guard.tsx`) | write a switch file | denied | denied by `>`, `tee`, `cp` |
| same | same | denied | **allowed** by `sed -i` (BSD and GNU), `cd` then a bare name, `python3 -c`, `node -e`, a path in a variable, a script file |
| Approval gate (`scripts/gate.mjs`) | write outside the worktree | gated | gated (`>`, `sed -i`, `tee`, `cp`, `python3 -c`, heredoc) |
| Approval gate (`scripts/gate.mjs`) | read outside the worktree | routine | routine (`cat`): no difference |
| Pane destructive mark (`mods/lib/requests.ts`) | write outside the worktree | marked | marked by `>`, `tee`, `cp`, `python3 -c`, heredoc; **not marked** by `sed -i` |
| `--owns` check on the diff (`skills/master/scripts/`, read, not probed) | change outside `owns` | reads git | reads git |

The switch-file guard says in its code that it is meant for a careless command, not a determined one. A worker that
only has Bash writes with `sed -i` and interpreters as a matter of course, so those gaps would be met more often.

From the Claude Code documentation, not probed here: `/rewind` does not track a file changed by Bash alone
([checkpointing](https://code.claude.com/docs/en/checkpointing.md)); `Read` and `Edit` permission rules reach only
the Bash commands Claude Code can read, not a subprocess that opens the file
([permissions](https://code.claude.com/docs/en/permissions.md)).

## What went wrong while measuring

- In the first series the runs shared the machine's temp folder. One run's own "compare with the old code" step
  extracted the repo there, on top of an old tree left by something else, and ran `node --test`, which ran that
  tree's whole suite for minutes and loaded the machine. That run is void and was run again. The runner now gives
  each run its own empty temp folder, a 180 s cap, and stops what it left behind. No later run used the shared
  folder.
- The other 18 recorded runs of the first series: 16 have a saved log with no use of the shared folder. The first
  2 kept no log, so this is unverified for them.
