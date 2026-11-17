# AI search: the developer's side

Read this only when the task touches robots.txt, crawlers, AI visibility, llms.txt or IndexNow. Each line ends with its source tag in `research.md`. Those sources expire on 2027-05-17: after that date, re-read the tagged pages before changing a robots.txt.

## Measured or hype
- **Official or measured:**
  - Google's AI Overviews and AI Mode draw on the normal Search index, so a page that ranks and can show a snippet can be cited, with nothing extra. Google calls this "still SEO". [R-ai-1] [R-ai-2]
  - Each assistant's search bot must be allowed. Blocking OAI-SearchBot keeps a site out of ChatGPT search answers. [R-ai-5]
  - Bing's index grounds Copilot. [R-ai-12]
  - The three reports under "Measuring" are real data, each for its own surfaces. [R-ai-13]
- **Hype:**
  - llms.txt as an SEO lever. [R-ai-11]
  - Schema "for AI citations", chunked passages, a separate GEO/AEO tactic set. [R-ai-2] [R-ai-14]
  - A tool that "shows your AI rankings": these tools sample prompts and model their numbers. [R-ai-14]
  - Tightened Core Web Vitals thresholds in 2026. [R-cwv-1]

Say which kind a claim is when you tell the user what a change will do.

## robots.txt
- **Three kinds of bot:**
  - Search-index bots: OAI-SearchBot, Claude-SearchBot, PerplexityBot, Googlebot, Bingbot, Applebot, MistralAI-Index. They decide whether the site can be cited. [R-ai-1] [R-ai-5] [R-ai-6] [R-ai-7] [R-ai-8]
  - User fetchers: ChatGPT-User, Claude-User, Perplexity-User, MistralAI-User, DuckAssistBot. They fetch a page because a person asked. [R-ai-5] [R-ai-6] [R-ai-7] [R-ai-8] Each vendor says something different about robots.txt:
    - OpenAI: for ChatGPT-User, robots.txt "may not apply". [R-ai-5]
    - Anthropic: its bots honour robots.txt, and Claude-User lets the site owner control these fetches. [R-ai-6]
    - Perplexity: Perplexity-User "generally ignores" robots.txt. [R-ai-7]
  - Training bots and tokens: GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, CCBot, Meta-ExternalAgent, MistralAI-Training. [R-ai-3] [R-ai-5] [R-ai-6] [R-ai-8]
- **Default:** allow search-index bots and user fetchers. Block training only when the user asks for it, and name the cost before writing it. [R-ai-5] [R-ai-6]
- **What each choice costs:**
  - Blocking OAI-SearchBot keeps the site out of ChatGPT search answers. [R-ai-5] Blocking another assistant's search-index bot likely costs the same there, but no source says so: call it our inference.
  - Blocking a training bot keeps future models from learning the content. It does not remove the site from search answers. [R-ai-5] [R-ai-6]
  - Blocking Google-Extended also drops grounding in Gemini Apps. [R-ai-3]
  - Blocking a user fetcher in robots.txt may not hold: it depends on the vendor (above). [R-ai-5] [R-ai-6] [R-ai-7]
- **Google-Extended does not control AI Overviews or AI Mode** [R-ai-3]. Two things do:
  - The Search Console setting for generative AI features. The site owner sets it in their account; it is not code. [R-ai-4]
  - Snippet controls (`nosnippet`, `data-nosnippet`, `max-snippet`, `noindex`). These also cut the normal search snippet or the page itself, so say so. [R-ai-1]
- **The pattern** when the user asks to block training, written to `app/robots.ts` (`rules` array) in Next.js or to `public/robots.txt`: [R-next-14] [R-ai-3] [R-ai-5] [R-ai-6] [R-ai-8]

```
User-agent: GPTBot
User-agent: ClaudeBot
User-agent: Google-Extended
User-agent: Applebot-Extended
User-agent: CCBot
User-agent: Meta-ExternalAgent
User-agent: MistralAI-Training
Disallow: /

User-agent: *
Allow: /

Sitemap: https://example.com/sitemap.xml
```

