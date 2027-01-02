/**
 * A changed answer of one endpoint, planted in the browser of a ci-only proof (master-data-proof.spec.ts,
 * test-customer-proof.spec.ts): the stack's real answer passes through a fault, and everything else stays real, so the
 * fault alone is what a check can fail on. And the one changed request of both proofs (loseAssetQuery), and a body
 * given as text for the one endpoint whose answer may be empty (plantBody).
 *
 * Not a listed module (ALLOWED_LOCAL_MODULES of test-environments.ts): it reroutes a request, which no shared test may.
 */

import type { APIResponse, Page, Route } from '@playwright/test';

export interface PlantedAnswer {
  status: number;
  json: unknown;
  headers: Record<string, string>;
}

export type Fault = (real: PlantedAnswer) => PlantedAnswer;

/** The control: the real answer through the same change unaltered. */
export const UNCHANGED: Fault = (real) => real;
export const NOT_SERVED: Fault = (real) => ({ ...real, status: 503, json: { statusCode: 503, message: 'not served' } });

/**
 * Takes `includePrivate=true` out of the page's own request for the assets, before the page loads: its fetch loses the
 * query, so the changed request is the one the page sends.
 */
export async function loseAssetQuery(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const ask = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, window.location.href);
      if (url.pathname !== '/v1/asset') return ask(input, init);
      url.searchParams.delete('includePrivate');
      return ask(input instanceof Request ? new Request(url, input) : url, init);
    };
  });
}

interface PlantedRoute {
  matches: (url: URL) => boolean;
  handler: (route: Route) => Promise<void>;
  /** The answers being given right now. */
  inFlight: Set<Promise<void>>;
}

/** The planted answers of each page that have not ended yet. */
const plantedOn = new WeakMap<Page, PlantedRoute[]>();

/** Routes every GET of `path` to `answer` until endPlantedAnswers; every other method goes on to the page's own routes. */
async function plantRoute(page: Page, path: string, answer: (route: Route) => Promise<void>): Promise<void> {
  const inFlight = new Set<Promise<void>>();
  const planted: PlantedRoute = {
    matches: (url) => url.pathname === path,
    handler: (route) => {
      const given = route.request().method() === 'GET' ? answer(route) : route.fallback();
      const settled = given.then(
        () => undefined,
        () => undefined,
      );
      inFlight.add(settled);
      void settled.then(() => inFlight.delete(settled));
      // The answer itself, not `settled`: an error of it still fails the test.
      return given;
    },
    inFlight,
  };
  plantedOn.set(page, [...(plantedOn.get(page) ?? []), planted]);
  await page.route(planted.matches, planted.handler);
}

/**
 * Ends every planted answer while its page is still open: no further request reaches one, and those in flight are given
 * first. A page may ask for a path again after the check has its verdict, and a page that closed under that request would
 * fail the test. An error of an answer still fails the test. Every spec that plants calls this after each test.
 *
 * It ends the planted answers alone. page.unrouteAll would also take the route the `page` fixture answers every host
 * outside the stack with (isolateFromExternalHosts), and what the test loads next would run without it.
 */
export async function endPlantedAnswers(page: Page): Promise<void> {
  const planted = plantedOn.get(page) ?? [];
  plantedOn.delete(page);
  for (const { matches, handler } of planted) await page.unroute(matches, handler);
  // page.unroute does not wait for a handler that runs.
  await Promise.all(planted.flatMap(({ inFlight }) => [...inFlight]));
}

/**
 * Answers every GET of `path` with the status and the headers of the stack's real answer and the text `body` in place of
 * its body, or with `status` in place of its status; counts the answers like plant. For an endpoint whose real answer
 * may have no body at all (the info banner), which plant cannot read as JSON. `body` undefined keeps the real body.
 */
export async function plantBody(
  page: Page,
  path: string,
  { body, status }: { body?: string; status?: number },
): Promise<{ answers: number }> {
  const planted = { answers: 0 };
  await plantRoute(page, path, async (route) => {
    const response: APIResponse = await route.fetch();
    const headers = response.headers();
    delete headers['content-length'];
    delete headers['content-encoding'];
    const real = await response.text();
    planted.answers += 1;
    await route.fulfill({ status: status ?? response.status(), headers, body: body ?? real });
  });
  return planted;
}

/**
 * Answers every GET of `path` with the stack's real answer changed by `fault`, and counts the answers, each one when it
 * is ready and before the page can see it. It lasts until endPlantedAnswers.
 */
export async function plant(page: Page, path: string, fault: Fault): Promise<{ answers: number }> {
  const planted = { answers: 0 };
  await plantRoute(page, path, async (route) => {
    const response: APIResponse = await route.fetch();
    const headers = response.headers();
    // They describe the body as it was sent, and the body is written anew here.
    delete headers['content-length'];
    delete headers['content-encoding'];
    const answer = fault({ status: response.status(), json: await response.json(), headers });
    planted.answers += 1;
    await route.fulfill(answer);
  });
  return planted;
}
