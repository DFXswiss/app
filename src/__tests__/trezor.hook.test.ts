// Unit test of the Trezor hook with Trezor Connect 10 replaced: how it starts Trezor Connect, and which answers end an
// action as a cancel (AbortError, no error text on the connect screen) and which as an error. A failed Connect 10 call
// answers `{ success: false, error: { message, code } }` without `payload`, the shapes below.

const mockInit = jest.fn();
const mockCancel = jest.fn();
const mockGetAddress = jest.fn();
const mockEthereumGetAddress = jest.fn();
const mockSignMessage = jest.fn();
const mockEthereumSignMessage = jest.fn();
const mockGet = jest.fn();
const mockPut = jest.fn();

jest.mock('@trezor/connect-web', () => ({
  __esModule: true,
  default: {
    init: (...args: unknown[]) => mockInit(...args),
    cancel: (...args: unknown[]) => mockCancel(...args),
    getAddress: (...args: unknown[]) => mockGetAddress(...args),
    ethereumGetAddress: (...args: unknown[]) => mockEthereumGetAddress(...args),
    signMessage: (...args: unknown[]) => mockSignMessage(...args),
    ethereumSignMessage: (...args: unknown[]) => mockEthereumSignMessage(...args),
  },
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ get: mockGet, put: mockPut }),
}));

jest.mock('../contexts/wallet.context', () => ({
  WalletType: { TREZOR_BTC: 'TrezorBtc', TREZOR_ETH: 'TrezorEth' },
}));

import { act, renderHook } from '@testing-library/react';
import { BitcoinAddressType } from '../config/key-path';
import { WalletType } from '../contexts/wallet.context';
import { isUserCancel, TrezorInterface, useTrezor } from '../hooks/wallets/trezor.hook';
import { AbortError } from '../util/abort-error';

// The answer of Trezor Connect 10 when the user closes the Suite Web popup or Suite (connect-web popup/abstract.js).
const popupClosed = { success: false, error: { message: 'Popup closed', code: 'Method_Interrupted' } };
const failure = (message: string, code: string) => ({ success: false, error: { message, code } });

// Connect 10's own errors (connect-common lib/constants/errors.js): `emitClosed` in popup/abstract.js answers a call
// whose Suite Web popup the user closed with `{ success: false, error: TypedError('Method_Interrupted') }`, an Error
// instance, and `serializeError` gives an error without a code the code `Failure_UnknownCode`.
const { TypedError } = jest.requireActual('@trezor/connect-common/lib/constants/errors.js');

const manifest = {
  appName: 'DFX Services',
  email: 'support@dfx.swiss',
  appUrl: 'http://localhost',
  appIcon: 'http://localhost/icons/icon-192.png',
};

function trezor(): TrezorInterface {
  return renderHook(() => useTrezor()).result.current;
}

async function isSupported(): Promise<boolean> {
  const { result } = renderHook(() => useTrezor());
  let supported = false;

  await act(async () => {
    supported = await result.current.isSupported();
  });

  return supported;
}

const publicUrl = process.env.REACT_APP_PUBLIC_URL;

beforeEach(() => {
  jest.clearAllMocks();
  mockGet.mockReturnValue(undefined);
  // the app origin is the page origin unless the build names it (a local .env may set it)
  delete process.env.REACT_APP_PUBLIC_URL;
});

afterAll(() => {
  if (publicUrl !== undefined) process.env.REACT_APP_PUBLIC_URL = publicUrl;
});

