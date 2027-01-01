import fs from 'fs';
import path from 'path';
import { onRequest } from '../../functions/[[path]].js';
import routes from '../../public/_routes.json';
import { SHELL_FILES } from '../pwa/app-shell-worker';

// public/boot-recovery.js is loaded by the app shell (public/index.html) ahead of the build's main script and is part
// of no bundle, so nothing else in the suite reaches it. These cases run the deployed file itself in jsdom: a page whose
// main script or main style does not load (right after a deployment the new page can be served a moment before its
// files are) loads itself again a bounded number of times with a growing pause, and ends with a plain message and a
// reload link instead of an endless loop. They also pin how the shell loads the file and how the host serves it.

const ROOT = path.join(__dirname, '..', '..');
const FILE = 'public/boot-recovery.js';
const KEY = 'dfx.bootReloads';
const DELAYS = [1000, 2000, 4000, 8000];
const ORIGIN = window.location.origin;
const MAIN_SCRIPT = `${ORIGIN}/static/js/main.2384e08f.js`;
const MAIN_STYLE = `${ORIGIN}/static/css/main.0a1b2c3d.css`;

function read(file: string): string {
  const full = path.join(ROOT, file);
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
}

describe('boot recovery of the app shell', () => {
  const originalLocation = window.location;
  let reload: jest.Mock;
  let listeners: [string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined][];

  // Runs the file the way the shell does: as a classic script against the page's own window.
  function boot(): void {
    const source = read(FILE);
    expect(source).not.toBe('');
    new Function(source)();
  }

  function script(src: string): HTMLScriptElement {
    const element = document.createElement('script');
    element.src = src;
    document.head.appendChild(element);
    return element;
  }

  function style(href: string): HTMLLinkElement {
    const element = document.createElement('link');
    element.rel = 'stylesheet';
    element.href = href;
    document.head.appendChild(element);
    return element;
  }

  // A resource that fails to load fires an error event at its element that does not bubble.
  function fail(element: Element): void {
    element.dispatchEvent(new Event('error'));
  }

  function stored(): string | null {
    return localStorage.getItem(KEY);
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2027-01-01T19:37:11Z'));
    localStorage.clear();
    document.head.innerHTML = '';
    document.body.innerHTML =
      '<div id="root"><div class="loader-container"><div class="loader">Loading ...</div></div></div>';

    reload = jest.fn();
    Object.defineProperty(window, 'location', { value: { ...originalLocation, reload }, writable: true });

    // Every case boots the file anew; its listeners are taken off the shared window afterwards.
    listeners = [];
    const add = window.addEventListener.bind(window);
    jest.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
      listeners.push([type, listener, options]);
      add(type, listener, options);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const [type, listener, options] of listeners) window.removeEventListener(type, listener, options);
    Object.defineProperty(window, 'location', { value: originalLocation, writable: true });
    jest.useRealTimers();
  });

  it('loads the page again after a pause when the main script does not load', () => {
    boot();

    fail(script(MAIN_SCRIPT));

    expect(reload).not.toHaveBeenCalled();
    jest.advanceTimersByTime(DELAYS[0] - 1);
    expect(reload).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.getElementById('root')?.textContent).toBe('Loading ...');
  });

  it('loads the page again when the main style does not load', () => {
    boot();

    fail(style(MAIN_STYLE));
    jest.advanceTimersByTime(DELAYS[0]);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('loads the page again once when both main files fail', () => {
    boot();

    fail(style(MAIN_STYLE));
    fail(script(MAIN_SCRIPT));
    jest.advanceTimersByTime(DELAYS[DELAYS.length - 1]);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(stored()).toBe(`1:${Date.now() - DELAYS[DELAYS.length - 1]}`);
  });

  it('waits longer before every further attempt and counts across the reloads', () => {
    DELAYS.forEach((delay, index) => {
      // Each reload is a new document: the count is all that is left of the one before.
      boot();
      fail(script(MAIN_SCRIPT));

      expect(stored()?.split(':')[0]).toBe(String(index + 1));
      jest.advanceTimersByTime(delay - 1);
      expect(reload).toHaveBeenCalledTimes(index);
      jest.advanceTimersByTime(1);
      expect(reload).toHaveBeenCalledTimes(index + 1);
    });
  });

  it('stops at the bound and shows a message with a reload link', () => {
    localStorage.setItem(KEY, `${DELAYS.length}:${Date.now()}`);
    boot();

    fail(script(MAIN_SCRIPT));
    jest.advanceTimersByTime(60000);

    expect(reload).not.toHaveBeenCalled();
    expect(stored()).toBe(`${DELAYS.length}:${Date.now() - 60000}`);

    const root = document.getElementById('root') as HTMLElement;
    expect(root.textContent).toBe('The app could not be loaded. Reload the page');
    expect(root.querySelector('.loader-container .loader')).not.toBeNull();

    const link = root.querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(window.location.href);

    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('shows the message once when further files fail at the bound', () => {
    localStorage.setItem(KEY, `${DELAYS.length}:${Date.now()}`);
    boot();

    fail(script(MAIN_SCRIPT));
    fail(script(MAIN_SCRIPT));

    expect(document.querySelectorAll('#root a')).toHaveLength(1);
  });

  it('leaves a running app alone when only the main style fails at the bound', () => {
    localStorage.setItem(KEY, `${DELAYS.length}:${Date.now()}`);
    boot();
    const root = document.getElementById('root') as HTMLElement;
    root.innerHTML = '<main>app</main>';

    fail(style(MAIN_STYLE));
    jest.advanceTimersByTime(60000);

    expect(reload).not.toHaveBeenCalled();
    expect(root.innerHTML).toBe('<main>app</main>');

    // The main script of the same page failing afterwards still gets its message.
    fail(script(MAIN_SCRIPT));
    expect(root.querySelector('a')).not.toBeNull();
  });

  it('shows the message without a page to put it in', () => {
    localStorage.setItem(KEY, `${DELAYS.length}:${Date.now()}`);
    document.body.innerHTML = '';
    boot();

    expect(() => fail(script(MAIN_SCRIPT))).not.toThrow();
    expect(reload).not.toHaveBeenCalled();
  });

  it('starts a new count when the last attempt is older than the window', () => {
    localStorage.setItem(KEY, `${DELAYS.length}:${Date.now() - 5 * 60 * 1000}`);
    boot();

    fail(script(MAIN_SCRIPT));
    jest.advanceTimersByTime(DELAYS[0]);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps the bound while the last attempt is inside the window', () => {
    localStorage.setItem(KEY, `${DELAYS.length}:${Date.now() - 5 * 60 * 1000 + 1}`);
    boot();

    fail(script(MAIN_SCRIPT));
    jest.advanceTimersByTime(60000);

    expect(reload).not.toHaveBeenCalled();
  });

  it.each(['', 'x', '2', '2:', ':5', '-1:5', '1.5:5', '9:9:9', '2:later'])(
    'reads the unusable count %p as none',
    (value) => {
      localStorage.setItem(KEY, value);
      boot();

      fail(script(MAIN_SCRIPT));

      expect(stored()).toBe(`1:${Date.now()}`);
      jest.advanceTimersByTime(DELAYS[0]);
      expect(reload).toHaveBeenCalledTimes(1);
    },
  );

  it('forgets the count once a page has loaded completely', () => {
    localStorage.setItem(KEY, `2:${Date.now()}`);
    boot();

    window.dispatchEvent(new Event('load'));

    expect(stored()).toBeNull();
  });

  it('keeps the count when the page finished loading with a failed main file', () => {
    boot();

    fail(script(MAIN_SCRIPT));
    window.dispatchEvent(new Event('load'));

    expect(stored()).toBe(`1:${Date.now()}`);
    jest.advanceTimersByTime(DELAYS[0]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps the count when the page finished loading at the bound', () => {
    localStorage.setItem(KEY, `${DELAYS.length}:${Date.now()}`);
    boot();

    fail(style(MAIN_STYLE));
    window.dispatchEvent(new Event('load'));

    expect(stored()).toBe(`${DELAYS.length}:${Date.now()}`);
  });

  // Without a count that survives the reload nothing bounds the attempts, so none is made.
  it('does not reload when the count cannot be read, and shows the message', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    boot();

    fail(script(MAIN_SCRIPT));
    jest.advanceTimersByTime(60000);

    expect(reload).not.toHaveBeenCalled();
    expect(document.querySelector('#root a')).not.toBeNull();
  });

  it('does not reload when the count cannot be written, and shows the message', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    boot();

    fail(script(MAIN_SCRIPT));
    jest.advanceTimersByTime(60000);

    expect(reload).not.toHaveBeenCalled();
    expect(document.querySelector('#root a')).not.toBeNull();
  });

  it('survives a blocked storage when the page has loaded', () => {
    jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    boot();

    expect(() => window.dispatchEvent(new Event('load'))).not.toThrow();
  });

  // A lazy chunk is repaired by src/util/client-error.ts, where the running app decides; a script or an image
  // of another kind or of another host is none of this file's business.
  it.each([
    ['a lazy chunk', () => script(`${ORIGIN}/static/js/123.0a1b2c3d.chunk.js`)],
    ['a lazy style', () => style(`${ORIGIN}/static/css/123.0a1b2c3d.chunk.css`)],
    ['a main script of another host', () => script('https://other.example/static/js/main.2384e08f.js')],
    ['a main script with a query', () => script(`${MAIN_SCRIPT}?x=1`)],
    ['a script without an address', () => document.head.appendChild(document.createElement('script'))],
    ['a script with an address that is none', () => script('https://')],
    [
      'an image',
      () => {
        const image = document.createElement('img');
        image.src = MAIN_SCRIPT;
        return document.body.appendChild(image);
      },
    ],
    [
      'a link that is no stylesheet',
      () => {
        const link = style(MAIN_STYLE);
        link.rel = 'preload';
        return link;
      },
    ],
  ])('ignores %s that fails', (_name, element) => {
    boot();

    fail(element());
    jest.advanceTimersByTime(60000);

    expect(reload).not.toHaveBeenCalled();
    expect(stored()).toBeNull();
  });

  it('ignores an error thrown by a script', () => {
    boot();

    window.dispatchEvent(new ErrorEvent('error', { message: 'boom', error: new Error('boom') }));
    jest.advanceTimersByTime(60000);

    expect(reload).not.toHaveBeenCalled();
    expect(stored()).toBeNull();
  });
});

describe('how the app shell loads the boot recovery', () => {
  const shell = read('public/index.html');

  // It has to run before the main script is requested, so it is a plain script in the head: not deferred, not
  // async, no module. The build adds its own tags behind the ones of the template.
  it('loads it as a plain script of its own origin in the head', () => {
    const head = shell.slice(0, shell.indexOf('</head>'));

    expect(head.match(/<script\b[^>]*>/g)).toEqual(['<script src="/boot-recovery.js">']);
  });

  // No build step touches the file, so it may only use what every supported browser runs as written.
  it('is written without newer syntax', () => {
    const code = read(FILE).replace(/^\s*\/\/.*$/gm, '');

    expect(code).not.toBe('');
    expect(code).not.toMatch(/=>|\b(let|const|class|import|export|async|await)\b|`/);
  });
});

describe('how the host serves the boot recovery', () => {
  it('content-checks the file, so a missing one is never answered with the app shell', () => {
    expect(routes.include).toContain('/boot-recovery.js');
  });

  it('answers a missing file with a 404 that is not stored', async () => {
    const fallback = new Response('<!doctype html><html></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
    const context: any = {
      request: new Request('https://app.dfx.swiss/boot-recovery.js'),
      env: { ASSETS: { fetch: async () => fallback } },
    };

    const result = await onRequest(context);

    expect(result.status).toBe(404);
    expect(result.headers.get('cache-control')).toBe('no-store');
  });

  // Both documents of the shell load the file, so the worker keeps it with them for a start without a network.
  it('is kept by the app-shell service worker', () => {
    expect(SHELL_FILES).toContain('/boot-recovery.js');
  });

  // The file has the same address in every deployment, so a browser has to ask the host whether it changed.
  it('lets the browser revalidate the file on every load', () => {
    const rule = read('public/_headers').match(/^\/boot-recovery\.js\n((?: {2}.*\n)+)/m)?.[1];

    expect(rule).toBe('  Cache-Control: no-cache, must-revalidate\n');
  });
});
