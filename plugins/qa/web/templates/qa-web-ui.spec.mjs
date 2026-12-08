// qa-web UI spec 6. Written by qa-web (`qa.mjs init`); safe to commit, with the -snapshots folder beside it: those
// pictures are the last good version every run is compared with, one set per OS (Playwright adds the platform to
// each name). It runs once per screen size (projects qa-web-desktop and qa-web-mobile). The pages, masks, hidden
// content, clock and page values come from the requirements front matter (formats.md); content marked
// data-qa-web-mask is masked too.
// Two layers run only when qa.mjs turns them on (QA_WEB_SETTINGS layers): performance when the repo has Lighthouse,
// a passive security look when the site is served over https. Why each check is done this way: the qa-web skill's
// references/research.md.
import { chromium, expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const qa = JSON.parse(process.env.QA_WEB_SETTINGS || '{}');
const pages = JSON.parse(process.env.QA_WEB_PAGES || '["/"]');
// One baseline per page: a readable name plus a short hash of the exact path, since "/a/b" and "/a-b" read the same.
const shot = (path) => `${path.replace(/^\/+|\/+$/g, '').replace(/[^\w-]+/g, '-') || 'home'}-${createHash('sha1').update(path).digest('hex').slice(0, 6)}.png`;

// A page such as /customers/{customer.id} gets its value when the test runs (after the repo's global setup has seeded
// it): from the requirements' values file, else the environment.
function fill(path) {
  let values;
  return path.replace(/\{([\w.-]+)\}/g, (_, key) => {
    values ??= qa.values ? JSON.parse(readFileSync(qa.values, 'utf8')) : {};
    const v = key.split('.').reduce((o, k) => o?.[k], values) ?? process.env[key];
    if (v === undefined || v === null || typeof v === 'object') throw new Error(`page ${path}: no value for {${key}} in ${qa.values ?? 'the environment'}`);
    return encodeURIComponent(String(v));
  });
}

// Ready for a picture or a scan: web fonts loaded, the images that are not lazy done, nothing marked aria-busy, and the
// page no longer changing for half a second (a list a script renders once its data arrives). Playwright discourages
// waiting for network idle (a page that polls never gets there); each wait is capped, and the screenshot itself waits
// for two pictures in a row to match. A wait that runs out or a page that moves on is no fault, but a page or browser
// that closed is: it fails here, saying so, rather than at the next check's first call ("Target page, context or
// browser has been closed" from toHaveScreenshot), so the report names a browser that ended mid-check (machine load,
// a killed process), not a fault of the site.
async function settle(page) {
  const browser = page.context().browser();
  // The call a close ended can reject before Playwright marks the page closed or the browser disconnected, so its own
  // error counts too, and the browser's 'disconnected' gets a second to land before the wording is picked.
  const closed = async (e) => {
    if (!page.isClosed() && browser?.isConnected() !== false && !/Target page, context or browser has been closed|Target closed|Browser has been closed/.test(String(e?.message ?? e))) return;
    if (browser?.isConnected()) {
      let ended, timer;
      await Promise.race([new Promise((ok) => browser.once('disconnected', (ended = ok))), new Promise((ok) => (timer = setTimeout(ok, 1000)))]);
      browser.off('disconnected', ended);
      clearTimeout(timer);
    }
    const how = browser?.isConnected() === false ? 'the browser ended (disconnected)' : 'the page closed';
    throw new Error(`${how} while ${page.url()} was settling, before any check ran: a browser that ended mid-check, not a fault of the site (${String(e?.message ?? e).split('\n')[0]})`, { cause: e });
  };
  await page.evaluate(() => Promise.race([
    Promise.all([document.fonts?.ready, ...[...document.images].filter((i) => !i.complete && i.loading !== 'lazy')
      .map((i) => new Promise((done) => { i.addEventListener('load', done, { once: true }); i.addEventListener('error', done, { once: true }); }))]),
    new Promise((done) => setTimeout(done, 5000)),
  ])).catch(closed);
  await page.locator('[aria-busy="true"]').first().waitFor({ state: 'detached', timeout: 5000 }).catch(closed);
  await page.evaluate(() => new Promise((done) => {
    const watch = new MutationObserver(() => { clearTimeout(quiet); quiet = setTimeout(finish, 500); });
    let quiet = setTimeout(finish, 500);
    const cap = setTimeout(finish, 3000);
    function finish() { watch.disconnect(); clearTimeout(quiet); clearTimeout(cap); done(); }
    watch.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  })).catch(closed);
}

async function open(page, path) {
  if (qa.clock) { // dates the page prints in the browser stay put
    if (!page.clock) throw new Error('clock: in the requirements needs Playwright 1.45 or newer; this repo has an older one');
    await page.clock.setFixedTime(new Date(qa.clock));
  }
  const errors = [];
  page.on('response', (r) => { if (r.status() >= 500) errors.push(r); });
  const response = await page.goto(fill(path));
  await settle(page);
  // The site's own server error is never a good picture: no baseline is written from it, and the report can tell it
  // apart. Another host's error (an analytics script) is not the site's.
  const origin = new URL(page.url()).origin;
  const own = errors.filter((r) => new URL(r.url()).origin === origin).map((r) => `${r.status()} ${r.url()}`);
  if (own.length) throw new Error(`server answered 5xx on ${path}: ${own.slice(0, 3).join(', ')} (a site bug, or a setup fault such as a missing env: in the requirements)`);
  return response;
}

// Lighthouse drives a Chromium of its own through a debugging port. The run's sign-in is put in that browser as it is
// in the test's: cookies each on its own domain (Lighthouse's extraHeaders would send them with every request the page
// makes, to any host) and localStorage per origin, which Lighthouse's storage reset leaves alone. Its tab opens in the
// browser's default context, which only a persistent context lets Playwright fill. Lighthouse's default is a mobile
// phone; the desktop size uses its desktop settings.
async function lighthouse(page, mobile) {
  const run = (await import('lighthouse')).default;
  const config = mobile ? undefined : (await import('lighthouse/core/config/desktop-config.js')).default;
  const port = await new Promise((ok, no) => { const s = createServer().on('error', no).listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => ok(p)); }); });
  const profile = mkdtempSync(join(tmpdir(), 'qa-web-lighthouse-'));
  const browser = await chromium.launchPersistentContext(profile, { args: [`--remote-debugging-port=${port}`] });
  try {
    const state = await page.context().storageState();
    await browser.addCookies(state.cookies);
    for (const { origin, localStorage: items } of state.origins) {
      if (!items.length) continue;
      const tab = await browser.newPage();
      await tab.route('**/*', (r) => r.fulfill({ body: '' })); // only the origin is needed, never its page
      await tab.goto(origin);
      await tab.evaluate((kv) => { for (const { name, value } of kv) localStorage.setItem(name, value); }, items);
      await tab.close();
    }
    const result = await run(page.url(), { port, output: 'json', logLevel: 'error', onlyCategories: ['performance'] }, config);
    if (result?.lhr?.runtimeError) throw new Error(`Lighthouse could not measure ${page.url()}: ${result.lhr.runtimeError.message}`);
    return result.lhr;
  } finally {
    await browser.close();
    rmSync(profile, { recursive: true, force: true }); // the throwaway profile made above
  }
}

