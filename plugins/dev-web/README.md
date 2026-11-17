# dev-web

A Claude Code plugin that builds the browser side of web apps the way a careful developer does (pages, components, routing, forms, data fetching from an API, SEO, page speed, accessibility): from the acceptance criteria, test first, one working slice at a time, and finished only when the repo's own checks pass. It is the builder beside [qa-web](../qa-web): both read the same requirements file, qa-web writes bug reports, dev-web fixes them.

It works alone. It needs no other plugin. Server work (endpoints, the database, migrations) is a separate role, dev-backend; deploy, hosting and monitoring are dev-ops.

## What it does

| Step | How |
|---|---|
| Know what "done" means | Reads the acceptance criteria in `qa/requirements.md`. With no file, it asks you for them and writes the file with you. |
| Vertical slices | Each criterion is built through every browser layer it needs (route, page, components, the API call), thinnest end-to-end path first. |
| Test first at agreed seams | It names the seam (page flow, component, module function) and what it misses, writes a failing test titled with the criterion id, then the least code to pass. |
| Deep modules | Small interfaces over real work; no interface with a single implementation unless it is a test seam. |
| Prototype | A throwaway `prototype/` branch answers a design question reading cannot, then the real slice starts from a test. |
| Stacks | Concrete steps for Next.js and React (security releases, Cache Components, hydration, bundle analysis), any other frontend (technical SEO, Core Web Vitals with the evidence named, accessibility, forms, mobile layout), AI search crawlers and llms.txt, calling an API, and build and preview. It reads the installed version's own docs first, and points to Next.js's own skills, `react-patterns` and `nextjs-turbopack` when you have them. |
| Fix QA's bugs | Reads `qa/bugs/`, fixes the code until QA's regression test passes, then removes only its expected-to-fail mark and sets `status: fixed`. |
| Finish | Runs the repo's own lint, typecheck, build and test scripts from `package.json`. |

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install dev-web@onscope
```

## Use

Say to Claude:
- "Build the booking page" / "ทำหน้า login"
- "Fix the layout on mobile" / "แก้ layout หน้าจองบนมือถือ"
- "Fix the open QA bugs"
- "Write the acceptance criteria for checkout, then build it"

When the work is in a PR, hand it to QA: with qa-web installed, say "QA PR 12".

## With onscope

dev-web works alone. With onscope installed too, an onscope master can start a builder worker with `--role dev-web`: [onscope-role.json](onscope-role.json) declares what that worker's brief gets (the skill and the rules in [onscope-role.md](onscope-role.md), the repo's own checks as a done-check that blocks, and review questions on SEO, page speed, accessibility, input validation and data states, and secrets in the client bundle). Without onscope the two files are never read.

## Files

- [formats.md](formats.md): the requirements file and the bug report it shares with qa-web (qa-web's format, version 1).
- `skills/dev-web/SKILL.md`: the build flow; `references/discipline.md` (tests, design, prototype) and `references/stacks.md` (Next.js and React, any frontend, calling the API, build and preview, each step tagged with its source) and `references/ai-search.md` (robots.txt for AI crawlers, llms.txt, IndexNow, measuring AI visibility, with what is measured and what is hype) and `references/research.md` (the dated, cited sources behind those steps; the SEO and AI search sources expire six months after reading), read when needed.
- `scripts/build.mjs`: `check` (the repo's lint, typecheck, build and test scripts, with its package manager) and `bugs` (QA's bug reports and whether each test is still marked to fail). Node's standard library only; `scripts/lib/formats.mjs` is a verbatim copy of qa-web's reader.
- `onscope-role.json`, `onscope-role.md`: the onscope role file and its rules, read only by onscope.

## License

MIT. The build discipline adapts ideas from [mattpocock/skills](https://github.com/mattpocock/skills) (MIT, Matt Pocock), and the stack steps take ideas from Addy Osmani's web-quality-skills (MIT), Chrome DevTools MCP and Chrome's modern-web-guidance (Apache-2.0) and Next.js's own docs and skills (MIT); see [CREDITS.md](CREDITS.md).
