# qa-cli file formats (version 1)

qa-cli reads and writes the same two hand-off files as qa-web and qa-backend, byte for byte the same format
(`scripts/lib/formats.mjs` is a copy of qa-web's): the **requirements file** (who asks for the work writes it; the
developer builds from it; QA tests against it) and the **bug report** (QA writes it; the developer fixes from it).
This page says what the two files hold and what qa-cli adds: its front matter keys, its sandbox and its scenarios.
`scripts/qa.mjs requirements` and `scripts/qa.mjs bugs` check a file against this page.

Both are Markdown with a small front matter block between `---` lines. Front matter is a flat list of
`key: value` lines; a list is `[a, b, c]`; `#` starts a comment. Nothing else of YAML is read.

## Requirements file: `qa/requirements.md`

**One file per feature** (optional): `qa/requirements/<feature>.md` files are read together with `qa/requirements.md` as one set, so two feature branches add criteria without a conflict. Each starts with the front matter `qa-web: 1` and nothing else there (the run settings stay in `qa/requirements.md`), holds its own `## R<n>` stories, and takes ids no other file of the set uses (an id in two files, struck or not, is an error naming both). One `## Roles` table in the whole set. A `.md` file in a subfolder, or ending `.MD` in another case, is not read and is reported by name; dot files are left alone. Two branches that take the same id still merge cleanly: what reads the whole set (`requirements`, a check of every file, a later branch that changes the set) names both files, while a check of changed files only, on the merged default branch, passes.

```markdown
---
qa-web: 1                          # format version, required (the shared format's name)
app: notes, a small notes command-line tool
cli: node "$QA_ROOT/bin/notes.mjs" # how a scenario runs the tool; $QA_ROOT is the repo
cli-setup: npm ci                  # once before the suite, in the repo
---

# Requirements

## R1 Add a note
> "Notes are never lost, even when the disk is full." (the owner, 2026-11-28)

- AC1.1 `notes add <text>` saves the note and prints its number; `notes list` shows it after.
- AC1.2 With no text, `notes add` prints a usage line to stderr and exits 2, and saves nothing.
- AC1.3 When the notes file cannot be written, `notes add` exits 1 with a message naming the file, and the notes
  already saved are unchanged.

## QA notes
Notes live in $XDG_DATA_HOME/notes/notes.txt.
```

- **A requirement** is a `## R<n> <title>` heading, with the asker's own words quoted (`>`) when there are any.
- **An acceptance criterion** is a list line `- AC<n>.<m> <one checkable sentence>`. Ids are stable: never
  renumber; a dropped one is struck (`- ~~AC1.4 …~~`). For a command-line tool a criterion names what is typed or
  piped in and what comes back: the output (stdout or stderr), the exit code, the files written, in numbers where
  there are any. `qa.mjs requirements` lists vague ones under `vague`.
- **`## Roles`** (optional): who may do what, when the tool has kinds of users (a read-only token, an admin
  flag). Each cell is checked on its own; its id is the action and the role, `P1/viewer`.
- **`## QA notes`** (optional): what a tester needs and cannot learn from `--help`: where the tool keeps its data,
  test credentials, a fixture to start from. Test values only; a real key reaches a scenario by `cli-env:`.
- **Known not-bugs** (`qa/not-bugs.md`, optional): one list line per finding judged right, with the date and who
  said so, so no later run raises it again.
- **Proposed criteria** (`.qa-cli/proposed.md`): one line per proposal, `- AC2.3 (new) …` or `(reworded)`, then
  why. Nothing is added to the requirements file until its owner agrees.

### How CLI QA runs (qa-cli's front matter keys)

| Key | Example | What it does |
|---|---|---|
| `cli` | `node "$QA_ROOT/bin/notes.mjs"` | The command that runs the tool, one line, run by `sh` in the sandbox's empty repo, so name the tool's files through `$QA_ROOT`, the repo under test. Scenarios run it as `$QA_CLI <args>` (`process.env.QA_CLI` in Node): one path to a small wrapper, so it needs no quoting. A scenario may run the tool another way. |
| `cli-setup` | `npm ci` | One shell command run once in the repo, with your own environment, before the suite (a build). Exit non-zero: the run stops with exit 3, nothing checked. |
| `cli-plugin` | `.` or `plugins/example` | The folder of a Claude Code plugin under test (it holds `.claude-plugin/plugin.json`). Turns on the `claude` shim below. |
| `cli-env` | `[CLAUDE_CODE_OAUTH_TOKEN]` | Names of your environment variables a scenario gets, such as the token a headless Claude Code session signs in with. Everything else of your environment is left out. `PATH`, `HOME`, `TMPDIR`, `PWD`, `LANG`, `TERM`, `NO_COLOR`, `CLAUDE_CONFIG_DIR`, `XDG_*`, `GIT_*`, `QA_*` and `NODE_OPTIONS` cannot be named: the sandbox sets them. |
| `cli-sessions` | `10` | The most headless Claude Code sessions (any `claude` call but a free one, below) one run may start, 0 to 200. Default 10. |
| `cli-budget-usd` | `0.5` | Each headless session's spending cap (`--max-budget-usd`), 0.01 to 20. Default 0.5. |
| `cli-timeout` | `120` | Seconds one scenario may run before its process group is killed (it then fails), 1 to 1800. Default 120. |

