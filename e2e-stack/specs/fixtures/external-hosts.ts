import type { BrowserContext, Page, Route } from '@playwright/test';

/**
 * Hosts the browser is allowed to reach in the test stack: the stack itself, nothing else.
 *
 * A host missing from this list does not error — it gets the empty 200 below, which looks like a
 * blank page rather than a blocked request. Anything the suite legitimately navigates to therefore
 * belongs here; the widget host was learned that way.
 *
 * Its own module (re-exported by fixtures/index.ts), so fixtures/environment.ts can use it in the test stack without
 * importing the database helpers fixtures/index.ts carries.
 */
function stackHosts(): Set<string> {
  const hosts = new Set(['localhost', '127.0.0.1']);
  const stackUrls = [
    process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test',
    process.env.E2E_API_URL ?? 'http://api:3000',
    process.env.E2E_WIDGET_URL ?? 'http://frontend-widget',
  ];
  for (const raw of stackUrls) {
    hosts.add(new URL(raw).hostname);
  }
  return hosts;
}

/**
 * Answers every browser request that leaves the stack with an empty 200.
 *
 * The sandbox network has no route to the internet, so anything the app pulls from a third party
 * (the login tiles load their images from dfx.swiss, for one) fails DNS resolution and shows up as a
 * console error. Left alone, that noise would drown the console assertions every screen test wants
 * to make. Answering instead of aborting keeps the request from failing at all — an aborted request
 * logs an error of its own. Serving no third-party content, fonts included, is also the honest state
 * of affairs: the app has to work without it.
 *
 * It covers `page` only: a spec that opens another page calls it there before the first `goto`.
 */
export async function isolateFromExternalHosts(page: Page): Promise<void> {
  await page.route('**/*', answerExternalHosts(stackHosts()));
}

function answerExternalHosts(allowed: Set<string>): (route: Route) => Promise<void> {
  return async (route) => {
    const host = new URL(route.request().url()).hostname;
    if (allowed.has(host)) return route.continue();
    return route.fulfill({ status: 200, contentType: 'text/plain', body: '' });
  };
}

/**
 * The same answer for every page of a browser context, also a page the app opens itself (a link with target _blank),
 * which a spec cannot reach before its first request.
 */
export async function isolateContextFromExternalHosts(context: BrowserContext): Promise<void> {
  await context.route('**/*', answerExternalHosts(stackHosts()));
}
