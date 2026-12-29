/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: the page loads a script from
 * /v1/cut, whose answer announces 1000 bytes, sends 10 and loses its connection. The guard's own client fails it, the
 * guard aborts the browser's request with `failed`, and the browser reports `net::ERR_FAILED` - what a script of a page
 * on dev showed. The script's load fails at once instead of waiting until the test times out.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

test('a page script whose answer breaks off in its body', async ({ page }) => {
  await page.goto(`${runEnvironment().appUrl}/v1/read`);
  const result = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const script = document.createElement('script');
        script.src = '/v1/cut';
        script.onload = () => resolve('loaded');
        script.onerror = () => resolve('failed');
        document.head.appendChild(script);
      }),
  );
  expect(result).toBe('failed');
});
