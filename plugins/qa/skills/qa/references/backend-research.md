# Research behind the qa-backend practices

Read this only to check why a practice in the skill, the agents, `heuristics.md` or `formats.md` says what it says, or when a source may have moved on. Each line is a practice with its source and the day it was read. Every practice that came from outside qa-backend names its line here by its tag, for example `[R-tool-1]`. Ideas are written in our own words; licences are in `CREDITS.md`. Re-check a line older than about a year, or any whose tool's major version has changed since.

## Tools (read 2026-11-19)
- **[R-tool-1]** Hurl 8.1.0 (2026-10-28, Apache-2.0): plain-text HTTP requests with captures and asserts; `--test` runs files as tests, `--jobs N` runs them side by side, `--repeat N` repeats the list, `--report-json DIR` writes `report.json` (one object per file with its entries' asserts) and keeps each response body under `store/`. Hurl stops a file at its first failing request. No per-test expected-to-fail mark exists, so qa-backend reads the bug report's status instead. — https://hurl.dev/docs/running-tests.html, https://github.com/Orange-OpenSource/hurl/releases
- **[R-tool-2]** Reports from Hurl and Schemathesis keep response bodies verbatim: treat them as sensitive and keep them out of git (`.qa-backend/`). — https://schemathesis.readthedocs.io/en/stable/reference/configuration/, Hurl's `--report-json` output as run on 8.1.0
- **[R-tool-3]** Schemathesis 4.33.4 (2026-11-12, MIT): property-based requests from an OpenAPI or GraphQL contract, stateful through links; checks include `not_a_server_error`, `response_schema_conformance`, `negative_data_rejection`, `ignored_auth` and `object_level_authorization` (needs two users, `[auth.wfc] peers`). A failure is a lead to reproduce, not a verdict. — https://schemathesis.readthedocs.io/en/stable/reference/checks/
- **[R-tool-4]** oasdiff 1.39.0 (2026-11-17, Apache-2.0): `oasdiff breaking <base> <revision>` lists the changes that break a client; `--fail-on ERR` exits 1 on one. Report-only in qa-backend. — https://github.com/oasdiff/oasdiff
- **[R-tool-5]** k6 2.4.0 (2026-11-12, AGPL-3.0, run as a tool): load and concurrency. Opt-in only, never on a shared or production server. N identical requests at once with `hurl --jobs N --repeat N` catch most double-booking and double-charge bugs without it. — https://github.com/grafana/k6/releases

## Security lists (read 2026-11-19)
- **[R-owasp-1]** The OWASP API Security Top 10, 2023 edition, still current: API1 broken object-level authorization (BOLA), API3 broken object property-level authorization (mass assignment, excessive data), API4 unrestricted resource consumption, API5 broken function-level authorization, API6 unrestricted access to sensitive business flows. — https://owasp.org/www-project-api-security/
- **[R-owasp-2]** OWASP crAPI v1.1.6 (2025-09-30, Apache-2.0): a deliberately vulnerable API built for training, the proposed golden target. — https://github.com/OWASP/crAPI

## Prior art (surveyed 2026-11-19)
- **[R-prior-1]** testland/qa (MIT): many QA plugins that wrap API tools (Schemathesis, Pact, concurrency test authors) with an eval per skill. They face the code; none judges by the requirements alone. — https://github.com/testland/qa
- **[R-prior-2]** ArtJack/verdict (MIT): bug states new, still open, resolved, regressed across runs; a failure is sorted into a real defect, a stale expectation, a brittle test, the environment or a flake, with the highest bar of evidence on the classes that would excuse a regression. — https://github.com/ArtJack/verdict
- **[R-prior-3]** NITI-Lab/ajiro-api and testland/qa derive tests from the routes in the code, which tests what was built; qa-backend keeps qa-web's rule of judging by what was asked. — https://github.com/NITI-Lab/ajiro-api
- **[R-prior-4]** ajiro-api's smoke mode sends only GET, HEAD and OPTIONS, a production-safe default. — https://github.com/NITI-Lab/ajiro-api
- **[R-prior-5]** sentinel-api-testing (MIT): OpenAPI-driven BOLA and mass-assignment probes. — https://github.com/proffesor-for-testing/sentinel-api-testing
- **[R-prior-6]** api-test-pilot-skill (MIT): a plan the user approves and a safety gate before any request reaches a real target. — https://github.com/pankajkumar-codes/api-test-pilot-skill
- **[R-prior-7]** SpecTest (Apache-2.0): tests from the OpenAPI file and the product requirements together. CaseForge (Apache-2.0): OpenAPI to Hurl cases. — https://github.com/nguyentin05/spectest, https://github.com/testmind-hq/caseforge
- **[R-prior-8]** GraphQLer (MIT): requests in dependency order (make the record before reading it) and IDOR detection. — https://github.com/omar2535/GraphQLer
- **[R-prior-9]** Yewo (Apache-2.0): a separate auditor judges from evidence, and answers `unverified` instead of a false pass when the evidence is thin. — https://github.com/yewohq/yewo
