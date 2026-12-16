import { spawn } from 'node:child_process';
import net from 'node:net';
import { expect, type Page, type Request, type Response } from '@playwright/test';
import { switchSet } from './feature-switches';

/**
 * The passkey wallet on the hosted relying parties, inside the harness (compose.yml, "The hosted relying parties"):
 * the app built for STG and DEV, served on its hosted name over HTTPS by tls-edge and on http://localhost through a
 * forwarder in this container, against wallet-api in STG and DEV behind front-api-stg / front-api-dev on the hosted API name.
 *
 * The browser resolves only the four hosted names to tls-edge (HOSTED_RESOLVER_ARGS); it trusts tls-edge's
 * certificate authority of this run (images/playwright/entrypoint.sh). No request leaves the sandbox network.
 */

export type HostedEnv = 'stg' | 'dev';

export type HostedSite = {
  /** The page host of the deployed app, its relying party. */
  readonly appHost: string;
  /** The API host the build calls; its front-api sends /v1/wallet/* to wallet-api in this environment. */
  readonly apiHost: string;
  /** The port of the build on http://localhost (PASSKEY_LOCAL_ORIGIN of wallet-api in this environment). */
  readonly localPort: number;
  /** The service that serves the build in the sandbox network. */
  readonly frontend: string;
  /** The front-api behind the API host in the sandbox network (tls-edge's proxy_pass, images/tls-edge/nginx.conf). */
  readonly frontApi: string;
};

export const HOSTED: Readonly<Record<HostedEnv, HostedSite>> = Object.freeze({
  stg: {
    appHost: 'stg-app.dfx.swiss',
    apiHost: 'stg.api.dfx.swiss',
    localPort: 3002,
    frontend: 'frontend-stg',
    frontApi: 'http://front-api-stg:3000',
  },
  dev: {
    appHost: 'dev-app.dfx.swiss',
    apiHost: 'dev.api.dfx.swiss',
    localPort: 3003,
    frontend: 'frontend-dev',
    frontApi: 'http://front-api-dev:3000',
  },
});

/**
 * The build and wallet-api pair of the cases that need a wallet-api feature beyond the loc app's wallet-api: the DEV
 * pair with the switch set `test`, the STG pair with the switch set `prd`, so a run of the set `prd` meets the wallet-api
 * environment that equals Production's. Which wallet-api features that pair has on is never assumed here: each case
 * reads the position of the feature it needs at runtime (walletApiFeatures(), followWalletApiFeature()). The STG and DEV
 * builds use the switch set of the run either way.
 */
export function featurePair(): HostedEnv {
  return switchSet() === 'prd' ? 'stg' : 'dev';
}

const TLS_EDGE = 'tls-edge';

/**
 * The URL of a page request to a hosted API name on the front-api tls-edge passes it to, for a request this process
 * sends itself (`route.fetch`): only the browser resolves the hosted names (HOSTED_RESOLVER_ARGS), this process does not.
 * Send it with `hostedApiHeaders`, the headers tls-edge adds.
 */
export function hostedApiUrl(pageUrl: string): string {
  const url = new URL(pageUrl);
  const site = Object.values(HOSTED).find((entry) => entry.apiHost === url.hostname);
  if (!site) throw new Error(`${url.hostname} is no hosted API name`);
  return `${site.frontApi}${url.pathname}${url.search}`;
}

/** The headers of a page request to a hosted API name as tls-edge passes them to its front-api. */
export function hostedApiHeaders(request: Request): Record<string, string> {
  return { ...request.headers(), host: new URL(request.url()).host, 'x-forwarded-proto': 'https' };
}

/** The four hosted names: the two app hosts and the two API hosts. */
export const HOSTED_NAMES: ReadonlySet<string> = new Set(
  Object.values(HOSTED).flatMap((site) => [site.appHost, site.apiHost]),
);

/** Chromium launch arguments: the four hosted names go to tls-edge, every other name resolves as before. */
export const HOSTED_RESOLVER_ARGS: readonly string[] = [
  `--host-resolver-rules=${[...HOSTED_NAMES].map((name) => `MAP ${name} ${TLS_EDGE}`).join(', ')}`,
];

/**
 * Lets the page reach the four hosted names. The `page` fixture answers every host outside the stack with an empty
 * 200 (isolateFromExternalHosts in fixtures/index.ts); here those names are part of the stack, since the browser
 * resolves them to tls-edge (HOSTED_RESOLVER_ARGS). A route added later is asked first, so this one wins for
 * these names only.
 */
export async function allowHostedNames(page: Page): Promise<void> {
  await page.route(
    (url) => HOSTED_NAMES.has(url.hostname),
    (route) => route.continue(),
  );
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.end();
      resolve(true);
    });
    socket.setTimeout(500, () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('error', () => resolve(false));
  });
}

/**
 * Serves the build of `env` on http://localhost:<localPort>. It is the production build of scripts/build.sh, not the
 * development server of `npm run start:stg` or `start:dev` (port 3001, loc.json): the relying party depends only on
 * the page host, and 3001 is the loc app's port in this stack.
 */
export async function ensureLocalBuildPage(env: HostedEnv): Promise<string> {
  const { localPort, frontend } = HOSTED[env];
  const origin = `http://localhost:${localPort}`;
  if (await portOpen(localPort)) return origin;
  await new Promise<void>((resolve, reject) => {
    const child = spawn('socat', [`TCP-LISTEN:${localPort},bind=127.0.0.1,fork,reuseaddr`, `TCP:${frontend}:80`], {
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
    if (await portOpen(localPort)) return origin;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The page forwarder of the ${env} build is not listening on 127.0.0.1:${localPort}`);
}

/** Opens `/wallet` on `origin` and waits for the passkey login form. */
export async function openWalletAt(page: Page, origin: string): Promise<void> {
  await page.goto(`${origin}/wallet?lang=en`);
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
}

/**
 * Waits until the app-shell worker of `origin` (switch pwaAppShell) is active, reloads, and waits until it controls the
 * page: the next load runs under the worker, as an offline start does.
 */
export async function controlledByWorker(page: Page, origin: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL ?? null), {
      timeout: 30_000,
    })
    .toBe(`${origin}/service-worker.js`);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null), { timeout: 30_000 })
    .toBe(`${origin}/service-worker.js`);
}

/** A wallet-api ceremony answer seen by the page: `register/begin`, `authenticate/finish` and so on. */
export type CeremonyAnswer = { url: URL; status: number; body: unknown };

/**
 * Records the answers to the passkey ceremonies of wallet-api (`<api>/v1/wallet/{register,authenticate}/{begin,finish}`)
 * that the page receives, in order.
 */
export function recordCeremonies(page: Page): CeremonyAnswer[] {
  const answers: CeremonyAnswer[] = [];
  page.on('response', (response: Response) => {
    const url = new URL(response.url());
    if (!/^\/v1\/wallet\/(register|authenticate)\/(begin|finish)$/.test(url.pathname)) return;
    void response
      .json()
      .catch(() => undefined)
      .then((body) => answers.push({ url, status: response.status(), body }));
  });
  return answers;
}

/** The recorded answers to `<path>` (for example `register/begin`), once at least `count` of them arrived. */
export async function ceremonyAnswers(answers: CeremonyAnswer[], path: string, count = 1): Promise<CeremonyAnswer[]> {
  const matching = () => answers.filter((answer) => answer.url.pathname === `/v1/wallet/${path}`);
  await expect
    .poll(() => matching().length, { message: `at least ${count} answer(s) to ${path}`, timeout: 30_000 })
    .toBeGreaterThanOrEqual(count);
  return matching();
}
