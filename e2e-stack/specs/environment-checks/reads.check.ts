/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: only allowed reads through the
 * request fixture and Node's fetch. The run passes and logs each request.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';
import { STAND_IN_SECRET } from '../fixtures/environment-stand-in';

test('allowed reads pass the guard', async ({ request }) => {
  const api = runEnvironment().apiUrl;
  expect((await request.get(`${api}/v1/read?token=${STAND_IN_SECRET}&lang=en`)).status()).toBe(200);
  expect((await request.get(`${api}/v1/slow`)).status()).toBe(200);
  expect((await fetch(`${api}/v1/read`)).status).toBe(200);
});
