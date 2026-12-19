/**
 * The frontend-pages service (compose.yml, images/frontend-pages): the app as Cloudflare Pages serves it in production,
 * with public/_headers, public/_redirects, public/_routes.json and functions/, and four builds of this checkout whose
 * live one a test switches. Switching is a deploy: from the next request on, the same origin answers with the files of
 * the other build, and the files only the earlier build had are gone (functions/[[path]].js answers them 404).
 *
 *   a         the commit under test, built with the switch set of the run (fixtures/feature-switches.ts)
 *   b         the next deploy: a with one change in the buy chunk (it marks the document, see BUY_CHUNK_MARK) and its
 *             own build ID, which the menu shows
 *   b-broken  b without /icons/icon-512.png, a file of the app shell: the new worker cannot keep its shell
 *   off       a with the switch pwaAppShell off
 *
 * The browser opens it at http://localhost:3004 (a socat forwarder in the tests container): a secure context, where
 * browsers allow a service worker; the stack host names are plain HTTP.
 */
import { spawn } from 'child_process';
import { connect } from 'net';
import { expect, type BrowserContext, type Page, type Worker } from '@playwright/test';

export const PAGES_PORT = 3004;
export const PAGES_ORIGIN = `http://localhost:${PAGES_PORT}`;
export const PAGES_WORKER_URL = `${PAGES_ORIGIN}/service-worker.js`;

export type PagesBuild = 'a' | 'b' | 'b-broken' | 'off';

/** The build ID each build shows at the foot of the menu (REACT_APP_BUILD_ID of build-all.sh). */
export const BUILD_ID: Readonly<Record<PagesBuild, string>> = {
  a: 'e2e-pages-a',
  b: 'e2e-pages-b',
  'b-broken': 'e2e-pages-b',
  off: 'e2e-pages-off',
};

/** The value of `document.documentElement.dataset.e2eBuyScreen` once the buy chunk of b ran (next-deploy.mjs). */
export const BUY_CHUNK_MARK = 'next-deploy';

export const SHELL_CACHE_PREFIX = 'dfx-app-shell-';
export const STATIC_CACHE = 'dfx-app-static';

