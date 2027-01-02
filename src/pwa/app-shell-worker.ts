// The service worker of the installable app (src/service-worker.ts, built into /service-worker.js).
//
// It keeps only the static app shell of this build: the two documents '/' and '/wallet', the main script and style
// of the build, the web app manifests and the icons. Further content-hashed files under /static/ that this build
// produced are kept once a page has loaded them. It never keeps an API answer, wallet data or any other response:
// a request to another origin (the DFX API and wallet-api have hosts of their own), a request that is not GET, and
// every same-origin path that is not one of these files, /v1/* included, is not answered by the worker at all, so
// the browser sends it to the network as if there were no worker. A page and a public file of the shell are always
// loaded from the network first, so the next start after a deploy runs the new version; their kept copies answer only
// when the network fails. Content-hashed files never change, so a kept one answers first.
//
// Built with the switch off, the worker keeps nothing, answers nothing, deletes the caches below and unregisters
// itself, so turning the switch off also removes a worker an earlier build installed.

export interface PrecacheEntry {
  url: string;
  revision: string | null;
}

export interface WorkerEvent {
  waitUntil(promise: Promise<unknown>): void;
}

export interface WorkerFetchEvent extends WorkerEvent {
  request: Request;
  respondWith(response: Promise<Response>): void;
}

export interface AppShellWorkerScope {
  location: { origin: string };
  caches: CacheStorage;
  fetch(input: RequestInfo, init?: RequestInit): Promise<Response>;
  registration: { unregister(): Promise<boolean> };
  clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: WorkerEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: WorkerFetchEvent) => void): void;
}

export const SHELL_CACHE_PREFIX = 'dfx-app-shell-';
export const STATIC_CACHE = 'dfx-app-static';

// The documents of the shell, at the URL each is served at. Pages answers /index.html and /wallet.html with a
// redirect to / and /wallet, and a redirected response may not answer a navigation.
export const SHELL_DOCUMENTS = ['/', '/wallet'];

// Files of public/ that the build copies without a hash, so they are not in the build's precache manifest.
// /boot-recovery.js is the script both documents load ahead of the main script (public/index.html); without a kept
// copy a start without a network would request it in vain.
export const SHELL_FILES = [
  '/boot-recovery.js',
  '/manifest.json',
  '/wallet-manifest.json',
  '/favicon.ico',
  '/logo.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
];

const MAIN_ENTRY = /^\/static\/(js\/main\.[0-9a-f]{8}\.js|css\/main\.[0-9a-f]{8}\.css)$/;
const OWN_CACHE = /^dfx-app-(shell-|static$)/;

export function isOwnCache(name: string): boolean {
  return OWN_CACHE.test(name);
}

export function installAppShellWorker(scope: AppShellWorkerScope, manifest: PrecacheEntry[], enabled: boolean): void {
  if (!enabled) {
    installRemoval(scope);
    return;
  }

  const origin = scope.location.origin;
  const shellCache = SHELL_CACHE_PREFIX + buildVersion(manifest);
  const staticPaths = buildStaticPaths(manifest, origin);
  const shell = shellUrls(staticPaths);

  scope.addEventListener('install', (event) => event.waitUntil(precacheShell(scope, shellCache, shell)));
  scope.addEventListener('activate', (event) => event.waitUntil(activate(scope, shellCache, staticPaths)));
  scope.addEventListener('fetch', (event) => {
    const route = routeOf(event.request, origin, staticPaths);
    const path = new URL(event.request.url).pathname;
    if (route === 'document') event.respondWith(networkFirst(scope, event.request, shellCache, shellDocumentFor(path)));
    if (route === 'file') event.respondWith(networkFirst(scope, event.request, shellCache, path));
    if (route === 'static') event.respondWith(cacheFirst(scope, event, shellCache));
  });
}

// A short, stable name for the files of one build: a new build gets a new shell cache.
export function buildVersion(manifest: PrecacheEntry[]): string {
  let hash = 0x811c9dc5;
  for (const entry of manifest) {
    const text = `${entry.url} ${entry.revision ?? ''}\n`;
    for (let index = 0; index < text.length; index += 1) {
      hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
    }
  }
  return hash.toString(16).padStart(8, '0');
}

// The paths under /static/ of this build's own files; only these are ever kept.
export function buildStaticPaths(manifest: PrecacheEntry[], origin: string): Set<string> {
  const paths = new Set<string>();
  for (const entry of manifest) {
    const url = new URL(entry.url, origin);
    if (url.origin === origin && url.pathname.startsWith('/static/')) paths.add(url.pathname);
  }
  return paths;
}

export function shellUrls(staticPaths: Set<string>): string[] {
  const entries = Array.from(staticPaths).filter((path) => MAIN_ENTRY.test(path));
  return [...SHELL_DOCUMENTS, ...entries.sort(), ...SHELL_FILES];
}

