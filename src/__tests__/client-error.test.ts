// Mock @dfx.swiss/react to avoid ES module issues
jest.mock('@dfx.swiss/react', () => ({}));
jest.mock('src/dto/safe.dto', () => ({}));

import {
  forgetReportedErrors,
  isChunkLoadError,
  isEmbedded,
  redactRoute,
  reloadOnceForChunkError,
  reportClientError,
  toErrorFacts,
} from '../util/client-error';
import { setStorageBlockedFlag } from '../util/storage-block-flag';

jest.mock('src/config/api', () => ({ Api: { url: 'https://api.example.com', version: 'v1' } }));
jest.mock('src/version', () => ({ REACT_APP_BUILD_ID: '42-99' }));

const INGEST_URL = 'https://api.example.com/v1/log/clientError';

// The shape of the guest action secret in /tx/:id/:secret links.
const SECRET = 'ab'.repeat(32);

// react-router identifies these structurally, so the shape is what matters.
function routeErrorResponse(status: number, statusText: string): unknown {
  return { status, statusText, data: '', internal: true };
}

interface ReportedBody {
  message: string;
  type?: string;
  stack?: string;
  route?: string;
  version?: string;
  accountId?: number;
}

function sentBody(): ReportedBody {
  return JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
}

describe('toErrorFacts', () => {
  it('reads message, type and stack off an Error', () => {
    const error = Object.assign(new Error('boom'), { name: 'ChunkLoadError', stack: 'at x' });

    expect(toErrorFacts(error)).toEqual({ message: 'boom', type: 'ChunkLoadError', stack: 'at x' });
  });

  it('describes a route error response by its status', () => {
    expect(toErrorFacts(routeErrorResponse(404, 'Not Found'))).toEqual({
      message: '404 Not Found',
      type: 'RouteErrorResponse',
    });
  });

  // An Error is free to carry anything under these, and everything downstream — the payload, the
  // deduplication signature — assumes text. A value that serialises nowhere would cost the report,
  // while one that converts without throwing still says something. Reading is a separate concern,
  // covered by the two tests below.
  it('writes out a field that is not text but converts, and drops one it does not convert', () => {
    const error = Object.assign(new Error(), { name: 10n, message: 42, stack: {} });

    expect(toErrorFacts(error as unknown as Error)).toEqual({ message: '42', type: '10', stack: undefined });
  });

  // Classification reads the value before any field is read for the report: react-router's own
  // check touches `status` first, so a getter that throws there would otherwise take the report
  // with it.
  it('describes a value it cannot read at all', () => {
    const hostile = {
      get status(): number {
        throw new Error('nope');
      },
      toString: () => {
        throw new Error('nope');
      },
    };

    expect(toErrorFacts(hostile)).toEqual({ message: '' });
  });

  // And what is still readable survives that failure — the message is what identifies a chunk
  // failure, so losing it would cost the customer the reload that recovers them. Both sources are
  // tried, in the order the successful path uses them.
  it.each([
    ['carries it as a field', new Error('Loading chunk 42 failed')],
    ['only has a string form', { toString: () => 'Loading chunk 42 failed' }],
  ])('keeps the message of a value it cannot classify, when it %s', (_case, thrown) => {
    Object.defineProperty(thrown, 'status', {
      get: () => {
        throw new Error('nope');
      },
    });

    expect(toErrorFacts(thrown).message).toBe('Loading chunk 42 failed');
    expect(isChunkLoadError(thrown)).toBe(true);
  });

  // A thrown plain object can still carry a useful message, while its string form says nothing.
  it('reads the message off a thrown value that is not an Error', () => {
    expect(toErrorFacts({ message: 'boom' }).message).toBe('boom');
  });

  // An empty message is no more use than a missing one, and the string form still names the
  // failure — which is what the chunk classification matches on.
  it('prefers the string form over an empty message', () => {
    const thrown = { message: '', toString: () => 'Loading chunk 42 failed' };

    expect(toErrorFacts(thrown).message).toBe('Loading chunk 42 failed');
    expect(isChunkLoadError(thrown)).toBe(true);
  });

  it('falls back to the string form of anything else', () => {
    expect(toErrorFacts('plain failure').message).toBe('plain failure');
    expect(toErrorFacts(undefined).message).toBe('undefined');
  });
});

