# Credits

Every borrowed piece is listed here: what we took, from whom, and under what licence. Licences were checked through the GitHub API on 2026-10-31, and on 2026-11-04 for the rows added in 0.2.0.

## Ideas adapted (no code copied)
| Source | Author | License | What we took |
|---|---|---|---|
| [ponytail](https://github.com/DietrichGebert/ponytail) | Dietrich Gebert | MIT | minimal-code persona, with/without benchmark as proof; the least-code floor and one test for risky logic; the SubagentStart rules block |
| [pstack-claude](https://github.com/michael-denyer/pstack-claude) | Michael Denyer, after Lauren Tan (poteto)'s pstack | MIT | one strong entry point, playbooks, never-block review; look before asking, and the stuck wording (removed from the rules in 0.2.2; old text in [release notes 0.2.2](docs/release-notes-0.2.2.md)) |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) | Lauren Tan (poteto) | MIT (pstack/LICENSE, checked 2026-11-24) | a review panel across models, and the judge kept apart from the author: the master's second reviewer on another model at depth 2 (#577) |
| [everything-claude-code](https://github.com/affaan-m/everything-claude-code) | Affaan Mustafa | MIT | plugin packaging and the per-language skill layout; the changed / checked / committed / pushed report (removed from the rules in 0.2.2; old text in [release notes 0.2.2](docs/release-notes-0.2.2.md)); never weakening a check |
| [oh-my-claudecode](https://github.com/Yeachan-Heo/oh-my-claudecode) | Yeachan Heo | MIT | orchestration roles |
| [Conventional Branch 1.1.0](https://conventionalbranch.org/), [Conventional Commits](https://www.conventionalcommits.org/), [GitHub flow](https://docs.github.com/en/get-started/using-github/github-flow) | their maintainers; GitHub | specs, ideas only, own words | `skills/git`: branch prefixes and name rules (narrowed to feat, fix, hotfix, release, chore), commit types, the flow; reasons from Driessen's 2020 [git-flow note](https://nvie.com/posts/a-successful-git-branching-model/) and [DORA](https://dora.dev/capabilities/trunk-based-development/) |
| [superpowers](https://github.com/obra/superpowers) | Jesse Vincent (obra) | MIT | the evidence gate (removed from the rules in 0.2.2; old text in [release notes 0.2.2](docs/release-notes-0.2.2.md)); briefing a worker by file |
| [ub-mode](https://github.com/unclebob/ub-mode) | Robert C. Martin | MIT | the null-implementation test; a guard is not a fix; commits say why and how they were proved |
| Papers found through [Awesome-AI4AI](https://github.com/KaiWU5/Awesome-AI4AI) | KaiWU5 (list) | MIT (list); papers, idea only | held-out tuning |
| ImpossibleBench ([arXiv 2510.20270](https://arxiv.org/abs/2510.20270)) | Zhong, Raghunathan, Carlini | paper, idea only | test edits as the main cheat, and the honest exit |
| Ambig-SWE | Vijayvargiya et al. | paper, idea only | ask only when the task is underspecified, and never about style (removed from the rules in 0.2.2; old text in [release notes 0.2.2](docs/release-notes-0.2.2.md)) |
| CodeRAG-Bench | Wang et al. | paper, idea only | docs only where the library is fast-moving or rare; grep beats LSP for navigation |
| [arXiv 2608.13292](https://arxiv.org/abs/2608.13292) | Luo, Keung et al. | paper, idea only | trim after it works |
| USENIX Security 2025, package hallucination | Spracklen et al. | paper, idea only | the registry check (removed from the rules in 0.2.2; old text in [release notes 0.2.2](docs/release-notes-0.2.2.md)) |
| USENIX Security 2013, warning fatigue | Akhawe and Felt | paper, idea only | the narrow outward-send clause |
| [arXiv 2604.02460](https://arxiv.org/abs/2604.02460); CooperBench ([arXiv 2601.13295](https://arxiv.org/abs/2601.13295)) | Tran and Kiela; Khatua, Zhu, Yang et al. | paper, idea only | split only independent work |
| Kali (2015) | Qi, Long, Achour, Rinard | paper, idea only | plausible patches equal deletion |
| [arXiv 2607.18057](https://arxiv.org/abs/2607.18057) | Dipongkor, Baral, Lam, Moran | paper, idea only | changed lines no test runs |
| [arXiv 2509.14745](https://arxiv.org/abs/2509.14745) | Watanabe et al. | paper, idea only | project conventions in merged agent PRs |
| [arXiv 2310.02059](https://arxiv.org/abs/2310.02059) | Fu et al. | paper, idea only | fixes improve when the model gets the static-analysis warning, so the repo's scanner runs first |
| Agent-PR size studies | several authors | papers, idea only | small, CI-green PRs merge |
| [arXiv 2505.06120](https://arxiv.org/abs/2505.06120) | Laban et al. | paper, idea only | requirements in one message, not drip-fed |
| [arXiv 2608.03222](https://arxiv.org/abs/2608.03222) | Wang et al., incl. David Lo | paper, idea only | restart a drifted worker carrying its diff |
| HAL ([arXiv 2510.11977](https://arxiv.org/abs/2510.11977)); [arXiv 2502.08235](https://arxiv.org/abs/2502.08235) | Kapoor, Narayanan et al.; Cuadron et al. | paper, idea only | more effort is not more accuracy, so effort stays at default |
| [arXiv 2606.09863](https://arxiv.org/abs/2606.09863) | Laksh Advani | paper, idea only | transcript judges are near chance, so `/goal` is a nudge, not proof |
| [Pi](https://github.com/earendil-works/pi) (RPC mode, `docs/rpc.md`) | Mario Zechner and contributors | MIT (checked 2026-11-06) | one structured event stream per agent, not a terminal to read and type into; a prompt to a busy agent waits for it to settle. Behind background workers (`claude --bg`), state from `claude agents --json` and answers held while a worker is busy ([spike](docs/spikes/worker-event-stream.md)) |
| [T3 Code](https://github.com/pingdotgg/t3code) (orchestrator) | Ping Labs (pingdotgg) and contributors | MIT (checked 2026-11-06) | normalise each provider's own events into one per-agent view instead of reading the provider's internals; the same background-worker change |
| [gstack](https://github.com/garrytan/gstack) (`investigate`, `cso`; commit 5862765) | Garry Tan and contributors | MIT (checked 2026-11-07) | `skills/root-cause`: probe before fix, hypothesis list, a new method after three ruled out, flake, polluter and race recipes, a failing-first test, a short report. `skills/review`: how each finding is known, an independent check without the producer's conclusion, unknown reachability stays unknown. Own words |
| [mattpocock/skills](https://github.com/mattpocock/skills) (commit 5863806: `diagnosing-bugs`, `grilling`, `pr`, `writing-for-agents`, `retro`, `code-review`) | Matt Pocock; the PR body after Dex Horthy's [show-me](https://github.com/humanlayer/skills) (HumanLayer) | MIT (checked 2026-11-16; [LICENSE](LICENSES/mattpocock-skills.txt)) | `skills/root-cause`: a fast failing loop before any hypothesis, `[DEBUG-<tag>]` logs grepped away before the report, no seam a test can reach is a finding. Rule 6: a question worded so "yes" takes the recommendation; facts looked up, only decisions asked. `skills/git`: PR evidence, door and blast radius. `skills/review`: the ref resolves and the diff is not empty; a check a script can decide becomes a script or test; tune text cut of lines that change nothing, "do Y" over a bare "never X", each step says when it is done. Own words |
| [andrej-karpathy-skills](https://github.com/multica-ai/andrej-karpathy-skills) | forrestchang (Jiayuan) / multica-ai, after an X post by Andrej Karpathy | none (the README says MIT, but there is no LICENSE file; checked 2026-11-16) | ideas only: think before coding, simplicity first, surgical changes, goal-driven execution. onscope already had them (rules 4, 6, 6a), so no text was taken. Own words |
| [Effective harnesses for long-running agents](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) (published 2025-11-26; checked 2026-11-08) | Justin Young, Anthropic | article, ideas only, own words | `skills/master/brief.md` (since #115): a worker keeps a done list in its thread and ticks an item only with the check that ran; on resuming it reads its thread and runs the done-check before new work |
| [How the Claude Code team thinks about verification](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/) (published 2026-11-16; checked 2026-11-23) | Addy Osmani, Anthropic | article, idea only, own words | `skills/root-cause` section 4 (since #574): a flaky test whose cause no probe shows is quarantined or deleted with a dated note and a card to restore it, never retried, slept or skipped |
| [antigravity-plugin-cc](https://github.com/simplybychris/antigravity-plugin-cc) | simplybychris | MIT (checked 2026-11-25) | `plugins/gemini-review`: call Google's official `agy` binary from a Claude Code plugin, find it on PATH or in `~/.local/bin`, and review the diff it is given. Own words, no code |
| [second-opinion](https://github.com/trailofbits/skills/tree/main/plugins/second-opinion) | Trail of Bits | CC-BY-SA-4.0 (checked 2026-11-25), ideas only | `plugins/gemini-review`: a missing reply, a denied tool or a reply that is not the review is a failed run, never a clean one, since headless agy can exit 0 after a refusal; the diff passed inline in the prompt, with agy run in an empty temp folder outside the checkout; external findings kept apart from our own until verified. Own words |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`docs/postmortem`) | DeepSeek (deepseek-ai) and contributors | MIT (checked 2026-11-09) | `docs/postmortem.md`: a write-up section on why every check missed the bug, one line per check, and the guards added, each linked. Own words |

## Ported code
- Code importer (`skills/map/scripts/scan.mjs`): ported from dotclaude scripts/sysmap.mjs, the owner's own code (TS/JS and Go imports, SQL tables, compose services; simplified).

## Used, not bundled (qa-web)
- [Playwright](https://github.com/microsoft/playwright) and [playwright-cli](https://github.com/microsoft/playwright-cli): Apache-2.0, Microsoft. `plugins/qa-web` drives the copy the target repo installs; no code copied.
- [axe-core](https://github.com/dequelabs/axe-core) through `@axe-core/playwright`: MPL-2.0, Deque Systems. Used only when the target repo installs it.

## Listed in the marketplace, not bundled
- [rodu](https://github.com/thedevper/rodu): Apache-2.0, a separate plugin. Recommended, never a dependency.
