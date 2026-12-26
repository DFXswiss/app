/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a fetch the test body does not
 * wait for, which the stand-in answers after 500 ms. Run with a shorter wait at the end of the test (settleLimitMs), it
 * is still running when the wait ends, so its line says `unfinished` and the test fails.
 */

import { runEnvironment, test } from '../fixtures/environment';

test('a request still running when the wait at the end of the test ends', async () => {
  void fetch(`${runEnvironment().apiUrl}/v1/delayed`).catch(() => undefined);
});