function controlUrl(): string {
  return process.env.E2E_FRONTEND_PAGES_CONTROL_URL ?? 'http://frontend-pages:8099';
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

/** Starts the forwarder of http://localhost:3004 to frontend-pages once per test process. */
export async function ensurePagesHost(): Promise<void> {
  if (await portOpen(PAGES_PORT)) return;
  await new Promise<void>((resolve, reject) => {
    const child = spawn('socat', [`TCP-LISTEN:${PAGES_PORT},bind=127.0.0.1,fork,reuseaddr`, 'TCP:frontend-pages:80'], {
      stdio: 'ignore',
      detached: true,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (await portOpen(PAGES_PORT)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The frontend-pages forwarder is not listening on 127.0.0.1:${PAGES_PORT}`);
}

/** Makes `build` the live build of frontend-pages: a deploy. */
export async function deploy(build: PagesBuild): Promise<void> {
  const answer = await fetch(`${controlUrl()}/build/${build}`, { method: 'PUT' });
  if (!answer.ok) throw new Error(`frontend-pages did not switch to ${build}: ${answer.status} ${await answer.text()}`);
  const { build: live } = (await answer.json()) as { build: string };
  if (live !== build) throw new Error(`frontend-pages serves ${live} after the switch to ${build}`);
}

/**
 * Takes the browser off the network for `run` and puts it back afterwards: the context's offline mode for the pages,
 * and frontend-pages unreachable for what that mode does not cover, the browser's own update check of the worker.
 */
export async function whileOffline<T>(context: BrowserContext, run: () => Promise<T>): Promise<T> {
  const reach = async (reachable: boolean): Promise<void> => {
    const answer = await fetch(`${controlUrl()}/reachable/${reachable}`, { method: 'PUT' });
    if (!answer.ok) throw new Error(`frontend-pages did not set reachable ${reachable}: ${answer.status}`);
  };
  await reach(false);
  await context.setOffline(true);
  try {
    return await run();
  } finally {
    await context.setOffline(false);
    await reach(true);
  }
}

/** The files of a build under /static/ and its main script, as the build wrote them (asset-manifest.json). */
export interface BuildFiles {
  main: string;
  statics: string[];
}

export async function buildFiles(build: PagesBuild): Promise<BuildFiles> {
  const answer = await fetch(`${controlUrl()}/files/${build}`);
  if (!answer.ok) throw new Error(`frontend-pages has no file list of ${build}: ${answer.status}`);
  return (await answer.json()) as BuildFiles;
}

/** What the browser keeps for the origin: every cache of the app with the paths it holds. */
export async function keptPaths(page: Page): Promise<Record<string, string[]>> {
  return page.evaluate(async () => {
    const kept: Record<string, string[]> = {};
    for (const name of await caches.keys()) {
      kept[name] = (await (await caches.open(name)).keys()).map((request) => new URL(request.url).pathname).sort();
    }
    return kept;
  });
}

/** The shell caches among `kept`, by name. */
export function shellCaches(kept: Record<string, string[]>): string[] {
  return Object.keys(kept).filter((name) => name.startsWith(SHELL_CACHE_PREFIX));
}

/** The state of the registration of the worker as the page sees it. */
export interface WorkerState {
  controlled: boolean;
  active: string | null;
  waiting: string | null;
  installing: string | null;
}

export async function workerState(page: Page): Promise<WorkerState> {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration('/');
    return {
      controlled: navigator.serviceWorker.controller !== null,
      active: registration?.active?.state ?? null,
      waiting: registration?.waiting?.state ?? null,
      installing: registration?.installing?.state ?? null,
    };
  });
}

/** Every registration of the origin, by scope. */
export async function registrations(page: Page): Promise<string[]> {
  return page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope));
}

/**
 * The position off of the switch pwaAppShell on a started page of the live build (the switch set of the run holds it
 * off): after a while the page registers no worker, no worker controls it, and the origin keeps no cache of the app.
 */
export async function expectNoWorker(page: Page): Promise<void> {
  await page.waitForTimeout(3000);
  expect(await registrations(page)).toEqual([]);
  expect(await workerState(page)).toEqual({ controlled: false, active: null, waiting: null, installing: null });
  expect(Object.keys(await keptPaths(page)).filter((name) => name.startsWith('dfx-app-'))).toEqual([]);
}

/** The main script the page runs (the script tag of its document). */
export async function runningMain(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const script = document.querySelector<HTMLScriptElement>('script[src*="/static/js/main."]');
    return script ? new URL(script.src).pathname : null;
  });
}

/** The build ID at the foot of the menu: opens the menu, reads it, closes it again. */
export async function shownBuildId(page: Page): Promise<string> {
  const menuButton = page.locator('button[aria-controls="dfx-navigation-menu"]');
  await menuButton.click({ timeout: 20000 });
  const shown = page.locator('#dfx-navigation-menu p').filter({ hasText: /^e2e-pages-/ });
  await shown.waitFor({ state: 'visible', timeout: 15000 });
  const text = (await shown.innerText()).trim();
  // The open menu lays a layer over the page; a click where the button is closes the menu, whichever gets it.
  await menuButton.click({ force: true });
  await shown.waitFor({ state: 'detached', timeout: 15000 });
  return text;
}

/** Opens the menu and follows its link `name` inside the running app, as a customer does. */
export async function followMenuLink(page: Page, name: string): Promise<void> {
  await page.locator('button[aria-controls="dfx-navigation-menu"]').click({ timeout: 20000 });
  await page.locator('#dfx-navigation-menu').getByRole('link', { name, exact: true }).click();
}

/** The service worker of the origin as Playwright sees it, to read the registration while no page of it is open. */
export async function pagesWorker(page: Page): Promise<Worker> {
  const context = page.context();
  const known = context.serviceWorkers().find((worker) => worker.url() === PAGES_WORKER_URL);
  return known ?? context.waitForEvent('serviceworker', (worker) => worker.url() === PAGES_WORKER_URL);
}
