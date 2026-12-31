// The registration of the EVM address (passkey-evm-registration.ts): confirmed only by exactly this address in the list
// wallet-api answers after the registration, for a passkey wallet and a password wallet alike. The same with the real
// packages: passkey-evm-registration-readback.test.ts.
const mockSyncAddresses = jest.fn();
const mockStoredAddresses = jest.fn();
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
  mockStoredAddresses.mockReset().mockResolvedValue(stored(ADDRESS));
  mockCreateWalletClient.mockReset();
  mockCreateWalletClient.mockReturnValue({ syncAddresses: mockSyncAddresses, storedAddresses: mockStoredAddresses });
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

  it('is confirmed by the readback after the sign-in, without a second registration', async () => {
    const { session, keys } = open();
    noteSignInSync(keys, Promise.resolve(stored(ADDRESS)));
    const { result } = await hook(keys);
    expect(result.current).toBe('confirmed');
    expect(mockSyncAddresses).not.toHaveBeenCalled();
    expect(mockStoredAddresses.mock.calls).toEqual([[session]]);
  });

  it('is confirmed in any case of its letters, which is only the checksum', async () => {
    const { keys } = open();
    noteSignInSync(keys, Promise.resolve(stored(ADDRESS.toLowerCase())));
    mockStoredAddresses.mockResolvedValue(stored(ADDRESS.toLowerCase()));
    expect((await hook(keys)).result.current).toBe('confirmed');
  });

  it('waits for the sign-in, for its own registration and for the readback', async () => {
    const { session, keys } = open();
    let signedIn: (value: unknown) => void = () => undefined;
    let registered: (value: unknown) => void = () => undefined;
    let readBack: (value: unknown) => void = () => undefined;
    noteSignInSync(keys, new Promise((resolve) => (signedIn = resolve)));
    mockSyncAddresses.mockReturnValue(new Promise((resolve) => (registered = resolve)));
    mockStoredAddresses.mockReturnValue(new Promise((resolve) => (readBack = resolve)));
    const { result } = await hook(keys);
    expect(result.current).toBe('waiting');
    expect(mockSyncAddresses).not.toHaveBeenCalled();
    await act(async () => signedIn([]));
    expect(result.current).toBe('waiting');
    expect(mockSyncAddresses).toHaveBeenCalledWith(session, keys, EVM_ONLY);
    // A second call while one is under way adds none.
    await act(async () => confirmEvmAddress());
    expect(mockSyncAddresses).toHaveBeenCalledTimes(1);
    expect(mockStoredAddresses).not.toHaveBeenCalled();
    await act(async () => registered(stored(ADDRESS)));
    expect(result.current).toBe('waiting');
    expect(mockStoredAddresses.mock.calls).toEqual([[session]]);
    await act(async () => readBack(stored(ADDRESS)));
    expect(result.current).toBe('confirmed');
    // Nor does one after the confirmation.
    await act(async () => confirmEvmAddress());
    expect(mockSyncAddresses).toHaveBeenCalledTimes(1);
    expect(mockStoredAddresses).toHaveBeenCalledTimes(1);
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

  it('fails when the readback fails, and is confirmed by the next try that reads it back', async () => {
    const { keys } = open();
    noteSignInSync(keys, Promise.resolve(stored(ADDRESS)));
    mockSyncAddresses.mockResolvedValue(stored(ADDRESS));
    mockStoredAddresses.mockRejectedValueOnce(new Error('no answer'));
    const { result } = await hook(keys);
    expect(result.current).toBe('failed');
    await act(async () => confirmEvmAddress());
    expect(result.current).toBe('confirmed');
    expect(mockStoredAddresses).toHaveBeenCalledTimes(2);
  });

  const UNCONFIRMED: [string, unknown][] = [
    ['another address', stored(OTHER)],
    ['no EVM address', [{ chain: 'bitcoin', address: ADDRESS }]],
    ['an entry without an address', [null, ...stored(undefined)]],
    ['an empty list', []],
    ['an object in place of the list', { chain: 'ethereum', address: ADDRESS }],
    ['no list', undefined],
  ];

  it.each(UNCONFIRMED)('is never confirmed by a registration that returns %s', async (_answer, answer) => {
    const { keys } = open();
    noteSignInSync(keys, Promise.resolve(answer));
    mockSyncAddresses.mockResolvedValue(answer);
    expect((await hook(keys)).result.current).toBe('failed');
    expect(mockStoredAddresses).not.toHaveBeenCalled();
  });

  it.each(UNCONFIRMED)(
    'is never confirmed while the readback holds %s, whatever the registration returned',
    async (_answer, answer) => {
      const { keys } = open();
      noteSignInSync(keys, Promise.resolve(stored(ADDRESS)));
      mockSyncAddresses.mockResolvedValue(stored(ADDRESS));
      mockStoredAddresses.mockResolvedValue(answer);
      const { result } = await hook(keys);
      expect(result.current).toBe('failed');
      // Neither by Try again, until wallet-api lists it.
      await act(async () => confirmEvmAddress());
      expect(result.current).toBe('failed');
      mockStoredAddresses.mockResolvedValue(stored(ADDRESS));
      await act(async () => confirmEvmAddress());
      expect(result.current).toBe('confirmed');
    },
  );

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
  expect(mockStoredAddresses).not.toHaveBeenCalled();
});
