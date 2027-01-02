/**
 * The CORS preflight of the lists front-api holds itself: the OPTIONS request a browser sends before each GET of the
 * app for the languages, the countries, the currencies, the assets and the info banner. Each test sends that request as
 * a browser does, from the origin of the app, and demands an answer that lets the browser send the GET: an ok status,
 * and the origin, the method and the headers of the app's request allowed.
 *
 * No page test sees a preflight: behind the request guard Playwright answers each one itself, and the real request
 * never leaves the browser. So the tests here send it with the `request` fixture, which the guard checks against the
 * list and logs (fixtures/preflight.ts says how this was found and what the check demands).
 *
 * Today front-api forwards these requests to the DFX API, so no test here demands the header `x-front-api`; each
 * records who answered as the annotation `answered-by`. Once front-api answers the preflight of a path itself, one line
 * of PREFLIGHTS in fixtures/preflight.ts makes its test demand the header.
 *
 * The request is no real flow of the app: it is the one request of the flow that no page test can see. That the GET
 * behind it works in the app is checked by master-data.spec.ts and test-customer.spec.ts.
 *
 * preflight.unit.spec.ts proves on the same check that a 503, a redirect, and an answer that allows another origin,
 * lacks a header of the app's request or names no GET fail it.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: it opens no page.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { test } from '../fixtures/environment';
import { checkPreflight, preflightOf } from '../fixtures/preflight';

test.describe('The preflight of the lists front-api holds', () => {
  test(
    'the API allows origin, method and headers of the app before it asks for the languages',
    {
      annotation: [
        { type: 'topic-group', description: 'API / Preflight' },
        { type: 'topic-label', description: 'Browser may ask for the languages' },
      ],
    },
    async ({ request }) => {
      await checkPreflight(request, preflightOf('/v1/language'));
    },
  );

  test(
    'the API allows origin, method and headers of the app before it asks for the countries',
    {
      annotation: [
        { type: 'topic-group', description: 'API / Preflight' },
        { type: 'topic-label', description: 'Browser may ask for the countries' },
      ],
    },
    async ({ request }) => {
      await checkPreflight(request, preflightOf('/v1/country'));
    },
  );

  test(
    'the API allows origin, method and headers of the app before it asks for the currencies',
    {
      annotation: [
        { type: 'topic-group', description: 'API / Preflight' },
        { type: 'topic-label', description: 'Browser may ask for the currencies' },
      ],
    },
    async ({ request }) => {
      await checkPreflight(request, preflightOf('/v1/fiat'));
    },
  );

  test(
    'the API allows origin, method and headers of the app before it asks for the assets',
    {
      annotation: [
        { type: 'topic-group', description: 'API / Preflight' },
        { type: 'topic-label', description: 'Browser may ask for the assets' },
      ],
    },
    async ({ request }) => {
      await checkPreflight(request, preflightOf('/v1/asset'));
    },
  );

  test(
    'the API allows origin, method and headers of the app before it asks for the info banner',
    {
      annotation: [
        { type: 'topic-group', description: 'API / Preflight' },
        { type: 'topic-label', description: 'Browser may ask for the info banner' },
      ],
    },
    async ({ request }) => {
      await checkPreflight(request, preflightOf('/v1/setting/infoBanner'));
    },
  );
});
