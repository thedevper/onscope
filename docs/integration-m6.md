# M6 integration: changes to shared files

M6 cannot edit these files, so the integrator applies each change below as written. Each one
says which file it touches and why.

## 1. Move projectRoot into scripts/lib/paths.mjs

`scripts/project-root.mjs` holds the one root rule used by `scripts/recommend.mjs` and
`scripts/compose.mjs`:
- the nearest folder holding `.git`;
- the walk stops below HOME, so a dotfiles repo at HOME is never the project;
- an explicit `--dir` wins when no `.git` is found;
- HOME itself, or a symlink to it, is refused (compared by realpath).

Steps:
1. Append the body of `scripts/project-root.mjs` (the `real` helper and `projectRoot`, both
   exported) to `scripts/lib/paths.mjs`. Merge its imports into the ones already there:
   `existsSync, realpathSync` from `node:fs`; `homedir` from `node:os` (already imported);
   `dirname, join, resolve` from `node:path` (already imported).
2. In `scripts/recommend.mjs`, replace
   `import { projectRoot, real } from './project-root.mjs';` with nothing, and change
   `import { configDir, dataDir, pluginRoot } from './lib/paths.mjs';` to
   `import { configDir, dataDir, pluginRoot, projectRoot, real } from './lib/paths.mjs';`.
3. In `scripts/compose.mjs`, replace `import { projectRoot } from './project-root.mjs';` with
   nothing, and change `import { configDir } from './lib/paths.mjs';` to
   `import { configDir, projectRoot } from './lib/paths.mjs';`.
4. Delete `scripts/project-root.mjs`. Then run `npm test`: the tests in `tests/recommend.test.mjs`
   and `tests/persona.test.mjs` cover the rule through both entrypoints.

## 2. scripts/setup.mjs: installs always go through the permission dialog

`recommend.mjs answer <name> yes` is typed by the model, so a recorded yes is a reminder of what
the user said, not consent. The consent is the user's own reply in chat. These ask rules make
every install the recommend command prints stop at Claude Code's own permission dialog, in auto
mode too. Per https://code.claude.com/docs/en/permissions, ask rules apply to every subcommand,
including one inside a subshell such as the `( … )` the command prints.

The `git clone` rule is narrow on purpose. It matches only the form onscope prints,
`git clone -q -- '<source>' "$d"`, so an ordinary `git clone <url>` is not caught.

In `scripts/setup.mjs`, after `const PUSH_ASK = 'Bash(git push *)';` add:

```js
// Every install recommend.mjs prints goes through the native permission dialog: a recorded
// yes is typed by the model, so it is a reminder, not consent. The git clone rule matches only
// the form recommend prints (`git clone -q -- <source> "$d"`), not an ordinary clone.
const INSTALL_ASK = ['Bash(claude plugin install *)', 'Bash(claude plugin marketplace add *)', 'Bash(git clone -q -- *)'];
```

Then change the three `'permissions.ask'` lines:

```js
// in MANAGED
  'permissions.ask': [PUSH_ASK, ...INSTALL_ASK],
// in PRESETS.default
    'permissions.ask': [PUSH_ASK, ...INSTALL_ASK],
// in PRESETS.owner
    'permissions.ask': [...INSTALL_ASK],
```

Add to `tests/setup.test.mjs`, which is integrator-owned, using its existing helpers: both
presets' written `permissions.ask` contains all three `INSTALL_ASK` entries.

Known limit, from the same docs page: a Bash rule matches the command text Claude writes, not
the program, so `sh -c 'claude plugin install …'` is not caught. These rules cover the commands
recommend prints. They are not a security boundary.

In `README.md`, section "/setup", append to the paragraph that starts "It also adds auto-mode
rules":

> It also asks before every `claude plugin install`, `claude plugin marketplace add` and the `git clone -q --` that onscope's recommend command prints, so a skill or plugin by another author is installed only through Claude Code's own permission dialog.

## 3. skills/setup/SKILL.md: step 5, the recommended-skills offer

Insert after step 4:

```
5. **Offer the recommended skills, once.** Skip this if the user said no at step 3. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/recommend.mjs" list --scope user`. In one message, show its lines as a numbered list, say these are other authors' skills installed from their own source under their own licence (unmodified, except that onscope adds one `.onscope-source` file to each skill folder), and ask one multi-select question: which to install (numbers or names, or "none").
   - Record every answer at once: `recommend.mjs answer <name> yes --global` for each item picked, `recommend.mjs answer <name> no --global` for each item not picked. You type these commands, so the record is a reminder of what the user said, not consent: the consent is the user's own reply.
   - Install only after that yes, in the user's own reply: for each yes item, print the command with `recommend.mjs command <name>` (it refuses an item without a recorded yes), show it, and run it as printed. Claude Code's permission dialog asks once more for each install (the ask rules from step 2).
   - Report in one line: installed (new skills need a restart), skipped (already installed by onscope, or a folder of that name exists that onscope did not install: rename or remove it to install), or declined.
