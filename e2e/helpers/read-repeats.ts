import { expect, type Locator, type Page, type Request } from '@playwright/test';

/**
 * A read that fails with a network error or a 5xx is asked again by the app after the waits of that read
 * (src/util/retried-read.util.ts); only then the page shows the failure. A test whose read fails every time passes
 * these waits with the clock of the page instead of waiting for them:
 *
 *   const passRepeats = await readRepeats(page, '/v1/auth/merge', READ_RETRY_DELAYS_MS);
 *   ... what sends the read ...
 *   await passRepeats(failure);
 *
 * `delays` are the waits of the read the test passes: the constant the app gives that read. `readRepeats` takes over
 * the clock of the page, which goes on in real time, and counts the failed answers of `GET <path>` from then on.
 * `passRepeats` moves the clock by the wait that follows each failed answer, until the read was asked for the last
 * time or `shown` is on the page (a step of the page with a deadline of its own may show the failure earlier). A spec
 * that has set the clock of the page itself (a fixed time) says so with `hasClock`: its time stays.
 */
export async function readRepeats(
  page: Page,
  path: string,
  delays: readonly number[],
  hasClock = false,
): Promise<(shown: Locator) => Promise<void>> {
  if (!hasClock) await page.clock.install();

  let failed = 0;
  const isRead = (request: Request) => request.method() === 'GET' && new URL(request.url()).pathname === path;
  page.on('response', (response) => {
    if (response.status() >= 500 && isRead(response.request())) failed += 1;
  });
  page.on('requestfailed', (request) => {
    if (isRead(request)) failed += 1;
  });

  return async (shown) => {
    for (const [tries, delay] of delays.entries()) {
      await expect
        .poll(async () => failed > tries || (await shown.isVisible()), {
          message: `GET ${path} failed ${failed} times, expected more than ${tries}`,
          timeout: 20_000,
        })
        .toBe(true);
      if (await shown.isVisible()) return;
      // the app starts its wait once it has read the failed answer: two turns of the page later it has
      await page.evaluate(() => new Promise<void>((done) => setTimeout(() => setTimeout(done))));
      await page.clock.fastForward(delay);
    }
  };
}
