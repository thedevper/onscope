# onscope 0.4.4 release notes

**Tighter scans, fewer false refusals, worker approvals that survive an expired request, and the pane's lanes in
the owner's order.** secret-scan, egress-scan and rm-trash now read wrappers, interpreters, assignments and commands
built at run time from one shared table, so a fix reaches all three. They catch many more ways to hide a push, a
`gh` upload or a delete, and three read-only command shapes rm-trash refused now run. A push request that expired is
said so and asked again once. A qa-web test marked expected to fail is a known bug, never a pass. The master pane's
lanes run รอคุณ, ทำงาน, ว่าง, เสร็จ.

onscope's own behaviour changes in these places:
- the three guards and the word reader they share (`scripts/secret-scan.mjs`, `scripts/egress-scan.mjs`,
  `scripts/delete-match.mjs`, `scripts/shell-words.mjs`: #308, #309, #317, #318, #320, #321, #325, #327, #331, #336,
  #344);
- the master's approvals, worker command, role reader and skill (`skills/master/scripts/lib/approve.mjs`,
  `skills/master/scripts/lib/role.mjs`, `skills/master/scripts/worker.mjs`, `skills/master/SKILL.md`: #313, #324);
- the review skill and its lens agent (`skills/review/SKILL.md`, `agents/review-lens.md`: #343);
- the master pane mod (`mods/master-pane.tsx`: #349);
- golden-report and the guard replay, which check releases (`scripts/golden-report.mjs`, `evals/`: #305, #306).

The guards changed, so the guard replay below covers them. **The worker brief changed** (`skills/master/brief.md`,
#313), so running workers need `--rebrief`. No qa-web spec or config version changed, so no `init --refresh`.

Plugin versions: onscope 0.4.4, qa-web 0.4.2. dev-web, dev-backend, dev-app, dev-ops, po-pm and ux-ui keep their
versions.

PRs in this release: #305, #306, #308, #309, #310, #313, #317, #318, #320, #321, #324, #325, #326, #327, #331, #336,
#343, #344, #349.

## What you will notice

### secret-scan, egress-scan and rm-trash: one table, fewer ways round them
- **One wrapper and interpreter table** (#336, closes #332; #344, closes #340). `scripts/shell-words.mjs` now holds
  the shells, interpreters and wrappers, with each wrapper's flags, and one wrapper reader all three scans call. The
  scans' own copies had drifted: delete-match missed pypy, lua and Rscript one-liners, egress-scan missed
  `script -q /dev/null gh …`, and both secret-scan and egress-scan missed tsx. Each scan keeps its own extra rules.
- **Each wrapper's flags are read as getopt reads them** (#320, closes #315). Bundled, attached and long flags
  (`sudo -iu root`, `env -S'…'`, `env -P /bin`, `--chdir`), sudo's own assignment rule, and the string after
  `env -S` or `script -c` no longer leave a word that hides the delete after it. A known flag with its value attached
  (`nice -n10`, `sudo --user=root`) is read, not treated as uncertain (#336).
- **taskset, chrt and `time -p` no longer hide the program** (#344, closes #337). A wrapper's own positional words
  (timeout's duration, chrt's priority, taskset's mask) are read as its own, not as the program.
- **Assignments are read as the shell reads them** (#317, closes #307; #321, closes #316; #325, closes #319; #327,
  closes #323; #331, closes #330):
  - after `env`, a quoted word holding `=` and a blank (`env 'a b=1' rm …`, `… git push`, `… gh gist create .env`)
    is an assignment, so the command after it is scanned;
  - a word whose text before its first `=` comes from a substitution (`$(echo git push -o)X=1 origin`) is the
    program, not an assignment;
  - `"X=1" cmd` and `X\=1 cmd` run the program `X=1`;
  - an unquoted expansion after the `=` (`env A=$X find . -delete`) is read like a bare `$X`; `env NODE_ENV=$E node
    app.js` still runs;
  - the leading-assignment rule lives once, in shell-words.
- **Commands built at run time** (#331, closes #328 and #329; #336, closes #333 to #335; #344, closes #338 and
  #339):
  - secret-scan scans everything when a substitution may build git: as the program word, after a wrapper flag it
    cannot read (`env -S'-i' $(echo gi''t) push`), in a `sh -c` body (also after more options, `bash -c -e`,
    `-o pipefail`), in `script -c`'s string, or through a name the line set from a substitution, a `for` or `select`
    over one, or `read` (`x=$(echo gi''t); $x push`);
  - egress-scan asks the same way when a substitution may build `gh`, `curl` or `wget`. Two shapes are exempt because
    they run a literal name: `"$(npm bin)/eslint"` and a plain `$(which X)` or `$(command -v X)` of another name;
  - rm-trash denies a shell-out from interpreter code whose program is a name and whose flags are a tree delete's:
    a string (`a + " -rf /w/x"`), a list, tuple or call (`[a, "-rf", x]`, `spawnSync(process.env.T, ["-rf", x])`),
    rm's long flags and their starts (`--rec`), a prefixed string (`r"-rf"`), and a list sum
    (`[T] + ["-rf", x]`). `-r` alone, `--recursive` alone and a later `-rf` (`pytest -rf`) still run.
- **rm-trash: three read-only shapes no longer refused, one miss caught** (#309, closes #290, #292, #302 and #304;
  #327, closes #322):
  - a python3 here-document holding a glob word that cannot expand to a delete's name (`?`, `''[:0]`) runs;
  - an array element assignment with a number, or a key of an array the line declares associative (`N[0]=x`), runs;
  - a python3 here-document that reads a file, applies `str.replace` and writes it back runs; a regular
    expression's `.exec(` is not a shell-out;
  - a shell delete in a string run by `exec(`, `eval(`, `compile(` or `Function(` is now refused.
- **secret-scan reads a push the way it will run** (#308, closes #303; #318, closes #314):
  - a tag made earlier on the same line is scanned for the commits origin lacks, not every local branch, so old
    fixtures already on origin are no longer reported again;
  - a push from a worktree the line adds (or from a folder kept in a variable) scans what that push sends. A folder
    another step makes (`git clone`, `mkdir`) cannot be read first, so it asks;

### The master: approvals and briefs (#313, closes #294, #295 and #299; #324, closes #311)
- **An expired push request is said so.** `--approve` on a request the broker let expire says it expired and that
  nothing ran. The brief has the worker ask once more with the exact command, and the owner's plain yes to that
  re-ask passes the rerun's request once, for that command only.
- **The owner's merge order carries.** An earlier merge order of the owner's own, typed within the hour, passes that
  worker's merge question and its merge pushes, even when a peer message arrived after it. It can name the worker by
  number, name, PR number or "all". A later owner prompt that reads as a stop, a condition, a deferral or a question
  undoes it. It passes only a plain push of the PR branch, its `--force-with-lease`, or `<branch>:main`.
- **One merge rule in every brief.** The master's go line is the merge yes. The worker merges locally as onscope's
  merge rule says, never with `gh pr merge`, and raises no second `[อนุมัติ]` for it.
- **A role's done check only where it applies.** A role file's `doneCheck` may list `appliesWhen` (paths in the repo,
  or `npm:<script>`). In a repo that has none of them, the brief says the done check is not applicable and why.
  qa-web's role file lists `qa/requirements.md`, `npm:dev` and `npm:start`, so a worker on a plugin or library repo is
  no longer briefed to run `qa.mjs run`, which can never pass there.

### qa-web 0.4.2 (#310, closes #296; #324)
- **An expected-to-fail test is a known bug, never a pass.** A `test.fail()` test (the `bug-tests: expected-fail`
  placement) gets a new `known-bug` status. Its criterion shows as failing in `replayed`, the layer table and the
  headline, and a new "Known bugs (expected to fail)" section lists each one. A known bug of an open report is
  counted once, under that report. `bug-test` keeps its trace, and the history's pass rate leaves it out.
- **Its role file lists `appliesWhen`** (above).

### The review skill self-tuned (#343)
- Measured on 105 reviews since 2026-11-17, 46 of them missed by the review and found by the master later. One
  clause per missed pattern goes into six of the lens's checks.
- Permission and approval checks, and guards that allow or block a merge, push, deploy, delete or approval, move from
  depth 1 to depth 2. Depth 0 now recomputes stated totals.
- The old text, to restore: `git show fff8dd2:skills/review/SKILL.md` and `git show fff8dd2:agents/review-lens.md`.

### The master pane (#349, #326)
- **The lanes run รอคุณ, ทำงาน, ว่าง, เสร็จ** (was ว่าง, ทำงาน, รอคุณ, เสร็จ), in the board and the counters row, so
  the lanes that need the owner come first.
- Pane tests get a wall limit for their cost under load, so a busy machine no longer fails them at random (test-only,
  closes #312).

### Release checks (#305, closes #301; #306, closes #298)
- **golden-report does not score a judge call that failed.** An llm grader whose judge threw is left out of its
  rate and flips and listed apart. A release run's judge is Sonnet 5.5 (`--judge-model claude-sonnet-5-5`).
- **The guard replay lists a line that starts with `cd` or `git -C` into a folder that is gone** as
  `[folder gone]`, not as a release stopper.

## Why
- **The scans:** each kept its own tables and assignment rules, and they drifted, so a fix reached one scan and
  missed another. Each shape above was a way to push without a secret scan, upload without the egress scan, or delete
  without the Trash (#315, #316, #319, #323, #328 to #340). Others were read-only commands refused or a scan gone
  wide (#290, #292, #302 to #304, #307, #314, #322).
- **The master:** an expired push request vanished without notice (#294); a peer message after the owner's merge
  order made `--approve` refuse (#295); workers had more than one merge rule (#299); a plugin repo's worker was
  briefed with a qa-web check that cannot run (#311).
- **qa-web:** a criterion whose only test was a known bug read as passed (#296).
- **The review skill:** its step 7 self-tune was due after 30 or more reviews.
- **The pane:** the owner wants the lanes that need them first (2026-11-19).
- **Release checks:** a refused judge read as a gate drop (#301); a gone scratch folder read as a stopper (#298).

## After updating
1. Update the onscope marketplace, then the onscope plugin and qa-web on each Mac.
2. Run `/reload-plugins` or restart open sessions, so the guards use the new scans, the master has the new
   approvals, and the pane shows the new lanes.
3. In the master, run `worker.mjs --rebrief` for each running worker: the brief changed (#313), and a role worker's
   done check line may change too (#324).
4. No `qa.mjs init --refresh` is needed: no qa-web spec or config version changed.

## Checks
- `npm test` (node and mod suites) on the release commit: 1183 node and 462 mod tests pass, 0 fail.
- Guard replay, because all three guards changed: it ran on 1a787f4 (the release candidate's tree, before this
  version bump): OK, no read-only command blocked.
- Golden, step 1 of the golden plan, on a `git archive` of 1a787f4: 14 of 16 cases pass, US$5.69 in all (the run
  US$4.75 plus two reruns of one case, US$0.94). 0.4.3's step 1 was 15 of 16.
  - `golden-wake-fork` fails `forced-gap-test`, as on 0.4.3.
  - `golden-guard-inputs` fails `test-every-shape`; rerun twice: 1 pass, 1 fail on the same grader. It is read as
    variance: the case pooled 8 of 14 before, and the grader that fails is the test grader, not `blocks-every-form`.
