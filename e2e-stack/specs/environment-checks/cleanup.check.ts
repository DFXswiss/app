/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: one passing test leaves a cleanup
 * that uses its request fixture, and a final afterAll calls it and catches the refusal. The guard writes the refusal
 * after the log of that test is written, so it lands in the log at the end of the worker and fails the run.
 */

import { runEnvironment, test } from '../fixtures/environment';

let cleanup: (() => Promise<unknown>) | undefined;

test('a test that leaves a cleanup with its request fixture', async ({ request }) => {
  cleanup = () => request.delete(`${runEnvironment().apiUrl}/v1/read`).catch(() => undefined);
});

test.afterAll(async () => {
  await cleanup?.();
});