describe('isUserCancel', () => {
  it.each([
    ['a closed popup or Suite', { message: 'Popup closed', code: 'Method_Interrupted' }],
    ['a refused permission in Suite', { message: 'Permissions not granted', code: 'Method_PermissionsNotGranted' }],
    ['a cancel in Suite', { message: 'Canceled', code: 'Method_Cancel' }],
    ['a cancel on the device', { message: 'Action cancelled by user', code: 'Failure_ActionCancelled' }],
    ['a refused permission without a code', { message: 'Permissions not granted' }],
    ['a cancel without a code', { message: 'Cancelled' }],
    // #1850's cases in Connect 10 terms
    ['a closed popup with the popup event text', { message: 'popup-closed', code: 'Method_Interrupted' }],
    ['a refused permission with the unknown code', { message: 'Permissions not granted', code: 'Failure_UnknownCode' }],
    ['a cancel text with the unknown code', { message: 'Cancelled', code: 'Failure_UnknownCode' }],
  ])('treats %s as a cancel', (_case, error) => {
    expect(isUserCancel(error)).toBe(true);
  });

  it.each(['Method_Interrupted', 'Method_PermissionsNotGranted', 'Method_Cancel'])(
    "treats Connect 10's own %s error with its own text as a cancel",
    (code) => {
      const error = TypedError(code);

      expect(error).toBeInstanceOf(Error);
      expect(isUserCancel(error)).toBe(true);
    },
  );

  it("keeps Connect 10's own errors of a failed popup or a missing Suite as errors", () => {
    for (const code of ['Handshake_Error', 'Desktop_ConnectionMissing', 'Browser_LocalNetworkPermissionMissing']) {
      expect(isUserCancel(TypedError(code))).toBe(false);
    }
  });

  it.each([
    ['a device error', { message: 'Device disconnected', code: 'Device_Disconnected' }],
    ['a blocked popup', { message: 'popup-blocked', code: 'Handshake_Error' }],
    [
      'a refused local network access',
      { message: 'Local network permission is missing.', code: 'Browser_LocalNetworkPermissionMissing' },
    ],
    ['a closed popup text without the code', { message: 'Popup closed' }],
    ['a wrong PIN', { message: 'Wrong PIN', code: 'Failure_PinInvalid' }],
  ])('does not treat %s as a cancel', (_case, error) => {
    expect(isUserCancel(error)).toBe(false);
  });
});

