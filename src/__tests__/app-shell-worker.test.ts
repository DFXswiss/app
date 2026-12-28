import {
  AppShellWorkerScope,
  buildStaticPaths,
  buildVersion,
  installAppShellWorker,
  isAppPage,
  isAssetResponse,
  isOwnCache,
  isShellResponse,
  PrecacheEntry,
  routeOf,
  SHELL_CACHE_PREFIX,
  SHELL_DOCUMENTS,
  SHELL_FILES,
  shellDocumentFor,
  shellUrls,
  STATIC_CACHE,
  WorkerEvent,
  WorkerFetchEvent,
} from '../pwa/app-shell-worker';

const ORIGIN = 'https://dev-app.dfx.swiss';
const MAIN_JS = '/static/js/main.0123abcd.js';
const MAIN_CSS = '/static/css/main.89abcdef.css';
const CHUNK = '/static/js/123.4567cdef.chunk.js';
const FONT = '/static/media/inter.aaaa1111.woff2';

const MANIFEST: PrecacheEntry[] = [
  { url: '/index.html', revision: 'r1' },
  { url: '/wallet.html', revision: 'r2' },
  { url: MAIN_JS, revision: null },
  { url: MAIN_CSS, revision: null },
  { url: CHUNK, revision: null },
  { url: `${ORIGIN}${FONT}`, revision: null },
  { url: 'https://cdn.example.com/static/js/main.ffffffff.js', revision: null },
];

// The DOM of Jest has no Request, Response or Cache Storage, so these stand in with what the worker reads of them.
interface FakeResponse {
  status: number;
  redirected: boolean;
  type: string;
  headers: { get(name: string): string | null };
  clone(): FakeResponse;
  name: string;
}

function response(
  name: string,
  contentType: string | null,
  { status = 200, redirected = false, type = 'basic' }: { status?: number; redirected?: boolean; type?: string } = {},
): Response {
  const fake: FakeResponse = {
    name,
    status,
    redirected,
    type,
    headers: { get: (header: string) => (header === 'content-type' ? contentType : null) },
    clone: () => ({ ...fake, name: `${name} (copy)` }),
  };
  return fake as unknown as Response;
}

function request(path: string, { method = 'GET', mode = 'cors' }: { method?: string; mode?: string } = {}): Request {
  const url = path.startsWith('http') ? path : `${ORIGIN}${path}`;
  return { url, method, mode } as unknown as Request;
}

class FakeCache {
  readonly entries = new Map<string, Response>();

  async put(key: RequestInfo, value: Response): Promise<void> {
    this.entries.set(keyOf(key), value);
  }

  async match(key: RequestInfo): Promise<Response | undefined> {
    return this.entries.get(keyOf(key));
  }

  async keys(): Promise<Request[]> {
    return Array.from(this.entries.keys()).map((url) => ({ url }) as Request);
  }

  async delete(key: RequestInfo): Promise<boolean> {
    return this.entries.delete(keyOf(key));
  }
}

function keyOf(key: RequestInfo): string {
  return new URL(typeof key === 'string' ? key : key.url, ORIGIN).href;
}

class FakeCacheStorage {
  readonly caches = new Map<string, FakeCache>();

  async open(name: string): Promise<FakeCache> {
    const cache = this.caches.get(name) ?? new FakeCache();
    this.caches.set(name, cache);
    return cache;
  }

  async keys(): Promise<string[]> {
    return Array.from(this.caches.keys());
  }

  async delete(name: string): Promise<boolean> {
    return this.caches.delete(name);
  }
}

