/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a test whose page starts a read
 * and then runs a function of a script file of the build that never returns, so the page answers nothing any more,
 * and that fails. The run must keep, besides what every failed test keeps, what that page is doing
 * (fixtures/failure-evidence.ts): the stack of its script, which names that function and its place in the file, the
 * processor time of its renderer, and the read that never got its end (environment-run.spec.ts looks for them).
 */

import { expect, test } from '../fixtures/environment';

test('a failed test whose page no longer answers keeps where its script stands', async ({ page }) => {
  // An allowed read, shown as the page.
  await page.goto('/v1/read?feature=Agent');
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/static/js/main.0a1b2c3d.js';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('the script of the stand-in did not load'));
      document.head.appendChild(script);
    });
    // A read the page starts and never takes the answer of: the function below holds the page from the next task on.
    document.createElement('img').src = '/v1/read?feature=Agent';
    window.setTimeout(() => (window as unknown as { __standInSpin: () => void }).__standInSpin(), 0);
  });
  // The page's next task is the function that never returns.
  await page.waitForTimeout(500);
  expect('a page that answers', 'the failure this check is for').toBe('a page whose script never returns');
});
