# onscope 0.1.1 release notes

- **recommend:** adds `security-audit` from [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill) (MIT), pinned to `c1c8a8c` ([#2](https://github.com/thedevper/onscope/pull/2)).

Known issue: the git-clone install commands printed by `recommend.mjs command` are refused by the `rm-trash` mod, and some ordinary commands get a false `safety.mjs set` refusal ([#1](https://github.com/thedevper/onscope/issues/1)).