describe('isChunkLoadError', () => {
  it.each([
    'Loading chunk 42 failed',
    'Loading CSS chunk 7 failed',
    'ChunkLoadError: something',
    'Failed to fetch dynamically imported module: https://app.example.com/static/js/1.js',
  ])('recognises the bundler wording "%s"', (message) => {
    expect(isChunkLoadError(new Error(message))).toBe(true);
  });

  // What a stale chunk answered with the app shell actually produces: the script loads, never
  // registers the chunk, and the bundler's loader reports it as missing. Asserted on the message
  // alone, without the name, so it pins the regex rather than passing on the name check.
  it('recognises a chunk that loaded but never registered, by its message alone', () => {
    const message = 'Loading chunk 738 failed.\n(missing: https://app.example.com/static/js/738.js)';

    expect(isChunkLoadError(new Error(message))).toBe(true);
  });

  it('recognises the error by its name alone', () => {
    expect(isChunkLoadError(Object.assign(new Error('nondescript'), { name: 'ChunkLoadError' }))).toBe(true);
  });

  it('does not classify an unrelated error as a chunk failure', () => {
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(routeErrorResponse(404, 'Not Found'))).toBe(false);
  });

  // A reload discards whatever the customer had typed, so the cost of a false positive is high.
  // This is the wording a JSON.parse gets when a gateway, WAF or login redirect answers an API
  // call with HTML — an everyday failure that must not reload the page.
  it('does not classify a JSON response that arrived as HTML as a chunk failure', () => {
    let parseError: unknown;
    try {
      JSON.parse('<html><head>502 Bad Gateway</head></html>');
    } catch (e) {
      parseError = e;
    }

    expect(parseError).toBeInstanceOf(SyntaxError);
    expect(isChunkLoadError(parseError)).toBe(false);
  });

  it.each(["Unexpected token '<'", "expected expression, got '<'", 'Unexpected token < in JSON at position 0'])(
    'does not classify the bare syntax wording "%s" as a chunk failure',
    (message) => {
      expect(isChunkLoadError(new Error(message))).toBe(false);
    },
  );
});

