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

// The desk's read of wallet-api's newest offer.
const readOffer = jest.fn();

beforeEach(() => {
  readOffer.mockReset().mockResolvedValue(undefined);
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
  async function hook(keys: Keys | undefined, offered: boolean | 'unknown' = true, read = readOffer) {
    const view = renderHook(
      (on: boolean | 'unknown') => useEvmRegistration(keys, on === 'unknown' ? undefined : on, read),
      { initialProps: offered },
    );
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

  it.each([
    ['confirmed', stored(ADDRESS)],
    ['failed', []],
  ])('is %s only once the desk shows the offer read after the readback', async (status, listed) => {
    const { session, keys } = open();
    let offerShown: () => void = () => undefined;
    readOffer.mockReturnValue(new Promise<void>((resolve) => (offerShown = resolve)));
    mockSyncAddresses.mockResolvedValue(stored(ADDRESS));
    mockStoredAddresses.mockResolvedValue(listed);
    const { result } = await hook(keys);
    expect(readOffer.mock.calls).toEqual([[session]]);
    expect(readOffer.mock.invocationCallOrder[0]).toBeGreaterThan(mockStoredAddresses.mock.invocationCallOrder[0]);
    expect(result.current).toBe('waiting');
    await act(async () => offerShown());
    expect(result.current).toBe(status);
    expect(readOffer).toHaveBeenCalledTimes(1);
  });

  it('brings a desk that mounts meanwhile to the newest offer as well', async () => {
    const { session, keys } = open();
    let offerShown: () => void = () => undefined;
    readOffer.mockReturnValue(new Promise<void>((resolve) => (offerShown = resolve)));
    mockSyncAddresses.mockResolvedValue(stored(ADDRESS));
    await hook(keys);
    const readLater = jest.fn().mockResolvedValue(undefined);
    const { result } = await hook(keys, 'unknown', readLater);
    expect(readLater).not.toHaveBeenCalled();
    await act(async () => offerShown());
    expect(readLater.mock.calls).toEqual([[session]]);
    expect(readOffer).toHaveBeenCalledTimes(1);
    expect(result.current).toBe('confirmed');
  });

  it('starts again with the next desk when none was there to take the newest offer', async () => {
    const { keys } = open();
    let registered: (value: unknown) => void = () => undefined;
    mockSyncAddresses.mockReturnValueOnce(new Promise((resolve) => (registered = resolve)));
    mockSyncAddresses.mockResolvedValue(stored(ADDRESS));
    const first = await hook(keys);
    first.unmount();
    await act(async () => registered(stored(ADDRESS)));
    expect(readOffer).not.toHaveBeenCalled();
    const { result, rerender } = await hook(keys, 'unknown');
    expect(result.current).toBe('waiting');
    expect(mockSyncAddresses).toHaveBeenCalledTimes(1);
    await act(async () => rerender(true));
    expect(result.current).toBe('confirmed');
    expect(mockSyncAddresses).toHaveBeenCalledTimes(2);
  });

  it('is not registered again by each desk that mounts after a failure, only by Try again', async () => {
    const { keys } = open();
    mockSyncAddresses.mockRejectedValueOnce(new Error('no answer')).mockResolvedValue(stored(ADDRESS));
    const first = await hook(keys);
    expect(first.result.current).toBe('failed');
    first.unmount();
    // The next desk mounts before its config answered.
    const { result, rerender } = await hook(keys, 'unknown');
    await act(async () => rerender(true));
    expect(result.current).toBe('failed');
    expect(mockSyncAddresses).toHaveBeenCalledTimes(1);
    await act(async () => confirmEvmAddress());
    expect(result.current).toBe('confirmed');
    expect(mockSyncAddresses).toHaveBeenCalledTimes(2);
  });

  it('is registered again after a failure once wallet-api offers EVM anew', async () => {
    const { keys } = open();
    mockSyncAddresses.mockRejectedValueOnce(new Error('no answer')).mockResolvedValue(stored(ADDRESS));
    const { result, rerender } = await hook(keys);
    await act(async () => rerender(false));
    expect(result.current).toBe('failed');
    expect(mockSyncAddresses).toHaveBeenCalledTimes(1);
    await act(async () => rerender(true));
    expect(result.current).toBe('confirmed');
    expect(mockSyncAddresses).toHaveBeenCalledTimes(2);
  });

  describe('with an offer withdrawn while the registration runs', () => {
    async function withdrawnMeanwhile() {
      const { keys } = open();
      let fail: (reason: unknown) => void = () => undefined;
      mockSyncAddresses.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)));
      mockSyncAddresses.mockResolvedValue(stored(ADDRESS));
      const desk = await hook(keys);
      await act(async () => desk.rerender(false));
      return { keys, desk, fail: () => act(async () => fail(new Error('no answer'))) };
    }

    it('is not registered again by the next desk after a failure when the offer was renewed meanwhile', async () => {
      const { keys, desk, fail } = await withdrawnMeanwhile();
      await act(async () => desk.rerender(true));
      await fail();
      expect(desk.result.current).toBe('failed');
      desk.unmount();
      const { result, rerender } = await hook(keys, 'unknown');
      await act(async () => rerender(true));
      expect(result.current).toBe('failed');
      expect(mockSyncAddresses).toHaveBeenCalledTimes(1);
      await act(async () => confirmEvmAddress());
      expect(result.current).toBe('confirmed');
    });

    it('is registered again with the next offer when the failure came while it was still withdrawn', async () => {
      const { desk, fail } = await withdrawnMeanwhile();
      await fail();
      expect(desk.result.current).toBe('failed');
      expect(mockSyncAddresses).toHaveBeenCalledTimes(1);
      await act(async () => desk.rerender(true));
      expect(desk.result.current).toBe('confirmed');
      expect(mockSyncAddresses).toHaveBeenCalledTimes(2);
    });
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
  const { result } = renderHook(() => useEvmRegistration(undefined, true, readOffer));
  expect(result.current).toBe('failed');
  setOpenPasskey({ token: 'token', bitcoinNetwork: 'mainnet' } as OpenPasskey);
  await act(async () => confirmEvmAddress());
  expect(mockSyncAddresses).not.toHaveBeenCalled();
  expect(mockStoredAddresses).not.toHaveBeenCalled();
});
