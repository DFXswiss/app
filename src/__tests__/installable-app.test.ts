import { FeatureFlags } from '../config/feature-flags';
import {
  APP_SHELL_WORKER_URL,
  isIos,
  preventInputZoomOnIos,
  registerAppShellWorker,
  startInstallableApp,
} from '../pwa/installable-app';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD_OLD = 'Mozilla/5.0 (iPad; CPU OS 12_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

interface FakeContainer {
  controller: object | null;
  register: jest.Mock;
  getRegistrations: jest.Mock;
}

function container(controller: object | null = null): FakeContainer {
  return {
    controller,
    register: jest.fn().mockResolvedValue({}),
    getRegistrations: jest.fn().mockResolvedValue([]),
  };
}

function fakeWindow({
  serviceWorker = container() as FakeContainer | undefined,
  framed = false,
  readyState = 'complete',
  userAgent = ANDROID,
  platform = 'Linux armv8l',
  maxTouchPoints = 5,
}: {
  serviceWorker?: FakeContainer | undefined;
  framed?: boolean;
  readyState?: string;
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
} = {}) {
  const self = {};
  const viewport = document.createElement('meta');
  viewport.setAttribute('name', 'viewport');
  viewport.setAttribute('content', 'width=device-width, initial-scale=1');
  const win = {
    navigator: { serviceWorker, userAgent, platform, maxTouchPoints },
    self,
    top: framed ? {} : self,
    document: {
      readyState,
      querySelector: (selector: string) => (selector === 'meta[name="viewport"]' ? viewport : null),
    },
    addEventListener: jest.fn(),
  };
  return { win: win as unknown as Window, fake: win, viewport };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('startInstallableApp', () => {
  it('reads the switch and the build of the running app when given nothing (Jest: no production build)', () => {
    const viewport = document.createElement('meta');
    viewport.setAttribute('name', 'viewport');
    viewport.setAttribute('content', 'width=device-width');
    document.head.appendChild(viewport);
    try {
      expect(process.env.NODE_ENV).toBe('test');
      expect(() => startInstallableApp()).not.toThrow();
      // The DOM of Jest is no iPhone, and Jest is no production build, so nothing changes and nothing registers.
      expect(viewport.getAttribute('content')).toBe('width=device-width');
      expect(typeof FeatureFlags.pwaAppShell).toBe('boolean');
    } finally {
      viewport.remove();
    }
  });

  it('registers the worker in a production build and keeps form fields from zooming on iOS with the switch on', () => {
    const { win, fake, viewport } = fakeWindow({ userAgent: IPHONE, platform: 'iPhone' });

    startInstallableApp({ enabled: true, production: true, win });

    expect(fake.navigator.serviceWorker?.register).toHaveBeenCalledWith(APP_SHELL_WORKER_URL, { scope: '/' });
    expect(viewport.getAttribute('content')).toBe('width=device-width, initial-scale=1, maximum-scale=1');
  });

  it('keeps form fields from zooming on iOS outside a production build too, without a worker', () => {
    const { win, fake, viewport } = fakeWindow({ userAgent: IPHONE, platform: 'iPhone' });

    startInstallableApp({ enabled: true, production: false, win });

    expect(fake.navigator.serviceWorker?.register).not.toHaveBeenCalled();
    expect(viewport.getAttribute('content')).toBe('width=device-width, initial-scale=1, maximum-scale=1');
  });

  it('changes nothing on iOS and registers nothing with the switch off, only looks for workers to remove', () => {
    const { win, fake, viewport } = fakeWindow({ userAgent: IPHONE, platform: 'iPhone' });

    startInstallableApp({ enabled: false, production: true, win });

    expect(fake.navigator.serviceWorker?.register).not.toHaveBeenCalled();
    expect(fake.navigator.serviceWorker?.getRegistrations).toHaveBeenCalledTimes(1);
    expect(viewport.getAttribute('content')).toBe('width=device-width, initial-scale=1');
  });

  it('touches no worker outside a production build with the switch off', () => {
    const { win, fake } = fakeWindow();

    startInstallableApp({ enabled: false, production: false, win });

    expect(fake.navigator.serviceWorker?.getRegistrations).not.toHaveBeenCalled();
  });
});

describe('registerAppShellWorker', () => {
  it('registers at once when the page has loaded', () => {
    const { win, fake } = fakeWindow();

    registerAppShellWorker(true, win);

    expect(fake.navigator.serviceWorker?.register).toHaveBeenCalledTimes(1);
    expect(fake.addEventListener).not.toHaveBeenCalled();
  });

  it('registers once the page has loaded', () => {
    const { win, fake } = fakeWindow({ readyState: 'interactive' });

    registerAppShellWorker(true, win);

    expect(fake.navigator.serviceWorker?.register).not.toHaveBeenCalled();
    expect(fake.addEventListener).toHaveBeenCalledWith('load', expect.any(Function), { once: true });
    fake.addEventListener.mock.calls[0][1]();
    expect(fake.navigator.serviceWorker?.register).toHaveBeenCalledWith(APP_SHELL_WORKER_URL, { scope: '/' });
  });

  it('leaves the app as it is when the registration fails', async () => {
    const serviceWorker = container();
    const rejected = Promise.reject(new Error('SecurityError'));
    const swallow = jest.spyOn(rejected, 'catch');
    serviceWorker.register.mockReturnValue(rejected);
    const { win, fake } = fakeWindow({ serviceWorker });

    expect(() => registerAppShellWorker(true, win)).not.toThrow();
    await flush();

    // The rejection is caught at once and turned into nothing: no second attempt and no worker is removed.
    expect(swallow).toHaveBeenCalledTimes(1);
    await expect(swallow.mock.results[0].value).resolves.toBeUndefined();
    expect(serviceWorker.register).toHaveBeenCalledTimes(1);
    expect(serviceWorker.getRegistrations).not.toHaveBeenCalled();
    expect(fake.addEventListener).not.toHaveBeenCalled();
  });

  it.each([true, false])('does nothing in a frame (switch %s)', (enabled) => {
    const serviceWorker = container({});
    const { win } = fakeWindow({ serviceWorker, framed: true });

    registerAppShellWorker(enabled, win);

    expect(serviceWorker.register).not.toHaveBeenCalled();
    expect(serviceWorker.getRegistrations).not.toHaveBeenCalled();
  });

  it.each([true, false])('does nothing in a browser without service workers (switch %s)', (enabled) => {
    const { win, fake } = fakeWindow({ serviceWorker: undefined });

    expect(() => registerAppShellWorker(enabled, win)).not.toThrow();
    expect(fake.addEventListener).not.toHaveBeenCalled();
  });

  it('deletes caches an old worker kept again with the switch off, also when no worker controls the page', async () => {
    const serviceWorker = container(null);
    const storage = {
      keys: jest.fn().mockResolvedValue(['dfx-app-static', 'another-cache']),
      delete: jest.fn().mockResolvedValue(true),
    };
    const { win, fake } = fakeWindow({ serviceWorker });
    (fake as unknown as { caches: unknown }).caches = storage;

    registerAppShellWorker(false, win);
    await flush();

    expect(serviceWorker.register).not.toHaveBeenCalled();
    expect(serviceWorker.getRegistrations).toHaveBeenCalledTimes(1);
    expect(storage.delete.mock.calls).toEqual([['dfx-app-static']]);
  });

  it('unregisters a worker that no longer controls the page with the switch off', async () => {
    const serviceWorker = container(null);
    const registration = { unregister: jest.fn().mockResolvedValue(true) };
    serviceWorker.getRegistrations.mockResolvedValue([registration]);
    const { win } = fakeWindow({ serviceWorker });

    registerAppShellWorker(false, win);
    await flush();

    expect(registration.unregister).toHaveBeenCalledTimes(1);
  });

  it('unregisters the worker of an earlier build and deletes its caches with the switch off', async () => {
    const serviceWorker = container({});
    const registrations = [{ unregister: jest.fn().mockResolvedValue(true) }, { unregister: jest.fn() }];
    serviceWorker.getRegistrations.mockResolvedValue(registrations);
    const storage = {
      keys: jest.fn().mockResolvedValue(['dfx-app-shell-0123abcd', 'dfx-app-static', 'another-cache']),
      delete: jest.fn().mockResolvedValue(true),
    };
    const { win, fake } = fakeWindow({ serviceWorker });
    (fake as unknown as { caches: unknown }).caches = storage;

    registerAppShellWorker(false, win);
    await flush();

    expect(serviceWorker.register).not.toHaveBeenCalled();
    for (const registration of registrations) expect(registration.unregister).toHaveBeenCalledTimes(1);
    expect(storage.delete.mock.calls).toEqual([['dfx-app-shell-0123abcd'], ['dfx-app-static']]);
    expect(storage.delete.mock.invocationCallOrder[0]).toBeGreaterThan(
      registrations[0].unregister.mock.invocationCallOrder[0],
    );
  });

  it('unregisters the worker in a browser without Cache Storage', async () => {
    const serviceWorker = container({});
    const registration = { unregister: jest.fn().mockResolvedValue(true) };
    serviceWorker.getRegistrations.mockResolvedValue([registration]);
    const { win } = fakeWindow({ serviceWorker });

    registerAppShellWorker(false, win);
    await flush();

    expect(registration.unregister).toHaveBeenCalledTimes(1);
  });

  it('leaves the app as it is when the registrations cannot be read', async () => {
    const serviceWorker = container({});
    serviceWorker.getRegistrations.mockRejectedValue(new Error('InvalidStateError'));
    const storage = { keys: jest.fn().mockResolvedValue(['dfx-app-static']), delete: jest.fn() };
    const { win, fake } = fakeWindow({ serviceWorker });
    (fake as unknown as { caches: unknown }).caches = storage;

    expect(() => registerAppShellWorker(false, win)).not.toThrow();
    await flush();

    // Nothing registers and no cache is touched.
    expect(serviceWorker.getRegistrations).toHaveBeenCalledTimes(1);
    expect(serviceWorker.register).not.toHaveBeenCalled();
    expect(storage.keys).not.toHaveBeenCalled();
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('ends the removal with a catch that turns every failure into nothing', () => {
    const chain = { then: jest.fn(), catch: jest.fn() };
    chain.then.mockReturnValue(chain);
    const serviceWorker = container({});
    serviceWorker.getRegistrations.mockReturnValue(chain);
    const { win } = fakeWindow({ serviceWorker });

    registerAppShellWorker(false, win);

    // Unregister, then delete the caches, then swallow a failure of either step.
    expect(chain.then).toHaveBeenCalledTimes(2);
    expect(chain.catch).toHaveBeenCalledTimes(1);
    expect(chain.catch.mock.invocationCallOrder[0]).toBeGreaterThan(chain.then.mock.invocationCallOrder[1]);
    expect(chain.catch.mock.calls[0][0](new Error('InvalidStateError'))).toBeUndefined();
  });
});

describe('preventInputZoomOnIos', () => {
  it('adds maximum-scale=1 on iOS', () => {
    const { win, viewport } = fakeWindow({ userAgent: IPHONE, platform: 'iPhone' });

    preventInputZoomOnIos(win);

    expect(viewport.getAttribute('content')).toBe('width=device-width, initial-scale=1, maximum-scale=1');
  });

  it('adds it only once', () => {
    const { win, viewport } = fakeWindow({ userAgent: IPHONE, platform: 'iPhone' });

    preventInputZoomOnIos(win);
    preventInputZoomOnIos(win);

    expect(viewport.getAttribute('content')).toBe('width=device-width, initial-scale=1, maximum-scale=1');
  });

  it('changes nothing elsewhere', () => {
    const { win, viewport } = fakeWindow();

    preventInputZoomOnIos(win);

    expect(viewport.getAttribute('content')).toBe('width=device-width, initial-scale=1');
  });

  it('changes nothing without a viewport tag or without its content', () => {
    const { win, fake, viewport } = fakeWindow({ userAgent: IPHONE, platform: 'iPhone' });
    viewport.removeAttribute('content');

    preventInputZoomOnIos(win);
    expect(viewport.hasAttribute('content')).toBe(false);

    fake.document.querySelector = () => null;
    expect(() => preventInputZoomOnIos(win)).not.toThrow();
  });
});

describe('isIos', () => {
  it.each([
    [IPHONE, 'iPhone', 5, true],
    [IPAD_OLD, 'iPad', 5, true],
    [MAC, 'MacIntel', 5, true],
    [MAC, 'MacIntel', 0, false],
    [ANDROID, 'Linux armv8l', 5, false],
  ])('%s on %s with %d touch points: %s', (userAgent, platform, maxTouchPoints, expected) => {
    expect(isIos({ userAgent, platform, maxTouchPoints } as Navigator)).toBe(expected);
  });
});
