import { onRequest } from '../../functions/csp-report.js';

// The deployed Pages Function is not part of the app bundle, so nothing else in the test suite
// reaches it. These cases pin what it accepts, what it refuses, and that a logged line carries the
// policy decision without the user data a URL can hold.

const ENDPOINT = 'https://app.dfx.swiss/csp-report';
// A browser reports to the host of the page the report is about (public/_headers names a relative path).
const PAGE = 'https://app.dfx.swiss/buy';

function post(body: string, contentType: string, headers: Record<string, string> = {}, endpoint = ENDPOINT): any {
  return {
    request: new Request(endpoint, { method: 'POST', body, headers: { 'content-type': contentType, ...headers } }),
  };
}

function cspReport(fields: Record<string, unknown>): string {
  return JSON.stringify({ 'csp-report': { 'document-uri': PAGE, ...fields } });
}

function reportingBatch(reports: unknown[]): string {
  return JSON.stringify(reports);
}

function cspViolation(body: Record<string, unknown>): Record<string, unknown> {
  return { type: 'csp-violation', age: 10, url: PAGE, user_agent: 'Test', body: { documentURL: PAGE, ...body } };
}

let log: jest.SpyInstance;

beforeEach(() => {
  log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  log.mockRestore();
});

function logged(): Record<string, unknown>[] {
  return log.mock.calls.map(([line]) => JSON.parse(line));
}

