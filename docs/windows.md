# onscope on Windows

Windows is not supported yet, and **the guards do not hold there**: do not count on onscope to stop a commit with a
secret, a push, a delete or a kill on Windows. This page says what the first CI runs on `windows-latest` showed
(2026-12-25, Node 26, Git for Windows). Nothing here was tried in a live Claude Code session on Windows.

## What works

These were run on Windows and passed:

- The rules at session start.
- Most of the map's commands for domains and threads. Unverified, since their tests stop at an earlier check: that `bind`
  after `init` moves the session's journal, that `init --folder` refuses the home folder, that a stored folder at or above
  the home folder is ignored, and all of `unbind --folder`. Failed: the test of `thread --take`, which needs `ps`, so who
  may take a thread over is unverified too.
- The lock that keeps two sessions from losing each other's change, and that only one of several sessions takes over a
  lock whose holder is gone. Unverified: that a holder whose lock was taken over leaves the new holder's lock alone (its
  test failed, on the test's own import).
- Finding the config and data folder. A path with no drive, such as Git Bash's `/c/Users/x`, is never taken for one: as
  `CLAUDE_CONFIG_DIR` it is refused, as `HOME` the account's own home is used.
- Writing a JSON settings or data file while another process reads it.
- Telling a running process from an ended one.
- The safety switches for `global` and for a domain. Not for a repo (gap 2). Unverified: that a `global` switch nobody
  confirmed falls back to the default; its two tests failed, as they set a repo switch too.
- The secret scan and the delete matcher when their script is started directly. Not through their hook (gap 1).

## What does not

Each gap, with its cause. "Seen" was measured on the runner; "read" comes from the code or from Claude Code's docs.

1. **A commit can get past the secret scan** (seen). The hook runs `sh -c <text>`, and Git's `sh` on Windows changes the
   backslashes and quotes in that text, so its first check misreads the command. `g\it commit` with a key staged passed
   with no question. The same command given straight to `secret-scan.mjs` was stopped. The kill, here-document and skill
   guards start the same way.
