/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: one passing test and a final
 * afterAll whose fetch the guard refuses (no test runs then) and which catches the refusal. The refusal still lands in
 * the log as a blocked request line and fails the run.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

test('a test that passes before the final afterAll', async () => {
  expect(runEnvironment().name).toBe('stand-in');
});

test.afterAll(async () => {
  await fetch(`${runEnvironment().apiUrl}/v1/read`, { method: 'DELETE' }).catch(() => undefined);
});