Paths are from the repo root and stay inside it. `cli-setup` and the scenarios are commands from the repo run on
your machine: run qa-cli only on a branch whose `qa/` you trust, never on an untrusted outside pull request.

### The sandbox

Every scenario runs in a fresh sandbox under the system temp folder (`qa-cli-*`), removed after it:

| | |
|---|---|
| Working folder | `repo/`, a new git repo (`git init`, branch main), empty |
| `HOME` | `home/`, with a `.gitconfig` of a test identity (`QA Sandbox`, `qa@example.test`, no signing) |
| `CLAUDE_CONFIG_DIR` | `home/.claude`, empty: a Claude Code with no settings, plugins, memory or sign-in of yours |
| `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME` | under `home/` |
| `TMPDIR` | `tmp/` |
| `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1` | `home/.gitconfig` only, never yours |
| `GIT_SSH_COMMAND` | git's ssh with no config, key, agent or known host of yours (`known_hosts` under `home/`) |
| Kept from your environment | `PATH` (with the sandbox's `bin/` first), `LANG`, and the `cli-env` names |
| Set for the scenario | `TERM=dumb`, `NO_COLOR=1`, `QA_ROOT` (the repo under test), `QA_SANDBOX` (the sandbox), `QA_CLI` (the `cli` wrapper) |

`qa.mjs sandbox` makes one for probing by hand and prints a line that opens a shell in it; it stays until you move
it to the Trash.

What the sandbox does not cover: a program that finds its home from the user database rather than `HOME` still
sees the real one. ssh is one: git's ssh is pointed away from `~/.ssh` (above), but a tool that runs `ssh` or `scp`
itself reads your real `~/.ssh` config, keys and known hosts. The network, other processes and files named by an
absolute path are not walled off either.

### The `claude` shim (with `cli-plugin:`)

With `cli-plugin:` set, the sandbox's `bin/claude` is a shim in front of your real Claude Code. claude runs a paid
session whenever its output is not a terminal, with or without `-p`, so every call is a session unless its first
word is a free one (`auth`, `--version`, `-v`, `--help`, `-h`, or `plugin` with a subcommand that starts no session,
such as `claude plugin validate`), which goes through as it is. `claude plugin eval` and any `plugin` subcommand
not known to be free exit 97: they can start sessions the shim cannot cap. A session counts against `cli-sessions` (at the cap it exits 97 and starts nothing) and
gets `--print`, `--plugin-dir <cli-plugin>` unless the call names its own, `--no-session-persistence`, and one
`--max-budget-usd`: the call's own lowest when it is at most `cli-budget-usd`, else `cli-budget-usd` (every one the
call gave is taken out). Nothing after a `--` is changed. A
session needs a sign-in: name `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) or `ANTHROPIC_API_KEY` in
`cli-env` (with `cli-plugin` set, or the requirements are refused: only the shim caps a session); the sandbox's empty config dir holds none. A run spends at most `cli-sessions` × `cli-budget-usd`; the
report says how many sessions it started.

**Spending needs a yes.** `qa.mjs sandbox`, `run` and `bug-test` with `cli-plugin:` set start nothing (exit 4) and
print the most they can spend (`atMostUsd`: `cli-sessions` × `cli-budget-usd`, times `--repeat` for bug-test) unless
`--yes-spend <USD>` covers that figure. The figure comes from the requirements file, a PR's own, so the flag is passed
only after the owner said yes to it. `cli-sessions: 0` spends nothing and needs no flag.

## CLI tests: scenarios under `qa/cli/`

A test is a **scenario**: a bash script (`.sh`) or a Node script (`.mjs`) that runs the real tool and checks what
it did. It exits 0 when the behaviour is right and non-zero when it is not. Just before its last assertion it
prints the line `QA-CHECK` on stdout.

```bash
# qa: AC1.2 add with no text is refused and saves nothing
set -u
$QA_CLI add >out.txt 2>err.txt; code=$?
echo QA-CHECK
[ "$code" = 2 ] && grep -q usage err.txt && [ ! -s "$XDG_DATA_HOME/notes/notes.txt" ]
```

```js
// qa: AC1.1 a note added is listed
import { execSync } from 'node:child_process';
import assert from 'node:assert/strict';
const n = execSync(`${process.env.QA_CLI} add "buy tea"`, { encoding: 'utf8' }).trim();
console.log('QA-CHECK');
assert.match(execSync(`${process.env.QA_CLI} list`, { encoding: 'utf8' }), new RegExp(`${n}.*buy tea`));
```

- **Kept checks** live in `qa/cli/`, one file per criterion or role cell, named after it: `qa/cli/AC1.2-add-empty.sh`,
  `qa/cli/P1.viewer-delete.mjs`. A `# qa:` (or `// qa:`) comment line names every id the file checks; a role cell
  (`P1/viewer`) counts only from there. A QA run replays them all first and checks by hand only the criteria no
  passing test names, and those new or changed. A kept check that fails with no change in the tool is fixed or
  deleted, never skipped; one that fails because the tool broke its criterion is a bug.