describe('reportClientError', () => {
  beforeEach(() => {
    forgetReportedErrors();
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as jest.Mock;
  });

  afterEach(() => jest.restoreAllMocks());

  it('posts the error to the ingest endpoint', () => {
    reportClientError(Object.assign(new Error('boom'), { name: 'TypeError', stack: 'at buy' }), '/buy');

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe(INGEST_URL);
    expect((global.fetch as jest.Mock).mock.calls[0][1]).toMatchObject({ method: 'POST', keepalive: true });
    expect(sentBody()).toEqual({
      message: 'boom',
      type: 'TypeError',
      stack: 'at buy',
      route: '/buy',
      version: '42-99',
    });
  });

  // The ingest endpoint rejects oversized fields, and a rejected report is a blind spot.
  it('truncates fields to the limits the endpoint accepts', () => {
    reportClientError(Object.assign(new Error('m'.repeat(900)), { stack: 's'.repeat(5000) }), '/r'.repeat(400));

    expect(sentBody().message).toHaveLength(500);
    expect(sentBody().stack).toHaveLength(4000);
    expect(sentBody().route).toHaveLength(500);
  });

  it('swallows a failing report instead of raising a second error', () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as jest.Mock;

    expect(() => reportClientError(new Error('boom'), '/buy')).not.toThrow();
  });

  it('swallows a fetch that throws synchronously', () => {
    global.fetch = jest.fn().mockImplementation(() => {
      throw new Error('blocked');
    }) as jest.Mock;

    expect(() => reportClientError(new Error('boom'), '/buy')).not.toThrow();
  });

  // A value whose string conversion throws used to cost the report entirely. Reading it is guarded
  // now, so the failure is still recorded — as a report that says only that something broke, which
  // beats the silence.
  it('still reports a thrown value whose string conversion throws', () => {
    const hostile = {
      toString: () => {
        throw new Error('nope');
      },
    };

    expect(() => reportClientError(hostile, '/buy')).not.toThrow();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(sentBody().message).toBe('Unknown error');
  });

  // The report has to survive whatever the thrown value carries: composing the payload and the
  // signature would otherwise throw, and the failure would be swallowed by the reporting built to
  // record it.
  it.each([
    ['a name', { name: 10n }, { type: '10' }],
    ['a message', { message: 10n }, { message: '10' }],
    ['a stack', { stack: 10n }, { stack: '10' }],
  ])('still reports an error carrying %s that is not text', (_case, fields, expected) => {
    reportClientError(Object.assign(new Error('boom'), fields), '/buy');

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(sentBody()).toMatchObject(expected);
  });

  // Reading the field is as untrusted as the field itself.
  it('still reports an error whose message throws when read', () => {
    const error = new Error('boom');
    Object.defineProperty(error, 'message', {
      get: () => {
        throw new Error('nope');
      },
    });

    reportClientError(error, '/buy');

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(sentBody().message).toBe('Unknown error');
  });

  it('identifies the app to the API', () => {
    reportClientError(new Error('boom'), '/buy');

    expect((global.fetch as jest.Mock).mock.calls[0][1].headers).toMatchObject({ 'x-client': 'dfx-services' });
  });

  // The endpoint requires a non-empty message; without a substitute the whole report is rejected
  // and the failure stays invisible, which is the very gap this reporting closes.
  it('substitutes a message when the error carries none', () => {
    reportClientError(new Error(''), '/buy');

    expect(sentBody().message).toBe('Unknown error');
  });

  // What makes a recorded failure findable for the customer who calls support about it.
  it('sends the account of the signed-in customer', () => {
    reportClientError(new Error('boom'), '/buy', 123456);

    expect(sentBody().accountId).toBe(123456);
  });

  it('leaves the account out when nobody is signed in', () => {
    reportClientError(new Error('boom'), '/buy');

    expect(sentBody()).not.toHaveProperty('accountId');
  });

  // Anything that is not a positive safe integer is not an account id, so it is dropped here
  // rather than sent as one.
  it.each([
    ['null', null],
    ['zero', 0],
    ['a negative number', -1],
    ['a number past the safe integer range', Number.MAX_SAFE_INTEGER + 1],
  ])('leaves out %s, which is not an account id', (_case, value) => {
    reportClientError(new Error('boom'), '/buy', value as unknown as number);

    expect(sentBody()).not.toHaveProperty('accountId');
  });

  it('keeps an empty stack out of the payload rather than sending an empty string', () => {
    reportClientError(Object.assign(new Error('boom'), { stack: undefined }), '/buy');

    expect(sentBody()).not.toHaveProperty('stack');
  });

  // The API writes the route into its log in clear. The guest action secret in the path does not
  // expire and opens the refund data and the refund target, so it must not leave the browser.
  it.each([
    [`/tx/T1234/${SECRET}/refund`, '/tx/T1234/:secret/refund'],
    [`/tx/T1234/${SECRET}/assign`, '/tx/T1234/:secret/assign'],
    [`/tx/T1234/${SECRET}`, '/tx/T1234/:secret'],
  ])('reports %s without the action secret', (path, route) => {
    reportClientError(new Error('boom'), path, 123456);

    const raw = (global.fetch as jest.Mock).mock.calls[0][1].body as string;
    expect(raw).not.toContain(SECRET);
    expect(sentBody().route).toBe(route);
  });
});

