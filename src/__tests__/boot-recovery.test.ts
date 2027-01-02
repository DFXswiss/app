import fs from 'fs';
import path from 'path';
import { onRequest } from '../../functions/[[path]].js';
import routes from '../../public/_routes.json';
import { SHELL_FILES } from '../pwa/app-shell-worker';

// public/boot-recovery.js is loaded by the app shell (public/index.html) ahead of the build's main script and is part
// of no bundle, so nothing else in the suite reaches it. These cases run the deployed file itself in jsdom. A page
// whose main script does not load (right after a deployment the new page can be served a moment before its files are)
// asks for the script again with a growing pause and loads itself again once, and ends with a plain message and a
// reload link instead of an endless loop. A page whose main style alone does not load runs its app: it is never
// loaded again, the style is requested again in place. They also pin how the shell loads the file and how the host
// serves it.

const ROOT = path.join(__dirname, '..', '..');
const FILE = 'public/boot-recovery.js';
// The one place that outlives the page: the time of the last reload, shared with src/util/client-error.ts.
const KEY = 'dfx.chunkReloadAt';
const DELAYS = [1000, 2000, 4000, 8000];
const ALL_DELAYS = DELAYS.reduce((sum, delay) => sum + delay, 0);
const QUESTION_LIMIT = 4000;
const WINDOW = 5 * 60 * 1000;
const ORIGIN = window.location.origin;
const MAIN_SCRIPT = `${ORIGIN}/static/js/main.2384e08f.js`;
const MAIN_STYLE = `${ORIGIN}/static/css/main.0a1b2c3d.css`;

function read(file: string): string {
  const full = path.join(ROOT, file);
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
}

