# Web: the browser side

Scope: the browser side only (routes, pages, components, the calls to the API). Server work (a new endpoint, its rules, the database, a migration) is the backend surface's, or the `api-design` and `database-migrations` skills'; deploy, hosting and monitoring are the dev-ops role's. Call the API as it is; a slice that needs it changed names the change in its plan and builds against it once it exists. Skills to use when installed: `react-patterns`, `nextjs-turbopack`, `frontend-design`.

Scripts: `${CLAUDE_PLUGIN_ROOT}/scripts/build.mjs`, run from the app's repo root; each prints JSON.

1. `build.mjs bugs` lists QA's open reports (`qa/bugs/BUG-<n>-*.md`) and whether each regression test is still marked expected-to-fail; a bug you set `fixed` must show `marked: false`.
2. `build.mjs check` runs the repo's own lint, typecheck, build and test scripts from package.json. Exit 0 with `"ok": true` is done; 1 means a step failed; 2 means no package.json; 3 means package.json has no test script, so add one first. A failing step is fixed in the code; the check, its config and the tests stay as strict as you found them. Name any step it reports `missing` in your summary.
3. A build step marked `retried: "next-upgrade-nudge"` stopped once on Next.js's upgrade recommendation and ran again; its `nudge` field keeps what that stop said. When it names `SecurityFatalError`, it is Next's security advisory for the installed version: report it to the user in the summary, with its text, never pass over it. The upgrade itself is the security-release check's to judge, not a reason to run `next upgrade` on your own.

Read [web-ai-search.md](web-ai-search.md) too when the task touches robots.txt, AI crawlers, llms.txt, IndexNow or AI visibility. Each step on this page and there is tagged with its dated source in [web-research.md](web-research.md); open that only to check a step.

The summary carries the security-release check on a Next.js or React Server Components repo, and the evidence behind any page-speed claim (both below). Hand off to QA in one line: the PR, the criteria built (ids), the bugs set fixed. With qa-web installed, the user says "QA PR <n>".

## Review questions (web)

1. SEO, only for pages served without sign-in: does each new or changed page have its own title, meta description and one h1, its content in the server HTML, an absolute self-referencing canonical (Next.js: metadataBase) and no noindex, neither changed by JavaScript, a real 404 or 5xx on missing or failing pages, a sitemap with a true lastmod and no priority or changefreq, and no FAQ or HowTo markup?
2. Page speed and Core Web Vitals: does the change keep LCP at 2.5 s or less, INP at 200 ms or less and CLS at 0.1 or less, with images sized (width and height), the largest image never lazy and given fetchpriority high, the rest lazy below the first screen, no new render-blocking script and no large library added to the client bundle?
3. Accessibility: under WCAG 2.2 AA, do new controls use native elements with a visible label or name, work by keyboard with a visible focus ring that a sticky header never hides, have tap targets of at least 24 by 24 px, meet AA contrast, and show form errors as text next to their field, announced?
4. Input and data from the API: is input from the user validated in the browser before it is sent (required fields, formats, lengths, the error next to its field, one submit per click), and does every page that fetches data show a loading, an empty and an error state instead of a blank or a crash?
5. Secrets in the client bundle: is there no secret in client code: no key, token or database URL in a NEXT_PUBLIC_, VITE_ or PUBLIC_ variable, a client component, the built JavaScript, a committed .env or a log line, with every secret read only on the server?

## Stack steps

Read the repo's `package.json` first: the framework and its major version decide which of these apply. Where a named skill is installed, use it for the depth this page leaves out. Read `web-research.md` also when the installed major version is newer than the one researched.

For an API you are unsure of in the installed version, read that version's own docs before writing the call, in this order: the docs inside the installed package (Next.js 16.2+ ships them in `node_modules/next/dist/docs/`, and `next dev` 16.3+ keeps an `AGENTS.md` block pointing there), then the stack's official docs server or CLI (below), then context7 when connected, then a web search. [R-next-16] [R-tool-1] [R-tool-2]

