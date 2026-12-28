/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: two pages of one context show the
 * same picture, which the stand-in allows the browser to keep for a year (as dev serves the app's wallet icons).
 * Chromium would show it on the second page from its memory cache, past the guard's route, and Playwright would still
 * announce that load as a request: a line `unchecked` that fails the run although nothing left unchecked. The guard
 * hands every answer to the browser uncacheable (uncachedAnswerHeaders), so the second page asks again and the guard
 * checks and logs that load too: environment-run.spec.ts counts two requests at the stand-in and no unchecked line.
 */

import type { Page } from '@playwright/test';
import { expect, runEnvironment, test } from '../fixtures/environment';

/** Opens one of the two pages and waits until its picture is shown. */
async function showPicture(page: Page, app: string, number: 1 | 2): Promise<void> {
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname === '/picture.svg');
  await page.goto(`${app}/picture-page/${number}`);
  const answer = await answered;
  expect(answer.status()).toBe(200);
  // The browser got no cache header of the server: it may keep no copy.
  expect(answer.headers()['cache-control']).toBe('no-store');
  expect(answer.headers().etag).toBeUndefined();
  await expect(page.getByRole('img', { name: 'picture' })).toHaveJSProperty('complete', true);
}

test('a picture shown again on a second page is checked by the guard again', async ({ page }) => {
  const app = runEnvironment().appUrl.replace(/\/$/u, '');
  await showPicture(page, app, 1);
  await showPicture(page, app, 2);
});
