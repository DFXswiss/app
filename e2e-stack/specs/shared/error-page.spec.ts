/**
 * The error page /error?msg=…: the three texts of the API's mail-login redirect are shown, any other text is replaced by
 * the general one. Moved unchanged from auth.spec.ts; the three known texts, a loop there, are one test each here, with
 * the same titles.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * What the test plants: nothing. No login, no database, no test data, no request beyond the app itself.
 */

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/environment';

/** A text the API's mail-login redirect puts into /error?msg= is shown to the visitor. */
async function expectKnownText(page: Page, known: string): Promise<void> {
  await page.goto(`/error?msg=${encodeURIComponent(known)}`);

  await expect(page.getByText('Oh, sorry, something went wrong', { exact: true })).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(known, { exact: true })).toBeVisible();
  await expect(page.getByText(/Please return to the previous page/)).toHaveCount(0);
}

test.describe('Error page', () => {
  test(
    '/error with the API text "Login link expired" shows that text',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Error page' },
        { type: 'topic-label', description: 'Expired login link is explained' },
      ],
    },
    async ({ page }) => {
      await expectKnownText(page, 'Login link expired');
    },
  );

  test(
    '/error with the API text "User data is merged" shows that text',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Error page' },
        { type: 'topic-label', description: 'Merged account is explained' },
      ],
    },
    async ({ page }) => {
      await expectKnownText(page, 'User data is merged');
    },
  );

  test(
    '/error with the API text "The country of IP address is not allowed" shows that text',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Error page' },
        { type: 'topic-label', description: 'Blocked country is explained' },
      ],
    },
    async ({ page }) => {
      await expectKnownText(page, 'The country of IP address is not allowed');
    },
  );

  // Anyone can link to /error?msg=…; a text the app does not own must never be shown as the error.
  test(
    '/error with a foreign message shows the generic text, not the message',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Error page' },
        { type: 'topic-label', description: 'Unknown error message shows the general text' },
      ],
    },
    async ({ page }) => {
      const foreign = 'Your account is locked. Call +41 00 000 00 00 to unlock it.';
      await page.goto(`/error?msg=${encodeURIComponent(foreign)}`);

      await expect(page.getByText('Oh, sorry, something went wrong', { exact: true })).toBeVisible({
        timeout: 15000,
      });
      await expect(page.getByText(/Please return to the previous page/)).toBeVisible();
      await expect(page.getByText(foreign)).toHaveCount(0);
      await expect(page.getByText(/account is locked/)).toHaveCount(0);
    },
  );
});
