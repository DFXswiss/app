/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: one passing test, and at the end
 * of the worker the line the guard writes for what happened after the last test (fixtures/environment.ts,
 * refusedAfterTests) with one request line only: an allowed GET the browser sent without the guard's route, the line
 * the final look at the page of the run's wallet writes (uncheckedRecord), which names no violation. The reporter must
 * still fail the run for it, as it does for the same line in the log of a test. Beside it an unfinished request with
 * its line and its violation in other words (a prefix, the time it waited), which the run names once.
 */

import { expect, runEnvironment, test as base } from '../fixtures/environment';
import { REFUSED_AFTER_TESTS, requestRecord } from '../fixtures/test-environments';

const test = base.extend<object, { afterTests: void }>({
  afterTests: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await use();
      const api = runEnvironment().apiUrl;
      const unchecked = requestRecord({
        source: 'browser',
        method: 'GET',
        url: `${api}/v1/read`,
        timing: 'none',
        outcome: 'unchecked',
        reason: "the browser sent it without the guard's route",
      });
      // A request with both a line and a violation, in other words: named once, by its violation.
      const unfinished = requestRecord({
        source: 'browser',
        method: 'GET',
        url: `${api}/v1/delayed`,
        timing: 'none',
        outcome: 'unfinished',
        reason: 'still running when the context closed',
      });
      const violations = [
        `between two tests, on the page of the run's wallet: unfinished GET ${api}/v1/delayed: still running when the context closed, no answer after 1234 ms`,
      ];
      process.stdout.write(
        `${REFUSED_AFTER_TESTS}${JSON.stringify({ records: [unchecked, unfinished], violations })}\n`,
      );
    },
    { scope: 'worker', auto: true },
  ],
});

test('a test that passes before the end of the worker', async () => {
  expect(runEnvironment().name).toBe('stand-in');
});
