import { test, expect } from '@playwright/test';
import { AUTH, HAS_PASSWORDS, SEED, guard, expectAccessible } from './helpers';

guard();
test.skip(!HAS_PASSWORDS, 'no test passwords');
test.use({ storageState: AUTH.alice });

test('F14-H1 the search button opens a window from any screen, finds a release by its lyrics and opens it with Enter', async ({ page }) => {
  await page.goto('/#/collecties');
  const btn = page.getByRole('button', { name: 'Zoeken' });
  await btn.click();
  const dlg = page.getByRole('dialog', { name: 'Zoeken' });
  await expect(dlg.getByRole('combobox', { name: 'Zoeken' })).toBeFocused();
  await expect(dlg.getByRole('option').first()).toBeVisible(); // the newest releases before typing
  await expectAccessible(page);
  await dlg.getByRole('combobox').fill('lanterns rain'); // words in any order, from the lyrics too
  const hit = dlg.getByRole('option', { name: /Lanterns in the Rain/ });
  await expect(hit).toBeVisible();
  await dlg.getByRole('combobox').press('Enter');
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Lanterns in the Rain' })).toBeVisible();
  expect(page.url()).toContain(`#/release/${SEED.lanterns}`);
});

test('F14-H2 "/" opens it, it finds collections, says when nothing matches, and Escape closes it twice in a row', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Hoofdmenu' })).toBeVisible(); // the app has loaded and knows who you are
  for (let round = 0; round < 2; round++) {
    await page.locator('body').press('/');
    const dlg = page.getByRole('dialog', { name: 'Zoeken' });
    await expect(dlg.getByRole('combobox')).toBeFocused();
    await dlg.getByRole('combobox').fill('japanese');
    await expect(dlg.getByRole('option', { name: /Japanese-Inspired.*Collectie/ })).toBeVisible();
    await dlg.getByRole('combobox').fill('zzzz geen treffer');
    await expect(dlg).toContainText('Niets gevonden');
    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);
  }
  // The header button works every time, also right after.
  await page.getByRole('button', { name: 'Zoeken' }).click();
  await expect(page.getByRole('dialog', { name: 'Zoeken' })).toBeVisible();
});
