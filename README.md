# onscope

**Run work across many repos from one Claude Code session, and never lose track of it.**

onscope is a Claude Code plugin for people who keep several sessions busy at once. One **master** session hands work to **worker** sessions, one per repo, and says in its chat every question and approval waiting for you, which you answer by typing there. `/master-pane` opens a pane beside the chat with every worker and one-key answers. Every session gets the same short page of working rules, safety lines in your own settings (no spending, no production changes, deletes go to the Trash), autosaved memory per domain, and a review at the end of every change.

## Why onscope

The Anthropic Institute's study of what 490,074 Claude users want from AI ([What half a million people want from AI](https://institute.anthropic.com/your-thoughts-on-ai/analysis/), 2026-12-10) shaped two choices:

- **People worry about AI outpacing human control.** Workers ask before money, production changes, permanent deletes and sending anything other people will see or your code and data to an outside service; only your own message lifts one of those lines. Workers run in their own git worktrees, not in your open sessions.
- **Reviewing AI-written code is a burden.** Every change gets a review sized from its diff, each check's outcome is logged so a check that never catches anything is cut, and a worker must say what failed or was skipped.

onscope does not make AI correct. It keeps what AI did visible and the final yes with you.

## Goals

1. **Finish inside the scope.** The master drives its workers to finish what was agreed, and no more.
2. **The right tools.** It picks the tools that make the work come out efficient.
3. **A thinking partner.** It finds something better than what was asked, and says so.
4. **Light on tokens.** Tokens are spent only where they pay off (budgets B1-B7).
5. **Wise with your machine.** No stray processes: `npm test` fails when a test leaves one running.

## What you get