function setup(manifest: PrecacheEntry[] = MANIFEST, enabled = true) {
  const listeners: Record<string, (event: WorkerEvent | WorkerFetchEvent) => void> = {};
  const storage = new FakeCacheStorage();
  const fetch = jest.fn<Promise<Response>, [RequestInfo, RequestInit?]>();
  const scope = {
    location: { origin: ORIGIN },
    caches: storage as unknown as CacheStorage,
    fetch,
    registration: { unregister: jest.fn().mockResolvedValue(true) },
    clients: { claim: jest.fn().mockResolvedValue(undefined) },
    skipWaiting: jest.fn().mockResolvedValue(undefined),
    addEventListener: jest.fn((type: string, listener: (event: WorkerEvent | WorkerFetchEvent) => void) => {
      listeners[type] = listener;
    }),
  };
  installAppShellWorker(scope as unknown as AppShellWorkerScope, manifest, enabled);
  return { scope, storage, fetch, listeners, shellCache: SHELL_CACHE_PREFIX + buildVersion(manifest) };
}

async function lifecycle(listener: (event: WorkerEvent) => void): Promise<void> {
  const waits: Promise<unknown>[] = [];
  listener({ waitUntil: (promise) => waits.push(promise) });
  expect(waits).toHaveLength(1);
  await waits[0];
}

function dispatchFetch(listener: (event: WorkerFetchEvent) => void, req: Request) {
  const waits: Promise<unknown>[] = [];
  let answer: Promise<Response> | undefined;
  listener({ request: req, waitUntil: (promise) => waits.push(promise), respondWith: (value) => (answer = value) });
  return { answer, waits };
}

function shellAnswer(url: string): Response {
  if (SHELL_DOCUMENTS.includes(url)) return response(url, 'text/html; charset=utf-8');
  return response(url, url.endsWith('.json') ? 'application/json' : 'application/octet-stream');
}