describe('boot recovery of the app shell', () => {
  const originalLocation = window.location;
  const originalFetch = window.fetch;
  let reload: jest.Mock;
  let fetchMock: jest.Mock;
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

  // Lets the time pass and the answers of the requests made in it arrive.
  async function pass(ms: number): Promise<void> {
    jest.advanceTimersByTime(ms);
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  }

  // Lets every pause pass, one after the other, each with the answer of its request.
  async function passAll(): Promise<void> {
    for (const delay of DELAYS) await pass(delay);
  }

  function stored(): string | null {
    return localStorage.getItem(KEY);
  }

  function styles(): HTMLLinkElement[] {
    return Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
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

    // The file is missing until a case says otherwise.
    fetchMock = jest.fn(async () => ({ ok: false, status: 404 }));
    Object.defineProperty(window, 'fetch', { value: fetchMock, writable: true, configurable: true });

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
    Object.defineProperty(window, 'fetch', { value: originalFetch, writable: true, configurable: true });
    jest.useRealTimers();
  });

  describe('a main script that does not load', () => {
    it('asks for the script again after a pause and loads the page again once it answers', async () => {
      fetchMock.mockResolvedValueOnce({ ok: true, status: 200 });
      boot();

      fail(script(MAIN_SCRIPT));

      expect(fetchMock).not.toHaveBeenCalled();
      await pass(DELAYS[0] - 1);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();

      await pass(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        MAIN_SCRIPT,
        expect.objectContaining({ cache: 'reload', credentials: 'omit' }),
      );
      expect(reload).toHaveBeenCalledTimes(1);
      expect(document.getElementById('root')?.textContent).toBe('Loading ...');
    });

    it('waits longer before every further attempt while the script stays away', async () => {
      boot();
      fail(script(MAIN_SCRIPT));

      for (let index = 0; index < DELAYS.length - 1; index++) {
        await pass(DELAYS[index] - 1);
        expect(fetchMock).toHaveBeenCalledTimes(index);
        await pass(1);
        expect(fetchMock).toHaveBeenCalledTimes(index + 1);
        expect(reload).not.toHaveBeenCalled();
      }
    });

    it('loads the page again at the attempt that finds the script', async () => {
      fetchMock
        .mockResolvedValueOnce({ ok: false, status: 404 })
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce({ ok: true, status: 200 });
      boot();
      fail(script(MAIN_SCRIPT));

      await pass(DELAYS[0]);
      await pass(DELAYS[1]);
      expect(reload).not.toHaveBeenCalled();
      await pass(DELAYS[2]);
      expect(reload).toHaveBeenCalledTimes(1);

      await pass(60000);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    // The page itself may be an old one whose files are gone for good: only a new page names files that exist.
    it('loads the page again after the last attempt when the script never answers', async () => {
      boot();
      fail(script(MAIN_SCRIPT));

      await passAll();

      expect(fetchMock).toHaveBeenCalledTimes(DELAYS.length);
      expect(reload).toHaveBeenCalledTimes(1);
      await pass(60000);
      expect(fetchMock).toHaveBeenCalledTimes(DELAYS.length);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('keeps only the time of the reload, in the place the app has for it', async () => {
      fetchMock.mockResolvedValueOnce({ ok: true, status: 200 });
      boot();
      fail(script(MAIN_SCRIPT));

      expect(localStorage.length).toBe(0);
      await pass(DELAYS[0]);

      expect(stored()).toBe(String(Date.now()));
      expect(localStorage.length).toBe(1);
      expect(sessionStorage.length).toBe(0);
    });

    it('writes nothing while it only asks for the script', async () => {
      boot();
      fail(script(MAIN_SCRIPT));

      await pass(ALL_DELAYS - DELAYS[DELAYS.length - 1]);

      expect(localStorage.length).toBe(0);
    });

    it('asks once for a script that fails twice', async () => {
      boot();

      fail(script(MAIN_SCRIPT));
      fail(script(MAIN_SCRIPT));
      await pass(DELAYS[0]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('does not reload inside the window after a reload, and shows a message with a reload link', async () => {
      localStorage.setItem(KEY, String(Date.now() - 1000));
      const before = stored();
      fetchMock.mockResolvedValue({ ok: true, status: 200 });
      boot();

      fail(script(MAIN_SCRIPT));

      // Decided before the first question: the message is there at once, and nothing is asked.
      expect(document.querySelector('#root a')).not.toBeNull();
      await pass(DELAYS[0]);
      await pass(60000);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
      expect(stored()).toBe(before);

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

    it('ends with the message when the script stays away after the reload', async () => {
      // The first page: every attempt fails, then the one reload.
      boot();
      fail(script(MAIN_SCRIPT));
      await passAll();
      expect(reload).toHaveBeenCalledTimes(1);

      // The page after the reload is a new document; the time is all that is left of the one before.
      for (const [type, listener, options] of listeners) window.removeEventListener(type, listener, options);
      listeners = [];
      boot();
      fail(script(MAIN_SCRIPT));
      await passAll();

      expect(reload).toHaveBeenCalledTimes(1);
      expect(document.querySelector('#root a')).not.toBeNull();
    });

    // A question the host never answers ends at its time limit, so the attempts of a page end after a known time.
    it('gives every question a time limit', async () => {
      const signals: AbortSignal[] = [];
      fetchMock.mockImplementation((_address: string, options: { signal: AbortSignal }) => {
        signals.push(options.signal);
        return new Promise(() => undefined);
      });
      boot();
      fail(script(MAIN_SCRIPT));

      await pass(DELAYS[0]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await pass(QUESTION_LIMIT - 1);
      expect(signals[0].aborted).toBe(false);
      await pass(1);
      expect(signals[0].aborted).toBe(true);

      await pass(DELAYS[1] - 1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await pass(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await pass(QUESTION_LIMIT + DELAYS[2] + QUESTION_LIMIT + DELAYS[3] + QUESTION_LIMIT - 1);
      expect(reload).not.toHaveBeenCalled();
      await pass(1);
      expect(fetchMock).toHaveBeenCalledTimes(DELAYS.length);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('ignores an answer that comes after the time limit of its question', async () => {
      let answer: (value: { ok: boolean; status: number }) => void = () => undefined;
      const late = new Promise((resolve) => {
        answer = resolve;
      });
      fetchMock.mockReturnValueOnce(late);
      boot();
      fail(script(MAIN_SCRIPT));

      await pass(DELAYS[0] + QUESTION_LIMIT);
      answer({ ok: true, status: 200 });
      await pass(0);

      expect(reload).not.toHaveBeenCalled();
    });

    // Slow failures: every question takes almost its limit, so the attempts of one page take longer than 30 s. A
    // page that was loaded again must still not load itself again, whatever its attempts take, or the page would
    // load itself again without end.
    it('loads itself again once over three page loads of slow failures', async () => {
      const slow = QUESTION_LIMIT - 100;
      fetchMock.mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve({ ok: false, status: 404 }), slow)),
      );
      const start = Date.now();

      // Each page is a new document; the stored time is all that is left of the one before. It runs for as long as
      // the pauses and the slow questions of a page can take together.
      const page = async (): Promise<void> => {
        for (const [type, listener, options] of listeners) window.removeEventListener(type, listener, options);
        listeners = [];
        document.body.innerHTML =
          '<div id="root"><div class="loader-container"><div class="loader">Loading ...</div></div></div>';
        boot();
        fail(script(MAIN_SCRIPT));
        for (const delay of DELAYS) {
          await pass(delay);
          await pass(QUESTION_LIMIT);
        }
      };

      await page();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(DELAYS.length);

      await page();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(document.querySelector('#root a')).not.toBeNull();

      await page();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(document.querySelector('#root a')).not.toBeNull();

      expect(fetchMock).toHaveBeenCalledTimes(DELAYS.length);
      expect(Date.now() - start).toBeGreaterThan(3 * 30000);
    });

    it('decides when the page starts, not when its script fails', async () => {
      localStorage.setItem(KEY, String(Date.now() - WINDOW + 1));
      fetchMock.mockResolvedValue({ ok: true, status: 200 });
      boot();

      // The script of this page takes long to fail: the window is over by then, the decision stands.
      await pass(60000);
      fail(script(MAIN_SCRIPT));
      await pass(60000);

      expect(reload).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(document.querySelector('#root a')).not.toBeNull();
    });

    it('does not reload when another page reloaded while this one asked', async () => {
      boot();
      fail(script(MAIN_SCRIPT));
      localStorage.setItem(KEY, String(Date.now()));

      await passAll();

      expect(reload).not.toHaveBeenCalled();
      expect(document.querySelector('#root a')).not.toBeNull();
    });

    it('loads the page again when the last reload is as old as the window', async () => {
      localStorage.setItem(KEY, String(Date.now() - WINDOW));
      fetchMock.mockResolvedValueOnce({ ok: true, status: 200 });
      boot();

      fail(script(MAIN_SCRIPT));
      await pass(DELAYS[0]);

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('keeps the bound while the last reload is inside the window', async () => {
      localStorage.setItem(KEY, String(Date.now() - WINDOW + 1));
      fetchMock.mockResolvedValueOnce({ ok: true, status: 200 });
      boot();

      fail(script(MAIN_SCRIPT));
      await pass(DELAYS[0]);

      expect(reload).not.toHaveBeenCalled();
      expect(document.querySelector('#root a')).not.toBeNull();
    });

    it.each(['', 'x', 'later', '1:2'])('reads the unusable time %p as none', async (value) => {
      localStorage.setItem(KEY, value);
      fetchMock.mockResolvedValueOnce({ ok: true, status: 200 });
      boot();

      fail(script(MAIN_SCRIPT));
      await pass(DELAYS[0]);

      expect(reload).toHaveBeenCalledTimes(1);
      expect(stored()).toBe(String(Date.now()));
    });

    // Without a time that survives the reload nothing bounds the reloads, so none is made.
    it('does not reload when the time cannot be read, and shows the message', async () => {
      jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      fetchMock.mockResolvedValue({ ok: true, status: 200 });
      boot();

      fail(script(MAIN_SCRIPT));
      await pass(60000);

      expect(reload).not.toHaveBeenCalled();
      expect(document.querySelector('#root a')).not.toBeNull();
    });

    it('does not reload when the time cannot be written, and shows the message', async () => {
      jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      fetchMock.mockResolvedValue({ ok: true, status: 200 });
      boot();

      fail(script(MAIN_SCRIPT));
      await pass(60000);

      expect(reload).not.toHaveBeenCalled();
      expect(document.querySelector('#root a')).not.toBeNull();
    });

    it('goes on to the one reload in a browser without fetch', async () => {
      Object.defineProperty(window, 'fetch', { value: undefined, writable: true, configurable: true });
      boot();

      fail(script(MAIN_SCRIPT));
      await pass(ALL_DELAYS - 1);
      expect(reload).not.toHaveBeenCalled();
      await pass(1);

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('goes on when fetch throws', async () => {
      fetchMock.mockImplementation(() => {
        throw new Error('refused');
      });
      boot();

      fail(script(MAIN_SCRIPT));
      await passAll();

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('shows no message without a page to put it in', async () => {
      localStorage.setItem(KEY, String(Date.now()));
      document.body.innerHTML = '';
      boot();

      fail(script(MAIN_SCRIPT));
      await expect(passAll()).resolves.toBeUndefined();

      expect(reload).not.toHaveBeenCalled();
    });

    it('shows the message once', async () => {
      localStorage.setItem(KEY, String(Date.now()));
      boot();

      fail(script(MAIN_SCRIPT));
      await passAll();
      fail(script(MAIN_SCRIPT));
      await pass(60000);

      expect(document.querySelectorAll('#root a')).toHaveLength(1);
    });
  });

  describe('a main style that does not load', () => {
    // The app runs without its style: the user may be entering data or signing, so the page must stay.
    it('never loads the page again under an app the user is working in', async () => {
      boot();
      const root = document.getElementById('root') as HTMLElement;
      root.innerHTML = '<main><form><input id="amount" /><button type="button">Sign</button></form></main>';
      const input = root.querySelector('#amount') as HTMLInputElement;
      input.value = '100';
      input.focus();

      fail(style(MAIN_STYLE));
      for (let attempt = 0; attempt < DELAYS.length + 2; attempt++) {
        await pass(DELAYS[DELAYS.length - 1]);
        styles().forEach(fail);
      }
      await pass(10 * 60 * 1000);

      expect(reload).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(localStorage.length).toBe(0);
      expect(root.querySelector('#amount')).toBe(input);
      expect(input.value).toBe('100');
      expect(document.activeElement).toBe(input);
      expect(root.querySelector('a')).toBeNull();
    });

    it('requests the style again in place after a pause', async () => {
      boot();
      const failed = style(MAIN_STYLE);

      fail(failed);
      await pass(DELAYS[0] - 1);
      expect(styles()).toEqual([failed]);

      await pass(1);
      const [fresh] = styles();
      expect(styles()).toHaveLength(1);
      expect(fresh).not.toBe(failed);
      expect(fresh.href).toBe(MAIN_STYLE);
      expect(fresh.parentNode).toBe(document.head);
    });

    it('waits longer before every further request and stops at the bound', async () => {
      boot();
      let current = style(MAIN_STYLE);

      for (const delay of DELAYS) {
        fail(current);
        await pass(delay - 1);
        expect(styles()).toEqual([current]);
        await pass(1);
        expect(styles()[0]).not.toBe(current);
        current = styles()[0];
      }

      fail(current);
      await pass(60000);

      expect(styles()).toEqual([current]);
      expect(reload).not.toHaveBeenCalled();
    });

    it('leaves a style alone that was taken off the page meanwhile', async () => {
      boot();
      const failed = style(MAIN_STYLE);

      fail(failed);
      failed.remove();
      await pass(DELAYS[0]);

      expect(styles()).toHaveLength(0);
    });

    it('still recovers the main script of the same page', async () => {
      fetchMock.mockResolvedValueOnce({ ok: true, status: 200 });
      boot();

      fail(style(MAIN_STYLE));
      fail(script(MAIN_SCRIPT));
      await pass(DELAYS[0]);

      expect(reload).toHaveBeenCalledTimes(1);
    });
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
  ])('ignores %s that fails', async (_name, element) => {
    boot();
    const target = element();
    const parent = target.parentNode;

    fail(target);
    await pass(60000);

    expect(reload).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(target.parentNode).toBe(parent);
    expect(localStorage.length).toBe(0);
  });

  it('ignores an error thrown by a script', async () => {
    boot();

    window.dispatchEvent(new ErrorEvent('error', { message: 'boom', error: new Error('boom') }));
    await pass(60000);

    expect(reload).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });

  // The page load itself writes nothing and removes nothing: the time belongs to the guard alone.
  it('keeps nothing on a page that loads', () => {
    localStorage.setItem(KEY, '5');
    boot();

    window.dispatchEvent(new Event('load'));

    expect(stored()).toBe('5');
    expect(localStorage.length).toBe(1);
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

  // The device keeps only what CONTRIBUTING.md names: the file uses the one place of the reload time and no other.
  it('names no place of the device but the time of the reload', () => {
    const code = read(FILE).replace(/^\s*\/\/.*$/gm, '');

    expect(code.match(/'dfx\.[^']*'/g)).toEqual(["'dfx.chunkReloadAt'"]);
    expect(code).not.toMatch(/sessionStorage|indexedDB|document\.cookie|caches\b|history\./);
    expect(read('src/util/client-error.ts')).toContain("const CHUNK_RELOAD_KEY = 'dfx.chunkReloadAt';");
    expect(read('CONTRIBUTING.md')).toContain('`public/boot-recovery.js`');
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