- A file whose name starts with `_` (`qa/cli/_lib.sh`) is a helper the scenarios share (`source "$QA_ROOT/qa/cli/_lib.sh"`),
  never run as a test; so is any file in a folder whose name starts with `_` (fixture data).
- **Each scenario makes its own state** in its sandbox: files, a config, a git history. Scenarios run one at a time,
  each in a sandbox of its own, so none leans on another's.
- **Bug tests** live in `qa/cli/bugs/BUG-<n>-<slug>.sh` (or `.mjs`) and assert the right behaviour, so they fail
  while the bug is there. **The line after `QA-CHECK` is the check**: a failure after the marker is the bug; a
  failure before it means the test's own setup broke (`broken`), not that the bug is there. A bug test without the
  marker can never show the bug; `qa.mjs bug-test` lists it under `unmarked`.
- **No expected-to-fail mark.** The bug report's `status` is the mark:

  | Report | Test | Outcome | Counts as |
  |---|---|---|---|
  | open | fails at its check | known | still open, not a new failure |
  | open | passes | resolved | looks fixed: the developer sets `status: fixed` |
  | open | fails before its check | broken | failed (fix the test) |
  | fixed | passes | passed | passed |
  | fixed | fails at its check | regressed | failed |
  | fixed | fails before its check | broken | failed (fix the test: its setup broke, so it shows nothing about the bug) |
  | wontfix | | not run | |

  The done-check reads `failed 0` in the summary: a failing kept check, a broken bug test or a bug that came back.
- **A Claude Code plugin** is tested the same way: a scenario runs `claude -p "<what a user would type>"
  --output-format json` in the sandbox (the shim loads the plugin) and checks what the session did: the files it
  wrote in `repo/`, its answer, its exit code. A plugin's static checks (`claude plugin validate --strict
  "$QA_PLUGIN_DIR"`) cost nothing and make good kept checks. A session's answer varies from run to run: check what it
  did, not its wording, and run a new plugin scenario three times (`bug-test --repeat 3`) before keeping it.
- **A bug no single scenario can show** (a race that needs exact timing) is still reported, with `test:` left
  out and the steps written down; a judge reproduces it by hand.

### What a run keeps under `.qa-cli/` (never committed: output may echo paths and values)

- `run.json`: the last run: commit, PR, Node version, each check and bug test with its ids, outcome and last
  4,000 characters of output, the cost, and the summary.
- `history.jsonl`: one line per commit and PR (a rerun replaces its line), the last 100. The report's **Trend**
  compares the newest two: pass rate, known bugs, criteria with no test, headless sessions.
- `review.md`, `explore.md`, `proposed.md`: the reviewer's, explorer's and proposed criteria, shown in the report.
- `comment.md`: the PR comment `qa.mjs report` writes.

## Bug report: `qa/bugs/BUG-<n>-<slug>.md`

```markdown
---
qa-web-bug: 1                  # format version, required (the shared format's name)
id: BUG-1                      # required, unique in the repo
title: add with no text saves an empty note   # required
severity: high                 # required: critical | high | medium | low
status: open                   # required: open | fixed | wontfix
criteria: [AC1.2]              # the criteria and role cells it breaks
found: 2026-11-30
pr: 42                         # the pull request it was found on, when there is one
test: qa/cli/bugs/BUG-1-add-empty.sh   # the test that now guards it
---

## Steps
1. In a fresh sandbox, run `notes add` with no text.
2. Run `notes list`.

## Expected
A usage line on stderr, exit 2, nothing saved (AC1.2).

## Actual
Exit 0, and `notes list` shows note 1 with no text.
```

- **Required:** the five front matter keys marked required, and Steps (a numbered list), Expected and Actual.
- **Severity:** critical = data loss (a file of the user's deleted or overwritten, a write outside the folder the
  tool was given, the real home touched), a security fault (a secret printed or written), or the main command
  cannot be done; high = a criterion fails; medium = works with a workaround; low = a wording or format fault no
  script depends on.
- **One bug, one file.** The test is written before the report: `qa.mjs bugs` refuses an open report whose `test`
  file is not in the tree, and prints `rerun`, the line that runs it as qa-cli does.
- **Evidence** is the command and what came back, in the Steps and Actual: never a real token, a real path of
  yours or a real user's data. Cut long output to the lines that show the bug.
