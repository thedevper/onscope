# Research behind the stack steps

Read this only to check why a step in `stacks.md` says what it says, or when a source may have moved on. Each line is a practice with its source, the page's own date (or "no date shown") and the day it was read. Every practice in `stacks.md` traces to a line here by its tag, for example `[R-next-2]`. Re-check a line older than about a year, or any line whose framework's major version has changed since, before relying on it.

## Next.js and React (read 2026-11-17)
- **[R-next-1]** Next.js 16 is the current major (released 2025-10-21; 16.4 on 2026-10-06). — https://nextjs.org/blog/next-16 (2025-10-21), https://nextjs.org/blog
- **[R-next-2]** Pages and layouts are Server Components by default. Put `'use client'` on the files that define interactive components, not over large parts of the UI: a client file's imports and the components it renders directly join the client bundle. Client Components are for state, event handlers, effects and browser APIs. — https://nextjs.org/docs/app/getting-started/server-and-client-components (2026-10-05)
- **[R-next-3]** Importing `server-only` makes the build fail if a Client Component imports that file. Unprefixed environment variables are empty in the browser. — same page
- **[R-next-4]** `NEXT_PUBLIC_*` values are inlined into the JavaScript at `next build` and frozen afterwards. A dynamic lookup like `process.env[name]` is not inlined. — https://nextjs.org/docs/app/guides/environment-variables (2026-08-25)
- **[R-next-5]** Fetch data in Server Components. Stream with `loading.js` or `<Suspense>`, and prefer `<Suspense>` placed close to the data. — https://nextjs.org/docs/app/getting-started/fetching-data (2026-09-01)
- **[R-next-6]** Return expected errors (a form's field errors) as values through `useActionState`. `error.js` is for uncaught exceptions; its props are `{ error, retry }`. — https://nextjs.org/docs/app/getting-started/error-handling (2026-10-15)
- **[R-next-7]** `<form action={serverAction}>` submits before JavaScript loads. The form must sit in a Server Component, or in a Client Component that still passes the Server Action to `action`. — https://nextjs.org/docs/app/getting-started/mutating-data (2026-10-15)
- **[R-next-8]** Server Actions can be reached by a direct POST from anyone. Check auth and permissions inside every action. — same page, and https://nextjs.org/docs/app/guides/forms (2026-10-06)
- **[R-next-9]** Validate on the server with a schema (zod, Valibot) through `safeParse`. Return the field errors and show them with `useActionState`. `useFormStatus` reads the pending state from a child of the form. — https://nextjs.org/docs/app/guides/forms (2026-10-06), https://react.dev/reference/react/useActionState (no date shown)
- **[R-next-10]** `next/image` needs `width` and `height`, or `fill` inside a sized parent. `priority` is deprecated since Next 16. For the one image that is the LCP, use `preload`, or better `loading="eager"` or `fetchPriority="high"`. Do not use `preload` when several images could be the LCP. — https://nextjs.org/docs/app/api-reference/components/image (2026-11-06)
- **[R-next-11]** `next/font` self-hosts fonts at build time with no layout shift. — https://nextjs.org/docs/app/api-reference/components/font (2026-09-24)
- **[R-next-12]** `metadata` and `generateMetadata` work in Server Components only. `alternates.canonical` sets the canonical link. A relative canonical needs `metadataBase`. — https://nextjs.org/docs/app/api-reference/functions/generate-metadata (2026-11-06)

## Core Web Vitals and loading (read 2026-11-17)
- **[R-cwv-1]** The "good" thresholds are LCP ≤ 2.5 s, INP ≤ 200 ms and CLS ≤ 0.1, each at the 75th percentile of page loads, mobile and desktop counted apart. A page passes only when all three pass. Stable metrics change at most once a year. INP replaced FID in 2024. — https://web.dev/articles/vitals (2024-10-31)
- **[R-cwv-2]** Give images and video `width` and `height`, or CSS `aspect-ratio`, with the same ratio in every `srcset` variant. Reserve space for embeds, iframes and ads. — https://web.dev/articles/optimize-cls (2025-02-07)
- **[R-cwv-3]** Never lazy-load the LCP image. Give it `fetchpriority="high"` (one or two images at most) and put its `src`/`srcset` in the first HTML, not behind JavaScript. — https://web.dev/articles/optimize-lcp (2025-03-31)
- **[R-cwv-4]** Use `loading="lazy"` only for images outside the first viewport. — https://web.dev/articles/browser-level-image-lazy-loading (no date shown)
- **[R-cwv-5]** For fonts, `font-display: optional` avoids the swap shift and `swap` shows text soonest. Preload the critical font. Fallback overrides (`size-adjust`, `ascent-override`, `descent-override`, `line-gap-override`) shrink the shift. — https://web.dev/articles/optimize-cls (2025-02-07), https://web.dev/articles/font-best-practices (no date shown)
- **[R-cwv-6]** A classic `<script>` in `<head>` without `defer`, `async` or `type="module"` blocks parsing. Module scripts are deferred by default. — https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script (2026-11-05)
- **[R-cwv-7]** Load third-party scripts `async` or `defer`, and preconnect to their critical origins. — https://web.dev/articles/efficiently-load-third-party-javascript (no date shown)
- **[R-cwv-8]** For INP, a task over 50 ms is a long task. Break it up with `await scheduler.yield()` (fall back to `setTimeout`). — https://web.dev/articles/optimize-long-tasks (2024-12-19)
- **[R-cwv-9]** `React.lazy` with a dynamic `import()` splits a component into its own chunk. — https://web.dev/articles/code-splitting-suspense (no date shown)

## Accessibility: WCAG 2.2 AA (read 2026-11-17)
- **[R-a11y-1]** WCAG 2.2 is the current W3C Recommendation (2024-12-12). WCAG 3.0 is a Working Draft and does not replace it. — https://www.w3.org/TR/WCAG22/ (2024-12-12), https://www.w3.org/TR/2026/WD-wcag-3.0-20260303/ (2026-03-03)
- **[R-a11y-2]** Text contrast is 4.5:1, or 3:1 for large text (1.4.3). UI parts and the focus indicator need 3:1 against what is next to them (1.4.11). Focus is visible (2.4.7). A focused item is not entirely hidden by a sticky header or other author content (2.4.11, new in 2.2). — https://www.w3.org/TR/WCAG22/ (2024-12-12)
- **[R-a11y-3]** Everything works by keyboard (2.1.1), with no keyboard trap (2.1.2). A drag has a single-pointer alternative (2.5.7). — same page
- **[R-a11y-4]** At AA, a target is at least 24 × 24 CSS px, or has 24 px of spacing (2.5.8). 44 × 44 is the AAA level (2.5.5), which the Understanding page encourages for important controls. — https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html (no date shown)
- **[R-a11y-5]** Content reflows at 320 CSS px with no two-way scroll (1.4.10). — https://www.w3.org/TR/WCAG22/ (2024-12-12)
- **[R-a11y-6]** Every input has a label or instructions (3.3.2). An error is described in text (3.3.1), not by colour alone. A status message is announced without moving focus (4.1.3). A process does not ask again for what was already entered (3.3.7). Login has no cognitive test unless there is a helper: allow paste and password managers (3.3.8). — same page
- **[R-a11y-7]** Tie an error to its field with `aria-describedby`. An error that appears without a page load goes in `role="alert"` or an `aria-live` region. On submit, list the errors first, each linked to its field. — https://www.w3.org/WAI/tutorials/forms/notifications/ (no date shown)
- **[R-a11y-8]** Avoid disabled buttons: they have poor contrast and confuse some users. Against a double submit, ignore the second click on the client (GOV.UK's `data-prevent-double-click`) and reject duplicates on the server. — https://design-system.service.gov.uk/components/button/ (no date shown)
- **[R-a11y-9]** iOS Safari zooms into a focused input whose font is under 16 px. This comes from a community source, not Apple's docs. — https://weblog.west-wind.com/posts/2023/Apr/17/Preventing-iOS-Textbox-Auto-Zooming-and-ViewPort-Sizing (2023-04-17)

## SEO (read 2026-11-17)
- **[R-seo-1]** Each page has its own unique `<title>` and meta description. — https://developers.google.com/search/docs/fundamentals/seo-starter-guide (no date shown)
- **[R-seo-2]** A canonical is an absolute URL, and the canonical page points to itself. Set it in the HTML source. A JavaScript-set canonical must match the HTML, with only one canonical tag. — https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls (no date shown), https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics (no date shown)
- **[R-seo-3]** Google renders JavaScript, but "server-side or pre-rendering is still a great idea", since not every bot runs JavaScript. — javascript-seo-basics, same URL
- **[R-seo-4]** Google indexes the mobile version: its content, structured data, title and description must match desktop. — https://developers.google.com/search/docs/crawling-indexing/mobile/mobile-sites-mobile-first-indexing (no date shown)
- **[R-seo-5]** JSON-LD is the recommended structured-data format. FAQ rich results stopped showing on 2026-05-07; the markup is harmless but earns nothing. — https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data (no date shown), https://developers.google.com/search/docs/appearance/structured-data/faqpage (changelog 2026-05-08)
- **[R-seo-6]** Google's docs do not require one `<h1>` and say heading order does not matter for ranking. One `<h1>` per page is for accessibility and clarity. — https://developers.google.com/search/docs/fundamentals/seo-starter-guide (no date shown)

## Frontend security (read 2026-11-17)
- **[R-sec-1]** `VITE_*` values are bundled into client code: never a secret. Only `PUBLIC_*` reaches Astro's client code. Nuxt exposes `runtimeConfig.public`, which `NUXT_PUBLIC_*` sets. — https://vite.dev/guide/env-and-mode, https://docs.astro.build/en/guides/environment-variables/, https://nuxt.com/docs/4.x/guide/going-further/runtime-config (no dates shown). For Next.js see [R-next-3] and [R-next-4].
- **[R-sec-2]** Sanitize HTML with DOMPurify before `dangerouslySetInnerHTML`. React 19 blocks `javascript:` URLs in `href` and `src`, but validate a user-given URL yourself (http and https only). Trusted Types does not sanitize by itself. — https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html (no date shown)
- **[R-sec-3]** A strict CSP uses a nonce or hashes with `'strict-dynamic'`. It is a second layer after safe code, not a replacement. — https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html (no date shown)
- **[R-sec-4]** In Next.js, set the nonce CSP in `proxy.ts`, which replaced `middleware.ts`. A nonce forces every page to render dynamically. Hash-based SRI (experimental) keeps static pages. — https://nextjs.org/docs/app/guides/content-security-policy (2026-03-20)
- **[R-sec-5]** A third-party script from a CDN carries `integrity` and `crossorigin="anonymous"`. — https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity (no date shown)

## Not verified
- Apple's current tap-target size, and the `inputmode` and `autocomplete` guidance: no page was read.
- Responsive `srcset`/`sizes` and the AVIF/WebP pages on web.dev.
- SvelteKit's current env docs: the page read was a legacy one. Use the installed version's docs.
- Tokens in localStorage versus httpOnly cookies: no source was read, so `stacks.md` makes no claim about it.
- Whether zod's `flatten()` is still the recommended call: the Next.js forms guide still uses it.

## Method [R-method]
The lines tagged `[R-method]` in `stacks.md` (one schema-checked client module per API; loading, empty and error on screen; mocking only at the network edge; Playwright and Testing Library as the seams; bundle size and the built preview read before done) are our own working choices, not claims from an outside source: no page was read for them. They come from the same test-first method as `discipline.md`.

`discipline.md` (test first at agreed seams, vertical slices, deep modules, a throwaway prototype) is a way of working, not a web standard. Its ideas are from mattpocock/skills (MIT), credited in `CREDITS.md`, and written in our own words. The qa-web hand-off follows qa-web's `formats.md` v1, copied here as `formats.md`.
