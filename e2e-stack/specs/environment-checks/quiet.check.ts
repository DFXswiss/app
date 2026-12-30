/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a test that sends nothing, so a
 * run fails only for what the reporter finds (the versions of the app and the API).
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

test('a test that sends nothing', async () => {
  expect(runEnvironment().name).toBe('stand-in');
});
