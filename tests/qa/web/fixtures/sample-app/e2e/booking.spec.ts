// @ts-nocheck: type-checked in its own project, where @playwright/test is installed; claude plugin validate has no
// node_modules for this fixture (#786).
import { expect, test } from '@playwright/test';

test('AC1.1 the book page lists open slots', async ({ page }) => {
  await page.goto('/book');
  await expect(page.getByRole('radio')).toHaveCount(2);
});

test('AC1.2 a booking shows a booking number', async ({ page }) => {
  await page.goto('/book');
  await page.getByLabel('Monday 9:00').check();
  await page.getByLabel('Name').fill('Sam');
  await page.getByLabel('Phone').fill('0800000000');
  await page.getByRole('button', { name: 'Book' }).click();
  await expect(page.getByRole('status')).toContainText(/booking number is \d+/);
});

test('BUG-1 AC1.3 a booking with no phone is refused', async ({ page }) => {
  await page.goto('/book');
  await page.getByLabel('Monday 9:00').check();
  await page.getByLabel('Name').fill('Sam');
  await page.getByRole('button', { name: 'Book' }).click();
  await expect(page.getByRole('status')).not.toContainText('booking number', { timeout: 2000 });
});
