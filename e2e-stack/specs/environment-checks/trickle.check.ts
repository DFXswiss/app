/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a read whose answer never
 * completes (/v1/trickle: one byte every 100 ms, so the connection is never idle). Run with a short limit of the
 * guard's own client (requestLimitMs), the guard ends it at that limit for the whole request, and the fetch fails with
 * the guard's reason.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

test('a read whose answer keeps trickling', async () => {
  const failure = await fetch(`${runEnvironment().apiUrl}/v1/trickle`).then(
    () => 'answered',
    (error: Error) => error.message,
  );
  expect(failure).toMatch(/^fetch failed: no complete answer within \d+ ms$/);
});
