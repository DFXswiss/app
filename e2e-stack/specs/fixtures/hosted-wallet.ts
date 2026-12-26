import { spawn } from 'node:child_process';
import net from 'node:net';
import { expect, type Page, type Request, type Response } from '@playwright/test';
import { runSwitchSet } from './feature-switches';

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
  return runSwitchSet() === 'prd' ? 'stg' : 'dev';
}

const TLS_EDGE = 'tls-edge';

/**
 * The app pages the tests open on http://localhost: the STG and DEV builds (`HOSTED`, Bitcoin mainnet, as deployed),
 * and the isolated loc builds on DEV's and STG's wallet-api profile (`locdev`, `locstg`, compose.yml frontend-locdev and
 * frontend-locstg): the app built for a local API, so it runs BitcoinRegtest, against a wallet-api with DEV's or STG's
 * switches. The onchain cases that fund or
 * pay on the sandbox's regtest chain run there, since no chain of the sandbox serves Bitcoin mainnet (owner decision
 * of 2026-12-20: no hosted Regtest).
 */
export type BuildPage = HostedEnv | LocPair;

/** The isolated loc builds: on DEV's wallet-api profile (`locdev`) and on STG's (`locstg`). */
export type LocPair = 'locdev' | 'locstg';

/**
 * The isolated loc build and wallet-api pair of the onchain cases that need a wallet-api feature beyond the loc app's
 * wallet-api: the one on DEV's profile with the switch set `test`, the one on STG's profile with `prd`, so a run of the
 * set `prd` meets the wallet-api switches that equal Production's, on the regtest chain of the sandbox. As for
 * featurePair(), which wallet-api features that pair has on is never assumed: each case reads the position of the
 * feature it needs at runtime (walletApiFeatures(), followWalletApiFeature()). The builds use the switch set of the run.
 */
export function featureLocPair(): LocPair {
  return runSwitchSet() === 'prd' ? 'locstg' : 'locdev';
}

type PageForwarders = {
  readonly localPort: number;
  readonly frontend: string;
  /** The local API port the build calls and the front-api behind it, for a build of a local API. */
  readonly api?: { readonly port: number; readonly host: string; readonly hostPort: number };
};

const PAGES: Readonly<Record<BuildPage, PageForwarders>> = Object.freeze({
  stg: { localPort: HOSTED.stg.localPort, frontend: HOSTED.stg.frontend },
  dev: { localPort: HOSTED.dev.localPort, frontend: HOSTED.dev.frontend },
  locdev: {
    localPort: 3005,
    frontend: 'frontend-locdev',
    api: { port: 3015, host: 'front-api-locdev', hostPort: 3000 },
  },
  locstg: {
    localPort: 3006,
    frontend: 'frontend-locstg',
    api: { port: 3016, host: 'front-api-locstg', hostPort: 3000 },
  },
});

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

/**
 * The options of `route.fetch` for a page request to the API of a build: a hosted API name goes to its front-api
 * (`hostedApiUrl`, `hostedApiHeaders`); the local API of an isolated loc build (http://localhost:3015 or :3016) is
 * reachable from this process as it is, so nothing changes.
 */
export function pageApiFetch(request: Request): { url?: string; headers?: Record<string, string> } {
  const host = new URL(request.url()).hostname;
  if (!Object.values(HOSTED).some((site) => site.apiHost === host)) return {};
  return { url: hostedApiUrl(request.url()), headers: hostedApiHeaders(request) };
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

/** Forwards 127.0.0.1:<port> to <host>:<hostPort> once; a port that already listens is kept. */
async function forward(port: number, host: string, hostPort: number, what: string): Promise<void> {
  if (await portOpen(port)) return;
  await new Promise<void>((resolve, reject) => {
    const child = spawn('socat', [`TCP-LISTEN:${port},bind=127.0.0.1,fork,reuseaddr`, `TCP:${host}:${hostPort}`], {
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
    if (await portOpen(port)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The forwarder of ${what} is not listening on 127.0.0.1:${port}`);
}

/**
 * Serves the build of `env` on http://localhost:<localPort>. It is the production build of scripts/build.sh, not the
 * development server of `npm run start:stg` or `start:dev` (port 3001, loc.json): the relying party depends only on
 * the page host, and 3001 is the loc app's port in this stack. An isolated loc build (`locdev`, `locstg`) also gets its
 * local API port (http://localhost:3015 or :3016, its front-api).
 */
export async function ensureLocalBuildPage(env: BuildPage): Promise<string> {
  const { localPort, frontend, api } = PAGES[env];
  if (api) await forward(api.port, api.host, api.hostPort, `the API of the ${env} build`);
  await forward(localPort, frontend, 80, `the page of the ${env} build`);
  return `http://localhost:${localPort}`;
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