describe('useTrezor', () => {
  it('offers the Bitcoin address types with native SegWit as default', () => {
    const { addressTypes, defaultAddressType } = trezor();

    expect(addressTypes).toEqual([
      BitcoinAddressType.NATIVE_SEGWIT,
      BitcoinAddressType.SEGWIT,
      BitcoinAddressType.LEGACY,
    ]);
    expect(defaultAddressType).toBe(BitcoinAddressType.NATIVE_SEGWIT);
  });

  describe('isSupported', () => {
    it('answers the stored result without starting Trezor Connect again', async () => {
      mockGet.mockReturnValue(true);

      await expect(trezor().isSupported()).resolves.toBe(true);
      expect(mockGet).toHaveBeenCalledWith('TrezorInitialized');
      expect(mockInit).not.toHaveBeenCalled();
    });

    it('starts Trezor Connect 10 for Trezor Suite with the manifest and its icon, without the removed settings', async () => {
      mockInit.mockResolvedValue(undefined);

      await expect(isSupported()).resolves.toBe(true);

      expect(mockInit).toHaveBeenCalledTimes(1);
      expect(mockInit).toHaveBeenCalledWith({ manifest, debug: false, coreMode: 'auto' });
      expect(mockPut).toHaveBeenCalledWith('TrezorInitialized', true);
    });

    it('builds the icon from the app origin, also when the app is embedded in another site', async () => {
      process.env.REACT_APP_PUBLIC_URL = 'https://app.dfx.swiss/';
      mockInit.mockResolvedValue(undefined);

      await isSupported();

      expect(mockInit.mock.calls[0][0].manifest).toEqual({
        ...manifest,
        appIcon: 'https://app.dfx.swiss/icons/icon-192.png',
      });
    });

    it('falls back to Trezor Suite Web when the browser refuses the local connection to Suite desktop', async () => {
      mockInit
        .mockRejectedValueOnce(new Error('Local network permission is missing.'))
        .mockResolvedValueOnce(undefined);

      await expect(isSupported()).resolves.toBe(true);

      expect(mockInit).toHaveBeenNthCalledWith(1, { manifest, debug: false, coreMode: 'auto' });
      expect(mockInit).toHaveBeenNthCalledWith(2, { manifest, debug: false, coreMode: 'suite-web' });
      expect(mockPut).toHaveBeenCalledWith('TrezorInitialized', true);
    });

    it('stores that it is not supported when Trezor Connect cannot start at all', async () => {
      mockInit.mockRejectedValue(new Error('Manifest not set'));

      await expect(isSupported()).resolves.toBe(false);

      expect(mockInit).toHaveBeenCalledTimes(2);
      expect(mockPut).toHaveBeenCalledWith('TrezorInitialized', false);
    });
  });

  describe('connect', () => {
    it('returns the first Bitcoin address of the chosen address type', async () => {
      mockGetAddress.mockResolvedValue({ success: true, payload: { address: 'bc1q-first' } });

      await expect(trezor().connect(WalletType.TREZOR_BTC, BitcoinAddressType.SEGWIT)).resolves.toBe('bc1q-first');
      expect(mockGetAddress).toHaveBeenCalledWith({ path: "m/49'/0'/0'/0/0", showOnTrezor: false });
    });

    it('returns the first Ethereum address', async () => {
      mockEthereumGetAddress.mockResolvedValue({ success: true, payload: { address: '0xfirst' } });

      await expect(trezor().connect(WalletType.TREZOR_ETH, BitcoinAddressType.NATIVE_SEGWIT)).resolves.toBe('0xfirst');
      expect(mockEthereumGetAddress).toHaveBeenCalledWith({ path: "m/44'/60'/0'/0/0", showOnTrezor: false });
    });

    it.each([
      ['Bitcoin', WalletType.TREZOR_BTC, mockGetAddress],
      ['Ethereum', WalletType.TREZOR_ETH, mockEthereumGetAddress],
    ])('cancels when the user closes the popup or Suite (%s)', async (_chain, wallet, call) => {
      call.mockResolvedValue(popupClosed);

      const error = await trezor()
        .connect(wallet, BitcoinAddressType.NATIVE_SEGWIT)
        .catch((e) => e);

      expect(error).toBeInstanceOf(AbortError);
      expect(error.message).toBe('User cancelled');
    });

    it('cancels when the user refuses the permission in Suite', async () => {
      mockGetAddress.mockResolvedValue(failure('Permissions not granted', 'Method_PermissionsNotGranted'));

      await expect(trezor().connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT)).rejects.toBeInstanceOf(
        AbortError,
      );
    });

    it.each([
      [
        'a closed Suite Web popup, answered with the Connect 10 error',
        { success: false, error: TypedError('Method_Interrupted') },
      ],
      ['a cancel in Suite', failure('Canceled', 'Method_Cancel')],
      ['a refused permission with the unknown code', failure('Permissions not granted', 'Failure_UnknownCode')],
    ])('cancels on %s', async (_case, answer) => {
      mockGetAddress.mockResolvedValue(answer);

      const error = await trezor()
        .connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT)
        .catch((e) => e);

      expect(error).toBeInstanceOf(AbortError);
      expect(error.message).toBe('User cancelled');
    });

    it('fails with the message of a Connect 10 error that is no cancel', async () => {
      mockGetAddress.mockResolvedValue({ success: false, error: TypedError('Desktop_ConnectionMissing') });

      await expect(trezor().connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT)).rejects.toThrow(
        'Trezor not connected: Unable to establish connection with Suite',
      );
    });

    it('fails with the message of Trezor Connect for any other failure', async () => {
      mockGetAddress.mockResolvedValue(failure('popup-blocked', 'Handshake_Error'));

      const error = await trezor()
        .connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT)
        .catch((e) => e);

      expect(error).not.toBeInstanceOf(AbortError);
      expect(error.message).toBe('Trezor not connected: popup-blocked');
    });
  });

  describe('a newer call supersedes a pending one', () => {
    // a call Suite does not answer (yet); Connect 10 never times it out
    function unanswered() {
      let answer: (value: unknown) => void = () => undefined;
      let fail: (error: unknown) => void = () => undefined;
      const promise = new Promise((resolve, reject) => {
        answer = resolve;
        fail = reject;
      });
      return { promise, answer, fail };
    }

    it('ends the pending call at once as a cancel and runs the newer call directly, without a cancel to Connect', async () => {
      // a cancel to Suite desktop is never answered and breaks its connection 20 s later (trezor-connect-10.test.ts)
      const first = unanswered();
      mockGetAddress.mockReturnValueOnce(first.promise).mockResolvedValueOnce({
        success: true,
        payload: { address: 'bc1q-retry' },
      });
      const hook = trezor();

      const pending = hook.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT);
      const retry = hook.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT);

      const error = await pending.catch((e) => e);
      expect(error).toBeInstanceOf(AbortError);
      expect(error.message).toBe('User cancelled');
      await expect(retry).resolves.toBe('bc1q-retry');
      expect(mockGetAddress).toHaveBeenCalledTimes(2);
      expect(mockCancel).not.toHaveBeenCalled();
    });

    it('the late answer of a superseded call does not keep the next call from superseding the pending one', async () => {
      const first = unanswered();
      const second = unanswered();
      mockGetAddress
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
        .mockResolvedValueOnce({ success: true, payload: { address: 'bc1q-third' } });
      const hook = trezor();

      const firstCall = hook.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT);
      const secondCall = hook.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT);
      await expect(firstCall).rejects.toBeInstanceOf(AbortError);

      // the superseded first call answers late, while the second is still pending
      first.answer({ success: true, payload: { address: 'bc1q-late' } });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const thirdCall = hook.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT);
      // Suite answers the second call afterwards: it was superseded by the third, so its answer is ignored
      second.answer({ success: true, payload: { address: 'bc1q-second' } });

      const error = await secondCall.catch((e) => e);
      expect(error).toBeInstanceOf(AbortError);
      await expect(thirdCall).resolves.toBe('bc1q-third');
      expect(mockCancel).not.toHaveBeenCalled();
    });

    it.each([
      [
        'an address',
        (call: ReturnType<typeof unanswered>) => call.answer({ success: true, payload: { address: 'x' } }),
      ],
      ['a closed popup', (call: ReturnType<typeof unanswered>) => call.answer(popupClosed)],
      ['a thrown error', (call: ReturnType<typeof unanswered>) => call.fail(new Error('Connect failed'))],
    ])('ignores the late answer of a superseded call: %s', async (_case, late) => {
      const first = unanswered();
      const second = unanswered();
      mockGetAddress.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      mockSignMessage.mockResolvedValue({ success: true, payload: { signature: 'btc-signature' } });
      const hook = trezor();

      const pending = hook.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT);
      const retry = hook.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT);
      await expect(pending).rejects.toBeInstanceOf(AbortError);

      late(first);
      await new Promise((resolve) => setTimeout(resolve, 10));
      second.answer({ success: true, payload: { address: 'bc1q-retry' } });

      // the retry is still the latest call: its own answer counts, and a further call runs normally
      await expect(retry).resolves.toBe('bc1q-retry');
      await expect(
        hook.signMessage('message', WalletType.TREZOR_BTC, 0, 0, BitcoinAddressType.NATIVE_SEGWIT),
      ).resolves.toBe('btc-signature');
      expect(mockCancel).not.toHaveBeenCalled();
    });

    it('cancels nothing when the calls follow each other, also after a call that threw', async () => {
      mockGetAddress
        .mockRejectedValueOnce(new Error('Connect failed'))
        .mockResolvedValueOnce({ success: true, payload: { address: 'bc1q-first' } });
      const hook = trezor();

      await expect(hook.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT)).rejects.toThrow(
        'Connect failed',
      );
      await expect(hook.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT)).resolves.toBe('bc1q-first');
      expect(mockCancel).not.toHaveBeenCalled();
    });
  });

  describe('fetchAddresses', () => {
    it('loads a bundle of Bitcoin addresses from the start index', async () => {
      mockGetAddress.mockResolvedValue({ success: true, payload: [{ address: 'bc1-a' }, { address: 'bc1-b' }] });

      await expect(trezor().fetchAddresses(WalletType.TREZOR_BTC, 3, 2, 1, BitcoinAddressType.LEGACY)).resolves.toEqual(
        ['bc1-a', 'bc1-b'],
      );
      expect(mockGetAddress).toHaveBeenCalledWith({
        bundle: [
          { path: "m/44'/0'/1'/0/3", showOnTrezor: false },
          { path: "m/44'/0'/1'/0/4", showOnTrezor: false },
        ],
      });
    });

    it('loads a bundle of Ethereum addresses from the start index', async () => {
      mockEthereumGetAddress.mockResolvedValue({ success: true, payload: [{ address: '0xa' }] });

      await expect(
        trezor().fetchAddresses(WalletType.TREZOR_ETH, 0, 1, 2, BitcoinAddressType.NATIVE_SEGWIT),
      ).resolves.toEqual(['0xa']);
      expect(mockEthereumGetAddress).toHaveBeenCalledWith({
        bundle: [{ path: "m/44'/60'/2'/0/0", showOnTrezor: false }],
      });
    });

    it.each([
      ['Bitcoin', WalletType.TREZOR_BTC, mockGetAddress],
      ['Ethereum', WalletType.TREZOR_ETH, mockEthereumGetAddress],
    ])('cancels when the user closes the popup or Suite (%s)', async (_chain, wallet, call) => {
      call.mockResolvedValue(popupClosed);

      await expect(trezor().fetchAddresses(wallet, 0, 10, 0, BitcoinAddressType.NATIVE_SEGWIT)).rejects.toBeInstanceOf(
        AbortError,
      );
    });

    it('fails with the message of Trezor Connect for any other failure', async () => {
      mockGetAddress.mockResolvedValue(failure('Device disconnected', 'Device_Disconnected'));

      await expect(
        trezor().fetchAddresses(WalletType.TREZOR_BTC, 0, 10, 0, BitcoinAddressType.NATIVE_SEGWIT),
      ).rejects.toThrow('Trezor not connected: Device disconnected');
    });
  });

  describe('signMessage', () => {
    it('signs with the Bitcoin address of the account, index and address type', async () => {
      mockSignMessage.mockResolvedValue({ success: true, payload: { signature: 'btc-signature' } });

      await expect(
        trezor().signMessage('message', WalletType.TREZOR_BTC, 2, 5, BitcoinAddressType.NATIVE_SEGWIT),
      ).resolves.toBe('btc-signature');
      expect(mockSignMessage).toHaveBeenCalledWith({ path: "m/84'/0'/2'/0/5", message: 'message', coin: 'btc' });
    });

    it('signs with the Ethereum address of the account and index', async () => {
      mockEthereumSignMessage.mockResolvedValue({ success: true, payload: { signature: 'eth-signature' } });

      await expect(
        trezor().signMessage('message', WalletType.TREZOR_ETH, 1, 3, BitcoinAddressType.NATIVE_SEGWIT),
      ).resolves.toBe('eth-signature');
      expect(mockEthereumSignMessage).toHaveBeenCalledWith({ path: "m/44'/60'/1'/0/3", message: 'message' });
    });

    it.each([
      ['Bitcoin', WalletType.TREZOR_BTC, mockSignMessage],
      ['Ethereum', WalletType.TREZOR_ETH, mockEthereumSignMessage],
    ])('cancels when the user closes the popup or Suite (%s)', async (_chain, wallet, call) => {
      call.mockResolvedValue(popupClosed);

      await expect(
        trezor().signMessage('message', wallet, 0, 0, BitcoinAddressType.NATIVE_SEGWIT),
      ).rejects.toBeInstanceOf(AbortError);
    });

    it('cancels when the user cancels on the device', async () => {
      mockEthereumSignMessage.mockResolvedValue(failure('Action cancelled by user', 'Failure_ActionCancelled'));

      await expect(
        trezor().signMessage('message', WalletType.TREZOR_ETH, 0, 0, BitcoinAddressType.NATIVE_SEGWIT),
      ).rejects.toBeInstanceOf(AbortError);
    });

    it('fails with the message of Trezor Connect for any other failure', async () => {
      mockSignMessage.mockResolvedValue(failure('Wrong PIN', 'Failure_PinInvalid'));

      await expect(
        trezor().signMessage('message', WalletType.TREZOR_BTC, 0, 0, BitcoinAddressType.NATIVE_SEGWIT),
      ).rejects.toThrow('Cannot sign message: Wrong PIN');
    });
  });
});