describe('installAppShellWorker with the switch on', () => {
  it('listens to install, activate and fetch', () => {
    const { listeners } = setup();

    expect(Object.keys(listeners).sort()).toEqual(['activate', 'fetch', 'install']);
  });

  it('keeps the shell of this build on install, each file loaded past the HTTP cache', async () => {
    const { listeners, fetch, storage, shellCache } = setup();
    fetch.mockImplementation(async (url) => shellAnswer(url as string));

    await lifecycle(listeners.install);

    const expected = ['/', '/wallet', MAIN_CSS, MAIN_JS, ...SHELL_FILES];
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(expected);
    for (const [, init] of fetch.mock.calls) expect(init).toEqual({ cache: 'reload', credentials: 'same-origin' });
    expect(Array.from(storage.caches.keys())).toEqual([shellCache]);
    const kept = storage.caches.get(shellCache) as FakeCache;
    expect(Array.from(kept.entries.keys()).sort()).toEqual(expected.map((path) => `${ORIGIN}${path}`).sort());
    expect((kept.entries.get(`${ORIGIN}/wallet`) as unknown as FakeResponse).name).toBe('/wallet');
  });

  it.each([
    ['a document answered with something else than HTML', '/wallet', response('/wallet', 'application/json')],
    ['a file answered with the HTML of the app', '/wallet-manifest.json', response('x', 'text/html')],
    ['a missing file', '/icons/icon-512.png', response('x', 'text/plain', { status: 404 })],
    ['a redirected document', '/', response('x', 'text/html', { redirected: true })],
    ['an answer of another origin', MAIN_JS, response('x', 'text/javascript', { type: 'opaque' })],
    ['an answer without a content type', '/favicon.ico', response('x', null)],
  ])('fails the install for %s', async (_case, failing, answer) => {
    const { listeners, fetch } = setup();
    fetch.mockImplementation(async (url) => (url === failing ? answer : shellAnswer(url as string)));

    await expect(lifecycle(listeners.install)).rejects.toThrow(`App shell file ${failing} answered`);
  });

  it('removes the caches of earlier builds and the static files this build no longer has, then takes the pages', async () => {
    const { listeners, scope, storage, shellCache } = setup();
    await storage.open(`${SHELL_CACHE_PREFIX}00000000`);
    await storage.open(shellCache);
    await storage.open('another-cache');
    const statics = await storage.open(STATIC_CACHE);
    await statics.put(`${ORIGIN}${CHUNK}`, response('chunk', 'text/javascript'));
    await statics.put(`${ORIGIN}/static/js/999.00000000.chunk.js`, response('old', 'text/javascript'));

    await lifecycle(listeners.activate);

    expect(Array.from(storage.caches.keys()).sort()).toEqual(['another-cache', STATIC_CACHE, shellCache].sort());
    expect(Array.from(statics.entries.keys())).toEqual([`${ORIGIN}${CHUNK}`]);
    expect(scope.clients.claim).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a POST', request('/wallet', { method: 'POST', mode: 'navigate' })],
    ['an API request of another origin', request('https://dev.api.dfx.swiss/v1/wallet/balance')],
    ['a same-origin API request', request('/v1/wallet/balance')],
    ['a page of the API path', request('/v1/user', { mode: 'navigate' })],
    ['a page of the widget', request('/widget/v1.0', { mode: 'navigate' })],
    ['a file opened as a page', request('/version.json', { mode: 'navigate' })],
    ['a static file with a query', request(`${MAIN_JS}?v=1`)],
    ['a static file of no build', request('/static/js/999.00000000.chunk.js')],
    ['a file outside /static/ and the shell', request('/version.json')],
    ['a public file of the shell with a query', request('/wallet-manifest.json?v=1')],
  ])('does not answer %s', (_case, req) => {
    const { listeners } = setup();

    expect(dispatchFetch(listeners.fetch, req).answer).toBeUndefined();
  });

  it('answers a page from the network first', async () => {
    const { listeners, fetch } = setup();
    const page = response('fresh', 'text/html');
    fetch.mockResolvedValue(page);
    const req = request('/wallet/send?lang=en', { mode: 'navigate' });

    const { answer } = dispatchFetch(listeners.fetch, req);

    await expect(answer).resolves.toBe(page);
    expect(fetch).toHaveBeenCalledWith(req);
  });

  it.each([
    ['/wallet/send', '/wallet'],
    ['/wallet', '/wallet'],
    ['/buy', '/'],
  ])('answers the page %s with the kept document %s when the network fails', async (path, document) => {
    const { listeners, fetch, storage, shellCache } = setup();
    const shell = await storage.open(shellCache);
    await shell.put(`${ORIGIN}/`, response('/', 'text/html'));
    await shell.put(`${ORIGIN}/wallet`, response('/wallet', 'text/html'));
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));

    const { answer } = dispatchFetch(listeners.fetch, request(path, { mode: 'navigate' }));

    expect(((await answer) as unknown as FakeResponse).name).toBe(document);
  });

  it('fails the page like the network when no document is kept', async () => {
    const { listeners, fetch } = setup();
    const offline = new TypeError('Failed to fetch');
    fetch.mockRejectedValue(offline);

    const { answer } = dispatchFetch(listeners.fetch, request('/wallet', { mode: 'navigate' }));

    await expect(answer).rejects.toBe(offline);
  });

  it('answers a public file of the shell from the network first', async () => {
    const { listeners, fetch } = setup();
    const manifest = response('fresh', 'application/json');
    fetch.mockResolvedValue(manifest);
    const req = request('/wallet-manifest.json');

    const { answer, waits } = dispatchFetch(listeners.fetch, req);

    await expect(answer).resolves.toBe(manifest);
    expect(fetch).toHaveBeenCalledWith(req);
    expect(waits).toHaveLength(0);
  });

  it.each(SHELL_FILES)(
    'answers the public file %s with the copy kept on install when the network fails',
    async (path) => {
      const { listeners, fetch, storage, shellCache } = setup();
      await (await storage.open(shellCache)).put(`${ORIGIN}${path}`, response(`kept ${path}`, 'image/png'));
      fetch.mockRejectedValue(new TypeError('Failed to fetch'));

      const { answer } = dispatchFetch(listeners.fetch, request(path));

      expect(((await answer) as unknown as FakeResponse).name).toBe(`kept ${path}`);
    },
  );

  it('fails a public file like the network when no copy is kept', async () => {
    const { listeners, fetch } = setup();
    const offline = new TypeError('Failed to fetch');
    fetch.mockRejectedValue(offline);

    const { answer } = dispatchFetch(listeners.fetch, request('/icons/icon-192.png'));

    await expect(answer).rejects.toBe(offline);
  });

  it('answers a kept static file of this build from the cache', async () => {
    const { listeners, fetch, storage } = setup();
    const kept = response('kept', 'text/javascript');
    await (await storage.open(STATIC_CACHE)).put(`${ORIGIN}${CHUNK}`, kept);

    const { answer, waits } = dispatchFetch(listeners.fetch, request(CHUNK));

    await expect(answer).resolves.toBe(kept);
    expect(fetch).not.toHaveBeenCalled();
    expect(waits).toHaveLength(0);
  });

  it('answers the main script kept with the shell on install from the shell, also before any page loaded it', async () => {
    const { listeners, fetch, storage, shellCache } = setup();
    const kept = response('main', 'text/javascript');
    await (await storage.open(shellCache)).put(`${ORIGIN}${MAIN_JS}`, kept);

    const { answer, waits } = dispatchFetch(listeners.fetch, request(MAIN_JS));

    await expect(answer).resolves.toBe(kept);
    expect(fetch).not.toHaveBeenCalled();
    expect(waits).toHaveLength(0);
  });

  it('loads a static file of this build that is not kept yet and keeps a copy', async () => {
    const { listeners, fetch, storage } = setup();
    const loaded = response('loaded', 'font/woff2');
    fetch.mockResolvedValue(loaded);

    const { answer, waits } = dispatchFetch(listeners.fetch, request(FONT));

    await expect(answer).resolves.toBe(loaded);
    expect(waits).toHaveLength(1);
    await waits[0];
    const statics = storage.caches.get(STATIC_CACHE) as FakeCache;
    expect((statics.entries.get(`${ORIGIN}${FONT}`) as unknown as FakeResponse).name).toBe('loaded (copy)');
  });

  it.each([
    ['the HTML of the app', response('x', 'text/html')],
    ['an answer without a content type', response('x', null)],
    ['a missing file', response('x', 'text/plain', { status: 404 })],
    ['a redirect', response('x', 'text/javascript', { redirected: true })],
    ['an opaque answer', response('x', 'text/javascript', { type: 'opaque' })],
  ])('passes on but never keeps %s under a static path', async (_case, loaded) => {
    const { listeners, fetch, storage } = setup();
    fetch.mockResolvedValue(loaded);

    const { answer, waits } = dispatchFetch(listeners.fetch, request(CHUNK));

    await expect(answer).resolves.toBe(loaded);
    expect(waits).toHaveLength(0);
    expect((storage.caches.get(STATIC_CACHE) as FakeCache).entries.size).toBe(0);
  });
});

