# onscope: core and master

> Status (2026-11-07): step 1 (cut the core's imports of the master) shipped in #76; step 2 (the plugin split) is parked.

Design note for card D2 (2026-11-06). Design only: nothing in the plugin changes with this note.

## What onscope is

onscope is two products in one plugin today:

- **The core**: working rules, review, map (memory), safety, git, setup, recommend, research, persona,
  secret-scan, the safety-guard mod and the destination band. It runs in any Claude Code session, interactive or not,
  and needs only `node` and `sh`.
- **The master**: one session that hands repo work to background worker sessions, the master pane, the
  permission broker, restart, and the cmux / Terminal.app delivery code. It needs macOS, `claude --bg`,
  `ps`, `lsof`, `osascript` or cmux.

The master is built on the core (it uses the map's threads, the review skill, the rules and the safety
lines). The core should not need the master at all. Today it does in a few places, listed in 1.3.

## 1. Inventory

Sizes are non-blank lines, counted the way `scripts/budget-check.mjs` (B7) counts them, on `main` at 0.3.7.

### 1.1 Plugin parts

| Part | Item | Core | Master | Notes |
|---|---|:-:|:-:|---|
| Skill | `git` | ✓ | | |
| Skill | `map` (+ `map.mjs`, `store.mjs`, `scan.mjs`) | ✓ | | The `waiting_on_owner` set and `[อนุมัติ]` rules in `map.mjs` were built for the pane, but they are plain thread data and work without it. |
| Skill | `master` (+ `brief.md`, `worker.mjs`, `registry.mjs`, `restart.mjs`, `terminal.mjs`, `cmux.mjs`, `cmux-ids.mjs`) | | ✓ | |
| Skill | `persona` (+ `scripts/compose.mjs`) | ✓ | | |
| Skill | `recommend` (+ `catalog.json`, `scripts/recommend.mjs`, `scripts/install-command.mjs`) | ✓ | | |
| Skill | `research` | ✓ | | |
| Skill | `review` (+ `scripts/log.mjs`) | ✓ | | Text names "the master's checklist" and workers; the steps work without a master. |
| Skill | `safety` (+ `scripts/safety.mjs`, `safety-confirm.mjs`, `safety-lines.mjs`) | ✓ | | Knows about workers: see 1.3. |
| Skill | `setup` (+ `scripts/setup.mjs`) | ✓ | | Prints the master start line: see 1.3. |
| Agent | `review-lens` | ✓ | | Text names "the master's checklist". |
| Rules | `rules/rules.md` | ✓ | | Rule 11 names workers; the master's split rule (once rule 15) is `rules/master.md` rule 1. |
| Rules | `rules/master.md` | | ✓ | Injected only in a master session. |
| Output styles | `helper`, `owner`, `silent`, `teacher` | ✓ | | |
| Hook | `SessionStart` → `session-start.mjs` | ✓ | part | Rules + resume are core; the worker claim, master page and master-settings notes are master (1.3). |
| Hook | `SubagentStart` → `session-start.mjs --subagent` | ✓ | | |
| Hook | `UserPromptSubmit`, `PostToolUse`, `Stop`, `PreCompact`, `SessionEnd` → `journal.mjs` (async) | ✓ | | Autosave. |
| Hook | `PreToolUse` Bash → `secret-scan.mjs` (blocking) | ✓ | | |
| Hook | `PermissionRequest` * → `broker.mjs` (blocking, 610 s timeout) | | ✓ | Runs on **every** permission dialog of every session; it answers only sessions in `workers.json` and stays silent elsewhere. |
| Mod | `band.tsx` (destination band, 💾 mark) | ✓ | | |
| Mod | `safety-guard.tsx` | ✓ | | Guards switch files and `workers.json` (1.3); the rm-trash mod it came from was removed (#702). |
| Mod | `master-pane.tsx` | | ✓ | 2,732 lines; `ps`, `lsof`, cmux, Terminal.app. |
| Mod wiring | `mods/index.tsx` | ✓ | ✓ | Registers all three mods: the one hooks module a plugin may have. |
| Mod lib | `paths.ts`, `threads.ts`, `status.ts` | ✓ | ✓ | Shared by the band and the pane. `status.ts` orders `save` then `master` in one status line. |
| Mod lib | `events.ts`, `reports.ts`, `requests.ts`, `scope.ts`, `wake.ts`, `tools.ts`, `box.mjs` | | ✓ | |
| Script lib | `paths`, `io`, `lock`, `redact`, `time`, `quote` | ✓ | | Used by both parts. |
| Script lib | `caller.mjs`, `install.mjs`, `tools.mjs`, `master.mjs` | | ✓ | `caller` and `install` are imported by `session-start.mjs`, but only inside its master notes. `master.mjs` is imported by `setup.mjs`. |
| Script | `budget-check.mjs` | ✓ | ✓ | Dev tool, counts both. |
| Script | `shell-words.mjs` | ✓ | | Used by safety-guard, the kill and here-document guards and secret-scan. |

Totals: **core** 3,787 script lines and 661 mod lines; **master** 1,364 script lines and 3,177 mod lines
(B7 today: 5,151 / 3,838 against 5,000 / 2,600, both over and only warned). The master is 26% of the
script code and 83% of the mod code.

Tests: `broker*`, `master-*`, `restart`, `terminal`, `worker` and `tests/mods/master-pane.test.tsx` are
master only. `hooks`, `session-start`, `safety`, `setup`, `map`, `budget-check`, `isolation`, the eval
tests and a few others touch both. All of them already run on Linux in CI (`.github/workflows/test.yml`,
`ubuntu-latest`).

### 1.2 Data, all in `<config>/onscope/` (not `${CLAUDE_PLUGIN_DATA}`)

| Core | Master |
|---|---|
| `domains/` (map), `scan/`, `review-log.jsonl`, `recommend.json`, `setup-state.json`, `safety*.json` | `workers.json`, `broker.json`, `master-settings.json`, `worker-settings.json`, `briefs/`, `sessions/`, `queue/`, `pane-events.jsonl`, `incidents/` |

Because onscope keeps its own folder rather than `${CLAUDE_PLUGIN_DATA}` (which is keyed by plugin id and
deleted on uninstall [D5]), a split or rename moves no data.

### 1.3 Where one part reaches into the other (from `grep` of imports and file names, not guessed)

**Core → master** (each must go or change for the core to stand alone):

1. `scripts/session-start.mjs` dynamically imports `skills/master/scripts/registry.mjs` (`claimWorker`) on every session start.
2. `scripts/session-start.mjs` reads `rules/master.md` when `ONSCOPE_MASTER` is set (or, for a desktop master since #591, when `master-session.json` records this session with `desktop: true`), and reads `master-settings.json`, may spawn `skills/master/scripts/worker.mjs --master-settings`, and imports `lib/caller.mjs` and `lib/install.mjs` for that (`masterNotes`).
3. `scripts/setup.mjs` imports `scripts/lib/master.mjs` (`masterStartLine`) and prints the master start line. Since `secret-scan.mjs` loads `safety.mjs`, which loads `setup.mjs`, the blocking Bash hook loads this master module too (kept import-free on purpose).
4. `scripts/safety-confirm.mjs` reads `workers.json` and `sessions/<id>` (the marker name rule of `registry.mjs`) so that a yes typed in a master or worker session never confirms a switch. This is a **safety rule**, not plumbing: it has to stay in the core as long as a master can exist.
5. `mods/safety-guard.tsx` treats `workers.json` as a protected switch file, for the same reason.
6. `mods/index.tsx` registers `master-pane`.
7. `hooks/hooks.json` wires `PermissionRequest` to `broker.mjs` for every session.
8. Text only: `rules.md` (rule 11; old rule 15 moved to `rules/master.md` rule 1), `skills/review/SKILL.md`, `agents/review-lens.md`, `skills/safety/SKILL.md`, `skills/setup/SKILL.md`, and the README, which leads with the master.

**Master → core** (expected direction, but each is a relative path out of the master's folder):

- `skills/master/scripts/*` import `../../../scripts/lib/{paths,io,lock,time,caller,install,tools,master}.mjs` and `../../map/scripts/store.mjs`; `cmux.mjs` and `terminal.mjs` import `../../../mods/lib/box.mjs`.
- `mods/master-pane.tsx` imports `../scripts/lib/{master,time}.mjs` and `../skills/master/scripts/cmux-ids.mjs`; `mods/lib/{events,reports}.ts` import `scripts/lib/redact.mjs`; `mods/lib/requests.ts` imports `../safety-guard` (was `../rm-trash`); `mods/lib/tools.ts` imports `scripts/lib/install.mjs`.
- `master-settings.json` allows `map.mjs` and `worker.mjs` by their full cache paths (`plugins/cache/onscope/onscope/<version>/…`), rewritten on each update by `session-start.mjs`.

## 2. Options

What the current Claude Code plugin docs say, fetched 2026-11-06:

- [D1] `plugin.json` has `dependencies`: entries `"name"`, `"name@marketplace"` or `{name, marketplace, version}`; bare names resolve in the same marketplace. Installing a plugin "also installs and enables the plugin's declared dependencies at the same scope"; disabling a plugin that another enabled plugin still needs is refused. Version ranges (`^`, `~`, `>=`, `=`) resolve against git tags named `<plugin>--v<version>`, and "the dependent plugin is disabled if the installed version doesn't satisfy it". [manifest-reference#dependencies](https://code.claude.com/docs/en/plugins/manifest-reference.md#dependencies), [dependencies](https://code.claude.com/docs/en/plugins/dependencies.md), [install#plugins-with-dependencies](https://code.claude.com/docs/en/plugins/install.md#plugins-with-dependencies)
- [D2] A marketplace lists several plugins with relative sources such as `"./plugins/my-first-plugin"`, resolved from the marketplace root. "Files outside the plugin directory aren't copied, so when a script inside a copied plugin reads a path above the plugin root, such as `../shared`, it doesn't find them." Symlinks to files "elsewhere within the same marketplace" are dereferenced. [marketplace-reference](https://code.claude.com/docs/en/plugins/marketplace-reference.md#relative-path-plugin-source), [loading#paths-that-escape-the-plugin-directory](https://code.claude.com/docs/en/plugins/loading.md#paths-that-escape-the-plugin-directory), [host-marketplace#share-files-within-a-marketplace-with-symlinks](https://code.claude.com/docs/en/plugins/host-marketplace.md#share-files-within-a-marketplace-with-symlinks)
- [D3] A rename is migrated with the marketplace's `renames` map, which rewrites `enabledPlugins`; for a git marketplace the renamed plugin reports "not cached" until the user installs it once. A plugin removed without a rename "stays installed and reports `Plugin "<name>" not found in marketplace`". [host-marketplace#migrate-users-with-a-renames-map](https://code.claude.com/docs/en/plugins/host-marketplace.md#migrate-users-with-a-renames-map)
- [D4] No documented way to switch off one component (a hook, a skill) of an enabled plugin; switches are per plugin (`enabledPlugins`) or global (`disableAllHooks`). `userConfig` values reach the plugin as `${user_config.KEY}` / `CLAUDE_PLUGIN_OPTION_<KEY>`. [manifest-reference#user-configuration](https://code.claude.com/docs/en/plugins/manifest-reference.md#user-configuration), [mods/overview](https://code.claude.com/docs/en/plugins/mods/overview.md#turn-mods-on-or-off)
- [D5] `${CLAUDE_PLUGIN_DATA}` is `~/.claude/plugins/data/<id>/`, kept across updates and deleted on uninstall. [manifest-reference#environment-variables](https://code.claude.com/docs/en/plugins/manifest-reference.md#environment-variables)
- [D6] A plugin's `hooks/hooks.json` names one hooks module (`"modules": ["./register.js"]`), which exports `register(on, options)`. [mods/reference#files](https://code.claude.com/docs/en/plugins/mods/reference.md#files)

### (a) One plugin, master labelled experimental, with an off switch

Keep one plugin. The README and `plugin.json` say "master: experimental, macOS only". An onscope switch
(`/safety master off`, or a `userConfig` field) turns the master off: `session-start.mjs` skips the claim
and master notes, `broker.mjs` exits at once, the pane does not register `/master-pane`.

- **Cost:** small (one switch read in three places, tests for it). No install change.
- **Risks:** the switch has to be onscope's own [D4], so every master path needs a guard, and a missed one leaks master behaviour into "off". The broker hook still starts `node` on every permission dialog, and the core still loads master code (`registry.mjs`, `master.mjs`). B7 stays over budget. Publishing the core means publishing the master with it.
- **What breaks for an installed user:** nothing. Default on keeps today's behaviour.

### (b) Two plugins in one marketplace, master depends on core

The repo becomes a marketplace with `plugins/onscope/` (core) and `plugins/onscope-master/`. The master's
`plugin.json` declares `"dependencies": [{"name": "onscope", "version": "=<same>"}]` [D1].

- **Cost:** the biggest. Move files; cut the eight core → master links in 1.3 (the claim, master page and master notes move into a master `SessionStart` hook; the broker hook moves; `setup` stops printing the master line, which the master skill already writes; `index.tsx` loses the pane). Replace every `../../../scripts/lib` import in the master, because files outside a plugin are not copied [D2]: either symlinks inside the master that point at the core's files (dereferenced at install [D2]; fine for a macOS-only plugin) or a copy of the ~740 shared lines (`paths`, `io`, `lock`, `redact`, `time`, `quote`, map `store`). Tags gain `onscope--v<version>` and `onscope-master--v<version>` for the version range [D1]. Two `hooks.json`, one module each [D6]. Tests and CI split per plugin. About 1–2 worker days.
- **Risks:** two copies of `map.mjs` / `store.mjs` (core's and the master's symlinked copy) write the same store; the `=<same>` pin keeps them one version, and a mismatch disables the master rather than corrupting data [D1]. The master settings name both cache paths, and `session-start.mjs` must rewrite both. Safety rule 4 in 1.3 stays in the core as a documented data contract (`workers.json`, `sessions/`) in `docs/formats.md`, so a master that writes those files is honoured by a core that does not ship it.
- **What breaks for an installed user:** if the core keeps the name `onscope`, `onscope@onscope` stays enabled and nothing is renamed; the user loses the master until they install `onscope-master@onscope` (one command; the core comes along if missing [D1]). The skill becomes `/onscope-master:master` instead of `/onscope:master`. Renaming the core to `onscope-core` instead needs a `renames` entry and, for a GitHub marketplace, one reinstall by every user [D3]: a cost with no gain.

### (c) Keep as is, document only

Write "what onscope is" into the README (core first, master experimental, macOS) and leave the code.

- **Cost:** a README change.
- **Risks:** the core cannot go public without the master. Core-only users still run the broker hook and the master code at every start. The core → master links keep growing, since nothing stops them.
- **What breaks:** nothing.

## 3. Recommendation

**(b), in two steps, with the core keeping the name `onscope`.** (a) is the step on the way, not the end.

Why: the brief's goal is a core that can go public while the master stays experimental. Only (b) lets
the repo or marketplace ship one without the other, takes the master's per-session cost off core-only
users, and makes "core never imports master" a rule a test can check. (a) costs less but keeps the
coupling and the publish problem; (c) changes nothing that matters.

**Step 1 (inside one plugin, no install change):** cut the core → master links first.
Move the claim, master page and master notes out of `session-start.mjs` into `skills/master/scripts/`
(called from a second `SessionStart` entry), move the master start line out of `setup.mjs`, write the
`workers.json` / `sessions/` contract into `docs/formats.md`, and add a test that no file outside
`skills/master/`, `mods/master-pane.tsx`, `mods/lib/{events,reports,requests,scope,wake,tools}.ts` and
`scripts/broker.mjs` imports one of them. This is useful whether or not step 2 happens.

**Step 2 (the split):** layout `plugins/onscope/`, `plugins/onscope-master/`, marketplace at the repo
root, `rodu` entry unchanged; master `dependencies` pinned to the same version; shared libs reached by
symlinks inside `plugins/onscope-master/`; both plugins released together with one version.

### Migration on the developer's machine

1. **Settings:** `enabledPlugins` keeps `onscope@onscope`; add `onscope-master@onscope` by installing it (`claude plugin install onscope-master@onscope`, run by Claude). `/setup`'s safety lines are untouched (they belong to the core).
2. **Data folder:** none. Both plugins keep using `<config>/onscope/` (1.2); nothing moves to `${CLAUDE_PLUGIN_DATA}`, so uninstalling one plugin deletes nothing [D5].
3. **Master settings:** `master-settings.json` and `worker-settings.json` name `plugins/cache/onscope/onscope/<v>/skills/master/scripts/worker.mjs`; after the split it is `plugins/cache/onscope/onscope-master/<v>/…`. Run `worker.mjs --master-settings` from the new plugin once, then restart the master. The map allow-lines keep pointing at the core's `map.mjs`.
4. **Map data:** none. Threads, facts and the review log stay where they are; the format does not change.
5. **Briefs and docs:** `skills/master/brief.md`, `rules/master.md` and the README change `/onscope:master` to `/onscope-master:master`.
6. **Rollback:** uninstall `onscope-master` and reinstall the last one-plugin tag of `onscope`; the data is shared, so nothing is lost.

### Budgets per part (proposed; the owner sets them)

| # | Budget | Today (one plugin) | Core | Master |
|---|---|---|---|---|
| B1 | startup context | ≤ 4,500 tokens | ≤ 4,500 (unchanged) | +≤ 500 in a master session only |
| B2 | rules page | ≤ 6,000 chars | ≤ 6,000 | `rules/master.md` ≤ 1,500 |
| B3 | resume injection | ≤ 2,000 chars | ≤ 2,000 | – |
| B4 | hooks entries / blocking | ≤ 9 / ≤ 2 (9 / 2) | ≤ 8 / ≤ 1 (8 / 1) | ≤ 2 / ≤ 1 (SessionStart, PermissionRequest) |
| B5 | mods | ≤ 4 (3) | ≤ 3 (2) | ≤ 1 (1) |
| B6 | skills | ≤ 12 (9) | ≤ 10 (8) | ≤ 2 (1) |
| B7 | script / mod lines | ≤ 5,000 / ≤ 2,600 (5,151 / 3,838) | ≤ 4,000 / ≤ 800 (3,787 / 661) | ≤ 1,600 / ≤ 3,300 (1,364 / 3,177) |

The core fits its budget today with room to spare; the master's mod budget only states where it is.

## 4. "Ready to go public" for the core

| Check | State on 2026-11-06 |
|---|---|
| No private data in history: identities | ✅ all 454 commits on every branch are author and committer `TheDevper <noreply>`. |
| No private data in history: words | ✅ 0 hits for the private-data guard's own term list across every commit's message and patch, file paths and the current tree. Not checked: a secret scanner (gitleaks or similar) over the history. |
| Old leaky history out of reach | ✅ rewritten on 2026-11-03; the old one is a separate private, archived repo that is never published. |
| Core stands alone | ⬜ the eight links in 1.3 (step 1). |
| Installs on a fresh machine | ⬜ not checked: install the core from the marketplace under an empty `CLAUDE_CONFIG_DIR` on macOS and Linux, run `/setup`, start a session, check rules, band and resume. |
| Tests on Linux | ✅ the full suite runs on `ubuntu-latest` in CI on every PR. ⬜ a core-only run, and the claim "any OS": Windows is not tested, and the `PreToolUse` hook needs `sh`. |
| README | ⬜ today it leads with the master. A core README: what it is, install, `/setup`, what each skill does, budgets, the master as a separate experimental plugin. |
| Licence and credits | ✅ MIT `LICENSE`, `CREDITS.md`. |
| Release notes and docs free of private names | ⬜ re-read `docs/release-notes-*`, `evals/RESULTS-*`, `docs/spikes/` and `.onscope/parked.md` once by eye before the switch (the term scan found nothing; a name the list misses would still pass). |
| Repo visibility | ⬜ private today. Making it public is the owner's call and an outward step (rule 2). |

## Decisions (owner, 2026-11-06)

- **Q1 → (b) in two steps:** step 1 cuts the core → master links inside one plugin, then step 2 splits the plugins.
- **Q2 → the core keeps the name `onscope`:** no rename, no migration of `enabledPlugins`.
