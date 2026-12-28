// The client of the local signing helper: the requests it sends to the loopback helper and how it reports a
// helper that does not answer, refuses or answers with garbage.

import {
  getHelperAttestation,
  getHelperStatus,
  HARDWARE_KEY_HELPER_URL,
  HardwareKeyHelperError,
  HELPER_NAMESPACE_REFUSED,
  HELPER_PROBE_TIMEOUT_MS,
  helperSignsNamespace,
  signWithHelper,
} from 'src/util/hardware-key-helper';

const mockFetch = jest.fn();

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => (body instanceof Error ? Promise.reject(body) : Promise.resolve(body)),
  } as Response;
}

beforeEach(() => {
  mockFetch.mockReset();
  global.fetch = mockFetch;
});

afterEach(() => {
  jest.useRealTimers();
});

describe('hardware-key helper client', () => {
  it('talks to the fixed loopback port', () => {
    expect(HARDWARE_KEY_HELPER_URL).toBe('http://127.0.0.1:48217');
  });

  it('reads the status without cookies and without cache', async () => {
    const status = { version: '1.0.0', keyPresent: true, publicKey: 'ssh-ed25519 AAAA', fingerprint: 'SHA256:x' };
    mockFetch.mockResolvedValue(response(200, status));

    await expect(getHelperStatus()).resolves.toEqual(status);
    expect(mockFetch).toHaveBeenCalledWith(
      'http://127.0.0.1:48217/status',
      expect.objectContaining({ cache: 'no-store', credentials: 'omit', signal: expect.any(AbortSignal) }),
    );
  });

  it('posts message and namespace to sign and returns the armored signature', async () => {
    mockFetch.mockResolvedValue(response(200, { signature: '-----BEGIN SSH SIGNATURE-----' }));

    await expect(signWithHelper('text', 'login@api.dfx.swiss')).resolves.toBe('-----BEGIN SSH SIGNATURE-----');
    expect(mockFetch).toHaveBeenCalledWith(
      'http://127.0.0.1:48217/sign',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'text', namespace: 'login@api.dfx.swiss' }),
      }),
    );
  });

  it('refuses an answer to sign without a signature', async () => {
    mockFetch.mockResolvedValue(response(200, {}));

    await expect(signWithHelper('text', 'login@api.dfx.swiss')).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('reads the attestation', async () => {
    const attestation = { publicKey: 'ssh-ed25519 AAAA', attestation: 'PEM', attestationIntermediate: 'F9' };
    mockFetch.mockResolvedValue(response(200, attestation));

    await expect(getHelperAttestation()).resolves.toEqual(attestation);
    expect(mockFetch).toHaveBeenCalledWith('http://127.0.0.1:48217/attestation', expect.any(Object));
  });

  it('reports a helper that does not answer as unreachable', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'));

    const error = await getHelperStatus().catch((e) => e);
    expect(error).toBeInstanceOf(HardwareKeyHelperError);
    expect(error).toMatchObject({ kind: 'unreachable', name: 'HardwareKeyHelperError' });
  });

  it('gives up on a helper that hangs', async () => {
    jest.useFakeTimers();
    mockFetch.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    );

    const result = getHelperStatus().catch((e) => e);
    jest.advanceTimersByTime(5000);

    await expect(result).resolves.toMatchObject({ kind: 'unreachable' });
  });

  it('gives up early on the probe that decides between the helper and the WebAuthn fallback', async () => {
    jest.useFakeTimers();
    mockFetch.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    );

    const result = getHelperStatus(HELPER_PROBE_TIMEOUT_MS).catch((e) => e);
    jest.advanceTimersByTime(HELPER_PROBE_TIMEOUT_MS);

    await expect(result).resolves.toMatchObject({ kind: 'unreachable' });
    expect(HELPER_PROBE_TIMEOUT_MS).toBeLessThan(5000);
  });

  // the time limit holds until the body is read: a helper that sends its headers and then stalls does not answer
  describe('a body that never arrives', () => {
    const stalled = (status: number): Response =>
      ({ ok: status >= 200 && status < 300, status, json: () => new Promise(() => undefined) }) as Response;
    // moves the fake clock and lets the promises that follow from it settle
    const advance = async (ms: number) => {
      jest.advanceTimersByTime(ms);
      for (let i = 0; i < 10; i++) await Promise.resolve();
    };

    it.each([
      ['the status', () => getHelperStatus(), 5000],
      ['the probe', () => getHelperStatus(HELPER_PROBE_TIMEOUT_MS), HELPER_PROBE_TIMEOUT_MS],
      ['a signature', () => signWithHelper('text', 'login@api.dfx.swiss'), 5000],
      ['the attestation', () => getHelperAttestation(), 5000],
    ])('ends %s as unreachable once the time is up', async (_case, call, timeoutMs) => {
      jest.useFakeTimers();
      mockFetch.mockResolvedValue(stalled(200));

      let settled = false;
      const result = (call as () => Promise<unknown>)().catch((e) => e);
      void result.then(() => (settled = true));
      // the headers arrive at once; only the body stalls
      await advance(0);
      await advance((timeoutMs as number) - 1);
      expect(settled).toBe(false);
      await advance(1);

      await expect(result).resolves.toMatchObject({ kind: 'unreachable' });
    });

    // as a browser does: the abort ends the read of the body with an AbortError; the deadline still decides
    it('ends a body read that the abort ends as unreachable, not as an unreadable body', async () => {
      jest.useFakeTimers();
      mockFetch.mockImplementation((_url: string, init: RequestInit) =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            new Promise((_resolve, reject) =>
              init.signal?.addEventListener('abort', () => reject(new Error('The operation was aborted'))),
            ),
        } as Response),
      );

      const result = getHelperStatus().catch((e) => e);
      await advance(0);
      await advance(5000);

      await expect(result).resolves.toMatchObject({ kind: 'unreachable' });
    });

    it('keeps a refusal whose body stalls a refusal, without a code', async () => {
      jest.useFakeTimers();
      mockFetch.mockResolvedValue(stalled(400));

      const result = signWithHelper('text', 'enrollment@api.dfx.swiss').catch((e) => e);
      // the headers of the refusal arrive at once; only its body stalls
      await advance(0);
      await advance(5000);

      const error = await result;
      expect(error).toMatchObject({ kind: 'denied' });
      expect(error.code).toBeUndefined();
    });

    it('leaves no timer behind once the answer is read', async () => {
      jest.useFakeTimers();
      mockFetch.mockResolvedValue(response(200, { version: '1', keyPresent: true }));

      await expect(getHelperStatus()).resolves.toMatchObject({ keyPresent: true });
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  it('reports an error status of the status route as refused', async () => {
    mockFetch.mockResolvedValue(response(409, { message: 'no key' }));

    await expect(getHelperStatus()).rejects.toMatchObject({ kind: 'refused' });
  });

  it('reports a refused signature or attestation as denied', async () => {
    mockFetch.mockResolvedValue(response(403, { message: 'origin not allowed' }));

    await expect(signWithHelper('text', 'login@api.dfx.swiss')).rejects.toMatchObject({ kind: 'denied' });
    await expect(getHelperAttestation()).rejects.toMatchObject({ kind: 'denied' });
  });

  it('reports an unreadable body as invalid', async () => {
    mockFetch.mockResolvedValue(response(200, new SyntaxError('Unexpected token')));

    await expect(getHelperStatus()).rejects.toMatchObject({ kind: 'invalid' });
  });

  // the helper names why it refused in {"error": ...}; the gate tells a refused namespace from other refusals by it
  it('keeps the error code of a refusal', async () => {
    mockFetch.mockResolvedValue(response(400, { error: 'namespace_refused', message: 'namespace not allowed' }));

    const error = await signWithHelper('text', 'enrollment@api.dfx.swiss').catch((e) => e);
    expect(error).toMatchObject({ kind: 'denied', code: HELPER_NAMESPACE_REFUSED });
    expect(HELPER_NAMESPACE_REFUSED).toBe('namespace_refused');
  });

  it.each([
    ['no error field', { message: 'origin not allowed' }],
    ['an error that is no text', { error: 403 }],
    ['an unreadable body', new SyntaxError('Unexpected token')],
  ])('keeps no error code for a refusal with %s', async (_case, body) => {
    mockFetch.mockResolvedValue(response(403, body));

    const error = await signWithHelper('text', 'login@api.dfx.swiss').catch((e) => e);
    expect(error).toMatchObject({ kind: 'denied' });
    expect(error.code).toBeUndefined();
  });

  it('reads the namespaces and the contract version of a current helper', async () => {
    const status = {
      version: '2.0.0',
      keyPresent: true,
      namespaces: ['login@api.dfx.swiss', 'enrollment@api.dfx.swiss'],
      contractVersion: 1,
    };
    mockFetch.mockResolvedValue(response(200, status));

    await expect(getHelperStatus()).resolves.toEqual(status);
  });
});

describe('helperSignsNamespace', () => {
  const current = {
    version: '2',
    keyPresent: true,
    namespaces: ['login@api.dfx.swiss', 'enrollment@api.dfx.swiss'],
    contractVersion: 1,
  };

  it('accepts a namespace the helper names', () => {
    expect(helperSignsNamespace(current, 'enrollment@api.dfx.swiss')).toBe(true);
    expect(helperSignsNamespace(current, 'login@api.dfx.swiss')).toBe(true);
  });

  it('refuses a namespace the helper does not name', () => {
    expect(helperSignsNamespace({ ...current, namespaces: ['login@api.dfx.swiss'] }, 'enrollment@api.dfx.swiss')).toBe(
      false,
    );
  });

  it('refuses every namespace for a helper from before the contract, which names none', () => {
    expect(helperSignsNamespace({ version: '1', keyPresent: true }, 'login@api.dfx.swiss')).toBe(false);
  });

  it('refuses every namespace when the helper answers something that is no list', () => {
    const odd = { version: '2', keyPresent: true, namespaces: 'enrollment@api.dfx.swiss' as unknown as string[] };
    expect(helperSignsNamespace(odd, 'enrollment@api.dfx.swiss')).toBe(false);
  });
});
