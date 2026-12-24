/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a request with `maxRetries`, which
 * Playwright would send again after a reset connection, is refused before it leaves; the same request without it is
 * sent once, loses its connection (the stand-in resets the first one) and is logged as failed, not retried.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

test('a retry is refused, a reset connection is not retried', async ({ request }) => {
  const api = runEnvironment().apiUrl;
  await expect(request.get(`${api}/v1/reset`, { maxRetries: 2 })).rejects.toThrow(/Blocked GET .*maxRetries 2/);
  await expect(request.get(`${api}/v1/reset`)).rejects.toThrow();
});
