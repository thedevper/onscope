# optionalDependencies for the companion plugins (#775)

Decision record, no manifest change. Checked 2026-12-02 against Claude Code **2.1.334**.

**The question.** Claude Code 2.1.331 (changelog, 2026-11-23) added `optionalDependencies` to plugin manifests:
plugins that install with the plugin listing them and can be disabled or uninstalled on their own. Should onscope
list its companions (`gemini-review`, a second-opinion reviewer, and `orca-bridge`, a desktop-app bridge) there, so
one install brings them and the user can still turn them off?

**What the docs say (read 2026-12-02).**
- code.claude.com/docs/en/plugins-reference documents `dependencies` ("plugins that must be enabled for this one to
  work") and `engines` (`"engines": { "claude-code": ">=…" }`, from 2.1.323), and says "an unrecognized top-level key
  is stripped". It does not name `optionalDependencies` anywhere.
- The changelog names it in 2.1.331, and a 2.1.332 fix ("installing only one of a plugin's optional dependencies in
  the first session on a new machine").
- `claude plugin validate --strict` gives no signal either way for the key today.

**Decision.** Keep the plugins as they are: no `optionalDependencies` and no `engines` in
`.claude-plugin/plugin.json` or `marketplace.json`. The companions stay separate installs, each with its own
`/plugin install … --marketplace` line in its README. Reasons:
- The reference, which is what a manifest is written against, does not document the key, its syntax (a list of
  names or the `dependencies` object form) or whether a marketplace's `version` pins apply to it.
- The reference says an unknown top-level key is stripped, so on any version that does not know it the line does
  nothing, quietly; `engines` would then be needed to keep older versions from loading onscope at all, which is a
  bigger change than this one buys.
- Installing a companion is a choice with a cost (gemini-review runs an outside model on the user's diff); one
  install pulling it in by default changes what a user agreed to, so it wants the owner's own call once the key is
  documented, not a guess now.

**When to look again.** When the plugins reference documents `optionalDependencies` (its syntax and what it does
on a version that lacks it). Then: test it with a probe plugin through a real marketplace on that version, decide
per companion, and set `engines` to the first version that reads the key.
