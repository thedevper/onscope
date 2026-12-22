# Re-running a guard class yourself (review skill, step 3)

Read when the diff adds or changes a guard, matcher or filter and the lens's `Runs:` line is missing, names a class `unchecked`, a fitting class of `guard-inputs.md` has no `guards <class>` count, or a merge decision rests on a result.

- Re-run one yourself on a throwaway copy made as the lens makes it (`lens-copy.mjs` in the checkout; after the review remove the folder it prints, and any copy the lens's report names as left behind, with `lens-copy.mjs --remove <folder>`, never a bare `trash`); a result that differs is a finding.
- For a guard change, a fitting class of `guard-inputs.md` with no `guards <class>` count, or `unchecked` with no reason, is a finding and you run that class yourself; `not reachable: <why>` is an entry, no finding (#1103). An unanswered question is a finding or is named `unchecked`; the coverage line names each sample read.