// What a passive look at one response shows: headers that stop the page being sniffed or framed, HSTS on https, and
// cookies that look like a session but page scripts can read. Nothing is sent to the site beyond opening the page.
// A session cookie by its name: one holding "sess", or with a part sid, auth, jwt or token (auth_token, access-token,
// next-auth.session-token). A CSRF token is read by page scripts on purpose, and "sid" inside a word (sidebar) is no
// session.
const sessionLike = (name) => !/csrf|xsrf/i.test(name) && (/sess/i.test(name) || name.toLowerCase().split(/[^a-z0-9]+/).some((p) => ['sid', 'auth', 'jwt', 'token'].includes(p)));

async function securityFindings(page, response) {
  const h = response ? await response.allHeaders() : {};
  const https = page.url().startsWith('https:');
  const found = [];
  if (!/nosniff/i.test(h['x-content-type-options'] ?? '')) found.push('no "X-Content-Type-Options: nosniff" header');
  if (!h['x-frame-options'] && !/frame-ancestors/i.test(h['content-security-policy'] ?? '')) found.push('no X-Frame-Options or CSP frame-ancestors: any site can frame this page');
  if (https && !h['strict-transport-security']) found.push('no Strict-Transport-Security header');
  for (const c of await page.context().cookies(page.url())) {
    const session = sessionLike(c.name);
    if (session && !c.httpOnly) found.push(`cookie ${c.name} looks like a session and page scripts can read it (no HttpOnly)`);
    if (session && https && !c.secure) found.push(`cookie ${c.name} looks like a session and is not Secure`);
    if (c.sameSite === 'None' && !c.secure) found.push(`cookie ${c.name} is SameSite=None without Secure`);
  }
  return found;
}

