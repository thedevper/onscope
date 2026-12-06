# Skill drafts (#657)

Workers propose skills from merged work. The master reviews each draft before it is adopted. This is the first slice.

## The flow
1. A worker's PR is merged. When the worker found a procedure worth reusing, the master wakes it once before `--end` (the master skill's Done section). A one-off fix gets no draft.
2. The worker runs `node <plugin>/scripts/skill-drafts.mjs write --name <kebab> --description "<cue>" --pr <url> --checks "<line>" --steps <file> [--didnt-work <file>]`. It writes `<config>/onscope/skill-drafts/<name>/SKILL.md`:
   - The frontmatter holds `name` and `description`. The description is the cue: when the skill applies.
   - `## Steps` holds the steps that worked. `## What didn't work` is optional.
   - `## Source` holds:
     - the version (1)
     - the PR and when it merged
     - `CI:`, the count of the PR's checks that passed, or `none ran on the PR` for a PR with no CI
     - the worker's own check line, labelled as the worker stated it
     - when the draft was written
3. `write` refuses in these cases:
   - The PR is not merged, or one of its checks failed or is still pending. It reads the PR with `gh pr view <url> --json state,mergedAt,statusCheckRollup`.
   - The description is over 1024 characters.
   - The text holds a credential shape (`scripts/lib/redact.mjs` `hasCredential`).
   - A draft of that name already waits.
   - The name is not lower-case kebab. This also stops a path in a name.
4. The master runs `skill-drafts.mjs list` and reads each draft against its PR's diff and checks. Then it decides:
   - `adopt <name> --into <skills folder>` moves the draft into the folder, normally `<repo>/.claude/skills` in a worker's worktree. It never overwrites a skill of the same name. It refuses a target inside the drafts folder. It also refuses `<config>/skills` and `<config>/plugins`, which load in every session with no PR. It accepts only a folder whose real path ends in `.claude/skills`, with links followed. These checks stop a mistake such as a repo root or a typo. They do not stop a steered worker that passes another project's skills folder: the master's review does. The worker commits the skill on a branch and opens a PR as usual.
   - `drop <name>` moves the draft to `skill-drafts/.dropped/<name>-<time>/`. Moving it back undoes the drop.

## Why no session loads a draft
Claude Code loads skills only from these places:
- `<config>/skills/`
- `<project>/.claude/skills/`
- an installed plugin's `skills/` (under `<config>/plugins/`)

The drafts folder sits in onscope's data folder, `<config>/onscope/`, which is under none of these places. `tests/skill-drafts.test.mjs` pins this, and pins that adopt moves the draft and never overwrites.

## Not in this slice
These parts of #657 are for later:
- A worker.mjs or brief line that offers the draft step by itself. Today the master's wake starts it.
- A format lint and a cap on drafts.
- A similarity check against existing skills, which would send a near-duplicate to a patch instead of a new skill.
- Patch drafts to an existing skill.
- Retiring adopted skills by `skill-usage.jsonl` (rule 7), with an archive that can be undone.
- A choice between per-repo and core skills beyond `--into`.
- Rule 10's measured case of re-learned work.
