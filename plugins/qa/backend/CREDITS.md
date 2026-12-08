# Credits

What qa-backend takes from others. Licences checked 2026-11-19. No text or code is copied; every idea below is written in our own words. The dated sources are in [skills/qa/references/backend-research.md](../skills/qa/references/backend-research.md).

## From qa-web (this repo, MIT)
The loop (requirements, a suite that grows with each bug, an explorer, a judge that refutes, a reviewer, one PR comment), the two hand-off file formats, and `scripts/lib/formats.mjs`, copied byte for byte so every role reads the same files.

## Ideas adapted (no text copied)
| Source | Author | License | What we took |
|---|---|---|---|
| [verdict](https://github.com/ArtJack/verdict) | ArtJack | MIT | bug states across runs (known, resolved, regressed); a judge that tells a real defect from a stale or brittle test or the environment |
| [ajiro-api](https://github.com/NITI-Lab/ajiro-api) | NITI-Lab | MIT | only GET, HEAD and OPTIONS against a server that must not change |
| [sentinel-api-testing](https://github.com/proffesor-for-testing/sentinel-api-testing) | proffesor-for-testing | MIT | the BOLA and mass-assignment probes |
| [api-test-pilot-skill](https://github.com/pankajkumar-codes/api-test-pilot-skill) | pankajkumar-codes | MIT | a safety gate before requests reach a real target |
| [GraphQLer](https://github.com/omar2535/GraphQLer) | omar2535 | MIT | requests in dependency order; IDOR checks |
| [testland/qa](https://github.com/testland/qa) | testland | MIT | the race and idempotency probes |
| [SpecTest](https://github.com/nguyentin05/spectest) | nguyentin05 | Apache-2.0 | tests from the contract and the product requirements together |
| [CaseForge](https://github.com/testmind-hq/caseforge) | testmind-hq | Apache-2.0 | Hurl as the language of API cases |
| [Yewo](https://github.com/yewohq/yewo) | yewohq | Apache-2.0 | an `unverified` verdict instead of a false pass |
| [OWASP API Security Top 10 (2023)](https://owasp.org/www-project-api-security/) | OWASP | CC BY-SA 4.0, ideas only | the authorization, property and resource-consumption risks the heuristics follow |

## Used, not bundled
Hurl (Apache-2.0, Orange), Schemathesis (MIT), oasdiff (Apache-2.0) and k6 (AGPL-3.0, Grafana Labs) are run from the user's own install when present. None is bundled or linked. OWASP crAPI (Apache-2.0) is named as a test target only.