// The uncaught errors that are the site's own. One whose stack names only other hosts (an analytics or chat widget)
// is not the site's, as with server errors. Two limits: a site that serves its own scripts from another host (a CDN)
// has their errors left out too, and an error with no URL in its stack (a browser's bare "Script error." for a script
// from another host) counts as the site's.
const stackOrigins = (e) => [...String(e?.stack ?? '').matchAll(/https?:\/\/[^\s)'"]+/g)].map((m) => { try { return new URL(m[0]).origin; } catch { return null; } }).filter(Boolean);
const siteErrors = (errors, origin) => errors.filter((e) => { const h = stackOrigins(e); return h.length === 0 || h.includes(origin); });

// Lighthouse three times; a run that fails on its own (a slow start, a lost connection) leaves the others to judge,
// and all three failing fails. The middle score is judged; with two runs, the lower.
const scoreOf = (r) => Math.round((r.categories.performance.score ?? 0) * 100);
async function middleRun(measure) {
  const runs = [];
  let lastError;
  for (let i = 0; i < 3; i++) { try { runs.push(await measure()); } catch (e) { lastError = e; } }
  if (!runs.length) throw lastError;
  return { runs, lhr: [...runs].sort((a, b) => scoreOf(a) - scoreOf(b))[Math.floor((runs.length - 1) / 2)] };
}

// The selectors of a mask: or hide: list that apply to this page: a selector for every page, or "/page selector" for one.
const forPage = (list, path) => (list ?? []).filter((m) => !m.startsWith('/') || m.split(/\s+/, 1)[0] === path).map((m) => (m.startsWith('/') ? m.replace(/^\S+\s+/, '') : m));
const masks = (page, path) => [page.locator('[data-qa-web-mask]'), ...forPage(qa.mask, path).map((m) => page.locator(m))];
// hide: content is made invisible while the screenshot is taken, keeping its space, so its box is left out of the
// comparison and what is around it is still compared; a mask's box is drawn where the element is, so an element
// placed by the server's own clock moves the box. toHaveScreenshot takes the stylesheet as a file (stylePath,
// Playwright 1.41; it has no style option). One rule per entry, each inside :is(), which drops a selector the browser
// cannot read and keeps the rest; its descendants too, since a child may set visibility: visible of its own.
function hidden(path, testInfo) {
  const selectors = forPage(qa.hide, path);
  if (!selectors.length) return {};
  const file = testInfo.outputPath('qa-web-hide.css');
  writeFileSync(file, selectors.map((s) => `:is(${s}), :is(${s}) * { visibility: hidden !important; }\n`).join(''));
  return { stylePath: file };
}

// Used when the repo has not installed @axe-core/playwright: the faults a person meets first.
function basicChecks() {
  const found = [];
  const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim()
    || [...el.querySelectorAll('img[alt]')].some((i) => i.alt.trim())
    || (el.getAttribute('aria-labelledby') || '').split(/\s+/).some((id) => document.getElementById(id)?.textContent.trim());
  const visible = (el) => el.getClientRects().length > 0;
  if (!document.documentElement.lang) found.push('html has no lang attribute');
  for (const img of document.querySelectorAll('img:not([alt])')) if (visible(img)) found.push(`image without alt: ${img.getAttribute('src')}`);
  for (const el of document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea')) {
    const labelled = el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title');
    if (visible(el) && !labelled) found.push(`form field without a label: ${el.outerHTML.slice(0, 80)}`);
  }
  for (const el of document.querySelectorAll('button, a[href], [role=button]')) if (visible(el) && !name(el)) found.push(`control without a name: ${el.outerHTML.slice(0, 80)}`);
  return found;
}

for (const path of pages) {
  test(`screenshot ${path}`, async ({ page }, testInfo) => {
    await open(page, path);
    // ui-tolerance in the requirements: the share of pixels that may differ (anti-aliasing), else Playwright's 0.
    await expect(page).toHaveScreenshot(shot(path), { fullPage: true, animations: 'disabled', mask: masks(page, path), ...hidden(path, testInfo), ...(qa.uiTolerance !== undefined && { maxDiffPixelRatio: qa.uiTolerance }) });
  });

  // The WCAG 2.0, 2.1 and 2.2 A and AA rules axe tags [R-a11y-1]; moderate findings and up fail, minor ones are left out
  // [R-a11y-4]. An automated scan finds only part of what a person with a screen reader or a keyboard meets [R-a11y-2],
  // so a pass here is no claim of conformance.
  test(`accessibility ${path}`, async ({ page }) => {
    await open(page, path);
    let axe = null;
    try { axe = (await import('@axe-core/playwright')).default; } catch {}
    const found = axe
      ? (await new axe({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()).violations
        .filter((v) => ['moderate', 'serious', 'critical'].includes(v.impact)).map((v) => `${v.impact} ${v.id}: ${v.help} (${v.nodes.length} on the page)`)
      : await page.evaluate(basicChecks);
    expect(found, `accessibility on ${path} (${axe ? 'automated WCAG checks by axe, partial' : 'basic checks; add @axe-core/playwright for the automated WCAG rules'})`).toEqual([]);
  });

  // A script error nobody caught while the page loaded: something on it is broken, whatever the picture shows.
  test(`errors ${path}`, async ({ page }) => {
    const seen = [];
    page.on('pageerror', (e) => seen.push(e));
    await open(page, path);
    const found = siteErrors(seen, new URL(page.url()).origin).map((e) => String(e?.message ?? e).split('\n')[0].slice(0, 200));
    expect(found, `uncaught script errors on ${path}`).toEqual([]);
  });

  test(`layout ${path}`, async ({ page }) => {
    await open(page, path);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide, `the page on ${path} scrolls sideways by ${wide}px at this screen size`).toBeLessThanOrEqual(0);
  });

  // Lighthouse's red band is under 50: a page there is slow for its users, whatever the machine. One run varies from
  // the next, so the page is measured three times and the middle run is judged.
  if (qa.layers?.performance) test(`performance ${path}`, async ({ page, isMobile }) => {
    test.setTimeout(480_000);
    await open(page, path);
    const { runs, lhr } = await middleRun(() => lighthouse(page, isMobile));
    const score = scoreOf(lhr);
    const metrics = ['largest-contentful-paint', 'total-blocking-time', 'cumulative-layout-shift'].map((id) => lhr.audits[id] && `${lhr.audits[id].title} ${lhr.audits[id].displayValue}`).filter(Boolean).join(', ');
    test.info().annotations.push({ type: 'lighthouse', description: `${score} of 100, the middle of ${runs.map(scoreOf).join(', ')}${runs.length < 3 ? ` (${3 - runs.length} run failed)` : ''} (${metrics})` });
    expect(score, `Lighthouse performance on ${path} at this screen size is ${score} of 100 (${metrics}); under 50 is poor`).toBeGreaterThanOrEqual(50);
  });

  if (qa.layers?.security) test(`security ${path}`, async ({ page }) => {
    const found = await securityFindings(page, await open(page, path));
    expect(found, `passive security look at ${path} (response headers and cookies)`).toEqual([]);
  });
}
