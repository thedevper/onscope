# Credits

What qa-cli takes from others. Licences checked 2026-11-30. No text or code is copied from outside this repo; every idea below is written in our own words. The dated sources are in [skills/qa/references/cli-research.md](../skills/qa/references/cli-research.md).

## From qa-web, qa-backend and dev-app (this repo, MIT)
The loop (requirements, a suite that grows with each bug, an explorer, a judge that refutes, a reviewer, one PR comment) and the two hand-off file formats from qa-web; `scripts/lib/formats.mjs`, copied byte for byte from qa-web so every role reads the same files; the bug outcomes and the run history from qa-backend; `scripts/lib/slot.mjs`, copied byte for byte from dev-app, so a QA run waits for a heavy-check slot like the other roles.

## Ideas adapted (no text copied)
| Source | Author | License | What we took |
|---|---|---|---|
| [bats-core](https://github.com/bats-core/bats-core) | bats-core | MIT | a test is a plain shell script whose exit status is the verdict, with a fresh temp folder each |
| [cram](https://github.com/brodie/cram), [prysk](https://github.com/prysk/prysk) | Brodie Rao; prysk contributors | GPL-2.0, ideas only | a clean environment and temp folder per command-line test; a failure shows what came back |
| [pytest-skill-engineering](https://github.com/sbroenne/pytest-skill-engineering) | sbroenne | MIT | testing a Claude Code plugin through real sessions with it loaded |
| [cc-plugin-eval](https://github.com/sjnims/cc-plugin-eval) | sjnims | unknown, ideas only | checking that a plugin's skills trigger on the prompts they should |
| [verdict](https://github.com/ArtJack/verdict) | ArtJack | MIT | bug states across runs (known, resolved, regressed); a judge that tells a real defect from a brittle test or the environment |
| [Yewo](https://github.com/yewohq/yewo) | yewohq | Apache-2.0 | an `unverified` verdict instead of a false pass |
| [Command Line Interface Guidelines](https://clig.dev/) | Aanand Prasad, Ben Firshman, Carl Tashian, Eva Parish | CC BY-SA 4.0, ideas only | the stdout, stderr, exit code, colour and help conventions the heuristics check |
| [Plugin evals](https://code.claude.com/docs/en/plugin-evals) | Anthropic | docs, ideas only | a fresh, isolated, non-interactive session with only the plugin under test loaded |

## Used, not bundled
Claude Code (`claude`) is run from the user's own install when `cli-plugin:` is set. Nothing is bundled.
