# Credits

Every borrowed piece is listed here: what we took, from whom, and under what licence. Licences were checked on 2026-10-31 through the GitHub API.

## Ideas adapted (no code copied)
| Source | Author | License | What we took |
|---|---|---|---|
| [ponytail](https://github.com/DietrichGebert/ponytail) | Dietrich Gebert | MIT | minimal-code persona, with/without benchmark as proof |
| [pstack-claude](https://github.com/michael-denyer/pstack-claude) | Michael Denyer | MIT | one strong entry point, playbooks, never-block review |
| [everything-claude-code](https://github.com/affaan-m/everything-claude-code) | Affaan Mustafa | MIT | plugin packaging and the per-language skill layout |
| [oh-my-claudecode](https://github.com/Yeachan-Heo/oh-my-claudecode) | Yeachan Heo | MIT | orchestration roles |
| [Conventional Branch 1.1.0](https://conventionalbranch.org/), [Conventional Commits](https://www.conventionalcommits.org/), [GitHub flow](https://docs.github.com/en/get-started/using-github/github-flow) | their maintainers; GitHub | specs, ideas only, own words | `skills/git`: branch prefixes and name rules (narrowed to feat, fix, hotfix, release, chore), commit types, the flow; reasons from Driessen's 2020 [git-flow note](https://nvie.com/posts/a-successful-git-branching-model/) and [DORA](https://dora.dev/capabilities/trunk-based-development/) |

## Ported code
- Code importer (`skills/map/scripts/scan.mjs`): ported from dotclaude scripts/sysmap.mjs, the owner's own code (TS/JS and Go imports, SQL tables, compose services; simplified).

## Listed in the marketplace, not bundled
- [rodu](https://github.com/thedevper/rodu): Apache-2.0, a separate plugin. Recommended, never a dependency.