describe('redactRoute', () => {
  it.each([
    [`/tx/T1234/${SECRET}`, '/tx/T1234/:secret'],
    [`/tx/T1234/${SECRET}/refund`, '/tx/T1234/:secret/refund'],
    [`/tx/T1234/${SECRET}/assign`, '/tx/T1234/:secret/assign'],
    // The router matches without regard to case and on the decoded path; so does the redaction.
    [`/TX/T1234/${SECRET}/REFUND`, '/TX/T1234/:secret/REFUND'],
    [`/%74x/T1234/${SECRET}`, '/%74x/T1234/:secret'],
    // A path no route matches still reaches the report, through the router's 404.
    [`/tx/T1234/${SECRET}/unknown/deeper`, '/tx/T1234/:secret/unknown/deeper'],
    // Doubled slashes do not move the secret out of its place.
    [`//tx//T1234//${SECRET}/`, '//tx//T1234//:secret/'],
    // Nor does an empty uid: the segment after it is still the secret.
    [`/tx//${SECRET}`, '/tx//:secret'],
    [`/tx//${SECRET}/refund`, '/tx//:secret/refund'],
    // An escape that cannot be decoded is still a segment in the secret's place.
    ['/tx/T1234/%E0%A4%A', '/tx/T1234/:secret'],
    ['/support/chat/9b2f4c1e-0d6a-4f0e-8c3b-1a2b3c4d5e6f', '/support/chat/:id'],
    ['/Support/Chat/9b2f4c1e-0d6a-4f0e-8c3b-1a2b3c4d5e6f', '/Support/Chat/:id'],
    ['/file/9b2f4c1e-0d6a-4f0e-8c3b-1a2b3c4d5e6f', '/file/:id'],
    ['/File/9b2f4c1e-0d6a-4f0e-8c3b-1a2b3c4d5e6f', '/File/:id'],
    ['/file/9b2f4c1e-0d6a-4f0e-8c3b-1a2b3c4d5e6f/unknown', '/file/:id/unknown'],
  ])('replaces the secret segment of %s', (path, redacted) => {
    expect(redactRoute(path)).toBe(redacted);
  });

  it.each([
    '/tx/T1234/refund',
    '/tx/T1234/assign',
    '/tx/T1234/REFUND',
    '/tx/T1234/%72efund',
    '/tx/T1234',
    '/tx/T1234/',
    '/tx',
    '/file/download',
    '/FILE/Download',
    '/file',
    '/file/',
    '/support/chat',
    '/support/chat/',
    '/support/tickets',
    `/wallet/tx/${SECRET}`,
    '/buy',
    '/',
    '',
  ])('leaves %s as it is, since it carries no secret', (path) => {
    expect(redactRoute(path)).toBe(path);
  });
});

