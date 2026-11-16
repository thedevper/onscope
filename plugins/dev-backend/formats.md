# The files dev-backend reads and writes

dev-backend shares the requirements file and QA's bug reports with whoever writes the requirements and whoever does QA. They are qa-web's formats (version 1); qa-web's own `formats.md` is the full spec, and this page holds what server work needs, so dev-backend works without qa-web installed. It adds one file of its own kind: the API contract.

## Requirements file: `qa/requirements.md`

Markdown with front matter between `---` lines (`qa-web: 1` is required).

```markdown
---
qa-web: 1
app: A booking app for a small practice
---

# Requirements

## R1 Book an appointment
> "Patients book a slot without calling us." (the owner, 2026-11-16)

- AC1.2 POST /v1/bookings with a free slot, a name and a phone number returns 201 and a booking number.
- AC1.3 A booking with no phone number is refused with 422 naming the phone field.
- AC1.5 A patient cannot read another patient's booking (GET /v1/bookings/{id} returns 404).
```

- A requirement is `## R<n> <title>`; quote the asker's words under it (`>`) when there are any.
- A criterion is `- AC<n>.<m> <one checkable sentence>`. For server work, name the endpoint (or RPC, or GraphQL field) and the observable result: the status, the field, the row.
- Ids never change. A dropped criterion is struck (`- ~~AC1.4 …~~`), never renumbered or deleted.
- A test names the criteria it checks in its title: `test('AC1.3 refuses a booking with no phone', …)`, `def test_ac1_3_refuses_no_phone`, `func TestAC1_3RefusesNoPhone`.

## Bug report: `qa/bugs/BUG-<n>-<slug>.md`

QA writes it; dev-backend reads it and changes only `status` (`open` to `fixed`) in the commit that makes its regression test pass. The front matter names `id`, `criteria` and `test`; the test carries an expected-to-fail mark (`test.fail`, `test.failing`, `xfail`, `{ todo }`, `t.Skip`) that comes off only when the test passes without it. Its assertions stay as QA wrote them.

## The API contract

The file every client (web, mobile, desktop, game) reads to call the API, kept in the repo and changed in the same PR as the code:
- HTTP: an OpenAPI document (`openapi.yaml` or `openapi.json`, wherever the repo keeps it), or the one the framework generates from code when the repo already works that way.
- GraphQL: the schema (`schema.graphql`, or the SDL the server prints).
- gRPC: the `.proto` files.

A criterion's endpoint, its inputs, its responses (each status, with the error shape) and its auth are all in the contract before a client is told it exists.