export type Route = 'document' | 'file' | 'static' | 'network';

// 'document' and 'file' (a public file of the shell) come from the network first and from the shell cache when the
// network fails; 'static' (a content-hashed file of this build) comes from the cache first; 'network' is not answered.
export function routeOf(request: Request, origin: string, staticPaths: Set<string>): Route {
  if (request.method !== 'GET') return 'network';
  const url = new URL(request.url);
  if (url.origin !== origin) return 'network';
  if (request.mode === 'navigate') return isAppPage(url.pathname) ? 'document' : 'network';
  if (url.search !== '') return 'network';
  if (SHELL_FILES.includes(url.pathname)) return 'file';
  if (staticPaths.has(url.pathname)) return 'static';
  return 'network';
}

// A page of the app: no API path, no widget path, and no file name with an extension.
export function isAppPage(path: string): boolean {
  return !/^\/(v1|widget)(\/|$)/.test(path) && !/\.[^/]*$/.test(path);
}

export function shellDocumentFor(path: string): string {
  return path === '/wallet' || path.startsWith('/wallet/') ? '/wallet' : '/';
}

async function precacheShell(scope: AppShellWorkerScope, cacheName: string, urls: string[]): Promise<void> {
  const cache = await scope.caches.open(cacheName);
  await Promise.all(
    urls.map(async (url) => {
      const response = await scope.fetch(url, { cache: 'reload', credentials: 'same-origin' });
      if (!isShellResponse(url, response)) {
        throw new Error(`App shell file ${url} answered ${response.status} ${contentType(response)}`);
      }
      await cache.put(url, response);
    }),
  );
}

// The install fails, and the worker of the previous build stays, when a file of the shell is missing: a missing
// file is answered with the HTML of the app (public/_redirects), which may not stand in for a script or an icon.
// Like functions/[[path]].js, an answer without a content type counts as no file.
export function isShellResponse(url: string, response: Response): boolean {
  if (!isCompleteResponse(response)) return false;
  const isHtml = contentType(response) === 'text/html';
  return SHELL_DOCUMENTS.includes(url) ? isHtml : !isHtml;
}

export function isAssetResponse(response: Response): boolean {
  return isCompleteResponse(response) && contentType(response) !== 'text/html';
}

function isCompleteResponse(response: Response): boolean {
  const complete = response.status === 200 && !response.redirected && response.type === 'basic';
  return complete && contentType(response) !== '';
}

function contentType(response: Response): string {
  return (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
}

async function activate(scope: AppShellWorkerScope, shellCache: string, staticPaths: Set<string>): Promise<void> {
  const names = await scope.caches.keys();
  await Promise.all(
    names
      .filter((name) => OWN_CACHE.test(name) && name !== shellCache && name !== STATIC_CACHE)
      .map((name) => scope.caches.delete(name)),
  );
  // Files of earlier builds that this build no longer has.
  const cache = await scope.caches.open(STATIC_CACHE);
  const requests = await cache.keys();
  await Promise.all(
    requests
      .filter((request) => !staticPaths.has(new URL(request.url).pathname))
      .map((request) => cache.delete(request)),
  );
  await scope.clients.claim();
}

// The copy of the shell answers under the URL it was kept at (keptUrl) only when the network fails.
async function networkFirst(
  scope: AppShellWorkerScope,
  request: Request,
  shellCache: string,
  keptUrl: string,
): Promise<Response> {
  try {
    return await scope.fetch(request);
  } catch (error) {
    const cache = await scope.caches.open(shellCache);
    const kept = await cache.match(keptUrl);
    if (kept) return kept;
    throw error;
  }
}

// The main script and style are kept with the shell on install, every other file of the build on first use.
async function cacheFirst(scope: AppShellWorkerScope, event: WorkerFetchEvent, shellCache: string): Promise<Response> {
  const cache = await scope.caches.open(STATIC_CACHE);
  const kept = (await cache.match(event.request)) ?? (await (await scope.caches.open(shellCache)).match(event.request));
  if (kept) return kept;
  const response = await scope.fetch(event.request);
  if (isAssetResponse(response)) event.waitUntil(cache.put(event.request, response.clone()));
  return response;
}

function installRemoval(scope: AppShellWorkerScope): void {
  scope.addEventListener('install', (event) => event.waitUntil(scope.skipWaiting()));
  scope.addEventListener('activate', (event) => event.waitUntil(removeAll(scope)));
}

async function removeAll(scope: AppShellWorkerScope): Promise<void> {
  const names = await scope.caches.keys();
  await Promise.all(names.filter((name) => OWN_CACHE.test(name)).map((name) => scope.caches.delete(name)));
  await scope.registration.unregister();
}
