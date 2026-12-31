/**
 * A changed answer of one endpoint, planted in the browser of a ci-only proof (master-data-proof.spec.ts,
 * test-customer-proof.spec.ts): the stack's real answer passes through a fault, and everything else stays real, so the
 * fault alone is what a check can fail on.
 *
 * Not a listed module (ALLOWED_LOCAL_MODULES of test-environments.ts): it reroutes a request, which no shared test may.
 */

import type { APIResponse, Page } from '@playwright/test';

export interface PlantedAnswer {
  status: number;
  json: unknown;
  headers: Record<string, string>;
}

export type Fault = (real: PlantedAnswer) => PlantedAnswer;

/** The control: the real answer through the same change unaltered. */
export const UNCHANGED: Fault = (real) => real;
export const NOT_SERVED: Fault = (real) => ({ ...real, status: 503, json: { statusCode: 503, message: 'not served' } });

/** Answers every GET of `path` with the stack's real answer changed by `fault`, and counts the answers. */
export async function plant(page: Page, path: string, fault: Fault): Promise<{ answers: number }> {
  const planted = { answers: 0 };
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response: APIResponse = await route.fetch();
      const headers = response.headers();
      // They describe the body as it was sent, and the body is written anew here.
      delete headers['content-length'];
      delete headers['content-encoding'];
      planted.answers += 1;
      await route.fulfill(fault({ status: response.status(), json: await response.json(), headers }));
    },
  );
  return planted;
}