## Next.js (App Router) and React
Researched on Next.js 16.4 and React 19.3 [R-next-1] [R-react-3]. Skills when installed: Next.js's own skills (`next-cache-components-adoption`, `next-bundle-optimizer`, `next-dev-loop`), `react-patterns` (hooks, server/client boundaries, Suspense, forms), `nextjs-turbopack` (Next 16+, dev server, `proxy.ts`).
- **Security releases first.** Read the installed `next` version (`node_modules/next/package.json`). Next.js patches only its Active and Maintenance LTS lines (16.4 and 15.5 when researched; read the support policy for the current ones): on a line outside them, or behind the line's latest security release (the ones known are in [R-next-19]; check for a newer one and for a React Server Components advisory it does not yet cover), say so in the summary and propose the patch upgrade; a major upgrade waits for the user's yes. Next bundles React's server packages, so the `next` version decides; an app that depends on `react-server-dom-*` itself (React Router RSC, Parcel, Waku) checks that package. [R-next-19]
- **Server first.** Pages and layouts are Server Components; put `'use client'` only on the file of the component that needs state, events, effects or browser APIs, since everything it imports joins the client bundle. [R-next-2]
- **The server/client boundary:** pass a Client Component only the fields it shows, never a whole record: its props are serialized into the page for anyone to read. Start independent fetches together with `Promise.all`. [R-next-21]
- **Secrets stay out of the browser.** Code that reads a secret imports `server-only`, so a client import fails the build. Only values meant for every visitor go in `NEXT_PUBLIC_*`: the build inlines them into the JavaScript everyone downloads, frozen at build time. [R-next-3] [R-next-4]
- **Each page:** `export const metadata` or `generateMetadata` (Server Components only) with a unique title and description and a self-referencing `alternates.canonical`. Set `metadataBase` once in the root layout, so relative canonical, hreflang and Open Graph URLs resolve to absolute ones. One `<h1>`, for accessibility, not for Google. [R-next-12] [R-seo-1] [R-seo-2] [R-seo-6]
- **Languages:** `alternates.languages` on every language version, listing each version and `x-default`. [R-next-12] [R-seo-13]
- **Missing and failing pages:** decide the status before the response streams: fetch what decides it outside any `loading.tsx` or `<Suspense>` boundary, then call `notFound()` for a real 404 or throw for a 5xx. Once streaming has started the status stays 200 (Next.js only adds a noindex meta tag). Never a 200 page that says "not found". Google may not render a non-200 page, so its client JavaScript may never run for Google. [R-next-15] [R-seo-9]
- **Streaming metadata:** user agents not in `htmlLimitedBots` get metadata in `<body>`, not `<head>`, and the default list has no AI crawler (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot). When a criterion needs AI search to read the title and description, set `htmlLimitedBots` to the default list from the installed package (`HTML_LIMITED_BOT_UA_RE` in `next/dist/shared/lib/router/utils/html-bots.js`) plus the AI search and user-fetch crawlers listed in [web-ai-search.md](web-ai-search.md): a custom value replaces the default. If that file or constant is not in the installed package, copy the default list from the `htmlLimitedBots` docs page instead. That AI crawlers need it is our inference, not the docs'. [R-next-13]
- **`app/sitemap.ts`:** canonical URLs only, `lastModified` only when it is the real change date, no `changeFrequency` or `priority` (the Next.js examples show them; Google ignores them). Use `generateSitemaps` past 50,000 URLs. Rules for AI crawlers in `app/robots.ts`: [web-ai-search.md](web-ai-search.md). [R-next-14] [R-seo-10]
- **Images and fonts:** `next/image` with `width` and `height`, or `fill` in a sized box. The one image that is the largest paint gets `fetchPriority="high"` (or `preload`); `priority` is deprecated since Next 16. Use `next/font` for fonts. [R-next-10] [R-next-11]
- **Data:** fetch in the Server Component that renders it, so the content is in the HTML. Wrap a slow part in `<Suspense>` close to the data, with a skeleton the same size as the content. Give the route `error.tsx` for crashes, and the empty state the criteria name. [R-next-5] [R-next-6] [R-seo-3]
- **With `cacheComponents: true`** in `next.config`: a cached function or component has `'use cache'` and a `cacheLife`, and reads no `cookies()`, `headers()` or `searchParams` anywhere below it; read those outside and pass the values in, since the arguments are the cache key. Dynamic parts sit inside `<Suspense>`. Turning it on in an existing app is a migration: the `next-cache-components-adoption` skill, after the user's yes. [R-next-18]
- **Forms** pass a Server Action to `<form action={…}>`, so they submit before JavaScript loads. The server validates with a schema (`safeParse`) and returns field errors through `useActionState`; the client may run the same schema for a faster error. Every action checks auth itself, since anyone can POST to it. [R-next-7] [R-next-8] [R-next-9]
- **Filters, tabs, search and pages live in the URL** (written with `router.push` or `router.replace`), so a reload or a shared link keeps them. A page that fetches by them reads its `searchParams` prop on the server, so the result is in the HTML; `useSearchParams` in a Client Component needs a `<Suspense>` boundary around that component on a static route, or the build fails. [R-next-22]
- **Memoization:** with React Compiler on (`reactCompiler` in `next.config`, or its Babel plugin), add no `useMemo`, `useCallback` or `memo` by default; keep one only where the compiler cannot express the need (an effect dependency) or a profile shows it helps. [R-react-1]
- **Hydration:** the first client render matches the server HTML: no `typeof window` branches or `Date.now()`/`Math.random()` in render; compute such values on the server and pass them in, or set them in an effect. A hydration warning is a bug to fix, and `suppressHydrationWarning` is for one unavoidable element (a timestamp). [R-react-2]
- **Is the route working?** With `next dev` running (`.next/dev/lock` holds its URL; reuse it rather than start a second one), ask its MCP endpoint `/_next/mcp` for `get_compilation_issues` before calling a route done, and read the browser errors it forwards to the terminal. [R-next-17]
- **Bundle growth:** measure before changing anything: `next analyze` on 16.4 shows the largest client routes and what fills them. Fix with that evidence (a heavy import moved to the server or loaded with `import()`); a large refactor is reported first. [R-next-20] [R-cwv-9]
- **Tests:** Playwright for the page flow (the repo's own e2e folder and config); Vitest or Jest with Testing Library for interactive client components. [R-method]

## Any frontend (Vite, React Router, Astro, SvelteKit, Nuxt)
- **Docs to read first:** Svelte and SvelteKit, the Svelte MCP or CLI (`get-documentation`, and `svelte-autofixer` on each component written); Astro, its docs MCP (`https://mcp.docs.astro.build/mcp`); Nuxt, `https://nuxt.com/mcp`; Storybook, its MCP addon lists the components and stories that exist before you write a new one. [R-tool-1] [R-tool-2] [R-tool-3]
- **Secrets:** `VITE_*` (Vite), `PUBLIC_*` (Astro, SvelteKit 2) and Nuxt's `runtimeConfig.public` (set by `NUXT_PUBLIC_*`) reach the browser, and every visitor can read them. SvelteKit 3 declares variables in `src/env.ts`: private unless marked `public: true`, read from `$app/env/private` in server code only. A key that must stay secret goes behind the server's API, never in a public variable, a client file, a committed `.env` or a log line. [R-sec-1] [R-sec-7]
- **Login tokens** never go in `localStorage` or `sessionStorage`: the server sets an `HttpOnly; Secure; SameSite=Strict` cookie with the `__Host-` prefix, or a backend-for-frontend keeps the tokens. [R-sec-6]
- **Untrusted HTML and URLs:** no `dangerouslySetInnerHTML` (or `v-html`, `{@html}`) without DOMPurify first. A URL the user gave is allowed only with http or https. [R-sec-2] When the repo sets a CSP, keep it strict (a nonce or hashes); a new third-party script from a CDN carries `integrity` and `crossorigin="anonymous"`. [R-sec-3] [R-sec-4] [R-sec-5]
- **Browser support:** use web features that are Baseline Widely available; a newer one needs a fallback, or a line in the PR saying which browsers lose it. Vite builds for Baseline Widely available by default, so read the Vite major before claiming support for an older browser. [R-base-1] [R-base-2]
- **SEO (sources expire 2027-05-17; after that, re-read the tagged pages first):**
  - Each route has its own `<title>`, meta description and an absolute, self-referencing canonical in the server HTML. JavaScript never changes the canonical: the raw and the rendered HTML carry the same one. [R-seo-1] [R-seo-2] [R-seo-8]
  - `noindex` goes in the server HTML or an `X-Robots-Tag` header, never added or removed by JavaScript, and a noindexed URL stays crawlable (not disallowed in robots.txt). [R-seo-7] [R-seo-11]
  - A missing page returns 404 (or 410), a failure 5xx: never a 200 page that says "not found". Do not count on client JavaScript running on those pages for Google. [R-seo-9]
  - Content that must be found is rendered on the server or prerendered. A pure Vite SPA cannot do this, so say so when a criterion needs search traffic. The mobile page carries the same content and metadata as desktop. [R-seo-3] [R-seo-4]
  - Googlebot reads only the first 2 MB of the HTML: keep the title, meta tags, canonical and structured data early in the HTML, and check the page's size when it inlines large data, base64 images or a big RSC payload. [R-seo-14]
  - The sitemap lists canonical URLs with a true `lastmod`, and no `priority` or `changefreq`. [R-seo-10]
  - Structured data is JSON-LD, only for a type Google still shows (Product, Article, Breadcrumb, Organization, Event and the like), and it matches what the page shows. Add no FAQ or HowTo markup and none of the retired types, and no markup "for AI". [R-seo-5] [R-seo-12] [R-ai-1]
  - robots.txt, AI crawlers, llms.txt, IndexNow or AI visibility: read [web-ai-search.md](web-ai-search.md) first.
- **Page speed** (Core Web Vitals at the 75th percentile: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1, unchanged in 2026 whatever blogs say). [R-cwv-1]
  - Say what each speed claim rests on: field data (CrUX, the site's RUM), a lab trace, a Lighthouse run, or code reading. Code reading is a hypothesis, never a pass or a fail. No CrUX data means unknown, not passing. A lab number is the median of three runs, with the device, throttling and cache stated. [R-cwv-10]
  - Field data comes from the CrUX API (or CrUX History API), not the PageSpeed Insights API, which is dropping it. [R-cwv-11]
  - A slow LCP: find which subpart is slow first (time to first byte, load delay, load time, render delay), then fix that one. [R-cwv-12]
  - Chrome DevTools MCP, when installed, records the trace, its LCP breakdown and a Lighthouse run against the built app. For a private or staging URL start it with `--no-performance-crux`, which keeps that URL from being sent to the CrUX API. [R-tool-4]
  - Size every image and embed (`width`/`height` or `aspect-ratio`). [R-cwv-2]
  - The LCP image is never lazy: give it `fetchpriority="high"` and put its `src` in the first HTML. Everything below the first screen is `loading="lazy"`. [R-cwv-3] [R-cwv-4]
  - Fonts use `font-display: swap` (or `optional`), the critical one is preloaded, and the fallback gets `size-adjust`. [R-cwv-5]
  - Add no classic `<script>` to `<head>` without `defer`, `async` or `type="module"`; third-party scripts load `async` or `defer`. [R-cwv-6] [R-cwv-7]
  - Split a heavy route or widget with a dynamic `import()`, and break a handler that runs over 50 ms into chunks (`scheduler.yield()`). [R-cwv-8] [R-cwv-9]
  - Check what a new dependency adds to the bundle before adding it. [R-method]
- **Accessibility** (WCAG 2.2 AA). [R-a11y-1]
  - Use native controls (`<button>`, `<a href>`, `<input>`, `<select>`), not clickable `div`s. [R-a11y-3] [R-a11y-6]
  - Every control has a visible label or an accessible name. [R-a11y-6]
  - Everything works by keyboard with no focus trap, and a drag has a click alternative. [R-a11y-3]
  - The focus ring is visible, has 3:1 contrast, and is never hidden under a sticky header. [R-a11y-2]
  - Text contrast is 4.5:1, or 3:1 for large text. [R-a11y-2]
  - A form error is text, not colour alone, next to its field and tied with `aria-describedby`. One that appears without a page load is announced (`role="alert"` or `aria-live`). [R-a11y-6] [R-a11y-7]
  - Login allows paste and password managers. [R-a11y-6]
  - Animation and transitions stop or shorten under `prefers-reduced-motion: reduce`; a dark theme sets `color-scheme` so native controls match. [R-motion-1]
  - When the repo already has `@axe-core/playwright`, the e2e test of each changed page runs it and expects no violations (adding it is qa-web's call); either way it checks the names and roles that matter in the accessibility tree (`toMatchAriaSnapshot`). Axe finds only some problems, so the keyboard check above still applies. [R-a11y-10] [R-a11y-11]
- **Form fields:**
  - The right `type`, an `autocomplete` token (`email`, `tel`, `one-time-code`, `current-password`, `new-password`) and `inputmode` for the keyboard, so the browser can fill and type them. [R-form-1]
  - Error styles use `:user-invalid`, not `:invalid`, so an untouched field is not shown red on load. [R-form-2]
- **Layout on mobile:**
  - Build mobile first. Check at 375 px and at desktop width, with no horizontal scroll down to 320 px. [R-a11y-5]
  - Tap targets are at least 24 × 24 px (the AA floor), and 44 × 44 for the main controls. [R-a11y-4]
  - Text in inputs is at least 16 px, so iOS does not zoom. [R-a11y-9]

## Calling the API
- **One client module** per API (`lib/api/<name>.ts`): it builds the URL, sends the request and parses the response with a schema, so a changed response fails in one place with a clear error, not as `undefined` deep in a component. [R-method]
- **Every request has three outcomes on screen:** loading, success (including empty), and error with a way to retry. Use the repo's data library (TanStack Query, SWR, the framework's loader) where it has one. [R-method] [R-next-5]
- **Validate before sending:** required fields, formats and lengths are checked in the browser, with the error next to the field. [R-a11y-6] While the request runs, show a "sending" state and ignore a second submit with a guard, rather than relying on a disabled button. [R-a11y-8] The server checks again; the client check is for the user, not for safety. [R-next-8]
- **A server route never swallows a failed backend call:** a route handler or Server Action that calls a backend checks every response; on a failure it logs the status and a reason at error level (never the token or secret it sent) and returns a state the page shows, never a silent skip or a success. [R-method]
- **A page waiting on a server-side confirmation ends:** it has an end state for "still pending after N minutes" that says what to do next and how to get help, never an endless spinner. [R-method]
- **Tests** mock the API at the network edge (MSW, or Playwright's `page.route`) with the response shapes the real API returns, including its error shape; a full-stack repo can run the real local API instead. [R-method]

## Build and preview
- `build.mjs check` runs the repo's own build, so a page that breaks the production build fails the check. Read the build's output for the bundle size of the routes you changed. [R-method]
- Look at the built app, not only the dev server: the repo's preview or start script (`next start`, `vite preview`), or the PR's preview URL when the host makes one, at mobile and desktop width. [R-method] [R-seo-4]
- Environment values the frontend needs are listed in the repo's `.env.example` with a placeholder, never a real value. [R-sec-1]