describe('installAppShellWorker with the switch off', () => {
  it('answers nothing and only listens to install and activate', () => {
    const { listeners } = setup(MANIFEST, false);

    expect(Object.keys(listeners).sort()).toEqual(['activate', 'install']);
  });

  it('takes over at once on install', async () => {
    const { listeners, scope, fetch } = setup(MANIFEST, false);

    await lifecycle(listeners.install);

    expect(scope.skipWaiting).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('deletes its own caches, keeps the others and unregisters itself on activate', async () => {
    const { listeners, scope, storage } = setup(MANIFEST, false);
    await storage.open(`${SHELL_CACHE_PREFIX}0123abcd`);
    await storage.open(STATIC_CACHE);
    await storage.open('another-cache');
    await storage.open('dfx-app-static-2');

    await lifecycle(listeners.activate);

    expect(Array.from(storage.caches.keys()).sort()).toEqual(['another-cache', 'dfx-app-static-2']);
    expect(scope.registration.unregister).toHaveBeenCalledTimes(1);
  });
});

describe('buildVersion', () => {
  it('names the files of one build with eight hex digits', () => {
    expect(buildVersion([])).toBe('811c9dc5');
    expect(buildVersion(MANIFEST)).toMatch(/^[0-9a-f]{8}$/);
    expect(buildVersion(MANIFEST)).toBe(buildVersion([...MANIFEST]));
  });

  it('changes with a file and with a revision', () => {
    const changed = MANIFEST.map((entry) => (entry.url === '/index.html' ? { ...entry, revision: 'r9' } : entry));

    expect(buildVersion(changed)).not.toBe(buildVersion(MANIFEST));
    expect(buildVersion(MANIFEST.slice(1))).not.toBe(buildVersion(MANIFEST));
    expect(buildVersion([{ url: '/a', revision: null }])).toBe(buildVersion([{ url: '/a', revision: '' }]));
  });
});

describe('buildStaticPaths and shellUrls', () => {
  it('takes the same-origin files under /static/ only', () => {
    expect(Array.from(buildStaticPaths(MANIFEST, ORIGIN)).sort()).toEqual([MAIN_CSS, MAIN_JS, CHUNK, FONT].sort());
  });

  it('keeps the documents, the main script and style and the public files as the shell', () => {
    expect(shellUrls(buildStaticPaths(MANIFEST, ORIGIN))).toEqual([
      ...SHELL_DOCUMENTS,
      MAIN_CSS,
      MAIN_JS,
      ...SHELL_FILES,
    ]);
    expect(shellUrls(new Set())).toEqual([...SHELL_DOCUMENTS, ...SHELL_FILES]);
  });
});

describe('routeOf', () => {
  const statics = new Set([CHUNK]);

  it.each([
    [request('/', { mode: 'navigate' }), 'document'],
    [request('/wallet/tx/abc', { mode: 'navigate' }), 'document'],
    [request(CHUNK), 'static'],
    [request(`${CHUNK}?v=1`), 'network'],
    [request('/manifest.json'), 'file'],
    [request('/icons/apple-touch-icon.png'), 'file'],
    [request('/manifest.json', { mode: 'navigate' }), 'network'],
    [request(CHUNK, { method: 'HEAD' }), 'network'],
    [request('/v1/auth'), 'network'],
    [request(`https://dev.api.dfx.swiss${CHUNK}`), 'network'],
  ])('routes %p to %s', (req, route) => {
    expect(routeOf(req, ORIGIN, statics)).toBe(route);
  });
});

describe('isAppPage and shellDocumentFor', () => {
  it.each([
    ['/', true],
    ['/wallet/send', true],
    ['/v1', false],
    ['/v1/wallet', false],
    ['/v10', true],
    ['/widget', false],
    ['/widget/v1.0', false],
    ['/robots.txt', false],
    ['/.well-known/security.txt', false],
  ])('treats %s as a page of the app: %s', (path, page) => {
    expect(isAppPage(path)).toBe(page);
  });

  it.each([
    ['/wallet', '/wallet'],
    ['/wallet/receive', '/wallet'],
    ['/wallets', '/'],
    ['/', '/'],
    ['/buy', '/'],
  ])('answers %s with the document %s', (path, document) => {
    expect(shellDocumentFor(path)).toBe(document);
  });
});

describe('isOwnCache', () => {
  it.each([
    ['dfx-app-shell-0123abcd', true],
    ['dfx-app-static', true],
    ['dfx-app-static-2', false],
    ['another-cache', false],
  ])('%s: %s', (name, own) => {
    expect(isOwnCache(name)).toBe(own);
  });
});

describe('isShellResponse and isAssetResponse', () => {
  it('accepts a document only as HTML and a file only as something else', () => {
    expect(isShellResponse('/', response('', 'text/html'))).toBe(true);
    expect(isShellResponse('/', response('', 'text/plain'))).toBe(false);
    expect(isShellResponse('/logo.png', response('', 'image/png'))).toBe(true);
    expect(isShellResponse('/logo.png', response('', 'TEXT/HTML; charset=utf-8'))).toBe(false);
    expect(isShellResponse('/logo.png', response('', ''))).toBe(false);
  });

  it('accepts only a complete same-origin answer with a content type that is not HTML as an asset', () => {
    expect(isAssetResponse(response('', 'text/css'))).toBe(true);
    expect(isAssetResponse(response('', ''))).toBe(false);
    expect(isAssetResponse(response('', 'text/css', { status: 206 }))).toBe(false);
  });
});
