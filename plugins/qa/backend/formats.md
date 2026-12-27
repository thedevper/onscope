# qa-backend file formats (version 1)

qa-backend reads and writes the same two hand-off files as qa-web, byte for byte the same format
(`scripts/lib/formats.mjs` is a copy of qa-web's): the **requirements file** (who asks for the work writes it; the
developer builds from it; QA tests against it) and the **bug report** (QA writes it; the developer fixes from it).
So po-pm, dev-backend, dev-web and qa-web read what qa-backend writes, and the other way round. This page says what
the two files hold and what qa-backend adds: its front matter keys and its API tests. `scripts/qa.mjs requirements`
and `scripts/qa.mjs bugs` check a file against this page.

Both are Markdown with a small front matter block between `---` lines. Front matter is a flat list of
`key: value` lines; a list is `[a, b, c]`; `#` starts a comment. Nothing else of YAML is read.

## Requirements file: `qa/requirements.md`

**One file per feature** (optional): `qa/requirements/<feature>.md` files are read together with `qa/requirements.md` as one set, so two feature branches add criteria without a conflict. Each starts with the front matter `qa-web: 1` and nothing else there (the run settings stay in `qa/requirements.md`), holds its own `## R<n>` stories, and takes ids no other file of the set uses (an id in two files, struck or not, is an error naming both). One `## Roles` table in the whole set. A `.md` file in a subfolder, or ending `.MD` in another case, is not read and is reported by name; dot files are left alone. Two branches that take the same id still merge cleanly: what reads the whole set (`requirements`, a check of every file, a later branch that changes the set) names both files, while a check of changed files only, on the merged default branch, passes.

```markdown
---
qa-web: 1                          # format version, required (the shared format's name)
app: A tiny orders API
api: http://127.0.0.1:4010         # where the API answers when QA runs
api-start: PORT=4010 npm run api   # how to start it when it does not answer yet
contract: openapi.yaml             # the API contract, when there is one
production: [api.example.com]      # hosts the suite never writes to
---

# Requirements

## R2 Orders
> "Customers never see each other's orders." (the owner, 2026-11-19)

- AC2.1 A signed-in user creates an order of an item and a quantity from 1 to 10, and gets its id.
- AC2.2 A user cannot read another user's order: the answer is 404, as for an order that does not exist.

## Roles
| Action | admin | user |
|---|---|---|
| P1 refund an order | yes | no |

## QA notes
Test accounts: ann and bob (plain users), root (admin). Passwords in qa/api/local.env.
```

- **A requirement** is a `## R<n> <title>` heading, with the asker's own words quoted (`>`) when there are any.
- **An acceptance criterion** is a list line `- AC<n>.<m> <one checkable sentence>`. Ids are stable: never
  renumber; a dropped one is struck (`- ~~AC1.4 …~~`). A criterion names what a client sends and gets back (a
  status, a field, a time), with numbers where there are any. `qa.mjs requirements` lists vague ones under `vague`.
