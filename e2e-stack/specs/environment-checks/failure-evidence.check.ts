/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a test that moves its page inside
 * one document (a history push, a replace, a step back and a last replace) and then fails, and one that does the same
 * and passes. The run must keep the evidence of the first (fixtures/failure-evidence.ts: the navigations, the page's own address, its
 * visible heading and a picture) and nothing of the second. The addresses carry a value that must reach neither the log
 * nor the evidence file: the `token` of the first address and the `session` of the pushed one.
 */

import { expect, test } from '../fixtures/environment';
import type { Page } from '@playwright/test';

/** A value no log line and no evidence file may hold (environment-run.spec.ts looks for it). */
const PLANTED = 'evidence-planted-value';

async function moveInsideTheDocument(page: Page): Promise<void> {
  await page.evaluate(
    (value) =>
      new Promise<void>((resolve) => {
        document.body.innerHTML = '<h1>Stand-in heading</h1><h2 style="display:none">Hidden heading</h2>';
        window.history.pushState({ idx: 1 }, '', `/v1/read?feature=Agent&session=${value}#${value}`);
        window.history.replaceState({ idx: 1 }, '', '/v1/read?feature=Agent&route=buy');
        window.addEventListener(
          'popstate',
          () => {
            // An address of its own for the end, so the wait below knows that Playwright has seen every move.
            window.history.replaceState({ idx: 0 }, '', '/v1/read?feature=Agent&mode=end');
            resolve();
          },
          { once: true },
        );
        window.history.back();
      }),
    PLANTED,
  );
  await page.waitForURL(/mode=end$/);
}

test('a failed test keeps where its page went and what it showed', async ({ page }) => {
  // An allowed read, shown as the page: it starts no further request.
  await page.goto(`/v1/read?token=${PLANTED}&feature=Agent`);
  await moveInsideTheDocument(page);
  expect('the page the test ended on', 'the failure this check is for').toBe('another page');
});

test('a passed test keeps nothing', async ({ page }) => {
  await page.goto(`/v1/read?token=${PLANTED}&feature=Agent`);
  await moveInsideTheDocument(page);
});
