// qa-web UI spec 2. Written by qa-web (`qa.mjs init`); safe to commit, with the -snapshots folder beside it: those
// pictures are the last good version every run is compared with, one set per OS (Playwright adds the platform to
// each name). It runs once per screen size (projects qa-web-desktop and qa-web-mobile). The pages, masks, clock and
// page values come from the requirements front matter (formats.md); content marked data-qa-web-mask is masked too.
import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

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

async function open(page, path) {
  if (qa.clock) { // dates the page prints in the browser stay put
    if (!page.clock) throw new Error('clock: in the requirements needs Playwright 1.45 or newer; this repo has an older one');
    await page.clock.setFixedTime(new Date(qa.clock));
  }
  const errors = [];
  page.on('response', (r) => { if (r.status() >= 500) errors.push(r); });
  await page.goto(fill(path));
  // A page that polls never goes idle: wait a little, never the whole test timeout.
  await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
  // The site's own server error is never a good picture: no baseline is written from it, and the report can tell it
  // apart. Another host's error (an analytics script) is not the site's.
  const origin = new URL(page.url()).origin;
  const own = errors.filter((r) => new URL(r.url()).origin === origin).map((r) => `${r.status()} ${r.url()}`);
  if (own.length) throw new Error(`server answered 5xx on ${path}: ${own.slice(0, 3).join(', ')} (a site bug, or a setup fault such as a missing env: in the requirements)`);
}

// Masks from the requirements: a selector for every page, or "/page selector" for one page.
const masks = (page, path) => [
  page.locator('[data-qa-web-mask]'),
  ...(qa.mask ?? []).filter((m) => !m.startsWith('/') || m.split(/\s+/, 1)[0] === path).map((m) => page.locator(m.startsWith('/') ? m.replace(/^\S+\s+/, '') : m)),
];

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
  test(`screenshot ${path}`, async ({ page }) => {
    await open(page, path);
    await expect(page).toHaveScreenshot(shot(path), { fullPage: true, animations: 'disabled', mask: masks(page, path) });
  });

  test(`accessibility ${path}`, async ({ page }) => {
    await open(page, path);
    let axe = null;
    try { axe = (await import('@axe-core/playwright')).default; } catch {}
    const found = axe
      ? (await new axe({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations
        .filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.help} (${v.nodes.length} on the page)`)
      : await page.evaluate(basicChecks);
    expect(found, `accessibility on ${path} (${axe ? 'axe, WCAG A and AA' : 'basic checks; add @axe-core/playwright for the full WCAG set'})`).toEqual([]);
  });

  test(`layout ${path}`, async ({ page }) => {
    await open(page, path);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide, `the page on ${path} scrolls sideways by ${wide}px at this screen size`).toBeLessThanOrEqual(0);
  });
}
