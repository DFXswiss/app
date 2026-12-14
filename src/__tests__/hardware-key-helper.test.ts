// The client of the local signing helper: the requests it sends to the loopback helper and how it reports a
// helper that does not answer, refuses or answers with garbage.

import {
  getHelperAttestation,
  getHelperStatus,
  HARDWARE_KEY_HELPER_URL,
  HardwareKeyHelperError,
  HELPER_PROBE_TIMEOUT_MS,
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
});