2. **A switch cannot be set for a repo** (seen). `safety.mjs` (`SCOPE_KEY`) takes only a repo path that starts with `/`, so
   it refuses every `C:\` path, with a wrong reason ("has a line break"). Nothing is loosened by it.
3. **The kill guard cannot read processes** (seen in
   [run 51819158343](https://github.com/thedevper/onscope/actions/runs/51819158343), job `windows system`, with
   `kill-guard.mjs` started directly, not through its hook). It needs `ps -A`, `pgrep` and a user id, which Windows lacks. It
   crashes on a plain `kill` and on `killall`, and denies `pkill`. Its hook is set to block when it fails, so all of
   these should be refused, a kill of the session's own process too (read). It does not look at `taskkill` or `Stop-Process` (read).
4. **The PowerShell tool is not guarded** (read). Claude Code on Windows can also run commands through a tool named
   `PowerShell`. onscope's hooks match only `Bash`, so no guard sees those commands.
5. **With a default Git install the guards may not start** (seen in part). Git puts only `Git\cmd` on PATH, and there is no
   `sh` in it. The guards that block on failure should then refuse every Bash command.
6. **The switch files are not protected from edits** (read). The mods accept only a path that starts with `/`, so they find
   no data folder and let an edit of `safety.json` through. The status band and the master pane draw nothing for the same reason.
7. **Files are not private by mode** (seen). Windows ignores modes such as 0600; a file is as private as its folder.
8. **A thread or map file may fail to save while another process reads it** (read). Windows refuses the rename that puts
   the new file in place; `scripts/lib/io.mjs` tries again, `skills/map/scripts/store.mjs` does not yet.
9. **`map prune` has no Trash to use** (seen). It leaves the files in a folder it names.
10. **Any file named `rodu` on PATH counts as the rodu program** (seen). Windows has no "executable" mark, so `map park` in
    a rodu workspace then names rodu and does not write the idea down.
11. **The secret scan asks more often than it should** (seen), for some lines that push a tag or add a file by name. It is
    the safe side.

**Not checked at all: `scripts/broker.mjs`**, which answers the permission asks of a `git push` or a merge. No test of it is
in the core list, so how it behaves on Windows is unknown.

Fixing gaps 1 to 6 and 8 is the next step, in a change of its own.

## What a worker on Windows still needs

Nothing of the master, the workers or the pane was run on Windows. From the code, they need at least:

- a way to list processes and their start times other than `/bin/ps`. Until then a session file whose process number was
  given to another program counts as a live session, so nothing live is hidden or removed;
- a way to open a session: cmux, Terminal and Orca are all started the macOS way;
- commands that do not go through `/bin/sh` or `/usr/bin/env`, and a way to stop a whole group of processes;
- `C:\` paths in the mods (gap 6) and in the approval rules.

## The CI job

`.github/workflows/windows.yml` runs the core tests on pull requests that touch the core files, and by hand:

```
gh workflow run windows.yml --ref <branch> [-f files='tests/paths.test.mjs']
```

It is not a required check of the repo, but a merge tool that wants every check green stops on a red one. `tests/lib/windows-core.mjs` names the test files. Each test runs, and one
that fails, or skips itself or a part of itself, passes only when the table below lists it. A listed test that passes, or that did not run, fails the job, so take
its row out when you fix it.

## Tests that do not pass on Windows

- **Test-side**: the test itself is at fault and can be fixed. What it checks is unverified on Windows until then.
- **Cannot run**: the test leans on something Windows does not have. What it checks is unverified too.
- **Gap**: onscope itself behaves differently there; the number is the gap above.

| File | Test | Cause |
| --- | --- | --- |
| `tests/hooks.test.mjs` | a worker session is refused a whole Read of a text file over 50 KB, and nothing else (#1214) | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/hooks.test.mjs` | the pane watch runs node only when ONSCOPE_MASTER is set or in a desktop session (#591) | Cannot run: it runs `sh` with a PATH of `/usr/bin:/bin` or of links, where Windows finds no `sh`. |
| `tests/hooks.test.mjs` | the secret-scan wrapper runs the scan when it cannot read the command field (#541) | Cannot run: it runs `sh` with a PATH of `/usr/bin:/bin` or of links, where Windows finds no `sh`. |
| `tests/hooks.test.mjs` | the secret-scan wrapper starts node only for a call that could commit or push, read from the command field (#527) | Gap 1: `sh` gets the wrapper's text changed. |
| `tests/hooks.test.mjs` | with no node on PATH the kill guard lets a plain kill run and still refuses pkill (#1025) | Cannot run: it runs `sh` with a PATH of `/usr/bin:/bin` or of links, where Windows finds no `sh`. |
| `tests/io-append.test.mjs` | #1122 appendLine starts a missing file, ends a torn last line first, and adds no blank line after a whole one | Cannot run: it needs file modes, and chmod there cannot make a file private or unreadable (gap 7). |
| `tests/io-append.test.mjs` | #1122 appendLine throws when the last line cannot be read (not missing): it never appends blind | Cannot run: it needs file modes, and chmod there cannot make a file private or unreadable (gap 7). |
| `tests/io.test.mjs` | writeJsonAtomic keeps the file's mode | Cannot run: it needs file modes, and chmod there cannot make a file private or unreadable (gap 7). |
| `tests/kill-guard.test.mjs` | a claude started by its versions path is a claude process, though Linux names it by its version (#938) | Cannot run: it needs a `ps` that lists processes the macOS and Linux way. |
| `tests/kill-guard.test.mjs` | a harness killed mid-run leaves no helper running | Cannot run: it finds its processes with `pgrep`, which Git Bash does not have. |
| `tests/kill-guard.test.mjs` | a kill of the session's own processes, and lines that kill nothing, run | Cannot run: it finds its processes with `pgrep`, which Git Bash does not have. |
| `tests/kill-guard.test.mjs` | a pkill or killall reaching outside the session is refused, in every mode (#805) | Cannot run: it finds its processes with `pgrep`, which Git Bash does not have. |
| `tests/kill-guard.test.mjs` | on Linux a claude's executable marks it as claude, and its kernel name stays the one kill-all matches (#938) | Cannot run: it needs a `ps` that lists processes the macOS and Linux way. |
| `tests/kill-guard.test.mjs` | the harness stops at the first hook call that times out (#845 item 4) | Cannot run: it finds its processes with `pgrep`, which Git Bash does not have. |
| `tests/map-lock.test.mjs` | a holder whose lock was taken over does not remove the new holder's lock (review MEDIUM) | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | S.expiringFacts reads only the domains it is given; listFiles gives a fixed order | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | S.real gives the on-disk case for a missing child of a case-swapped parent | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | S.real on a deleted cwd keeps its name on the real parent | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | a .moving file left by a crashed mover is listed under its name and finished by the next merge | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | an old-format .moving leftover (no pid in its name) is recovered as a gone mover | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | cut() returns "" when there is no room for even the ellipsis, and never exceeds n units (third re-review LOW) | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | mergeJournal puts the source back and rethrows when the append fails | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | one real() and one atOrAboveHome(): store uses the ones in scripts/lib/paths.mjs (third re-review LOW) | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | paths.real keeps a missing tail on the real parent, as projectRoot callers now get | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | rewriting the inbox keeps text the owner wrote outside the item blocks | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | setFrontmatter leaves a text without a closing --- unchanged and replaces a whole block list | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | store expands ~ with home(), so an empty or relative HOME falls back to the account home | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map-store.test.mjs` | the memory block is dropped when its frame alone reaches the cap (third re-review LOW) | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/map.test.mjs` | --take refuses a live owner (the master, a registered bg worker), takes from an ended one and back from a rethreaded worker | Cannot run: it needs a `ps` that lists processes the macOS and Linux way. |
| `tests/map.test.mjs` | RODU_DIR counts only when it holds cwd and is below HOME (second re-review LOW) | Test-side: its PATH holds a link named `git` with no `.exe`, so no git starts and the command says "no repo here". |
| `tests/map.test.mjs` | a stored folder at or above HOME (hand edit, older domain) is ignored, and init drops it (second re-review MEDIUM) | Test-side: it builds a pattern from a `C:\` path without escaping it, and stops at that first check. |
| `tests/map.test.mjs` | init --folder refuses HOME, a folder above it, / and a missing folder; stores the real path (re-review MEDIUM) | Test-side: it builds a pattern from a `C:\` path without escaping it, and stops at that first check. |
| `tests/map.test.mjs` | init writes domain.md and bind moves the session journal out of _unsorted | Test-side: it builds a pattern from a `C:\` path without escaping it, and stops at that first check. |
| `tests/map.test.mjs` | park: with a rodu workspace and rodu on PATH, nothing is written and rodu is named | Test-side: it joins PATH with `:`, where Windows wants `;`. |
| `tests/map.test.mjs` | prune --yes skips and names a locked node, and the others reach the Trash | Gap 9: there is no Trash to move to. |
| `tests/map.test.mjs` | prune names a folder the Trash did not take, now and at the next dry run, and --yes tries it again | Gap 9: there is no Trash to move to. |
| `tests/map.test.mjs` | prune names the nodes only the code scan wrote, and moves them to the Trash with --yes alone (#1268) | Gap 9: there is no Trash to move to. |
| `tests/map.test.mjs` | rodu counts as set up only when the rodu on PATH is executable (M6 sweep) | Gap 10: any file named `rodu` on PATH counts as a program. |
| `tests/map.test.mjs` | unbind --folder undoes a folder bind; a folder not bound is refused and nothing is written | Test-side: it builds a pattern from a `C:\` path without escaping it, and stops at that first check. |
| `tests/paths.test.mjs` | with no usable HOME and no passwd entry, a clear error, not a raw system error | Cannot run: Windows finds the account's home without HOME or a passwd entry, so this state cannot be made. |
| `tests/safety-show.test.mjs` | a preview that cannot read its state says so, exits 2, proposes nothing and hands out no --yes | Cannot run: it needs file modes, and chmod there cannot make a file private or unreadable (gap 7). |
| `tests/safety-show.test.mjs` | a preview whose request cannot be recorded still gives the undo wording, and no command | Cannot run: it needs file modes, and chmod there cannot make a file private or unreadable (gap 7). |
| `tests/safety-show.test.mjs` | preview still shows the change and the undo line when settings.json cannot be read | Cannot run: it needs file modes, and chmod there cannot make a file private or unreadable (gap 7). |
| `tests/safety-show.test.mjs` | removing a switch always needs the owner's yes, keeps the other lines and the domain snapshot, and never reads domain.md | Test-side: it names the repo `…/.git`; onscope calls it `…\.git`. |
| `tests/safety-show.test.mjs` | set --yes with an unusable marks file prints the refusal once, not at every poll | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/safety-show.test.mjs` | show lists the history | Test-side: it names the repo `…/.git`; onscope calls it `…\.git`. |
| `tests/safety-show.test.mjs` | when the value set is already in force, the undo removes this scope's switch, and following it restores the state before | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/safety-switches.test.mjs` | a case-swapped path gives the same repo key and the same HOME check | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/safety-switches.test.mjs` | a loosening entry counts only with the owner-yes mark for its request; a log line alone is ignored | Test-side: it names the repo `…/.git`; onscope calls it `…\.git`. |
| `tests/safety-switches.test.mjs` | a narrower push ask with no global switch keeps the user's own push ask rule and adds no push allow | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/safety-switches.test.mjs` | a stored repo key whose folder was moved can still be named by --scope: unset removes its switch and its prose | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/safety-switches.test.mjs` | an unconfirmed global switch falls back to the default for every line: commit and production as before, and push auto keeps a push allow rule the user had first | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/safety-switches.test.mjs` | an unconfirmed global switch falls back to the default: a hand-written global push off keeps the push allow rule | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/safety-switches.test.mjs` | later yes marks never push out the mark that proves a live switch | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/safety-switches.test.mjs` | repo scopes are keyed by the real git common dir: worktrees share it, a same-named clone does not | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/safety-switches.test.mjs` | the mirror: a repo or project push auto keeps the machine-wide ask rule, adds no push allow, and names its folder in auto-mode prose | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/safety-switches.test.mjs` | the most specific scope wins: repo over domain over global | Test-side: it names the repo `…/.git`; onscope calls it `…\.git`. |
| `tests/safety-switches.test.mjs` | the owner flow stores the switch, logs the confirmed request by its id, and prints a quoted absolute undo line | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/safety-switches.test.mjs` | the printed undo line is one shell command whose words are exactly the values, even for odd folder names | Gap 2: `safety.mjs` refuses a repo path that starts with a drive letter. |
| `tests/secret-scan-bypass-mode.test.mjs` | git merge-base and other read-only plumbing are reads; git -C ~/folder is read as the folder (#794) | Test-side: it cuts the home folder off a path at a `/`. |
| `tests/secret-scan-bypass.test.mjs` | a git add through a case-swapped path still counts for the commit (native real path) | Test-side: it writes an unquoted `C:\` path in a shell line, where the backslashes are lost. |
| `tests/secret-scan-bypass.test.mjs` | every git call of the scan and of safety.mjs scopes starts with the shared GIT_SAFE options | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/secret-scan-bypass.test.mjs` | git -C, --git-dir and --work-tree expand a bare ~ the way the shell does (#794) | Test-side: it expects a path with `/`; the code gives the same path with `\`. |
| `tests/secret-scan-bypass.test.mjs` | git built in a shell -c body, script -c, a variable from a substitution or after env -S scans everything (#334) | Gap 1: `sh` gets the wrapper's text changed. |
| `tests/secret-scan-bypass.test.mjs` | quoted or escaped spellings of git are scanned | Gap 1: `sh` gets the wrapper's text changed. |
| `tests/secret-scan-readings.test.mjs` | a merge ended in another repo leaves this repo's merge for its commit | Test-side: it writes an unquoted `C:\` path in a shell line, where the backslashes are lost. |
| `tests/secret-scan-unfinished-cap.test.mjs` | #1280: with a budget past the hook timeout, the second scan gets only what the hook has left | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/secret-scan-unfinished.test.mjs` | #1280: a fetch whose remote never answers the scan passes; a commit beside it does not | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/secret-scan-unfinished.test.mjs` | #1280: a line that only mentions git, and a repo where the scan only warns, pass as before | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/secret-scan-unfinished.test.mjs` | #1280: a line with no commit or push passes unfinished; one beside it does not | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/secret-scan-unfinished.test.mjs` | #1280: a safety.json that cannot be read denies a commit, not a line that only mentions one | Cannot run: it needs file modes, and chmod there cannot make a file private or unreadable (gap 7). |
| `tests/secret-scan-unfinished.test.mjs` | #1280: a step the scan cannot finish where it only warns does not hide the next step | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/secret-scan-unfinished.test.mjs` | #1280: an error once is read again; twice denies and names the error | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/secret-scan-unfinished.test.mjs` | #1280: git add -u with an unreadable untracked file is no deny; what an add takes is still read | Cannot run: it needs file modes, and chmod there cannot make a file private or unreadable (gap 7). |
| `tests/secret-scan-unfinished.test.mjs` | #1280: out of time once, then clean: the command runs | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/secret-scan-unfinished.test.mjs` | #1280: the guard log says a scan passed on its second read, and why one was denied | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/secret-scan-unfinished.test.mjs` | #1280: what git cannot open passes as before: no repository, no folder, no git | Not traced yet: the scan gave no warning text where the test expects one. |
| `tests/secret-scan-wiring.test.mjs` | no node, with sed: only the command is read, and a commit or push in bypass warns | Cannot run: it runs `sh` with a PATH of `/usr/bin:/bin` or of links, where Windows finds no `sh`. |
| `tests/secret-scan-wiring.test.mjs` | no node: a commit or push asks, naming why; any other command goes ahead silently | Cannot run: it runs `sh` with a PATH of `/usr/bin:/bin` or of links, where Windows finds no `sh`. |
| `tests/secret-scan-wiring.test.mjs` | without node, a command naming neither commit nor push passes silently (no raw-text git pre-filter) | Cannot run: it runs `sh` with a PATH of `/usr/bin:/bin` or of links, where Windows finds no `sh`. |
| `tests/secret-scan.test.mjs` | a branch moved in another clone on the line is not read in the push repo, and git merge - reads the branch it names | Test-side: it writes an unquoted `C:\` path in a shell line, where the backslashes are lost. |
| `tests/secret-scan.test.mjs` | a commit during a merge, pushed on the same line, is judged against that push's remote | Test-side: it writes an unquoted `C:\` path in a shell line, where the backslashes are lost. |
| `tests/secret-scan.test.mjs` | a config read, a pull or fetch from a network remote, set and sed -n keep the tag made on the line | Gap 11: the scan asks where it should pass. Not traced yet. |
| `tests/secret-scan.test.mjs` | a cut-off safety.json that held a repo push ask still asks before a push | Test-side: it names the repo `…/.git`; onscope calls it `…\.git`. |
| `tests/secret-scan.test.mjs` | a git add in one repo does not pull untracked files of another repo into its commit | Test-side: it writes an unquoted `C:\` path in a shell line, where the backslashes are lost. |
| `tests/secret-scan.test.mjs` | a git add on the same line that names a fixed file judges its working-tree version, not the old staged one (#437) | Gap 11: the scan looks for a `/` to tell whether a path is in the repo, so it reads the staged version and asks. |
| `tests/secret-scan.test.mjs` | a push from a worktree the line adds sends that commit, not every unpushed local branch | Test-side: it writes an unquoted `C:\` path in a shell line, where the backslashes are lost. |
| `tests/secret-scan.test.mjs` | a release line pushing a tag is scanned for what the tag reaches; any other line as before | Test-side: it writes an unquoted `C:\` path in a shell line, where the backslashes are lost. |
| `tests/secret-scan.test.mjs` | a sh -c body shares the line state, and its cd does not outlast it | Test-side: it expects a path with `/`; the code gives the same path with `\`. |
| `tests/secret-scan.test.mjs` | a tag made earlier on the line is scanned for what origin lacks, not every branch and tag | Gap 11: the scan asks where it should pass. Not traced yet. |
| `tests/secret-scan.test.mjs` | bypassPermissions: a credential found before the scan runs out of time is still a deny | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/secret-scan.test.mjs` | commits origin has are scanned again when they go to a second remote; once it has them they pass | Test-side: it writes an unquoted `C:\` path in a shell line, where the backslashes are lost. |
| `tests/secret-scan.test.mjs` | push asks per scope; no second ask while the native ask rule matches | Test-side: it names the repo `…/.git`; onscope calls it `…\.git`. |
| `tests/secret-scan.test.mjs` | the safety defaults read no /setup record: commit and push pass under the default preset | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/secret-scan.test.mjs` | the secret-scan switch: off skips the scan, auto lets it through with a warning | Test-side: it names the repo `…/.git`; onscope calls it `…\.git`. |
| `tests/secret-scan.test.mjs` | update-index --add, an abbreviated --force and a forcing alias take an ignored file; a look-alike that adds none passes | Gap 11: the scan asks where it should pass. Not traced yet. |
| `tests/secret-scan.test.mjs` | wrapped and redirected forms of git commit are scanned | Test-side: it writes an unquoted `C:\` path in a shell line, where the backslashes are lost. |
| `tests/session-start.test.mjs` | a newer tag on the remote adds one line with the releases behind and what to say, once per session | Test-side: its marketplace address is `file://C:\…`, which is no valid URL. |
| `tests/session-start.test.mjs` | a remote slower than the check's timeout says nothing and caches the failure; within it, the line comes | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/session-start.test.mjs` | a session whose record does not hold the push ask rule never loads safety.mjs for it | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/session-start.test.mjs` | the push ask migration reads the record again under its locks: /setup run meanwhile wins | Test-side: it imports a script by its `D:\` path; `import()` takes only a `file://` URL there. |
| `tests/session-start.test.mjs` | the version check's timeout: unset or empty is the default 3000 ms; a bad value falls back to it and says so once (#814) | Cannot run: it puts a stand-in program on PATH as a `#!/bin/sh` file, which Windows does not start. |
| `tests/sessions.test.mjs` | liveSessions on a real-shape sessions folder: live, EPERM and unstamped sessions count; ended, reused and broken files do not | Cannot run: it needs a `ps` that lists processes the macOS and Linux way. |
| `tests/sessions.test.mjs` | liveSessions: a ps past its timeout counts every file by pid, a reused one too; one that answers leaves it out | Cannot run: it needs a `ps` that lists processes the macOS and Linux way. |
| `tests/skill-shell-guard.test.mjs` | a plain kill of a pid never killed is refused in a skill command too, on its own line or after a backslash-newline (#1033) | Gap 3: the kill guard crashes, so the command is refused, but not for the reason the test looks for. |
| `tests/skill-shell-guard.test.mjs` | with no node on PATH a skill command runs, but a line a guard reads (commit, push, a kill by name, <<) is refused | Cannot run: it runs `sh` with a PATH of `/usr/bin:/bin` or of links, where Windows finds no `sh`. |
