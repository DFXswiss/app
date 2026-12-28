/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: one passing test, and at the end
 * of the worker the line the guard writes for what happened after the last test (fixtures/environment.ts,
 * refusedAfterTests) with one request line only: an allowed GET the browser sent without the guard's route, the line
 * the final look at the page of the run's wallet writes (uncheckedRecord), which names no violation. The reporter must
 * still fail the run for it, as it does for the same line in the log of a test.
 */

import { expect, runEnvironment, test as base } from '../fixtures/environment';
import { REFUSED_AFTER_TESTS, requestRecord } from '../fixtures/test-environments';

const test = base.extend<object, { afterTests: void }>({
  afterTests: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await use();
      const record = requestRecord({
        source: 'browser',
        method: 'GET',
        url: `${runEnvironment().apiUrl}/v1/read`,
        timing: 'none',
        outcome: 'unchecked',
        reason: "the browser sent it without the guard's route",
      });
      process.stdout.write(`${REFUSED_AFTER_TESTS}${JSON.stringify({ records: [record], violations: [] })}\n`);
    },
    { scope: 'worker', auto: true },
  ],
});

test('a test that passes before the end of the worker', async () => {
  expect(runEnvironment().name).toBe('stand-in');
});
