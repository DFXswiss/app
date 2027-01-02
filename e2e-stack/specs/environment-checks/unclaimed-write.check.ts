/**
 * Stand-in check (test-environments.unit.spec.ts), never a spec of an environment: in a run that only reads, a write the
 * list names leaves only as the claimed request (sendClaimedWrite), once, with exactly its method and address.
 */

import { expect, runEnvironment, sendClaimedWrite, test } from '../fixtures/environment';

const api = runEnvironment().apiUrl;
const SIGN_IN = `${api}/v1/auth/signIn`;
const REFUSED = /^Blocked POST \S+, a write, and a run on stand-in sends reads only/;

const outcome = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => 'sent',
    (error: Error) => error.message,
  );

test('a write of the list that nothing claimed', async ({ request }) => {
  expect(await outcome(request.post(SIGN_IN, { data: {} }))).toMatch(REFUSED);
  expect(await outcome(request.fetch(SIGN_IN, { method: 'post', data: {} }))).toMatch(REFUSED);
  expect(await outcome(fetch(SIGN_IN, { method: 'POST', body: '{}' }))).toMatch(REFUSED);
});

test('a claimed write passes once, and nothing else with it', async ({ request }) => {
  const second: Array<Promise<string>> = [];
  // Another address of the list, and the same address with a query, are not the claimed one.
  for (const other of [`${api}/v1/auth/other`, `${SIGN_IN}?again=1`]) {
    expect(await outcome(sendClaimedWrite('POST', SIGN_IN, () => request.post(other, { data: {} })))).toMatch(REFUSED);
  }
  // The claim ended with that call.
  expect(await outcome(request.post(SIGN_IN, { data: {} }))).toMatch(REFUSED);
  const first = sendClaimedWrite('POST', SIGN_IN, () => {
    const sent = request.post(SIGN_IN, { data: {} });
    second.push(outcome(request.post(SIGN_IN, { data: {} })));
    return sent;
  });
  expect((await first).status()).toBe(201);
  expect(await second[0]).toMatch(REFUSED);
});