- **Merge, never replace:** when the site already has a robots.txt, add the training group and keep every existing rule; the existing `User-agent: *` group, with its `Disallow` lines, takes the place of the pattern's. [R-ai-3] [R-ai-5]
- **Not in the pattern, on purpose:**
  - No AIPREF line yet: its syntax is unpublished. [R-ai-10]
  - A `Content-Signal` line (Cloudflare) is a preference only. Add it only when the user wants it, through `other` in `app/robots.ts` (Next 16.3+). [R-ai-9] [R-next-14]
  - Bytespider: its robots.txt behaviour has no primary source (research.md, "Not verified"). If the user asks to block it, do it at the CDN, which blocks crawlers whatever robots.txt says. [R-ai-9]
- **The CDN may already decide.** Behind Cloudflare, AI crawlers are blocked by default on new domains, so check its AI crawler settings before trusting robots.txt alone. [R-ai-9]

## Content that AI search can read
- Primary content is in the server-rendered HTML, with semantic elements and clear headings. Not every bot runs JavaScript [R-seo-3], Google may not render a non-200 page [R-seo-9], and Google's AI guide asks for crawlable, semantic HTML [R-ai-2].
- Nothing special for AI: no extra file, no extra markup, no chunked copy. [R-ai-1] [R-ai-2]

## llms.txt
- Only for agents: a docs site or an API whose readers are coding or browser agents. It is cheap there, so add it when the user wants it. [R-ai-11]
- **Never present it as SEO or as a way to be cited; give the user these measured numbers instead:**
  - Google Search does not use it. [R-ai-11] Google's John Mueller: "purely speculative for now". [R-ai-16]
  - Of about 38,000 sites with a valid file, 97% got no request for it in May 2026 (Ahrefs, 137K sites). [R-ai-11]
  - Having one shows no link to how often a site is cited (SE Ranking, about 300K domains; Search Atlas, about 14K). [R-ai-15]

## IndexNow
- On a content site, send each new or changed URL to IndexNow when it is published (from the CMS webhook or a route handler). It reaches Bing, which grounds Copilot and Bing's AI answers, plus Yandex, Seznam, Naver, Yep and Amazon. Follow indexnow.org for the request and key file, and read it first. [R-ai-12]
- Google does not take part: for Google, the sitemap with a true `lastmod` does the job. [R-ai-12] [R-seo-10]

## Measuring
These are the owner's reports to read; dev-web builds nothing to track them. [R-ai-13]
- **GA4:** the "AI Assistant" default channel counts referrals from ChatGPT, Gemini, Claude and others. Clicks with no referrer land in Direct, and AI Overview clicks in Organic Search. [R-ai-13]
- **Search Console:** the generative AI report shows impressions in AI Overviews and AI Mode, with no clicks described. [R-ai-13]
- **Bing Webmaster Tools:** AI Performance shows citations in Copilot and Bing's AI answers. It covers Microsoft surfaces only. [R-ai-13]
- **Expected size:** AI assistants send about 0.3–0.5% of a site's traffic, and ChatGPT about three quarters to four fifths of that (Ahrefs, 118K sites; SE Ranking, 101K sites). Say so before the owner reads the AI channel as a big number or a failure. [R-ai-17]
- Third-party AI visibility tools give sampled estimates, not impressions. [R-ai-14]
- **Lighthouse "Agentic Browsing"** (default config since Lighthouse 13.3) scores how well an AI agent can use the page: the accessibility tree, layout stability, WebMCP. It is informational and says nothing about AI search visibility; bring it up only when the owner asks whether agents can use the site. [R-ai-18]

## Not dev-web's
- Content strategy for AI answers (citations, brand mentions, freshness, the GEO paper's findings) is not dev-web's: it belongs to a content or marketing role, still to come.
