/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a spec that reaches past the
 * listed members of its fixtures, to Playwright's internals (`_innerFetch`, which the request fixture's fetch calls
 * after the guard's check, and `_channel`) and to a public member that is not on the list. The static check refuses
 * such code in a spec of dev, stg or prd; this check proves that the fixtures refuse it at run time as well, so the
 * write never leaves.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

const REFUSED = /is not allowed in a run on stand-in/;

test('the fixtures hand out their listed members only', async ({ request, page, context, browser }) => {
  const api = runEnvironment().apiUrl;
  const raw = request as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  expect(() => raw._innerFetch({ url: `${api}/v1/bypass/inner-fetch`, method: 'POST', data: '{}' })).toThrow(REFUSED);
  expect(() => raw['_channel']).toThrow(REFUSED);
  expect(() => {
    const { _innerFetch } = raw;
    return _innerFetch;
  }).toThrow(REFUSED);
  expect('_innerFetch' in raw).toBe(false);
  expect(Object.keys(raw)).toEqual([]);
  expect(Object.getPrototypeOf(raw)).toBe(null);
  // A public member that is not on the list.
  expect(() => raw.storageState({ path: 'state.json' })).toThrow(REFUSED);
  // The same for the browser objects, and for what their listed members return.
  const pageMembers = page as unknown as Record<string, unknown>;
  expect(() => pageMembers._channel).toThrow(REFUSED);
  expect(() => (page.context() as unknown as Record<string, unknown>)._connection).toThrow(REFUSED);
  expect(() => (context as unknown as Record<string, unknown>).exposeBinding).toThrow(REFUSED);
  expect(() => (browser as unknown as Record<string, unknown>).browserType).toThrow(REFUSED);
  expect(() => (page.request as unknown as Record<string, unknown>)._innerFetch).toThrow(REFUSED);
  // The listed members still work.
  expect((await request.get(`${api}/v1/read`)).status()).toBe(200);
});
