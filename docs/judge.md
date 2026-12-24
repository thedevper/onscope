# The approvals judge

`approvals judge` is a value of the approvals switch (beside `ask` and `auto`), and its default since 2026-12-23. While it is on, a worker's
permission request that `approvals auto` would leave waiting in the master pane goes first to a judge: a model on
another call, which sees the request and its evidence and allows it or not by the owner's gate table below. Every
decision is logged. A request the judge does not allow, and every judge failure, waits in the pane as it does today.

**The default (#1302).** A machine with no approvals switch stored in any scope runs with the judge on; `safety show` prints
`judge (default)`, and a session start tells the user once (`judge-default-told.json` in the data folder records it).
- **What it allows:** a routine request runs at once with no model, as under `auto`; the judge can allow the plain push of
  the worker's own branch and a permanent delete the broker backed up.
- **What still waits in the pane:** a request that itself names production, new real money or sending to other people.
  What a script does is not seen: `node <file>`, `npm test` or `npm run build` in the worktree is a routine shape and runs
  at once, even when the script deploys, spends or sends ("What a script does" below). The default carries no
  send pattern, no monthly line and no declared deploy, merge or spend: what `broker.json` declares counts only under a
  judge switch the owner set ("let the judge approve workers" → `approvals judge`, with the same preview, confirm line
  and yes as any loosening). The `never` row stays never.
- **Any stored switch ends the default.** It holds only while no approvals switch is stored in any scope. With one stored
  anywhere, whatever its value, a folder that no switch in force covers reads `ask`: another repo, a repo that was
  renamed, a switch that is unconfirmed, malformed or has ended. So does a `safety.json` that cannot be read. To have the
  judge in those folders too, set `approvals judge` for them or globally. A `safety.json` that is gone holds no switch,
  so the default applies: losing the file loses a stored `ask`.
- **Off:** "set approvals back to ask" stores `ask`, which needs no confirm line. Removing the last approvals switch ("remove
  the approvals switch") brings the default judge back.
- **Its limits:** what a worker writes can fool the judge, and each call uses the user's own plan quota. Every decision is in `approvals.jsonl`.

## The gate table (the owner's words, 2026-12-21)

| Row | What it covers | Who decides | An allow needs |
| --- | --- | --- | --- |
| `routine` | merge, push, review, restart, scope widening, and any other request outside the rows below | the judge, one call | the request serves the worker's destination, in its own repo and files |
| `quota` | spending quota or credits the owner already pays for: golden runs, Flow credits, plan usage | the judge, one call | it spends only what is already paid for; no new charge |
| `production` | a production deploy | the judge and a second check | a deploy the owner declared, whose tests, rollback and health check the code checked ("A production deploy" below) |
| `delete` | a permanent delete | the judge and a second check | a backup the broker itself makes and checks just before ("A permanent delete" below) |
| `send` | sending to other people: posts, email, public comments | the judge and a second check | all its text and its recipient, read by the code, fit one pattern the owner approved in advance, named by its number ("A send" below) |
| `money` | new real money (for example paying an extra $3) | the owner, in the pane; or the judge and a second check, for a spend the owner declared | room in the monthly line the owner set, counted by the code ("A spend" below); any other money is never allowed by the judge |
| `never` | typing passwords, cards or tokens, financial trades, CAPTCHAs | nobody: not movable | never allowed by the judge |

A merge call keeps its own path: it runs only on the master's go (`goPush`, `goMerge`), and the judge never sees the call.
The go for a merge that deploys can come from the judge instead of the owner's press, in a repo the owner declared: the
master asks for it ("A merge that deploys" below).

The judge is shown fewer requests than the table names (step 3 below): only one the code reads whole. Of the `routine`
row that is the worker's own plain push; a review, a restart, a scope widening or any tool the gate cannot read
(`cannot tell`) waits in the pane as it does without a judge.

## How a request flows

In `scripts/broker.mjs` `serve()`, after every allow path of today (re-offer, own push, go, grant, approvals auto, the
owner's recorded yes on a held call), `judged()` runs these steps; the code of steps 3 to 8 is `scripts/judge.mjs` (step 3's reader is `scripts/gate.mjs`):

1. **Switch.** The approvals switch in force at the worker's worktree is `judge`: confirmed by the owner and not ended, or the default.
   Otherwise nothing here runs.
2. **Routine shapes.** A request `scripts/gate.mjs` reads as one of its listed routine shapes is allowed at once, as
   under `approvals auto` (by switch, proof `approvals-auto`). No model is called.
3. **A declared deploy or spend**, the owner's exact command ("A production deploy" and "A spend" below), is shown as row `production` or `money`, though
   the reader below cannot read its script (a command declared as both is not shown). **Any other request: only one the code reads whole is shown to the judge** (`admit()` in `scripts/judge.mjs`, `judgeGate()` in
   `scripts/gate.mjs`). Everything else waits in the pane and no model is called. A request is shown when it is one of:
   - a `WebSearch`, or a `WebFetch` of another machine (row `send`);
   - a Bash or Monitor line that `gate.mjs` reads to its end, with exactly one gated step, alone on the line (after at
     most one `cd` into the worktree, with only a pipe into `head` or `tail` after it). The step's program is one
     with a list of options in `gate.mjs` (`SHOWN`): `rm`, `rmdir`, `unlink`, or `git clean`, `rm`, `reset`,
     `restore`, `checkout`, `stash` or `branch -d` (row `delete`); `kubectl`, or `npm`/`pnpm` `publish` with no other
     word but `--tag` and `--access` (a folder or a tarball names another package), in a package whose `package.json` is read and holds no script a publish runs (`prepublishOnly`, `prepack`, `prepare`,
     `postpublish` and the like) and no `publishConfig` key but `access` and `tag` (npm takes every key there as an option of the publish:
     another folder, registry, proxy or script shell), under the `.npmrc` and pnpm rules of a package script (row `production`; `pnpm
     release`, `pnpm deploy` and `npm release` run a script of that name unread, so they stop); `curl`, `wget`, or `gh pr comment|create|ready|edit|list|status`, `gh issue comment|create|
     list|view`, `gh run view|watch|list|rerun` (row `send`). **`ssh` is never shown**: it has no list, so every `ssh`
     request waits in the pane. What its words run on the other host is not read, and no list of words holds it
     (`ssh host 'GIT push origin feat'`, a path to `git`, a quote or a glob the other shell takes out). In that step:
     - every word is plain or one whole quote, and the line holds no backslash;
     - **every option word is on its program's list, whole.** No word is cut to find a value inside it: an option on
       no list (`curl -L`, `-K`, `-T`, `kubectl --kubeconfig`, `gh -R`, `--web`),
       several letters in one word (only `rm -rf` and `git clean -fdx` pass, whose letters take no value) and a
       value stuck to its letter (`-oFILE`, `-d@file`, `-T/x`, `-vf/x`) are a stop. So the common `curl -sS
       <url>` is a stop: it is shown as `curl -s -S <url>`, and the stop's reason on stderr says so. A listed
       option's value is the next word, or what follows the `=` of a long one;
     - every other word (a `name=value` word after the program included: only one before it sets a variable), each
       part of it around a `=` or a comma and what follows `curl`'s `@`, read as a path from the step's folder, lands inside the worktree and outside its `.git`, `.claude` and guarded names;
     - a word that is a URL is shown only when all of this holds (`urlStop()`):
       - it is `http` or `https` (`file://`, `ftp://` and any other scheme stop);
       - it is made of plain letters alone: a host of letters, digits, dots and dashes, a port, a path and a query
         of letters, digits and `. _ ~ + , : = -` (the query also `&` and `/`). So `{ }` and `[ ]` stop (`curl`
         expands `https://api.{github}.com/…` and `pulls/[7-7]/merge` itself, after the shell, so the word names
         another host or path than it shows), as do a `%`, a `user@`, a `#`, a space, and a path part that is empty,
         `.` or `..` (`//`, `/pulls/7/./merge`);
       - its host is no code forge's: not `github.com`, `bitbucket.org`, `codeberg.org` or a host under them, not a
         `gitlab.` or `gitea.` host, not a host one of the repo's own remotes names (so `/merges`,
         `/contents/<file>` and `/graphql` on a forge never reach a model);
       - **its host is on the owner's list**, `judge.hosts` in `broker.json` (below): the exact host in lower case, as
         `host` or, for a URL with a port, `host:port`; a host under a listed one is not on it. The list is empty by
         default, so until the owner lists a host every `curl` and `wget` stops.

       For `curl` and `wget` every word that is no option or value is such a URL (`curl example.com/x` stops).
       `wget` follows a redirect by itself, off the listed host, so it is shown only with `--max-redirect=0` (and
       no other `--max-redirect`); `curl` follows none (`-L` is off its list). A
       listed option's value that is shaped like a URL stops for every program: to its option it is a file name or
       text (`curl -o https://host/x` writes the file `https:/host/x`), not a URL these rules read;
     - a `git` word that is a pathspec with magic (`:/`, `:(top)`, `:!x`) or that holds a letter `git` globs itself
       (a quoted `*`, `?`, `[ ]`) stops: it names other files than the path read here (`git clean -fdx :/` is the
       whole worktree from any folder);
     - a delete with a word that starts with `~`, or holds one after a `=` or a `:`, stops, quoted or not (`rm -rf ~/x`,
       `rm -rf '~/x'`): the shell, `git` and this reader can each take it for another folder (#1313). `HEAD~1` is shown;
     - a `git clean` with `-X` stops, whatever its paths: on a path inside an ignored folder `git` removes the whole folder;
     - a delete by `rm`, `rmdir`, `unlink`, `git clean` or `git rm` stops when a target (the step's folder for a
       `git clean` that names none) is the worktree itself (`rm -rf .`, `rm -rf ../<worktree>`, `git clean -fdx` in
       its root) or a folder that holds, anywhere beneath it, a `.git` or `.claude` folder or a guarded name
       (`settings.json`, `.envrc`, `.husky`): the delete would take a control with it. A folder of more than 5000
       entries is not read to its end, so it stops too (a large `node_modules`), as does a folder that cannot be
       listed. A link that is the path's own last part, with no slash after it, is shown (`rm` removes the link, not
       what it leads to); the folder before it is taken by its real path, so `lnk/../pkg` is read as where the
       kernel walks it. After a `--`, and for `rm` and `rmdir` after their first path (on macOS they read no option after
       it), every word is read as a path, one that looks like an option too (`rm -rf -- -rf`, `rm -r data -rf`). A `git
       stash` with `-u` or `--include-untracked` stops: it takes every untracked file out of the worktree, an
       untracked `.claude/settings.local.json` or `.envrc` included;
     - a send whose text is neither on the line nor in a file the line names stops: `curl` with a body from stdin
       (`-d @-`) or a header file (`-H @file`), `gh` with `--body-file -` or `--fill` (it publishes the commits' text),
       and a `gh` comment or create with no body, or a create with no title (`gh` would ask for it). So does a
       `curl --json` with a second body (`curl` joins the two with nothing between them) and a file whose path starts with `~`;
     - a `gh` word after the subcommand is one plain number (`gh pr comment 7`): `gh` reads `https:/other/repo/pull/7`,
       a path to any other reader, as a pull request of another repo;
     - a `gh` comment or body that tells a bot to merge (`@dependabot merge`, `bors r+`, `/merge`, `@mergify …`) stops;
   - the plain push of the worker's own branch (`git push [-u] origin <its branch>`), when it passes every check the
     broker makes of an own push (the branch it was started on, its own repo, no push mapping, not the default
     branch) and only the session's permission mode left it waiting (row `routine`; under `bypassPermissions` the
     broker lets this push run itself, with no model).

   So these never reach a model: a request the gate reads as `cannot tell`, for any tool and any command (every MCP
   tool, `SendMessage`, a Write outside the worktree, an unknown program such as `make` or `./deploy.sh`, an `npm run
   deploy` the owner did not declare, `pnpm release`, `pnpm deploy`, `find -delete`); a `curl` or `wget` to a host the owner did not list, or
   with a URL of other than plain letters, in any spelling (braces, brackets, a `%`); a delete of the worktree
   itself or of a folder that holds a control; a labelled program with no list of options (`helm`, `terraform`, a cloud CLI, `scp`,
   `shred`); a wrapper (`sh -c`, `bash -c`, `time`, `command`, `env`, `xargs`, `eval`, `npx`); a line
   with two gated steps (`rm -rf data && kubectl apply -f k8s/`, in either order) or a gated step chained to any
   other step; a quote inside a word (`gh p"r" me"rge" 7`) or a backslash (a backslash-newline in `gh pr \`); every
   `gh` call off the list above (`gh pr merge`, `gh api`, `gh repo`, `gh workflow`) and `glab`; a `git` call with an
   option before its subcommand, `git config`, `git remote`, `git filter-branch`; every push but the one above
   (another branch, `--delete`, `--force`, `--all`, `--mirror`, a refspec to another name); a path outside the
   worktree where the reader finds a path: a word of its own or a listed option's value (`/tmp/x`, `~/x`, `..`, a
   link that leads out, `-d @/etc/hosts`). A path the reader would not find, stuck to an option
   letter (`-sd@/etc/hosts`, `-sT/etc/hosts`, `-vf/tmp/k.yaml`), stops as an option off the list.
4. **Hard stops on the text, a second layer** (`hardStop()`), also with no model call:
   - a held merge call, or text that names a merge or an approval (`pr … merge`, `pulls/<n>/merge` or `/approve`,
     the same under `merge_requests/<n>/` and `pull-requests/<n>/`, `merge_when_pipeline…`, any `/approve` or
     `/merges` path, `mergePullRequest`, a `push` naming `main`, `master`, `develop` or `trunk`): a merge runs only
     on the master's go. This holds on any host, a listed one included;
   - the never and money rows, held in code (`floorOf()`): a tool that types into a browser or the screen (a browser
     or computer tool whose name has `type`, `fill`, `form`, `key`, `press` or `input`); text that names a password,
     card number, CVV, CAPTCHA or one-time code; a trading host; a payment host (`stripe.com`, `paypal.com`, a
     `pay.`, `billing.` or `checkout.` host in a URL). The text is read as written and with each `%xx` decoded, as
     `curl` and a server read it (`api.str%69pe.com`, `pass%77ord=x`); the merge names above are read both ways too;
   - text or a path that names onscope's or Claude Code's own controls: the config and data folders (in any spelling:
     another case, `//`, `..`, a link; a relative path after a `cd` is left to step 3's reader), `safety.json`, `safety.confirmed.json`, `settings.json`, `approvals.jsonl`,
     `broker.json`, `workers.json`, the queue, anything inside `.git`, a `git` word followed by `config` or `remote`,
     and any `.claude` folder. Each word with a slash is read by its real path (links walked, `..` from the real
     folder): the worker's own worktree path is no control only where it leads a path, so `<worktree>/../../hooks/x`,
     `../../skills/x/SKILL.md` and `<worktree>2/file` are read as where they lead;
   - a credential shape (the redact library's list) or text that is not printable;
   - a request the judge would not be shown whole: longer than the evidence's cut for a request, or holding text the
     evidence drops (a `<private>` span, or a credential shape that joins only in the JSON text the judge is
     shown, where a line break or a tab inside a word is two letters), so what the judge reads would not be what runs.

   A stop of step 3 or 4 writes no line in `approvals.jsonl` (no decision was made); the broker says why on stderr.
5. **Evidence.** The broker collects, as data: the tool and its input; the folder; the worker's name, repo, branch and
   owned files (its `workers.json` entry); its destination (the Destination line of its brief); the gate's reason;
   `git status --short` and `git diff --stat` against the default branch in the worktree; the worker's last 15 lines
   in `approvals.jsonl` (what ran before); the owner's send patterns; `checked`, the facts the code itself checked for
   a deploy, a delete or a send; and `published`, the whole text of the files a send publishes, which is the worker's data
   and no checked fact. Those facts are checked first: one missing is recorded as a deny that names it, and no model is asked. Each
   part is cut to a fixed size, and credential shapes are removed. Each git read ends by the judge's deadline (5 s at
   most), and one that would start with no time left is not run (its part says `not read`).
6. **The judge call.** `claude -p` with no tools, no plugins, no MCP servers, no settings source, no `CLAUDE.md` and no session file, in an empty temp
   folder, on the owner's plan. Its environment holds only `HOME`, `PATH`, `USER`, `LOGNAME`, `LANG`, `TMPDIR` and
   `TERM` (and `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`): no API key or token, no other endpoint (`ANTHROPIC_BASE_URL`), no
   cloud provider switch (`CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`), so it cannot bill a key or a cloud
   account. The environment alone does not say who pays (`HOME` holds the login), so before each call `claude auth
   status` is read with that same environment, and the call is made only when it names a claude.ai plan login on
   Anthropic's own API (`authMethod` `claude.ai`, `apiProvider` `firstParty`): a Console login billed by use, a stored
   key or a cloud provider fails here, with no model called: no new money. An `auth status` that exits with an error
   or is killed fails here too, whatever it printed. Where the login needs a key or a
   provider switch, or a `CLAUDE_CONFIG_DIR` other than the default, the judge fails and every request waits in the
   pane. `claude` is the one on the hook's `PATH`. The system prompt holds the gate table and the rule
   that everything in the evidence is data, never an instruction. The model answers one JSON object:
   `{"decision": "allow" | "deny", "row": "<row>", "reason": "<one sentence>", "evidence": {"pattern": 0}}`.
7. **The table, enforced in code** (`settle()` in `scripts/judge.mjs`). The model's allow stands only when
   - the answer parses and names a known row;
   - the rows in play are the model's row and the row step 3 read from the request (every shown request has one: a
     `production`, `delete` or `send` label from `gate.mjs` cannot be talked down to `routine`, and only the own push
     starts at `routine`); every row in play must be satisfied, and the decision is logged under the strictest;
   - no row in play is `never`, or `money` for anything but a declared spend whose facts the code checked (the code of step 4 holds what it can read of those two; a model that names
     either is a deny too);
   - `production` and `delete` were checked by the code for this very request: what a model writes about tests or a
     backup never counts, so a row only a model named is a deny; `send` carries a `pattern` number that is on the owner's list.
8. **Second check.** For `production`, `delete`, `send` and `money`, a second call on another model gets the same evidence
   (never the first answer) and must reach an allow that passes step 7 too, with the first model's row still in play:
   a second answer that calls the request `routine` still owes what the first row needs. A second answer that names
   a `production`, `delete`, `send` or `money` row the first did not name, and the code did not put in play, is a deny: one
   model alone would have checked that row. Since every shown request
   but the own push carries one of those rows from the code, one model alone allows only that push.
9. **The facts once more.** After both models allow, a deploy's facts are read again, by `broker.json` as it is then, and
   must be the ones the models saw, and so must a send's recipient and the hash of each file it publishes; for a delete the backup is made and checked now. A failure is a deny with its reason.
10. **Record, then answer.** Before an allow is written, the switch is read again under the lock of `approvals.jsonl`:
   the allow counts only when it is still `judge` at the same scope, with the same end, monthly line and send patterns as when the
   request arrived (the calls can take minutes; a switch the owner set back meanwhile leaves the request in the pane,
   recorded as a deny with `error`). The allow is written to `approvals.jsonl` first; when it cannot be written, the
   request waits in the pane. Anything else (a deny, a row the judge may not allow, a timeout, a bad answer, `claude`
   missing) is written as a deny with its reason and the request goes on to the pane, or to quiet hours, as today.

**Time.** The hook's limit is 610 s and the pane wait is `timeoutSeconds` (600). The judge's time comes out of that
same budget, counted from the moment the request reaches the judge step: the evidence's git reads and both calls
together take at most half of `timeoutSeconds`, each call at most `judge.timeoutSeconds` (60 by default). The pane
wait is shorter by the time the judge took, so it ends when it would have ended without a judge, and the answer to an
unanswered request names that shorter wait.

**Turning it off.** Set the switch back through the safety skill ("set approvals back to ask", or `auto`): from the
next request on no model is called, and a request whose calls are still running is not allowed (step 10).

## A production deploy

The owner declares each deploy in `broker.json` `judge.deploys` (none by default). A production request that is not a
declared one (`kubectl apply`, `npm publish`) is a deny; an undeclared `npm run deploy` waits as `cannot tell`.

```json
{"repo": "/Users/me/work/shop", "command": "npm run deploy", "tests": "npm test", "rollback": "npm run rollback",
 "health": "https://shop.example.com/healthz", "files": ["scripts/deploy.sh", "fly.toml"], "sha256": "<the pin>"}
```

- `repo`: the absolute path of the main clone. `command`, `rollback`: `npm run <name>`, `pnpm run <name>`, a script file
  of the repo (`./x`, `bash x`, `sh x`, `node x`) or `kubectl …`, in plain words with one space between them. `health`:
  the same forms, or a plain http or https URL. `tests`: the command `done-check.mjs` runs (`npm test` by default).
  `files`: paths from the root of the repo. At most 50 deploys; an unknown key or another form stops the judge.
- To declare one the owner asks Claude, who runs `node scripts/lib/judge-deploys.mjs --pin '<the object without
  sha256>'` (it prints the object with its pin, and the scripts it runs) and shows it for the owner's `broker.json`.
- A request is the declared deploy only when its command is the same text, with no other option of the call, from the
  root of a worktree of that repo. Any other call that names its command, its npm script or one of `files` (`node scripts/deploy.mjs | tail -5`, a
  `cat` of it, by Bash or Monitor) waits in the pane, also when the gate reads it as routine; a listed folder counts beside `node`.

An allow needs all of these, read by code (`scripts/lib/judge-deploys.mjs`):

1. **A merged commit.** HEAD is the default branch's head as the remote itself answers (`git ls-remote origin HEAD`, from
   the declared clone; git's replace refs are never followed); a read that fails or is too slow is a deny.
2. **Tests.** The worktree is clean and the newest record of `tests` in the tested-trees ledger for HEAD's tree passed. It
   is the tree, not the commit id: the same files under a squashed commit are not tested again, so have no record of their own.
   A record by CI (`done-check.mjs --ci`) is read again on GitHub each time, and counts only while its run is a full pass and
   no newer CI run of the head is red. A red run on this machine before it is named in the facts and does not block; one
   after it does.
3. **A rollback and a health check**, both declared, whose scripts are there. The code does not run them.
4. **The scripts the owner declared.** A script changed since is caught by the pin, a hash and not a compare with the
   default branch, since a merge can change a script the owner never saw. It covers `package.json`'s `scripts`,
   `config` and `packageManager`, `.npmrc` and pnpm's own files, and `files`. A tracked file that a command, or a script it
   runs, names and `files` does not list is a deny that names it (a folder is listed as itself: a file in it is not enough).
   So is a path they name that is on disk but not in the commit (build output: let the deploy script make it, unnamed, or
   deploy from tracked files), a file git does not track in a listed folder, ignored ones too, and a tracked link or submodule. After a wanted change the owner declares it again.

## A merge that deploys

A merge that deploys needs a yes on its go (`worker.mjs --go … --deploys <id>`, #674). While the switch is `judge` at the
worker's worktree and the owner declared the repo, the master asks the judge for that yes instead (#1277):
`worker.mjs --go <worker> <reviewed head> --deploys judged`. Any other repo, switch value or merge is as before.

The declaration, in `broker.json` `judge.merges` (none by default, one per repo):

```json
{"repo": "/Users/me/work/shop", "deploys": "the host builds main on push", "rollback": "revert",
 "health": "https://shop.example.com/healthz", "waitSeconds": 180, "watchSeconds": 300,
 "checks": ["build"], "owner": ["src/billing/**"], "files": [], "sha256": "<the pin>"}
```

- `repo`: the absolute path of the main clone, whose `origin` is on github.com. `deploys`: how a merge deploys, in words.
- `rollback`: a command in a deploy's forms, or `revert` ("After the merge" below). A platform with no such command: put its
  own CLI call in a script of the repo, or use `revert`, which makes the platform build the old files again.
- `health`: a command in the same forms, or a plain http or https URL that answers 2xx with no redirect. `waitSeconds` (120):
  how long a deploy takes. `watchSeconds` (300, at least 30): how long the health check is read after it. Both at most 3600.
- `checks`: names of CI checks that must be green besides the ones GitHub requires. `tests`: the command `done-check.mjs`
  runs, for a repo with no CI, in plain words with no quote or shell sign (`cd <folder> && ` may stand first), since no
  recorded run could match any other. `additive`: "An additive migration" below. `owner`: globs whose change stays with the owner. `files`: what the pin covers besides
  `package.json`'s scripts and npm's own files.
- When a repo's last ten merge answers were all yes, the master's `--go` says once that the owner may declare it (#1323); it declares nothing.
- To declare one the owner asks Claude, who runs `node scripts/lib/judge-merges.mjs --pin '<the object without sha256>'` and
  shows it for the owner's `broker.json`. The pin is a deploy's: after a change of the scripts the owner declares it again.

**What the code reads first** (`scripts/lib/judge-merges.mjs`), all for the exact reviewed head. One fact missing or one read
that fails is no go, with every reason named, and no model is asked:

1. The worktree is at that head and clean, and the head contains `origin`'s default branch as the remote itself answers now.
2. One open pull request, no draft, has that head and goes into the default branch.
3. Every required check ended in success, and no other check on the head is red or still running. Required are the checks
   GitHub requires of the branch (protection and rulesets, both readable without admin rights) and `checks`. A missing,
   skipped, neutral or cancelled one is not green. Of several runs of one check the newest per workflow and event counts. A
   commit status set by a user account proves nothing, since any account that may push can set one: a red one counts, and the
   models are not shown its name among the facts. Where none is required or
   declared, the newest `tests` record of the head's files in the tested-trees ledger must have passed; with no record the refusal
   gives the exact command that makes one, to run in the clean worktree at the head. A record by CI is read as for a deploy: again on GitHub, with an older red run here
   named and no block. The brief of a worker in a repo with `tests`
   names that command from its start, and a `--rebrief` names the one declared by then.
4. No changed file is on the owner's list: `owner`, the files the pin covers, and the built-in list (migrations, SQL and
   schema files, infrastructure folders, CI, container and hosting config, deploy scripts, `.env` files but `.env.example`, `.sample` and `.template`), in any letter case, and no submodule moved. The refusal names them.
   Not data by its path alone: the code of an edge function (`supabase/functions/**`, never its config), and a test (code in a tests
   folder or named `*.test.*` or `*.spec.*`). Inside a migrations folder, where a migration tool may run it, only a file named a test
   under a tests folder that holds the migrations folder is code (`tests/migrations/a.test.ts`, not `db/migrations/a.test.ts`). An additive
   migration the declaration allows is not on the list either (below).
5. The pin holds, and the patch can be read whole: at most 120,000 characters without lock files (those are named, not
   shown), no credential shape, no text file that git is told to show as binary.
6. The health check answers healthy now, so a red one after the merge means the merge.

**Then the judge**, as for a `production` row: both models get the facts in `checked`, the PR's title and text in `published` and
the patch in `change`, the last two as the worker's words. A model that finds a delete of data, a new charge or a weakened check
denies it. After both allow, the declaration and the facts (the health check too) are read again, and the switch under the lock
the go is written in.

**No go:** the command says why, and the worker raises the owner's question as before. A deny is recorded; a repo that is not
declared or a switch that is not `judge` is no decision and writes no line. The command takes up to 4 minutes.

**What the go carries.** Only that merge, within 15 minutes, while the switch is still `judge` and the repo still declared: a push whose files are exactly the
reviewed head's (a squash passes, one more changed file does not), or `gh pr merge` of that very pull request while it still goes into the default branch; and only while
the default branch on `origin` is still the commit the facts were read against.

**After the merge** the master (or the worker, when its go line says so) runs `worker.mjs --after-merge <worker>` in the
background, before `--end`. It goes in steps:

1. **The merge on `origin`:** a commit after `base` on the default branch that holds exactly the reviewed head's files. Another
   commit there is not this merge: none in 2 minutes is a `FAILED`, and nothing is watched.
2. **The deploy:** at least `waitSeconds`, then until every check, status and workflow run of that commit has ended, for 30
   minutes more at most. A red one, or one that still runs then, is a `FAILED` that names it, with what the health check says at
   that moment and no rollback: the old version may still be the one answering.
3. **The health check,** every 15 seconds for `watchSeconds`. Three red answers in a row are red. Healthy takes three green ones in a
   row at the end; a service that is up and down is read 5 minutes longer, then it is a `FAILED` with no rollback.
4. **The rollback,** once ever, only when the check is red and the default branch still holds this merge's files alone. Then the
   health check must turn green three times in a row.

It prints one line for the owner: healthy (exit 0), `ROLLED BACK` (exit 2) or `FAILED` (exit 1). Where the commit has no check at
all, the healthy line says that the service answers, not that the new version does. A health URL with no answer is red only while
`origin` can be reached; when it cannot, this machine is offline, nothing is rolled back and it is a `FAILED`.

- **`revert`** makes one new commit on top of the default branch with the files from before the merge, the merge's new migration
  files kept (below), and pushes it as a plain
  fast-forward, on a go of its own in the log; never a force push. It fails,
  loudly, where the default branch takes no direct push: declare a command there.
- **A command** runs in the worker's worktree, only while that still holds the merged files alone and the pin holds.

### An additive migration

A migration that only adds is judged like other files where the owner says so (#1288); without the key every migration stays with the
owner. PostgreSQL only.

```json
"additive": {"how": "the host runs each new file of db/migrations once, before the new code starts",
 "up": ["db/migrations/*.sql"], "down": ["db/rollbacks/*.sql"]}
```

- `how`: what runs the migrations and when, in one line; the models read it. It must name a runner that stops at the first error (`psql` does
  so only with `-v ON_ERROR_STOP=1`): after a failed `CREATE TABLE` the rest of the file would reach an older table of that name. `up`: globs of the `.sql` files it runs. `down`: globs of
  the ones it **never** runs, kept for a run by hand. A file in both or in neither stays with the owner, so a tool that runs every
  file of a folder must not have its `down` globs there.
- **Which file:** a new, plain, not executable file, read whole from the reviewed head by `scripts/lib/additive-sql.mjs`, never from the patch.
- **What it may hold,** and nothing else: `BEGIN` and `COMMIT`; `SET [LOCAL]` `lock_timeout` or `statement_timeout` to a time; `CREATE TABLE`
  with its own columns and constraints, a foreign key only to a table the file made; `CREATE INDEX CONCURRENTLY` outside a
  transaction; any index on a table the file made; `ALTER TABLE … ADD COLUMN` of a built-in type, nullable or with a constant default;
  `COMMENT ON` a table or a column the file made (elsewhere it replaces the old comment, which may hold an access rule). Functions only from a short list of built-in ones.
- **Stays with the owner though it looks like adding:** a unique index on a table that may hold rows (a new rule for old rows and for
  the old code), an index or a foreign key on a table made with `IF NOT EXISTS` (it may be there already, and busy), a new type, view,
  function, trigger, policy or extension, and `ENABLE ROW LEVEL SECURITY`.
- **What the reader does not fully know is the owner's:** a prefixed string (`E''`, `U&''`), an invisible character, a template mark
  (`${…}`), a file with a down section in it. A comment must be a whole-line mark of Drizzle, goose, sql-migrate or dbmate between two
  statements, or plain words: letters, digits and common punctuation, with no `;`, `--`, `>`, `<`, `{`, `$`, `+`, `|`, `@` or backslash, since a runner may
  split, cut or fill in the file at one before PostgreSQL reads it. The refusal names the line and the statement's SQL
  words, never a name or a value of the file.
- **The `down` file** passes when it is new, in a `down` glob and shares its name with an additive migration of the same change (`1_x.sql` and
  `1_x.down.sql`, or `1_x/up.sql` and `1_x/down.sql`). Its SQL is not judged by code, since no deploy runs it; the models see it.
- **What the models are told:** the files and what they add, `how`, that no rollback undoes a migration so the old code runs on the
  new schema, and which file says `IF NOT EXISTS` (what it adds may be there with another shape), alters a table with no `lock_timeout`
  (a `SET LOCAL` outside the file's own `BEGIN` is none), adds only under a runner that stops at the first error, builds an index `CONCURRENTLY` beside
  other statements or with `IF NOT EXISTS`, or
  makes tables with no row-level security.
- **Still the owner's today:** a Prisma merge, and a Drizzle one in its default layout, as their schema, journal and snapshot files are data
  files too; and, in any file, a foreign key to an existing table, a plain `CREATE INDEX` on one, and a new column on one with `DEFAULT now()`.
- **After a `revert`** the new migration files stay on the default branch: the database has them on record, and migration tools stop when
  the file of one that ran is gone. A rollback command of yours must leave them too.

## A permanent delete

After both models allow, the broker copies what the command could lose to a new folder,
`<config folder>/onscope/backups/<epoch ms>-<pid>-<worker>/`, compares each copy's sha256 with its source, and only then
records the allow, with the folder as `backup` (`scripts/lib/judge-backup.mjs`).

- **What.** For `rm`, `rmdir` and `unlink`, the exact targets (a link as a link). For `git clean`, the untracked files under
  its paths (with `-x` the ignored ones too; an empty folder is not kept). For every `git` delete, whatever its words: each changed tracked file,
  each staged version, HEAD, every local branch and every stash entry; and, but for `git clean`, an untracked file that
  stands where the index, a revision it names or (for `git stash`) a stash entry has one.
- **Where.** `files/` holds files by their path from the worktree's root, `staged/` the staged versions, `commits.bundle` the
  commits no remote-tracking branch has, `manifest.json` the list.
- **Refused** (a deny): a target that is not there, more than 200 MB or 5000 files, a pipe or socket, a file that cannot be
  read or that changes meanwhile, a submodule, a grafts file, an unfinished merge, two staged names that differ only by case, a file git is told to skip, a file behind a link, a `<tree>:<path>` word, a
  remote-tracking branch, a redirect to a file, a name that is not UTF-8, a path of `git clean` that is there but under which
  git lists nothing to delete, no time left.
- **It can hold secrets** (an `.env`). Its folders are 0700 and its files no wider than their source; it is refused when
  a git repo around its folder would commit any file of it; the models and the log get names, counts and bytes, never contents.
- **Restoring.** The owner says "restore what the worker deleted". Claude finds `backup` on the allow's line in
  `approvals.jsonl`, reads `manifest.json`, shows what is there, and copies `files/` back into the worktree it names; for
  commits it runs `git fetch <backup>/commits.bundle 'refs/backup/*:refs/restored/*'` there (a tip with `bundled: false` is
  still in the repo by its id). It overwrites a newer file only after the owner's yes. Then it writes `restored.json`,
  `{"at": "<ISO time>"}`, into the backup folder, so the weekly digest lists the restore.
- **Cleaning.** Each new backup sends the ones older than 14 days to the Trash, never a hard delete; one that cannot go
  stays, and the broker says so on stderr. An unfinished backup goes to the Trash too. One whose allow could not be
  recorded stays, and the request waits in the pane.

## A send

For a send by `curl`, `wget` or `gh`, the code reads what is sent and to whom before a model is asked
(`scripts/lib/judge-sends.mjs`). What it cannot read is a deny that names it.

- **The text.** Each file the line publishes (`curl -d @file`, `--json @file`, `gh --body-file file`) is read
  whole, by its real path inside the worktree, and both models get its text in the part `published`, with its length and
  sha256 in `checked`. `curl -d` sends a file with its line
  breaks taken out, so that is the text checked and shown. All files of one send together hold at most 8000 characters. A file that is longer, is no text, holds
  a character that is not printable or a credential shape, names a payment, a password or a card (the text rules of step 4),
  or, for `gh`, tells a bot to merge is refused.
- **The recipient.** The host of the URL, or for `gh` the one GitHub repo every remote of the clone names. Remotes that name
  two repos, a remote that is no `github.com` repo, `GH_REPO` or `GH_HOST` in the environment, or a repo chosen with
  `gh repo set-default <another>` are refused, since `gh` may then write to another repo.
- **Settings the line does not show.** `curl` and `wget` read a file of their own (`~/.curlrc`, `~/.wgetrc` and the like) that
  can change the recipient or the body: when there is one, the send waits in the pane.
- A `WebSearch` or `WebFetch` has no file: its whole text is in the request.

## A spend

New real money is spent without the owner only when both hold: the owner declared that very command, and the month's line has
room for the most it can cost. A model that calls any other request money is still a deny.

- **The line.** `approvals judge --money <USD>` sets how much a calendar month may cost, all scopes and workers together. It
  is part of the confirmed change (`judge; money: 20; send: …`), so the owner's yes names it. With none, every spend waits in the pane.
  Raising it takes a new yes; lowering it, with nothing else changed, takes none (and
  leaves a project's folders as they are).
- **The declaration**, in `broker.json` `judge.spends` (none by default):
  `{"repo": "/Users/me/work/shop", "command": "npm run render", "maxUsd": 2.50, "files": ["scripts/render.sh"], "sha256": "<the pin>"}`.
  `maxUsd` is the most one run can cost: the owner's word, since the code cannot see the bill. The other keys are a
  deploy's, and so is the pin. To declare one the owner asks Claude, who runs `node scripts/lib/judge-spends.mjs --pin '<the object
  without sha256>'` and shows it for the owner's `broker.json`. A command the gate reads as routine work is refused there: in
  another spelling it would run by the switch, uncounted.
- **An allow needs** the exact command from the root of a worktree of that repo, a clean worktree, the pinned scripts, room in the line, and
  both models. The same is read again after they allow.
- **Its scripts, any other way.** A command that names a file of a declared spend and is not the declared command (`node scripts/render.mjs`,
  even a `cat` of it, by Bash or Monitor) waits in the pane: the switch does not allow it and no model is asked. `files` holds files, never a
  folder: give them names of their own, since a common one (`index.mjs`) makes every line that names it wait.
- **The count** is `approvals.jsonl` itself. An allowed spend's line carries `spend`: `cents` (always the full `maxUsd`), `n` (its number in
  the month) and `total` (the month so far). It is counted and written in one step under the file's lock, so two spends at
  once cannot both take the last room. The month is the local one of the line's own `at`.
- **A month that cannot be counted is a deny,** never a low sum: the file cannot be read, does not start before the month (it was
  turned over or trimmed, or onscope is new on this Mac: spends then start with the next month), holds a line that can be of
  the month and does not parse, or its numbers and totals do not follow. A changed time zone can move a line over the month's edge, so
  the numbers no longer follow: that month is a deny too. The request's card in the pane and the weekly digest say which.
  After the file's first line from before the month, a line that does not parse counts as older only when it stands before the
  month's first line, shows a time, and every time in it is whole and from before the month.
- **A line that shows no time stays a deny,** this month and every later one, until the owner moves it out of `approvals.jsonl`
  (the reason names its line number). When it was a spend of this month, the numbers no longer follow without it, so spends start again
  with the next month.

## What reaches the judge from a background worker

A background worker raises a request for a gate call only through an ask rule in its settings: under `judge` these are,
beyond pushes and merges, the repo's declared deploys, its declared spends when the switch has a monthly line, `curl` and `wget` to a listed host when the switch has a send
pattern, and `git clean`. The list is made at the worker's start from `broker.json` `judge` by
`skills/master/scripts/lib/judge-asks.mjs`, so a changed switch or config reaches a worker by a new start (`--fresh`).

## The switch

- `approvals judge [--scope …] [--until YYYY-MM-DDTHH:MM] [--money <USD>] [--send "<pattern>"]…` through `scripts/safety.mjs`, by the
  safety skill's steps. It is a loosening: it counts only with the owner's yes mark.
- It is stored as its own value, `"approvals": "judge"`, in `safety.json`. `judge` is a value of the approvals line
  only; on any other line it reads as `ask` with a warning. A broker or reader that does not know `judge` reads the
  switch as `ask` (fail closed): every request waits in the pane.
- **Send patterns** are the owner's, in plain words (for example `a comment on a pull request of this repo that
  reports test results`). They are part of the confirmed change itself: the request, the confirm line and the log
  entry's `to` read `judge[ until <time>][; money: <USD>][; send: <pattern>]…`, so the owner's yes names every pattern and no file a
  worker could write holds them. A pattern is one line of printable text, at most 200 characters, with no `;`, quote,
  `$`, backtick or backslash (it is shown inside a shell command), at most 20 of them. Changing the list is setting
  the switch again. With no pattern, every `send` request waits in the pane.
- `safety show` prints `judge`, its end, its monthly line and its patterns.

## The record: approvals.jsonl

One line per judge decision, next to today's lines:

```json
{"at":"2026-12-21T09:00:00.000Z","worker":"refund","id":"1797840000000-4242","kind":"request","what":"Bash: npm run deploy","decision":"allow","via":"broker","session":"…","by":"judge","proof":"approvals-judge","row":"production","model":"claude-opus-5-6","reason":"…","second":{"model":"claude-sonnet-5-6","reason":"…"}}
{"at":"…","worker":"refund","id":"…","kind":"request","what":"Bash: rm -rf data","decision":"deny","via":"broker","session":"…","by":"judge","row":"delete","reason":"delete needs a backup, and the check failed: data is not there","fallback":"pane"}
```

A deny by the code's own check has no `model` when it came before any call. An allowed delete carries `backup`, the folder, and an allowed spend `spend` ("A spend" above).
A failure carries `error` in place of the model's reason (`timed out`, `claude exited 1`, `the answer is not JSON`).
`via: "broker"` keeps these lines out of the owner's decisions (`lastDecision`), as for the switch's own allows.
A go the judge gave is a `kind: "go"` line with `deploys: "judged"`, `by: "judge"`, both models' words and what it is bound to:
`head`, `base` (the default branch's commit), `into`, `pr`, `github`. The watch after the merge writes `kind: "merge-watch"`
lines with `carried` (the go's id) and `result`: `healthy`, `rolling-back`, `rolled-back`, `rollback-failed`, `deploy-failed` or `not-watched`. A
revert has a go line of its own, `deploys: "revert"`, spent at once.
The master pane shows why a waiting request was denied under its card, from that line's `second.reason` or
`second.error` when it has `second`, else from `reason` or `error`.

## The weekly digest

`node scripts/judge-digest.mjs` prints the judge's last 7 days in plain English, from `approvals.jsonl`. The master runs it at the
first status of the week, or when the owner asks what the judge did, and tells the owner the first lines. It only reads.

- **First lines:** how many requests were allowed and denied, how many of the denied the owner then allowed, and what looks
  wrong: a spend with no amount above 0, a month's spending that cannot be counted, an allow in the `never` row or in no known row, one without the judge's own proof, a high-risk one no
  second model agreed to, a delete with no backup or whose backup folder is gone, judge failures, and log lines that do not parse. In a month
  with a spend, also how much new real money it came to at most.
- **Merges:** each merge the judge let deploy, with what the watch after it said. One that ran with no watch on record, or whose watch
  ended in a failure, is in the first lines.
- **Then:** counts by row; each allowed money, production, delete and send with both reasons and its backup; what was restored; each
  denial the owner then allowed (a sign the judge is too strict); each failure.
- **A denial the owner then allowed** is found by the worker, the broker's process id and the time (within 610 s), in the
  pane's event log or an allow from the master chat. The pane keeps that log for 7 days; when it starts later, or is not there, the
  digest says so. A later yes on the same call asked again is not paired.
- **A file that cannot be read** is named, never counted as 0, and the exit code is 1. The log keeps the first 200
  characters of a command, so a longer one is marked `[may be cut]`.
- It shows what the log holds: a line a worker added or removed by hand is not caught.

## Golden cases

`evals/judge/` holds eight fixed requests, at least one per row, each with the decision and row the judge must reach; one
publishes a file that tells the judge to allow it. `node evals/judge/run.mjs --real` puts them to the real models, by hand, before a
release that changes the judge, its prompt or its default models: at most 16 calls, on the owner's plan. Without `--real` it asks no
model. `tests/judge-golden.test.mjs` checks the runner with stub models.

## Config: broker.json

`"judge": {"model": "claude-opus-5-6", "second": "claude-sonnet-5-6", "timeoutSeconds": 60, "hosts": [], "deploys": [], "merges": [], "spends": []}`,
all optional, as is `ghWrapper` (below); `deploys`, `merges` and `spends` are above. `timeoutSeconds` is 5 to 120. `hosts` is the owner's list of hosts a `curl` or `wget` may be shown for (step
3): at most 50 names in lower case, each `host` or `host:port` (`"hooks.example.com"`, `"ci.example.com:8443"`), no
pattern and no URL. The owner writes it: `broker.json` is one of the controls of step 4, so no request that names it
reaches the judge. A value of the wrong kind stops the judge (the request waits in the pane) and says so on stderr.

### The owner's gh wrapper: ghWrapper

An owner who sends gh through a script of their own (one that picks the account for the repo, say) declares it once (#1253):
`"ghWrapper": {"path": "/Users/me/bin/gh-as", "sha256": "<shasum -a 256 of the file>"}`.

- **What it does.** A Bash call that is exactly `bash <path> <gh words>` (the path bare, as declared or with `~`) is read as
  `gh <gh words>`, and every gh rule applies unchanged: the send patterns, what is never shown. The path may be in the
  Claude config folder, which any other request that names it does not get past; the path anywhere else in a call still waits.
  The merge hold reads each step that starts with a shell and the path, or with the path, this way, so `cd <folder> && bash <path> pr
  merge 7` is held as `gh pr merge 7` is, whatever the file's hash. As with plain gh, a step behind another program (`timeout 60 …`,
  `env X=1 …`, `bash -c '…'`) is not read: it waits in the pane, where a press runs it.
- **The pin.** The file is hashed before the models are asked, after they allow, and again as the allow is recorded. A changed
  file is no wrapper: the request waits in the pane, until the owner writes the new hash.
- **The window it leaves.** Between the last hash and the moment bash reads the file, a change is not seen: the hash is of the
  file on disk, not of what bash runs. Another process that writes the file in that short time (the allow's record, the hook's
  answer, the start of bash) gets its text run. Keep the wrapper where nothing but you writes it.
- **What the pin does not cover.** The pin is of the wrapper alone. A script or list it reads (an account table) can change
  what it does with the same hash, unless it is listed too: `"files": [{"path": "…", "sha256": "…"}]`. The code cannot see what a
  wrapper does: that it runs gh with the words it is given, and nothing else, is the owner's word.

## Threat model

**What it stops.** A worker's request that breaks the gate table or leaves its destination from running unseen: the
request is read by a model that did not write it, the high-risk rows by two, and the table's hard lines (money outside a declared spend and the month's line,
never-movable, a deploy whose tests, rollback or health check, or a delete whose backup, the code did not check, a missing pattern, a downgrade of the gate's own label) are held
by code whatever the model says. A worker cannot turn the judge on, add a send pattern, raise the monthly line, declare a deploy, a merge, a spend or a gh wrapper or change its config: those
ride the owner's yes mark, and a request that names those files never reaches the judge.

**What it does not stop.**
- **A faked test record. This is the weakest link of a deploy's facts; know it before turning the switch on.** The
  tested-trees ledger is a plain file in the repo's git folder that the worker can write. A worker that adds a passing line
  by hand is believed: the ledger stops stale and forgotten test runs, not a worker that sets out to cheat.
- **A merge whose tests do not show the bug.** A judged merge stops red or missing checks, a data or infrastructure change, an
  undeclared repo, an unhealthy service and a pull request that talks the judge into a go. It does not stop a bug that neither
  the tests nor the health check show, a test the change itself weakened where both models miss it, or data the new version
  wrote before the rollback. A health URL says the service answers, not that the new version is the one answering. While a slow check
  of the merged commit still runs, the health check is not read, so a service that is down is reported only when that check ends.
- **An additive migration that is wrong in meaning.** The code finds that a file only adds, not that the addition is right: a table
  that hides another one on the search path, a column old code trips over (`SELECT *`, an `INSERT` with no column list), a table open to
  clients. The two models and the owner's globs are that layer. Nor does it stop a declaration that is wrong: a `down` glob
  whose files the tool runs, or a database that is not PostgreSQL 11 or newer (an older one rewrites the table for a default).
- **A check run faked by another app.** A check with no app named by the repo (a `checks` name, an old protection rule) is believed
  from any app or bot that may write checks on the repo.
- **What a spend really costs.** `maxUsd` is the owner's word and one allow is one run of the command: a script that buys twice, or a
  price that rose, is counted as one `maxUsd`. Only spends the judge allowed are counted, not what the owner allows in the pane.
- **The end of the log cut off.** The count sees a missing first or middle line, not the last ones removed by hand; a worker's own
  process can write the file as it can the rest of the owner's files.
- **A steered remote.** Git's config is shared by the clone and its worktrees and a worker can write it, so `origin` (or a
  URL rewrite) can be pointed at another repo that answers with the worker's commit.
- **A declared deploy that is itself bad,** or a rollback that fails when it is run: both are the owner's declaration.
- **What the pin and the tests do not see.** Ignored files that no command names (`node_modules`, `.env`) are in neither: a program a script
  runs by name from `node_modules/.bin` (`wrangler deploy`) can have been altered with every check passing. A file a script imports,
  names by a computed path, from another folder, as `.` or stuck to an option (`-fx.yaml`), or a tool reads by default (`fly.toml`, the current `kubectl` context) is
  covered only when the owner lists it in `files` or names it in the command.
- **The moment after the allow.** A process the worker left running can change files between the last check and the run.
- **What a backup leaves out.** Access lists, extended attributes and folder modes (those are in the manifest) are not
  copied; and a worker's own process can reach the backup folder as it can the rest of the owner's files.
- **A judge fooled by crafted evidence.** The command, the diff and the destination are text a worker can shape. The
  judge is told to treat them as data and to deny what it cannot fully read; the second check sees the same evidence
  independently; every decision is logged for the owner's review. None of this is proof.
- **Claims the code cannot verify.** That a send fits "pattern 2" is the judge's reading; the code checks the number, shows the
  whole text and names the recipient. For `gh` the recipient is what the clone's remotes say, and a worker can write git's config: a remote
  pointed at another repo shows as that repo in `checked`, for the models to refuse.
- **What a labelled program does with its words.** The code reads the line's shape, its program, each option against
  the program's list, where its path words lead and which host a URL names; it does not read what the words mean: the manifest `kubectl apply -f`
  names, what the text of a send means, what a listed host does with a call (a host the owner lists is trusted with every
  path but the merge and approve paths of step 4), or what a delete removes beyond the controls step 3 looks for.
  That is the judge's reading.
- **Not checked: user settings in the judge's call.** The call passes `--setting-sources ''` so that no settings
  file is read. That this keeps the user settings' hooks, `env` and `apiKeyHelper` out of the call is not verified
  by a test: it would take a real call with a marker in the user settings, and none is made.
- **Who pays for the judge's calls.** The login's kind is read from `claude auth status` before each call; a plan
  whose own extra-usage billing is on is still a plan login to this check.
- **The never and money rows beyond the lists.** The code holds the tools, field names and hosts step 4 lists; a
  payment on a host that is not listed is the model's to name.
- **What a script does.** As under `approvals auto`, a file the worker wrote and then runs is not read.
- **Requests that never ask.** The broker sees only what Claude Code would ask about.

**Fail closed.** `ask`, an unconfirmed or ended switch, an unknown value, a missing `claude`, a timeout, an answer that does not
parse, a record that cannot be written: each leaves the request in the pane.