describe('reloadOnceForChunkError', () => {
  let reload: jest.Mock;

  beforeEach(() => {
    localStorage.clear();
    setStorageBlockedFlag(false);
    reload = jest.fn();
    Object.defineProperty(window, 'location', { value: { ...window.location, reload }, writable: true });
  });

  it('reloads on the first chunk failure', () => {
    reloadOnceForChunkError();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload again within the guard window', () => {
    reloadOnceForChunkError();
    reloadOnceForChunkError();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads again once the guard window has passed', () => {
    localStorage.setItem('dfx.chunkReloadAt', String(Date.now() - 31000));

    reloadOnceForChunkError();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  // Embedded contexts can block storage; without the guard a reload there would loop.
  it('skips the reload when storage is blocked', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    reloadOnceForChunkError();

    expect(reload).not.toHaveBeenCalled();
  });

  it('skips the reload when the boot shim marked storage as blocked', () => {
    setStorageBlockedFlag(true);
    reloadOnceForChunkError();
    expect(reload).not.toHaveBeenCalled();
    setStorageBlockedFlag(false);
  });

  it('exposes the embedded flag after markEmbedded', () => {
    expect(isEmbedded()).toBe(false);
    jest.isolateModules(() => {
      const clientError = jest.requireActual('../util/client-error');
      expect(clientError.isEmbedded()).toBe(false);
      clientError.markEmbedded();
      expect(clientError.isEmbedded()).toBe(true);
    });
  });

  // The widget and library builds run on a third party's page, where window is theirs. Reloading
  // it over a deploy of ours would throw away state that has nothing to do with us. The module
  // is loaded in isolation because marking it is a one-way switch.
  it('does not reload the host page once marked as embedded', () => {
    jest.isolateModules(() => {
      const clientError = jest.requireActual('../util/client-error');

      clientError.markEmbedded();
      clientError.reloadOnceForChunkError();

      expect(reload).not.toHaveBeenCalled();
    });
  });

  it('still reloads when not embedded', () => {
    jest.isolateModules(() => {
      const clientError = jest.requireActual('../util/client-error');

      clientError.reloadOnceForChunkError();

      expect(reload).toHaveBeenCalledTimes(1);
    });
  });

  // A reload alone re-reads index.html but not the stored answer for the chunk, and the chunk URL
  // is stable across builds. Without replacing that stored copy the customer gets the same bad
  // answer back on every attempt, for as long as it is considered fresh.
  it('replaces the stored copy of the failing chunk before reloading', async () => {
    const fetchMock = jest.fn().mockResolvedValue(new Response('', { status: 404 }));
    global.fetch = fetchMock as any;

    reloadOnceForChunkError(
      Object.assign(new Error('Loading chunk 2688 failed.\n(error: http://localhost/static/js/2688.abc.chunk.js)'), {
        name: 'ChunkLoadError',
      }),
    );

    expect(fetchMock).toHaveBeenCalledWith('http://localhost/static/js/2688.abc.chunk.js', {
      cache: 'reload',
      credentials: 'omit',
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads even when replacing the stored copy fails', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as any;

    reloadOnceForChunkError(
      Object.assign(new Error('Loading chunk 7 failed.\n(error: http://localhost/static/js/7.abc.chunk.js)'), {
        name: 'ChunkLoadError',
      }),
    );

    await Promise.resolve();
    await Promise.resolve();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  // Before the repair existed the reload was immediate. A request that never settles must not cost
  // the customer their recovery, so the reload is bounded by a timer as well.
  it('reloads even if the repair request never settles', () => {
    jest.useFakeTimers();
    global.fetch = jest.fn().mockReturnValue(new Promise(() => undefined)) as any;

    reloadOnceForChunkError(
      Object.assign(new Error('Loading chunk 1 failed.\n(error: http://localhost/static/js/1.abc.chunk.js)'), {
        name: 'ChunkLoadError',
      }),
    );

    expect(reload).not.toHaveBeenCalled();
    jest.advanceTimersByTime(2000);
    expect(reload).toHaveBeenCalledTimes(1);

    jest.useRealTimers();
  });

  it('reloads only once when the repair settles after the timer already fired', async () => {
    jest.useFakeTimers();
    let settle: (value: unknown) => void = () => undefined;
    global.fetch = jest.fn().mockReturnValue(new Promise((resolve) => (settle = resolve))) as any;

    reloadOnceForChunkError(
      Object.assign(new Error('Loading chunk 1 failed.\n(error: http://localhost/static/js/1.abc.chunk.js)'), {
        name: 'ChunkLoadError',
      }),
    );

    jest.advanceTimersByTime(2000);
    settle(new Response(''));
    await Promise.resolve();
    await Promise.resolve();

    expect(reload).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  // webpack puts the address on the error itself; reading it there beats parsing prose.
  it('prefers the address webpack puts on the error over the message', async () => {
    const fetchMock = jest.fn().mockResolvedValue(new Response(''));
    global.fetch = fetchMock as any;

    reloadOnceForChunkError(
      Object.assign(new Error('Loading chunk 5 failed.\n(error: http://localhost/static/js/from-message.js)'), {
        name: 'ChunkLoadError',
        request: 'http://localhost/static/js/from-request.js',
      }),
    );

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost/static/js/from-request.js');
    await Promise.resolve();
  });

  // What a build with a relative public path emits.
  it('resolves a relative chunk address against the current document', async () => {
    const fetchMock = jest.fn().mockResolvedValue(new Response(''));
    global.fetch = fetchMock as any;

    reloadOnceForChunkError(
      Object.assign(new Error('Loading chunk 3 failed.\n(error: /static/js/3.abc.chunk.js)'), {
        name: 'ChunkLoadError',
      }),
    );

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost/static/js/3.abc.chunk.js');
    await Promise.resolve();
  });

  // isChunkLoadError accepts this wording too, so the repair has to understand it as well.
  it('reads the address out of a failed dynamic import', async () => {
    const fetchMock = jest.fn().mockResolvedValue(new Response(''));
    global.fetch = fetchMock as any;

    reloadOnceForChunkError(
      new Error('Failed to fetch dynamically imported module: http://localhost/static/js/lazy.js'),
    );

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost/static/js/lazy.js');
    await Promise.resolve();
  });

  // The reload guard is written before the address is looked up, so a throw while looking it up
  // would leave the customer with neither a repair nor a reload until the guard expires.
  it('still reloads when reading the address throws', () => {
    const hostile = Object.assign(new Error('Loading chunk 1 failed.'), { name: 'ChunkLoadError' });
    Object.defineProperty(hostile, 'request', {
      get() {
        throw new Error('nope');
      },
    });

    reloadOnceForChunkError(hostile);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('still reloads when the error resists string conversion', () => {
    const hostile = {
      name: 'ChunkLoadError',
      get message(): string {
        throw new Error('nope');
      },
      toString: () => {
        throw new Error('nope');
      },
    };

    reloadOnceForChunkError(hostile);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  // The message is derived from an error object, which an embedded or third-party bundler could
  // supply. Repairing an address on someone else's host is not ours to do.
  it('ignores a chunk address on another origin and just reloads', () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as any;

    reloadOnceForChunkError(new Error('Loading chunk 9 failed.\n(error: https://evil.example/x.chunk.js)'));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

// The router can remount the same route repeatedly, and each remount is a fresh component. A guard
// that lives in the component therefore cannot hold -- measured in a real browser, one page
// produced 19-30 reports per second this way, while the customer saw a single broken screen.
describe('repeat reports', () => {
  beforeEach(() => {
    forgetReportedErrors();
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-08-01T10:00:00Z'));
  });

  afterEach(() => jest.useRealTimers());

  it('reports the same failure only once within the window', () => {
    const error = Object.assign(new Error('Loading chunk 2688 failed.'), { name: 'ChunkLoadError' });

    reportClientError(error, '/buy');
    reportClientError(error, '/buy');
    reportClientError(error, '/buy');

    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('still reports the same failure on a different route', () => {
    const error = Object.assign(new Error('Loading chunk 2688 failed.'), { name: 'ChunkLoadError' });

    reportClientError(error, '/buy');
    reportClientError(error, '/sell');

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('reports a different failure on the same route', () => {
    reportClientError(new Error('one'), '/buy');
    reportClientError(new Error('two'), '/buy');

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  // The deduplication map in client-error.ts is module-scoped and shared by every caller, so the
  // account is what keeps two customers' otherwise identical reports apart.
  it('still reports the same failure for a different account', () => {
    const error = new Error('same');

    reportClientError(error, '/buy', 123456);
    reportClientError(error, '/buy', 654321);

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  // A message is free to contain whatever a separator would be, so the parts are composed rather
  // than joined. Otherwise these two produce the same signature and the second is dropped.
  it('keeps two failures apart when a value contains a separator', () => {
    reportClientError(Object.assign(new Error('C'), { name: 'A|B' }), '/buy');
    reportClientError(Object.assign(new Error('B|C'), { name: 'A' }), '/buy');

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  // An empty type is a value, a missing one is not, and the signature keeps them apart. A thrown
  // value that is not an Error carries no type at all.
  it('keeps an empty type apart from a missing one', () => {
    reportClientError(Object.assign(new Error('same'), { name: '' }), '/buy');
    reportClientError('same', '/buy');

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('reports the same failure for the same account only once', () => {
    const error = new Error('same');

    reportClientError(error, '/buy', 123456);
    reportClientError(error, '/buy', 123456);

    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('reports again once the window has passed', () => {
    const error = new Error('same');

    reportClientError(error, '/buy');
    jest.setSystemTime(new Date('2026-08-01T10:01:01Z'));
    reportClientError(error, '/buy');

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});

// The wiring every entry point relies on, and the part a unit test of the pieces does not cover:
// which property of which event carries the error.
describe('installChunkErrorHandling', () => {
  let reload: jest.Mock;
  let installed: Array<[string, EventListener]>;

  // window outlives each test, so the listeners have to be taken back off it — otherwise every
  // later test fires through the handlers of the earlier ones as well.
  function install(embed = false): void {
    const add = window.addEventListener.bind(window);
    jest.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
      installed.push([type, listener as EventListener]);
      add(type, listener, options);
    });

    jest.isolateModules(() => {
      const clientError = jest.requireActual('../util/client-error');
      if (embed) clientError.markEmbedded();
      clientError.installChunkErrorHandling();
    });
  }

  function fire(type: 'error' | 'unhandledrejection', props: Record<string, unknown>): void {
    window.dispatchEvent(Object.assign(new Event(type), props));
  }

  // The test environment registers listeners of its own, so only the two channels matter here.
  function ourListeners(): string[] {
    return installed.map(([type]) => type).filter((type) => ['error', 'unhandledrejection'].includes(type));
  }

  beforeEach(() => {
    localStorage.clear();
    installed = [];
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as jest.Mock;
    reload = jest.fn();
    Object.defineProperty(window, 'location', {
      value: { ...window.location, pathname: '/buy', reload },
      writable: true,
    });
  });

  afterEach(() => {
    installed.forEach(([type, listener]) => window.removeEventListener(type, listener));
    jest.restoreAllMocks();
  });

  it('recovers a chunk failure reported as an error event', () => {
    install();

    fire('error', { error: Object.assign(new Error('Loading chunk 42 failed'), { name: 'ChunkLoadError' }) });

    expect(reload).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  // Asserted through the event, not by calling the recovery directly: classification runs first in
  // this path, and a value whose string conversion throws used to stop the handler there — leaving
  // the customer on the broken page while a direct unit test of the recovery still passed.
  it('recovers a chunk failure whose value resists string conversion', () => {
    install();

    const hostile = {
      name: 'ChunkLoadError',
      get message(): string {
        throw new Error('nope');
      },
      toString: () => {
        throw new Error('nope');
      },
    };

    fire('error', { error: hostile });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  // Some engines deliver only the message, with no error object attached.
  it('recovers a chunk failure carried as a bare message', () => {
    install();

    fire('error', { message: 'Loading chunk 42 failed' });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('recovers a chunk failure from a rejected promise', () => {
    install();

    fire('unhandledrejection', { reason: new Error('Loading chunk 42 failed') });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  // The listeners read the browser URL, which on a guest link carries the action secret.
  it('reports a chunk failure on a guest link without the action secret', () => {
    window.location.pathname = `/tx/T1234/${SECRET}/refund`;
    install();

    fire('error', { error: Object.assign(new Error('Loading chunk 42 failed'), { name: 'ChunkLoadError' }) });

    const raw = (global.fetch as jest.Mock).mock.calls[0][1].body as string;
    expect(raw).not.toContain(SECRET);
    expect(JSON.parse(raw).route).toBe('/tx/T1234/:secret/refund');
  });

  it('ignores an error that is not a chunk failure', () => {
    install();

    fire('error', { error: new Error('Cannot read properties of undefined') });

    expect(reload).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  // These listeners are page-wide, and embedded the page is the host's. A host running its own
  // bundler would have its chunk failures filed as ours. Asserted on the registration rather than
  // by firing an event, because an error event with nothing listening fails the test run itself.
  it('installs no listeners when embedded', () => {
    install(true);

    expect(ourListeners()).toHaveLength(0);
  });

  it('installs listeners for both channels when not embedded', () => {
    install();

    expect(ourListeners().sort()).toEqual(['error', 'unhandledrejection']);
  });
});
