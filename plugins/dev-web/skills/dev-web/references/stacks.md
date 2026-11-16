# Stack steps

Read the repo's `package.json` first: the framework and its major version decide which of these apply. For an API you are unsure of in the installed version, read that version's docs (context7 when connected) before writing the call. Where a named skill is installed, use it for the depth this page leaves out. Each practice ends with its source tag in `research.md` (dated); read that file only to check a step or when the installed major version is newer than the one researched.

Server work (a new endpoint, its rules, the database, a migration) is not this page's: the dev-backend role, or the `api-design` and `database-migrations` skills. dev-web calls the API as it is; a slice that needs one changed names the change in its plan and builds against it once it exists.

## Next.js (App Router) and React
Researched on Next.js 16 [R-next-1]. Skills when installed: `react-patterns` (hooks, server/client boundaries, Suspense, forms), `nextjs-turbopack` (Next 16+, dev server, `proxy.ts`).
- **Server first.** Pages and layouts are Server Components; put `'use client'` only on the file of the component that needs state, events, effects or browser APIs, since everything it imports joins the client bundle. [R-next-2]
- **Secrets stay out of the browser.** Code that reads a secret imports `server-only`, so a client import fails the build. Only values meant for every visitor go in `NEXT_PUBLIC_*`: the build inlines them into the JavaScript everyone downloads, frozen at build time. [R-next-3] [R-next-4]
- **Each page:** `export const metadata` or `generateMetadata` (Server Components only) with a unique title and description and a self-referencing `alternates.canonical`. Set `metadataBase` once in the root layout, so relative canonical, hreflang and Open Graph URLs resolve to absolute ones. One `<h1>`, for accessibility, not for Google. [R-next-12] [R-seo-1] [R-seo-2] [R-seo-6]
- **Languages:** `alternates.languages` on every language version, listing each version and `x-default`. [R-next-12] [R-seo-13]
- **Missing and failing pages:** decide the status before the response streams: fetch what decides it outside any `loading.tsx` or `<Suspense>` boundary, then call `notFound()` for a real 404 or throw for a 5xx. Once streaming has started the status stays 200 (Next.js only adds a noindex meta tag). Never a 200 page that says "not found". Google may not render a non-200 page, so its client JavaScript may never run for Google. [R-next-15] [R-seo-9]
- **Streaming metadata:** user agents not in `htmlLimitedBots` get metadata in `<body>`, not `<head>`. A custom value replaces the default list, so to add a bot that reads only `<head>`, copy the default list from the htmlLimitedBots docs page into the value and add the bot to it. Adding AI crawlers is our inference, not the docs'. [R-next-13]
- **`app/sitemap.ts`:** canonical URLs only, `lastModified` only when it is the real change date, no `changeFrequency` or `priority` (the Next.js examples show them; Google ignores them). Use `generateSitemaps` past 50,000 URLs. Rules for AI crawlers in `app/robots.ts`: [ai-search.md](ai-search.md). [R-next-14] [R-seo-10]
- **Images and fonts:** `next/image` with `width` and `height`, or `fill` in a sized box. The one image that is the largest paint gets `fetchPriority="high"` (or `preload`); `priority` is deprecated since Next 16. Use `next/font` for fonts. [R-next-10] [R-next-11]
- **Data:** fetch in the Server Component that renders it, so the content is in the HTML. Wrap a slow part in `<Suspense>` close to the data, with a skeleton the same size as the content. Give the route `error.tsx` for crashes, and the empty state the criteria name. [R-next-5] [R-next-6] [R-seo-3]
- **Forms** pass a Server Action to `<form action={…}>`, so they submit before JavaScript loads. The server validates with a schema (`safeParse`) and returns field errors through `useActionState`; the client may run the same schema for a faster error. Every action checks auth itself, since anyone can POST to it. [R-next-7] [R-next-8] [R-next-9]
- **Tests:** Playwright for the page flow (the repo's own e2e folder and config); Vitest or Jest with Testing Library for interactive client components. [R-method]

## Any frontend (Vite, React Router, Astro, SvelteKit, Nuxt)
- **Secrets:** `VITE_*` (Vite), `PUBLIC_*` (Astro, SvelteKit) and Nuxt's `runtimeConfig.public` (set by `NUXT_PUBLIC_*`) reach the browser, and every visitor can read them. A key that must stay secret goes behind the server's API, never in a public variable, a client file, a committed `.env` or a log line. [R-sec-1]
- **Untrusted HTML and URLs:** no `dangerouslySetInnerHTML` (or `v-html`, `{@html}`) without DOMPurify first. A URL the user gave is allowed only with http or https. [R-sec-2] When the repo sets a CSP, keep it strict (a nonce or hashes); a new third-party script from a CDN carries `integrity` and `crossorigin="anonymous"`. [R-sec-3] [R-sec-4] [R-sec-5]
- **SEO (sources expire 2027-05-17; after that, re-read the tagged pages first):**
  - Each route has its own `<title>`, meta description and an absolute, self-referencing canonical in the server HTML. JavaScript never changes the canonical: the raw and the rendered HTML carry the same one. [R-seo-1] [R-seo-2] [R-seo-8]
  - `noindex` goes in the server HTML or an `X-Robots-Tag` header, never added or removed by JavaScript, and a noindexed URL stays crawlable (not disallowed in robots.txt). [R-seo-7] [R-seo-11]
  - A missing page returns 404 (or 410), a failure 5xx: never a 200 page that says "not found". Do not count on client JavaScript running on those pages for Google. [R-seo-9]
  - Content that must be found is rendered on the server or prerendered. A pure Vite SPA cannot do this, so say so when a criterion needs search traffic. The mobile page carries the same content and metadata as desktop. [R-seo-3] [R-seo-4]
  - The sitemap lists canonical URLs with a true `lastmod`, and no `priority` or `changefreq`. [R-seo-10]
  - Structured data is JSON-LD, only for a type Google still shows (Product, Article, Breadcrumb, Organization, Event and the like), and it matches what the page shows. Add no FAQ or HowTo markup and none of the retired types, and no markup "for AI". [R-seo-5] [R-seo-12] [R-ai-1]
  - robots.txt, AI crawlers, llms.txt, IndexNow or AI visibility: read [ai-search.md](ai-search.md) first.
- **Page speed** (Core Web Vitals at the 75th percentile: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1, unchanged in 2026 whatever blogs say). [R-cwv-1]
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
- **Layout on mobile:**
  - Build mobile first. Check at 375 px and at desktop width, with no horizontal scroll down to 320 px. [R-a11y-5]
  - Tap targets are at least 24 × 24 px (the AA floor), and 44 × 44 for the main controls. [R-a11y-4]
  - Text in inputs is at least 16 px, so iOS does not zoom. [R-a11y-9]

## Calling the API
- **One client module** per API (`lib/api/<name>.ts`): it builds the URL, sends the request and parses the response with a schema, so a changed response fails in one place with a clear error, not as `undefined` deep in a component. [R-method]
- **Every request has three outcomes on screen:** loading, success (including empty), and error with a way to retry. Use the repo's data library (TanStack Query, SWR, the framework's loader) where it has one. [R-method] [R-next-5]
- **Validate before sending:** required fields, formats and lengths are checked in the browser, with the error next to the field. [R-a11y-6] While the request runs, show a "sending" state and ignore a second submit with a guard, rather than relying on a disabled button. [R-a11y-8] The server checks again; the client check is for the user, not for safety. [R-next-8]
- **Tests** mock the API at the network edge (MSW, or Playwright's `page.route`) with the response shapes the real API returns, including its error shape; a full-stack repo can run the real local API instead. [R-method]

## Build and preview
- `build.mjs check` runs the repo's own build, so a page that breaks the production build fails the check. Read the build's output for the bundle size of the routes you changed. [R-method]
- Look at the built app, not only the dev server: the repo's preview or start script (`next start`, `vite preview`), or the PR's preview URL when the host makes one, at mobile and desktop width. [R-method] [R-seo-4]
- Environment values the frontend needs are listed in the repo's `.env.example` with a placeholder, never a real value. [R-sec-1]
- Deploy pipelines, hosting setup and monitoring are not dev-web's: the dev-ops role.
