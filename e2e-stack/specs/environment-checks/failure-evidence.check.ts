/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a test that moves its page inside
 * one document (a history push, a replace, a step back and a last replace) and then fails, and one that does the same
 * and passes. The run must keep the evidence of the first (fixtures/failure-evidence.ts: the navigations, the page's
 * own address, its headings and a picture) and nothing of the second.
 *
 * The page shows what a page of the app shows: a heading that is a fixed text of the app ("Continue"), headings that
 * are data (a person's name with a planted value, a file name), a hidden heading and a title with data; and its
 * addresses carry data in every place an address has: a value of the route in the path, a parameter the app does not
 * know, a value of a parameter it knows, and a fragment. None of these data texts may reach the log or the evidence
 * file (environment-run.spec.ts looks for them).
 */

import { expect, test } from '../fixtures/environment';
import type { Page } from '@playwright/test';

/** A value no log line and no evidence file may hold. */
const PLANTED = 'evidence-planted-value';

async function moveInsideTheDocument(page: Page): Promise<void> {
  // Two script files in the form of a build's: one delivered as a script, one answered as a page.
  await page.evaluate(async () => {
    for (const src of ['/static/js/main.0a1b2c3d.js', '/static/js/7.0a1b2c3d.chunk.js']) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('a script of the stand-in did not load'));
        document.head.appendChild(script);
      });
    }
  });
  await page.evaluate(
    (value) =>
      new Promise<void>((resolve) => {
        document.title = `Statement of Erika Mustermann ${value}`;
        document.body.innerHTML = [
          '<h1>Continue</h1>',
          `<h2>Erika Mustermann ${value}</h2>`,
          '<h3>statement-2027-erika.pdf</h3>',
          '<h2 style="display:none">Hidden heading</h2>',
        ].join('');
        // The push comes from a script file the stand-in delivered as a script, the replace from one it answered as a
        // page: the first is a script address the run knows, the second is none.
        const moves = window as unknown as { __standInPush: (to: string) => void; __standInReplace: (to: string) => void };
        moves.__standInPush(`/tx/${value}/assign?feature=Agent&session=${value}#${value}`);
        moves.__standInReplace('/buy?feature=Agent&route=/wallet/receive&lang=de');
        window.addEventListener(
          'popstate',
          () => {
            // An address of its own for the end, so the wait below knows that Playwright has seen every move.
            window.history.replaceState({ idx: 0 }, '', `/connect?feature=Agent&first-name=Erika&${value}=1`);
            resolve();
          },
          { once: true },
        );
        window.history.back();
      }),
    PLANTED,
  );
  await page.waitForURL(/\/connect\?feature=Agent/);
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
