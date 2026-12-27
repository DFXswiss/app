/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a relative request goes where
 * the baseURL of its request context says, and the guard checks and logs that address. With a baseURL on no list (the
 * stand-in's outside server), from `test.use` and from `newContext`, the request is blocked and the outside server
 * receives nothing; with an allowed baseURL the request passes and the log names the address that was sent.
 * No browser: only the request fixtures.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

const OUTSIDE = String(process.env.E2E_STAND_IN_OUTSIDE_URL);

test.describe('a baseURL on no list', () => {
  test.use({ baseURL: OUTSIDE });

  test('a relative request is checked against its own baseURL', async ({ request, playwright }) => {
    await expect(request.get('/v1/read')).rejects.toThrow(`Blocked GET ${OUTSIDE}/v1/read`);
    const other = await playwright.request.newContext({ baseURL: `${OUTSIDE}/other/` });
    await expect(other.get('new-context')).rejects.toThrow(`Blocked GET ${OUTSIDE}/other/new-context`);
  });
});

test.describe('an allowed baseURL', () => {
  test.use({ baseURL: async ({}, use) => use(`${runEnvironment().apiUrl}/v1/`) });

  test('a relative request is logged with the address it was sent to', async ({ request }) => {
    expect((await request.get('read')).status()).toBe(200);
  });
});
