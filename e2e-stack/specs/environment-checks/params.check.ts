/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: the request fixture's `params`
 * are part of the address the guard checks and logs, as Playwright sends it (an object appended, a string as the
 * query), and a sensitive value in them is redacted in the log.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';
import { STAND_IN_SECRET } from '../fixtures/environment-stand-in';

test('params are part of the checked and logged address', async ({ request }) => {
  const api = runEnvironment().apiUrl;
  expect((await request.get(`${api}/v1/read?lang=en`, { params: { page: 2 } })).status()).toBe(200);
  expect((await request.get(`${api}/v1/read`, { params: `token=${STAND_IN_SECRET}` })).status()).toBe(200);
  expect((await request.get(`${api}/v1/read`, { params: new URLSearchParams({ otp: '123456' }) })).status()).toBe(200);
});
