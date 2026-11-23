# Research behind the qa-app practices

Read this only to check why a practice in the skill, the agents, `heuristics.md` or the scripts says what it says, or
when a source may have moved on. Each line is a practice with its source and the day it was read. Every practice that
came from outside qa-app names its line here by its tag, for example `[R-maestro-1]`. Sources without a licence that
allows copying are used for ideas only, in our own words; see `CREDITS.md`. Re-check a line older than about a year,
or any line whose tool's major version has changed since, before relying on it.

## Maestro (cli 2.12.1, read 2026-11-19)
- **[R-maestro-1]** `assertScreenshot` compares the screen (or a `cropOn` part of it) with a reference image whose
  path is resolved from the flow's folder, with a `thresholdPercentage`; it fails when the reference is missing or
  its size differs. There is no record mode: a reference is made with `takeScreenshot` (same `cropOn`) and copied
  from the run's output folder. — https://docs.maestro.dev/reference/commands-available/assertscreenshot,
  https://docs.maestro.dev/reference/commands-available/takescreenshot
- **[R-maestro-2]** `maestro test <files…> --format junit --output <file> --test-output-dir <dir>` runs the named flows
  and writes a JUnit report and the screenshots and logs of each flow; `--device <udid>` picks the simulator; `-e
  KEY=value` passes a variable. — https://docs.maestro.dev/maestro-cli/maestro-cli-commands-and-options,
  https://docs.maestro.dev/maestro-flows/workspace-management/test-reports-and-artifacts
- **[R-maestro-3]** Flows carry `tags`, and a workspace's `config.yaml` is not a flow. —
  https://docs.maestro.dev/maestro-flows/workspace-management/test-discovery-and-tags
- **[R-maestro-4]** `MAESTRO_CLI_NO_ANALYTICS=1` turns the CLI's usage analytics off. Maestro needs Java 17 or newer
  (since 2.0.0) and runs on the iOS Simulator, not yet on a physical iPhone (2.11.0 changelog). —
  https://docs.maestro.dev (environment variables), https://github.com/mobile-dev-inc/Maestro/blob/main/CHANGELOG.md

## Drivers (read 2026-11-19)
- **[R-agentdevice-1]** agent-device drives a simulator from the shell by accessibility-tree refs (`snapshot -i`,
  `press @e2 --settle`, `fill`), takes screenshots and video, and records a replay that it exports as a Maestro
  flow; refs hold only for the latest output. It says to use a test framework for stable suites. —
  https://github.com/callstack/agent-device, https://agent-device.dev/docs/commands,
  https://agent-device.dev/docs/replay-e2e
- **[R-mobilemcp-1]** mobile-mcp sends usage telemetry unless `MOBILEMCP_DISABLE_TELEMETRY=1` is set. —
  https://github.com/mobile-next/mobile-mcp

## Agentic mobile QA (read 2026-11-19)
- **[R-yewo-1]** When the evidence is not enough, the verdict is `unverified`, never a pass. —
  https://github.com/yewohq/yewo
- **[R-yewo-2]** A separate auditor judges each run from its evidence, apart from the agent that drove the app. —
  https://github.com/yewohq/yewo
- **[R-auitest-1]** Keeping the interaction apart from the verification of what it shows raises recall and lowers
  false positives (90% recall, 4.5% false positives in its study). — https://github.com/bz-lab/AUITestAgent
- **[R-kit-1]** The QA role never edits the app's code; it reports. — https://github.com/ovkainara/maestro-claude-qa-kit
- **[R-kit-2]** The report lists what was not tested. — https://github.com/ovkainara/maestro-claude-qa-kit
- **[R-swipium-1]** Ask before a step with side effects outside the app. — https://github.com/GeroPalombo/swipium
- **[R-autonom-1]** An action budget per exploration, and Maestro flows in and out. — https://github.com/aiatsuk/autonom
- **[R-testland-1]** Pick the driver and build from the project's own files. — https://github.com/testland/qa
  (qa-mobile)
- **[R-qaos-1]** Coverage-guided exploration: go where no screen has been visited yet. —
  https://github.com/schmidi000/qaos-monkey

## Accessibility (read 2026-11-19)
- **[R-a11y-1]** Apple's accessibility audits (`performAccessibilityAudit()`, iOS 17+: contrast, Dynamic Type, hit
  region, element description) run inside the app's UI test target; from outside, QA has the accessibility tree
  and screenshots. —
  https://developer.apple.com/documentation/accessibility/performing-accessibility-audits-for-your-app
- **[R-a11y-2]** A tap target is at least 44×44 points on iOS. —
  https://developer.apple.com/design/human-interface-guidelines/accessibility

## Feature map (read 2026-11-23)
- **[R-pstack-1]** pstack's verification map keeps, in the app's repo, one entry per feature with how a user gets to
  it, its preconditions and its traps, read before driving the app and updated by whoever finds it wrong; an
  unreachable path is reported with the step tried, never passed by another way. Ideas only, in our own words: we
  keep navigation alone (no expected results), and a lost path is a finding of its own. —
  https://github.com/cursor/plugins/tree/main/pstack/skills/create-verification-skill (2026-07-30); talk: Lauren
  Tan, "All Code Is Slop (Except Mine)", AI Engineer Code Summit, November 2026
