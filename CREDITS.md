# Credits

Every borrowed piece is listed here: what we took, from whom, and under what licence. Licences were checked on 2026-10-31 through the GitHub API.

## Ideas adapted (no code copied)
| Source | Author | License | What we took |
|---|---|---|---|
| [ponytail](https://github.com/DietrichGebert/ponytail) | Dietrich Gebert | MIT | minimal-code persona, with/without benchmark as proof |
| [pstack-claude](https://github.com/michael-denyer/pstack-claude) | Michael Denyer | MIT | one strong entry point, playbooks, never-block review |
| [everything-claude-code](https://github.com/affaan-m/everything-claude-code) | Affaan Mustafa | MIT | plugin packaging and the per-language skill layout |
| [oh-my-claudecode](https://github.com/Yeachan-Heo/oh-my-claudecode) | Yeachan Heo | MIT | orchestration roles |

## Ported code
- Code importer (`skills/map/scripts/scan.mjs`): ported from dotclaude scripts/sysmap.mjs, the owner's own code (TS/JS and Go imports, SQL tables, compose services; simplified).

## Listed in the marketplace, not bundled
- [rodu](https://github.com/thedevper/rodu): Apache-2.0, a separate plugin. Recommended, never a dependency.
