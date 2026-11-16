// Written by qa-web (`qa.mjs init`); safe to commit, with the -snapshots folder beside it: those pictures are the
// last good version every run is compared with. It runs once per screen size (projects qa-web-desktop and qa-web-mobile).
// The pages come from the requirements file (QA_WEB_PAGES). Mark changing content (clocks, ads) with
// data-qa-web-mask so it is blanked out of the comparison.
import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';

const pages = JSON.parse(process.env.QA_WEB_PAGES || '["/"]');
// One baseline per page: a readable name plus a short hash of the exact path, since "/a/b" and "/a-b" read the same.
const shot = (path) => `${path.replace(/^\/+|\/+$/g, '').replace(/[^\w-]+/g, '-') || 'home'}-${createHash('sha1').update(path).digest('hex').slice(0, 6)}.png`;

async function open(page, path) {
  await page.goto(path);
  // A page that polls never goes idle: wait a little, never the whole test timeout.
  await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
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
  test(`screenshot ${path}`, async ({ page }) => {
    await open(page, path);
    await expect(page).toHaveScreenshot(shot(path), { fullPage: true, animations: 'disabled', mask: [page.locator('[data-qa-web-mask]')] });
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
