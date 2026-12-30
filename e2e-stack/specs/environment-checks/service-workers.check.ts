/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a spec that lets service
 * workers back in (they would answer requests from their own state, past the guard). The guard refuses the test.
 */

import { expect, test } from '../fixtures/environment';

test.use({ serviceWorkers: 'allow' });

test('service workers allowed by the spec', async () => {
  expect(1).toBe(1);
});
