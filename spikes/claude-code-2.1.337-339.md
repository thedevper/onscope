# Claude Code 2.1.337-2.1.339: what can onscope drop or simplify (rule 8, issue #1050)

Report only, no code change. Checked 2026-12-09 on macOS against Claude Code **2.1.340** (`claude --version`),
onscope 0.4.28 at e7852795.

**Sources.** The official changelog (`anthropics/claude-code` `CHANGELOG.md`, fetched 2026-12-09; it carries no
dates) and the `.md` form of code.claude.com/docs/en/ pages `skills`, `discover-plugins`, `agent-view`,
`remote-control`, `code-mode`, fetched 2026-12-09. Release dates come from `npm view @anthropic-ai/claude-code time`:
2.1.337 = 2026-12-04, 2.1.339 = 2026-12-07. **There is no 2.1.338**: neither npm nor the changelog lists it.
Line numbers are at e7852795.

**Verdicts.** *replace*: native does the job and ours can go. *simplify*: native shortens a step of ours. *no*: native
does not cover our need, or we do not use the feature; the reason is given.

## The features the owner named, then the rest

| # | Feature (changelog, version, date) | What it does (source) | Onscope step it could touch | Min version | Verdict |
|---|---|---|---|---|---|
| 1 | **Skill "Run in background"** (2.1.337, 2026-12-04): "for a running skill in Desktop, cloud and Remote Control sessions, except on third-party providers; `background: false` in its frontmatter keeps it in the conversation" | A running skill can be sent to the background from those three surfaces. The docs (skills, frontmatter table) describe `background` only with `context: fork`: it makes the forked subagent run while you keep working, `false` waits for its result. The "Run in background" button itself is in the changelog only, not in the docs pages. | None of the 11 skills (`skills/*/SKILL.md`) forks: each runs in the conversation because it edits files, asks the owner or runs the master. The long ones (`review`, `research`, `onscope-audit`) need the session's context and its approvals. Not a terminal feature, and onscope's owner works in the terminal. | 2.1.337 (Desktop, cloud, Remote Control only) | **no** |
| 2 | **`/plugin install <git address>`** (2.1.337, 2026-12-04) | In a terminal session, `/plugin install owner/repo`, an `https://` URL or a `git@` address installs a plugin straight from its repo with no confirmation step, at user scope, then reloads (discover-plugins, "Install from a git address"). | `README.md:56-57` (`/plugin marketplace add thedevper/onscope`, `/plugin install onscope@onscope`) and the role plugin READMEs (`plugins/qa/README.md:21-22`, `plugins/dev/README.md:34-35` and the like). The docs say a repo with several plugins only lists their names and wants `<plugin>@<marketplace>`; onscope's repo holds many plugins, so the marketplace form stays. The marketplace is also what `scripts/session-start.mjs:154` reads to tell the owner of a new release; a git-address install has no update path. | 2.1.337 | **no** |
| 3 | **Remote Control** (2.1.339, 2026-12-07: "Added Remote Control, `/background` and `/fork` to Code Mode"; also "asks in the terminal before it turns on by default", `disableRemoteControl` read differently) | Drive a local session from claude.ai/code or the phone (`claude remote-control`, `--remote-control`; remote-control page). | The master pane is a tmux, cmux or Orca pane read by `mods/master-pane.tsx`; approvals are pressed there (`rules/master.md:12`). Nothing in onscope reads `disableRemoteControl` or `remoteControlAtStartup` (grep over `hooks`, `scripts`, `skills`, `mods`, `rules`: no hit). A Remote Control session shows none of the pane. Answering from a phone is a new feature for the owner to ask for, not a step to replace. | 2.1.339 for the Code Mode part; Remote Control itself is older | **no** |
| 4 | **`/background` in Code Mode** (2.1.339) | Moves the current conversation into a background session and frees the terminal (agent-view, "Send the session to the background"). Code Mode is experimental and off by default (`CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1`, code-mode page). | Workers already start as background sessions with `claude --bg` (`skills/master/scripts/worker.mjs:2445`); the master must stay in a visible pane. onscope never sets `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE` (grep: no hit), so the Code Mode part does not reach it at all. | 2.1.339 (Code Mode); `/background` itself since 2.1.2xx (agent-view history table) | **no** |
| 5 | **`/fork` in Code Mode** (2.1.339) | Copies the whole conversation into a new background session while the original goes on (agent-view, "Copy the session with /fork"). | `restart.mjs --fresh` starts a worker again from a handoff note and drops the old context on purpose (`skills/master/SKILL.md:~106`, brief's 150k rule); `--resume-same` already carries the context over. `/fork` copies the context, the opposite of `--fresh`, and the master would need to type it. | 2.1.339 (Code Mode) | **no** |

## Other items in the three changelogs that touch onscope

| # | Item (version) | Onscope step | Min version | Verdict |
|---|---|---|---|---|
| 6 | **Open sessions load newly installed plugins on their own** (2.1.339: "Changed open sessions to load newly installed plugins on their own, instead of asking or waiting for `/reload-plugins`"; 2.1.337 first improved plugins installed by `claude plugin install` in another terminal or by a SessionStart hook) | The "then `/reload-plugins`" step after a first install: `scripts/session-start.mjs:154` (update notice), `rules/rules.md:3` (`/reload-plugins` named as the one command the owner may type), `skills/master/SKILL.md:108` ("Other sessions reload by the owner's `/reload-plugins`"), `README.md:36`, and the "Run `/reload-plugins` or restart" line in each `docs/release-notes-*.md` that installs a plugin (for example `docs/release-notes-0.4.27.md:58-62`, which installs `qa`, `dev`, `product`). **Limit:** the docs still say an *updated* plugin shows "Plugin updated · Run /reload-plugins to apply" (discover-plugins, "Plugin updated"), so the update path keeps the step; only a new install loses it. | 2.1.339 | **simplify** (issue below) |
| 7 | `$.model.complete` / `$.model.stream` take `messages`, `tools` and `from` (2.1.339, mods) | The one model call in the repo, `mods/master-pane.tsx:1567` (a single haiku prompt for pairing questions). It sends one fresh prompt each time and repeats no prefix, so there is nothing to continue from a cache. | 2.1.339 | no |
| 8 | Fixed worktrees removed after work was just saved, or while a workflow ran in them (2.1.339); fixed worktree sessions refusing paths like `tests/eval` (2.1.337) | These are Claude Code's own clean-up and guard. Onscope's sweep and `--end` (`worker.mjs:473`, `:1919`, `:2785`) remove only clean, merged worktrees of registered repos with plain `git worktree remove`; Claude Code's fix does not cover that. | 2.1.337 / 2.1.339 | no |
| 9 | Changed permission prompts and questions to wait while a message is unsent; removed option previews from questions (2.1.339) | `skills/safety/SKILL.md:28-31` and `rules/master.md:12` use AskUserQuestion with a plain `confirm` line and no previews; the answers are pressed in the master pane, not typed over a draft. No change needed. | 2.1.339 | no |
| 10 | Warnings about hooks that edit tool input after auto mode's built-in safety check ends (2.1.339) | No onscope hook sets `updatedInput`; `scripts/skill-shell-guard.mjs:78` only reads another hook's result. | 2.1.339 | no |

**Summary.** One simplify (row 6). Everything else is no: the new features are either for surfaces onscope does
not run on (Desktop, cloud, Remote Control, Code Mode), or do the opposite of what a step does on purpose
(`/fork` against `--fresh`), or lack what the marketplace gives (updates, several plugins in one repo).

## Issues opened

- Row 6 (simplify): https://github.com/thedevper/onscope/issues/1056

No replace verdict, so no other issue. The spike itself closes #1050.
