/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a write the list does not allow,
 * through the request fixture and through Node's fetch. The test catches both refusals and passes by itself; the run
 * still fails and names them, because the guard fails the test at its end and the reporter fails the run.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

test('a request outside the list is refused before it leaves', async ({ request }) => {
  const api = runEnvironment().apiUrl;
  expect((await request.get(`${api}/v1/read`)).status()).toBe(200);
  await expect(request.post(`${api}/v1/write`, { data: {} })).rejects.toThrow(/Blocked POST/);
  await expect(fetch(`${api}/v1/write`, { method: 'DELETE' })).rejects.toThrow(/Blocked DELETE/);
});
