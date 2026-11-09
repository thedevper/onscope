# onscope 0.3.28 release notes

**A small release after 0.3.27 with one fix (#182).** The master no longer names one onscope version in its
settings and commands, so a master opened again after a plugin update keeps working: a cmux restore, open master
or a manual resume all run the installed onscope's scripts. The master's next session start after updating
rewrites its settings once to the new names; nothing to do by hand. The worker brief and the rules wording did
not change, so no `--rebrief` is needed. The master skill gained one line naming the new worker command.

PRs in this release: #182 (plus a board sync of the parked cards, #183).

## What you will notice
- **The master survives an update (#182).** The master settings and the worker command used to name
  `plugins/cache/<marketplace>/onscope/<version>/…`, which went stale on every update: the new version refused the
  settings file, and a command still pointing at the old folder (which stays in the cache) would have run old
  code. Now `worker.mjs --master-settings` writes `<onscope data>/bin/worker.mjs` and `<onscope data>/bin/map.mjs`,
  copies of a small `shim.mjs`, and the settings and the printed worker command name those copies. At each call
  a shim looks up the installed onscope in Claude Code's `<config>/plugins/installed_plugins.json` (user installs
  first), accepts only an install folder inside `<config>/plugins`, and runs that version's `worker.mjs` or
  `map.mjs` (only those two scripts) in its own process, with the same arguments, exit status and signals. When
  onscope is not installed it prints one line and runs nothing.
- **An old version folder refuses (#182).** A `worker.mjs` run from an older version folder still in the cache
  refuses and names the shim to run instead, both in a master and for `--master-settings`. An older master's
  session start leaves newer settings and shims alone instead of writing its older shims over them.
- **One rewrite after updating (#182).** Settings from 0.3.27 and earlier name one version's scripts; the
  master's next session start rewrites them once to the shims (and rewrites shims that differ from its own).
  `restart.mjs --self` uses the shim's lookup to find the installed version.
- **Same permissions (#182).** The allow rules are the same four as before; they now name the shims instead of
  a versioned path. They are not widened.

## Why
- **#182:** after a plugin update the master's settings and commands still named the previous version's folder,
  so reopening the master failed or would have run old code.

## Checks
- `npm test` (node and mod suites) passes on the release commit; see the PR for counts. GitHub CI is off for
  this repo until 2026-12-01, so a local `npm test` stands in for it.
- #182: before/after probes (settings written with one version, then the install record moved to the next);
  new tests cover the settings naming the shims, the installed version running, an old folder refused, the
  not-installed and wrong-name cases, a linked data folder, a signal passed through and an out-of-date shim
  rewritten.
- **Golden suite: not run for this release.** It has one behaviour change, in the master scripts, which no
  golden case loads; the release policy runs the full suite when a release holds two or more behaviour changes.
