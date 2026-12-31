# One merge and deploy rule per project

> Status (2026-12-26): the first slice ships with this page (#1364). "Later" below is not built.

## The problem

For every finished PR the master finds out again whether a merge deploys, by what rule the repo merges and what a
finished PR does. The answers go into `worker.mjs --go … --deploys … --send "…"` and are lost. A `--deploys no` said from
memory looks the same as one said after reading the workflows.

## The record

One row per repo in `project-rules.json` in the onscope data folder (`docs/formats.md`), written only by the master:

| Field | Says |
|---|---|
| `merge`, `by` | the merge rule in words, as `--send` takes it; `worker` or `teammate` merges |
| `deploys` | whether a merge into the default branch deploys: `yes`, `no` or `unknown` |
| `read`, `triggers` | what was read to say so, and each trigger file with its git blob id |
| `files` | globs of more files to watch (a script a workflow calls) |
| `deployPaths` | optional, with `deploys: yes`: the globs whose change deploys, where the triggers are filtered by path (#1443) |
| `done` | what a finished PR does by default: `merge`, `ask`, `hold` or `judged` |

It is its own file: `broker.json` is the owner's to edit, and its `repos` is a plain list of paths.

**It is no new approval path.** `done` only names one that exists, and that path makes all its own checks:

| `deploys` | `done` it may have | `--go` with no `--deploys` acts as |
|---|---|---|
| `no` | `merge` | `--deploys no --send "<merge>"` |
| `yes` | `ask` | `--deploys ship`: only on the owner's yes to `--ship-ask` |
| `yes` | `judged` | `--deploys judged`: only in a repo the owner declared in `judge.merges` |
| any | `hold` | refused, naming `--hold` |

A repo where a teammate merges is always `hold`, and its go names `--teammate`.

## When a record counts

The trigger files are the built-in deploy and hosting list `judge.merges` uses (`ownerFiles()`), plus `files`, whose
globs must each match a file when the record is set. A link or a submodule named as a deploy folder (`infra`, `deploy`)
counts as that folder. A go reads them again on the freshly fetched default branch **and** on the PR's head. A file
added, changed or removed on either side makes the record stale. So does a read that fails, or a PR into another branch.
When both sides equal the record, the merged tree has the same triggers.

With no record, or a stale one, `--go` behaves as before the record existed, and says what to record.

## What loosens, and who may say it

- Only the master session writes a record (the check `--go` has). A worker's session is refused.
- `deploys: no` needs `read` to name every trigger file found. A link or a submodule among them cannot be read here, so it is
  never `no`. Neither is `unknown`.
- `done: merge` needs nothing more than that `deploys: no`: it is the go the master gives on its own read today, with the
  read kept. A repo whose finished PRs wait for the owner has `done: hold`. A PR the owner holds, or a ship question they
  have not answered, wins over the record, as over a typed `--deploys no`.
- `done: judged` needs the owner's declaration in `broker.json`, as today.
- `deployPaths` lets a PR with no file in them go as `deploys: no`. Each glob must match a file when the rule is set, and a changed
  trigger file ends the rule as always. A list that leaves out a folder that deploys is not caught.
- An explicit `--deploys no` against a fresh record that says `yes` is refused.
- Money, a permanent delete, a migration and sending to other people ask as before: no field speaks of them.

## Threat model

Stops a go given on a stale or guessed no-deploy read. Does not stop:

- an owner who records a wrong rule on purpose;
- a host connected from its own dashboard, which leaves no file in the repo: the read has to say where that was looked up;
- a change in something a workflow calls elsewhere (a reusable workflow on a branch of another repo);
- a deploy that starts in a file the built-in list does not know: a deploy script in `package.json`, `bin/ship.sh`, a new
  host's config. One that is there when the record is set can be named in `files`; one added later is not seen;
- a process that writes the data folder itself, as with `approvals.jsonl`.

## Commands

- `worker.mjs --rule <repo folder>`: the record and whether it is fresh. Any session may run it.
- `worker.mjs --rule-set <repo folder>`: the trigger files found, and the form to fill in. Changes nothing.
- `worker.mjs --rule-set <repo folder> '<JSON>'`: checks and writes the record, then shows it.

## Later

- Ask GitHub for the repo's deployments, to find a host that leaves no file.
- Show the rule in the master pane, and in a worker's brief at its start.
- Let the safety guard refuse an Edit or Write of `project-rules.json`, as it does for the switch files.
