/**
 * Stand-in check (environment-run.spec.ts), never a spec of an environment: the run's wallet (fixture `runWallet` of
 * fixtures/environment.ts) against a stand-in wallet that environment-run.spec.ts serves (startWalletStandIn): its
 * /wallet asks wallet-api's authenticate/begin, shows the choice, creates a wallet with register/begin and
 * register/finish, and then shows the desk (button Settings), polls /v1/wallet/poll every 250 ms, logging a console
 * warning each time, and keeps the live-update stream /v1/wallet/events open (an event stream that never ends), as long
 * as it is open.
 *
 * The three tests run in this order in one worker: the first creates the wallet and leaves its desk inside the app, the
 * second takes no wallet while the wallet page keeps polling, the third gets the same wallet back at its desk. The
 * parent spec reads the log and the stand-in's hits: one registration, one document load of /wallet, every request of
 * the shared page in the log of the test that ran when it ended, once, and no test held by the stream (the first test
 * ends after a delivered connection and the page's reconnect, while that new connection is still open: the stand-in holds its answer until the second test releases it, and then ends the stream with 204, so no connection
 * is open when the run closes the wallet). With a refused register/finish the first
 * fails at once and the third is skipped; in a run of an odd 5-minute slot the first and the third are skipped.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

/** The wallet the first test created, which the third must get again (one worker: the module stays loaded). */
let createdWallet: string | null = null;

test('first: creates the run wallet and leaves its desk inside the app', async ({ runWallet, request }) => {
  const { page, app } = runWallet;
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  createdWallet = await page.locator('#wallet-id').textContent();
  expect(createdWallet).toMatch(/^w-/);
  // The open wallet polls in this test too.
  await expect.poll(async () => Number(await page.locator('#polls').textContent())).toBeGreaterThan(1);
  await page.getByRole('link', { name: 'Leave' }).click();
  await expect(page.getByText('elsewhere in the wallet')).toBeVisible();
  // The test ends once a stream connection was delivered (the guard cut it after its window, with the events that had
  // arrived) and the page connected again by itself, right after the stand-in opened that new connection, whose answer
  // it holds until the next test releases it: the parent spec shows from the log that this test ended while it was
  // still open. No fixed wait: the check follows what the stand-in saw.
  await expect
    .poll(
      async () => {
        const streams = (await (await request.get(`${app}/v1/wallet/streams`)).json()) as {
          delivered: number;
          held: number;
        };
        // Only a connection opened after a delivery is held: the page's reconnect, open until the release.
        return streams.delivered > 0 && streams.held > 0;
      },
      { intervals: [100], timeout: 20_000 },
    )
    .toBe(true);
});

test('between: a test without the wallet while its page keeps polling', async ({ request }) => {
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  // The stand-in held the stream connection that was open when the first test ended: released only now, after that
  // test's end, it is answered and then ended by the guard, here or later, never in the first test's log. Every later
  // connection gets 204, which ends the page's stream. The test waits until every released connection was delivered
  // and the page's next one was ended, so no stream connection is open when the run closes the wallet's context.
  const app = runEnvironment().appUrl;
  const streams = async (): Promise<{ delivered: number; ended: number }> =>
    (await (await request.get(`${app}/stand-in/delivered`)).json()) as { delivered: number; ended: number };
  const before = (await streams()).delivered;
  const { released } = (await (await request.get(`${app}/stand-in/release`)).json()) as { released: number };
  await expect
    .poll(
      async () => {
        const now = await streams();
        return now.delivered - before >= released && (released === 0 || now.ended > 0);
      },
      { intervals: [100], timeout: 20_000 },
    )
    .toBe(true);
});

test('second: gets the same wallet at its desk without a new registration', async ({ runWallet }) => {
  const { page, app } = runWallet;
  expect(new URL(page.url()).pathname).toBe('/wallet');
  expect(app).toBe(new URL(page.url()).origin);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await expect(page.locator('#wallet-id')).toHaveText(createdWallet ?? 'the first test created no wallet');
});
