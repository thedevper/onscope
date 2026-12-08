# Credits

What qa-app takes from others. Checked 2026-11-19 (each licence read with `gh api repos/<owner>/<repo>`). No text is
copied; every idea below is written in our own words. The dated sources are in
[skills/qa/references/app-research.md](../skills/qa/references/app-research.md). qa-app's shape (requirements-only QA,
the explorer, the judge, the reviewer, the bug format and `scripts/lib/formats.mjs`) is qa-web's, from this repo.

## Ideas adapted (no text copied)
| Source | Author | License | What we took |
|---|---|---|---|
| [Yewo](https://github.com/yewohq/yewo) | yewohq | Apache-2.0 | a separate auditor judging from evidence; `unverified` instead of a false pass |
| [AUITestAgent](https://github.com/bz-lab/AUITestAgent) | bz-lab | none stated: ideas only | interaction kept apart from the verification of what it shows |
| [maestro-claude-qa-kit](https://github.com/ovkainara/maestro-claude-qa-kit) | ovkainara | MIT | the QA role never edits the app's code; the report lists what was not tested |
| [Swipium](https://github.com/GeroPalombo/swipium) | Gero Palombo | MIT | asking before a step with side effects |
| [Autonom](https://github.com/aiatsuk/autonom) | aiatsuk | MIT | an action budget per exploration; Maestro flows in and out |
| [testland/qa](https://github.com/testland/qa) (qa-mobile) | testland | MIT | picking the build and driver from the project's own files |
| [qaos-monkey](https://github.com/schmidi000/qaos-monkey) | schmidi000 | MIT-0 | coverage-guided exploration toward unvisited screens |
| [maestro-skill](https://github.com/eagleisbatman/maestro-skill) | eagleisbatman | MIT | the per-framework selector idea (listed in recommend.json, not bundled) |
| [Maestro docs](https://docs.maestro.dev) | mobile.dev | Apache-2.0, ideas only | baselines from `takeScreenshot`, JUnit reports, tags, analytics off |
| [Apple accessibility docs](https://developer.apple.com/documentation/accessibility/performing-accessibility-audits-for-your-app) | Apple | ideas only | the 44×44 point target, and where the in-app audits belong |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) (cursor/plugins) | Lauren Tan | MIT, ideas only | a feature map in the app's repo, read before testing and kept true by whoever walks it; a path that no longer reaches its feature reported as a finding of its own |

## Used, not bundled
The Maestro CLI (Apache-2.0, mobile.dev), agent-device (MIT, Callstack) and Xcode's `simctl` (Apple) are used from
the user's own install, after their yes. None is bundled or linked. mobile-mcp (Apache-2.0, mobile-next) is not used;
if a user adds it, its telemetry is turned off with `MOBILEMCP_DISABLE_TELEMETRY=1`.
