// cancelCeremony of the wallet client (Cancel of a running passkey prompt, connect-passkey.tsx) with the real
// PasskeyCeremonies of @dfx.swiss/wallet: it aborts the signal of the pending navigator.credentials.get, and the
// ceremony rejects as superseded. Only WalletApiAuth is replaced, by a login that goes straight to the package's
// assertion, so no wallet-api request is needed.
jest.mock('@dfx.swiss/wallet', () => {
  const actual = jest.requireActual('@dfx.swiss/wallet');
  return {
    ...actual,
    WalletApiAuth: function WalletApiAuth(deps: { ceremonies: { assert(input: unknown): Promise<unknown> } }) {
      return { login: () => deps.ceremonies.assert({ challenge: new Uint8Array(32) }) };
    },
  };
});

import { createWalletClient } from '../components/home/wallet/wallet-client';

type GetOptions = CredentialRequestOptions & { signal?: AbortSignal };

describe('createWalletClient().cancelCeremony', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'credentials');
  // A device prompt that stays open until its signal aborts it, as an open passkey dialog does.
  const get = jest.fn(
    (options?: GetOptions) =>
      new Promise<Credential | null>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
  );

  beforeEach(() => {
    get.mockClear();
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { get, create: jest.fn() },
    });
  });

  afterEach(() => {
    if (original) Object.defineProperty(navigator, 'credentials', original);
    else delete (navigator as { credentials?: unknown }).credentials;
  });

  it('aborts the pending navigator.credentials.get of the running login, which then rejects as superseded', async () => {
    const client = createWalletClient();
    const login = client.login();
    await Promise.resolve();
    expect(get).toHaveBeenCalledTimes(1);
    const signal = (get.mock.calls[0][0] as GetOptions).signal;
    expect(signal?.aborted).toBe(false);

    client.cancelCeremony();
    expect(signal?.aborted).toBe(true);
    await expect(login).rejects.toMatchObject({ code: 'ceremony-superseded' });
  });

  it('is harmless while no ceremony runs', () => {
    const client = createWalletClient();
    expect(() => client.cancelCeremony()).not.toThrow();
    expect(get).not.toHaveBeenCalled();
  });
});
