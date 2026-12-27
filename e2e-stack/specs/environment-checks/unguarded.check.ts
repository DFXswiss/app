/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a test that takes `test` from
 * @playwright/test instead of fixtures/environment.ts has no request guard and writes no log, so the run fails as
 * incomplete. (checkEnvironmentSpecs refuses such a spec before any run; this proves the run-time half.)
 */

import { expect, test } from '@playwright/test';

test('a test without the guard', async () => {
  expect(1).toBe(1);
});