describe('csp report function', () => {
  it('logs a report-uri report with query, fragment and credentials removed, and answers 204', async () => {
    const result = await onRequest(
      post(
        cspReport({
          'document-uri': 'https://app.dfx.swiss/kyc?code=secret-code#step',
          referrer: 'https://partner.example/shop/checkout?order=42',
          'violated-directive': 'img-src',
          'effective-directive': 'img-src',
          'original-policy': "default-src 'self'",
          disposition: 'report',
          'blocked-uri': 'https://user:pass@images.example/pixel.gif?uid=1',
          'line-number': 12,
          'column-number': 7,
          'source-file': 'https://app.dfx.swiss/static/js/main.abc.js?v=1',
          'status-code': 200,
          'script-sample': 'secret',
        }),
        'application/csp-report',
      ),
    );

    expect(result.status).toBe(204);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(logged()).toEqual([
      {
        event: 'csp-violation',
        directive: 'img-src',
        disposition: 'report',
        documentUrl: 'https://app.dfx.swiss/kyc',
        blockedUrl: 'https://images.example/pixel.gif',
        sourceFile: 'https://app.dfx.swiss/static/js/main.abc.js',
        line: 12,
        column: 7,
        statusCode: 200,
        referrer: 'https://partner.example/shop/checkout',
      },
    ]);
  });

  it('takes the directive name from violated-directive when a browser sends no effective-directive', async () => {
    await onRequest(
      post(
        cspReport({ 'violated-directive': "script-src 'self' 'wasm-unsafe-eval'", disposition: 'enforce' }),
        'application/csp-report',
      ),
    );

    expect(logged()).toEqual([
      { event: 'csp-violation', directive: 'script-src', disposition: 'enforce', documentUrl: PAGE },
    ]);
  });

  it('logs every csp-violation of a Reporting API batch and skips everything else in it', async () => {
    const result = await onRequest(
      post(
        reportingBatch([
          cspViolation({
            documentURL: 'https://app.dfx.swiss/sell?address=bc1q#x',
            blockedURL: 'wss://relay.example/socket?token=1',
            effectiveDirective: 'connect-src',
            disposition: 'report',
            sourceFile: 'chrome-extension://abcdef/content.js',
            lineNumber: 1,
            columnNumber: 2,
            statusCode: 0,
            referrer: '',
          }),
          cspViolation({
            documentURL: 'https://app.dfx.swiss/',
            blockedURL: 'inline',
            effectiveDirective: 'script-src-elem',
          }),
          { type: 'deprecation', body: { id: 'x' } },
          { type: 'csp-violation' },
          'not a report',
          null,
        ]),
        'application/reports+json',
      ),
    );

    expect(result.status).toBe(204);
    expect(logged()).toEqual([
      {
        event: 'csp-violation',
        directive: 'connect-src',
        disposition: 'report',
        documentUrl: 'https://app.dfx.swiss/sell',
        blockedUrl: 'wss://relay.example/socket',
        sourceFile: 'chrome-extension',
        line: 1,
        column: 2,
        statusCode: 0,
      },
      {
        event: 'csp-violation',
        directive: 'script-src-elem',
        documentUrl: 'https://app.dfx.swiss/',
        blockedUrl: 'inline',
      },
    ]);
  });

  it('keeps only the scheme of a URL that is not a web address', async () => {
    await onRequest(
      post(
        reportingBatch([
          cspViolation({ blockedURL: 'data:image/png;base64,c2VjcmV0', sourceFile: 'chrome-extension://abc/x.js' }),
          cspViolation({ blockedURL: 'blob:https://app.dfx.swiss/0b1c' }),
        ]),
        'application/reports+json',
      ),
    );

    expect(logged().map(({ blockedUrl, sourceFile }) => ({ blockedUrl, sourceFile }))).toEqual([
      { blockedUrl: 'data', sourceFile: 'chrome-extension' },
      { blockedUrl: 'blob', sourceFile: undefined },
    ]);
  });

  it('logs neither free text nor malformed values from a report', async () => {
    await onRequest(
      post(
        cspReport({
          'effective-directive': 'img-src;{"forged":true}',
          disposition: 'block everything',
          'blocked-uri': 'not a url at all',
          referrer: 42,
          'line-number': '12',
          'column-number': 1.5,
        }),
        'application/csp-report',
      ),
    );

    expect(logged()).toEqual([
      { event: 'csp-violation', directive: 'unrecognised', blockedUrl: 'unparseable', documentUrl: PAGE },
    ]);
  });

  it('drops a directive name that is not text', async () => {
    await onRequest(post(cspReport({ 'effective-directive': ['img-src'] }), 'application/csp-report'));

    expect(logged()).toEqual([{ event: 'csp-violation', documentUrl: PAGE }]);
  });

  it('does not log a transaction id or secret from an application path', async () => {
    await onRequest(
      post(
        cspReport({
          'document-uri': 'https://app.dfx.swiss/tx/T123/secret-value',
          referrer: 'https://app.dfx.swiss/tx/T123/secret-value/assign',
          'source-file': 'https://app.dfx.swiss/tx/T123/secret-value',
          'blocked-uri': 'https://images.example/pixel.gif?uid=1',
          'effective-directive': 'img-src',
        }),
        'application/csp-report',
      ),
    );

    const line = JSON.stringify(logged());
    expect(line).not.toContain('secret-value');
    expect(line).not.toContain('T123');
    expect(logged()).toEqual([
      {
        event: 'csp-violation',
        directive: 'img-src',
        documentUrl: 'https://app.dfx.swiss/tx/:id/:id',
        blockedUrl: 'https://images.example/pixel.gif',
        sourceFile: 'https://app.dfx.swiss/tx/:id/:id',
        referrer: 'https://app.dfx.swiss/tx/:id/:id/assign',
      },
    ]);
  });

  it.each([
    ['/wallet/receive/address', '/wallet/receive/address'],
    ['/wallet/send/address', '/wallet/send/address'],
    ['/wallet/buy', '/wallet/buy'],
    ['/wallet/tx/abcdef0123', '/wallet/tx/:id'],
  ])('keeps the passkey wallet page %s apart and drops its transaction id', async (path, expected) => {
    await onRequest(
      post(
        cspReport({ 'document-uri': `https://app.dfx.swiss${path}`, 'effective-directive': 'img-src' }),
        'application/csp-report',
      ),
    );

    expect(logged()[0].documentUrl).toBe(`https://app.dfx.swiss${expected}`);
  });

  it.each([
    'https://dfx-app-prd.pages.dev/tx/T123/secret-value',
    'https://abc123.dfx-app-stg.pages.dev/tx/T123/secret-value',
    'https://preview.dfx-app-dev.pages.dev/tx/T123/secret-value',
  ])('does not log a transaction secret from %s', async (documentUri) => {
    const origin = new URL(documentUri).origin;
    await onRequest(
      post(
        cspReport({ 'document-uri': documentUri, 'effective-directive': 'img-src' }),
        'application/csp-report',
        {},
        `${origin}/csp-report`,
      ),
    );

    const line = JSON.stringify(logged());
    expect(line).not.toContain('secret-value');
    expect(line).not.toContain('T123');
    expect(logged()[0].documentUrl).toBe(`${origin}/tx/:id/:id`);
  });

  it('does not log a transaction secret from a referrer on a foreign host', async () => {
    await onRequest(
      post(
        cspReport({ referrer: 'https://other.example/tx/T123/secret-value', 'effective-directive': 'img-src' }),
        'application/csp-report',
      ),
    );

    const line = JSON.stringify(logged());
    expect(line).not.toContain('secret-value');
    expect(logged()[0].referrer).toBe('https://other.example/tx/:id/:id');
  });

  it.each(['https://dev-app.dfx.swiss', 'https://stg-app.dfx.swiss', 'https://app.dfx.swiss'])(
    'reduces an application path on %s to its public segments',
    async (origin) => {
      await onRequest(
        post(
          cspReport({ 'document-uri': `${origin}/kyc/secret-value`, 'effective-directive': 'img-src' }),
          'application/csp-report',
          {},
          `${origin}/csp-report`,
        ),
      );

      expect(JSON.stringify(logged())).not.toContain('secret-value');
      expect(logged()[0].documentUrl).toBe(`${origin}/kyc/:id`);
    },
  );

  // The retired test hosts only redirect; they are no longer application hosts.
  it.each(['https://dev.app.dfx.swiss', 'https://stg.app.dfx.swiss'])(
    'keeps a referrer path on the retired host %s as sent',
    async (origin) => {
      await onRequest(
        post(cspReport({ referrer: `${origin}/kyc/step`, 'effective-directive': 'img-src' }), 'application/csp-report'),
      );

      expect(logged()[0].referrer).toBe(`${origin}/kyc/step`);
    },
  );

  describe('origin constraints', () => {
    it.each([
      ['no Origin header', {}],
      ['an opaque Origin', { origin: 'null' }],
      ['its own Origin', { origin: 'https://app.dfx.swiss' }],
    ])('accepts a report with %s', async (_name, headers) => {
      const result = await onRequest(
        post(cspReport({ 'effective-directive': 'img-src' }), 'application/csp-report', headers),
      );

      expect(result.status).toBe(204);
      expect(logged()).toHaveLength(1);
    });

    it.each([
      'https://evil.example',
      'https://stg-app.dfx.swiss',
      'http://app.dfx.swiss',
      'https://app.dfx.swiss.evil.example',
    ])('refuses a request whose Origin is %s and logs nothing', async (origin) => {
      const result = await onRequest(
        post(cspReport({ 'effective-directive': 'img-src' }), 'application/csp-report', { origin }),
      );

      expect(result.status).toBe(403);
      expect(result.headers.get('cache-control')).toBe('no-store');
      expect(logged()).toEqual([]);
    });

    it('refuses a foreign Origin before reading the body', async () => {
      const text = jest.fn(async () => cspReport({}));
      const result = await onRequest({
        request: {
          url: ENDPOINT,
          method: 'POST',
          headers: new Headers({ 'content-type': 'application/csp-report', origin: 'https://evil.example' }),
          text,
        },
      } as any);

      expect(result.status).toBe(403);
      expect(text).not.toHaveBeenCalled();
    });

    it.each([
      ['a foreign site', 'https://other.example/page'],
      ['another DFX app host', 'https://stg-app.dfx.swiss/buy'],
      ['a look-alike host', 'https://app.dfx.swiss.evil.example/buy'],
      ['a page without a web origin', 'about:blank'],
      ['an unparseable value', 'not a url'],
      ['a keyword', 'inline'],
    ])('logs no violation whose document is on %s', async (_name, documentUri) => {
      const result = await onRequest(
        post(cspReport({ 'document-uri': documentUri, 'effective-directive': 'img-src' }), 'application/csp-report'),
      );

      expect(result.status).toBe(204);
      expect(logged()).toEqual([]);
    });

    it('logs no violation without a document or with a document that is no text', async () => {
      await onRequest(
        post(
          JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src', 'document-uri': 42 } }),
          'application/csp-report',
        ),
      );
      await onRequest(
        post(JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src' } }), 'application/csp-report'),
      );

      expect(logged()).toEqual([]);
    });

    it('keeps the own violations of a Reporting API batch and drops the foreign ones', async () => {
      await onRequest(
        post(
          reportingBatch([
            cspViolation({ effectiveDirective: 'img-src' }),
            cspViolation({ effectiveDirective: 'font-src', documentURL: 'https://other.example/' }),
          ]),
          'application/reports+json',
        ),
      );

      expect(logged().map(({ directive }) => directive)).toEqual(['img-src']);
    });
  });

  it('stops reading a stream once the byte cap is passed', async () => {
    let cancelled = false;
    let sent = 0;
    const chunk = new Uint8Array(128 * 1024);
    const request = {
      method: 'POST',
      url: ENDPOINT,
      headers: new Headers({ 'content-type': 'application/csp-report' }),
      body: {
        getReader: () => ({
          read: async () => {
            if (sent >= 4) return { done: true, value: undefined };
            sent += 1;
            return { done: false, value: chunk };
          },
          cancel: async () => {
            cancelled = true;
          },
        }),
      },
    };

    const result = await onRequest({ request });

    expect(result.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(sent).toBe(3);
    expect(log).not.toHaveBeenCalled();
  });

  describe('with a streamed body', () => {
    // jsdom provides no TextDecoder; the Workers runtime does. Node's is the same WHATWG decoder.
    const original = (global as any).TextDecoder;
    const { TextDecoder, TextEncoder } = jest.requireActual('util');

    beforeAll(() => {
      Object.assign(global, { TextDecoder });
    });

    afterAll(() => {
      (global as any).TextDecoder = original;
    });

    function streamed(chunks: unknown[], text?: () => Promise<string>): any {
      let index = 0;
      return {
        request: {
          method: 'POST',
          url: ENDPOINT,
          headers: new Headers({ 'content-type': 'application/csp-report' }),
          body: {
            getReader: () => ({
              read: async () =>
                index < chunks.length ? { done: false, value: chunks[index++] } : { done: true, value: undefined },
              cancel: async () => undefined,
            }),
          },
          ...(text ? { text } : {}),
        },
      };
    }

    it('joins the chunks of a stream, also a character split between them, and logs the report', async () => {
      // Copied into this realm's Uint8Array, which the Function checks with instanceof.
      const bytes = Uint8Array.from(
        new TextEncoder().encode(
          cspReport({ 'effective-directive': 'img-src', referrer: 'https://partner.example/€' }),
        ) as Uint8Array,
      );
      const split = bytes.indexOf(0xe2) + 1; // inside the three bytes of €
      const second = bytes.slice(split);
      const text = jest.fn(async () => '');

      const result = await onRequest(
        streamed(
          [
            bytes.slice(0, split),
            // A chunk that is not a Uint8Array is read as its bytes.
            second.buffer.slice(second.byteOffset, second.byteOffset + second.byteLength),
          ],
          text,
        ),
      );

      expect(result.status).toBe(204);
      expect(text).not.toHaveBeenCalled();
      expect(logged()).toEqual([
        {
          event: 'csp-violation',
          directive: 'img-src',
          documentUrl: PAGE,
          referrer: 'https://partner.example/%E2%82%AC',
        },
      ]);
    });

    it('reads the text of a request whose stream delivers nothing', async () => {
      const text = jest.fn(async () => cspReport({ 'effective-directive': 'img-src' }));

      const result = await onRequest(streamed([], text));

      expect(result.status).toBe(204);
      expect(text).toHaveBeenCalledTimes(1);
      expect(logged()).toEqual([{ event: 'csp-violation', directive: 'img-src', documentUrl: PAGE }]);
    });

    it('refuses an empty stream of a request that has no text', async () => {
      const result = await onRequest(streamed([]));

      expect(result.status).toBe(400);
      expect(log).not.toHaveBeenCalled();
    });
  });

  function noStream(text: string): any {
    return {
      request: {
        method: 'POST',
        url: ENDPOINT,
        headers: new Headers({ 'content-type': 'application/csp-report' }),
        body: {},
        text: async () => text,
      },
    };
  }

  it('counts a surrogate pair as four UTF-8 bytes, so a body of emoji under the cap is accepted', async () => {
    const emoji = '😀'.repeat(60_000);
    const text = `{"csp-report":{"document-uri":"https://app.dfx.swiss/buy","effective-directive":"img-src","x":"${emoji}"}}`;
    const wrapper = text.length - emoji.length;
    // 4 bytes per pair stays under the cap; counting each half as 3 bytes (6 per pair) would exceed it.
    expect(wrapper + 60_000 * 4).toBeLessThanOrEqual(256 * 1024);
    expect(wrapper + 60_000 * 6).toBeGreaterThan(256 * 1024);

    const result = await onRequest(noStream(text));

    expect(result.status).toBe(204);
    expect(logged()).toEqual([{ event: 'csp-violation', directive: 'img-src', documentUrl: PAGE }]);
  });

  it('accepts two-byte characters and lone or unpaired surrogates inside the cap', async () => {
    // ä (2 bytes), a lone low surrogate, and a high surrogate followed by a non-low surrogate.
    const text = `{"csp-report":{"document-uri":"https://app.dfx.swiss/buy","effective-directive":"img-src","x":"ä\uDC00\uD800"}}`;

    const result = await onRequest(noStream(text));

    expect(result.status).toBe(204);
    expect(logged()).toEqual([{ event: 'csp-violation', directive: 'img-src', documentUrl: PAGE }]);
  });

  it('refuses a body that ends in a lone high surrogate as no JSON', async () => {
    const result = await onRequest(noStream(`{"csp-report":{}}\uD800`));

    expect(result.status).toBe(400);
    expect(log).not.toHaveBeenCalled();
  });

  it('shortens a very long path', async () => {
    await onRequest(
      post(cspReport({ 'blocked-uri': `https://images.example/${'a'.repeat(1000)}` }), 'application/csp-report'),
    );

    expect(String(logged()[0].blockedUrl)).toHaveLength(512);
  });

  it('accepts a content type with parameters, in any case', async () => {
    const result = await onRequest(
      post(cspReport({ 'effective-directive': 'img-src' }), 'Application/CSP-Report; charset=utf-8'),
    );

    expect(result.status).toBe(204);
    expect(logged()).toHaveLength(1);
  });

  it('logs at most 100 violations of one batch', async () => {
    const batch = Array.from({ length: 150 }, () => cspViolation({ effectiveDirective: 'img-src' }));

    const result = await onRequest(post(reportingBatch(batch), 'application/reports+json'));

    expect(result.status).toBe(204);
    expect(logged()).toHaveLength(100);
  });

  it('refuses every method but POST', async () => {
    const result = await onRequest({ request: new Request(ENDPOINT) });

    expect(result.status).toBe(405);
    expect(result.headers.get('allow')).toBe('POST');
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(log).not.toHaveBeenCalled();
  });

  it.each(['application/json', 'constructor', '__proto__'])('refuses the content type %s', async (contentType) => {
    const result = await onRequest(post(cspReport({ 'effective-directive': 'img-src' }), contentType));

    expect(result.status).toBe(415);
    expect(log).not.toHaveBeenCalled();
  });

  it('refuses a request without a content type', async () => {
    const context = post('{}', 'application/csp-report');
    context.request.headers.delete('content-type');

    const result = await onRequest(context);

    expect(result.status).toBe(415);
  });

  it('refuses a body declared larger than the limit before reading it', async () => {
    const context = post(cspReport({}), 'application/csp-report', { 'content-length': String(256 * 1024 + 1) });
    const text = jest.spyOn(context.request, 'text');

    const result = await onRequest(context);

    expect(result.status).toBe(413);
    expect(text).not.toHaveBeenCalled();
  });

  it('refuses a body larger than the limit that did not declare its length', async () => {
    const result = await onRequest(post(`"${'a'.repeat(256 * 1024)}"`, 'application/csp-report'));

    expect(result.status).toBe(413);
    expect(log).not.toHaveBeenCalled();
  });

  it('refuses a no-stream body whose UTF-8 size exceeds the cap', async () => {
    const marks = '€'.repeat(90_000);
    const text = `{"csp-report":{"x":"${marks}"}}`;
    // € is U+20AC: one UTF-16 unit and three UTF-8 bytes. The wrapper is ASCII.
    const utf8Bytes = text.length + marks.length * 2;
    expect(text.length).toBeLessThan(256 * 1024);
    expect(utf8Bytes).toBeGreaterThan(256 * 1024);
    const request = {
      method: 'POST',
      url: ENDPOINT,
      headers: new Headers({ 'content-type': 'application/csp-report' }),
      body: {},
      text: async () => text,
    };

    const result = await onRequest({ request });

    expect(result.status).toBe(413);
    expect(log).not.toHaveBeenCalled();
  });

  it('refuses a no-stream body when a lone surrogate would hide the real byte size', async () => {
    const pairs = '\uD800€'.repeat(43_691);
    const text = `{"x":"${pairs}"}`;
    expect(text.length).toBeLessThan(256 * 1024);

    const result = await onRequest({
      request: {
        method: 'POST',
        url: ENDPOINT,
        headers: new Headers({ 'content-type': 'application/csp-report' }),
        body: {},
        text: async () => text,
      },
    });

    expect(result.status).toBe(413);
    expect(log).not.toHaveBeenCalled();
  });

  it('refuses a body that is not JSON', async () => {
    const result = await onRequest(post('{"csp-report":', 'application/csp-report'));

    expect(result.status).toBe(400);
  });

  it.each([
    [
      'a report-uri body without a csp-report object',
      JSON.stringify({ 'csp-report': 'text' }),
      'application/csp-report',
    ],
    ['a report-uri body that is an array', '[]', 'application/csp-report'],
    ['a report-uri body that is null', 'null', 'application/csp-report'],
    ['a Reporting API body that is no batch', '{"type":"csp-violation"}', 'application/reports+json'],
  ])('refuses %s', async (_case, body, contentType) => {
    const result = await onRequest(post(body, contentType));

    expect(result.status).toBe(400);
    expect(log).not.toHaveBeenCalled();
  });
});
