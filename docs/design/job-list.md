# One job list for all projects

> Status (2026-12-26): ships with this page. "Later" below is not built.

## The problem

The owner gives several orders a day, for several projects. What becomes of an order is spread over four files:

| File | Holds | Written by |
|---|---|---|
| `workers.json` | what runs | a start, `--end` |
| `start-queue.json` | starts that wait for memory or CPU | the start gate |
| `ready.json` | finished PRs held for the owner's word | `--hold`, `--ship-ask` |
| `teammate.json` | finished PRs that wait on a colleague's merge | `--teammate` |

An order that has no worker yet is in none of them. It lives in the chat, and a compaction or a restart can lose it. And
nothing shows the four together, so "what is open, and what does each wait for" is answered from memory.

## The shape

`jobs.json` in the onscope data folder holds one row per order, and only what no other file knows:

| Field | Says |
|---|---|
| `id` | `j1`, `j2`, …: short enough to say in chat; never used twice |
| `repoPath` | the project's folder: a repo's main clone, or any folder |
| `text` | the owner's words, in one line |
| `priority` | `high`, `normal` or `low`; a start with `--job` takes it as its own |
| `after` | ids of jobs that must be done first |
| `why` | why it is not started, when the master wrote one |
| `at`, `by` | when it was added, and the session that took it |
| `worker`, `linked` | the name of the worker that has it, and since when |
| `starter` | the start command that took it: its pid holds the job until the worker is registered or queued, 15 minutes at most |
| `merged`, `mergeSeen` | numbers of its PRs found merged while its worker ran, and when the last was found |
| `closed` | `{at, as, how}`: `done` or `dropped`, and by what |

**The state is never stored.** It is worked out at each read, so the list cannot disagree with the files that hold it:

| State | Read from |
|---|---|
| done, dropped | the row's `closed` |
| waits for the owner | the worker's entry is in `workers.json` and it has open questions, as `--pending` reads them |
| in review | its entry was marked `reported` after the job was given to it |
| not running | its session or run is not alive, read as `--who` reads it; the next step says how to go on |
| runs | its session is alive; the next step is its thread's Next. A listing that could not be read is said |
| waits for memory | the worker's name and project are in `start-queue.json` (its reason is shown) |
| starts now | the start command that took it still runs |
| ready | the worker has ended and its PR is in `ready.json` or `teammate.json` |
| waits for another job | no worker, and a job in `after` is open |
| not started | anything else, with `why`, or with the worker that is gone |

The order of the rows is the order of the checks. The last line is the point of the design: a worker that vanished (a
start that failed, an entry lost, an `--end` with no report) leaves nothing to find under its name, so its job reads as
not started. No code has to notice that it vanished.

A file that cannot be read stops the list with its name. It never reads as "no worker".

## What closes a job

A job closes by itself only on a merge that onscope saw. In doubt it stays open and says why. Only
these write `closed`:

- `--land <worker>`, once the merge is proven to hold the reviewed change, for the jobs the worker had when the go was given;
- `--ready` and `--teammates`, for a PR they find merged on GitHub into the base it was listed for, for the jobs its worker
  had when it was listed. While a worker of that name runs, the merge is kept on the job (`merged`, `mergeSeen`) and shown
  instead. `--after-merge` keeps it the same way once the service stayed healthy, for the jobs the worker had at the go;
- `--end <worker>`, for a job with such a merge kept on it since this worker started and got the job, when its done report
  was taken (`--reported`), no PR of it is held or waits on a colleague, and its worktree holds nothing the default branch
  lacks;
- `--job-done <id> '<how>'` and `--job-drop <id> '<why>'`, by hand.

Any other `--end` leaves the job open with one line: no merge of its own was seen, close it with `--job-done` once the owner
has the result. That holds for research, which has no merge, and for a PR merged with no go, hold or teammate row. Whether
a worker did work is not guessed from its commits or git's reflogs: a commit that was reset or reverted, or made by an
earlier worker of the same name, looks the same there. "Every ended worker closes its job" would be simpler, but
a stuck or abandoned worker is ended the same way, and that is how unfinished work would get lost.

## The link

A worker is linked by its name, as `ready.json` and `teammate.json` do. The name is the identity of a task here: its branch,
worktree and thread carry it, and `--fresh` and a start after `--ship` come back under it, so the link holds through
them. A start checks and writes the link in one step under the list's lock, before it makes anything, so two sessions never
start one job. It is taken back when the start fails, and a start killed outright leaves a pid that no longer runs.

- A start with `--job` under a name takes over that name: another open job of that project still linked to it loses the link and reads as
  not started, never as done with someone else's work. While any PR of that name is held or waits on a teammate, the start
  is refused, since the PR's merge would read as this job's.
- A start with no `--job` under a name an open job is linked to says which job it takes up.
- The job and the worker are in the same project, or the link is refused.
- `--job <id> --worker <name>` links an order handed to a worker that runs already. One worker may have several jobs.

Workers and queued starts that no job names are listed under the jobs, so the list shows all that runs, also from before
it existed.

## Commands

- `worker.mjs --job-add '<the owner's words>' --repo <folder> [--priority …] [--after <id,id>] [--why '<why not now>']`, in
  single quotes, so the shell runs nothing in the words
- `worker.mjs --jobs`: every open job by project, and those closed in the last day.
- `--job <id>` on a start or `--adopt`; `--job <id> --worker <name>` alone.
- `worker.mjs --job-done <id> '<what shows it>'`, `worker.mjs --job-drop <id> '<why>'`.

Any session may run them but a worker's: a worker's orders come from the master, and it must not close its own.

## At a session's start

The master gets a few lines with the counts and the jobs that are not started, only when a job is open. The hook reads the
small files above and nothing else: no `claude agents`, no GitHub, no thread. So a job there is "with a worker", never "runs". A session recorded by `--session-master`
(any-session.md) gets the same lines.

## What it does not do

- It starts nothing by itself. A job that waits for another one is shown as free to start; the master starts it.
- It does not refuse a start whose `after` is open: it says so, and the master decides.
- It trusts the master to add the order. A start with no job is seen in the list, an order never typed in is not.
- A process that writes the data folder itself can write any row, as with the other files there.

## Later

- A row in the master pane.
- Jobs of the owner's other computers.
