import {
  LNURL_DIRECT_MAX_BYTES,
  LNURL_DIRECT_TIMEOUT_MS,
  lnurlDirectGet,
  type FetchJson,
} from '../components/home/wallet/passkey-lnurl-direct';

const URL_OF = 'https://api.dfx.swiss/v1/lnurlp/cb/pl_1?amount=1000&quote=q';

/** A response whose body arrives in chunks of at most 16 KiB; reading `text()` would fail the test. */
function answer(status: number, body: string) {
  const bytes = new TextEncoder().encode(body);
  let offset = 0;
  return {
    status,
    text: () => Promise.reject(new Error('the whole answer must not be read at once')),
    body: {
      getReader: () => ({
        read: async () => {
          if (offset >= bytes.length) return { done: true, value: undefined };
          const value = bytes.slice(offset, offset + 16 * 1024);
          offset += value.length;
          return { done: false, value };
        },
        cancel: async () => undefined,
      }),
    },
  } as unknown as Response;
}

describe('the one GET of the device (owner decision D1)', () => {
  it('sends a simple GET without cookie, login, redirect, referrer or cache, with a time limit, and reads the JSON', async () => {
    const calls: [string, RequestInit][] = [];
    const fetchJson: FetchJson = async (url, init) => {
      calls.push([url, init]);
      return answer(200, '{"pr":"lnbc1"}');
    };
    await expect(lnurlDirectGet(URL_OF, fetchJson)).resolves.toEqual({ pr: 'lnbc1' });
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(URL_OF);
    expect(calls[0][1]).toMatchObject({
      method: 'GET',
      headers: { accept: 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      mode: 'cors',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    expect(calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(LNURL_DIRECT_TIMEOUT_MS).toBe(15_000);
  });

  it('throws for every answer that is not a 200 with JSON within its limit, so the package signs nothing', async () => {
    for (const [status, body] of [
      [404, '{"message":"No BTC transfer amount found"}'],
      [204, ''],
      [500, '{}'],
      [200, 'not json'],
      [200, `"${'x'.repeat(LNURL_DIRECT_MAX_BYTES)}"`],
    ] as const) {
      await expect(lnurlDirectGet(URL_OF, async () => answer(status, body))).rejects.toThrow();
    }
    expect(LNURL_DIRECT_MAX_BYTES).toBe(64 * 1024);
    const fits = `"${'x'.repeat(LNURL_DIRECT_MAX_BYTES - 2)}"`;
    await expect(lnurlDirectGet(URL_OF, async () => answer(200, fits))).resolves.toHaveLength(
      LNURL_DIRECT_MAX_BYTES - 2,
    );
  });

  // Finding #2 of the security review: a server that sends an endless answer. The device stops reading once the answer
  // is larger than its limit and aborts the request; it never holds more than the limit and one chunk.
  it('stops reading an answer larger than its limit, aborts the request and holds no more', async () => {
    let read = 0;
    let cancelled = false;
    let signal: AbortSignal | undefined;
    const chunk = new Uint8Array(1024 * 1024).fill(0x20);
    const endless = {
      status: 200,
      text: () => Promise.reject(new Error('the whole answer must not be read at once')),
      body: {
        getReader: () => ({
          read: async () => {
            read += chunk.length;
            return { done: false, value: chunk };
          },
          cancel: async () => {
            cancelled = true;
            throw new Error('cancelled');
          },
        }),
      },
    } as unknown as Response;
    await expect(
      lnurlDirectGet(URL_OF, async (_url, init) => {
        signal = init.signal as AbortSignal;
        return endless;
      }),
    ).rejects.toThrow('The answer of the server of the payment request is too large');
    expect(read).toBe(chunk.length);
    expect(signal?.aborted).toBe(true);
    expect(cancelled).toBe(true);
  });

  it('throws for an answer without a body', async () => {
    await expect(
      lnurlDirectGet(URL_OF, async () => ({ status: 200, body: null }) as unknown as Response),
    ).rejects.toThrow('The server of the payment request sent no answer');
  });

  it('keeps no timer once the answer came', async () => {
    jest.useFakeTimers();
    try {
      await lnurlDirectGet(URL_OF, async () => answer(200, '{}'));
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('ends a request that takes longer than its time limit', async () => {
    jest.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const pending = lnurlDirectGet(URL_OF, (_url, init) => {
        signal = init.signal as AbortSignal;
        return new Promise<Response>((_resolve, reject) =>
          signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        );
      });
      jest.advanceTimersByTime(LNURL_DIRECT_TIMEOUT_MS - 1);
      expect(signal?.aborted).toBe(false);
      jest.advanceTimersByTime(1);
      expect(signal?.aborted).toBe(true);
      await expect(pending).rejects.toThrow('aborted');
    } finally {
      jest.useRealTimers();
    }
  });

  it('throws when the browser gives no answer (offline, or a server whose CORS does not allow it)', async () => {
    await expect(
      lnurlDirectGet(URL_OF, async () => {
        throw new TypeError('Failed to fetch');
      }),
    ).rejects.toThrow('Failed to fetch');
  });

  it("uses the page's fetch by default", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
    const asked: string[] = [];
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      writable: true,
      value: async (url: string) => {
        asked.push(url);
        return answer(200, '{"pr":"lnbc2"}');
      },
    });
    try {
      await expect(lnurlDirectGet(URL_OF)).resolves.toEqual({ pr: 'lnbc2' });
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'fetch', descriptor);
      else delete (globalThis as { fetch?: unknown }).fetch;
    }
    expect(asked).toEqual([URL_OF]);
  });
});
