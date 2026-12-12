// Unit test of the Trezor hook with Trezor Connect replaced: which answers of Trezor Connect end an action as a cancel
// (AbortError, no error text on the connect screen) and which as an error.

const mockInit = jest.fn();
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

// The answer of Trezor Connect (9.6, 9.7 and 10) when the user closes its popup (lib/impl/core-in-popup.js).
const popupClosed = { success: false, payload: { error: 'Popup closed', code: 'Method_Interrupted' } };

function trezor(): TrezorInterface {
  return renderHook(() => useTrezor()).result.current;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGet.mockReturnValue(undefined);
});

describe('isUserCancel', () => {
  it.each([
    ['a closed popup', { error: 'Popup closed', code: 'Method_Interrupted' }],
    ['a closed popup with the popup event text', { error: 'popup-closed', code: 'Method_Interrupted' }],
    ['a refused permission', { error: 'Permissions not granted', code: 'Method_PermissionsNotGranted' }],
    ['a cancel on the device', { error: 'Action cancelled by user', code: 'Failure_ActionCancelled' }],
    ['a cancel without a code', { error: 'Cancelled' }],
  ])('treats %s as a cancel', (_case, payload) => {
    expect(isUserCancel(payload)).toBe(true);
  });

  it.each([
    ['a device error', { error: 'Device disconnected', code: 'Device_Disconnected' }],
    ['an error without a code', { error: 'Popup closed' }],
    ['another error', { error: 'Wrong PIN', code: 'Failure_PinInvalid' }],
  ])('does not treat %s as a cancel', (_case, payload) => {
    expect(isUserCancel(payload)).toBe(false);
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
    it('answers the stored result without initializing Trezor Connect again', async () => {
      mockGet.mockReturnValue(false);

      await expect(trezor().isSupported()).resolves.toBe(false);
      expect(mockGet).toHaveBeenCalledWith('TrezorInitialized');
      expect(mockInit).not.toHaveBeenCalled();
    });

    it('initializes Trezor Connect with the popup and stores that it is supported', async () => {
      mockInit.mockResolvedValue(undefined);
      const { result } = renderHook(() => useTrezor());

      await act(async () => {
        await expect(result.current.isSupported()).resolves.toBe(true);
      });

      expect(mockInit).toHaveBeenCalledWith({
        popup: true,
        debug: false,
        lazyLoad: false,
        manifest: { appName: 'DFX Services', email: 'support@dfx.swiss', appUrl: window.location.origin },
        transports: ['WebUsbTransport'],
      });
      expect(mockPut).toHaveBeenCalledWith('TrezorInitialized', true);
    });

    it('stores that it is not supported when Trezor Connect fails to initialize', async () => {
      mockInit.mockRejectedValue(new Error('Init failed'));
      const { result } = renderHook(() => useTrezor());

      await act(async () => {
        await expect(result.current.isSupported()).resolves.toBe(false);
      });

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
    ])('cancels when the user closes the popup (%s)', async (_chain, wallet, call) => {
      call.mockResolvedValue(popupClosed);

      const error = await trezor()
        .connect(wallet, BitcoinAddressType.NATIVE_SEGWIT)
        .catch((e) => e);

      expect(error).toBeInstanceOf(AbortError);
      expect(error.message).toBe('User cancelled');
    });

    it('cancels when the user refuses the permissions', async () => {
      mockGetAddress.mockResolvedValue({ success: false, payload: { error: 'Permissions not granted' } });

      await expect(trezor().connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT)).rejects.toBeInstanceOf(
        AbortError,
      );
    });

    it('fails with the error of Trezor Connect for any other failure', async () => {
      mockGetAddress.mockResolvedValue({
        success: false,
        payload: { error: 'Device disconnected', code: 'Device_Disconnected' },
      });

      const error = await trezor()
        .connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT)
        .catch((e) => e);

      expect(error).not.toBeInstanceOf(AbortError);
      expect(error.message).toBe('Trezor not connected: Device disconnected');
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
    ])('cancels when the user closes the popup (%s)', async (_chain, wallet, call) => {
      call.mockResolvedValue(popupClosed);

      await expect(trezor().fetchAddresses(wallet, 0, 10, 0, BitcoinAddressType.NATIVE_SEGWIT)).rejects.toBeInstanceOf(
        AbortError,
      );
    });

    it('fails with the error of Trezor Connect for any other failure', async () => {
      mockGetAddress.mockResolvedValue({ success: false, payload: { error: 'Device disconnected' } });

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
    ])('cancels when the user closes the popup (%s)', async (_chain, wallet, call) => {
      call.mockResolvedValue(popupClosed);

      await expect(
        trezor().signMessage('message', wallet, 0, 0, BitcoinAddressType.NATIVE_SEGWIT),
      ).rejects.toBeInstanceOf(AbortError);
    });

    it('cancels when the user cancels on the device', async () => {
      mockEthereumSignMessage.mockResolvedValue({
        success: false,
        payload: { error: 'Action cancelled by user', code: 'Failure_ActionCancelled' },
      });

      await expect(
        trezor().signMessage('message', WalletType.TREZOR_ETH, 0, 0, BitcoinAddressType.NATIVE_SEGWIT),
      ).rejects.toBeInstanceOf(AbortError);
    });

    it('fails with the error of Trezor Connect for any other failure', async () => {
      mockSignMessage.mockResolvedValue({
        success: false,
        payload: { error: 'Wrong PIN', code: 'Failure_PinInvalid' },
      });

      await expect(
        trezor().signMessage('message', WalletType.TREZOR_BTC, 0, 0, BitcoinAddressType.NATIVE_SEGWIT),
      ).rejects.toThrow('Cannot sign message: Wrong PIN');
    });
  });
});