```

Why a numbered list and not the AskUserQuestion tool: there are 12 everywhere items, and that
tool holds at most 4 options per question.

## 4. README.md: "Recommended, not carried"

Insert between the "rodu" and "Development" sections the exact output of
`node scripts/recommend.mjs readme`, with a blank line before and after. At this commit it is:

```markdown
<!-- recommend:start -->
## Recommended, not carried

onscope ships only its own skills. These skills and plugins by other authors are offered by /setup and the recommend skill. Each is installed from its own source, under its own licence, and only after you say yes. Plugins install unmodified; a skill install is unmodified except for one added .onscope-source file that records its source and commit. This list is generated from skills/recommend/catalog.json by `node scripts/recommend.mjs readme`.

- [context7](https://github.com/upstash/context7) (MIT, everywhere): Current, version-specific library docs looked up before code uses an API.
- [rodu](https://github.com/thedevper/rodu) (Apache-2.0, everywhere): Backlog cards for the ideas parked outside the current task.
- [frontend-design](https://github.com/anthropics/claude-plugins-official) (Apache-2.0, everywhere): Distinctive, production-grade web UI instead of generic layouts.
- [golang-samber](https://github.com/samber/cc-skills-golang) (MIT, everywhere): Go concurrency and testing patterns (golang-concurrency, golang-testing).
- [golang-eduardo](https://github.com/eduardo-sl/go-agent-skills) (MIT, everywhere): Go error handling and observability (go-error-handling, go-observability).
- [ecc-go](https://github.com/affaan-m/ECC) (MIT, everywhere): Idiomatic Go structure and conventions (golang-patterns).
- [ecc-web](https://github.com/affaan-m/ECC) (MIT, everywhere): React and Next.js patterns (react-patterns, nextjs-turbopack).
- [ecc-backend](https://github.com/affaan-m/ECC) (MIT, everywhere): REST API design, safe database migrations and Postgres patterns.
- [ecc-terminal-ops](https://github.com/affaan-m/ECC) (MIT, everywhere): Running commands and fixing CI failures with proof of what ran.
- [ecc-council](https://github.com/affaan-m/ECC) (MIT, everywhere): Weighing a hard decision from several independent viewpoints.
- [prompt-master](https://github.com/nidhinjs/prompt-master) (MIT, everywhere): Writing and tightening prompts for AI tools.
- [nothing-design](https://github.com/dominikmartn/nothing-design-skill) (MIT, everywhere): Monochrome, typographic UI in the Nothing design language.
- [pm-product-on-purpose](https://github.com/product-on-purpose/pm-skills) (Apache-2.0, per project): PRDs, experiment design, OKRs and lean canvas.
- [pm-wondelai](https://github.com/wondelai/skills) (MIT, per project): Customer discovery: Mom Test, jobs to be done, continuous discovery, pricing.
- [map-user-flow](https://github.com/forsvn-labs/meta-skills) (MIT, per project): Mapping user flows screen by screen.
- [ddd](https://github.com/svngoku/coding-agents-skills) (MIT, per project): Domain-driven design: bounded contexts, aggregates, ubiquitous language.
- [marketing-skills](https://github.com/coreyhaines31/marketingskills) (MIT, per project): Marketing work: copy, SEO, CRO, launches, email and ads.
- [vercel](https://github.com/vercel/vercel-plugin) (Apache-2.0, per project): Deploying and configuring apps on Vercel.
- [slidev](https://github.com/rhuss/cc-slidev) (MIT, per project): Slide decks written in Markdown with Slidev.
- [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) (MIT, per project): UI design systems: styles, palettes, font pairings, UX checks.
<!-- recommend:end -->
```

Regenerate it with the same command whenever `skills/recommend/catalog.json` changes. The test
in section 5 fails until it matches.

## 5. tests/recommend-readme.test.mjs (new, add together with section 4)

It fails until the README holds the section, so add it in the same commit as section 4.

```js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

test('the README "Recommended, not carried" section matches the catalog', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const section = /<!-- recommend:start -->[\s\S]*?<!-- recommend:end -->/.exec(readme)?.[0];
  assert.ok(section, 'README has the recommend section');
  const res = run('scripts/recommend.mjs', { args: ['readme'], env: { HOME: tempDir() } });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(section, res.stdout.trim(), 'regenerate it with: node scripts/recommend.mjs readme');
});
```
