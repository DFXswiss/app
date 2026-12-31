// The registration of the EVM address (passkey-evm-registration.ts): confirmed only by exactly this address in what
// `syncAddresses` of @dfx.swiss/wallet returned, for a passkey wallet and a password wallet alike.
const mockSyncAddresses = jest.fn();
const mockCreateWalletClient = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: (...args: unknown[]) => mockCreateWalletClient(...args),
}));

import { act, renderHook } from '@testing-library/react';
import {
  confirmEvmAddress,
  noteSignInSync,
  useEvmRegistration,
} from '../components/home/wallet/passkey-evm-registration';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';

const ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const OTHER = '0x8617E340B3D01FA5F11F306F4090FD50E238070D';
const EVM_ONLY = { bitcoin: false, spark: false, evm: true };
const stored = (address: unknown) => [
  { chain: 'bitcoin', address: 'bc1q' },
  { chain: 'ethereum', address },
];

type Keys = NonNullable<OpenPasskey['keys']>;
const ring = () => ({ evm: () => ({ address: ADDRESS }), wipe: jest.fn() }) as unknown as Keys;

beforeEach(() => {
  mockSyncAddresses.mockReset();
  mockCreateWalletClient.mockReset().mockReturnValue({ syncAddresses: mockSyncAddresses });
  setOpenPasskey(undefined);
});

describe.each<[string, Partial<OpenPasskey>]>([
  ['a passkey session', { credentialId: 'cred' }],
  ['a password session', { password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']> }],
])('the EVM address of %s', (_name, kind) => {
  function open(): { session: OpenPasskey; keys: Keys } {
    const keys = ring();
    const session = { token: 'token', bitcoinNetwork: 'mainnet', ...kind, keys } as OpenPasskey;
    setOpenPasskey(session);
    return { session, keys };
  }
  async function hook(keys: Keys | undefined, offered = true) {
    const view = renderHook((on: boolean) => useEvmRegistration(keys, on), { initialProps: offered });
    await act(async () => undefined);
    return view;
  }

  it('is confirmed by the answer to the sign-in, without a second request', async () => {
    const { keys } = open();
    noteSignInSync(keys, Promise.resolve(stored(ADDRESS)));
    const { result } = await hook(keys);
    expect(result.current).toBe('confirmed');
    expect(mockSyncAddresses).not.toHaveBeenCalled();
  });

  it('is confirmed in any case of its letters, which is only the checksum', async () => {
    const { keys } = open();
    noteSignInSync(keys, Promise.resolve(stored(ADDRESS.toLowerCase())));
    expect((await hook(keys)).result.current).toBe('confirmed');
  });

  it('waits for the sign-in and for its own registration', async () => {
    const { session, keys } = open();
    let signedIn: (value: unknown) => void = () => undefined;
    let registered: (value: unknown) => void = () => undefined;
    noteSignInSync(keys, new Promise((resolve) => (signedIn = resolve)));
    mockSyncAddresses.mockReturnValue(new Promise((resolve) => (registered = resolve)));
    const { result } = await hook(keys);
    expect(result.current).toBe('waiting');
    expect(mockSyncAddresses).not.toHaveBeenCalled();
    await act(async () => signedIn([]));
    expect(result.current).toBe('waiting');
    expect(mockSyncAddresses).toHaveBeenCalledWith(session, keys, EVM_ONLY);
    // A second call while one is under way adds none.
    await act(async () => confirmEvmAddress());
    expect(mockSyncAddresses).toHaveBeenCalledTimes(1);
    await act(async () => registered(stored(ADDRESS)));
    expect(result.current).toBe('confirmed');
    // Nor does one after the confirmation.
    await act(async () => confirmEvmAddress());
    expect(mockSyncAddresses).toHaveBeenCalledTimes(1);
  });

  it('registers alone after a failed sign-in registration', async () => {
    const { keys } = open();
    noteSignInSync(keys, Promise.reject(new Error('no answer')));
    mockSyncAddresses.mockResolvedValue(stored(ADDRESS));
    expect((await hook(keys)).result.current).toBe('confirmed');
    expect(mockSyncAddresses).toHaveBeenCalledTimes(1);
  });

  it('registers it once wallet-api offers EVM, with a new client that reads the config anew', async () => {
    const { keys } = open();
    noteSignInSync(keys, Promise.resolve([]));
    mockSyncAddresses.mockResolvedValue(stored(ADDRESS));
    const { result, rerender } = await hook(keys, false);
    expect(result.current).toBe('waiting');
    expect(mockCreateWalletClient).not.toHaveBeenCalled();
    await act(async () => rerender(true));
    expect(result.current).toBe('confirmed');
    expect(mockCreateWalletClient).toHaveBeenCalledTimes(1);
  });

  it('fails, and is confirmed by the next try that succeeds', async () => {
    const { keys } = open();
    mockSyncAddresses.mockRejectedValueOnce(new Error('no answer')).mockResolvedValue(stored(ADDRESS));
    const { result } = await hook(keys);
    expect(result.current).toBe('failed');
    await act(async () => confirmEvmAddress());
    expect(result.current).toBe('confirmed');
  });

  it.each([
    ['another address', stored(OTHER)],
    ['no EVM address', [{ chain: 'bitcoin', address: ADDRESS }]],
    ['an entry without an address', [null, ...stored(undefined)]],
    ['no list', undefined],
  ])('is never confirmed by %s', async (_answer, answer) => {
    const { keys } = open();
    noteSignInSync(keys, Promise.resolve(answer));
    mockSyncAddresses.mockResolvedValue(answer);
    expect((await hook(keys)).result.current).toBe('failed');
  });

  it('belongs to its key ring: a new sign-in confirms anew', async () => {
    const first = open();
    noteSignInSync(first.keys, Promise.resolve(stored(ADDRESS)));
    expect((await hook(first.keys)).result.current).toBe('confirmed');
    const second = open();
    mockSyncAddresses.mockResolvedValue([]);
    expect((await hook(second.keys)).result.current).toBe('failed');
  });
});

it('registers nothing for a closed or a locked wallet, which has no address', async () => {
  const { result } = renderHook(() => useEvmRegistration(undefined, true));
  expect(result.current).toBe('failed');
  setOpenPasskey({ token: 'token', bitcoinNetwork: 'mainnet' } as OpenPasskey);
  await act(async () => confirmEvmAddress());
  expect(mockSyncAddresses).not.toHaveBeenCalled();
});
