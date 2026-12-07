# Skill drafts (#657)

Workers propose skills from merged work. The master reviews each draft before it is adopted. Slice 1 (#1021) added write, list, adopt and drop; slice 2 added the brief line, the lint, the similarity warning and `retire`.

## The flow
1. A worker's PR is merged. When the worker found a procedure worth reusing, the worker's brief lets it write one draft after the merge and before `--end` and say so in its last report (the master skill's Done section can also wake it). A one-off fix gets no draft.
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
   - The description is over 1024 characters, or is no cue (it holds none of when, whenever, before, after, if, while, use, for).
   - The steps and what didn't work together are over 200 lines.
   - 20 drafts already wait.
   - The text holds a credential shape (`scripts/lib/redact.mjs` `hasCredential`).
   - A draft of that name already waits.
   - The name is not lower-case kebab. This also stops a path in a name.
4. The master runs `skill-drafts.mjs list` and reads each draft against its PR's diff and checks. Then it decides:
   - `adopt <name> --into <skills folder>` moves the draft into the folder, normally `<repo>/.claude/skills` in a worker's worktree. It never overwrites a skill of the same name. It refuses a target inside the drafts folder. It also refuses `<config>/skills` and `<config>/plugins`, which load in every session with no PR. It accepts only a folder whose real path ends in `.claude/skills`, with links followed. These checks stop a mistake such as a repo root or a typo. They do not stop a steered worker that passes another project's skills folder: the master's review does. The worker commits the skill on a branch and opens a PR as usual.
   - `list` and `write` also warn, never refuse, when a draft's name (60% of words alike) or description (30% alike) is near an existing skill: onscope's own, `<config>/skills`, installed plugins' and the target repo's `.claude/skills` (`--repo <dir>`, default the cwd). The measure is word overlap (Jaccard) of the lower-case words of three letters or more.
   - `drop <name>` moves the draft to `skill-drafts/.dropped/<name>-<time>/`. Moving it back undoes the drop.

5. `adopt` marks the skill's frontmatter with `source-pr`, `source-version` and `adopted` (the date). `retire [<skill>] [--from <skills folder>]` (default `<cwd>/.claude/skills`) lists adopted skills (those with `source-pr`) due for retirement, by `scripts/skill-usage.mjs` data: no run in 30 days (only for a skill adopted at least 30 days ago), or the highest correction rate among adopted skills with at least 10 known runs. It removes nothing: retiring is a reviewed PR that deletes the folder (rule 7).

## Why no session loads a draft
Claude Code loads skills only from these places:
- `<config>/skills/`
- `<project>/.claude/skills/`
- an installed plugin's `skills/` (under `<config>/plugins/`)

The drafts folder sits in onscope's data folder, `<config>/onscope/`, which is under none of these places. `tests/skill-drafts.test.mjs` pins this, and pins that adopt moves the draft and never overwrites.

## Not in this slice
These parts of #657 are for later:
- Patch drafts to an existing skill (the similarity warning only tells the master a near skill exists).
- A choice between per-repo and core skills beyond `--into`.
- Rule 10's measured case of re-learned work.
