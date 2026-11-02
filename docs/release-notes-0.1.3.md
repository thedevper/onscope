# onscope 0.1.3 release notes

- **setup / recommend:** the git-clone skill installs printed by `recommend.mjs command` now pass the `rm-trash` guard as printed. The line names its own temp folder instead of `$(mktemp -d)`, and the mod tests run it through the guard ([#1](https://github.com/thedevper/onscope/issues/1), [#4](https://github.com/thedevper/onscope/pull/4)).
- **rm-trash:** no more false "run `safety.mjs set`" refusals for `$`-built words that hold the plugin's own install path or the `.onscope-source` marker. The refusal now names the word and the real reason ([#4](https://github.com/thedevper/onscope/pull/4)).
- **rm-trash:** `claude plugin update onscope` and the other name-taking `claude plugin` subcommands pass when run from the config folder (`~/.claude`) ([#4](https://github.com/thedevper/onscope/pull/4)).
- **rm-trash:** a `for x in …` loop header is checked on its words, so a loop such as `for d in ~/.claude/skills/*/; do cat "${d}.onscope-source"; done` passes ([#4](https://github.com/thedevper/onscope/pull/4)).

Known limits, unchanged from 0.1.2: a `~user/…` word is not resolved to that user's home, and an extglob `@(…)` is not read as a pattern.