- **Master and workers.** Say "split this across the repos" in the master; it starts a worker session for each repo in its own git worktree, gives each a brief with its destination, and closes the loop when each one reports. Workers run on Sonnet unless the work is risky. The master chat stays quiet: it speaks only for an approval, a question or one summary when a batch is done.
- **The master pane,** opened with `/master-pane`. Counters, a board of workers with each one's latest message, quota meters, and the questions and approvals waiting for you, each one a key press away. At 60 columns or fewer (a phone) it switches to a short layout.
- **Safety lines, not prompts.** Commits and plain pushes run freely, money and production need your own words, and `/setup` adds a rule that denies a plain `rm`, so files go to the Trash. Hooks also refuse a `pkill` that would reach another Claude Code session and a secret in a command.
- **Memory that follows the work.** Each domain keeps its threads, decisions, open questions and facts with expiry dates. A new session says where work stopped, then waits; the master goes on from its own thread or handoff.
- **Role plugins, each usable alone.** qa, dev, dev-ops and product, plus optional orca-bridge (opens the master in the [Orca](https://github.com/stablyai/orca) app) and gemini-review (a second opinion on a diff). A worker started with `--role` gets the role's rules, done-check and review questions. qa, dev and product read the requirements in `qa/requirements.md`, and a project may split them into `qa/requirements/*.md`, read together with it.
- **A morning report.** `morning-report.mjs` writes what got stuck since the last report, with no model call; a launchd job at 07:30 is provided and you install it.
- **Output styles.** `owner`, `silent`, `helper` and `teacher`: pick one with `/output-style onscope:<name>` or `/config` → Output style; for every project, set `"outputStyle": "onscope:<name>"` in `~/.claude/settings.json` (a project's own settings win).
- **Quiet tool calls.** Each tool call is one dim line with its output hidden; ctrl+o shows everything, and `/compact-tools off` brings the full rows back.
- **Review that tunes itself.** The `review` skill picks a depth from the diff (0 self-check, 1 quick, 2 deep), fixes real findings in your own change, only reports on someone else's, logs every outcome, and never blocks.

## Lessons from real incidents

onscope runs a dozen repos at once every day, and each failure becomes a fix with a test. For example:

- Workers are told the master by a fixed name (`onscope-master`), so a restarted master still receives their reports.
- A worker's done report is marked received by the master, and the worker stays in the done lane until you close it, so work never vanishes from view.
- Questions go into the worker's thread, not the chat, and the master says each in its chat with the words to type; the pane, when open, shows them with answer buttons.

The full history is in the [release notes](docs/).

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install onscope@onscope
```

Needs Claude Code 2.1.332 or later (the `PreSkillShellCommand` hook). macOS and Linux are supported; CI runs the suite on Ubuntu for every pull request, and on macOS only when run by hand. Windows is not supported. [What works there and what does not](docs/windows.md).

## /setup

A plugin cannot ship permission rules, so `/setup` writes them into your own `settings.json`. Ask Claude to "set up onscope"; it shows the exact diff first and writes only after your yes. It writes only what has an effect in your permission mode, and never sets or changes that mode:

- **Always, and in every mode:** a deny rule for a plain `rm`. It does not see `/bin/rm` or `sh -c "rm …"`. It also asks before every `claude plugin install`, `claude plugin marketplace add` and the `git clone -q --` that onscope's recommend command prints, and before a change of an onscope safety switch.
- **Only if you say yes to them, and only where auto mode can run:** three auto-mode texts. Money and production wait for your own yes (`FULL CONTROL <project>` covers production for a project), and nobody else's uncommitted work is swept up.

Beside the diff it prints what already protects you: the mode, onscope's hooks, your safety switches and how workers' requests are approved. A re-run takes out rules an older `/setup` added and no longer writes, never one you had yourself. A `permissions.defaultMode` of `auto` that an older `/setup` set stays, and the run says so. It keeps every key it does not manage, and on its first run keeps your original file as `settings.json.onscope-backup`. A force push stays blocked, and a worker's push to main, a tag or another branch waits for your answer at the master.

The rules stay in your settings if you remove the plugin; delete them by hand or restore the backup. onscope's own data lives in `onscope/` in the config dir; delete that folder to remove it.

## Hand work off from any session

In any interactive session say what you want, for example "fix the refund bug in the shop repo and add a report page". The session hands the work to workers and answers for them in the same chat; a small task it still does itself. This works in a terminal and in a desktop app chat (with no pane there). `/clear` keeps the workers, and when a chat has ended, another takes its work over on your order, "take over (id)". Each order is kept in one job list for all your projects, and a worker waits to start until the machine has free memory and CPU. Where a user can try the change, the start asks for a QA worker, and once 3 merged jobs of the repo are on record it says an expected time. Claude Code may ask once whether Claude may use the `onscope:master` skill: pick "don't ask again" there and the everyday worker commands run without a question. The ones with a wide effect, such as the go for a merge, still ask. Each worker a start launches runs in `bypassPermissions`, whatever mode the session is in: it works without asking, and what still comes to this chat is a merge on GitHub, a push your push setting does not allow, and its questions before money, production, a permanent delete or sending to others. The master below adds the pane.

## Start the master

1. Open Claude Code in a project folder of its own, not your home folder (for example `~/work/master-session`).
2. Say "open the master" (or type `/onscope:master`).
3. A new cmux workspace (else a Terminal window) opens with a session named `onscope-master`. Work from there.

**Quiet hours** (off by default). A worker's approval request waits up to 10 minutes and is then denied, so at night it times out unseen. Set `"quietHours": "00:00-08:00"` in `<config>/onscope/broker.json` (local time, `"off"` turns it off) and a request inside the window is parked in the worker's thread, asked again after it, and listed in the morning report. It approves nothing.

## Review

At the end of a code change the `review` skill runs the bundled reviewers and onscope's review-lens. A worker fixes every true defect of its own change before the pull request is ready, and a code pull request carries a table of what was tried. For a second opinion from Google Gemini, install the optional plugin (needs the Antigravity CLI `agy` signed in once; installing it is the yes, and it sends the diff to Google):

```
/plugin install gemini-review@onscope
```

## Other authors' skills

onscope ships only its own skills. Others are installed from their own source, and only after your yes. The full list is in [docs/recommended.md](docs/recommended.md).

How long your yes to a merge counts, and when you are asked again: [docs/approvals.md](docs/approvals.md). Where a merge deploys, the master asks before the work whether the finished PR ships when done or waits for your word.

## Development

`npm test` (Node 22 or newer) runs the tests under a throwaway HOME and config dir, and fails if a test writes the onscope data folder or leaves a process running. For one file: `node --import ./tests/lib/preload.mjs --test tests/<name>.test.mjs`. `claude plugin validate .` checks the manifests; `node scripts/budget-check.mjs` prints the budget table (`npm run budgets` also measures B1, about $0.01-0.02 per run). File formats are in [docs/formats.md](docs/formats.md). `docs/recommended.md` is kept by hand; a test pins it to the catalogs.

MIT licensed. Borrowed ideas are credited in [CREDITS.md](CREDITS.md).
