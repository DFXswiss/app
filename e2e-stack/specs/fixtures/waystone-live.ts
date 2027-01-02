import { expect, test, type Page, type Request } from '@playwright/test';
import { expectTestnetNetwork, testnetNotice } from './expert-mode';
import { waystoneStandard } from './waystone-standard';

/** wallet-api's live Waystone routes. */
export const LIVE = '/v1/wallet/waystone/regtest/live/';

/** A request of the page to a live Waystone route, the status of its answer, and the body of an answer 200 once read. */
export interface LiveCall {
  path: string;
  method: string;
  status: () => number | undefined;
  answer: () => { rulesVersion?: unknown } | undefined;
}

/** The page's requests to wallet-api's live Waystone routes, with each answer. */
export function recordLive(page: Page): LiveCall[] {
  const calls: LiveCall[] = [];
  page.on('request', (request: Request) => {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith(LIVE)) return;
    let status: number | undefined;
    let answer: { rulesVersion?: unknown } | undefined;
    void request
      .response()
      .then(async (response) => {
        status = response?.status();
        if (response && status === 200) answer = (await response.json()) as { rulesVersion?: unknown };
      })
      // A request the page's end or a reload cancelled has no body to read; the cases wait for the answers they need.
      .catch(() => undefined);
    calls.push({
      path: pathname.slice(LIVE.length),
      method: request.method(),
      status: () => status,
      answer: () => answer,
    });
  });
  return calls;
}

/**
 * Whether the wallet-api of the run does not offer the app's rules generation, read from the first account answer 200
 * the page got and recorded on the case. Where it does not, this proves what the wallet then shows and does: Waystone is
 * unavailable, with no alert and no Try again, and the page only read the account; the case checks the rows itself.
 */
export async function generationMissing(page: Page, live: LiveCall[]): Promise<boolean> {
  const read = () => live.find((call) => call.path === 'account' && call.answer() !== undefined);
  await expect.poll(() => read() !== undefined, { timeout: 60_000 }).toBe(true);
  const generation = read()?.answer()?.rulesVersion;
  test.info().annotations.push({ type: 'wallet-api rulesVersion', description: String(generation ?? 'none') });
  // The app's own generation (WAYSTONE_RULES_VERSION) is held to the same copy by src/__tests__/waystone-standard.test.ts.
  if (generation === waystoneStandard().rulesVersion) return false;
  await expectTestnetNetwork(page, 'waystone', 'unavailable', { timeout: 60_000 });
  const notice = testnetNotice(page, 'waystone');
  await expect(notice).toHaveCount(1);
  await expect(notice.getByRole('alert')).toHaveCount(0);
  await expect(notice.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  expect(live.filter((call) => call.path !== 'account' || call.method !== 'GET')).toEqual([]);
  return true;
}
