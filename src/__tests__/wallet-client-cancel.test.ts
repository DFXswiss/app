// cancelCeremony of the wallet client (Cancel of a running passkey sign-in, connect-passkey.tsx), with the real
// PasskeyCeremonies and WalletApiAuth of @dfx.swiss/wallet; only wallet-api's HTTP answers and the browser's
// navigator.credentials are stand-ins. A client given up opens no passkey prompt any more: a running
// navigator.credentials call is aborted, and none starts after a wallet-api request that was still running.
import { createWalletClient } from '../components/home/wallet/wallet-client';

type CeremonyOptions = (CredentialRequestOptions | CredentialCreationOptions) & { signal?: AbortSignal };

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((next) => (resolve = next));
  return { promise, resolve };
}

function answer(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) } as Response;
}

const CHALLENGE = 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA';
const AUTHENTICATE_OPTIONS = { challengeId: 'challenge-1', challenge: CHALLENGE, rpId: 'localhost', timeout: 600000 };
const REGISTER_OPTIONS = {
  challengeId: 'challenge-2',
  challenge: CHALLENGE,
  rp: { id: 'localhost', name: 'DFX' },
  rpId: 'localhost',
  user: { id: 'dXNlci1oYW5kbGU' },
};
const CONFIG = { families: { bitcoin: true, spark: false, evm: false } };

describe('createWalletClient().cancelCeremony', () => {
  const originalCredentials = Object.getOwnPropertyDescriptor(navigator, 'credentials');
  const originalFetch = global.fetch;
  const originalPublicKeyCredential = (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
  // A device prompt that stays open until its signal aborts it, as an open passkey dialog does.
  const held = (options?: CeremonyOptions) =>
    new Promise<Credential | null>((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    });
  const get = jest.fn(held);
  const create = jest.fn(held);
  const signalUnknownCredential = jest.fn(async (_options: unknown) => undefined);
  // wallet-api: the config at once, the begin routes as each case sets them.
  let authenticateBegin: Promise<Response>;
  let registerBegin: Promise<Response>;

  beforeEach(() => {
    get.mockReset();
    get.mockImplementation(held);
    create.mockReset();
    create.mockImplementation(held);
    signalUnknownCredential.mockClear();
    authenticateBegin = Promise.resolve(answer(AUTHENTICATE_OPTIONS));
    registerBegin = Promise.resolve(answer(REGISTER_OPTIONS));
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get, create } });
    (window as { PublicKeyCredential?: unknown }).PublicKeyCredential = { signalUnknownCredential };
    global.fetch = jest.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.endsWith('/wallet/authenticate/begin')) return authenticateBegin;
      if (path.endsWith('/wallet/register/begin')) return registerBegin;
      if (path.endsWith('/wallet/config')) return answer(CONFIG);
      throw new Error(`unexpected request ${path}`);
    }) as typeof fetch;
  });

  afterEach(() => {
    if (originalCredentials) Object.defineProperty(navigator, 'credentials', originalCredentials);
    else delete (navigator as { credentials?: unknown }).credentials;
    (window as { PublicKeyCredential?: unknown }).PublicKeyCredential = originalPublicKeyCredential;
    global.fetch = originalFetch;
  });

  async function settle(): Promise<void> {
    for (let i = 0; i < 5; i += 1) await new Promise((next) => setTimeout(next, 0));
  }

  it('aborts the pending navigator.credentials.get of the running login, which then rejects', async () => {
    const client = createWalletClient();
    const login = client.login();
    login.catch(() => undefined);
    await settle();
    expect(get).toHaveBeenCalledTimes(1);
    const signal = (get.mock.calls[0][0] as CeremonyOptions).signal;
    expect(signal?.aborted).toBe(false);

    client.cancelCeremony();
    expect(signal?.aborted).toBe(true);
    await expect(login).rejects.toMatchObject({ code: 'ceremony-superseded' });
  });

  it('opens no prompt for a login given up while its challenge request was running', async () => {
    const begin = deferred<Response>();
    authenticateBegin = begin.promise;
    const client = createWalletClient();
    const login = client.login();
    login.catch(() => undefined);
    await settle();

    client.cancelCeremony();
    begin.resolve(answer(AUTHENTICATE_OPTIONS));
    await expect(login).rejects.toBeDefined();
    expect(get).not.toHaveBeenCalled();
  });

  it('creates no passkey for a registration given up while its challenge request was running', async () => {
    const begin = deferred<Response>();
    registerBegin = begin.promise;
    const client = createWalletClient();
    const register = client.register('DFX Wallet');
    register.catch(() => undefined);
    await settle();

    client.cancelCeremony();
    begin.resolve(answer(REGISTER_OPTIONS));
    await expect(register).rejects.toBeDefined();
    expect(create).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('opens no confirming prompt for a registration given up after create(), and drops the new passkey', async () => {
    const client = createWalletClient();
    const rawId = new Uint8Array([7, 7, 7, 7]).buffer;
    // The device created the passkey; the registration is given up before its confirming get() starts.
    create.mockImplementation(async () => {
      const credential = {
        id: 'BwcHBw',
        rawId,
        type: 'public-key',
        authenticatorAttachment: 'platform',
        toJSON: () => ({ id: 'BwcHBw' }),
        getClientExtensionResults: () => ({}),
        response: {
          getTransports: () => {
            client.cancelCeremony();
            return ['internal'];
          },
        },
      };
      return credential as unknown as Credential;
    });
    const register = client.register('DFX Wallet');
    await expect(register).rejects.toBeDefined();
    expect(create).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
    expect(signalUnknownCredential).toHaveBeenCalledWith(expect.objectContaining({ credentialId: 'BwcHBw' }));
  });

  it('is harmless while no ceremony runs', () => {
    const client = createWalletClient();
    expect(() => client.cancelCeremony()).not.toThrow();
    expect(get).not.toHaveBeenCalled();
  });
});
