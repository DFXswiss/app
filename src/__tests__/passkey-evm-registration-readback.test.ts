/**
 * The registration of the EVM address through the real code path: this app's wallet client with the real
 * `@dfx.swiss/wallet` and `@dfx.swiss/core`, and an in-memory wallet-api behind `fetch`. `syncAddresses` of the package
 * fills in the address it asked for where the answer to `PUT wallet/addresses` names none, so only what
 * `GET wallet/addresses` lists afterwards may confirm the address (passkey-evm-registration.ts). The cases of the
 * registration itself are in passkey-evm-registration.test.ts.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { webcrypto } from 'crypto';
import { TextDecoder, TextEncoder } from 'util';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';

// The package's key derivation needs WebCrypto and the text codecs, which jsdom leaves out.
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
Object.assign(globalThis, { TextEncoder, TextDecoder });

// The modules load after the globals above exist.
/* eslint-disable @typescript-eslint/no-var-requires */
const { createWalletClient } = require('../components/home/wallet/wallet-client');
const { setOpenPasskey } = require('../components/home/wallet/passkey-session');
const registration = require('../components/home/wallet/passkey-evm-registration');
/* eslint-enable @typescript-eslint/no-var-requires */

const TOKEN = 'wallet-session-token';
// The public test words of BIP-39; no wallet.
const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

/** wallet-api as far as the registration uses it: `stores` says whether a PUT stores its address and answers it. */
class FakeWalletApi {
  stores = true;
  addresses: { chain: string; address: string }[] = [];
  requests: string[] = [];

  async fetch(input: unknown, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
    const method = init.method ?? 'GET';
    const route = `${method} ${new URL(String(input), 'http://localhost').pathname.replace(/^.*\/v1\//, '')}`;
    const reply = (status: number, value: unknown) =>
      ({
        ok: status < 400,
        status,
        statusText: String(status),
        json: async () => value,
        text: async () => JSON.stringify(value),
        headers: new Map(),
      }) as unknown as Response;
    if (route === 'GET wallet/config') {
      return reply(200, { networks: { Ethereum: true }, families: { bitcoin: false, evm: true, spark: false } });
    }
    this.requests.push(route);
    if (init.headers?.Authorization !== `Bearer ${TOKEN}`) return reply(401, { statusCode: 401, message: 'refused' });
    if (route === 'GET wallet/addresses') return reply(200, [...this.addresses]);
    if (route !== 'PUT wallet/addresses') return reply(404, { statusCode: 404, message: `no route ${route}` });
    if (!this.stores) return reply(200, {});
    const { chain, address } = JSON.parse(String(init.body));
    this.addresses.push({ chain, address });
    return reply(200, { chain, address });
  }
}

const READ = 'GET wallet/addresses';
const WRITE = 'PUT wallet/addresses';

describe.each<[string, Partial<OpenPasskey>]>([
  ['a passkey session', { credentialId: 'AQID' }],
  ['a password session', { password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']> }],
])('the EVM address of %s with the real packages', (_name, kind) => {
  let api: FakeWalletApi;
  let session: OpenPasskey;
  let keys: NonNullable<OpenPasskey['keys']>;

  beforeEach(() => {
    api = new FakeWalletApi();
    Object.defineProperty(globalThis, 'fetch', {
      value: (input: unknown, init?: Record<string, unknown>) => api.fetch(input, init as never),
      configurable: true,
      writable: true,
    });
    keys = createWalletClient().keysFromWords(WORDS);
    session = { token: TOKEN, bitcoinNetwork: 'regtest', ...kind, keys };
    setOpenPasskey(session);
  });

  afterEach(() => {
    setOpenPasskey(undefined);
    keys.wipe();
  });

  // The desk's read of the offer is left out here: passkey-desk.test.tsx.
  const readOffer = async () => undefined;
  const show = () => renderHook(() => registration.useEvmRegistration(keys, true, readOffer)).result;
  // The registration the desk starts at the sign-in (passkey-desk.tsx).
  const signIn = () => registration.noteSignInSync(keys, createWalletClient().syncAddresses(session, keys));

  it('is confirmed at the sign-in once wallet-api lists it', async () => {
    signIn();
    const result = show();
    await waitFor(() => expect(result.current).toBe('confirmed'));
    expect(api.addresses).toEqual([{ chain: 'ethereum', address: keys.evm(0).address }]);
    expect(api.requests).toEqual([READ, WRITE, READ]);
  });

  it('is not confirmed at the sign-in by PUT 200 {} followed by GET []', async () => {
    api.stores = false;
    signIn();
    const result = show();
    await waitFor(() => expect(result.current).toBe('failed'));
    // The sign-in, its readback, then a registration of its own with a readback.
    expect(api.requests).toEqual([READ, WRITE, READ, READ, WRITE, READ]);
  });

  it('is not confirmed by PUT 200 {} followed by GET [] when EVM comes later, only by the Try again that stores it', async () => {
    api.stores = false;
    const result = show();
    await waitFor(() => expect(result.current).toBe('failed'));
    expect(api.requests).toEqual([READ, WRITE, READ]);

    await act(async () => registration.confirmEvmAddress());
    await waitFor(() => expect(result.current).toBe('failed'));
    expect(api.requests).toEqual([READ, WRITE, READ, READ, WRITE, READ]);

    api.stores = true;
    await act(async () => registration.confirmEvmAddress());
    await waitFor(() => expect(result.current).toBe('confirmed'));
    expect(api.addresses).toEqual([{ chain: 'ethereum', address: keys.evm(0).address }]);
  });
});
