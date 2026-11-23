---
name: dev-web
description: Build the browser side of a web app - pages, React components, routing, forms, data fetching from an API, SEO, page speed and accessibility - from the acceptance criteria in qa/requirements.md, test first, one vertical slice at a time; and fix the bug reports QA wrote in qa/bugs/. Use whenever the user asks to build, add or change a page, screen, layout, form, component or user flow of a web frontend (Next.js, React, Vite, Astro, SvelteKit, and the like), to fix how it looks or works on mobile, to make a slow page fast (LCP, INP, CLS), to set up a site's SEO (metadata, sitemap, robots.txt, AI search crawlers, llms.txt), or to fix a QA bug; ทำหน้า, แก้ layout, เพิ่มฟอร์ม, หน้าเว็บโหลดช้า, ทำ SEO, แก้บั๊กจาก QA. Not for a server endpoint, a database or a migration on their own.
---

# dev-web

Build the browser side of what was asked, proven by tests, in slices the user can see working. Server work (endpoints, the database, migrations) is the dev-backend role's, or the `api-design` and `database-migrations` skills'; deploy and hosting are the dev-ops role's. The scripts are at `${CLAUDE_PLUGIN_ROOT}/scripts/build.mjs`, run from the app's repo root; each prints JSON.

## 1. Know what "done" means

Read `qa/requirements.md` (format: [formats.md](../../formats.md)). Pick the acceptance criteria (`AC<n>.<m>`) this task covers and say them back in one line.
- **No file, or no criterion for this task:** ask the user what it must do, in their words, and turn the answer into criteria, one checkable sentence each. Write them into `qa/requirements.md` in the formats.md shape and build after their yes: the same file is what QA tests against, so a criterion left in your head is one QA cannot check.
- **Done when** every criterion you build has an id you can name in a test title.

## 2. Plan vertical slices

One slice = one criterion working through every layer it needs on the browser side (route, page, components, the call to the API), small enough to finish and show in one sitting. Order them so the first slice is the thinnest path that runs end to end. Write the list in your plan; build one at a time, never all of one layer first.

Facing a design question that reading cannot answer (how a flow feels, whether an API shape fits its caller, how a library behaves)? Build a throwaway prototype first: [discipline.md](references/discipline.md#prototype).

## 3. Each slice: test first at an agreed seam

1. Name the seam the test drives (a page flow, a component, a module's public function) and what it will and will not catch. Tell the user in one line when the seam is not obvious.
2. Write one failing test titled with the criterion: `AC1.2 booking shows a number`. Run it and see it fail for the right reason.
3. Write the least code that makes it pass. Run it green.
4. Refactor with the tests green, then the next test.

Done when the slice's criteria pass and the earlier tests still pass. How to pick seams, what to mock and what not: [discipline.md](references/discipline.md#tests). For the stack (Next.js and React, any other frontend, calling the API, build and preview), read [stacks.md](references/stacks.md) before the first slice that touches it. For robots.txt, AI crawlers, llms.txt, IndexNow or AI visibility, read [ai-search.md](references/ai-search.md) too. Each step there is tagged with its dated source in [research.md](references/research.md); open that only to check a step.

## 4. Shape the code

Keep modules deep: a small interface hiding real work. Put a new interface in only where a second implementation or a test seam needs it. The checks: [discipline.md](references/discipline.md#design).

## 5. Fix QA's bug reports

Run `build.mjs bugs`. Each open report (`qa/bugs/BUG-<n>-*.md`) names its broken criteria and a regression `test` that QA marked expected-to-fail (`test.fail`, `test.failing`, `xfail`, `todo`).
1. Read Steps, Expected and Actual; reproduce it by running that test with its mark removed, and see it fail.
2. Fix the app code until the test passes unmarked. Change only the mark: QA's assertions, titles and files stay as written, because the test is QA's statement of what was asked.
3. In the same commit set the report's `status: fixed`.
- A test you believe is wrong: leave its mark and its file as they are, and tell the user which line and why; QA decides.
- Done when `build.mjs bugs` shows `marked: false` for every bug you set `fixed`.

## 6. Finish

Run `build.mjs check`: it runs the repo's own lint, typecheck, build and test scripts from package.json. Done when it exits 0 with `"ok": true`; exit 3 means package.json has no test script, so add one first. A failing step is fixed in the code; the check, its config and the tests stay as strict as you found them. Name any step it reports `missing` in your summary. A build step marked `retried: "next-upgrade-nudge"` stopped once on Next.js's upgrade recommendation and ran again; its `nudge` field keeps what that stop said. When it names `SecurityFatalError`, it is Next's security advisory for the installed version: report it to the user in the summary, with its text, never pass over it. The upgrade itself is the security-release check's to judge, not a reason to run `next upgrade` on your own. The summary also carries the security-release check on a Next.js or React Server Components repo, and the evidence behind any page-speed claim ([stacks.md](references/stacks.md)).

Hand off to QA in one line: the PR, the criteria built (ids), the bugs set fixed. With qa-web installed, the user says "QA PR <n>".
