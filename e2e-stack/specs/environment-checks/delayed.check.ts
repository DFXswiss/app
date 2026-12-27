/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: requests the test body does not
 * wait for, still running when it ends (the stand-in answers /v1/delayed after 500 ms). The end of the test waits for
 * them (TestLog.settle), so each is logged with its outcome and none disappears from a passing log.
 */

import { runEnvironment, test } from '../fixtures/environment';

test('requests still running when the test ends are logged', async ({ request }) => {
  const api = runEnvironment().apiUrl;
  void fetch(`${api}/v1/delayed`).catch(() => undefined);
  void request.get(`${api}/v1/delayed`, { params: { via: 'request' } }).catch(() => undefined);
});