- **`## Roles`** (optional): who may do what. Each cell is checked on its own, allowed and refused alike; its id is
  the action and the role, `P1/user`. Refused means the server answers no (401, 403 or 404) when asked directly.
  An action a role may do only on its own records is two actions ("P3 cancel own order", "P4 cancel another
  user's order"): that is where BOLA bugs live.
- **`## QA notes`** (optional): what a tester needs and cannot learn from the API: test accounts (one per role),
  seed data, how to sign in. Test accounts only; real secrets go in the file `api-variables:` names.
- **Known not-bugs** (`qa/not-bugs.md`, optional): one list line per finding judged right, with the date and who
  said so, so no later run raises it again.
- **Proposed criteria** (`.qa-backend/proposed.md`): one line per proposal, `- AC2.3 (new) …` or `(reworded)`, then
  why. Nothing is added to the requirements file until its owner agrees.

### How API QA runs (qa-backend's front matter keys)

| Key | Example | What it does |
|---|---|---|
| `api` | `http://127.0.0.1:4010` | The base address. Every test reaches it as `{{base_url}}`; `--url` overrides it (a preview deploy). |
| `api-start` | `PORT=4010 npm run api` | One shell command that starts the API when `api` does not answer. qa.mjs waits up to 60 seconds for an answer and stops the command when the run ends. |
| `contract` | `openapi.yaml` | The OpenAPI file: the explorer reads it to learn the endpoints, and the contract layers below run on it. |
| `api-variables` | `qa/api/local.env` | A Hurl variables file (`name=value` lines) for passwords and keys; keep it out of git. |
| `production` | `[api.example.com]` | Hosts that hold real data. `qa.mjs run` and `bug-test` refuse them, since the suite creates records; there only read-only requests (GET, HEAD) are made, by hand. |

Paths are from the repo root and stay inside it. `api-start` is a command from this file run with a shell: run
qa-backend only on a branch whose requirements file you trust, never on an untrusted outside pull request.

## API tests: Hurl files under `qa/api/`

A test is a [Hurl](https://hurl.dev) file: plain-text requests, each with the asserts its answer must meet.

```hurl
# qa: AC2.1 a user creates an order
POST {{base_url}}/login
{"user": "ann", "password": "{{ann_password}}"}
HTTP 200
[Captures]
token: jsonpath "$.token"

POST {{base_url}}/orders
Authorization: Bearer {{token}}
{"item": "tea", "qty": 2}
HTTP 201
[Asserts]
jsonpath "$.id" isInteger
jsonpath "$.qty" == 2
```

- **Kept checks** live in `qa/api/`, one file per criterion or role cell, named after it:
  `qa/api/AC2.1-create-order.hurl`, `qa/api/P1.user-refund.hurl`. A `# qa:` comment line names every id the file
  checks; a role cell (`P1/user`) counts only from there, since a role may hold a dash and a file name cannot hold
  a slash. A QA run replays them all first and checks by hand only
  the criteria no passing test names, and those new or changed. A kept check that fails with no change in the API
  is fixed or deleted, never skipped; one that fails because the API broke its criterion is a bug.
- **Each file makes its own records** (signs in, creates the order it reads), so files run in any order and never
  lean on another file's data. Runs are one at a time (`--jobs 1`).
- **Bug tests** live in `qa/api/bugs/BUG-<n>-<slug>.hurl` and assert the right behaviour, so they fail while the
  bug is there. **The last request is the check**: the one that shows the bug. A failure in an earlier request
  means the test's own setup broke (`broken`), not that the bug is there. A `# check` comment line above it tells a reader which one it is.
- **No expected-to-fail mark.** Hurl has none; the bug report's `status` is the mark:

  | Report | Test | Outcome | Counts as |
  |---|---|---|---|
  | open | fails at its check | known | still open, not a new failure |
  | open | passes | resolved | looks fixed: the developer sets `status: fixed` |
  | open | fails before its check | broken | failed (fix the test) |
  | fixed | passes | passed | passed |
  | fixed | fails at its check | regressed | failed |
  | fixed | fails before its check, or cannot run | broken | failed (fix the test: its setup broke, so it shows nothing about the bug) |
  | wontfix | | not run | |

  The done-check reads `failed 0` in the summary: a broken check, a broken bug test or a bug that came back.
- **A bug in a request no test can make** (a race needing exact timing, a response that leaks only under load) is
  still reported, with `test:` left out and the steps written down; a judge reproduces it by hand.

### What a run keeps under `.qa-backend/` (never committed: it holds response bodies)

- `run.json`: the last run: address, commit, PR, Hurl version, each check and bug test with its ids and outcome,
  the contract layers and the summary.
- `checks/` and `bugs/`: Hurl's JSON reports, with each response body in `store/`.
- `history.jsonl`: one line per commit and PR (a rerun replaces its line), the last 100. The report's **Trend**
  compares the newest two: pass rate, known bugs, criteria with no test.
- `review.md`, `explore.md`, `proposed.md`: the reviewer's, explorer's and proposed criteria, shown in the report.
- `comment.md`: the PR comment `qa.mjs report` writes.
- **Contract layers** (`layers` in `run.json`), each only when its tool is already installed and `contract:` is set,
  each report-only: **breaking** compares the contract with the default branch's copy (oasdiff `breaking`, exit 1
  on a change that breaks a client); **fuzz** runs Schemathesis on the contract against `api` (its own checks:
  server errors, responses not matching the contract; 50 examples per operation; auth from the repo's
  `schemathesis.toml`). A real failure either finds becomes a bug with its own Hurl test. The report says why a
  layer did not run.

## Bug report: `qa/bugs/BUG-<n>-<slug>.md`

```markdown
---
qa-web-bug: 1                  # format version, required (the shared format's name)
id: BUG-1                      # required, unique in the repo
title: A user reads another user's order   # required
severity: critical             # required: critical | high | medium | low
status: open                   # required: open | fixed | wontfix
criteria: [AC2.2]              # the criteria and role cells it breaks
found: 2026-11-19
pr: 42                         # the pull request it was found on, when there is one
url: http://127.0.0.1:4010/orders/1
test: qa/api/bugs/BUG-1-read-other-order.hurl   # the test that now guards it
---

## Steps
1. POST /login as ann; POST /orders as ann, and keep the id.
2. POST /login as bob; GET /orders/<that id> as bob.

## Expected
404, as for an order that does not exist (AC2.2).

## Actual
200 with ann's order.
```

- **Required:** the five front matter keys marked required, and Steps (a numbered list), Expected and Actual.
- **Severity:** critical = data loss, a security fault (another user's data, a privilege a role must not have), or
  the main flow cannot be done; high = a criterion fails; medium = works with a workaround; low = a wording or
  shape fault no client depends on.
- **One bug, one file.** The test is written before the report: `qa.mjs bugs` refuses an open report whose `test`
  file is not in the tree, and prints `rerun`, the line that runs it as qa-backend does.
- **Evidence** is the request and the answer, in the Steps and Actual: never a real token, password or customer's
  data. Cut a long body to the fields that show the bug.
